// The fixes of a validation's notices: the edits gtfs_validation_fixes() of the gtfs extension works
// out from the feed's own data. The validation client reads them with the notices and keeps each one
// on its notice (NoticeRow.fix); the Edits page shows them and saves them (lib/duckdb/DataEditing/
// fixEdits.ts). Rows are named by their primary key, never by their place in a file.
import { noticeFields, noticeFilename } from "./entities"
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

// Whether the app can make an edit. It cannot change a row's own id, a shape, or one of two rows with
// the same id; only a calendar.txt row is deleted on its own.
export const canEditInApp = (filename: string, field: string | null): boolean => {
  const key = FIX_KEY_COLUMNS[filename]
  if (!key) return false
  if (field === null) return filename === "calendar.txt"
  if (key.includes(field)) return false
  return filename !== "stop_times.txt" || STOP_TIMES_FIELDS.has(field)
}

const text = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value)

// Sets `fix` on the notices from rows of gtfs_validation_fixes() (FixRow). A notice gets a fix only
// when the app can make every edit of it: half a fix fixes nothing.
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

const noticeId = (code: unknown, notice: unknown) => `${text(code)}\u0000${text(notice)}`

export const attachFixes = (notices: readonly NoticeRow[], rows: readonly FixRow[]): number => {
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
        filename === noticeFilename(notice) &&
        notice.csvRowNumber !== null &&
        Number(row.csv_row_number) === notice.csvRowNumber
      if (!row.key && !ownRow) break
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

const keyOf = (notice: NoticeRow, edit: FixEdit): Record<string, string> | null => {
  const from = edit.key ?? notice.rowKey
  if (!from) return null
  const key: Record<string, string> = {}
  for (const column of FIX_KEY_COLUMNS[edit.filename] ?? []) {
    const value = from[column]
    if (value === undefined || value === "") return null
    key[column] = value
  }
  return key
}

export type KeyedEdit = Omit<FixEdit, "key"> & { key: Record<string, string> }

// The edits that fix a notice, each with its row's key, or null when the app cannot fix it.
export const fixEditsOf = (notice: NoticeRow): KeyedEdit[] | null => {
  if (!notice.fix?.edits.length) return null
  const edits: KeyedEdit[] = []
  for (const edit of notice.fix.edits) {
    const key = keyOf(notice, edit)
    if (!key) return null
    edits.push({ ...edit, key })
  }
  return edits
}

// Whether the app can fix a notice in the open feed, which does not have the files of `leftOut` (left
// out of the import).
export const isFixable = (notice: NoticeRow, leftOut: readonly string[]): boolean =>
  fixEditsOf(notice)?.every((edit) => !leftOut.includes(edit.filename)) ?? false

// The codes whose fix can be a wrong answer from a part of the feed. A recheck has the edited rows and
// what their rules read, not the other ids, nor the stop times of the other trips.
const NEEDS_WHOLE_FEED: ReadonlySet<string> = new Set([
  // An id is replaced by the only similar one.
  "foreign_key_violation",
  // A route loses its continuous pickup when no other trip of it needs one.
  "forbidden_continuous_pickup_drop_off",
  // A headsign comes from where the route's other trips go.
  "missing_recommended_field",
  // A name in capitals is spelled as the feed's other names are.
  "mixed_case_recommended_field",
  // A parent becomes a station when no trip stops there.
  "wrong_parent_location_type",
])

const sameFix = (a: NoticeFix | undefined, b: NoticeFix | undefined) =>
  a === b || JSON.stringify(a) === JSON.stringify(b)

// The fix of a notice only a recheck has. `partial`: the recheck read a part of the feed.
export const fixOfNew = (row: NoticeRow, partial: boolean): NoticeFix | undefined =>
  partial && NEEDS_WHOLE_FEED.has(row.code) ? undefined : row.fix

const withFix = (row: NoticeRow, fix: NoticeFix | undefined): NoticeRow => {
  if (sameFix(row.fix, fix)) return row
  const next: NoticeRow = { ...row }
  if (fix) next.fix = fix
  else delete next.fix
  return next
}

// A stored notice a recheck finds again, with the recheck's fix: the notice is the same, but what
// fixes it may read other rows, which the edit changed. The stored object itself when nothing changed.
export const withFixOf = (stored: NoticeRow, again: NoticeRow, partial: boolean): NoticeRow =>
  partial && NEEDS_WHOLE_FEED.has(stored.code) ? stored : withFix(stored, again.fix)

// A stored notice after an edit by hand. What a fix that needs the whole feed reads can be anywhere in
// it, so the edit may have changed that: the notice has none until the whole feed is validated.
export const withoutOldFix = (row: NoticeRow): NoticeRow =>
  NEEDS_WHOLE_FEED.has(row.code) ? withFix(row, undefined) : row

// Whether a notice says that an id of a route, a stop or a trip is not in its file.
export const isUnknownId = (row: NoticeRow): boolean =>
  row.code === "foreign_key_violation" &&
  ["routes.txt", "stops.txt", "trips.txt"].includes(String(noticeFields(row).parentFilename))

// The codes that have no fix while such an id can be the notice's trip, route or stop written
// differently: its row can be one more of theirs (gtfs_vf_rows_known in the gtfs extension).
const WAITS_FOR_IDS: ReadonlySet<string> = new Set([
  "bidirectional_exit_gate",
  "forbidden_continuous_pickup_drop_off",
  "missing_recommended_field",
  "station_with_parent_station",
  "stop_time_with_arrival_before_previous_departure_time",
  "trip_distance_exceeds_shape_distance",
  "trip_distance_exceeds_shape_distance_below_threshold",
  "wrong_parent_location_type",
])

export const canWaitForIds = (row: NoticeRow): boolean => !row.fix && WAITS_FOR_IDS.has(row.code)

// Whether only a validation of the whole feed can tell the fix of `row`: it has none, but one of
// `others`, the same notice before the recheck and in it, does.
export const lacksFix = (row: NoticeRow, ...others: NoticeRow[]): boolean =>
  !row.fix && NEEDS_WHOLE_FEED.has(row.code) && others.some((other) => other.fix)
