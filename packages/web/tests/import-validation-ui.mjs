// Clicks through the browser import (which validates first), the header's Validation status item,
// the Validation status page and the report a failed import opens, in the real web app (Vite dev
// server, headless Chromium), and saves screenshots for visual review. Not part of `yarn test`: it
// needs a staged gtfs extension repository with validation and the broken-feed zips.
//
//   GTFS_VALIDATION_REPOSITORY=<staged repo> GTFS_STATUS_FEEDS=<dir with bart-*.zip> \
//     [GTFS_VALIDATION_LARGE_ZIP=<zip with stop_times.txt over the 75 MB limit>] \
//     [GTFS_CHROMIUM=<exe>] \
//     node packages/web/tests/import-validation-ui.mjs <new out dir>
//
// The page clock is fixed at 2026-12-01 12:00 local time, so the date rules (expired_calendar) give
// the counts below. Scenarios:
//   1 bart-ok.zip: "Validating" progress, the app opens, Validation status shows the warning badge
//     146 and fits the header at 1280x800 and 1024x768; the Validation status page (Errors 0,
//     Warnings 146, Infos 45, 7 codes), both downloads, a reload on /status
//   2 bart-stops-no-stop-id.zip: "GTFS import failed", the report opens by itself, Close, View
//     validation report reopens it
//   3 bart-stops-extra-cell.zip: the same, with invalid_row_length 289
//   4 bart-no-stops.zip: "File Validation Error", the report with missing_required_file, no import
//   5 bart-stops-header-only.zip: imports (BART's routes are there) and opens the app; the badge
//     81,020 fits the header (1280x800, 1024x768, light and dark; mobile sheet 390x844) and the
//     Validation status page lists foreign_key_violation 81,020
//   6 Skip validation on bart-ok.zip: the app opens, the Validation status page says skipped, no
//     badge
//   7 GTFS_VALIDATION_LARGE_ZIP: too-large, then the import goes on as its plan says
//   8 mobile 390x844: the sheet's Validation status item and badge
//   9 the Validation status page in the dark theme; the header at 1280x800 and 1024x768
// Writes <out>/result.json, the screenshots and the downloaded report files.
import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer as httpServer } from "node:http"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const env = process.env
const staged = env.GTFS_VALIDATION_REPOSITORY
const feeds = env.GTFS_STATUS_FEEDS
const outDir = process.argv[2] && resolve(process.argv[2])
assert.ok(
  staged && feeds && outDir,
  "set GTFS_VALIDATION_REPOSITORY, GTFS_STATUS_FEEDS and pass a new out dir",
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

const DAY = new Date(2026, 11, 1, 12, 0, 0)
const BART_CODES = [
  "expired_calendar",
  "same_name_and_description_for_stop",
  "stop_without_stop_time",
  "stops_too_close",
  "unused_shape",
  "trip_headsign_matches_intermediate_stop",
  "unknown_column",
]
const feed = (name) => join(feeds, name)

const result = { feeds, date: DAY.toString(), scenarios: [], errors: [], console: [] }
const log = (line) => console.log(line)
let browser
let app

// One browser context per scenario (fresh sessionStorage and private storage); 1, 8 and 9 share one.
const openApp = async (viewport = { width: 1280, height: 900 }) => {
  const context = await browser.newContext({ viewport, acceptDownloads: true })
  const page = await context.newPage()
  page.on("pageerror", (error) => result.errors.push(String(error)))
  page.on("console", (message) => {
    if (message.type() === "error") result.console.push(message.text().slice(0, 500))
  })
  await page.clock.setFixedTime(DAY)
  const seen = requests.length
  await page.goto(app)
  await page.getByRole("button", { name: "Upload GTFS Zip File" }).waitFor({ timeout: 180_000 })
  // The app loads gtfs into its database at start; wait for that before importing.
  for (let waited = 0; !requests.slice(seen).some((url) => url.includes("gtfs.duckdb")); ) {
    if ((waited += 250) > 180_000) throw new Error("the app never loaded the gtfs extension")
    await page.waitForTimeout(250)
  }
  await page.waitForTimeout(1500)
  return { context, page }
}

const upload = (page, path) => page.locator('input[type="file"]').setInputFiles(path)

const stored = (page) =>
  page.evaluate(() => {
    const text = sessionStorage.getItem("gtfs_validation_status")
    if (!text) return null
    const value = JSON.parse(text)
    return {
      label: value.label,
      status: value.outcome.status,
      counts: value.outcome.counts ?? null,
      skipped: value.skipped ?? false,
      importError: value.importError ?? null,
      noticesDropped: value.noticesDropped ?? false,
      message: value.outcome.message ?? null,
    }
  })

const tableRows = (scope) =>
  scope
    .locator("tbody tr")
    .evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((td) => td.textContent.trim())))

const severityCounts = async (scope) =>
  Object.fromEntries(
    (
      await scope
        .getByRole("list", { name: "Notices by severity" })
        .locator("li")
        .evaluateAll((lis) =>
          lis.map((li) => [li.children[1].textContent.trim(), li.children[0].textContent.trim()]),
        )
    ).map(([label, count]) => [label, count]),
  )

const ITEM_NAME = /^Validation status: /
const statusLink = (scope) => scope.getByRole("link", { name: ITEM_NAME })

const waitForApp = async (page) => {
  await page.waitForURL((url) => url.pathname !== "/", { timeout: 300_000 })
  await statusLink(page).waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)
}

// The item's visible text without its icon and badge, and whether it fits: one line, nothing
// clipped, inside the viewport (or the sheet), not overlapping the item before it (Export).
const itemLayout = (link) =>
  link.evaluate((el) => {
    const copy = el.cloneNode(true)
    copy.querySelector('[data-testid="status-badge"]')?.remove()
    const text = copy.textContent.replace("📋", "").trim()
    const box = el.getBoundingClientRect()
    const badge = el.querySelector('[data-testid="status-badge"]')?.getBoundingClientRect()
    const label = [...el.childNodes].find((node) => node.textContent.includes("Validation status"))
    const range = document.createRange()
    range.selectNodeContents(label)
    const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size
    const previous = el.previousElementSibling?.getBoundingClientRect()
    const container = el.closest('[role="dialog"]')?.getBoundingClientRect() ?? {
      left: 0,
      right: document.documentElement.clientWidth,
    }
    return {
      text,
      lines,
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      badgeInside: !badge || (badge.left >= box.left && badge.right <= box.right + 0.5),
      clipped: el.scrollWidth > el.clientWidth + 1,
      inside: box.left >= container.left - 0.5 && box.right <= container.right + 0.5,
      overlapsPrevious: Boolean(
        previous &&
        previous.bottom > box.top &&
        previous.top < box.bottom &&
        previous.right > box.left + 0.5,
      ),
      pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  })

const assertFits = (layout, where) => {
  assert.equal(layout.text, "Validation status", `${where}: visible text`)
  assert.equal(layout.lines, 1, `${where}: one line`)
  assert.ok(!layout.clipped, `${where}: not clipped`)
  assert.ok(layout.badgeInside, `${where}: badge inside the item`)
  assert.ok(layout.inside, `${where}: inside the viewport`)
  assert.ok(!layout.overlapsPrevious, `${where}: no overlap with Export`)
}

// The desktop header at 1280x800 and 1024x768: the item's layout and a screenshot of the header.
const desktopHeaders = async (page, shot, prefix, theme) => {
  const layouts = {}
  for (const [width, height] of [
    [1280, 800],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(400)
    const link = statusLink(page)
    const layout = await itemLayout(link)
    layouts[`${width}x${height}`] = layout
    assertFits(layout, `${theme} ${width}x${height}`)
    await shot(page, `${prefix}-header-${width}-${theme}`, { x: 0, y: 0, width, height: 160 })
  }
  return layouts
}

const scenario = async (name, run) => {
  const entry = { name, passed: false, screenshots: [], notes: "", data: {} }
  result.scenarios.push(entry)
  const shot = async (page, file, clip) => {
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(outDir, `${file}.png`), ...(clip ? { clip } : {}) })
    entry.screenshots.push(join(outDir, `${file}.png`))
  }
  log(`SCENARIO ${name}`)
  let context
  try {
    context = await run({ entry, shot })
    entry.passed = true
  } catch (error) {
    entry.failure = String(error?.stack || error)
    log(`  FAILED ${entry.failure.split("\n")[0]}`)
    try {
      const page = browser.contexts().at(-1)?.pages()[0]
      if (page) await shot(page, `${name.split(" ")[0]}-failure`)
    } catch {}
  } finally {
    log(`  ${entry.passed ? "PASS" : "FAIL"} ${JSON.stringify(entry.data)}`)
  }
  return context
}

// A failed import: the importer's error, the report opening by itself with the import alert, Close,
// then View validation report.
const failedImport = async ({ entry, shot }, prefix, zip, { errorTitle, code, count }) => {
  const { context, page } = await openApp()
  await upload(page, feed(zip))
  const dialog = page.getByRole("dialog", { name: "Validation report" })
  await dialog.waitFor({ timeout: 180_000 })
  await page.waitForTimeout(500)
  const alert = await dialog.getByRole("alert").first().textContent()
  const rows = await tableRows(dialog)
  const description = await dialog.locator("p").first().textContent()
  entry.data = { alert, rows, description, stored: await stored(page) }
  assert.match(alert, new RegExp(`^${errorTitle}: this feed could not be imported\\.`))
  assert.match(description, new RegExp(`^${zip.replace(/\./g, "\\.")}, checked against`))
  assert.match(description, /for service on 2026-12-01\./)
  const row = rows.find((cells) => cells[1] === code)
  assert.ok(row, `${code} in the report`)
  if (count) assert.equal(row[2], count)
  assert.equal(await dialog.getByRole("button", { name: "Import feed" }).count(), 0)
  assert.equal(await page.getByText("You can still import the feed.").count(), 0)
  await shot(page, `${prefix}-report`)

  await dialog.getByRole("button", { name: "Close" }).click()
  await dialog.waitFor({ state: "detached", timeout: 10_000 })
  await page.waitForTimeout(300)
  assert.ok(await page.getByText(errorTitle, { exact: true }).first().isVisible())
  const focused = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? null)
  entry.data.focusAfterClose = focused
  assert.equal(focused, "View validation report")
  assert.equal(new URL(page.url()).pathname, "/")
  await shot(page, `${prefix}-importer`)

  await page.getByRole("button", { name: "View validation report" }).click()
  await dialog.waitFor({ timeout: 10_000 })
  assert.ok(await dialog.getByText(code, { exact: true }).isVisible())
  // Escape from inside the dialog closes it, also while scenario 1's map keeps the shared
  // renderer busy (Radix alone drops that key until its layer re-renders after opening).
  await page.waitForFunction(() =>
    document.querySelector('[role="dialog"]')?.contains(document.activeElement),
  )
  await page.keyboard.press("Escape")
  await dialog.waitFor({ state: "detached", timeout: 10_000 })
  return { context, page }
}

try {
  await server.listen()
  app = `http://127.0.0.1:${server.httpServer.address().port}/`
  browser = await chromium.launch({
    headless: true,
    ...(env.GTFS_CHROMIUM ? { executablePath: env.GTFS_CHROMIUM } : {}),
  })

  let shared
  await scenario(
    "1 bart-ok upload, badge, header fit, Validation status page, downloads, reload",
    async (s) => {
      shared = await openApp()
      const { page } = shared
      await upload(page, feed("bart-ok.zip"))
      await page.waitForFunction(
        () =>
          [...document.querySelectorAll("p[title]")].some((p) =>
            p.textContent.startsWith("Validating bart-ok.zip: "),
          ),
        null,
        { timeout: 60_000, polling: 50 },
      )
      const progressText = await page.locator("p[title]").first().textContent()
      const skipVisible = await page.getByRole("button", { name: "Skip validation" }).isVisible()
      await s.shot(page, "1-progress")
      await waitForApp(page)
      const link = statusLink(page)
      const label = await link.getAttribute("aria-label")
      const badge = await link.locator('[data-testid="status-badge"]').textContent()
      s.entry.data = { progressText, skipVisible, url: page.url(), label, badge }
      assert.ok(skipVisible, "Skip validation beside Cancel while validating")
      assert.equal(label, "Validation status: 0 errors, 146 warnings")
      assert.equal(badge, "146")
      await s.shot(page, "1-app-header")
      s.entry.data.layout = await desktopHeaders(page, s.shot, "1", "light")
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.waitForTimeout(300)

      await link.click()
      await page.waitForURL((url) => url.pathname.startsWith("/status"))
      await page.getByRole("heading", { name: "Validation status" }).waitFor()
      await page.waitForTimeout(500)
      const counts = await severityCounts(page)
      const rows = await tableRows(page)
      const intro = await page.getByText(/^Validation report for /).textContent()
      s.entry.data.counts = counts
      s.entry.data.codes = rows.map((cells) => cells[1])
      s.entry.data.intro = intro
      assert.deepEqual(counts, { Errors: "0", Warnings: "146", Infos: "45" })
      assert.deepEqual([...s.entry.data.codes].sort(), [...BART_CODES].sort())
      assert.equal(intro, "Validation report for bart-ok.zip, for service on 2026-12-01.")
      s.entry.data.linkActive = await link.evaluate((el) => el.className.includes("bg-primary "))
      assert.ok(s.entry.data.linkActive, "the Validation status item is active on /status")
      await s.shot(page, "1-status-page")

      const save = async (name) => {
        const [download] = await Promise.all([
          page.waitForEvent("download"),
          page.getByRole("button", { name }).click(),
        ])
        const path = join(outDir, download.suggestedFilename())
        await download.saveAs(path)
        return { file: download.suggestedFilename(), text: await readFile(path, "utf8") }
      }
      const json = await save("Download report (JSON)")
      const csv = await save("Download notices (CSV)")
      const report = JSON.parse(json.text)
      const total = report.notices.reduce((sum, row) => sum + row.totalNotices, 0)
      s.entry.data.downloads = [json.file, csv.file]
      s.entry.data.report = {
        summary: report.summary,
        codes: report.notices.length,
        notices: total,
      }
      assert.equal(json.file, "bart-ok-validation-report.json")
      assert.equal(csv.file, "bart-ok-validation-notices.csv")
      assert.equal(report.summary.gtfsInput, "bart-ok.zip")
      assert.equal(report.summary.dateForValidation, "2026-12-01")
      assert.deepEqual(report.summary.counts, { errors: 0, warnings: 146, infos: 45 })
      assert.ok(csv.text.startsWith("code,severity,filename,csv_row_number,notice"))
      assert.equal(csv.text.split("\r\n").length - 2, total)

      await page.reload()
      await page.getByRole("heading", { name: "Validation status" }).waitFor({ timeout: 120_000 })
      await page.getByRole("list", { name: "Notices by severity" }).waitFor({ timeout: 60_000 })
      await page.waitForTimeout(1500)
      s.entry.data.afterReload = {
        url: page.url(),
        counts: await severityCounts(page),
        stored: await stored(page),
        downloadsEnabled: await page
          .getByRole("button", { name: "Download report (JSON)" })
          .isEnabled(),
      }
      assert.ok(new URL(page.url()).pathname.startsWith("/status"))
      assert.deepEqual(s.entry.data.afterReload.counts, {
        Errors: "0",
        Warnings: "146",
        Infos: "45",
      })
      await s.shot(page, "1-status-after-reload")
      return shared.context
    },
  )

  await scenario("2 bart-stops-no-stop-id: import fails, report opens", async (s) => {
    const { context } = await failedImport(s, "2", "bart-stops-no-stop-id.zip", {
      errorTitle: "GTFS import failed",
      code: "missing_required_column",
      count: "1",
    })
    await context.close()
  })

  await scenario("3 bart-stops-extra-cell: import fails, report opens", async (s) => {
    const { context } = await failedImport(s, "3", "bart-stops-extra-cell.zip", {
      errorTitle: "GTFS import failed",
      code: "invalid_row_length",
      count: "289",
    })
    await context.close()
  })

  await scenario("4 bart-no-stops: File Validation Error, report, nothing imported", async (s) => {
    const { context, page } = await failedImport(s, "4", "bart-no-stops.zip", {
      errorTitle: "File Validation Error",
      code: "missing_required_file",
      count: "1",
    })
    const message = await page.evaluate(() => sessionStorage.getItem("gtfs_import_error_message"))
    const initialized = await page.evaluate(() => sessionStorage.getItem("gtfs_data_initialized"))
    s.entry.data.message = message
    s.entry.data.initialized = initialized
    assert.equal(message, "Validation failed:\nMissing required file: stops.txt")
    assert.notEqual(initialized, "true")
    await context.close()
  })

  // The import of a stops.txt with only its header succeeds: BART's routes are there, so the app
  // opens on Routes as it does today (the "no stations or stops found" error needs no stations,
  // stops and routes). The report is on the Validation status page.
  await scenario(
    "5 bart-stops-header-only: imports (routes), 5-digit badge fits, the page shows the errors",
    async (s) => {
      const { context, page } = await openApp()
      await upload(page, feed("bart-stops-header-only.zip"))
      await waitForApp(page)
      const link = statusLink(page)
      s.entry.data = {
        url: page.url(),
        label: await link.getAttribute("aria-label"),
        badge: await link.locator('[data-testid="status-badge"]').textContent(),
        dialogs: await page.getByRole("dialog", { name: "Validation report" }).count(),
      }
      assert.match(s.entry.data.label, /^Validation status: 81,020 errors, [\d,]+ warnings?$/)
      assert.equal(s.entry.data.badge, "81,020")
      assert.equal(s.entry.data.dialogs, 0)
      await s.shot(page, "5-app-header")
      s.entry.data.layout = { light: await desktopHeaders(page, s.shot, "5", "light") }
      await page.getByTitle("Switch to dark mode").first().click()
      await page.waitForFunction(() => document.documentElement.classList.contains("dark"))
      s.entry.data.layout.dark = await desktopHeaders(page, s.shot, "5", "dark")
      await page.getByTitle("Switch to light mode").first().click()
      await page.waitForFunction(() => !document.documentElement.classList.contains("dark"))

      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(500)
      await page.locator("button.sm\\:hidden").click()
      const sheet = page.getByRole("dialog")
      await sheet.waitFor()
      await page.waitForTimeout(500)
      s.entry.data.layout.mobile = await itemLayout(statusLink(sheet))
      assertFits(s.entry.data.layout.mobile, "mobile sheet 81,020")
      await s.shot(page, "5-mobile-sheet")
      await page.keyboard.press("Escape")
      await sheet.waitFor({ state: "detached" })
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.waitForTimeout(300)

      await link.click()
      await page.getByRole("heading", { name: "Validation status" }).waitFor()
      await page.getByRole("list", { name: "Notices by severity" }).waitFor()
      await page.waitForTimeout(500)
      const rows = await tableRows(page)
      s.entry.data.rows = rows
      s.entry.data.counts = await severityCounts(page)
      assert.deepEqual(
        rows.find((cells) => cells[1] === "foreign_key_violation"),
        ["Error", "foreign_key_violation", "81,020"],
      )
      await s.shot(page, "5-status-page")
      s.entry.notes =
        "imported (routes only); no import error, so the report is on the Validation status page"
      await context.close()
    },
  )

  await scenario("6 Skip validation on bart-ok", async (s) => {
    const { context, page } = await openApp()
    await upload(page, feed("bart-ok.zip"))
    const skip = page.getByRole("button", { name: "Skip validation" })
    await skip.waitFor({ timeout: 60_000 })
    await s.shot(page, "6-skip-visible")
    await skip.click()
    const message = await page.locator("p[title]").first().textContent()
    await waitForApp(page)
    const link = statusLink(page)
    s.entry.data = {
      messageAfterSkip: message,
      label: await link.getAttribute("aria-label"),
      badges: await link.locator('[data-testid="status-badge"]').count(),
      stored: await stored(page),
    }
    assert.equal(s.entry.data.label, "Validation status: validation skipped")
    assert.equal(s.entry.data.badges, 0)
    assert.equal(s.entry.data.stored.skipped, true)
    assert.equal(s.entry.data.stored.status, "cancelled")
    await link.click()
    await page.getByRole("heading", { name: "Validation status" }).waitFor()
    await page
      .getByText("Validation was skipped for this import. Import the feed again to validate it.")
      .waitFor()
    await s.shot(page, "6-status-skipped")
    await context.close()
  })

  if (env.GTFS_VALIDATION_LARGE_ZIP) {
    await scenario("7 big feed: too large to validate, import goes on", async (s) => {
      const { context, page } = await openApp()
      await upload(page, env.GTFS_VALIDATION_LARGE_ZIP)
      const prompt = page.getByRole("heading", { name: "Browser import limit" })
      const dialog = page.getByRole("dialog", { name: "Validation report" })
      const first = await Promise.race([
        prompt.waitFor({ timeout: 600_000 }).then(() => "selection prompt"),
        dialog.waitFor({ timeout: 600_000 }).then(() => "report dialog"),
        page.waitForURL((url) => url.pathname !== "/", { timeout: 600_000 }).then(() => "app"),
      ])
      const steps = [first]
      s.entry.data = { first, storedAfterValidation: await stored(page) }
      assert.equal(s.entry.data.storedAfterValidation.status, "too-large")
      await s.shot(page, "7-first")
      let end = first
      if (first === "selection prompt") {
        await page.getByRole("button", { name: "Import", exact: true }).click()
        end = await Promise.race([
          dialog.waitFor({ timeout: 900_000 }).then(() => "report dialog"),
          page.waitForURL((url) => url.pathname !== "/", { timeout: 900_000 }).then(() => "app"),
        ])
        steps.push(end)
      }
      s.entry.data.steps = steps
      if (end === "report dialog") {
        await page.waitForTimeout(500)
        const alerts = await dialog.getByRole("alert").allTextContents()
        s.entry.data.alerts = alerts
        s.entry.data.errorTitle = alerts[0]?.split(":")[0]
        assert.ok(alerts.some((text) => text.includes("too large to validate in the browser")))
        assert.ok(alerts.some((text) => text.includes("gtfs-tools validate")))
        await s.shot(page, "7-report")
      } else {
        await waitForApp(page)
        const link = statusLink(page)
        s.entry.data.label = await link.getAttribute("aria-label")
        assert.equal(s.entry.data.label, "Validation status: too large to validate in the browser")
        await link.click()
        const alert = page.getByRole("alert").filter({ hasText: "too large to validate" })
        await alert.waitFor({ timeout: 30_000 })
        s.entry.data.alert = await alert.textContent()
        assert.match(s.entry.data.alert, /gtfs-tools validate /)
        await s.shot(page, "7-status-too-large")
      }
      s.entry.data.storedAtEnd = await stored(page)
      s.entry.notes = `first: ${first}; then: ${steps.slice(1).join(", ") || "-"}`
      await context.close()
    })
  }

  await scenario("8 mobile 390x844: sheet with the Validation status item and badge", async (s) => {
    const { page } = shared
    await page.setViewportSize({ width: 390, height: 844 })
    await page.waitForTimeout(500)
    await page.locator("button.sm\\:hidden").click()
    const sheet = page.getByRole("dialog")
    await sheet.waitFor()
    await page.waitForTimeout(500)
    const link = statusLink(sheet)
    s.entry.data = {
      label: await link.getAttribute("aria-label"),
      badge: await link.locator('[data-testid="status-badge"]').textContent(),
      layout: await itemLayout(link),
    }
    assert.equal(s.entry.data.label, "Validation status: 0 errors, 146 warnings")
    assert.equal(s.entry.data.badge, "146")
    assertFits(s.entry.data.layout, "mobile sheet 146")
    await s.shot(page, "8-mobile-sheet")
    await page.keyboard.press("Escape")
    await sheet.waitFor({ state: "detached" })
    await s.shot(page, "8-mobile-status-page")
  })

  await scenario("9 Validation status page in the dark theme, dark header", async (s) => {
    const { page, context } = shared
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.waitForTimeout(300)
    await page.getByTitle("Switch to dark mode").first().click()
    await page.waitForFunction(() => document.documentElement.classList.contains("dark"))
    s.entry.data = { dark: true, url: page.url() }
    assert.ok(new URL(page.url()).pathname.startsWith("/status"))
    await s.shot(page, "9-status-dark")
    s.entry.data.layout = await desktopHeaders(page, s.shot, "9", "dark")
    await context.close()
  })
} catch (error) {
  result.failure = String(error?.stack || error)
} finally {
  result.passed = !result.failure && result.scenarios.every((entry) => entry.passed)
  await writeFile(join(outDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`)
  await browser?.close()
  await server.close()
  await new Promise((r) => {
    repo.close(r)
    repo.closeAllConnections()
  })
}
console.log(
  JSON.stringify({
    passed: result.passed,
    failure: result.failure ?? null,
    scenarios: result.scenarios.map(({ name, passed }) => ({ name, passed })),
    errors: result.errors,
  }),
)
process.exit(result.passed ? 0 : 1)
