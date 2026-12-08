// The pure merge of a recheck into the stored validation (SPEC "Recheck semantics"): the stored
// notices about the affected entities are replaced by the recheck's notices about them.
import { entityKey, noticeSubjects, type EntityRef } from "./entities"
import { countNotices, type NoticeRow, type Severity, type SummaryRow } from "./report"
import type { StoredValidation } from "./status"

const SEVERITY_RANK: Record<string, number> = { ERROR: 0, WARNING: 1, INFO: 2 }

const isRowNumberKey = (key: string) => key.includes("CsvRowNumber") || key.includes("csvRowNumber")

// The notice JSON without its row-number keys: a rechecked notice's rows are the app's edited rows
// (the sub-feed's), not the imported file's, so their numbers mean nothing to the user.
export const stripRowNumbers = (notice: string): string => {
  let value: unknown
  try {
    value = JSON.parse(notice)
  } catch {
    return notice
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) return notice
  const kept: Record<string, unknown> = {}
  for (const [key, field] of Object.entries(value as Record<string, unknown>)) {
    if (!isRowNumberKey(key)) kept[key] = field
  }
  return JSON.stringify(kept)
}

// The summary as the validator orders it (gtfs_validation_summary: ERROR, WARNING, INFO, then code).
export const summarize = (notices: readonly NoticeRow[]): SummaryRow[] => {
  const totals = new Map<string, SummaryRow>()
  for (const row of notices) {
    const key = `${row.severity}\u0000${row.code}`
    const found = totals.get(key)
    if (found) found.totalNotices += 1
    else
      totals.set(key, {
        severity: row.severity as Severity,
        code: row.code,
        totalNotices: 1,
      })
  }
  return [...totals.values()].sort(
    (a, b) =>
      (SEVERITY_RANK[a.severity] ?? 2) - (SEVERITY_RANK[b.severity] ?? 2) ||
      (a.code < b.code ? -1 : a.code > b.code ? 1 : 0),
  )
}

const sameNotice = (row: NoticeRow) =>
  `${row.code}\u0000${row.severity}\u0000${row.filename ?? ""}\u0000${stripRowNumbers(row.notice)}`

const editNotice = (row: NoticeRow): NoticeRow => {
  const next: NoticeRow = {
    code: row.code,
    severity: row.severity,
    filename: row.filename,
    csvRowNumber: null,
    notice: stripRowNumbers(row.notice),
    origin: "edit",
  }
  if (row.rowKey) next.rowKey = { ...row.rowKey }
  return next
}

// Replaces every stored notice by a full validation's `rows` of the edited feed (when an edit
// changes whether a file parses, which turns rules off or on feed-wide, and for Validate again): a
// stored notice also in `rows` (same code, severity, file and fields, row numbers aside) is kept as
// it was; the others go, and the rest of `rows` is added as in applyRecheck. Notices not kept after
// a reload count as none. The result is up to date: no `outdated` or `noticesDropped` mark. Never
// mutates `stored`.
export const replaceAllNotices = (
  stored: StoredValidation,
  rows: readonly NoticeRow[],
): StoredValidation => {
  const outcome = stored.outcome
  if (outcome.status !== "complete") return stored
  const wanted = new Map<string, number>()
  for (const row of rows) wanted.set(sameNotice(row), (wanted.get(sameNotice(row)) ?? 0) + 1)
  const kept: NoticeRow[] = []
  for (const row of outcome.notices ?? []) {
    const key = sameNotice(row)
    const left = wanted.get(key) ?? 0
    if (left > 0) {
      wanted.set(key, left - 1)
      kept.push(row)
    }
  }
  const added: NoticeRow[] = []
  for (const row of rows) {
    const key = sameNotice(row)
    const left = wanted.get(key) ?? 0
    if (left > 0) {
      wanted.set(key, left - 1)
      added.push(editNotice(row))
    }
  }
  const notices = [...kept, ...added]
  const summary = summarize(notices)
  const next: StoredValidation = {
    ...stored,
    outcome: { ...outcome, summary, counts: countNotices(summary), notices },
  }
  delete next.outdated
  delete next.noticesDropped
  return next
}

const touches = (row: NoticeRow, affected: ReadonlySet<string>) =>
  noticeSubjects(row).some((ref) => affected.has(entityKey(ref)))

// Replaces the stored notices about the affected entities A by the recheck's: drops stored notices
// whose subjects intersect A, adds the recheck's notices whose subjects intersect A (origin "edit",
// no row numbers) and drops the rest of the recheck's (file-level notices of the sub-feed, notices
// about context rows). Recomputes summary and counts; keeps everything else. Never mutates `stored`.
export const applyRecheck = (
  stored: StoredValidation,
  affected: readonly EntityRef[],
  rows: readonly NoticeRow[],
): StoredValidation => {
  const outcome = stored.outcome
  if (outcome.status !== "complete" || !outcome.notices) return stored
  const keys = new Set(affected.map(entityKey))
  const kept = outcome.notices.filter((row) => !touches(row, keys))
  const added: NoticeRow[] = []
  for (const row of rows) {
    if (touches(row, keys)) added.push(editNotice(row))
  }
  const notices = [...kept, ...added]
  const summary = summarize(notices)
  return {
    ...stored,
    outcome: { ...outcome, summary, counts: countNotices(summary), notices },
  }
}
