// The Validation page: the validation report of the dataset imported in this tab, with each notice
// code opening into its troubled rows and a link from each row to the view that shows it. Imports
// are validated when they are imported (browser app) and saves recheck the edited parts, so this
// page only shows what is stored.
import { Link } from "@tanstack/react-router"
import { useDuckDB } from "@/context/duckdb.client"
import { parseEntityKey, subjectLabel } from "@/lib/gtfs-validation/entities"
import { useValidationStatus } from "@/lib/gtfs-validation/status"
import ValidationReportView from "@/client/ValidationReport/ValidationReportView"

export const NO_REPORT_TEXT =
  "No validation report for this dataset. GTFS Viz validates a feed when you import it in the browser."

type ValidationProps = {
  // The page's search parameters, already checked (links.ts validationSearch).
  code?: string
  subject?: string
}

const countText = (count: number) =>
  count === 1
    ? "1 notice was found by rechecking edits."
    : `${count.toLocaleString()} notices were found by rechecking edits.`

function Validation({ code, subject }: ValidationProps) {
  const duckDB = useDuckDB()
  const validation = useValidationStatus()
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
          {complete && about && (
            <p className="flex flex-wrap items-center gap-x-3 text-sm" data-testid="subject-filter">
              <span>
                Showing notices about{" "}
                <span className="font-medium text-foreground">{subjectLabel(about)}</span>
              </span>
              <Link
                to="/validation"
                search={code ? { code } : {}}
                className="font-medium text-primary underline-offset-4 hover:underline"
              >
                Show all
              </Link>
            </p>
          )}
          <ValidationReportView validation={validation} links subject={subject} code={code} />
        </>
      )}
    </section>
  )
}

export default Validation
