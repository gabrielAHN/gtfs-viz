export const FAN_CODE_MAX_ROUTES = 512

/** Floats per vertex in a `fanCodes` array: lane before it, lane after it, gap and routes, room. */
export const FAN_CODE_SIZE = 4

/** The third float holds the lane gap in steps of this, and the number of routes as the rest. */
export const FAN_CODE_GAP_STEP = 1024

/** Meters a lane may be from the street's line where nothing limits it. */
export const FAN_CODE_ROOM = 5000

const clamp = (x: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, x))
const finiteOr = (x: number, other: number): number => (Number.isFinite(x) ? x : other)

/**
 * Writes one vertex. Lanes count from the middle of the street, above zero to the left of the route.
 * `before` and `after` differ at a corner where the route changes lanes. `routes` may be fractional.
 */
export const writeFanCode = (
  out: Float32Array,
  vertex: number,
  before: number,
  after: number,
  routes: number,
  roomMeters: number,
  gapPx: number,
): void => {
  const at = vertex * FAN_CODE_SIZE
  const gap = clamp(Math.round(finiteOr(gapPx, 7)), 1, 15)
  out[at] = finiteOr(before, 0)
  out[at + 1] = finiteOr(after, 0)
  out[at + 2] = gap * FAN_CODE_GAP_STEP + clamp(finiteOr(routes, 1), 1, FAN_CODE_MAX_ROUTES)
  out[at + 3] = Math.max(0, finiteOr(roomMeters, FAN_CODE_ROOM))
}

/** The code of one vertex whose lane is `slotPx` from the middle at the full gap. */
export const encodeFanCode = (
  slotPx: number,
  roomMeters: number,
  routes = 1,
  gapPx = 7,
): Float32Array => {
  const code = new Float32Array(FAN_CODE_SIZE)
  const slot = gapPx > 0 ? slotPx / gapPx : 0
  writeFanCode(code, 0, slot, slot, routes, roomMeters, gapPx)
  return code
}

export const FAN_CODE_RAW = encodeFanCode(0, FAN_CODE_ROOM)

export const fanBundleRefFor = (largestBundle: number): number => {
  const widest = Math.min(32, Math.max(8, Number.isFinite(largestBundle) ? largestBundle : 0))
  return (Math.log2(widest) - 1) / 4
}

const smoothstep = (t: number): number => {
  const c = Math.max(0, Math.min(1, t))
  return c * c * (3 - 2 * c)
}

export const fanMaxPxForZoom = (zoom: number): number => 24 + 16 * smoothstep((zoom - 14) / 2)

export const routeModeRank = (routeTypeName?: string | null): number => {
  const n = (routeTypeName || "").toLowerCase()
  if (n.includes("bus") || n.includes("trolley")) return 0
  if (n.includes("ferry") || n.includes("boat") || n.includes("water")) return 1
  return 2
}

export const laneGapPxForRouteType = (routeTypeName?: string | null): number => {
  const r = routeModeRank(routeTypeName)
  return r === 0 ? 7 : r === 1 ? 8 : 9
}

export const laneWidthPxForRouteType = (routeTypeName?: string | null): number => {
  const r = routeModeRank(routeTypeName)
  return r === 0 ? 3 : r === 1 ? 3.5 : 4
}
