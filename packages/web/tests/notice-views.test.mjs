// A notice's landing on the trips view (val-ux2 routing, groups B, C and D): the tab its Open link
// chooses by code (src/lib/gtfs-validation/links.ts): the Map for a shape notice (group C), the
// Timetable (no view parameter, as before) for stop-time and trip-field notices (groups B and D); the
// other groups keep their landings. What the trips view marks there: trip-notice-marks.test.mjs.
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
const l = await load("lib/gtfs-validation/links.ts")

const lookup = (parts = {}) => ({
  stops: new Map(Object.entries(parts.stops ?? {})),
  pathways: new Map(),
  pathwaysImported: false,
  stopTimesImported: parts.stopTimesImported ?? true,
  routes: new Set(parts.routes ?? []),
  trips: new Set(parts.trips ?? ["T1"]),
  serviceRoutes: new Map(Object.entries(parts.serviceRoutes ?? {})),
  shapeTrips: new Map(Object.entries(parts.shapeTrips ?? {})),
})

const trip = { kind: "trip", id: "T1" }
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

test("group C trip codes open the trip's Map", () => {
  for (const code of GROUP_C_TRIP) {
    const link = l.focusedNoticeLink(code, [trip], lookup(), { tripId: "T1" })
    assert.equal(link.target.to, "/trips/table", code)
    assert.deepEqual(
      link.target.search,
      { selectedTripId: "T1", view: "map", noticeCode: code, noticeSubject: "trip:T1" },
      code,
    )
  }
})

test("group C shape codes open a trip that uses the shape, on its Map, with the note", () => {
  for (const code of GROUP_C_SHAPE) {
    const link = l.focusedNoticeLink(
      code,
      [{ kind: "shape", id: "SH" }],
      lookup({ shapeTrips: { SH: "T1" } }),
    )
    assert.deepEqual(
      link.target.search,
      { selectedTripId: "T1", view: "map", noticeCode: code, noticeSubject: "shape:SH" },
      code,
    )
    assert.equal(link.target.note, "Shape SH has no page: a trip that uses it is opened")
  }
  // A shape point near the origin: on shapes.txt its subject is the shape (Map); on stops.txt a stop.
  const shapePoint = l.noticeLink(
    "point_near_origin",
    [{ kind: "shape", id: "SH" }],
    lookup({ shapeTrips: { SH: "T1" } }),
  )
  assert.equal(shapePoint.target.search.view, "map")
  const stopPoint = l.noticeLink(
    "point_near_origin",
    [{ kind: "stop", id: "S1" }],
    lookup({ stops: { S1: { locationType: 0, parentStation: null } } }),
  )
  assert.deepEqual(stopPoint.target, { to: "/stops/map", search: { selectedStopId: "S1" } })
})

test("groups B and D open the Timetable (no view parameter, as before)", () => {
  for (const code of [...GROUP_B, ...GROUP_D, "invalid_time", "missing_recommended_field"]) {
    const link = l.noticeLink(code, [trip], lookup())
    assert.deepEqual(link.target, { to: "/trips/table", search: { selectedTripId: "T1" } }, code)
  }
})

test("without stop times the Map is not offered: the trip opens as before", () => {
  const link = l.noticeLink("stop_too_far_from_shape", [trip], lookup({ stopTimesImported: false }))
  assert.deepEqual(link.target, { to: "/trips/table", search: { selectedTripId: "T1" } })
})

test("other groups keep their landings", () => {
  // Two trips: the compare view (group F), unchanged.
  const pair = l.noticeLink(
    "block_trips_with_overlapping_stop_times",
    [trip, { kind: "trip", id: "T2" }],
    lookup({ trips: ["T1", "T2"] }),
    { tripIdA: "T1", tripIdB: "T2" },
  )
  assert.deepEqual(pair.target.search, {
    selectedTripId: "T1",
    compareTripIds: "T2",
    view: "timeline",
  })
  // A stop (group G).
  const stop = l.noticeLink(
    "location_with_unexpected_stop_time",
    [{ kind: "stop", id: "S1" }],
    lookup({ stops: { S1: { locationType: 0, parentStation: null } } }),
  )
  assert.deepEqual(stop.target, { to: "/stops/map", search: { selectedStopId: "S1" } })
  // A trip code outside the groups keeps the Timetable without a view parameter.
  const other = l.noticeLink("missing_timepoint_value", [trip], lookup())
  assert.deepEqual(other.target, { to: "/trips/table", search: { selectedTripId: "T1" } })
})
