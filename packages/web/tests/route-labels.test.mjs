import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import vm from "node:vm"
import ts from "typescript"

const LIB = "../../lib/lib/deckgl/"
const MAP = "../src/client/Routes/AllRoutes/RoutesMap/Components/"
const loaded = {}
class Props {
  constructor(props) {
    this.props = props
  }
}
/** deck.gl's viewport, near the equator. */
class FlatViewport extends Props {
  getBounds() {
    const { longitude, latitude, zoom, width, height } = this.props
    const degrees = 360 / (512 * 2 ** zoom) / 2
    return [
      longitude - width * degrees,
      latitude - height * degrees,
      longitude + width * degrees,
      latitude + height * degrees,
    ]
  }
}
const load = (rel) => {
  if (loaded[rel]) return loaded[rel]
  const exports = (loaded[rel] = {})
  const { outputText } = ts.transpileModule(readFileSync(new URL(rel, import.meta.url), "utf8"), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const stubs = {
    "@deck.gl/core": { _mergeShaders: (_a, b) => b, WebMercatorViewport: FlatViewport },
    "@deck.gl/layers": { PathLayer: class {}, TextLayer: Props, _TextBackgroundLayer: class {} },
  }
  vm.runInNewContext(outputText, {
    exports,
    window: { innerWidth: 1200, innerHeight: 800 },
    document: { createElement: () => ({ getContext: () => null }) },
    require: (id) =>
      stubs[id] ??
      (id === "@gtfs-viz/lib/deckgl"
        ? load(`${LIB}route-labels.ts`)
        : load(`${LIB}${id.slice(2, -3)}.ts`)),
  })
  return exports
}
const { laneAtVertex, placeRouteLabels, routeLabelOffset } = load(`${LIB}route-labels.ts`)
const { FAN_CODE_SIZE, writeFanCode } = load(`${LIB}fan-code.ts`)
const {
  chooseRouteLabels,
  createRouteLabelLayer,
  readableOn,
  routeLabelView,
  ROUTE_LABEL_MIN_ZOOM,
} = load(`${MAP}routeLabelLayer.ts`)

// Tests work in pixels at this zoom, right and up from a point on the equator.
const ZOOM = 16
const DEGREES = 360 / (512 * 2 ** ZOOM)
const HEIGHT = 15
const LANES = { fanZoom: 20, fanMaxPx: 60, fanBundleRef: 1 }
const getWidth = (text) => 10 + 7 * text.length

/**
 * A route along some points. `lane` is its place in a street of `routes` routes, 7 px apart, or the lane
 * before and after each point.
 */
const route = (id, points, { lane = 0, routes = 1, name = id, room = 5000, north = 0 } = {}) => {
  const fanCodes = new Float32Array(points.length * FAN_CODE_SIZE)
  points.forEach((_, i) => {
    const [before, after] = Array.isArray(lane) ? lane[i] : [lane, lane]
    writeFanCode(fanCodes, i, before, after, routes, room, 7)
  })
  const path = Float64Array.from(points.flat(), (px, i) => px * DEGREES + (i % 2 ? north : 0))
  return { id, name, path, fanCodes }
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

/** No label is closer to another one than 12 px along its line or 3 px across it. */
const assertClear = (labels) => {
  for (const a of labels)
    for (const b of labels) {
      if (a === b) continue
      const [[ax, ay], [bx, by]] = [middle(a), middle(b)]
      const along = Math.abs(ax - bx) - (getWidth(a.text) + getWidth(b.text)) / 2
      const across = Math.abs(ay - by) - HEIGHT
      assert.ok(along >= 11.99 || across >= 2.99, `${a.text} is on ${b.text}: ${along}, ${across}`)
    }
}

test("every route of a street has its name on its own lane, clear of the others", () => {
  const rows = street(5, 1000)
  const labels = place(rows)
  assert.equal(new Set(labels.map((label) => label.text)).size, 5)
  for (const label of labels) {
    near(middle(label)[1], (Number(label.text) - 3) * 7, 0.01, `route ${label.text}`)
    near(label.angle, 0, 0.01, "angle")
  }
  assertClear(labels)
})

test("a street with many points has as many names as one with two", () => {
  const streetWith = (count) =>
    Array.from({ length: 5 }, (_, i) =>
      route(
        `${i + 1}`,
        Array.from({ length: count }, (_, k) => [(k * 1000) / (count - 1), 0]),
        { lane: i - 2, routes: 5 },
      ),
    )
  const placesOf = (rows) =>
    place(rows)
      .map((label) => [label.text, ...middle(label).map(Math.round)].join())
      .toSorted()
  const expected = placesOf(streetWith(2))
  assert.ok(expected.length >= 10, `${expected.length} labels`)
  // Segments of 100, 20 and 4 px: shorter than a label.
  for (const count of [11, 51, 251]) assert.deepEqual(placesOf(streetWith(count)), expected)
})

test("in a short street each route has one name at most, and none is on another", () => {
  const labels = place(street(12, 150))
  assert.ok(labels.length >= 3 && labels.length < 12, `${labels.length} labels`)
  assert.equal(new Set(labels.map((label) => label.text)).size, labels.length)
  assertClear(labels)
})

test("names in streets close to each other are clear of each other", () => {
  const streets = [0, 17, 34].map((y) =>
    route(`Route ${y}`, [
      [0, y],
      [900, y],
    ]),
  )
  const labels = place(streets)
  assert.ok(labels.length >= 5, `${labels.length} labels`)
  assertClear(labels)
})

test("names in streets just far enough apart are side by side", () => {
  const labels = place(
    [0, 19, 38].map((y) =>
      route(`Route ${y + 10}`, [
        [0, y],
        [300, y],
      ]),
    ),
  )
  assert.equal(labels.length, 3)
  assert.equal(new Set(labels.map((label) => Math.round(middle(label)[0]))).size, 1)
})

test("a short name far from the middle of a long one is clear of it too", () => {
  const long = route("A very long name of a route ".repeat(3).trim(), [
    [0, 0],
    [800, 0],
  ])
  const across = Array.from({ length: 38 }, (_, i) =>
    route(`${i + 10}`, [
      [20 + i * 20, -50],
      [20 + i * 20, 100],
    ]),
  )
  const [first, ...others] = place([long, ...across])
  assert.equal(first.text, long.name)
  assert.ok(others.length > 0)
  for (const label of others) {
    const [x, y] = middle(label)
    const beside = Math.abs(x - middle(first)[0]) > (getWidth(first.text) + HEIGHT) / 2
    const above = Math.abs(y) >= (getWidth(label.text) + HEIGHT) / 2
    assert.ok(beside || above, `${label.text} at ${x} ${y}`)
  }
})

test("where a route changes lanes, its name is on the line between them", () => {
  // The lane is 7 px to the left, passes the middle of the street at the second point, and goes on 7 px
  // to the right. The line between the points is straight.
  const points = [
    [0, 0],
    [300, 0],
    [600, 0],
  ]
  const lane = [
    [1, 1],
    [1, -1],
    [-1, -1],
  ]
  const labels = [0, 100, 200, 300].flatMap((left) =>
    place([route("7", points, { lane, routes: 3 })], { left, right: left + 250 }),
  )
  assert.ok(labels.length >= 4)
  for (const label of labels) {
    const [x, y] = middle(label)
    near(y, 7 - (7 * x) / 300, 0.01, `at ${x}`)
    near(label.angle, (Math.atan2(-7, 300) * 180) / Math.PI, 0.01, `angle at ${x}`)
  }
})

test("a lane that ends in a tight turn does so in meters, at every latitude", () => {
  const points = [
    [0, 0],
    [1000, 0],
  ]
  for (const [north, pixelsPerMeter] of [
    [0, 0.8373],
    [60, 1.6746],
  ]) {
    const row = route("7", points, { lane: 2, routes: 5, room: 6, north })
    const [, down] = routeLabelOffset({ row, segment: 0, part: 0.5 }, ZOOM, LANES)
    near(-down, 6 * pixelsPerMeter, 0.01, `at ${north} degrees`)
  }
})

test("names follow every prop that changes the layer's lanes", () => {
  const { fanCodes } = route("7", [[0, 0]], { lane: 3, routes: 9 })
  const lane = (view) => laneAtVertex(fanCodes, [300, 0], [300, 0], 1, view).beside[1]
  const usual = lane({ fanZoom: 14.6 })
  assert.ok(usual > 1)
  near(lane({ fanZoom: 15.6, fanZoomBase: 13.5 }), usual, 1e-9, "fanZoomBase")
  near(lane({ fanZoom: 14.6, fanZoomSpread: 7, fanBundleRef: 0.5 }), usual, 1e-9, "fanZoomSpread")
  assert.ok(lane({ fanZoom: 15.6, fanGapSpread: 0 }) > lane({ fanZoom: 15.6 }) + 1, "fanGapSpread")
})

test("a route without a lane for every point has its name on the line of the street", () => {
  const row = route("7", [
    [0, 0],
    [500, 0],
    [3000, 0],
  ])
  const labels = place([{ ...row, fanCodes: new Float32Array(FAN_CODE_SIZE).fill(1) }])
  assert.ok(labels.length > 0 && labels.length <= 5, `${labels.length} labels`)
  for (const label of labels) near(middle(label)[1], 0, 0.01, "beside the street")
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
  // As long as a straight line, but never straight for the length of the name.
  const waves = Array.from({ length: 60 }, (_, i) => [i * 30, i % 2 ? 8 : 0])
  assert.equal(place([route("Orange Line", waves)]).length, 0)
  // Long enough only when it is counted there and back.
  const turnsBack = [
    [0, 0],
    [70, 0],
    [0, 0],
  ]
  assert.equal(place([route("Orange Line", turnsBack)]).length, 0)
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

test("names stay when zooming out brings them a little closer together", () => {
  const rows = [
    route("7", [
      [-1900, 0],
      [1900, 0],
    ]),
  ]
  const before = place(rows)
  const after = place(rows, { zoom: ZOOM - 0.5, previous: before })
  assert.ok(before.length >= 7)
  assert.deepEqual([...after.map((label) => label.part)].slice(0, before.length), [
    ...before.map((label) => label.part),
  ])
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
  const at = (zoom, longitude = -117.16, latitude = 32.7) =>
    routeLabelView({ zoom, longitude, latitude })
  assert.equal(routeLabelView(null), null)
  assert.equal(at(ROUTE_LABEL_MIN_ZOOM - 0.01), null)
  assert.equal(at(ROUTE_LABEL_MIN_ZOOM).zoom, ROUTE_LABEL_MIN_ZOOM)
  // Chosen for a closer zoom than the map's, names could run into each other.
  for (let zoom = 14; zoom < 18; zoom += 0.03) {
    assert.ok(at(zoom).zoom <= zoom && at(zoom).zoom > zoom - 0.25, `${at(zoom).zoom} at ${zoom}`)
  }
  const { width, height } = at(16)
  assert.ok(width >= 1200 && width < 1328 && height >= 800 && height < 928, `${width} ${height}`)
  const { longitude } = at(16)
  assert.equal(at(16.05, longitude + 5 * DEGREES).longitude, longitude)
  assert.notEqual(at(16, longitude + 200 * DEGREES).longitude, longitude)
  // The choice covers 128 px more than the map on every side.
  const up = (latitude) =>
    (512 * 2 ** ZOOM * Math.log(Math.tan(Math.PI / 4 + (latitude * Math.PI) / 360))) / (2 * Math.PI)
  for (const start of [0, 32.7, 51.4, 64.1, 69.6, -53.2]) {
    const latitudes = Array.from({ length: 200 }, (_, i) => start + i * 0.0001)
    for (const latitude of latitudes) {
      const off = Math.abs(up(at(ZOOM, 0, latitude).latitude) - up(latitude))
      assert.ok(off < 70, `${off} px at ${latitude}`)
    }
    const choices = new Set(latitudes.map((latitude) => at(ZOOM, 0, latitude).latitude))
    const moved = up(latitudes.at(-1)) - up(start)
    assert.ok(choices.size <= moved / 120 + 2, `${choices.size} choices in ${moved} px`)
  }
})

test("the names on the map are short, and only those that can be drawn", () => {
  const lanes = { fanZoom: ZOOM, fanMaxPx: 24, fanBundleRef: 1 }
  const line = [
    [-500, 0],
    [500, 0],
  ]
  const textOf = (names) => {
    const row = { ...route("1", line), route_id: "id-1", ...names }
    const view = {
      ...routeLabelView({ zoom: ZOOM, longitude: 0, latitude: 0 }),
      lanesAt: () => lanes,
    }
    const labels = chooseRouteLabels({ ...view, rows: [row], previous: [] })
    for (const label of labels) assert.equal(label.route_id, "id-1")
    return labels[0]?.text
  }
  assert.equal(textOf({ route_name: " M79-SBS " }), "M79-SBS")
  assert.equal(textOf({ route_name: null }), "id-1")
  assert.equal(textOf({ route_name: "" }), "id-1")
  assert.equal(textOf({ route_name: "  " }), "id-1")
  assert.equal(textOf({ route_name: "Twenty characters ok" }), "Twenty characters ok")
  assert.equal(textOf({ route_name: "Harbor Loop via Main Street" }), "Harbor Loop via Mai…")
  assert.equal(textOf({ route_name: "東20 Zu\u0308rich" }), "東20 Zürich")
  // deck.gl would draw these letters one by one from left to right.
  assert.equal(textOf({ route_name: "خط 5" }), undefined)
  assert.equal(textOf({ route_name: "קו 5" }), undefined)
  assert.equal(textOf({ route_name: "ߞߊ߲ 5" }), undefined)
  // It would draw these characters side by side instead of as one.
  assert.equal(textOf({ route_name: "สาย 5 ที่" }), undefined)
  assert.equal(textOf({ route_name: "🇯🇵 Line" }), undefined)
  assert.equal(textOf({ route_name: "👨\u200d👩\u200d👧 Line" }), undefined)
  assert.equal(textOf({ route_name: "❤\ufe0f Line" }), "❤ Line")
  assert.equal(textOf({ route_name: "Tuyến 5 한국" }), "Tuyến 5 한국")
})

test("a tag is drawn on its lane at the zoom of the map, in the color of its line", () => {
  const [row] = street(3, 1000)
  const [label] = place([row])
  const lanes = { fanZoom: 13, fanMaxPx: 24, fanBundleRef: 1 }
  const { props } = createRouteLabelLayer({
    id: "labels",
    labels: [{ ...label, route_id: "1" }],
    zoom: 13,
    lanes,
    getLineColor: () => [59, 130, 246],
    pickable: true,
  })
  const offset = [...routeLabelOffset(label, 13, lanes)]
  assert.notDeepEqual(offset, [...routeLabelOffset(label, ZOOM, LANES)])
  assert.deepEqual([...props.getPixelOffset(props.data[0])], offset)
  assert.deepEqual([...props.getBackgroundColor(props.data[0])], [59, 130, 246])
  assert.equal(props.getAngle(props.data[0]), label.angle)
  assert.equal(props.pickable, true)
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
