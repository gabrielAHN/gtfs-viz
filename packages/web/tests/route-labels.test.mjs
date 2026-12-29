import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import vm from "node:vm"
import ts from "typescript"

const LIB = "../../lib/lib/deckgl/"
const MAP = "../src/client/Routes/AllRoutes/RoutesMap/Components/"
const loaded = {}
const load = (rel) => {
  if (loaded[rel]) return loaded[rel]
  const exports = (loaded[rel] = {})
  const { outputText } = ts.transpileModule(readFileSync(new URL(rel, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const stubs = {
    "@deck.gl/core": { _mergeShaders: (_a, b) => b },
    "@deck.gl/layers": { PathLayer: class {}, TextLayer: class {}, _TextBackgroundLayer: class {} },
  }
  vm.runInNewContext(outputText, {
    exports,
    require: (id) =>
      stubs[id] ??
      (id === "@gtfs-viz/lib/deckgl"
        ? load(`${LIB}route-labels.ts`)
        : load(`${LIB}${id.slice(2, -3)}.ts`)),
  })
  return exports
}
const { placeRouteLabels, routeLabelOffset } = load(`${LIB}route-labels.ts`)
const { FAN_CODE_SIZE, writeFanCode } = load(`${LIB}fan-code.ts`)
const { readableOn, routeLabelView, ROUTE_LABEL_MIN_ZOOM } = load(`${MAP}routeLabelLayer.ts`)

// Tests work in pixels at this zoom, right and up from a point on the equator.
const ZOOM = 16
const DEGREES = 360 / (512 * 2 ** ZOOM)
const HEIGHT = 15
const LANES = { fanZoom: 20, fanMaxPx: 60, fanBundleRef: 1 }
const getWidth = (text) => 10 + 7 * text.length

/** A route along some points. `lane` is its place in a street of `routes` routes, 7 px apart. */
const route = (id, points, { lane = 0, routes = 1, name = id } = {}) => {
  const fanCodes = new Float32Array(points.length * FAN_CODE_SIZE)
  points.forEach((_, i) => writeFanCode(fanCodes, i, lane, lane, routes, 5000, 7))
  return { id, name, path: Float64Array.from(points.flat(), (px) => px * DEGREES), fanCodes }
}
const place = (rows, { left = -2000, right = 2000, zoom = ZOOM, previous } = {}) =>
  placeRouteLabels({
    rows,
    getKey: (row) => row.id,
    getText: (row) => row.name,
    getWidth,
    height: HEIGHT,
    zoom,
    bounds: [left, -2000, right, 2000].map((px) => px * DEGREES),
    lanes: LANES,
    previous,
  })
/** The middle of a label on the map, in pixels right and up. */
const middle = (label) => {
  const [right, down] = routeLabelOffset(label, ZOOM, LANES)
  return [label.position[0] / DEGREES + right, label.position[1] / DEGREES - down]
}
const near = (a, b, by, message) => assert.ok(Math.abs(a - b) <= by, `${message}: ${a} is not ${b}`)
const street = (count, length) =>
  Array.from({ length: count }, (_, i) =>
    route(
      `${i + 1}`,
      [
        [0, 0],
        [length, 0],
      ],
      { lane: i - (count - 1) / 2, routes: count },
    ),
  )

test("every route of a street has its name on its own lane, clear of the others", () => {
  const rows = street(5, 1000)
  const labels = place(rows)
  assert.equal(new Set(labels.map((label) => label.text)).size, 5)
  for (const label of labels) {
    near(middle(label)[1], (Number(label.text) - 3) * 7, 0.01, `route ${label.text}`)
    near(label.angle, 0, 0.01, "angle")
  }
  for (const a of labels)
    for (const b of labels) {
      if (a === b) continue
      const [[ax, ay], [bx, by]] = [middle(a), middle(b)]
      const along = Math.abs(ax - bx) - (getWidth(a.text) + getWidth(b.text)) / 2
      assert.ok(along > 0 || Math.abs(ay - by) > HEIGHT, `${a.text} is on ${b.text}`)
    }
})

test("in a short street each route has one name at most, and none is on another", () => {
  const labels = place(street(12, 150))
  assert.ok(labels.length >= 3 && labels.length < 12, `${labels.length} labels`)
  assert.equal(new Set(labels.map((label) => label.text)).size, labels.length)
})

test("a name reads along its line and is never upside down", () => {
  for (const [end, angle] of [
    [[1000, 0], 0],
    [[-1000, 0], 0],
    [[0, 1000], 90],
    [[0, -1000], 90],
    [[700, 700], 45],
    [[-700, -700], 45],
    [[-700, 700], -45],
    // Almost upright lines all read upwards.
    [[-20, 1000], 91.15],
    [[20, -1000], 91.15],
    [[20, 1000], 88.85],
  ]) {
    const labels = place([route("7", [[0, 0], end])])
    assert.ok(labels.length > 0, `no label towards ${end}`)
    for (const label of labels) near(label.angle, angle, 0.05, `towards ${end}`)
  }
})

test("names repeat along a line, also on its way back, but not close together", () => {
  const there = [
    [-1900, 0],
    [1900, 0],
  ]
  const labels = place([route("7", there), route("7", [...there].reverse())])
  const xs = labels.map((label) => middle(label)[0]).sort((a, b) => a - b)
  assert.ok(xs.length >= 7, `${xs.length} labels`)
  for (let i = 1; i < xs.length; i++)
    assert.ok(xs[i] - xs[i - 1] >= 420 - 0.01, `${xs[i] - xs[i - 1]} px apart`)
})

test("a name needs a straight piece of line that is long enough", () => {
  const zigzag = Array.from({ length: 60 }, (_, i) => [i * 15, i % 2 ? 15 : 0])
  assert.equal(place([route("Orange Line", zigzag)]).length, 0)
  const short = [
    [0, 0],
    [40, 0],
  ]
  assert.equal(place([route("Orange Line", short)]).length, 0)
  const corner = [
    [0, 0],
    [300, 0],
    [300, 300],
  ]
  for (const label of place([route("Orange Line", corner)])) {
    const [x, y] = middle(label)
    const half = getWidth("Orange Line") / 2
    assert.ok(y < 1 ? x > half && x < 300 - half + 5 : y > half - 5 && y < 300 - half, `${x} ${y}`)
  }
})

test("names stay where they are while the map moves", () => {
  const rows = street(5, 4000)
  const key = (label) => `${label.text} ${label.segment} ${label.part}`
  let labels = place(rows, { left: 0, right: 1200 })
  for (let left = 90; left < 1500; left += 90) {
    const next = place(rows, { left, right: left + 1200, previous: labels })
    const keys = new Set(next.map(key))
    const stay = labels.filter((label) => label.position[0] / DEGREES >= left)
    assert.ok(stay.length > 0)
    for (const label of stay) assert.ok(keys.has(key(label)), `route ${label.text} at ${left}`)
    labels = next
  }
})

test("a route that is gone or has no name has no label", () => {
  const [one, two] = street(2, 1000)
  const previous = place([one, two])
  assert.deepEqual([...new Set(place([two], { previous }).map((label) => label.text))], ["2"])
  assert.equal(
    place([
      route(
        "7",
        [
          [0, 0],
          [1000, 0],
        ],
        { name: "" },
      ),
    ]).length,
    0,
  )
})

test("the map has names only when it is zoomed in, and keeps its choice for small moves", () => {
  const at = (zoom, longitude = -117.16) => routeLabelView({ zoom, longitude, latitude: 32.7 })
  assert.equal(routeLabelView(null), null)
  assert.equal(at(ROUTE_LABEL_MIN_ZOOM - 0.5), null)
  assert.equal(at(ROUTE_LABEL_MIN_ZOOM).zoom, ROUTE_LABEL_MIN_ZOOM)
  const { longitude } = at(16)
  assert.equal(at(16.05, longitude + 5 * DEGREES).longitude, longitude)
  assert.notEqual(at(16, longitude + 200 * DEGREES).longitude, longitude)
})

test("a name is readable on the color of its line", () => {
  const luminance = (rgb) => {
    const [r, g, b] = rgb.map((value) => {
      const c = value / 255
      return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
    })
    return 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  for (let r = 0; r <= 255; r += 51)
    for (let g = 0; g <= 255; g += 51)
      for (let b = 0; b <= 255; b += 51) {
        const [low, high] = [luminance([r, g, b]), luminance([...readableOn([r, g, b])])].sort(
          (x, y) => x - y,
        )
        const contrast = (high + 0.05) / (low + 0.05)
        assert.ok(contrast >= 4, `${contrast.toFixed(2)} on ${r},${g},${b}`)
      }
})
