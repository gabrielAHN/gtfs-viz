// The data behind a Validation notice's map preview (lib/gtfs-validation/noticeGeometry.ts says what
// to draw; this reads it): a trip's stop times, stops, a shape's points. The *View tables merge the
// edits, as the other views do.
//
// A file the user left out of the import still has an empty table, so what was imported is read as a
// row (`SELECT ... LIMIT 1`), never as the table's existence. Queries run on the app's connection
// with `conn.query`.
import { escapeSql } from "../QueryHelper"
import { fetchServiceTripStopTimesData } from "./fetchRouteData"
import type { Imported, NoticeGeometry, PreviewPoint } from "@/lib/gtfs-validation/noticeGeometry"
import type { TripStopTime } from "@/lib/tripUtils"

const rowsOf = async (conn: any, query: string): Promise<Array<Record<string, any>>> => {
  try {
    return (await conn.query(query)).toArray().map((row: any) => row.toJSON())
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/Catalog Error|does not exist/i.test(message)) return []
    throw error
  }
}

const hasRows = async (conn: any, table: string): Promise<boolean> =>
  (await rowsOf(conn, `SELECT 1 AS x FROM ${table} LIMIT 1`)).length > 0

export const fetchPreviewAvailability = async (conn: any): Promise<Imported> => {
  const [stops, stopTimes, shapes] = await Promise.all([
    hasRows(conn, "StopsView"),
    hasRows(conn, "StopTimesView"),
    hasRows(conn, "shapes"),
  ])
  return { stops, stopTimes, shapes }
}

const quote = (id: string) => `'${escapeSql(id)}'`
const list = (ids: readonly string[]) => ids.map(quote).join(", ")
const number = (value: unknown): number | null => {
  const n = Number(value)
  return value === null || value === undefined || value === "" || !Number.isFinite(n) ? null : n
}

// A point to draw: `role` says how.
export type MapPoint = {
  id: string
  label: string
  lat: number
  lon: number
  role: "highlight" | "context"
}

export type ResolvedPreview =
  | {
      kind: "trip-section"
      // The trip's stop times in order, and the indexes of the section's ends in them.
      stops: TripStopTime[]
      fromIdx: number
      toIdx: number
      fromId: string
      toId: string
      // Why the whole trip is not drawn, when it is not.
      note?: string
    }
  | {
      kind: "points"
      points: MapPoint[]
      // The shape as [lon, lat] pairs, when drawn.
      shape: Array<[number, number]> | null
      // The point on the shape each highlighted stop was matched to.
      matches: Array<{ lat: number; lon: number; forId: string }>
      // The ids to mark, in notice order.
      highlightIds: string[]
      notes: string[]
    }
  | { kind: "empty"; reason: string }

type Ends = Extract<NoticeGeometry, { kind: "trip-section" }>

// The stop_sequence of each stop time named by its row in stop_times.txt (the rows of the import).
const sequencesOfRows = async (
  conn: any,
  tripId: string,
  rows: readonly number[],
): Promise<Map<number, { sequence: number; stopId: string }>> => {
  const found = new Map<number, { sequence: number; stopId: string }>()
  // The import numbers the file's rows in row_id (the first data row is 1): the file's row N, with its
  // header as row 1, is row_id N - 1. A failed read reports the section as not found.
  const result = await rowsOf(
    conn,
    `SELECT row_id + 1 AS row, stop_sequence, stop_id FROM stop_times
     WHERE trip_id = ${quote(tripId)} AND row_id IN (${rows.map((row) => row - 1).join(", ")})`,
  ).catch(() => [])
  for (const row of result) {
    const sequence = number(row.stop_sequence)
    if (sequence !== null)
      found.set(Number(row.row), { sequence, stopId: String(row.stop_id ?? "") })
  }
  return found
}

const stopCoordinates = async (conn: any, ids: readonly string[]) => {
  const found = new Map<string, { name: string; lat: number; lon: number }>()
  if (ids.length === 0) return found
  const rows = await rowsOf(
    conn,
    `SELECT stop_id, stop_name, stop_lat, stop_lon FROM StopsView WHERE stop_id IN (${list(ids)})`,
  )
  for (const row of rows) {
    const lat = number(row.stop_lat)
    const lon = number(row.stop_lon)
    if (lat !== null && lon !== null)
      found.set(String(row.stop_id), { name: String(row.stop_name ?? ""), lat, lon })
  }
  return found
}

const fetchShape = async (conn: any, shapeId: string) =>
  (
    await rowsOf(
      conn,
      `SELECT shape_pt_sequence, shape_pt_lat, shape_pt_lon FROM shapes
       WHERE shape_id = ${quote(shapeId)} ORDER BY shape_pt_sequence`,
    )
  )
    .map((row) => ({
      sequence: number(row.shape_pt_sequence),
      lat: number(row.shape_pt_lat),
      lon: number(row.shape_pt_lon),
    }))
    .filter((p): p is { sequence: number | null; lat: number; lon: number } => {
      return p.lat !== null && p.lon !== null
    })

const fetchTripSection = async (
  conn: any,
  geometry: Ends,
  imported: Imported,
): Promise<ResolvedPreview> => {
  const { tripId } = geometry
  let note: string | undefined
  let stops: TripStopTime[] = []
  if (imported.stopTimes) {
    stops = (await fetchServiceTripStopTimesData(conn, tripId)) as TripStopTime[]
    if (stops.length === 0) note = `Trip path not shown: trip ${tripId} has no stop times`
  } else {
    note = "Trip path not shown: stop_times.txt was not imported"
  }

  // The sequences of the two ends.
  let { sequence: fromSequence, stopId: fromStop } = geometry.from
  let { sequence: toSequence, stopId: toStop } = geometry.to
  const rows = [geometry.from.csvRow, geometry.to.csvRow].filter(
    (row): row is number => row !== undefined,
  )
  if (stops.length > 0 && rows.length > 0) {
    const found = await sequencesOfRows(conn, tripId, rows)
    const from = geometry.from.csvRow === undefined ? undefined : found.get(geometry.from.csvRow)
    const to = geometry.to.csvRow === undefined ? undefined : found.get(geometry.to.csvRow)
    if (from) [fromSequence, fromStop] = [from.sequence, from.stopId]
    if (to) [toSequence, toStop] = [to.sequence, to.stopId]
  }

  // The stop time of an end: the one with its sequence and stop (two stop times of a trip can share a
  // sequence, as stoptimes with a tie do), else its sequence, else its stop.
  const indexOf = (sequence: number | undefined, stopId: string | undefined) => {
    const same = (s: TripStopTime) => number(s.stop_sequence) === sequence
    if (sequence !== undefined && stopId) {
      const exact = stops.findIndex((s) => same(s) && s.stop_id === stopId)
      if (exact >= 0) return exact
    }
    const bySequence = sequence === undefined ? -1 : stops.findIndex(same)
    if (bySequence >= 0) return bySequence
    return stopId ? stops.findIndex((s) => s.stop_id === stopId) : -1
  }
  const fromIdx = indexOf(fromSequence, fromStop)
  const toIdx = indexOf(toSequence, toStop)
  if (stops.length > 0 && fromIdx >= 0 && toIdx >= 0) {
    const [a, b] = fromIdx <= toIdx ? [fromIdx, toIdx] : [toIdx, fromIdx]
    return {
      kind: "trip-section",
      stops,
      fromIdx: a,
      toIdx: b,
      fromId: String(stops[a].stop_id ?? ""),
      toId: String(stops[b].stop_id ?? ""),
    }
  }

  // No trip path: the two stops of the notice, joined by a straight line.
  if (!note) note = `Trip path not shown: trip ${tripId} has no stop time at this section`
  const fromId = geometry.from.stopId
  const toId = geometry.to.stopId
  if (!imported.stops || !fromId || !toId || fromId === toId) return { kind: "empty", reason: note }
  const coordinates = await stopCoordinates(conn, [fromId, toId])
  const a = coordinates.get(fromId)
  const b = coordinates.get(toId)
  if (!a || !b)
    return { kind: "empty", reason: `${note}; a stop of the notice is not in stops.txt` }
  const line = (id: string, c: { name: string; lat: number; lon: number }, time?: string) =>
    ({
      trip_id: tripId,
      stop_id: id,
      stop_name: c.name || id,
      stop_lat: c.lat,
      stop_lon: c.lon,
      arrival_time: time,
      departure_time: time,
    }) as TripStopTime
  return {
    kind: "trip-section",
    stops: [line(fromId, a, geometry.from.time), line(toId, b, geometry.to.time)],
    fromIdx: 0,
    toIdx: 1,
    fromId,
    toId,
    note,
  }
}

const fetchStopShape = async (
  conn: any,
  geometry: Extract<NoticeGeometry, { kind: "stop-shape" }>,
  imported: Imported,
): Promise<ResolvedPreview> => {
  const notes: string[] = []
  const points: MapPoint[] = []
  const highlightIds: string[] = []
  const matches: Array<{ lat: number; lon: number; forId: string }> = []

  if (geometry.tripEnd && geometry.tripId) {
    if (!imported.stopTimes) {
      notes.push("Trip stops not shown: stop_times.txt was not imported")
    } else {
      const stops = (await fetchServiceTripStopTimesData(conn, geometry.tripId)) as TripStopTime[]
      const located = stops
        .map((stop, index) => ({
          stop,
          index,
          lat: number(stop.stop_lat),
          lon: number(stop.stop_lon),
        }))
        .filter((s) => s.lat !== null && s.lon !== null)
      if (located.length === 0) notes.push(`Trip ${geometry.tripId} has no stop with a location`)
      located.forEach((s, at) => {
        const id = String(s.stop.stop_id ?? "")
        const last = at === located.length - 1
        points.push({
          id,
          label: s.stop.stop_name || id,
          lat: s.lat as number,
          lon: s.lon as number,
          role: last ? "highlight" : "context",
        })
        if (last) highlightIds.push(id)
      })
    }
  } else {
    const coordinates = imported.stops
      ? await stopCoordinates(
          conn,
          geometry.stops.map((s) => s.id),
        )
      : new Map()
    if (!imported.stops) notes.push("Stop not shown: stops.txt was not imported")
    for (const stop of geometry.stops) {
      const c = coordinates.get(stop.id)
      if (c) {
        points.push({ id: stop.id, label: stop.label, lat: c.lat, lon: c.lon, role: "highlight" })
        highlightIds.push(stop.id)
      } else if (imported.stops) {
        notes.push(`Stop ${stop.id} is not in stops.txt`)
      }
      if (stop.match) {
        matches.push({ lat: stop.match[0], lon: stop.match[1], forId: stop.id })
        if (!c) highlightIds.push(stop.id)
      }
    }
  }

  let shape: Array<[number, number]> | null = null
  if (!imported.shapes) {
    notes.push("Shape not shown: shapes.txt was not imported")
  } else {
    const found = await fetchShape(conn, geometry.shapeId)
    if (found.length === 0) notes.push(`Shape ${geometry.shapeId} has no points in shapes.txt`)
    else shape = found.map((p): [number, number] => [p.lon, p.lat])
  }
  if (points.length === 0 && matches.length === 0 && !shape)
    return { kind: "empty", reason: notes.join("; ") || "Nothing to draw" }
  return { kind: "points", points, shape, matches, highlightIds, notes }
}

const fetchShapePoints = async (
  conn: any,
  geometry: Extract<NoticeGeometry, { kind: "shape-points" }>,
  imported: Imported,
): Promise<ResolvedPreview> => {
  const notes: string[] = []
  const points: MapPoint[] = []
  const highlightIds: string[] = []
  let shape: Array<[number, number]> | null = null

  for (const p of geometry.points) {
    if (p.lat === undefined || p.lon === undefined) continue
    points.push({ id: p.id, label: p.label, lat: p.lat, lon: p.lon, role: "highlight" })
    highlightIds.push(p.id)
  }
  if (geometry.shapeId && imported.shapes) {
    const found = await fetchShape(conn, geometry.shapeId)
    if (found.length === 0) notes.push(`Shape ${geometry.shapeId} has no points in shapes.txt`)
    else {
      shape = found.map((p): [number, number] => [p.lon, p.lat])
      const marked = new Set(geometry.sequences)
      for (const p of found) {
        const isMarked =
          geometry.sequences.length === 0 || (p.sequence !== null && marked.has(p.sequence))
        if (!isMarked) continue
        const id = `${geometry.shapeId}#${p.sequence}`
        points.push({ id, label: `point ${p.sequence}`, lat: p.lat, lon: p.lon, role: "highlight" })
        highlightIds.push(id)
      }
      if (highlightIds.length === 0)
        notes.push("The shape's points named by the notice were not found")
    }
  } else if (geometry.shapeId) {
    notes.push("Shape not shown: shapes.txt was not imported")
  }
  if (points.length === 0 && !shape)
    return { kind: "empty", reason: notes.join("; ") || "Nothing to draw" }
  return { kind: "points", points, shape, matches: [], highlightIds, notes }
}

export const fetchNoticeGeometry = async (
  conn: any,
  geometry: NoticeGeometry,
  imported: Imported,
): Promise<ResolvedPreview> => {
  switch (geometry.kind) {
    case "trip-section":
      return fetchTripSection(conn, geometry, imported)
    case "stop-shape":
      return fetchStopShape(conn, geometry, imported)
    case "shape-points":
      return fetchShapePoints(conn, geometry, imported)
    case "stops": {
      const points: MapPoint[] = geometry.points
        .filter((p: PreviewPoint) => p.lat !== undefined && p.lon !== undefined)
        .map((p) => ({ id: p.id, label: p.label, lat: p.lat!, lon: p.lon!, role: "highlight" }))
      return points.length === 0
        ? { kind: "empty", reason: "The notice carries no coordinates" }
        : {
            kind: "points",
            points,
            shape: null,
            matches: [],
            highlightIds: points.map((p) => p.id),
            notes: [],
          }
    }
  }
}
