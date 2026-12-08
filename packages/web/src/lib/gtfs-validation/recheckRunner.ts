// Validates an in-memory feed (a recheck's sub-feed) in a separate, terminable DuckDB-WASM database,
// as browser.ts does for an imported zip: openValidationDuckDB, the gtfs extension, validateGTFSFeed.
import { openValidationDuckDB, type ValidationDuckDB } from "@/context/duckdbConfig"
import { downloaded } from "@/lib/extensions"
import { outOfMemoryMessage, validateGTFSFeed, type ValidationOutcome } from "./client"

export type MemoryFeedFile = { name: string; bytes: Uint8Array }

export type RecheckRunner = (
  label: string,
  files: readonly MemoryFeedFile[],
  date: string,
) => Promise<ValidationOutcome>

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// Opening the database and loading the extension is part of each recheck: the database is
// terminated right after, so its memory (up to the validation limit) is never held between saves.
export const memoryFeedRunner =
  (open: () => Promise<ValidationDuckDB> = () => openValidationDuckDB()): RecheckRunner =>
  async (label, files, date) => {
    const scratch = await open()
    let workerFailed = (_error: unknown) => {}
    const failed = new Promise<ValidationOutcome>((resolve) => {
      workerFailed = (error) =>
        resolve({
          label,
          date,
          status: "out-of-memory",
          message: outOfMemoryMessage(label),
          detail: errorText(error),
        })
    })
    scratch.failed.catch(workerFailed)
    try {
      const byName = new Map(files.map((file) => [file.name, file.bytes]))
      const run = validateGTFSFeed(
        {
          connect: async () => scratch.db.connect(),
          registerFileBuffer: async (name, buffer) => scratch.db.registerFileBuffer(name, buffer),
          dropFile: async (name) => scratch.db.dropFile(name),
        },
        {
          label,
          files: files.map((file) => ({ name: file.name, sizeBytes: file.bytes.length })),
          // registerFileBuffer transfers the buffer to the worker: hand it a copy.
          read: async (name) => (byName.get(name) ?? new Uint8Array()).slice(),
        },
        {
          date,
          includeNotices: true,
          prepare: async () => {
            await downloaded(scratch.conn)
          },
        },
      )
      return await Promise.race([run, failed])
    } finally {
      await scratch.dispose()
    }
  }

export const defaultRecheckRunner: RecheckRunner = memoryFeedRunner()
