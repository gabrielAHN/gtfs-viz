// What a Validation notice's map preview draws (src/lib/gtfs-validation/noticeGeometry.ts), from real
// notices: the fixtures are the first two notices of each of the 110 codes in the gtfs-duckdb
// extension's test/validation/feeds/*/expected.json (tests/fixtures/notice-geometry-notices.json).
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
// NOTICE_GEOMETRY_ENTRY lets the RED run point this test at a stub with no previews.
const entry = process.env.NOTICE_GEOMETRY_ENTRY ?? `${src}/lib/gtfs-validation/noticeGeometry.ts`
const result = await build({
  entryPoints: [entry],
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
})
const g = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
)
const fixtures = JSON.parse(
  readFileSync(new URL("./fixtures/notice-geometry-notices.json", import.meta.url), "utf8"),
)
const first = (code, feed) => {
  const list = fixtures[code]
  assert.ok(list, `no fixture for ${code}`)
  const found = feed ? list.find((entry) => entry.feed === feed) : list[0]
  assert.ok(found, `no ${code} fixture in ${feed}`)
  return found.notice
}
const geometry = (code, feed, context) => g.noticeGeometry(code, first(code, feed), context)
const all = { stops: true, stopTimes: true, shapes: true }

test("fast_travel_between_far_stops: the trip section between its two stop times", () => {
  const notice = first("fast_travel_between_far_stops", "core-types-unicode")
  const geo = g.noticeGeometry("fast_travel_between_far_stops", notice)
  assert.equal(geo.kind, "trip-section")
  assert.equal(geo.tripId, "T1")
  assert.deepEqual(
    [geo.from.sequence, geo.from.stopId, geo.to.sequence, geo.to.stopId],
    [1, "S1", 10, "S2"],
  )
  assert.equal(geo.summary, "First Stop (08:00) → Second Stop (08:10), 84.5 km at 461 km/h")
})

test("fast_travel_between_consecutive_stops reads the same fields", () => {
  const geo = geometry("fast_travel_between_consecutive_stops")
  assert.equal(geo.kind, "trip-section")
  const n = first("fast_travel_between_consecutive_stops")
  assert.deepEqual(
    [geo.from.sequence, geo.from.stopId, geo.to.sequence, geo.to.stopId, geo.tripId],
    [n.stopSequence1, n.stopId1, n.stopSequence2, n.stopId2, n.tripId],
  )
})

test("stop times named by sequences or by rows", () => {
  const dec = geometry("decreasing_or_equal_stop_time_distance", "stoptimes-distance")
  assert.equal(dec.kind, "trip-section")
  assert.deepEqual([dec.from.sequence, dec.to.sequence, dec.to.stopId], [1, 2, "S2"])
  assert.equal(dec.from.stopId, undefined)

  const arr = geometry("stop_time_with_arrival_before_previous_departure_time")
  assert.equal(arr.kind, "trip-section")
  // csvRowNumber 4 and prevCsvRowNumber 5: the section runs from the smaller row to the larger.
  assert.deepEqual([arr.from.csvRow, arr.to.csvRow, arr.from.sequence], [4, 5, undefined])
  // Rows of a notice found by a recheck do not refer to the imported file.
  assert.equal(
    geometry("stop_time_with_arrival_before_previous_departure_time", undefined, {
      edited: true,
    }),
    null,
  )

  const unsorted = geometry("unsorted_stop_times")
  assert.deepEqual([unsorted.from.csvRow, unsorted.to.csvRow], [2, 5])
})

test("one stop time of a trip", () => {
  for (const code of [
    "missing_trip_edge",
    "stop_time_with_only_arrival_or_departure_time",
    "trip_headsign_matches_intermediate_stop",
    "stop_time_timepoint_without_times",
    "missing_timepoint_value",
  ]) {
    const geo = geometry(code)
    const n = first(code)
    assert.equal(geo.kind, "trip-section", code)
    assert.deepEqual(
      [geo.from.sequence, geo.to.sequence, geo.tripId],
      [n.stopSequence, n.stopSequence, n.tripId],
    )
  }
})

test("two stops with the coordinates the notice carries", () => {
  const geo = geometry("stops_too_close", "stops-distance")
  assert.equal(geo.kind, "stops")
  assert.deepEqual(
    geo.points.map((p) => [p.id, p.lat, p.lon]),
    [
      ["G1", 40.86, -73.95],
      ["G2", 40.86, -73.95],
    ],
  )
  const near = geometry("stop_too_close_to_non_parent_station")
  assert.deepEqual(
    near.points.map((p) => p.id),
    ["D1", "D2"],
  )
  const child = geometry("child_stop_too_far_from_parent_station", "stops-parent-station")
  assert.deepEqual(
    child.points.map((p) => [p.id, p.lat]),
    [
      ["FAR4", 41.089941],
      ["STF", 41.0],
    ],
  )
  assert.equal(geometry("child_stop_far_from_parent_station").points.length, 2)
  assert.deepEqual(
    geometry("stations_too_close").points.map((p) => p.id),
    ["K1", "K3"],
  )
})

test("a stop against its shape, with the matched point", () => {
  const far = geometry("stop_too_far_from_shape", "shapes-match-geo")
  assert.equal(far.kind, "stop-shape")
  assert.equal(far.shapeId, "SA")
  assert.equal(far.tripId, "TA1")
  assert.deepEqual(far.stops, [{ id: "G3", label: "Stop G3", match: [40.7210000061358, -73.98] }])
  assert.match(far.summary, /^Stop G3 is 100 m from shape SA$/)
  // stopName is empty here: the id labels the stop.
  assert.equal(geometry("stop_too_far_from_shape", "generated-foreign-key").stops[0].label, "SZ")
  assert.equal(geometry("stop_too_far_from_shape_using_user_distance").kind, "stop-shape")
  const many = geometry("stop_has_too_many_matches_for_shape")
  assert.equal(many.stops[0].id, "Z1")
  assert.match(many.summary, /matches shape SZ21 in 21 places/)

  const order = geometry("stops_match_shape_out_of_order", "shapes-match-geo")
  assert.deepEqual(
    order.stops.map((s) => [s.id, s.match]),
    [
      ["G1", [40.70100000151763, -73.98]],
      ["G4", [40.73100000006081, -73.98]],
    ],
  )
})

test("a trip against its shape marks the trip's last stop time", () => {
  for (const code of [
    "trip_distance_exceeds_shape_distance",
    "trip_distance_exceeds_shape_distance_below_threshold",
    "trip_with_shape_dist_traveled_but_no_shape_distances",
  ]) {
    const geo = geometry(code)
    assert.equal(geo.kind, "stop-shape", code)
    assert.equal(geo.tripEnd, true)
    assert.deepEqual(geo.stops, [])
  }
  assert.equal(geometry("trip_distance_exceeds_shape_distance", "shapes-match-user").shapeId, "SU")
})

test("shape points", () => {
  const dec = geometry("decreasing_shape_distance")
  assert.equal(dec.kind, "shape-points")
  assert.deepEqual([dec.shapeId, dec.sequences], ["SHD", [1, 2]])
  for (const code of [
    "equal_shape_distance_diff_coordinates",
    "equal_shape_distance_diff_coordinates_distance_below_threshold",
    "equal_shape_distance_same_coordinates",
  ]) {
    assert.deepEqual(geometry(code).sequences, [1, 2], code)
  }
  const single = geometry("single_shape_point")
  assert.deepEqual([single.shapeId, single.sequences], ["SH2", []])
})

test("points near the origin or a pole come from the notice's own coordinates", () => {
  const stop = geometry("point_near_origin", "generated-lat-lon")
  // the first fixture is a shapes.txt row
  assert.equal(stop.kind, "shape-points")
  assert.deepEqual(
    stop.points.map((p) => [p.lat, p.lon]),
    [[0.1, 0.2]],
  )
  const stops = g.noticeGeometry(
    "point_near_origin",
    fixtures.point_near_origin.map((e) => e.notice).find((n) => n.filename === "stops.txt"),
  )
  assert.equal(stops.kind, "stops")
  assert.deepEqual(stops.points[0], { id: "O1", label: "stop O1", lat: 0.5, lon: -0.5 })
  const pole = g.noticeGeometry(
    "point_near_pole",
    fixtures.point_near_pole.map((e) => e.notice).find((n) => n.filename === "stops.txt"),
  )
  assert.deepEqual([pole.points[0].id, pole.points[0].lat], ["P2", -89.5])
})

test("codes whose problem is no place have no preview", () => {
  for (const code of Object.keys(fixtures)) {
    if (g.PREVIEW_CODES.includes(code)) continue
    for (const { notice } of fixtures[code]) {
      assert.equal(g.noticeGeometry(code, notice), null, code)
    }
  }
  for (const code of [
    "invalid_url",
    "missing_required_column",
    "unknown_column",
    "stop_without_stop_time",
    "expired_calendar",
    "duplicate_trips",
  ]) {
    assert.ok(fixtures[code], code)
    assert.equal(g.PREVIEW_CODES.includes(code), false, code)
  }
})

test("every preview code has a fixture and every fixture of one gives a preview", () => {
  assert.ok(g.PREVIEW_CODES.length >= 25)
  for (const code of g.PREVIEW_CODES) {
    assert.ok(fixtures[code], `a preview code without a fixture: ${code}`)
    for (const { feed, notice } of fixtures[code]) {
      const geo = g.noticeGeometry(code, notice)
      assert.ok(geo, `${code} (${feed}) gave no preview`)
      assert.ok(["trip-section", "stops", "stop-shape", "shape-points"].includes(geo.kind))
      assert.ok(geo.summary.length > 0)
    }
  }
})

test("a notice missing the fields it needs has no preview", () => {
  assert.equal(g.noticeGeometry("fast_travel_between_far_stops", { tripId: "T1" }), null)
  assert.equal(g.noticeGeometry("stops_too_close", { stopId1: "A", stopId2: "B" }), null)
  assert.equal(g.noticeGeometry("stop_too_far_from_shape", { stopId: "A" }), null)
  assert.equal(g.noticeGeometry("point_near_origin", { filename: "stops.txt" }), null)
  assert.equal(g.noticeGeometry("not_a_code", {}), null)
})

test("canPreview: a left-out file gives a fallback or no preview", () => {
  const section = geometry("fast_travel_between_far_stops", "core-types-unicode")
  assert.equal(g.canPreview(section, all), true)
  // stop_times.txt left out: a straight line between the two stops from stops.txt
  assert.equal(g.canPreview(section, { ...all, stopTimes: false }), true)
  assert.equal(g.canPreview(section, { stops: false, stopTimes: false, shapes: true }), false)
  // rows of stop_times.txt cannot be drawn without the file
  const rows = geometry("stop_time_with_arrival_before_previous_departure_time")
  assert.equal(g.canPreview(rows, all), true)
  assert.equal(g.canPreview(rows, { ...all, stopTimes: false }), false)
  // two stops with the notice's own coordinates need no file
  const close = geometry("stops_too_close")
  assert.equal(g.canPreview(close, { stops: false, stopTimes: false, shapes: false }), true)
  // a stop and its shape: the stop from stops.txt, or the match point the notice carries
  const far = geometry("stop_too_far_from_shape")
  assert.equal(g.canPreview(far, { stops: false, stopTimes: true, shapes: false }), true)
  assert.equal(g.canPreview(far, { stops: false, stopTimes: false, shapes: true }), true)
  // shape points need shapes.txt unless the notice carries the point
  const pts = geometry("decreasing_shape_distance")
  assert.equal(g.canPreview(pts, all), true)
  assert.equal(g.canPreview(pts, { ...all, shapes: false }), false)
  const origin = geometry("point_near_origin")
  assert.equal(g.canPreview(origin, { stops: false, stopTimes: false, shapes: false }), true)
})

test("highlightEnds: the first and the last id", () => {
  assert.deepEqual(g.highlightEnds(["A", "B"]), { from: "A", to: "B" })
  assert.deepEqual(g.highlightEnds(["A"]), { from: "A", to: "A" })
  assert.equal(g.highlightEnds([]), null)
})
