// The validation status of what is selected in the app (a trip, a stop, a station with its parts, a
// route): the stored notices about those entities. The stored validation is indexed once by subject
// (entities.ts), so selecting entities stays instant with 100,000 notices. The logic is in plain
// functions (tests drive them); `useSubjectNotices` binds them to the stored validation.
import { useMemo } from "react"
import { isCliSession } from "@/lib/cli/isCliSession"
import {
  buildSubjectIndex,
  entityKey,
  noticeSubjects,
  subjectLabel,
  type EntityRef,
} from "./entities"
import type { Counts, NoticeRow } from "./report"
import type { SubjectGroup } from "./noticeFocus"
import { useValidationStatus, type StoredValidation } from "./status"

export * from "./noticeFocus"

// "not-validated": no stored validation, a CLI launch, skipped, or an outcome that is not complete.
// "unavailable": complete, but the notices were not kept (after reloading the page).
// "ok": no notices about the subjects. "issues": there are.
export type SubjectState = "not-validated" | "unavailable" | "ok" | "issues"

export type SubjectNotices = {
  state: SubjectState
  // The notices about any of the subjects, once each, in the report's order.
  notices: NoticeRow[]
  counts: Counts
}

const NO_COUNTS: Counts = { errors: 0, warnings: 0, infos: 0 }

const NONE: SubjectNotices = { state: "not-validated", notices: [], counts: NO_COUNTS }

const indexes = new WeakMap<StoredValidation, Map<string, number[]>>()

// The stored notices' positions by subject key; built once per stored value (and so rebuilt when a
// recheck stores a new one). Null when there are no notices to index.
export const subjectIndex = (stored: StoredValidation | null): Map<string, number[]> | null => {
  if (!stored || stored.skipped || stored.outcome.status !== "complete") return null
  const notices = stored.outcome.notices
  if (notices === null) return null
  let index = indexes.get(stored)
  if (!index) {
    index = buildSubjectIndex(notices)
    indexes.set(stored, index)
  }
  return index
}

export const countSeverities = (notices: readonly NoticeRow[]): Counts => {
  const counts = { errors: 0, warnings: 0, infos: 0 }
  for (const notice of notices) {
    if (notice.severity === "ERROR") counts.errors++
    else if (notice.severity === "WARNING") counts.warnings++
    else counts.infos++
  }
  return counts
}

export const subjectState = (stored: StoredValidation | null, cli = false): SubjectState => {
  if (cli || !stored || stored.skipped || stored.outcome.status !== "complete") {
    return "not-validated"
  }
  return stored.outcome.notices === null ? "unavailable" : "ok"
}

// The notices about any of `refs`, once each, in the report's order.
export const subjectNotices = (
  stored: StoredValidation | null,
  refs: readonly EntityRef[],
  cli = false,
): SubjectNotices => {
  const state = subjectState(stored, cli)
  if (state === "not-validated" || state === "unavailable") return { ...NONE, state }
  const index = subjectIndex(stored)
  const all = (stored!.outcome as { notices: NoticeRow[] }).notices
  const positions = new Set<number>()
  for (const ref of refs) {
    for (const position of index?.get(entityKey(ref)) ?? []) positions.add(position)
  }
  if (positions.size === 0) return { state: "ok", notices: [], counts: NO_COUNTS }
  const notices = [...positions].sort((a, b) => a - b).map((position) => all[position])
  return { state: "issues", notices, counts: countSeverities(notices) }
}

export type { SubjectGroup } from "./noticeFocus"

// The notices of each subject on its own (a station's parts, each under its name); a notice about
// two of them is in both. Subjects without notices are left out.
export const groupSubjectNotices = (
  stored: StoredValidation | null,
  refs: readonly EntityRef[],
  cli = false,
): SubjectGroup[] =>
  refs
    .map((ref) => ({ ref, notices: subjectNotices(stored, [ref], cli).notices }))
    .filter((group) => group.notices.length > 0)

const plural = (count: number, word: string) =>
  `${count.toLocaleString("en-US")} ${word}${count === 1 ? "" : "s"}`

// "1 error, 2 warnings, 3 infos"; zero parts are left out.
export const countsText = (counts: Counts): string =>
  [
    counts.errors > 0 ? plural(counts.errors, "error") : null,
    counts.warnings > 0 ? plural(counts.warnings, "warning") : null,
    counts.infos > 0 ? plural(counts.infos, "info") : null,
  ]
    .filter((part): part is string => part !== null)
    .join(", ")

// The one-line status of a selection, or null when there is none to show (not validated).
export const subjectStatusText = (result: SubjectNotices): string | null => {
  switch (result.state) {
    case "not-validated":
      return null
    case "unavailable":
      return "Validation: details not kept after reloading the page"
    case "ok":
      return "Validation: no issues"
    case "issues":
      return `Validation: ${countsText(result.counts)}`
  }
}

// The other entity a notice is about, e.g. "with stop B" for stops_too_close at stop A; null when it
// is about nothing else.
export const otherSubjectText = (notice: NoticeRow, ref: EntityRef): string | null => {
  const other = noticeSubjects(notice).find(
    (candidate) => !(candidate.kind === ref.kind && candidate.id === ref.id),
  )
  return other ? `with ${subjectLabel(other)}` : null
}

export const MAX_LISTED_NOTICES = 10

// A link target on the Validation page. A notice's link opens the whole report on its code and, with
// its key (noticeKey.ts), on its row: selected, its preview open, scrolled into view. Without a code
// (all the notices about an entity), the page lists only the notices about the subject.
export const validationPageSearch = (ref: EntityRef, code?: string, notice?: string) =>
  code ? { code, ...(notice ? { notice } : {}) } : { subject: entityKey(ref) }

export const useSubjectNotices = (refs: readonly EntityRef[]): SubjectNotices => {
  const stored = useValidationStatus()
  const key = refs.map(entityKey).join("\n")
  const cli = isCliSession()
  // `key` stands for `refs`, which is a new array on every render.
  return useMemo(() => subjectNotices(stored, refs, cli), [stored, key, cli])
}
