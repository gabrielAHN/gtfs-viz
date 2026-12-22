// A browser import validates only the files of the prompt's Validation column. A file left out of
// the validation is treated as not in the feed, so the notices whose ONLY cause is that the file is
// absent are not reported: the validator would say them about a file it never read. The list was
// found by running the gtfs extension on feeds missing each file and each combination of files, and
// is pinned by tests/validation-selection.test.mjs. Notices about the files that are validated stay.
// The Validation column has no dependency rules, so its file sets are any subset: a notice whose
// parent file was not validated is dropped by the same foreign-key rule.
import { noticeFilename } from "./entities"
import { RULE_NOTICE_FILES } from "./noticeFiles"
import type { NoticeRow } from "./report"

// The files the validator checks, in the importer's order.
const FILE_ORDER = [
  "stops.txt",
  "pathways.txt",
  "routes.txt",
  "trips.txt",
  "stop_times.txt",
  "shapes.txt",
  "calendar.txt",
  "calendar_dates.txt",
]

const CALENDAR_FILES = ["calendar.txt", "calendar_dates.txt"]

const orderOf = (name: string) => {
  const at = FILE_ORDER.indexOf(name)
  return at < 0 ? FILE_ORDER.length : at
}

// The files in the importer's order, each once.
export const sortLeftOut = (files: readonly string[]): string[] =>
  [...new Set(files)].sort((a, b) => orderOf(a) - orderOf(b) || (a < b ? -1 : a > b ? 1 : 0))

// The files a stored validation did not validate. Reports made before the prompt had two columns
// have only `leftOut`, which then meant both "not imported" and "not validated".
export const notValidatedFiles = (stored: {
  leftOut?: readonly string[]
  notValidated?: readonly string[]
}): string[] => sortLeftOut(stored.notValidated ?? stored.leftOut ?? [])

// The files a recheck validates without: those not validated at import (their notices were never
// found) and those not imported (not in the dataset). Notices about files validated at import but
// not imported are kept as stored and never rechecked (recheck.ts).
export const recheckLeftOut = (stored: {
  leftOut?: readonly string[]
  notValidated?: readonly string[]
}): string[] => sortLeftOut([...(stored.leftOut ?? []), ...notValidatedFiles(stored)])

// The files a notice needs: the files its rule reads (RULE_NOTICE_FILES, from the extension's
// SQL) PLUS the files the notice itself names (filename, childFilename, parentFilename; "calendar.txt
// or calendar_dates.txt" names both) and its row's file. A code can come both from a rule and from
// the per-file load checks (missing_required_field, missing_recommended_field): such a notice is
// about its own file, whatever its rule reads. A union: the safe side for keeping notices.
export const noticeFiles = (row: NoticeRow): string[] => {
  const files = new Set<string>(RULE_NOTICE_FILES[row.code] ?? [])
  if (row.filename) files.add(row.filename)
  let fields: unknown = null
  try {
    fields = JSON.parse(row.notice)
  } catch {}
  if (typeof fields === "object" && fields !== null) {
    for (const key of ["filename", "childFilename", "parentFilename"]) {
      const value = (fields as Record<string, unknown>)[key]
      if (typeof value === "string") {
        for (const name of value.match(/[a-z_]+\.txt/g) ?? []) files.add(name)
      }
    }
  }
  const filename = noticeFilename(row)
  if (filename) files.add(filename)
  return [...files]
}

// The codes of the notices that need a file a recheck could not read (StoredValidation
// notRechecked): kept as stored, so they may be out of date.
export const notRecheckedCodes = (
  notices: readonly NoticeRow[] | null | undefined,
  notRechecked: { files: readonly string[] } | undefined,
): Set<string> => {
  const files = new Set(notRechecked?.files ?? [])
  const codes = new Set<string>()
  if (files.size === 0) return codes
  for (const row of notices ?? []) {
    if (noticeFiles(row).some((file) => files.has(file))) codes.add(row.code)
  }
  return codes
}

const orList = (names: readonly string[]) =>
  names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} or ${names.at(-1)}`

// What the report says when edits were rechecked without files validated at import but not
// imported (StoredValidation notRechecked).
export const notRecheckedNote = (files: readonly string[]): string =>
  `This report may be out of date: notices that need ${orList(sortLeftOut(files))}, which ${
    files.length === 1 ? "was" : "were"
  } validated at import but not imported, were not rechecked after your edits.`

// Files validated at import but not imported: their stored notices stay as they are.
export const validatedNotImported = (stored: {
  leftOut?: readonly string[]
  notValidated?: readonly string[]
}): string[] => {
  const notValidated = new Set(notValidatedFiles(stored))
  return sortLeftOut((stored.leftOut ?? []).filter((name) => !notValidated.has(name)))
}

// The file sets a stored validation records. `leftOut` (not imported) and `notValidated` (not
// validated) are kept apart; `notValidated` is written whenever either is not empty, so a report
// whose files were all validated is told apart from a report made before the two columns, where
// `leftOut` meant both (notValidatedFiles).
export const fileSetFields = (
  leftOut: readonly string[],
  notValidated: readonly string[],
): { leftOut?: string[]; notValidated?: string[] } => ({
  ...(leftOut.length > 0 ? { leftOut: sortLeftOut(leftOut) } : {}),
  ...(leftOut.length > 0 || notValidated.length > 0
    ? { notValidated: sortLeftOut(notValidated) }
    : {}),
})

// The report's list of the files that were not validated.
export const leftOutNote = (notValidated: readonly string[] | undefined): string | null =>
  notValidated && notValidated.length > 0
    ? `Not validated (left out of the validation): ${sortLeftOut(notValidated).join(", ")}`
    : null

// The Export page's note: the zip does not hold the files that were left out of the import.
export const exportLeftOutNote = (leftOut: readonly string[] | undefined): string | null =>
  leftOut && leftOut.length > 0
    ? `Left out of the import, not in this zip: ${sortLeftOut(leftOut).join(", ")}`
    : null

const fields = (notice: NoticeRow): Record<string, unknown> => {
  try {
    const value: unknown = JSON.parse(notice.notice)
    return typeof value === "object" && value !== null && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : {}
  } catch {
    return {}
  }
}

// Whether the notice is reported only because a left-out file is absent:
//   missing_required_file, missing_recommended_file   naming a left-out file
//   missing_calendar_and_calendar_date_files          when a calendar file was left out
//   foreign_key_violation                             into a left-out file (a trips.service_id key
//                                                     also when a calendar file was left out: the
//                                                     service may be in the file that is absent)
export const isLeftOutNotice = (notice: NoticeRow, leftOut: ReadonlySet<string>): boolean => {
  if (leftOut.size === 0) return false
  switch (notice.code) {
    case "missing_required_file":
    case "missing_recommended_file": {
      const name = notice.filename ?? fields(notice).filename
      return typeof name === "string" && leftOut.has(name)
    }
    case "missing_calendar_and_calendar_date_files":
      return CALENDAR_FILES.some((name) => leftOut.has(name))
    case "foreign_key_violation": {
      const parent = fields(notice).parentFilename
      if (typeof parent !== "string") return false
      return parent.split(" or ").some((name) => leftOut.has(name.trim()))
    }
    default:
      return false
  }
}

// The notices without the ones caused only by the left-out files. A trips.service_id key names
// "calendar.txt or calendar_dates.txt" as its parent: with one of them left out the service may be in
// it, so the key cannot be judged and is not reported. Never changes `notices`.
export const dropLeftOutNotices = (
  notices: readonly NoticeRow[],
  leftOut: readonly string[] | undefined,
): NoticeRow[] => {
  const set = new Set(leftOut ?? [])
  return set.size === 0 ? [...notices] : notices.filter((notice) => !isLeftOutNotice(notice, set))
}
