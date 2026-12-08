// What a browser import does before it imports: read the zip once (the zip check) and say whether to
// import. It validates nothing: validation runs on request, or when the import fails (onDemand.ts).
// UI-free, so tests drive it with fakes; the importer supplies the real zip check.
import type { ValidationResult } from "@/lib/gtfs-ingestion/client"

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
