import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import ts from "typescript"
import vm from "node:vm"

const require = createRequire(import.meta.url)

const load = (rel, imports = {}) => {
  const exports = {}
  const source = readFileSync(new URL(rel, import.meta.url), "utf8")
  const out = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInThisContext(`(function (exports, require) { ${out} })`)(
    exports,
    (id) => imports[id] ?? require(id),
  )
  return exports
}

const lib = "../../lib/lib/deckgl/"
const fanCode = load(`${lib}fan-code.ts`)
const smoothAlong = load(`${lib}smooth-along.ts`)
const paths = load(`${lib}route-shape-paths.ts`, {
  "./fan-code.js": fanCode,
  "./smooth-along.js": smoothAlong,
})
const layers = { ...fanCode, ...paths }

// What the map reads from the database: two routes on one street, and one whose line was drawn.
const FEED = [
  { route_id: "1", route_name: "One", route_type_name: "Bus" },
  { route_id: "2", route_name: "Two", route_type_name: "Bus" },
  {
    route_id: "3",
    route_name: "Three",
    route_type_name: "Rail",
    shape_points_json: JSON.stringify([
      { lat: 1, lon: 1 },
      { lat: 1, lon: 2 },
    ]),
  },
]
const shapeOf = (route_id, separate) => ({
  route_id,
  shape_id: `shape-${route_id}`,
  lons: [0, 0.01],
  lats: [0, 0],
  ...(separate
    ? { band_count: 2, slots: [0.5, 0.5], turnRadii: [900, 900], bandCounts: [2, 2] }
    : {}),
})

const open = ({ lanes = new Set(), finish = () => {} } = {}) => {
  const calls = { finished: [], read: [] }
  const data = {
    fetchServiceRoutesData: async () => FEED,
    layOutRouteLanes: async () => lanes,
    finishRouteShapeBands: async (_conn, ids) => {
      finish()
      calls.finished.push(...ids)
    },
    fetchRouteShapePaths: async (_conn, ids, { offset }) => {
      calls.read.push({ ids, offset })
      return ids.map((id) => shapeOf(id, offset))
    },
    shapeRowsToPaths: (rows) =>
      rows.length === 0
        ? []
        : [
            {
              route_id: rows[0].route_id,
              shape_id: rows[0].shape_id,
              lons: rows.map((row) => row.shape_pt_lon),
              lats: rows.map((row) => row.shape_pt_lat),
            },
          ],
  }
  const routeLine = load("../src/components/forms/RouteLineInput/routeLine.ts")
  const routeLines = load("../src/client/Routes/AllRoutes/RoutesMap/Components/routeLines.ts", {
    "@gtfs-viz/lib/deckgl": layers,
    "@/components/forms/RouteLineInput/routeLine": routeLine,
    "@/components/colorUtil": {},
    "@/client/Routes/routeTypeColors": {},
    "@/lib/duckdb/DataFetching/fetchRouteData": data,
    "./FannedPathLayer": layers,
  })
  const { fetchRouteLines, withoutOwn } = load("../src/components/maps/fetchOtherRoutes.ts", {
    "@/lib/duckdb/DataFetching/fetchRouteData": data,
    "@/lib/logger": { logger: { warn: () => {} } },
    "@/client/Routes/AllRoutes/RoutesMap/Components/routeLines": routeLines,
    "@/client/Routes/AllRoutes/RoutesMap/Components/FannedPathLayer": layers,
  })
  return { calls, fetchRouteLines, withoutOwn }
}
const idsOf = (lines) => lines.rows.map((row) => row.shape_id).toSorted()

test("other maps have the separate lines, and finish only the missing ones", async () => {
  const { calls, fetchRouteLines } = open({ lanes: new Set(["1"]) })
  const lines = await fetchRouteLines({}, true)
  assert.deepEqual(calls.finished, ["2", "3"])
  assert.equal(calls.read[0].offset, true)
  assert.equal(lines.separate, true)
  assert.equal(lines.fanBundleRef, fanCode.fanBundleRefFor(2))
  // The drawn line replaces the one in the feed.
  assert.deepEqual(idsOf(lines), ["drawn_3", "shape-1", "shape-2"])
  assert.ok(lines.rows.find((row) => row.route_id === "1").fanCodes)
  assert.equal(lines.rows.find((row) => row.route_id === "1").route_name, "One")
})

test("other maps have the plain lines where separate ones are off or not possible", async () => {
  for (const [separate, lanes] of [
    [false, new Set()],
    [true, null],
  ]) {
    const { calls, fetchRouteLines } = open({ lanes })
    const lines = await fetchRouteLines({}, separate)
    assert.deepEqual(calls.finished, [])
    assert.equal(calls.read[0].offset, false)
    assert.equal(lines.separate, false)
    assert.deepEqual(idsOf(lines), ["drawn_3", "shape-1", "shape-2"])
    assert.ok(lines.rows.every((row) => !row.fanCodes))
  }
})

test("other maps keep their lines when some cannot be finished", async () => {
  const { calls, fetchRouteLines } = open({
    finish: () => {
      throw new Error("Out of Memory Error")
    },
  })
  const lines = await fetchRouteLines({}, true)
  assert.equal(calls.read.length, 1)
  assert.deepEqual(idsOf(lines), ["drawn_3", "shape-1", "shape-2"])
})

test("other maps leave out all lines of their own route or shape", () => {
  const { withoutOwn } = open()
  const rows = ["1 a", "1 b", "1 b#2", "2 b", "2 b#3", "2 c"].map((ids) => {
    const [route_id, shape_id] = ids.split(" ")
    return { ids, route_id, shape_id }
  })
  const left = (routes, shapes) =>
    withoutOwn(rows, new Set(routes), new Set(shapes)).map((row) => row.ids)
  assert.deepEqual(left(["1"], []), ["2 b", "2 b#3", "2 c"])
  assert.deepEqual(left([], ["b"]), ["1 a", "2 c"])
  assert.deepEqual(
    left([], []),
    rows.map((row) => row.ids),
  )
})

test("a map that is closed stops reading lines", async () => {
  const { calls, fetchRouteLines } = open()
  await assert.rejects(fetchRouteLines({}, true, AbortSignal.abort()), { name: "AbortError" })
  assert.deepEqual(calls.read, [])
})

test("lines are separate and have labels until that is turned off, on all maps", () => {
  const states = []
  const { setRouteLineOptions, useRouteLineOptions } = load(
    "../src/components/maps/routeLineOptions.ts",
    {
      react: {
        useSyncExternalStore: (subscribe, read) => {
          subscribe(() => states.push(read()))
          return read()
        },
      },
    },
  )
  assert.deepEqual(useRouteLineOptions(), { separate: true, labels: true })
  setRouteLineOptions({ labels: false })
  setRouteLineOptions({ separate: false })
  assert.deepEqual(states, [
    { separate: true, labels: false },
    { separate: false, labels: false },
  ])
})
