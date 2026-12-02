// What a browser import does before it imports: read the zip once (the zip check), validate the feed
// with GTFS DuckDB's rules, store the outcome, then say whether to import. UI-free, so tests drive
// it with fakes; the importer supplies the real zip check, validation and store.
import type { ValidationResult } from "@/lib/gtfs-ingestion/client"
import { localDate, type ValidationOutcome } from "./client"
import type { StoredValidation } from "./status"

export const FILE_VALIDATION_ERROR_TITLE = "File Validation Error"

// The importer's error text when the zip check fails (unreadable zip, or no stops.txt).
export const zipCheckErrorMessage = (zipCheck: Pick<ValidationResult, "errors">) =>
  `Validation failed:\n${zipCheck.errors.join("\n")}`

export type ValidateBeforeImportOptions = {
  file: { name: string }
  // The zip check (validateGTFSZip), or its result. Runs once; its result is reused.
  zipCheck: ValidationResult | (() => Promise<ValidationResult>)
  // Validates the feed; must stop when `signal` aborts. Omitted where nothing is validated
  // (a gtfs-tools launch): the zip check alone decides.
  validate?: (zipCheck: ValidationResult, signal: AbortSignal) => Promise<ValidationOutcome>
  // Cancel: stop, store nothing, import nothing.
  signal?: AbortSignal
  // Skip validation: stop validating, store the outcome as skipped, import.
  skipSignal?: AbortSignal
  store: (value: StoredValidation | null) => void
}

export type ValidateBeforeImportResult =
  | { kind: "cancelled" }
  // The zip could not be read: nothing validated or stored.
  | { kind: "unreadable"; zipCheck: ValidationResult; message: string }
  // The zip check failed (no stops.txt): validated and stored, not imported.
  | {
      kind: "invalid"
      zipCheck: ValidationResult
      message: string
      stored: StoredValidation | null
    }
  | { kind: "import"; zipCheck: ValidationResult; stored: StoredValidation | null }

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export async function validateBeforeImport({
  file,
  zipCheck,
  validate,
  signal,
  skipSignal,
  store,
}: ValidateBeforeImportOptions): Promise<ValidateBeforeImportResult> {
  store(null)
  if (signal?.aborted) return { kind: "cancelled" }
  const check = typeof zipCheck === "function" ? await zipCheck() : zipCheck
  if (signal?.aborted) return { kind: "cancelled" }

  if (!check.zip && !check.zipSource) {
    return { kind: "unreadable", zipCheck: check, message: zipCheckErrorMessage(check) }
  }

  if (!validate) {
    return check.valid
      ? { kind: "import", zipCheck: check, stored: null }
      : { kind: "invalid", zipCheck: check, message: zipCheckErrorMessage(check), stored: null }
  }

  // Both Cancel and Skip stop the validation; they differ in what happens next.
  const controller = new AbortController()
  const stop = () => controller.abort()
  signal?.addEventListener("abort", stop)
  skipSignal?.addEventListener("abort", stop)
  if (skipSignal?.aborted) controller.abort()

  let outcome: ValidationOutcome
  try {
    outcome = await validate(check, controller.signal)
  } catch (error) {
    outcome = controller.signal.aborted
      ? {
          label: file.name,
          date: localDate(),
          status: "cancelled",
          message: "Validation cancelled.",
        }
      : {
          label: file.name,
          date: localDate(),
          status: "failed",
          message: errorText(error),
          detail: errorText(error),
        }
  } finally {
    signal?.removeEventListener("abort", stop)
    skipSignal?.removeEventListener("abort", stop)
  }
  if (signal?.aborted) return { kind: "cancelled" }

  const message = check.valid ? null : zipCheckErrorMessage(check)
  const stored: StoredValidation = {
    version: 1,
    label: file.name,
    outcome,
    ...(outcome.status === "cancelled" && skipSignal?.aborted ? { skipped: true } : {}),
    ...(message ? { importError: { title: FILE_VALIDATION_ERROR_TITLE, message } } : {}),
  }
  store(stored)

  if (message) return { kind: "invalid", zipCheck: check, message, stored }
  return { kind: "import", zipCheck: check, stored }
}

// The failure viewer's open state. It opens by itself once per import, and only with a report to
// show; Close closes it and only View validation report (open(true)) reopens it. Kept outside the
// importer component: the app hides its routes while a failed import resets the database, so the
// importer remounts, and the dialog must still be open when it comes back.
export type ReportDialogState = {
  readonly isOpen: boolean
  // A failure of the current import: opens the dialog unless it already opened by itself for it.
  // Returns whether it opened.
  autoOpen(hasReport: boolean): boolean
  setOpen(open: boolean): void
  // A new import (or cancel): closed, and it may open by itself again.
  newImport(): void
}

export const createReportDialogState = (): ReportDialogState => {
  let isOpen = false
  let shownForImport = false
  return {
    get isOpen() {
      return isOpen
    },
    autoOpen(hasReport) {
      if (shownForImport || !hasReport) return false
      shownForImport = true
      isOpen = true
      return true
    },
    setOpen(open) {
      isOpen = open
    },
    newImport() {
      isOpen = false
      shownForImport = false
    },
  }
}
