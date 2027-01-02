import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import vm from "node:vm"
import test from "node:test"
import ts from "typescript"

const loaded = {}
const load = (rel) => {
  if (loaded[rel]) return loaded[rel]
  const exports = (loaded[rel] = {})
  const src = readFileSync(new URL(rel, import.meta.url), "utf8")
  vm.runInNewContext(
    ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText,
    {
      exports,
      require: (id) =>
        id.startsWith("./")
          ? load(`../../lib/lib/deckgl/${id.slice(2, -3)}.ts`)
          : id === "@deck.gl/layers"
            ? { PathLayer: class {} }
            : id === "@deck.gl/core"
              ? { _mergeShaders: (_a, b) => b }
              : require(id),
    },
  )
  return exports
}
const require = createRequire(import.meta.url)
const fanCode = load("../../lib/lib/deckgl/fan-code.ts")
const fanLayer = load("../../lib/lib/deckgl/fanned-path-layer.ts")
const { buildRouteShapePaths } = load("../../lib/lib/deckgl/route-shape-paths.ts")
const { encodeFanCode, fanBundleRefFor, fanMaxPxForZoom, writeFanCode, FAN_CODE_SIZE } = fanCode
const FannedPathLayer = fanLayer.createFannedPathLayer({
  PathLayer: class {
    getShaders() {
      return {}
    }
  },
  mergeShaders: (_a, b) => b,
})
const shader = new FannedPathLayer().getShaders().inject["vs:#main-end"]
const part = (name) => {
  const [from, to] = [shader.indexOf(`// <${name}>`), shader.indexOf(`// </${name}>`)]
  assert.ok(from > 0 && to > from, `the shader has no part ${name}`)
  return shader.slice(from, to).replace(/\b(float|bool)\b/g, "let")
}

// deck.gl's lengths are in units of the whole map at zoom 0, so a pixel is very little at street level.
const UNIT = 2 ** -20
/** One vertex of the shader's segment. Takes and returns pixels, but works in the units of the map. */
const runWith = (lanePart) =>
  new Function(
    "v",
    `
  const { fanZoom, fanMaxPx, fanBundleRef, isEnd, instanceTypes, edge, turned } = v;
  const unit = ${UNIT}, halfWidth = v.halfWidth * unit;
  const [prevPosition, currPosition, nextPosition] = [v.prevPosition, v.currPosition, v.nextPosition].map(
    (p) => ({ x: p.x * unit, y: p.y * unit }),
  );
  // Straight on beyond the other end of the segment, if a test does not say.
  const other = isEnd > 0.5 ? prevPosition : nextPosition;
  const beyondPosition = v.beyondPosition
    ? { x: v.beyondPosition.x * unit, y: v.beyondPosition.y * unit }
    : { x: 2 * other.x - currPosition.x, y: 2 * other.y - currPosition.y };
  const fanCode = { x: v.code[0], y: v.code[1], z: v.code[2], w: v.code[3] };
  const fanZoomBase = 12.5, fanZoomSpread = 3.5, fanGapSpread = 4, trunkGain = 0.08, capType = 1;
  const { floor, min, max, abs, log2, sqrt, sin, cos, atan2: atan } = Math;
  const mix = (a, b, t) => a * (1 - t) + b * t;
  const clamp = (x, lo, hi) => min(hi, max(lo, x));
  const smoothstep = (e0, e1, x) => { const t = clamp((x - e0) / (e1 - e0), 0, 1); return t * t * (3 - 2 * t); };
  const project_pixel_size = (px) => px * unit, project_size = (meters) => meters * v.pixelsPerMeter * unit;
  ${lanePart}
  ${part("turn")}
  return {
    lane: { x: lateralX / unit, y: lateralY / unit }, gap: laneGap, taken: taken / unit,
    radius: radius / unit, widthScale,
    point: { x: (currPosition.x + lateralX + turnX) / unit, y: (currPosition.y + lateralY + turnY) / unit },
  };
`,
  )
const run = runWith(part("lane"))
const FULL = 20
const at = (options) =>
  run({
    fanZoom: FULL,
    fanMaxPx: 60,
    fanBundleRef: 1,
    isEnd: 1,
    instanceTypes: 0,
    halfWidth: 0,
    edge: 1,
    turned: 0,
    pixelsPerMeter: 1,
    prevPosition: { x: -300, y: 0 },
    currPosition: { x: 0, y: 0 },
    nextPosition: { x: 300, y: 0 },
    ...options,
  })
/** Pixels between the street's line and the lane, to the left, where the street goes straight on. */
const offsetAt = (code, fanZoom, fanMaxPx, fanBundleRef) =>
  at({ code, fanZoom, fanMaxPx, fanBundleRef }).lane.y
const offset = (code, ramp, cap) => offsetAt(code, ramp >= 1 ? FULL : 0, cap, 1)

const corner = (before, after, routes, gap = 7, room = 5000) => {
  const code = new Float32Array(FAN_CODE_SIZE)
  writeFanCode(code, 0, before, after, routes, room, gap)
  return code
}
const turnBy = (degrees, length = 300) => {
  const angle = (degrees * Math.PI) / 180
  return { x: length * Math.cos(angle), y: length * Math.sin(angle) }
}
const apart = (a, b) => Math.hypot(a.x - b.x, a.y - b.y)

for (const [routes, gap, cap] of [
  [12, 7, 24],
  [20, 9, 24],
  [30, 7, 40],
  [4, 7, 24],
]) {
  test(`${routes} lanes stay evenly spaced and legible at a ${cap}px cap`, () => {
    const xs = Array.from({ length: routes }, (_, i) =>
      offset(encodeFanCode((i - (routes - 1) / 2) * gap, 5000, routes, gap), 1, cap),
    )
    const gaps = xs.slice(1).map((x, i) => x - xs[i])
    assert.ok(Math.min(...gaps) > 2.9, `smeared lanes: ${JSON.stringify(xs)}`)
    assert.ok(Math.max(...gaps) - Math.min(...gaps) < 0.001, `uneven gaps: ${JSON.stringify(gaps)}`)
    const legibleSpan = ((routes - 1) * 3.0) / 2
    assert.ok(
      Math.max(...xs.map(Math.abs)) <= Math.max(cap, legibleSpan) + 0.05,
      JSON.stringify(xs),
    )
    assert.ok(Math.abs(xs[0] + xs.at(-1)) < 0.001)
  })
}
test("a route keeps its lane up to both of its ends", () => {
  // On a GPU the products here are not rounded alike, so the sine of no turn at all is not quite 0.
  const sine = "inX * outY - inY * outX"
  const lane = part("lane")
  assert.ok(lane.includes(sine))
  const street = {
    prevPosition: { x: -300, y: 0 },
    currPosition: { x: 0, y: 0 },
    nextPosition: { x: 300, y: 0 },
  }
  for (const error of [0, 1e-8, -1e-8]) {
    const rounded = runWith(lane.replace(sine, `${sine} + ${error}`))
    for (const [isEnd, instanceTypes] of [
      [1, 2],
      [0, 1],
      [1, 3],
      [0, 3],
      [1, 0],
    ]) {
      for (const slot of [-14, 14]) {
        const { lane: at } = rounded({
          ...street,
          isEnd,
          instanceTypes,
          code: encodeFanCode(slot, 5000, 5, 7),
          fanZoom: FULL,
          fanMaxPx: 60,
          fanBundleRef: 1,
          edge: 1,
          turned: 0,
          halfWidth: 0,
          pixelsPerMeter: 1,
        })
        assert.ok(
          Math.abs(at.y - slot) < 0.001,
          `isEnd ${isEnd}, type ${instanceTypes}, error ${error}: ${at.y} is not ${slot}`,
        )
      }
    }
  }
})
test("the names on the lines use the same lanes as the shader, also in turns", () => {
  const { laneAtVertex } = load("../../lib/lib/deckgl/route-labels.ts")
  const views = [
    { fanZoom: 12.7, fanMaxPx: 24, fanBundleRef: 0.4 },
    { fanZoom: 14, fanMaxPx: 24, fanBundleRef: 1 },
    { fanZoom: 15.25, fanMaxPx: 40, fanBundleRef: 0.4 },
    { fanZoom: 20, fanMaxPx: 60, fanBundleRef: 1 },
  ]
  let compared = 0
  for (const degrees of [0, 5, 20, 90, 135, 138, 142, 180, -5, -60, -90, -170])
    for (const [inLength, outLength] of [
      [300, 300],
      [8, 300],
      [300, 8],
      [0, 300],
      [300, 0],
    ])
      for (const [before, after, routes] of [
        [0, 0, 1],
        [1, 1, 3],
        [1, -1, 3],
        [-4, 2.5, 9],
        [9.5, 9.5, 20],
      ])
        for (const [room, pixelsPerMeter] of [
          [5000, 1],
          [6, 1],
          [6, 2.5],
        ])
          for (const view of views) {
            const code = corner(before, after, routes, 7, room)
            const next = turnBy(degrees, outLength)
            const joint = laneAtVertex(code, [inLength, 0], [next.x, next.y], pixelsPerMeter, view)
            const where = `turn ${degrees}, legs ${inLength}/${outLength}, lanes ${before}/${after} of ${routes}, room ${room}, zoom ${view.fanZoom}`
            // Each of the two segments draws its half of the turn.
            for (const [isEnd, half, length] of [
              [1, joint.before, inLength],
              [0, [...joint.after].reverse(), outLength],
            ]) {
              if (!length) continue
              half.forEach(([x, y], step) => {
                const drawn = at({
                  ...view,
                  code,
                  pixelsPerMeter,
                  prevPosition: { x: -inLength, y: 0 },
                  nextPosition: next,
                  isEnd,
                  // Where there is no segment before or after, the vertex is an end of the path.
                  instanceTypes: inLength > 0 ? (outLength > 0 ? 0 : 2) : 1,
                  turned: half.length > 1 ? step / (half.length - 1) : 1,
                })
                const [besideX, besideY] = joint.beside
                assert.ok(
                  Math.hypot(drawn.lane.x - besideX, drawn.lane.y - besideY) < 0.001,
                  `${where}: ${besideX},${besideY} is not ${drawn.lane.x},${drawn.lane.y}`,
                )
                // A turn that takes less than 0.1 px is left out.
                assert.ok(
                  Math.hypot(drawn.point.x - x, drawn.point.y - y) <
                    (half.length > 1 ? 0.001 : 0.1),
                  `${where}, step ${step}: ${x},${y} is not ${drawn.point.x},${drawn.point.y}`,
                )
              })
            }
            compared++
          }
  assert.equal(compared, 12 * 5 * 5 * 3 * 4)
})
const lanesAtZoom = (zoom) => ({ fanZoom: zoom, fanMaxPx: fanMaxPxForZoom(zoom), fanBundleRef: 1 })
/**
 * How far the names on one route are from the line that the shader draws, and where they are. Everything
 * is in pixels at `zoom`, where the names are chosen; the map can be `closer` by then.
 */
const measureNames = ({ points, lanesAt, routes, width, from, to, zoom, closer = 0, closest }) => {
  const { placeRouteLabels, routeLabelOffset } = load("../../lib/lib/deckgl/route-labels.ts")
  const degreesPerPixel = 360 / (512 * 2 ** zoom)
  const lanes = lanesAtZoom(zoom + closer)
  const grown = 2 ** closer
  const last = points.length - 1
  const onMap = points.map(({ x, y }) => ({ x: x * grown, y: y * grown }))
  const fanCodes = new Float32Array(points.length * FAN_CODE_SIZE)
  lanesAt.forEach((lane, i) => writeFanCode(fanCodes, i, lane, lane, routes, 5000, 7))
  const line = []
  for (let segment = 0; segment < last; segment++)
    for (const isEnd of [0, 1]) {
      const i = segment + isEnd
      for (let step = 0; step <= 32; step++)
        line.push(
          at({
            ...lanes,
            code: fanCodes.subarray(i * FAN_CODE_SIZE, (i + 1) * FAN_CODE_SIZE),
            isEnd,
            instanceTypes: (segment === 0 ? 1 : 0) + (segment === last - 1 ? 2 : 0),
            turned: isEnd ? step / 32 : 1 - step / 32,
            prevPosition: onMap[Math.max(i - 1, 0)],
            currPosition: onMap[i],
            nextPosition: onMap[Math.min(i + 1, last)],
            beyondPosition: isEnd
              ? onMap[Math.max(segment - 1, 0)]
              : onMap[Math.min(segment + 2, last)],
          }).point,
        )
    }
  const toLine = (x, y) => {
    let nearest = Infinity
    for (let i = 0; i + 1 < line.length; i++) {
      const [a, dx, dy] = [line[i], line[i + 1].x - line[i].x, line[i + 1].y - line[i].y]
      const long = dx * dx + dy * dy
      const t = long > 0 ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / long)) : 0
      nearest = Math.min(nearest, Math.hypot(a.x + t * dx - x, a.y + t * dy - y))
    }
    return nearest
  }
  const path = Float64Array.from(
    points.flatMap(({ x, y }) => [x, y]),
    (px) => px * degreesPerPixel,
  )
  const names = []
  // Many views, so that many places are tried.
  for (let west = from; west < to; west += 12) {
    const labels = placeRouteLabels({
      rows: [{ path, fanCodes }],
      getKey: () => "7",
      getText: () => "7",
      getWidth: () => width,
      height: 15,
      zoom,
      bounds: [west, -2000, west + 200, 2000].map((px) => px * degreesPerPixel),
      lanes: lanesAtZoom(zoom),
      closest,
    })
    for (const label of labels) {
      const [right, down] = routeLabelOffset(label, zoom + closer, lanes)
      const x = (label.position[0] / degreesPerPixel) * grown + right
      const y = (label.position[1] / degreesPerPixel) * grown - down
      const angle = (label.angle * Math.PI) / 180
      const ends = [-width / 2, width / 2].map((end) =>
        toLine(x + end * Math.cos(angle), y + end * Math.sin(angle)),
      )
      names.push({ x, y, middleOff: toLine(x, y), endOff: Math.max(...ends) })
    }
  }
  return names
}
/** Checks that the names on one route are on its line. Returns where they are. */
const checkNames = ({ where, ...options }) => {
  const names = measureNames({ zoom: 16, ...options })
  for (const { x, y, middleOff, endOff } of names) {
    assert.ok(middleOff < 0.5, `${where}, at ${x} ${y}: ${middleOff} px beside the line`)
    assert.ok(endOff < 2.1, `${where}, at ${x} ${y}: an end is ${endOff} px beside the line`)
  }
  return names
}
test("a name near a turn is on the round line that the shader draws", () => {
  let nearTurns = 0
  for (const routes of [1, 3, 5, 7, 12])
    for (const lane of [-(routes - 1) / 2, 0, (routes - 1) / 2])
      for (const degrees of [4, 15, 30, 60, 90, 110, 130, 150, 175, -45, -130])
        for (const width of [22, 45, 150]) {
          const turned = turnBy(degrees, 400)
          const places = checkNames({
            points: [
              { x: 0, y: 0 },
              { x: 400, y: 0 },
              { x: 400 + turned.x, y: turned.y },
            ],
            lanesAt: [lane, lane, lane],
            routes,
            width,
            from: 200,
            to: 420,
            where: `lane ${lane} of ${routes}, turn ${degrees}, width ${width}`,
          })
          nearTurns += places.filter(({ x, y }) => Math.hypot(x - 400, y) < width / 2 + 60).length
        }
  assert.ok(nearTurns > 500, `${nearTurns} names near turns`)
})
test("a name is on the line where a route changes lanes just before or after a turn", () => {
  let nearTurns = 0
  for (const routes of [5, 7, 12])
    for (const side of [-1, 1])
      for (const change of [20, 40, 80, 140])
        for (const degrees of [30, 60, 90, 120, -60, -90])
          for (const width of [20, 50]) {
            const out = (side * (routes - 1)) / 2
            const [near, far] = [turnBy(degrees, change), turnBy(degrees, 400)]
            const points = [
              { x: 0, y: 0 },
              { x: 400 - change, y: 0 },
              { x: 400, y: 0 },
              { x: 400 + near.x, y: near.y },
              { x: 400 + far.x, y: far.y },
            ]
            for (const lanesAt of [
              [out, out, -out, -out, -out],
              [out, out, out, -out, -out],
            ]) {
              const places = checkNames({
                points,
                lanesAt,
                routes,
                width,
                from: 200,
                to: 420,
                where: `lanes ${lanesAt} of ${routes}, ${change} px from turn ${degrees}, width ${width}`,
              })
              nearTurns += places.filter(({ x, y }) => Math.hypot(x - 400, y) < change + 30).length
            }
          }
  assert.ok(nearTurns > 500, `${nearTurns} names near turns`)
})
test("a name stays on its line while the map zooms in and the lanes move apart", () => {
  const worst = { chosenForBoth: 0, chosenForOne: 0 }
  let names = 0
  for (const zoom of [14, 14.5, 15])
    for (const routes of [5, 9, 14])
      for (const change of [30, 60, 120, 200])
        for (const width of [20, 40]) {
          const out = (routes - 1) / 2
          const options = {
            points: [0, 400, 400 + change, 900].map((x) => ({ x, y: 0 })),
            lanesAt: [out, out, -out, -out],
            routes,
            width,
            from: 200,
            to: 500 + change,
            zoom,
            closer: 0.24,
          }
          const closest = { zoom: zoom + 0.25, lanes: lanesAtZoom(zoom + 0.25) }
          const [both, one] = [measureNames({ ...options, closest }), measureNames(options)]
          names += both.length
          worst.chosenForBoth = Math.max(worst.chosenForBoth, ...both.map((name) => name.endOff))
          worst.chosenForOne = Math.max(worst.chosenForOne, ...one.map((name) => name.endOff))
        }
  assert.ok(names > 500, `${names} names`)
  assert.ok(worst.chosenForBoth < 2.6, `an end is ${worst.chosenForBoth} px beside the line`)
  assert.ok(worst.chosenForOne > 3.5, `without the closer view it is only ${worst.chosenForOne} px`)
})
test("raw shapes and merged bundles stay on the street's line", () => {
  assert.equal(offset(fanCode.FAN_CODE_RAW, 1, 24), 0)
  assert.equal(Math.abs(offset(encodeFanCode(21, 5000, 7, 7), 0, 24)), 0)
})
test("a lane keeps its place where routes join or leave", () => {
  for (const routes of [6, 6.25, 6.75, 7])
    assert.ok(Math.abs(offset(encodeFanCode(17.5, 5000, routes, 7), 1, 60) - 17.5) < 0.001)
})
test("a lane is never farther out than the room in a tight bend", () => {
  assert.ok(Math.abs(offset(encodeFanCode(21, 12, 7, 7), 1, 60) - 12) < 0.001)
  assert.ok(Math.abs(offset(encodeFanCode(-21, 12, 7, 7), 1, 60) + 12) < 0.001)
})
test("a bundle opens from the middle, and its lanes keep their order", () => {
  const lanes = [-2, -1, 0, 1, 2].map((lane) => encodeFanCode(lane * 7, 5000, 5, 7))
  for (let zoom = 12; zoom < 18; zoom += 0.05) {
    const xs = lanes.map((code) => offsetAt(code, zoom, 60, 1))
    const { gap } = at({ code: lanes[0], fanZoom: zoom })
    xs.slice(1).forEach((x, i) =>
      assert.ok(x >= xs[i] - 1e-9 && x - xs[i] <= gap + 1e-6, `z${zoom}: ${JSON.stringify(xs)}`),
    )
    const [inner, outer] = [xs[3] - xs[2], xs[4] - xs[3]]
    assert.ok(
      outer <= inner + 1e-6,
      `z${zoom}: the outer lanes open before the inner ones: ${JSON.stringify(xs)}`,
    )
  }
})
test("low zoom trunk emphasis does not obscure local details", () => {
  assert.ok(1 + FannedPathLayer.defaultProps.trunkGain.value * 5 <= 1.5)
})
test("dense bundles start fanning later than pairs, on a data-derived scale", () => {
  const ref = fanBundleRefFor(27)
  const pair = encodeFanCode(3.5, 5000, 2, 7)
  const dense = encodeFanCode((26 / 2) * 7, 5000, 27, 7)
  const zPair = [12.4, 13.3, 14.5, 16.5].map((z) => offsetAt(pair, z, 40, ref))
  const zDense = [12.4, 13.3, 14.5, 16.5].map((z) => offsetAt(dense, z, 40, ref))
  assert.equal(zPair[0], 0)
  assert.ok(zPair[1] > 2.9, `pairs should be open by z13.3: ${zPair}`)
  assert.equal(zDense[1], 0, `27-route bundle must still be merged at z13.3: ${zDense}`)
  assert.equal(zDense[2], 0, `27-route bundle must still be merged at z14.5: ${zDense}`)
  assert.ok(zDense[3] > 30, `27-route bundle must be fully open at z16.5: ${zDense}`)
})
test("the fan-in window is scaled by the feed's widest corridor", () => {
  const code = encodeFanCode((7 / 2) * 7, 5000, 8, 7)
  const small = offsetAt(code, 13.9, 40, fanBundleRefFor(8))
  const big = offsetAt(code, 13.9, 40, fanBundleRefFor(32))
  assert.ok(small > 2.9 && big === 0, `small=${small} big=${big}`)
  assert.equal(fanBundleRefFor(2), fanBundleRefFor(8))
  assert.equal(fanBundleRefFor(100), fanBundleRefFor(32))
  assert.equal(fanBundleRefFor(32), 1)
})
test("wide bundles open compact at medium zoom and reach full lane gaps only when zoomed in", () => {
  const ref = fanBundleRefFor(16)
  const outer = encodeFanCode((11 / 2) * 7, 5000, 12, 7)
  const pair = encodeFanCode(3.5, 5000, 2, 7)
  const full = offsetAt(outer, 19, 60, ref)
  const medium = offsetAt(outer, 15.3, 60, ref)
  assert.ok(medium > 0, "12-route bundle should already be separated at z15.3")
  assert.ok(medium < 0.55 * full, `12-route bundle too wide at z15.3: ${medium} of ${full}`)
  assert.ok(Math.abs(full - 38.5) < 0.05, `full gap not reached when zoomed in: ${full}`)
  assert.ok(Math.abs(offsetAt(pair, 13.6, 60, ref) - 3.5) < 0.05, "pairs open straight to full gap")
})

test("in a corner the lane before it meets the lane after it", () => {
  for (const degrees of [-130, -90, -40, 40, 90, 130])
    for (const [before, after] of [
      [1.5, 1.5],
      [-2, 1],
      [0.5, 3.5],
    ]) {
      const { lane, gap } = at({ code: corner(before, after, 8), nextPosition: turnBy(degrees) })
      const out = turnBy(degrees, 1)
      const message = JSON.stringify({ degrees, before, after, lane, gap })
      assert.ok(Math.abs(lane.y - before * gap) < 1e-3, message)
      assert.ok(Math.abs(lane.y * out.x - lane.x * out.y - after * gap) < 1e-3, message)
    }
})
test("a lane that changes places at a flat corner does not run back", () => {
  for (const degrees of [-60, -45, -20, 20, 35, 45, 60, 100])
    for (const legs of [
      [15, 15],
      [15, 200],
      [200, 15],
    ])
      for (const [before, after] of [
        [-2, 2],
        [2, -2],
        [0, 3],
        [1, 4],
      ]) {
        const { lane } = at({
          code: corner(before, after, 8),
          prevPosition: { x: -legs[0], y: 0 },
          nextPosition: turnBy(degrees, legs[1]),
        })
        const out = turnBy(degrees, 1)
        const message = JSON.stringify({ degrees, legs, before, after, lane })
        assert.ok(lane.x >= -legs[0] - 1e-3, `behind the vertex before it: ${message}`)
        assert.ok(
          lane.x * out.x + lane.y * out.y <= legs[1] + 1e-3,
          `past the next one: ${message}`,
        )
      }
})
test("a lane that swaps sides at a corner leaves half of each segment to the next corner", () => {
  for (const degrees of [-60, -35, 35, 60])
    for (const [before, after] of [
      [-2, 2],
      [2, -2],
    ]) {
      const { lane } = at({
        code: corner(before, after, 8),
        prevPosition: { x: -20, y: 0 },
        nextPosition: turnBy(degrees, 20),
      })
      const out = turnBy(degrees, 1)
      const message = JSON.stringify({ degrees, before, after, lane })
      assert.ok(lane.x >= -10 - 1e-3 && lane.x * out.x + lane.y * out.y <= 10 + 1e-3, message)
    }
})
test("a line starts and ends in the lane of its first and last segment", () => {
  for (const instanceTypes of [1, 3]) {
    const { lane, gap } = at({ code: corner(-1, 2, 8), isEnd: 0, instanceTypes })
    assert.ok(apart(lane, { x: 0, y: 2 * gap }) < 1e-3, JSON.stringify(lane))
  }
  for (const instanceTypes of [2, 3]) {
    const { lane, gap } = at({ code: corner(-1, 2, 8), isEnd: 1, instanceTypes })
    assert.ok(apart(lane, { x: 0, y: -gap }) < 1e-3, JSON.stringify(lane))
  }
})
test("the shader leaves billboards to deck.gl", () => {
  assert.match(shader, /^\s*if \(!billboard\) \{/)
})
test("a route that turns back makes no spike", () => {
  for (const degrees of [140, 160, 175, 180, -170, -145])
    for (const [before, after] of [
      [3, 3],
      [3, -3],
      [-1, 2],
    ]) {
      const { lane, gap } = at({ code: corner(before, after, 8), nextPosition: turnBy(degrees) })
      const farthest = Math.max(Math.abs(before), Math.abs(after)) * gap
      assert.ok(Math.hypot(lane.x, lane.y) <= farthest + 1e-3, JSON.stringify({ degrees, lane }))
    }
})
test("lanes keep their gap all the way round a turn", () => {
  for (const degrees of [-120, -90, -45, 45, 90, 120])
    for (const turned of [0, 0.25, 0.5, 0.75, 1])
      for (const isEnd of [0, 1]) {
        const lanes = [-2, -1, 0, 1, 2].map((lane) =>
          at({ code: corner(lane, lane, 5), nextPosition: turnBy(degrees), turned, isEnd }),
        )
        lanes.slice(1).forEach((lane, i) => {
          const gap = apart(lane.point, lanes[i].point)
          assert.ok(
            Math.abs(gap - lane.gap) < 1e-3,
            `${degrees} degrees, ${turned} round: ${gap} instead of ${lane.gap}`,
          )
        })
      }
})
test("the two halves of a turn meet, also in a U-turn", () => {
  for (const degrees of [-180, -150, -90, -30, 0, 10, 60, 90, 135, 180])
    for (const lane of [-2, 0, 1.5])
      for (const edge of [-1, 1]) {
        const half = { nextPosition: turnBy(degrees), halfWidth: 2, turned: 1 }
        const code = corner(lane, lane, 5)
        // The left edge of the segment that ends here is the left edge of the one that starts here.
        const [end, start] = [1, 0].map((isEnd) => at({ ...half, code, edge, isEnd }).point)
        assert.ok(apart(end, start) < 1e-2, JSON.stringify({ degrees, lane, edge, end, start }))
      }
})
test("two turns close together do not overlap", () => {
  for (const lane of [-2, -1, 0, 1, 2]) {
    const code = corner(lane, lane, 5)
    const next = { x: 0, y: 30 }
    const first = at({ code, nextPosition: next, halfWidth: 2 })
    const second = at({
      code,
      prevPosition: { x: 0, y: 0 },
      currPosition: next,
      nextPosition: { x: 300, y: 30 },
      halfWidth: 2,
    })
    const between = apart(
      { x: first.lane.x, y: first.lane.y },
      { x: second.lane.x, y: 30 + second.lane.y },
    )
    assert.ok(first.taken + second.taken <= between + 1e-3, JSON.stringify({ lane, between }))
  }
})
test("a turn takes no more of a segment than the lane at its other end leaves", () => {
  // Two turns, one each way. The lane inside the first one is past the middle of a short segment there.
  for (const first of [40, 60, 90, 120])
    for (const second of [-120, -90, -60, -30, -10, 10, 30])
      for (const length of [12, 16, 24, 40])
        for (const mirrored of [1, -1]) {
          const go = ({ x, y }, degrees, far) => {
            const step = turnBy(mirrored * degrees, far)
            return { x: x + step.x, y: y + step.y }
          }
          const a = { x: 0, y: 0 }
          const b = go(a, first, length)
          const points = [{ x: -300, y: 0 }, a, b, go(b, first + second, 300)]
          const draw = (i, isEnd, turned) =>
            at({
              code: corner(mirrored * 2, mirrored * 2, 5),
              isEnd,
              turned,
              prevPosition: points[i - 1],
              currPosition: points[i],
              nextPosition: points[i + 1] ?? go(points[3], first + second, 300),
              beyondPosition: points[isEnd ? i - 2 : i + 2],
            })
          const [from, to] = [draw(1, 0, 0), draw(2, 1, 0)]
          const onward = (p, q) => ((q.x - p.x) * b.x + (q.y - p.y) * b.y) / length
          const lane = onward(from.lane, { x: b.x + to.lane.x, y: b.y + to.lane.y })
          const drawn = onward(from.point, to.point)
          const which = JSON.stringify({ first, second, length, mirrored, lane, drawn })
          if (lane > 5) assert.ok(drawn > -0.5, which)
          // The other half of the turn, on the next segment, still starts where this one ends.
          assert.ok(apart(draw(2, 1, 1).point, draw(2, 0, 1).point) < 1e-2, which)
        }
})
test("a turn is only shorter where the lane at the other end leaves too little, or there is none", () => {
  for (const degrees of [-120, -90, -60, 60, 90, 120])
    for (const length of [24, 40, 60])
      for (const [lane, other] of [
        [2, 2],
        [-2, -2],
        [2, -2],
        [-2, 2],
      ])
        for (const isEnd of [0, 1])
          for (const beyondDegrees of [-120, -90, -60, 60, 90, 120]) {
            // The segment goes to the right from its start, or comes from the left to its end.
            const far = { x: isEnd ? -length : length, y: 0 }
            const step = turnBy(beyondDegrees)
            const beyondPosition = {
              x: far.x + (isEnd ? -step.x : step.x),
              y: isEnd ? -step.y : step.y,
            }
            const near = turnBy(degrees)
            const draw = (more) =>
              at({
                code: isEnd ? corner(lane, other, 5) : corner(other, lane, 5),
                isEnd,
                prevPosition: isEnd ? far : { x: -near.x, y: -near.y },
                nextPosition: isEnd ? near : far,
                ...more,
              }).point
            const which = JSON.stringify({ degrees, length, lane, other, isEnd, beyondDegrees })
            const alone = draw({})
            // The last segment before an end of the path. What comes after it belongs to another path.
            assert.deepEqual(
              draw({ instanceTypes: isEnd ? 1 : 2, beyondPosition }),
              draw({ instanceTypes: isEnd ? 1 : 2 }),
              which,
            )
            // How far the lane at the other end is from there, towards this end.
            const past = (isEnd ? -1 : 1) * lane * 7 * Math.tan((beyondDegrees * Math.PI) / 360)
            if (past < length / 2 - 0.01)
              assert.ok(apart(draw({ beyondPosition }), alone) < 1e-3, which)
          }
})
test("a turn is no wider than the room for its lanes", () => {
  const { taken } = at({ code: corner(-2, -2, 5, 7, 3), nextPosition: turnBy(90) })
  assert.ok(Math.abs(taken - (8 + 2 * 3)) < 1e-3, `${taken}`)
})
test("fan codes that are too short for their path are not used", () => {
  const paths = { vertexStarts: [0, 3], instanceCount: 6 }
  const [short, right] = [2, 3].map((n) => new Float32Array(n * FAN_CODE_SIZE).fill(9))
  const { value } = fanLayer.fillFanCodes(paths, [short, right], (codes) => codes)
  const raw = [...fanCode.FAN_CODE_RAW]
  assert.deepEqual([...value.subarray(0, 3 * FAN_CODE_SIZE)], [...raw, ...raw, ...raw])
  assert.deepEqual([...value.subarray(3 * FAN_CODE_SIZE, 6 * FAN_CODE_SIZE)], [...right])
})
test("the ends of a line are round", () => {
  const end = (turned, edge) =>
    at({ code: corner(1, 1, 3), instanceTypes: 2, halfWidth: 3, turned, edge }).point
  assert.ok(apart(end(1, 1), { x: 3, y: 7 }) < 1e-3 && apart(end(1, -1), { x: 3, y: 7 }) < 1e-3)
  assert.ok(apart(end(0, 1), { x: 0, y: 10 }) < 1e-3 && apart(end(0, -1), { x: 0, y: 4 }) < 1e-3)
  for (const turned of [0.25, 0.5, 0.75])
    assert.ok(Math.abs(apart(end(turned, 1), { x: 0, y: 7 }) - 3) < 1e-3)
})

test("only separated lanes on a flat map get the shape with round turns", () => {
  const triangles = []
  const newModel = () => ({
    setGeometry: (geometry) => triangles.push(geometry.getVertexCount() / 3),
  })
  const Layer = fanLayer.createFannedPathLayer({
    PathLayer: class {
      state = { model: newModel() }
      updateState() {}
    },
    mergeShaders: (_a, b) => b,
  })
  const layer = new Layer()
  const drawnWith = (props) => {
    layer.props = { jointRounded: true, fanZoom: 15, ...props }
    triangles.length = 0
    layer.updateState({})
    return triangles.slice()
  }
  assert.deepEqual(drawnWith({}), [18])
  assert.deepEqual(drawnWith({ fanZoom: 16 }), [], "the same shape is not uploaded again")
  assert.deepEqual(drawnWith({ fanZoom: 0 }), [4])
  assert.deepEqual(drawnWith({}), [18])
  assert.deepEqual(drawnWith({ billboard: true }), [4])
  assert.deepEqual(drawnWith({ jointRounded: false }), [])
  layer.state.model = newModel()
  assert.deepEqual(drawnWith({}), [18], "a new model gets the shape too")
})

// A straight 3 km street with a point every 5 m, from an extension that does not know `bundles`.
// `values` gives the lane's values by meters travelled.
const STEP_M = 5
const street = (values) => {
  const n = 601
  const each = (key, missing) =>
    Float32Array.from({ length: n }, (_, i) => values[key]?.(i * STEP_M) ?? missing)
  const [row] = buildRouteShapePaths([
    {
      route_id: "A",
      route_type_name: "Bus",
      lons: new Float64Array(n),
      lats: Float64Array.from({ length: n }, (_, i) => (i * STEP_M) / 111320),
      slots: each("slot", 0),
      bandCounts: each("count", 1),
      turnRadii: each("radius", 5000),
    },
  ])
  return Array.from({ length: row.path.length / 2 }, (_, i) => ({
    meters: row.path[2 * i + 1] * 111320,
    code: row.fanCodes.subarray(i * FAN_CODE_SIZE, (i + 1) * FAN_CODE_SIZE),
  }))
}
const metersPerPixel = (zoom) => 78271.52 / 2 ** zoom
const laneAt = (code, zoom) =>
  at({
    code,
    fanZoom: zoom,
    fanMaxPx: fanMaxPxForZoom(zoom),
    fanBundleRef: fanBundleRefFor(25),
    pixelsPerMeter: 1 / metersPerPixel(zoom),
  })
/** Where the lane is drawn every STEP_M meters: straight from each vertex to the next. */
const lanePx = (vertices, zoom) => {
  const drawn = vertices.map(({ meters, code }) => [meters, laneAt(code, zoom).lane.y])
  const px = []
  for (let k = 1; k < drawn.length; k++) {
    const [[from, a], [to, b]] = [drawn[k - 1], drawn[k]]
    for (; px.length * STEP_M <= to + 0.01; )
      px.push(a + ((b - a) * (px.length * STEP_M - from)) / (to - from))
  }
  return px
}
/** How far the lane moves sideways per pixel of street, at its steepest. */
const steepest = (codes, zoom) => {
  const px = lanePx(codes, zoom)
  const stepPx = STEP_M / metersPerPixel(zoom)
  return Math.max(...px.slice(1).map((x, i) => Math.abs(x - px[i]) / stepPx))
}
const ZOOMS = Array.from({ length: 23 }, (_, i) => 12.5 + i * 0.25)

test("a route count that flickers along the street does not shake the lane", () => {
  const codes = street({ slot: () => 1, count: (m) => (Math.floor(m / 36) % 2 ? 9 : 3) })
  for (const zoom of ZOOMS) {
    const slope = steepest(codes, zoom)
    assert.ok(slope < 0.15, `z${zoom}: lane moves ${slope.toFixed(2)}px sideways per px of street`)
  }
})
test("a lane eases into a wider bundle and into a new slot", () => {
  const codes = street({ slot: (m) => (m < 1500 ? 1 : 4), count: (m) => (m < 1500 ? 3 : 12) })
  for (const zoom of ZOOMS) {
    const slope = steepest(codes, zoom)
    assert.ok(slope < 0.6, `z${zoom}: lane moves ${slope.toFixed(2)}px sideways per px of street`)
  }
  const px = lanePx(codes, 18)
  assert.ok(
    Math.abs(px[100] - 7) < 0.05 && Math.abs(px[500] - 4 * px[100]) < 3,
    `${px[100]} ${px[500]}`,
  )
})
test("lanes come together in a tight bend and ease back out", () => {
  const inBend = (m) => m >= 1400 && m <= 1500
  const codes = street({ slot: () => 2, count: () => 5, radius: (m) => (inBend(m) ? 4 : 5000) })
  const px = lanePx(codes, 17)
  // Vertices that make less than a tenth of a difference are left out.
  assert.ok(px[1450 / STEP_M] * metersPerPixel(17) < 4 * 1.1, `${px[1450 / STEP_M]}`)
  assert.ok(Math.abs(px[0] - 14) < 0.05 && Math.abs(px.at(-1) - 14) < 0.05, `${px[0]} ${px.at(-1)}`)
  for (const zoom of ZOOMS) assert.ok(steepest(codes, zoom) < 0.9, `z${zoom}`)
})
const JOIN = 1500
test("a lane that joins a busy street barely crosses its neighbour", () => {
  const joining = street({ slot: (m) => (m < JOIN ? 0 : 2), count: (m) => (m < JOIN ? 1 : 11) })
  const outer = street({ slot: () => 3, count: (m) => (m < JOIN ? 10 : 11) })
  for (let zoom = 12.5; zoom <= 18; zoom += 0.05) {
    const [inside, outside] = [lanePx(joining, zoom), lanePx(outer, zoom)]
    for (let i = JOIN / STEP_M; i < inside.length; i++) {
      const past = inside[i] - outside[i]
      const where = `z${zoom.toFixed(2)}, ${i * STEP_M - JOIN}m after the junction`
      assert.ok(past < 2.5, `drawn ${past.toFixed(1)}px past the lane it runs inside of: ${where}`)
    }
  }
})
test("a lane that leaves a busy street takes its new place within 20 m", () => {
  const leaving = street({ slot: (m) => (m < JOIN ? 5 : -0.5), count: (m) => (m < JOIN ? 12 : 2) })
  const outer = street({ slot: (m) => (m < JOIN ? 0 : 0.5), count: (m) => (m < JOIN ? 1 : 2) })
  for (const zoom of [16, 17, 18]) {
    const [inside, outside] = [lanePx(leaving, zoom), lanePx(outer, zoom)]
    for (let i = (JOIN + 20) / STEP_M; i < inside.length; i++)
      assert.ok(inside[i] < outside[i], `z${zoom}, ${i * STEP_M - JOIN}m after the junction`)
  }
})
/** How many pixels a line of an older extension runs back, at its worst, along streets given in meters. */
const mostBack = (points, slot, zoom) => {
  const [row] = buildRouteShapePaths([
    {
      route_id: "A",
      route_type_name: "Bus",
      lons: points.map(([x]) => x / 111320),
      lats: points.map(([, y]) => y / 111320),
      slots: points.map(() => slot),
      bandCounts: points.map(() => 9),
    },
  ])
  const px = 111320 / metersPerPixel(zoom)
  const street = Array.from({ length: row.path.length / 2 }, (_, i) => ({
    x: row.path[2 * i] * px,
    y: row.path[2 * i + 1] * px,
  }))
  const last = street.length - 1
  // Each segment is drawn by itself, from the end of the round turn before it to the start of the next one.
  const drawn = (i, isEnd, segment) =>
    at({
      code: row.fanCodes.subarray(i * FAN_CODE_SIZE, (i + 1) * FAN_CODE_SIZE),
      fanZoom: zoom,
      isEnd,
      instanceTypes: segment === 0 ? 1 : segment === last - 1 ? 2 : 0,
      pixelsPerMeter: 1 / metersPerPixel(zoom),
      prevPosition: street[Math.max(0, i - 1)],
      currPosition: street[i],
      nextPosition: street[Math.min(last, i + 1)],
      beyondPosition: street[isEnd ? Math.max(0, i - 2) : Math.min(last, i + 2)],
    }).point
  let back = 0
  for (let i = 1; i <= last; i++) {
    const [from, to] = [drawn(i - 1, 0, i - 1), drawn(i, 1, i - 1)]
    const [dx, dy] = [street[i].x - street[i - 1].x, street[i].y - street[i - 1].y]
    back = Math.max(back, -((to.x - from.x) * dx + (to.y - from.y) * dy) / Math.hypot(dx, dy))
  }
  return back
}
test("lanes of an older extension do not run back in a turn with many points", () => {
  // Two streets that meet at a right angle, a point every 0.7 m on the turn, 0.2 m to either side.
  const turn = [[0, -400]]
  for (let i = 0; i <= 20; i++) {
    const angle = (i / 20) * (Math.PI / 2)
    const radius = 9 + (i % 2 ? 0.2 : -0.2)
    turn.push([9 - radius * Math.cos(angle), radius * Math.sin(angle)])
  }
  turn.push([400, 9])
  // A short block between two corners to the same side: there is only room for the lanes at both of its ends.
  const block = [
    [0, -400],
    [0, 0],
    [12, 0],
    [12, -400],
  ]
  for (const [name, points] of Object.entries({ turn, block }))
    for (const slot of [-4, -2, 2, 4])
      for (const zoom of [15, 16, 17, 18]) {
        const back = mostBack(points, slot, zoom)
        assert.ok(back < 0.5, `${name}, slot ${slot}, z${zoom}: ${back.toFixed(1)}px back`)
      }
})
const roomsOf = (points, { latitude = 0, turnRadii } = {}) => {
  const metersPerLon = 111320 * Math.cos((latitude * Math.PI) / 180)
  const [row] = buildRouteShapePaths([
    {
      route_id: "A",
      route_type_name: "Bus",
      lons: points.map(([x]) => x / metersPerLon),
      lats: points.map(([, y]) => latitude + y / 111320),
      slots: points.map(() => 2),
      bandCounts: points.map(() => 5),
      turnRadii,
    },
  ])
  return Array.from({ length: row.path.length / 2 }, (_, i) => ({
    x: row.path[2 * i] * metersPerLon,
    y: (row.path[2 * i + 1] - latitude) * 111320,
    room: row.fanCodes[i * FAN_CODE_SIZE + 3],
  }))
}
test("the room for lanes of an older extension is small only where they would fold", () => {
  // Inside a block of 20 m between two corners to the same side, half of it. In an S-bend, all there is.
  const block = [
    [0, -400],
    [0, 0],
    [20, 0],
    [20, -400],
  ]
  const bend = roomsOf([
    [0, -400],
    [0, 0],
    [20, 0],
    [20, 400],
  ])
  for (const latitude of [0, 60]) {
    const rooms = roomsOf(block, { latitude })
    assert.ok(
      rooms.slice(1, 3).every(({ room }) => Math.abs(room - 10) < 0.1),
      JSON.stringify(rooms),
    )
  }
  assert.ok(
    bend.slice(1, 3).every(({ room }) => room > 200),
    JSON.stringify(bend),
  )
  // It gets wider bit by bit, also at points that are needed for something else.
  const near = roomsOf([
    [0, -400],
    [0, 0],
    [20, 0],
    [20, -30],
    [26, -60],
    [26, -400],
  ])
  near.slice(1).forEach(({ x, y, room }, i) => {
    const meters = Math.hypot(x - near[i].x, y - near[i].y)
    assert.ok(Math.abs(room - near[i].room) <= 0.75 * meters + 0.1, JSON.stringify(near))
  })
})
test("leaving out points of an older extension keeps the end of a way there and back", () => {
  // Into a side street and back out, farther than where it came in.
  const spur = roomsOf([
    [0, 0],
    [100, 0],
    [250, 0],
    [180, 0],
  ])
  const end = spur.find(({ x }) => Math.abs(x - 250) < 1)
  // The lanes stay apart there.
  assert.ok(end?.room > 15, JSON.stringify(spur))
})
test("a corner of an older extension has the same room wherever it is on a long line", () => {
  // Long lines are thinned in pieces, and the end of a piece is no leg of its own.
  for (const corner of [300, 511, 512, 513, 516, 1026]) {
    const rooms = roomsOf([
      ...Array.from({ length: corner + 1 }, (_, i) => [0, i - corner]),
      ...Array.from({ length: 400 }, (_, i) => [i + 1, 0]),
    ])
    assert.equal(rooms.length, 3, `${corner}: ${JSON.stringify(rooms)}`)
    assert.ok(rooms[1].room > 200, `${corner}: ${rooms[1].room.toFixed(1)} m`)
  }
})
test("a straight street of an older extension needs no point where there is room for any lane", () => {
  const points = Array.from({ length: 200 }, (_, i) => [i * 20, 0])
  const turnRadii = points.map((_, i) => (i % 40 < 20 ? 400 : 5000))
  assert.equal(roomsOf(points, { turnRadii }).length, 2)
})
test("leaving out points of an older extension keeps the number of routes", () => {
  const joined = street({ slot: () => 0, count: (m) => (m < JOIN ? 1 : 12) })
  const routesAt = (meters) => {
    const k = joined.findIndex((v, i) => i > 0 && v.meters >= meters)
    const [a, b] = [joined[k - 1], joined[k]]
    const count = ({ code }) => Math.log2(code[2] % 1024)
    return 2 ** (count(a) + ((count(b) - count(a)) * (meters - a.meters)) / (b.meters - a.meters))
  }
  assert.ok(Math.abs(routesAt(JOIN - 400) - 1) < 0.1, `${routesAt(JOIN - 400)}`)
  assert.ok(Math.abs(routesAt(JOIN + 400) - 12) < 0.8, `${routesAt(JOIN + 400)}`)
})
test("leaving out points of a very long line takes no longer than of others", () => {
  // Every point is needed, and each time the one farthest off is next to an end.
  const n = 60000
  const start = performance.now()
  const rooms = roomsOf(
    Array.from({ length: n }, (_, i) => [i * 20, (i % 2 ? 1 : -1) * (10 + i / 1000)]),
  )
  assert.equal(rooms.length, n)
  const seconds = (performance.now() - start) / 1000
  assert.ok(seconds < 4, `${seconds.toFixed(1)} s`)
})
// With a point every 5 m. Lane, count and room stay the same all along.
const BENDS = {
  wide: Array.from({ length: 121 }, (_, i) => [
    200 * Math.cos((i / 120) * Math.PI),
    200 * Math.sin((i / 120) * Math.PI),
  ]),
  // So little that none of the pieces in which it is done needs a point between its ends.
  "hardly any": Array.from({ length: 5000 }, (_, i) => [5 * i, (5 * i) ** 2 / 4e6]),
}
for (const [name, points] of Object.entries(BENDS))
  test(`leaving out points of an older extension keeps the shape of a street with ${name} bend`, () => {
    const [row] = buildRouteShapePaths([
      {
        route_id: "A",
        route_type_name: "Bus",
        lons: points.map(([x]) => x / 111320),
        lats: points.map(([, y]) => y / 111320),
        slots: points.map(() => 1),
        bandCounts: points.map(() => 3),
      },
    ])
    const drawn = Array.from({ length: row.path.length / 2 }, (_, i) => [
      row.path[2 * i] * 111320,
      row.path[2 * i + 1] * 111320,
    ])
    assert.ok(drawn.length < points.length / 2, `${drawn.length} vertices`)
    for (const [x, y] of points) {
      const off = Math.min(
        ...drawn.slice(1).map(([bx, by], k) => {
          const [ax, ay] = drawn[k]
          const [dx, dy] = [bx - ax, by - ay]
          const share = ((x - ax) * dx + (y - ay) * dy) / (dx * dx + dy * dy)
          const t = Math.max(0, Math.min(1, share))
          return Math.hypot(x - ax - dx * t, y - ay - dy * t)
        }),
      )
      assert.ok(off < 0.55, `${off.toFixed(2)} m off the street`)
    }
  })
test("a coordinate that is not a number takes no others with it", () => {
  const points = Array.from({ length: 1500 }, (_, i) => [i * 20, (i >> 3) % 2 ? 100 : 0])
  const count = (bad) => {
    const lats = points.map(([, y], i) => (i === bad ? NaN : y / 111320))
    const lons = points.map(([x]) => x / 111320)
    const [row] = buildRouteShapePaths([{ route_id: "A", lons, lats, slots: lons.map(() => 1) }])
    return row.path.length / 2
  }
  for (const bad of [0, 512, 700]) assert.ok(count(bad) >= count(-1), `${bad}: ${count(bad)}`)
})
test("bundles open without a jump while zooming", () => {
  for (const [routes, slot] of [
    [2, 0.5],
    [3, 1],
    [9, 4],
    [25, 12],
  ]) {
    const code = encodeFanCode(slot * 7, 5000, routes, 7)
    let last = 0
    for (let zoom = 12; zoom <= 20; zoom += 0.02) {
      const px = laneAt(code, zoom).lane.y
      const jump = Math.abs(px - last) / slot
      const where = `${routes} routes, z${zoom.toFixed(2)}`
      assert.ok(jump < 0.5, `the gap jumps ${jump.toFixed(2)}px: ${where}`)
      last = px
    }
  }
})
test("a half-open bundle draws separate lanes, not one solid bar", () => {
  const width = fanCode.laneWidthPxForRouteType("Bus")
  for (const routes of [3, 5, 8, 12, 18, 25])
    for (let zoom = 12.5; zoom <= 18; zoom += 0.05) {
      const bars = []
      for (let i = 0; i < routes; i++) {
        const code = encodeFanCode((i - (routes - 1) / 2) * 7, 5000, routes, 7)
        const { lane, widthScale } = laneAt(code, zoom)
        const [from, to] = [-1, 1].map((side) => lane.y + (side * widthScale * width) / 2)
        const bar = bars.at(-1)
        if (bar && from <= bar[1]) bar[1] = Math.max(bar[1], to)
        else bars.push([from, to])
      }
      const widest = Math.max(...bars.map(([from, to]) => to - from))
      assert.ok(widest < 7, `${routes} routes: a ${widest.toFixed(1)}px bar at z${zoom.toFixed(2)}`)
    }
})
