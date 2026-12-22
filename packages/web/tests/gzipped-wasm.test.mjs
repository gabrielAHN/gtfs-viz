// The deploy build serves DuckDB's .wasm files gzipped (static hosting refuses files over 25 MiB) and
// the app unpacks them (gzippedWasm.ts). Every other build serves them as they are.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { gzipSync } from "node:zlib"
import { build } from "esbuild"

const result = await build({
  entryPoints: [fileURLToPath(new URL("../src/context/gzippedWasm.ts", import.meta.url))],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
})
const code = Buffer.from(result.outputFiles[0].contents).toString("base64")
const { fetchGzippedWasm } = await import(`data:text/javascript;base64,${code}`)

// The smallest valid module: the magic number and the version.
const wasm = Uint8Array.from([0, 0x61, 0x73, 0x6d, 1, 0, 0, 0])

const withFetch = async (response, run) => {
  const original = globalThis.fetch
  globalThis.fetch = async () => response
  try {
    return await run()
  } finally {
    globalThis.fetch = original
  }
}

const assertUnpacks = async () => {
  const blob = await withFetch(new Response(gzipSync(wasm)), () => fetchGzippedWasm("/a.wasm.gz"))
  assert.equal(blob.type, "application/wasm")
  assert.deepEqual(new Uint8Array(await blob.arrayBuffer()), wasm)
  assert.ok(await WebAssembly.compileStreaming(new Response(blob)))
}

test("a gzipped module unpacks to one WebAssembly can compile while streaming", assertUnpacks)

test("a browser without DecompressionStream unpacks it with pako", async () => {
  const original = globalThis.DecompressionStream
  delete globalThis.DecompressionStream
  try {
    await assertUnpacks()
  } finally {
    globalThis.DecompressionStream = original
  }
})

test("a failed download names its status", async () => {
  await assert.rejects(
    withFetch(new Response("not found", { status: 404 }), () => fetchGzippedWasm("/a.wasm.gz")),
    /HTTP 404/,
  )
})

test("only the deploy build gzips the modules, and only it reads them gzipped", () => {
  const { scripts } = JSON.parse(
    readFileSync(new URL("../../../package.json", import.meta.url), "utf8"),
  )
  assert.match(scripts["build:deploy"], / VITE_GTFS_GZIPPED_WASM=true /)
  assert.match(scripts["build:deploy"], / gzip -9nf dist\/assets\/duckdb-\*\.wasm /)
  assert.match(scripts["build:dashboard"], /env (-u \S+ )*-u VITE_GTFS_GZIPPED_WASM /)
  for (const [name, script] of Object.entries(scripts)) {
    if (name !== "build:deploy") assert.doesNotMatch(script, /VITE_GTFS_GZIPPED_WASM=/, name)
  }
})
