// The selected service's calendar, under its banner: start and end date, the weekdays it runs and
// its added and removed exception dates (more than six folded into a count behind "Show dates"). A
// service made only of calendar_dates.txt shows its first and last date and says so. Arriving from
// a calendar notice (expired_calendar, big_gap_in_service, ...), the field at fault is marked; a
// value at fault the strip cannot show as a date (2026-12-31, 20240230) is shown as the feed has it,
// and a calendar_dates.txt row the lists leave out (exception_type 3) is listed with its row.
import { useRef, useState, type ReactNode } from "react"
import { cn } from "@/lib/utils"
import {
  calendarAsWritten,
  datesOnlyMarked,
  calendarMarks,
  markedExceptionDates,
  type CalendarField,
  type CalendarMarks,
} from "@/lib/gtfs-validation/fieldMarks"
import {
  collapsed,
  exceptionCountText,
  formatGtfsDate,
  gtfsDigits,
  isGtfsDate,
  isoDate,
  serviceCalendar,
} from "@/lib/serviceCalendar"
import {
  MarkIcon,
  markEdge,
  markRing,
  useNoticesAtFault,
  useScrollToMark,
} from "@/client/Routes/noticeMarks"
import type { NoticeRow } from "@/lib/gtfs-validation/report"

// A date as "4 Jan 2026", its GTFS value in the title and its ISO date in <time datetime>; a value
// that is no date as written. `written`: the value as the feed has it, shown as is (a marked value
// that is no GTFS date even if it reads as one, as 2026-12-31).
function DateText({ value, written }: { value: string | null; written?: string }) {
  if (written !== undefined) {
    return (
      <span
        className="whitespace-nowrap font-medium"
        data-as-written
        title={`As written in the feed, not a GTFS date (YYYYMMDD): ${written}`}
      >
        {written}
      </span>
    )
  }
  if (value === null) return <span className="text-muted-foreground">none</span>
  const digits = gtfsDigits(value)
  const readable = formatGtfsDate(value)
  // A value that is no GTFS date (YYYYMMDD of a real day), as the feed has it: 2026-12-25 is not
  // read as 25 Dec 2026.
  if (!digits || !readable || !isGtfsDate(value)) {
    return (
      <span
        className="whitespace-nowrap font-medium"
        data-as-written
        title={`As written in the feed, not a GTFS date (YYYYMMDD): ${value}`}
      >
        {value}
      </span>
    )
  }
  return (
    <time
      className="whitespace-nowrap font-medium"
      dateTime={isoDate(digits)}
      title={`GTFS value ${digits}`}
    >
      {readable}
    </time>
  )
}

// A field of the strip: marked (bar, ring, icon) when the notice is about it.
function Field({
  name,
  marks,
  marked = marks?.fields.has(name as CalendarField) ?? false,
  className,
  children,
}: {
  name: string
  marks: CalendarMarks | null
  marked?: boolean
  className?: string
  children: ReactNode
}) {
  if (!marks || !marked) {
    return (
      <span
        data-calendar-field={name}
        className={cn("inline-flex items-center gap-1.5", className)}
      >
        {children}
      </span>
    )
  }
  return (
    <span
      data-calendar-field={name}
      data-notice-highlight={marks.code}
      className={cn(
        "inline-flex items-center gap-1.5 rounded-sm border-l-4 py-0.5 pl-2 pr-1.5 ring-1 ring-inset",
        markEdge(marks.severity),
        markRing(marks.severity),
        className,
      )}
    >
      {children}
      <MarkIcon code={marks.code} severity={marks.severity} />
    </span>
  )
}

// "Monday: runs"; a value that is not 0 or 1 is said (calendar.txt allows only those).
const dayLabel = (day: { key: string; on: boolean; raw: unknown }) => {
  const name = `${day.key[0].toUpperCase()}${day.key.slice(1)}`
  const odd = day.raw !== undefined && day.raw !== null && Number(day.raw) > 1
  return `${name}: ${day.on ? "runs" : "does not run"}${odd ? ` (value ${String(day.raw)})` : ""}`
}

const ExceptionDates = ({
  label,
  dates,
  marks,
  markedDates,
}: {
  label: string
  dates: string[]
  marks: CalendarMarks | null
  markedDates: readonly string[]
}) =>
  dates.length === 0 ? null : (
    <span className="inline-flex flex-wrap items-center gap-x-1.5 gap-y-1">
      <span className="text-muted-foreground">
        {label} ({dates.length})
      </span>
      {dates.map((date, index) => (
        <Field
          key={`${date}-${index}`}
          name="exception_date"
          marks={marks}
          marked={markedDates.includes(date)}
          className="[&:not(:last-child)]:after:content-[',']"
        >
          <span data-exception-date={date}>
            <DateText value={date} />
          </span>
        </Field>
      ))}
    </span>
  )

export default function ServiceCalendarStrip({
  service,
  notices,
}: {
  service: Record<string, any>
  // The notices whose fields it marks: by default the notice the page was opened for (a calendar
  // notice's Open link); the Validation page's preview passes the notice it shows.
  notices?: readonly NoticeRow[]
}) {
  const serviceId = String(service.service_id)
  const calendar = serviceCalendar(service)
  const linked = useNoticesAtFault({ kind: "service", id: serviceId })
  const marks = calendarMarks(notices ?? linked)
  const asWritten = calendarAsWritten(calendar, marks)
  const firstLast = datesOnlyMarked(calendar, marks)
  const ref = useRef<HTMLElement>(null)

  // The dates a notice names, and for a gap the removed dates inside it (what makes the gap), as
  // listed (the feed's text).
  const markedDates = markedExceptionDates(calendar, marks)
  // A notice about a date of calendar_dates.txt marks that date in the lists; the row when the
  // date is not listed (or the notice names the column only).
  const rowMarked =
    (marks?.fields.has("exceptions") ?? false) &&
    markedDates.length === 0 &&
    asWritten.rows.length === 0 &&
    (calendar.added.length > 0 || calendar.removed.length > 0)
  // The "Show dates" choice is for one service: selecting another starts closed again.
  const [choice, setChoice] = useState<{ serviceId: string; open: boolean } | null>(null)
  const toggled = choice?.serviceId === serviceId ? choice.open : null
  const folded = collapsed(calendar)
  // The dates open by themselves when one of them is at fault.
  const expanded = toggled ?? markedDates.length > 0
  const showDates = !folded || expanded

  const isMarked = (field: CalendarField) =>
    (marks?.fields.has(field) ?? false) ||
    ((field === "start_date" || field === "end_date") && (marks?.fields.has("dates") ?? false))
  const expired = marks?.code === "expired_calendar"
  const markKey = marks
    ? `${marks.code}|${serviceId}|${[...marks.fields].join()}|${[...marks.dates].join()}|${markedDates.join()}|${showDates}|${asWritten.rows.length}|${firstLast.start_date}${firstLast.end_date}`
    : ""
  useScrollToMark(ref, markKey)

  return (
    <section
      ref={ref}
      aria-label="Service calendar"
      data-service-calendar
      data-dates-only={calendar.datesOnly ? "true" : undefined}
      className="space-y-1.5 rounded-md border px-3 py-2 text-sm"
    >
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5">
        <span className="text-xs font-medium uppercase text-muted-foreground">Calendar</span>
        {isMarked("service_id") ? (
          <Field name="service_id" marks={marks} marked>
            <span className="text-muted-foreground">Service ID</span>
            <span className="font-medium [overflow-wrap:anywhere]">{serviceId}</span>
          </Field>
        ) : null}
        <Field
          name="start_date"
          marks={marks}
          marked={isMarked("start_date") || firstLast.start_date}
        >
          <span className="text-muted-foreground">
            {calendar.datesOnly ? "First date" : "Start"}
          </span>
          <DateText value={calendar.start} written={asWritten.dates.start_date} />
        </Field>
        <Field name="end_date" marks={marks} marked={isMarked("end_date") || firstLast.end_date}>
          <span className="text-muted-foreground">
            {expired && isMarked("end_date") ? "Ended" : calendar.datesOnly ? "Last date" : "End"}
          </span>
          <DateText value={calendar.end} written={asWritten.dates.end_date} />
        </Field>
        {calendar.datesOnly ? (
          <span className="text-muted-foreground" data-calendar-field="dates-only">
            Dates only: no calendar.txt row, the dates come from calendar_dates.txt
          </span>
        ) : (
          <Field name="weekdays" marks={marks} marked={isMarked("weekdays")} className="flex-wrap">
            <span className="text-muted-foreground">Runs</span>
            <span
              role="group"
              aria-label="Weekdays the service runs"
              className="inline-flex flex-wrap gap-1"
            >
              {calendar.weekdays.map((day) => {
                const dayMarked = isMarked(day.key)
                return (
                  <span
                    key={day.key}
                    data-calendar-field={day.key}
                    data-runs={day.on ? "true" : "false"}
                    data-notice-highlight={dayMarked ? marks!.code : undefined}
                    aria-label={dayLabel(day)}
                    title={`${day.key} = ${day.raw ?? 0}`}
                    className={cn(
                      // px-1: the seven days fit in one line of a phone.
                      "inline-flex items-center gap-1 rounded-sm border px-1 text-xs sm:px-1.5",
                      day.on
                        ? "border-foreground/50 font-semibold text-foreground"
                        : "border-transparent text-muted-foreground",
                      dayMarked && ["ring-2", markRing(marks!.severity)],
                    )}
                  >
                    {day.label}
                    {dayMarked ? <MarkIcon code={marks!.code} severity={marks!.severity} /> : null}
                  </span>
                )
              })}
            </span>
            {calendar.runsOnNoDay ? (
              <span className="text-muted-foreground">on no day of the week</span>
            ) : null}
          </Field>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
        <Field name="exceptions" marks={marks} marked={rowMarked} className="flex-wrap gap-x-3">
          <span className="text-xs font-medium uppercase text-muted-foreground">Exceptions</span>
          {calendar.added.length + calendar.removed.length === 0 ? (
            <span className="text-muted-foreground">{exceptionCountText(calendar)}</span>
          ) : null}
          {folded ? <span>{exceptionCountText(calendar)}</span> : null}
          {showDates ? (
            <>
              <ExceptionDates
                label="Added"
                dates={calendar.added}
                marks={marks}
                markedDates={markedDates}
              />
              <ExceptionDates
                label="Removed"
                dates={calendar.removed}
                marks={marks}
                markedDates={markedDates}
              />
            </>
          ) : null}
        </Field>
        {folded ? (
          <button
            type="button"
            aria-expanded={showDates}
            onClick={() => setChoice({ serviceId, open: !showDates })}
            className="rounded-sm text-xs font-medium underline underline-offset-2 hover:decoration-2"
          >
            {showDates ? "Hide dates" : "Show dates"}
          </button>
        ) : null}
      </div>

      {marks && asWritten.rows.length > 0 ? (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5" data-calendar-rows>
          {asWritten.rows.map((row) => (
            <Field
              key={`${row.row}|${row.column}|${row.value}`}
              name="calendar_dates_row"
              marks={marks}
              marked
              className="flex-wrap"
            >
              <span className="text-muted-foreground">
                {row.row !== null ? `calendar_dates.txt row ${row.row}` : "calendar_dates.txt"}
              </span>
              {row.date !== null && row.column !== "date" ? (
                <span>
                  <span className="text-muted-foreground">date</span> <DateText value={row.date} />
                </span>
              ) : null}
              <span>
                <span className="text-muted-foreground">{row.column}</span>{" "}
                <span className="font-medium" data-as-written>
                  {row.value}
                </span>
              </span>
            </Field>
          ))}
        </div>
      ) : null}

      {marks?.gaps.map((gap) => (
        <div key={`${gap.start}-${gap.end}`}>
          <Field name="gap" marks={marks} marked>
            <span>
              No service between <DateText value={gap.start} /> and <DateText value={gap.end} />
              {gap.days !== null ? ` (${gap.days} days)` : ""}
            </span>
          </Field>
        </div>
      ))}
    </section>
  )
}
