import { Badge } from "@/components/ui/badge"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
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

export type ValidationReportState = { file: File; outcome: ValidationOutcome }

interface ValidationReportDialogProps {
  report: ValidationReportState | null
  onImport: (file: File) => void
  onClose: () => void
  // Where focus goes when the dialog closes. The element focused when it opened (the progress view's
  // Cancel button) is gone by then, so without this focus falls back to the page.
  returnFocusTo?: React.RefObject<HTMLElement | null>
}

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

const PROBLEM_TITLES: Record<Exclude<ValidationOutcome["status"], "complete">, string> = {
  "too-large": "This feed is too large to validate in the browser",
  unavailable: "Validation is not available here",
  "out-of-memory": "The browser ran out of memory",
  cancelled: "Validation cancelled",
  failed: "Validation failed",
}

const plural = (count: number, word: string) =>
  `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`

export const validationStatusText = (outcome: ValidationOutcome) =>
  outcome.status === "complete"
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

export default function ValidationReportDialog({
  report,
  onImport,
  onClose,
  returnFocusTo,
}: ValidationReportDialogProps) {
  const outcome = report?.outcome
  const complete = outcome?.status === "complete" ? outcome : null
  const problem = outcome && outcome.status !== "complete" ? outcome : null

  const downloadJson = () => {
    if (!report || !complete) return
    const json = renderReportJson(
      buildReport(complete.summary, complete.notices ?? [], complete.label, complete.date),
    )
    download(`${baseName(report.file.name)}-validation-report.json`, json, "application/json")
  }

  const downloadCsv = () => {
    if (!report || !complete) return
    const csv = renderNoticesCsv(complete.summary, complete.notices ?? [])
    download(`${baseName(report.file.name)}-validation-notices.csv`, csv, "text/csv")
  }

  return (
    <Dialog open={Boolean(report)} onOpenChange={(open) => !open && onClose()}>
      {report && outcome && (
        <DialogContent
          hideCloseButton
          className="max-w-2xl max-h-[90vh] flex flex-col"
          onCloseAutoFocus={(event) => {
            const target = returnFocusTo?.current
            if (!target?.isConnected) return
            event.preventDefault()
            target.focus()
          }}
        >
          <DialogHeader>
            <DialogTitle>Validation report</DialogTitle>
            <DialogDescription>
              {report.file.name}, checked against the MobilityData GTFS rules for the eight files
              GTFS Viz imports, for service on {outcome.date}.
            </DialogDescription>
          </DialogHeader>

          {complete ? (
            <>
              <ul className="grid grid-cols-3 gap-2 text-center" aria-label="Notices by severity">
                {(
                  [
                    [
                      "Errors",
                      complete.counts.errors,
                      complete.counts.errors > 0 ? "text-destructive" : "text-foreground",
                    ],
                    ["Warnings", complete.counts.warnings, "text-foreground"],
                    ["Infos", complete.counts.infos, "text-muted-foreground"],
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
              {complete.summary.length === 0 ? (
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
                      {complete.summary.map((row) => (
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
            </>
          ) : (
            problem && (
              <div
                role="alert"
                className="rounded-md border-2 border-yellow-400 bg-yellow-50 dark:bg-yellow-900/20 p-3 space-y-2"
              >
                <p className="font-semibold text-yellow-900 dark:text-yellow-100">
                  {PROBLEM_TITLES[problem.status]}
                </p>
                <p className="text-sm text-yellow-800 dark:text-yellow-200 break-words">
                  <ProblemMessage message={problem.message} />
                </p>
                <p className="text-xs text-yellow-700 dark:text-yellow-300">
                  You can still import the feed.
                </p>
              </div>
            )
          )}

          <DialogFooter className="gap-2 sm:gap-0 flex-wrap">
            {complete && (
              <>
                <Button variant="outline" onClick={downloadJson}>
                  Download report (JSON)
                </Button>
                <Button variant="outline" onClick={downloadCsv}>
                  Download notices (CSV)
                </Button>
              </>
            )}
            <Button onClick={() => onImport(report.file)}>Import feed</Button>
            <Button variant="ghost" onClick={onClose}>
              Close
            </Button>
          </DialogFooter>
        </DialogContent>
      )}
    </Dialog>
  )
}
