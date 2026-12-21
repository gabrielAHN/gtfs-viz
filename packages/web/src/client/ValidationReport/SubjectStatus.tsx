// The validation section of a selection (a trip with its shape, a stop with the stops under it, a
// station with its parts and pathways, a route, a service, a pathway): "Validation: no issues" or its
// counts, collapsed, opening on the notices about it, each shown as the Validation page previews it
// (its warning). A notice opens on its details (its values, the feed rows at fault, a map; NoticePanel)
// with Check again, which validates its subjects again after an edit and says whether it is still
// found. Shows nothing when the dataset was not validated. Arriving from a notice's Open link on the
// Validation page (noticeCode, noticeSubject, noticeKey in the URL), the section opens with that
// notice first and open.
import { useEffect, useId, useMemo, useRef, useState } from "react"
import { Link, useRouterState } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { BiChevronDown, BiChevronUp } from "react-icons/bi"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import { useDuckDB } from "@/context/duckdb.client"
import { isCliSession } from "@/lib/cli/isCliSession"
import { cn } from "@/lib/utils"
import {
  entityKey,
  noticeSubjects,
  subjectLabel,
  type EntityRef,
  type NoticeRow,
} from "@/lib/gtfs-validation"
import { canRecheck, recheckSubjects } from "@/lib/gtfs-validation/recheck"
import { useRecheckState } from "@/lib/gtfs-validation/recheckState"
import { noticeKey } from "@/lib/gtfs-validation/noticeKey"
import { focusedStopTimeRows } from "@/lib/gtfs-validation/tripNoticeMarks"
import { useValidationStatus } from "@/lib/gtfs-validation/status"
import {
  MAX_LISTED_NOTICES,
  focusApplies,
  focusedNotice,
  groupSubjectNotices,
  listedSections,
  otherSubjectText,
  parseNoticeFocus,
  stopStatusSubjects,
  subjectNotices,
  subjectState,
  subjectStatusText,
  tripStatusSubjects,
  useSubjectNotices,
  validationPageSearch,
  type NoticeFocus,
} from "@/lib/gtfs-validation/subjectStatus"
import NoticePanel from "./NoticePanel"
import NoticeWarning from "./NoticeWarning"

// An entity of the selection, with the name the notices are listed under when there are several.
export type StatusSubject = EntityRef & { label?: string }

const VALIDATION_PAGE = "/validation" as any

function ValidationLink({
  subject,
  code,
  notice,
  children,
  className,
}: {
  subject: EntityRef
  code?: string
  notice?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <Link
      to={VALIDATION_PAGE}
      search={validationPageSearch(subject, code, notice) as any}
      // Hover thickens the underline; the text colour stays (hover never changes a colour).
      className={cn("underline underline-offset-2 hover:decoration-2", className)}
    >
      {children}
    </Link>
  )
}

// The notice the current view was opened for (an Open link on the Validation page), or null.
const useNoticeFocus = (): NoticeFocus | null => {
  const code = useRouterState({ select: (state) => (state.location.search as any)?.noticeCode })
  const subject = useRouterState({
    select: (state) => (state.location.search as any)?.noticeSubject,
  })
  const key = useRouterState({ select: (state) => (state.location.search as any)?.noticeKey })
  return useMemo(
    () => parseNoticeFocus({ noticeCode: code, noticeSubject: subject, noticeKey: key }),
    [code, subject, key],
  )
}

// Kept here, not in the component: a save reloads the view, and the section keeps what was open.
// - openPins: the notices the user opened in a status, per dataset and selection.
// - closedFocus: the linked notices the user closed (they open by themselves otherwise).
// - seenNotices: each open notice as the view first showed it, so once a recheck no longer finds it
//   the section still shows it, marked fixed. Keyed by the dataset's label too, so another feed's
//   notice never stands for it.
const openPins = new Map<string, NoticeFocus[]>()
const closedFocus = new Set<string>()
const seenNotices = new Map<string, NoticeRow>()

const pinId = (label: string, pin: NoticeFocus): string =>
  [label, pin.code, entityKey(pin.subject), pin.key ?? ""].join("\u0000")

type CheckState = "idle" | "checking" | "done"

// Check again under an open notice: validates the notice's subjects again (after an edit) and says
// whether the notice is still found; a save of them does too (recheck.ts).
function NoticeCheck({
  notice,
  found,
}: {
  notice: NoticeRow
  // Whether the stored validation still has the notice.
  found: boolean
}) {
  const { conn } = useDuckDB() ?? {}
  const stored = useValidationStatus()
  const { running, lastError } = useRecheckState()
  const [check, setCheck] = useState<CheckState>("idle")
  const busy = check === "checking" || running > 0
  const canCheck = !!conn && canRecheck(stored)
  const result = busy
    ? "checking"
    : !found
      ? "fixed"
      : check === "done"
        ? lastError
          ? "error"
          : "still"
        : "idle"
  const checkAgain = async () => {
    setCheck("checking")
    try {
      await recheckSubjects(conn, noticeSubjects(notice))
    } finally {
      setCheck("done")
    }
  }
  return (
    <div
      className="flex flex-wrap items-center gap-x-3 gap-y-2"
      data-testid="notice-check"
      data-result={result}
    >
      {canCheck && found && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="h-8"
          disabled={busy}
          onClick={checkAgain}
        >
          {busy ? "Checking…" : "Check again"}
        </Button>
      )}
      <p className="text-xs" aria-live="polite" data-testid="notice-check-result">
        {result === "fixed"
          ? "Fixed: validation no longer finds this notice."
          : result === "still"
            ? "Still found: the edit has not fixed it yet."
            : result === "error"
              ? `Could not check again: ${lastError}`
              : result === "idle" && canCheck
                ? "After an edit, check again to see whether it is fixed."
                : null}
      </p>
    </div>
  )
}

// One notice in the section: its warning as the Validation page previews it (severity, title,
// one-line description) and, open, its details: the notice's values, the feed rows at fault, a map
// and Check again (NoticePanel). The linked notice opens by itself and scrolls into view.
function NoticeItem({
  notice,
  subject,
  open,
  onToggle,
  found,
  linked,
  leftOut,
}: {
  notice: NoticeRow
  subject: EntityRef
  open: boolean
  onToggle: () => void
  found: boolean
  linked: boolean
  leftOut: readonly string[]
}) {
  const id = useId()
  const other = otherSubjectText(notice, subject)
  const box = useRef<HTMLLIElement>(null)
  useEffect(() => {
    if (linked) box.current?.scrollIntoView({ block: "nearest" })
  }, [linked])
  return (
    <li
      ref={box}
      className="scroll-my-2 border-l-4 border-l-primary/60 py-0.5 pl-2"
      data-notice-item={notice.code}
      data-notice-subject={entityKey(subject)}
      data-open={open}
      data-fixed={found ? undefined : true}
      data-notice-landing={linked ? true : undefined}
    >
      <NoticeWarning notice={notice} compact>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs">
          {other && <span className="text-muted-foreground">{other}</span>}
          {notice.origin === "edit" && (
            <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
              Edited
            </Badge>
          )}
          {!found && !open && <span data-testid="notice-fixed">Fixed</span>}
          <button
            type="button"
            className="inline-flex items-center gap-0.5 font-medium underline underline-offset-2 hover:decoration-2"
            aria-expanded={open}
            aria-controls={open ? id : undefined}
            data-testid="notice-details-toggle"
            onClick={onToggle}
          >
            {open ? "Hide details" : "Show details"}
            {open ? (
              <BiChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <BiChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
          </button>
          <ValidationLink
            subject={subject}
            code={notice.code}
            notice={found ? noticeKey(notice) : undefined}
          >
            See on the Validation page
          </ValidationLink>
        </div>
        {open && (
          <div className="pt-1">
            <NoticePanel id={id} notice={notice} leftOut={leftOut} calendarStrip={false}>
              <NoticeCheck notice={notice} found={found} />
            </NoticePanel>
          </div>
        )}
      </NoticeWarning>
    </li>
  )
}

// The selection's validation section: "Validation: N warnings", collapsed, listing the notices about
// it as the Validation page previews them. Opened from a notice's Open link, it opens with that
// notice first and open on its details.
export default function SubjectStatus({
  subjects,
  className,
}: {
  subjects: StatusSubject[]
  className?: string
}) {
  const refs = subjects.map(({ kind, id }) => ({ kind, id }))
  const found = useSubjectNotices(refs)
  const stored = useValidationStatus()
  const { running } = useRecheckState()
  const focus = useNoticeFocus()
  const label = stored?.label ?? ""
  const leftOut = stored?.leftOut ?? []
  // null until the user opens or closes it: then it opens by itself only for the linked notice.
  const [toggled, setToggled] = useState<boolean | null>(null)
  const [, setVersion] = useState(0)
  const grouped = subjects.length > 1
  const key = refs.map((ref) => `${ref.kind}:${ref.id}`).join("\n")
  const groups = useMemo(
    () => (grouped && found.state === "issues" ? groupSubjectNotices(stored, refs) : []),
    [grouped, found.state, stored, key],
  )

  const allSections = useMemo(
    () =>
      grouped
        ? groups
        : found.state === "issues"
          ? [{ ref: { kind: refs[0].kind, id: refs[0].id }, notices: found.notices }]
          : [],
    [grouped, groups, found, key],
  )

  // The open notices: the linked one (unless closed) and the ones the user opened, each as it is
  // now or, once it is no longer found, as the view first showed it (then marked fixed).
  const pinsKey = `${label}\u0000${key}`
  const focusPin = focus ? pinId(label, focus) : null
  const pins = [
    ...(focus && focusPin && !closedFocus.has(focusPin) ? [focus] : []),
    ...(openPins.get(pinsKey) ?? []),
  ]
  const resolved = pins.map((pin) => {
    const id = pinId(label, pin)
    const current = focusedNotice(allSections, pin)
    if (current && !seenNotices.has(id)) seenNotices.set(id, current)
    return { pin, id, current, notice: current ?? seenNotices.get(id) ?? null }
  })
  const openNotices = new Set(resolved.flatMap((r) => (r.current ? [r.current] : [])))
  const fixed = resolved.filter(
    (r): r is typeof r & { notice: NoticeRow } => !r.current && r.notice !== null,
  )
  const linkedNotice = resolved.find((r) => r.pin === focus)?.notice ?? null
  const linkedFound = focusApplies(allSections, focus)
  const open = toggled ?? (linkedFound || (!!focus && linkedNotice !== null))

  const toggleNotice = (notice: NoticeRow, subject: EntityRef) => {
    const mine = resolved.filter((r) => r.notice === notice)
    if (mine.length > 0) {
      for (const r of mine) {
        if (r.pin === focus) closedFocus.add(r.id)
        else
          openPins.set(
            pinsKey,
            (openPins.get(pinsKey) ?? []).filter((pin) => pinId(label, pin) !== r.id),
          )
      }
    } else {
      const pin = { code: notice.code, subject, key: noticeKey(notice) }
      if (focus && focusedNotice(allSections, focus) === notice && focusPin) {
        closedFocus.delete(focusPin)
      } else {
        openPins.set(pinsKey, [...(openPins.get(pinsKey) ?? []), pin])
      }
    }
    setVersion((v) => v + 1)
  }

  const text = subjectStatusText(found)
  if (!text) return null
  const primary = refs[0]
  const checking =
    running > 0 ? (
      <span className="ml-1 text-muted-foreground">Checking…</span>
    ) : stored?.outdated ? (
      <span className="ml-1 text-muted-foreground">(may be out of date)</span>
    ) : null
  const base = cn("rounded-md border px-3 py-2 text-xs", className)

  if (found.state !== "issues" && fixed.length === 0) {
    return (
      <div className={base} data-validation-status data-state={found.state}>
        <span className="text-muted-foreground">{text}</span>
        {checking}
      </div>
    )
  }

  // Up to ten notices in all, under the name of the part they are about when there are several;
  // the linked notice first, so it is never behind "and N more".
  const { sections, listed, total } = listedSections(allSections, focus, MAX_LISTED_NOTICES)
  const labelOf = (ref: EntityRef) =>
    subjects.find((s) => s.kind === ref.kind && s.id === ref.id)?.label ?? subjectLabel(ref)
  const item = (notice: NoticeRow, subject: EntityRef, current: boolean, index: number) => (
    <NoticeItem
      key={`${current ? "n" : "f"}${index}`}
      notice={notice}
      subject={subject}
      open={current ? openNotices.has(notice) : true}
      found={current}
      linked={notice === linkedNotice}
      leftOut={leftOut}
      onToggle={() => toggleNotice(notice, subject)}
    />
  )

  return (
    <div
      className={base}
      data-validation-status
      data-state={found.state}
      data-notice-focus={linkedFound || linkedNotice ? `${focus!.code}` : undefined}
    >
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 text-left font-medium"
        aria-expanded={open}
        onClick={() => setToggled(!open)}
      >
        <span>
          {text}
          {checking}
        </span>
        {open ? (
          <BiChevronUp className="h-4 w-4 shrink-0" />
        ) : (
          <BiChevronDown className="h-4 w-4 shrink-0" />
        )}
      </button>
      {open && (
        <div className="mt-1.5 space-y-2">
          {fixed.length > 0 && (
            <ul className="space-y-1.5">
              {fixed.map((r, index) => item(r.notice, r.pin.subject, false, index))}
            </ul>
          )}
          {sections.map((section) => (
            <div key={`${section.ref.kind}:${section.ref.id}`} className="space-y-2">
              {grouped && <div className="font-medium">{labelOf(section.ref)}</div>}
              <ul className="space-y-1.5">
                {section.shown.map((notice, index) => item(notice, section.ref, true, index))}
              </ul>
            </div>
          ))}
          {total > listed && (
            <p className="text-muted-foreground">
              and {(total - listed).toLocaleString("en-US")} more
            </p>
          )}
          {/* Each notice links to itself; several also link to all of them together. */}
          {total + fixed.length > 1 && (
            <ValidationLink subject={primary} className="inline-block font-medium">
              See all on the Validation page
            </ValidationLink>
          )}
        </div>
      )}
    </div>
  )
}

type StopRow = { id: string; name: string }
type StationParts = { stops: StopRow[]; pathways: string[] }

const sqlText = (value: string) => `'${value.replace(/'/g, "''")}'`

const queryRows = async (conn: any, sql: string): Promise<Record<string, unknown>[]> => {
  const result = await conn.query(sql)
  return result.toArray().map((row: any) => row.toJSON())
}

// A stop and the stops under it (children, grandchildren), from the app's current data (StopsView
// holds the edits).
const stopTreeSql = (stopId: string) => `
  WITH RECURSIVE parts(stop_id, stop_name) AS (
    SELECT stop_id, stop_name FROM StopsView WHERE stop_id = ${sqlText(stopId)}
    UNION
    SELECT s.stop_id, s.stop_name FROM StopsView s JOIN parts p ON s.parent_station = p.stop_id
  )
  SELECT DISTINCT stop_id, stop_name FROM parts
`

const stopRows = (rows: Record<string, unknown>[]): StopRow[] =>
  rows.map((row) => ({ id: String(row.stop_id), name: String(row.stop_name ?? row.stop_id) }))

// A station's parts (its child stops, and their children) and every pathway with an end among
// them: also one whose other end is not a stop of the feed, or is the station itself, which the
// pathways views do not draw (pathway_network leaves such pathways out).
const fetchStationParts = async (conn: any, stationId: string): Promise<StationParts> => {
  const stops = stopRows(await queryRows(conn, stopTreeSql(stationId)))
  const pathways = new Set<string>()
  const ids = stops.map((stop) => sqlText(stop.id)).join(", ") || sqlText(stationId)
  const queries = [
    `SELECT DISTINCT pathway_id FROM PathwaysView
     WHERE from_stop_id IN (${ids}) OR to_stop_id IN (${ids})`,
    `SELECT DISTINCT pathway_id FROM pathway_network
     WHERE from_parent_station = ${sqlText(stationId)} OR to_parent_station = ${sqlText(stationId)}`,
  ]
  for (const sql of queries) {
    try {
      for (const row of await queryRows(conn, sql)) pathways.add(String(row.pathway_id))
    } catch {
      // The app has no pathways (no pathways.txt): nothing to add.
    }
  }
  return { stops, pathways: [...pathways].sort() }
}

const useValidated = () => {
  const stored = useValidationStatus()
  return subjectState(stored, isCliSession()) !== "not-validated"
}

// The entities shown through a selection that have notices of their own (the others would only
// add empty names to its list).
const useWithNotices = (refs: readonly StatusSubject[]): StatusSubject[] => {
  const stored = useValidationStatus()
  const cli = isCliSession()
  const key = refs.map((ref) => `${ref.kind}:${ref.id}`).join("\n")
  return useMemo(
    () => refs.filter((ref) => subjectNotices(stored, [ref], cli).state === "issues"),
    [stored, key, cli],
  )
}

// The station itself, then its parts and pathways, each part's notices under its name.
export function StationStatus({ stationId, className }: { stationId: string; className?: string }) {
  const { conn, initialized } = useDuckDB() ?? {}
  const validated = useValidated()
  const { data } = useQuery({
    queryKey: ["validationStationParts", stationId],
    queryFn: () => fetchStationParts(conn, stationId),
    enabled: Boolean(conn && initialized && stationId && validated),
    retry: false,
  })
  const subjects = useMemo<StatusSubject[]>(() => {
    const station = data?.stops.find((stop) => stop.id === stationId)
    return [
      ...stopStatusSubjects(
        { id: stationId, name: station?.name },
        (data?.stops ?? []).filter((stop) => stop.id !== stationId),
      ),
      ...(data?.pathways ?? []).map<StatusSubject>((pathway) => ({
        kind: "pathway",
        id: pathway,
        label: `Pathway ${pathway}`,
      })),
    ]
  }, [data, stationId])
  return <SubjectStatus subjects={subjects} className={className} />
}

// A stop (a platform, an entrance, a node, a stop) with the stops under it, each under its name: a
// view that shows a stop but not its children (a platform's boarding areas on the parts map) lists
// their notices here.
export function StopStatus({ stopId, className }: { stopId: string; className?: string }) {
  const { conn, initialized } = useDuckDB() ?? {}
  const validated = useValidated()
  const { data } = useQuery({
    queryKey: ["validationStopTree", stopId],
    queryFn: async () => stopRows(await queryRows(conn, stopTreeSql(stopId))),
    enabled: Boolean(conn && initialized && stopId && validated),
    retry: false,
  })
  const [self, ...children] = useMemo<StatusSubject[]>(() => {
    const stop = data?.find((row) => row.id === stopId)
    return stopStatusSubjects(
      { id: stopId, name: stop?.name },
      (data ?? []).filter((row) => row.id !== stopId),
    )
  }, [data, stopId])
  const shown = useWithNotices(children)
  // Alone, the stop's notices are listed without a name, as before.
  const subjects = useMemo<StatusSubject[]>(
    () => (shown.length === 0 ? [{ kind: "stop", id: stopId }] : [self, ...shown]),
    [self, shown, stopId],
  )
  return <SubjectStatus subjects={subjects} className={className} />
}

// A trip with its shape, the shape's notices under its name (the trips view has no shape page).
export function TripStatus({ tripId, className }: { tripId: string; className?: string }) {
  const { conn, initialized } = useDuckDB() ?? {}
  const validated = useValidated()
  const { data: shapeId } = useQuery({
    queryKey: ["validationTripShape", tripId],
    queryFn: async () => {
      try {
        const rows = await queryRows(
          conn,
          `SELECT shape_id FROM TripsView WHERE trip_id = ${sqlText(tripId)} LIMIT 1`,
        )
        const value = rows[0]?.shape_id
        return value === null || value === undefined || value === "" ? null : String(value)
      } catch {
        return null
      }
    },
    enabled: Boolean(conn && initialized && tripId && validated),
    retry: false,
  })
  const [trip, ...shape] = useMemo(() => tripStatusSubjects(tripId, shapeId), [tripId, shapeId])
  const shown = useWithNotices(shape)
  // Arriving from a notice about a stop time at a station (location_with_unexpected_stop_time, whose
  // subject is the stop), the stop's notices are listed too when the notice's row is this trip's.
  const focus = useNoticeFocus()
  const stored = useValidationStatus()
  const cli = isCliSession()
  const stopRows = useMemo(
    () =>
      focus?.subject.kind === "stop"
        ? focusedStopTimeRows(focus, subjectNotices(stored, [focus.subject], cli).notices)
        : [],
    [focus, stored, cli],
  )
  const { data: stopInTrip = false } = useQuery({
    queryKey: ["validationTripStopRows", tripId, stopRows.join(",")],
    queryFn: async () => {
      try {
        const rows = await queryRows(
          conn,
          `SELECT 1 AS found FROM stop_times WHERE trip_id = ${sqlText(tripId)}
           AND row_id IN (${stopRows.map((row) => row - 1).join(", ")}) LIMIT 1`,
        )
        return rows.length > 0
      } catch {
        return false
      }
    },
    enabled: Boolean(conn && initialized && tripId && validated && stopRows.length > 0),
    retry: false,
  })
  const stopId = stopInTrip && focus ? focus.subject.id : null
  // Without shape notices, the trip's notices are listed without a name, as before.
  const subjects = useMemo<StatusSubject[]>(() => {
    const stop: StatusSubject[] = stopId
      ? [{ kind: "stop", id: stopId, label: `Stop ${stopId}` }]
      : []
    return shown.length === 0 && stop.length === 0
      ? [{ kind: "trip", id: tripId }]
      : [trip, ...shown, ...stop]
  }, [trip, shown, tripId, stopId])
  return <SubjectStatus subjects={subjects} className={className} />
}
