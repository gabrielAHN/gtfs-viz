// The marks on the trips view for the notice an Open link came from (val-ux2 routing, groups B, C
// and D; what each code marks: lib/gtfs-validation/tripNoticeMarks.ts). Arriving with `noticeCode`
// and a `noticeSubject` naming the selected trip (or the shape it uses), the Timetable marks the
// stop-time rows at fault, the trip summary the field at fault, and the Map tab a card that names the
// stop or shape points at fault and draws them on Show close-up. Each mark carries
// data-notice-highlight="<code>", an edge or ring in the severity's colour (--notice-mark) and an icon
// named "<Severity>: <Code title>". Selecting another trip removes them; a row or field that cannot be
// found is not marked (never another one).
import { useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { useRouterState } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { BiChevronDown, BiChevronUp, BiError, BiErrorCircle, BiInfoCircle } from "react-icons/bi"
import { useDuckDB } from "@/context/duckdb.client"
import { isCliSession } from "@/lib/cli/isCliSession"
import { cn } from "@/lib/utils"
import { codeTitle } from "@/lib/gtfs-validation/entities"
import { parseNoticeFocus, type NoticeFocus } from "@/lib/gtfs-validation/noticeFocus"
import { useValidationStatus } from "@/lib/gtfs-validation/status"
import { subjectNotices } from "@/lib/gtfs-validation/subjectStatus"
import {
  focusNamesTrip,
  focusedTripMarks,
  markLabel,
  TRIP_FIELD_LABELS,
  type TripField,
  type TripNoticeMarks,
} from "@/lib/gtfs-validation/tripNoticeMarks"
import type { TripStopTime } from "@/lib/tripUtils"
import { NoticeMapPanel } from "@/client/ValidationReport/NoticeMapPreview"

// The severity's colour as --notice-mark: at least 3:1 against the page and card backgrounds, light
// and dark (amber-700 / amber-400, red-700 / red-400, blue-700 / blue-400).
const MARK_CLASSES: Record<string, string> = {
  ERROR: "[--notice-mark:#b91c1c] dark:[--notice-mark:#f87171]",
  WARNING: "[--notice-mark:#b45309] dark:[--notice-mark:#fbbf24]",
  INFO: "[--notice-mark:#1d4ed8] dark:[--notice-mark:#60a5fa]",
}
export const markClass = (severity: string) => MARK_CLASSES[severity] ?? MARK_CLASSES.INFO

// A ring in the mark's colour (rows, fields, cards): it changes no text or background colour.
export const RING: CSSProperties = { outline: "2px solid var(--notice-mark)", outlineOffset: -2 }
// The left bar of a marked row's first cell.
export const BAR: CSSProperties = { boxShadow: "inset 4px 0 0 var(--notice-mark)" }

// What a marked element shows: the notice's code and severity, and the icon's accessible name.
export type Mark = { code: string; severity: string; label: string }

export function MarkIcon({ mark, className }: { mark: Mark; className?: string }) {
  const Icon =
    mark.severity === "ERROR" ? BiErrorCircle : mark.severity === "WARNING" ? BiError : BiInfoCircle
  return (
    <span
      role="img"
      aria-label={mark.label}
      title={mark.label}
      data-notice-icon
      className={cn("inline-flex shrink-0", className)}
      style={{ color: "var(--notice-mark)" }}
    >
      <Icon aria-hidden className="h-3.5 w-3.5" />
    </span>
  )
}

// The attributes of a marked element.
export const markProps = (mark: Mark, kind: "stop-time" | "field" | "map") => ({
  "data-notice-highlight": mark.code,
  "data-notice-mark": kind,
})

const useFocus = (): NoticeFocus | null => {
  const code = useRouterState({ select: (state) => (state.location.search as any)?.noticeCode })
  const subject = useRouterState({
    select: (state) => (state.location.search as any)?.noticeSubject,
  })
  return useMemo(
    () => parseNoticeFocus({ noticeCode: code, noticeSubject: subject }),
    [code, subject],
  )
}

const sqlText = (value: string) => `'${value.replace(/'/g, "''")}'`

const queryRows = async (conn: any, sql: string): Promise<Record<string, unknown>[]> => {
  const result = await conn.query(sql)
  return result.toArray().map((row: any) => row.toJSON())
}

// The trip's own row of trips.txt (as imported): its shape and the fields the summary does not show.
const fetchTripRow = async (conn: any, tripId: string) => {
  try {
    const rows = await queryRows(
      conn,
      `SELECT * FROM trips WHERE trip_id = ${sqlText(tripId)} LIMIT 1`,
    )
    return rows[0] ?? null
  } catch {
    return null
  }
}

// The stop_sequence of the trip's stop times named by their row in stop_times.txt (row N is
// row_id N - 1 in the import, as on the Validation page's map previews). Rows of other trips are
// left out: they are never marked.
const fetchRowSequences = async (conn: any, tripId: string, rows: number[]) => {
  if (rows.length === 0) return new Map<number, number>()
  try {
    const found = await queryRows(
      conn,
      `SELECT row_id + 1 AS row, stop_sequence FROM stop_times
       WHERE trip_id = ${sqlText(tripId)} AND row_id IN (${rows.map((row) => row - 1).join(", ")})`,
    )
    return new Map(found.map((r) => [Number(r.row), Number(r.stop_sequence)]))
  } catch {
    return new Map<number, number>()
  }
}

export type TripMarks = {
  code: string | null
  // The marks of the focused notice's code about this trip (empty when the focus is elsewhere).
  notices: TripNoticeMarks[]
  // The Timetable's rows to mark, by their index in the trip's stop times.
  rows: Map<number, Mark>
  // The trip summary's fields to mark, with their values from trips.txt.
  fields: Array<{ field: TripField; mark: Mark; value: string | null }>
  // The trip's row of trips.txt (for the fields the summary does not show).
  tripRow: Record<string, unknown> | null
}

const NO_MARKS: TripMarks = { code: null, notices: [], rows: new Map(), fields: [], tripRow: null }

export function useTripNoticeMarks(
  tripId: string | null | undefined,
  stopTimes: readonly TripStopTime[],
): TripMarks {
  const { conn, initialized } = useDuckDB() ?? {}
  const focus = useFocus()
  const stored = useValidationStatus()
  const cli = isCliSession()
  const enabled = Boolean(conn && initialized && tripId && focus)
  const { data: tripRow = null } = useQuery({
    queryKey: ["noticeMarksTrip", tripId],
    queryFn: () => fetchTripRow(conn, tripId!),
    enabled,
    retry: false,
  })
  const shapeId =
    tripRow?.shape_id === null || tripRow?.shape_id === undefined || tripRow.shape_id === ""
      ? null
      : String(tripRow.shape_id)
  const named = focusNamesTrip(focus, tripId, shapeId)
  const notices = useMemo(() => {
    if (!named || !focus) return []
    // A bad or foreign code finds no notice, or a notice outside groups B-D: nothing is marked.
    return focusedTripMarks(focus, subjectNotices(stored, [focus.subject], cli).notices)
  }, [named, focus, stored, cli])
  const csvRows = useMemo(
    () =>
      [
        ...new Set(
          notices.flatMap((n) => n.stopTimes.flatMap((s) => (s.csvRow ? [s.csvRow] : []))),
        ),
      ].sort((a, b) => a - b),
    [notices],
  )
  const { data: rowSequences } = useQuery({
    queryKey: ["noticeMarksRows", tripId, csvRows.join(",")],
    queryFn: () => fetchRowSequences(conn, tripId!, csvRows),
    enabled: enabled && csvRows.length > 0,
    retry: false,
  })

  return useMemo(() => {
    if (notices.length === 0 || !focus) return { ...NO_MARKS, tripRow }
    const rows = new Map<number, Mark>()
    const fields: TripMarks["fields"] = []
    for (const notice of notices) {
      const mark: Mark = {
        code: notice.code,
        severity: notice.severity,
        label: markLabel(notice.severity, codeTitle(notice.code)),
      }
      for (const st of notice.stopTimes) {
        const sequence = st.sequence ?? (st.csvRow ? rowSequences?.get(st.csvRow) : undefined)
        if (sequence === undefined) continue
        const index = stopTimes.findIndex(
          (row) =>
            Number(row.stop_sequence) === sequence && (!st.stopId || row.stop_id === st.stopId),
        )
        if (index >= 0 && !rows.has(index)) rows.set(index, mark)
      }
      if (notice.sameTime) {
        stopTimes.forEach((row, index) => {
          if (
            (row.arrival_time === notice.sameTime || row.departure_time === notice.sameTime) &&
            !rows.has(index)
          )
            rows.set(index, mark)
        })
      }
      for (const field of notice.fields) {
        if (fields.some((f) => f.field === field)) continue
        const raw = field === "stop_times" ? null : tripRow?.[field]
        fields.push({
          field,
          mark,
          value: raw === null || raw === undefined || raw === "" ? null : String(raw),
        })
      }
    }
    return { code: focus.code, notices, rows, fields, tripRow }
  }, [notices, focus, rowSequences, stopTimes, tripRow])
}

// Scrolls the first mark of `code` into view once per arrival (`key`: the notice, the trip and the
// tab), when it is drawn.
export function useScrollToMark(code: string | null, key: string, ready: boolean) {
  const done = useRef<string | null>(null)
  useEffect(() => {
    if (!code || !ready || done.current === key) return
    let frame = 0
    let tries = 0
    const attempt = () => {
      const el = document.querySelector(`[data-notice-highlight="${CSS.escape(code)}"]`)
      if (el) {
        done.current = key
        el.scrollIntoView({ block: "center", inline: "nearest" })
        return
      }
      if (tries++ < 60) frame = requestAnimationFrame(attempt)
    }
    frame = requestAnimationFrame(attempt)
    return () => cancelAnimationFrame(frame)
  }, [code, key, ready])
}

// A field of the trip summary that is marked: the label, the icon and the value, in a ring.
export function MarkedField({
  field,
  mark,
  children,
}: {
  field: TripField
  mark: Mark
  children: ReactNode
}) {
  return (
    <div
      {...markProps(mark, "field")}
      data-trip-field={field}
      className={cn("scroll-mt-24 rounded px-2 py-1", markClass(mark.severity))}
      style={RING}
    >
      <span className="flex items-center gap-1 text-xs text-muted-foreground">
        <MarkIcon mark={mark} />
        {TRIP_FIELD_LABELS[field]}
      </span>
      <div className="font-medium" data-notice-text>
        {children}
      </div>
    </div>
  )
}

// The Map tab's card for a shape notice: the notice and what it names on two lines, above the trip's
// own map. It arrives closed, as the validation section does; Show close-up draws what the notice
// names as the Validation page does.
export function NoticeMapCard({ marks, tripId }: { marks: TripMarks; tripId: string }) {
  const [open, setOpen] = useState(false)
  const first = marks.notices.find((notice) => notice.geometry)
  if (!first?.geometry) return null
  const mark: Mark = {
    code: first.code,
    severity: first.severity,
    label: markLabel(first.severity, codeTitle(first.code)),
  }
  const more = marks.notices.length - 1
  const mapId = `trip-notice-map-${tripId}`
  const Chevron = open ? BiChevronUp : BiChevronDown
  return (
    // A long id breaks anywhere, as in NoticeWarning.
    <div
      {...markProps(mark, "map")}
      className={cn(
        "scroll-mt-24 space-y-1 rounded-md border p-2 [overflow-wrap:anywhere]",
        markClass(mark.severity),
      )}
      style={RING}
    >
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium" data-notice-text>
            <MarkIcon mark={mark} className="mr-1.5 align-[-2px]" />
            {codeTitle(first.code)}
            {more > 0 && (
              <span className="ml-1.5 text-xs font-normal text-muted-foreground">
                {`(1 of ${marks.notices.length} on this trip)`}
              </span>
            )}
          </p>
          {/* Open, the map's panel says it. */}
          {!open && (
            <p className="text-xs" data-testid="notice-map-summary">
              {first.geometry.summary}
            </p>
          )}
        </div>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={mapId}
          data-testid="notice-map-open"
          onClick={() => setOpen(!open)}
          className="inline-flex shrink-0 items-center gap-1 rounded py-1 text-xs font-medium underline underline-offset-2 hover:decoration-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          {open ? "Hide close-up" : "Show close-up"}
          <Chevron className="h-4 w-4 shrink-0" aria-hidden="true" />
        </button>
      </div>
      {open && (
        <NoticeMapPanel
          id={mapId}
          geometry={first.geometry}
          cacheKey={`trip:${tripId}:${first.code}`}
        />
      )}
    </div>
  )
}
