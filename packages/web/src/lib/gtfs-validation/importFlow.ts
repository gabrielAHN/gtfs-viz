// What a browser import does before it imports: read the zip once (the zip check), validate the feed
// (validateBeforeImport) and say whether to import. UI-free, so tests drive it with fakes; the
// importer supplies the real zip check, validation runner and store.
import type {
  GTFSImportFileName,
  GTFSImportSelection,
  GTFSWebImportPlan,
  ValidationResult,
} from "@/lib/gtfs-ingestion/client"
import type { ValidationOutcome } from "./client"
import { sortLeftOut } from "./leftOut"
import type { StoredValidation } from "./status"

export const FILE_VALIDATION_ERROR_TITLE = "File Validation Error"

// The importer's error text when the zip check fails (unreadable zip, or no stops.txt).
export const zipCheckErrorMessage = (zipCheck: Pick<ValidationResult, "errors">) =>
  `Validation failed:\n${zipCheck.errors.join("\n")}`

export type CheckBeforeImportOptions = {
  // The zip check (validateGTFSZip), or its result. Runs once; its result is reused.
  zipCheck: ValidationResult | (() => Promise<ValidationResult>)
  // Cancel: stop, import nothing.
  signal?: AbortSignal
}

export type CheckBeforeImportResult =
  | { kind: "cancelled" }
  // The zip could not be read: nothing to import or validate.
  | { kind: "unreadable"; zipCheck: ValidationResult; message: string }
  // The zip check failed (no stops.txt): not imported; its validation report says why.
  | { kind: "invalid"; zipCheck: ValidationResult; message: string }
  | { kind: "import"; zipCheck: ValidationResult }

export async function checkBeforeImport({
  zipCheck,
  signal,
}: CheckBeforeImportOptions): Promise<CheckBeforeImportResult> {
  if (signal?.aborted) return { kind: "cancelled" }
  const check = typeof zipCheck === "function" ? await zipCheck() : zipCheck
  if (signal?.aborted) return { kind: "cancelled" }
  if (!check.zip && !check.zipSource) {
    return { kind: "unreadable", zipCheck: check, message: zipCheckErrorMessage(check) }
  }
  if (!check.valid) {
    return { kind: "invalid", zipCheck: check, message: zipCheckErrorMessage(check) }
  }
  return { kind: "import", zipCheck: check }
}

export type ValidateBeforeImportResult =
  | { kind: "cancelled" }
  // The zip could not be read: nothing was validated or stored, nothing to import.
  | { kind: "unreadable"; zipCheck: ValidationResult; message: string }
  // No stops.txt: validated and stored (its report says why), not imported.
  | {
      kind: "invalid"
      zipCheck: ValidationResult
      message: string
      stored: StoredValidation
    }
  // Validated and stored (also skipped, or an outcome other than complete): import.
  | { kind: "import"; zipCheck: ValidationResult; stored: StoredValidation }

export type ValidateBeforeImportOptions = {
  file: { name: string }
  // The zip check (validateGTFSZip), or its result. Runs once; its result is reused by `validate`.
  zipCheck: ValidationResult | (() => Promise<ValidationResult>)
  // Validates the feed; must stop (or stop waiting) when `signal` aborts, and settle only once its
  // database is gone. A throw is stored as a failed validation.
  validate: (args: {
    zipCheck: ValidationResult
    signal: AbortSignal
    // The files the user left out of the import (not validated), none when everything is imported.
    leftOut: readonly string[]
  }) => Promise<ValidationOutcome>
  // The files the user left out of a limited import: recorded in the stored validation.
  leftOut?: readonly string[]
  // Cancel the import: nothing stored, nothing imported.
  signal?: AbortSignal
  // Skip validation: the validation stops, a skipped outcome is stored, the import goes on.
  skipSignal?: AbortSignal
  // Stores the validation (setValidationStatus).
  store: (value: StoredValidation) => void
  // Called when the validation starts, after the zip check.
  onValidating?: () => void
  now?: () => string
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

const today = () => {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, "0")
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`
}

// The zip check once, then the validation, then what to do:
//   unreadable zip  no validation, nothing stored
//   cancel          nothing stored, stop
//   Skip            the validation stops (its database is gone before this returns), a cancelled
//                   outcome is stored with skipped: true, import
//   otherwise       the outcome is stored (complete, or too-large, unavailable, out-of-memory,
//                   failed: none of them blocks the import); no stops.txt: not imported
export async function validateBeforeImport({
  file,
  zipCheck,
  validate,
  signal,
  skipSignal,
  store,
  onValidating,
  now = today,
  leftOut = [],
}: ValidateBeforeImportOptions): Promise<ValidateBeforeImportResult> {
  const checked = await checkBeforeImport({ zipCheck, signal })
  if (checked.kind === "cancelled") return checked
  if (checked.kind === "unreadable") return checked

  const own = new AbortController()
  const forward = () => own.abort()
  signal?.addEventListener("abort", forward, { once: true })
  skipSignal?.addEventListener("abort", forward, { once: true })
  if (signal?.aborted || skipSignal?.aborted) own.abort()

  let outcome: ValidationOutcome
  try {
    if (!own.signal.aborted) onValidating?.()
    outcome = own.signal.aborted
      ? { label: file.name, date: now(), status: "cancelled", message: "Validation cancelled." }
      : await validate({ zipCheck: checked.zipCheck, signal: own.signal, leftOut })
  } catch (error) {
    outcome = {
      label: file.name,
      date: now(),
      status: "failed",
      message: errorText(error),
      detail: errorText(error),
    }
  } finally {
    signal?.removeEventListener("abort", forward)
    skipSignal?.removeEventListener("abort", forward)
  }

  if (signal?.aborted) return { kind: "cancelled" }
  const skipped = outcome.status === "cancelled" && Boolean(skipSignal?.aborted)
  const stored: StoredValidation = {
    version: 1,
    label: file.name,
    outcome,
    ...(skipped ? { skipped: true } : {}),
    ...(leftOut.length > 0 ? { leftOut: [...leftOut] } : {}),
  }
  store(stored)
  return checked.kind === "invalid"
    ? { kind: "invalid", zipCheck: checked.zipCheck, message: checked.message, stored }
    : { kind: "import", zipCheck: checked.zipCheck, stored }
}

export type RunBrowserImportOptions = Omit<
  ValidateBeforeImportOptions,
  "validate" | "leftOut" | "zipCheck"
> & {
  file: { name: string; size: number }
  zipCheck: ValidationResult | (() => Promise<ValidationResult>)
  // The import plan of a zip (createGTFSWebImportPlan); `shouldLimit`: the feed does not fit the
  // browser, and the user chooses which files to import.
  createPlan: (zipCheck: ValidationResult, sizeBytes: number) => GTFSWebImportPlan
  // The "Browser import limit" prompt: resolves with the files the user chose (already normalized:
  // dependencies kept), or null for Cancel. Called only for a limited import, before any validation.
  choose: (
    plan: GTFSWebImportPlan,
    zipCheck: ValidationResult,
  ) => Promise<GTFSImportSelection | null>
  // The files already chosen (the prompt shown after an import ran out of memory): no prompt, the
  // validation runs on them, whether or not the estimate says the feed fits.
  preselected?: GTFSImportSelection
  // Validates the feed made of the chosen files. Absent: the CLI dashboard, which never validates.
  validate?: ValidateBeforeImportOptions["validate"]
}

export type RunBrowserImportResult =
  | { kind: "cancelled" }
  | { kind: "unreadable"; zipCheck: ValidationResult; message: string }
  | {
      kind: "invalid"
      zipCheck: ValidationResult
      message: string
      stored?: StoredValidation
    }
  | {
      kind: "import"
      zipCheck: ValidationResult
      plan: GTFSWebImportPlan
      // The files to import, and the available ones that are not (not validated either).
      selection: GTFSImportSelection
      leftOut: GTFSImportFileName[]
      // The import is limited: the feed does not fit, or the user's files were chosen.
      limited: boolean
      stored?: StoredValidation
    }

// A browser import, in order:
//   zip check        unreadable: stop
//   no stops.txt     validated whole (its report says why) and not imported, no prompt
//   plan             the feed fits: every file is validated, then imported (as before)
//                    the feed must be limited: the prompt comes FIRST; the validation then runs on
//                    the chosen files only (a left-out file is not in the feed); then the import
//   Cancel           in the prompt or later: nothing stored; Skip validation: stored skipped, import
//   no validator     the CLI dashboard: never validates; a limited feed still prompts
export async function runBrowserImport({
  file,
  zipCheck,
  createPlan,
  choose,
  validate,
  preselected,
  signal,
  skipSignal,
  store,
  onValidating,
  now,
}: RunBrowserImportOptions): Promise<RunBrowserImportResult> {
  const checked = await checkBeforeImport({ zipCheck, signal })
  if (checked.kind === "cancelled" || checked.kind === "unreadable") return checked

  const validateOptions = {
    file,
    zipCheck: checked.zipCheck,
    signal,
    skipSignal,
    store,
    onValidating,
    now,
  }
  if (checked.kind === "invalid") {
    if (!validate) return checked
    const result = await validateBeforeImport({ ...validateOptions, validate })
    if (result.kind === "cancelled" || result.kind === "unreadable") return result
    return {
      kind: "invalid",
      zipCheck: result.zipCheck,
      message: checked.message,
      stored: result.stored,
    }
  }

  const plan = createPlan(checked.zipCheck, file.size)
  let selection: GTFSImportSelection = plan.selection
  const limited = plan.shouldLimit || Boolean(preselected)
  if (preselected) {
    selection = preselected
  } else if (plan.shouldLimit) {
    const chosen = await untilAborted(choose(plan, checked.zipCheck), signal)
    if (!chosen || signal?.aborted) return { kind: "cancelled" }
    selection = chosen
  }
  // Only what the user unticked in the limit prompt is left out. A file the import drops for a
  // missing dependency (a zip without routes.txt) is still in the zip: it is validated, as before.
  const leftOut = (
    limited
      ? sortLeftOut(
          plan.files
            .filter((item) => plan.selection[item.name] && !selection[item.name])
            .map((item) => item.name),
        )
      : []
  ) as GTFSImportFileName[]

  if (!validate)
    return { kind: "import", zipCheck: checked.zipCheck, plan, selection, leftOut, limited }
  const result = await validateBeforeImport({ ...validateOptions, validate, leftOut })
  if (result.kind === "cancelled") return result
  if (result.kind !== "import") return { kind: "cancelled" }
  return {
    kind: "import",
    zipCheck: result.zipCheck,
    plan,
    selection,
    leftOut,
    limited,
    stored: result.stored,
  }
}

// Settles with null when the signal aborts (the prompt stays open until the user answers).
const untilAborted = <T>(promise: Promise<T>, signal?: AbortSignal): Promise<T | null> => {
  if (!signal) return promise
  if (signal.aborted) return Promise.resolve(null)
  return new Promise((resolve, reject) => {
    const stop = () => resolve(null)
    signal.addEventListener("abort", stop, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener("abort", stop)
        resolve(value)
      },
      (error) => {
        signal.removeEventListener("abort", stop)
        reject(error)
      },
    )
  })
}

// The failure viewer's open state. It opens by itself once per failed import, and only with a report
// to show; Close closes it and only View validation report (open(true)) reopens it. Kept outside the
// importer component: the app hides its routes while a failed import resets the database, so the
// importer remounts, and the report can arrive (a failed import is validated after the reset) in
// the importer that mounted meanwhile; it subscribes.
export type ReportDialogState = {
  readonly isOpen: boolean
  // A failure of the current import: opens the dialog unless it already opened by itself for it.
  // Returns whether it opened.
  autoOpen(hasReport: boolean): boolean
  setOpen(open: boolean): void
  // A new import (or cancel): closed, and it may open by itself again.
  newImport(): void
  // Called after every change of isOpen.
  subscribe(listener: () => void): () => void
}

export const createReportDialogState = (): ReportDialogState => {
  let isOpen = false
  let shownForImport = false
  const listeners = new Set<() => void>()
  const set = (open: boolean) => {
    if (open === isOpen) return
    isOpen = open
    for (const listener of [...listeners]) {
      try {
        listener()
      } catch {}
    }
  }
  return {
    get isOpen() {
      return isOpen
    },
    autoOpen(hasReport) {
      if (shownForImport || !hasReport) return false
      shownForImport = true
      set(true)
      return true
    },
    setOpen(open) {
      set(open)
    },
    newImport() {
      shownForImport = false
      set(false)
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
