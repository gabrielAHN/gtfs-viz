// copyCsv (src/lib/duckdb/DataExporting/subFeed.ts, the COPY every export and every recheck's
// sub-feed runs) in real DuckDB-WASM, in headless Chromium: a query that reaches the connection
// while a COPY runs must not cancel it. (conn.send runs a statement as a pending query polled every
// ~100 ms, and any other statement on the connection ends it; conn.query runs the statement in one
// worker message, so the other query waits its turn.)
//
// Skipped unless GTFS_CHROMIUM names a Chromium executable. Run it as
//   env GTFS_CHROMIUM=<chrome or chrome-headless-shell> node --test packages/web/tests/copy-csv-wasm.test.mjs
// Needs no network and no extension: DuckDB-WASM comes from node_modules (@duckdb/duckdb-wasm).
//
// The page bundles the app's real copyCsv with esbuild (as gtfs-recheck-wasm.test.mjs bundles app
// modules); the function is not copied here.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { dirname, join } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const env = process.env
const skip = env.GTFS_CHROMIUM ? false : "set GTFS_CHROMIUM (a Chromium executable)"

const ENTRY = `
import { copyCsv } from "@/lib/duckdb/DataExporting/subFeed"
window.__app = { copyCsv }
`

// ~1 s of work in DuckDB-WASM: its result is the one row 57142857.
const SLOW = "SELECT count(*) AS n FROM range(400000000) t(i) WHERE i % 7 = 3"

// The page side: everything below runs in Chromium.
async function pageRun({ slow }) {
  const { copyCsv } = window.__app
  const duckdb = await import("/duckdb/duckdb-browser.mjs")
  const worker = new Worker("/duckdb/duckdb-browser-eh.worker.js")
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
  try {
    await db.instantiate(`${location.origin}/duckdb/duckdb-eh.wasm`)
    await db.open({})
    const conn = await db.connect()
    const settle = (promise) =>
      promise.then(
        (value) => ({ ok: true, value }),
        (error) => ({ ok: false, error: String(error?.message || error) }),
      )

    const started = performance.now()
    const copy = settle(copyCsv(conn, slow))
    await new Promise((resolve) => setTimeout(resolve, 50))
    const queryStarted = performance.now()
    const query = settle(conn.query("SELECT 42 AS x").then((table) => Number(table.toArray()[0].x)))
    const [copied, queried] = await Promise.all([copy, query])
    const done = performance.now()

    // A failed COPY rejects, and the connection still works afterwards.
    const failed = await settle(copyCsv(conn, "SELECT * FROM table_that_is_not_there"))
    const after = await settle(conn.query("SELECT 1 AS x").then((table) => table.numRows))

    return {
      copy: copied.ok
        ? { ok: true, text: new TextDecoder().decode(copied.value) }
        : { ok: false, error: copied.error },
      query: queried,
      copyMs: Math.round(done - started),
      queryAfterMs: Math.round(done - queryStarted),
      failed,
      after,
    }
  } finally {
    await db.terminate()
    worker.terminate()
  }
}

test(
  "a query that arrives during copyCsv does not cancel it, and a failed COPY rejects cleanly",
  { skip, timeout: 300_000 },
  async () => {
    const webRoot = fileURLToPath(new URL("..", import.meta.url))
    const require = createRequire(join(webRoot, "../../package.json"))
    const { chromium } = require("@playwright/test")
    const { build } = require("esbuild")
    const wasmDist = dirname(require.resolve("@duckdb/duckdb-wasm/dist/duckdb-browser.mjs"))

    const types = { wasm: "application/wasm", js: "text/javascript", mjs: "text/javascript" }
    const serveFile = async (res, path) => {
      const body = await readFile(path)
      res.writeHead(200, {
        "Content-Type": types[path.split(".").pop()] || "application/octet-stream",
        "Content-Length": body.length,
        "Cache-Control": "no-store",
      })
      res.end(body)
    }
    const bundle = async (options) =>
      (await build({ bundle: true, format: "esm", platform: "browser", write: false, ...options }))
        .outputFiles[0].contents
    const duckdbModule = await bundle({ entryPoints: [join(wasmDist, "duckdb-browser.mjs")] })
    const appModule = await bundle({
      stdin: { contents: ENTRY, resolveDir: join(webRoot, "src"), loader: "ts" },
      alias: { "@": join(webRoot, "src") },
      define: {
        "import.meta.env": JSON.stringify({ DEV: false, PROD: true, MODE: "test", BASE_URL: "/" }),
        "process.env.NODE_ENV": '"production"',
      },
      logLevel: "error",
    })

    const app = createServer(async (req, res) => {
      try {
        const name = new URL(req.url, "http://localhost").pathname
        if (name === "/") {
          res.writeHead(200, { "Content-Type": "text/html" })
          res.end(
            '<!doctype html><title>copy csv</title><script type="module" src="/app.mjs"></script>',
          )
        } else if (name === "/duckdb/duckdb-browser.mjs" || name === "/app.mjs") {
          res.writeHead(200, { "Content-Type": "text/javascript" })
          res.end(name === "/app.mjs" ? appModule : duckdbModule)
        } else if (/^\/duckdb\/(duckdb-browser-eh\.worker\.js|duckdb-eh\.wasm)$/.test(name)) {
          await serveFile(res, join(wasmDist, name.slice("/duckdb/".length)))
        } else {
          res.writeHead(404)
          res.end()
        }
      } catch (error) {
        res.writeHead(500)
        res.end(String(error))
      }
    })
    await new Promise((resolve) => app.listen(0, "127.0.0.1", resolve))

    let browser
    let out
    try {
      browser = await chromium.launch({ headless: true, executablePath: env.GTFS_CHROMIUM })
      const page = await browser.newPage()
      page.on("pageerror", (error) => console.log(`pageerror: ${error.message}`))
      await page.goto(`http://127.0.0.1:${app.address().port}`)
      await page.waitForFunction(() => Boolean(window.__app), null, { timeout: 60_000 })
      out = await page.evaluate(pageRun, { slow: SLOW })
    } finally {
      await browser?.close()
      await new Promise((resolve) => {
        app.close(resolve)
        app.closeAllConnections()
      })
    }
    console.log(JSON.stringify(out))

    assert.equal(out.query.ok, true, `the other query: ${JSON.stringify(out.query)}`)
    assert.equal(out.query.value, 42)
    assert.equal(out.copy.ok, true, `the COPY was cancelled: ${JSON.stringify(out.copy)}`)
    assert.equal(out.copy.text.replace(/\r?\n$/, ""), "n\n57142857")
    // The COPY was still running when the query arrived (the test means something).
    assert.ok(out.copyMs > 150, `the COPY took only ${out.copyMs} ms`)
    assert.equal(out.failed.ok, false, "a COPY of a missing table fails")
    assert.equal(out.after.ok, true, "the connection works after a failed COPY")
  },
)
