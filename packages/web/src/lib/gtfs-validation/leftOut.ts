// A limited browser import validates only the files the user chose to import. A file left out is
// treated as not in the feed, so the notices whose ONLY cause is that the file is absent are not
// reported: the validator would say them about files that are never imported. The list was found by
// running the gtfs extension on feeds missing each file and each combination of files (the importer
// only offers selections that keep each file's dependencies), and is pinned by
// tests/validation-selection.test.mjs. Notices about the files that are validated stay.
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

export const leftOutNote = (leftOut: readonly string[] | undefined): string | null =>
  leftOut && leftOut.length > 0
    ? `Not validated (left out of the import): ${sortLeftOut(leftOut).join(", ")}`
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
