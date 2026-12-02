// The Validation status page: the validation report of the dataset imported in this tab.
import { useDuckDB } from "@/context/duckdb.client"
import { useValidationStatus } from "@/lib/gtfs-validation/status"
import ValidationReportView from "@/client/ValidationReport/ValidationReportView"

export const NO_REPORT_TEXT =
  "No validation report for this dataset. GTFS Viz validates a feed when you import it in the browser."

function Status() {
  const duckDB = useDuckDB()
  const validation = useValidationStatus()
  const isCliLaunch = duckDB?.isCliLaunch ?? false

  return (
    <section className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-4" aria-labelledby="status">
      <h2 id="status" className="text-2xl font-bold text-foreground">
        Validation status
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
          <p className="text-sm text-muted-foreground">
            Validation report for{" "}
            <span className="font-medium text-foreground">{validation.label}</span>, for service on{" "}
            {validation.outcome.date}.
          </p>
          <ValidationReportView validation={validation} />
        </>
      )}
    </section>
  )
}

export default Status
