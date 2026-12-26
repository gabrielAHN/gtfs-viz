// The fixes of a validation's notices: the edits gtfs_validation_fixes() of the gtfs extension works
// out from the feed's own data. The validation client reads them with the notices and keeps each one
// on its notice (NoticeRow.fix); the Edits page shows them and saves them (lib/duckdb/DataEditing/
// fixEdits.ts). Rows are named by their primary key, never by their place in a file.
import { noticeFields, noticeFilename, positionValue } from "./entities"
import type { NoticeRow } from "./report"

// One edit: a value to write, or a row to delete (field null).
export type FixEdit = {
  filename: string
  // The row's primary key as GTFS text (FIX_KEY_COLUMNS). Absent: the notice's own row, whose ids are
  // the notice's rowKey (the validator keeps no typed row for a value it could not read).
  key?: Record<string, string>
  field: string | null
  // null: empty.
  oldValue: string | null
  newValue: string | null
  // Where fixes of several notices meet in a value, the highest step holds all of them.
  step: number
}

export type NoticeFix = { description: string; edits: FixEdit[] }

// The files whose rows the app edits, and what tells their rows apart.
export const FIX_KEY_COLUMNS: Readonly<Record<string, readonly string[]>> = {
  "stops.txt": ["stop_id"],
  "pathways.txt": ["pathway_id"],
  "routes.txt": ["route_id"],
  "trips.txt": ["trip_id"],
  "stop_times.txt": ["trip_id", "stop_sequence"],
  "calendar.txt": ["service_id"],
}

// The stop_times.txt columns the app keeps edits of and exports (the gtfs extension's StopTimesView).
const STOP_TIMES_FIELDS: ReadonlySet<string> = new Set([
  "stop_id",
  "arrival_time",
  "departure_time",
  "stop_headsign",
  "pickup_type",
  "drop_off_type",
  "shape_dist_traveled",
])

// Whether the app can make an edit. It cannot change a row's own id or a shape; only a calendar.txt row
// is deleted on its own.
export const canEditInApp = (filename: string, field: string | null): boolean => {
  const key = FIX_KEY_COLUMNS[filename]
  if (!key) return false
  if (field === null) return filename === "calendar.txt"
  if (key.includes(field)) return false
  return filename !== "stop_times.txt" || STOP_TIMES_FIELDS.has(field)
}

const text = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value)

// A row of gtfs_validation_fixes().
export type FixRow = {
  step: unknown
  code: unknown
  notice: unknown
  filename: unknown
  csv_row_number: unknown
  field: unknown
  old_value: unknown
  new_value: unknown
  description: unknown
  // The row's key columns (FIX_KEY_COLUMNS), null when the validator kept no typed row.
  key: Record<string, string> | null
}

// A row of a file with its key, null when it is not known.
export type KeyedRow = Pick<FixRow, "filename" | "csv_row_number" | "key">

// A row's key from its ids, or null when one is not known. The app has a stop_sequence as an integer: 3
// for the 03 of a row read from the file, and another one for 0x10.
const keyFrom = (
  filename: string,
  ids: Record<string, string> | null | undefined,
): Record<string, string> | null => {
  if (!ids) return null
  const key: Record<string, string> = {}
  for (const column of FIX_KEY_COLUMNS[filename] ?? []) {
    let value = ids[column]
    if (column === "stop_sequence") {
      value = positionValue(column, value)
      if (String(Number(value) | 0) !== value) return null
    }
    if (value === undefined || value === "") return null
    key[column] = value
  }
  return key
}

// A row's key in one text, as duplicate_key writes it: "T1,3".
const keyText = (key: Record<string, string>) => Object.values(key).join(",")
const rowId = (filename: string, id: unknown) => `${filename}\u0000${id}`

// The ids (keyText) of a file's rows with a fix that the validator could not read, from their notices.
export const unreadIds = (
  filename: string,
  notices: readonly NoticeRow[],
  rows: readonly FixRow[],
): string[] => {
  const numbers = new Set<number | null>()
  for (const row of rows) if (!row.key) numbers.add(Number(row.csv_row_number))
  const ids = new Set<string>()
  if (numbers.size > 0)
    for (const notice of notices) {
      if (!numbers.has(notice.csvRowNumber) || noticeFilename(notice) !== filename) continue
      const key = keyFrom(filename, notice.rowKey)
      if (key) ids.add(keyText(key))
    }
  return [...ids]
}

// The keys two rows of a file have. The validator says so (duplicate_key) when it could read both; the
// key of a row it could not read is its notice's rowKey.
const sharedKeys = (notices: readonly NoticeRow[], rows: readonly KeyedRow[]): Set<string> => {
  const shared = new Set<string>()
  const numbers = new Map<string, number>()
  const see = (filename: string, ids: Record<string, string> | null | undefined, row: number) => {
    const key = keyFrom(filename, ids)
    if (!key) return
    const id = rowId(filename, keyText(key))
    if ((numbers.get(id) ?? row) !== row) shared.add(id)
    numbers.set(id, row)
  }
  for (const row of rows) see(text(row.filename) ?? "", row.key, Number(row.csv_row_number))
  for (const notice of notices) {
    const filename = noticeFilename(notice)
    if (!filename || !FIX_KEY_COLUMNS[filename]) continue
    if (notice.code === "duplicate_key")
      shared.add(rowId(filename, noticeFields(notice).fieldValue1))
    else if (notice.csvRowNumber !== null) see(filename, notice.rowKey, notice.csvRowNumber)
  }
  return shared
}

const noticeId = (code: unknown, notice: unknown) => `${text(code)}\u0000${text(notice)}`

// Sets `fix` on the notices from their rows of gtfs_validation_fixes(). A notice gets a fix only when the
// app can make every edit of it: half a fix fixes nothing. The app finds a row by its key, so it can edit
// neither of two rows with one key. `twins`: the rows the validator read that have one of the unreadIds.
export const attachFixes = (
  notices: readonly NoticeRow[],
  rows: readonly FixRow[],
  twins: readonly KeyedRow[] = [],
): number => {
  if (rows.length === 0) return 0
  const shared = sharedKeys(notices, [...rows, ...twins])
  const byNotice = new Map<string, FixRow[]>()
  for (const row of rows) {
    const id = noticeId(row.code, row.notice)
    const list = byNotice.get(id)
    if (list) list.push(row)
    else byNotice.set(id, [row])
  }
  let fixed = 0
  for (const notice of notices) {
    const list = byNotice.get(noticeId(notice.code, notice.notice))
    if (!list) continue
    const edits: FixEdit[] = []
    for (const row of list) {
      const filename = text(row.filename) ?? ""
      const field = text(row.field)
      if (!canEditInApp(filename, field)) break
      const ownRow =
        filename === noticeFilename(notice) && Number(row.csv_row_number) === notice.csvRowNumber
      if (!row.key && !ownRow) break
      const key = keyFrom(filename, row.key ?? notice.rowKey)
      if (key && shared.has(rowId(filename, keyText(key)))) break
      const edit: FixEdit = {
        filename,
        field,
        oldValue: text(row.old_value),
        newValue: text(row.new_value),
        step: Number(row.step),
      }
      if (row.key) edit.key = row.key
      edits.push(edit)
    }
    if (edits.length !== list.length) continue
    notice.fix = { description: text(list[0].description) ?? "", edits }
    fixed += 1
  }
  return fixed
}

export type KeyedEdit = Omit<FixEdit, "key"> & { key: Record<string, string> }

// The edits that fix a notice, each with its row's key, or null when the app cannot fix it.
export const fixEditsOf = (notice: NoticeRow): KeyedEdit[] | null => {
  if (!notice.fix?.edits.length) return null
  const edits: KeyedEdit[] = []
  for (const edit of notice.fix.edits) {
    const key = keyFrom(edit.filename, edit.key ?? notice.rowKey)
    if (!key) return null
    edits.push({ ...edit, key })
  }
  return edits
}

// Whether the app can fix a notice in the open feed, which does not have the files of `leftOut` (left
// out of the import).
export const isFixable = (notice: NoticeRow, leftOut: readonly string[]): boolean =>
  fixEditsOf(notice)?.every((edit) => !leftOut.includes(edit.filename)) ?? false

// What a validation read: the whole feed, or a part of it after fixes of the report were saved, or after an
// edit by hand.
export type FixSource = "whole feed" | "after fixes" | "after an edit"

// The codes whose fix can be a wrong answer from a part of the feed. A recheck has the edited rows and
// what their rules read, not the other ids and names, nor the stop times of the other trips.
const NEEDS_WHOLE_FEED: ReadonlySet<string> = new Set([
  // An exit gate becomes one-way unless a pathway leads to a stop that is not there.
  "bidirectional_exit_gate",
  // An id is replaced by the only similar one.
  "foreign_key_violation",
  // A route loses its continuous pickup when no other trip of it needs one.
  "forbidden_continuous_pickup_drop_off",
  // A headsign comes from where the route's other trips go.
  "missing_recommended_field",
  // A name in capitals is spelled as the feed's other names are, also where it is given to a platform or
  // moved in a route.
  "missing_stop_name",
  "mixed_case_recommended_field",
  "route_long_name_contains_short_name",
  "route_short_name_too_long",
  // A service without a weekday leaves calendar.txt when another service has one.
  "service_has_no_active_day_of_the_week",
  // A station loses its parent, and a parent becomes a station, when no trip stops there.
  "station_with_parent_station",
  "wrong_parent_location_type",
])

// The codes whose fix reads the stop times of its trip. A recheck has them all, and those of an unknown
// trip id that can be the trip's. But an edit by hand can make a trip id unknown, and then the stop times
// of a trip it is not about can be one more.
const NEEDS_WHOLE_TRIP: ReadonlySet<string> = new Set([
  "start_and_end_range_out_of_order",
  "stop_time_with_arrival_before_previous_departure_time",
  "trip_distance_exceeds_shape_distance",
  "trip_distance_exceeds_shape_distance_below_threshold",
])

// Whether a fix is known from what the validation read. The other codes' fixes read their own row only.
const isKnownFrom = (source: FixSource, code: string): boolean =>
  source === "whole feed" ||
  !(NEEDS_WHOLE_FEED.has(code) || (source === "after an edit" && NEEDS_WHOLE_TRIP.has(code)))

// The fix of a notice only a recheck has.
export const fixOfNew = (row: NoticeRow, source: FixSource): NoticeFix | undefined =>
  isKnownFrom(source, row.code) ? row.fix : undefined

const withFix = (row: NoticeRow, fix: NoticeFix | undefined): NoticeRow => {
  if (row.fix === fix || JSON.stringify(row.fix) === JSON.stringify(fix)) return row
  const next: NoticeRow = { ...row }
  if (fix) next.fix = fix
  else delete next.fix
  return next
}

// `fix` with the values to replace that `now` found: a saved fix can have changed one of them on the way
// to `fix`'s new value (the spaces around a name in capitals).
const withOldValues = (fix: NoticeFix, now: NoticeFix): NoticeFix => {
  const cell = ({ filename, key, field }: FixEdit) => JSON.stringify([filename, key, field])
  const values = new Map(now.edits.map((edit) => [cell(edit), edit.oldValue]))
  const edits = fix.edits.map((edit) => {
    const oldValue = values.get(cell(edit))
    return oldValue === undefined ? edit : { ...edit, oldValue }
  })
  return { ...fix, edits }
}

// A stored notice a recheck finds again, or is not about (`again` is `stored`). It takes the recheck's
// fix when that is known: the notice is the same, but what fixes it may read other rows, which the edit
// changed. Otherwise it has none after an edit by hand, until the whole feed is validated, and keeps its
// own after fixes: the extension gives a fix the same value whichever others are made first. The stored
// object itself when nothing changed.
export const withFixOf = (stored: NoticeRow, again: NoticeRow, source: FixSource): NoticeRow => {
  if (isKnownFrom(source, stored.code)) return withFix(stored, again.fix)
  if (source === "after an edit") return withFix(stored, undefined)
  if (again === stored || !stored.fix || !again.fix) return stored
  return withFix(stored, withOldValues(stored.fix, again.fix))
}

// Whether fixes of other notices can have waited until `row` was gone. An id that its file does not
// have can be a route's, stop's or trip's written differently, so its row can be one more of theirs.
// Of two rows with one key, only a person knows which is right. A parent that is no station yet cannot be
// the one that another stop's unknown parent_station means.
export const holdsBackFixes = (row: NoticeRow): boolean =>
  row.code === "duplicate_key" ||
  row.code === "wrong_parent_location_type" ||
  (row.code === "foreign_key_violation" &&
    ["routes.txt", "stops.txt", "trips.txt"].includes(String(noticeFields(row).parentFilename)))

// The parent files whose ids a fix writes as they are there.
const FIXED_PARENTS = /^(calendar|routes|shapes|stops|trips)\.txt/

// Whether a validation of the whole feed may find a fix of `row` that this one could not.
export const mayLackFix = (row: NoticeRow, source: FixSource): boolean => {
  if (isKnownFrom(source, row.code)) return false
  const { childFieldName, expectedLocationType, fieldName, parentFilename } = noticeFields(row)
  const filename = noticeFilename(row) ?? ""
  switch (row.code) {
    case "foreign_key_violation":
      return canEditInApp(filename, text(childFieldName)) && FIXED_PARENTS.test(`${parentFilename}`)
    case "missing_recommended_field":
      return fieldName === "trip_headsign"
    case "start_and_end_range_out_of_order":
      return filename === "stop_times.txt"
    case "wrong_parent_location_type":
      return Number(expectedLocationType) === 1
    default:
      return true
  }
}
