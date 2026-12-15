// Which trip view shows a notice best, and what in it shows the data at fault (val-ux2 routing,
// groups B, C and D):
//   B stop times  the trip's Timetable, the stop-time rows the notice names (both rows of a pair);
//   C shape       the trip's Map, the stop(s) and shape point(s) the notice names, drawn as on the
//                 Validation page's map preview (noticeGeometry.ts);
//   D trip fields the trip's Timetable, the trip summary field the notice names (Headsign, Route,
//                 Service, ...), and for trip_headsign_matches_intermediate_stop the stop row too.
// Pure: links.ts chooses the landing's `view` from `tripNoticeView`, and the trips view marks what
// `tripNoticeMarks` says. A row the notice names only by its row in stop_times.txt is found by the
// trips view (row_id); a notice found by rechecking edits has no such row (its numbers are the
// rechecked rows'), so nothing is marked for it rather than another row.
import { noticeFields, noticeFilename, type EntityRef } from "./entities"
import { noticeGeometry, type NoticeGeometry } from "./noticeGeometry"
import type { NoticeFocus } from "./noticeFocus"
import type { NoticeRow } from "./report"

export type TripNoticeView = "timetable" | "map"
export type TripNoticeGroup = "B" | "C" | "D"

// Group B: the codes about stop times (their rows are marked in the Timetable).
export const STOP_TIME_CODES: ReadonlySet<string> = new Set([
  "stop_time_with_arrival_before_previous_departure_time",
  "stop_time_with_only_arrival_or_departure_time",
  "too_many_consecutive_stop_times_with_same_time",
  "forbidden_arrival_or_departure_time",
  "forbidden_continuous_pickup_drop_off",
  "missing_pickup_or_drop_off_window",
  "missing_trip_edge",
  "decreasing_or_equal_stop_time_distance",
  "unsorted_stop_times",
  "fast_travel_between_consecutive_stops",
  "fast_travel_between_far_stops",
])

// Group C: the codes about a trip against its shape, or a shape opened through a trip (Map).
export const SHAPE_CODES: ReadonlySet<string> = new Set([
  "stop_too_far_from_shape",
  "stop_too_far_from_shape_using_user_distance",
  "stops_match_shape_out_of_order",
  "stop_has_too_many_matches_for_shape",
  "trip_distance_exceeds_shape_distance",
  "trip_distance_exceeds_shape_distance_below_threshold",
  "trip_with_shape_dist_traveled_but_no_shape_distances",
  "equal_shape_distance_diff_coordinates",
  "equal_shape_distance_diff_coordinates_distance_below_threshold",
  "equal_shape_distance_same_coordinates",
  "single_shape_point",
  "decreasing_shape_distance",
  "point_near_origin",
  "point_near_pole",
])

// Group D: the codes about a trip's own fields (its summary, in the Timetable tab).
export const TRIP_FIELD_CODES: ReadonlySet<string> = new Set([
  "missing_bike_allowance",
  "trip_headsign_matches_intermediate_stop",
  "unusable_trip",
  "unused_trip",
])

// Group B codes whose subject is a stop: the fault is the stop_times.txt row the notice names
// (stopTimeCsvRowNumber), a stop time at a station or entrance. The link opens that row's trip
// (links.ts looks the row up) and the trips view marks the row; the subject stays the stop.
export const STOP_ROW_CODES: ReadonlySet<string> = new Set(["location_with_unexpected_stop_time"])

// The group of a notice, from its code and (for row-level notices) its file; null for the codes
// whose landing these groups do not change (stops, stations, pathways, routes, services, two trips).
export const tripNoticeGroup = (code: string, filename?: string | null): TripNoticeGroup | null => {
  if (SHAPE_CODES.has(code)) {
    // point_near_origin / point_near_pole are about a shape only on shapes.txt.
    if ((code === "point_near_origin" || code === "point_near_pole") && filename !== "shapes.txt")
      return null
    return "C"
  }
  if (STOP_TIME_CODES.has(code) || STOP_ROW_CODES.has(code)) return "B"
  if (TRIP_FIELD_CODES.has(code)) return "D"
  if (filename === "stop_times.txt") return "B"
  if (filename === "trips.txt") return "D"
  return null
}

// The trips view's tab for a notice: Map for group C, Timetable for B and D, null for the others.
export const tripNoticeView = (code: string, filename?: string | null): TripNoticeView | null => {
  const group = tripNoticeGroup(code, filename)
  return group === "C" ? "map" : group ? "timetable" : null
}

// The codes whose link opens the trip's Map (group C): links.ts reads the code alone, so the two
// codes that may be about a stop instead count only when their subject is a shape or trip.
export const MAP_VIEW_CODES: ReadonlySet<string> = SHAPE_CODES

// One stop time to mark: by its stop_sequence, else by its row in stop_times.txt.
export type StopTimeMark = { sequence?: number; csvRow?: number; stopId?: string }

// The trip summary's fields: GTFS columns of trips.txt, and `stop_times` (the trip's stop count).
export type TripField =
  | "trip_id"
  | "trip_headsign"
  | "trip_short_name"
  | "route_id"
  | "service_id"
  | "shape_id"
  | "block_id"
  | "direction_id"
  | "bikes_allowed"
  | "wheelchair_accessible"
  | "stop_times"

export const TRIP_FIELD_LABELS: Readonly<Record<TripField, string>> = {
  trip_id: "Trip ID",
  trip_headsign: "Headsign",
  trip_short_name: "Short Name",
  route_id: "Route",
  service_id: "Service",
  shape_id: "Shape",
  block_id: "Block",
  direction_id: "Direction",
  bikes_allowed: "Bikes Allowed",
  wheelchair_accessible: "Wheelchair Accessible",
  stop_times: "Stops",
}

const isTripField = (name: unknown): name is TripField =>
  typeof name === "string" && name !== "stop_times" && name in TRIP_FIELD_LABELS

export type TripNoticeMarks = {
  code: string
  severity: string
  group: TripNoticeGroup
  view: TripNoticeView
  // The stop-time rows to mark in the Timetable.
  stopTimes: StopTimeMark[]
  // too_many_consecutive_stop_times_with_same_time: the rows at this time are marked.
  sameTime?: string
  // The trip summary fields to mark.
  fields: TripField[]
  // Group C: what the Map draws and marks (the Validation page's map preview of the notice).
  geometry: NoticeGeometry | null
}

type Fields = Record<string, unknown>

const int = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) ? value : undefined

const text = (value: unknown): string | undefined => {
  if (typeof value === "string") return value === "" ? undefined : value
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return undefined
}

// A stop_sequence as the row key holds it (text): an integer, else nothing.
const sequenceOf = (value: unknown): number | undefined => {
  if (typeof value === "number") return int(value)
  if (typeof value !== "string" || !/^\s*\d+\s*$/.test(value)) return undefined
  return Number(value)
}

// A row of stop_times.txt the notice names; none for a notice found by rechecking edits.
const byRow = (row: unknown, edited: boolean, stopId?: string): StopTimeMark[] => {
  const csvRow = int(row)
  return csvRow === undefined || edited ? [] : [{ csvRow, ...(stopId ? { stopId } : {}) }]
}

const bySequence = (value: unknown, stopId?: unknown): StopTimeMark[] => {
  const sequence = int(value)
  const id = text(stopId)
  return sequence === undefined ? [] : [{ sequence, ...(id ? { stopId: id } : {}) }]
}

// The stop time of a row-level notice on stop_times.txt: its row key (read from the row itself), else
// its row number.
const rowLevelStopTime = (row: NoticeRow, fields: Fields, edited: boolean): StopTimeMark[] => {
  const sequence = sequenceOf(row.rowKey?.stop_sequence)
  if (sequence !== undefined) {
    const stopId = text(row.rowKey?.stop_id)
    return [{ sequence, ...(stopId ? { stopId } : {}) }]
  }
  // duplicate_key names its row by the composite key "trip_id,stop_sequence" only.
  if (fields.fieldName1 === "trip_id,stop_sequence" && typeof fields.fieldValue1 === "string") {
    const cut = fields.fieldValue1.lastIndexOf(",")
    const keyed = sequenceOf(fields.fieldValue1.slice(cut + 1))
    if (cut >= 0 && keyed !== undefined) return [{ sequence: keyed }]
  }
  return byRow(row.csvRowNumber ?? fields.csvRowNumber, edited)
}

const unique = (marks: StopTimeMark[]): StopTimeMark[] => {
  const seen = new Set<string>()
  return marks.filter((mark) => {
    const key = `${mark.sequence ?? ""}|${mark.csvRow ?? ""}`
    if (seen.has(key)) return false
    seen.add(key)
    return true
  })
}

// Group B: the stop times each code names.
const stopTimeMarks = (
  row: NoticeRow,
  fields: Fields,
  edited: boolean,
): Pick<TripNoticeMarks, "stopTimes" | "sameTime"> => {
  switch (row.code) {
    case "stop_time_with_arrival_before_previous_departure_time":
      return {
        stopTimes: [
          ...byRow(fields.prevCsvRowNumber, edited),
          ...byRow(fields.csvRowNumber, edited),
        ],
      }
    case "unsorted_stop_times":
      return {
        stopTimes: [
          ...byRow(fields.startCsvRowNumber, edited),
          ...byRow(fields.endCsvRowNumber, edited),
        ],
      }
    case "stop_time_with_only_arrival_or_departure_time":
    case "missing_trip_edge":
      return { stopTimes: bySequence(fields.stopSequence) }
    case "decreasing_or_equal_stop_time_distance":
      return {
        stopTimes: [
          ...bySequence(fields.prevStopSequence),
          ...bySequence(fields.stopSequence, fields.stopId),
        ],
      }
    case "fast_travel_between_consecutive_stops":
    case "fast_travel_between_far_stops":
      return {
        stopTimes: [
          ...bySequence(fields.stopSequence1, fields.stopId1),
          ...bySequence(fields.stopSequence2, fields.stopId2),
        ],
      }
    case "too_many_consecutive_stop_times_with_same_time": {
      const time = text(fields.time)
      return { stopTimes: [], ...(time ? { sameTime: time } : {}) }
    }
    case "forbidden_continuous_pickup_drop_off":
      return { stopTimes: byRow(fields.stopTimeCsvRowNumber, edited) }
    case "location_with_unexpected_stop_time":
      return { stopTimes: byRow(fields.stopTimeCsvRowNumber, edited, text(fields.stopId)) }
    default:
      // forbidden_arrival_or_departure_time, missing_pickup_or_drop_off_window and every row-level
      // notice on stop_times.txt: the notice's own row.
      return { stopTimes: rowLevelStopTime(row, fields, edited) }
  }
}

// Group D: the trip fields each code names.
const tripFieldMarks = (
  row: NoticeRow,
  fields: Fields,
): Pick<TripNoticeMarks, "stopTimes" | "fields"> => {
  switch (row.code) {
    case "missing_bike_allowance":
      return { fields: ["bikes_allowed"], stopTimes: [] }
    case "trip_headsign_matches_intermediate_stop":
      return {
        fields: ["trip_headsign"],
        stopTimes: bySequence(fields.stopSequence, fields.stopId1),
      }
    case "unusable_trip":
    case "unused_trip":
      return { fields: ["stop_times"], stopTimes: [] }
    default: {
      // A row-level notice on trips.txt: the field it names (a foreign key: the child field).
      const name = fields.childFilename === "trips.txt" ? fields.childFieldName : fields.fieldName
      return { fields: isTripField(name) ? [name] : [], stopTimes: [] }
    }
  }
}

// Group C: the shape notice's preview, and the stop-time rows it names (when the Timetable is opened).
const shapeStopTimes = (fields: Fields, edited: boolean): StopTimeMark[] => [
  ...byRow(fields.stopTimeCsvRowNumber, edited, text(fields.stopId)),
  ...byRow(fields.stopTimeCsvRowNumber1, edited, text(fields.stopId1)),
  ...byRow(fields.stopTimeCsvRowNumber2, edited, text(fields.stopId2)),
]

// What the trips view marks for a notice, or null when the notice is not in groups B-D.
export const tripNoticeMarks = (row: NoticeRow): TripNoticeMarks | null => {
  const filename = noticeFilename(row)
  const group = tripNoticeGroup(row.code, filename)
  if (!group) return null
  const fields = noticeFields(row)
  const edited = row.origin === "edit"
  const base = { code: row.code, severity: row.severity, group }
  if (group === "C") {
    return {
      ...base,
      view: "map",
      stopTimes: shapeStopTimes(fields, edited),
      fields: [],
      geometry: noticeGeometry(row.code, fields, { edited }),
    }
  }
  if (group === "B") {
    const { stopTimes, sameTime } = stopTimeMarks(row, fields, edited)
    return {
      ...base,
      view: "timetable",
      stopTimes: unique(stopTimes),
      ...(sameTime ? { sameTime } : {}),
      fields: [],
      geometry: null,
    }
  }
  const { stopTimes, fields: marked } = tripFieldMarks(row, fields)
  return {
    ...base,
    view: "timetable",
    stopTimes: unique(stopTimes),
    fields: marked,
    geometry: null,
  }
}

// Whether a focus (the notice an Open link came from) is about the selected trip: the trip itself,
// the shape it uses (a shape notice opens a trip that uses the shape), or, for STOP_ROW_CODES, the
// stop of one of its stop times (the trips view marks the row only when it is this trip's).
export const focusNamesTrip = (
  focus: NoticeFocus | null,
  tripId: string | null | undefined,
  shapeId: string | null | undefined,
): focus is NoticeFocus & { subject: EntityRef } =>
  !!focus &&
  !!tripId &&
  ((focus.subject.kind === "trip" && focus.subject.id === tripId) ||
    (focus.subject.kind === "shape" && !!shapeId && focus.subject.id === shapeId) ||
    (focus.subject.kind === "stop" && STOP_ROW_CODES.has(focus.code)))

// The stop_times.txt rows a focus on a stop names (STOP_ROW_CODES), among the stop's notices: the
// rows whose trip may be the selected one. None for a notice found by rechecking edits.
export const focusedStopTimeRows = (
  focus: NoticeFocus | null,
  notices: readonly NoticeRow[],
): number[] => {
  if (!focus || focus.subject.kind !== "stop" || !STOP_ROW_CODES.has(focus.code)) return []
  const rows = new Set<number>()
  for (const notice of notices) {
    if (notice.code !== focus.code) continue
    for (const mark of tripNoticeMarks(notice)?.stopTimes ?? [])
      if (mark.csvRow !== undefined) rows.add(mark.csvRow)
  }
  return [...rows].sort((a, b) => a - b)
}

// The marks of the focused notice's code among a subject's notices (all of its notices of that code:
// the link names the code and the subject, and each of them is data at fault).
export const focusedTripMarks = (
  focus: NoticeFocus | null,
  notices: readonly NoticeRow[],
): TripNoticeMarks[] => {
  if (!focus) return []
  const marks: TripNoticeMarks[] = []
  for (const notice of notices) {
    if (notice.code !== focus.code) continue
    const mark = tripNoticeMarks(notice)
    if (mark) marks.push(mark)
  }
  return marks
}

// "Warning: Fast travel between far stops": the accessible name of a mark's icon.
export const SEVERITY_WORDS: Readonly<Record<string, string>> = {
  ERROR: "Error",
  WARNING: "Warning",
  INFO: "Info",
}

export const markLabel = (severity: string, title: string): string =>
  `${SEVERITY_WORDS[severity] ?? "Info"}: ${title}`
