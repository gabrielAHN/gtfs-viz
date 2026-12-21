// What the service tab's Calendar strip shows of the selected service: its dates, the weekdays it
// runs and its exception dates, read from the row the services table already uses (calendar.txt's
// columns and calendar_dates.txt's aggregates, edits included). Pure: a row in, text out.
import { DAY_LABELS } from "@/lib/gtfsDateUtils"

// More exception dates than this are folded into a count behind a "Show dates" toggle.
export const COLLAPSE_AFTER = 6

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]

// A GTFS date as its eight digits ("20260104"): the text as written, with dashes ("2026-01-04")
// or as a date the database returned. null for anything else.
export const gtfsDigits = (value: unknown): string | null => {
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null
    return value.toISOString().slice(0, 10).replace(/-/g, "")
  }
  if (typeof value !== "string" && typeof value !== "number") return null
  const text = String(value).trim()
  const match = /^(\d{4})-?(\d{2})-?(\d{2})(?:[T ].*)?$/.exec(text)
  return match ? `${match[1]}${match[2]}${match[3]}` : null
}

const parts = (digits: string) => ({
  year: Number(digits.slice(0, 4)),
  month: Number(digits.slice(4, 6)),
  day: Number(digits.slice(6, 8)),
})

// "4 Jan 2026"; null when the value is no date (or no such day: 20260229).
export const formatGtfsDate = (value: unknown): string | null => {
  const digits = gtfsDigits(value)
  if (!digits) return null
  const { year, month, day } = parts(digits)
  const date = new Date(Date.UTC(year, month - 1, day))
  if (date.getUTCFullYear() !== year || date.getUTCMonth() !== month - 1) return null
  if (date.getUTCDate() !== day) return null
  return `${day} ${MONTHS[month - 1]} ${year}`
}

// A GTFS date as the specification has it: eight ASCII digits (YYYYMMDD) of a real day. "20260229",
// "2026-12-31", "+0240101" and "2026010" are not.
export const isGtfsDate = (value: unknown): boolean =>
  typeof value === "string" && /^\d{8}$/.test(value.trim()) && formatGtfsDate(value) !== null

// "2026-01-04", for <time datetime>.
export const isoDate = (digits: string): string =>
  `${digits.slice(0, 4)}-${digits.slice(4, 6)}-${digits.slice(6, 8)}`

export type CalendarWeekday = {
  key: (typeof DAY_LABELS)[number][0]
  label: string
  // The service runs that day: calendar.txt says 1 (anything else, 2 included, is not running).
  on: boolean
  raw: unknown
}

export type ServiceCalendar = {
  // 8 digits when the value is a date, else the text as stored; null when empty. The exception
  // dates (added, removed) are as the feed has them.
  start: string | null
  end: string | null
  // No calendar.txt row: the service is made of calendar_dates.txt dates, `start` and `end` are its
  // first and last valid GTFS date (YYYYMMDD of a real day, in date order).
  datesOnly: boolean
  // Dates only and no listed date is a GTFS date: `start` and `end` are the first and last listed
  // values as the feed has them (sorted as text), not dates.
  datesAsWritten: boolean
  weekdays: CalendarWeekday[]
  // A calendar row with no weekday set to 1 (not for a dates-only service).
  runsOnNoDay: boolean
  added: string[]
  removed: string[]
  // calendar.txt's two dates as the feed has them (trimmed text; null when empty).
  written: { start_date: string | null; end_date: string | null }
}

const writtenText = (value: unknown): string | null => {
  if (value === null || value === undefined || value instanceof Date) return null
  const text = String(value).trim()
  return text === "" ? null : text
}

const clean = (value: unknown): string | null => {
  if (value === null || value === undefined) return null
  const digits = gtfsDigits(value)
  if (digits) return digits
  const text = String(value).trim()
  return text === "" ? null : text
}

// An exception date as listed: the text as the feed has it (trimmed). A value the database
// returned as a date, its 8 digits.
const listedText = (value: unknown): string | null => {
  if (value instanceof Date) return gtfsDigits(value)
  if (value === null || value === undefined) return null
  const text = String(value).trim()
  return text === "" ? null : text
}

// The key an exception date is matched by (a notice's value, a typed date, a listed date): the 8
// digits of a real day written 20261225 or 2026-12-25 (the validator's typed date), else the text
// itself (20261225T00, 2026-13-01).
export const exceptionDateKey = (value: unknown): string | null => {
  const text = listedText(value)
  if (text === null) return null
  const day = /^(\d{4})-?(\d{2})-?(\d{2})$/.exec(text)
  const digits = day ? `${day[1]}${day[2]}${day[3]}` : null
  return digits && formatGtfsDate(digits) ? digits : text
}

const dateList = (value: unknown): string[] =>
  value === null || value === undefined
    ? []
    : String(value)
        .split(",")
        .map(listedText)
        .filter((date): date is string => date !== null)
        .sort()

export const serviceCalendar = (service: Record<string, any>): ServiceCalendar => {
  const added = dateList(service.added_exception_dates)
  const removed = dateList(service.removed_exception_dates)
  const calendarStart = clean(service.start_date)
  const calendarEnd = clean(service.end_date)
  const datesOnly =
    calendarStart === null && calendarEnd === null && added.length + removed.length > 0
  const weekdays = DAY_LABELS.map(([key, label]) => ({
    key,
    label,
    on: Number(service[key] || 0) === 1,
    raw: service[key],
  }))
  // First and last date of a service with no calendar.txt row: only real GTFS dates count, in date
  // order (eight digits sort as dates). MIN/MAX of the text (first_exception_date) would pick
  // "2026-13-01" or "2026-12-25". With no valid date, the values as written.
  const exceptionDates = [...added, ...removed].sort()
  const valid = exceptionDates.filter(isGtfsDate)
  const datesAsWritten = datesOnly && valid.length === 0
  const firstLast = datesOnly ? (valid.length > 0 ? valid : exceptionDates) : []
  return {
    start: datesOnly ? (firstLast[0] ?? null) : calendarStart,
    end: datesOnly ? (firstLast[firstLast.length - 1] ?? null) : calendarEnd,
    datesOnly,
    datesAsWritten,
    weekdays,
    runsOnNoDay: !datesOnly && weekdays.every((day) => !day.on),
    added,
    removed,
    written: {
      start_date: writtenText(service.start_date),
      end_date: writtenText(service.end_date),
    },
  }
}

// Whether the exception dates are folded into a count (more than six in all).
export const collapsed = (calendar: ServiceCalendar): boolean =>
  calendar.added.length + calendar.removed.length > COLLAPSE_AFTER

// "3 added, 12 removed"; "No exception dates" when there are none.
export const exceptionCountText = (calendar: ServiceCalendar): string => {
  const parts = [
    calendar.added.length > 0 ? `${calendar.added.length} added` : null,
    calendar.removed.length > 0 ? `${calendar.removed.length} removed` : null,
  ].filter((part): part is string => part !== null)
  return parts.length > 0 ? parts.join(", ") : "No exception dates"
}
