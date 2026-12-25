// The validation report of the dataset being imported or shown, for the header menu's Validation
// item, the Validation page, each selection's status and the importer's failure viewer. A browser
// import validates the feed first (importFlow.ts) and stores it here; saving an edit rechecks the
// edited parts and merges the result (recheck.ts). Kept in sessionStorage (the lifetime of
// gtfs_data_initialized), so a reload keeps the report. Never throws.
import { useSyncExternalStore } from "react"
import type { UnreadCoordinate } from "@/lib/duckdb/DataExporting/subFeed"
import { gtfsToolsCommand, type ValidationOutcome } from "./client"
import { noticeFields, noticeFilename } from "./entities"
import type { NoticeRow } from "./report"

export type StoredValidation = {
  version: 1
  // The zip's file name.
  label: string
  outcome: ValidationOutcome
  // The user chose Skip validation (earlier builds validated every import; kept for their reports).
  skipped?: boolean
  importError?: { title: string; message: string }
  // The files the user left out of the import (the prompt's GTFS Viz column): not in the dataset,
  // and not in an export. Absent: every file was imported.
  leftOut?: string[]
  // The files the user left out of the validation (the prompt's Validation column): not in the
  // validated feed, so the notices that only say they are absent are not in the report. Written
  // whenever leftOut or this is not empty; absent in reports from before the two columns, where
  // leftOut meant both (leftOut.ts notValidatedFiles).
  notValidated?: string[]
  // Validation only: nothing was imported (the GTFS Viz column was empty).
  validationOnly?: boolean
  // Restored without notices (too large for sessionStorage).
  noticesDropped?: boolean
  // Fixes may be missing: the report was restored without them (the notices alone fit in
  // sessionStorage), or an edit was rechecked and a fix needs the whole feed (recheckMerge.ts
  // applyRecheck). Cleared by a validation of the whole edited feed (Validate again) or by the next
  // import.
  fixesDropped?: boolean
  // The coordinates the import could not read, once their notices can be gone from the report
  // (unreadCoordinates).
  unread?: UnreadCoordinate[]
  // An edit was saved but its notices were not rechecked (the recheck failed, or the notices were
  // not kept after a reload), so notices about it may be stale. Cleared by a validation of the
  // whole edited feed (Validate again on the Validation page) or by the next import.
  outdated?: { reason: string }
  // Edits were rechecked without these files (validated at import, not imported): the notices
  // that need them are kept as stored and may be out of date (recheck.ts
  // keepingValidatedNotImported). Cleared by the next import.
  notRechecked?: { files: string[] }
}

export const VALIDATION_STATUS_STORAGE_KEY = "gtfs_validation_status"

const OUTCOME_STATUSES = new Set([
  "complete",
  "too-large",
  "unavailable",
  "out-of-memory",
  "cancelled",
  "failed",
])

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value)

const isCount = (value: unknown) => typeof value === "number" && Number.isFinite(value)

const isCoordinateField = (field: unknown): field is UnreadCoordinate["field"] =>
  field === "stop_lat" || field === "stop_lon"

const isUnreadCoordinate = (value: unknown): value is UnreadCoordinate =>
  isObject(value) &&
  typeof value.stopId === "string" &&
  isCoordinateField(value.field) &&
  typeof value.text === "string"

const isOutcome = (value: unknown): value is ValidationOutcome => {
  if (!isObject(value)) return false
  if (typeof value.status !== "string" || !OUTCOME_STATUSES.has(value.status)) return false
  if (typeof value.label !== "string" || typeof value.date !== "string") return false
  if (value.status === "too-large") {
    const figures = [value.sizeBytes, value.limitBytes, value.estimatedBytes, value.budgetBytes]
    if (!figures.every((figure) => figure === undefined || typeof figure === "number")) return false
  }
  if (value.status !== "complete") return typeof value.message === "string"
  const counts = value.counts
  return (
    Array.isArray(value.summary) &&
    value.summary.every(
      (row) =>
        isObject(row) &&
        typeof row.severity === "string" &&
        typeof row.code === "string" &&
        isCount(row.totalNotices),
    ) &&
    isObject(counts) &&
    isCount(counts.errors) &&
    isCount(counts.warnings) &&
    isCount(counts.infos) &&
    (value.notices === null || Array.isArray(value.notices))
  )
}

export const isStoredValidation = (value: unknown): value is StoredValidation => {
  if (!isObject(value) || value.version !== 1 || typeof value.label !== "string") return false
  if (!isOutcome(value.outcome)) return false
  if (value.skipped !== undefined && typeof value.skipped !== "boolean") return false
  if (value.noticesDropped !== undefined && typeof value.noticesDropped !== "boolean") return false
  if (value.fixesDropped !== undefined && typeof value.fixesDropped !== "boolean") return false
  const unread = value.unread
  if (unread !== undefined && !(Array.isArray(unread) && unread.every(isUnreadCoordinate))) {
    return false
  }
  for (const list of [value.leftOut, value.notValidated]) {
    if (
      list !== undefined &&
      !(Array.isArray(list) && list.every((name) => typeof name === "string"))
    ) {
      return false
    }
  }
  if (value.validationOnly !== undefined && typeof value.validationOnly !== "boolean") return false
  const outdated = value.outdated
  if (outdated !== undefined && !(isObject(outdated) && typeof outdated.reason === "string")) {
    return false
  }
  const notRechecked = value.notRechecked
  if (
    notRechecked !== undefined &&
    !(
      isObject(notRechecked) &&
      Array.isArray(notRechecked.files) &&
      notRechecked.files.every((name) => typeof name === "string")
    )
  ) {
    return false
  }
  const importError = value.importError
  if (
    importError !== undefined &&
    !(
      isObject(importError) &&
      typeof importError.title === "string" &&
      typeof importError.message === "string"
    )
  ) {
    return false
  }
  return true
}

const storage = (): Storage | null => {
  try {
    return typeof sessionStorage === "undefined" ? null : sessionStorage
  } catch {
    return null
  }
}

const remove = () => {
  try {
    storage()?.removeItem(VALIDATION_STATUS_STORAGE_KEY)
  } catch {}
}

const write = (value: StoredValidation): boolean => {
  const store = storage()
  if (!store) return false
  try {
    store.setItem(VALIDATION_STATUS_STORAGE_KEY, JSON.stringify(value))
    return true
  } catch {
    return false
  }
}

// Stored JSON that is malformed or of another version or shape is ignored and removed.
const restore = (): StoredValidation | null => {
  let text: string | null = null
  try {
    text = storage()?.getItem(VALIDATION_STATUS_STORAGE_KEY) ?? null
  } catch {
    return null
  }
  if (text === null) return null
  try {
    const value: unknown = JSON.parse(text)
    if (isStoredValidation(value)) return value
  } catch {}
  remove()
  return null
}

// Browsers keep about 5 million characters of sessionStorage per site. A notice list whose JSON is
// surely longer is not tried: writing it would build the whole string first (over 100 MB for a big
// feed's 250,000 notices) only to be refused.
export const MAX_STORED_NOTICE_CHARS = 5 * 1024 * 1024

// What an edit of a notice's fix takes in JSON, about.
const FIX_EDIT_CHARS = 150

const noticeChars = (notices: NoticeRow[]) => {
  let chars = 0
  for (const row of notices) {
    chars += row.code.length + row.notice.length + 60
    chars += (row.fix?.edits.length ?? 0) * FIX_EDIT_CHARS
  }
  return chars
}

const withoutFixes = (rows: NoticeRow[]): NoticeRow[] => rows.map(({ fix: _fix, ...row }) => row)

const unreadCoordinate = (row: NoticeRow): UnreadCoordinate[] => {
  if (row.code !== "invalid_float" || noticeFilename(row) !== "stops.txt") return []
  const stopId = row.rowKey?.stop_id
  const { fieldName: field, fieldValue: text } = noticeFields(row)
  return stopId && typeof text === "string" && isCoordinateField(field)
    ? [{ stopId, field, text }]
    : []
}

// The coordinates the import could not read: only the first report's notices have them. A saved fix
// takes its notice off the report, and Revert takes the coordinate away again.
export const unreadCoordinates = ({ unread, outcome }: StoredValidation): UnreadCoordinate[] =>
  unread ?? (outcome.status === "complete" ? (outcome.notices ?? []).flatMap(unreadCoordinate) : [])

// `next`, a report made from `previous`, with the coordinates the import could not read.
export const withUnreadOf = (
  previous: StoredValidation,
  next: StoredValidation,
): StoredValidation => {
  const unread = unreadCoordinates(previous)
  return unread.length > 0 ? { ...next, unread } : next
}

// The full value stays in memory for this page. When sessionStorage is full, the stored copy drops
// the notices' fixes, then the notice list (the summary still fits); if even that fails, nothing is
// stored, so a reload never shows an older feed's report.
const persist = (value: StoredValidation | null) => {
  if (!value) {
    remove()
    return
  }
  const fits = (stored: StoredValidation) =>
    !(
      stored.outcome.status === "complete" &&
      stored.outcome.notices !== null &&
      noticeChars(stored.outcome.notices) > MAX_STORED_NOTICE_CHARS
    )
  if (fits(value) && write(value)) return
  if (value.outcome.status === "complete" && value.outcome.notices !== null) {
    if (value.outcome.notices.some((row) => row.fix)) {
      const plain: StoredValidation = {
        ...value,
        outcome: { ...value.outcome, notices: withoutFixes(value.outcome.notices) },
        fixesDropped: true,
      }
      if (fits(plain) && write(plain)) return
    }
    const reduced: StoredValidation = {
      ...value,
      outcome: { ...value.outcome, notices: null },
      noticesDropped: true,
    }
    if (write(withUnreadOf(value, reduced))) return
  }
  remove()
}

// A validation in progress is noted in sessionStorage (which outlives a crashed tab) and the note
// is removed when it ends, or when the page is left normally (pagehide). A note left at start means
// the tab stopped while validating, which in practice is the browser running out of memory: the
// report says so, with the gtfs-tools command, instead of showing nothing.
export const VALIDATION_RUNNING_STORAGE_KEY = "gtfs_validation_running"

export const tabStoppedMessage = (label: string) =>
  `The browser tab stopped while validating ${label}, most likely because it ran out of memory. Validate this feed with gtfs-tools instead: ${gtfsToolsCommand(label)}`

export const TAB_STOPPED_DETAIL = "The page ended while the validation was running."

export const markValidationRunning = (label: string, date: string): void => {
  try {
    storage()?.setItem(VALIDATION_RUNNING_STORAGE_KEY, JSON.stringify({ label, date }))
  } catch {}
}

export const clearValidationRunning = (): void => {
  try {
    storage()?.removeItem(VALIDATION_RUNNING_STORAGE_KEY)
  } catch {}
}

const interrupted = (): StoredValidation | null => {
  let text: string | null = null
  try {
    text = storage()?.getItem(VALIDATION_RUNNING_STORAGE_KEY) ?? null
  } catch {
    return null
  }
  if (text === null) return null
  clearValidationRunning()
  try {
    const value: unknown = JSON.parse(text)
    if (!isObject(value) || typeof value.label !== "string" || typeof value.date !== "string") {
      return null
    }
    return {
      version: 1,
      label: value.label,
      outcome: {
        label: value.label,
        date: value.date,
        status: "out-of-memory",
        message: tabStoppedMessage(value.label),
        detail: TAB_STOPPED_DETAIL,
      },
    }
  } catch {
    return null
  }
}

let current: StoredValidation | null = (() => {
  const stopped = interrupted()
  if (!stopped) return restore()
  persist(stopped)
  return stopped
})()

if (typeof window !== "undefined" && typeof window.addEventListener === "function") {
  window.addEventListener("pagehide", clearValidationRunning)
}

const listeners = new Set<() => void>()

const emit = () => {
  for (const listener of [...listeners]) {
    try {
      listener()
    } catch {}
  }
}

export const getValidationStatus = (): StoredValidation | null => current

export const setValidationStatus = (value: StoredValidation | null): void => {
  current = value
  persist(value)
  emit()
}

// Changes the stored validation, if there is one.
export const updateValidationStatus = (patch: Partial<Omit<StoredValidation, "version">>): void => {
  if (!current) return
  const next: StoredValidation = { ...current, ...patch }
  for (const key of Object.keys(patch) as (keyof StoredValidation)[]) {
    if (next[key] === undefined) delete next[key]
  }
  setValidationStatus(next)
}

export const subscribeValidationStatus = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const useValidationStatus = (): StoredValidation | null =>
  useSyncExternalStore(subscribeValidationStatus, getValidationStatus, getValidationStatus)

export type StatusBadge = {
  // No badge when null.
  variant: "destructive" | "secondary" | "outline" | null
  text: string | null
  // The Validation menu item's accessible name.
  label: string
}

const plural = (count: number, word: string) =>
  `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`

const PROBLEM_LABELS: Record<Exclude<ValidationOutcome["status"], "complete">, string> = {
  cancelled: "Validation: validation skipped",
  "too-large": "Validation: too large to validate in the browser",
  unavailable: "Validation: validation not available",
  "out-of-memory": "Validation: browser ran out of memory",
  failed: "Validation: validation failed",
}

// Appended to the Validation item's accessible name when an edit was not rechecked.
export const OUTDATED_LABEL = " (may be out of date)"

// `running`: a validation of the dataset is going on.
export const statusBadge = (value: StoredValidation | null, running = false): StatusBadge => {
  if (running) return { variant: "outline", text: "…", label: "Validation: validating" }
  if (!value) return { variant: null, text: null, label: "Validation: not validated" }
  const { outcome } = value
  if (value.skipped) return { variant: null, text: null, label: PROBLEM_LABELS.cancelled }
  if (outcome.status !== "complete") {
    return { variant: null, text: null, label: PROBLEM_LABELS[outcome.status] }
  }
  const { errors, warnings } = outcome.counts
  const stale = value.outdated || value.notRechecked ? OUTDATED_LABEL : ""
  if (errors === 0 && warnings === 0) {
    return { variant: "outline", text: "OK", label: `Validation: no errors or warnings${stale}` }
  }
  const label = `Validation: ${plural(errors, "error")}, ${plural(warnings, "warning")}${stale}`
  return errors > 0
    ? { variant: "destructive", text: errors.toLocaleString(), label }
    : { variant: "secondary", text: warnings.toLocaleString(), label }
}
