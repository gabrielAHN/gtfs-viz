// The body of a validation report, shared by the importer's report dialog and the Validation page:
// counts by severity, notices by code (each code opens into its troubled rows), the problem alert
// (with the gtfs-tools command to copy) and the two downloads.
import { Fragment, useEffect, useId, useMemo, useRef, useState } from "react"
import { Link } from "@tanstack/react-router"
import { BiChevronDown, BiChevronRight } from "react-icons/bi"
import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table"
import {
  buildReport,
  renderNoticesCsv,
  renderReportJson,
  type Severity,
  type ValidationOutcome,
} from "@/lib/gtfs-validation"
import { buildSubjectIndex, entityKey, parseEntityKey } from "@/lib/gtfs-validation/entities"
import { isFixable } from "@/lib/gtfs-validation/fixes"
import { FIX_ALL } from "@/lib/gtfs-validation/fixText"
import {
  leftOutNote,
  notRecheckedCodes,
  notRecheckedNote,
  notValidatedFiles,
} from "@/lib/gtfs-validation/leftOut"
import { countNotices, orderedNotices, type NoticeRow } from "@/lib/gtfs-validation/report"
import { OUTDATED_LABEL, type StoredValidation } from "@/lib/gtfs-validation/status"
import NoticeRows from "./NoticeRows"

const SEVERITY_LABELS: Record<Severity, string> = {
  ERROR: "Error",
  WARNING: "Warning",
  INFO: "Info",
}

const SEVERITY_BADGES: Record<Severity, "destructive" | "default" | "outline"> = {
  ERROR: "destructive",
  WARNING: "default",
  INFO: "outline",
}

export const PROBLEM_TITLES: Record<Exclude<ValidationOutcome["status"], "complete">, string> = {
  "too-large": "This feed is too large to validate in the browser",
  unavailable: "Validation is not available here",
  "out-of-memory": "The browser ran out of memory",
  cancelled: "Validation cancelled",
  failed: "Validation failed",
}

export const SKIPPED_TEXT =
  "Validation was skipped for this import. Import the feed again to validate it."

export const NOTICES_DROPPED_TEXT =
  "The notice list was too large to keep after reloading the page. Import the feed again to see the rows."

const plural = (count: number, word: string) =>
  `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`

// What screen readers hear when a validation ends.
export const validationStatusText = (outcome: ValidationOutcome, skipped = false) =>
  skipped
    ? "Validation skipped."
    : outcome.status === "complete"
      ? `Validation finished: ${plural(outcome.counts.errors, "error")}, ${plural(outcome.counts.warnings, "warning")}, ${plural(outcome.counts.infos, "info")}.`
      : `${PROBLEM_TITLES[outcome.status]}. ${outcome.message}`

const baseName = (fileName: string) =>
  fileName.replace(/\.zip$/i, "").replace(/[^\w.-]+/g, "_") || "feed"

const download = (fileName: string, text: string, type: string) => {
  const url = URL.createObjectURL(new Blob([text], { type }))
  const link = document.createElement("a")
  link.href = url
  link.download = fileName
  document.body.appendChild(link)
  link.click()
  link.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

// The messages end with the gtfs-tools command to run instead; set it as code so it can be copied.
function ProblemMessage({ message }: { message: string }) {
  const at = message.indexOf("gtfs-tools validate ")
  if (at < 0) return <>{message}</>
  return (
    <>
      {message.slice(0, at)}
      <code className="block mt-1 rounded bg-background px-2 py-1 font-mono text-xs text-foreground break-all select-all">
        {message.slice(at)}
      </code>
    </>
  )
}

// Whether the report has downloads: a complete run whose notices are still here.
export const hasDownloads = (validation: StoredValidation) =>
  validation.outcome.status === "complete" && !validation.skipped

// The two download buttons. Disabled, with the reason, when the notices were dropped on reload.
export function ValidationReportDownloads({ validation }: { validation: StoredValidation }) {
  const { outcome, label } = validation
  if (outcome.status !== "complete" || validation.skipped) return null
  const dropped = validation.noticesDropped === true || outcome.notices === null

  const downloadJson = () => {
    if (dropped) return
    const json = renderReportJson(
      buildReport(outcome.summary, outcome.notices ?? [], outcome.label, outcome.date),
    )
    download(`${baseName(label)}-validation-report.json`, json, "application/json")
  }

  const downloadCsv = () => {
    if (dropped) return
    const csv = renderNoticesCsv(outcome.summary, outcome.notices ?? [])
    download(`${baseName(label)}-validation-notices.csv`, csv, "text/csv")
  }

  return (
    <>
      <Button variant="outline" onClick={downloadJson} disabled={dropped}>
        Download report (JSON)
      </Button>
      <Button variant="outline" onClick={downloadCsv} disabled={dropped}>
        Download notices (CSV)
      </Button>
    </>
  )
}

interface ValidationReportViewProps {
  validation: StoredValidation
  // The dialog puts the downloads in its footer instead.
  showDownloads?: boolean
  // Whether each troubled row opens a preview with a link to the page that shows it
  // (NoticePreview.tsx). Only the Validation page has the imported dataset; the importer's dialog (a
  // failed import) has none.
  inFeed?: boolean
  // `kind:id` (the Validation page's subject parameter): only the notices about this entity.
  subject?: string | null
  // A notice code whose rows start expanded and are scrolled into view.
  code?: string | null
  // A notice key (the page's notice parameter): that notice of `code` opens selected, its preview
  // in view and focused.
  notice?: string | null
}

type SummaryRowView = { severity: Severity; code: string; totalNotices: number }

export default function ValidationReportView({
  validation,
  showDownloads = true,
  inFeed = false,
  subject = null,
  code = null,
  notice = null,
}: ValidationReportViewProps) {
  const { outcome } = validation
  const leftOutText = leftOutNote(notValidatedFiles(validation))
  const notices: NoticeRow[] | null =
    outcome.status === "complete" && !validation.noticesDropped ? outcome.notices : null
  const dropped = outcome.status === "complete" && notices === null
  // Notices kept as stored by rechecks without a file validated but not imported.
  const staleCodes = useMemo(
    () => notRecheckedCodes(notices, validation.notRechecked),
    [notices, validation.notRechecked],
  )
  const summary = useMemo<SummaryRowView[]>(
    () => (outcome.status === "complete" ? outcome.summary : []),
    [outcome],
  )
  const idPrefix = useId()
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set())
  const rowRefs = useRef(new Map<string, HTMLTableRowElement>())

  // The notices in report order, by code, and only those about the subject when there is one.
  const byCode = useMemo(() => {
    const map = new Map<string, NoticeRow[]>()
    if (!notices) return map
    const ref = subject ? parseEntityKey(subject) : null
    let kept = notices
    if (ref) {
      const about = new Set(
        (buildSubjectIndex(notices).get(entityKey(ref)) ?? []).map((index) => notices[index]),
      )
      kept = notices.filter((notice) => about.has(notice))
    }
    for (const notice of orderedNotices(summary, kept)) {
      const list = map.get(notice.code) ?? []
      list.push(notice)
      map.set(notice.code, list)
    }
    return map
  }, [notices, subject, summary])

  const filtered = Boolean(notices && subject && parseEntityKey(subject))
  const rows: SummaryRowView[] = filtered
    ? summary
        .filter((row) => (byCode.get(row.code)?.length ?? 0) > 0)
        .map((row) => ({ ...row, totalNotices: byCode.get(row.code)?.length ?? 0 }))
    : summary
  const counts = filtered
    ? countNotices(rows)
    : outcome.status === "complete"
      ? outcome.counts
      : null

  // The notices with a fix, by code: only the Validation page can fix the feed it shows, and not from
  // a report that may be out of date (a fix's reason can be gone).
  const canFix = inFeed && !validation.outdated
  const fixable = useMemo(() => {
    const byCode = new Map<string, number>()
    for (const row of canFix && notices ? notices : []) {
      if (!isFixable(row, validation.leftOut ?? [])) continue
      byCode.set(row.code, (byCode.get(row.code) ?? 0) + 1)
    }
    return byCode
  }, [canFix, notices, validation.leftOut])
  const fixableCount = [...fixable.values()].reduce((sum, count) => sum + count, 0)

  const codeShown = code && rows.some((row) => row.code === code) ? code : null
  useEffect(() => {
    if (!codeShown || !notices) return
    setExpanded((previous) =>
      previous.has(codeShown) ? previous : new Set(previous).add(codeShown),
    )
    const frame = requestAnimationFrame(() =>
      rowRefs.current.get(codeShown)?.scrollIntoView({ block: "center" }),
    )
    return () => cancelAnimationFrame(frame)
  }, [codeShown, notices])

  const toggle = (rowCode: string) =>
    setExpanded((previous) => {
      const next = new Set(previous)
      if (!next.delete(rowCode)) next.add(rowCode)
      return next
    })

  if (validation.skipped) {
    return (
      <p role="note" className="rounded-md border px-3 py-2 text-sm">
        {SKIPPED_TEXT}
      </p>
    )
  }

  if (outcome.status !== "complete" || !counts) {
    const problem = outcome.status !== "complete" ? outcome : null
    return (
      <div
        role="alert"
        className="rounded-md border-2 border-yellow-400 bg-yellow-50 dark:bg-yellow-900/20 p-3 space-y-2"
      >
        <p className="font-semibold text-yellow-900 dark:text-yellow-100">
          {problem ? PROBLEM_TITLES[problem.status] : ""}
        </p>
        <p className="text-sm text-yellow-800 dark:text-yellow-200 break-words">
          {problem ? <ProblemMessage message={problem.message} /> : null}
        </p>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-col gap-4">
      {leftOutText && (
        <p role="note" className="text-sm text-muted-foreground" data-testid="validation-left-out">
          {leftOutText}
        </p>
      )}
      {validation.notRechecked && (
        <p
          role="note"
          className="text-sm text-yellow-900 dark:text-yellow-100"
          data-testid="validation-not-rechecked"
        >
          {notRecheckedNote(validation.notRechecked.files)}
        </p>
      )}
      <ul className="grid grid-cols-3 gap-2 text-center" aria-label="Notices by severity">
        {(
          [
            ["Errors", counts.errors, counts.errors > 0 ? "text-destructive" : "text-foreground"],
            ["Warnings", counts.warnings, "text-foreground"],
            ["Infos", counts.infos, "text-muted-foreground"],
          ] as const
        ).map(([label, count, tone]) => (
          <li key={label} className="rounded-md border px-3 py-2">
            <span className={`block text-2xl font-semibold tabular-nums ${tone}`}>
              {count.toLocaleString()}
            </span>
            <span className="block text-xs text-muted-foreground">{label}</span>
          </li>
        ))}
      </ul>
      {fixableCount > 0 && !filtered && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2" data-testid="fix-all">
          <Button asChild size="sm">
            <Link to="/export" search={{ fix: FIX_ALL }}>
              Fix all
            </Link>
          </Button>
          <p className="text-sm text-muted-foreground">
            {`${fixableCount.toLocaleString()} of ${plural(notices?.length ?? 0, "notice")} can be fixed here. You see every edit before you save.`}
          </p>
        </div>
      )}
      {rows.length === 0 ? (
        <p className="text-sm">
          {filtered
            ? "No notices about this."
            : "No notices: the feed passed every rule checked here."}
        </p>
      ) : (
        <div className="min-h-0 overflow-y-auto rounded-md border">
          <Table className="table-fixed">
            <caption className="sr-only">Notices by code</caption>
            <TableHeader>
              <TableRow>
                <TableHead className="w-24">Severity</TableHead>
                <TableHead>Code</TableHead>
                <TableHead className="w-24 text-right">Notices</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row) => {
                const open = notices !== null && expanded.has(row.code)
                const panelId = `${idPrefix}-notices-${row.code}`
                return (
                  <Fragment key={`${row.severity}-${row.code}`}>
                    <TableRow
                      ref={(element: HTMLTableRowElement | null) => {
                        if (element) rowRefs.current.set(row.code, element)
                        else rowRefs.current.delete(row.code)
                      }}
                      data-code={row.code}
                      className="scroll-mt-24"
                    >
                      <TableCell className="align-top">
                        <Badge variant={SEVERITY_BADGES[row.severity]}>
                          {SEVERITY_LABELS[row.severity]}
                        </Badge>
                      </TableCell>
                      <TableCell className="font-mono text-xs break-all">
                        {notices !== null ? (
                          <button
                            type="button"
                            aria-expanded={open}
                            aria-controls={panelId}
                            aria-label={`${open ? "Hide" : "Show"} notices of ${row.code}`}
                            onClick={() => toggle(row.code)}
                            className="-ml-1 flex w-full items-start gap-1 rounded px-1 py-0.5 text-left font-mono hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                          >
                            {open ? (
                              <BiChevronDown
                                className="mt-px h-4 w-4 shrink-0"
                                aria-hidden="true"
                              />
                            ) : (
                              <BiChevronRight
                                className="mt-px h-4 w-4 shrink-0"
                                aria-hidden="true"
                              />
                            )}
                            <span className="break-all">{row.code}</span>
                          </button>
                        ) : (
                          row.code
                        )}
                        {staleCodes.has(row.code) && (
                          <span
                            className="mt-0.5 block font-sans text-yellow-900 dark:text-yellow-100"
                            data-testid="code-not-rechecked"
                          >
                            {OUTDATED_LABEL.trim()}
                          </span>
                        )}
                        {!filtered && fixable.has(row.code) && (
                          <span
                            className="mt-0.5 block font-sans text-muted-foreground"
                            data-testid="code-fixable"
                          >
                            {`${fixable.get(row.code)?.toLocaleString()} fixable`}
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-right align-top tabular-nums">
                        {row.totalNotices.toLocaleString()}
                      </TableCell>
                    </TableRow>
                    {open && (
                      <TableRow className="bg-muted/20">
                        <TableCell colSpan={3} className="p-0">
                          <NoticeRows
                            id={panelId}
                            code={row.code}
                            rows={byCode.get(row.code) ?? []}
                            inFeed={inFeed}
                            canFix={canFix}
                            leftOut={validation.leftOut ?? []}
                            selected={row.code === codeShown ? notice : null}
                          />
                        </TableCell>
                      </TableRow>
                    )}
                  </Fragment>
                )
              })}
            </TableBody>
          </Table>
        </div>
      )}
      {dropped && <p className="text-sm text-muted-foreground">{NOTICES_DROPPED_TEXT}</p>}
      {showDownloads && (
        <div className="flex flex-wrap gap-2">
          <ValidationReportDownloads validation={validation} />
        </div>
      )}
    </div>
  )
}
