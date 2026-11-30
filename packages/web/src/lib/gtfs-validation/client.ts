// Validates a GTFS feed in DuckDB-WASM with the gtfs extension's MobilityData rules, without touching
// the app's dataset: the run has its own connection (the validator's working tables are TEMP tables,
// which belong to that connection) and its own registered files under a private prefix, and both are
// removed when it ends, also on error and on cancel. UI-free, so tests drive it with a fake database.
import { isLikelyDuckDBMemoryError } from "@/lib/gtfs-ingestion/memory"
import { countNotices, type Counts, type NoticeRow, type Severity, type SummaryRow } from "./report"

// The largest stop_times.txt (uncompressed) validated in the browser. DuckDB-WASM cannot spill to disk,
// and with the app's memory limit a 155 MB file ran out of memory (in the travel speed rule), while
// 37, 55, 78 and 110 MB files validated in Chromium. The limit leaves room below that for the app's
// own tables, which share the memory.
export const VALIDATION_STOP_TIMES_LIMIT_BYTES = 75 * 1000 * 1000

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
  signal?: AbortSignal
  onProgress?: (progress: ValidationProgress) => void
  // Runs before the extension is looked up, e.g. to load it into the database.
  prepare?: () => Promise<void>
  // Directory the feed's files are registered under; must be new and free of * ? [ characters.
  prefix?: string
  stopTimesLimitBytes?: number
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
      sizeBytes: number
      limitBytes: number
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
  const limitBytes = options.stopTimesLimitBytes ?? VALIDATION_STOP_TIMES_LIMIT_BYTES

  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) {
    return { ...base, status: "failed", message: `Not a YYYY-MM-DD date: ${date}`, detail: date }
  }

  // The size guard runs before anything is registered or loaded.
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

    for (const [index, name] of files.entries()) {
      checkCancelled()
      onProgress?.({
        stage: "register",
        percent: (index / Math.max(1, files.length)) * 10,
        message: `Loading ${name}`,
        mode,
        file: name,
      })
      const bytes = await feed.read(name)
      checkCancelled()
      // A zip's directory can understate a file's size, so the bytes read are checked too.
      if (name === "stop_times.txt" && bytes.byteLength > limitBytes) {
        return {
          ...base,
          status: "too-large",
          message: tooLargeMessage(name, bytes.byteLength, limitBytes, label),
          fileName: name,
          sizeBytes: bytes.byteLength,
          limitBytes,
        }
      }
      const path = `${prefix}/${name}`
      registered.push(path)
      await db.registerFileBuffer(path, bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes))
    }
    checkCancelled()

    let summaryRows: Record<string, unknown>[]
    if (mode === "statements") {
      const statements = rowsOf(
        await conn.query(
          `SELECT step, section, file, sql FROM gtfs_validate_sql(${sqlText(prefix)}, ${sqlText(date)}) ORDER BY step`,
        ),
      )
      if (statements.length === 0) throw new Error("gtfs_validate_sql returned no statements")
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
    if (options.includeNotices) {
      onProgress?.({ stage: "notices", percent: 95, message: "Reading the notices", mode })
      notices = toNoticeRows(rowsOf(await conn.query(NOTICES_SQL)))
      checkCancelled()
    }

    return { ...base, status: "complete", mode, summary, counts: countNotices(summary), notices }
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
