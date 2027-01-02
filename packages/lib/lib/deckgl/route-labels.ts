import { FAN_CODE_GAP_STEP, FAN_CODE_SIZE } from "./fan-code.js"
import { FAN_LAYER_DEFAULT_PROPS, TURN_STEPS } from "./fanned-path-layer.js"

/** Pixels of the whole map at zoom 0. Lines here are in these, x to the east and y to the north. */
const WORLD = 512
const EARTH_METERS = 40075016.686

// Pixels between two labels of one route, and between the places that are tried along its line.
const REPEAT_PX = 420
const STEP_PX = 36
// Free pixels around a label: along its line, where the next label of the street follows, and across.
const CLEAR_ALONG_PX = 12
const CLEAR_ACROSS_PX = 3
// How far the lane may bend away under a label, and in the closest view of the label.
const BEND_PX = 2
const BEND_CLOSEST_PX = 2.5
// A label that is already on the map may stay a little closer to another one of its route.
const KEEP_REPEAT = 0.6
const CELL_PX = 128
// The cosine of the steepest line whose label still reads to the right.
const UPRIGHT = 0.05

/** The layer's own props, with its defaults. */
export type LaneView = {
  fanZoom: number
  fanBundleRef?: number
  fanMaxPx?: number
  fanZoomBase?: number
  fanZoomSpread?: number
  fanGapSpread?: number
}

export type LabelRow = { path: Float64Array; fanCodes?: Float32Array | null }

export type RouteLabel<R extends LabelRow = LabelRow> = {
  row: R
  text: string
  /** Longitude and latitude on the line of the street. The lane is beside it: `routeLabelOffset`. */
  position: [number, number]
  /** Degrees counterclockwise from the east, between -87 and 93, so never upside down. */
  angle: number
  /** The segment of the path, and the part of it before the label. */
  segment: number
  part: number
}

export type PlaceRouteLabelsOptions<R extends LabelRow> = {
  rows: ReadonlyArray<R>
  /** Rows with the same key are one route, so their labels keep a distance. */
  getKey: (row: R) => string
  getText: (row: R) => string
  /** Pixels of the whole label from end to end. */
  getWidth: (text: string) => number
  /** Pixels of the whole label from top to bottom. */
  height: number
  zoom: number
  /** West, south, east, north. */
  bounds: [number, number, number, number]
  lanes?: LaneView
  /**
   * The closest view that the labels stay in before they are chosen again. While the map zooms in to it,
   * lanes move apart, and the labels must not come off them.
   */
  closest?: { zoom: number; lanes?: LaneView }
  /** Labels that are on the map now. They stay where they are if they still fit. */
  previous?: ReadonlyArray<RouteLabel<R>>
}

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x))
const mix = (a: number, b: number, t: number): number => a * (1 - t) + b * t
const smoothstep = (from: number, to: number, x: number): number => {
  const t = clamp((x - from) / (to - from), 0, 1)
  return t * t * (3 - 2 * t)
}

const worldX = (lon: number): number => ((lon + 180) / 360) * WORLD
const worldY = (lat: number): number =>
  (WORLD * (Math.PI + Math.log(Math.tan(Math.PI / 4 + (lat * Math.PI) / 360)))) / (2 * Math.PI)
const lonOf = (x: number): number => (x / WORLD) * 360 - 180
const latOf = (y: number): number =>
  (Math.atan(Math.exp((y * 2 * Math.PI) / WORLD - Math.PI)) * 360) / Math.PI - 90

type Vector = readonly [number, number]

/** Pixels from the street's line to a lane where the street goes straight on, to the left. */
const lanePx = (lane: number, laneGap: number, openLanes: number, reach: number): number =>
  clamp(
    (lane * laneGap * openLanes) / Math.max((openLanes ** 4 + lane ** 4) ** 0.25, 1e-4),
    -reach,
    reach,
  )

type Joint = {
  /**
   * Where the lane before the vertex meets the lane after it, or the middle between their ends if the
   * route turns back: pixels from the vertex, east and north.
   */
  beside: Vector
  /** The line as it is drawn, up to the middle of the turn and from there on. */
  before: Vector[]
  after: Vector[]
}

const NO_JOINT: Joint = { beside: [0, 0], before: [[0, 0]], after: [[0, 0]] }

/**
 * Where a lane passes a vertex, and how it turns there. `code` is the vertex's fan code, `into` and `out`
 * are the pixels from the vertex before and to the next one, zero at the ends of a path. The same as the
 * shader's parts `lane` and `turn` in fanned-path-layer.ts, which explain it; a test compares them. The
 * shader draws a straight line from the end of one turn to the start of the next one. Turns are for lines
 * up to 16 pixels wide. Left out: the shader ends a turn sooner if the next one needs more than half of a
 * short segment. That is next to a sharp turn, where the line bends too much for a label.
 */
export const laneAtVertex = (
  code: ArrayLike<number>,
  into: Vector,
  out: Vector,
  pixelsPerMeter: number,
  {
    fanZoom,
    fanBundleRef = FAN_LAYER_DEFAULT_PROPS.fanBundleRef.value,
    fanMaxPx = FAN_LAYER_DEFAULT_PROPS.fanMaxPx.value,
    fanZoomBase = FAN_LAYER_DEFAULT_PROPS.fanZoomBase.value,
    fanZoomSpread = FAN_LAYER_DEFAULT_PROPS.fanZoomSpread.value,
    fanGapSpread = FAN_LAYER_DEFAULT_PROPS.fanGapSpread.value,
  }: LaneView,
): Joint => {
  const gap = Math.floor(code[2] / FAN_CODE_GAP_STEP)
  const halfLanes = (code[2] - gap * FAN_CODE_GAP_STEP - 1) * 0.5
  const crowd = clamp((Math.log2(Math.max(2 * halfLanes + 1, 2)) - 1) / 4, 0, 1)
  const start = fanZoomBase + fanZoomSpread * fanBundleRef * crowd
  const open = start + 0.75
  const opened = smoothstep(start, open, fanZoom)
  const widenFrom = mix(start, open, Math.min(1, crowd * 4))
  const widened = smoothstep(widenFrom, open + fanGapSpread * crowd, fanZoom)
  const fit = Math.min(1, fanMaxPx / Math.max(halfLanes * gap, 0.001))
  const laneGap = Math.max(3, mix(3, gap, widened) * fit)
  const openLanes = (Math.max(halfLanes, 0.5) * opened) / Math.sqrt(Math.max(1 - opened ** 2, 1e-6))
  const reach = Math.min(openLanes * laneGap, code[3] * pixelsPerMeter)
  let before = lanePx(code[0], laneGap, openLanes, reach)
  let after = lanePx(code[1], laneGap, openLanes, reach)

  const inLength = Math.hypot(into[0], into[1])
  const outLength = Math.hypot(out[0], out[1])
  if (!(inLength > 0 || outLength > 0)) return NO_JOINT
  let [inX, inY] = [into[0] / inLength, into[1] / inLength]
  let [outX, outY] = [out[0] / outLength, out[1] / outLength]
  if (!(inLength > 0)) [inX, inY, before] = [outX, outY, after]
  if (!(outLength > 0)) [outX, outY, after] = [inX, inY, before]
  const noTurn = !(inLength > 0 && outLength > 0)
  const turnCos = noTurn ? 1 : inX * outX + inY * outY
  const turnSin = noTurn ? 0 : inX * outY - inY * outX
  const back = turnCos <= -0.75
  let sum = back ? 0.25 * (before + after) : (0.5 * (before + after)) / (1 + turnCos)
  let difference = 0.25 * (after - before)
  if (!back) {
    difference = Math.abs(turnSin) > 0.3 ? (0.5 * (after - before)) / (1 - turnCos) : 0
  }
  let sumAlong = sum * turnSin
  const sumMost = Math.min(inLength, outLength)
  if (sumAlong > sumMost) {
    sum *= sumMost / sumAlong
    sumAlong = sumMost
  }
  const differenceAlong = difference * turnSin
  const differenceKept = clamp(
    differenceAlong,
    -Math.max(0.5 * outLength - sumAlong, 0),
    Math.max(0.5 * inLength - sumAlong, 0),
  )
  if (differenceKept !== differenceAlong) difference *= differenceKept / differenceAlong
  const x = -sum * (inY + outY) - difference * (outY - inY)
  const y = sum * (inX + outX) + difference * (outX - inX)
  const beside: Vector = [x, y]

  // Lanes that turn together share the centre of the turn, so the outer ones turn wide.
  const tanHalf =
    turnCos > 0
      ? Math.abs(turnSin) / (1 + turnCos)
      : (1 - turnCos) / Math.max(Math.abs(turnSin), 0.001)
  const nest = back ? 0 : Math.min(reach, Math.min(halfLanes, 3) * laneGap)
  const leftwards = turnSin < 0 ? -1 : 1
  const widest = 8 + clamp(nest - 0.5 * leftwards * (before + after), 0, 2 * nest)
  const spaceBefore = 0.5 * inLength + x * inX + y * inY
  const spaceAfter = 0.5 * outLength - x * outX - y * outY
  // The line leaves the lane this many pixels before the place where the two lanes meet.
  const taken = Math.min(
    widest * Math.min(tanHalf, 3.5 / Math.max(tanHalf, 0.001)),
    Math.max(Math.min(spaceBefore, spaceAfter), 0),
  )
  if (noTurn || taken < 0.1) return { beside, before: [beside], after: [beside] }

  const radius = taken / Math.max(tanHalf, 0.001)
  const halfTurn = 0.5 * Math.atan2(Math.abs(turnSin), turnCos)
  // A turn that cuts off next to nothing of the corner needs no more than its middle.
  const steps = Math.hypot(radius, taken) - radius < 0.25 ? 1 : TURN_STEPS
  const joint = { beside, before: [] as Vector[], after: [] as Vector[] }
  for (let step = 0; step <= steps; step++) {
    const angle = (halfTurn * step) / steps
    const along = taken - radius * Math.sin(angle)
    const across = leftwards * radius * (1 - Math.cos(angle))
    joint.before.push([x - inX * along - inY * across, y - inY * along + inX * across])
    joint.after.unshift([x + outX * along - outY * across, y + outY * along + outX * across])
  }
  return joint
}

type Line = {
  x: Float64Array
  y: Float64Array
  /** Length up to each vertex. */
  at: Float64Array
  /** West, south, east, north. */
  box: [number, number, number, number]
}

const lines = new WeakMap<Float64Array, Line>()

const lineOf = (path: Float64Array): Line => {
  const known = lines.get(path)
  if (known) return known
  const n = path.length / 2
  const x = new Float64Array(n)
  const y = new Float64Array(n)
  const at = new Float64Array(n)
  const box: Line["box"] = [Infinity, Infinity, -Infinity, -Infinity]
  for (let i = 0; i < n; i++) {
    x[i] = worldX(path[2 * i])
    y[i] = worldY(path[2 * i + 1])
    if (i > 0) at[i] = at[i - 1] + Math.hypot(x[i] - x[i - 1], y[i] - y[i - 1])
    box[0] = Math.min(box[0], x[i])
    box[1] = Math.min(box[1], y[i])
    box[2] = Math.max(box[2], x[i])
    box[3] = Math.max(box[3], y[i])
  }
  const line = { x, y, at, box }
  lines.set(path, line)
  return line
}

const jointOf = (row: LabelRow, vertex: number, scale: number, lanes?: LaneView): Joint => {
  const codes = row.fanCodes
  const { x, y } = lineOf(row.path)
  // Without a code for every vertex, the layer draws the line of the street.
  if (!codes || codes.length < x.length * FAN_CODE_SIZE) return NO_JOINT
  if (!lanes || !(lanes.fanZoom > 0)) return NO_JOINT
  const from = (a: number, b: number): Vector =>
    a < 0 || b >= x.length ? [0, 0] : [(x[b] - x[a]) * scale, (y[b] - y[a]) * scale]
  const mercator = (y[vertex] / WORLD) * 2 * Math.PI - Math.PI
  return laneAtVertex(
    codes.subarray(vertex * FAN_CODE_SIZE, (vertex + 1) * FAN_CODE_SIZE),
    from(vertex - 1, vertex),
    from(vertex, vertex + 1),
    (WORLD * scale * Math.cosh(mercator)) / EARTH_METERS,
    lanes,
  )
}

/**
 * Follows the drawn line of a segment up to a part of the street. Returns that point, and which point of
 * the line comes next.
 */
const pointOnLane = (lane: Vector[], from: Vector, to: Vector, part: number) => {
  const [dx, dy] = [to[0] - from[0], to[1] - from[1]]
  const along = ([x, y]: Vector) => (x - from[0]) * dx + (y - from[1]) * dy
  const target = part * (dx * dx + dy * dy)
  let next = 1
  while (next < lane.length - 1 && along(lane[next]) < target) next++
  const [a, b] = [lane[next - 1], lane[next]]
  const long = along(b) - along(a)
  const t = long > 0 ? clamp((target - along(a)) / long, 0, 1) : 0
  return { x: mix(a[0], b[0], t), y: mix(a[1], b[1], t), next }
}

/** The drawn line of a segment from its joints: from the middle of one turn to the middle of the next. */
const laneBetween = (from: Vector, start: Joint, to: Vector, end: Joint): Vector[] => [
  ...start.after.map(([x, y]): Vector => [from[0] + x, from[1] + y]),
  ...end.before.map(([x, y]): Vector => [to[0] + x, to[1] + y]),
]

/** From a label's `position` to its place on the route's own lane: pixels to the right and down. */
export const routeLabelOffset = (
  { row, segment, part }: RouteLabel,
  zoom: number,
  lanes?: LaneView,
): [number, number] => {
  const scale = 2 ** zoom
  const { x, y } = lineOf(row.path)
  const from: Vector = [0, 0]
  const to: Vector = [(x[segment + 1] - x[segment]) * scale, (y[segment + 1] - y[segment]) * scale]
  const start = jointOf(row, segment, scale, lanes)
  const end = jointOf(row, segment + 1, scale, lanes)
  const place = pointOnLane(laneBetween(from, start, to, end), from, to, part)
  return [place.x - part * to[0], part * to[1] - place.y]
}

/** A label on the screen: its middle, the direction it runs in, half its length and half its height. */
type Box = { x: number; y: number; cos: number; sin: number; along: number; across: number }

const apart = (a: Box, b: Box): boolean => {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const cos = Math.abs(a.cos * b.cos + a.sin * b.sin)
  const sin = Math.abs(a.cos * b.sin - a.sin * b.cos)
  return (
    Math.abs(dx * a.cos + dy * a.sin) > a.along + b.along * cos + b.across * sin ||
    Math.abs(dy * a.cos - dx * a.sin) > a.across + b.along * sin + b.across * cos ||
    Math.abs(dx * b.cos + dy * b.sin) > b.along + a.along * cos + a.across * sin ||
    Math.abs(dy * b.cos - dx * b.sin) > b.across + a.along * sin + a.across * cos
  )
}

/** The parts of a segment where it enters and leaves the view, or null if it stays outside. */
const partInView = (line: Line, i: number, view: Line["box"]): [number, number] | null => {
  let from = 0
  let to = 1
  for (const [start, end, lo, hi] of [
    [line.x[i], line.x[i + 1], view[0], view[2]],
    [line.y[i], line.y[i + 1], view[1], view[3]],
  ]) {
    if (start === end) {
      if (start < lo || start > hi) return null
      continue
    }
    const a = (lo - start) / (end - start)
    const b = (hi - start) / (end - start)
    from = Math.max(from, Math.min(a, b))
    to = Math.min(to, Math.max(a, b))
  }
  return from <= to ? [from, to] : null
}

/** The lines as they are drawn in one view, in pixels. */
const drawnLines = <R extends LabelRow>(scale: number, lanes?: LaneView) => {
  // Many places are tried on the same few segments.
  const known = new Map<R, { joints: Joint[]; lanes: Vector[][] }>()
  const vertexAt = (row: R, vertex: number): Vector => {
    const { x, y } = lineOf(row.path)
    return [x[vertex] * scale, y[vertex] * scale]
  }
  const laneOf = (row: R, segment: number): Vector[] => {
    let drawn = known.get(row)
    if (!drawn) known.set(row, (drawn = { joints: [], lanes: [] }))
    const { joints } = drawn
    const start = (joints[segment] ??= jointOf(row, segment, scale, lanes))
    const end = (joints[segment + 1] ??= jointOf(row, segment + 1, scale, lanes))
    return (drawn.lanes[segment] ??= laneBetween(
      vertexAt(row, segment),
      start,
      vertexAt(row, segment + 1),
      end,
    ))
  }
  const placeOn = (row: R, segment: number, part: number) =>
    pointOnLane(laneOf(row, segment), vertexAt(row, segment), vertexAt(row, segment + 1), part)

  /** The points of the drawn line for so many pixels from a place, or null if the path ends before. */
  const follow = (
    row: R,
    from: number,
    place: { x: number; y: number; next: number },
    step: 1 | -1,
    length: number,
  ): Vector[] | null => {
    const last = lineOf(row.path).x.length - 2
    const passed: Vector[] = []
    let { x, y } = place
    let left = length
    let i = step > 0 ? place.next : place.next - 1
    for (let segment = from; segment >= 0 && segment <= last; segment += step) {
      const lane = laneOf(row, segment)
      if (segment !== from) i = step > 0 ? 0 : lane.length - 1
      for (; i >= 0 && i < lane.length; i += step) {
        const [toX, toY] = lane[i]
        const long = Math.hypot(toX - x, toY - y)
        if (long >= left) {
          const part = long > 0 ? left / long : 0
          passed.push([mix(x, toX, part), mix(y, toY, part)])
          return passed
        }
        passed.push(lane[i])
        left -= long
        x = toX
        y = toY
      }
    }
    return null
  }
  return { placeOn, follow }
}

/**
 * Chooses where routes get a label with their name: on their own lane, along a straight piece of it,
 * clear of other labels, and again every few hundred pixels. Where routes share a street, their labels
 * follow each other along it.
 */
export function placeRouteLabels<R extends LabelRow>({
  rows,
  getKey,
  getText,
  getWidth,
  height,
  zoom,
  bounds,
  lanes,
  closest,
  previous = [],
}: PlaceRouteLabelsOptions<R>): RouteLabel<R>[] {
  const view: Line["box"] = [
    worldX(bounds[0]),
    worldY(bounds[1]),
    worldX(bounds[2]),
    worldY(bounds[3]),
  ]
  const placed: RouteLabel<R>[] = []
  const across = (height + CLEAR_ACROSS_PX) / 2
  const cells = new Map<number, Box[]>()
  const ofRoute = new Map<string, { x: number; y: number }[]>()

  const { placeOn, follow } = drawnLines<R>(2 ** zoom, lanes)
  const inClosest = closest && drawnLines<R>(2 ** closest.zoom, closest.lanes)

  /** Pixels between a point and the middle line of a label. */
  const beside = (
    [x, y]: Vector,
    label: { x: number; y: number },
    { cos, sin }: { cos: number; sin: number },
  ): number => Math.abs((y - label.y) * cos - (x - label.x) * sin)

  /** The direction of the lane around a place, or null if a label of this length does not fit there. */
  const straight = (row: R, segment: number, place: ReturnType<typeof placeOn>, half: number) => {
    const start = follow(row, segment, place, -1, half + CLEAR_ACROSS_PX)
    const end = start && follow(row, segment, place, 1, half + CLEAR_ACROSS_PX)
    if (!end) return null
    const [fromX, fromY] = start[start.length - 1]
    const [toX, toY] = end[end.length - 1]
    const chord = Math.hypot(toX - fromX, toY - fromY)
    if (chord < 2 * half) return null
    const cos = (toX - fromX) / chord
    const sin = (toY - fromY) / chord
    // Between these points the line is straight, so no part of it is farther off the label than they are.
    const bends = (point: Vector) => beside(point, place, { cos, sin }) > BEND_PX
    if (start.some(bends) || end.some(bends)) return null
    // Lines that are almost upright all read upwards, or labels side by side would face both ways.
    const upsideDown = cos < -UPRIGHT || (cos < UPRIGHT && sin < 0)
    return upsideDown ? { cos: -cos, sin: -sin } : { cos, sin }
  }

  /** Whether a label is still along its line in the closest view. It keeps its direction until then. */
  const staysOnLine = (
    row: R,
    segment: number,
    part: number,
    half: number,
    direction: { cos: number; sin: number },
  ): boolean => {
    if (!inClosest) return true
    const place = inClosest.placeOn(row, segment, part)
    return ([-1, 1] as const).every((step) =>
      inClosest
        .follow(row, segment, place, step, half)
        ?.every((point) => beside(point, place, direction) <= BEND_CLOSEST_PX),
    )
  }

  const cellAt = (x: number, y: number): number =>
    Math.floor(x / CELL_PX) * 2 ** 26 + Math.floor(y / CELL_PX)

  /** The cells that a box is in, with some pixels around it. */
  const cellsOf = ({ x, y, cos, sin, along }: Box, around: number): number[] => {
    const right = Math.abs(cos) * along + Math.abs(sin) * across + around
    const up = Math.abs(sin) * along + Math.abs(cos) * across + around
    const found: number[] = []
    for (let i = Math.floor((x - right) / CELL_PX); i * CELL_PX <= x + right; i++) {
      for (let j = Math.floor((y - up) / CELL_PX); j * CELL_PX <= y + up; j++) {
        found.push(cellAt(i * CELL_PX, j * CELL_PX))
      }
    }
    return found
  }

  /** Whether a label in this place is on another one, whatever its direction is, if it is longer than high. */
  const isTaken = (x: number, y: number): boolean =>
    (cells.get(cellAt(x, y)) ?? []).some((other) => {
      const along = Math.abs((x - other.x) * other.cos + (y - other.y) * other.sin)
      const beside = Math.abs((y - other.y) * other.cos - (x - other.x) * other.sin)
      return along < other.along && beside < other.across + across
    })

  const isFree = (box: Box): boolean =>
    cellsOf(box, 0).every((cell) => (cells.get(cell) ?? []).every((other) => apart(other, box)))

  const tryPlace = (row: R, segment: number, part: number, repeat: number): boolean => {
    const text = getText(row)
    if (!text) return false
    const place = placeOn(row, segment, part)
    const { x, y } = place
    const key = getKey(row)
    const same = ofRoute.get(key) ?? []
    if (same.some((other) => Math.hypot(other.x - x, other.y - y) < repeat)) return false
    if (isTaken(x, y)) return false
    const half = getWidth(text) / 2
    const direction = straight(row, segment, place, half)
    if (!direction) return false
    const box: Box = {
      x,
      y,
      ...direction,
      along: half + CLEAR_ALONG_PX / 2,
      across,
    }
    if (!isFree(box) || !staysOnLine(row, segment, part, half, direction)) return false

    // With the pixels around it, so that `isTaken` needs to look into one cell only.
    for (const cell of cellsOf(box, across)) cells.set(cell, [...(cells.get(cell) ?? []), box])
    ofRoute.set(key, [...same, { x, y }])
    const line = lineOf(row.path)
    placed.push({
      row,
      text,
      position: [
        lonOf(mix(line.x[segment], line.x[segment + 1], part)),
        latOf(mix(line.y[segment], line.y[segment + 1], part)),
      ],
      angle: (Math.atan2(box.sin, box.cos) * 180) / Math.PI,
      segment,
      part,
    })
    return true
  }

  const present = new Set(rows)
  for (const { row, segment, part } of previous) {
    if (!present.has(row)) continue
    const seen = partInView(lineOf(row.path), segment, view)
    if (seen && part >= seen[0] && part <= seen[1]) {
      tryPlace(row, segment, part, REPEAT_PX * KEEP_REPEAT)
    }
  }

  // The places to try for each route, in the order of its lines. They stay the same while the map
  // moves, and change only every half zoom level.
  const step = STEP_PX / 2 ** (Math.round(zoom * 2) / 2)
  const places = new Map<string, { row: R; segment: number; part: number }[]>()
  for (const row of rows) {
    if (!row.path || row.path.length < 4) continue
    const line = lineOf(row.path)
    const { at, box } = line
    if (box[0] > view[2] || box[2] < view[0] || box[1] > view[3] || box[3] < view[1]) continue
    const key = getKey(row)
    const list = places.get(key) ?? []
    for (let i = 0; i + 1 < at.length; i++) {
      const long = at[i + 1] - at[i]
      const seen = long > 0 ? partInView(line, i, view) : null
      if (!seen) continue
      const to = at[i] + seen[1] * long
      for (let k = Math.ceil((at[i] + seen[0] * long) / step); k * step <= to; k++) {
        list.push({ row, segment: i, part: clamp((k * step - at[i]) / long, 0, 1) })
      }
    }
    places.set(key, list)
  }

  // Each route gets one label before any route gets its next one. A place that is taken stays taken,
  // so each place is tried once.
  let waiting = [...places.values()].map((list) => list.values())
  while (waiting.length > 0) {
    waiting = waiting.filter((list) => {
      for (const { row, segment, part } of list) {
        if (tryPlace(row, segment, part, REPEAT_PX)) return true
      }
      return false
    })
  }
  return placed
}
