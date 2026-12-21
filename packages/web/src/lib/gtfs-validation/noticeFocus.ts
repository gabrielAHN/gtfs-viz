// The notice an Open link on the Validation page came from, and the selections that show a notice
// through another entity. Pure (links.ts and the tests import it without React).
//
// A link carries its notice in the landing's URL (`noticeCode`, `noticeSubject`, and `noticeKey`
// for the one notice it was opened from); the selection status of that subject opens by itself,
// shows the notice's warning and lists the notice first, never behind "and N more".
import { entityKey, parseEntityKey, type EntityRef } from "./entities"
import { NOTICE_KEY_PATTERN, noticeKey } from "./noticeKey"
import type { NoticeRow } from "./report"

export type SubjectGroup<T = EntityRef> = { ref: T; notices: NoticeRow[] }

// `key` (noticeKey.ts) names the notice the link was opened from, among the code's notices about
// the subject; without it, or when no notice has it any more, the first of them stands for it.
export type NoticeFocus = { code: string; subject: EntityRef; key?: string }

export const noticeFocusSearch = (code: string, subject: EntityRef, key?: string) => ({
  noticeCode: code,
  noticeSubject: entityKey(subject),
  ...(key ? { noticeKey: key } : {}),
})

// The focus in a route's search, or null when it is absent or malformed (a malformed key alone is
// dropped). Every route keeps the parameters (the layout route's validateSearch), so a view's own
// navigation keeps them too.
export const parseNoticeFocus = (search: Record<string, unknown>): NoticeFocus | null => {
  const code = search.noticeCode
  const key = search.noticeSubject
  if (typeof code !== "string" || !/^[a-z][a-z0-9_]*$/.test(code)) return null
  if (typeof key !== "string") return null
  const subject = parseEntityKey(key)
  if (!subject) return null
  const notice = search.noticeKey
  return typeof notice === "string" && NOTICE_KEY_PATTERN.test(notice)
    ? { code, subject, key: notice }
    : { code, subject }
}

// The parameters as validated search values, for the layout route.
export const noticeFocusParams = (
  search: Record<string, unknown>,
): { noticeCode?: string; noticeSubject?: string; noticeKey?: string } => {
  const focus = parseNoticeFocus(search)
  return focus ? noticeFocusSearch(focus.code, focus.subject, focus.key) : {}
}

const sameRef = (a: EntityRef, b: EntityRef) => a.kind === b.kind && a.id === b.id

// Whether the focused notice is about one of these sections' subjects (so the status lists it).
export const focusApplies = (
  sections: readonly SubjectGroup[],
  focus: NoticeFocus | null,
): boolean =>
  !!focus &&
  sections.some(
    (section) =>
      sameRef(section.ref, focus.subject) &&
      section.notices.some((notice) => notice.code === focus.code),
  )

// The notice a focus stands for among a status's sections: the one with the focus's key, else the
// first of its code about its subject (a recheck that finds it again with other values gives it a
// new key); null when the sections have none.
export const focusedNotice = (
  sections: readonly SubjectGroup[],
  focus: NoticeFocus | null,
): NoticeRow | null => {
  if (!focus) return null
  const notices =
    sections
      .find((section) => sameRef(section.ref, focus.subject))
      ?.notices.filter((notice) => notice.code === focus.code) ?? []
  return (
    (focus.key ? notices.find((notice) => noticeKey(notice) === focus.key) : undefined) ??
    notices[0] ??
    null
  )
}

// The sections in the order a status lists them: with a focus that applies, its subject first and,
// within it, the notices of its code first (the rest keep the report's order). Otherwise unchanged.
export const focusOrder = (
  sections: readonly SubjectGroup[],
  focus: NoticeFocus | null,
): SubjectGroup[] => {
  if (!focus || !focusApplies(sections, focus)) return [...sections]
  const index = sections.findIndex((section) => sameRef(section.ref, focus.subject))
  const first = sections[index]
  const notices = [
    ...first.notices.filter((notice) => notice.code === focus.code),
    ...first.notices.filter((notice) => notice.code !== focus.code),
  ]
  return [{ ...first, notices }, ...sections.slice(0, index), ...sections.slice(index + 1)]
}

// What a status lists: the sections in focus order, each with the notices shown (at most `max` in
// all, in that order) and the counts for "and N more".
export type ListedSection = SubjectGroup & { shown: NoticeRow[] }

export const listedSections = (
  sections: readonly SubjectGroup[],
  focus: NoticeFocus | null,
  max: number,
): { sections: ListedSection[]; listed: number; total: number } => {
  let room = max
  const listed = focusOrder(sections, focus)
    .map((section) => {
      const shown = section.notices.slice(0, Math.max(0, room))
      room -= shown.length
      return { ...section, shown }
    })
    .filter((section) => section.shown.length > 0)
  return {
    sections: listed,
    listed: listed.reduce((sum, section) => sum + section.shown.length, 0),
    total: sections.reduce((sum, section) => sum + section.notices.length, 0),
  }
}

// A selection made of an entity and the entities shown through it, each listed under its own name:
// a trip and its shape (the trips view has no shape page), a stop and the stops under it that its
// view does not show (a platform's boarding areas, a stop's child stops).
export type LabelledRef = EntityRef & { label?: string }

export const tripStatusSubjects = (tripId: string, shapeId?: string | null): LabelledRef[] => [
  { kind: "trip", id: tripId, label: `Trip ${tripId}` },
  ...(shapeId ? [{ kind: "shape" as const, id: shapeId, label: `Shape ${shapeId}` }] : []),
]

// "Name (id)", or the id alone when the stop has no other name.
export const stopNameLabel = (stop: { id: string; name?: string | null }): string =>
  stop.name && stop.name !== stop.id ? `${stop.name} (${stop.id})` : stop.id

export const stopStatusSubjects = (
  stop: { id: string; name?: string | null },
  children: readonly { id: string; name?: string | null }[],
): LabelledRef[] => [
  { kind: "stop", id: stop.id, label: stopNameLabel(stop) },
  ...children
    .filter((child) => child.id !== stop.id)
    .map((child) => ({ kind: "stop" as const, id: child.id, label: stopNameLabel(child) })),
]
