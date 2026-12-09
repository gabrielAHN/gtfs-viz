// The recheck runner (recheckRunner.ts) registers a large feed's files as Blobs that DuckDB reads in
// slices, as the import's own validation does with the zip's entries, so a whole-feed validation
// (Validate again) of a large feed does not copy its bytes into the validator's WebAssembly memory
// (Paris crashed the tab there). A recheck's small sub-feed stays in memory, unchanged.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))

const stubs = {
  name: "stubs",
  setup(builder) {
    const stub = (filter, contents) => {
      builder.onResolve({ filter }, (args) => ({ path: args.path, namespace: "stub" }))
      builder.onLoad({ filter: /.*/, namespace: "stub" }, (args) =>
        args.path.match(filter) ? { contents, loader: "js" } : undefined,
      )
    }
    stub(/^@duckdb\/duckdb-wasm$/, "export const DuckDBDataProtocol = { BROWSER_FILEREADER: 2 }")
    stub(/^@\/lib\/extensions$/, "export const downloaded = async () => {}")
    stub(/^@\/context\/duckdbConfig$/, "export const openValidationDuckDB = async () => null")
    stub(/^react$/, "export const useSyncExternalStore = (s, g) => g()")
  },
}
const result = await build({
  stdin: {
    contents: `export { memoryFeedRunner, BLOB_FEED_BYTES } from "./recheckRunner"`,
    resolveDir: `${src}/lib/gtfs-validation`,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
  plugins: [stubs],
  define: { "import.meta.env": JSON.stringify({ DEV: false }) },
  logLevel: "silent",
})
const m = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
)

const arrowRow = (row) => ({ ...row, toJSON: () => row })
const rowsResult = (rows) => ({ toArray: () => rows.map(arrowRow) })

const scratchDb = () => {
  const registered = []
  const conn = {
    async query(sql) {
      if (sql.includes("duckdb_extensions()")) return rowsResult([{ loaded: true }])
      if (sql.includes("duckdb_functions()")) {
        return rowsResult([{ function_name: "gtfs_validate_sql", function_type: "table" }])
      }
      if (sql.includes("FROM gtfs_validate_sql(")) {
        return rowsResult([{ step: 1, section: "finish", file: null, sql: "-- summary" }])
      }
      return rowsResult([])
    },
    async close() {},
  }
  return {
    registered,
    scratch: {
      conn,
      failed: new Promise(() => {}),
      dispose: async () => {},
      db: {
        connect: async () => conn,
        registerFileBuffer: async (name, buffer) =>
          registered.push(["buffer", name, buffer.length]),
        registerFileHandle: async (name, blob, protocol, directIO) =>
          registered.push(["blob", name, blob.size, protocol, directIO]),
        dropFile: async () => {},
      },
    },
  }
}

const run = async (sizes) => {
  const { registered, scratch } = scratchDb()
  const files = Object.entries(sizes).map(([name, size]) => ({
    name,
    bytes: new Uint8Array(size),
  }))
  const outcome = await m.memoryFeedRunner(async () => scratch)("feed.zip", files, "2026-12-09", {})
  return { registered, outcome }
}

test("a large feed is registered as Blobs read in slices, not copied into WebAssembly memory", async () => {
  const big = m.BLOB_FEED_BYTES
  const { registered, outcome } = await run({ "stops.txt": 1000, "shapes.txt": big })
  assert.equal(outcome.status, "complete")
  assert.deepEqual(
    registered.map(([kind, name]) => `${kind} ${name.split("/").pop()}`),
    ["blob stops.txt", "blob shapes.txt"],
  )
  assert.equal(registered[1][2], big)
  assert.equal(registered[1][3], 2)
  assert.equal(registered[1][4], true)
})

test("a recheck's small sub-feed stays in memory, as before", async () => {
  const { registered } = await run({ "stops.txt": 1000, "trips.txt": 2000 })
  assert.deepEqual(
    registered.map(([kind, name, size]) => [kind, name.split("/").pop(), size]),
    [
      ["buffer", "stops.txt", 1000],
      ["buffer", "trips.txt", 2000],
    ],
  )
})
