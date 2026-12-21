// The panel under a selected notice on the Validation page, in this order: the warning (severity,
// title, one-line description, the notice's fields as the notice has them), the feed rows the notice
// is about with the fields at fault marked (a ring, an edge bar and a severity icon, as the pages
// marked them), and a map when the notice has a place. Nothing in it links to another page. The rows
// are read when the panel opens (fetchValidationPanel.ts), one panel per table at a time.
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { cn } from "@/lib/utils"
import { useDuckDB } from "@/context/duckdb.client"
import { fetchPreviewAvailability } from "@/lib/duckdb/DataFetching/fetchNoticeGeometry"
import { fetchValidationPanel } from "@/lib/duckdb/DataFetching/fetchValidationPanel"
import { canPreview } from "@/lib/gtfs-validation/noticeGeometry"
import { noticeKey } from "@/lib/gtfs-validation/noticeKey"
import {
  noticePanelPlan,
  type FeedRow,
  type FeedTable,
  type NoticePanelPlan,
} from "@/lib/gtfs-validation/noticePanel"
import type { NoticeRow, Severity } from "@/lib/gtfs-validation/report"
import { MarkIcon, markEdge, markRing } from "@/client/Routes/noticeMarks"
import ServiceCalendarStrip from "@/client/Routes/SelectedRoutes/RouteService/ServiceCalendarStrip"
import { NoticeMapPanel } from "./NoticeMapPreview"

const SEVERITY_LABELS: Record<Severity, string> = {
  ERROR: "Error",
  WARNING: "Warning",
  INFO: "Info",
}

const severityOf = (value: string): Severity =>
  value === "ERROR" || value === "WARNING" ? value : "INFO"

// Values longer than this are cut, the full value in the cell's title.
const MAX_CELL_CHARS = 40

function Cell({ value, title }: { value: string; title?: string }) {
  const cut = value.length > MAX_CELL_CHARS ? `${value.slice(0, MAX_CELL_CHARS)}…` : value
  return (
    <span
      className="whitespace-pre font-mono"
      title={title ?? (cut !== value ? value : undefined)}
      data-value={value}
    >
      {cut === "" ? <span className="text-muted-foreground">(empty)</span> : cut}
    </span>
  )
}

// A cell of a feed row: the value as the feed has it (the notice's value where the import could not
// keep it), marked when it is a field at fault.
function FieldCell({
  row,
  column,
  plan,
  stopName,
}: {
  row: FeedRow
  column: string
  plan: NoticePanelPlan
  stopName?: string
}) {
  const severity = severityOf(plan.severity)
  const fault = row.marked && row.fields.includes(column)
  const written = row.asWritten[column]
  const value = written ?? row.values[column] ?? ""
  return (
    <td
      className={cn("px-2 py-1 align-top", fault && cn("ring-2 ring-inset", markRing(severity)))}
      data-column={column}
      data-notice-highlight={fault ? plan.code : undefined}
    >
      <span className="inline-flex items-center gap-1.5">
        <Cell
          value={value}
          title={written !== undefined ? `As the feed wrote it: ${written}` : undefined}
        />
        {stopName && <span className="font-sans text-muted-foreground">{stopName}</span>}
        {fault && <MarkIcon code={plan.code} severity={severity} />}
      </span>
    </td>
  )
}

function RowsTable({
  table,
  plan,
  stopNames,
}: {
  table: FeedTable
  plan: NoticePanelPlan
  stopNames: Record<string, string>
}) {
  const severity = severityOf(plan.severity)
  const names = table.file === "stop_times.txt" ? stopNames : {}
  return (
    <table className="w-max min-w-full text-left text-xs">
      <caption className="sr-only">{`${table.file}: the rows of this notice`}</caption>
      <thead>
        <tr className="border-b bg-muted/50 text-muted-foreground">
          <th scope="col" className="px-2 py-1 font-medium">
            Row
          </th>
          {table.columns.map((column) => (
            <th
              key={column}
              scope="col"
              className="whitespace-nowrap px-2 py-1 font-mono font-medium"
            >
              {column}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.rows.map((row, index) => (
          <tr
            key={`${row.row}-${index}`}
            data-row={row.row ?? undefined}
            data-marked={row.marked ? "true" : undefined}
            className={cn("border-b last:border-0", !row.marked && "text-muted-foreground")}
          >
            <th
              scope="row"
              className={cn(
                "whitespace-nowrap px-2 py-1 text-left font-normal tabular-nums",
                row.marked && cn("border-l-4 font-medium text-foreground", markEdge(severity)),
              )}
            >
              {row.row ?? "—"}
            </th>
            {table.columns.map((column) => (
              <FieldCell
                key={column}
                row={row}
                column={column}
                plan={plan}
                stopName={column === "stop_id" ? names[row.values.stop_id] : undefined}
              />
            ))}
          </tr>
        ))}
      </tbody>
    </table>
  )
}

// Two trips side by side: a row per column of trips.txt, the trips as columns; the columns whose
// values differ are marked (what the compare view showed).
function PairTable({ table, plan }: { table: FeedTable; plan: NoticePanelPlan }) {
  const severity = severityOf(plan.severity)
  const differs = new Set(table.differs ?? [])
  const [a, b] = table.rows
  return (
    <table className="w-max min-w-full text-left text-xs" data-layout="pair">
      <caption className="sr-only">trips.txt: the two trips of this notice side by side</caption>
      <thead>
        <tr className="border-b bg-muted/50 text-muted-foreground">
          <th scope="col" className="px-2 py-1 font-medium">
            Column
          </th>
          {[a, b].map((row, index) => (
            <th key={index} scope="col" className="whitespace-nowrap px-2 py-1 font-medium">
              {`Row ${row.row ?? "—"}`}
            </th>
          ))}
        </tr>
      </thead>
      <tbody>
        {table.columns.map((column) => {
          const fault = differs.has(column)
          return (
            <tr
              key={column}
              data-column={column}
              data-differs={fault ? "true" : undefined}
              className={cn("border-b last:border-0", !fault && "text-muted-foreground")}
            >
              <th
                scope="row"
                className={cn(
                  "whitespace-nowrap px-2 py-1 text-left font-mono font-normal",
                  fault && cn("border-l-4 font-medium text-foreground", markEdge(severity)),
                )}
              >
                {column}
              </th>
              {[a, b].map((row, index) => (
                <td
                  key={index}
                  className={cn("px-2 py-1", fault && cn("ring-2 ring-inset", markRing(severity)))}
                  data-notice-highlight={fault ? plan.code : undefined}
                >
                  <span className="inline-flex items-center gap-1.5">
                    <Cell value={row.values[column] ?? ""} />
                    {fault && <MarkIcon code={plan.code} severity={severity} />}
                  </span>
                </td>
              ))}
            </tr>
          )
        })}
      </tbody>
    </table>
  )
}

function FeedTableView({
  table,
  plan,
  stopNames,
}: {
  table: FeedTable
  plan: NoticePanelPlan
  stopNames: Record<string, string>
}) {
  return (
    <div
      className="space-y-1"
      data-testid="notice-feed-table"
      data-file={table.file}
      data-state={table.state}
    >
      <p className="font-mono text-xs font-medium">{table.file}</p>
      {table.state === "rows" ? (
        <div className="max-w-full overflow-x-auto rounded border bg-background">
          {table.layout === "pair" ? (
            <PairTable table={table} plan={plan} />
          ) : (
            <RowsTable table={table} plan={plan} stopNames={stopNames} />
          )}
        </div>
      ) : null}
      {table.note && (
        <p className="text-xs text-muted-foreground" data-testid="notice-feed-note">
          {table.note}
        </p>
      )}
    </div>
  )
}

function Section({
  title,
  children,
  testId,
}: {
  title: string
  children: ReactNode
  testId: string
}) {
  return (
    <section className="space-y-2" data-testid={testId}>
      <h5 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        {title}
      </h5>
      {children}
    </section>
  )
}

type NoticePanelProps = {
  id: string
  notice: NoticeRow
  // The files left out of the import: their rows are not in GTFS Viz.
  leftOut: readonly string[]
  // The subject the row names ("stop S1"), for the panel's name.
  subject: string
}

export default function NoticePanel({ id, notice, leftOut, subject }: NoticePanelProps) {
  const duckDB = useDuckDB()
  const conn = duckDB?.conn
  const ready = !!conn && (duckDB?.initialized ?? false)
  const plan = useMemo(() => noticePanelPlan(notice), [notice])
  const severity = severityOf(plan.severity)
  const key = noticeKey(notice)
  const leftKey = leftOut.join(",")
  const { data, isError, error, dataUpdatedAt } = useQuery({
    queryKey: ["noticePanel", key, notice.notice, leftKey],
    queryFn: () => fetchValidationPanel(conn, plan, leftOut),
    enabled: ready && plan.parts.length > 0,
    // The rows change with edits: read them again each time the panel opens.
    gcTime: 0,
  })
  const { data: imported } = useQuery({
    queryKey: ["noticePreviewAvailability"],
    queryFn: () => fetchPreviewAvailability(conn),
    enabled: ready && plan.geometry !== null,
  })
  const showMap = !!plan.geometry && !!imported && canPreview(plan.geometry, imported)

  // The panel is as wide as the notice table's visible part, not the whole (scrolling) table.
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | undefined>()
  useEffect(() => {
    const scroller = wrapper.current?.parentElement?.closest(".overflow-x-auto")
    if (!scroller) return
    const measure = () => setWidth(scroller.clientWidth - 2)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [])

  const state = plan.parts.length === 0 ? "ready" : isError ? "error" : data ? "ready" : "loading"

  return (
    <div
      ref={wrapper}
      id={id}
      role="region"
      aria-label={`${plan.title}: ${subject}`}
      tabIndex={-1}
      data-testid="notice-panel"
      data-group={plan.group}
      data-state={state}
      data-loaded-at={data ? dataUpdatedAt : undefined}
      className="sticky left-0 space-y-4 border-l-4 border-l-primary/60 p-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      style={width ? { width } : undefined}
    >
      <section className="space-y-2" data-testid="notice-warning">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <MarkIcon code={plan.code} severity={severity} />
          <span className="text-xs font-medium" data-testid="notice-severity">
            {SEVERITY_LABELS[severity]}
          </span>
          <h4 className="text-sm font-semibold" data-testid="notice-title">
            {plan.title}
          </h4>
          <code className="font-mono text-xs text-muted-foreground">{plan.code}</code>
        </div>
        {plan.description && (
          <p className="text-sm" data-testid="notice-description">
            {plan.description}
          </p>
        )}
        {plan.fields.length > 0 && (
          <dl
            className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-4 gap-y-1 text-xs"
            data-testid="notice-fields"
          >
            {plan.fields.map((field) => (
              <div key={field.name} className="contents" data-field={field.name}>
                <dt className="text-muted-foreground" title={field.name}>
                  {field.label}
                </dt>
                <dd className="whitespace-pre-wrap break-all font-mono">{field.value}</dd>
              </div>
            ))}
          </dl>
        )}
      </section>

      <Section title="In the feed" testId="notice-in-feed">
        {plan.parts.length === 0 ? (
          <p className="text-xs" data-testid="notice-about">
            {plan.about}
          </p>
        ) : isError ? (
          <p className="text-xs text-destructive">{`Could not read the rows: ${(error as Error)?.message ?? error}`}</p>
        ) : !data ? (
          <div className="h-16 animate-pulse rounded border" aria-hidden="true" />
        ) : (
          <div className="space-y-3">
            {plan.group === "calendar" && data.service && (
              <div data-testid="notice-calendar-strip">
                <ServiceCalendarStrip service={data.service as Record<string, any>} />
              </div>
            )}
            {data.tables.map((table, index) => (
              <FeedTableView
                key={`${table.file}-${index}`}
                table={table}
                plan={plan}
                stopNames={data.stopNames}
              />
            ))}
          </div>
        )}
      </Section>

      {showMap && plan.geometry && (
        <Section title="Map" testId="notice-map">
          <NoticeMapPanel
            id={`${id}-map`}
            geometry={plan.geometry}
            cacheKey={`${plan.code}|${key}|${notice.notice}`}
            fill
          />
        </Section>
      )}
    </div>
  )
}
