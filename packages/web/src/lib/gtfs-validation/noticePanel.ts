// What the Validation page's notice panel shows for one notice (the row selected in a code's
// table): the warning (severity, title, one-line description, the notice's fields) and the feed rows
// the notice is about, with the fields at fault marked. Pure: `noticePanelPlan` says which rows of
// which file to read and what to mark; lib/duckdb/DataFetching/fetchValidationPanel.ts reads them
// (from the import's tables, whose row_id is the file's row number minus one) and the `*Table`
// functions here turn what was read into the tables the panel draws. The per-code knowledge is the
// routing work of val-ux2 (entities.ts, fieldMarks.ts, tripNoticeMarks.ts, noticeGeometry.ts):
//   calendar    the service's calendar.txt row and calendar_dates.txt rows (and the calendar strip)
//   stop-times  the trip's stop times at fault, with one row before and after
//   shape       the shape's points at fault (or the stop and its stop time), with the map
//   trip        the trips.txt row, or both trips of a two-trip notice side by side
//   route       the routes.txt row, every column of it
//   stop / pathway / row   that file's row (header = row 1), the named field marked
//   none        no rows: one line on what the notice is about (the file, the column)
import { calendarMarks, routeMarks } from "./fieldMarks"
import { fieldLabel } from "./fieldLabels"
import {
  codeTitle,
  FILE_ENTITIES,
  NOTICE_SUBJECTS,
  noticeFields,
  noticeFilename,
  noticeSubjects,
  type EntityRef,
} from "./entities"
import { noticeDescription } from "./noticeDescriptions"
import { noticeGeometry, type NoticeGeometry } from "./noticeGeometry"
import type { NoticeRow } from "./report"
import { SHAPE_CODES, STOP_TIME_CODES, TRIP_FIELD_CODES, tripNoticeMarks } from "./tripNoticeMarks"
import { exceptionDateKey, gtfsDigits } from "@/lib/serviceCalendar"

export type PanelGroup =
  | "calendar"
  | "stop-times"
  | "shape"
  | "trip"
  | "route"
  | "stop"
  | "pathway"
  | "row"
  | "none"

// A row of a file: by its row number (header = 1), else by the value of the file's id column.
export type RowRef = { csv?: number; id?: string; fields: string[] }
export type StopTimeRef = { csv?: number; sequence?: number; stopId?: string; fields: string[] }
export type ShapeRef = { csv?: number; sequence?: number }
export type ServiceGap = { start: string; end: string }

export type PanelPart =
  | { kind: "rows"; file: string; idColumn: string | null; refs: RowRef[] }
  // A trip's stop times: those the refs name, one row before and after each. `last`: the trip's
  // last stop time is at fault; `sameTime`: every stop time at that time.
  | {
      kind: "stop-times"
      tripId: string | null
      refs: StopTimeRef[]
      sameTime?: string
      last?: { fields: string[] }
    }
  | {
      kind: "shape"
      shapeId: string | null
      refs: ShapeRef[]
      fields: string[]
      last?: boolean
    }
  // Both trips of a two-trip notice, side by side.
  | { kind: "trip-pair"; tripIds: [string, string]; fields: string[] }
  // A service's calendar.txt row (the fields at fault) and its calendar_dates.txt rows (the rows
  // the notice names, the dates it names, the removed dates inside a gap).
  | {
      kind: "service"
      serviceId: string
      calendarFields: string[]
      dateRows: number[]
      dates: string[]
      gaps: ServiceGap[]
      dateFields: string[]
    }

export type PanelField = { name: string; label: string; value: string }

export type NoticePanelPlan = {
  code: string
  severity: string
  title: string
  description: string | null
  fields: PanelField[]
  group: PanelGroup
  parts: PanelPart[]
  // For a notice about no row: what it is about, in one line.
  about: string | null
  // What the map draws, when the notice has a place (noticeGeometry.ts).
  geometry: NoticeGeometry | null
  // Values the notice carries for a file's columns (the feed's text), shown where the imported
  // value differs (an invalid number or date the import could not keep as written).
  carried: Record<string, string>
}

type Fields = Record<string, unknown>

const int = (value: unknown): number | undefined =>
  typeof value === "number" && Number.isInteger(value) ? value : undefined

const text = (value: unknown): string | undefined => {
  if (typeof value === "string") return value === "" ? undefined : value
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return undefined
}

// A notice value as shown: strings, numbers and booleans as they are, anything else as JSON.
export const valueText = (value: unknown): string => {
  if (value === null || value === undefined) return ""
  if (typeof value === "string") return value
  if (typeof value === "number" || typeof value === "boolean" || typeof value === "bigint")
    return String(value)
  try {
    return JSON.stringify(value)
  } catch {
    return String(value)
  }
}

// A GTFS column name, else nothing (a notice's fieldName can be "1" for a column named 1).
const column = (value: unknown): string | undefined => {
  const name = text(value)
  return name && /^[a-z][a-z0-9_]*$/.test(name) ? name : undefined
}

const columns = (...values: unknown[]): string[] => [
  ...new Set(values.map(column).filter((name): name is string => !!name)),
]

const unique = <T>(values: readonly T[]): T[] => [...new Set(values)]

// ---- the plan ---------------------------------------------------------------------------------

const TWO_TRIP_FIELDS: Readonly<Record<string, readonly [string, string]>> = {
  duplicate_trips: ["tripId1", "tripId2"],
  block_trips_with_overlapping_stop_times: ["tripIdA", "tripIdB"],
}

// The stop_times.txt columns each group B code is about.
const STOP_TIME_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  stop_time_with_only_arrival_or_departure_time: ["arrival_time", "departure_time"],
  decreasing_or_equal_stop_time_distance: ["shape_dist_traveled"],
  fast_travel_between_consecutive_stops: ["arrival_time", "departure_time"],
  fast_travel_between_far_stops: ["arrival_time", "departure_time"],
  too_many_consecutive_stop_times_with_same_time: ["arrival_time", "departure_time"],
  unsorted_stop_times: ["stop_sequence"],
  forbidden_arrival_or_departure_time: ["arrival_time", "departure_time"],
  forbidden_continuous_pickup_drop_off: [
    "start_pickup_drop_off_window",
    "end_pickup_drop_off_window",
  ],
  missing_pickup_or_drop_off_window: ["start_pickup_drop_off_window", "end_pickup_drop_off_window"],
  invalid_pickup_drop_off_window: ["start_pickup_drop_off_window", "end_pickup_drop_off_window"],
  forbidden_pickup_type: ["pickup_type"],
  forbidden_drop_off_type: ["drop_off_type"],
  forbidden_geography_id: ["stop_id"],
  forbidden_shape_dist_traveled: ["shape_dist_traveled"],
  location_with_unexpected_stop_time: ["stop_id"],
}

// The stops.txt columns each stop code is about (a code not here marks its row only).
const STOP_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  stops_too_close: ["stop_lat", "stop_lon"],
  stations_too_close: ["stop_lat", "stop_lon"],
  stop_too_close_to_non_parent_station: ["stop_lat", "stop_lon"],
  child_stop_far_from_parent_station: ["stop_lat", "stop_lon"],
  child_stop_too_far_from_parent_station: ["stop_lat", "stop_lon"],
  same_name_and_description_for_stop: ["stop_name", "stop_desc"],
  missing_stop_name: ["stop_name"],
  stop_without_location: ["stop_lat", "stop_lon"],
  location_without_parent_station: ["parent_station"],
  platform_without_parent_station: ["parent_station"],
  station_with_parent_station: ["parent_station"],
  wrong_parent_location_type: ["parent_station"],
  parent_station_missing_timezone: ["stop_timezone"],
  stop_access_specified_for_incorrect_location: ["stop_access"],
  stop_access_specified_for_stop_with_no_parent_station: ["stop_access"],
  location_with_unexpected_stop_time: ["location_type"],
}

const PATHWAY_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  irrelevant_max_slope_set_for_pathway_mode: ["max_slope"],
  pathway_loop: ["from_stop_id", "to_stop_id"],
  bidirectional_exit_gate: ["is_bidirectional"],
  pathway_to_stop_with_access_outside_of_station_pathways: ["from_stop_id", "to_stop_id"],
}

const FILE_LEVEL_CODES: ReadonlySet<string> = new Set(
  Object.entries(NOTICE_SUBJECTS)
    .filter(([, rule]) => "none" in rule)
    .map(([code]) => code),
)

type Context = {
  notice: NoticeRow
  fields: Fields
  edited: boolean
  filename: string | null
  subjects: EntityRef[]
}

// A row number, unless the notice was found by rechecking edits (its rows are the rechecked rows').
const rowOf = (c: Context, value: unknown): number | undefined =>
  c.edited ? undefined : int(value)

const ref = (csv: number | undefined, id: string | undefined, fields: string[]): RowRef[] =>
  csv === undefined && id === undefined
    ? []
    : [{ ...(csv !== undefined ? { csv } : {}), ...(id !== undefined ? { id } : {}), fields }]

const rowsPart = (file: string, refs: RowRef[]): PanelPart[] =>
  refs.length === 0
    ? []
    : [{ kind: "rows", file, idColumn: FILE_ENTITIES[file]?.column ?? null, refs }]

// The id of the notice's own row, for files whose rows are their own entities.
const ownId = (c: Context, file: string): string | undefined => {
  const entity = FILE_ENTITIES[file]
  if (!entity || ["stop_times.txt", "shapes.txt", "calendar_dates.txt"].includes(file))
    return undefined
  return (
    text(c.notice.rowKey?.[entity.column]) ?? c.subjects.find((s) => s.kind === entity.kind)?.id
  )
}

// The columns a row-level notice names: fieldName, a foreign key's child field, duplicate_key's
// key (one or two columns), a range's two ends, a point's two coordinates.
const namedColumns = (fields: Fields): string[] => {
  const key = text(fields.fieldName1)
  return columns(
    fields.fieldName,
    fields.childFieldName,
    ...(key ? key.split(",") : []),
    fields.startFieldName,
    fields.endFieldName,
    fields.latFieldName,
    fields.lonFieldName,
  )
}

// The notice's own row in its file: by row number, else by its id.
const ownRow = (c: Context, file: string, fieldsAtFault: string[]): PanelPart[] => {
  const csv = rowOf(c, c.notice.csvRowNumber ?? c.fields.csvRowNumber)
  return rowsPart(
    file,
    ref(csv, csv === undefined ? ownId(c, file) : ownId(c, file), fieldsAtFault),
  )
}

const calendarPlan = (c: Context, serviceId: string | undefined): PanelPart[] => {
  const file = c.filename ?? text(c.fields.filename) ?? null
  if (!serviceId) return file ? ownRow(c, file, namedColumns(c.fields)) : []
  const marks = calendarMarks([c.notice])
  const calendarFields: string[] = []
  for (const field of marks?.fields ?? []) {
    if (field === "weekdays")
      calendarFields.push(
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
      )
    else if (field === "dates") calendarFields.push("start_date", "end_date")
    else if (field !== "exceptions") calendarFields.push(field)
  }
  const dateRows: number[] = []
  const dateFields: string[] = []
  if (file === "calendar_dates.txt") {
    const csv = rowOf(c, c.notice.csvRowNumber ?? c.fields.csvRowNumber)
    if (csv !== undefined) dateRows.push(csv)
    for (const name of ["oldCsvRowNumber", "newCsvRowNumber"]) {
      const row = rowOf(c, c.fields[name])
      if (row !== undefined) dateRows.push(row)
    }
    dateFields.push(...namedColumns(c.fields))
  } else if (file === "calendar.txt") {
    for (const name of namedColumns(c.fields))
      if (!calendarFields.includes(name)) calendarFields.push(name)
  }
  const gaps = (marks?.gaps ?? []).map((gap) => ({ start: gap.start, end: gap.end }))
  if (gaps.length > 0) dateFields.push("date")
  return [
    {
      kind: "service",
      serviceId,
      calendarFields: unique(calendarFields),
      dateRows: unique(dateRows),
      dates: [...(marks?.dates ?? [])].filter(
        (date) => !gaps.some((g) => g.start === date || g.end === date),
      ),
      gaps,
      dateFields: unique(dateFields.length > 0 ? dateFields : marks?.dates.size ? ["date"] : []),
    },
  ]
}

const stopTimesPlan = (c: Context, tripId: string | undefined): PanelPart[] => {
  const { notice, fields } = c
  const code = notice.code
  const parts: PanelPart[] = []
  const named = STOP_TIME_COLUMNS[code] ?? namedColumns(fields)
  const refs: StopTimeRef[] = []
  let sameTime: string | undefined
  switch (code) {
    case "stop_time_with_arrival_before_previous_departure_time": {
      const prev = rowOf(c, fields.prevCsvRowNumber)
      const row = rowOf(c, fields.csvRowNumber)
      if (prev !== undefined) refs.push({ csv: prev, fields: ["departure_time"] })
      if (row !== undefined) refs.push({ csv: row, fields: ["arrival_time"] })
      break
    }
    case "missing_trip_edge":
    case "stop_time_timepoint_without_times":
    case "missing_timepoint_value": {
      const sequence = int(fields.stopSequence)
      const markedFields =
        code === "missing_timepoint_value"
          ? ["timepoint"]
          : code === "stop_time_timepoint_without_times"
            ? ["arrival_time", "departure_time", "timepoint"]
            : columns(fields.specifiedField)
      if (sequence !== undefined) refs.push({ sequence, fields: markedFields })
      else {
        const row = rowOf(c, fields.csvRowNumber)
        if (row !== undefined) refs.push({ csv: row, fields: markedFields })
      }
      break
    }
    default: {
      const marks = tripNoticeMarks(notice)
      for (const mark of marks?.stopTimes ?? [])
        refs.push({
          ...(mark.csvRow !== undefined ? { csv: mark.csvRow } : {}),
          ...(mark.sequence !== undefined ? { sequence: mark.sequence } : {}),
          ...(mark.stopId ? { stopId: mark.stopId } : {}),
          fields: [...named],
        })
      // The stop_times.txt rows the notice names by number (fast travel names its two stops' rows,
      // a distance its row and the one before), when the marks found them by sequence.
      for (const name of [
        "prevCsvRowNumber",
        "csvRowNumber1",
        "csvRowNumber",
        "csvRowNumber2",
        "startCsvRowNumber",
        "endCsvRowNumber",
      ]) {
        const csv = rowOf(c, fields[name])
        if (csv !== undefined && !refs.some((r) => r.csv === csv))
          refs.push({ csv, fields: [...named] })
      }
      sameTime = marks?.sameTime
    }
  }
  parts.push({
    kind: "stop-times",
    tripId: tripId ?? null,
    refs,
    ...(sameTime ? { sameTime } : {}),
  })
  if (code === "forbidden_continuous_pickup_drop_off") {
    parts.push(
      ...rowsPart(
        "routes.txt",
        ref(rowOf(c, fields.routeCsvRowNumber), undefined, [
          "continuous_pickup",
          "continuous_drop_off",
        ]),
      ),
    )
  }
  if (code === "location_with_unexpected_stop_time") {
    parts.push(
      ...rowsPart(
        "stops.txt",
        ref(rowOf(c, fields.csvRowNumber), text(fields.stopId), ["location_type"]),
      ),
    )
  }
  return parts
}

const shapePlan = (c: Context): PanelPart[] => {
  const { notice, fields } = c
  const code = notice.code
  const shapeId = text(fields.shapeId) ?? null
  const tripId = text(fields.tripId)
  switch (code) {
    case "decreasing_shape_distance":
    case "equal_shape_distance_diff_coordinates":
    case "equal_shape_distance_diff_coordinates_distance_below_threshold":
    case "equal_shape_distance_same_coordinates": {
      const refs: ShapeRef[] = []
      for (const [row, sequence] of [
        [fields.prevCsvRowNumber, fields.prevShapePtSequence],
        [fields.csvRowNumber, fields.shapePtSequence],
      ]) {
        const csv = rowOf(c, row)
        const seq = int(sequence)
        if (csv !== undefined || seq !== undefined)
          refs.push({
            ...(csv !== undefined ? { csv } : {}),
            ...(seq !== undefined ? { sequence: seq } : {}),
          })
      }
      const marked =
        code === "decreasing_shape_distance"
          ? ["shape_dist_traveled"]
          : ["shape_dist_traveled", "shape_pt_lat", "shape_pt_lon"]
      return [{ kind: "shape", shapeId, refs, fields: marked }]
    }
    case "single_shape_point":
    case "unused_shape": {
      const csv = rowOf(c, fields.csvRowNumber)
      return [{ kind: "shape", shapeId, refs: csv !== undefined ? [{ csv }] : [], fields: [] }]
    }
    case "point_near_origin":
    case "point_near_pole": {
      const csv = rowOf(c, fields.csvRowNumber)
      return [
        {
          kind: "shape",
          shapeId: text(fields.entityId) ?? null,
          refs: csv !== undefined ? [{ csv }] : [],
          fields: columns(fields.latFieldName, fields.lonFieldName),
        },
      ]
    }
    case "stop_too_far_from_shape":
    case "stop_too_far_from_shape_using_user_distance":
    case "stop_has_too_many_matches_for_shape": {
      const stopTime = rowOf(c, fields.stopTimeCsvRowNumber)
      return [
        ...rowsPart("stops.txt", ref(undefined, text(fields.stopId), ["stop_lat", "stop_lon"])),
        {
          kind: "stop-times",
          tripId: tripId ?? null,
          refs:
            stopTime !== undefined
              ? [
                  {
                    csv: stopTime,
                    fields:
                      code === "stop_too_far_from_shape_using_user_distance"
                        ? ["shape_dist_traveled"]
                        : ["stop_id"],
                  },
                ]
              : [],
        },
      ]
    }
    case "stops_match_shape_out_of_order": {
      const refs: StopTimeRef[] = []
      for (const [row, stop] of [
        [fields.stopTimeCsvRowNumber1, fields.stopId1],
        [fields.stopTimeCsvRowNumber2, fields.stopId2],
      ]) {
        const csv = rowOf(c, row)
        if (csv !== undefined)
          refs.push({ csv, ...(text(stop) ? { stopId: text(stop) } : {}), fields: ["stop_id"] })
      }
      return [{ kind: "stop-times", tripId: tripId ?? null, refs }]
    }
    case "trip_distance_exceeds_shape_distance":
    case "trip_distance_exceeds_shape_distance_below_threshold":
      return [
        {
          kind: "stop-times",
          tripId: tripId ?? null,
          refs: [],
          last: { fields: ["shape_dist_traveled"] },
        },
        { kind: "shape", shapeId, refs: [], fields: ["shape_dist_traveled"], last: true },
      ]
    case "trip_with_shape_dist_traveled_but_no_shape_distances": {
      const stopTime = rowOf(c, fields.stopTimeCsvRowNumber)
      return [
        ...rowsPart("trips.txt", ref(rowOf(c, fields.tripCsvRowNumber), tripId, ["shape_id"])),
        {
          kind: "stop-times",
          tripId: tripId ?? null,
          refs: stopTime !== undefined ? [{ csv: stopTime, fields: ["shape_dist_traveled"] }] : [],
        },
        { kind: "shape", shapeId, refs: [], fields: ["shape_dist_traveled"] },
      ]
    }
  }
  return []
}

const tripPlan = (c: Context, tripId: string | undefined): PanelPart[] => {
  const { notice, fields } = c
  const code = notice.code
  const pair = TWO_TRIP_FIELDS[code]
  if (pair) {
    const a = text(fields[pair[0]]) ?? c.subjects[0]?.id
    const b = text(fields[pair[1]]) ?? c.subjects[1]?.id ?? a
    const marked =
      code === "duplicate_trips" ? ["route_id", "service_id"] : ["block_id", "service_id"]
    if (!a || !b) return []
    if (a === b) return rowsPart("trips.txt", ref(undefined, a, ["trip_id"]))
    return [{ kind: "trip-pair", tripIds: [a, b], fields: marked }]
  }
  const csv = rowOf(c, notice.csvRowNumber ?? fields.csvRowNumber)
  switch (code) {
    case "missing_bike_allowance":
      return rowsPart("trips.txt", ref(csv, tripId, ["bikes_allowed"]))
    case "trip_headsign_matches_intermediate_stop": {
      const sequence = int(fields.stopSequence)
      const stopId = text(fields.stopId1)
      return [
        ...rowsPart("trips.txt", ref(csv, tripId, ["trip_headsign"])),
        {
          kind: "stop-times",
          tripId: tripId ?? null,
          refs:
            sequence !== undefined
              ? [{ sequence, ...(stopId ? { stopId } : {}), fields: ["stop_id"] }]
              : [],
        },
      ]
    }
    case "unusable_trip":
    case "unused_trip":
      return [
        ...rowsPart("trips.txt", ref(csv, tripId, [])),
        { kind: "stop-times", tripId: tripId ?? null, refs: [] },
      ]
    case "missing_stop_times_record":
      return rowsPart("trips.txt", ref(undefined, tripId, []))
  }
  // A row-level notice on trips.txt: the field it names.
  return rowsPart("trips.txt", ref(csv, csv === undefined ? tripId : tripId, namedColumns(fields)))
}

const routePlan = (c: Context): PanelPart[] => {
  const { notice, fields } = c
  const marks = routeMarks([notice])
  const marked = [...(marks?.fields ?? [])]
  switch (notice.code) {
    case "duplicate_route_name":
      return rowsPart("routes.txt", [
        ...ref(rowOf(c, fields.csvRowNumber1), text(fields.routeId1), marked),
        ...ref(rowOf(c, fields.csvRowNumber2), text(fields.routeId2), marked),
      ])
    case "inconsistent_route_type_for_block_id":
      return rowsPart(
        "routes.txt",
        c.subjects
          .filter((s) => s.kind === "route")
          .flatMap((s) => ref(undefined, s.id, ["route_type"])),
      )
    case "same_stop_and_route_url":
      return [
        ...rowsPart(
          "stops.txt",
          ref(rowOf(c, fields.stopCsvRowNumber), text(fields.stopId), ["stop_url"]),
        ),
        ...rowsPart(
          "routes.txt",
          ref(rowOf(c, fields.routeCsvRowNumber), text(fields.routeId), ["route_url"]),
        ),
      ]
  }
  const csv = rowOf(c, notice.csvRowNumber ?? fields.csvRowNumber)
  const routeId = text(fields.routeId) ?? ownId(c, "routes.txt")
  return rowsPart(
    "routes.txt",
    ref(csv, routeId, marked.length > 0 ? marked : namedColumns(fields)),
  )
}

const stopPlan = (c: Context): PanelPart[] => {
  const { notice, fields } = c
  const code = notice.code
  const named = [...(STOP_COLUMNS[code] ?? namedColumns(fields))]
  switch (code) {
    case "stops_too_close":
    case "stations_too_close":
      return rowsPart("stops.txt", [
        ...ref(rowOf(c, fields.csvRowNumber1), text(fields.stopId1), named),
        ...ref(rowOf(c, fields.csvRowNumber2), text(fields.stopId2), named),
      ])
    case "stop_too_close_to_non_parent_station":
      return rowsPart("stops.txt", [
        ...ref(rowOf(c, fields.stopCsvRowNumber), text(fields.stopId), named),
        ...ref(rowOf(c, fields.stationCsvRowNumber), text(fields.stationId), named),
      ])
    case "child_stop_far_from_parent_station":
    case "child_stop_too_far_from_parent_station":
      return rowsPart("stops.txt", [
        ...ref(undefined, text(fields.childStopId), named),
        ...ref(undefined, text(fields.parentStationId), named),
      ])
    case "wrong_parent_location_type":
      return rowsPart("stops.txt", [
        ...ref(rowOf(c, fields.csvRowNumber), text(fields.stopId), ["parent_station"]),
        ...ref(rowOf(c, fields.parentCsvRowNumber), text(fields.parentStation), ["location_type"]),
      ])
    case "parent_station_missing_timezone":
      return rowsPart("stops.txt", [
        ...ref(rowOf(c, fields.csvRowNumber), text(fields.stopId), ["stop_timezone"]),
        ...ref(rowOf(c, fields.parentCsvRowNumber), text(fields.parentStation), ["stop_timezone"]),
      ])
  }
  const csv = rowOf(c, notice.csvRowNumber ?? fields.csvRowNumber)
  const stopId = text(fields.stopId) ?? text(fields.entityId) ?? ownId(c, "stops.txt")
  return rowsPart("stops.txt", ref(csv, stopId, named))
}

const pathwayPlan = (c: Context): PanelPart[] => {
  const { notice, fields } = c
  const named = [...(PATHWAY_COLUMNS[notice.code] ?? namedColumns(fields))]
  const csv = rowOf(c, notice.csvRowNumber ?? fields.csvRowNumber)
  const parts = rowsPart(
    "pathways.txt",
    ref(csv, text(fields.pathwayId) ?? ownId(c, "pathways.txt"), named),
  )
  if (notice.code === "pathway_to_stop_with_access_outside_of_station_pathways") {
    parts.push(...rowsPart("stops.txt", ref(undefined, text(fields.stopId), ["stop_access"])))
  }
  return parts
}

// What a notice about no row is about, in one line.
const aboutText = (c: Context): string => {
  const file = c.filename ?? text(c.fields.filename)
  const name = text(c.fields.fieldName)
  switch (c.notice.code) {
    case "unknown_column":
    case "duplicated_column":
    case "missing_required_column":
      return `About the column ${name ?? "(no name)"} of ${file ?? "a file"}.`
    case "empty_column_name":
      return `About a column with no name in ${file ?? "a file"}.`
    case "missing_calendar_and_calendar_date_files":
      return "About the whole feed: it has neither calendar.txt nor calendar_dates.txt."
    case "csv_parsing_failed":
    case "invalid_line_ending":
      return `About the text of ${file ?? "a file"}, not one of its rows.`
  }
  return file ? `About the file ${file}.` : "About the whole feed."
}

const groupOf = (c: Context): PanelGroup => {
  const code = c.notice.code
  const file = c.filename ?? text(c.fields.filename) ?? null
  const first = c.subjects[0]
  if (FILE_LEVEL_CODES.has(code)) return code === "empty_row" ? "row" : "none"
  if (code in TWO_TRIP_FIELDS) return "trip"
  if (SHAPE_CODES.has(code) || code === "unused_shape") {
    if ((code === "point_near_origin" || code === "point_near_pole") && file !== "shapes.txt")
      return "stop"
    return "shape"
  }
  if (
    STOP_TIME_CODES.has(code) ||
    code === "location_with_unexpected_stop_time" ||
    code === "missing_timepoint_value" ||
    code === "stop_time_timepoint_without_times" ||
    code === "forbidden_shape_dist_traveled" ||
    file === "stop_times.txt"
  )
    return "stop-times"
  if (file === "calendar.txt" || file === "calendar_dates.txt" || first?.kind === "service")
    return "calendar"
  if (TRIP_FIELD_CODES.has(code) || code === "missing_stop_times_record" || file === "trips.txt")
    return "trip"
  if (file === "routes.txt" || first?.kind === "route") return "route"
  if (code === "same_stop_and_route_url") return "route"
  if (file === "stops.txt" || first?.kind === "stop") return "stop"
  if (file === "pathways.txt" || first?.kind === "pathway") return "pathway"
  if (file === "shapes.txt" || first?.kind === "shape") return "shape"
  if (file && (c.notice.csvRowNumber ?? int(c.fields.csvRowNumber)) !== undefined) return "row"
  return "none"
}

// The values the notice carries for a file's columns, as the feed has them.
const carriedValues = (c: Context): Record<string, string> => {
  const carried: Record<string, string> = {}
  const name = column(c.fields.fieldName) ?? column(c.fields.childFieldName)
  if (name && c.fields.fieldValue !== undefined && c.fields.fieldValue !== null)
    carried[name] = valueText(c.fields.fieldValue)
  const routes = routeMarks([c.notice])
  for (const [key, value] of Object.entries(routes?.values ?? {})) {
    if (!(key in carried)) carried[key] = value
  }
  return carried
}

export const noticePanelPlan = (notice: NoticeRow): NoticePanelPlan => {
  const fields = noticeFields(notice)
  const c: Context = {
    notice,
    fields,
    edited: notice.origin === "edit",
    filename: noticeFilename(notice),
    subjects: noticeSubjects(notice),
  }
  const group = groupOf(c)
  const tripId = text(fields.tripId) ?? text(notice.rowKey?.trip_id)
  let parts: PanelPart[] = []
  switch (group) {
    case "calendar": {
      const serviceId =
        c.subjects.find((s) => s.kind === "service")?.id ??
        text(notice.rowKey?.service_id) ??
        text(fields.serviceId)
      parts = calendarPlan(c, serviceId)
      break
    }
    case "stop-times":
      parts = stopTimesPlan(c, tripId)
      break
    case "shape":
      parts = shapePlan(c)
      break
    case "trip":
      parts = tripPlan(c, tripId)
      break
    case "route":
      parts = routePlan(c)
      break
    case "stop":
      parts = stopPlan(c)
      break
    case "pathway":
      parts = pathwayPlan(c)
      break
    case "row": {
      const file = c.filename ?? text(fields.filename)
      parts = file ? ownRow(c, file, namedColumns(fields)) : []
      break
    }
  }
  return {
    code: notice.code,
    severity: notice.severity,
    title: codeTitle(notice.code),
    description: noticeDescription(notice.code),
    fields: Object.entries(fields).map(([name, value]) => ({
      name,
      label: fieldLabel(name),
      value: valueText(value),
    })),
    group,
    parts,
    about: parts.length === 0 ? aboutText(c) : null,
    geometry: noticeGeometry(notice.code, fields, { edited: c.edited }),
    carried: carriedValues(c),
  }
}

// The files whose rows the plan reads, each once.
export const planFiles = (plan: NoticePanelPlan): string[] =>
  unique(
    plan.parts.flatMap((part) =>
      part.kind === "rows"
        ? [part.file]
        : part.kind === "stop-times"
          ? ["stop_times.txt"]
          : part.kind === "shape"
            ? ["shapes.txt"]
            : part.kind === "trip-pair"
              ? ["trips.txt"]
              : ["calendar.txt", "calendar_dates.txt"],
    ),
  )

// ---- the tables, from what was read -----------------------------------------------------------

// A row as read: its row number in the file (header = 1) and its values by column.
export type FeedRecord = { row: number; values: Record<string, unknown> }

export type FeedRow = {
  row: number | null
  values: Record<string, string>
  // A row the notice names (the others are context: the row before and after).
  marked: boolean
  fields: string[]
  // Column -> the value as the notice has it, where the imported value differs.
  asWritten: Record<string, string>
}

export type FeedTable = {
  file: string
  columns: string[]
  rows: FeedRow[]
  state: "rows" | "not-imported" | "not-found"
  note: string | null
  // "pair": two trips side by side (one column each), with `differs` the columns whose values differ.
  layout: "rows" | "pair"
  differs?: string[]
  title?: string
}

const shown = (value: unknown): string => valueText(value)

const tableColumns = (records: readonly FeedRecord[]): string[] => {
  const seen: string[] = []
  for (const record of records)
    for (const key of Object.keys(record.values)) if (!seen.includes(key)) seen.push(key)
  return seen
}

const feedRow = (
  record: FeedRecord,
  fieldsAtFault: string[] | null,
  carried: Record<string, string>,
): FeedRow => {
  const values = Object.fromEntries(
    Object.entries(record.values).map(([key, value]) => [key, shown(value)]),
  )
  const asWritten: Record<string, string> = {}
  for (const field of fieldsAtFault ?? []) {
    const value = carried[field]
    if (value !== undefined && value !== values[field]) asWritten[field] = value
  }
  return {
    row: record.row,
    values,
    marked: fieldsAtFault !== null,
    fields: fieldsAtFault ?? [],
    asWritten,
  }
}

export const notImportedTable = (file: string): FeedTable => ({
  file,
  columns: [],
  rows: [],
  state: "not-imported",
  note: `${file} was left out of the import: its rows are not in GTFS Viz.`,
  layout: "rows",
})

const byRow = (a: FeedRecord, b: FeedRecord) => a.row - b.row

// The rows a `rows` part names, each marked with its fields at fault.
export const rowsTable = (
  part: Extract<PanelPart, { kind: "rows" }>,
  records: readonly FeedRecord[],
  carried: Record<string, string> = {},
): FeedTable => {
  const matched = new Map<FeedRecord, string[]>()
  for (const r of part.refs) {
    const found = records.find(
      (record) =>
        (r.csv !== undefined && record.row === r.csv) ||
        (r.csv === undefined &&
          r.id !== undefined &&
          part.idColumn !== null &&
          shown(record.values[part.idColumn]) === r.id),
    )
    if (found) matched.set(found, unique([...(matched.get(found) ?? []), ...r.fields]))
  }
  const rows = [...matched.keys()].sort(byRow)
  if (rows.length === 0) {
    const missing = part.refs
      .map((r) =>
        r.csv !== undefined ? `row ${r.csv}` : `${part.idColumn ?? "id"} ${r.id ?? ""}`.trim(),
      )
      .join(", ")
    return {
      file: part.file,
      columns: [],
      rows: [],
      state: "not-found",
      note: `Not in GTFS Viz: ${part.file} ${missing}.`,
      layout: "rows",
    }
  }
  return {
    file: part.file,
    columns: tableColumns(rows),
    rows: rows.map((record) => feedRow(record, matched.get(record) ?? [], carried)),
    state: "rows",
    note: null,
    layout: "rows",
  }
}

// The rows at `marked` (index -> fields) with one row before and after each, in file order of the
// records given (already sorted the way the file reads: stop_sequence, shape_pt_sequence...).
const windowRows = (
  records: readonly FeedRecord[],
  marked: Map<number, string[]>,
  carried: Record<string, string>,
): FeedRow[] => {
  const keep = new Set<number>()
  for (const index of marked.keys())
    for (const at of [index - 1, index, index + 1]) if (at >= 0 && at < records.length) keep.add(at)
  return [...keep]
    .sort((a, b) => a - b)
    .map((index) => feedRow(records[index], marked.get(index) ?? null, carried))
}

const sequence = (value: unknown): number | undefined => {
  const n =
    typeof value === "number"
      ? value
      : typeof value === "bigint"
        ? Number(value)
        : Number(String(value ?? "").trim())
  return Number.isFinite(n) && String(value ?? "").trim() !== "" ? n : undefined
}

const windowNote = (shownRows: number, total: number, what: string): string | null =>
  shownRows < total
    ? `${shownRows} of ${total} ${what}: the rows at fault, with the row before and after.`
    : null

// A trip's stop times (sorted by stop_sequence) cut to the rows at fault and their neighbours.
export const stopTimesTable = (
  part: Extract<PanelPart, { kind: "stop-times" }>,
  records: readonly FeedRecord[],
  carried: Record<string, string> = {},
): FeedTable => {
  const file = "stop_times.txt"
  if (records.length === 0) {
    return {
      file,
      columns: [],
      rows: [],
      state: "not-found",
      note: part.tripId
        ? `Trip ${part.tripId} has no stop times in GTFS Viz.`
        : "The stop times the notice names are not in GTFS Viz.",
      layout: "rows",
    }
  }
  const marked = new Map<number, string[]>()
  const add = (index: number, fields: string[]) =>
    marked.set(index, unique([...(marked.get(index) ?? []), ...fields]))
  for (const r of part.refs) {
    let index = r.csv !== undefined ? records.findIndex((record) => record.row === r.csv) : -1
    if (index < 0 && r.sequence !== undefined) {
      const same = (record: FeedRecord) => sequence(record.values.stop_sequence) === r.sequence
      index = r.stopId
        ? records.findIndex((record) => same(record) && shown(record.values.stop_id) === r.stopId)
        : -1
      if (index < 0) index = records.findIndex(same)
    }
    if (index >= 0) add(index, r.fields)
  }
  if (part.sameTime) {
    records.forEach((record, index) => {
      const fields = (["arrival_time", "departure_time"] as const).filter(
        (name) => shown(record.values[name]) === part.sameTime,
      )
      if (fields.length > 0) add(index, [...fields])
    })
  }
  if (part.last) add(records.length - 1, part.last.fields)
  const named = part.refs.length > 0 || part.sameTime !== undefined || part.last !== undefined
  if (marked.size === 0) {
    // Nothing to mark (the trip itself is at fault, or its rows were not found): its first rows.
    const first = records.slice(0, 3).map((record) => feedRow(record, null, carried))
    return {
      file,
      columns: tableColumns(records.slice(0, 3)),
      rows: first,
      state: "rows",
      note: named
        ? `The stop times the notice names were not found in trip ${part.tripId ?? ""}; its first ${first.length} of ${records.length}:`.replace(
            "trip ;",
            "the trip;",
          )
        : records.length > first.length
          ? `The trip's first ${first.length} of ${records.length} stop times.`
          : null,
      layout: "rows",
    }
  }
  const rows = windowRows(records, marked, carried)
  return {
    file,
    columns: tableColumns(rows.map((row) => records.find((r) => r.row === row.row)!)),
    rows,
    state: "rows",
    note: windowNote(rows.length, records.length, `stop times of trip ${part.tripId ?? ""}`.trim()),
    layout: "rows",
  }
}

// A shape's points (sorted by shape_pt_sequence) cut to the points at fault and their neighbours.
export const shapeTable = (
  part: Extract<PanelPart, { kind: "shape" }>,
  records: readonly FeedRecord[],
  carried: Record<string, string> = {},
): FeedTable => {
  const file = "shapes.txt"
  if (records.length === 0) {
    return {
      file,
      columns: [],
      rows: [],
      state: "not-found",
      note: part.shapeId
        ? `Shape ${part.shapeId} has no points in GTFS Viz.`
        : "The shape point the notice names is not in GTFS Viz.",
      layout: "rows",
    }
  }
  const marked = new Map<number, string[]>()
  for (const r of part.refs) {
    let index = r.csv !== undefined ? records.findIndex((record) => record.row === r.csv) : -1
    if (index < 0 && r.sequence !== undefined)
      index = records.findIndex(
        (record) => sequence(record.values.shape_pt_sequence) === r.sequence,
      )
    if (index >= 0) marked.set(index, unique([...(marked.get(index) ?? []), ...part.fields]))
  }
  if (part.last) marked.set(records.length - 1, part.fields)
  if (marked.size === 0) {
    const first = records.slice(0, 3)
    return {
      file,
      columns: tableColumns(first),
      rows: first.map((record) =>
        feedRow(
          record,
          part.refs.length > 0 ? null : part.fields.length ? part.fields : null,
          carried,
        ),
      ),
      state: "rows",
      note:
        records.length > first.length
          ? `The shape's first ${first.length} of ${records.length} points.`
          : null,
      layout: "rows",
    }
  }
  const rows = windowRows(records, marked, carried)
  return {
    file,
    columns: tableColumns(records),
    rows,
    state: "rows",
    note: windowNote(rows.length, records.length, `points of shape ${part.shapeId ?? ""}`.trim()),
    layout: "rows",
  }
}

// Both trips of a two-trip notice, side by side: the columns whose values differ are listed (and
// drawn apart), the columns the notice is about are marked.
export const tripPairTable = (
  part: Extract<PanelPart, { kind: "trip-pair" }>,
  records: readonly FeedRecord[],
): FeedTable => {
  const file = "trips.txt"
  const ordered = part.tripIds
    .map((id) => records.find((record) => shown(record.values.trip_id) === id))
    .filter((record): record is FeedRecord => !!record)
  if (ordered.length < 2) {
    const missing = part.tripIds.filter(
      (id) => !records.some((record) => shown(record.values.trip_id) === id),
    )
    if (ordered.length === 0)
      return {
        file,
        columns: [],
        rows: [],
        state: "not-found",
        note: `Not in GTFS Viz: trips.txt trip_id ${missing.join(", ")}.`,
        layout: "rows",
      }
    return {
      file,
      columns: tableColumns(ordered),
      rows: ordered.map((record) => feedRow(record, part.fields, {})),
      state: "rows",
      note: `Trip ${missing.join(", ")} is not in GTFS Viz.`,
      layout: "rows",
    }
  }
  const cols = tableColumns(ordered)
  const rows = ordered.map((record) => feedRow(record, part.fields, {}))
  return {
    file,
    columns: cols,
    rows,
    state: "rows",
    note: null,
    layout: "pair",
    differs: cols.filter((name) => rows[0].values[name] !== rows[1].values[name]),
  }
}

// A service's calendar.txt row and calendar_dates.txt rows: the row's fields at fault, the date rows
// the notice names (by row, by date, or inside a gap: the removed dates that make it), each with
// its neighbours; at most six date rows when none is named.
export const serviceTables = (
  part: Extract<PanelPart, { kind: "service" }>,
  calendar: readonly FeedRecord[],
  dates: readonly FeedRecord[],
  carried: Record<string, string> = {},
): FeedTable[] => {
  const tables: FeedTable[] = []
  if (calendar.length > 0) {
    tables.push({
      file: "calendar.txt",
      columns: tableColumns(calendar),
      rows: [...calendar]
        .sort(byRow)
        .map((record) => feedRow(record, part.calendarFields, carried)),
      state: "rows",
      note: null,
      layout: "rows",
    })
  }
  if (dates.length > 0) {
    const sorted = [...dates].sort(byRow)
    const wanted = new Set(part.dates)
    const gaps = part.gaps
      .map(
        (gap) =>
          [gtfsDigits(gap.start), gtfsDigits(gap.end)].sort() as [string | null, string | null],
      )
      .filter((gap): gap is [string, string] => !!gap[0] && !!gap[1])
    const marked = new Map<number, string[]>()
    sorted.forEach((record, index) => {
      const key = exceptionDateKey(record.values.date)
      const digits = gtfsDigits(record.values.date)
      const inGap =
        Number(record.values.exception_type) === 2 &&
        !!digits &&
        gaps.some(([from, to]) => digits >= from && digits <= to)
      if (part.dateRows.includes(record.row) || (key !== null && wanted.has(key)) || inGap)
        marked.set(index, part.dateFields)
    })
    if (marked.size > 0) {
      const rows = windowRows(sorted, marked, carried)
      tables.push({
        file: "calendar_dates.txt",
        columns: tableColumns(sorted),
        rows,
        state: "rows",
        note: windowNote(
          rows.length,
          sorted.length,
          `calendar_dates.txt rows of service ${part.serviceId}`,
        ),
        layout: "rows",
      })
    } else {
      const first = sorted.slice(0, 6)
      tables.push({
        file: "calendar_dates.txt",
        columns: tableColumns(first),
        rows: first.map((record) => feedRow(record, null, carried)),
        state: "rows",
        note:
          sorted.length > first.length
            ? `The first ${first.length} of ${sorted.length} calendar_dates.txt rows of service ${part.serviceId}.`
            : null,
        layout: "rows",
      })
    }
  } else if (part.dateRows.length > 0) {
    tables.push({
      file: "calendar_dates.txt",
      columns: [],
      rows: [],
      state: "not-found",
      note: `Not in GTFS Viz: calendar_dates.txt row ${part.dateRows.join(", ")}.`,
      layout: "rows",
    })
  }
  if (tables.length === 0) {
    tables.push({
      file: "calendar.txt",
      columns: [],
      rows: [],
      state: "not-found",
      note: `Service ${part.serviceId} has no row in calendar.txt or calendar_dates.txt in GTFS Viz.`,
      layout: "rows",
    })
  }
  return tables
}
