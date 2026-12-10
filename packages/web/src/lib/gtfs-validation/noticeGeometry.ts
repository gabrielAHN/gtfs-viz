// Which notices are about a place, and what a map preview of one draws: a section of a trip, one
// or two stops, a stop against its shape, or shape points. Pure: the notice's code and fields in,
// a description of what to draw and which ids to fetch out. lib/duckdb/DataFetching/
// fetchNoticeGeometry.ts reads the data and client/ValidationReport/NoticeMapPreview.tsx draws it.
//
// The fields are the extension's notice fields (the MobilityData notices' JSON). Codes whose
// problem is no place (a bad URL, a missing column, a pathway's mode) have no preview.

// One stop or point to mark. `lat` and `lon` are set when the notice carries the coordinates;
// otherwise the stop's row in stops.txt gives them.
export type PreviewPoint = {
  id: string
  label: string
  lat?: number
  lon?: number
}

// One end of a trip section: a stop time, found by its stop_sequence, or by its row in
// stop_times.txt when the notice names no sequence.
export type SectionEnd = {
  sequence?: number
  csvRow?: number
  stopId?: string
  name?: string
  time?: string
}

export type NoticeGeometry =
  | {
      kind: "trip-section"
      tripId: string
      from: SectionEnd
      to: SectionEnd
      summary: string
    }
  | {
      kind: "stops"
      points: PreviewPoint[]
      summary: string
    }
  | {
      kind: "stop-shape"
      shapeId: string
      tripId?: string
      // The stops to mark, each with the point where the validator matched it to the shape.
      stops: Array<PreviewPoint & { match?: [number, number] }>
      // True when the notice is about the trip's last stop time (trip_distance_exceeds_shape_distance).
      tripEnd?: boolean
      summary: string
    }
  | {
      kind: "shape-points"
      shapeId?: string
      // The shape_pt_sequence values to mark; empty marks every point of the shape.
      sequences: number[]
      // Points the notice carries itself (point_near_origin on shapes.txt).
      points: PreviewPoint[]
      summary: string
    }

export type PreviewKind = NoticeGeometry["kind"]

// What was imported: a file the user left out of the import still has an empty table.
export type Imported = { stops: boolean; stopTimes: boolean; shapes: boolean }

export type GeometryContext = {
  // The notice was found by rechecking edits: its row numbers refer to the rechecked rows, not to
  // the imported file, so a preview that needs a row looks no row up.
  edited?: boolean
}

type Fields = Record<string, unknown>

const text = (value: unknown): string | undefined => {
  if (typeof value === "string") return value === "" ? undefined : value
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return undefined
}

const num = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isFinite(value) ? value : undefined

const int = (value: unknown): number | undefined => {
  const n = num(value)
  return n !== undefined && Number.isInteger(n) ? n : undefined
}

const pair = (value: unknown): [number, number] | undefined => {
  if (!Array.isArray(value) || value.length !== 2) return undefined
  const [lat, lon] = value
  return num(lat) !== undefined && num(lon) !== undefined
    ? [lat as number, lon as number]
    : undefined
}

// "08:00:00" as "08:00"; a time with seconds keeps them.
const clock = (value: unknown): string | undefined => {
  const t = text(value)
  return t?.endsWith(":00") && t.split(":").length === 3 ? t.slice(0, -3) : t
}

const named = (name: unknown, id: string | undefined) => text(name) ?? id ?? ""

const point = (
  id: string | undefined,
  name: unknown,
  lat: unknown,
  lon: unknown,
): PreviewPoint | null => {
  if (id === undefined) return null
  const label = named(name, id)
  const la = num(lat)
  const lo = num(lon)
  return la !== undefined && lo !== undefined
    ? { id, label, lat: la, lon: lo }
    : lat === undefined && lon === undefined
      ? { id, label }
      : null
}

// The trip section between two stop times of a trip.
const tripSection = (fields: Fields): NoticeGeometry | null => {
  const tripId = text(fields.tripId)
  const s1 = int(fields.stopSequence1)
  const s2 = int(fields.stopSequence2)
  if (!tripId || s1 === undefined || s2 === undefined) return null
  const stopId1 = text(fields.stopId1)
  const stopId2 = text(fields.stopId2)
  const name1 = named(fields.stopName1, stopId1)
  const name2 = named(fields.stopName2, stopId2)
  const t1 = clock(fields.departureTime1)
  const t2 = clock(fields.arrivalTime2)
  const distance = num(fields.distanceKm)
  const speed = num(fields.speedKph)
  const detail =
    distance !== undefined && speed !== undefined
      ? `, ${distance.toFixed(1)} km at ${Math.round(speed)} km/h`
      : ""
  return {
    kind: "trip-section",
    tripId,
    from: { sequence: s1, stopId: stopId1, name: name1, time: t1 },
    to: { sequence: s2, stopId: stopId2, name: name2, time: t2 },
    summary: `${name1}${t1 ? ` (${t1})` : ""} → ${name2}${t2 ? ` (${t2})` : ""}${detail}`,
  }
}

// Two stop times of a trip named by their sequences (decreasing_or_equal_stop_time_distance).
const sequencePair = (fields: Fields): NoticeGeometry | null => {
  const tripId = text(fields.tripId)
  const stopSequence = int(fields.stopSequence)
  const prevStopSequence = int(fields.prevStopSequence)
  if (!tripId || stopSequence === undefined || prevStopSequence === undefined) return null
  const [first, second] =
    prevStopSequence <= stopSequence
      ? [prevStopSequence, stopSequence]
      : [stopSequence, prevStopSequence]
  return {
    kind: "trip-section",
    tripId,
    from: { sequence: first, stopId: first === stopSequence ? text(fields.stopId) : undefined },
    to: { sequence: second, stopId: second === stopSequence ? text(fields.stopId) : undefined },
    summary: `Stop times ${first} and ${second} of trip ${tripId}`,
  }
}

// Two stop times of a trip named by their rows in stop_times.txt.
const rowPair = (
  tripId: string | undefined,
  a: number | undefined,
  b: number | undefined,
  summary: (tripId: string) => string,
  context: GeometryContext,
): NoticeGeometry | null => {
  if (!tripId || a === undefined || b === undefined || context.edited) return null
  return {
    kind: "trip-section",
    tripId,
    from: { csvRow: Math.min(a, b) },
    to: { csvRow: Math.max(a, b) },
    summary: summary(tripId),
  }
}

// One stop time of a trip, by its sequence.
const stopTime = (fields: Fields, what: string): NoticeGeometry | null => {
  const tripId = text(fields.tripId)
  const sequence = int(fields.stopSequence)
  if (!tripId || sequence === undefined) return null
  const stopId = text(fields.stopId) ?? text(fields.stopId1)
  return {
    kind: "trip-section",
    tripId,
    from: { sequence, stopId },
    to: { sequence, stopId },
    summary: `Stop time ${sequence} of trip ${tripId}: ${what}`,
  }
}

// The two stops of a notice that carries both coordinates (stops_too_close and its relatives).
const twoStops = (a: PreviewPoint | null, b: PreviewPoint | null, what: string) =>
  a && b && a.lat !== undefined && b.lat !== undefined
    ? ({
        kind: "stops",
        points: [a, b],
        summary: `${what}: ${a.label} and ${b.label}`,
      } satisfies NoticeGeometry)
    : null

const stopAndShape = (
  fields: Fields,
  what: (stop: string, shape: string) => string,
): NoticeGeometry | null => {
  const stopId = text(fields.stopId)
  const shapeId = text(fields.shapeId)
  if (!stopId || !shapeId) return null
  const match = pair(fields.match)
  return {
    kind: "stop-shape",
    shapeId,
    tripId: text(fields.tripId),
    stops: [{ id: stopId, label: named(fields.stopName, stopId), ...(match ? { match } : {}) }],
    summary: what(named(fields.stopName, stopId), shapeId),
  }
}

const shapePoints = (fields: Fields, what: string): NoticeGeometry | null => {
  const shapeId = text(fields.shapeId)
  const a = int(fields.shapePtSequence)
  const b = int(fields.prevShapePtSequence)
  if (!shapeId || a === undefined || b === undefined) return null
  const sequences = [...new Set([b, a])].sort((x, y) => x - y)
  return {
    kind: "shape-points",
    shapeId,
    sequences,
    points: [],
    summary: `${what} at points ${sequences.join(" and ")} of shape ${shapeId}`,
  }
}

// A point the notice carries: the stop or shape point whose coordinates are near the origin or a pole.
const coordinates = (fields: Fields, what: string): NoticeGeometry | null => {
  const lat = num(fields.latFieldValue)
  const lon = num(fields.lonFieldValue)
  const filename = text(fields.filename)
  const row = int(fields.csvRowNumber)
  if (lat === undefined || lon === undefined || row === undefined) return null
  const entityId = text(fields.entityId)
  if (filename === "shapes.txt") {
    const label = entityId ? `shape ${entityId}, row ${row}` : `shapes.txt row ${row}`
    return {
      kind: "shape-points",
      shapeId: entityId,
      sequences: [],
      points: [{ id: entityId ? `${entityId}@${row}` : `row ${row}`, label, lat, lon }],
      summary: `Shape point ${what} (${lat}, ${lon})`,
    }
  }
  const id = entityId ?? `row ${row}`
  return {
    kind: "stops",
    points: [{ id, label: entityId ? `stop ${entityId}` : `stops.txt row ${row}`, lat, lon }],
    summary: `Stop ${what} (${lat}, ${lon})`,
  }
}

type Builder = (fields: Fields, context: GeometryContext) => NoticeGeometry | null

const closeStops =
  (what: string): Builder =>
  (f) =>
    twoStops(
      point(text(f.stopId1), undefined, f.stopLat1, f.stopLon1),
      point(text(f.stopId2), undefined, f.stopLat2, f.stopLon2),
      what,
    )

const childAndParent =
  (what: string): Builder =>
  (f) =>
    twoStops(
      point(text(f.childStopId), undefined, f.childStopLat, f.childStopLon),
      point(text(f.parentStationId), undefined, f.parentStationLat, f.parentStationLon),
      what,
    )

// code -> how its notice becomes a preview. Decided per code from the extension's 110 fixture
// codes (docs: val-ux2 M/codes.md); a code not in this table has no preview.
const BUILDERS: Readonly<Record<string, Builder>> = {
  fast_travel_between_far_stops: tripSection,
  fast_travel_between_consecutive_stops: tripSection,
  decreasing_or_equal_stop_time_distance: sequencePair,
  stop_time_with_arrival_before_previous_departure_time: (f, c) =>
    rowPair(
      text(f.tripId),
      int(f.csvRowNumber),
      int(f.prevCsvRowNumber),
      (trip) => `Stop times in rows ${f.prevCsvRowNumber} and ${f.csvRowNumber} of trip ${trip}`,
      c,
    ),
  unsorted_stop_times: (f, c) =>
    rowPair(
      text(f.tripId),
      int(f.startCsvRowNumber),
      int(f.endCsvRowNumber),
      (trip) => `Stop times in rows ${f.startCsvRowNumber} to ${f.endCsvRowNumber} of trip ${trip}`,
      c,
    ),
  missing_trip_edge: (f) => stopTime(f, `no ${text(f.specifiedField) ?? "time"}`),
  stop_time_with_only_arrival_or_departure_time: (f) =>
    stopTime(f, `only ${text(f.specifiedField) ?? "one time"}`),
  trip_headsign_matches_intermediate_stop: (f) => stopTime(f, "its stop matches the headsign"),
  stop_time_timepoint_without_times: (f) => stopTime(f, "a timepoint without times"),
  missing_timepoint_value: (f) => stopTime(f, "no timepoint value"),
  stops_match_shape_out_of_order: (f) => {
    const shapeId = text(f.shapeId)
    const id1 = text(f.stopId1)
    const id2 = text(f.stopId2)
    if (!shapeId || !id1 || !id2) return null
    const m1 = pair(f.match1)
    const m2 = pair(f.match2)
    return {
      kind: "stop-shape",
      shapeId,
      tripId: text(f.tripId),
      stops: [
        { id: id1, label: named(f.stopName1, id1), ...(m1 ? { match: m1 } : {}) },
        { id: id2, label: named(f.stopName2, id2), ...(m2 ? { match: m2 } : {}) },
      ],
      summary: `${named(f.stopName1, id1)} and ${named(f.stopName2, id2)} match shape ${shapeId} out of order`,
    }
  },
  stop_too_far_from_shape: (f) =>
    stopAndShape(f, (stop, shape) => {
      const d = num(f.geoDistanceToShape)
      return `${stop} is ${d === undefined ? "too far" : `${Math.round(d)} m`} from shape ${shape}`
    }),
  stop_too_far_from_shape_using_user_distance: (f) =>
    stopAndShape(f, (stop, shape) => {
      const d = num(f.geoDistanceToShape)
      return `${stop} is ${d === undefined ? "too far" : `${Math.round(d)} m`} from shape ${shape}`
    }),
  stop_has_too_many_matches_for_shape: (f) =>
    stopAndShape(
      f,
      (stop, shape) => `${stop} matches shape ${shape} in ${text(f.matchCount) ?? "many"} places`,
    ),
  trip_distance_exceeds_shape_distance: (f) => tripShape(f),
  trip_distance_exceeds_shape_distance_below_threshold: (f) => tripShape(f),
  trip_with_shape_dist_traveled_but_no_shape_distances: (f) => tripShape(f),
  stops_too_close: closeStops("Stops too close"),
  stations_too_close: closeStops("Stations too close"),
  stop_too_close_to_non_parent_station: (f) =>
    twoStops(
      point(text(f.stopId), undefined, f.stopLat, f.stopLon),
      point(text(f.stationId), undefined, f.stationLat, f.stationLon),
      "Stop too close to a station that is not its parent",
    ),
  child_stop_too_far_from_parent_station: childAndParent("Child stop far from its parent station"),
  child_stop_far_from_parent_station: childAndParent("Child stop far from its parent station"),
  decreasing_shape_distance: (f) => shapePoints(f, "Distance decreases"),
  equal_shape_distance_diff_coordinates: (f) =>
    shapePoints(f, "Same distance, different coordinates"),
  equal_shape_distance_diff_coordinates_distance_below_threshold: (f) =>
    shapePoints(f, "Same distance, different coordinates"),
  equal_shape_distance_same_coordinates: (f) => shapePoints(f, "Same distance and coordinates"),
  single_shape_point: (f) => {
    const shapeId = text(f.shapeId)
    return shapeId
      ? {
          kind: "shape-points",
          shapeId,
          sequences: [],
          points: [],
          summary: `Shape ${shapeId} has a single point`,
        }
      : null
  },
  point_near_origin: (f) => coordinates(f, "near the origin"),
  point_near_pole: (f) => coordinates(f, "near a pole"),
}

// A trip against its shape: the trip's stops and the shape, the trip's last stop time marked (the
// notice's maxTripDistanceTraveled is the distance at a stop time, the last one in practice).
function tripShape(f: Fields): NoticeGeometry | null {
  const tripId = text(f.tripId)
  const shapeId = text(f.shapeId)
  if (!tripId || !shapeId) return null
  return {
    kind: "stop-shape",
    shapeId,
    tripId,
    stops: [],
    tripEnd: true,
    summary: `Trip ${tripId} against shape ${shapeId}`,
  }
}

// The codes that have a preview.
export const PREVIEW_CODES: readonly string[] = Object.keys(BUILDERS)

export const noticeGeometry = (
  code: string,
  fields: Fields,
  context: GeometryContext = {},
): NoticeGeometry | null => BUILDERS[code]?.(fields, context) ?? null

// Whether the preview has data to draw: a trip section needs stop_times.txt (or, for a straight
// line between its two stops, both stop ids and stops.txt); the others need the file whose rows
// they mark, unless the notice carries the coordinates.
export const canPreview = (geometry: NoticeGeometry, imported: Imported): boolean => {
  switch (geometry.kind) {
    case "trip-section":
      return (
        imported.stopTimes ||
        (imported.stops &&
          Boolean(geometry.from.stopId) &&
          Boolean(geometry.to.stopId) &&
          geometry.from.stopId !== geometry.to.stopId)
      )
    case "stops":
      return geometry.points.every((p) => p.lat !== undefined) || imported.stops
    case "stop-shape":
      return imported.stops || imported.stopTimes || geometry.stops.some((s) => s.match)
    case "shape-points":
      return geometry.points.length > 0 || imported.shapes
  }
}

// The ids a preview marks, for the container's data-highlight-from and -to: the two ends of a
// section, the two stops or points, or the one there is twice.
export const highlightEnds = (ids: readonly string[]): { from: string; to: string } | null =>
  ids.length === 0 ? null : { from: ids[0], to: ids[ids.length - 1] }
