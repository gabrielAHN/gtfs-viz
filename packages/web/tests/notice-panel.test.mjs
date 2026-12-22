// The Validation page's notice panel (src/lib/gtfs-validation/noticePanel.ts): which feed rows a
// selected notice shows and which fields are marked, per group (calendar, stop times, shape, trip,
// route, stops/stations/pathways, row notices, notices about no row), and the tables built from
// what was read. The notices are the gtfs extension's own (tests/fixtures/notice-geometry-notices.json)
// and the rows are the test feeds' (tests/helpers/*), read as the import numbers them (header = row 1).
// Also the notice key the other pages link with (`notice=`) and its check in validationSearch.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { mapFeedFiles } from "./helpers/map-feed.mjs"
import { servicelessFeedFiles } from "./helpers/serviceless-feed.mjs"
import { tripPairsFeedFiles } from "./helpers/trip-pairs-feed.mjs"
import { routesFeedFiles } from "./helpers/routes-feed.mjs"

const src = fileURLToPath(new URL("../src", import.meta.url))
const load = async (entry) => {
  const result = await build({
    entryPoints: [`${src}/${entry}`],
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    alias: { "@": src },
  })
  return import(
    `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
  )
}
const p = await load("lib/gtfs-validation/noticePanel.ts")
const k = await load("lib/gtfs-validation/noticeKey.ts")
const l = await load("lib/gtfs-validation/links.ts")
const d = await load("lib/gtfs-validation/noticeDescriptions.ts")
const e = await load("lib/gtfs-validation/entities.ts")

const FIXTURES = JSON.parse(
  readFileSync(new URL("./fixtures/notice-geometry-notices.json", import.meta.url), "utf8"),
)

// A stored notice as the validation client keeps it.
const notice = (code, fields = {}, extra = {}) => ({
  code,
  severity: extra.severity ?? "WARNING",
  filename: extra.filename ?? (typeof fields.filename === "string" ? fields.filename : null),
  csvRowNumber: typeof fields.csvRowNumber === "number" ? fields.csvRowNumber : null,
  notice: JSON.stringify(fields),
  ...(extra.rowKey ? { rowKey: extra.rowKey } : {}),
  ...(extra.origin ? { origin: extra.origin } : {}),
})
const fixture = (code, index = 0) => notice(code, FIXTURES[code][index].notice)

// A feed file as the import reads it: each data row with its row number (the header is row 1).
const parseCsv = (text) => {
  const lines = text.split(/\r?\n/).filter((line) => line !== "")
  const header = lines[0].split(",")
  return lines.slice(1).map((line, index) => {
    const cells = line.split(",")
    return { row: index + 2, values: Object.fromEntries(header.map((h, i) => [h, cells[i] ?? ""])) }
  })
}
const sortBy = (records, column) =>
  [...records].sort((a, b) => Number(a.values[column]) - Number(b.values[column]) || a.row - b.row)

const marked = (table) =>
  table.rows.filter((row) => row.marked).map((row) => ({ row: row.row, fields: row.fields }))

// ---- the warning --------------------------------------------------------------------------------

test("the warning: severity, title, one-line description, every field with its label and value", () => {
  const plan = p.noticePanelPlan(fixture("stops_too_close"))
  assert.equal(plan.severity, "WARNING")
  assert.equal(plan.title, e.codeTitle("stops_too_close"))
  assert.equal(plan.description, "Two stops are very close to each other.")
  const lat = plan.fields.find((field) => field.name === "stopLat1")
  assert.ok(lat, "the notice's fields are listed")
  assert.equal(lat.value, "40.86")
  assert.equal(typeof lat.label, "string")
  // A value is shown as the notice has it, never reformatted: text with spaces, a JSON array.
  const ws = p.noticePanelPlan(
    notice("leading_or_trailing_whitespaces", {
      csvRowNumber: 4,
      fieldName: "trip_id",
      fieldValue: " T2 ",
      filename: "trips.txt",
    }),
  )
  assert.equal(ws.fields.find((field) => field.name === "fieldValue").value, " T2 ")
  const match = p.noticePanelPlan(fixture("stop_too_far_from_shape"))
  assert.equal(match.fields.find((field) => field.name === "match").value, "[40.77,-73.96]")
})

test("every code of the fixtures has a description; a code without one shows its title alone", () => {
  for (const code of Object.keys(FIXTURES)) {
    assert.equal(typeof d.noticeDescription(code), "string", code)
  }
  assert.equal(d.noticeDescription("some_future_code"), null)
  assert.equal(p.noticePanelPlan(notice("some_future_code", {})).description, null)
})

// ---- every fixture notice gets a plan -----------------------------------------------------------

test("every fixture notice plans rows, or says in one line what it is about", () => {
  for (const [code, list] of Object.entries(FIXTURES)) {
    for (const { notice: fields } of list) {
      const plan = p.noticePanelPlan(notice(code, fields))
      assert.ok(
        plan.parts.length > 0 || (typeof plan.about === "string" && plan.about.length > 0),
        `${code}: rows or an about line`,
      )
      if (plan.parts.length > 0) assert.equal(plan.about, null, code)
    }
  }
})

const GROUPS = {
  // A calendar
  expired_calendar: "calendar",
  big_gap_in_service: "calendar",
  service_has_no_active_day_of_the_week: "calendar",
  service_extends_far_in_the_future: "calendar",
  invalid_date: "calendar",
  unexpected_enum_value: "calendar",
  // B stop times
  stop_time_with_arrival_before_previous_departure_time: "stop-times",
  fast_travel_between_consecutive_stops: "stop-times",
  decreasing_or_equal_stop_time_distance: "stop-times",
  too_many_consecutive_stop_times_with_same_time: "stop-times",
  missing_trip_edge: "stop-times",
  forbidden_pickup_type: "stop-times",
  invalid_time: "stop-times",
  // C shapes
  decreasing_shape_distance: "shape",
  single_shape_point: "shape",
  unused_shape: "shape",
  stop_too_far_from_shape: "shape",
  stops_match_shape_out_of_order: "shape",
  trip_distance_exceeds_shape_distance: "shape",
  point_near_origin: "shape",
  // D trips
  duplicate_trips: "trip",
  block_trips_with_overlapping_stop_times: "trip",
  missing_bike_allowance: "trip",
  trip_headsign_matches_intermediate_stop: "trip",
  unused_trip: "trip",
  unusable_trip: "trip",
  // E routes
  invalid_color: "route",
  route_color_contrast: "route",
  duplicate_route_name: "route",
  same_name_and_description_for_route: "route",
  // stops, stations, pathways
  stops_too_close: "stop",
  stations_too_close: "stop",
  stop_without_stop_time: "stop",
  wrong_parent_location_type: "stop",
  point_near_pole: "stop",
  pathway_loop: "pathway",
  bidirectional_exit_gate: "pathway",
  number_out_of_range: "pathway",
  // no row
  unknown_column: "none",
  duplicated_column: "none",
  missing_required_file: "none",
  missing_calendar_and_calendar_date_files: "none",
  csv_parsing_failed: "none",
  // a row notice
  empty_row: "row",
}

test("each code's group", () => {
  for (const [code, group] of Object.entries(GROUPS)) {
    assert.equal(p.noticePanelPlan(fixture(code)).group, group, code)
  }
})

// ---- A calendar ---------------------------------------------------------------------------------

test("A: expired_calendar plans the service's rows and marks end_date", () => {
  const plan = p.noticePanelPlan(fixture("expired_calendar"))
  assert.equal(plan.parts.length, 1)
  const [part] = plan.parts
  assert.equal(part.kind, "service")
  assert.equal(part.serviceId, "SV3")
  assert.deepEqual(part.calendarFields, ["end_date"])
})

test("A: service_has_no_active_day_of_the_week marks the seven weekdays", () => {
  const [part] = p.noticePanelPlan(fixture("service_has_no_active_day_of_the_week")).parts
  assert.deepEqual(part.calendarFields, [
    "monday",
    "tuesday",
    "wednesday",
    "thursday",
    "friday",
    "saturday",
    "sunday",
  ])
})

test("A: big_gap_in_service plans the gap and marks the removed dates inside it", () => {
  const plan = p.noticePanelPlan(fixture("big_gap_in_service"))
  const [part] = plan.parts
  assert.equal(part.serviceId, "GAP14")
  assert.deepEqual(part.gaps, [{ start: "20260112", end: "20260127" }])
  const dates = [
    { row: 2, values: { service_id: "GAP14", date: "20260105", exception_type: 2 } },
    { row: 3, values: { service_id: "GAP14", date: "20260115", exception_type: 2 } },
    { row: 4, values: { service_id: "GAP14", date: "20260120", exception_type: 2 } },
    { row: 5, values: { service_id: "GAP14", date: "20260201", exception_type: 1 } },
  ]
  const tables = p.serviceTables(part, [], dates)
  const cd = tables.find((t) => t.file === "calendar_dates.txt")
  assert.deepEqual(
    marked(cd).map((r) => r.row),
    [3, 4],
  )
  // With the row before and after.
  assert.deepEqual(
    cd.rows.map((r) => r.row),
    [2, 3, 4, 5],
  )
})

test("A: invalid_date in calendar_dates.txt marks that row's date, shown as the feed wrote it", () => {
  // The serviceless feed (no trips.txt): service SV's calendar_dates rows, 20260229 at row 2.
  const files = servicelessFeedFiles({ trips: "none" })
  const n = notice(
    "invalid_date",
    { csvRowNumber: 2, fieldName: "date", fieldValue: "20260229", filename: "calendar_dates.txt" },
    { rowKey: { service_id: "SV" } },
  )
  const plan = p.noticePanelPlan(n)
  assert.equal(plan.group, "calendar")
  const [part] = plan.parts
  assert.equal(part.serviceId, "SV")
  assert.deepEqual(part.dateRows, [2])
  assert.deepEqual(part.dateFields, ["date"])
  const calendar = parseCsv(files["calendar.txt"]).filter((r) => r.values.service_id === "SV")
  const dates = parseCsv(files["calendar_dates.txt"]).filter((r) => r.values.service_id === "SV")
  const tables = p.serviceTables(part, calendar, dates, plan.carried)
  const cd = tables.find((t) => t.file === "calendar_dates.txt")
  assert.deepEqual(marked(cd), [{ row: 2, fields: ["date"] }])
  assert.equal(cd.rows.find((r) => r.row === 2).values.date, "20260229")
  // Row 3 (the row after) is there as context, not marked.
  assert.deepEqual(
    cd.rows.map((r) => r.row),
    [2, 3],
  )
  // The calendar.txt row is listed, nothing marked in it.
  const cal = tables.find((t) => t.file === "calendar.txt")
  assert.deepEqual(cal.rows[0].fields, [])
})

test("A: malformed calendar dates (2026-12-31, 20240230) are kept as written", () => {
  const files = servicelessFeedFiles({ trips: "empty" })
  const n = notice(
    "invalid_date",
    { csvRowNumber: 3, fieldName: "end_date", fieldValue: "2026-12-31", filename: "calendar.txt" },
    { rowKey: { service_id: "SV2" } },
  )
  const plan = p.noticePanelPlan(n)
  const [part] = plan.parts
  assert.ok(part.calendarFields.includes("end_date"))
  const calendar = parseCsv(files["calendar.txt"]).filter((r) => r.values.service_id === "SV2")
  const tables = p.serviceTables(part, calendar, [], plan.carried)
  assert.equal(tables[0].rows[0].values.end_date, "2026-12-31")
  assert.equal(tables[0].rows[0].values.start_date, "20240230")
  // The import may keep no value for it: the notice's value is shown as written.
  const typed = p.serviceTables(
    part,
    [{ row: 3, values: { ...calendar[0].values, end_date: null } }],
    [],
    plan.carried,
  )
  assert.equal(typed[0].rows[0].asWritten.end_date, "2026-12-31")
})

test("A: a service in no file gives one line, not an empty table", () => {
  const [part] = p.noticePanelPlan(fixture("expired_calendar")).parts
  const tables = p.serviceTables(part, [], [])
  assert.equal(tables.length, 1)
  assert.equal(tables[0].state, "not-found")
  assert.match(tables[0].note, /SV3/)
})

// ---- B stop times -------------------------------------------------------------------------------

test("B: arrival before the previous departure marks both rows (the departure and the arrival)", () => {
  const [part] = p.noticePanelPlan(
    fixture("stop_time_with_arrival_before_previous_departure_time"),
  ).parts
  assert.equal(part.kind, "stop-times")
  assert.equal(part.tripId, "T1")
  assert.deepEqual(part.refs, [
    { csv: 5, fields: ["departure_time"] },
    { csv: 4, fields: ["arrival_time"] },
  ])
})

test("B: fast travel marks both stops, with one stop time before and after, from map-feed's TF", () => {
  // The map feed: trip TF stops at F1, F2, F3 (rows by stop_sequence).
  const files = mapFeedFiles()
  const stopTimes = sortBy(
    parseCsv(files["stop_times.txt"]).filter((r) => r.values.trip_id === "TF"),
    "stop_sequence",
  )
  assert.ok(stopTimes.length >= 3)
  const [first, second] = stopTimes
  const n = notice("fast_travel_between_far_stops", {
    tripId: "TF",
    csvRowNumber1: first.row,
    csvRowNumber2: second.row,
    stopId1: first.values.stop_id,
    stopId2: second.values.stop_id,
    departureTime1: first.values.departure_time,
    arrivalTime2: second.values.arrival_time,
  })
  const plan = p.noticePanelPlan(n)
  const [part] = plan.parts
  const table = p.stopTimesTable(part, stopTimes)
  assert.deepEqual(
    marked(table).map((r) => r.row),
    [first.row, second.row],
  )
  for (const row of marked(table)) assert.deepEqual(row.fields, ["arrival_time", "departure_time"])
  // The stop time after the second one is shown, unmarked.
  assert.equal(table.rows.length, 3)
  assert.equal(table.rows[2].marked, false)
})

test("B: too many stop times at one time marks every stop time at that time", () => {
  const [part] = p.noticePanelPlan(fixture("too_many_consecutive_stop_times_with_same_time")).parts
  assert.equal(part.sameTime, "09:00:00")
  const records = [1, 2, 3, 4].map((seq) => ({
    row: seq + 1,
    values: {
      trip_id: "TE",
      stop_sequence: seq,
      arrival_time: seq === 1 ? "08:59:00" : "09:00:00",
      departure_time: seq === 1 ? "08:59:00" : "09:00:00",
    },
  }))
  const table = p.stopTimesTable(part, records)
  assert.deepEqual(
    marked(table).map((r) => r.row),
    [3, 4, 5],
  )
})

test("B: missing_trip_edge finds its stop time by stop_sequence", () => {
  const [part] = p.noticePanelPlan(fixture("missing_trip_edge")).parts
  assert.deepEqual(part.refs, [{ sequence: 1, fields: ["departure_time"] }])
})

test("B: a trip with no stop times read says so in one line", () => {
  const [part] = p.noticePanelPlan(fixture("decreasing_or_equal_stop_time_distance")).parts
  const table = p.stopTimesTable(part, [])
  assert.equal(table.state, "not-found")
  assert.match(table.note, /TU5/)
})

test("B: stop_times.txt left out of the import", () => {
  const table = p.notImportedTable("stop_times.txt")
  assert.equal(table.state, "not-imported")
  assert.match(table.note, /stop_times\.txt was left out of the import/)
})

// ---- C shapes -----------------------------------------------------------------------------------

test("C: decreasing_shape_distance marks the two points' shape_dist_traveled", () => {
  const [part] = p.noticePanelPlan(fixture("decreasing_shape_distance")).parts
  assert.equal(part.kind, "shape")
  assert.equal(part.shapeId, "SHD")
  assert.deepEqual(part.refs, [
    { csv: 5, sequence: 2 },
    { csv: 6, sequence: 1 },
  ])
  assert.deepEqual(part.fields, ["shape_dist_traveled"])
  const records = [
    { row: 4, values: { shape_id: "SHD", shape_pt_sequence: 0, shape_dist_traveled: 0 } },
    { row: 6, values: { shape_id: "SHD", shape_pt_sequence: 1, shape_dist_traveled: 10 } },
    { row: 5, values: { shape_id: "SHD", shape_pt_sequence: 2, shape_dist_traveled: 5 } },
    { row: 7, values: { shape_id: "SHD", shape_pt_sequence: 3, shape_dist_traveled: 20 } },
    { row: 8, values: { shape_id: "SHD", shape_pt_sequence: 4, shape_dist_traveled: 30 } },
  ]
  const table = p.shapeTable(part, records)
  assert.deepEqual(
    marked(table).map((r) => r.row),
    [6, 5],
  )
  // One point before and after: the shape's 4th point (row 8) is left out.
  assert.deepEqual(
    table.rows.map((r) => r.row),
    [4, 6, 5, 7],
  )
  assert.match(table.note, /4 of 5 points of shape SHD/)
})

test("C: a stop too far from the shape plans the stop and its stop time, and has a map", () => {
  const plan = p.noticePanelPlan(fixture("stop_too_far_from_shape"))
  assert.deepEqual(
    plan.parts.map((part) => part.kind),
    ["rows", "stop-times"],
  )
  assert.equal(plan.parts[0].file, "stops.txt")
  assert.deepEqual(plan.parts[0].refs, [{ id: "SZ", fields: ["stop_lat", "stop_lon"] }])
  assert.deepEqual(plan.parts[1].refs, [{ csv: 4, fields: ["stop_id"] }])
  assert.ok(plan.geometry, "a map")
})

test("C: trip_distance_exceeds_shape_distance marks the trip's last stop time and the shape's last point", () => {
  const plan = p.noticePanelPlan(fixture("trip_distance_exceeds_shape_distance"))
  const st = plan.parts.find((part) => part.kind === "stop-times")
  const sh = plan.parts.find((part) => part.kind === "shape")
  assert.deepEqual(st.last, { fields: ["shape_dist_traveled"] })
  assert.equal(sh.last, true)
  const table = p.shapeTable(sh, [
    { row: 2, values: { shape_pt_sequence: 1, shape_dist_traveled: 0 } },
    { row: 3, values: { shape_pt_sequence: 2, shape_dist_traveled: 4000 } },
  ])
  assert.deepEqual(
    marked(table).map((r) => r.row),
    [3],
  )
})

// ---- D trips ------------------------------------------------------------------------------------

test("D: overlapping block trips are drawn side by side, the differing fields listed", () => {
  const plan = p.noticePanelPlan(fixture("block_trips_with_overlapping_stop_times"))
  const [part] = plan.parts
  assert.equal(part.kind, "trip-pair")
  assert.deepEqual(part.tripIds, ["T1", "T2"])
  const trips = parseCsv(tripPairsFeedFiles()["trips.txt"])
  const table = p.tripPairTable(part, trips)
  assert.equal(table.layout, "pair")
  assert.deepEqual(
    table.rows.map((r) => r.values.trip_id),
    ["T1", "T2"],
  )
  assert.ok(table.differs.includes("trip_id"))
  assert.ok(!table.differs.includes("block_id"), "the block they share is no difference")
})

test("D: duplicate_trips with one trip id twice shows that trip's row", () => {
  const plan = p.noticePanelPlan(fixture("duplicate_trips"))
  assert.deepEqual(plan.parts, [
    {
      kind: "rows",
      file: "trips.txt",
      idColumn: "trip_id",
      refs: [{ id: "T1", fields: ["trip_id"] }],
    },
  ])
})

test("D: a two-trip notice with one trip missing names it", () => {
  const part = { kind: "trip-pair", tripIds: ["T1", "T99"], fields: ["block_id"] }
  const table = p.tripPairTable(part, parseCsv(tripPairsFeedFiles()["trips.txt"]))
  assert.equal(table.layout, "rows")
  assert.match(table.note, /T99/)
})

test("D: missing_bike_allowance marks bikes_allowed of the trip's row", () => {
  const [part] = p.noticePanelPlan(fixture("missing_bike_allowance")).parts
  assert.deepEqual(part, {
    kind: "rows",
    file: "trips.txt",
    idColumn: "trip_id",
    refs: [{ csv: 14, id: "T13", fields: ["bikes_allowed"] }],
  })
})

// ---- E routes -----------------------------------------------------------------------------------

test("E: invalid_color marks route_color of the routes.txt row, the bad value as written", () => {
  const files = routesFeedFiles()
  const routes = parseCsv(files["routes.txt"])
  const colorRow = routes.find((r) => r.values.route_id === "R_COLOR")
  const n = notice(
    "invalid_color",
    {
      csvRowNumber: colorRow.row,
      fieldName: "route_color",
      fieldValue: "FF00",
      filename: "routes.txt",
    },
    { rowKey: { route_id: "R_COLOR" } },
  )
  const plan = p.noticePanelPlan(n)
  assert.equal(plan.group, "route")
  const [part] = plan.parts
  assert.deepEqual(part.refs, [{ csv: colorRow.row, id: "R_COLOR", fields: ["route_color"] }])
  const table = p.rowsTable(part, routes, plan.carried)
  assert.deepEqual(marked(table), [{ row: colorRow.row, fields: ["route_color"] }])
  assert.equal(table.rows[0].values.route_color, "FF00")
  // Every column of the file, those the route query does not read included.
  assert.ok(table.columns.includes("route_sort_order") || table.columns.length >= 5)
})

test("E: duplicate_route_name marks both routes' names", () => {
  const [part] = p.noticePanelPlan(fixture("duplicate_route_name")).parts
  assert.equal(part.file, "routes.txt")
  assert.deepEqual(
    part.refs.map((r) => [r.csv, r.id]),
    [
      [19, "R18"],
      [20, "R19"],
    ],
  )
  assert.ok(part.refs[0].fields.length > 0)
})

// ---- stops, stations, pathways, row notices ----------------------------------------------------

test("stops_too_close marks both stops' coordinates", () => {
  const [part] = p.noticePanelPlan(fixture("stops_too_close")).parts
  assert.deepEqual(part.refs, [
    { csv: 16, id: "G1", fields: ["stop_lat", "stop_lon"] },
    { csv: 17, id: "G2", fields: ["stop_lat", "stop_lon"] },
  ])
})

test("wrong_parent_location_type marks the stop's parent_station and its parent's location_type", () => {
  const [part] = p.noticePanelPlan(fixture("wrong_parent_location_type")).parts
  assert.deepEqual(part.refs, [
    { csv: 10, id: "BW", fields: ["parent_station"] },
    { csv: 4, id: "STA", fields: ["location_type"] },
  ])
})

test("pathways: the pathway's row, the field marked", () => {
  const [part] = p.noticePanelPlan(fixture("bidirectional_exit_gate")).parts
  assert.equal(part.file, "pathways.txt")
  assert.deepEqual(part.refs, [{ csv: 12, fields: ["is_bidirectional"] }])
  const [range] = p.noticePanelPlan(fixture("number_out_of_range")).parts
  assert.deepEqual(range.refs, [{ csv: 2, fields: ["min_width"] }])
})

test("a row notice: that file's row by number, the named field marked", () => {
  const plan = p.noticePanelPlan(fixture("invalid_url"))
  assert.equal(plan.group, "stop")
  assert.deepEqual(plan.parts[0].refs[0].fields, ["stop_url"])
  assert.equal(plan.parts[0].refs[0].csv, 3)
  const row = p.noticePanelPlan(fixture("empty_row"))
  assert.equal(row.group, "row")
  assert.deepEqual(row.parts, [
    { kind: "rows", file: "stops.txt", idColumn: "stop_id", refs: [{ csv: 14, fields: [] }] },
  ])
})

test("a row the import does not have says which", () => {
  const [part] = p.noticePanelPlan(fixture("stops_too_close")).parts
  const table = p.rowsTable(part, [])
  assert.equal(table.state, "not-found")
  assert.match(table.note, /row 16, row 17/)
})

test("a notice found by rechecking edits finds its rows by id, not by row number", () => {
  const n = notice("stops_too_close", FIXTURES.stops_too_close[0].notice, { origin: "edit" })
  const [part] = p.noticePanelPlan(n).parts
  assert.deepEqual(
    part.refs.map((r) => [r.csv, r.id]),
    [
      [undefined, "G1"],
      [undefined, "G2"],
    ],
  )
})

// ---- notices about no row -----------------------------------------------------------------------

test("no rows: unknown_column says the file and the column", () => {
  const plan = p.noticePanelPlan(fixture("unknown_column"))
  assert.deepEqual(plan.parts, [])
  assert.equal(plan.about, "About the column 1 of calendar.txt.")
  assert.equal(plan.geometry, null)
})

test("no rows: a missing file and the whole feed", () => {
  assert.equal(
    p.noticePanelPlan(fixture("missing_required_file")).about,
    "About the file routes.txt.",
  )
  assert.match(
    p.noticePanelPlan(fixture("missing_calendar_and_calendar_date_files")).about,
    /whole feed/,
  )
})

// ---- maps ---------------------------------------------------------------------------------------

test("a map for notices with a place, none for the others", () => {
  for (const code of [
    "stops_too_close",
    "decreasing_shape_distance",
    "fast_travel_between_far_stops",
  ])
    assert.ok(p.noticePanelPlan(fixture(code)).geometry, code)
  for (const code of ["expired_calendar", "invalid_color", "unknown_column", "unused_trip"])
    assert.equal(p.noticePanelPlan(fixture(code)).geometry, null, code)
})

// ---- the files read ------------------------------------------------------------------------------

test("planFiles names each file the panel reads once", () => {
  assert.deepEqual(p.planFiles(p.noticePanelPlan(fixture("stop_too_far_from_shape"))), [
    "stops.txt",
    "stop_times.txt",
  ])
  assert.deepEqual(p.planFiles(p.noticePanelPlan(fixture("expired_calendar"))), [
    "calendar.txt",
    "calendar_dates.txt",
  ])
})

// ---- the link in: notice= -----------------------------------------------------------------------

test("noticeKey is stable per notice and differs between notices", () => {
  const a = fixture("stops_too_close", 0)
  const b = fixture("stops_too_close", 1)
  assert.equal(k.noticeKey(a), k.noticeKey({ ...a }))
  assert.notEqual(k.noticeKey(a), k.noticeKey(b))
  assert.match(k.noticeKey(a), k.NOTICE_KEY_PATTERN)
  assert.notEqual(k.noticeKey(a), k.noticeKey({ ...a, origin: "edit" }))
})

test("validationSearch keeps a well-formed notice key and drops anything else", () => {
  const key = k.noticeKey(fixture("stops_too_close"))
  assert.deepEqual(
    l.validationSearch({ code: "stops_too_close", subject: "stop:G1", notice: key }),
    {
      code: "stops_too_close",
      subject: "stop:G1",
      notice: key,
    },
  )
  for (const bad of ["", "UPPER", "a-b", "12345678", 42, null, "../x", "<script>"]) {
    assert.deepEqual(l.validationSearch({ code: "stops_too_close", notice: bad }), {
      code: "stops_too_close",
    })
  }
})
