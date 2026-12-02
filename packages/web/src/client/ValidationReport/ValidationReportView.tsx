// The body of a validation report, shared by the importer's report dialog and the Validation status page:
// counts by severity, notices by code, the problem alert (with the gtfs-tools command to copy) and
// the two downloads.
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
import type { StoredValidation } from "@/lib/gtfs-validation/status"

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
  "The notice list was too large to keep after reloading the page. Import the feed again to download it."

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
}

export default function ValidationReportView({
  validation,
  showDownloads = true,
}: ValidationReportViewProps) {
  const { outcome } = validation
  const dropped =
    outcome.status === "complete" &&
    (validation.noticesDropped === true || outcome.notices === null)

  if (validation.skipped) {
    return (
      <p role="note" className="rounded-md border px-3 py-2 text-sm">
        {SKIPPED_TEXT}
      </p>
    )
  }

  if (outcome.status !== "complete") {
    return (
      <div
        role="alert"
        className="rounded-md border-2 border-yellow-400 bg-yellow-50 dark:bg-yellow-900/20 p-3 space-y-2"
      >
        <p className="font-semibold text-yellow-900 dark:text-yellow-100">
          {PROBLEM_TITLES[outcome.status]}
        </p>
        <p className="text-sm text-yellow-800 dark:text-yellow-200 break-words">
          <ProblemMessage message={outcome.message} />
        </p>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-col gap-4">
      <ul className="grid grid-cols-3 gap-2 text-center" aria-label="Notices by severity">
        {(
          [
            [
              "Errors",
              outcome.counts.errors,
              outcome.counts.errors > 0 ? "text-destructive" : "text-foreground",
            ],
            ["Warnings", outcome.counts.warnings, "text-foreground"],
            ["Infos", outcome.counts.infos, "text-muted-foreground"],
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
      {outcome.summary.length === 0 ? (
        <p className="text-sm">No notices: the feed passed every rule checked here.</p>
      ) : (
        <div className="min-h-0 overflow-y-auto rounded-md border">
          <Table>
            <caption className="sr-only">Notices by code</caption>
            <TableHeader>
              <TableRow>
                <TableHead>Severity</TableHead>
                <TableHead>Code</TableHead>
                <TableHead className="text-right">Notices</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {outcome.summary.map((row) => (
                <TableRow key={`${row.severity}-${row.code}`}>
                  <TableCell>
                    <Badge variant={SEVERITY_BADGES[row.severity]}>
                      {SEVERITY_LABELS[row.severity]}
                    </Badge>
                  </TableCell>
                  <TableCell className="font-mono text-xs break-all">{row.code}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {row.totalNotices.toLocaleString()}
                  </TableCell>
                </TableRow>
              ))}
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
