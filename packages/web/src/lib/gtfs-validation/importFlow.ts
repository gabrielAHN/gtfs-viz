// What a browser import does before it imports: read the zip once (the zip check), validate the feed
// (validateBeforeImport) and say whether to import. UI-free, so tests drive it with fakes; the
// importer supplies the real zip check, validation runner and store.
import type { ValidationResult } from "@/lib/gtfs-ingestion/client"
import type { ValidationOutcome } from "./client"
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
  }) => Promise<ValidationOutcome>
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
      : await validate({ zipCheck: checked.zipCheck, signal: own.signal })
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
  }
  store(stored)
  return checked.kind === "invalid"
    ? { kind: "invalid", zipCheck: checked.zipCheck, message: checked.message, stored }
    : { kind: "import", zipCheck: checked.zipCheck, stored }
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
