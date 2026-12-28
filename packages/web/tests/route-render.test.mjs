import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import ts from "typescript"
import vm from "node:vm"

const require = createRequire(import.meta.url)
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8")
const LIB = "../../lib/lib/deckgl/"
const loaded = {}
const loadLib = (name) => {
  if (loaded[name]) return loaded[name]
  const out = ts.transpileModule(read(LIB + name + ".ts"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const exports = {}
  vm.runInThisContext(`(function (exports, require) { ${out} })`)(exports, (id) =>
    id.startsWith("./") ? loadLib(id.slice(2).replace(/\.js$/, "")) : require(id),
  )
  loaded[name] = exports
  return exports
}
const mapSource = read("../src/client/Routes/AllRoutes/RoutesMap/Components/MapSection.tsx")
const tripSource = read("../src/client/Trips/components/Map/Components/MapSection.tsx")

test("every route path layer skips deck.gl path normalisation", () => {
  for (const [name, src] of [
    ["routes", mapSource],
    ["trips", tripSource],
  ]) {
    const layers = src.split("new FannedPathLayer(").slice(1)
    assert.ok(layers.length > 0, `${name}: no FannedPathLayer found`)
    for (const block of layers) {
      const body = block.slice(0, block.indexOf("})"))
      assert.ok(
        body.includes('_pathType: "open"'),
        `${name}: layer without _pathType open:\n${body}`,
      )
    }
  }
})

test("loaded chunks are drawn as one layer once the stream settles", () => {
  assert.match(mapSource, /setSettledChunks\(chunkPaths\)/)
  assert.match(
    mapSource,
    /settledChunks === chunkPaths && chunkPaths\.length > 1 \? \[paths\] : chunkPaths/,
  )
  assert.match(mapSource, /routes-shape-\$\{layerKey\}/)
})

test("each route is drawn right after its own outline, so that one goes over the other", () => {
  assert.match(mapSource, /\[\{ \.\.\.row, casing: true \}, row\]/)
  assert.doesNotMatch(mapSource, /routes-casing-/)
  assert.match(mapSource, /if \(row\.casing\) return withAlpha\(casingRGB/)
  assert.match(mapSource, /\(row\.casing \? CASING_PX : 0\)/)
  assert.match(mapSource, /getColor: \[selectedRouteId, theme\]/)
  assert.match(mapSource, /heavy && routeModeRank\(row\.route_type_name\) !== 2 \? \[row\] :/)
})

test("selection and hover lookups are indexed by route, not scanned", () => {
  assert.match(mapSource, /pathsByRoute\.get\(selectedRouteId\)/)
  assert.match(mapSource, /pathsByRoute\.get\(hoverRouteId\)/)
  assert.doesNotMatch(
    mapSource,
    /linePaths\.filter\(\(row: any\) => String\(row\.route_id\) === (selectedRouteId|hoverRouteId)\)/,
  )
})

test("_pathType open keeps deck.gl tesselation output identical for open paths", () => {
  const {
    default: PathTesselator,
  } = require("@deck.gl/layers/dist/es5/path-layer/path-tesselator.js")
  const paths = [
    { path: new Float64Array([0, 0, 0.001, 0.001, 0.002, 0.0015]) },
    { path: new Float64Array([1, 1, 1.001, 1.002]) },
  ]
  const run = (normalize) => {
    const t = new PathTesselator({ fp64: false })
    t.updateGeometry({
      data: paths,
      buffers: {},
      normalize,
      loop: false,
      getGeometry: (d) => d.path,
      positionFormat: "XY",
      wrapLongitude: false,
      dataChanged: true,
    })
    return {
      count: t.instanceCount,
      pos: Array.from(t.get("positions")),
      types: Array.from(t.get("segmentTypes")),
    }
  }
  assert.deepEqual(run(false), run(true))
})

test("writeFanCode stays cheap per vertex", () => {
  const { writeFanCode, FAN_CODE_SIZE } = loadLib("fan-code")
  const n = 200000
  const codes = new Float32Array(n * FAN_CODE_SIZE)
  const t0 = performance.now()
  for (let i = 0; i < n; i++)
    writeFanCode(codes, i, (i % 13) - 6, (i % 13) - 6, 1 + (i % 5), i % 7 ? 5000 : 12, 7)
  const ms = performance.now() - t0
  assert.deepEqual([...codes.subarray(4 * 8, 4 * 9)], [2, 2, 7 * 1024 + 4, 5000])
  assert.ok(ms < 250, `writeFanCode took ${ms.toFixed(0)} ms for ${n} vertices`)
})

test("a fan code holds its lanes, its gap and a number of routes that changes gradually", () => {
  const { writeFanCode, FAN_CODE_MAX_ROUTES } = loadLib("fan-code")
  const read = (...values) => {
    const code = new Float32Array(8)
    writeFanCode(code, 1, ...values)
    assert.deepEqual([...code.subarray(0, 4)], [0, 0, 0, 0])
    const gap = Math.floor(code[6] / 1024)
    return [code[4], code[5], gap, code[6] - gap * 1024, code[7]]
  }
  assert.deepEqual(read(-1.5, 2, 6.25, 40, 9), [-1.5, 2, 9, 6.25, 40])
  assert.deepEqual(read(0, 0, 100000, 40, 99), [0, 0, 15, FAN_CODE_MAX_ROUTES, 40])
  assert.deepEqual(read(NaN, NaN, NaN, NaN, NaN), [0, 0, 7, 1, 5000])
})

test("fan codes line up with deck.gl's per-vertex instance layout", () => {
  const { createFannedPathLayer } = loadLib("fanned-path-layer")
  const { FAN_CODE_RAW, FAN_CODE_SIZE } = loadLib("fan-code")
  const codes = (first, vertices) =>
    Float32Array.from({ length: vertices * FAN_CODE_SIZE }, (_, i) => first + i)
  const exports = {
    default: createFannedPathLayer({
      PathLayer: class {
        initializeState() {}
      },
      mergeShaders: (_a, b) => b,
    }),
  }
  const {
    default: PathTesselator,
  } = require("@deck.gl/layers/dist/es5/path-layer/path-tesselator.js")
  const data = [
    {
      path: new Float64Array([0, 0, 0.001, 0, 0.002, 0]),
      fanCodes: codes(100, 3),
    },
    { path: new Float64Array([1, 1, 1.001, 1]), fanCodes: null },
    {
      path: new Float64Array([2, 2, 2.001, 2, 2.002, 2, 2.003, 2]),
      fanCodes: codes(400, 4),
    },
  ]
  const tess = new PathTesselator({ fp64: false })
  tess.updateGeometry({
    data,
    buffers: {},
    normalize: false,
    loop: false,
    getGeometry: (d) => d.path,
    positionFormat: "XY",
    wrapLongitude: false,
    dataChanged: true,
  })
  const layer = new exports.default()
  layer.state = { pathTesselator: tess }
  layer.props = { data, getFanCodes: (d) => d.fanCodes }
  const attribute = {}
  layer.calculateFanCodes(attribute)
  assert.deepEqual(attribute.startIndices, tess.vertexStarts)
  assert.deepEqual(
    [...attribute.value.subarray(0, tess.instanceCount * FAN_CODE_SIZE)],
    [...codes(100, 3), ...FAN_CODE_RAW, ...FAN_CODE_RAW, ...codes(400, 4)],
  )
  assert.ok(attribute.value.length >= (tess.instanceCount + 2) * FAN_CODE_SIZE)
})

test("buildRouteShapePaths emits XY positions plus fan codes only for cleaned records", () => {
  const { buildRouteShapePaths, largestBundleIn } = loadLib("route-shape-paths")
  const { FAN_CODE_SIZE } = loadLib("fan-code")
  const records = [
    {
      route_id: "A",
      route_type_name: "Bus",
      lons: new Float64Array([0, 0.001, 0.002]),
      lats: new Float64Array([0, 0, 0]),
      slots: new Float32Array([-0.5, -0.5, -0.5]),
      turnRadii: new Float32Array([5000, 5000, 5000]),
      bandCounts: new Float32Array([2, 2, 2]),
    },
    { route_id: "B", route_type_name: "Bus", lons: [1, 1.001], lats: [1, 1] },
    { route_id: "C", lons: [2], lats: [2] },
  ]
  const out = buildRouteShapePaths(records)
  assert.equal(out.length, 2)
  // The point in the middle of a straight line is not needed.
  assert.deepEqual(Array.from(out[0].path), [0, 0, 0.002, 0])
  assert.ok(out[0].fanCodes instanceof Float32Array)
  assert.equal(out[0].fanCodes.length, 2 * FAN_CODE_SIZE)
  assert.deepEqual([...out[0].fanCodes.subarray(4, 8)], [-0.5, -0.5, 7 * 1024 + 2, 5000])
  assert.equal(out[0].lons, undefined)
  assert.equal(out[1].fanCodes, null)
  assert.equal(largestBundleIn(records), 2)
  assert.equal(largestBundleIn([{ band_count: 9 }, ...records]), 9)
})

test("a corner becomes one vertex with the lane before it and the lane after it", () => {
  const { buildRouteShapePaths } = loadLib("route-shape-paths")
  const [built] = buildRouteShapePaths([
    {
      route_id: "A",
      route_type_name: "Bus",
      lons: [0, 0.001, 0.001, 0.001],
      lats: [0, 0, 0, 0.001],
      slots: [1.5, 1.5, -2, -2],
      turnRadii: [5000, 60, 40, 5000],
      bandCounts: [4, 4, 5, 5],
      bundles: [4, 4.5, 4.75, 5],
    },
  ])
  assert.deepEqual([...built.path], [0, 0, 0.001, 0, 0.001, 0.001])
  assert.deepEqual(
    [...built.fanCodes],
    [
      [1.5, 1.5, 7 * 1024 + 4, 5000],
      [1.5, -2, 7 * 1024 + 4.75, 40],
      [-2, -2, 7 * 1024 + 5, 5000],
    ].flat(),
  )
  assert.equal(built.bundles, undefined)
  // The other way round, the busier side with less room comes first.
  const [back] = buildRouteShapePaths([
    {
      route_id: "A",
      route_type_name: "Bus",
      lons: [0.001, 0.001, 0.001, 0],
      lats: [0.001, 0, 0, 0],
      slots: [2, 2, -1.5, -1.5],
      turnRadii: [5000, 40, 60, 5000],
      bandCounts: [5, 5, 4, 4],
      bundles: [5, 4.75, 4.5, 4],
    },
  ])
  assert.deepEqual([...back.fanCodes.subarray(4, 8)], [2, -1.5, 7 * 1024 + 4.75, 40])
})

/** Lanes of an extension that has no `bundles`: a street with a point every 11 m. */
const bandsAlong = (n, slot, count, radius) => ({
  route_id: "A",
  route_type_name: "Bus",
  lons: new Float64Array(n),
  lats: Float64Array.from({ length: n }, (_, i) => i * 0.0001),
  slots: Float32Array.from({ length: n }, (_, i) => slot(i)),
  bandCounts: Float32Array.from({ length: n }, (_, i) => count(i)),
  turnRadii: Float32Array.from({ length: n }, (_, i) => radius(i)),
  bundles: null,
})
/** The parts of the fan codes at each of `n` points of such a street; not all of them are vertices. */
const codesAlong = ({ path, fanCodes }, n) =>
  [0, 1, 2, 3].map((part) => {
    const values = []
    for (let k = 1; k < path.length / 2; k++) {
      const [from, to] = [path[2 * k - 1] / 0.0001, path[2 * k + 1] / 0.0001]
      const [a, b] = [k - 1, k].map((v) => fanCodes[v * 4 + part] - (part === 2 ? 7 * 1024 : 0))
      while (values.length < n && values.length <= to + 1e-6)
        values.push(a + ((b - a) * (values.length - from)) / (to - from))
    }
    return values
  })
test("lanes of an older extension, without bundles, change gradually", () => {
  const { buildRouteShapePaths } = loadLib("route-shape-paths")
  const after = (i) => i >= 50
  const [built] = buildRouteShapePaths([
    bandsAlong(
      100,
      (i) => (after(i) ? 1.5 : 0),
      (i) => (after(i) ? 4 : 1),
      (i) => (Math.abs(i - 50) < 5 ? 10 : 5000),
    ),
  ])
  const [lanes, , routes, rooms] = codesAlong(built, 100)
  const near = (value, wanted) => assert.ok(Math.abs(value - wanted) < 0.01, `${value} ${wanted}`)
  for (const [i, lane, count] of [
    [0, 0, 1],
    [99, 1.5, 4],
  ]) {
    near(lanes[i], lane)
    near(routes[i], count)
  }
  for (let i = 1; i < 100; i++) {
    assert.ok(lanes[i] >= lanes[i - 1] && lanes[i] - lanes[i - 1] < 0.45, `${i}: ${lanes}`)
    assert.ok(
      routes[i] >= routes[i - 1] - 1e-3 && routes[i] - routes[i - 1] < 0.45,
      `${i}: ${routes}`,
    )
    // Lanes ease out of the bend at less than a meter to the side for each meter along.
    assert.ok(Math.abs(rooms[i] - rooms[i - 1]) < 0.76 * 11.14, `${i}: ${rooms}`)
  }
  near(rooms[50], 10)
})
test("one bad value nudges a lane only right around it", () => {
  const { buildRouteShapePaths } = loadLib("route-shape-paths")
  const bad = (value) => (i) => (i === 100 ? NaN : value)
  const [row] = buildRouteShapePaths([bandsAlong(200, bad(1), bad(3), bad(5000))])
  assert.ok(row.fanCodes.every(Number.isFinite))
  const [slots] = codesAlong(row, 200)
  assert.equal(slots.length, 200)
  for (const [i, slot] of slots.entries()) {
    const lowest = Math.abs(i - 100) < 5 ? 0.7 : 0.999
    assert.ok(slot > lowest && slot <= 1.000001, `vertex ${i}: slot ${slot}`)
  }
})
test("smoothing a large feed's lanes stays cheap", () => {
  const { buildRouteShapePaths } = loadLib("route-shape-paths")
  const records = Array.from({ length: 100 }, () =>
    bandsAlong(
      2000,
      (i) => (i >> 4) % 5,
      (i) => 1 + ((i >> 3) % 9),
      (i) => (i % 90 < 8 ? 12 : 5000),
    ),
  )
  // The best of three, as the machine may be busy with something else.
  const times = [1, 2, 3].map(() => {
    const t0 = performance.now()
    buildRouteShapePaths(records)
    return performance.now() - t0
  })
  const ms = Math.min(...times)
  assert.ok(ms < 500, `${100 * 2000} vertices took ${ms.toFixed(0)} ms`)
})

test("a path whose points are all at one place is left out", () => {
  const { buildRouteShapePaths } = loadLib("route-shape-paths")
  const slots = [0, 0]
  const dot = { route_id: "A", lons: [1, 1], lats: [2, 2], slots, bundles: [1, 1] }
  assert.deepEqual(buildRouteShapePaths([dot]), [])
})

test("routeShapeLayerProps hides the cleaned vs raw distinction from callers", () => {
  const { routeShapeLayerProps, routeShapeLayerState } = loadLib("route-shape-layer")
  const cleaned = [
    {
      route_id: "A",
      lons: [0, 0.001],
      lats: [0, 0],
      slots: [0.5, 0.5],
      turnRadii: [5000, 5000],
      bandCounts: [16, 16],
    },
  ]
  const raw = [{ route_id: "A", lons: [0, 0.001], lats: [0, 0] }]
  const c = routeShapeLayerProps({ id: "x", data: cleaned, zoom: 15, getColor: [1, 2, 3] })
  const r = routeShapeLayerProps({ id: "x", data: raw, zoom: 15 })
  assert.equal(c.fanZoom, 15)
  assert.equal(r.fanZoom, 0)
  assert.equal(c.positionFormat, "XY")
  assert.equal(c._pathType, "open")
  assert.deepEqual(c.getColor, [1, 2, 3])
  assert.ok(c.getFanCodes(c.data[0]) instanceof Float32Array)
  assert.equal(r.getFanCodes(r.data[0]), null)
  assert.equal(routeShapeLayerState(cleaned, 15).fanBundleRef, (Math.log2(16) - 1) / 4)
  assert.equal(routeShapeLayerState(raw, 15).fanBundleRef, (Math.log2(8) - 1) / 4)
  const counted = [{ lons: [0, 0.001], lats: [0, 0], bandCounts: [3, 3] }]
  assert.equal(routeShapeLayerProps({ id: "counted", data: counted, zoom: 15 }).fanZoom, 15)
  const prebuilt = routeShapeLayerProps({ id: "x", data: c.data, zoom: 16 })
  assert.equal(prebuilt.data, c.data)
})

test("the web app consumes the layer from the library instead of a local copy", () => {
  const fanSource = read("../src/client/Routes/AllRoutes/RoutesMap/Components/FannedPathLayer.ts")
  assert.match(fanSource, /from "@gtfs-viz\/lib\/deckgl"/)
  assert.doesNotMatch(fanSource, /vs:#main-end/)
})
