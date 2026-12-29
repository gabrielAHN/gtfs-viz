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

export type LaneView = { fanZoom: number; fanBundleRef?: number; fanMaxPx?: number }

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

/**
 * Pixels from the street's line to a lane, above zero to the left of the route. The same as the
 * shader's part `lane` in fanned-path-layer.ts; a test compares the two.
 */
export const laneOffsetPx = (
  lane: number,
  gapAndRoutes: number,
  roomPx: number,
  { fanZoom, fanBundleRef = 1, fanMaxPx = 24 }: LaneView,
): number => {
  const { fanZoomBase, fanZoomSpread, fanGapSpread } = FAN_LAYER_DEFAULT_PROPS
  const gap = Math.floor(gapAndRoutes / FAN_CODE_GAP_STEP)
  const routes = gapAndRoutes - gap * FAN_CODE_GAP_STEP
  const halfLanes = (routes - 1) * 0.5
  const crowd = clamp((Math.log2(Math.max(routes, 2)) - 1) / 4, 0, 1)
  const start = fanZoomBase.value + fanZoomSpread.value * fanBundleRef * crowd
  const open = start + 0.75
  const opened = smoothstep(start, open, fanZoom)
  const widenFrom = mix(start, open, Math.min(1, crowd * 4))
  const widened = smoothstep(widenFrom, open + fanGapSpread.value * crowd, fanZoom)
  const fit = Math.min(1, fanMaxPx / Math.max(halfLanes * gap, 0.001))
  const laneGap = Math.max(3, mix(3, gap, widened) * fit)
  const openLanes = (Math.max(halfLanes, 0.5) * opened) / Math.sqrt(Math.max(1 - opened ** 2, 1e-6))
  const offset = (lane * laneGap * openLanes) / Math.max((openLanes ** 4 + lane ** 4) ** 0.25, 1e-4)
  const reach = Math.min(openLanes * laneGap, roomPx)
  return clamp(offset, -reach, reach)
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

/** Pixels from the street's line to the row's lane, a part of the way along one of its segments. */
const laneAt = (
  row: LabelRow,
  line: Line,
  segment: number,
  part: number,
  scale: number,
  lanes?: LaneView,
): number => {
  const codes = row.fanCodes
  if (!codes || !lanes || !(lanes.fanZoom > 0)) return 0
  // A code has the lane before its vertex and the lane after it.
  const at = (vertex: number, side: 0 | 1): number => {
    const code = vertex * FAN_CODE_SIZE
    const mercator = (line.y[vertex] / WORLD) * 2 * Math.PI - Math.PI
    const pixelsPerMeter = (WORLD * scale * Math.cosh(mercator)) / EARTH_METERS
    return laneOffsetPx(
      codes[code + side],
      codes[code + 2],
      codes[code + 3] * pixelsPerMeter,
      lanes,
    )
  }
  return mix(at(segment, 1), at(segment + 1, 0), part)
}

/** Pixels from the street's line to the lane, to the east and to the north. */
const besideLine = (
  row: LabelRow,
  segment: number,
  part: number,
  scale: number,
  lanes?: LaneView,
): [number, number] => {
  const line = lineOf(row.path)
  const dx = line.x[segment + 1] - line.x[segment]
  const dy = line.y[segment + 1] - line.y[segment]
  const lane = laneAt(row, line, segment, part, scale, lanes) / (Math.hypot(dx, dy) || 1)
  return [-dy * lane, dx * lane]
}

/** From a label's `position` to its place on the route's own lane: pixels to the right and down. */
export const routeLabelOffset = (
  { row, segment, part }: RouteLabel,
  zoom: number,
  lanes?: LaneView,
): [number, number] => {
  const [right, up] = besideLine(row, segment, part, 2 ** zoom, lanes)
  return [right, -up]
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
  const cells = new Map<string, Box[]>()
  const ofRoute = new Map<string, { x: number; y: number }[]>()
  let longest = 0

  const lanePoint = (row: R, segment: number, part: number): { x: number; y: number } => {
    const { x, y } = lineOf(row.path)
    const [right, up] = besideLine(row, segment, part, scale, lanes)
    return {
      x: mix(x[segment], x[segment + 1], part) * scale + right,
      y: mix(y[segment], y[segment + 1], part) * scale + up,
    }
  }

  /** The direction of the lane around a place, or null if a label of this length does not fit there. */
  const straight = (row: R, segment: number, part: number, half: number) => {
    const { at } = lineOf(row.path)
    const middle = mix(at[segment], at[segment + 1], part)
    const reach = (half + CLEAR_ACROSS_PX) / scale
    if (middle < reach || middle + reach > at[at.length - 1]) return null
    let first = segment
    while (first > 0 && at[first] > middle - reach) first--
    let last = segment
    while (last < at.length - 2 && at[last + 1] < middle + reach) last++
    const partOf = (i: number, length: number) =>
      at[i + 1] > at[i] ? (length - at[i]) / (at[i + 1] - at[i]) : 0
    const start = lanePoint(row, first, partOf(first, middle - reach))
    const end = lanePoint(row, last, partOf(last, middle + reach))
    const chord = Math.hypot(end.x - start.x, end.y - start.y)
    if (chord < 2 * half) return null
    const cos = (end.x - start.x) / chord
    const sin = (end.y - start.y) / chord
    const bends = ({ x, y }: { x: number; y: number }) =>
      Math.abs((y - start.y) * cos - (x - start.x) * sin) > BEND_PX
    if (bends(lanePoint(row, segment, part))) return null
    for (let i = first + 1; i <= last; i++) {
      if (bends(lanePoint(row, i - 1, 1)) || bends(lanePoint(row, i, 0))) return null
    }
    // Lines that are almost upright all read upwards, or labels side by side would face both ways.
    const upsideDown = cos < -UPRIGHT || (cos < UPRIGHT && sin < 0)
    return upsideDown ? { cos: -cos, sin: -sin } : { cos, sin }
  }

  const isFree = (box: Box): boolean => {
    const reach = Math.hypot(box.along, box.across)
    const near = Math.ceil((reach + Math.max(reach, longest)) / CELL_PX)
    const column = Math.floor(box.x / CELL_PX)
    const line = Math.floor(box.y / CELL_PX)
    for (let i = column - near; i <= column + near; i++) {
      for (let j = line - near; j <= line + near; j++) {
        if (cells.get(`${i},${j}`)?.some((other) => !apart(other, box))) return false
      }
    }
    return true
  }

  const tryPlace = (row: R, segment: number, part: number, repeat: number): boolean => {
    const text = getText(row)
    if (!text) return false
    const { x, y } = lanePoint(row, segment, part)
    const key = getKey(row)
    const same = ofRoute.get(key) ?? []
    if (same.some((other) => Math.hypot(other.x - x, other.y - y) < repeat)) return false
    const half = getWidth(text) / 2
    const direction = straight(row, segment, part, half)
    if (!direction) return false
    const box: Box = {
      x,
      y,
      ...direction,
      along: half + CLEAR_ALONG_PX / 2,
      across: (height + CLEAR_ACROSS_PX) / 2,
    }
    if (!isFree(box)) return false

    longest = Math.max(longest, Math.hypot(box.along, box.across))
    const cell = `${Math.floor(x / CELL_PX)},${Math.floor(y / CELL_PX)}`
    cells.set(cell, [...(cells.get(cell) ?? []), box])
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
