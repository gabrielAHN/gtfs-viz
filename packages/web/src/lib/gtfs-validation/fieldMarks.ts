// Which field a notice is about, for the route views: the end date an expired_calendar is about, the
// weekdays of a service that runs on none, the colour of a route whose colours do not contrast. A
// link's landing marks that field (data-notice-highlight) so the screen shows the data at fault.
// Pure: stored notices in (their code and the extension's notice fields), fields out.
import { noticeFields, noticeFilename, type EntityRef } from "./entities"
import type { NoticeFocus } from "./noticeFocus"
import type { NoticeRow, Severity } from "./report"
import {
  exceptionDateKey,
  gtfsDigits,
  formatGtfsDate,
  isGtfsDate,
  type ServiceCalendar,
} from "@/lib/serviceCalendar"

const sameRef = (a: EntityRef, b: EntityRef) => a.kind === b.kind && a.id === b.id

// The notices to mark on arrival: those of the linked code about this subject, when the link was
// for this subject (a different subject, a code with no notice about it: nothing).
export const noticesAtFault = (
  notices: readonly NoticeRow[],
  focus: NoticeFocus | null,
  subject: EntityRef,
): NoticeRow[] =>
  !focus || !sameRef(focus.subject, subject)
    ? []
    : notices.filter((notice) => notice.code === focus.code)

const RANK: Record<string, number> = { ERROR: 0, WARNING: 1, INFO: 2 }

// The worst severity of the notices (an unknown one reads as INFO).
export const markSeverity = (notices: readonly NoticeRow[]): Severity => {
  let worst: Severity = "INFO"
  for (const notice of notices) {
    const severity = (notice.severity in RANK ? notice.severity : "INFO") as Severity
    if (RANK[severity] < RANK[worst]) worst = severity
  }
  return worst
}

const text = (value: unknown): string | null =>
  typeof value === "string" && value.trim() !== ""
    ? value.trim()
    : typeof value === "number" && Number.isFinite(value)
      ? String(value)
      : null

// The file a notice's row is in: its filename, else the notice's own (a foreign key names its
// child file).
const fileOf = (notice: NoticeRow, fields: Record<string, unknown>): string | null =>
  noticeFilename(notice) ?? text(fields.filename) ?? text(fields.childFilename)

// The column a row-level notice names: fieldName (most), fieldName1 (duplicate_key), childFieldName
// (foreign_key_violation).
const columnOf = (fields: Record<string, unknown>): string | null =>
  text(fields.fieldName) ?? text(fields.fieldName1) ?? text(fields.childFieldName)

// ---- the service's calendar ------------------------------------------------------------------

export const WEEKDAY_KEYS = [
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
  "sunday",
] as const

// What the Calendar strip shows, and so what a notice can mark: the id, the two dates (a dates-only
// service's first and last date), the seven weekdays (each, or the row of them), the exception
// dates (the row, and each date) and a gap between two dates.
export type CalendarField =
  | "service_id"
  | "start_date"
  | "end_date"
  | "dates"
  | "weekdays"
  | (typeof WEEKDAY_KEYS)[number]
  | "exceptions"

export type ServiceGap = { start: string; end: string; days: number | null }

// A value a notice names in a calendar file, as the feed has it: where the strip cannot show it (a
// date that is no date, a calendar_dates.txt row its lists leave out) it is shown as written.
export type CalendarWritten = {
  file: "calendar.txt" | "calendar_dates.txt"
  // The file's row number (null for a notice found by rechecking edits, or without one).
  row: number | null
  column: string
  value: string
  // calendar_dates.txt: the row's date as written, when known.
  date: string | null
}

export type CalendarMarks = {
  code: string
  severity: Severity
  fields: ReadonlySet<CalendarField>
  // Exception dates to mark in the lists (8 digits, or the text as written when it is no date),
  // and the dates of a gap.
  dates: ReadonlySet<string>
  gaps: readonly ServiceGap[]
  written: readonly CalendarWritten[]
}

const CALENDAR_COLUMNS: Readonly<Record<string, CalendarField>> = {
  service_id: "service_id",
  start_date: "start_date",
  end_date: "end_date",
  monday: "monday",
  tuesday: "tuesday",
  wednesday: "wednesday",
  thursday: "thursday",
  friday: "friday",
  saturday: "saturday",
  sunday: "sunday",
}

// An exception date as written (null when the notice does not say): the value a notice about the
// date column names, else the row's key (the validator's typed date for a valid one).
const writtenDate = (notice: NoticeRow, fields: Record<string, unknown>): string | null => {
  if (text(fields.fieldName) === "date" && text(fields.fieldValue) !== null)
    return text(fields.fieldValue)
  const key = notice.rowKey?.date
  if (key !== undefined) return text(key)
  return null
}

// The key a date is matched by in the lists of the strip: 8 digits of a real day, or the text.
const listedDate = (date: string | null): string | null => (date ? exceptionDateKey(date) : null)

const exceptionDate = (notice: NoticeRow, fields: Record<string, unknown>): string | null =>
  listedDate(writtenDate(notice, fields))

type Found = {
  fields: CalendarField[]
  dates: string[]
  gaps: ServiceGap[]
  written?: CalendarWritten[]
}

const writtenOf = (
  notice: NoticeRow,
  fields: Record<string, unknown>,
  file: CalendarWritten["file"],
  column: string,
): CalendarWritten[] => {
  const value = text(fields.fieldValue)
  if (value === null) return []
  const number = notice.csvRowNumber ?? fields.csvRowNumber
  const row = notice.origin === "edit" || typeof number !== "number" ? null : number
  const date = file === "calendar_dates.txt" ? writtenDate(notice, fields) : null
  return [{ file, row, column, value, date }]
}

const calendarFound = (notice: NoticeRow): Found => {
  const fields = noticeFields(notice)
  const none: Found = { fields: [], dates: [], gaps: [] }
  switch (notice.code) {
    case "expired_calendar":
    case "service_extends_far_in_the_future":
      return { ...none, fields: ["end_date"] }
    case "service_has_no_active_day_of_the_week":
      return { ...none, fields: ["weekdays"] }
    case "big_gap_in_service": {
      const start = gtfsDigits(fields.gapStartDate)
      const end = gtfsDigits(fields.gapEndDate)
      if (!start || !end || !formatGtfsDate(start) || !formatGtfsDate(end)) {
        return { ...none, fields: ["dates"] }
      }
      const days = typeof fields.gapDurationDays === "number" ? fields.gapDurationDays : null
      return { fields: [], dates: [start, end], gaps: [{ start, end, days }] }
    }
    case "start_and_end_range_out_of_order":
    case "start_and_end_range_equal": {
      if (fileOf(notice, fields) !== "calendar.txt") return none
      const named = [text(fields.startFieldName), text(fields.endFieldName)]
      return {
        ...none,
        fields: named.filter(
          (name): name is "start_date" | "end_date" => name === "start_date" || name === "end_date",
        ),
      }
    }
  }
  // A row-level notice: the column of the row it names, in a calendar file.
  const file = fileOf(notice, fields)
  const column = columnOf(fields)
  if (file === "calendar.txt") {
    const field = column ? CALENDAR_COLUMNS[column] : undefined
    if (!field) return none
    const written =
      field === "start_date" || field === "end_date"
        ? writtenOf(notice, fields, "calendar.txt", field)
        : []
    return { ...none, fields: [field], written }
  }
  if (file === "calendar_dates.txt") {
    if (column === "service_id") return { ...none, fields: ["service_id"] }
    if (column === "date" || column === "exception_type") {
      const date = exceptionDate(notice, fields)
      return {
        ...none,
        fields: ["exceptions"],
        dates: date ? [date] : [],
        written: writtenOf(notice, fields, "calendar_dates.txt", column),
      }
    }
    if (column === "service_id,date") {
      // duplicate_key's composite key: its values are "<service_id>,<date>".
      const value = text(fields.fieldValue1)
      const date = value ? exceptionDateKey(value.slice(value.lastIndexOf(",") + 1)) : null
      return { ...none, fields: ["exceptions"], dates: date ? [date] : [] }
    }
  }
  return none
}

// The dates (8 digits) among `dates` that fall inside a gap, both ends included, once each: for
// big_gap_in_service the removed exception dates (calendar_dates exception_type 2) that make the gap.
export const datesInGaps = (gaps: readonly ServiceGap[], dates: readonly string[]): string[] => {
  const found: string[] = []
  for (const gap of gaps) {
    const [from, to] = [gtfsDigits(gap.start), gtfsDigits(gap.end)].sort() as [string, string]
    if (!from || !to) continue
    for (const date of dates) {
      const digits = gtfsDigits(date)
      if (digits && digits >= from && digits <= to && !found.includes(digits)) found.push(digits)
    }
  }
  return found
}

// The calendar fields the notices (all of one code, about one service) are about; null when they
// name none the strip shows.
export const calendarMarks = (notices: readonly NoticeRow[]): CalendarMarks | null => {
  if (notices.length === 0) return null
  const fields = new Set<CalendarField>()
  const dates = new Set<string>()
  const gaps: ServiceGap[] = []
  const written: CalendarWritten[] = []
  for (const notice of notices) {
    const found = calendarFound(notice)
    found.fields.forEach((field) => fields.add(field))
    found.dates.forEach((date) => dates.add(date))
    for (const entry of found.written ?? []) {
      const same = (seen: CalendarWritten) =>
        seen.file === entry.file &&
        seen.row === entry.row &&
        seen.column === entry.column &&
        seen.value === entry.value
      if (!written.some(same)) written.push(entry)
    }
    for (const gap of found.gaps) {
      if (!gaps.some((seen) => seen.start === gap.start && seen.end === gap.end)) gaps.push(gap)
    }
  }
  if (fields.size === 0 && dates.size === 0 && gaps.length === 0) return null
  return { code: notices[0].code, severity: markSeverity(notices), fields, dates, gaps, written }
}

// The listed exception dates (as the feed has them) to mark: those a notice names, matched by
// exceptionDateKey, and for a gap the removed dates inside it (what makes the gap).
export const markedExceptionDates = (
  calendar: ServiceCalendar,
  marks: CalendarMarks | null,
): string[] => {
  if (!marks) return []
  const wanted = new Set([...marks.dates, ...datesInGaps(marks.gaps, calendar.removed)])
  return [...calendar.added, ...calendar.removed].filter((date) => {
    const key = exceptionDateKey(date)
    return key !== null && wanted.has(key)
  })
}

// Dates only, no listed date a GTFS date: First/Last date are listed values as written; each is marked
// when a notice names that value (a valid First/Last date is not marked for another date's notice).
export const datesOnlyMarked = (
  calendar: ServiceCalendar,
  marks: CalendarMarks | null,
): { start_date: boolean; end_date: boolean } => {
  const none = { start_date: false, end_date: false }
  if (!marks || !calendar.datesAsWritten) return none
  const named = new Set(markedExceptionDates(calendar, marks).map(exceptionDateKey))
  const is = (value: string | null) => value !== null && named.has(exceptionDateKey(value))
  return { start_date: is(calendar.start), end_date: is(calendar.end) }
}

export type CalendarAsWritten = {
  // calendar.txt's dates to show as written: the marked ones the strip cannot show as a date.
  dates: Partial<Record<"start_date" | "end_date", string>>
  // calendar_dates.txt rows a notice names that the lists of added and removed dates leave out.
  rows: CalendarWritten[]
}

// What the strip shows as written, beside what it shows as dates. A marked calendar.txt date is
// shown as the feed has it when it is no GTFS date (20240230, 2026-12-31, +0240101) and it is still
// the row's value; a calendar_dates.txt row a notice names is listed with its row when the lists
// do not show its date (exception_type 3, a date missing from the notice).
export const calendarAsWritten = (
  calendar: ServiceCalendar,
  marks: CalendarMarks | null,
): CalendarAsWritten => {
  const shown: CalendarAsWritten = { dates: {}, rows: [] }
  if (!marks) return shown
  const listed = new Set([...calendar.added, ...calendar.removed].map(exceptionDateKey))
  for (const entry of marks.written ?? []) {
    if (entry.file === "calendar.txt") {
      const column = entry.column as "start_date" | "end_date"
      if (calendar.datesOnly || calendar.written?.[column] !== entry.value) continue
      if (!isGtfsDate(entry.value)) shown.dates[column] = entry.value
      continue
    }
    const date = listedDate(entry.date)
    if (date !== null && listed.has(date)) continue
    shown.rows.push(entry)
  }
  return shown
}

// ---- the route's fields ------------------------------------------------------------------------

export type RouteMarks = {
  code: string
  severity: Severity
  // routes.txt columns ("route_color", "route_short_name", ...).
  fields: ReadonlySet<string>
  // The value the notice carries for a column (the feed's text), for a route object that lacks the
  // column or has it empty. Only columns whose value the notice has.
  values: Readonly<Record<string, string>>
}

// What a notice carries as a value: text or a number as text; an empty or absent one is none.
const carried = (value: unknown): string | null =>
  typeof value === "string"
    ? value === ""
      ? null
      : value
    : typeof value === "number"
      ? String(value)
      : null

// The validator writes colours as #RRGGBB; GTFS (and the route's own column) as RRGGBB.
const hexColour = (value: unknown): string | null => carried(value)?.replace(/^#/, "") ?? null

type RouteFound = Array<readonly [column: string, value: string | null]>

const routeFound = (notice: NoticeRow): RouteFound => {
  const fields = noticeFields(notice)
  switch (notice.code) {
    case "route_color_contrast":
      return [
        ["route_color", hexColour(fields.routeColor)],
        ["route_text_color", hexColour(fields.routeTextColor)],
      ]
    case "route_short_name_too_long":
      return [["route_short_name", carried(fields.routeShortName)]]
    case "route_long_name_contains_short_name":
      return [
        ["route_long_name", carried(fields.routeLongName)],
        ["route_short_name", carried(fields.routeShortName)],
      ]
    case "route_both_short_and_long_name_missing":
      return [
        ["route_long_name", null],
        ["route_short_name", null],
      ]
    case "same_name_and_description_for_route": {
      const named = text(fields.specifiedField)
      const desc = carried(fields.routeDesc)
      return named === "route_long_name" || named === "route_short_name"
        ? [
            [named, desc],
            ["route_desc", desc],
          ]
        : [["route_desc", desc]]
    }
    case "duplicate_route_name":
      return [
        ["route_short_name", carried(fields.routeShortName)] as const,
        ["route_long_name", carried(fields.routeLongName)] as const,
      ].filter(([, value]) => value !== null)
    case "inconsistent_route_type_for_block_id":
      return [["route_type", null]]
  }
  // A row-level notice: the column of the row it names, in routes.txt, with the value it names.
  if (fileOf(notice, fields) !== "routes.txt") return []
  const column = columnOf(fields)
  if (!column || !/^[a-z][a-z0-9_]*$/.test(column)) return []
  return [[column, carried(fields.fieldValue) ?? carried(fields.fieldValue1)]]
}

// The route fields the notices (all of one code, about one route) are about; null when they name none.
export const routeMarks = (notices: readonly NoticeRow[]): RouteMarks | null => {
  if (notices.length === 0) return null
  const fields = new Set<string>()
  const values: Record<string, string> = {}
  for (const notice of notices) {
    for (const [column, value] of routeFound(notice)) {
      fields.add(column)
      if (value !== null && !(column in values)) values[column] = value
    }
  }
  if (fields.size === 0) return null
  return { code: notices[0].code, severity: markSeverity(notices), fields, values }
}
