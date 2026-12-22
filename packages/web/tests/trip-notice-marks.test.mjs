// What the trips view marks for a notice it was opened for (val-ux2 routing, groups B, C and D;
// src/lib/gtfs-validation/tripNoticeMarks.ts): the stop-time rows of a stop-time notice (both rows of a
// pair), the stop and shape points of a shape notice, the trip field of a trip notice. The fields are
// the gtfs DuckDB extension's real notices (its conformance fixtures, test/validation/feeds/*).
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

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
const m = await load("lib/gtfs-validation/tripNoticeMarks.ts")

const row = (code, fields, extra = {}) => ({
  code,
  severity: extra.severity ?? "WARNING",
  filename: extra.filename ?? null,
  csvRowNumber: extra.csvRowNumber ?? null,
  notice: JSON.stringify(fields),
  ...(extra.rowKey ? { rowKey: extra.rowKey } : {}),
  ...(extra.origin ? { origin: extra.origin } : {}),
})

const GROUP_B = [
  "stop_time_with_arrival_before_previous_departure_time",
  "stop_time_with_only_arrival_or_departure_time",
  "too_many_consecutive_stop_times_with_same_time",
  "forbidden_continuous_pickup_drop_off",
  "missing_trip_edge",
  "decreasing_or_equal_stop_time_distance",
  "unsorted_stop_times",
  "fast_travel_between_consecutive_stops",
  "fast_travel_between_far_stops",
]
const GROUP_C_TRIP = [
  "stop_too_far_from_shape",
  "stop_too_far_from_shape_using_user_distance",
  "stops_match_shape_out_of_order",
  "stop_has_too_many_matches_for_shape",
  "trip_distance_exceeds_shape_distance",
  "trip_distance_exceeds_shape_distance_below_threshold",
  "trip_with_shape_dist_traveled_but_no_shape_distances",
]
const GROUP_C_SHAPE = [
  "equal_shape_distance_diff_coordinates",
  "equal_shape_distance_diff_coordinates_distance_below_threshold",
  "equal_shape_distance_same_coordinates",
  "single_shape_point",
  "decreasing_shape_distance",
]
const GROUP_D = [
  "missing_bike_allowance",
  "trip_headsign_matches_intermediate_stop",
  "unusable_trip",
  "unused_trip",
]

test("the group of each code", () => {
  for (const code of GROUP_B) assert.equal(m.tripNoticeGroup(code, null), "B", code)
  for (const code of [...GROUP_C_TRIP, ...GROUP_C_SHAPE])
    assert.equal(m.tripNoticeGroup(code, null), "C", code)
  for (const code of GROUP_D) assert.equal(m.tripNoticeGroup(code, null), "D", code)
  assert.equal(m.tripNoticeGroup("point_near_pole", "shapes.txt"), "C")
  assert.equal(m.tripNoticeGroup("point_near_pole", "stops.txt"), null)
  assert.equal(m.tripNoticeGroup("invalid_time", "stop_times.txt"), "B")
  assert.equal(m.tripNoticeGroup("forbidden_arrival_or_departure_time", null), "B")
  assert.equal(m.tripNoticeGroup("missing_recommended_field", "trips.txt"), "D")
  assert.equal(m.tripNoticeGroup("invalid_url", "routes.txt"), null)
  // Review round 5, F4: a stop time at a station is group B (its trip's Timetable, the row marked).
  assert.equal(m.tripNoticeGroup("location_with_unexpected_stop_time", null), "B")
  assert.equal(m.tripNoticeGroup("duplicate_trips", null), null)
  assert.equal(m.tripNoticeView("stop_too_far_from_shape"), "map")
  assert.equal(m.tripNoticeView("fast_travel_between_far_stops"), "timetable")
  assert.equal(m.tripNoticeView("unused_trip"), "timetable")
  assert.equal(m.tripNoticeView("stops_too_close"), null)
})

test("group B: a pair by stop_sequence marks both rows", () => {
  const marks = m.tripNoticeMarks(
    row("fast_travel_between_far_stops", {
      tripId: "T1",
      stopId1: "S1",
      stopId2: "S2",
      stopSequence1: 1,
      stopSequence2: 10,
      csvRowNumber1: 2,
      csvRowNumber2: 3,
    }),
  )
  assert.equal(marks.view, "timetable")
  assert.deepEqual(marks.stopTimes, [
    { sequence: 1, stopId: "S1" },
    { sequence: 10, stopId: "S2" },
  ])
  assert.deepEqual(marks.fields, [])
  const distance = m.tripNoticeMarks(
    row("decreasing_or_equal_stop_time_distance", {
      tripId: "TU5",
      stopId: "U10",
      stopSequence: 2,
      prevStopSequence: 1,
      csvRowNumber: 15,
      prevCsvRowNumber: 14,
    }),
  )
  assert.deepEqual(distance.stopTimes, [{ sequence: 1 }, { sequence: 2, stopId: "U10" }])
})

test("group B: rows named by stop_times.txt row; none for a notice found by rechecking edits", () => {
  const fields = { tripId: "T1", csvRowNumber: 4, prevCsvRowNumber: 5, arrivalTime: "08:20:00" }
  const code = "stop_time_with_arrival_before_previous_departure_time"
  assert.deepEqual(m.tripNoticeMarks(row(code, fields)).stopTimes, [{ csvRow: 5 }, { csvRow: 4 }])
  assert.deepEqual(m.tripNoticeMarks(row(code, fields, { origin: "edit" })).stopTimes, [])
  assert.deepEqual(
    m.tripNoticeMarks(
      row("unsorted_stop_times", { tripId: "T1", startCsvRowNumber: 2, endCsvRowNumber: 5 }),
    ).stopTimes,
    [{ csvRow: 2 }, { csvRow: 5 }],
  )
  assert.deepEqual(
    m.tripNoticeMarks(
      row("forbidden_continuous_pickup_drop_off", {
        tripId: "T1",
        stopTimeCsvRowNumber: 3,
        routeCsvRowNumber: 2,
      }),
    ).stopTimes,
    [{ csvRow: 3 }],
  )
  const same = m.tripNoticeMarks(
    row("too_many_consecutive_stop_times_with_same_time", {
      tripId: "TE",
      time: "09:00:00",
      entityCount: 6,
    }),
  )
  assert.equal(same.sameTime, "09:00:00")
  assert.deepEqual(same.stopTimes, [])
})

test("group B: a row-level notice on stop_times.txt marks its row by its row key", () => {
  const withKey = row(
    "invalid_time",
    {
      filename: "stop_times.txt",
      csvRowNumber: 3,
      fieldName: "departure_time",
      fieldValue: "8:10:0",
    },
    {
      filename: "stop_times.txt",
      csvRowNumber: 3,
      rowKey: { trip_id: "T1", stop_id: "S2", stop_sequence: "2" },
    },
  )
  assert.deepEqual(m.tripNoticeMarks(withKey).stopTimes, [{ sequence: 2, stopId: "S2" }])
  const noKey = row(
    "missing_pickup_or_drop_off_window",
    { csvRowNumber: 13, endPickupDropOffWindow: "09:00:00" },
    { csvRowNumber: 13 },
  )
  // Its file comes from the code (entities.ts ROW_FILES): stop_times.txt.
  assert.equal(m.tripNoticeMarks(noKey).group, "B")
  assert.deepEqual(m.tripNoticeMarks(noKey).stopTimes, [{ csvRow: 13 }])
  const duplicate = row(
    "duplicate_key",
    {
      filename: "stop_times.txt",
      fieldName1: "trip_id,stop_sequence",
      fieldValue1: "T1,129",
      newCsvRowNumber: 5,
      oldCsvRowNumber: 3,
    },
    { filename: "stop_times.txt" },
  )
  assert.deepEqual(m.tripNoticeMarks(duplicate).stopTimes, [{ sequence: 129 }])
})

test("group C: the map draws the notice's preview; the stop's row is marked for the Timetable", () => {
  const marks = m.tripNoticeMarks(
    row("stop_too_far_from_shape", {
      tripId: "TU1",
      shapeId: "SU",
      stopId: "U3",
      stopName: "Stop U3",
      match: [40.72195, -73.85],
      geoDistanceToShape: 105.6,
      stopTimeCsvRowNumber: 4,
      tripCsvRowNumber: 2,
    }),
  )
  assert.equal(marks.view, "map")
  assert.equal(marks.geometry.kind, "stop-shape")
  assert.deepEqual(marks.geometry.stops, [
    { id: "U3", label: "Stop U3", match: [40.72195, -73.85] },
  ])
  assert.deepEqual(marks.stopTimes, [{ csvRow: 4, stopId: "U3" }])
  const points = m.tripNoticeMarks(
    row("decreasing_shape_distance", {
      shapeId: "SHD",
      shapePtSequence: 1,
      prevShapePtSequence: 2,
      csvRowNumber: 6,
      prevCsvRowNumber: 5,
    }),
  )
  assert.equal(points.geometry.kind, "shape-points")
  assert.deepEqual(points.geometry.sequences, [1, 2])
  assert.deepEqual(
    m.tripNoticeMarks(row("single_shape_point", { shapeId: "SH2", csvRowNumber: 5 })).geometry
      .sequences,
    [],
  )
})

test("group D: the trip field the notice names", () => {
  const headsign = m.tripNoticeMarks(
    row("trip_headsign_matches_intermediate_stop", {
      tripId: "T1",
      tripHeadsign: "second stop",
      stopId1: "S2",
      stopId2: "S3",
      stopSequence: 2,
      csvRowNumber: 2,
    }),
  )
  assert.deepEqual(headsign.fields, ["trip_headsign"])
  assert.deepEqual(headsign.stopTimes, [{ sequence: 2, stopId: "S2" }])
  assert.deepEqual(
    m.tripNoticeMarks(row("missing_bike_allowance", { tripId: "T13", routeId: "F1" })).fields,
    ["bikes_allowed"],
  )
  assert.deepEqual(m.tripNoticeMarks(row("unusable_trip", { tripId: "T1" })).fields, ["stop_times"])
  assert.deepEqual(m.tripNoticeMarks(row("unused_trip", { tripId: "T1" })).fields, ["stop_times"])
  const recommended = row(
    "missing_recommended_field",
    { filename: "trips.txt", csvRowNumber: 2, fieldName: "trip_headsign" },
    { filename: "trips.txt", csvRowNumber: 2, rowKey: { trip_id: "T1" } },
  )
  assert.deepEqual(m.tripNoticeMarks(recommended).fields, ["trip_headsign"])
  const foreign = row(
    "foreign_key_violation",
    {
      childFilename: "trips.txt",
      childFieldName: "shape_id",
      parentFilename: "shapes.txt",
      parentFieldName: "shape_id",
      fieldValue: "SH9",
      csvRowNumber: 2,
    },
    { filename: "trips.txt" },
  )
  assert.deepEqual(m.tripNoticeMarks(foreign).fields, ["shape_id"])
  // A trips.txt field the summary does not know marks nothing (never another field).
  const unknown = row(
    "unexpected_enum_value",
    { filename: "trips.txt", fieldName: "cars_allowed", fieldValue: 9 },
    { filename: "trips.txt" },
  )
  assert.deepEqual(m.tripNoticeMarks(unknown).fields, [])
})

test("malformed and foreign notices mark nothing and throw nothing", () => {
  assert.equal(m.tripNoticeMarks(row("stops_too_close", { stopId1: "A", stopId2: "B" })), null)
  assert.equal(
    m.tripNoticeMarks({
      code: "not_a_code",
      severity: "ERROR",
      filename: null,
      csvRowNumber: null,
      notice: "{",
    }),
    null,
  )
  const broken = m.tripNoticeMarks({
    code: "fast_travel_between_far_stops",
    severity: "WARNING",
    filename: null,
    csvRowNumber: null,
    notice: "not json",
  })
  assert.deepEqual(broken.stopTimes, [])
  const strings = m.tripNoticeMarks(row("missing_trip_edge", { tripId: "T1", stopSequence: "one" }))
  assert.deepEqual(strings.stopTimes, [])
})

test("the focus names the selected trip, or the shape it uses", () => {
  const focus = { code: "single_shape_point", subject: { kind: "shape", id: "SH" } }
  assert.equal(m.focusNamesTrip(focus, "T1", "SH"), true)
  assert.equal(m.focusNamesTrip(focus, "T1", "OTHER"), false)
  assert.equal(m.focusNamesTrip(focus, "T1", null), false)
  const tripFocus = { code: "unused_trip", subject: { kind: "trip", id: "T1" } }
  assert.equal(m.focusNamesTrip(tripFocus, "T1", null), true)
  assert.equal(m.focusNamesTrip(tripFocus, "T2", null), false)
  assert.equal(m.focusNamesTrip(null, "T1", null), false)
  // Only the focused code's notices are marked.
  const notices = [
    row("missing_trip_edge", { tripId: "T1", stopSequence: 1 }),
    row("fast_travel_between_far_stops", { tripId: "T1", stopSequence1: 1, stopSequence2: 3 }),
    row("missing_trip_edge", { tripId: "T1", stopSequence: 3 }),
  ]
  const marks = m.focusedTripMarks(
    { code: "missing_trip_edge", subject: { kind: "trip", id: "T1" } },
    notices,
  )
  assert.deepEqual(
    marks.map((mark) => mark.stopTimes),
    [[{ sequence: 1 }], [{ sequence: 3 }]],
  )
  assert.deepEqual(
    m.focusedTripMarks({ code: "bogus", subject: { kind: "trip", id: "T1" } }, notices),
    [],
  )
  assert.deepEqual(m.focusedTripMarks(null, notices), [])
})

test("the accessible name of a mark", () => {
  assert.equal(
    m.markLabel("WARNING", "Fast travel between far stops"),
    "Warning: Fast travel between far stops",
  )
  assert.equal(m.markLabel("ERROR", "Invalid time"), "Error: Invalid time")
  assert.equal(m.markLabel("weird", "X"), "Info: X")
})

// Review round 5, F4: location_with_unexpected_stop_time marks its stop_times.txt row (by its row
// number, with the stop it names); a notice found by rechecking edits marks nothing. Its subject is the
// stop, which names the trip the link opened only through that row: the trips view resolves the row
// within the selected trip (a row of another trip is never marked).
test("F4: a stop time at a station marks its row, the stop the subject", () => {
  const fields = { csvRowNumber: 3, stopId: "ST1", stopName: "Central", stopTimeCsvRowNumber: 19 }
  const mark = m.tripNoticeMarks(row("location_with_unexpected_stop_time", fields))
  assert.equal(mark.group, "B")
  assert.equal(mark.view, "timetable")
  assert.deepEqual(mark.stopTimes, [{ csvRow: 19, stopId: "ST1" }])
  assert.deepEqual(mark.fields, [])
  const edited = m.tripNoticeMarks(
    row("location_with_unexpected_stop_time", fields, { origin: "edit" }),
  )
  assert.deepEqual(edited.stopTimes, [])
  const focus = { code: "location_with_unexpected_stop_time", subject: { kind: "stop", id: "ST1" } }
  assert.equal(m.focusNamesTrip(focus, "T7", null), true)
  assert.equal(m.focusNamesTrip(focus, null, null), false)
  // Another code about a stop does not name a trip.
  assert.equal(
    m.focusNamesTrip({ code: "stops_too_close", subject: { kind: "stop", id: "ST1" } }, "T7", null),
    false,
  )
  // The csv rows a focus on a stop needs resolved in the selected trip.
  assert.deepEqual(
    m.focusedStopTimeRows(focus, [
      row("location_with_unexpected_stop_time", fields),
      row("location_with_unexpected_stop_time", { ...fields, stopTimeCsvRowNumber: 7 }),
      row(
        "location_with_unexpected_stop_time",
        { ...fields, stopTimeCsvRowNumber: 8 },
        { origin: "edit" },
      ),
      row("stops_too_close", { stopId1: "ST1", stopId2: "X" }),
    ]),
    [7, 19],
  )
})
