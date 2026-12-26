// A save whose recheck fails, or that the stored report cannot follow (its notices were not kept
// after a reload), marks the report out of date; Validate again (revalidateAll) validates the whole
// edited feed and clears the mark (src/lib/gtfs-validation/recheck.ts, status.ts, recheckMerge.ts).
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))

// React is only needed for the hooks; a stub keeps the bundle small.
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

const result = await build({
  stdin: {
    contents: `
      export * from "./recheck"
      export { getValidationStatus, setValidationStatus, statusBadge, isStoredValidation } from "./status"
      export { getRecheckState } from "./recheckState"
    `,
    resolveDir: `${src}/lib/gtfs-validation`,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
  plugins: [reactStub],
  define: { "import.meta.env": JSON.stringify({ DEV: false }) },
})

const items = new Map()
globalThis.sessionStorage = {
  getItem: (key) => (items.has(key) ? items.get(key) : null),
  setItem: (key, value) => items.set(key, String(value)),
  removeItem: (key) => items.delete(key),
}
const m = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
)

// A database without GTFS tables: the sub-feed is empty and the runner decides the outcome.
const conn = { query: async () => ({ toArray: () => [] }) }

const close = (a, b) => ({
  code: "stops_too_close",
  severity: "WARNING",
  filename: null,
  csvRowNumber: null,
  notice: JSON.stringify({ stopId1: a, stopId2: b }),
})

const complete = (notices) => {
  const warnings = (notices ?? []).length
  return {
    label: "bart.zip",
    date: "2026-12-01",
    status: "complete",
    mode: "statements",
    summary: warnings
      ? [{ severity: "WARNING", code: "stops_too_close", totalNotices: warnings }]
      : [],
    counts: { errors: 0, warnings, infos: 0 },
    notices,
  }
}

const stored = (notices, extra = {}) => ({
  version: 1,
  label: "bart.zip",
  outcome: complete(notices),
  ...extra,
})

const failed = (message) => async () => ({
  label: "bart.zip",
  date: "2026-12-01",
  status: "failed",
  message,
  detail: "",
})

const kept = () => JSON.parse(items.get("gtfs_validation_status"))

const save = async (seeds) => {
  const pending = await m.recheckBefore(conn, seeds)
  await m.recheckAfterSave(pending)
  await m.rechecksIdle()
  return pending
}

test("a failed recheck keeps the notices and marks the report out of date", async () => {
  m.setValidationStatus(stored([close("A", "B")]))
  m.configureRecheckRunner(failed("Out of memory"))
  const pending = await save({ stops: ["A"] })
  assert.notEqual(pending.epoch, null)
  const after = m.getValidationStatus()
  assert.deepEqual(after.outdated, { reason: "Rechecking an edit failed: Out of memory" })
  assert.deepEqual(after.outcome.notices, [close("A", "B")])
  assert.deepEqual(kept().outdated, after.outdated)
  assert.equal(m.statusBadge(after).label, "Validation: 0 errors, 1 warning (may be out of date)")
  assert.deepEqual(m.getRecheckState(), { running: 0, trials: 0, lastError: "Out of memory" })
})

test("later rechecks keep the mark; Validate again validates the whole feed and clears it", async () => {
  const calls = []
  m.configureRecheckRunner(async (label, files, date) => {
    calls.push({ label, date })
    return complete([])
  })
  await save({ stops: ["B"] })
  // The recheck about B replaced the notices about B, but the failed edit's may still be stale.
  assert.deepEqual(m.getValidationStatus().outcome.notices, [])
  assert.equal(m.getValidationStatus().outdated.reason, "Rechecking an edit failed: Out of memory")

  m.configureRecheckRunner(async (label, files, date) => {
    calls.push({ label, date })
    return complete([close("A", "C")])
  })
  await m.revalidateAll(conn)
  const after = m.getValidationStatus()
  assert.equal("outdated" in after, false)
  assert.equal("outdated" in kept(), false)
  assert.deepEqual(
    after.outcome.notices.map((row) => [row.code, JSON.parse(row.notice), row.origin]),
    [["stops_too_close", { stopId1: "A", stopId2: "C" }, "edit"]],
  )
  assert.equal(m.statusBadge(after).label, "Validation: 0 errors, 1 warning")
  assert.deepEqual(calls.at(-1), { label: "bart.zip", date: "2026-12-01" })
  assert.equal(m.getRecheckState().running, 0)
})

test("a failed Validate again keeps the report out of date, with its reason", async () => {
  m.setValidationStatus(stored([close("A", "B")], { outdated: { reason: "earlier" } }))
  m.configureRecheckRunner(failed("Worker terminated"))
  await m.revalidateAll(conn)
  const after = m.getValidationStatus()
  assert.deepEqual(after.outdated, {
    reason: "Validating the edited feed failed: Worker terminated",
  })
  assert.deepEqual(after.outcome.notices, [close("A", "B")])
})

test("a save the report cannot follow (notices not kept after a reload) marks it out of date", async () => {
  m.setValidationStatus(stored(null, { noticesDropped: true }))
  m.getValidationStatus().outcome.counts.warnings = 1
  m.configureRecheckRunner(async () => {
    throw new Error("a report without notices is never rechecked")
  })
  const pending = await save({ stops: ["A"] })
  assert.equal(pending.epoch, null)
  const marked = m.getValidationStatus()
  assert.deepEqual(marked.outdated, { reason: m.NOTICES_NOT_KEPT_REASON })
  assert.equal(marked.outcome.notices, null)

  // Validate again rebuilds the notices from the whole edited feed.
  m.configureRecheckRunner(async () => complete([close("A", "B")]))
  await m.revalidateAll(conn)
  const after = m.getValidationStatus()
  assert.equal("outdated" in after, false)
  assert.equal("noticesDropped" in after, false)
  assert.equal(after.outcome.notices.length, 1)
  assert.deepEqual(after.outcome.counts, { errors: 0, warnings: 1, infos: 0 })
})

test("a new import while a recheck fails is left as it is", async () => {
  m.setValidationStatus(stored([close("A", "B")]))
  const imported = stored([close("X", "Y")])
  m.configureRecheckRunner(async () => {
    m.setValidationStatus(imported)
    return failed("gone")()
  })
  await save({ stops: ["A"] })
  assert.equal(m.getValidationStatus(), imported)
})

test("skipped or unvalidated datasets are never marked", async () => {
  m.configureRecheckRunner(failed("unused"))
  const skipped = stored([], { skipped: true })
  m.setValidationStatus(skipped)
  await save({ stops: ["A"] })
  await m.revalidateAll(conn)
  assert.equal(m.getValidationStatus(), skipped)
  m.setValidationStatus(null)
  await save({ stops: ["A"] })
  assert.equal(m.getValidationStatus(), null)
})

test("the stored shape check accepts the mark and rejects a malformed one", () => {
  assert.equal(m.isStoredValidation(stored([], { outdated: { reason: "x" } })), true)
  assert.equal(m.isStoredValidation(stored([], { outdated: "x" })), false)
  assert.equal(m.isStoredValidation(stored([], { outdated: {} })), false)
})

// A runner that runs until it is stopped, as the real one does (recheckRunner.ts): a stop resolves
// it as cancelled at once.
const untilStopped =
  (seen, started) =>
  async (label, files, date, options = {}) => {
    seen.push(options)
    started()
    return new Promise((resolve) => {
      const stop = () =>
        resolve({ label, date, status: "cancelled", message: "Validation cancelled." })
      if (options.signal?.aborted) return stop()
      options.signal?.addEventListener("abort", stop, { once: true })
    })
  }

test("an import stops a running Validate again and drops the saves queued behind it", async () => {
  const seen = []
  let started
  const begun = new Promise((resolve) => (started = resolve))
  m.configureRecheckRunner(untilStopped(seen, started))
  m.setValidationStatus(stored([close("A", "B")]))
  const running = m.revalidateAll(conn)
  await begun
  const queued = m.recheckAfterSave(await m.recheckBefore(conn, { stops: ["A"] }))
  assert.equal(m.getRecheckState().running, 2)

  // What the importer does before it replaces the feed (FileImporter resetBeforeNewUpload).
  m.setValidationStatus(null)
  await m.stopRechecks()
  await Promise.all([running, queued])
  // The whole feed's validation read its row keys from the validator, and was stopped; the queued
  // save never ran, and nothing is shown as failed.
  assert.equal(seen.length, 1)
  assert.equal(seen[0].resolveRowKeys, true)
  assert.equal(seen[0].signal.aborted, true)
  assert.equal(m.getValidationStatus(), null)
  assert.deepEqual(m.getRecheckState(), { running: 0, trials: 0, lastError: null })
})

test("a save waits 15 s for its recheck, or until it is done", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] })
  for (const [waitMs, resolvesFirst] of [
    [undefined, true],
    [null, false],
  ]) {
    let started
    const begun = new Promise((resolve) => (started = resolve))
    let finish
    m.configureRecheckRunner(
      (label, files, date) =>
        new Promise((resolve) => {
          finish = () => resolve({ ...complete([]), label, date })
          started()
        }),
    )
    m.setValidationStatus(stored([close("A", "B")]))
    const before = m.getValidationStatus()
    const pending = await m.recheckBefore(conn, { stops: ["A"] })
    let resolved = false
    const saving = m.recheckAfterSave(pending, waitMs).then(() => (resolved = true))
    await begun
    t.mock.timers.tick(14_999)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(resolved, false)
    t.mock.timers.tick(60_000)
    await new Promise((resolve) => setImmediate(resolve))
    assert.equal(resolved, resolvesFirst)
    // Still running: the report is the one from before the save.
    assert.equal(m.getValidationStatus(), before)
    assert.equal(m.getRecheckState().running, 1)
    finish()
    await saving
    await m.rechecksIdle()
    assert.deepEqual(m.getValidationStatus().outcome.notices, [])
  }
})

test("a stopped recheck marks the report it was about out of date, not failed", async () => {
  const seen = []
  let started
  const begun = new Promise((resolve) => (started = resolve))
  m.configureRecheckRunner(untilStopped(seen, started))
  m.setValidationStatus(stored([close("A", "B")]))
  const saving = m.recheckAfterSave(await m.recheckBefore(conn, { stops: ["A"] }))
  await begun
  await m.stopRechecks()
  await saving
  assert.equal(seen[0].signal.aborted, true)
  // As at import: the fixes need the rows' ids.
  assert.equal(seen[0].resolveRowKeys, true)
  const after = m.getValidationStatus()
  assert.deepEqual(after.outdated, { reason: "Rechecking an edit was stopped." })
  assert.deepEqual(after.outcome.notices, [close("A", "B")])
  assert.deepEqual(m.getRecheckState(), { running: 0, trials: 0, lastError: null })
  // With nothing running, a stop is a no-op.
  await m.stopRechecks()
  assert.equal(m.getValidationStatus(), after)
})

test("a saved fix keeps the fixes that need the whole feed, an edit by hand does not", async () => {
  const headsign = (trip, newValue) => ({
    code: "missing_recommended_field",
    severity: "WARNING",
    filename: "trips.txt",
    csvRowNumber: 2,
    notice: JSON.stringify({ filename: "trips.txt", csvRowNumber: 2, fieldName: "trip_headsign" }),
    rowKey: { trip_id: trip },
    fix: {
      description: "Use the name of the last stop.",
      edits: [
        { filename: "trips.txt", field: "trip_headsign", oldValue: null, newValue, step: 20 },
      ],
    },
  })
  const report = () => stored([headsign("T1", "Old Orchard"), headsign("T2", "Old Orchard")])
  m.configureRecheckRunner(async () => complete([headsign("T1", "New Orchard")]))
  const fixes = () =>
    m.getValidationStatus().outcome.notices.map((row) => row.fix?.edits[0].newValue ?? null)
  // The saves are rechecked together when they come while another recheck runs.
  const after = async (...saves) => {
    m.setValidationStatus(report())
    const pending = []
    for (const fix of saves) pending.push(await m.recheckBefore(conn, { trips: ["T1"] }, fix))
    await Promise.all(pending.map((item) => m.recheckAfterSave(item)))
    await m.rechecksIdle()
    assert.equal(m.getValidationStatus().outdated, undefined)
    return [fixes(), m.getValidationStatus().fixesDropped ?? false]
  }
  assert.deepEqual(await after(true), [["Old Orchard", "Old Orchard"], false])
  assert.deepEqual(await after(undefined), [[null, null], true])
  assert.deepEqual(await after(true, true, undefined), [[null, null], true])
  // Validate again finds them.
  m.configureRecheckRunner(async () =>
    complete([headsign("T1", "New Orchard"), headsign("T2", "New Orchard")]),
  )
  await m.revalidateAll(conn)
  assert.deepEqual(fixes(), ["New Orchard", "New Orchard"])
  assert.equal("fixesDropped" in m.getValidationStatus(), false)
})

test("the report keeps the coordinates the import could not read when their notices go", async () => {
  const comma = {
    code: "invalid_float",
    severity: "ERROR",
    filename: "stops.txt",
    csvRowNumber: 2,
    notice: JSON.stringify({
      filename: "stops.txt",
      csvRowNumber: 2,
      fieldName: "stop_lat",
      fieldValue: "40,7500",
    }),
    rowKey: { stop_id: "S1" },
  }
  const unread = [{ stopId: "S1", field: "stop_lat", text: "40,7500" }]
  m.setValidationStatus(stored([comma]))
  assert.equal("unread" in kept(), false)
  m.configureRecheckRunner(async () => complete([]))
  await save({ stops: ["S1"] })
  assert.deepEqual(kept().outcome.notices, [])
  assert.deepEqual(kept().unread, unread)
  // After a reload, and through Validate again.
  m.setValidationStatus(kept())
  await m.revalidateAll(conn)
  assert.deepEqual(kept().unread, unread)
  await save({ stops: ["S2"] })
  assert.deepEqual(kept().unread, unread)
  // A new import starts without them.
  m.setValidationStatus(stored([]))
  await save({ stops: ["S1"] })
  assert.equal("unread" in kept(), false)
})

test("a recheck queued just as the last one ends runs too", async () => {
  m.configureRecheckRunner(async () => complete([]))
  // The queue takes a few steps from its last look for work to its end: queue one after each.
  for (let steps = 0; steps < 12; steps++) {
    m.setValidationStatus(stored([close("A", "B")]))
    await m.revalidateAll(conn)
    for (let step = 0; step < steps; step++) await null
    const never = new Promise((resolve) => setTimeout(resolve, 2_000, "never ran").unref())
    const ran = m.revalidateAll(conn).then(() => "ran")
    assert.equal(await Promise.race([ran, never]), "ran", `${steps} steps after the last one`)
    await m.rechecksIdle()
    assert.equal(m.getRecheckState().running, 0)
  }
})

test("a recheck has the rows of ids that can be the edited trip or stop", async () => {
  const unknown = (field, parentFilename, fieldValue, filename = "stop_times.txt") => ({
    code: "foreign_key_violation",
    severity: "ERROR",
    filename,
    csvRowNumber: 9,
    notice: JSON.stringify({
      childFieldName: field,
      childFilename: filename,
      csvRowNumber: 9,
      fieldValue,
      parentFieldName: field,
      parentFilename,
    }),
  })
  const notices = [
    unknown("trip_id", "trips.txt", "t1"),
    unknown("trip_id", "trips.txt", "t1"),
    unknown("trip_id", "trips.txt", "0042"),
    unknown("trip_id", "trips.txt", "t9"),
    unknown("trip_id", "trips.txt", "iσ"),
    unknown("stop_id", "stops.txt", "s1"),
    unknown("stop_id", "stops.txt", "7.0"),
    unknown("stop_id", "stops.txt", "t2"),
    unknown("trip_id", "trips.txt", "s2"),
    unknown("parent_station", "stops.txt", "S1", "stops.txt"),
    close("s1", "s2"),
  ]
  const source = (file, ...columns) => ({ file, columns, query: "SELECT 1" })
  const sources = {
    stops: source("stops.txt", "stop_id"),
    trips: source("trips.txt", "trip_id"),
    stop_times: source("stop_times.txt", "trip_id", "stop_id"),
  }
  const subFeed = async (seeds) => {
    const none = { stops: [], trips: [], routes: [], services: [], shapes: [], pathways: [] }
    const scope = { seeds: { ...none, ...seeds }, before: null }
    const { filter, affected } = await m.expandAffected(conn, scope, sources, notices)
    return [filter.trips, filter.markerStops, [...affected.trips], [...affected.stops]]
  }
  assert.deepEqual(await subFeed({ trips: ["T1", "42"] }), [
    ["T1", "42", "t1", "0042"],
    [],
    ["T1", "42"],
    [],
  ])
  assert.deepEqual(await subFeed({ stops: ["S1", "007"] }), [
    [],
    ["S1", "007", "s1", "7.0"],
    [],
    ["S1", "007"],
  ])
  assert.deepEqual(await subFeed({ trips: ["T2"], stops: ["S2"] }), [
    ["T2"],
    ["S2"],
    ["T2"],
    ["S2"],
  ])
  assert.deepEqual(await subFeed({ trips: ["İΣ"] }), [["İΣ", "iσ"], [], ["İΣ"], []])
})
