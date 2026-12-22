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
import { checkValidationMemory } from "./memory"
import { fileSetFields, notValidatedFiles, sortLeftOut } from "./leftOut"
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
    // The files left out of the validation (the Validation column's unticked files): not in the
    // validated feed. None when every file is validated.
    leftOut: readonly string[]
  }) => Promise<ValidationOutcome>
  // The files left out of the import (the GTFS Viz column's unticked files): recorded in the
  // stored validation as `leftOut`.
  leftOut?: readonly string[]
  // The files left out of the validation: passed to `validate` and recorded as `notValidated`.
  notValidated?: readonly string[]
  // Nothing is imported (the GTFS Viz column is empty): recorded as `validationOnly`.
  validationOnly?: boolean
  // Cancel the import: nothing stored, nothing imported.
  signal?: AbortSignal
  // Skip validation: the validation stops, a skipped outcome is stored, the import goes on.
  skipSignal?: AbortSignal
  // Stores the validation (setValidationStatus).
  store: (value: StoredValidation) => void
  // Called when the validation starts, after the zip check; validationOnly: nothing is imported
  // after it (Validate only), so there is no import to go on with.
  onValidating?: (run: { validationOnly: boolean }) => void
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
  notValidated = [],
  validationOnly = false,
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
    if (!own.signal.aborted) onValidating?.({ validationOnly })
    outcome = own.signal.aborted
      ? { label: file.name, date: now(), status: "cancelled", message: "Validation cancelled." }
      : await validate({ zipCheck: checked.zipCheck, signal: own.signal, leftOut: notValidated })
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
    ...fileSetFields(leftOut, notValidated),
    ...(validationOnly ? { validationOnly: true } : {}),
  }
  store(stored)
  return checked.kind === "invalid"
    ? { kind: "invalid", zipCheck: checked.zipCheck, message: checked.message, stored }
    : { kind: "import", zipCheck: checked.zipCheck, stored }
}

// ---------------------------------------------------------------- the landing page's mode

// The mode chosen on `/` for every dataset picked afterwards (upload, URL, example).
export type ImportMode = "both" | "import" | "validate"

export const IMPORT_MODES: readonly ImportMode[] = ["both", "import", "validate"]

export const IMPORT_MODE_LABELS: Record<ImportMode, string> = {
  both: "Import + validate",
  import: "Import",
  validate: "Validate",
}

export const DEFAULT_IMPORT_MODE: ImportMode = "both"

// The mode is the landing page's state only (not stored): "Import + validate" on every visit.
export const isImportMode = (value: unknown): value is ImportMode =>
  IMPORT_MODES.includes(value as ImportMode)

// Whether the prompt shows for this mode: only when the mode's own work does not fit.
export const modeNeedsPrompt = (plan: GTFSWebImportPlan, mode: ImportMode): boolean =>
  mode === "import"
    ? plan.shouldLimit
    : mode === "validate"
      ? plan.validation.shouldLimit
      : plan.shouldLimit || plan.validation.shouldLimit

// The prompt's columns as the mode starts them (still editable): Import only starts with the
// Validation column empty, Validate only with the GTFS Viz column empty.
export const modePreset = (plan: GTFSWebImportPlan, mode: ImportMode): ImportChoice => {
  const none = Object.fromEntries(plan.files.map((item) => [item.name, false]))
  return {
    imported: mode === "validate" ? none : plan.recommendedSelection,
    validated: mode === "import" ? none : plan.validation.recommendedSelection,
  }
}

// What the mode does when no prompt is needed: every file to each column the mode uses.
const modeDefault = (plan: GTFSWebImportPlan, mode: ImportMode): ImportChoice => {
  const none = Object.fromEntries(plan.files.map((item) => [item.name, false]))
  return {
    imported: mode === "validate" ? none : plan.selection,
    validated: mode === "import" ? none : everyFile(plan),
  }
}

// What the "Browser memory limit" prompt answers: two independent file sets.
export type ImportChoice = {
  // The GTFS Viz column: the files imported (dependencies kept). None: nothing is imported.
  imported: GTFSImportSelection
  // The Validation column: the files validated, any subset. None: nothing is validated.
  validated: GTFSImportSelection
}

// The prompt after an import ran out of memory: the files to import now, and the validation the
// first attempt stored (not run again).
export type ImportPreselection = {
  imported: GTFSImportSelection
  stored: StoredValidation | null
}

export type RunBrowserImportOptions = Omit<
  ValidateBeforeImportOptions,
  "validate" | "leftOut" | "notValidated" | "validationOnly" | "zipCheck"
> & {
  file: { name: string; size: number }
  zipCheck: ValidationResult | (() => Promise<ValidationResult>)
  // The import plan of a zip (createGTFSWebImportPlan). The prompt shows when the import does not
  // fit (`shouldLimit`) or the validation does not (`validation.shouldLimit`).
  createPlan: (zipCheck: ValidationResult, sizeBytes: number) => GTFSWebImportPlan
  // The "Browser memory limit" prompt: resolves with the two columns' files, or null for Cancel.
  // Called before any validation.
  choose: (plan: GTFSWebImportPlan, zipCheck: ValidationResult) => Promise<ImportChoice | null>
  // The prompt after an import ran out of memory was answered: no prompt and no validation; the
  // stored validation is kept with the new import's files.
  preselected?: ImportPreselection
  // Validates the feed made of the chosen files. Absent: the gtfs-tools dashboard, which imports
  // natively: no prompt, no browser limits, no validation.
  validate?: ValidateBeforeImportOptions["validate"]
  // The landing page's mode (default: import and validate).
  mode?: ImportMode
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
  // Validation only: the report is stored, nothing is imported.
  | {
      kind: "validated"
      zipCheck: ValidationResult
      plan: GTFSWebImportPlan
      stored: StoredValidation
    }
  | {
      kind: "import"
      zipCheck: ValidationResult
      plan: GTFSWebImportPlan
      // The files to import, and the available ones the user left out of the import.
      selection: GTFSImportSelection
      leftOut: GTFSImportFileName[]
      // The available files left out of the validation.
      notValidated: GTFSImportFileName[]
      // The import is limited: the prompt was answered.
      limited: boolean
      stored?: StoredValidation
    }

const ticked = (plan: GTFSWebImportPlan, selection: GTFSImportSelection) =>
  plan.files.filter((item) => item.available && selection[item.name]).map((item) => item.name)

const unticked = (plan: GTFSWebImportPlan, selection: GTFSImportSelection) =>
  sortLeftOut(
    plan.files.filter((item) => item.available && !selection[item.name]).map((item) => item.name),
  ) as GTFSImportFileName[]

// Every available file, ticked.
const everyFile = (plan: GTFSWebImportPlan): GTFSImportSelection =>
  Object.fromEntries(plan.files.map((item) => [item.name, item.available]))

// A browser import, in order:
//   zip check        unreadable: stop
//   no stops.txt     validated whole (its report says why) and not imported, no prompt
//   plan             both fit: every file is validated, then imported (as before)
//                    the import or the validation does not fit: the prompt comes FIRST, with a
//                    GTFS Viz column (imported) and a Validation column (validated), independent
//   validation       of the Validation column's files, in its own database, which is gone before
//                    the import starts; none ticked: not run, stored as skipped
//   import           of the GTFS Viz column's files; none ticked: validation only, nothing imported
//   Cancel           in the prompt or later: nothing stored; Skip validation: stored skipped, import
//   preselected      the prompt after an out-of-memory import: its stored validation is kept (not
//                    run again) with the new import's files
//   no validator     the gtfs-tools dashboard: no prompt, every file imported, never validated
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
  mode = DEFAULT_IMPORT_MODE,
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
  // No stops.txt. Import only: the import fails, nothing is validated or stored. Validate only:
  // nothing is imported anyway, so it is a validate-only run like any other (below). Import and
  // validate: validated whole, stored, not imported.
  if (checked.kind === "invalid" && (!validate || mode === "import")) return checked
  if (checked.kind === "invalid" && validate && mode !== "validate") {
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
  // The gtfs-tools dashboard imports natively: no browser limit, nothing validated.
  if (!validate) {
    return {
      kind: "import",
      zipCheck: checked.zipCheck,
      plan,
      selection: plan.selection,
      leftOut: [],
      notValidated: [],
      limited: false,
    }
  }

  if (preselected) {
    // The validation already ran on its files and is not run again; only the import's files change.
    const leftOut = unticked(plan, preselected.imported)
    let stored: StoredValidation | undefined
    if (preselected.stored) {
      const { leftOut: _old, notValidated: _was, ...rest } = preselected.stored
      stored = { ...rest, ...fileSetFields(leftOut, notValidatedFiles(preselected.stored)) }
      delete stored.importError
      store(stored)
    }
    return {
      kind: "import",
      zipCheck: checked.zipCheck,
      plan,
      selection: preselected.imported,
      leftOut,
      notValidated: notValidatedFiles(
        preselected.stored ?? { leftOut: [] },
      ) as GTFSImportFileName[],
      limited: true,
      stored,
    }
  }

  let choice = modeDefault(plan, mode)
  const limited = modeNeedsPrompt(plan, mode)
  if (limited) {
    const chosen = await untilAborted(choose(plan, checked.zipCheck), signal)
    if (!chosen || signal?.aborted) return { kind: "cancelled" }
    choice = chosen
  }
  const importing = ticked(plan, choice.imported).length > 0
  const validating = ticked(plan, choice.validated).length > 0
  if (!importing && !validating) return { kind: "cancelled" }
  // Without stops.txt the prompt cannot start an import (its start check); never import one.
  if (checked.kind === "invalid" && importing) return checked
  // Only what the user unticked is left out. A file the import drops for a missing dependency (a
  // zip without routes.txt) is still in the zip: it is validated, as before.
  const leftOut = limited ? unticked(plan, choice.imported) : []
  const notValidated = limited ? unticked(plan, choice.validated) : []

  if (!validating) {
    // Import without validation: stored as skipped, as Skip validation does.
    const stored: StoredValidation = {
      version: 1,
      label: file.name,
      outcome: {
        label: file.name,
        date: (now ?? today)(),
        status: "cancelled",
        message: "Validation was not chosen.",
      },
      skipped: true,
      ...fileSetFields(leftOut, notValidated),
    }
    store(stored)
    return {
      kind: "import",
      zipCheck: checked.zipCheck,
      plan,
      selection: choice.imported,
      leftOut,
      notValidated,
      limited,
      stored,
    }
  }

  const result = await validateBeforeImport({
    ...validateOptions,
    validate,
    leftOut: importing ? leftOut : [],
    notValidated,
    validationOnly: !importing,
  })
  if (result.kind === "cancelled") return result
  if (result.kind === "unreadable") return { kind: "cancelled" }
  if (!importing) {
    return { kind: "validated", zipCheck: result.zipCheck, plan, stored: result.stored }
  }
  return {
    kind: "import",
    zipCheck: result.zipCheck,
    plan,
    selection: choice.imported,
    leftOut,
    notValidated,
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

// ---------------------------------------------------------------- the prompt's columns

const BYTES_IN_GB = 1e9

// "1.2 GB", "350 MB": the prompt's memory figures.
export const formatMemory = (bytes: number): string =>
  bytes >= BYTES_IN_GB
    ? `${Number((bytes / BYTES_IN_GB).toFixed(1))} GB`
    : `${Math.max(1, Math.round(bytes / 1e6))} MB`

export type PromptAction =
  | "import-and-validate"
  | "import-only"
  | "validate-only"
  | "import-validated"

// The same words as the landing page's mode switch (IMPORT_MODE_LABELS).
export const PROMPT_ACTION_LABELS: Record<PromptAction, string> = {
  "import-and-validate": "Import + validate",
  "import-only": "Import",
  "validate-only": "Validate",
  // The prompt after an import ran out of memory: the files were validated by the first attempt.
  "import-validated": "Import",
}

export type PromptState = {
  imported: GTFSImportFileName[]
  validated: GTFSImportFileName[]
  // The GTFS Viz column's check: the import estimate of its ticked files and the import limit.
  importEstimatedBytes: number
  importLimitBytes: number
  importFits: boolean
  importCheck: string
  // The Validation column's check: the validation estimate of its ticked files and the budget.
  validationEstimatedBytes: number
  validationBudgetBytes: number
  validationFits: boolean
  validationCheck: string
  action: PromptAction | null
  label: string
  disabled: boolean
  // Why the start button is disabled (null when it is not).
  blocked: string | null
}

// A column's chip: "856 MB / 4.3 GB · fits". Both numbers are estimates (memory.ts): the ticked
// files' memory, and the column's limit (the validation budget is lowered by the device's memory
// when the browser tells it). The way out of "too large" is in `blocked`, under the buttons.
const chipText = (estimatedBytes: number, limitBytes: number, fits: boolean) =>
  `${formatMemory(estimatedBytes)} / ${formatMemory(limitBytes)} · ${fits ? "fits" : "too large"}`

// The file to untick first when a column is too large: stop_times.txt is by far the largest.
const untickHint = (files: GTFSImportFileName[]) =>
  files.includes("stop_times.txt") ? "stop_times.txt" : "the largest files"

// The two columns' checks and the start button. `validatedLocked`: the Validation column shows what
// an earlier attempt validated (the prompt after an import ran out of memory); it is not run again.
export const promptState = (
  plan: GTFSWebImportPlan,
  imported: GTFSImportSelection,
  validated: GTFSImportSelection,
  validatedLocked = false,
): PromptState => {
  const importedFiles = ticked(plan, imported)
  const validatedFiles = ticked(plan, validated)
  const importEstimatedBytes =
    importedFiles.length === 0
      ? 0
      : plan.sourceSizeBytes +
        plan.files
          .filter((item) => importedFiles.includes(item.name))
          .reduce((total, item) => total + item.estimatedBytes, 0)
  const importLimitBytes = plan.duckdbWasmLimitBytes
  const importFits = importEstimatedBytes <= importLimitBytes
  const check = checkValidationMemory(
    plan.files
      .filter((item) => validatedFiles.includes(item.name))
      .map((item) => ({ name: item.name, sizeBytes: item.sizeBytes })),
    plan.validation.budgetBytes,
  )
  const validationFits = validatedLocked || check.fits
  const importCheck =
    importedFiles.length === 0
      ? "Nothing imported"
      : chipText(importEstimatedBytes, importLimitBytes, importFits)
  const validationCheck = validatedLocked
    ? validatedFiles.length === 0
      ? "Not validated"
      : "Already validated"
    : validatedFiles.length === 0
      ? "Nothing validated"
      : chipText(check.estimatedBytes, check.budgetBytes, check.fits)

  const importing = importedFiles.length > 0
  const validating = validatedFiles.length > 0
  // The prompt after an out-of-memory import: "Import" when the first attempt validated files,
  // "Import only" when it validated none (an Import only run).
  const action: PromptAction | null = validatedLocked
    ? importing
      ? validating
        ? "import-validated"
        : "import-only"
      : null
    : importing && validating
      ? "import-and-validate"
      : importing
        ? "import-only"
        : validating
          ? "validate-only"
          : null
  const blocked = !action
    ? validatedLocked
      ? "Tick the files to import."
      : "Tick files to import or to validate."
    : importing && !importedFiles.includes("stops.txt")
      ? "GTFS Viz needs stops.txt to import."
      : importing && !importFits
        ? `Too large to import in the browser: untick ${untickHint(importedFiles)} or use gtfs-tools.`
        : validating && !validationFits
          ? `Too large to validate in the browser: untick ${untickHint(validatedFiles)} or use gtfs-tools validate.`
          : null
  return {
    imported: importedFiles,
    validated: validatedFiles,
    importEstimatedBytes,
    importLimitBytes,
    importFits,
    importCheck,
    validationEstimatedBytes: check.estimatedBytes,
    validationBudgetBytes: check.budgetBytes,
    validationFits,
    validationCheck,
    action,
    label: action ? PROMPT_ACTION_LABELS[action] : PROMPT_ACTION_LABELS["import-and-validate"],
    disabled: blocked !== null,
    blocked,
  }
}
