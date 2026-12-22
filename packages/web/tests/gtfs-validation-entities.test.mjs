// Which entities a validation notice is about (src/lib/gtfs-validation/entities.ts): the table
// covers exactly the codes the gtfs DuckDB extension reports for the eight imported files, and each
// kind of rule (id fields, the notice's row, duplicate keys, entityId, id lists, file-level) finds
// the right subjects.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
const result = await build({
  entryPoints: [`${src}/lib/gtfs-validation/entities.ts`],
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
})
const e = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
)

// gtfs DuckDB's validation rule registry (sql/validate_registry.sql) for the eight files.
const CODES = `bidirectional_exit_gate big_gap_in_service block_trips_with_overlapping_stop_times
child_stop_far_from_parent_station child_stop_too_far_from_parent_station csv_parsing_failed
decreasing_or_equal_stop_time_distance decreasing_shape_distance duplicate_key duplicate_route_name
duplicate_trips duplicated_column empty_column_name empty_file empty_required_file empty_row
equal_shape_distance_diff_coordinates equal_shape_distance_diff_coordinates_distance_below_threshold
equal_shape_distance_same_coordinates expired_calendar fast_travel_between_consecutive_stops
fast_travel_between_far_stops forbidden_arrival_or_departure_time forbidden_continuous_pickup_drop_off
forbidden_drop_off_type forbidden_geography_id forbidden_pickup_type forbidden_shape_dist_traveled
foreign_key_violation inconsistent_route_type_for_block_id invalid_character invalid_color invalid_date
invalid_float invalid_integer invalid_line_ending invalid_pickup_drop_off_window invalid_row_length
invalid_time invalid_timezone invalid_url irrelevant_max_slope_set_for_pathway_mode
leading_or_trailing_whitespaces location_with_unexpected_stop_time location_without_parent_station
missing_bike_allowance missing_calendar_and_calendar_date_files missing_pickup_or_drop_off_window
missing_recommended_field missing_recommended_file missing_required_column missing_required_field
missing_required_file missing_stop_name missing_stop_times_record missing_timepoint_value
missing_trip_edge mixed_case_recommended_field new_line_in_value non_ascii_or_non_printable_char
number_out_of_range parent_station_missing_timezone pathway_dangling_generic_node pathway_loop
pathway_to_platform_with_boarding_areas pathway_to_stop_with_access_outside_of_station_pathways
pathway_to_wrong_location_type pathway_unreachable_location platform_without_parent_station
point_near_origin point_near_pole route_both_short_and_long_name_missing route_color_contrast
route_long_name_contains_short_name route_short_name_too_long same_name_and_description_for_route
same_name_and_description_for_stop same_stop_and_route_url service_extends_far_in_the_future
service_has_no_active_day_of_the_week single_shape_point start_and_end_range_equal
start_and_end_range_out_of_order station_with_parent_station stations_too_close
stop_access_specified_for_incorrect_location stop_access_specified_for_stop_with_no_parent_station
stop_has_too_many_matches_for_shape stop_time_timepoint_without_times
stop_time_with_arrival_before_previous_departure_time stop_time_with_only_arrival_or_departure_time
stop_too_close_to_non_parent_station stop_too_far_from_shape stop_too_far_from_shape_using_user_distance
stop_without_location stop_without_stop_time stops_match_shape_out_of_order stops_too_close
too_many_consecutive_stop_times_with_same_time trip_distance_exceeds_shape_distance
trip_distance_exceeds_shape_distance_below_threshold trip_headsign_matches_intermediate_stop
trip_with_shape_dist_traveled_but_no_shape_distances unexpected_enum_value unknown_column
unsorted_stop_times unusable_trip unused_shape unused_station unused_trip wrong_parent_location_type`
  .split(/\s+/)
  .filter(Boolean)

const row = (code, notice, extra = {}) => ({
  code,
  severity: "WARNING",
  filename: notice.filename ?? notice.childFilename ?? null,
  csvRowNumber: notice.csvRowNumber ?? null,
  notice: JSON.stringify(notice),
  ...extra,
})

test("the subject table covers exactly the extension's notice codes", () => {
  assert.equal(CODES.length, 111)
  assert.deepEqual(Object.keys(e.NOTICE_SUBJECTS).sort(), [...CODES].sort())
})

test("id fields name the subjects, primary first", () => {
  assert.deepEqual(
    e.noticeSubjects(row("stops_too_close", { stopId1: "A", stopId2: "B", csvRowNumber1: 2 })),
    [
      { kind: "stop", id: "A" },
      { kind: "stop", id: "B" },
    ],
  )
  assert.deepEqual(
    e.noticeSubjects(
      row("fast_travel_between_consecutive_stops", { tripId: "T1", routeId: "R", stopId1: "A" }),
    ),
    [{ kind: "trip", id: "T1" }],
  )
  assert.deepEqual(
    e.noticeSubjects(row("same_stop_and_route_url", { stopId: "S", routeId: "R" })),
    [
      { kind: "stop", id: "S" },
      { kind: "route", id: "R" },
    ],
  )
  assert.deepEqual(
    e.noticeSubjects(
      row("child_stop_too_far_from_parent_station", { childStopId: "P1", parentStationId: "ST" }),
    ),
    [
      { kind: "stop", id: "P1" },
      { kind: "stop", id: "ST" },
    ],
  )
  assert.deepEqual(
    e.noticeSubjects(row("expired_calendar", { serviceId: "WKDY", csvRowNumber: 3 })),
    [{ kind: "service", id: "WKDY" }],
  )
  // The same id twice counts once; numbers are ids too.
  assert.deepEqual(e.noticeSubjects(row("duplicate_trips", { tripId1: 7, tripId2: 7 })), [
    { kind: "trip", id: "7" },
  ])
})

test("row-level notices take their row's entity from rowKey", () => {
  const url = row("invalid_url", { filename: "stops.txt", csvRowNumber: 12, fieldName: "stop_url" })
  assert.deepEqual(e.noticeSubjects(url), [])
  assert.deepEqual(e.noticeSubjects({ ...url, rowKey: { stop_id: "S12", parent_station: "" } }), [
    { kind: "stop", id: "S12" },
  ])
  const fk = row(
    "foreign_key_violation",
    {
      childFilename: "stop_times.txt",
      csvRowNumber: 40,
      fieldValue: "GONE",
      parentFilename: "stops.txt",
    },
    { rowKey: { trip_id: "T9", stop_id: "GONE", stop_sequence: "3" } },
  )
  assert.equal(fk.filename, "stop_times.txt")
  assert.deepEqual(e.noticeSubjects(fk), [{ kind: "trip", id: "T9" }])
  assert.deepEqual(e.noticeMentions(fk), [
    { kind: "trip", id: "T9" },
    { kind: "stop", id: "GONE" },
  ])
  const cal = row(
    "invalid_date",
    { filename: "calendar_dates.txt", csvRowNumber: 5 },
    { rowKey: { service_id: "SAT", date: "2026131" } },
  )
  assert.deepEqual(e.noticeSubjects(cal), [{ kind: "service", id: "SAT" }])
})

test("a row-level notice with no filename column takes its file from its code", () => {
  // The extension leaves filename empty for bidirectional_exit_gate (the validator's notice has no
  // filename field); the notice is about a pathways.txt row, and the stop_times flex rules about a
  // stop_times.txt row.
  const gate = row("bidirectional_exit_gate", {
    csvRowNumber: 6,
    pathwayMode: 7,
    isBidirectional: 1,
  })
  assert.equal(gate.filename, null)
  assert.equal(e.noticeFilename(gate), "pathways.txt")
  assert.deepEqual(e.noticeSubjects(gate), [])
  assert.deepEqual(e.noticeSubjects({ ...gate, rowKey: { pathway_id: "PW_GATE" } }), [
    { kind: "pathway", id: "PW_GATE" },
  ])
  for (const code of [
    "forbidden_arrival_or_departure_time",
    "forbidden_drop_off_type",
    "forbidden_geography_id",
    "forbidden_pickup_type",
    "invalid_pickup_drop_off_window",
    "missing_pickup_or_drop_off_window",
  ]) {
    assert.equal(e.noticeFilename(row(code, { csvRowNumber: 2 })), "stop_times.txt", code)
  }
  // A filename the notice has wins, and a notice with no row has no file.
  assert.equal(
    e.noticeFilename(row("invalid_url", { filename: "stops.txt", csvRowNumber: 2 })),
    "stops.txt",
  )
  assert.equal(
    e.noticeFilename(
      row(
        "foreign_key_violation",
        { childFilename: "trips.txt", csvRowNumber: 2 },
        { filename: "trips.txt" },
      ),
    ),
    "trips.txt",
  )
  assert.equal(e.noticeFilename(row("expired_calendar", { serviceId: "S" })), null)
})

test("duplicate_key, entityId and id lists", () => {
  assert.deepEqual(
    e.noticeSubjects(
      row("duplicate_key", {
        filename: "stops.txt",
        fieldName1: "stop_id",
        fieldValue1: "S1",
        newCsvRowNumber: 9,
        oldCsvRowNumber: 4,
      }),
    ),
    [{ kind: "stop", id: "S1" }],
  )
  assert.deepEqual(
    e.noticeSubjects(
      row("duplicate_key", {
        filename: "stop_times.txt",
        fieldName1: "trip_id",
        fieldValue1: "T1",
        fieldName2: "stop_sequence",
        fieldValue2: 3,
      }),
    ),
    [{ kind: "trip", id: "T1" }],
  )
  // calendar_dates' key starts with service_id too.
  assert.deepEqual(
    e.noticeSubjects(
      row("duplicate_key", {
        filename: "calendar_dates.txt",
        fieldName1: "service_id",
        fieldValue1: "X",
      }),
    ),
    [{ kind: "service", id: "X" }],
  )
  assert.deepEqual(
    e.noticeSubjects(
      row("point_near_origin", { filename: "shapes.txt", csvRowNumber: 2, entityId: "SH1" }),
    ),
    [{ kind: "shape", id: "SH1" }],
  )
  assert.deepEqual(
    e.noticeSubjects(
      row("start_and_end_range_out_of_order", {
        filename: "calendar.txt",
        csvRowNumber: 2,
        entityId: "WK",
      }),
    ),
    [{ kind: "service", id: "WK" }],
  )
  assert.deepEqual(
    e.noticeSubjects(
      row("inconsistent_route_type_for_block_id", {
        blockId: "B",
        routeIds: "R1, R2",
        routeTypes: "Bus, Rail",
      }),
    ),
    [
      { kind: "route", id: "R1" },
      { kind: "route", id: "R2" },
    ],
  )
})

test("duplicate_key of a composite key names the key's trip, shape or service", () => {
  // The extension joins a composite key's names and values with "," (CompositeKey), as in its
  // generated-duplicate-key fixture, and gives duplicate_key no csvRowNumber, so no row key is read.
  const dup = (filename, fieldName1, fieldValue1) =>
    row("duplicate_key", {
      fieldName1,
      fieldValue1,
      filename,
      newCsvRowNumber: 4,
      oldCsvRowNumber: 2,
    })
  assert.deepEqual(e.noticeSubjects(dup("stop_times.txt", "trip_id,stop_sequence", "T1,1")), [
    { kind: "trip", id: "T1" },
  ])
  assert.deepEqual(e.noticeSubjects(dup("shapes.txt", "shape_id,shape_pt_sequence", "SH1,1")), [
    { kind: "shape", id: "SH1" },
  ])
  assert.deepEqual(e.noticeSubjects(dup("calendar_dates.txt", "service_id,date", "SV,20260105")), [
    { kind: "service", id: "SV" },
  ])
  // An id may hold a comma; the key's second value (a sequence number or a date) never does.
  assert.deepEqual(e.noticeSubjects(dup("stop_times.txt", "trip_id,stop_sequence", "T,1,7")), [
    { kind: "trip", id: "T,1" },
  ])
  // Other key names, or a value without the second part: no subject.
  assert.deepEqual(e.noticeSubjects(dup("stop_times.txt", "stop_sequence", 7)), [])
  assert.deepEqual(e.noticeSubjects(dup("stop_times.txt", "stop_id,stop_sequence", "A,1")), [])
  assert.deepEqual(e.noticeSubjects(dup("shapes.txt", "trip_id,stop_sequence", "T1,1")), [])
  assert.deepEqual(e.noticeSubjects(dup("stop_times.txt", "trip_id,stop_sequence", "T1")), [])
  assert.deepEqual(e.noticeSubjects(dup("stop_times.txt", "trip_id,stop_sequence", ",1")), [])
  // Without fieldName1, a file whose key is one column is not read as a composite key: the row.
  const nameless = { ...dup("stops.txt", undefined, "A,B"), rowKey: { stop_id: "RS" } }
  assert.deepEqual(e.noticeSubjects(nameless), [{ kind: "stop", id: "RS" }])
  // Its fields name its subject, so its row's place among the trip's rows is not part of it.
  const keyed = {
    ...dup("stop_times.txt", "trip_id,stop_sequence", "T1,1"),
    rowKey: { trip_id: "T1", stop_id: "A", stop_sequence: "1" },
  }
  assert.equal(e.rowPosition(keyed), "")
})

test("file-level notices, unknown codes and malformed JSON", () => {
  assert.deepEqual(
    e.noticeSubjects(row("unknown_column", { filename: "stops.txt", fieldName: "x" })),
    [],
  )
  assert.deepEqual(e.noticeSubjects(row("missing_required_file", { filename: "stops.txt" })), [])
  assert.deepEqual(e.noticeSubjects(row("a_newer_code", { tripId: "T", stopId: "S" })), [
    { kind: "stop", id: "S" },
    { kind: "trip", id: "T" },
  ])
  const broken = {
    code: "stops_too_close",
    severity: "WARNING",
    filename: null,
    csvRowNumber: null,
    notice: "{",
  }
  assert.deepEqual(e.noticeSubjects(broken), [])
  assert.deepEqual(e.noticeFields(broken), {})
})

test("entity keys and the subject index", () => {
  assert.equal(e.entityKey({ kind: "stop", id: "a:b" }), "stop:a:b")
  assert.deepEqual(e.parseEntityKey("stop:a:b"), { kind: "stop", id: "a:b" })
  assert.equal(e.parseEntityKey("station:x"), null)
  assert.equal(e.parseEntityKey("trip:"), null)
  assert.equal(e.parseEntityKey(":x"), null)
  assert.equal(e.subjectLabel({ kind: "trip", id: "T1" }), "trip T1")
  assert.equal(e.codeTitle("stops_too_close"), "Stops too close")
  assert.equal(e.codeTitle("unused_shape"), "Unused shape")
  const rows = [
    row("stops_too_close", { stopId1: "A", stopId2: "B" }),
    row("stop_without_stop_time", { stopId: "A" }),
    row("unknown_column", { filename: "stops.txt" }),
  ]
  const index = e.buildSubjectIndex(rows)
  assert.deepEqual(index.get("stop:A"), [0, 1])
  assert.deepEqual(index.get("stop:B"), [0])
  assert.equal(index.size, 2)
})
