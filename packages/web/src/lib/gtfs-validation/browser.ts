// The browser's validation runner (onDemand.ts): reads the zip, opens a DuckDB-WASM database of its
// own (openValidationDuckDB), loads the gtfs extension there, validates, and terminates the database.
// The app's database and its dataset are never touched, and all the memory the run used is given
// back when it ends.
import { DuckDBDataProtocol } from "@duckdb/duckdb-wasm"
import { openValidationDuckDB, type ValidationDuckDB } from "@/context/duckdbConfig"
import { downloaded } from "@/lib/extensions"
import { readGTFSZipBlob, readGTFSZipFile, validateGTFSZip } from "@/lib/gtfs-ingestion/client"
import { localDate, outOfMemoryMessage, validateGTFSFeed, type ValidationOutcome } from "./client"
import { zipCheckErrorMessage } from "./importFlow"
import type { ValidationRunner } from "./onDemand"

const cancelled = (label: string): ValidationOutcome => ({
  label,
  date: localDate(),
  status: "cancelled",
  message: "Validation cancelled.",
})

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

export const browserValidationRunner: ValidationRunner = async (file, signal, onProgress) => {
  const label = file.name
  if (signal.aborted) return cancelled(label)
  onProgress({ percent: 0, message: "Reading the zip" })
  const zipCheck = await validateGTFSZip(file)
  if (!zipCheck.zip && !zipCheck.zipSource) {
    const message = zipCheckErrorMessage(zipCheck)
    return { label, date: localDate(), status: "failed", message, detail: message }
  }
  if (signal.aborted) return cancelled(label)

  // A worker that fails (WebAssembly out of memory aborts it) never answers the query it was
  // running, so the run also ends when its database reports that.
  let workerFailed = (_error: unknown) => {}
  const failed = new Promise<ValidationOutcome>((resolve) => {
    workerFailed = (error) =>
      resolve({
        label,
        date: localDate(),
        status: "out-of-memory",
        message: outOfMemoryMessage(label),
        detail: errorText(error),
      })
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
        files: zipCheck.files.map((item) => ({
          name: item.name,
          sizeBytes: item.uncompressedSizeBytes || item.sizeBytes || 0,
        })),
        read: (name) => readGTFSZipFile(zipCheck, name),
        blob: (name) => readGTFSZipBlob(zipCheck, name),
      },
      {
        includeNotices: true,
        signal,
        prepare: async () => {
          await downloaded((await open()).conn)
        },
        onProgress: ({ percent, message }) => onProgress({ percent, message }),
      },
    )
    return await Promise.race([run, stopped, failed])
  } finally {
    signal.removeEventListener("abort", stop)
    await dispose()
  }
}
