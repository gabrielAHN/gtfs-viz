// The fixes of validation notices, the parts without a database: which edits the app can make and which
// notices get a fix (src/lib/gtfs-validation/fixes.ts), the Edits page's `fix` parameter and words
// (fixText.ts), what a save has the recheck read and what a check says (src/lib/duckdb/DataEditing/
// fixEdits.ts). The edits themselves run in DuckDB-WASM in gtfs-fixes-wasm.test.mjs.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
const stubs = {
  react: "export const useSyncExternalStore = (subscribe, get) => get()",
  "@/lib/extensions": "export const downloaded = async () => ({ refresh: async () => {} })",
}
const bundled = await build({
  stdin: {
    contents: `
      export * from "@/lib/gtfs-validation/fixes"
      export * from "@/lib/gtfs-validation/fixText"
      export { noticeKey } from "@/lib/gtfs-validation/noticeKey"
      export { columnLabel } from "@/lib/gtfs-validation/fieldLabels"
      export { otherFieldsOf } from "@/lib/duckdb/DataEditing/otherFields"
      export { compareReports, fixSeeds, MAX_RECHECK_SEEDS } from "@/lib/duckdb/DataEditing/fixEdits"
    `,
    resolveDir: src,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
  define: { "import.meta.env": JSON.stringify({ DEV: false }) },
  plugins: [
    {
      name: "stubs",
      setup(b) {
        b.onResolve({ filter: /^(react|@\/lib\/extensions)$/ }, ({ path }) => ({
          path,
          namespace: "stub",
        }))
        b.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({
          contents: stubs[path],
          loader: "js",
        }))
      },
    },
  ],
})
const code = Buffer.from(bundled.outputFiles[0].contents).toString("base64")
const m = await import(`data:text/javascript;base64,${code}`)

const notice = (code_, filename, row, extra = {}) => ({
  code: code_,
  severity: "WARNING",
  filename,
  csvRowNumber: row,
  notice: JSON.stringify({ filename, csvRowNumber: row }),
  ...extra,
})
const fixRow = (row, filename, field, key, extra = {}) => ({
  step: 10,
  code: row.code,
  notice: row.notice,
  filename,
  csv_row_number: 2n,
  field,
  old_value: "a",
  new_value: "b",
  description: "Fix it.",
  key,
  ...extra,
})
const withFix = (row, edits) => ({ ...row, fix: { description: "Fix it.", edits } })
const edit = (filename, key, field = "stop_name", extra = {}) => ({
  filename,
  key,
  field,
  oldValue: "a",
  newValue: "b",
  step: 10,
  ...extra,
})

test("the app edits the values of its files' rows, not their ids", () => {
  for (const [filename, field] of [
    ["stops.txt", "stop_name"],
    // No form edits it: other_fields holds it.
    ["stops.txt", "stop_desc"],
    ["pathways.txt", "max_slope"],
    ["routes.txt", "route_color"],
    ["trips.txt", "trip_headsign"],
    ["stop_times.txt", "arrival_time"],
    ["calendar.txt", "start_date"],
    // A deleted row.
    ["calendar.txt", null],
  ]) {
    assert.equal(m.canEditInApp(filename, field), true, `${filename} ${field}`)
  }
  for (const [filename, field] of [
    ["stops.txt", "stop_id"],
    ["stop_times.txt", "stop_sequence"],
    // The app does not keep edits of it (StopTimesView).
    ["stop_times.txt", "timepoint"],
    ["trips.txt", null],
    ["shapes.txt", "shape_dist_traveled"],
    ["calendar_dates.txt", "exception_type"],
    ["agency.txt", "agency_name"],
  ]) {
    assert.equal(m.canEditInApp(filename, field), false, `${filename} ${field}`)
  }
})

test("a notice gets its fix when the app can make every edit of it", () => {
  const name = notice("mixed_case_recommended_field", "stops.txt", 2)
  const both = notice("same_stop_and_route_url", "stops.txt", 3)
  const half = notice("stop_time_timepoint_without_times", "stop_times.txt", 4)
  const unread = notice("invalid_color", "routes.txt", 2)
  const elsewhere = notice("foreign_key_violation", "trips.txt", 9)
  const none = notice("unused_station", "stops.txt", 5)
  const idle = notice("service_has_no_active_day_of_the_week", "calendar.txt", 4)
  const copy = notice("duplicate_key", "calendar.txt", null, {
    notice: JSON.stringify({
      filename: "calendar.txt",
      fieldName1: "service_id",
      fieldValue1: "S2",
      newCsvRowNumber: 4,
      oldCsvRowNumber: 3,
    }),
  })
  const notices = [name, both, half, unread, elsewhere, none, idle, copy]
  const count = m.attachFixes(notices, [
    fixRow(name, "stops.txt", "stop_name", { stop_id: "S1" }),
    fixRow(both, "stops.txt", "stop_url", { stop_id: "S2" }),
    fixRow(both, "routes.txt", "route_url", { route_id: "R1" }, { new_value: null }),
    // The app can make the first edit only: half a fix fixes nothing.
    fixRow(half, "stop_times.txt", "arrival_time", { trip_id: "T1", stop_sequence: "1" }),
    fixRow(half, "stop_times.txt", "timepoint", { trip_id: "T1", stop_sequence: "1" }),
    // A row the validator could not read: known when it is the notice's own, by the notice's ids.
    fixRow(unread, "routes.txt", "route_color", null),
    fixRow(elsewhere, "stops.txt", "stop_name", null),
    fixRow(idle, "calendar.txt", null, { service_id: "S1" }),
    // Deleting service S2 would delete the row it is a copy of too.
    fixRow(copy, "calendar.txt", null, { service_id: "S2" }),
  ])
  assert.equal(count, 4)
  assert.deepEqual(
    notices.map((row) => row.fix?.edits.length ?? 0),
    [1, 2, 0, 1, 0, 0, 1, 0],
  )
  assert.deepEqual(both.fix.edits[1], {
    filename: "routes.txt",
    key: { route_id: "R1" },
    field: "route_url",
    oldValue: "a",
    newValue: null,
    step: 10,
  })
  assert.equal("key" in unread.fix.edits[0], false)
})

test("a notice has no fix in a row whose id another row has", () => {
  const about = (code_, filename, row, fields, extra) =>
    notice(code_, filename, row, {
      notice: JSON.stringify({ filename, csvRowNumber: row, ...fields }),
      ...extra,
    })
  const twoRows = (filename, fieldName1, fieldValue1) =>
    notice("duplicate_key", filename, null, {
      notice: JSON.stringify({ filename, fieldName1, fieldValue1 }),
    })
  // [notice, the validator's key of its row (null: a row it could not read), the field, whether it has a fix]
  const cases = [
    // Two stops with one id: the one with capitals and the other one.
    [about("mixed_case_recommended_field", "stops.txt", 3), { stop_id: "S2" }, "stop_name", false],
    [about("mixed_case_recommended_field", "stops.txt", 4), { stop_id: "S2" }, "stop_name", false],
    // One stop with two notices.
    ...[
      ["mixed_case_recommended_field", "stop_name"],
      ["same_name_and_description_for_stop", "stop_desc"],
    ].map(([code_, field]) => [
      about(code_, "stops.txt", 5, {}, { rowKey: { stop_id: "S3" } }),
      { stop_id: "S3" },
      field,
      true,
    ]),
    [twoRows("stops.txt", "stop_id", "S2")],
    // The same id in another file, and one stop time of two trips and two of one trip.
    [about("invalid_url", "routes.txt", 2), { route_id: "S2" }, "route_url", true],
    ...[
      [2, "T1", "2", false],
      [3, "T1", "3", true],
      [4, "T2", "2", true],
    ].map(([row, trip_id, stop_sequence, fixed]) => [
      about("missing_trip_edge", "stop_times.txt", row),
      { trip_id, stop_sequence },
      "arrival_time",
      fixed,
    ]),
    [twoRows("stop_times.txt", "trip_id,stop_sequence", "T1,2")],
    // The validator read only one of two rows with one id, so there is no duplicate_key: the color of the
    // other one has its id from the file.
    [about("route_long_name", "routes.txt", 6), { route_id: "R1" }, "route_long_name", false],
    [
      about("invalid_color", "routes.txt", 7, {}, { rowKey: { route_id: "R1" } }),
      null,
      "route_color",
      false,
    ],
    [
      about("invalid_color", "routes.txt", 8, {}, { rowKey: { route_id: "R2" } }),
      null,
      "route_color",
      true,
    ],
    // The app has a stop_sequence as an integer, and does not find the row when it is none.
    ...[
      [9, "T4", "003", true],
      [10, "T5", "04", false],
      [14, "T6", "0x10", false],
      [15, "T7", "99999999999", false],
    ].map(([row, trip_id, stop_sequence, fixed]) => [
      about(
        "invalid_time",
        "stop_times.txt",
        row,
        {},
        { rowKey: { trip_id, stop_id: "S1", stop_sequence } },
      ),
      null,
      "arrival_time",
      fixed,
    ]),
    [
      about("missing_trip_edge", "stop_times.txt", 11),
      { trip_id: "T5", stop_sequence: "4" },
      "arrival_time",
      false,
    ],
    // The other route R3 has no notice and no fix: it is in `twins`.
    [
      about("invalid_color", "routes.txt", 12, {}, { rowKey: { route_id: "R3" } }),
      null,
      "route_color",
      false,
    ],
  ]
  const notices = cases.map(([row]) => row)
  const rows = cases.flatMap(([row, key, field]) =>
    field ? [fixRow(row, row.filename, field, key, { csv_row_number: row.csvRowNumber })] : [],
  )
  const wanted = cases.map(([, , , fixed]) => fixed === true)
  // The ids to look for: of the rows with a fix that have no key.
  assert.deepEqual(m.unreadIds("routes.txt", notices, rows), ["R1", "R2", "R3"])
  assert.deepEqual(m.unreadIds("stop_times.txt", notices, rows), ["T4,3", "T5,4"])
  assert.deepEqual(m.unreadIds("stops.txt", notices, rows), [])
  const twins = [{ filename: "routes.txt", csv_row_number: 13n, key: { route_id: "R3" } }]
  m.attachFixes(notices, rows, twins)
  assert.deepEqual(
    notices.map((row) => m.isFixable(row, [])),
    wanted,
  )
  const t4 = notices.find((row) => row.rowKey?.trip_id === "T4")
  assert.deepEqual(m.fixEditsOf(t4)[0].key, { trip_id: "T4", stop_sequence: "3" })
})

test("a notice is fixable when its rows are known and in the open feed", () => {
  const own = withFix(notice("invalid_color", "routes.txt", 2), [
    edit("routes.txt", undefined, "route_color"),
  ])
  assert.equal(m.fixEditsOf(own), null)
  assert.equal(m.isFixable(own, []), false)
  const keyed = { ...own, rowKey: { route_id: "R1", agency_id: "A" } }
  assert.deepEqual(m.fixEditsOf(keyed)[0].key, { route_id: "R1" })
  assert.equal(m.isFixable(keyed, []), true)
  assert.equal(m.isFixable(keyed, ["routes.txt"]), false, "left out of the import")
  assert.equal(m.isFixable(keyed, ["shapes.txt"]), true)
  assert.equal(m.isFixable({ ...own, rowKey: { route_id: "" } }, []), false, "no id")
  assert.equal(m.isFixable(notice("unused_station", "stops.txt", 5), []), false)
})

test("the Edits page's fix parameter: a notice's key or all", () => {
  const one = withFix(notice("a_code", "stops.txt", 2), [edit("stops.txt", { stop_id: "S1" })])
  const two = withFix(notice("b_code", "routes.txt", 3), [
    edit("routes.txt", { route_id: "R1" }, "route_url"),
  ])
  const three = notice("c_code", "stops.txt", 4)
  const notices = [one, two, three]
  const key = m.noticeKey(one)
  assert.equal(m.fixSearch("all"), "all")
  assert.equal(m.fixSearch(key), key)
  for (const bad of ["", "ALL", "../x", "<b>", 3, null, undefined, ["all"]]) {
    assert.equal(m.fixSearch(bad), undefined, String(bad))
  }
  assert.deepEqual(m.noticesToFix(notices, "all"), [one, two])
  assert.deepEqual(m.noticesToFix(notices, "all", ["routes.txt"]), [one])
  assert.deepEqual(m.noticesToFix(notices, key), [one])
  assert.deepEqual(m.noticesToFix(notices, m.noticeKey(three)), [], "it has no fix")
  assert.deepEqual(m.noticesToFix(notices, undefined), [])
  assert.deepEqual(m.noticesToFix(null, "all"), [])
})

test("a fix's column has the notices' words", () => {
  for (const [column, label] of [
    ["stop_desc", "Stop Description"],
    ["stop_url", "Stop URL"],
    ["arrival_time", "Arrival"],
    ["trip_headsign", "Headsign"],
    ["pathway_mode", "Pathway Type"],
    ["length", "Length"],
    // No notice has it.
    ["continuous_drop_off", "Continuous Drop Off"],
  ]) {
    assert.equal(m.columnLabel(column), label)
  }
})

test("an Edit row's other fields", () => {
  const fields = [
    { field: "stop_desc", value: null },
    { field: "stop_code", value: "12" },
  ]
  const values = { stop_desc: null, stop_code: "12" }
  assert.deepEqual(m.otherFieldsOf({ stop_id: "S1", other_fields: values }), fields)
  // As Arrow gives a map.
  assert.deepEqual(m.otherFieldsOf({ other_fields: { toJSON: () => values } }), fields)
  assert.deepEqual(m.otherFieldsOf({ stop_id: "S1", other_fields: null }), [])
  assert.deepEqual(m.otherFieldsOf({ stop_id: "S1" }), [], "a table no fix added the column to")
  assert.deepEqual(m.otherFieldsOf(undefined), [])
})

test("the words for a plan", () => {
  const stop = edit("stops.txt", { stop_id: "S1" })
  const stopTime = edit("stop_times.txt", { trip_id: "T1", stop_sequence: "3" }, "arrival_time")
  assert.equal(m.editRowLabel(stop), "stop S1")
  assert.equal(m.editRowLabel(stopTime), "trip T1, sequence 3")
  assert.equal(m.planText({ edits: [stop] }), "1 edit in stops.txt")
  assert.equal(
    m.planText({ edits: [stop, stop, stopTime] }),
    "3 edits in stops.txt and stop_times.txt",
  )
  assert.equal(
    m.planText({ edits: [stop, edit("routes.txt", { route_id: "R" }), stopTime] }),
    "3 edits in stops.txt, routes.txt and stop_times.txt",
  )
  const skipped = ["B.", "A.", "B."].map((reason) => ({ notice: null, reason }))
  assert.deepEqual(m.skippedLines({ skipped }), ["2 notices: B.", "1 notice: A."])

  // Capitals hide how a name is spelled.
  const name = { ...stop, codes: ["mixed_case_recommended_field"] }
  const other = { ...stop, codes: ["same_name_and_description_for_stop"] }
  assert.equal(m.spellingNote({ edits: [other] }), null)
  assert.equal(
    m.spellingNote({ edits: [name, other] }),
    "For 1 name the fix is the likeliest spelling: check it before you save.",
  )
  assert.equal(
    m.spellingNote({ edits: Array.from({ length: 1200 }, () => name) }),
    "For 1,200 names the fix is the likeliest spelling: check them before you save.",
  )
})

test("the words for a check", () => {
  const check = (extra) => m.checkText({ fixed: 0, left: 0, added: [], alsoFixed: 0, ...extra })
  assert.deepEqual(check({ fixed: 1 }), {
    good: true,
    lines: ["Validation no longer finds this notice and finds nothing new."],
  })
  assert.deepEqual(check({ fixed: 12_000, alsoFixed: 1 }), {
    good: true,
    lines: [
      "Validation no longer finds these 12,000 notices and finds nothing new.",
      "1 other notice is gone too.",
    ],
  })
  assert.deepEqual(check({ left: 1 }), {
    good: false,
    lines: ["Validation still finds this notice and finds nothing new."],
  })
  const added = [
    { code: "stop_without_location", severity: "ERROR", count: 2 },
    { code: "unknown_column", severity: "INFO", count: 1 },
  ]
  assert.deepEqual(check({ fixed: 3, left: 2, alsoFixed: 4, added }), {
    good: false,
    lines: [
      "Validation still finds 2 of these 5 notices.",
      "4 other notices are gone too.",
      "It finds these new: Stop without location (2), Unknown column (1).",
    ],
  })
  assert.equal(check({ fixed: 1, added: added.slice(1) }).good, true, "an info is no problem")
  assert.equal(check({ fixed: 1, added: added.slice(0, 1) }).good, false)
})

test("the recheck of a save reads what the edits change", () => {
  assert.deepEqual(
    m.fixSeeds([
      edit("stops.txt", { stop_id: "S1" }),
      edit("stops.txt", { stop_id: "S1" }, "stop_desc"),
      // Both the station it was in and the one it is in now.
      edit("stops.txt", { stop_id: "S2" }, "parent_station", { oldValue: "ST1", newValue: "ST2" }),
      edit("pathways.txt", { pathway_id: "W1" }, "from_stop_id", {
        oldValue: "s1",
        newValue: null,
      }),
      edit("routes.txt", { route_id: "R1" }, "route_color"),
      edit("trips.txt", { trip_id: "T1" }, "trip_headsign"),
      edit("stop_times.txt", { trip_id: "T2", stop_sequence: "1" }, "arrival_time"),
      edit("calendar.txt", { service_id: "WK" }, null),
    ]),
    {
      stops: ["S1", "S2", "ST1", "ST2", "s1"],
      pathways: ["W1"],
      routes: ["R1"],
      trips: ["T1", "T2"],
      services: ["WK"],
    },
  )
  const many = Array.from({ length: m.MAX_RECHECK_SEEDS }, (_, index) =>
    edit("stops.txt", { stop_id: `S${index}` }),
  )
  assert.equal(m.fixSeeds(many).stops.length, m.MAX_RECHECK_SEEDS)
  assert.equal(
    m.fixSeeds([...many, edit("routes.txt", { route_id: "R1" })]),
    null,
    "the whole feed",
  )
})

test("a check compares the notices one by one", () => {
  const report = (notices) => ({ outcome: { status: "complete", notices } })
  const same = notice("stops_too_close", "stops.txt", 2)
  const twin = { ...same }
  const other = notice("unused_station", "stops.txt", 5)
  const fresh = { ...notice("unknown_column", "stops.txt", 1), severity: "INFO" }
  const error = { ...notice("stop_without_location", "stops.txt", 7), severity: "ERROR" }
  // One of two equal notices goes; both were to go.
  assert.deepEqual(
    m.compareReports(report([same, twin, other]), report([same, other]), [same, twin]),
    {
      fixed: 1,
      left: 1,
      added: [],
      alsoFixed: 0,
    },
  )
  assert.deepEqual(
    m.compareReports(report([same, other]), report([fresh, error, { ...error }]), [same]),
    {
      fixed: 1,
      left: 0,
      added: [
        { code: "stop_without_location", severity: "ERROR", count: 2 },
        { code: "unknown_column", severity: "INFO", count: 1 },
      ],
      alsoFixed: 1,
    },
  )
})

test("a check knows a notice that quotes a fixed value", () => {
  const report = (notices) => ({ outcome: { status: "complete", notices } })
  const row = (code, filename, fields, rowKey) => ({
    code,
    severity: "WARNING",
    filename,
    csvRowNumber: null,
    notice: JSON.stringify(fields),
    ...(rowKey && { rowKey }),
  })
  const named = (value) =>
    row(
      "mixed_case_recommended_field",
      "stops.txt",
      { filename: "stops.txt", fieldName: "stop_name", fieldValue: value },
      { stop_id: "S1" },
    )
  const fast = (stopName1, tripId = "T1", stopSequence1 = 1) =>
    row("fast_travel_between_consecutive_stops", null, {
      tripId,
      stopSequence1,
      stopId1: "S1",
      stopName1,
      speedKph: 700,
    })
  const planned = named("MAIN ST")
  const check = (before, after) =>
    m.compareReports(report([planned, ...before]), report(after), [planned])
  const added = [{ code: "fast_travel_between_consecutive_stops", severity: "WARNING", count: 1 }]
  assert.deepEqual(
    check([fast("MAIN ST")], [fast("Main St")]),
    { fixed: 1, left: 0, added: [], alsoFixed: 0 },
    "the same trip and stops",
  )
  assert.deepEqual(
    check([fast("MAIN ST")], [fast("Main St", "T2")]),
    { fixed: 1, left: 0, added, alsoFixed: 1 },
    "another trip",
  )
  assert.deepEqual(
    check([fast("MAIN ST")], [fast("Main St", "T1", 5)]),
    { fixed: 1, left: 0, added, alsoFixed: 1 },
    "another place of the trip",
  )
  assert.deepEqual(
    check([fast("MAIN ST")], [fast("Main St"), fast("Main St")]),
    { fixed: 1, left: 0, added, alsoFixed: 0 },
    "one more than before",
  )
  assert.deepEqual(
    check([], [named("main st")]),
    { fixed: 0, left: 1, added: [], alsoFixed: 0 },
    "a fix whose own value is reported",
  )
})

test("a check compares which rows are duplicates, not the pairs the notices name", () => {
  const report = (notices) => ({ outcome: { status: "complete", notices } })
  const pair = (code, id, first, later, extra = {}) => ({
    code,
    severity: "WARNING",
    filename: null,
    csvRowNumber: null,
    notice: JSON.stringify({ [`${id}1`]: first, [`${id}2`]: later, ...extra }),
  })
  const trips = (first, ...later) =>
    later.map((trip) => pair("duplicate_trips", "tripId", first, trip))
  const routes = (name, first, ...later) =>
    later.map((route) =>
      pair("duplicate_route_name", "routeId", first, route, { routeLongName: name }),
    )
  const planned = notice("missing_trip_edge", "stop_times.txt", 2)
  const check = (before, after) => {
    const { fixed, left, ...rest } = m.compareReports(report([planned, ...before]), report(after), [
      planned,
    ])
    assert.deepEqual({ fixed, left }, { fixed: 1, left: 0 })
    return rest
  }
  const added = (code, count) => [{ code, severity: "WARNING", count }]

  assert.deepEqual(
    check(trips("A", "B", "C", "D"), trips("B", "C", "D")),
    { added: [], alsoFixed: 1 },
    "A, the first trip of four, is no duplicate any more: B is now the first of three",
  )
  assert.deepEqual(
    check(trips("A", "B", "C"), trips("C", "A", "B")),
    { added: [], alsoFixed: 0 },
    "the same trips in another order",
  )
  assert.deepEqual(
    check(trips("A", "B"), trips("C", "A", "B")),
    { added: added("duplicate_trips", 1), alsoFixed: 0 },
    "one more duplicate than before",
  )
  assert.deepEqual(
    check(routes("MAIN", "R5", "R7"), routes("Main", "R5", "R6")),
    { added: added("duplicate_route_name", 1), alsoFixed: 1 },
    "R5 is no duplicate of R7 any more, but one of R6",
  )
  assert.deepEqual(
    check(routes("MAIN", "R5", "R7"), routes("Main", "R5", "R7")),
    { added: [], alsoFixed: 0 },
    "both routes with the new name",
  )
  assert.deepEqual(
    check([...trips("A", "B"), ...trips("C", "D")], trips("A", "B", "C", "D")),
    { added: added("duplicate_trips", 1), alsoFixed: 0 },
    "two groups become one",
  )
  assert.deepEqual(
    check(trips("A", "B", "C", "D"), [...trips("A", "B"), ...trips("C", "D")]),
    { added: [], alsoFixed: 1 },
    "one group becomes two",
  )
  assert.deepEqual(
    check([...trips("A", "B"), ...trips("C", "D")], [...trips("A", "C"), ...trips("B", "D")]),
    { added: added("duplicate_trips", 2), alsoFixed: 2 },
    "two groups swap a trip",
  )
  assert.deepEqual(
    check(trips("A", "B"), routes("Main", "A", "B")),
    { added: added("duplicate_route_name", 1), alsoFixed: 1 },
    "two codes do not make up for each other",
  )

  // Each pair names the trip of the pair before it: looking up every group took a minute.
  const chain = Array.from({ length: 60_000 }, (_, i) => trips(`T${i + 1}`, `T${i}`)[0])
  const start = performance.now()
  assert.deepEqual(check(chain, chain.slice(1)), { added: [], alsoFixed: 1 }, "a long chain")
  assert.ok(performance.now() - start < 10_000, "a long chain is quick")
})

test("a check knows a pair of rows named the other way round", () => {
  const report = (notices) => ({ outcome: { status: "complete", notices } })
  const row = (code, fields) => ({
    code,
    severity: "WARNING",
    filename: null,
    csvRowNumber: null,
    notice: JSON.stringify(fields),
  })
  const close = (stopId1, stopId2) =>
    row("stops_too_close", { stopId1, stopLat1: 40.75, stopId2, stopLat2: 40.75001 })
  const overlap = (tripIdA, serviceIdA, tripIdB, serviceIdB) =>
    row("block_trips_with_overlapping_stop_times", {
      tripIdA,
      serviceIdA,
      tripIdB,
      serviceIdB,
      blockId: "B1",
      intersection: "20261201",
    })
  const planned = notice("mixed_case_recommended_field", "stops.txt", 3)
  const check = (before, after) =>
    m.compareReports(report([planned, ...before]), report(after), [planned])
  // An edited row moves to the top of the export, so the validator reads it first.
  assert.deepEqual(check([close("S0", "S1")], [close("S1", "S0")]), {
    fixed: 1,
    left: 0,
    added: [],
    alsoFixed: 0,
  })
  assert.deepEqual(check([overlap("T1", "WK", "T2", "SA")], [overlap("T2", "SA", "T1", "WK")]), {
    fixed: 1,
    left: 0,
    added: [],
    alsoFixed: 0,
  })
  assert.deepEqual(check([close("S0", "S1")], [close("S1", "S2")]), {
    fixed: 1,
    left: 0,
    added: [{ code: "stops_too_close", severity: "WARNING", count: 1 }],
    alsoFixed: 1,
  })
  // The fields of one of the two rows stay together: here each stop is at the other's place.
  const fast = (stopId1, stopSequence1, stopId2, stopSequence2) =>
    row("fast_travel_between_consecutive_stops", {
      tripId: "T1",
      stopId1,
      stopSequence1,
      stopId2,
      stopSequence2,
    })
  assert.deepEqual(check([fast("S1", 1, "S2", 2)], [fast("S2", 1, "S1", 2)]), {
    fixed: 1,
    left: 0,
    added: [{ code: "fast_travel_between_consecutive_stops", severity: "WARNING", count: 1 }],
    alsoFixed: 1,
  })
})
