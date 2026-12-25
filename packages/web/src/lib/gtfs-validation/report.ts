// Reports for a validation run, in the shapes gtfs-tools writes (`gtfs-tools validate --format json`
// and `--format csv`), so a report from the browser and one from gtfs-tools read the same.
import type { NoticeFix } from "./fixes"

export type Severity = "ERROR" | "WARNING" | "INFO"

// One row of the validation summary: a code and how many notices it has.
export type SummaryRow = { severity: Severity; code: string; totalNotices: number }

// One row of gtfs_validation_notices; `notice` is the MobilityData notice object as JSON text.
export type NoticeRow = {
  code: string
  severity: string
  filename: string | null
  csvRowNumber: number | null
  notice: string
  // The ids of the notice's row (entities.ts ROW_KEY_COLUMNS), read by the validation client for
  // row-level notices, whose fields name only the file and row number. Not part of the downloads.
  rowKey?: Record<string, string>
  // "edit": found when an edit was saved, by rechecking the edited rows; row numbers in the notice
  // refer to the rechecked rows, not the imported file. Not part of the downloads.
  origin?: "edit"
  // The edits that fix the notice, when the app can make them (fixes.ts). Not part of the downloads.
  fix?: NoticeFix
}

export type Counts = { errors: number; warnings: number; infos: number }

export const VALIDATOR_NAME = "gtfs DuckDB extension"

export const countNotices = (summary: SummaryRow[]): Counts => {
  const total = (severity: Severity) =>
    summary
      .filter((row) => row.severity === severity)
      .reduce((sum, row) => sum + row.totalNotices, 0)
  return { errors: total("ERROR"), warnings: total("WARNING"), infos: total("INFO") }
}

const SEVERITY_RANK: Record<string, number> = { ERROR: 0, WARNING: 1, INFO: 2 }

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

const compareNullsFirst = <T>(a: T | null, b: T | null, compare: (x: T, y: T) => number) =>
  a === null ? (b === null ? 0 : -1) : b === null ? 1 : compare(a, b)

const compareText = (x: string, y: string) => (x < y ? -1 : x > y ? 1 : 0)

// Notices in report order: by the summary's code order, then filename, then csv row number (missing
// values first), then the notice's JSON text, so the order never depends on DuckDB's.
export const orderedNotices = (summary: SummaryRow[], notices: NoticeRow[]): NoticeRow[] => {
  const rank = new Map(summary.map((row, index) => [row.code, index]))
  const codeRank = (code: string) => rank.get(code) ?? summary.length
  return [...notices].sort(
    (a, b) =>
      codeRank(a.code) - codeRank(b.code) ||
      compareText(a.code, b.code) ||
      compareNullsFirst(a.filename, b.filename, compareText) ||
      compareNullsFirst(a.csvRowNumber, b.csvRowNumber, (x, y) => x - y) ||
      compareText(a.notice, b.notice),
  )
}

const parseNotice = (notice: NoticeRow): unknown => {
  try {
    return JSON.parse(notice.notice)
  } catch {
    throw new Error(`The validator returned a ${notice.code} notice that is not JSON`)
  }
}

export type ValidationReport = {
  summary: {
    validator: string
    dateForValidation: string
    gtfsInput: string
    counts: Counts
  }
  notices: { code: string; severity: Severity; totalNotices: number; sampleNotices: unknown[] }[]
}

// The MobilityData report.json shape: a summary, then one entry per code in the summary's order,
// with every notice of that code (not capped) as its sampleNotices.
export const buildReport = (
  summary: SummaryRow[],
  notices: NoticeRow[],
  gtfsInput: string,
  date: string,
): ValidationReport => {
  const byCode = new Map<string, unknown[]>()
  for (const notice of orderedNotices(summary, notices)) {
    const list = byCode.get(notice.code) ?? []
    list.push(parseNotice(notice))
    byCode.set(notice.code, list)
  }
  return {
    summary: {
      validator: VALIDATOR_NAME,
      dateForValidation: date,
      gtfsInput,
      counts: countNotices(summary),
    },
    notices: summary.map((row) => ({
      code: row.code,
      severity: row.severity,
      totalNotices: row.totalNotices,
      sampleNotices: byCode.get(row.code) ?? [],
    })),
  }
}

// The report as gtfs-tools prints it: two-space indent and a final newline.
export const renderReportJson = (report: ValidationReport): string =>
  `${JSON.stringify(report, null, 2)}\n`

// RFC 4180: a field holding a comma, a double quote, CR or LF is quoted, with quotes doubled.
const csvField = (value: string | number | null) => {
  const text = value === null ? "" : String(value)
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text
}

export const CSV_HEADER = "code,severity,filename,csv_row_number,notice"

// One line per notice, CRLF line ends (RFC 4180), in report order.
export const renderNoticesCsv = (summary: SummaryRow[], notices: NoticeRow[]): string =>
  [
    CSV_HEADER,
    ...orderedNotices(summary, notices).map((notice) =>
      [notice.code, notice.severity, notice.filename, notice.csvRowNumber, notice.notice]
        .map(csvField)
        .join(","),
    ),
  ]
    .map((line) => `${line}\r\n`)
    .join("")
