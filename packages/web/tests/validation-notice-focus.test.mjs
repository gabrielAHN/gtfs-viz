// An Open link on the Validation page carries its notice to the landing view
// (src/lib/gtfs-validation/links.ts focusedNoticeLink, src/lib/gtfs-validation/noticeFocus.ts): the
// link's search parameters, reading them back, the order a selection status lists its notices in
// (the linked one first, never behind "and N more"), and the selections that also list the notices
// of what they show through themselves (a trip's shape, a stop's child stops).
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
const f = await load("lib/gtfs-validation/noticeFocus.ts")
const k = await load("lib/gtfs-validation/noticeKey.ts")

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

const station = {
  ST: stop(1),
  P1: stop(0, "ST"),
  BA: stop(4, "P1"),
  N1: stop(3, "ST"),
}

test("a service link opens the route's service tab carrying the notice and the service", () => {
  const link = l.focusedNoticeLink(
    "expired_calendar",
    [{ kind: "service", id: "ASP26GEN-1038-Sunday-00_C41" }],
    lookup({ serviceRoutes: { "ASP26GEN-1038-Sunday-00_C41": "1" } }),
  )
  assert.deepEqual(link.target, {
    to: "/routes/service",
    search: {
      selectedRouteId: "1",
      selectedServiceId: "ASP26GEN-1038-Sunday-00_C41",
      noticeCode: "expired_calendar",
      noticeSubject: "service:ASP26GEN-1038-Sunday-00_C41",
    },
  })
  assert.equal(link.label, "Open service ASP26GEN-1038-Sunday-00_C41")
})

test("a station, a route: the path's own targets get a search with the notice", () => {
  const data = lookup({ stops: station, routes: ["R1"] })
  assert.deepEqual(
    l.focusedNoticeLink("missing_recommended_field", [{ kind: "stop", id: "ST" }], data).target,
    {
      to: "/stations/station/$stationId",
      params: { stationId: "ST" },
      search: { noticeCode: "missing_recommended_field", noticeSubject: "stop:ST" },
    },
  )
  assert.deepEqual(
    l.focusedNoticeLink("route_color_contrast", [{ kind: "route", id: "R1" }], data).target,
    {
      to: "/routes/route/$routeId",
      params: { routeId: "R1" },
      search: { noticeCode: "route_color_contrast", noticeSubject: "route:R1" },
    },
  )
})

test("a boarding area: its platform is selected, the note stays, the notice names the boarding area", () => {
  const link = l.focusedNoticeLink(
    "wrong_parent_location_type",
    [{ kind: "stop", id: "BA" }],
    lookup({ stops: station }),
  )
  assert.deepEqual(link.target, {
    to: "/stations/parts/map",
    search: {
      selectedStationId: "ST",
      selectedNodeId: "P1",
      noticeCode: "wrong_parent_location_type",
      noticeSubject: "stop:BA",
    },
    note: "Boarding area not shown on this map: its platform is selected",
  })
})

test("a shape notice opens a trip that uses it; the notice names the shape", () => {
  const link = l.focusedNoticeLink(
    "single_shape_point",
    [{ kind: "shape", id: "SH" }],
    lookup({ trips: ["T1"], shapeTrips: { SH: "T1" } }),
  )
  assert.deepEqual(link.target, {
    to: "/trips/table",
    // A shape notice opens the trip's Map (val-ux2 routing group C).
    search: {
      selectedTripId: "T1",
      view: "map",
      noticeCode: "single_shape_point",
      noticeSubject: "shape:SH",
    },
    note: "Shape SH has no page: a trip that uses it is opened",
  })
})

test("pathway links: the pathway selected, or the station only with its note", () => {
  const data = lookup({
    stops: station,
    pathways: {
      PW: { fromStopId: "P1", toStopId: "N1" },
      PX: { fromStopId: "P1", toStopId: "GONE" },
    },
  })
  assert.deepEqual(
    l.focusedNoticeLink("pathway_loop", [{ kind: "pathway", id: "PW" }], data).target,
    {
      to: "/stations/pathways/flow/column",
      search: {
        selectedStationId: "ST",
        selectedPathwayId: "PW",
        noticeCode: "pathway_loop",
        noticeSubject: "pathway:PW",
      },
    },
  )
  assert.deepEqual(
    l.focusedNoticeLink("foreign_key_violation", [{ kind: "pathway", id: "PX" }], data).target,
    {
      to: "/stations/pathways/flow/column",
      search: {
        selectedStationId: "ST",
        noticeCode: "foreign_key_violation",
        noticeSubject: "pathway:PX",
      },
      note: "Pathway not shown: one end is not a stop of the feed",
    },
  )
  assert.deepEqual(
    l.focusedNoticeLink("pathway_unreachable_location", [{ kind: "stop", id: "N1" }], data).target,
    {
      to: "/stations/pathways/flow/column",
      search: {
        selectedStationId: "ST",
        selectedNodeId: "N1",
        noticeCode: "pathway_unreachable_location",
        noticeSubject: "stop:N1",
      },
    },
  )
})

test("a pathway between two stations: neither flow draws it, its from station opens with a note", () => {
  const data = lookup({
    stops: { ...station, ST2: stop(1), Q1: stop(0, "ST2") },
    pathways: {
      PC: { fromStopId: "P1", toStopId: "Q1" },
      PD: { fromStopId: "Q1", toStopId: "P1" },
    },
  })
  assert.deepEqual(
    l.focusedNoticeLink("missing_recommended_field", [{ kind: "pathway", id: "PC" }], data).target,
    {
      to: "/stations/pathways/flow/column",
      search: {
        selectedStationId: "ST",
        noticeCode: "missing_recommended_field",
        noticeSubject: "pathway:PC",
      },
      note: "Pathway not shown: its ends are in two stations",
    },
  )
  assert.equal(
    l.noticeLinkTarget({ kind: "pathway", id: "PD" }, data).search.selectedStationId,
    "ST2",
  )
})

test("two-trip links: the notice names the trip the view selects", () => {
  const data = lookup({ trips: ["A", "B"] })
  const subjects = [
    { kind: "trip", id: "B" },
    { kind: "trip", id: "A" },
  ]
  const compared = l.focusedNoticeLink("duplicate_trips", subjects, data, {
    tripId1: "A",
    tripId2: "B",
  })
  assert.deepEqual(compared.target.search, {
    selectedTripId: "A",
    compareTripIds: "B",
    noticeCode: "duplicate_trips",
    noticeSubject: "trip:A",
  })
  const alone = l.focusedNoticeLink("duplicate_trips", [{ kind: "trip", id: "A" }], data, {
    tripId1: "A",
    tripId2: "A",
  })
  assert.equal(alone.target.search.noticeSubject, "trip:A")
  assert.equal(alone.target.note, "Both notices name trip A: its id is duplicated")
})

test("control: noticeLink itself is unchanged, and no link stays no link", () => {
  const data = lookup({ trips: ["T1"] })
  assert.deepEqual(l.noticeLink("x_code", [{ kind: "trip", id: "T1" }], data).target, {
    to: "/trips/table",
    search: { selectedTripId: "T1" },
  })
  assert.equal(l.focusedNoticeLink("x_code", [{ kind: "trip", id: "GONE" }], data), null)
  assert.equal(l.focusedNoticeLink("x_code", [], data), null)
})

test("parseNoticeFocus reads both parameters and drops a malformed one", () => {
  assert.deepEqual(
    f.parseNoticeFocus({ noticeCode: "pathway_loop", noticeSubject: "pathway:P:1" }),
    {
      code: "pathway_loop",
      subject: { kind: "pathway", id: "P:1" },
    },
  )
  assert.equal(f.parseNoticeFocus({}), null)
  assert.equal(f.parseNoticeFocus({ noticeCode: "pathway_loop" }), null)
  assert.equal(f.parseNoticeFocus({ noticeCode: "Bad Code", noticeSubject: "stop:A" }), null)
  assert.equal(f.parseNoticeFocus({ noticeCode: "x", noticeSubject: "planet:A" }), null)
  assert.deepEqual(f.noticeFocusParams({ noticeCode: "x", noticeSubject: "stop:A", other: 1 }), {
    noticeCode: "x",
    noticeSubject: "stop:A",
  })
  assert.deepEqual(f.noticeFocusParams({ noticeCode: "x" }), {})
})

test("noticeKey: the link carries the notice's key, read back; a malformed key alone is dropped", () => {
  const link = l.focusedNoticeLink(
    "route_color_contrast",
    [{ kind: "route", id: "R1" }],
    lookup({ routes: ["R1"] }),
    {},
    { noticeKey: "1x9ab" },
  )
  assert.equal(link.target.search.noticeKey, "1x9ab")
  assert.equal(link.target.search.noticeSubject, "route:R1")
  const without = l.focusedNoticeLink(
    "route_color_contrast",
    [{ kind: "route", id: "R1" }],
    lookup({ routes: ["R1"] }),
  )
  assert.equal("noticeKey" in without.target.search, false)
  assert.deepEqual(
    f.parseNoticeFocus({ noticeCode: "x", noticeSubject: "stop:A", noticeKey: "1x9ab" }),
    { code: "x", subject: { kind: "stop", id: "A" }, key: "1x9ab" },
  )
  for (const bad of ["", "UPPER", "with space", "12345678", 7]) {
    assert.deepEqual(
      f.parseNoticeFocus({ noticeCode: "x", noticeSubject: "stop:A", noticeKey: bad }),
      { code: "x", subject: { kind: "stop", id: "A" } },
      `noticeKey ${JSON.stringify(bad)}`,
    )
  }
  assert.deepEqual(
    f.noticeFocusParams({ noticeCode: "x", noticeSubject: "stop:A", noticeKey: "k1" }),
    { noticeCode: "x", noticeSubject: "stop:A", noticeKey: "k1" },
  )
  assert.deepEqual(f.noticeFocusParams({ noticeKey: "k1" }), {})
})

const notice = (code, n = 0) => ({ code, severity: "WARNING", n })
const sections = () => [
  { ref: { kind: "stop", id: "ST" }, notices: [notice("a"), notice("b")] },
  {
    ref: { kind: "stop", id: "P1" },
    notices: [notice("c", 1), notice("d", 2), notice("c", 3), notice("e", 4)],
  },
  { ref: { kind: "pathway", id: "PW" }, notices: [notice("f")] },
]

test("focusedNotice: the notice with the link's key, else the first of its code about its subject", () => {
  const row = (code, n) => ({ code, severity: "WARNING", notice: JSON.stringify({ n }) })
  const P1 = { kind: "stop", id: "P1" }
  const list = [
    { ref: { kind: "stop", id: "ST" }, notices: [row("c", 0)] },
    { ref: P1, notices: [row("c", 1), row("d", 2), row("c", 3)] },
  ]
  const third = list[1].notices[2]
  assert.equal(f.focusedNotice(list, { code: "c", subject: P1, key: k.noticeKey(third) }), third)
  // A key no notice has any more (found again with other values): the first of its code.
  assert.equal(f.focusedNotice(list, { code: "c", subject: P1, key: "zzz" }), list[1].notices[0])
  assert.equal(f.focusedNotice(list, { code: "c", subject: P1 }), list[1].notices[0])
  assert.equal(f.focusedNotice(list, { code: "a", subject: P1 }), null)
  assert.equal(f.focusedNotice(list, { code: "c", subject: { kind: "stop", id: "X" } }), null)
  assert.equal(f.focusedNotice(list, null), null)
})

test("focusOrder: the focused subject first, the linked code first within it", () => {
  const ordered = f.focusOrder(sections(), { code: "e", subject: { kind: "stop", id: "P1" } })
  assert.deepEqual(
    ordered.map((s) => s.ref.id),
    ["P1", "ST", "PW"],
  )
  assert.deepEqual(
    ordered[0].notices.map((n) => `${n.code}${n.n}`),
    ["e4", "c1", "d2", "c3"],
  )
  // Several notices of the code keep their order.
  assert.deepEqual(
    f
      .focusOrder(sections(), { code: "c", subject: { kind: "stop", id: "P1" } })[0]
      .notices.map((n) => `${n.code}${n.n}`),
    ["c1", "c3", "d2", "e4"],
  )
})

test("focusOrder and focusApplies: a focus that is not about these subjects changes nothing", () => {
  for (const focus of [
    null,
    { code: "e", subject: { kind: "stop", id: "OTHER" } },
    { code: "zzz", subject: { kind: "stop", id: "P1" } },
  ]) {
    assert.deepEqual(f.focusOrder(sections(), focus), sections())
    assert.equal(f.focusApplies(sections(), focus), false)
  }
  assert.equal(
    f.focusApplies(sections(), { code: "f", subject: { kind: "pathway", id: "PW" } }),
    true,
  )
})

test("listedSections: at most ten notices, and a focused notice is never behind 'and N more'", () => {
  const many = [
    {
      ref: { kind: "stop", id: "ST" },
      notices: Array.from({ length: 12 }, (_, i) => notice("pathway_unreachable_location", i)),
    },
    { ref: { kind: "stop", id: "N9" }, notices: [notice("pathway_dangling_generic_node", 99)] },
  ]
  const plain = f.listedSections(many, null, 10)
  assert.equal(plain.listed, 10)
  assert.equal(plain.total, 13)
  assert.deepEqual(
    plain.sections.map((s) => s.ref.id),
    ["ST"],
  )
  const focused = f.listedSections(
    many,
    { code: "pathway_dangling_generic_node", subject: { kind: "stop", id: "N9" } },
    10,
  )
  assert.equal(focused.listed, 10)
  assert.equal(focused.total, 13)
  assert.deepEqual(
    focused.sections.map((s) => [s.ref.id, s.shown.length]),
    [
      ["N9", 1],
      ["ST", 9],
    ],
  )
  assert.equal(focused.sections[0].shown[0].code, "pathway_dangling_generic_node")
})

test("a trip's status lists its shape under the shape's name; a stop's, its child stops", () => {
  assert.deepEqual(f.tripStatusSubjects("T1", "SH"), [
    { kind: "trip", id: "T1", label: "Trip T1" },
    { kind: "shape", id: "SH", label: "Shape SH" },
  ])
  assert.deepEqual(f.tripStatusSubjects("T1", null), [{ kind: "trip", id: "T1", label: "Trip T1" }])
  assert.deepEqual(
    f.stopStatusSubjects({ id: "P1", name: "Platform 1" }, [
      { id: "BA", name: "Boarding area A" },
      { id: "BB", name: null },
      { id: "P1", name: "Platform 1" },
    ]),
    [
      { kind: "stop", id: "P1", label: "Platform 1 (P1)" },
      { kind: "stop", id: "BA", label: "Boarding area A (BA)" },
      { kind: "stop", id: "BB", label: "BB" },
    ],
  )
})
