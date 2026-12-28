export const METERS_PER_DEGREE = 111320

/** Meters travelled along the path at each vertex. */
export const metersAlong = (
  lons: ArrayLike<number>,
  lats: ArrayLike<number>,
  n: number,
): Float64Array => {
  const at = new Float64Array(n)
  for (let i = 1; i < n; i++) {
    const dy = (lats[i] - lats[i - 1]) * METERS_PER_DEGREE
    const dx = (lons[i] - lons[i - 1]) * METERS_PER_DEGREE * Math.cos((lats[i] * Math.PI) / 180)
    const step = Math.hypot(dx, dy)
    at[i] = at[i - 1] + (Number.isFinite(step) ? step : 0)
  }
  return at
}

// Mean of `values` within `half` meters each way. Past the ends, the end values carry on.
const boxAlong = (at: Float64Array, values: Float64Array, half: number): Float64Array => {
  const n = values.length
  const total = at[n - 1]
  const sum = new Float64Array(n)
  for (let i = 1; i < n; i++) {
    sum[i] = sum[i - 1] + ((values[i] + values[i - 1]) / 2) * (at[i] - at[i - 1])
  }
  const sumTo = (x: number, seg: number): number => {
    if (x <= 0) return x * values[0]
    if (x >= total) return sum[n - 1] + (x - total) * values[n - 1]
    const length = at[seg + 1] - at[seg]
    const t = length > 0 ? (x - at[seg]) / length : 0
    return sum[seg] + length * t * (values[seg] + (t * (values[seg + 1] - values[seg])) / 2)
  }
  const out = new Float64Array(n)
  let from = 0
  let to = 0
  for (let i = 0; i < n; i++) {
    while (from < n - 2 && at[from + 1] <= at[i] - half) from++
    while (to < n - 2 && at[to + 1] <= at[i] + half) to++
    out[i] = (sumTo(at[i] + half, to) - sumTo(at[i] - half, from)) / (2 * half)
  }
  return out
}

/**
 * Averages `values` along the path. Nearby vertices count most, fading to nothing at `reach`
 * meters.
 * Vertices with a higher weight count for more; weights must be above zero.
 */
export const smoothAlong = (
  at: Float64Array,
  values: Float64Array,
  reach: number,
  weights?: Float64Array,
): Float64Array => {
  const average = (of: Float64Array) => boxAlong(at, boxAlong(at, of, reach / 2), reach / 2)
  if (!weights) return average(values)
  const total = average(weights)
  return average(values.map((value, i) => value * weights[i])).map((sum, i) => sum / total[i])
}

/** Lowers `values` where they change by more than `slope` for each meter along the path. */
export const limitSlope = (at: Float64Array, values: Float64Array, slope: number): Float64Array => {
  const out = Float64Array.from(values)
  for (let i = 1; i < out.length; i++)
    out[i] = Math.min(out[i], out[i - 1] + slope * (at[i] - at[i - 1]))
  for (let i = out.length - 2; i >= 0; i--)
    out[i] = Math.min(out[i], out[i + 1] + slope * (at[i + 1] - at[i]))
  return out
}

// A line is done in pieces of this many vertices, as the worst one takes the square of its length.
const THINNED_AT_ONCE = 512

/**
 * The vertices that a line needs. On the way between two of them, the ones left out are less than 1
 * off to the side (`x`, `y`), and in each of `values`.
 */
export const neededVertices = (
  x: Float64Array,
  y: Float64Array,
  values: Float64Array[],
): number[] => {
  const n = x.length
  // The vertex that is farthest off if all between a and b are left out. Below 0 if none is needed.
  const farthestBetween = (a: number, b: number): number => {
    const legX = x[b] - x[a]
    const legY = y[b] - y[a]
    const square = legX * legX + legY * legY
    let farthest = 1
    let at = -1
    for (let i = a + 1; i < b; i++) {
      const dx = x[i] - x[a]
      const dy = y[i] - y[a]
      let t = square > 0 ? (dx * legX + dy * legY) / square : 0
      t = t < 0 ? 0 : t > 1 ? 1 : t
      const offX = dx - legX * t
      const offY = dy - legY * t
      let off = offX * offX + offY * offY
      for (let k = 0; k < values.length; k++) {
        const value = values[k]
        const offValue = value[i] - value[a] - (value[b] - value[a]) * t
        if (offValue * offValue > off) off = offValue * offValue
      }
      // Also where it is not a number: what cannot be told is kept.
      if (!(off <= farthest)) {
        farthest = off
        at = i
      }
    }
    return at
  }
  const keep = new Uint8Array(n)
  const open: number[] = []
  for (let from = 0; from < n - 1; from += THINNED_AT_ONCE) {
    const to = Math.min(from + THINNED_AT_ONCE, n - 1)
    keep[from] = keep[to] = 1
    open.push(from, to)
  }
  while (open.length > 0) {
    const b = open.pop()!
    const a = open.pop()!
    const at = farthestBetween(a, b)
    if (at < 0) continue
    keep[at] = 1
    open.push(a, at, at, b)
  }
  // The end of a piece that the line does not need would be a short leg next to a corner. Every second
  // one first, so that each is between two others that are still there.
  for (let step = THINNED_AT_ONCE; step < n - 1; step *= 2) {
    for (let i = step; i < n - 1; i += 2 * step) {
      let a = i - 1
      while (!keep[a]) a--
      let b = i + 1
      while (!keep[b]) b++
      if (farthestBetween(a, b) < 0) keep[i] = 0
    }
  }
  const needed: number[] = []
  for (let i = 0; i < n; i++) if (keep[i]) needed.push(i)
  return needed
}
