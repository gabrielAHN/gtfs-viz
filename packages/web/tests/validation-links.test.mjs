// Where a validation notice links to in GTFS Viz (src/lib/gtfs-validation/links.ts): every row of
// the link table, the cases with no link, and the Validation page's search parameters.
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
  pathways: new Map(Object.entries(parts.pathways ?? {})),
  pathwaysImported: parts.pathwaysImported ?? true,
  stopTimesImported: parts.stopTimesImported ?? true,
  routes: new Set(parts.routes ?? []),
  trips: new Set(parts.trips ?? []),
  serviceRoutes: new Map(Object.entries(parts.serviceRoutes ?? {})),
  shapeTrips: new Map(Object.entries(parts.shapeTrips ?? {})),
})
const stop = (locationType, parentStation = null) => ({ locationType, parentStation })

const data = lookup({
  stops: {
    LAKE: stop(1),
    "A10-1": stop(0, "LAKE"),
    "12TH_1": stop(2, "12TH"),
    "12TH": stop(1),
    NODE: stop(3, "LAKE"),
    BOARD: stop(4, "A10-1"),
    ALONE: stop(0),
    // A platform whose parent is not in the data (a foreign key's missing parent).
    ORPHAN: stop(0, "NOPE"),
    // A parent that is not a station and has no parent of its own.
    CHILD_OF_STOP: stop(0, "ALONE"),
  },
  pathways: {
    P1: { fromStopId: "NODE", toStopId: "A10-1" },
    P2: { fromStopId: "ALONE", toStopId: "12TH_1" },
    P3: { fromStopId: "ALONE", toStopId: null },
  },
  routes: ["1"],
  trips: ["T1", "T2"],
  serviceRoutes: { SVC: "1" },
  shapeTrips: { SH1: "T2", SH_DELETED_TRIP: "GONE" },
})

const ref = (kind, id) => ({ kind, id })

test("a station links to its page", () => {
  assert.deepEqual(l.noticeLinkTarget(ref("stop", "LAKE"), data), {
    to: "/stations/station/$stationId",
    params: { stationId: "LAKE" },
  })
})

test("a stop with a parent station links to the station's parts, with the part selected", () => {
  assert.deepEqual(l.noticeLinkTarget(ref("stop", "A10-1"), data), {
    to: "/stations/parts/map",
    search: { selectedStationId: "LAKE", selectedNodeId: "A10-1" },
  })
  // An entrance (location type 2), a generic node (3) and a boarding area (4, two levels down).
  assert.deepEqual(l.noticeLinkTarget(ref("stop", "12TH_1"), data), {
    to: "/stations/parts/map",
    search: { selectedStationId: "12TH", selectedNodeId: "12TH_1" },
  })
  assert.equal(l.noticeLinkTarget(ref("stop", "NODE"), data).search.selectedStationId, "LAKE")
  assert.deepEqual(l.noticeLinkTarget(ref("stop", "BOARD"), data), {
    to: "/stations/parts/map",
    search: { selectedStationId: "LAKE", selectedNodeId: "A10-1" },
    note: "Boarding area not shown on this map: its platform is selected",
  })
})

test("a stop with no parent links to the stops map with the stop selected", () => {
  assert.deepEqual(l.noticeLinkTarget(ref("stop", "ALONE"), data), {
    to: "/stops/map",
    search: { selectedStopId: "ALONE" },
  })
})

test("a stop with a parent that is no station has no view: the stops map lists parentless stops only", () => {
  for (const id of ["ORPHAN", "CHILD_OF_STOP"]) {
    assert.equal(l.noticeLinkTarget(ref("stop", id), data), null)
  }
})

test("a pathway-graph notice about a location opens the pathways flow with that node selected", () => {
  // The flow view selects a platform, entrance or generic node from selectedNodeId (also one no
  // pathway reaches); the parts map does not show pathways at all.
  for (const code of ["pathway_unreachable_location", "pathway_dangling_generic_node"]) {
    for (const [id, station] of [
      ["A10-1", "LAKE"],
      ["12TH_1", "12TH"],
      ["NODE", "LAKE"],
    ]) {
      assert.deepEqual(l.noticeLinkTarget(ref("stop", id), data, code), {
        to: "/stations/pathways/flow/column",
        search: { selectedStationId: station, selectedNodeId: id },
      })
    }
  }
})

test("without pathways in the import, a location notice keeps the parts map", () => {
  const none = lookup({ stops: { NODE: stop(3, "LAKE"), LAKE: stop(1) }, pathwaysImported: false })
  assert.deepEqual(l.noticeLinkTarget(ref("stop", "NODE"), none, "pathway_dangling_generic_node"), {
    to: "/stations/parts/map",
    search: { selectedStationId: "LAKE", selectedNodeId: "NODE" },
  })
})

test("a pathway the flow cannot draw opens the station's pathways view and says why", () => {
  const withStation = lookup({
    stops: { LAKE: stop(1), NODE: stop(3, "LAKE"), AWAY: stop(0) },
    pathways: {
      PW_ST: { fromStopId: "NODE", toStopId: "LAKE" },
      PW_OK: { fromStopId: "NODE", toStopId: "NODE" },
    },
  })
  assert.deepEqual(
    l.noticeLinkTarget(ref("pathway", "PW_ST"), withStation, "pathway_to_wrong_location_type"),
    {
      to: "/stations/pathways/flow/column",
      search: { selectedStationId: "LAKE" },
      note: "Pathway not shown: one end is a station, which the pathways view does not draw",
    },
  )
  assert.deepEqual(l.noticeLinkTarget(ref("pathway", "PW_OK"), withStation), {
    to: "/stations/pathways/flow/column",
    search: { selectedStationId: "LAKE", selectedPathwayId: "PW_OK" },
  })
})

test("a boarding area is not a node of the pathways flow: its notice keeps the parts map", () => {
  assert.deepEqual(l.noticeLinkTarget(ref("stop", "BOARD"), data, "pathway_unreachable_location"), {
    to: "/stations/parts/map",
    search: { selectedStationId: "LAKE", selectedNodeId: "A10-1" },
    note: "Boarding area not shown on this map: its platform is selected",
  })
})

test("the code only matters for the pathway-graph codes about a location", () => {
  for (const code of ["stops_too_close", "stop_without_stop_time", undefined]) {
    assert.deepEqual(l.noticeLinkTarget(ref("stop", "A10-1"), data, code), {
      to: "/stations/parts/map",
      search: { selectedStationId: "LAKE", selectedNodeId: "A10-1" },
    })
  }
  // A station, a standalone stop and a missing stop keep their links whatever the code.
  assert.deepEqual(l.noticeLinkTarget(ref("stop", "LAKE"), data, "pathway_unreachable_location"), {
    to: "/stations/station/$stationId",
    params: { stationId: "LAKE" },
  })
  assert.deepEqual(l.noticeLinkTarget(ref("stop", "ALONE"), data, "pathway_unreachable_location"), {
    to: "/stops/map",
    search: { selectedStopId: "ALONE" },
  })
  assert.equal(l.noticeLinkTarget(ref("stop", "GONE"), data, "pathway_unreachable_location"), null)
})

test("a trip links to the trips table with the trip selected", () => {
  assert.deepEqual(l.noticeLinkTarget(ref("trip", "T1"), data), {
    to: "/trips/table",
    search: { selectedTripId: "T1" },
  })
})

test("a route links to its page", () => {
  assert.deepEqual(l.noticeLinkTarget(ref("route", "1"), data), {
    to: "/routes/route/$routeId",
    params: { routeId: "1" },
  })
})

test("a service links to the service view of a route that uses it", () => {
  assert.deepEqual(l.noticeLinkTarget(ref("service", "SVC"), data), {
    to: "/routes/service",
    search: { selectedRouteId: "1", selectedServiceId: "SVC" },
  })
})

test("a shape links to the trip link of a trip that uses it, with a note", () => {
  assert.deepEqual(l.noticeLinkTarget(ref("shape", "SH1"), data), {
    to: "/trips/table",
    search: { selectedTripId: "T2" },
    note: "Shape SH1 has no page: a trip that uses it is opened",
  })
})

test("a pathway links to its station's pathways with the pathway selected", () => {
  // From a generic node of LAKE.
  assert.deepEqual(l.noticeLinkTarget(ref("pathway", "P1"), data), {
    to: "/stations/pathways/flow/column",
    search: { selectedStationId: "LAKE", selectedPathwayId: "P1" },
  })
  // The from end has no station: the to end's station.
  assert.deepEqual(l.noticeLinkTarget(ref("pathway", "P2"), data), {
    to: "/stations/pathways/flow/column",
    search: { selectedStationId: "12TH", selectedPathwayId: "P2" },
  })
})

test("no link when the entity is missing from the data", () => {
  assert.equal(l.noticeLinkTarget(ref("stop", "DELETED"), data), null)
  assert.equal(l.noticeLinkTarget(ref("trip", "GONE"), data), null)
  assert.equal(l.noticeLinkTarget(ref("route", "9"), data), null)
  assert.equal(l.noticeLinkTarget(ref("pathway", "P9"), data), null)
  assert.equal(l.noticeLinkTarget(ref("stop", "X"), lookup()), null)
  assert.equal(l.noticeLinkTarget(ref("stop", "X"), l.emptyLinkLookup()), null)
})

test("no link for a shape no trip uses (unused_shape) or whose trip is gone", () => {
  assert.equal(l.noticeLinkTarget(ref("shape", "UNUSED"), data), null)
  assert.equal(l.noticeLinkTarget(ref("shape", "SH_DELETED_TRIP"), data), null)
})

// A service no trip uses that is in a calendar file opens /routes/service alone (review round 5, F5:
// notice-views.test.mjs); one in neither has no link.
test("no link for a service no trip uses and no calendar file has", () => {
  assert.equal(l.noticeLinkTarget(ref("service", "NO_TRIPS"), data), null)
})

test("no link for a pathway with no station at either end", () => {
  assert.equal(l.noticeLinkTarget(ref("pathway", "P3"), data), null)
  const dangling = lookup({ pathways: { Q: { fromStopId: "MISSING", toStopId: null } } })
  assert.equal(l.noticeLinkTarget(ref("pathway", "Q"), dangling), null)
})

test("a stop whose parent chain loops does not loop forever", () => {
  const loop = lookup({ stops: { A: stop(0, "B"), B: stop(0, "A") } })
  assert.equal(l.noticeLinkTarget(ref("stop", "A"), loop), null)
  assert.equal(l.stationOfStop("A", loop), null)
})

test("stationOfStop", () => {
  assert.equal(l.stationOfStop("LAKE", data), "LAKE")
  assert.equal(l.stationOfStop("BOARD", data), "LAKE")
  assert.equal(l.stationOfStop("ALONE", data), null)
  assert.equal(l.stationOfStop("NOPE", data), null)
})

test("linkIds groups the ids to look up by kind, sorted and without repeats", () => {
  assert.deepEqual(
    l.linkIds([
      ref("stop", "B"),
      ref("stop", "A"),
      ref("stop", "B"),
      ref("trip", "T1"),
      ref("shape", "S"),
      ref("service", "V"),
      ref("route", "R"),
      ref("pathway", "P"),
    ]),
    {
      stops: ["A", "B"],
      pathways: ["P"],
      routes: ["R"],
      trips: ["T1"],
      services: ["V"],
      shapes: ["S"],
      // No stop_times rows to look up (review round 5, F4: notice-views.test.mjs).
      stopTimeRows: [],
    },
  )
})

test("the Validation page's search keeps a known code and a well-formed subject only", () => {
  assert.deepEqual(l.validationSearch({ code: "stops_too_close", subject: "stop:A10-1" }), {
    code: "stops_too_close",
    subject: "stop:A10-1",
  })
  // Ids may hold colons: only the first one separates the kind.
  assert.deepEqual(l.validationSearch({ subject: "trip:a:b" }), { subject: "trip:a:b" })
  for (const search of [
    {},
    { code: "", subject: "" },
    { code: "Not A Code" },
    { code: "../x" },
    { code: 5 },
    { subject: "stop" },
    { subject: "stop:" },
    { subject: ":id" },
    { subject: "planet:earth" },
    { subject: 5 },
    { subject: ["stop:A"] },
  ]) {
    assert.deepEqual(l.validationSearch(search), {}, JSON.stringify(search))
  }
})

// ---- two-trip notices: the trips view in compare mode ----------------------------------------

const twoTrips = (code, a, b, lookupData = data) =>
  l.noticeLink(code, [ref("trip", a), ref("trip", b)], lookupData)

test("duplicate_trips opens the trips view comparing both trips (fixture stoptimes-duplicate-trips: T2, T5)", () => {
  const link = twoTrips("duplicate_trips", "T1", "T2")
  assert.equal(link.target.to, "/trips/table")
  assert.equal(link.target.search.selectedTripId, "T1")
  assert.equal(link.target.search.compareTripIds, "T2")
  assert.equal(link.target.note, undefined)
  assert.equal(link.label, "Open trips T1 and T2 compared")
})

test("block_trips_with_overlapping_stop_times (fixture routescal-blocks: T1, T2) compares both trips", () => {
  const link = twoTrips("block_trips_with_overlapping_stop_times", "T1", "T2")
  assert.equal(link.target.to, "/trips/table")
  assert.equal(link.target.search.selectedTripId, "T1")
  assert.equal(link.target.search.compareTripIds, "T2")
  assert.equal(link.label, "Open trips T1 and T2 compared")
})

test("every two-trip code names its view; the others get none", () => {
  assert.deepEqual([...l.TWO_TRIP_CODES].sort(), [
    "block_trips_with_overlapping_stop_times",
    "duplicate_trips",
  ])
  for (const code of l.TWO_TRIP_CODES) {
    const view = twoTrips(code, "T1", "T2").target.search.view
    assert.ok(view === undefined || ["timeline", "map"].includes(view), `${code}: ${view}`)
  }
})

test("a duplicated trip id (generated-duplicate-key: T1 and T1) opens that trip alone, with a note", () => {
  // The subjects hold the trip once (noticeSubjects drops repeats): the fields tell the two notices' ids.
  const link = l.noticeLink("duplicate_trips", [ref("trip", "T1")], data, {
    tripId1: "T1",
    tripId2: "T1",
  })
  assert.deepEqual(link.target.search, { selectedTripId: "T1" })
  assert.equal(link.target.note, "Both notices name trip T1: its id is duplicated")
  assert.equal(link.label, "Open trip T1")
})

test("when only one of the two trips is in the dataset, that one opens with a note naming the other", () => {
  const first = twoTrips("duplicate_trips", "T1", "GONE")
  assert.deepEqual(first.target.search, { selectedTripId: "T1" })
  assert.equal(first.target.note, "Trip GONE is not in the dataset")
  assert.equal(first.label, "Open trip T1")
  const second = twoTrips("duplicate_trips", "GONE", "T2")
  assert.deepEqual(second.target.search, { selectedTripId: "T2" })
  assert.equal(second.target.note, "Trip GONE is not in the dataset")
  assert.equal(twoTrips("duplicate_trips", "GONE", "ALSO_GONE"), null)
})

test("other codes keep their primary-subject link and label", () => {
  const link = l.noticeLink("stops_too_close", [ref("stop", "ALONE"), ref("stop", "LAKE")], data)
  assert.equal(link.target.to, "/stops/map")
  assert.equal(link.label, "Open stop ALONE")
  assert.equal(l.noticeLink("x", [], data), null)
  // A trip notice about one trip stays a single-trip link.
  assert.deepEqual(l.noticeLink("unused_trip", [ref("trip", "T1")], data).target.search, {
    selectedTripId: "T1",
  })
})

test("linkSubjects keeps both trips of a two-trip code and the primary subject of any other", () => {
  const trips = [ref("trip", "T1"), ref("trip", "T2")]
  assert.deepEqual(l.linkSubjects("duplicate_trips", trips), trips)
  assert.deepEqual(l.linkSubjects("stops_too_close", [ref("stop", "A"), ref("stop", "B")]), [
    ref("stop", "A"),
  ])
  assert.deepEqual(l.linkSubjects("x", []), [])
})

test("without stop_times.txt the compare view has nothing to compare: the first trip opens alone, with a note", () => {
  const noStopTimes = { ...data, stopTimesImported: false }
  for (const code of ["duplicate_trips", "block_trips_with_overlapping_stop_times"]) {
    const link = twoTrips(code, "T1", "T2", noStopTimes)
    assert.deepEqual(link, {
      target: {
        to: "/trips/table",
        search: { selectedTripId: "T1" },
        note: "Stop times not imported: trips cannot be compared, so only trip T1 is opened",
      },
      label: "Open trip T1",
    })
  }
})

test("a duplicated trip id keeps its own note when stop_times.txt is missing too", () => {
  const noStopTimes = { ...data, stopTimesImported: false }
  const link = l.noticeLink("duplicate_trips", [ref("trip", "T1")], noStopTimes, {
    tripId1: "T1",
    tripId2: "T1",
  })
  assert.equal(link.target.note, "Both notices name trip T1: its id is duplicated")
})
