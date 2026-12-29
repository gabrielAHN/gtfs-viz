import { FAN_CODE_GAP_STEP, FAN_CODE_SIZE } from "./fan-code.js"
import { FAN_LAYER_DEFAULT_PROPS } from "./fanned-path-layer.js"

/** Pixels of the whole map at zoom 0. Lines here are in these, x to the east and y to the north. */
const WORLD = 512
const EARTH_METERS = 40075016.686

// Pixels between two labels of one route, and between the places that are tried along its line.
const REPEAT_PX = 420
const STEP_PX = 36
// Free pixels around a label: along its line, where the next label of the street follows, and across.
const CLEAR_ALONG_PX = 12
const CLEAR_ACROSS_PX = 3
// How far the lane may bend away under a label.
const BEND_PX = 2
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
  /** Pixels from the vertex to the east and to the north. */
  beside: Vector
  /** The line leaves the straight one to the joint this many pixels before it, */
  taken: number
  /** and goes round with this radius, to be straight again as far behind it. */
  radius: number
}

const NO_JOINT: Joint = { beside: [0, 0], taken: 0, radius: 0 }

/**
 * Where a lane passes a vertex, and how it turns there. `code` is the vertex's fan code, `into` and `out`
 * are the pixels from the vertex before and to the next one, zero at the ends of a path. The same as the
 * shader's parts `lane` and `turn` in fanned-path-layer.ts, which explain it; a test compares them. The
 * shader draws a straight line between two joints, with round turns, for lines up to 16 pixels wide.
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
  if (noTurn) return { beside: [x, y], taken: 0, radius: 0 }

  // Lanes that turn together share the centre of the turn, so the outer ones turn wide.
  const tanHalf =
    turnCos > 0
      ? Math.abs(turnSin) / (1 + turnCos)
      : (1 - turnCos) / Math.max(Math.abs(turnSin), 0.001)
  const nest = back ? 0 : Math.min(reach, Math.min(halfLanes, 3) * laneGap)
  const outwards = nest - 0.5 * (turnSin < 0 ? -1 : 1) * (before + after)
  const radius = 8 + clamp(outwards, 0, 2 * nest)
  const spaceBefore = 0.5 * inLength + x * inX + y * inY
  const spaceAfter = 0.5 * outLength - x * outX - y * outY
  const taken = Math.min(
    radius * Math.min(tanHalf, 3.5 / Math.max(tanHalf, 0.001)),
    Math.max(Math.min(spaceBefore, spaceAfter), 0),
  )
  return { beside: [x, y], taken, radius: taken / Math.max(tanHalf, 0.001) }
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

/** Pixels from the straight line to the joint to the round one, so many pixels after they part. */
const besideTurn = (radius: number, after: number): number =>
  after > 0 ? Math.hypot(radius, after) - radius : 0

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

/** From a label's `position` to its place on the route's own lane: pixels to the right and down. */
export const routeLabelOffset = (
  { row, segment, part }: RouteLabel,
  zoom: number,
  lanes?: LaneView,
): [number, number] => {
  const from = jointOf(row, segment, 2 ** zoom, lanes).beside
  const to = jointOf(row, segment + 1, 2 ** zoom, lanes).beside
  return [mix(from[0], to[0], part), -mix(from[1], to[1], part)]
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
  previous = [],
}: PlaceRouteLabelsOptions<R>): RouteLabel<R>[] {
  const scale = 2 ** zoom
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

  // The joints of the lanes, in pixels. Many places are tried on the same few joints.
  type Pass = { x: number; y: number; taken: number; radius: number }
  const passes = new Map<R, Pass[]>()
  const passAt = (row: R, vertex: number): Pass => {
    let known = passes.get(row)
    if (!known) passes.set(row, (known = []))
    let pass = known[vertex]
    if (!pass) {
      const { x, y } = lineOf(row.path)
      const { beside, taken, radius } = jointOf(row, vertex, scale, lanes)
      pass = { x: x[vertex] * scale + beside[0], y: y[vertex] * scale + beside[1], taken, radius }
      known[vertex] = pass
    }
    return pass
  }
  const lanePoint = (row: R, segment: number, part: number): Vector => {
    const from = passAt(row, segment)
    const to = passAt(row, segment + 1)
    return [mix(from.x, to.x, part), mix(from.y, to.y, part)]
  }

  /**
   * Follows the lane for some pixels from a point between two joints. Returns where that ends and the
   * joints on the way, or null at the end of the path and where the lane is already in a turn.
   */
  const follow = (row: R, from: Vector, next: number, step: 1 | -1, length: number) => {
    const count = lineOf(row.path).x.length
    const joints: Pass[] = []
    let [x, y] = from
    let left = length
    for (let i = next; i >= 0 && i < count; i += step) {
      const joint = passAt(row, i)
      const long = Math.hypot(joint.x - x, joint.y - y)
      if (long >= left) {
        if (besideTurn(joint.radius, joint.taken - (long - left)) > BEND_PX) return null
        const part = long > 0 ? left / long : 0
        return { x: mix(x, joint.x, part), y: mix(y, joint.y, part), joints }
      }
      // A turn takes some of the line on both of its sides, even when it is close to the label's end.
      if (besideTurn(joint.radius, joint.taken) > BEND_PX) return null
      joints.push(joint)
      left -= long
      ;({ x, y } = joint)
    }
    return null
  }

  /** The direction of the lane around a place, or null if a label of this length does not fit there. */
  const straight = (row: R, segment: number, part: number, half: number) => {
    const middle = lanePoint(row, segment, part)
    const start = follow(row, middle, segment, -1, half + CLEAR_ACROSS_PX)
    const end = start && follow(row, middle, segment + 1, 1, half + CLEAR_ACROSS_PX)
    if (!end) return null
    const chord = Math.hypot(end.x - start.x, end.y - start.y)
    if (chord < 2 * half) return null
    const cos = (end.x - start.x) / chord
    const sin = (end.y - start.y) / chord
    // Of the straight lines between the joints, no part is farther off the chord than a joint.
    const bends = ({ x, y }: Pass) => Math.abs((y - start.y) * cos - (x - start.x) * sin) > BEND_PX
    if (start.joints.some(bends) || end.joints.some(bends)) return null
    // Lines that are almost upright all read upwards, or labels side by side would face both ways.
    const upsideDown = cos < -UPRIGHT || (cos < UPRIGHT && sin < 0)
    return upsideDown ? { cos: -cos, sin: -sin } : { cos, sin }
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
    const [x, y] = lanePoint(row, segment, part)
    const key = getKey(row)
    const same = ofRoute.get(key) ?? []
    if (same.some((other) => Math.hypot(other.x - x, other.y - y) < repeat)) return false
    if (isTaken(x, y)) return false
    const half = getWidth(text) / 2
    const direction = straight(row, segment, part, half)
    if (!direction) return false
    const box: Box = {
      x,
      y,
      ...direction,
      along: half + CLEAR_ALONG_PX / 2,
      across,
    }
    if (!isFree(box)) return false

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

  const known = new Set(rows)
  for (const { row, segment, part } of previous) {
    if (!known.has(row)) continue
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
