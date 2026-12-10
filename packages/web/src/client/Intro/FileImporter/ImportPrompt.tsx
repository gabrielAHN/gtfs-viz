// The "Browser memory limit" prompt: one row per GTFS file the importer uses, with two checkbox
// columns, GTFS Viz (what is imported, with the importer's dependency rules) and Validation (what is
// validated, any subset), and each column's memory check for its ticked files.
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { CLI_DOCS_URL } from "@/lib/links"
import {
  type GTFSImportFileName,
  type GTFSImportSelection,
  type GTFSWebImportPlan,
} from "@/lib/gtfs-ingestion"
import { formatMemory, promptState } from "@/lib/gtfs-validation/importFlow"

const FEATURE_IMPACT: Partial<Record<GTFSImportFileName, string>> = {
  "shapes.txt": "Route map shapes disabled",
  "stop_times.txt": "Trip stop sequences disabled",
  "trips.txt": "Route service & trips disabled",
  "routes.txt": "Routes section disabled",
  "calendar.txt": "Service calendar filtering disabled",
  "calendar_dates.txt": "Service exceptions disabled",
  "pathways.txt": "Station pathways disabled",
}

export type ImportPromptProps = {
  plan: GTFSWebImportPlan
  reason: string
  imported: GTFSImportSelection
  validated: GTFSImportSelection
  // The prompt after an import ran out of memory: the Validation column shows what was validated,
  // read-only (not run again).
  validatedLocked: boolean
  cliInstallCommand: string
  onImportedChange: (name: GTFSImportFileName, checked: boolean) => void
  onValidatedChange: (name: GTFSImportFileName, checked: boolean) => void
  onRecommended: () => void
  onStart: () => void
  onCancel: () => void
}

function ColumnCheck({
  title,
  text,
  fits,
  testId,
}: {
  title: string
  text: string
  fits: boolean
  testId: string
}) {
  return (
    <div
      className={`min-w-0 rounded-md border px-2.5 py-1.5 text-xs ${
        fits
          ? "border-yellow-300/60 bg-background/70 text-foreground"
          : "border-red-500/60 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-100"
      }`}
      data-testid={testId}
      data-fits={fits ? "true" : "false"}
    >
      <span className="block font-semibold">{title}</span>
      <span className="block" data-testid={`${testId}-text`}>
        {text}
      </span>
    </div>
  )
}

export default function ImportPrompt({
  plan,
  reason,
  imported,
  validated,
  validatedLocked,
  cliInstallCommand,
  onImportedChange,
  onValidatedChange,
  onRecommended,
  onStart,
  onCancel,
}: ImportPromptProps) {
  const state = promptState(plan, imported, validated, validatedLocked)
  const importing = state.imported.length > 0
  const missingStops = importing && !imported["stops.txt"]
  const reduced = plan.files.some((file) => file.available && !imported[file.name])

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-2 sm:p-4">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-prompt-heading"
        className="w-full max-w-2xl max-h-[92vh] bg-yellow-50 dark:bg-yellow-900/20 border-2 border-yellow-400 shadow-lg rounded-lg text-left flex flex-col"
      >
        <div className="shrink-0 px-3 sm:px-4 pt-4 pb-3 space-y-3 border-b border-yellow-300/40">
          <div className="space-y-2">
            <h2
              id="import-prompt-heading"
              className="font-semibold text-yellow-900 dark:text-yellow-100"
            >
              Browser memory limit
            </h2>
            <p className="text-sm text-yellow-800 dark:text-yellow-200">
              {reason} Choose what GTFS Viz imports and what is validated; the Recommended button
              picks sets that fit. Need everything? Use the{" "}
              <a
                href={CLI_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold underline"
              >
                gtfs-tools CLI
              </a>
              : <code className="font-mono break-words">{cliInstallCommand}</code>.
            </p>
            <p
              className="text-xs text-yellow-700 dark:text-yellow-300"
              data-testid="import-prompt-validation-note"
            >
              Only the files you choose are validated.
            </p>
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <ColumnCheck
              title="GTFS Viz"
              text={state.importCheck}
              fits={!importing || state.importFits}
              testId="import-check"
            />
            <ColumnCheck
              title="Validation"
              text={state.validationCheck}
              fits={state.validated.length === 0 || state.validationFits}
              testId="validation-check"
            />
          </div>
          {missingStops && (
            <p className="text-xs font-medium text-yellow-900 dark:text-yellow-100">
              GTFS Viz requires stops.txt in the browser importer. Removing it also removes
              dependent files.
            </p>
          )}
          {!missingStops && importing && reduced && (
            <p className="text-xs text-yellow-700 dark:text-yellow-300">
              Reduced imports may disable route, trip, shape, service, or pathway features.
            </p>
          )}
          {state.blocked && (
            <p
              className="text-xs font-medium text-yellow-900 dark:text-yellow-100"
              data-testid="import-prompt-blocked"
            >
              {state.blocked}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={onRecommended}>
              Recommended
            </Button>
            <Button
              size="sm"
              onClick={onStart}
              disabled={state.disabled}
              data-testid="import-prompt-start"
              data-action={state.action ?? ""}
            >
              {state.label}
            </Button>
            <Button size="sm" variant="ghost" onClick={onCancel}>
              Cancel
            </Button>
          </div>
        </div>
        <div className="overflow-y-auto px-3 sm:px-4 py-3">
          <table className="w-full table-fixed border-separate border-spacing-y-1.5 text-sm">
            <colgroup>
              <col />
              <col className="w-[4.5rem] sm:w-24" />
              <col className="w-[4.5rem] sm:w-24" />
            </colgroup>
            <thead>
              <tr className="text-xs text-yellow-900 dark:text-yellow-100">
                <th scope="col" className="text-left font-semibold">
                  File
                </th>
                <th scope="col" className="font-semibold">
                  GTFS Viz
                </th>
                <th scope="col" className="font-semibold">
                  Validation
                </th>
              </tr>
            </thead>
            <tbody>
              {plan.files.map((file) => {
                const missingDependencies = file.dependencies.filter(
                  (dependency) =>
                    !plan.files.some(
                      (candidate) => candidate.name === dependency && candidate.available,
                    ),
                )
                const importChecked = Boolean(imported[file.name])
                const validateChecked = Boolean(validated[file.name])
                const detail = !file.available
                  ? "Not in feed"
                  : missingDependencies.length > 0
                    ? `Requires ${missingDependencies.join(", ")}`
                    : file.dependencies.length > 0
                      ? `Requires ${file.dependencies.join(", ")}`
                      : "Required for GTFS Viz"
                const impact =
                  file.available && !importChecked ? FEATURE_IMPACT[file.name] : undefined
                const rowClass = !file.available
                  ? "bg-muted/30 opacity-50"
                  : !importChecked && !validateChecked
                    ? "bg-yellow-50/50 dark:bg-yellow-900/10"
                    : "bg-background/70"
                return (
                  <tr key={file.name} className={rowClass} data-file={file.name}>
                    <th
                      scope="row"
                      className="rounded-l-md border-y border-l border-yellow-300/50 px-2 py-1.5 text-left font-normal align-top"
                    >
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                        <span className="font-medium text-foreground">{file.label}</span>
                        <span className="font-mono text-xs text-muted-foreground">{file.name}</span>
                        {file.available && (
                          <span className="text-xs tabular-nums text-muted-foreground">
                            {formatMemory(file.sizeBytes)}
                          </span>
                        )}
                      </span>
                      <span className="block text-xs text-muted-foreground">{detail}</span>
                      {impact && (
                        <span className="block text-xs text-yellow-700 dark:text-yellow-400">
                          {impact}
                        </span>
                      )}
                    </th>
                    <td className="border-y border-yellow-300/50 px-1 py-1.5 text-center align-top">
                      <Checkbox
                        aria-label={`Import ${file.name}`}
                        data-column="import"
                        data-file={file.name}
                        checked={importChecked}
                        disabled={!file.available || missingDependencies.length > 0}
                        onCheckedChange={(checked) => onImportedChange(file.name, checked === true)}
                        className="mt-0.5"
                      />
                    </td>
                    <td className="rounded-r-md border-y border-r border-yellow-300/50 px-1 py-1.5 text-center align-top">
                      <Checkbox
                        aria-label={`Validate ${file.name}`}
                        data-column="validate"
                        data-file={file.name}
                        checked={validateChecked}
                        disabled={!file.available || validatedLocked}
                        onCheckedChange={(checked) =>
                          onValidatedChange(file.name, checked === true)
                        }
                        className="mt-0.5"
                      />
                      {validatedLocked && file.available && (
                        <span className="block text-[0.65rem] leading-tight text-muted-foreground">
                          {validateChecked ? "validated" : "not validated"}
                        </span>
                      )}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  )
}
