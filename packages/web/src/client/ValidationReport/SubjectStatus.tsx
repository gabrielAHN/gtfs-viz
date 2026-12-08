// The validation status of a selection (a trip, a stop, a station with its parts and pathways, a
// station part, a route): "Validation: no issues" or its counts, with a disclosure listing the
// notices and links to the Validation page. Shows nothing when the dataset was not validated.
import { useMemo, useState } from "react"
import { Link } from "@tanstack/react-router"
import { useQuery } from "@tanstack/react-query"
import { BiChevronDown, BiChevronUp } from "react-icons/bi"
import { Badge } from "@/components/ui/badge"
import { useDuckDB } from "@/context/duckdb.client"
import { isCliSession } from "@/lib/cli/isCliSession"
import { cn } from "@/lib/utils"
import {
  codeTitle,
  subjectLabel,
  type EntityRef,
  type NoticeRow,
  type Severity,
} from "@/lib/gtfs-validation"
import { useRecheckState } from "@/lib/gtfs-validation/recheckState"
import { useValidationStatus } from "@/lib/gtfs-validation/status"
import {
  MAX_LISTED_NOTICES,
  groupSubjectNotices,
  otherSubjectText,
  subjectState,
  subjectStatusText,
  useSubjectNotices,
  validationPageSearch,
} from "@/lib/gtfs-validation/subjectStatus"

const SEVERITY_LABELS: Record<Severity, string> = {
  ERROR: "Error",
  WARNING: "Warning",
  INFO: "Info",
}
const SEVERITY_BADGES: Record<Severity, "destructive" | "secondary" | "outline"> = {
  ERROR: "destructive",
  WARNING: "secondary",
  INFO: "outline",
}

// An entity of the selection, with the name the notices are listed under when there are several.
export type StatusSubject = EntityRef & { label?: string }

const VALIDATION_PAGE = "/validation" as any

function ValidationLink({
  subject,
  code,
  children,
  className,
}: {
  subject: EntityRef
  code?: string
  children: React.ReactNode
  className?: string
}) {
  return (
    <Link
      to={VALIDATION_PAGE}
      search={validationPageSearch(subject, code) as any}
      className={cn("underline underline-offset-2 hover:text-foreground", className)}
    >
      {children}
    </Link>
  )
}

function NoticeItem({ notice, subject }: { notice: NoticeRow; subject: EntityRef }) {
  const other = otherSubjectText(notice, subject)
  const severity = (notice.severity in SEVERITY_LABELS ? notice.severity : "INFO") as Severity
  return (
    <li className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-0.5">
      <Badge variant={SEVERITY_BADGES[severity]} className="px-1.5 py-0 text-[10px]">
        {SEVERITY_LABELS[severity]}
      </Badge>
      <ValidationLink subject={subject} code={notice.code} className="min-w-0 break-words">
        {codeTitle(notice.code)}
      </ValidationLink>
      {other && <span className="text-muted-foreground">{other}</span>}
      {notice.origin === "edit" && (
        <Badge variant="outline" className="px-1.5 py-0 text-[10px]">
          Edited
        </Badge>
      )}
    </li>
  )
}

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
  const [open, setOpen] = useState(false)
  const grouped = subjects.length > 1
  const key = refs.map((ref) => `${ref.kind}:${ref.id}`).join("\n")
  const groups = useMemo(
    () => (grouped && found.state === "issues" ? groupSubjectNotices(stored, refs) : []),
    [grouped, found.state, stored, key],
  )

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

  if (found.state !== "issues") {
    return (
      <div className={base} data-validation-status data-state={found.state}>
        <span className="text-muted-foreground">{text}</span>
        {checking}
      </div>
    )
  }

  // Up to ten notices in all, under the name of the part they are about when there are several.
  let room = MAX_LISTED_NOTICES
  const sections = (
    grouped
      ? groups.map((group) => ({
          ref: group.ref,
          label: subjects.find((s) => s.kind === group.ref.kind && s.id === group.ref.id)?.label,
          notices: group.notices,
        }))
      : [{ ref: primary, label: undefined, notices: found.notices }]
  )
    .map((section) => {
      const shown = section.notices.slice(0, Math.max(0, room))
      room -= shown.length
      return { ...section, shown }
    })
    .filter((section) => section.shown.length > 0)
  const listed = sections.reduce((sum, section) => sum + section.shown.length, 0)
  const total = grouped
    ? groups.reduce((sum, group) => sum + group.notices.length, 0)
    : found.notices.length

  return (
    <div className={base} data-validation-status data-state="issues">
      <button
        type="button"
        className="flex w-full items-center justify-between gap-2 text-left font-medium"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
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
        <div className="mt-2 space-y-2">
          {sections.map((section) => (
            <div key={`${section.ref.kind}:${section.ref.id}`} className="space-y-1">
              {grouped && (
                <div className="font-medium">{section.label ?? subjectLabel(section.ref)}</div>
              )}
              <ul className="space-y-1">
                {section.shown.map((notice, index) => (
                  <NoticeItem key={index} notice={notice} subject={section.ref} />
                ))}
              </ul>
            </div>
          ))}
          {total > listed && (
            <p className="text-muted-foreground">
              and {(total - listed).toLocaleString("en-US")} more
            </p>
          )}
          <ValidationLink subject={primary} className="inline-block font-medium">
            See on the Validation page
          </ValidationLink>
        </div>
      )}
    </div>
  )
}

type StationParts = { stops: { id: string; name: string }[]; pathways: string[] }

// A station's parts (its child stops, and their children) and the pathways touching them, from the
// app's current data, which holds the edits (StopsView, pathway_network).
const fetchStationParts = async (conn: any, stationId: string): Promise<StationParts> => {
  const id = `'${stationId.replace(/'/g, "''")}'`
  const rows = async (sql: string): Promise<Record<string, unknown>[]> => {
    const result = await conn.query(sql)
    return result.toArray().map((row: any) => row.toJSON())
  }
  const stops = (
    await rows(`
      WITH RECURSIVE parts(stop_id, stop_name) AS (
        SELECT stop_id, stop_name FROM StopsView WHERE stop_id = ${id}
        UNION
        SELECT s.stop_id, s.stop_name FROM StopsView s JOIN parts p ON s.parent_station = p.stop_id
      )
      SELECT DISTINCT stop_id, stop_name FROM parts
    `)
  ).map((row) => ({ id: String(row.stop_id), name: String(row.stop_name ?? row.stop_id) }))
  let pathways: string[] = []
  try {
    pathways = (
      await rows(`
        SELECT DISTINCT pathway_id FROM pathway_network
        WHERE from_parent_station = ${id} OR to_parent_station = ${id}
      `)
    ).map((row) => String(row.pathway_id))
  } catch {
    // The app has no pathways (no pathways.txt): nothing to add.
  }
  return { stops, pathways }
}

// The station itself, then its parts and pathways, each part's notices under its name.
export function StationStatus({ stationId, className }: { stationId: string; className?: string }) {
  const { conn, initialized } = useDuckDB() ?? {}
  const stored = useValidationStatus()
  const validated = subjectState(stored, isCliSession()) !== "not-validated"
  const { data } = useQuery({
    queryKey: ["validationStationParts", stationId],
    queryFn: () => fetchStationParts(conn, stationId),
    enabled: Boolean(conn && initialized && stationId && validated),
    retry: false,
  })
  const subjects = useMemo<StatusSubject[]>(() => {
    const stopLabel = (stop: { id: string; name: string }) =>
      stop.name && stop.name !== stop.id ? `${stop.name} (${stop.id})` : stop.id
    const station = data?.stops.find((stop) => stop.id === stationId)
    return [
      { kind: "stop", id: stationId, label: station ? stopLabel(station) : stationId },
      ...(data?.stops ?? [])
        .filter((stop) => stop.id !== stationId)
        .map<StatusSubject>((stop) => ({ kind: "stop", id: stop.id, label: stopLabel(stop) })),
      ...(data?.pathways ?? []).map<StatusSubject>((pathway) => ({
        kind: "pathway",
        id: pathway,
        label: `Pathway ${pathway}`,
      })),
    ]
  }, [data, stationId])
  return <SubjectStatus subjects={subjects} className={className} />
}
