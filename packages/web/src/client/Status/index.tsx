// The Validation status page: the validation report of the dataset imported in this tab, and the
// button that validates it. Imports are not validated by themselves.
import { useDuckDB } from "@/context/duckdb.client"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { useValidationStatus } from "@/lib/gtfs-validation/status"
import {
  cancelValidation,
  startValidation,
  useValidationRun,
  useValidationSource,
  type ValidationRunner,
} from "@/lib/gtfs-validation/onDemand"
import { browserValidationRunner } from "@/lib/gtfs-validation/browser"
import ValidationReportView from "@/client/ValidationReport/ValidationReportView"

export const NOT_VALIDATED_TEXT =
  "This feed has not been validated. Validation checks it with GTFS DuckDB's rules in a separate browser database; a big feed can take a minute."

export const NO_REPORT_TEXT =
  "No validation report for this dataset. Import the feed again to validate it in the browser."

export const DATASET_CLOSED_TEXT =
  "The dataset is closed while the feed is validated, so the validator has the memory it used. It opens again when validation ends."

export const DATASET_IN_MEMORY_TEXT =
  "This browser keeps the dataset in memory (no private file storage here), so it stays open while the feed is validated and a big feed can run out of memory. Open GTFS Viz over https or on localhost to avoid that."

export const REOPENING_MESSAGE = "Opening the dataset again"

function Status() {
  const duckDB = useDuckDB()
  const validation = useValidationStatus()
  const source = useValidationSource()
  const run = useValidationRun()
  const isCliLaunch = duckDB?.isCliLaunch ?? false

  const validate = () => {
    const closeDataset = duckDB?.runWithDatasetClosed
    // The dataset's database is closed during the run (its memory goes to the validator) and
    // reopened before the report is stored.
    const runner: ValidationRunner = closeDataset
      ? (file, signal, onProgress) =>
          closeDataset(async () => {
            const outcome = await browserValidationRunner(file, signal, onProgress)
            onProgress({ percent: 100, message: REOPENING_MESSAGE })
            return outcome
          })
      : browserValidationRunner
    void startValidation(runner)
  }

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
      ) : run ? (
        <div className="flex flex-col gap-3" aria-busy="true">
          <p className="text-sm">
            Validating <span className="font-medium text-foreground">{run.label}</span>
          </p>
          <Progress value={run.percent} max={100} aria-label="Validation progress" />
          <p className="text-sm text-muted-foreground" data-validation-progress>
            {run.message}
          </p>
          {duckDB?.datasetClosed && (
            <p className="text-sm text-muted-foreground" data-dataset-closed>
              {DATASET_CLOSED_TEXT}
            </p>
          )}
          <div>
            <Button variant="outline" onClick={cancelValidation}>
              Cancel validation
            </Button>
          </div>
        </div>
      ) : (
        <>
          {!validation && <p className="text-sm">{source ? NOT_VALIDATED_TEXT : NO_REPORT_TEXT}</p>}
          {validation && (
            <>
              <p className="text-sm text-muted-foreground">
                Validation report for{" "}
                <span className="font-medium text-foreground">{validation.label}</span>, for service
                on {validation.outcome.date}.
              </p>
              <ValidationReportView validation={validation} />
            </>
          )}
          {source && duckDB?.storage === "memory" && (
            <p className="text-sm text-muted-foreground" data-dataset-in-memory>
              {DATASET_IN_MEMORY_TEXT}
            </p>
          )}
          {source && (
            <div>
              <Button variant={validation ? "outline" : "default"} onClick={validate}>
                {validation ? "Validate again" : "Validate feed"}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

export default Status
