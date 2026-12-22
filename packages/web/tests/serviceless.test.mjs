// Round 6: a calendar notice about a service of calendar.txt or calendar_dates.txt always lands on the
// route-less service panel, also when the feed has no trips (core-types: no trips.txt; core-types+: a
// trips.txt with its header only), and the strip shows a date it cannot read as written.
//   - the import keeps the calendar files of a feed without trips.txt (they needed trips.txt, so a
//     feed without it imported no calendar and its services had no link);
//   - /routes/service?selectedServiceId=<id> without a route is not sent to /routes/info when the
//     feed has no trips; every other visit is, as before;
//   - the strip's marks carry the values the notices name, and a date it cannot show as a date (or a
//     calendar_dates.txt row its lists do not show) is shown as written in the feed, marked.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
const stub = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`
const bundle = async (contents, resolveDir = `${src}/lib`) => {
  const result = await build({
    stdin: { contents, resolveDir, loader: "ts" },
    bundle: true,
    format: "esm",
    platform: "browser",
    write: false,
    alias: { "@": src },
    external: [
      "@duckdb/duckdb-wasm",
      "jszip",
      "react",
      "@gtfs-viz/duckdb-client",
      "@gtfs-viz/duckdb-client/*",
    ],
    define: { "import.meta.env": JSON.stringify({ DEV: false }) },
    logLevel: "silent",
  })
  const code = Buffer.from(result.outputFiles[0].contents)
    .toString("utf8")
    .replace(
      /from ?"@duckdb\/duckdb-wasm"/g,
      `from "${stub("export const DuckDBDataProtocol={BROWSER_FILEREADER:2};export default {}")}"`,
    )
    .replace(/from ?"jszip"/g, `from "${stub("export default class JSZip{}")}"`)
    .replace(
      /from ?"@gtfs-viz\/duckdb-client(\/[a-z-]+)?"/g,
      `from "${stub("export const importGtfs=()=>{};export const createExtensionClient=()=>({})")}"`,
    )
    .replace(
      /from ?"react"/g,
      `from "${stub("export const useSyncExternalStore=(s,g)=>g();export default {}")}"`,
    )
  return import(stub(code))
}

const ingestion = await bundle(`export * from "@/lib/gtfs-ingestion/client"`)
// The module is new in round 6: a missing one fails its tests, not the file.
const access = await bundle(`export * from "@/lib/serviceRouteAccess"`).catch((error) => ({
  serviceRouteRedirect: () => assert.fail(`lib/serviceRouteAccess.ts: ${error.message}`),
}))
const m = await bundle(`export * from "@/lib/gtfs-validation/fieldMarks"`)
const c = await bundle(`export * from "@/lib/serviceCalendar"`)

// ---- the import keeps the calendar files of a feed without trips.txt ----------------------------

const CORE_TYPES = ["stops.txt", "routes.txt", "pathways.txt", "calendar.txt", "calendar_dates.txt"]

test("a feed without trips.txt imports its calendar files", () => {
  const chosen = ingestion.normalizeGTFSImportSelection(undefined, CORE_TYPES)
  assert.equal(chosen["calendar.txt"], true)
  assert.equal(chosen["calendar_dates.txt"], true)
  assert.equal(chosen["trips.txt"], false)
  // Without routes.txt either.
  const bare = ingestion.normalizeGTFSImportSelection(undefined, ["stops.txt", "calendar.txt"])
  assert.equal(bare["calendar.txt"], true)
})

test("with trips.txt in the feed, the calendar files still go with it", () => {
  const files = [...CORE_TYPES, "trips.txt"]
  assert.equal(ingestion.normalizeGTFSImportSelection(undefined, files)["calendar.txt"], true)
  // Unticked trips.txt (or routes.txt, which trips.txt needs): no calendar, as before.
  for (const leftOut of ["trips.txt", "routes.txt"]) {
    const chosen = ingestion.normalizeGTFSImportSelection({ [leftOut]: false }, files)
    assert.equal(chosen["calendar.txt"], false, leftOut)
    assert.equal(chosen["calendar_dates.txt"], false, leftOut)
    const unticked = ingestion.updateGTFSImportSelection({}, leftOut, false, files)
    assert.equal(unticked["calendar.txt"], false, `unticking ${leftOut}`)
  }
  // Ticking a calendar file back ticks what it needs.
  const back = ingestion.updateGTFSImportSelection(
    { "trips.txt": false, "calendar.txt": false },
    "calendar.txt",
    true,
    files,
  )
  assert.equal(back["trips.txt"], true)
  assert.equal(back["calendar.txt"], true)
})

test("without trips.txt, unticking routes.txt keeps the calendar files; unticking them drops them", () => {
  const chosen = ingestion.updateGTFSImportSelection({}, "routes.txt", false, CORE_TYPES)
  assert.equal(chosen["calendar.txt"], true)
  const off = ingestion.updateGTFSImportSelection({}, "calendar.txt", false, CORE_TYPES)
  assert.equal(off["calendar.txt"], false)
  assert.equal(off["calendar_dates.txt"], true)
})

// ---- /routes/service without a route, in a feed with no trips ----------------------------------

test("a service on its own is opened in a feed with no trips; other visits go to Info as before", () => {
  const r = access.serviceRouteRedirect
  assert.equal(r({ selectedServiceId: "SV2" }, false), null, "the service panel, no trips")
  assert.equal(r({ selectedServiceId: "SV2" }, true), null)
  assert.equal(r({ selectedRouteId: "R1", selectedServiceId: "SV2" }, true), null)
  assert.equal(r({}, true), null)
  assert.deepEqual(r({}, false), { to: "/routes/info", search: { selectedRouteId: undefined } })
  assert.deepEqual(r({ selectedRouteId: "R1" }, false), {
    to: "/routes/info",
    search: { selectedRouteId: "R1" },
  })
  assert.deepEqual(r({ selectedRouteId: "R1", selectedServiceId: "SV2" }, false), {
    to: "/routes/info",
    search: { selectedRouteId: "R1" },
  })
  assert.deepEqual(r({ selectedServiceId: "" }, false), {
    to: "/routes/info",
    search: { selectedRouteId: undefined },
  })
})

// ---- the strip shows a date it cannot read as written --------------------------------------------

const notice = (code, fields = {}, extra = {}) => ({
  code,
  severity: extra.severity ?? "ERROR",
  filename: fields.filename ?? null,
  csvRowNumber: fields.csvRowNumber ?? null,
  notice: JSON.stringify(fields),
  ...(extra.rowKey ? { rowKey: extra.rowKey } : {}),
})
const cal = (row) =>
  c.serviceCalendar({
    service_id: "SV",
    monday: 1,
    tuesday: 1,
    wednesday: 1,
    thursday: 1,
    friday: 1,
    saturday: 1,
    sunday: 1,
    start_date: "20260101",
    end_date: "20271231",
    ...row,
  })

test("a GTFS date is eight ASCII digits of a real day", () => {
  for (const good of ["20260101", "20280229"]) assert.equal(c.isGtfsDate(good), true, good)
  for (const bad of [
    "20260229",
    "2026-12-31",
    "+0240101",
    "20271301",
    "2026010",
    "２０２６0101",
    "",
  ])
    assert.equal(c.isGtfsDate(bad), false, bad)
  assert.equal(c.isGtfsDate(null), false)
})

test("calendar.txt: a marked date the strip cannot show is shown as written", () => {
  const marks = m.calendarMarks([
    notice("invalid_date", {
      filename: "calendar.txt",
      csvRowNumber: 3,
      fieldName: "start_date",
      fieldValue: "20240230",
    }),
    notice("invalid_date", {
      filename: "calendar.txt",
      csvRowNumber: 3,
      fieldName: "end_date",
      fieldValue: "2026-12-31",
    }),
  ])
  assert.deepEqual([...marks.fields].sort(), ["end_date", "start_date"])
  const shown = m.calendarAsWritten(cal({ start_date: "20240230", end_date: "2026-12-31" }), marks)
  // 2026-12-31 reads as a date with its dashes: shown as written, not as "31 Dec 2026".
  assert.deepEqual(shown.dates, { start_date: "20240230", end_date: "2026-12-31" })
  assert.deepEqual(shown.rows, [])
  // Digits of other scripts.
  const wide = m.calendarMarks([
    notice("invalid_date", {
      filename: "calendar.txt",
      csvRowNumber: 2,
      fieldName: "start_date",
      fieldValue: "２０２６0101",
    }),
  ])
  assert.deepEqual(m.calendarAsWritten(cal({ start_date: "２０２６0101" }), wide).dates, {
    start_date: "２０２６0101",
  })
})

test("a marked date that is a date, or a notice that carries no value, is shown as before", () => {
  const expired = m.calendarMarks([
    notice("expired_calendar", { serviceId: "SV", csvRowNumber: 2 }, { severity: "WARNING" }),
  ])
  assert.deepEqual(m.calendarAsWritten(cal({}), expired), { dates: {}, rows: [] })
  const missing = m.calendarMarks([
    notice("missing_required_field", {
      filename: "calendar.txt",
      csvRowNumber: 2,
      fieldName: "end_date",
    }),
  ])
  assert.deepEqual(m.calendarAsWritten(cal({ end_date: null }), missing), { dates: {}, rows: [] })
  assert.deepEqual(m.calendarAsWritten(cal({}), null), { dates: {}, rows: [] })
  // The value a notice carries but the row no longer has (an edit since): the row's own.
  const stale = m.calendarMarks([
    notice("invalid_date", {
      filename: "calendar.txt",
      csvRowNumber: 2,
      fieldName: "end_date",
      fieldValue: "2026-12-31",
    }),
  ])
  assert.deepEqual(m.calendarAsWritten(cal({ end_date: "20261231" }), stale).dates, {})
})

test("calendar_dates.txt: a date that is no date marks its entry in the lists, as written", () => {
  const marks = m.calendarMarks([
    notice("invalid_date", {
      filename: "calendar_dates.txt",
      csvRowNumber: 4,
      fieldName: "date",
      fieldValue: "2026010",
    }),
  ])
  assert.deepEqual([...marks.fields], ["exceptions"])
  assert.deepEqual([...marks.dates], ["2026010"])
  const calendar = c.serviceCalendar({
    service_id: "SV",
    added_exception_dates: "20260229,2026010",
    start_date: "20260101",
    end_date: "20271231",
  })
  assert.deepEqual(calendar.added, ["2026010", "20260229"])
  // Listed: the lists show it (as written), nothing more to add.
  assert.deepEqual(m.calendarAsWritten(calendar, marks), { dates: {}, rows: [] })
})

test("calendar_dates.txt: a row the lists do not show is shown as written, with its row", () => {
  const calendar = c.serviceCalendar({
    service_id: "SV",
    added_exception_dates: "20260229,2026010",
    start_date: "20260101",
    end_date: "20271231",
  })
  // exception_type 3: neither added nor removed, so in neither list.
  const keyed = m.calendarMarks([
    notice(
      "unexpected_enum_value",
      {
        filename: "calendar_dates.txt",
        csvRowNumber: 3,
        fieldName: "exception_type",
        fieldValue: 3,
      },
      { rowKey: { service_id: "SV", date: "20280229" } },
    ),
  ])
  assert.deepEqual(m.calendarAsWritten(calendar, keyed).rows, [
    { file: "calendar_dates.txt", row: 3, column: "exception_type", value: "3", date: "20280229" },
  ])
  const bare = m.calendarMarks([
    notice("unexpected_enum_value", {
      filename: "calendar_dates.txt",
      csvRowNumber: 3,
      fieldName: "exception_type",
      fieldValue: 3,
    }),
  ])
  assert.deepEqual(m.calendarAsWritten(calendar, bare).rows, [
    { file: "calendar_dates.txt", row: 3, column: "exception_type", value: "3", date: null },
  ])
  // A date the lists do not have (its row has another type), as written.
  const date = m.calendarMarks([
    notice("invalid_date", {
      filename: "calendar_dates.txt",
      csvRowNumber: 5,
      fieldName: "date",
      fieldValue: "2026-13-01",
    }),
  ])
  assert.deepEqual(m.calendarAsWritten(calendar, date).rows, [
    { file: "calendar_dates.txt", row: 5, column: "date", value: "2026-13-01", date: "2026-13-01" },
  ])
})

// ---- review round 7, R7-1: calendar_dates.txt dates as written -----------------------------------

const listed = () =>
  c.serviceCalendar({
    service_id: "SV",
    start_date: "20260101",
    end_date: "20271231",
    added_exception_dates: "20260301,2026-12-25,20261225T00",
    removed_exception_dates: "2026-13-01,20260704",
  })

test("calendar_dates.txt: a date that is no GTFS date is listed as the feed has it", () => {
  const calendar = listed()
  // Not "20261225" (2026-12-25) nor "20261301" (2026-13-01): the text, sorted as text.
  assert.deepEqual(calendar.added, ["2026-12-25", "20260301", "20261225T00"])
  assert.deepEqual(calendar.removed, ["2026-13-01", "20260704"])
})

test("calendar_dates.txt: the dates a notice names are marked as listed", () => {
  const calendar = listed()
  const marks = m.calendarMarks([
    notice("invalid_date", {
      filename: "calendar_dates.txt",
      csvRowNumber: 5,
      fieldName: "date",
      fieldValue: "2026-12-25",
    }),
    notice("invalid_date", {
      filename: "calendar_dates.txt",
      csvRowNumber: 6,
      fieldName: "date",
      fieldValue: "2026-13-01",
    }),
  ])
  assert.deepEqual(m.markedExceptionDates(calendar, marks), ["2026-12-25", "2026-13-01"])
  // Listed, so no extra row.
  assert.deepEqual(m.calendarAsWritten(calendar, marks), { dates: {}, rows: [] })
  // A valid date the validator names typed (2026-07-04) marks its listed value.
  const typed = m.calendarMarks([
    notice(
      "missing_required_field",
      { filename: "calendar_dates.txt", csvRowNumber: 7, fieldName: "exception_type" },
      { rowKey: { service_id: "SV", date: "2026-07-04" } },
    ),
  ])
  assert.deepEqual(m.markedExceptionDates(calendar, typed), ["20260704"])
  assert.deepEqual(m.markedExceptionDates(calendar, null), [])
  // A gap marks the removed dates inside it, as listed.
  const gap = m.calendarMarks([
    notice("big_gap_in_service", {
      serviceId: "SV",
      gapStartDate: "20260701",
      gapEndDate: "20260710",
      gapDurationDays: 9,
    }),
  ])
  assert.deepEqual(m.markedExceptionDates(calendar, gap), ["20260704"])
})

// ---- review round 7, R7-2: what the import details say each file needs ---------------------------

const CALENDAR_ALONE = "optional, for the service pages (this feed has no trips.txt)"

test("the import details: calendar files without trips.txt are optional, not required", () => {
  const needs = (name, files) => ingestion.importFileNeeds(name, files)
  assert.equal(needs("stops.txt", CORE_TYPES), "required for GTFS Viz")
  assert.equal(needs("calendar.txt", CORE_TYPES), CALENDAR_ALONE)
  assert.equal(needs("calendar_dates.txt", CORE_TYPES), CALENDAR_ALONE)
  assert.equal(needs("calendar.txt", ["stops.txt", "calendar.txt"]), CALENDAR_ALONE)
  assert.equal(needs("routes.txt", CORE_TYPES), "requires stops.txt")
  assert.equal(needs("pathways.txt", CORE_TYPES), "requires stops.txt")
  assert.equal(needs("trips.txt", CORE_TYPES), "not in this feed")
  // With trips.txt, as before.
  const files = [...CORE_TYPES, "trips.txt"]
  assert.equal(needs("calendar.txt", files), "requires routes.txt, trips.txt")
  assert.equal(needs("calendar_dates.txt", files), "requires routes.txt, trips.txt")
  assert.equal(
    needs("calendar.txt", ["stops.txt", "trips.txt", "calendar.txt"]),
    "requires routes.txt (not in this feed)",
  )
  assert.equal(
    needs("trips.txt", ["stops.txt", "trips.txt"]),
    "requires routes.txt (not in this feed)",
  )
})

// ---- Round 8, R8-1: First and Last date of a service with no calendar.txt row ----------------------

// A service made only of calendar_dates.txt: the row the services query returns. first_/last_exception_date
// are MIN/MAX of the date text, so they can be a value that is no GTFS date ("2026-13-01" sorts before
// "20260301"); the strip must not take them.
const only = (added, removed = [], over = {}) =>
  c.serviceCalendar({
    service_id: "SVO",
    start_date: null,
    end_date: null,
    added_exception_dates: added.length ? added.join(",") : null,
    removed_exception_dates: removed.length ? removed.join(",") : null,
    first_exception_date: [...added, ...removed].sort()[0] ?? null,
    last_exception_date: [...added, ...removed].sort().at(-1) ?? null,
    ...over,
  })

test("dates only: First and Last date are the earliest and latest valid dates, not text order", () => {
  // SVO of the r8 probe feed: 2026-13-01 sorts before every digit date.
  const svo = only(["20260301", "20260704"], ["2026-13-01"])
  assert.equal(svo.datesOnly, true)
  assert.equal(svo.start, "20260301", "not 20261301")
  assert.equal(svo.end, "20260704")
  assert.equal(svo.datesAsWritten, false)
  // SVP: 2026-12-25 is no GTFS date, so it is neither the first nor the last date.
  const svp = only(["20260301", "2026-12-25"])
  assert.equal(svp.start, "20260301")
  assert.equal(svp.end, "20260301", "the one valid date is both")
  // Date order of valid dates, whatever the order of the lists and the kind of exception.
  const mixed = only(["20261225", "20260105"], ["20260630", "20260229", "20261301"])
  assert.equal(mixed.start, "20260105")
  assert.equal(mixed.end, "20261225")
  // A value the database typed as a date is a date.
  const typed = only([], [], {
    added_exception_dates: "2026-12-25",
    first_exception_date: "2026-12-25",
    last_exception_date: "2026-12-25",
  })
  assert.equal(typed.datesAsWritten, true, "dashes are not a GTFS date")
  assert.equal(typed.start, "2026-12-25")
})

test("dates only: with no valid date, First and Last are the values as written", () => {
  const none = only(["2026-12-25", "2026010"], ["2026-13-01"])
  assert.equal(none.datesOnly, true)
  assert.equal(none.datesAsWritten, true)
  assert.equal(none.start, "2026-12-25", "the first listed value, as written (not 20261225)")
  assert.equal(none.end, "2026010")
  const one = only(["2026-13-01"])
  assert.deepEqual([one.start, one.end, one.datesAsWritten], ["2026-13-01", "2026-13-01", true])
  // Never rewritten into digits.
  const dashed = only([], ["2026-12-25"])
  assert.equal(dashed.start, "2026-12-25")
})

test("a service with a calendar.txt row keeps its own Start and End", () => {
  const withRow = cal({
    added_exception_dates: "2026-13-01,20260301",
    first_exception_date: "2026-13-01",
  })
  assert.equal(withRow.datesOnly, false)
  assert.equal(withRow.start, "20260101")
  assert.equal(withRow.end, "20271231")
  assert.equal(withRow.datesAsWritten, false)
})

test("dates only: a notice that names the value shown as First/Last marks it", () => {
  const named = (value) =>
    m.calendarMarks([
      notice("invalid_date", {
        filename: "calendar_dates.txt",
        csvRowNumber: 3,
        fieldName: "date",
        fieldValue: value,
      }),
    ])
  const none = only(["2026-12-25", "2026010"], ["2026-13-01"])
  const marks = named("2026-12-25")
  assert.deepEqual(m.datesOnlyMarked(none, marks), { start_date: true, end_date: false })
  assert.deepEqual(m.datesOnlyMarked(none, named("2026010")), { start_date: false, end_date: true })
  assert.deepEqual(m.datesOnlyMarked(none, named("2026-13-01")), {
    start_date: false,
    end_date: false,
  })
  assert.deepEqual(m.datesOnlyMarked(none, null), { start_date: false, end_date: false })
  // Valid First/Last dates are not marked because some other date of the service is.
  const svo = only(["20260301", "20260704"], ["2026-13-01"])
  assert.deepEqual(m.datesOnlyMarked(svo, named("2026-13-01")), {
    start_date: false,
    end_date: false,
  })
  // A service with a calendar.txt row: nothing here.
  assert.deepEqual(m.datesOnlyMarked(cal({}), marks), { start_date: false, end_date: false })
})
