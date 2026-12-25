// What the Validation page's Fix and Fix all open on the Edits page (`/export?fix=`), and that page's
// words for a fix (client/Export/components/FixReview.tsx).
import type { FixCheck, FixPlan } from "@/lib/duckdb/DataEditing/fixEdits"
import { codeTitle, FILE_ENTITIES, subjectLabel } from "./entities"
import { isFixable, type KeyedEdit } from "./fixes"
import { NOTICE_KEY_PATTERN, noticeKey } from "./noticeKey"
import type { NoticeRow } from "./report"

export const FIX_ALL = "all"

// The Edits page's `fix` search parameter: a notice's key or FIX_ALL; anything else is dropped.
export const fixSearch = (value: unknown): string | undefined =>
  typeof value === "string" && (value === FIX_ALL || NOTICE_KEY_PATTERN.test(value))
    ? value
    : undefined

// The report's notices that `fix` asks to fix. One notice's key can be several notices' (noticeKey):
// they are the same notice twice, with the same fix.
export const noticesToFix = (
  notices: readonly NoticeRow[] | null | undefined,
  fix: string | undefined,
  leftOut: readonly string[] = [],
): NoticeRow[] => {
  if (!notices || !fix) return []
  return notices.filter(
    (row) => (fix === FIX_ALL || noticeKey(row) === fix) && isFixable(row, leftOut),
  )
}

export const countText = (count: number, word: string): string =>
  `${count.toLocaleString()} ${word}${count === 1 ? "" : "s"}`

// The row an edit is in: "stop S1", "trip T1, sequence 3".
export const editRowLabel = ({ filename, key }: KeyedEdit): string => {
  const entity = FILE_ENTITIES[filename]
  if (!entity) return Object.values(key).join(", ")
  const label = subjectLabel({ kind: entity.kind, id: key[entity.column] })
  return key.stop_sequence === undefined ? label : `${label}, sequence ${key.stop_sequence}`
}

// "3 edits in stops.txt and trips.txt".
export const planText = ({ edits }: FixPlan): string => {
  const files = [...new Set(edits.map((edit) => edit.filename))]
  const last = files.pop()
  const names = files.length > 0 ? `${files.join(", ")} and ${last}` : last
  return `${countText(edits.length, "edit")} in ${names}`
}

// Capitals hide how a name is spelled ("LASALLE"), so the fix of a name can be wrong where any other
// is what the feed says itself. null for a plan without names.
export const spellingNote = ({ edits }: FixPlan): string | null => {
  const names = edits.filter(({ codes }) => codes.includes("mixed_case_recommended_field")).length
  if (names === 0) return null
  return `For ${countText(names, "name")} the fix is the likeliest spelling: check ${names === 1 ? "it" : "them"} before you save.`
}

// The notices a plan leaves, by reason, most first: "2 notices: Its row is not in the open feed."
export const skippedLines = ({ skipped }: FixPlan): string[] => {
  const reasons = new Map<string, number>()
  for (const { reason } of skipped) reasons.set(reason, (reasons.get(reason) ?? 0) + 1)
  return [...reasons]
    .sort((a, b) => b[1] - a[1])
    .map(([reason, count]) => `${countText(count, "notice")}: ${reason}`)
}

export type CheckText = {
  // Whether every notice is gone and no new error or warning comes up.
  good: boolean
  lines: string[]
}

// What a validation of the edits says.
export const checkText = ({ fixed, left, added, alsoFixed }: FixCheck): CheckText => {
  const all = fixed + left
  const gone =
    all === 1
      ? "Validation no longer finds this notice"
      : `Validation no longer finds these ${all.toLocaleString()} notices`
  const still =
    all === 1
      ? "Validation still finds this notice"
      : `Validation still finds ${left.toLocaleString()} of these ${all.toLocaleString()} notices`
  const lines = [
    `${left === 0 ? gone : still}${added.length === 0 ? " and finds nothing new" : ""}.`,
  ]
  if (alsoFixed > 0) {
    lines.push(
      alsoFixed === 1
        ? "1 other notice is gone too."
        : `${alsoFixed.toLocaleString()} other notices are gone too.`,
    )
  }
  if (added.length > 0) {
    const codes = added.map(({ code, count }) => `${codeTitle(code)} (${count.toLocaleString()})`)
    lines.push(`It finds these new: ${codes.join(", ")}.`)
  }
  return { good: left === 0 && added.every(({ severity }) => severity === "INFO"), lines }
}
