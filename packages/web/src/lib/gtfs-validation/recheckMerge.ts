// The pure merge of a recheck into the stored validation (SPEC "Recheck semantics"): the stored
// notices about the affected entities are replaced by the recheck's notices about them.
import { entityKey, noticeSubjects, rowPosition, type EntityRef } from "./entities"
import { fixOfNew, holdsBackFixes, lacksFix, withFixOf, withoutOldFix } from "./fixes"
import { countNotices, summarize, type NoticeRow } from "./report"
import type { StoredValidation } from "./status"

export { summarize }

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

const sameNotice = (row: NoticeRow) =>
  `${row.code}\u0000${row.severity}\u0000${row.filename ?? ""}\u0000${stripRowNumbers(row.notice)}`

// The same notice (code, severity, file and fields, row numbers aside) about the same entities and
// the same row of them: what a recheck or a full validation finds again. A notice whose fields
// leave out its row's id (missing_recommended_field, ...) is told apart by its subjects, which come
// from its row's id (rowKey), and by the row's place among its entity's rows (a trip's stop times,
// a shape's points, a service's dates: rowPosition). Neither depends on which other columns of the
// row were read, on empty ones, or on whether they were read typed (the import) or as text (a
// recheck).
const sameFinding = (row: NoticeRow) =>
  `${sameNotice(row)}\u0000${noticeSubjects(row).map(entityKey).sort().join("\u0001")}\u0000${rowPosition(row)}`

const countFindings = (rows: readonly NoticeRow[]) => {
  const counts = new Map<string, number>()
  for (const row of rows) counts.set(sameFinding(row), (counts.get(sameFinding(row)) ?? 0) + 1)
  return counts
}

// Pairs the stored notices with the recheck's `rows`: again(row) is the recheck's notice for a
// stored one it finds again (it then uses up one of the recheck's equal findings), or null;
// afterwards, added(row) tells whether a recheck notice is left over (it then uses up one).
// Stored notices that are the same finding but differ in their row numbers are about different rows
// that nothing else tells apart (two stop times of a trip with the same flex pickup window, a loop
// trip's two visits of a stop far from its shape), and a recheck's row numbers cannot be compared
// with them: when the recheck finds a different number of them, which ones it found again is
// unknown, so none of them is kept and the recheck's are added instead.
const pairFindings = (stored: readonly NoticeRow[], rows: readonly NoticeRow[]) => {
  const rowsOf = new Map<string, Set<string>>()
  for (const row of stored) {
    const key = sameFinding(row)
    const seen = rowsOf.get(key) ?? new Set<string>()
    seen.add(`${row.csvRowNumber ?? ""}\u0000${row.notice}`)
    rowsOf.set(key, seen)
  }
  const storedCounts = countFindings(stored)
  const recheckCounts = countFindings(rows)
  const left = new Map<string, NoticeRow[]>()
  // Reversed, so that pop() takes the recheck's notices in their order.
  for (const row of [...rows].reverse()) {
    const key = sameFinding(row)
    const list = left.get(key)
    if (list) list.push(row)
    else left.set(key, [row])
  }
  const take = (key: string): NoticeRow | null => left.get(key)?.pop() ?? null
  return {
    again: (row: NoticeRow): NoticeRow | null => {
      const key = sameFinding(row)
      const unclear =
        (rowsOf.get(key)?.size ?? 0) > 1 && storedCounts.get(key) !== (recheckCounts.get(key) ?? 0)
      return unclear ? null : take(key)
    },
    added: (row: NoticeRow): boolean => take(sameFinding(row)) !== null,
  }
}

// `partial`: the recheck read a part of the feed (fixes.ts fixOfNew).
const editNotice = (row: NoticeRow, partial: boolean): NoticeRow => {
  const next: NoticeRow = {
    code: row.code,
    severity: row.severity,
    filename: row.filename,
    csvRowNumber: null,
    notice: stripRowNumbers(row.notice),
    origin: "edit",
  }
  if (row.rowKey) next.rowKey = { ...row.rowKey }
  const fix = fixOfNew(row, partial)
  if (fix) next.fix = fix
  return next
}

// Replaces every stored notice by a full validation's `rows` of the edited feed (when an edit
// changes whether a file parses, which turns rules off or on feed-wide, and for Validate again): a
// stored notice also in `rows` (sameFinding) is kept as it was; the others go, and the rest of
// `rows` is added as in applyRecheck. Notices not kept after a reload count as none. The result is
// up to date: no `outdated`, `noticesDropped` or `fixesDropped` mark. Never mutates `stored`.
export const replaceAllNotices = (
  stored: StoredValidation,
  rows: readonly NoticeRow[],
): StoredValidation => {
  const outcome = stored.outcome
  if (outcome.status !== "complete") return stored
  const pair = pairFindings(outcome.notices ?? [], rows)
  const kept = (outcome.notices ?? []).flatMap((row) => {
    const again = pair.again(row)
    return again ? [withFixOf(row, again, false)] : []
  })
  const added = rows.filter(pair.added).map((row) => editNotice(row, false))
  const notices = [...kept, ...added]
  const summary = summarize(notices)
  const next: StoredValidation = {
    ...stored,
    outcome: { ...outcome, summary, counts: countNotices(summary), notices },
  }
  delete next.outdated
  delete next.noticesDropped
  delete next.fixesDropped
  return next
}

// The trips of the duplicate_trips groups that `trips` are in. Each notice of a group names its first
// trip and one of the others.
export const duplicateGroups = (
  notices: readonly NoticeRow[],
  trips: Iterable<string>,
): Set<string> => {
  const groups = new Map<string, Set<string>>()
  for (const row of notices) {
    if (row.code !== "duplicate_trips") continue
    const ids = noticeSubjects(row).map((ref) => ref.id)
    const group = groups.get(ids[0]) ?? new Set<string>()
    for (const id of ids) group.add(id)
    groups.set(ids[0], group)
  }
  const wanted = new Set(trips)
  const found = [...groups.values()].filter((group) => [...group].some((id) => wanted.has(id)))
  return new Set(found.flatMap((group) => [...group]))
}

const touches = (row: NoticeRow, affected: ReadonlySet<string>) =>
  noticeSubjects(row).some((ref) => affected.has(entityKey(ref)))

// Replaces the stored notices about the affected entities A by the recheck's. A stored notice whose
// subjects intersect A stays as it was when the recheck finds it again (sameFinding, pairFindings),
// so a notice the edit did not change keeps its row number and is not marked Edited; it goes
// otherwise. The recheck's other notices whose subjects intersect A are added (origin "edit", no row
// numbers); the rest of the recheck's are dropped (file-level notices of the sub-feed, notices about
// context rows). Recomputes summary and counts; keeps everything else.
// A fix that needs the whole feed is never the recheck's (fixOfNew). `keepFixes`: the edits were fixes
// of the report, which change nothing its other fixes read. After an edit by hand such a fix goes from
// every notice (withoutOldFix). The report then says that fixes may be missing (fixesDropped), as it
// does when a new notice could have one, or when a notice is gone that the fixes of others can have
// waited for (holdsBackFixes). Never mutates `stored`.
export const applyRecheck = (
  stored: StoredValidation,
  affected: readonly EntityRef[],
  rows: readonly NoticeRow[],
  keepFixes: boolean,
): StoredValidation => {
  const outcome = stored.outcome
  if (outcome.status !== "complete" || !outcome.notices) return stored
  const keys = new Set(affected.map(entityKey))
  const rechecked = rows.filter((row) => touches(row, keys))
  const pair = pairFindings(
    outcome.notices.filter((row) => touches(row, keys)),
    rechecked,
  )
  let missing = false
  let released = false
  const kept = outcome.notices.flatMap((row) => {
    const again = touches(row, keys) ? pair.again(row) : row
    if (!again) {
      released ||= holdsBackFixes(row)
      return []
    }
    if (keepFixes) return [withFixOf(row, again, true)]
    const next = withFixOf(withoutOldFix(row), again, true)
    missing ||= lacksFix(next, row, again)
    return [next]
  })
  const added = rechecked.filter(pair.added).map((row) => {
    const next = editNotice(row, true)
    missing ||= lacksFix(next, row)
    return next
  })
  const notices = [...kept, ...added]
  missing ||= released && notices.some((row) => !row.fix)
  const summary = summarize(notices)
  const next: StoredValidation = {
    ...stored,
    outcome: { ...outcome, summary, counts: countNotices(summary), notices },
  }
  if (missing) next.fixesDropped = true
  return next
}
