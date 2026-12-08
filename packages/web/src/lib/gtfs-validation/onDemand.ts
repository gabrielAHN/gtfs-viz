// Validation on request. The browser import does not validate; the feed's zip is kept in memory for
// this page (the "source"), and it is validated only when the user asks (the Validation status page)
// or when its import fails. One run at a time; its progress is shared with the header and the page.
// UI-free apart from the hooks: the runner that opens a database and reads the zip is passed in, so
// tests drive it with fakes.
import { useSyncExternalStore } from "react"
import { localDate, type ValidationOutcome } from "./client"
import {
  clearValidationRunning,
  markValidationRunning,
  setValidationStatus,
  type StoredValidation,
} from "./status"

export type ValidationRunProgress = { percent: number; message: string }

// Validates the zip; must stop (or give up waiting) when `signal` aborts.
export type ValidationRunner = (
  file: File,
  signal: AbortSignal,
  onProgress: (progress: ValidationRunProgress) => void,
) => Promise<ValidationOutcome>

export type ValidationRun = ValidationRunProgress & {
  label: string
  // Started by a failed import (the importer shows its progress) rather than by the user.
  afterImportFailure: boolean
}

export type StartValidationOptions = {
  // Why the import failed, stored with the report (the failure viewer shows both).
  importError?: { title: string; message: string }
}

type State = { source: File | null; run: ValidationRun | null }

let state: State = { source: null, run: null }
let controller: AbortController | null = null
let pending: Promise<StoredValidation | null> | null = null
const listeners = new Set<() => void>()

const emit = () => {
  for (const listener of listeners) {
    try {
      listener()
    } catch {}
  }
}

const update = (patch: Partial<State>) => {
  state = { ...state, ...patch }
  emit()
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const subscribeValidationRun = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const getValidationSource = (): File | null => state.source
export const getValidationRun = (): ValidationRun | null => state.run

// Stops a running validation; it stores nothing.
export const cancelValidation = (): void => {
  controller?.abort()
}

// The zip of the dataset being imported or shown (null: none, e.g. after a reload). A new source
// stops a validation of the previous one.
export const setValidationSource = (file: File | null): void => {
  if (file === state.source) return
  cancelValidation()
  update({ source: file })
}

// Validates the current source and stores the report (with options.importError). Resolves to what
// was stored, or null when there was nothing to validate, or the run was cancelled or its source
// replaced meanwhile. A call while a run is going returns that run.
export async function startValidation(
  runner: ValidationRunner,
  options: StartValidationOptions = {},
): Promise<StoredValidation | null> {
  // A cancelled run may still be ending; the new one starts after it.
  if (pending && controller?.signal.aborted) await pending
  if (pending) return pending
  const file = state.source
  if (!file) return null

  const own = new AbortController()
  controller = own
  const afterImportFailure = options.importError !== undefined
  const progress = ({ percent, message }: ValidationRunProgress): ValidationRun => ({
    label: file.name,
    percent,
    message,
    afterImportFailure,
  })
  update({ run: progress({ percent: 0, message: "Loading the validator" }) })

  const run = (async (): Promise<StoredValidation | null> => {
    let outcome: ValidationOutcome
    // If the tab dies meanwhile (out of memory), the page that loads next reports that (status.ts).
    markValidationRunning(file.name, localDate())
    try {
      outcome = await runner(file, own.signal, (value) => {
        if (!own.signal.aborted) update({ run: progress(value) })
      })
    } catch (error) {
      outcome = {
        label: file.name,
        date: localDate(),
        status: "failed",
        message: errorText(error),
        detail: errorText(error),
      }
    }
    if (own.signal.aborted || outcome.status === "cancelled" || state.source !== file) return null
    const stored: StoredValidation = {
      version: 1,
      label: file.name,
      outcome,
      ...(options.importError ? { importError: options.importError } : {}),
    }
    setValidationStatus(stored)
    return stored
  })()

  pending = run
  try {
    return await run
  } finally {
    clearValidationRunning()
    if (controller === own) controller = null
    if (pending === run) pending = null
    update({ run: null })
  }
}

export const useValidationSource = (): File | null =>
  useSyncExternalStore(subscribeValidationRun, getValidationSource, getValidationSource)

export const useValidationRun = (): ValidationRun | null =>
  useSyncExternalStore(subscribeValidationRun, getValidationRun, getValidationRun)
