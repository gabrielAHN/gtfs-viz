// The browser's validation runner: reads the zip (unless the importer already did), opens a
// DuckDB-WASM database of its own (openValidationDuckDB), loads the gtfs extension there, validates,
// and terminates the database. The app's database and its dataset are never touched, and all the
// memory the run used is given back when it ends.
import { DuckDBDataProtocol } from "@duckdb/duckdb-wasm"
import { openValidationDuckDB, type ValidationDuckDB } from "@/context/duckdbConfig"
import { downloaded } from "@/lib/extensions"
import { logger } from "@/lib/logger"
import {
  readGTFSZipBlob,
  readGTFSZipFile,
  validateGTFSZip,
  type ValidationResult,
} from "@/lib/gtfs-ingestion/client"
import { localDate, outOfMemoryMessage, validateGTFSFeed, type ValidationOutcome } from "./client"
import { zipCheckErrorMessage } from "./importFlow"

export type BrowserValidationProgress = { percent: number; message: string }

export type BrowserValidationOptions = {
  file: File
  // The zip check the importer already made, so the zip is not read twice.
  zipCheck?: ValidationResult
  signal: AbortSignal
  onProgress: (progress: BrowserValidationProgress) => void
  // Also read the row keys of row-level notices (client.ts resolveRowKeys).
  resolveRowKeys?: boolean
  // Files the user left out of the import: not read, not in the feed, and the notices that only
  // say they are absent are not reported (leftOut.ts).
  leftOut?: readonly string[]
}

const cancelled = (label: string): ValidationOutcome => ({
  label,
  date: localDate(),
  status: "cancelled",
  message: "Validation cancelled.",
})

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// Resolves once the validation database is gone (terminated), also after Cancel or Skip: the outcome
// is returned only after the instance and its memory are released.
export async function validateInBrowser({
  file,
  zipCheck: given,
  signal,
  onProgress,
  resolveRowKeys,
  leftOut = [],
}: BrowserValidationOptions): Promise<ValidationOutcome> {
  const label = file.name
  if (signal.aborted) return cancelled(label)
  let zipCheck = given
  if (!zipCheck) {
    onProgress({ percent: 0, message: "Reading the zip" })
    zipCheck = await validateGTFSZip(file)
  }
  if (!zipCheck.zip && !zipCheck.zipSource) {
    const message = zipCheckErrorMessage(zipCheck)
    return { label, date: localDate(), status: "failed", message, detail: message }
  }
  if (signal.aborted) return cancelled(label)
  const check = zipCheck

  // A worker that fails (WebAssembly out of memory aborts it) never answers the query it was
  // running, so the run also ends when its database reports that: with the report, when only the
  // notices' fixes were still missing.
  let report: ValidationOutcome | null = null
  let workerFailed = (_error: unknown) => {}
  const failed = new Promise<ValidationOutcome>((resolve) => {
    workerFailed = (error) =>
      resolve(
        report ?? {
          label,
          date: localDate(),
          status: "out-of-memory",
          message: outOfMemoryMessage(label),
          detail: errorText(error),
        },
      )
  })

  // Opened on first use, after the size guard, so a feed too large to validate costs nothing.
  let opening: Promise<ValidationDuckDB> | null = null
  const open = () =>
    (opening ??= openValidationDuckDB().then((scratch) => {
      scratch.failed.catch(workerFailed)
      return scratch
    }))
  const dispose = async () => {
    const scratch = await opening?.catch(() => null)
    await scratch?.dispose()
  }

  // A terminated database never answers the query it was running, so Cancel stops waiting for the
  // run and terminates its database rather than waiting for the current statement to end.
  let stop = () => {}
  const stopped = new Promise<ValidationOutcome>((resolve) => {
    stop = () => resolve(cancelled(label))
    signal.addEventListener("abort", stop, { once: true })
  })
  try {
    const run = validateGTFSFeed(
      {
        connect: async () => (await open()).db.connect(),
        registerFileBuffer: async (name, buffer) =>
          (await open()).db.registerFileBuffer(name, buffer),
        registerFileBlob: async (name, blob) =>
          (await open()).db.registerFileHandle(
            name,
            blob,
            DuckDBDataProtocol.BROWSER_FILEREADER,
            true,
          ),
        dropFile: async (name) => (await open()).db.dropFile(name),
      },
      {
        label,
        files: check.files
          .filter((item) => !leftOut.includes(item.name))
          .map((item) => ({
            name: item.name,
            sizeBytes: item.uncompressedSizeBytes || item.sizeBytes || 0,
          })),
        read: (name) => readGTFSZipFile(check, name),
        blob: (name) => readGTFSZipBlob(check, name),
      },
      {
        includeNotices: true,
        resolveRowKeys,
        leftOut,
        warn: (message, detail) => logger.warn(message, detail),
        signal,
        prepare: async () => {
          await downloaded((await open()).conn)
        },
        onProgress: ({ percent, message }) => onProgress({ percent, message }),
        onReport: (outcome) => {
          report = outcome
        },
      },
    )
    return await Promise.race([run, stopped, failed])
  } finally {
    signal.removeEventListener("abort", stop)
    await dispose()
  }
}

// The runner the Validation page used to call on request: validates a file, reading its zip itself.
export const browserValidationRunner = (
  file: File,
  signal: AbortSignal,
  onProgress: (progress: BrowserValidationProgress) => void,
): Promise<ValidationOutcome> => validateInBrowser({ file, signal, onProgress })
