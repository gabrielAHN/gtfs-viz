// The validation client (src/lib/gtfs-validation) in real DuckDB-WASM, in headless Chromium.
// Skipped unless GTFS_VALIDATION_REPOSITORY names a staged gtfs extension repository with validation
// (v1.4.3/wasm_{eh,mvp}/gtfs.duckdb_extension.wasm) and GTFS_VALIDATION_FEED a directory holding the
// feed's .txt files. Optional:
//   GTFS_VALIDATION_DATE      YYYY-MM-DD (default 2026-11-25)
//   GTFS_VALIDATION_EXPECTED  a result.json whose `summary` rows (severity, code, total_notices) and
//                             `noticeCount` the run must equal
//   GTFS_VALIDATION_EXPECTED_ROWKEYS  a JSON file listing {code, filename, csvRowNumber, rowKey}
//                             entries the run's notices must contain (the run resolves row keys
//                             from the validator's gtfs_v_<table> TEMP tables, as the import does)
//   GTFS_VALIDATION_MODE      "statements" or "pragma": the path the client must take
//   GTFS_VALIDATION_VARIANT   "eh" (default) or "mvp"
//   GTFS_VALIDATION_STOP_TIMES_LIMIT_BYTES  the size guard's limit (default: the app's), to measure bigger feeds
//   GTFS_VALIDATION_OUT       a new directory for result.json, report.json, notices.csv, samples.csv
//   GTFS_CHROMIUM             Chromium executable (default: Playwright's)
//   GTFS_VALIDATION_MEMORY_BUDGET_BYTES  the validation memory check's budget (default: the app's), to
//                             measure sets over it
//   GTFS_VALIDATION_MEMORY_TRACE  "1": after every query of the validation connection, read
//                             DuckDB's buffer memory (sum of duckdb_memory()) and record its peak
//                             and the statement at the peak (result.json `memoryTrace`), to measure
//                             what the validation of a file set needs
// The page sets up DuckDB as the app's validation database does (threads 1, memory_limit 3500MB,
// preserve_insertion_order false; context/duckdbConfig.tsx openValidationDuckDB), loads gtfs, adds a
// table and a root-named file, then validates with the files registered as Blobs, as the app does,
// and checks that only the run's own files and connection went away.
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { promisify } from "node:util"

const env = process.env
const staged = env.GTFS_VALIDATION_REPOSITORY
const feedDir = env.GTFS_VALIDATION_FEED
const skip =
  staged && feedDir
    ? false
    : "set GTFS_VALIDATION_REPOSITORY (staged gtfs repository) and GTFS_VALIDATION_FEED (feed dir)"

const VALIDATED = [
  "stops.txt",
  "pathways.txt",
  "routes.txt",
  "trips.txt",
  "stop_times.txt",
  "shapes.txt",
  "calendar.txt",
  "calendar_dates.txt",
]

test(
  "validates a feed in DuckDB-WASM and leaves the app's database as it was",
  { skip, timeout: 900_000 },
  async () => {
    const run = promisify(execFile)
    const webRoot = fileURLToPath(new URL("..", import.meta.url))
    const require = createRequire(join(webRoot, "../../package.json"))
    const { chromium } = require("@playwright/test")
    const { build } = require("esbuild")
    const wasmDist = dirname(require.resolve("@duckdb/duckdb-wasm/dist/duckdb-browser.mjs"))
    const bundle = async (options) =>
      (await build({ bundle: true, format: "esm", platform: "browser", write: false, ...options }))
        .outputFiles[0].contents
    const duckdbModule = await bundle({ entryPoints: [join(wasmDist, "duckdb-browser.mjs")] })
    // import.meta.env as a production build has it (the client reads import.meta.env.DEV), as
    // copy-csv-wasm and gtfs-recheck-wasm do.
    const clientModule = await bundle({
      entryPoints: [join(webRoot, "src/lib/gtfs-validation/index.ts")],
      alias: { "@": join(webRoot, "src") },
      define: {
        "import.meta.env": JSON.stringify({ DEV: false, PROD: true, MODE: "test", BASE_URL: "/" }),
      },
    })
    const date = env.GTFS_VALIDATION_DATE || "2026-11-25"
    const variant = env.GTFS_VALIDATION_VARIANT || "eh"
    const limit = env.GTFS_VALIDATION_STOP_TIMES_LIMIT_BYTES
      ? Number(env.GTFS_VALIDATION_STOP_TIMES_LIMIT_BYTES)
      : null
    const trace = env.GTFS_VALIDATION_MEMORY_TRACE === "1"
    const budget = env.GTFS_VALIDATION_MEMORY_BUDGET_BYTES
      ? Number(env.GTFS_VALIDATION_MEMORY_BUDGET_BYTES)
      : null
    const outDir = env.GTFS_VALIDATION_OUT ? resolve(env.GTFS_VALIDATION_OUT) : null
    if (outDir) await mkdir(outDir, { recursive: false })

    const present = new Set(await readdir(feedDir))
    const files = VALIDATED.filter((name) => present.has(name))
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
    const app = createServer(async (req, res) => {
      try {
        const name = new URL(req.url, "http://localhost").pathname
        if (name === "/") {
          res.writeHead(200, { "Content-Type": "text/html" })
          res.end("<!doctype html><title>gtfs validation</title><main>validation test</main>")
        } else if (name === "/duckdb/duckdb-browser.mjs" || name === "/client.mjs") {
          res.writeHead(200, { "Content-Type": "text/javascript" })
          res.end(name === "/client.mjs" ? clientModule : duckdbModule)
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
    const origin = `http://127.0.0.1:${app.address().port}`
    const repo = createServer(async (req, res) => {
      res.setHeader("Access-Control-Allow-Origin", origin)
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

    // RSS of this run's browser process tree, every 0.5 s.
    let rootPid = null
    const samples = []
    const t0 = Date.now()
    let sampling = true
    const treeRss = async () => {
      const { stdout } = await run("/bin/ps", ["-axo", "pid=,ppid=,rss="])
      const kids = new Map()
      const rss = new Map()
      for (const line of stdout.split("\n")) {
        const [pid, ppid, kb] = line.trim().split(/\s+/).map(Number)
        if (!pid) continue
        rss.set(pid, kb)
        kids.set(ppid, [...(kids.get(ppid) || []), pid])
      }
      let total = 0
      const stack = [rootPid]
      while (stack.length) {
        const pid = stack.pop()
        total += rss.get(pid) || 0
        stack.push(...(kids.get(pid) || []))
      }
      return total * 1024
    }
    const sampler = (async () => {
      while (sampling) {
        if (rootPid) {
          try {
            samples.push([(Date.now() - t0) / 1000, await treeRss()])
          } catch {}
        }
        await new Promise((r) => setTimeout(r, 500))
      }
    })()

    let browser
    let out
    const progress = []
    const warnings = []
    try {
      const marker = `--gtfs-validation-test-${process.pid}-${Date.now()}`
      browser = await chromium.launch({
        headless: true,
        ...(env.GTFS_CHROMIUM ? { executablePath: env.GTFS_CHROMIUM } : {}),
        args: [marker],
      })
      try {
        const { stdout } = await run("/usr/bin/pgrep", ["-f", marker.slice(2)])
        rootPid = Number(stdout.split("\n").filter(Boolean)[0]) || null
      } catch {}
      const page = await browser.newPage()
      page.on("console", (message) => {
        if (message.text().startsWith("PROGRESS:"))
          progress.push(JSON.parse(message.text().slice(9)))
        if (message.text().startsWith("WARN:")) warnings.push(message.text().slice(5))
      })
      await page.goto(origin)
      const evaluated = page.evaluate(
        async ({ variant, repository, files, date, limit, trace, budget }) => {
          const duckdb = await import("/duckdb/duckdb-browser.mjs")
          const validation = await import("/client.mjs")
          const worker = new Worker(`/duckdb/duckdb-browser-${variant}.worker.js`)
          const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
          const rows = async (conn, sql) =>
            (await conn.query(sql))
              .toArray()
              .map((r) =>
                JSON.parse(
                  JSON.stringify(r.toJSON(), (_, v) => (typeof v === "bigint" ? Number(v) : v)),
                ),
              )
          const listed = async () => (await db.globFiles("*")).map((f) => f.fileName).sort()
          try {
            await db.instantiate(`${location.origin}/duckdb/duckdb-${variant}.wasm`)
            await db.open({ allowUnsignedExtensions: true })
            // The app's connection, set up as context/duckdbConfig.tsx and lib/extensions.ts do.
            const conn = await db.connect()
            await conn.query("SET threads = 1")
            await conn.query("SET memory_limit = '3500MB'")
            await conn.query("SET preserve_insertion_order = false")
            await conn.query(`INSTALL gtfs FROM '${repository}'`)
            await conn.query("LOAD gtfs")
            // The app turns extension autoloading off after start (context/duckdbConfig.tsx).
            await conn.query("SET autoinstall_known_extensions = false")
            await conn.query("SET autoload_known_extensions = false")
            const engine = await rows(
              conn,
              "SELECT version() AS version, current_setting('memory_limit') AS memory_limit, (SELECT extension_version FROM duckdb_extensions() WHERE extension_name = 'gtfs') AS gtfs",
            )
            // The app's own state: a table, and a file registered at a root name as the importer does.
            await conn.query("CREATE TABLE app_marker AS SELECT 42 AS v")
            await db.registerFileBuffer(
              "stops.txt",
              new TextEncoder().encode("stop_id\nimporter\n"),
            )
            const before = await listed()
            const memory = async () =>
              (
                await rows(conn, "SELECT sum(memory_usage_bytes)::BIGINT AS m FROM duckdb_memory()")
              )[0].m
            const memoryBefore = await memory()
            const macroNames = async () =>
              (
                await rows(
                  conn,
                  "SELECT DISTINCT function_name FROM duckdb_functions() WHERE function_type IN ('macro', 'table_macro')",
                )
              ).map((r) => r.function_name)
            const macrosBeforeNames = new Set(await macroNames())
            const macroCount = async () =>
              (
                await rows(
                  conn,
                  "SELECT count(*)::INTEGER AS n FROM duckdb_functions() WHERE function_type IN ('macro', 'table_macro')",
                )
              )[0].n
            const macrosBefore = await macroCount()

            // The client's view of the database, recording what it opens and registers.
            const opened = []
            const closed = []
            const registeredNames = []
            const dropped = []
            // GTFS_VALIDATION_MEMORY_TRACE: DuckDB's buffer memory after each of the run's queries.
            const memoryTrace = {
              queries: 0,
              peakBytes: 0,
              peakAt: null,
              peakTags: null,
              failedAt: null,
              usedAfterFailure: null,
            }
            const traceQuery = async (sql) => {
              const used = await memory()
              memoryTrace.queries++
              if (used > memoryTrace.peakBytes) {
                memoryTrace.peakBytes = used
                memoryTrace.peakAt = String(sql).replace(/\s+/g, " ").slice(0, 160)
                memoryTrace.peakTags = await rows(
                  conn,
                  "SELECT tag, memory_usage_bytes::BIGINT AS bytes FROM duckdb_memory() WHERE memory_usage_bytes > 0 ORDER BY 2 DESC",
                )
              }
            }
            const tracked = {
              connect: async () => {
                const c = await db.connect()
                opened.push(c)
                if (trace) {
                  const query = c.query.bind(c)
                  c.query = async (sql) => {
                    let result
                    try {
                      result = await query(sql)
                    } catch (error) {
                      // The statement that failed (out of memory) and the memory right after it failed.
                      memoryTrace.failedAt ??= String(sql).replace(/\s+/g, " ").slice(0, 300)
                      memoryTrace.usedAfterFailure ??= await memory().catch(() => null)
                      throw error
                    }
                    await traceQuery(sql)
                    return result
                  }
                }
                const close = c.close.bind(c)
                c.close = async () => {
                  await close()
                  closed.push(opened.indexOf(c))
                }
                return c
              },
              registerFileBuffer: (name, buffer) => {
                registeredNames.push(name)
                return db.registerFileBuffer(name, buffer)
              },
              registerFileBlob: (name, blob) => {
                registeredNames.push(name)
                return db.registerFileHandle(
                  name,
                  blob,
                  duckdb.DuckDBDataProtocol.BROWSER_FILEREADER,
                  true,
                )
              },
              dropFile: (name) => {
                dropped.push(name)
                return db.dropFile(name)
              },
            }
            const sizes = {}
            const feed = {
              label: "feed.zip",
              files: await Promise.all(
                files.map(async (name) => {
                  const head = await fetch(`/feed/${name}`, { method: "HEAD" })
                  sizes[name] = Number(head.headers.get("content-length"))
                  return { name, sizeBytes: sizes[name] }
                }),
              ),
              read: async (name) =>
                new Uint8Array(await (await fetch(`/feed/${name}`)).arrayBuffer()),
              blob: async (name) => await (await fetch(`/feed/${name}`)).blob(),
            }
            const started = performance.now()
            // While the rules run, the run's files are listed under its directory.
            let during = null
            const outcome = await validation.validateGTFSFeed(tracked, feed, {
              date,
              includeNotices: true,
              resolveRowKeys: true,
              warn: (message, detail) => console.log(`WARN:${message} ${detail ?? ""}`),
              ...(limit ? { stopTimesLimitBytes: limit } : {}),
              ...(budget ? { memoryBudgetBytes: budget } : {}),
              onProgress: (p) => {
                console.log(`PROGRESS:${JSON.stringify(p)}`)
                if (p.stage === "validate" && !during) {
                  const dir = registeredNames[0].split("/")[0]
                  during = db
                    .globFiles(`${dir}/*`)
                    .then((list) => list.map((f) => f.fileName).sort())
                }
              },
            })
            const seconds = Math.round(performance.now() - started) / 1000
            const after = await listed()
            const dir = registeredNames[0]?.split("/")[0]
            const afterInDir = (await db.globFiles(`${dir}/*`)).map((f) => f.fileName)

            // Querying a closed DuckDB-WASM connection traps the module, so closing is shown by the
            // close call having resolved and by the buffer memory its TEMP tables held being freed.
            const memoryAfter = await memory()
            const appTable = await rows(conn, "SELECT v FROM app_marker")
            const fresh = await db.connect()
            const leftover = await rows(
              fresh,
              "SELECT table_name, temporary FROM duckdb_tables() WHERE table_name LIKE 'gtfs_v%'",
            )
            await fresh.close()
            const importerFile = new TextDecoder().decode(await db.copyFileToBuffer("stops.txt"))
            // The validator's macros are catalog entries, not per-connection: recorded, not asserted.
            const macrosAdded = (await macroCount()) - macrosBefore
            const macroNamesAdded = (await macroNames()).filter((n) => !macrosBeforeNames.has(n))

            // A memory trace measures the validation, not this harness's report files: a feed with
            // millions of notices (Paris) would otherwise end the page while the report and the
            // CSV are built and sent back.
            const report =
              outcome.status === "complete" && !trace
                ? validation.buildReport(
                    outcome.summary,
                    outcome.notices,
                    outcome.label,
                    outcome.date,
                  )
                : null
            const csv =
              outcome.status === "complete" && !trace
                ? validation.renderNoticesCsv(outcome.summary, outcome.notices)
                : null
            return {
              engine,
              sizes,
              seconds,
              outcome: { ...outcome, notices: undefined },
              noticeCount: outcome.notices?.length ?? null,
              rowKeyed: (trace ? [] : (outcome.notices ?? []))
                .filter((n) => n.rowKey)
                .map(({ code, filename, csvRowNumber, rowKey }) => ({
                  code,
                  filename,
                  csvRowNumber,
                  rowKey,
                })),
              report,
              csv,
              before,
              after,
              during: await during,
              afterInDir,
              registeredNames,
              dropped,
              connectionsOpened: opened.length,
              closed,
              memoryBefore,
              memoryAfter,
              appTable,
              leftover,
              importerFile,
              macrosAdded,
              macroNamesAdded,
              ...(trace ? { memoryTrace } : {}),
            }
          } finally {
            await db.terminate()
            worker.terminate()
          }
        },
        { variant, repository, files, date, limit, trace, budget },
      )
      // A tab that runs out of WebAssembly memory ends the evaluation: the run is still recorded
      // (its peak memory and the error), and fails below.
      out = await evaluated.catch((error) => ({ crashed: String(error?.message ?? error) }))
    } finally {
      sampling = false
      await sampler
      await browser?.close()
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

    const peak = samples.reduce((m, [, value]) => Math.max(m, value), 0)
    const summary = {
      feedDir,
      staged,
      variant,
      date,
      files,
      ...out,
      report: undefined,
      csv: undefined,
      warnings,
      progressEvents: progress.length,
      progressStages: [...new Set(progress.map((p) => p.stage))],
      peakBrowserRssGiB: +(peak / 1024 ** 3).toFixed(3),
      wallS: (Date.now() - t0) / 1000,
    }
    if (outDir) {
      await writeFile(join(outDir, "result.json"), `${JSON.stringify(summary, null, 2)}\n`)
      await writeFile(join(outDir, "progress.json"), `${JSON.stringify(progress, null, 2)}\n`)
      if (out?.report) {
        await writeFile(join(outDir, "report.json"), `${JSON.stringify(out.report, null, 2)}\n`)
      }
      if (out?.csv) await writeFile(join(outDir, "notices.csv"), out.csv)
      await writeFile(
        join(outDir, "samples.csv"),
        `t,rss\n${samples.map((s) => s.join(",")).join("\n")}\n`,
      )
    }
    console.log(JSON.stringify({ ...summary, outcome: { ...summary.outcome, summary: undefined } }))

    assert.ok(out.outcome, `the page ended before the validation did: ${out.crashed}`)
    assert.equal(out.outcome.status, "complete", out.outcome.message)
    if (env.GTFS_VALIDATION_MODE) assert.equal(out.outcome.mode, env.GTFS_VALIDATION_MODE)
    assert.equal(
      out.noticeCount,
      out.outcome.summary.reduce((sum, row) => sum + row.totalNotices, 0),
      "the summary counts every notice",
    )
    if (env.GTFS_VALIDATION_EXPECTED) {
      const expected = JSON.parse(await readFile(env.GTFS_VALIDATION_EXPECTED, "utf8"))
      assert.deepEqual(
        out.outcome.summary.map((row) => [row.severity, row.code, row.totalNotices]),
        expected.summary.map((row) => [row.severity, row.code, row.total_notices]),
      )
      assert.equal(out.noticeCount, expected.noticeCount)
    }

    assert.deepEqual(warnings, [], "no row key query failed")

    // Row keys: every expected {code, filename, csvRowNumber, rowKey} is among the notices'.
    if (env.GTFS_VALIDATION_EXPECTED_ROWKEYS) {
      const wanted = JSON.parse(await readFile(env.GTFS_VALIDATION_EXPECTED_ROWKEYS, "utf8"))
      assert.ok(wanted.length > 0, "the expected row keys are not empty")
      for (const entry of wanted) {
        const hit = out.rowKeyed.find(
          (n) =>
            n.code === entry.code &&
            n.filename === entry.filename &&
            n.csvRowNumber === entry.csvRowNumber,
        )
        // "optional": numbering that may drift (a multi-line value); no key is fine, a wrong key is not.
        if (entry.absent) {
          // Numbering that drifts (physical lines after a multi-line value): no key, never a wrong one.
          assert.equal(
            hit,
            undefined,
            `no row key for ${entry.code} ${entry.filename}:${entry.csvRowNumber}`,
          )
          continue
        }
        if (!hit && entry.optional) continue
        assert.ok(
          hit,
          `a row-keyed ${entry.code} notice at ${entry.filename}:${entry.csvRowNumber}`,
        )
        assert.deepEqual(
          hit.rowKey,
          entry.rowKey,
          `${entry.code} ${entry.filename}:${entry.csvRowNumber}`,
        )
      }
    }

    // Registered under the run's own directory, and every one of them dropped.
    // (A file is registered again after the rules when notices need its raw rows.)
    assert.ok(out.registeredNames.length >= files.length)
    const dir = out.registeredNames[0].split("/")[0]
    assert.match(dir, /^gtfs-validate-[a-z0-9]+-\d+$/)
    const initial = files.map((name) => `${dir}/${name}`)
    assert.deepEqual(out.registeredNames.slice(0, files.length), initial)
    for (const again of out.registeredNames.slice(files.length)) assert.ok(initial.includes(again))
    assert.deepEqual([...out.dropped].sort(), [...out.registeredNames].sort())
    assert.deepEqual(out.during, [...initial].sort(), "the files were registered")
    assert.deepEqual(out.afterInDir, [], "no registered file is left")
    assert.deepEqual(out.after, out.before, "the importer's file is kept")
    assert.equal(out.importerFile, "stop_id\nimporter\n")

    // One connection, closed; its TEMP tables gone; the app's table untouched.
    assert.equal(out.connectionsOpened, 1)
    assert.deepEqual(out.closed, [0], "the validation connection is closed")
    assert.ok(
      out.memoryAfter <= out.memoryBefore + 4 * 1024 ** 2,
      `buffer memory is back to where it was (${out.memoryBefore} -> ${out.memoryAfter} bytes)`,
    )
    assert.deepEqual(out.leftover, [])
    assert.deepEqual(out.appTable, [{ v: 42 }])

    // Progress: registration, then validation, then notices.
    assert.deepEqual(summary.progressStages, ["prepare", "register", "validate", "notices"])
    // A traced run builds no report files (see trace above).
    if (out.csv !== null) {
      assert.match(out.csv.split("\r\n")[0], /^code,severity,filename,csv_row_number,notice$/)
      assert.equal(out.csv.split("\r\n").length - 2, out.noticeCount)
    }
  },
)
