import { FAN_CODE_ROOM, FAN_CODE_SIZE, laneGapPxForRouteType, writeFanCode } from "./fan-code.js"
import {
  limitSlope,
  METERS_PER_DEGREE,
  metersAlong,
  neededVertices,
  smoothAlong,
} from "./smooth-along.js"

// Without `bundles`, each point has its own route count, slot and turn radius, and on a busy street
// they change every few dozen meters. The count sets the zoom at which a bundle opens, so at medium
// zooms one point of a lane would be open and the next one merged. Averaging along the street keeps
// lanes smooth. A longer count reach is smoother still, but a lane that turns off a busy street then
// keeps that street's width and spacing for longer.
const COUNT_REACH_M = 150
const SLOT_REACH_M = 40
const ROOM_REACH_M = 40
// Meters to the side for each meter along the street, where lanes ease back out after a tight bend.
const ROOM_SLOPE = 0.75
// How far off a vertex may be if it is left out: meters to the side, lanes, and doublings of the
// route count and of the room, which no bundle needs beyond ROOM_NEEDED_M. Such lines have a
// vertex every few meters, and on so short a leg a lane inside a turn would run backwards.
const OFF_LINE_M = 0.5
const OFF_LANE = 0.05
const OFF_COUNT = 0.08
const OFF_ROOM = 0.1
const ROOM_NEEDED_M = 256

export type RouteShapeRecord = {
  route_id: string
  shape_id?: string
  route_type_name?: string | null
  lons: ArrayLike<number>
  lats: ArrayLike<number>
  /** Lanes from the middle of the street, above zero to the left of the route. */
  slots?: ArrayLike<number> | null
  /** Meters a lane can be from the middle before its line folds over itself. */
  turnRadii?: ArrayLike<number> | null
  bandCounts?: ArrayLike<number> | null
  /**
   * Routes on the street, changing gradually along it and the same for all of them. Two points of
   * such a record at one place are a corner: the lane before it and the lane after it.
   */
  bundles?: ArrayLike<number> | null
  [key: string]: unknown
}

type LaneFields = "lons" | "lats" | "slots" | "turnRadii" | "bandCounts" | "bundles"

export type RouteShapePath<R extends RouteShapeRecord = RouteShapeRecord> = Omit<R, LaneFields> & {
  path: Float64Array
  fanCodes: Float32Array | null
}

export type BuildRouteShapePathsOptions<R extends RouteShapeRecord> = {
  cleaned?: boolean
  getGapPx?: (record: R) => number
}

export const isRouteShapePath = (row: unknown): row is RouteShapePath =>
  !!row && (row as RouteShapePath).path instanceof Float64Array

export const recordIsCleaned = (record: RouteShapeRecord): boolean =>
  (record.slots != null && record.slots.length > 0) ||
  (record.bandCounts != null && record.bandCounts.length > 0)

export const largestBundleIn = (
  rows: ReadonlyArray<RouteShapeRecord | RouteShapePath | { band_count?: unknown }>,
): number => {
  let largest = 0
  for (const row of rows) {
    const summary = Number((row as { band_count?: unknown }).band_count)
    if (summary > largest) largest = summary
    const counts = (row as RouteShapeRecord).bandCounts
    if (counts) for (let i = 0; i < counts.length; i++) if (counts[i] > largest) largest = counts[i]
  }
  return largest
}

const ofLength = (values: ArrayLike<number> | null | undefined, n: number) =>
  values != null && values.length === n ? values : null

/**
 * How far a lane can be from the line at each vertex before it folds: on a leg between two turns of
 * the same kind, the lane inside them is shorter than the leg.
 */
const roomAlong = (x: ArrayLike<number>, y: ArrayLike<number>): Float64Array => {
  const n = x.length
  const rooms = new Float64Array(n).fill(Infinity)
  let bendBefore = 0
  for (let i = 1; i < n; i++) {
    const inX = x[i] - x[i - 1]
    const inY = y[i] - y[i - 1]
    let bend = 0
    if (i + 1 < n) {
      const outX = x[i + 1] - x[i]
      const outY = y[i + 1] - y[i]
      const turn = Math.atan2(inX * outY - inY * outX, inX * outX + inY * outY)
      bend = Math.tan(Math.max(-2.6, Math.min(2.6, turn)) / 2)
    }
    const room = Math.hypot(inX, inY) / Math.max(Math.abs(bend + bendBefore), 0.0001)
    rooms[i - 1] = Math.min(rooms[i - 1], room)
    rooms[i] = Math.min(rooms[i], room)
    bendBefore = bend
  }
  return rooms
}

type Lanes = {
  lons: ArrayLike<number>
  lats: ArrayLike<number>
  lanes: ArrayLike<number>
  routes: ArrayLike<number>
  rooms: ArrayLike<number> | null
}

/** The vertices of a record that has no `bundles`, with the lane, route count and room at each. */
const lanesByPoint = (rec: RouteShapeRecord, n: number): Lanes => {
  const read = (values: ArrayLike<number> | null | undefined, missing: number): Float64Array => {
    const out = new Float64Array(n).fill(missing)
    const given = ofLength(values, n)
    if (given) for (let i = 0; i < n; i++) if (Number.isFinite(given[i])) out[i] = given[i]
    return out
  }
  const at = metersAlong(rec.lons, rec.lats, n)
  const slots = read(rec.slots, 0)
  // A lane outside the count widens the bundle. Busy stretches count for more, so that a lane that
  // just joined a bundle opens together with it.
  const counts = read(rec.bandCounts, 1).map((n, i) => Math.max(1, n, 1 + 2 * Math.abs(slots[i])))
  const routes = smoothAlong(at, counts.map(Math.log2), COUNT_REACH_M, counts)
  const radii = read(rec.turnRadii, FAN_CODE_ROOM).map((r) => Math.log2(Math.max(1, r)))
  const averaged = smoothAlong(at, radii, ROOM_REACH_M).map((log2) => 2 ** log2)
  const rooms = limitSlope(at, averaged, ROOM_SLOPE)
  const lanes = smoothAlong(at, slots, SLOT_REACH_M)

  const perLon = METERS_PER_DEGREE * Math.cos((rec.lats[0] * Math.PI) / 180)
  const x = Float64Array.from(rec.lons, (lon) => (lon * perLon) / OFF_LINE_M)
  const y = Float64Array.from(rec.lats, (lat) => (lat * METERS_PER_DEGREE) / OFF_LINE_M)
  const needed = neededVertices(x.subarray(0, n), y.subarray(0, n), [
    lanes.map((lane) => lane / OFF_LANE),
    routes.map((log2) => log2 / OFF_COUNT),
    rooms.map((room) => Math.log2(Math.min(room, ROOM_NEEDED_M)) / OFF_ROOM),
  ])
  const pick = (values: ArrayLike<number>) => Float64Array.from(needed, (i) => values[i])
  const byShape = roomAlong(pick(x), pick(y)).map((room) => room * OFF_LINE_M)
  return {
    lons: pick(rec.lons),
    lats: pick(rec.lats),
    lanes: pick(lanes),
    routes: pick(routes).map((log2) => 2 ** log2),
    rooms: limitSlope(
      pick(at),
      pick(rooms).map((room, k) => Math.min(room, byShape[k])),
      ROOM_SLOPE,
    ),
  }
}

export function buildRouteShapePaths<R extends RouteShapeRecord>(
  records: ReadonlyArray<R>,
  options: BuildRouteShapePathsOptions<R> = {},
): RouteShapePath<R>[] {
  const out: RouteShapePath<R>[] = []
  for (const rec of records) {
    const lons = rec?.lons
    const lats = rec?.lats
    if (!lons || !lats) continue
    const n = Math.min(lons.length, lats.length)
    if (n < 2) continue
    const cleaned = options.cleaned ?? recordIsCleaned(rec)
    let path = new Float64Array(n * 2)
    let fanCodes: Float32Array | null = null
    if (cleaned) {
      const gap = options.getGapPx
        ? options.getGapPx(rec)
        : laneGapPxForRouteType(rec.route_type_name)
      const bundles = ofLength(rec.bundles, n)
      const slots = ofLength(rec.slots, n)
      const at: Lanes =
        bundles && slots
          ? { lons, lats, lanes: slots, routes: bundles, rooms: ofLength(rec.turnRadii, n) }
          : lanesByPoint(rec, n)
      const points = at.lanes.length
      const codes = new Float32Array(points * FAN_CODE_SIZE)
      let vertices = 0
      for (let i = 0; i < points; i++) {
        const before = i
        if (i + 1 < points && at.lons[i] === at.lons[i + 1] && at.lats[i] === at.lats[i + 1]) i++
        path[vertices * 2] = at.lons[i]
        path[vertices * 2 + 1] = at.lats[i]
        const room = at.rooms ? Math.min(at.rooms[before], at.rooms[i]) : FAN_CODE_ROOM
        const busiest = Math.max(at.routes[before], at.routes[i])
        writeFanCode(codes, vertices++, at.lanes[before], at.lanes[i], busiest, room, gap)
      }
      if (vertices < 2) continue
      path = path.slice(0, vertices * 2)
      fanCodes = codes.slice(0, vertices * FAN_CODE_SIZE)
    } else {
      for (let i = 0; i < n; i++) {
        path[i * 2] = lons[i]
        path[i * 2 + 1] = lats[i]
      }
    }
    const {
      lons: _lons,
      lats: _lats,
      slots: _slots,
      turnRadii: _turnRadii,
      bandCounts: _bandCounts,
      bundles: _bundles,
      ...rest
    } = rec
    out.push({ ...(rest as Omit<R, LaneFields>), path, fanCodes })
  }
  return out
}
