// Validates an in-memory feed (a recheck's sub-feed) in a separate, terminable DuckDB-WASM database,
// as browser.ts does for an imported zip: openValidationDuckDB, the gtfs extension, validateGTFSFeed.
import { DuckDBDataProtocol } from "@duckdb/duckdb-wasm"
import { openValidationDuckDB, type ValidationDuckDB } from "@/context/duckdbConfig"
import { downloaded } from "@/lib/extensions"
import { outOfMemoryMessage, validateGTFSFeed, type ValidationOutcome } from "./client"

// A feed this large is registered as Blobs that DuckDB reads in slices, as the import's own
// validation does with the zip's entries: its bytes are not copied into the validator's WebAssembly
// memory, which the validation of a large feed (Paris) nearly fills. A recheck's sub-feed is small
// and stays in memory.
export const BLOB_FEED_BYTES = 32 * 1024 * 1024

export type MemoryFeedFile = { name: string; bytes: Uint8Array }

export type RecheckRunOptions = {
  // Stops the run: its database is terminated at once and the run resolves as cancelled.
  signal?: AbortSignal
  // Reads the row keys of row-level notices from the validator's rows, as the import does
  // (client.ts resolveRowKeys). Without them a fix can be for a row whose id another row has.
  resolveRowKeys?: boolean
  // Files left out of the import: not in the feed; their notices are not reported (leftOut.ts).
  leftOut?: readonly string[]
}

export type RecheckRunner = (
  label: string,
  files: readonly MemoryFeedFile[],
  date: string,
  options?: RecheckRunOptions,
) => Promise<ValidationOutcome>

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// Opening the database and loading the extension is part of each recheck: the database is
// terminated right after, so its memory (up to the validation limit) is never held between saves.
export const memoryFeedRunner =
  (open: () => Promise<ValidationDuckDB> = () => openValidationDuckDB()): RecheckRunner =>
  async (label, files, date, options = {}) => {
    const { signal, resolveRowKeys, leftOut } = options
    const cancelled = (): ValidationOutcome => ({
      label,
      date,
      status: "cancelled",
      message: "Validation cancelled.",
    })
    if (signal?.aborted) return cancelled()
    const scratch = await open()
    if (signal?.aborted) {
      await scratch.dispose()
      return cancelled()
    }
    // What the run had when its worker failed: the report, when only the fixes were missing.
    let report: ValidationOutcome | null = null
    let workerFailed = (_error: unknown) => {}
    const failed = new Promise<ValidationOutcome>((resolve) => {
      workerFailed = (error) =>
        resolve(
          report ?? {
            label,
            date,
            status: "out-of-memory",
            message: outOfMemoryMessage(label),
            detail: errorText(error),
          },
        )
    })
    scratch.failed.catch(workerFailed)
    // A stop terminates the database at once, so its memory is free before anything else opens a
    // validation database. DuckDB-WASM never settles a query that was running in a terminated
    // worker, so the run is not waited for after that.
    let stop = () => {}
    const stopped = new Promise<ValidationOutcome>((resolve) => {
      stop = () => {
        void scratch.dispose()
        resolve(cancelled())
      }
    })
    signal?.addEventListener("abort", stop, { once: true })
    try {
      const byName = new Map(files.map((file) => [file.name, file.bytes]))
      const total = files.reduce((sum, file) => sum + file.bytes.length, 0)
      const useBlobs = total >= BLOB_FEED_BYTES
      // Each file's Blob is made once; the bytes it was made from are let go (no second copy).
      const blobs = new Map<string, Blob>()
      const blobOf = (name: string) => {
        let blob = blobs.get(name)
        if (!blob) {
          blob = new Blob([(byName.get(name) ?? new Uint8Array()) as BlobPart])
          blobs.set(name, blob)
          byName.delete(name)
        }
        return blob
      }
      const run = validateGTFSFeed(
        {
          connect: async () => scratch.db.connect(),
          registerFileBuffer: async (name, buffer) => scratch.db.registerFileBuffer(name, buffer),
          registerFileBlob: useBlobs
            ? async (name, blob) =>
                scratch.db.registerFileHandle(
                  name,
                  blob,
                  DuckDBDataProtocol.BROWSER_FILEREADER,
                  true,
                )
            : undefined,
          dropFile: async (name) => scratch.db.dropFile(name),
        },
        {
          label,
          files: files.map((file) => ({ name: file.name, sizeBytes: file.bytes.length })),
          // registerFileBuffer transfers the buffer to the worker: hand it a copy.
          read: async (name) => (byName.get(name) ?? new Uint8Array()).slice(),
          blob: useBlobs ? async (name) => blobOf(name) : undefined,
        },
        {
          date,
          includeNotices: true,
          resolveRowKeys,
          leftOut,
          signal,
          prepare: async () => {
            await downloaded(scratch.conn)
          },
          onReport: (outcome) => {
            report = outcome
          },
        },
      )
      return await Promise.race([run, failed, stopped])
    } finally {
      signal?.removeEventListener("abort", stop)
      await scratch.dispose()
    }
  }

export const defaultRecheckRunner: RecheckRunner = memoryFeedRunner()
