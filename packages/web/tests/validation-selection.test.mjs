// The browser validation checks only the files the user chose to import (TASK-S): when the import is
// limited (the "Browser memory limit" prompt) the prompt comes first, then the validation runs on the
// chosen files, then the import. A file left out is not in the feed: the notices whose only cause is
// that (the table in S/exclusion-notices.md, found by running the gtfs extension on feeds missing each
// file) are not reported; the stored report records the left-out files; Validate again and the rechecks
// on save use the same file set. Imports that fit are unchanged.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))

const reactStub = {
  name: "react-stub",
  setup(builder) {
    builder.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "react-stub" }))
    builder.onLoad({ filter: /.*/, namespace: "react-stub" }, () => ({
      contents: "export const useSyncExternalStore = (subscribe, get) => get()",
      loader: "js",
    }))
  },
}

const bundle = async (contents) => {
  const result = await build({
    stdin: { contents, resolveDir: `${src}/lib/gtfs-validation`, loader: "ts" },
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    alias: { "@": src },
    plugins: [reactStub],
    define: { "import.meta.env": JSON.stringify({ DEV: false }) },
  })
  return Buffer.from(result.outputFiles[0].contents).toString("utf8")
}

const items = new Map()
globalThis.sessionStorage = {
  getItem: (key) => (items.has(key) ? items.get(key) : null),
  setItem: (key, value) => items.set(key, String(value)),
  removeItem: (key) => items.delete(key),
}

const code = await bundle(`
  export * from "./leftOut"
  export * from "./importFlow"
  export * from "./recheck"
  export { validateGTFSFeed } from "./client"
  export { getValidationStatus, setValidationStatus, isStoredValidation } from "./status"
  export { buildFeed, exportSources } from "@/lib/duckdb/DataExporting/subFeed"
`)
const m = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`)

// ------------------------------------------------------------------------------------------------
// The notice filter

const missingRequired = (filename) => ({
  code: "missing_required_file",
  severity: "ERROR",
  filename,
  csvRowNumber: null,
  notice: JSON.stringify({ filename }),
})
const missingRecommended = (filename) => ({
  code: "missing_recommended_file",
  severity: "WARNING",
  filename,
  csvRowNumber: null,
  notice: JSON.stringify({ filename }),
})
const noCalendar = {
  code: "missing_calendar_and_calendar_date_files",
  severity: "ERROR",
  filename: null,
  csvRowNumber: null,
  notice: "{}",
}
const serviceFk = (row, value = "WKDY") => ({
  code: "foreign_key_violation",
  severity: "ERROR",
  filename: "trips.txt",
  csvRowNumber: row,
  notice: JSON.stringify({
    childFilename: "trips.txt",
    childFieldName: "service_id",
    parentFilename: "calendar.txt or calendar_dates.txt",
    parentFieldName: "service_id",
    fieldValue: value,
    csvRowNumber: row,
  }),
})
const routeFk = (row) => ({
  code: "foreign_key_violation",
  severity: "ERROR",
  filename: "trips.txt",
  csvRowNumber: row,
  notice: JSON.stringify({
    childFilename: "trips.txt",
    childFieldName: "route_id",
    parentFilename: "routes.txt",
    parentFieldName: "route_id",
    fieldValue: "R9",
    csvRowNumber: row,
  }),
})
const tripFk = (row) => ({
  code: "foreign_key_violation",
  severity: "ERROR",
  filename: "stop_times.txt",
  csvRowNumber: row,
  notice: JSON.stringify({
    childFilename: "stop_times.txt",
    childFieldName: "trip_id",
    parentFilename: "trips.txt",
    parentFieldName: "trip_id",
    fieldValue: "T9",
    csvRowNumber: row,
  }),
})
const warn = (code, filename = "stops.txt", row = 2) => ({
  code,
  severity: "WARNING",
  filename,
  csvRowNumber: row,
  notice: JSON.stringify({ csvRowNumber: row }),
})

const codes = (rows) => rows.map((row) => `${row.code}:${row.filename ?? ""}`)

test("a missing_required_file / missing_recommended_file naming a left-out file is dropped", () => {
  const rows = [
    missingRequired("stop_times.txt"),
    missingRequired("trips.txt"),
    missingRecommended("shapes.txt"),
    warn("stops_too_close"),
  ]
  assert.deepEqual(codes(m.dropLeftOutNotices(rows, ["stop_times.txt", "shapes.txt"])), [
    "missing_required_file:trips.txt",
    "stops_too_close:stops.txt",
  ])
})

test("a file the feed never had is still reported when it is not a left-out file", () => {
  const rows = [missingRecommended("shapes.txt"), missingRequired("routes.txt")]
  assert.deepEqual(m.dropLeftOutNotices(rows, ["stop_times.txt"]), rows)
  assert.deepEqual(m.dropLeftOutNotices(rows, []), rows)
})

test("missing_calendar_and_calendar_date_files goes when a calendar file was left out", () => {
  const rows = [noCalendar, warn("expired_calendar", "calendar.txt")]
  assert.deepEqual(codes(m.dropLeftOutNotices(rows, ["calendar.txt"])), [
    "expired_calendar:calendar.txt",
  ])
  assert.deepEqual(codes(m.dropLeftOutNotices(rows, ["calendar_dates.txt"])), [
    "expired_calendar:calendar.txt",
  ])
  assert.deepEqual(codes(m.dropLeftOutNotices(rows, ["calendar.txt", "calendar_dates.txt"])), [
    "expired_calendar:calendar.txt",
  ])
  // A feed that had neither file: reported, whatever else was left out.
  assert.deepEqual(m.dropLeftOutNotices(rows, ["shapes.txt", "stop_times.txt"]), rows)
})

test("a trips.service_id foreign key goes when a calendar file was left out, and stays otherwise", () => {
  const rows = [serviceFk(2), serviceFk(3, "X"), routeFk(4)]
  assert.deepEqual(m.dropLeftOutNotices(rows, ["calendar.txt"]), [routeFk(4)])
  assert.deepEqual(m.dropLeftOutNotices(rows, ["calendar_dates.txt"]), [routeFk(4)])
  assert.deepEqual(m.dropLeftOutNotices(rows, ["stop_times.txt", "shapes.txt"]), rows)
})

test("a foreign key whose parent file is present stays; one into a left-out file goes", () => {
  const rows = [routeFk(2), tripFk(2)]
  assert.deepEqual(m.dropLeftOutNotices(rows, ["stop_times.txt"]), rows)
  assert.deepEqual(m.dropLeftOutNotices(rows, ["trips.txt"]), [routeFk(2)])
})

test("notices about the files that are validated stay, whatever was left out", () => {
  const rows = [
    warn("stops_too_close"),
    warn("unused_shape", "shapes.txt"),
    warn("expired_calendar", "calendar.txt"),
    { ...warn("invalid_integer", "trips.txt"), severity: "ERROR" },
  ]
  assert.deepEqual(m.dropLeftOutNotices(rows, ["pathways.txt", "stop_times.txt"]), rows)
})

test("dropLeftOutNotices never changes its input", () => {
  const rows = [missingRequired("stop_times.txt"), warn("stops_too_close")]
  const before = JSON.stringify(rows)
  m.dropLeftOutNotices(rows, ["stop_times.txt"])
  assert.equal(JSON.stringify(rows), before)
})

test("the left-out note names the files in the importer's order", () => {
  assert.equal(
    m.leftOutNote(["shapes.txt", "stop_times.txt"]),
    "Not validated (left out of the validation): stop_times.txt, shapes.txt",
  )
  assert.equal(m.leftOutNote([]), null)
  assert.equal(m.leftOutNote(undefined), null)
})

// ------------------------------------------------------------------------------------------------
// The validation client: the counts and the summary match the notices that are kept

const arrowRow = (row) => ({ ...row, toJSON: () => row })
const rowsResult = (rows) => ({ toArray: () => rows.map(arrowRow) })
const raw = (n) => ({
  code: n.code,
  severity: n.severity,
  filename: n.filename,
  csv_row_number: n.csvRowNumber === null ? null : BigInt(n.csvRowNumber),
  notice: n.notice,
})

const feedDb = (noticeRows, summaryRows) => {
  const log = []
  const registered = []
  return {
    log,
    registered,
    async connect() {
      return {
        async query(sql) {
          log.push(sql)
          if (sql.includes("duckdb_extensions()")) return rowsResult([{ loaded: true }])
          if (sql.includes("duckdb_functions()")) {
            return rowsResult([{ function_name: "gtfs_validate_sql", function_type: "table" }])
          }
          if (sql.includes("FROM gtfs_validate_sql(")) {
            return rowsResult([{ step: 1, section: "finish", file: null, sql: "-- summary" }])
          }
          if (sql === "-- summary") return rowsResult(summaryRows)
          if (sql.includes("FROM gtfs_validation_notices")) return rowsResult(noticeRows.map(raw))
          return rowsResult([])
        },
        async close() {},
      }
    },
    async registerFileBuffer(name) {
      registered.push(name)
    },
    async dropFile() {},
  }
}

const NOTICES = [
  missingRequired("stop_times.txt"),
  missingRecommended("shapes.txt"),
  noCalendar,
  serviceFk(2),
  serviceFk(3),
  warn("stops_too_close"),
]
const SUMMARY = [
  { severity: "ERROR", code: "foreign_key_violation", total_notices: 2n },
  { severity: "ERROR", code: "missing_calendar_and_calendar_date_files", total_notices: 1n },
  { severity: "ERROR", code: "missing_required_file", total_notices: 1n },
  { severity: "WARNING", code: "missing_recommended_file", total_notices: 1n },
  { severity: "WARNING", code: "stops_too_close", total_notices: 1n },
]

const feed = (names) => ({
  label: "paris.zip",
  files: names.map((name) => ({ name, sizeBytes: 100 })),
  read: async (name) => new TextEncoder().encode(name).buffer,
})

test("validateGTFSFeed with leftOut keeps the summary and counts in step with the kept notices", async () => {
  const db = feedDb(NOTICES, SUMMARY)
  const outcome = await m.validateGTFSFeed(db, feed(["stops.txt", "routes.txt", "trips.txt"]), {
    date: "2026-12-09",
    prefix: "gtfs-validate-test",
    includeNotices: true,
    leftOut: ["stop_times.txt", "shapes.txt", "calendar.txt", "calendar_dates.txt"],
  })
  assert.equal(outcome.status, "complete")
  assert.deepEqual(codes(outcome.notices), ["stops_too_close:stops.txt"])
  assert.deepEqual(outcome.summary, [
    { severity: "WARNING", code: "stops_too_close", totalNotices: 1 },
  ])
  assert.deepEqual(outcome.counts, { errors: 0, warnings: 1, infos: 0 })
  // Left-out files are not given to the validator.
  assert.deepEqual(db.registered, [
    "gtfs-validate-test/stops.txt",
    "gtfs-validate-test/routes.txt",
    "gtfs-validate-test/trips.txt",
  ])
})

test("validateGTFSFeed with leftOut filters the counts even when the notices are not asked for", async () => {
  const outcome = await m.validateGTFSFeed(
    feedDb(NOTICES, SUMMARY),
    feed(["stops.txt", "routes.txt", "trips.txt"]),
    {
      date: "2026-12-09",
      prefix: "gtfs-validate-test",
      leftOut: ["stop_times.txt", "shapes.txt", "calendar.txt", "calendar_dates.txt"],
    },
  )
  assert.equal(outcome.status, "complete")
  assert.equal(outcome.notices, null)
  assert.deepEqual(outcome.counts, { errors: 0, warnings: 1, infos: 0 })
  assert.equal(outcome.summary.length, 1)
})

test("validateGTFSFeed without leftOut is unchanged", async () => {
  const outcome = await m.validateGTFSFeed(
    feedDb(NOTICES, SUMMARY),
    feed(["stops.txt", "routes.txt", "trips.txt"]),
    { date: "2026-12-09", prefix: "gtfs-validate-test", includeNotices: true },
  )
  assert.equal(outcome.notices.length, NOTICES.length)
  assert.equal(outcome.summary.length, SUMMARY.length)
  assert.deepEqual(outcome.counts, { errors: 4, warnings: 2, infos: 0 })
})

// ------------------------------------------------------------------------------------------------
// The stored report records the left-out files

const completeOutcome = (notices = []) => ({
  label: "paris.zip",
  date: "2026-12-09",
  status: "complete",
  mode: "statements",
  summary: [],
  counts: { errors: 0, warnings: 0, infos: 0 },
  notices,
})

test("the stored report keeps leftOut across a reload; an older report without it still loads", () => {
  const withField = {
    version: 1,
    label: "paris.zip",
    outcome: completeOutcome(),
    leftOut: ["stop_times.txt", "shapes.txt"],
  }
  assert.equal(m.isStoredValidation(withField), true)
  const older = { version: 1, label: "paris.zip", outcome: completeOutcome() }
  assert.equal(m.isStoredValidation(older), true)
  assert.equal(m.isStoredValidation({ ...withField, leftOut: "stop_times.txt" }), false)
  assert.equal(m.isStoredValidation({ ...withField, leftOut: [3] }), false)

  m.setValidationStatus(withField)
  assert.deepEqual(JSON.parse(items.get("gtfs_validation_status")).leftOut, [
    "stop_times.txt",
    "shapes.txt",
  ])
  m.setValidationStatus(null)
})

// ------------------------------------------------------------------------------------------------
// The import order

const FILES = ["stops.txt", "routes.txt", "trips.txt", "stop_times.txt", "shapes.txt"]
const zipCheck = (names = FILES) => ({
  valid: true,
  errors: [],
  warnings: [],
  files: names.map((name) => ({ name, sizeBytes: 100, uncompressedSizeBytes: 100 })),
  zipSource: { entries: [], getFileBuffer: async () => new ArrayBuffer(0) },
})

const planOf = (names, shouldLimit) => {
  const all = [
    "stops.txt",
    "pathways.txt",
    "routes.txt",
    "trips.txt",
    "stop_times.txt",
    "shapes.txt",
    "calendar.txt",
    "calendar_dates.txt",
  ]
  const selection = Object.fromEntries(all.map((name) => [name, names.includes(name)]))
  return {
    shouldLimit,
    selection,
    recommendedSelection: { ...selection, "stop_times.txt": false },
    files: all.map((name) => ({ name, available: names.includes(name) })),
    // The Validation column: every file fits here; the import limit alone prompts.
    validation: { shouldLimit: false, recommendedSelection: selection },
  }
}

const flowHarness = ({ limited }) => {
  const events = []
  const stored = []
  const outcome = completeOutcome()
  return {
    events,
    stored,
    options: (extra = {}) => ({
      file: { name: "paris.zip", size: 1000 },
      zipCheck: zipCheck(),
      createPlan: (check) => {
        events.push("plan")
        return planOf(
          check.files.map((file) => file.name),
          limited,
        )
      },
      choose: async (plan) => {
        events.push("prompt")
        // Both columns the same: these tests validate the files they import.
        const selection = { ...plan.recommendedSelection, "shapes.txt": false }
        return { imported: selection, validated: selection }
      },
      validate: async ({ leftOut }) => {
        events.push(`validate leftOut=${leftOut.join(",")}`)
        return outcome
      },
      store: (value) => {
        events.push("store")
        stored.push(value)
      },
      now: () => "2026-12-09",
      ...extra,
    }),
  }
}

test("a limited import prompts first, then validates the chosen files only, then imports", async () => {
  const h = flowHarness({ limited: true })
  const result = await m.runBrowserImport(h.options())
  assert.deepEqual(h.events, [
    "plan",
    "prompt",
    "validate leftOut=stop_times.txt,shapes.txt",
    "store",
  ])
  assert.equal(result.kind, "import")
  assert.deepEqual(result.leftOut, ["stop_times.txt", "shapes.txt"])
  assert.equal(result.selection["stop_times.txt"], false)
  assert.equal(result.selection["shapes.txt"], false)
  assert.equal(result.selection["trips.txt"], true)
  assert.deepEqual(h.stored[0].leftOut, ["stop_times.txt", "shapes.txt"])
})

test("an import that fits validates every file, with no prompt and no leftOut", async () => {
  const h = flowHarness({ limited: false })
  const result = await m.runBrowserImport(h.options())
  assert.deepEqual(h.events, ["plan", "validate leftOut=", "store"])
  assert.equal(result.kind, "import")
  assert.deepEqual(result.leftOut, [])
  assert.equal("leftOut" in h.stored[0], false)
})

test("Cancel in the prompt: nothing is validated or stored", async () => {
  const h = flowHarness({ limited: true })
  const result = await m.runBrowserImport(h.options({ choose: async () => null }))
  assert.equal(result.kind, "cancelled")
  assert.deepEqual(h.events, ["plan"])
  assert.deepEqual(h.stored, [])
})

test("Cancel while the prompt is open settles the prompt", async () => {
  const h = flowHarness({ limited: true })
  const controller = new AbortController()
  const result = m.runBrowserImport(
    h.options({ signal: controller.signal, choose: () => new Promise(() => {}) }),
  )
  await new Promise((resolve) => setImmediate(resolve))
  controller.abort()
  assert.equal((await result).kind, "cancelled")
  assert.deepEqual(h.stored, [])
})

test("Skip validation after the prompt still imports the chosen files, stored as skipped with them", async () => {
  const h = flowHarness({ limited: true })
  const skip = new AbortController()
  const result = await m.runBrowserImport(
    h.options({
      skipSignal: skip.signal,
      validate: async ({ signal }) => {
        h.events.push("validate")
        skip.abort()
        await new Promise((resolve) => setImmediate(resolve))
        assert.equal(signal.aborted, true)
        return { label: "paris.zip", date: "2026-12-09", status: "cancelled", message: "x" }
      },
    }),
  )
  assert.equal(result.kind, "import")
  assert.equal(h.stored[0].skipped, true)
  assert.deepEqual(result.leftOut, ["stop_times.txt", "shapes.txt"])
})

test("the CLI path (no validator) never validates and has no browser limit: no prompt, every file", async () => {
  const h = flowHarness({ limited: true })
  const result = await m.runBrowserImport(h.options({ validate: undefined }))
  assert.deepEqual(h.events, ["plan"])
  assert.equal(result.kind, "import")
  assert.deepEqual(h.stored, [])
  assert.deepEqual(result.leftOut, [])
  assert.equal(result.limited, false)
})

test("an unreadable zip, and a zip without stops.txt, behave as before", async () => {
  const h = flowHarness({ limited: true })
  const unreadable = await m.runBrowserImport(
    h.options({
      zipCheck: { valid: false, errors: ["Failed to read ZIP file"], warnings: [], files: [] },
    }),
  )
  assert.equal(unreadable.kind, "unreadable")
  assert.deepEqual(h.events, [])

  const none = flowHarness({ limited: true })
  const invalid = await m.runBrowserImport(
    none.options({
      zipCheck: {
        ...zipCheck(["routes.txt"]),
        valid: false,
        errors: ["Missing required file: stops.txt"],
      },
    }),
  )
  assert.equal(invalid.kind, "invalid")
  // Validated whole (it explains why the feed was not imported), no prompt, nothing left out.
  assert.deepEqual(none.events, ["validate leftOut=", "store"])
})

// ------------------------------------------------------------------------------------------------
// Validate again and the rechecks on save use the same file set

const COLUMNS = {
  stops: ["stop_id", "stop_name", "stop_lat", "stop_lon"],
  routes: ["route_id", "route_short_name"],
  trips: ["route_id", "service_id", "trip_id"],
  StopTimesView: ["row_id", "trip_id", "stop_id", "stop_sequence", "status"],
  calendar: ["service_id", "monday", "start_date"],
  CalendarDatesView: ["row_id", "service_id", "date", "exception_type", "status"],
  shapes: ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
  EditStopTable: ["row_id", "stop_id", "stop_name", "stop_lat", "stop_lon", "status"],
  EditRouteTable: ["row_id", "route_id", "route_short_name", "status"],
  EditTripsTable: ["row_id", "route_id", "service_id", "trip_id", "status"],
  EditCalendarTable: ["row_id", "service_id", "monday", "start_date", "status"],
}
// The app's database after a limited import: stop_times and shapes were not imported, and calendar
// exists but is empty (PRAGMA gtfs_empty_calendar made it).
const PRESENT = [
  "stops",
  "routes",
  "trips",
  "calendar",
  "CalendarDatesView",
  "EditStopTable",
  "EditRouteTable",
  "EditTripsTable",
  "EditCalendarTable",
]

const appConn = () => ({
  query: async (sql) => {
    const copy = /^\s*COPY \(([\s\S]*)\)\s+TO '([^']+)'/.exec(sql)
    if (copy) return rowsResult([])
    const exists = /information_schema\.tables[\s\S]*table_name IN \(([^)]*)\)/i.exec(sql)
    if (exists) {
      const wanted = [...exists[1].matchAll(/'([^']+)'/g)].map((match) => match[1])
      return rowsResult([{ cnt: wanted.filter((name) => PRESENT.includes(name)).length }])
    }
    const columns = /INFORMATION_SCHEMA\.COLUMNS[\s\S]*table_name = '(\w+)'/i.exec(sql)
    if (columns) {
      return rowsResult((COLUMNS[columns[1]] ?? []).map((column_name) => ({ column_name })))
    }
    return rowsResult([])
  },
  _bindings: {
    copyFileToBuffer: async () => new TextEncoder().encode("header\n"),
    dropFile: async () => {},
  },
})

test("exportSources and buildFeed skip the left-out files, also tables that exist but are empty", async () => {
  const conn = appConn()
  assert.deepEqual(Object.keys(await m.exportSources(conn)).sort(), [
    "calendar",
    "calendar_dates",
    "routes",
    "stops",
    "trips",
  ])
  const sources = await m.exportSources(conn, ["calendar.txt"])
  assert.deepEqual(Object.keys(sources).sort(), ["calendar_dates", "routes", "stops", "trips"])
  const files = await m.buildFeed(conn, null, undefined, ["calendar.txt", "calendar_dates.txt"])
  assert.deepEqual(files.map((file) => file.name).sort(), ["routes.txt", "stops.txt", "trips.txt"])
  const all = await m.buildFeed(conn, null)
  assert.deepEqual(all.map((file) => file.name).sort(), [
    "calendar.txt",
    "calendar_dates.txt",
    "routes.txt",
    "stops.txt",
    "trips.txt",
  ])
})

const storedReport = (extra = {}) => ({
  version: 1,
  label: "paris.zip",
  outcome: completeOutcome([warn("stops_too_close")]),
  ...extra,
})

test("Validate again validates the left-out files as absent and filters the notices", async () => {
  const runs = []
  m.configureRecheckRunner(async (label, files, date, options) => {
    runs.push({ names: files.map((file) => file.name).sort(), options })
    return completeOutcome([
      missingRequired("stop_times.txt"),
      missingRecommended("shapes.txt"),
      noCalendar,
      serviceFk(2),
      routeFk(3),
    ])
  })
  m.setValidationStatus(
    storedReport({
      leftOut: ["stop_times.txt", "shapes.txt", "calendar.txt", "calendar_dates.txt"],
    }),
  )
  await m.revalidateAll(appConn())
  assert.deepEqual(runs[0].names, ["routes.txt", "stops.txt", "trips.txt"])
  assert.deepEqual(runs[0].options.leftOut, [
    "stop_times.txt",
    "shapes.txt",
    "calendar.txt",
    "calendar_dates.txt",
  ])
  const after = m.getValidationStatus()
  assert.deepEqual(after.leftOut, [
    "stop_times.txt",
    "shapes.txt",
    "calendar.txt",
    "calendar_dates.txt",
  ])
  assert.deepEqual(codes(after.outcome.notices), ["foreign_key_violation:trips.txt"])
  assert.deepEqual(after.outcome.counts, { errors: 1, warnings: 0, infos: 0 })
  m.setValidationStatus(null)
})

test("a recheck reads the coordinates the import could not read, also after their notices are gone", async () => {
  const unread = (stopId, fieldName, fieldValue) => ({
    code: "invalid_float",
    severity: "ERROR",
    filename: "stops.txt",
    csvRowNumber: 2,
    notice: JSON.stringify({ filename: "stops.txt", csvRowNumber: 2, fieldName, fieldValue }),
    rowKey: { stop_id: stopId },
  })
  const app = appConn()
  const copies = []
  const conn = {
    ...app,
    query: async (sql) => {
      if (/^\s*COPY[\s\S]*\bstop_name\b/.test(sql)) copies.push(sql)
      return app.query(sql)
    },
  }
  const values = () => /\(VALUES (.*)\) u\(/.exec(copies.pop())?.[1]
  m.configureRecheckRunner(async () => completeOutcome([]))
  const report = (notices) =>
    m.setValidationStatus(storedReport({ outcome: completeOutcome(notices) }))
  report([
    unread("S1", "stop_lat", "40,7500"),
    unread("S1", "stop_lon", "-73,9800"),
    unread("S'2", "stop_lon", "east"),
    // Not coordinates of a stop the app has.
    unread(undefined, "stop_lat", "40,7"),
    { ...unread("S3", "stop_lat", "91"), code: "number_out_of_range" },
    { ...unread("S4", "shape_pt_lat", "40,7"), filename: "shapes.txt" },
  ])
  const expected = "('S1', '40,7500', '-73,9800'), ('S''2', NULL::VARCHAR, 'east')"
  await m.revalidateAll(conn)
  assert.equal(values(), expected)
  // The report has none of them now, but Revert can take a coordinate away again.
  assert.deepEqual(m.getValidationStatus().outcome.notices, [])
  await m.revalidateAll(conn)
  assert.equal(values(), expected)
  // Another feed's report.
  report([unread("S1", "stop_lat", "1,5")])
  await m.revalidateAll(conn)
  assert.equal(values(), "('S1', '1,5', NULL::VARCHAR)")
  report([])
  await m.revalidateAll(conn)
  assert.equal(copies.length, 1)
  assert.equal(values(), undefined)
  m.setValidationStatus(null)
})

test("a report from before this change (no leftOut) validates every table that exists, as now", async () => {
  const runs = []
  m.configureRecheckRunner(async (label, files) => {
    runs.push(files.map((file) => file.name).sort())
    return completeOutcome([missingRecommended("shapes.txt")])
  })
  m.setValidationStatus(storedReport())
  await m.revalidateAll(appConn())
  assert.deepEqual(runs[0], [
    "calendar.txt",
    "calendar_dates.txt",
    "routes.txt",
    "stops.txt",
    "trips.txt",
  ])
  const after = m.getValidationStatus()
  assert.equal("leftOut" in after, false)
  assert.deepEqual(codes(after.outcome.notices), ["missing_recommended_file:shapes.txt"])
  m.setValidationStatus(null)
})

test("a recheck after a save uses the same file set and notice filter", async () => {
  const runs = []
  m.configureRecheckRunner(async (label, files, date, options) => {
    runs.push({ names: files.map((file) => file.name).sort(), leftOut: options?.leftOut })
    return completeOutcome([missingRequired("stop_times.txt"), warn("stops_too_close")])
  })
  m.setValidationStatus(storedReport({ leftOut: ["stop_times.txt", "shapes.txt", "calendar.txt"] }))
  const conn = appConn()
  const pending = await m.recheckBefore(conn, { stops: ["A"] })
  await m.recheckAfterSave(pending)
  await m.rechecksIdle()
  assert.equal(runs.length >= 1, true)
  for (const run of runs) {
    assert.deepEqual(run.names, ["calendar_dates.txt", "routes.txt", "stops.txt", "trips.txt"])
    assert.deepEqual(run.leftOut, ["stop_times.txt", "shapes.txt", "calendar.txt"])
  }
  const after = m.getValidationStatus()
  assert.deepEqual(after.leftOut, ["stop_times.txt", "shapes.txt", "calendar.txt"])
  assert.equal(
    after.outcome.notices.some((row) => row.code === "missing_required_file"),
    false,
  )
  m.setValidationStatus(null)
})
