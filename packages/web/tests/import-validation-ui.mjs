// Clicks through "Import with validation" in the real web app (Vite dev server, headless Chromium) and
// saves screenshots for visual review. Not part of `yarn test`: it needs a staged gtfs extension
// repository with validation and feed zips.
//
//   GTFS_VALIDATION_REPOSITORY=<staged repo> GTFS_VALIDATION_ZIP=<feed.zip> \
//     [GTFS_VALIDATION_LARGE_ZIP=<zip with stop_times.txt over the limit>] \
//     [GTFS_VALIDATION_CANCEL_ZIP=<a zip slow enough to cancel; default GTFS_VALIDATION_ZIP>] \
//     [GTFS_CHROMIUM=<exe>] \
//     node packages/web/tests/import-validation-ui.mjs <new out dir>
//
// Scenarios: (1) validate, report dialog, both downloads, Import feed, imported app; (2) Cancel during
// validation returns to the importer and no report appears; (3) with GTFS_VALIDATION_LARGE_ZIP, the
// size guard's dialog. Writes <out>/result.json, screenshots and the downloaded report files.
import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer as httpServer } from "node:http"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const env = process.env
const staged = env.GTFS_VALIDATION_REPOSITORY
const zip = env.GTFS_VALIDATION_ZIP
const outDir = process.argv[2] && resolve(process.argv[2])
assert.ok(
  staged && zip && outDir,
  "set GTFS_VALIDATION_REPOSITORY, GTFS_VALIDATION_ZIP and pass an out dir",
)
await mkdir(outDir, { recursive: false })

const webRoot = fileURLToPath(new URL("..", import.meta.url))
const { chromium } = await import("@playwright/test")
const { createServer } = await import("vite")

const requests = []
const repo = httpServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*")
  requests.push(req.url)
  const match = /^\/v1\.4\.3\/wasm_(eh|mvp)\/gtfs\.duckdb_extension\.wasm$/.exec(req.url)
  if (!match) {
    res.writeHead(404)
    res.end()
    return
  }
  res.setHeader("Content-Type", "application/wasm")
  res.end(await readFile(join(staged, `v1.4.3/wasm_${match[1]}/gtfs.duckdb_extension.wasm`)))
})
await new Promise((r) => repo.listen(0, "127.0.0.1", r))
process.env.VITE_GTFS_EXTENSION_REPOSITORY = `http://127.0.0.1:${repo.address().port}`
process.env.VITE_GTFS_ALLOW_UNSIGNED_EXTENSIONS = "true"
process.chdir(webRoot)
const server = await createServer({
  configFile: join(webRoot, "vite.config.ts"),
  server: { host: "127.0.0.1", port: 0 },
  logLevel: "warn",
})

const result = { zip, steps: [], errors: [], console: [] }
const step = (name, data = {}) => {
  result.steps.push({ name, t: Date.now(), ...data })
  console.log(`STEP ${name} ${JSON.stringify(data)}`)
}
let browser
try {
  await server.listen()
  const app = `http://127.0.0.1:${server.httpServer.address().port}/`
  browser = await chromium.launch({
    headless: true,
    ...(env.GTFS_CHROMIUM ? { executablePath: env.GTFS_CHROMIUM } : {}),
  })
  const context = await browser.newContext({
    viewport: { width: 1280, height: 900 },
    acceptDownloads: true,
  })
  const page = await context.newPage()
  page.on("pageerror", (error) => result.errors.push(String(error)))
  page.on("console", (message) => {
    if (message.type() === "error") result.console.push(message.text())
  })

  const shot = async (name) => {
    await page.screenshot({ path: join(outDir, `${name}.png`) })
    step(`screenshot ${name}`)
  }
  const validateButton = page.getByRole("button", { name: "Import with validation" })
  const ready = async () => {
    await validateButton.waitFor({ timeout: 120_000 })
    // The app loads gtfs into its database at start; wait for that before validating.
    const start = Date.now()
    while (!requests.some((url) => url.includes("gtfs.duckdb_extension"))) {
      if (Date.now() - start > 120_000) throw new Error("the app never loaded the gtfs extension")
      await page.waitForTimeout(250)
    }
    await page.waitForTimeout(1500)
  }
  const pick = (file) => page.locator('[data-testid="validated-upload-input"]').setInputFiles(file)

  await page.goto(app)
  await ready()
  await shot("01-importer")

  // (2) Cancel during validation: back to the importer, and no report opens afterwards.
  await pick(env.GTFS_VALIDATION_CANCEL_ZIP || zip)
  const cancel = page.getByRole("button", { name: "Cancel" })
  await cancel.waitFor({ timeout: 30_000 })
  await shot("02-cancel-progress")
  await cancel.click()
  await validateButton.waitFor({ timeout: 30_000 })
  await page.waitForTimeout(8000)
  const reportAfterCancel = await page.getByRole("dialog").count()
  assert.equal(reportAfterCancel, 0, "no report after cancel")
  step("cancel returned to the importer", {
    announcement: await page.locator('[role="status"][aria-live="polite"]').textContent(),
  })
  await shot("03-after-cancel")

  // (3) The size guard.
  if (env.GTFS_VALIDATION_LARGE_ZIP) {
    await pick(env.GTFS_VALIDATION_LARGE_ZIP)
    const dialog = page.getByRole("dialog", { name: "Validation report" })
    await dialog.waitFor({ timeout: 60_000 })
    const alert = await dialog.getByRole("alert").textContent()
    assert.match(alert, /stop_times\.txt is [\d.]+ MB, over the [\d.]+ MB limit/)
    assert.match(alert, /gtfs-tools validate /)
    assert.ok(await dialog.getByRole("button", { name: "Import feed" }).isVisible())
    step("size guard", { alert })
    await page.waitForTimeout(400)
    await shot("04-size-guard")
    await page.keyboard.press("Escape")
    await dialog.waitFor({ state: "detached", timeout: 10_000 })
    await page.waitForTimeout(200)
    // Focus goes back to the button that started the validation, not to the page.
    const focused = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? null)
    step("size guard closed", { focused })
    assert.equal(focused, "Import with validation", "focus returns to Import with validation")
  }

  // (1) Validate, read the report, download both files, import.
  await pick(zip)
  await cancel.waitFor({ timeout: 30_000 })
  const progressText = await page.locator("p[title]").first().textContent()
  await shot("05-progress")
  const dialog = page.getByRole("dialog", { name: "Validation report" })
  await dialog.waitFor({ timeout: 300_000 })
  await page.waitForTimeout(400)
  const focusInside = await page.evaluate(
    () => !!document.activeElement?.closest('[role="dialog"]'),
  )
  const rows = await dialog
    .locator("tbody tr")
    .evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((td) => td.textContent.trim())))
  const counts = await dialog
    .getByRole("list", { name: "Notices by severity" })
    .locator("li")
    .allTextContents()
  const announcement = await page.locator('[role="status"][aria-live="polite"]').textContent()
  step("report", { progressText, focusInside, rows, counts, announcement })
  assert.ok(focusInside, "focus moves into the dialog")
  assert.ok(rows.length > 0)
  await shot("06-report")

  const save = async (name) => {
    const [download] = await Promise.all([
      page.waitForEvent("download"),
      dialog.getByRole("button", { name }).click(),
    ])
    const path = join(outDir, download.suggestedFilename())
    await download.saveAs(path)
    step(`download ${name}`, { file: basename(path) })
    return readFile(path, "utf8")
  }
  const report = JSON.parse(await save("Download report (JSON)"))
  const csv = await save("Download notices (CSV)")
  const total = report.notices.reduce((sum, row) => sum + row.totalNotices, 0)
  assert.equal(report.summary.validator, "gtfs DuckDB extension")
  assert.equal(report.summary.gtfsInput, basename(zip))
  assert.equal(csv.split("\r\n").length - 2, total)
  assert.equal(
    report.notices.reduce((sum, row) => sum + row.sampleNotices.length, 0),
    total,
  )
  result.report = { summary: report.summary, codes: report.notices.length, notices: total }

  await dialog.getByRole("button", { name: "Import feed" }).click()
  await page.waitForURL((url) => url.pathname !== "/", { timeout: 300_000 })
  await page.waitForTimeout(6000)
  step("imported", { url: page.url() })
  await shot("07-imported")
} catch (error) {
  result.failure = String(error?.stack || error)
  try {
    await browser
      ?.contexts()[0]
      ?.pages()[0]
      ?.screenshot({ path: join(outDir, "failure.png") })
  } catch {}
} finally {
  await writeFile(join(outDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`)
  await browser?.close()
  await server.close()
  await new Promise((r) => {
    repo.close(r)
    repo.closeAllConnections()
  })
}
console.log(
  JSON.stringify({ failure: result.failure ?? null, errors: result.errors, report: result.report }),
)
process.exit(result.failure ? 1 : 0)
