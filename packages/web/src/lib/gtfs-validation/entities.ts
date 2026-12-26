// Which GTFS entities a validation notice is about. The app uses it to link a notice to the view
// that shows it, to show each stop's, station's, trip's and route's notices where it is selected,
// and to tell which notices an edit can change.
//
// Most notices name what they are about in their own fields (stopId, tripId, ...). Row-level
// notices (a bad value, a missing field, a foreign key, ...) carry only the file and the CSV row
// number; for those the validation client reads the row's ids (`NoticeRow.rowKey`) from the rows
// the validator loaded, and the row's entity is the subject.
import type { NoticeRow } from "./report"

export type EntityKind = "stop" | "pathway" | "route" | "trip" | "shape" | "service"

export type EntityRef = { kind: EntityKind; id: string }

// Each validated file's entity and the column holding its id (stop_times rows belong to their
// trip, calendar_dates rows to their service).
export const FILE_ENTITIES: Readonly<Record<string, { kind: EntityKind; column: string }>> = {
  "stops.txt": { kind: "stop", column: "stop_id" },
  "pathways.txt": { kind: "pathway", column: "pathway_id" },
  "routes.txt": { kind: "route", column: "route_id" },
  "trips.txt": { kind: "trip", column: "trip_id" },
  "stop_times.txt": { kind: "trip", column: "trip_id" },
  "shapes.txt": { kind: "shape", column: "shape_id" },
  "calendar.txt": { kind: "service", column: "service_id" },
  "calendar_dates.txt": { kind: "service", column: "service_id" },
}

// The columns the validation client reads for a row-level notice's row (`NoticeRow.rowKey`).
export const ROW_KEY_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  "stops.txt": ["stop_id", "parent_station"],
  "pathways.txt": ["pathway_id", "from_stop_id", "to_stop_id"],
  "routes.txt": ["route_id"],
  "trips.txt": ["trip_id", "route_id", "service_id", "shape_id"],
  "stop_times.txt": ["trip_id", "stop_id", "stop_sequence"],
  "shapes.txt": ["shape_id", "shape_pt_sequence"],
  "calendar.txt": ["service_id"],
  "calendar_dates.txt": ["service_id", "date"],
}

// The rowKey columns that tell a row from the other rows of its entity, in the files where an
// entity has many rows: a trip's stop times, a shape's points, a service's dates (rowPosition).
export const ROW_POSITION_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  "stop_times.txt": ["stop_sequence", "stop_id"],
  "shapes.txt": ["shape_pt_sequence"],
  "calendar_dates.txt": ["date"],
}

// The file of a row-level notice whose `filename` column the extension leaves empty because the
// validator's notice has no filename field (it names its row by csvRowNumber alone): every one of
// these is about one file only (the notice schema's fileReferences).
const ROW_FILES: Readonly<Record<string, string>> = {
  bidirectional_exit_gate: "pathways.txt",
  forbidden_arrival_or_departure_time: "stop_times.txt",
  forbidden_drop_off_type: "stop_times.txt",
  forbidden_geography_id: "stop_times.txt",
  forbidden_pickup_type: "stop_times.txt",
  invalid_pickup_drop_off_window: "stop_times.txt",
  missing_pickup_or_drop_off_window: "stop_times.txt",
}

// How a code's subjects are found:
//   fields  notice fields naming the subjects, in order (the first one found is the primary);
//   row     the notice's row (filename + csvRowNumber, resolved into rowKey) is the subject;
//   key     duplicate_key: fieldValue1 when fieldName1 is the file's id column, the id in it when
//           fieldName1 is the file's composite key (COMPOSITE_KEYS), else the row;
//   entity  entityId names an entity of the notice's file, else the row;
//   list    routeIds: route ids joined with ", ";
//   none    about a file or the whole feed.
type SubjectRule =
  | { fields: ReadonlyArray<readonly [string, EntityKind]> }
  | { row: true }
  | { key: true }
  | { entity: true }
  | { list: readonly [string, EntityKind] }
  | { none: true }

const f = (...pairs: Array<readonly [string, EntityKind]>): SubjectRule => ({ fields: pairs })
const ROW: SubjectRule = { row: true }
const NONE: SubjectRule = { none: true }
const STOP = (...names: string[]) => f(...names.map((name) => [name, "stop"] as const))
const TRIP = f(["tripId", "trip"])
const ROUTE = f(["routeId", "route"])
const SHAPE = f(["shapeId", "shape"])
const SERVICE = f(["serviceId", "service"])
const PATHWAY = f(["pathwayId", "pathway"])

// Every notice code the gtfs DuckDB extension reports for the eight files GTFS Viz imports.
export const NOTICE_SUBJECTS: Readonly<Record<string, SubjectRule>> = {
  bidirectional_exit_gate: ROW,
  big_gap_in_service: SERVICE,
  block_trips_with_overlapping_stop_times: f(["tripIdA", "trip"], ["tripIdB", "trip"]),
  child_stop_far_from_parent_station: STOP("childStopId", "parentStationId"),
  child_stop_too_far_from_parent_station: STOP("childStopId", "parentStationId"),
  csv_parsing_failed: NONE,
  decreasing_or_equal_stop_time_distance: TRIP,
  decreasing_shape_distance: SHAPE,
  duplicate_key: { key: true },
  duplicate_route_name: f(["routeId1", "route"], ["routeId2", "route"]),
  duplicate_trips: f(["tripId1", "trip"], ["tripId2", "trip"]),
  duplicated_column: NONE,
  empty_column_name: NONE,
  empty_file: NONE,
  empty_required_file: NONE,
  empty_row: NONE,
  equal_shape_distance_diff_coordinates: SHAPE,
  equal_shape_distance_diff_coordinates_distance_below_threshold: SHAPE,
  equal_shape_distance_same_coordinates: SHAPE,
  expired_calendar: SERVICE,
  fast_travel_between_consecutive_stops: TRIP,
  fast_travel_between_far_stops: TRIP,
  forbidden_arrival_or_departure_time: ROW,
  forbidden_continuous_pickup_drop_off: TRIP,
  forbidden_drop_off_type: ROW,
  forbidden_geography_id: ROW,
  forbidden_pickup_type: ROW,
  forbidden_shape_dist_traveled: TRIP,
  foreign_key_violation: ROW,
  inconsistent_route_type_for_block_id: { list: ["routeIds", "route"] },
  invalid_character: ROW,
  invalid_color: ROW,
  invalid_date: ROW,
  invalid_float: ROW,
  invalid_integer: ROW,
  invalid_line_ending: NONE,
  invalid_pickup_drop_off_window: ROW,
  invalid_row_length: ROW,
  invalid_time: ROW,
  invalid_timezone: ROW,
  invalid_url: ROW,
  irrelevant_max_slope_set_for_pathway_mode: PATHWAY,
  leading_or_trailing_whitespaces: ROW,
  location_with_unexpected_stop_time: STOP("stopId"),
  location_without_parent_station: STOP("stopId"),
  missing_bike_allowance: TRIP,
  missing_calendar_and_calendar_date_files: NONE,
  missing_pickup_or_drop_off_window: ROW,
  missing_recommended_field: ROW,
  missing_recommended_file: NONE,
  missing_required_column: NONE,
  missing_required_field: ROW,
  missing_required_file: NONE,
  missing_stop_name: STOP("stopId"),
  missing_stop_times_record: TRIP,
  missing_timepoint_value: TRIP,
  missing_trip_edge: TRIP,
  mixed_case_recommended_field: ROW,
  new_line_in_value: ROW,
  non_ascii_or_non_printable_char: ROW,
  number_out_of_range: ROW,
  parent_station_missing_timezone: STOP("stopId"),
  pathway_dangling_generic_node: STOP("stopId"),
  pathway_loop: PATHWAY,
  pathway_to_platform_with_boarding_areas: PATHWAY,
  pathway_to_stop_with_access_outside_of_station_pathways: PATHWAY,
  pathway_to_wrong_location_type: PATHWAY,
  pathway_unreachable_location: STOP("stopId"),
  platform_without_parent_station: STOP("stopId"),
  point_near_origin: { entity: true },
  point_near_pole: { entity: true },
  route_both_short_and_long_name_missing: ROUTE,
  route_color_contrast: ROUTE,
  route_long_name_contains_short_name: ROUTE,
  route_short_name_too_long: ROUTE,
  same_name_and_description_for_route: ROUTE,
  same_name_and_description_for_stop: STOP("stopId"),
  same_stop_and_route_url: f(["stopId", "stop"], ["routeId", "route"]),
  service_extends_far_in_the_future: SERVICE,
  service_has_no_active_day_of_the_week: SERVICE,
  single_shape_point: SHAPE,
  start_and_end_range_equal: { entity: true },
  start_and_end_range_out_of_order: { entity: true },
  station_with_parent_station: STOP("stopId"),
  stations_too_close: STOP("stopId1", "stopId2"),
  stop_access_specified_for_incorrect_location: STOP("stopId"),
  stop_access_specified_for_stop_with_no_parent_station: STOP("stopId"),
  stop_has_too_many_matches_for_shape: TRIP,
  stop_time_timepoint_without_times: TRIP,
  stop_time_with_arrival_before_previous_departure_time: TRIP,
  stop_time_with_only_arrival_or_departure_time: TRIP,
  stop_too_close_to_non_parent_station: STOP("stopId", "stationId"),
  stop_too_far_from_shape: TRIP,
  stop_too_far_from_shape_using_user_distance: TRIP,
  stop_without_location: STOP("stopId"),
  stop_without_stop_time: STOP("stopId"),
  stops_match_shape_out_of_order: TRIP,
  stops_too_close: STOP("stopId1", "stopId2"),
  too_many_consecutive_stop_times_with_same_time: TRIP,
  trip_distance_exceeds_shape_distance: TRIP,
  trip_distance_exceeds_shape_distance_below_threshold: TRIP,
  trip_headsign_matches_intermediate_stop: TRIP,
  trip_with_shape_dist_traveled_but_no_shape_distances: TRIP,
  unexpected_enum_value: ROW,
  unknown_column: NONE,
  unsorted_stop_times: TRIP,
  unusable_trip: TRIP,
  unused_shape: SHAPE,
  unused_station: STOP("stopId"),
  unused_trip: TRIP,
  wrong_parent_location_type: STOP("stopId"),
}

// Notice fields that name an entity, for mentions (search and context), beyond the subjects.
const ID_FIELDS: ReadonlyArray<readonly [string, EntityKind]> = [
  ["stopId", "stop"],
  ["stopId1", "stop"],
  ["stopId2", "stop"],
  ["childStopId", "stop"],
  ["parentStationId", "stop"],
  ["parentStation", "stop"],
  ["stationId", "stop"],
  ["tripId", "trip"],
  ["tripId1", "trip"],
  ["tripId2", "trip"],
  ["tripIdA", "trip"],
  ["tripIdB", "trip"],
  ["routeId", "route"],
  ["routeId1", "route"],
  ["routeId2", "route"],
  ["shapeId", "shape"],
  ["serviceId", "service"],
  ["serviceIdA", "service"],
  ["serviceIdB", "service"],
  ["pathwayId", "pathway"],
]

// rowKey columns that name an entity, for mentions.
const ROW_KEY_IDS: ReadonlyArray<readonly [string, EntityKind]> = [
  ["stop_id", "stop"],
  ["parent_station", "stop"],
  ["from_stop_id", "stop"],
  ["to_stop_id", "stop"],
  ["pathway_id", "pathway"],
  ["route_id", "route"],
  ["trip_id", "trip"],
  ["shape_id", "shape"],
  ["service_id", "service"],
]

const parsed = new WeakMap<NoticeRow, Record<string, unknown>>()

// The notice object (`NoticeRow.notice` is its JSON text), parsed once per row.
export const noticeFields = (row: NoticeRow): Record<string, unknown> => {
  let value = parsed.get(row)
  if (!value) {
    try {
      const object = JSON.parse(row.notice) as unknown
      value =
        typeof object === "object" && object !== null && !Array.isArray(object)
          ? (object as Record<string, unknown>)
          : {}
    } catch {
      value = {}
    }
    parsed.set(row, value)
  }
  return value
}

const idText = (value: unknown): string | null => {
  if (typeof value === "string") return value === "" ? null : value
  if (typeof value === "number" && Number.isFinite(value)) return String(value)
  return null
}

const pushUnique = (refs: EntityRef[], kind: EntityKind, id: string | null) => {
  if (id === null) return
  if (!refs.some((ref) => ref.kind === kind && ref.id === id)) refs.push({ kind, id })
}

// The composite keys duplicate_key names in fieldName1 (the extension's CompositeKey: the key's
// names joined with ","; fieldValue1 joins its values the same way, as "T1,3"). duplicate_key has
// no csvRowNumber, so the client reads no row key for it.
const COMPOSITE_KEYS: Readonly<Record<string, string>> = {
  "stop_times.txt": "trip_id,stop_sequence",
  "shapes.txt": "shape_id,shape_pt_sequence",
  "calendar_dates.txt": "service_id,date",
}

// The id in a composite key's fieldValue1: the text before the last "," (the key's second value,
// a sequence number or a date, holds none; the id may).
const compositeKeyId = (value: unknown): string | null => {
  if (typeof value !== "string") return null
  const cut = value.lastIndexOf(",")
  return cut < 0 ? null : idText(value.slice(0, cut))
}

// The file a row-level notice is about: its filename column, else the code's file (ROW_FILES).
// null for a notice that is about no file.
export const noticeFilename = (row: NoticeRow): string | null =>
  row.filename || ROW_FILES[row.code] || null

// The notice's row entity from rowKey (the file's id column), if the client resolved the row.
const rowSubject = (row: NoticeRow, refs: EntityRef[]) => {
  const filename = noticeFilename(row)
  const file = filename ? FILE_ENTITIES[filename] : undefined
  if (!file || !row.rowKey) return
  pushUnique(refs, file.kind, idText(row.rowKey[file.column]))
}

// The entities a notice is about, primary first. Empty for file-level and feed-level notices,
// and for row-level notices whose row could not be resolved.
export const noticeSubjects = (row: NoticeRow): EntityRef[] => {
  const rule = NOTICE_SUBJECTS[row.code]
  const fields = noticeFields(row)
  const refs: EntityRef[] = []
  if (!rule) {
    // A code this table does not know (a newer extension): its id fields, else its row.
    for (const [name, kind] of ID_FIELDS) pushUnique(refs, kind, idText(fields[name]))
    if (refs.length === 0) rowSubject(row, refs)
    return refs
  }
  if ("fields" in rule) {
    for (const [name, kind] of rule.fields) pushUnique(refs, kind, idText(fields[name]))
  } else if ("row" in rule) {
    rowSubject(row, refs)
  } else if ("key" in rule) {
    const filename = typeof fields.filename === "string" ? fields.filename : ""
    const file = FILE_ENTITIES[filename]
    const composite = COMPOSITE_KEYS[filename]
    if (file && fields.fieldName1 === file.column) {
      pushUnique(refs, file.kind, idText(fields.fieldValue1))
    } else if (file && composite !== undefined && fields.fieldName1 === composite) {
      pushUnique(refs, file.kind, compositeKeyId(fields.fieldValue1))
    } else {
      rowSubject(row, refs)
    }
  } else if ("entity" in rule) {
    const file = typeof fields.filename === "string" ? FILE_ENTITIES[fields.filename] : undefined
    if (file) pushUnique(refs, file.kind, idText(fields.entityId))
    if (refs.length === 0) rowSubject(row, refs)
  } else if ("list" in rule) {
    const [name, kind] = rule.list
    const text = idText(fields[name])
    if (text !== null) {
      for (const id of text.split(", ")) pushUnique(refs, kind, id === "" ? null : id)
    }
  }
  return refs
}

// A position value as GTFS writes it. The import reads rowKey from the validator's typed rows
// (stop_sequence 1, date 2026-12-01) and, for the rows the validator could not parse, from the CSV
// text; a recheck always from the CSV text (" 01", 20261201). So only a value the validator parses
// (an integer that fits its INTEGER column) is written the typed way; any other is left as text.
export const positionValue = (column: string, value: string | undefined): string => {
  const text = (value ?? "").trim()
  if (column === "date") return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text.replace(/-/g, "") : text
  if (column.endsWith("_sequence") && /^[+-]?\d+$/.test(text)) {
    const number = Number(text)
    if (number >= -(2 ** 31) && number < 2 ** 31) return String(number)
  }
  return text
}

// Which of its entity's rows a notice is about (ROW_POSITION_COLUMNS), when its subject is its
// row's entity: two notices with the same fields about two stop times of one trip are about two
// rows. "" when the notice's own fields name its subjects (the import reads no rowKey for those)
// and in the files whose rows are their own entities.
export const rowPosition = (row: NoticeRow): string => {
  const filename = noticeFilename(row)
  const columns = filename ? ROW_POSITION_COLUMNS[filename] : undefined
  const key = row.rowKey
  if (!columns || !key || noticeSubjects({ ...row, rowKey: undefined }).length > 0) return ""
  return columns.map((column) => positionValue(column, key[column])).join("\u0001")
}

// Every entity the notice names: its subjects, then the other id fields and the row's ids.
export const noticeMentions = (row: NoticeRow): EntityRef[] => {
  const refs = noticeSubjects(row)
  const fields = noticeFields(row)
  for (const [name, kind] of ID_FIELDS) pushUnique(refs, kind, idText(fields[name]))
  if (row.rowKey) {
    for (const [name, kind] of ROW_KEY_IDS) pushUnique(refs, kind, idText(row.rowKey[name]))
  }
  return refs
}

export const entityKey = (ref: EntityRef): string => `${ref.kind}:${ref.id}`

// The notice fields that say where a problem is: ids, places in a sequence, columns and files. The
// others quote what rows hold, and an edit of one row changes what the notices about others quote: a
// stop's name in fast_travel_between_far_stops.
const PLACE_FIELD =
  /Ids?[\dAB]?$|Sequence\d?$|[fF]ieldName\d?$|[fF]ilename$|^fieldValue\d$|^specifiedField$/

// Where a notice's problem is: two notices of the same place are the same problem, whatever values
// they quote and whichever of two rows they name first (stopId1 and stopId2 are in the order of the
// file, and an edited row moves to the top of the export). null when the notice names no entity.
export const noticePlace = (row: NoticeRow): string | null => {
  const subjects = noticeSubjects(row)
  if (subjects.length === 0) return null
  // The fields of each of its rows, by the end of their names: stopId1 goes with stopSequence1.
  const rows = new Map<string, string[]>()
  for (const [name, value] of Object.entries(noticeFields(row))) {
    if (!PLACE_FIELD.test(name)) continue
    const which = /[\dAB]$/.exec(name)?.[0] ?? ""
    const field = JSON.stringify([name.slice(0, name.length - which.length), value])
    rows.set(which, [...(rows.get(which) ?? []), field])
  }
  const places = [...rows.values()].map((fields) => JSON.stringify(fields.sort())).sort()
  return JSON.stringify([row.code, subjects.map(entityKey).sort(), rowPosition(row), places])
}

// "stop S1", "trip T1", ...: how the app names a subject in text.
export const subjectLabel = (ref: EntityRef): string => `${ref.kind} ${ref.id}`

// A notice code as a title: "stops_too_close" -> "Stops too close".
export const codeTitle = (code: string): string => {
  const words = code.replace(/_/g, " ").trim()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// Parses `kind:id` (the Validation page's `subject` search parameter); null when malformed.
export const parseEntityKey = (key: string): EntityRef | null => {
  const at = key.indexOf(":")
  if (at <= 0 || at === key.length - 1) return null
  const kind = key.slice(0, at)
  if (!["stop", "pathway", "route", "trip", "shape", "service"].includes(kind)) return null
  return { kind: kind as EntityKind, id: key.slice(at + 1) }
}

// Notice positions (indexes into `rows`) by subject key.
export const buildSubjectIndex = (rows: readonly NoticeRow[]): Map<string, number[]> => {
  const index = new Map<string, number[]>()
  rows.forEach((row, position) => {
    for (const ref of noticeSubjects(row)) {
      const key = entityKey(ref)
      const positions = index.get(key)
      if (positions) positions.push(position)
      else index.set(key, [position])
    }
  })
  return index
}
