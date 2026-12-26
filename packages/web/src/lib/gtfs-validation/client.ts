// Validates a GTFS feed in DuckDB-WASM with the gtfs extension's MobilityData rules, without touching
// the app's dataset: the run has its own connection (the validator's working tables are TEMP tables,
// which belong to that connection) and its own registered files under a private prefix, and both are
// removed when it ends, also on error and on cancel. UI-free, so tests drive it with a fake database.
import { isLikelyDuckDBMemoryError } from "@/lib/gtfs-ingestion/memory"
import { ROW_KEY_COLUMNS, noticeFields, noticeFilename, noticeSubjects } from "./entities"
import {
  FIX_KEY_COLUMNS,
  attachFixes,
  editedCells,
  fixesOf,
  linesToRead,
  type AppRow,
  type EditedCells,
  type FileRows,
  type FixRow,
} from "./fixes"
import { linesOf } from "./fileLines"
import { dropLeftOutNotices } from "./leftOut"
import {
  countNotices,
  summarize,
  type Counts,
  type NoticeRow,
  type Severity,
  type SummaryRow,
} from "./report"
import { checkValidationMemory, getValidationMemoryBudgetBytes } from "./memory"

// Whether the browser has the memory to validate a feed is the measured check of memory.ts (every
// validated file's size, not stop_times.txt alone): a feed over it is refused before anything is
// registered, and again if the bytes read are larger than the zip listed.

// The files PRAGMA gtfs_import reads, which are the files the validator checks.
export const VALIDATED_FILES = [
  "stops.txt",
  "pathways.txt",
  "routes.txt",
  "trips.txt",
  "stop_times.txt",
  "shapes.txt",
  "calendar.txt",
  "calendar_dates.txt",
] as const

export const VALIDATION_MIN_EXTENSION_VERSION = "1.1.0"

export interface ValidationQueryResult {
  toArray(): unknown[]
}

export interface ValidationConnection {
  query(sql: string): Promise<ValidationQueryResult>
  close(): Promise<unknown>
}

// The parts of AsyncDuckDB the client uses.
export interface ValidationDatabase {
  connect(): Promise<ValidationConnection>
  registerFileBuffer(name: string, buffer: Uint8Array): Promise<unknown>
  // Registers a Blob that DuckDB reads in slices when a query reads the file, so its bytes are not
  // copied into DuckDB-WASM's memory up front (AsyncDuckDB.registerFileHandle with BROWSER_FILEREADER).
  registerFileBlob?(name: string, blob: Blob): Promise<unknown>
  dropFile(name: string): Promise<unknown>
}

export interface ValidationFeedFile {
  name: string
  // Uncompressed size in bytes.
  sizeBytes: number
}

export interface ValidationFeed {
  // Shown in messages and written as the report's gtfsInput, e.g. the zip's file name.
  label: string
  files: ValidationFeedFile[]
  read(name: string): Promise<ArrayBuffer | Uint8Array>
  // The file as a Blob, used instead of read() when the database can register Blobs.
  blob?(name: string): Promise<Blob>
}

// "statements": gtfs_validate_sql, one query per statement, cancellable between them.
// "pragma": PRAGMA gtfs_validate, one query.
export type ValidationMode = "statements" | "pragma"

export interface ValidationProgress {
  stage: "prepare" | "register" | "validate" | "notices"
  percent: number
  message: string
  mode?: ValidationMode
  section?: string
  file?: string | null
  step?: number
  total?: number
}

export interface ValidationOptions {
  // YYYY-MM-DD; defaults to today in local time.
  date?: string
  // Also return every notice (needed for the downloads). Big feeds have many.
  includeNotices?: boolean
  // With the notices: read the ids of each row-level notice's row (NoticeRow.rowKey) from the
  // validator's loaded rows, so the notice can be tied to its stop, trip, route, ... A failure here
  // only means no row keys; it never fails the validation.
  resolveRowKeys?: boolean
  // Told why row keys could not be read (the app passes logger.warn).
  warn?: (message: string, detail?: string) => void
  signal?: AbortSignal
  onProgress?: (progress: ValidationProgress) => void
  // With the notices: told the finished report before the notices' fixes are read (resolveFixes), so
  // that a worker that fails on the fixes does not cost the report.
  onReport?: (outcome: ValidationOutcome) => void
  // Runs before the extension is looked up, e.g. to load it into the database.
  prepare?: () => Promise<void>
  // Directory the feed's files are registered under; must be new and free of * ? [ characters.
  prefix?: string
  // The validation memory budget (memory.ts; default: getValidationMemoryBudgetBytes()). The
  // measurement harness lifts it.
  memoryBudgetBytes?: number
  // An extra hard limit on stop_times.txt alone (tests); none by default.
  stopTimesLimitBytes?: number
  // Files of the feed the user left out of the import. `feed.files` does not list them (they are
  // not in the feed); the notices that only say they are absent are left out of the outcome, and its
  // summary and counts follow the notices kept (leftOut.ts).
  leftOut?: readonly string[]
}

type OutcomeBase = { label: string; date: string }

export type ValidationOutcome =
  | (OutcomeBase & {
      status: "complete"
      mode: ValidationMode
      summary: SummaryRow[]
      counts: Counts
      notices: NoticeRow[] | null
    })
  | (OutcomeBase & {
      status: "too-large"
      message: string
      fileName: string
      // The memory check (memory.ts): the validated files' estimated memory and the budget.
      estimatedBytes?: number
      budgetBytes?: number
      // The stop_times.txt size guard, and every too-large report stored before the memory check:
      // the file's size and its limit.
      sizeBytes?: number
      limitBytes?: number
    })
  | (OutcomeBase & { status: "unavailable"; message: string; detail?: string })
  | (OutcomeBase & { status: "out-of-memory"; message: string; detail: string })
  | (OutcomeBase & { status: "cancelled"; message: string })
  | (OutcomeBase & { status: "failed"; message: string; detail: string })

const pad = (value: number) => String(value).padStart(2, "0")

export const localDate = (now: Date = new Date()): string =>
  `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`

const sqlText = (value: string) => `'${value.replace(/'/g, "''")}'`

const megabytes = (bytes: number) => `${Number((bytes / 1e6).toFixed(1))} MB`

// The zip argument shown in the gtfs-tools command: the file's own name when it is plain.
const feedArgument = (label: string) => (/^[\w.+-]+\.zip$/i.test(label) ? label : "<feed.zip>")

export const gtfsToolsCommand = (label: string) => `gtfs-tools validate ${feedArgument(label)}`

export const tooLargeMessage = (
  fileName: string,
  sizeBytes: number,
  limitBytes: number,
  label: string,
) =>
  `${fileName} is ${megabytes(sizeBytes)}, over the ${megabytes(limitBytes)} limit for validating in the browser. Validate this feed with gtfs-tools instead: ${gtfsToolsCommand(label)}`

const memoryText = (bytes: number) =>
  bytes >= 1e9 ? `${Number((bytes / 1e9).toFixed(1))} GB` : megabytes(bytes)

// The validation memory check said no (memory.ts).
export const memoryTooLargeMessage = (estimatedBytes: number, budgetBytes: number, label: string) =>
  `Validating these files needs about ${memoryText(estimatedBytes)} of memory, over the ${memoryText(budgetBytes)} the browser has for validation. Validate this feed with gtfs-tools instead: ${gtfsToolsCommand(label)}`

export const outOfMemoryMessage = (label: string) =>
  `The browser ran out of memory while validating ${label}. Validate this feed with gtfs-tools instead: ${gtfsToolsCommand(label)}`

export const UNAVAILABLE_MESSAGE = `Validation needs the gtfs DuckDB extension ${VALIDATION_MIN_EXTENSION_VERSION} or later, and the extension loaded here does not have it.`

let runCounter = 0
const newPrefix = () => `gtfs-validate-${Date.now().toString(36)}-${++runCounter}`

const plain = (row: unknown): Record<string, unknown> => {
  const value = row as { toJSON?: () => unknown }
  return (typeof value?.toJSON === "function" ? value.toJSON() : value) as Record<string, unknown>
}

const rowsOf = (result: ValidationQueryResult) => result.toArray().map(plain)

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

class CancelledError extends Error {
  constructor() {
    super("Validation cancelled")
  }
}

const SEVERITIES = new Set<string>(["ERROR", "WARNING", "INFO"])

export const toSummaryRows = (rows: Record<string, unknown>[]): SummaryRow[] =>
  rows.map((row) => {
    const severity = row.severity
    const code = row.code
    const totalNotices = Number(row.total_notices)
    if (
      typeof severity !== "string" ||
      !SEVERITIES.has(severity) ||
      typeof code !== "string" ||
      !Number.isFinite(totalNotices)
    ) {
      throw new Error(
        "The validator returned a summary row without severity, code and total_notices",
      )
    }
    return { severity: severity as Severity, code, totalNotices }
  })

export const toNoticeRows = (rows: Record<string, unknown>[]): NoticeRow[] =>
  rows.map((row) => {
    const { code, severity, filename } = row
    if (typeof code !== "string" || typeof severity !== "string") {
      throw new Error("The validator returned a notice without code and severity")
    }
    const csvRowNumber =
      row.csv_row_number === null || row.csv_row_number === undefined
        ? null
        : Number(row.csv_row_number)
    return {
      code,
      severity,
      filename: typeof filename === "string" ? filename : null,
      csvRowNumber: csvRowNumber !== null && Number.isFinite(csvRowNumber) ? csvRowNumber : null,
      notice: typeof row.notice === "string" ? row.notice : JSON.stringify(row.notice ?? {}),
    }
  })

// Which validation the loaded extension offers, read from the catalog (no side effects).
export async function detectValidationMode(
  conn: ValidationConnection,
): Promise<ValidationMode | null> {
  const rows = rowsOf(
    await conn.query(
      "SELECT function_name, function_type FROM duckdb_functions() WHERE function_name IN ('gtfs_validate_sql', 'gtfs_validate')",
    ),
  )
  const has = (name: string, types: string[]) =>
    rows.some((row) => row.function_name === name && types.includes(String(row.function_type)))
  if (has("gtfs_validate_sql", ["table", "table_macro"])) return "statements"
  if (has("gtfs_validate", ["pragma"])) return "pragma"
  return null
}

export const JSON_UNAVAILABLE_MESSAGE =
  "Validation needs DuckDB's json extension, and it could not be loaded here."

// The validator stores notices as JSON. DuckDB-WASM ships json as a loadable extension, and the app
// turns extension autoloading off after start, so load it explicitly (once per database).
export async function ensureJsonExtension(conn: ValidationConnection): Promise<void> {
  const loaded = rowsOf(
    await conn.query("SELECT loaded FROM duckdb_extensions() WHERE extension_name = 'json'"),
  )
  if (loaded.some((row) => row.loaded === true)) return
  await conn.query("INSTALL json")
  await conn.query("LOAD json")
}

const NOTICES_SQL =
  "SELECT code, severity, filename, csv_row_number, notice::VARCHAR AS notice FROM gtfs_validation_notices ORDER BY code, filename NULLS FIRST, csv_row_number NULLS FIRST, notice::VARCHAR"

// The most row numbers in one row-key query.
export const ROW_KEY_CHUNK_SIZE = 2000

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`

// The table the validator loads a file's rows into on the validation connection.
export const rowTableName = (filename: string) => `gtfs_v_${filename.replace(/\.txt$/, "")}`

const idValue = (value: unknown): string | null => {
  if (value === null || value === undefined) return null
  const text = typeof value === "bigint" ? value.toString() : String(value)
  return text === "" ? null : text
}

// Which notices need a row key: row-level ones about no entity of their own.
const needsRowKey = (notice: NoticeRow): boolean => {
  const filename = noticeFilename(notice)
  return (
    filename !== null &&
    notice.csvRowNumber !== null &&
    Number.isInteger(notice.csvRowNumber) &&
    filename in ROW_KEY_COLUMNS &&
    noticeSubjects(notice).length === 0
  )
}

// Phase 1 of the row keys: the validator's TEMP tables gtfs_v_<table> hold each loaded file's rows
// with a csv_row_number column, but not the rows it dropped for an error in the core parse
// (invalid_url, invalid_integer, ...). Returns the keys found; throws on any query error.
async function rowKeysFromTables(
  conn: ValidationConnection,
  byFile: Map<string, NoticeRow[]>,
  signal?: AbortSignal,
): Promise<Array<[NoticeRow, Record<string, string>]>> {
  const tables = [...byFile.keys()].map(rowTableName)
  const present = new Map<string, Set<string>>()
  for (const row of rowsOf(
    await conn.query(
      `SELECT table_name, column_name FROM duckdb_columns() WHERE table_name IN (${tables.map(sqlText).join(", ")})`,
    ),
  )) {
    const table = String(row.table_name)
    const set = present.get(table) ?? new Set<string>()
    set.add(String(row.column_name))
    present.set(table, set)
  }

  const found: Array<[NoticeRow, Record<string, string>]> = []
  for (const [filename, list] of byFile) {
    const table = rowTableName(filename)
    const columns = present.get(table)
    if (!columns || !columns.has("csv_row_number")) continue
    const keyColumns = ROW_KEY_COLUMNS[filename].filter((column) => columns.has(column))
    if (keyColumns.length === 0) continue
    const numbers = [...new Set(list.map((notice) => notice.csvRowNumber as number))].sort(
      (a, b) => a - b,
    )
    const keys = new Map<number, Record<string, string>>()
    for (let at = 0; at < numbers.length; at += ROW_KEY_CHUNK_SIZE) {
      if (signal?.aborted) throw new CancelledError()
      const chunk = numbers.slice(at, at + ROW_KEY_CHUNK_SIZE)
      const rows = rowsOf(
        await conn.query(
          `SELECT csv_row_number, ${keyColumns.map((column) => `${quoteIdent(column)}::VARCHAR AS ${quoteIdent(column)}`).join(", ")} FROM ${table} WHERE csv_row_number IN (${chunk.join(", ")})`,
        ),
      )
      for (const row of rows) {
        const key: Record<string, string> = {}
        for (const column of keyColumns) {
          const value = idValue(row[column])
          if (value !== null) key[column] = value
        }
        keys.set(Number(row.csv_row_number), key)
      }
    }
    for (const notice of list) {
      const key = keys.get(notice.csvRowNumber as number)
      if (key && Object.keys(key).length > 0) found.push([notice, key])
    }
  }
  return found
}

// An empty value in the raw file; a short row's missing values stay null.
const RAW_NULL = "__gtfs_viz_null__"
const rawText = (value: unknown): string | null =>
  value === null || value === undefined ? null : String(value)

// Whether the raw row agrees with the notice, so that it is the row the notice is about. A notice
// that names a field and its value needs that value in that column; missing_required_field needs
// the column empty; invalid_row_length needs the row's field count. Anything else cannot be told.
export const rawRowAgrees = (notice: NoticeRow, row: Record<string, unknown>): boolean => {
  const fields = noticeFields(notice)
  const name = typeof fields.fieldName === "string" ? fields.fieldName : null
  if (notice.code === "invalid_row_length") {
    const length = Number(fields.rowLength)
    if (!Number.isInteger(length)) return false
    // Only a row shorter than the header can be counted: its missing values are null.
    const values = Object.values(row)
    let count = values.length
    while (count > 0 && values[count - 1] === null) count--
    return count < values.length && count === length
  }
  if (name === null || !(name in row)) return false
  const value = rawText(row[name])
  if (value === null) return false
  if (notice.code === "missing_required_field") return value === ""
  if (!("fieldValue" in fields) || fields.fieldValue === null || fields.fieldValue === undefined) {
    return false
  }
  // The validator trims a value before it reads it, and names the trimmed one.
  return value.trim() === String(fields.fieldValue).trim()
}

// Phase 2: the rows phase 1 could not find are read from the feed's raw file with read_csv. The
// validator numbers a row by the line it ends on, so csv_row_number N is the row after N - 2 rows and
// line breaks in values (the header is line 1). read_csv skips blank lines, so after one it is a later
// row. A row is taken only when it agrees with its notice (rawRowAgrees), but a later one with the same
// value does too: attachFixes compares the row of a fix with its line.
async function rowKeysFromRawFile(
  conn: ValidationConnection,
  path: string,
  filename: string,
  list: NoticeRow[],
  signal?: AbortSignal,
): Promise<Array<[NoticeRow, Record<string, string>]>> {
  const numbers = [...new Set(list.map((notice) => notice.csvRowNumber as number))].sort(
    (a, b) => a - b,
  )
  const rows = new Map<number, Record<string, unknown>>()
  for (let at = 0; at < numbers.length; at += ROW_KEY_CHUNK_SIZE) {
    if (signal?.aborted) throw new CancelledError()
    const wanted = numbers.slice(at, at + ROW_KEY_CHUNK_SIZE).map((number) => number - 1)
    const result = rowsOf(
      await conn.query(
        `SELECT n::VARCHAR AS n, to_json(t)::VARCHAR AS row FROM (SELECT row_number() OVER () + sum(gtfs_viz_breaks) OVER (ROWS UNBOUNDED PRECEDING) AS n, * EXCLUDE (gtfs_viz_breaks) FROM (SELECT len(string_split(concat_ws('', *COLUMNS(*)), chr(10))) - 1 AS gtfs_viz_breaks, * FROM read_csv(${sqlText(path)}, header = true, all_varchar = true, delim = ',', quote = '"', escape = '"', null_padding = true, strict_mode = false, parallel = false, nullstr = '${RAW_NULL}'))) t WHERE n IN (${wanted.join(", ")})`,
      ),
    )
    for (const row of result) {
      const record = JSON.parse(String(row.row)) as Record<string, unknown>
      delete record.n
      rows.set(Number(row.n) + 1, record)
    }
  }
  const found: Array<[NoticeRow, Record<string, string>]> = []
  for (const notice of list) {
    const row = rows.get(notice.csvRowNumber as number)
    if (!row || !rawRowAgrees(notice, row)) continue
    const key: Record<string, string> = {}
    for (const column of ROW_KEY_COLUMNS[filename]) {
      const value = idValue(row[column])
      if (value !== null) key[column] = value
    }
    if (Object.keys(key).length > 0) found.push([notice, key])
  }
  return found
}

// Sets `rowKey` on row-level notices, on the validation connection (before it closes): from the
// validator's TEMP tables first, then, for the notices still without one, from the feed's raw rows
// (`rawPath` registers a file for read_csv and returns its path, or null). Phase 1 sets keys only
// when all its queries succeed; phase 2 works per file. Any error leaves those notices without a
// key, is reported through `warn`, and never changes the outcome.
export async function resolveRowKeys(
  conn: ValidationConnection,
  notices: NoticeRow[],
  options: Pick<ValidationOptions, "signal" | "onProgress" | "warn"> & {
    rawPath?: (filename: string) => Promise<string | null>
  } = {},
  mode?: ValidationMode,
): Promise<void> {
  const wanted = notices.filter(needsRowKey)
  if (wanted.length === 0) return
  const warn = (error: unknown) =>
    options.warn?.("Could not read the rows of the validation notices:", errorText(error))
  options.onProgress?.({
    stage: "notices",
    percent: 97,
    message: `Reading the rows of ${wanted.length.toLocaleString("en-US")} notices`,
    mode,
  })
  const group = (list: NoticeRow[]) => {
    const byFile = new Map<string, NoticeRow[]>()
    for (const notice of list) {
      const filename = noticeFilename(notice)!
      const entry = byFile.get(filename)
      if (entry) entry.push(notice)
      else byFile.set(filename, [notice])
    }
    return byFile
  }
  try {
    for (const [notice, key] of await rowKeysFromTables(conn, group(wanted), options.signal)) {
      notice.rowKey = key
    }
  } catch (error) {
    if (error instanceof CancelledError) throw error
    warn(error)
  }
  if (!options.rawPath) return
  const open = group(wanted.filter((notice) => !notice.rowKey))
  for (const [filename, list] of open) {
    if (options.signal?.aborted) throw new CancelledError()
    try {
      const path = await options.rawPath(filename)
      if (!path) continue
      options.onProgress?.({
        stage: "notices",
        percent: 97,
        message: `Reading the rows of ${filename}`,
        mode,
      })
      for (const [notice, key] of await rowKeysFromRawFile(
        conn,
        path,
        filename,
        list,
        options.signal,
      )) {
        notice.rowKey = key
      }
    } catch (error) {
      if (error instanceof CancelledError) throw error
      warn(error)
    }
  }
}

// The rows of a file that the app finds by `ids` (keyText of fixes.ts), with the values of their `fields`.
// The app's rows are the ones PRAGMA gtfs_import reads, so the file is read with its options, and with all of
// its columns: a character that is not UTF-8, in any of them, loses its row, and a quote in the wrong place
// ("12" B) loses the rows after it in a long file. The validator's rows do not tell: it reads some of those,
// it drops others that it cannot read, and it trims the ids. The app does not, so a row " S1 " is never found,
// nor is an S1 beside it.
async function rowsByIds(
  conn: ValidationConnection,
  path: string,
  filename: string,
  { ids, fields }: EditedCells,
): Promise<FileRows["rows"]> {
  const keys = FIX_KEY_COLUMNS[filename]
  const id = (textOf: (column: string) => string) =>
    `concat_ws(',', ${keys
      .map((column) =>
        column === "stop_sequence" ? `coalesce(try_cast(${column} AS INTEGER), 0)` : textOf(column),
      )
      .join(", ")})`
  const trimmed = (column: string) =>
    `regexp_replace(${column}, '^[\\x00-\\x20]+|[\\x00-\\x20]+$', '', 'g')`
  const read = (option = "") =>
    conn.query(
      `SELECT gtfs_viz_id, any_value(COLUMNS('(?i)^(${[...keys, ...fields].join("|")})$')), any_value(to_json(list_value(*COLUMNS(* EXCLUDE (gtfs_viz_raw_id, gtfs_viz_id)))))::VARCHAR AS gtfs_viz_cells FROM (SELECT ${id((column) => column)} AS gtfs_viz_raw_id, ${id(trimmed)} AS gtfs_viz_id, * FROM read_csv_auto(${sqlText(path)}, all_varchar = true, null_padding = true, quote = '"', ignore_errors = true${option})) WHERE gtfs_viz_id IN (SELECT unnest(from_json(${sqlText(JSON.stringify([...ids]))}, '["VARCHAR"]'))) GROUP BY gtfs_viz_id HAVING count(*) = 1 AND min(gtfs_viz_raw_id) = gtfs_viz_id`,
    )
  // Its parallel read fails on some line breaks in a value. A feed with one cannot be imported, but the app's
  // export, which a recheck validates, has its own order of columns.
  const rows = rowsOf(
    await read().catch((error) => {
      if (!/parallel/.test(errorText(error))) throw error
      return read(", parallel = false")
    }),
  )
  const lowerCase = (row: Record<string, unknown>) =>
    Object.fromEntries(Object.entries(row).map(([column, value]) => [column.toLowerCase(), value]))
  return new Map(
    rows.map(({ gtfs_viz_id, gtfs_viz_cells, ...values }): [string, AppRow] => [
      String(gtfs_viz_id),
      { cells: JSON.parse(String(gtfs_viz_cells)), values: lowerCase(values) },
    ]),
  )
}

// Reads the notices' fixes (gtfs_validation_fixes, gtfs 1.2.0 on) and sets them on the notices, on
// the validation connection before it closes. The files the app does not edit are left out, which
// also skips the work of their fixes (shapes.txt needs the most). An older extension has no fixes;
// any error leaves the notices without them (the notices of one file, when only its rows cannot be
// read), is reported through `warn`, and never changes the outcome.
export async function resolveFixes(
  conn: ValidationConnection,
  notices: NoticeRow[],
  options: Pick<ValidationOptions, "signal" | "onProgress" | "warn"> & {
    rawPath: (filename: string) => Promise<string | null>
    rawFile: (filename: string) => Promise<Blob | null>
  },
  mode?: ValidationMode,
): Promise<void> {
  if (notices.length === 0) return
  const warn = (error: unknown) =>
    options.warn?.("Could not read the fixes of the validation notices:", errorText(error))
  try {
    const found = rowsOf(
      await conn.query(
        "SELECT 1 AS found FROM duckdb_functions() WHERE function_name = 'gtfs_validation_fixes' LIMIT 1",
      ),
    )
    if (found.length === 0) return
    options.onProgress?.({
      stage: "notices",
      percent: 98,
      message: "Looking for notices that can be fixed",
      mode,
    })
    const files = Object.keys(FIX_KEY_COLUMNS)
    await conn.query(
      `CREATE OR REPLACE TEMP TABLE gtfs_viz_fixes AS SELECT step, code, notice::VARCHAR AS notice, filename, csv_row_number, field, old_value, new_value, description FROM gtfs_validation_fixes() WHERE filename IN (${files.map(sqlText).join(", ")})`,
    )
    const rows: FixRow[] = []
    for (const filename of files) {
      if (options.signal?.aborted) throw new CancelledError()
      const columns = FIX_KEY_COLUMNS[filename]
      const key = columns.map((column) => `t.${quoteIdent(column)}::VARCHAR AS key_${column}`)
      for (const row of rowsOf(
        await conn.query(
          `SELECT f.*, ${key.join(", ")} FROM gtfs_viz_fixes f LEFT JOIN ${rowTableName(filename)} t ON t.csv_row_number = f.csv_row_number WHERE f.filename = ${sqlText(filename)} ORDER BY f.step, f.csv_row_number, f.field`,
        ),
      )) {
        const values = columns.map((column) => [column, idValue(row[`key_${column}`])] as const)
        const known = values.every(([, value]) => value !== null)
        rows.push({
          ...(row as Omit<FixRow, "key">),
          key: known ? (Object.fromEntries(values) as Record<string, string>) : null,
        })
      }
    }
    const fixes = fixesOf(notices, rows)
    const edited = new Map<string, FileRows>()
    for (const [filename, cells] of editedCells(fixes)) {
      if (options.signal?.aborted) throw new CancelledError()
      try {
        const path = await options.rawPath(filename)
        const file = await options.rawFile(filename)
        if (!path || !file) continue
        const rows = await rowsByIds(conn, path, filename, cells)
        const lines = await linesOf(file, linesToRead(fixes, filename, rows))
        edited.set(filename, { rows, lines })
      } catch (error) {
        warn(error)
      }
    }
    attachFixes(fixes, edited)
  } catch (error) {
    if (error instanceof CancelledError) throw error
    warn(error)
  }
}

const statementMessage = (section: string, file: string | null) => {
  if (section === "load" && file) return `Reading ${file}`
  if (section === "missing" && file) return `Noting that ${file} is not in the feed`
  if (section === "finish") return "Running the validation rules"
  return "Preparing the validator"
}

export async function validateGTFSFeed(
  db: ValidationDatabase,
  feed: ValidationFeed,
  options: ValidationOptions = {},
): Promise<ValidationOutcome> {
  const label = feed.label
  const date = options.date ?? localDate()
  const base = { label, date }
  const { signal, onProgress } = options
  const limitBytes = options.stopTimesLimitBytes ?? Number.POSITIVE_INFINITY
  const budgetBytes = options.memoryBudgetBytes ?? getValidationMemoryBudgetBytes()
  // The memory check on the validated files' sizes: the zip's listed sizes, then the bytes read.
  const sizes = new Map(
    feed.files
      .filter((file) => (VALIDATED_FILES as readonly string[]).includes(file.name))
      .map((file) => [file.name, file.sizeBytes]),
  )
  const overMemory = (): ValidationOutcome | null => {
    const check = checkValidationMemory(
      [...sizes].map(([name, sizeBytes]) => ({ name, sizeBytes })),
      budgetBytes,
    )
    if (check.fits) return null
    const largest = [...sizes].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "stop_times.txt"
    return {
      ...base,
      status: "too-large",
      message: memoryTooLargeMessage(check.estimatedBytes, budgetBytes, label),
      fileName: sizes.has("stop_times.txt") ? "stop_times.txt" : largest,
      estimatedBytes: check.estimatedBytes,
      budgetBytes,
    }
  }

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ...base, status: "failed", message: `Not a YYYY-MM-DD date: ${date}`, detail: date }
  }

  // The size guards run before anything is registered or loaded.
  const tooMuch = overMemory()
  if (tooMuch) return tooMuch
  const stopTimes = feed.files.find((file) => file.name === "stop_times.txt")
  if (stopTimes && stopTimes.sizeBytes > limitBytes) {
    return {
      ...base,
      status: "too-large",
      message: tooLargeMessage(stopTimes.name, stopTimes.sizeBytes, limitBytes, label),
      fileName: stopTimes.name,
      sizeBytes: stopTimes.sizeBytes,
      limitBytes,
    }
  }

  const prefix = options.prefix ?? newPrefix()
  if (!prefix || /[*?[\]'\\]/.test(prefix)) {
    return { ...base, status: "failed", message: "Invalid file prefix", detail: prefix }
  }
  const files = VALIDATED_FILES.filter((name) => feed.files.some((file) => file.name === name))
  const registered: string[] = []
  let conn: ValidationConnection | null = null
  const checkCancelled = () => {
    if (signal?.aborted) throw new CancelledError()
  }

  try {
    checkCancelled()
    onProgress?.({ stage: "prepare", percent: 0, message: "Loading the validator" })
    if (options.prepare) {
      try {
        await options.prepare()
      } catch (error) {
        checkCancelled()
        return {
          ...base,
          status: "unavailable",
          message: `Could not load the gtfs DuckDB extension, so the feed was not validated.`,
          detail: errorText(error),
        }
      }
    }
    checkCancelled()
    conn = await db.connect()
    const mode = await detectValidationMode(conn)
    if (!mode) return { ...base, status: "unavailable", message: UNAVAILABLE_MESSAGE }
    try {
      await ensureJsonExtension(conn)
    } catch (error) {
      checkCancelled()
      return {
        ...base,
        status: "unavailable",
        message: JSON_UNAVAILABLE_MESSAGE,
        detail: errorText(error),
      }
    }

    const useBlobs = Boolean(feed.blob && db.registerFileBlob)
    for (const [index, name] of files.entries()) {
      checkCancelled()
      onProgress?.({
        stage: "register",
        percent: (index / Math.max(1, files.length)) * 10,
        message: `Loading ${name}`,
        mode,
        file: name,
      })
      const data = useBlobs ? await feed.blob!(name) : await feed.read(name)
      checkCancelled()
      const sizeBytes = data instanceof Blob ? data.size : data.byteLength
      // A zip's directory can understate a file's size, so the bytes read are checked too.
      if (name === "stop_times.txt" && sizeBytes > limitBytes) {
        return {
          ...base,
          status: "too-large",
          message: tooLargeMessage(name, sizeBytes, limitBytes, label),
          fileName: name,
          sizeBytes,
          limitBytes,
        }
      }
      sizes.set(name, Math.max(sizes.get(name) ?? 0, sizeBytes))
      const readTooMuch = overMemory()
      if (readTooMuch) return readTooMuch
      const path = `${prefix}/${name}`
      registered.push(path)
      if (data instanceof Blob) await db.registerFileBlob!(path, data)
      else
        await db.registerFileBuffer(path, data instanceof Uint8Array ? data : new Uint8Array(data))
    }
    checkCancelled()

    // A registered file can go once its own load section has run: that section reads it whole
    // (read_blob), and no later statement reads a file. Dropping it then frees its bytes before the
    // rules, which need the most memory.
    const dropRegistered = async (path: string) => {
      const at = registered.indexOf(path)
      if (at < 0) return
      registered.splice(at, 1)
      try {
        await db.dropFile(path)
      } catch {}
    }

    let summaryRows: Record<string, unknown>[]
    if (mode === "statements") {
      const statements = rowsOf(
        await conn.query(
          `SELECT step, section, file, sql FROM gtfs_validate_sql(${sqlText(prefix)}, ${sqlText(date)}) ORDER BY step`,
        ),
      )
      if (statements.length === 0) throw new Error("gtfs_validate_sql returned no statements")
      const lastLoadStep = new Map<string, number>()
      statements.forEach((statement, index) => {
        if (statement.section === "load" && typeof statement.file === "string") {
          lastLoadStep.set(statement.file, index)
        }
      })
      let last: ValidationQueryResult | null = null
      for (const [index, statement] of statements.entries()) {
        checkCancelled()
        const section = String(statement.section ?? "")
        const file = typeof statement.file === "string" ? statement.file : null
        onProgress?.({
          stage: "validate",
          percent: 10 + (index / statements.length) * 85,
          message: `${statementMessage(section, file)} (step ${index + 1} of ${statements.length})`,
          mode,
          section,
          file,
          step: index + 1,
          total: statements.length,
        })
        last = await conn.query(String(statement.sql))
        if (file !== null && lastLoadStep.get(file) === index) {
          await dropRegistered(`${prefix}/${file}`)
        }
      }
      summaryRows = last ? rowsOf(last) : []
    } else {
      onProgress?.({
        stage: "validate",
        percent: 10,
        message: "Running the validation rules",
        mode,
      })
      summaryRows = rowsOf(
        await conn.query(`PRAGMA gtfs_validate(${sqlText(prefix)}, ${sqlText(date)})`),
      )
    }
    checkCancelled()
    const summary = toSummaryRows(summaryRows)

    let notices: NoticeRow[] | null = null
    let reported = summary
    const leftOut = options.leftOut ?? []
    if (options.includeNotices || leftOut.length > 0) {
      onProgress?.({ stage: "notices", percent: 95, message: "Reading the notices", mode })
      notices = toNoticeRows(rowsOf(await conn.query(NOTICES_SQL)))
      checkCancelled()
      if (leftOut.length > 0) {
        const kept = dropLeftOutNotices(notices, leftOut)
        if (kept.length !== notices.length) {
          notices = kept
          reported = summarize(kept)
        }
      }
    }
    const rawFiles = new Map<string, Blob>()
    const rawFile = async (filename: string) => {
      if (!files.includes(filename)) return null
      let file = rawFiles.get(filename)
      if (!file) {
        file = useBlobs
          ? await feed.blob!(filename)
          : new Blob([(await feed.read(filename)) as BlobPart])
        rawFiles.set(filename, file)
      }
      return file
    }
    // The same file registered again for read_csv (the load sections dropped them to free memory); it is
    // dropped with the others when the run ends.
    const rawPath = async (filename: string) => {
      const file = await rawFile(filename)
      if (!file) return null
      const path = `${prefix}/${filename}`
      if (!registered.includes(path)) {
        registered.push(path)
        if (useBlobs) await db.registerFileBlob!(path, file)
        else await db.registerFileBuffer(path, new Uint8Array(await file.arrayBuffer()))
      }
      return path
    }
    const reading = { signal, onProgress, warn: options.warn, rawPath, rawFile }
    // The validator's row tables live on this connection until it closes (finally below).
    if (options.includeNotices && notices && options.resolveRowKeys) {
      await resolveRowKeys(conn, notices, reading, mode)
      checkCancelled()
    }

    const outcome: ValidationOutcome = {
      ...base,
      status: "complete",
      mode,
      summary: reported,
      counts: countNotices(reported),
      notices: options.includeNotices ? notices : null,
    }
    if (options.includeNotices && notices) {
      options.onReport?.(outcome)
      await resolveFixes(conn, notices, reading, mode)
      checkCancelled()
    }
    return outcome
  } catch (error) {
    if (error instanceof CancelledError || signal?.aborted) {
      return { ...base, status: "cancelled", message: "Validation cancelled." }
    }
    if (isLikelyDuckDBMemoryError(error)) {
      return {
        ...base,
        status: "out-of-memory",
        message: outOfMemoryMessage(label),
        detail: errorText(error),
      }
    }
    // The report's title says "Validation failed"; the message is DuckDB's error.
    return {
      ...base,
      status: "failed",
      message: errorText(error),
      detail: errorText(error),
    }
  } finally {
    // Closing the connection drops its TEMP tables; then the files go. Errors here are ignored: on a
    // terminated database there is nothing left to free.
    if (conn) {
      try {
        await conn.close()
      } catch {}
    }
    for (const path of registered) {
      try {
        await db.dropFile(path)
      } catch {}
    }
  }
}
