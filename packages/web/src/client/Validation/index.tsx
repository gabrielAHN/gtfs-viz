// The Validation page: the validation report of the dataset imported in this tab, with each notice
// code opening into its troubled rows and each row opening in place into its notice: the warning,
// the feed rows at fault and a map when it has a place. Fix and Fix all open the Edits page with the
// edits that fix a notice, or every notice that has a fix. Imports are validated when they are
// imported (browser app) and saves recheck the edited parts, so this page only shows what is stored.
import { Link } from "@tanstack/react-router"
import { Button } from "@/components/ui/button"
import { useDuckDB } from "@/context/duckdb.client"
import { parseEntityKey, subjectLabel } from "@/lib/gtfs-validation/entities"
import {
  canValidateOnRequest,
  revalidateAll,
  validateImported,
} from "@/lib/gtfs-validation/recheck"
import { useRecheckState } from "@/lib/gtfs-validation/recheckState"
import { useValidationStatus } from "@/lib/gtfs-validation/status"
import ValidationReportView from "@/client/ValidationReport/ValidationReportView"

export const NO_REPORT_TEXT =
  "No validation report for this dataset. GTFS Viz validates a feed when you import it in the browser."

export const OUTDATED_TEXT = "This report may be out of date."

export const FIXES_DROPPED_TEXT =
  "This tab could not keep the fixes of these notices when it was reloaded. Validate the feed again to find them."

// An error message as a sentence (it may not end with a full stop).
const sentence = (text: string) => {
  const trimmed = text.trim()
  return /[.!?]$/.test(trimmed) ? trimmed : `${trimmed}.`
}

type ValidationProps = {
  // The page's search parameters, already checked (links.ts validationSearch).
  code?: string
  subject?: string
  notice?: string
}

const countText = (count: number) =>
  count === 1
    ? "1 notice was found by rechecking edits."
    : `${count.toLocaleString()} notices were found by rechecking edits.`

function Validation({ code, subject, notice }: ValidationProps) {
  const duckDB = useDuckDB()
  const validation = useValidationStatus()
  const { running } = useRecheckState()
  const isCliLaunch = duckDB?.isCliLaunch ?? false
  const outcome = validation?.outcome
  const complete = outcome?.status === "complete" && !validation?.skipped
  const edited =
    outcome?.status === "complete"
      ? (outcome.notices ?? []).filter((notice) => notice.origin === "edit").length
      : 0
  const about = subject ? parseEntityKey(subject) : null

  return (
    <section
      className="mx-auto flex w-full max-w-5xl flex-col gap-4 p-4"
      aria-labelledby="validation"
    >
      <h2 id="validation" className="text-2xl font-bold text-foreground">
        Validation
      </h2>
      {isCliLaunch ? (
        <p className="text-sm">
          Validation runs in the browser app. Run{" "}
          <code className="rounded bg-muted px-1.5 py-0.5 font-mono text-xs">
            gtfs-tools validate &lt;feed&gt;
          </code>{" "}
          to validate this feed.
        </p>
      ) : !validation ? (
        <p className="text-sm">{NO_REPORT_TEXT}</p>
      ) : (
        <>
          {complete && (
            <p className="text-sm text-muted-foreground">
              Validation report for{" "}
              <span className="font-medium text-foreground">{validation.label}</span>, for service
              on {outcome.date}.{edited > 0 && <> {countText(edited)}</>}
            </p>
          )}
          {complete && validation.outdated && (
            <div
              role="status"
              data-testid="validation-outdated"
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-yellow-400 bg-yellow-50 px-3 py-2 text-sm dark:bg-yellow-900/20"
            >
              <p className="min-w-0 flex-1 break-words text-yellow-900 dark:text-yellow-100">
                {OUTDATED_TEXT} {sentence(validation.outdated.reason)} Validate the edited feed
                again to bring it up to date.
              </p>
              <Button
                variant="outline"
                size="sm"
                disabled={running > 0 || !duckDB?.conn}
                onClick={() => void revalidateAll(duckDB?.conn)}
              >
                {running > 0 ? "Checking…" : "Validate again"}
              </Button>
            </div>
          )}
          {complete && validation.fixesDropped && !validation.outdated && (
            <div
              role="status"
              data-testid="validation-fixes-dropped"
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
            >
              <p className="min-w-0 flex-1 break-words">{FIXES_DROPPED_TEXT}</p>
              <Button
                variant="outline"
                size="sm"
                disabled={running > 0 || !duckDB?.conn}
                onClick={() => void revalidateAll(duckDB?.conn)}
              >
                {running > 0 ? "Checking…" : "Validate again"}
              </Button>
            </div>
          )}
          {complete && about && (
            <p className="flex flex-wrap items-center gap-x-3 text-sm" data-testid="subject-filter">
              <span>
                Showing notices about{" "}
                <span className="font-medium text-foreground">{subjectLabel(about)}</span>
              </span>
              <Link
                to="/validation"
                search={code ? { code } : {}}
                className="font-medium text-foreground underline decoration-primary decoration-2 underline-offset-4 hover:decoration-foreground"
              >
                Show all
              </Link>
            </p>
          )}
          {canValidateOnRequest(validation) && (
            // Imported without validation (Skip validation, or no file in the prompt's Validation
            // column): validate the imported files on request, with the same memory check.
            <div
              role="status"
              data-testid="validation-on-request"
              className="flex flex-wrap items-center gap-x-3 gap-y-2 rounded-md border border-border bg-muted/40 px-3 py-2 text-sm"
            >
              <p className="min-w-0 flex-1 break-words">
                This dataset was imported without validation. Validate the imported files now.
              </p>
              <Button
                variant="outline"
                size="sm"
                disabled={running > 0 || !duckDB?.conn}
                onClick={() => void validateImported(duckDB?.conn)}
              >
                {running > 0 ? "Validating…" : "Validate"}
              </Button>
            </div>
          )}
          <ValidationReportView
            validation={validation}
            inFeed
            subject={subject}
            code={code}
            notice={notice}
          />
        </>
      )}
    </section>
  )
}

export default Validation
