// The "Browser memory limit" prompt: one row per GTFS file the importer uses, with two checkbox
// columns, GTFS Viz (what is imported, with the importer's dependency rules) and Validation (what is
// validated, any subset), and each column's memory check for its ticked files as a chip. What each
// file needs and what leaving it out disables sit behind the Details toggle, not on every row.
import { useEffect, useRef, type RefObject } from "react"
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
  onImportedChange: (name: GTFSImportFileName, checked: boolean) => void
  onValidatedChange: (name: GTFSImportFileName, checked: boolean) => void
  onRecommended: () => void
  onStart: () => void
  // Cancel, the Cancel button and Escape alike.
  onCancel: () => void
  // The dialog element, for the report dialog to give focus back to (it can open over the prompt).
  dialogRef?: RefObject<HTMLDivElement>
}

const FOCUSABLE =
  'button:not([disabled]), a[href], input:not([disabled]), summary, [tabindex]:not([tabindex="-1"])'

// The prompt's focusable elements in tab order (DOM order: no positive tabindex here), visible ones only
// (the closed Details' content is not).
const focusables = (dialog: HTMLElement) =>
  [...dialog.querySelectorAll<HTMLElement>(FOCUSABLE)].filter(
    (el) => el.getClientRects().length > 0 && !el.closest("details:not([open]) > :not(summary)"),
  )

// Where focus goes when the prompt opens: the first file's checkbox, else the start button.
const initialTarget = (dialog: HTMLElement) =>
  dialog.querySelector<HTMLElement>('button[role="checkbox"]:not([disabled])') ??
  dialog.querySelector<HTMLElement>('[data-testid="import-prompt-start"]:not([disabled])') ??
  focusables(dialog)[0] ??
  dialog

// Another dialog over the prompt (the failed import's report, a Radix dialog in a portal): it owns
// the keyboard while it is open.
const otherDialogOpen = (dialog: HTMLElement) =>
  [...document.querySelectorAll<HTMLElement>('[role="dialog"], [role="alertdialog"]')].some(
    (el) => el !== dialog && !dialog.contains(el) && el.dataset.state !== "closed",
  )

// A modal's keyboard rules without moving the prompt into a portal (Radix Dialog would put it in
// document.body above the report dialog that can open over it, and block that dialog's pointer
// events): focus moves in on open, Tab and Shift+Tab wrap inside, Escape is Cancel.
function useModalKeyboard(dialogRef: RefObject<HTMLDivElement>, onCancel: () => void) {
  const cancelRef = useRef(onCancel)
  cancelRef.current = onCancel
  useEffect(() => {
    const dialog = dialogRef.current
    if (!dialog) return
    if (!otherDialogOpen(dialog)) initialTarget(dialog).focus()
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || otherDialogOpen(dialog)) return
      if (event.key === "Escape") {
        event.preventDefault()
        cancelRef.current()
        return
      }
      if (event.key !== "Tab") return
      const items = focusables(dialog)
      if (items.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const first = items[0]
      const last = items[items.length - 1]
      const active = document.activeElement as HTMLElement | null
      const inside = active !== null && active !== dialog && dialog.contains(active)
      if (!inside || (event.shiftKey ? active === first : active === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    }
    // Focus that lands outside (a click on the page behind, script) comes back in.
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target as Node | null
      if (!target || dialog.contains(target) || otherDialogOpen(dialog)) return
      if (target instanceof Element && target.closest('[role="dialog"], [role="alertdialog"]'))
        return
      initialTarget(dialog).focus()
    }
    document.addEventListener("keydown", onKeyDown)
    document.addEventListener("focusin", onFocusIn)
    return () => {
      document.removeEventListener("keydown", onKeyDown)
      document.removeEventListener("focusin", onFocusIn)
    }
  }, [dialogRef])
}

// A column's memory check: "GTFS Viz 856 MB / 4.3 GB · fits". Says "too large" in words, not
// only in red.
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
      className={`inline-flex min-w-0 items-baseline gap-1.5 rounded-full border px-2.5 py-0.5 text-xs ${
        fits
          ? "border-yellow-400/70 bg-background/70 text-foreground"
          : "border-red-500/70 bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-100"
      }`}
      title="Estimated memory of the ticked files / what the browser can use"
      data-testid={testId}
      data-fits={fits ? "true" : "false"}
    >
      <span className="font-semibold">{title}</span>
      <span className="tabular-nums" data-testid={`${testId}-text`}>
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
  onImportedChange,
  onValidatedChange,
  onRecommended,
  onStart,
  onCancel,
  dialogRef: outerRef,
}: ImportPromptProps) {
  const ownRef = useRef<HTMLDivElement>(null)
  const dialogRef = outerRef ?? ownRef
  useModalKeyboard(dialogRef, onCancel)
  const state = promptState(plan, imported, validated, validatedLocked)
  const importing = state.imported.length > 0
  const available = (name: string) =>
    plan.files.some((candidate) => candidate.name === name && candidate.available)
  // What leaving a file out of GTFS Viz disables (only while something is imported).
  const impacts = importing
    ? plan.files.flatMap((file) =>
        file.available && !imported[file.name] && FEATURE_IMPACT[file.name]
          ? [{ name: file.name, impact: FEATURE_IMPACT[file.name] as string }]
          : [],
      )
    : []

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 p-2 backdrop-blur-sm sm:p-4">
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby="import-prompt-heading"
        aria-describedby="import-prompt-reason"
        tabIndex={-1}
        data-import-prompt=""
        // Focus given to the dialog itself (the report dialog's return target) goes to the first file.
        onFocus={(event) => {
          if (event.target === event.currentTarget && !otherDialogOpen(event.currentTarget))
            initialTarget(event.currentTarget).focus()
        }}
        className="flex max-h-[92vh] w-full max-w-xl flex-col rounded-lg border outline-none border-yellow-400 bg-yellow-50 text-left shadow-lg dark:border-yellow-500/60 dark:bg-background"
      >
        <div className="shrink-0 space-y-2 px-3 pb-2 pt-3 sm:px-4">
          <h2
            id="import-prompt-heading"
            className="text-base font-semibold leading-tight text-yellow-900 dark:text-yellow-100"
          >
            Browser memory limit
          </h2>
          <p id="import-prompt-reason" className="text-sm text-yellow-900 dark:text-yellow-100">
            {reason}
          </p>
          <div className="flex flex-wrap gap-1.5">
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
        </div>

        <div className="min-h-0 overflow-y-auto px-3 sm:px-4">
          <table className="w-full table-fixed text-sm" data-testid="import-prompt-files">
            <colgroup>
              <col />
              <col className="w-14" />
              <col className="w-16 sm:w-20" />
              <col className="w-16 sm:w-20" />
            </colgroup>
            <thead>
              <tr className="border-b border-yellow-400/60 text-xs text-yellow-900 dark:text-yellow-100">
                <th scope="col" className="py-1.5 text-left font-semibold">
                  File
                </th>
                <th scope="col" className="py-1.5 pr-2 text-right font-semibold">
                  Size
                </th>
                <th scope="col" className="py-1.5 text-center font-semibold">
                  GTFS Viz
                </th>
                <th scope="col" className="py-1.5 text-center font-semibold">
                  Validation
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-yellow-400/30">
              {plan.files.map((file) => {
                const missingDependencies = file.dependencies.filter((name) => !available(name))
                const importChecked = Boolean(imported[file.name])
                const validateChecked = Boolean(validated[file.name])
                return (
                  <tr
                    key={file.name}
                    className={file.available ? undefined : "opacity-60"}
                    data-file={file.name}
                  >
                    <th scope="row" className="py-1.5 pr-2 text-left font-normal">
                      <span className="font-medium text-foreground">{file.label}</span>{" "}
                      <span className="block whitespace-nowrap font-mono text-xs text-muted-foreground sm:inline">
                        {file.name}
                      </span>
                      {!file.available && (
                        <span className="text-xs text-muted-foreground"> · not in feed</span>
                      )}
                    </th>
                    <td className="whitespace-nowrap py-1.5 pr-2 text-right text-xs tabular-nums text-muted-foreground">
                      {file.available ? formatMemory(file.sizeBytes) : "—"}
                    </td>
                    <td className="py-1.5 text-center align-middle">
                      <Checkbox
                        aria-label={`Import ${file.name}`}
                        data-column="import"
                        data-file={file.name}
                        checked={importChecked}
                        disabled={!file.available || missingDependencies.length > 0}
                        onCheckedChange={(checked) => onImportedChange(file.name, checked === true)}
                        className="align-middle"
                      />
                    </td>
                    <td className="py-1.5 text-center align-middle">
                      <Checkbox
                        aria-label={`Validate ${file.name}`}
                        data-column="validate"
                        data-file={file.name}
                        checked={validateChecked}
                        disabled={!file.available || validatedLocked}
                        onCheckedChange={(checked) =>
                          onValidatedChange(file.name, checked === true)
                        }
                        className="align-middle"
                      />
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>

          <details
            className="group border-t border-yellow-400/60 py-1.5 text-xs text-yellow-900 dark:text-yellow-100"
            data-testid="import-prompt-details"
          >
            <summary className="cursor-pointer select-none rounded font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Details
              {impacts.length > 0 &&
                ` · ${impacts.length} feature${impacts.length === 1 ? "" : "s"} disabled`}
            </summary>
            <div className="space-y-1.5 pb-1 pt-1.5">
              {impacts.length > 0 && (
                <ul className="space-y-0.5" data-testid="import-prompt-impacts">
                  {impacts.map(({ name, impact }) => (
                    <li key={name}>
                      <span className="font-mono">{name}</span> left out: {impact}
                    </li>
                  ))}
                </ul>
              )}
              <ul className="space-y-0.5">
                {plan.files.map((file) => {
                  const missing = file.dependencies.filter((name) => !available(name))
                  const needs = !file.available
                    ? "not in this feed"
                    : missing.length > 0
                      ? `requires ${missing.join(", ")} (not in this feed)`
                      : file.dependencies.length > 0
                        ? `requires ${file.dependencies.join(", ")}`
                        : "required for GTFS Viz"
                  return (
                    <li key={file.name}>
                      <span className="font-mono">{file.name}</span>: {needs}
                    </li>
                  )
                })}
              </ul>
              <p data-testid="import-prompt-validation-note">
                Only the files you choose are validated.
              </p>
              <p>
                {validatedLocked
                  ? "The Validation column shows what the failed import validated; it is not run again."
                  : "Sizes are the files in the zip; the chips compare the ticked files' estimated memory with what the browser can use."}
              </p>
            </div>
          </details>
        </div>

        <div className="shrink-0 space-y-2 border-t border-yellow-400/60 px-3 pb-3 pt-2 sm:px-4">
          {state.blocked && (
            <p
              className="text-xs font-medium text-yellow-900 dark:text-yellow-100"
              data-testid="import-prompt-blocked"
            >
              {state.blocked}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="outline"
              className="border-yellow-600/60 bg-transparent"
              onClick={onRecommended}
            >
              Recommended
            </Button>
            {/* Inverted, like the landing page's chosen mode: 4.5:1 in both themes (the theme's
                primary is not, in dark). */}
            <Button
              size="sm"
              className="bg-foreground text-background hover:bg-foreground/90"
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
            <p className="ml-auto text-xs text-yellow-900 dark:text-yellow-100">
              Need every file?{" "}
              <a
                href={CLI_DOCS_URL}
                target="_blank"
                rel="noreferrer"
                className="font-semibold underline underline-offset-2"
              >
                Use gtfs-tools
              </a>
            </p>
          </div>
        </div>
      </div>
    </div>
  )
}
