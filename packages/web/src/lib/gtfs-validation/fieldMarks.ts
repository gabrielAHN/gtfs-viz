// Which field a notice is about, for the route views: the end date an expired_calendar is about, the
// weekdays of a service that runs on none, the colour of a route whose colours do not contrast. A
// link's landing marks that field (data-notice-highlight) so the screen shows the data at fault.
// Pure: stored notices in (their code and the extension's notice fields), fields out.
import { noticeFields, noticeFilename, type EntityRef } from "./entities"
import type { NoticeFocus } from "./noticeFocus"
import type { NoticeRow, Severity } from "./report"
import { gtfsDigits, formatGtfsDate } from "@/lib/serviceCalendar"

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

export type CalendarMarks = {
  code: string
  severity: Severity
  fields: ReadonlySet<CalendarField>
  // Exception dates (8 digits) to mark in the lists, and the dates of a gap.
  dates: ReadonlySet<string>
  gaps: readonly ServiceGap[]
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

const exceptionDate = (notice: NoticeRow, fields: Record<string, unknown>): string | null => {
  const key = notice.rowKey?.date
  if (key !== undefined) return gtfsDigits(key)
  if (text(fields.fieldName) === "date") return gtfsDigits(fields.fieldValue)
  return null
}

type Found = { fields: CalendarField[]; dates: string[]; gaps: ServiceGap[] }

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
    return field ? { ...none, fields: [field] } : none
  }
  if (file === "calendar_dates.txt") {
    if (column === "service_id") return { ...none, fields: ["service_id"] }
    if (column === "date" || column === "exception_type") {
      const date = exceptionDate(notice, fields)
      return { ...none, fields: ["exceptions"], dates: date ? [date] : [] }
    }
    if (column === "service_id,date") {
      // duplicate_key's composite key: its values are "<service_id>,<date>".
      const value = text(fields.fieldValue1)
      const date = value ? gtfsDigits(value.slice(value.lastIndexOf(",") + 1)) : null
      return { ...none, fields: ["exceptions"], dates: date ? [date] : [] }
    }
  }
  return none
}

// The calendar fields the notices (all of one code, about one service) are about; null when they
// name none the strip shows.
export const calendarMarks = (notices: readonly NoticeRow[]): CalendarMarks | null => {
  if (notices.length === 0) return null
  const fields = new Set<CalendarField>()
  const dates = new Set<string>()
  const gaps: ServiceGap[] = []
  for (const notice of notices) {
    const found = calendarFound(notice)
    found.fields.forEach((field) => fields.add(field))
    found.dates.forEach((date) => dates.add(date))
    for (const gap of found.gaps) {
      if (!gaps.some((seen) => seen.start === gap.start && seen.end === gap.end)) gaps.push(gap)
    }
  }
  if (fields.size === 0 && dates.size === 0 && gaps.length === 0) return null
  return { code: notices[0].code, severity: markSeverity(notices), fields, dates, gaps }
}

// ---- the route's fields ------------------------------------------------------------------------

export type RouteMarks = {
  code: string
  severity: Severity
  // routes.txt columns ("route_color", "route_short_name", ...).
  fields: ReadonlySet<string>
}

const routeFound = (notice: NoticeRow): string[] => {
  const fields = noticeFields(notice)
  switch (notice.code) {
    case "route_color_contrast":
      return ["route_color", "route_text_color"]
    case "route_short_name_too_long":
      return ["route_short_name"]
    case "route_long_name_contains_short_name":
    case "route_both_short_and_long_name_missing":
      return ["route_long_name", "route_short_name"]
    case "same_name_and_description_for_route": {
      const named = text(fields.specifiedField)
      return named === "route_long_name" || named === "route_short_name"
        ? [named, "route_desc"]
        : ["route_desc"]
    }
    case "duplicate_route_name":
      return [
        text(fields.routeShortName) ? "route_short_name" : null,
        text(fields.routeLongName) ? "route_long_name" : null,
      ].filter((name): name is string => name !== null)
    case "inconsistent_route_type_for_block_id":
      return ["route_type"]
  }
  // A row-level notice: the column of the row it names, in routes.txt.
  if (fileOf(notice, fields) !== "routes.txt") return []
  const column = columnOf(fields)
  return column && /^[a-z][a-z0-9_]*$/.test(column) ? [column] : []
}

// The route fields the notices (all of one code, about one route) are about; null when they name none.
export const routeMarks = (notices: readonly NoticeRow[]): RouteMarks | null => {
  if (notices.length === 0) return null
  const fields = new Set<string>()
  for (const notice of notices) routeFound(notice).forEach((name) => fields.add(name))
  if (fields.size === 0) return null
  return { code: notices[0].code, severity: markSeverity(notices), fields }
}
