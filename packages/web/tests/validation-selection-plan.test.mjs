// runBrowserImport with the REAL createGTFSWebImportPlan (review int1, finding 1): `leftOut` is only
// what the user unticked in the "Browser import limit" prompt. An import that fits validates every
// file in the zip, also those the import drops for a missing dependency (zip without routes.txt),
// exactly as before the selection-aware validation (40f5f07), and records no leftOut.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))

const result = await build({
  stdin: {
    contents: `
      export { runBrowserImport } from "./importFlow"
      export { createGTFSWebImportPlan, normalizeGTFSImportSelection } from "@/lib/gtfs-ingestion/client"
    `,
    resolveDir: `${src}/lib/gtfs-validation`,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  alias: { "@": src },
  external: ["@duckdb/duckdb-wasm", "jszip", "react"],
  define: { "import.meta.env": JSON.stringify({ DEV: false }) },
  logLevel: "silent",
})
const stub = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`
const code = Buffer.from(result.outputFiles[0].contents)
  .toString("utf8")
  .replace(
    /from ?"@duckdb\/duckdb-wasm"/g,
    `from "${stub("export const DuckDBDataProtocol={BROWSER_FILEREADER:2};export default {}")}"`,
  )
  .replace(/from ?"jszip"/g, `from "${stub("export default class JSZip{}")}"`)
  .replace(
    /from ?"react"/g,
    `from "${stub("export const useSyncExternalStore=(s,g)=>g();export default {}")}"`,
  )
const m = await import(stub(code))

const GB = 1024 ** 3
const zipCheckOf = (sizes) => ({
  valid: true,
  errors: [],
  warnings: [],
  files: Object.entries(sizes).map(([name, size]) => ({
    name,
    sizeBytes: size,
    uncompressedSizeBytes: size,
  })),
  zipSource: { entries: [] },
})

const run = async (sizes, answer) => {
  const zipCheck = zipCheckOf(sizes)
  const seen = { prompted: false, leftOut: undefined }
  const stored = []
  const outcome = {
    label: "feed.zip",
    date: "2026-12-09",
    status: "complete",
    mode: "x",
    summary: [],
    counts: { errors: 0, warnings: 0, infos: 0 },
    notices: [],
  }
  const result = await m.runBrowserImport({
    file: { name: "feed.zip", size: 1000 },
    zipCheck,
    createPlan: m.createGTFSWebImportPlan,
    choose: async (plan) => {
      seen.prompted = true
      // The prompt's two columns: these tests validate the files they import.
      const selection = answer(plan)
      return { imported: selection, validated: selection }
    },
    validate: async ({ leftOut }) => {
      seen.leftOut = [...leftOut]
      return outcome
    },
    store: (value) => stored.push(value),
    now: () => "2026-12-09",
  })
  return { result, seen, stored, plan: m.createGTFSWebImportPlan(zipCheck, 1000) }
}

const SMALL = 100
test("a fitting import of a zip without routes.txt validates every file (leftOut is empty)", async () => {
  const { result, seen, stored, plan } = await run({
    "stops.txt": SMALL,
    "trips.txt": SMALL,
    "stop_times.txt": SMALL,
    "calendar.txt": SMALL,
  })
  assert.equal(plan.shouldLimit, false)
  assert.equal(seen.prompted, false)
  assert.deepEqual(seen.leftOut, [])
  assert.equal(result.kind, "import")
  assert.deepEqual(result.leftOut, [])
  assert.equal("leftOut" in stored[0], false)
})

test("a fitting import of a zip without trips.txt validates every file", async () => {
  const { result, seen } = await run({
    "stops.txt": SMALL,
    "routes.txt": SMALL,
    "stop_times.txt": SMALL,
    "shapes.txt": SMALL,
    "calendar.txt": SMALL,
  })
  assert.deepEqual(seen.leftOut, [])
  assert.deepEqual(result.leftOut, [])
})

test("a complete fitting feed is unchanged", async () => {
  const { result, seen } = await run({
    "stops.txt": SMALL,
    "routes.txt": SMALL,
    "trips.txt": SMALL,
    "stop_times.txt": SMALL,
    "calendar.txt": SMALL,
  })
  assert.deepEqual(seen.leftOut, [])
  assert.deepEqual(result.leftOut, [])
})

test("a limited import: leftOut is only what the user unticked, not what the zip lacks", async () => {
  // stop_times.txt makes it over the limit (5 x 1 GB > 4 GiB); the user leaves it out. The zip has
  // no shapes.txt or calendar_dates.txt: they are absent, not left out.
  const { result, seen, plan } = await run(
    {
      "stops.txt": SMALL,
      "routes.txt": SMALL,
      "trips.txt": SMALL,
      "stop_times.txt": GB,
      "calendar.txt": SMALL,
      "pathways.txt": SMALL,
    },
    (plan) => ({ ...plan.selection, "stop_times.txt": false }),
  )
  assert.equal(plan.shouldLimit, true)
  assert.equal(seen.prompted, true)
  assert.deepEqual(seen.leftOut, ["stop_times.txt"])
  assert.deepEqual(result.leftOut, ["stop_times.txt"])
})

test("a limited import: unticking routes.txt also leaves out what depends on it", async () => {
  const { seen } = await run(
    {
      "stops.txt": SMALL,
      "routes.txt": SMALL,
      "trips.txt": SMALL,
      "stop_times.txt": GB,
      "calendar.txt": SMALL,
    },
    // The prompt hands back a normalized selection: what depends on routes.txt goes with it.
    (plan) =>
      m.normalizeGTFSImportSelection({
        ...plan.selection,
        "routes.txt": false,
        "stop_times.txt": false,
      }),
  )
  assert.deepEqual(seen.leftOut, ["routes.txt", "trips.txt", "stop_times.txt", "calendar.txt"])
})

// Finding 2: the reduced-import prompt after an import ran out of memory has the user's answer
// already: no second prompt, also for a feed whose estimate fitted. Its Validation column is what the
// first attempt validated: that validation is kept, not run again (the import's files change only).
const runPreselected = async (sizes, answer) => {
  const zipCheck = zipCheckOf(sizes)
  const seen = { prompted: false, leftOut: undefined }
  const stored = []
  const result = await m.runBrowserImport({
    file: { name: "feed.zip", size: 1000 },
    zipCheck,
    createPlan: m.createGTFSWebImportPlan,
    preselected: answer,
    choose: async () => {
      seen.prompted = true
      return null
    },
    validate: async ({ leftOut }) => {
      seen.leftOut = [...leftOut]
      return {
        label: "feed.zip",
        date: "2026-12-09",
        status: "complete",
        mode: "x",
        summary: [],
        counts: { errors: 0, warnings: 0, infos: 0 },
        notices: [],
      }
    },
    store: (value) => stored.push(value),
    now: () => "2026-12-09",
  })
  return { result, seen, stored }
}

test("a preselected answer (the prompt after an out-of-memory import) imports the chosen files, with no prompt and no second validation", async () => {
  const sizes = {
    "stops.txt": SMALL,
    "routes.txt": SMALL,
    "trips.txt": SMALL,
    "stop_times.txt": SMALL,
    "calendar.txt": SMALL,
  }
  assert.equal(m.createGTFSWebImportPlan(zipCheckOf(sizes), 1000).shouldLimit, false)
  const imported = m.normalizeGTFSImportSelection({ "stop_times.txt": false })
  const first = {
    version: 1,
    label: "feed.zip",
    outcome: {
      label: "feed.zip",
      date: "2026-12-09",
      status: "complete",
      mode: "x",
      summary: [],
      counts: { errors: 0, warnings: 0, infos: 0 },
      notices: [],
    },
  }
  const { result, seen, stored } = await runPreselected(sizes, { imported, stored: first })
  assert.equal(seen.prompted, false)
  assert.equal(seen.leftOut, undefined, "the validation is not run again")
  assert.deepEqual(result.leftOut, ["stop_times.txt"])
  assert.deepEqual(stored[0].leftOut, ["stop_times.txt"])
  assert.deepEqual(stored[0].notValidated, [], "every file was validated the first time")
  assert.equal(result.selection["stop_times.txt"], false)
  assert.equal(result.limited, true)
})

test("without a preselected answer a fitting import is not limited", async () => {
  const { result } = await run({ "stops.txt": SMALL, "routes.txt": SMALL })
  assert.equal(result.limited, false)
})
