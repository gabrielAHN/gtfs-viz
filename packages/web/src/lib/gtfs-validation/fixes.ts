// The fixes of a validation's notices: the edits gtfs_validation_fixes() of the gtfs extension works
// out from the feed's own data. The validation client reads them with the notices and keeps each one
// on its notice (NoticeRow.fix); the Edits page shows them and saves them (lib/duckdb/DataEditing/
// fixEdits.ts). Rows are named by their primary key, never by their place in a file.
import { noticeFields, noticeFilename, positionValue } from "./entities"
import { cellsOf } from "./fileLines"
import type { NoticeRow } from "./report"

// One edit: a value to write, or a row to delete (field null).
export type FixEdit = {
  filename: string
  // The row's primary key as GTFS text (FIX_KEY_COLUMNS).
  key: Record<string, string>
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

// A row's key in one text: "T1,3".
const keyText = (key: Record<string, string>) => Object.values(key).join(",")

const noticeId = (code: unknown, notice: unknown) => `${text(code)}\u0000${text(notice)}`

// Whether two values are the same one written two ways: the validator leaves out the spaces and control
// characters (all that come before "!") around a value, and it and the app's tables write numbers and
// times their own way.
const AROUND = /^[^!-\uffff]+|[^!-\uffff]+$/g
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)(e[+-]?\d+)?$/i
const plainValue = (value: string | null) => {
  const text = (value ?? "").replace(AROUND, "")
  if (NUMBER.test(text)) return String(Number(text))
  return text.replace(/^0+(?=\d+:\d\d:\d\d$)/, "")
}
export const sameValue = (a: string | null, b: string | null) => plainValue(a) === plainValue(b)

// The ids (keyText) that the validator found on two rows, with their file: "stop_times.txt T1,3".
const repeatedIds = (notices: readonly NoticeRow[]): Set<string> =>
  new Set(
    notices
      .filter((notice) => notice.code === "duplicate_key")
      .map((notice) => `${noticeFilename(notice)} ${noticeFields(notice).fieldValue1}`),
  )

// `rowNumbers`: the validator's number of the row of each edit, the line that the row ends on.
export type NoticeWithFix = { notice: NoticeRow; fix: NoticeFix; rowNumbers: number[] }

// The notices' fixes, from their rows of gtfs_validation_fixes(): those the app can make every edit of, for
// half a fix fixes nothing. It needs the key of each row, and no other row with it. The validator keeps no
// typed row for one it could not read; the ids of the notice's own row are then its rowKey.
export const fixesOf = (
  notices: readonly NoticeRow[],
  rows: readonly FixRow[],
): NoticeWithFix[] => {
  const byNotice = new Map<string, FixRow[]>()
  for (const row of rows) {
    const id = noticeId(row.code, row.notice)
    const list = byNotice.get(id)
    if (list) list.push(row)
    else byNotice.set(id, [row])
  }
  const repeated = repeatedIds(notices)
  const fixes: NoticeWithFix[] = []
  for (const notice of notices) {
    const list = byNotice.get(noticeId(notice.code, notice.notice))
    if (!list) continue
    const edits: FixEdit[] = []
    const rowNumbers: number[] = []
    for (const row of list) {
      const filename = text(row.filename) ?? ""
      const field = text(row.field)
      const rowNumber = Number(row.csv_row_number)
      const ownRow = filename === noticeFilename(notice) && rowNumber === notice.csvRowNumber
      const key = keyFrom(filename, row.key ?? (ownRow ? notice.rowKey : null))
      if (!key || !canEditInApp(filename, field)) break
      if (repeated.has(`${filename} ${keyText(key)}`)) break
      edits.push({
        filename,
        key,
        field,
        oldValue: text(row.old_value),
        newValue: text(row.new_value),
        step: Number(row.step),
      })
      rowNumbers.push(rowNumber)
    }
    if (edits.length !== list.length) continue
    fixes.push({ notice, fix: { description: text(list[0].description) ?? "", edits }, rowNumbers })
  }
  return fixes
}

// What fixes edit, by file: the ids (keyText) of the rows, and the fields.
export type EditedCells = { ids: Set<string>; fields: Set<string> }
export const editedCells = (fixes: readonly NoticeWithFix[]): Map<string, EditedCells> => {
  const cells = new Map<string, EditedCells>()
  for (const { fix } of fixes)
    for (const { filename, key, field } of fix.edits) {
      const inFile = cells.get(filename) ?? { ids: new Set(), fields: new Set() }
      cells.set(filename, inFile)
      inFile.ids.add(keyText(key))
      if (field !== null) inFile.fields.add(field)
    }
  return cells
}

// A row that the app finds by its id: its cells as they come in the file, and the values of its id and of the
// edited fields by their name.
export type AppRow = {
  cells: readonly (string | null)[]
  values: Readonly<Record<string, unknown>>
}

// What a file has for its edits: the rows that the app finds, by their id (keyText), and the lines
// (linesToRead) by their number.
export type FileRows = {
  rows: ReadonlyMap<string, AppRow>
  lines: ReadonlyMap<number, string>
}

// The lines that a row takes when it ends on line `last`: a line break in a value is one more.
const linesOfRow = ({ cells }: AppRow, last: number): number[] => {
  let first = last
  for (const cell of cells) if (cell?.includes("\n")) first -= cell.split("\n").length - 1
  return Array.from({ length: last - first + 1 }, (_, i) => first + i)
}

// The lines of a file that its edited rows are on, for attachFixes.
export const linesToRead = (
  fixes: readonly NoticeWithFix[],
  filename: string,
  rows: FileRows["rows"],
): Set<number> => {
  const numbers = new Set<number>()
  for (const { fix, rowNumbers } of fixes)
    for (const [i, edit] of fix.edits.entries()) {
      const row = edit.filename === filename ? rows.get(keyText(edit.key)) : undefined
      if (row) for (const number of linesOfRow(row, rowNumbers[i])) numbers.add(number)
    }
  return numbers
}

// Whether a row of the app is the one that ends on line `last`.
const isOnLine = (row: AppRow, lines: FileRows["lines"], last: number): boolean => {
  const text = linesOfRow(row, last).map((number) => lines.get(number) ?? "")
  const cells = cellsOf(text.join("\n").replace(/\r$/, ""))
  const count = Math.max(cells.length, row.cells.length)
  for (let i = 0; i < count; i++) if ((cells[i] ?? "") !== (row.cells[i] ?? "")) return false
  return true
}

// Sets `fix` on the notices whose rows the app finds by their ids. `files`: what the files with edits have.
// The row with the id must be the very row that the validator means: when two have it, the import can lose
// that one and keep the other, which the validator could not read. And as the two can read a broken line in
// two ways, it must have the value that the fix replaces.
export const attachFixes = (
  fixes: readonly NoticeWithFix[],
  files: ReadonlyMap<string, FileRows>,
): void => {
  for (const { notice, fix, rowNumbers } of fixes) {
    const found = fix.edits.every(({ filename, key, field, oldValue }, i) => {
      const file = files.get(filename)
      const row = file?.rows.get(keyText(key))
      if (!file || !row || !isOnLine(row, file.lines, rowNumbers[i])) return false
      return field === null || sameValue(text(row.values[field]), oldValue)
    })
    if (found) notice.fix = fix
  }
}

// The edits that fix a notice, or null when the app cannot fix it.
export const fixEditsOf = (notice: NoticeRow): FixEdit[] | null => notice.fix?.edits ?? null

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
