// Shared by the DuckDB-WASM harnesses: bundles the app's real modules with esbuild (as
// gtfs-recheck-wasm.test.mjs does), serves them with DuckDB-WASM and the staged gtfs extension
// repository, and opens the page in headless Chromium. Not a test (the test glob is *.test.mjs).
import { readFile } from "node:fs/promises"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { basename, dirname, join } from "node:path"
import { fileURLToPath } from "node:url"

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

// entry: TypeScript source of the page's module (it sets window.__app); feedDir/files: the feed
// the page can fetch as /feed/<name>. Returns { page, consoleLines, close }.
export async function startWasmPage({ entry, staged, feedDir, files, chromiumPath }) {
  const webRoot = fileURLToPath(new URL("../..", import.meta.url))
  const require = createRequire(join(webRoot, "../../package.json"))
  const { chromium } = require("@playwright/test")
  const { build } = require("esbuild")
  const wasmDist = dirname(require.resolve("@duckdb/duckdb-wasm/dist/duckdb-browser.mjs"))

  let origin = ""
  const repo = createServer(async (req, res) => {
    res.setHeader("Access-Control-Allow-Origin", origin || "*")
    const match = /^\/v1\.4\.3\/wasm_(eh|mvp)\/gtfs\.duckdb_extension\.wasm$/.exec(req.url)
    if (!match) {
      res.writeHead(404)
      res.end()
      return
    }
    await serveFile(res, join(staged, `v1.4.3/wasm_${match[1]}/gtfs.duckdb_extension.wasm`))
  })
  await new Promise((r) => repo.listen(0, "127.0.0.1", r))
  const repository = `http://127.0.0.1:${repo.address().port}`

  const bundle = async (options) =>
    (await build({ bundle: true, format: "esm", platform: "browser", write: false, ...options }))
      .outputFiles[0].contents
  const duckdbModule = await bundle({ entryPoints: [join(wasmDist, "duckdb-browser.mjs")] })
  const viteUrls = {
    name: "vite-url",
    setup(b) {
      b.onResolve({ filter: /\?url$/ }, (args) => ({
        path: basename(args.path.replace(/\?url$/, "")),
        namespace: "vite-url",
      }))
      b.onLoad({ filter: /.*/, namespace: "vite-url" }, (args) => ({
        contents: `export default "/duckdb/${args.path}"`,
        loader: "js",
      }))
    },
  }
  const appModule = await bundle({
    stdin: { contents: entry, resolveDir: join(webRoot, "src"), loader: "ts" },
    alias: { "@": join(webRoot, "src") },
    plugins: [viteUrls],
    define: {
      "import.meta.env": JSON.stringify({
        DEV: false,
        PROD: true,
        MODE: "test",
        BASE_URL: "/",
        VITE_GTFS_ALLOW_UNSIGNED_EXTENSIONS: "true",
        VITE_GTFS_EXTENSION_REPOSITORY: repository,
      }),
      "process.env.NODE_ENV": '"production"',
    },
    loader: { ".sql": "text" },
    logLevel: "error",
  })

  const app = createServer(async (req, res) => {
    try {
      const name = new URL(req.url, "http://localhost").pathname
      if (name === "/") {
        res.writeHead(200, { "Content-Type": "text/html" })
        res.end(
          '<!doctype html><title>gtfs harness</title><script type="module" src="/app.mjs"></script>',
        )
      } else if (name === "/duckdb/duckdb-browser.mjs" || name === "/app.mjs") {
        res.writeHead(200, { "Content-Type": "text/javascript" })
        res.end(name === "/app.mjs" ? appModule : duckdbModule)
      } else if (
        /^\/duckdb\/(duckdb-browser-(eh|mvp)\.worker\.js|duckdb-(eh|mvp)\.wasm)$/.test(name)
      ) {
        await serveFile(res, join(wasmDist, name.slice("/duckdb/".length)))
      } else if (name.startsWith("/feed/") && files.includes(name.slice(6))) {
        await serveFile(res, join(feedDir, name.slice(6)))
      } else {
        res.writeHead(404)
        res.end()
      }
    } catch (error) {
      res.writeHead(500)
      res.end(String(error))
    }
  })
  await new Promise((r) => app.listen(0, "127.0.0.1", r))
  origin = `http://127.0.0.1:${app.address().port}`

  const browser = await chromium.launch({
    headless: true,
    ...(chromiumPath ? { executablePath: chromiumPath } : {}),
  })
  const consoleLines = []
  const page = await browser.newPage()
  page.on("console", (message) => {
    const text = message.text()
    if (text.startsWith("NOTE:")) console.log(text)
    if (message.type() === "warning" || message.type() === "error") consoleLines.push(text)
  })
  page.on("pageerror", (error) => consoleLines.push(`pageerror: ${error.message}`))
  await page.goto(origin)
  await page.waitForFunction(() => Boolean(window.__app), null, { timeout: 60_000 })
  const close = async () => {
    await browser.close()
    await Promise.all(
      [app, repo].map(
        (s) =>
          new Promise((r) => {
            s.close(r)
            s.closeAllConnections()
          }),
      ),
    )
  }
  return { page, consoleLines, close }
}
