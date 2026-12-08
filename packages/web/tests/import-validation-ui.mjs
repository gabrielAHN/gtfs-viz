// Clicks through the validation flow of the real web app (Vite dev server, headless Chromium) and
// saves screenshots for visual review: every browser import validates first behind one progress bar
// (with Skip validation and Cancel), the slim header with its Menu (Import, Export, Validation), the
// Validation page with the troubled rows and their Open links, each selection's validation status,
// the recheck on save, and the report a failed import opens. Not part of `yarn test`: it needs a
// staged gtfs extension repository with validation and the broken-feed zips.
//
//   GTFS_VALIDATION_REPOSITORY=<staged repo> GTFS_STATUS_FEEDS=<dir with bart-*.zip> \
//     [GTFS_VALIDATION_LARGE_ZIP=<zip with stop_times.txt over the 500 MB limit>] \
//     [GTFS_VALIDATION_SCENARIOS=<numbers, e.g. 1,2: run only these; 2, 3, 4 and 12 import bart-ok.zip
//       themselves when 1 did not run>] \
//     [GTFS_CHROMIUM=<exe>] \
//     node packages/web/tests/import-validation-ui.mjs <new out dir>
//
// The page clock is fixed at 2026-12-01 12:00 local time, so the date rules (expired_calendar) give
// BART 191 notices: Errors 0, Warnings 146, Infos 45, in 7 codes. Scenarios:
//   1 bart-ok.zip upload: "Validating bart-ok.zip: ..." under one progress bar that never goes
//     backwards, then the import, then the app; the Menu button is named "Menu, Validation: 0 errors,
//     146 warnings" and the Validation item shows the badge; the header is at most 48 px tall and
//     nothing is clipped at 1280x800 and 1024x768; the Validation page (counts, 7 codes, rows with Open
//     links, Show 25 more), both downloads against the stored report, a reload on /validation
//   2 Open links: a platform (stops_too_close), a trip (trip_headsign_matches_intermediate_stop), a
//     service (expired_calendar) and, in a feed whose station has a notice of its own (BART has none),
//     a station: the URL reached and the entity shown; unused_shape and unknown_column have no link
//   3 selection statuses: a platform from stops_too_close lists its notice and links to
//     /validation?subject=..., a platform without notices says "Validation: no issues", a trip, a
//     station (its parts' notices) and a route
//   4 recheck on save: a platform edited onto another one: "Checking...", stops_too_close gains a
//     notice marked Edited, the counts and the platform's status change; moved back, 146 warnings again
//   5 Skip validation: the import goes on, the Validation page says it was skipped, no selection status
//   6 Cancel during validation: nothing imported or stored, the importer is back
//   7 bart-stops-no-stop-id.zip: "GTFS import failed", the report opens by itself, Close, View
//     validation report
//   8 bart-stops-extra-cell.zip: the same, with invalid_row_length 289
//   9 bart-no-stops.zip: "File Validation Error", the report with missing_required_file, no import
//   10 bart-stops-header-only.zip: imports; the badge 81,020 fits the header (1280x800, 1024x768, light
//     and dark; mobile sheet 390x844); the Validation page lists foreign_key_violation 81,020 and its
//     rows page by 25
//   11 GTFS_VALIDATION_LARGE_ZIP (skipped without it): the import goes on, the Validation page says the
//     feed is too large to validate in the browser and gives the gtfs-tools command
//   12 mobile 390x844: the sheet lists the items, the Validation page has no horizontal overflow; the
//     dark theme: the Validation page with a row preview open
//   13 a report marked out of date: Validate again runs to its end once (its time), then again with
//     Menu > Import while it runs: its validation database (a DuckDB-WASM worker) closes in under
//     60% of the time a whole run still had left, nothing is stored, and bart-ok.zip imported next
//     validates as usual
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
const { default: JSZip } = await import("jszip")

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
const BART_WARNINGS_LABEL = "Validation: 0 errors, 146 warnings"
const feed = (name) => join(feeds, name)
const only = env.GTFS_VALIDATION_SCENARIOS?.split(",").map((part) => part.trim())

const result = { feeds, date: DAY.toString(), scenarios: [], errors: [], console: [] }
const log = (line) => console.log(line)
let browser
let app
let current

// ---------------------------------------------------------------------------------------------
// The app and what it stores

// One browser context per scenario (fresh sessionStorage and private storage); 1, 2, 3, 4 and 12
// share the one that imported bart-ok.zip.
const openApp = async (viewport = { width: 1280, height: 900 }) => {
  const context = await browser.newContext({ viewport, acceptDownloads: true })
  const page = await context.newPage()
  current = page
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

const menuButton = (page) => page.getByRole("button", { name: /^Menu/ })

// The import is done when the app has left the importer and its header has the Menu.
const waitForApp = async (page) => {
  await page.waitForURL((url) => url.pathname !== "/", { timeout: 300_000 })
  await menuButton(page).waitFor({ timeout: 60_000 })
  await page.waitForTimeout(2000)
}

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

const storedNotices = (page) =>
  page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("gtfs_validation_status")).outcome.notices.map((notice) => ({
      code: notice.code,
      severity: notice.severity,
      filename: notice.filename,
      row: notice.csvRowNumber ?? null,
      origin: notice.origin ?? null,
      fields: JSON.parse(notice.notice),
    })),
  )

// A client-side navigation (the router follows popstate): the page is not loaded again, so the
// open dataset and the stored validation stay. URLs built here quote nothing: use only values that
// are not JSON (TanStack Router parses each search value as JSON, so ?selectedRouteId=1 is a number).
const nav = async (page, url) => {
  await page.evaluate((target) => {
    history.pushState({}, "", target)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }, url)
  await page.waitForTimeout(1000)
}

const tableRows = (scope) =>
  scope
    .locator("tbody tr")
    .evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((td) => td.textContent.trim())))

const severityCounts = async (scope) =>
  Object.fromEntries(
    await scope
      .getByRole("list", { name: "Notices by severity" })
      .locator("li")
      .evaluateAll((lis) =>
        lis.map((li) => [li.children[1].textContent.trim(), li.children[0].textContent.trim()]),
      ),
  )

// The Validation page's rows by code: [severity, code, count].
const codeRows = (page) =>
  page
    .locator("tr[data-code]")
    .evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((td) => td.textContent.trim())))

const noticeTable = (page, code) => page.getByTestId(`notices-${code}`)

const expandCode = async (page, code) => {
  const show = page.getByRole("button", { name: `Show notices of ${code}` })
  if (await show.count()) await show.click()
  await noticeTable(page, code).waitFor()
}

const showing = (page, code) =>
  noticeTable(page, code)
    .getByText(/^Showing /)
    .textContent()

const openLinks = (page, code) => noticeTable(page, code).getByRole("link", { name: /^Open / })

const validationPage = async (page, search = "") => {
  await nav(page, `/validation${search}`)
  await page.getByRole("heading", { name: "Validation", exact: true }).waitFor({ timeout: 60_000 })
}

// The selection status lines on screen (the map popup keeps a hidden copy: only visible ones).
const statusLines = (page) =>
  page.locator("[data-validation-status]:visible").evaluateAll((els) =>
    els.map((el) => ({
      text: el.innerText.replace(/\s+/g, " ").trim(),
      state: el.getAttribute("data-state"),
      width: el.getBoundingClientRect().width,
      clipped: el.scrollWidth > el.clientWidth + 1,
    })),
  )

const statusLine = (page) => page.locator("[data-validation-status]:visible").first()

// The status line's text once it shows `pattern`.
const statusText = async (page, pattern, timeout = 60_000) => {
  await page.waitForFunction(
    ({ source }) =>
      [...document.querySelectorAll("[data-validation-status]")].some(
        (el) => el.getBoundingClientRect().width > 0 && new RegExp(source).test(el.innerText),
      ),
    { source: pattern.source },
    { timeout },
  )
  return (await statusLine(page).innerText()).replace(/\s+/g, " ").trim()
}

const csvRows = (text) => {
  const rows = []
  let row = []
  let cell = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const char = text[i]
    if (quoted) {
      if (char === '"' && text[i + 1] === '"') {
        cell += '"'
        i++
      } else if (char === '"') quoted = false
      else cell += char
    } else if (char === '"') quoted = true
    else if (char === ",") {
      row.push(cell)
      cell = ""
    } else if (char === "\r" || char === "\n") {
      if (char === "\r" && text[i + 1] === "\n") i++
      row.push(cell)
      rows.push(row)
      row = []
      cell = ""
    } else cell += char
  }
  if (cell || row.length) {
    row.push(cell)
    rows.push(row)
  }
  return rows
}

// ---------------------------------------------------------------------------------------------
// The import's progress bar

// Records the bar (its fill), its message and the buttons every 40 ms from inside the page, so no
// step is missed between two Playwright round trips. The page must not load again meanwhile.
const startSampler = (page) =>
  page.evaluate(() => {
    window.__samples = []
    window.__sampler = setInterval(() => {
      const bar = document.querySelector('[role="progressbar"]')
      // The bar's fill is its first child, moved left by (100 - value)%.
      const indicator =
        bar && /translateX\(-?([\d.]+)%\)/.exec(bar.firstElementChild?.style.transform ?? "")
      window.__samples.push({
        value: indicator ? Math.round((100 - Number(indicator[1])) * 100) / 100 : null,
        text: bar?.parentElement?.querySelector("p")?.textContent ?? null,
        buttons: [...document.querySelectorAll("button")]
          .map((button) => button.textContent.trim())
          .filter((text) => text === "Cancel" || text === "Skip validation"),
      })
    }, 40)
  })

const endSampler = async (page) => {
  const samples = await page.evaluate(() => {
    clearInterval(window.__sampler)
    return window.__samples
  })
  assert.ok(samples, "the page was loaded again during the import (the sampler is gone)")
  const bars = samples.filter((sample) => sample.value !== null)
  const values = bars.map((sample) => sample.value)
  // The message without its "(step n of m)", one entry per change.
  const phases = []
  for (const sample of bars) {
    const phase = sample.text?.replace(/ \(step \d+ of \d+\)/, "") ?? null
    if (phase !== phases.at(-1)) phases.push(phase)
  }
  return {
    samples: bars,
    values: values.filter((value, i) => i === 0 || value !== values[i - 1]),
    monotonic: values.every((value, i) => i === 0 || value >= values[i - 1]),
    phases,
    buttons: [...new Set(bars.map((sample) => sample.buttons.join("|")))],
  }
}

// ---------------------------------------------------------------------------------------------
// Layout checks

// The slim header at the viewport's size: its height, every control inside it, none on another, no
// text cut off, no horizontal scrolling.
const headerLayout = (page) =>
  page.evaluate(() => {
    const header = document.querySelector("header")
    const box = header.getBoundingClientRect()
    const viewport = document.documentElement.clientWidth
    const shown = (el) => {
      const style = getComputedStyle(el)
      const rect = el.getBoundingClientRect()
      return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0
    }
    const controls = [...header.querySelectorAll("a, button, h1")].filter(shown)
    const rects = controls.map((el) => ({ el, rect: el.getBoundingClientRect() }))
    const outside = []
    const overlapping = []
    const cutOff = []
    const wrapped = []
    for (const [i, { el, rect }] of rects.entries()) {
      const name = el.getAttribute("aria-label") || el.textContent.trim().slice(0, 30)
      if (
        rect.left < -0.5 ||
        rect.right > viewport + 0.5 ||
        rect.top < box.top - 0.5 ||
        rect.bottom > box.bottom + 0.5
      ) {
        outside.push(name)
      }
      for (const other of rects.slice(i + 1)) {
        const x = Math.min(rect.right, other.rect.right) - Math.max(rect.left, other.rect.left)
        const y = Math.min(rect.bottom, other.rect.bottom) - Math.max(rect.top, other.rect.top)
        if (x > 1 && y > 1) overlapping.push([name, other.el.textContent.trim().slice(0, 30)])
      }
      for (const inner of [el, ...el.querySelectorAll("*")]) {
        if (
          inner.scrollWidth > inner.clientWidth + 1 &&
          getComputedStyle(inner).display !== "inline"
        ) {
          cutOff.push(name)
        }
      }
      if (rect.height > 40) wrapped.push(name)
    }
    const menu = [...header.querySelectorAll("button")].find((button) =>
      button.getAttribute("aria-label")?.startsWith("Menu"),
    )
    const badge = menu?.querySelector('[data-testid="status-badge"]')?.getBoundingClientRect()
    const menuBox = menu?.getBoundingClientRect()
    return {
      viewport: [viewport, document.documentElement.clientHeight],
      headerHeight: box.height,
      controls: controls.length,
      outside,
      overlapping,
      cutOff,
      wrapped,
      menu: menuBox && {
        x: menuBox.x,
        width: menuBox.width,
        name: menu.getAttribute("aria-label"),
      },
      badgeInsideMenu: !badge || (badge.left >= menuBox.left && badge.right <= menuBox.right + 0.5),
      pageOverflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    }
  })

const assertHeaderFits = (layout, where) => {
  assert.ok(layout.headerHeight <= 48, `${where}: header is ${layout.headerHeight}px tall`)
  assert.ok(layout.controls >= 5, `${where}: the header's controls`)
  assert.deepEqual(layout.outside, [], `${where}: controls outside the header`)
  assert.deepEqual(layout.overlapping, [], `${where}: overlapping controls`)
  assert.deepEqual(layout.cutOff, [], `${where}: text cut off`)
  assert.deepEqual(layout.wrapped, [], `${where}: text wrapped onto a second line`)
  assert.ok(layout.badgeInsideMenu, `${where}: the badge is inside the Menu button`)
  assert.ok(!layout.pageOverflow, `${where}: horizontal overflow`)
}

// An item of the Menu (a popover) or of the mobile sheet: its text on one line, nothing cut off,
// the badge inside it, the item inside the viewport (or the sheet) and not over the item before it.
const itemLayout = (item) =>
  item.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const badge = el.querySelector('[data-testid="status-badge"]')?.getBoundingClientRect()
    const label = [...el.querySelectorAll("span")].find((span) => span.textContent === "Validation")
    const range = document.createRange()
    range.selectNodeContents(label)
    const lines = new Set([...range.getClientRects()].map((rect) => Math.round(rect.top))).size
    const previous = el.previousElementSibling?.getBoundingClientRect()
    const container = el.closest('[role="dialog"], [role="menu"]')?.getBoundingClientRect() ?? {
      left: 0,
      right: document.documentElement.clientWidth,
    }
    return {
      text: label.textContent,
      badge: el.querySelector('[data-testid="status-badge"]')?.textContent ?? null,
      lines,
      box: { x: box.x, y: box.y, width: box.width, height: box.height },
      badgeInside: !badge || (badge.left >= box.left && badge.right <= box.right + 0.5),
      clipped: el.scrollWidth > el.clientWidth + 1,
      inside: box.left >= container.left - 0.5 && box.right <= container.right + 0.5,
      overlapsPrevious: Boolean(
        previous && previous.bottom > box.top + 1 && previous.top < box.bottom - 1,
      ),
    }
  })

const assertItemFits = (layout, where) => {
  assert.equal(layout.text, "Validation", `${where}: visible text`)
  assert.equal(layout.lines, 1, `${where}: one line`)
  assert.ok(!layout.clipped, `${where}: not clipped`)
  assert.ok(layout.badgeInside, `${where}: badge inside the item`)
  assert.ok(layout.inside, `${where}: inside the menu`)
  assert.ok(!layout.overlapsPrevious, `${where}: overlaps the item before it`)
}

const VALIDATION_ITEM = { role: "menuitem", name: /^Validation: / }

// Opens the header's Menu (desktop), checks its items and closes it. Returns the Validation item's
// layout; `shot` saves the open menu.
const checkMenu = async (page, { label, badge, shot, file }) => {
  await menuButton(page).click()
  const menu = page.getByRole("menu", { name: "Menu" })
  await menu.waitFor()
  const items = await menu
    .getByRole("menuitem")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? el.textContent.trim()))
  assert.equal(items.length, 3, `the Menu's items: ${items}`)
  assert.equal(items[0], "Import")
  assert.match(items[1], /Export$/)
  assert.equal(items[2], label)
  const item = menu.getByRole(VALIDATION_ITEM.role, { name: label, exact: true })
  const layout = await itemLayout(item)
  if (badge !== undefined) assert.equal(layout.badge, badge, "the Validation item's badge")
  if (shot) await shot(page, file, { x: 0, y: 0, width: page.viewportSize().width, height: 260 })
  await page.keyboard.press("Escape")
  await menu.waitFor({ state: "detached" })
  return { items, layout }
}

// The desktop header at 1280x800 and 1024x768: its layout, the open Menu's item, a screenshot of each.
const desktopHeaders = async (page, shot, prefix, theme, { label, badge }) => {
  const layouts = {}
  for (const [width, height] of [
    [1280, 800],
    [1024, 768],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForTimeout(400)
    const where = `${theme} ${width}x${height}`
    const header = await headerLayout(page)
    assertHeaderFits(header, where)
    assert.equal(header.menu.name, `Menu, ${label}`, `${where}: the Menu button's name`)
    await shot(page, `${prefix}-header-${width}-${theme}`, { x: 0, y: 0, width, height: 80 })
    const menu = await checkMenu(page, {
      label,
      badge,
      shot,
      file: `${prefix}-menu-${width}-${theme}`,
    })
    assertItemFits(menu.layout, `${where} Menu item`)
    layouts[`${width}x${height}`] = { header, menuItem: menu.layout }
  }
  return layouts
}

// ---------------------------------------------------------------------------------------------
// Scenarios

const scenario = async (name, run, { skip = false } = {}) => {
  const number = name.split(" ")[0]
  const entry = { name, passed: false, screenshots: [], notes: "", data: {} }
  if (skip || (only && !only.includes(number))) {
    entry.skipped = true
    log(`SCENARIO ${name}\n  SKIPPED${skip ? ` (${skip})` : ""}`)
    if (typeof skip === "string") entry.notes = skip
    result.scenarios.push(entry)
    return
  }
  result.scenarios.push(entry)
  // On the Validation page a shot shows its top (heading, counts, code table) unless `keep` is set
  // (the caller scrolled something into view).
  const shot = async (page, file, clip, keep = false) => {
    if (!keep && !clip && new URL(page.url()).pathname === "/validation") {
      await page.evaluate(() => {
        for (const el of document.querySelectorAll("*")) if (el.scrollTop > 0) el.scrollTop = 0
      })
    }
    await page.waitForTimeout(300)
    await page.screenshot({ path: join(outDir, `${file}.png`), ...(clip ? { clip } : {}) })
    entry.screenshots.push(join(outDir, `${file}.png`))
  }
  log(`SCENARIO ${name}`)
  try {
    await run({ entry, shot })
    entry.passed = true
  } catch (error) {
    entry.failure = String(error?.stack || error)
    log(`  FAILED ${entry.failure.split("\n")[0]}`)
    try {
      if (current) await shot(current, `${number}-failure`)
    } catch {}
  } finally {
    log(`  ${entry.passed ? "PASS" : "FAIL"} ${JSON.stringify(entry.data).slice(0, 600)}`)
  }
}

// The session of scenarios 1, 2, 3, 4 and 12: bart-ok.zip imported and validated.
let shared
const bartSession = async () => {
  if (shared) current = shared.page
  if (!shared) {
    shared = await openApp()
    await upload(shared.page, feed("bart-ok.zip"))
    await waitForApp(shared.page)
  }
  return shared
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
  await shot(page, `${prefix}-reopened`)
  // Escape from inside the dialog closes it (Radix alone drops that key until its layer re-renders).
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

  // ---- 1 -------------------------------------------------------------------------------------
  await scenario(
    "1 bart-ok.zip upload: one progress bar, Menu, header fit, Validation page, downloads, reload",
    async (s) => {
      shared = await openApp()
      const { page } = shared
      await startSampler(page)
      await upload(page, feed("bart-ok.zip"))
      const validating = page.getByText(/^Validating bart-ok\.zip: /)
      await validating.waitFor({ timeout: 120_000 })
      await s.shot(page, "1-progress-validating")
      // Where the bar, its percent label and the buttons sit (recorded for the report, not asserted:
      // a few pixels of offset is a styling matter, not a break in the flow).
      s.entry.data.progressLayout = await page.evaluate(() => {
        const box = (el) => {
          const r = el?.getBoundingClientRect()
          return (
            r && { left: r.left, right: r.right, width: r.width, centre: (r.left + r.right) / 2 }
          )
        }
        const bar = document.querySelector('[role="progressbar"]')
        const percent = [...document.querySelectorAll("p, span")].find((el) =>
          /^\d+%$/.test(el.textContent.trim()),
        )
        const buttons = [...document.querySelectorAll("button")].filter((b) =>
          ["Cancel", "Skip validation"].includes(b.textContent.trim()),
        )
        return {
          bar: box(bar),
          percent: box(percent),
          message: box(bar?.parentElement?.querySelector("p")),
          buttons: box({
            getBoundingClientRect: () => ({
              left: Math.min(...buttons.map((b) => b.getBoundingClientRect().left)),
              right: Math.max(...buttons.map((b) => b.getBoundingClientRect().right)),
            }),
          }),
          viewportCentre: document.documentElement.clientWidth / 2,
        }
      })
      s.entry.data.skipVisibleWhileValidating = await page
        .getByRole("button", { name: "Skip validation" })
        .isVisible()
      await waitForApp(page)
      const run = await endSampler(page)
      s.entry.data.bar = {
        values: run.values,
        monotonic: run.monotonic,
        phases: run.phases,
        buttons: run.buttons,
        samples: run.samples.length,
      }
      s.entry.data.url = page.url()
      assert.ok(run.values.length >= 8, `the bar's samples: ${run.values.length}`)
      assert.ok(run.monotonic, "the progress bar never goes backwards")
      assert.ok(run.values.at(-1) >= 90, `the bar ends near 100: ${run.values.at(-1)}`)
      assert.ok(
        run.phases.some((text) => text?.startsWith("Validating bart-ok.zip: ")),
        "validation messages",
      )
      const lastValidating = run.phases.findLastIndex((text) =>
        /^Validating bart-ok\.zip: /.test(text ?? ""),
      )
      const firstImport = run.phases.findIndex((text) => /^Importing/.test(text ?? ""))
      assert.ok(firstImport > lastValidating, "the import's messages come after the validation's")
      assert.ok(
        run.buttons.includes("Skip validation|Cancel"),
        "Skip validation and Cancel while validating",
      )
      assert.ok(
        run.samples
          .filter((sample) => /^Importing/.test(sample.text ?? ""))
          .every((sample) => sample.buttons.join("|") === "Cancel"),
        "only Cancel while importing",
      )
      assert.ok(s.entry.data.skipVisibleWhileValidating, "Skip validation was visible")
      assert.notEqual(new URL(page.url()).pathname, "/", "the app opened")

      // The Menu button and the Validation item.
      const counts = await stored(page)
      s.entry.data.stored = counts
      assert.deepEqual(counts.counts, { errors: 0, warnings: 146, infos: 45 })
      assert.equal(counts.status, "complete")
      await menuButton(page).waitFor()
      assert.equal(
        await menuButton(page).getAttribute("aria-label"),
        `Menu, ${BART_WARNINGS_LABEL}`,
      )
      await page
        .getByRole("button", { name: `Menu, ${BART_WARNINGS_LABEL}`, exact: true })
        .waitFor()
      await s.shot(page, "1-app", { x: 0, y: 0, width: 1280, height: 200 })
      s.entry.data.layout = await desktopHeaders(page, s.shot, "1", "light", {
        label: BART_WARNINGS_LABEL,
        badge: "146",
      })
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.waitForTimeout(300)

      // The Validation item opens the page.
      await menuButton(page).click()
      await page.getByRole("menuitem", { name: BART_WARNINGS_LABEL, exact: true }).click()
      await page.waitForURL((url) => url.pathname === "/validation")
      await page.getByRole("heading", { name: "Validation", exact: true }).waitFor()
      await page.getByRole("list", { name: "Notices by severity" }).waitFor()
      const intro = await page.getByText(/^Validation report for /).textContent()
      const countsShown = await severityCounts(page)
      const rows = await codeRows(page)
      s.entry.data.page = { intro, counts: countsShown, rows }
      assert.equal(intro, "Validation report for bart-ok.zip, for service on 2026-12-01.")
      assert.deepEqual(countsShown, { Errors: "0", Warnings: "146", Infos: "45" })
      assert.deepEqual(rows.map((cells) => cells[1]).sort(), [...BART_CODES].sort())
      assert.equal(rows.length, 7)
      assert.equal(
        rows.reduce((sum, cells) => sum + Number(cells[2].replace(/,/g, "")), 0),
        191,
      )
      assert.equal(await page.getByText("Edited", { exact: true }).count(), 0)
      await s.shot(page, "1-validation-page")

      // The rows.
      await expandCode(page, "stops_too_close")
      s.entry.data.stopsTooClose = {
        rows: (await tableRows(noticeTable(page, "stops_too_close"))).length,
        showing: await showing(page, "stops_too_close"),
        links: await openLinks(page, "stops_too_close").count(),
      }
      assert.equal(s.entry.data.stopsTooClose.rows, 6)
      assert.equal(s.entry.data.stopsTooClose.showing, "Showing 6 of 6")
      await openLinks(page, "stops_too_close").first().waitFor({ timeout: 30_000 })
      s.entry.data.stopsTooClose.links = await openLinks(page, "stops_too_close").count()
      assert.equal(s.entry.data.stopsTooClose.links, 6, "an Open link on each row")
      await noticeTable(page, "stops_too_close").scrollIntoViewIfNeeded()
      await s.shot(page, "1-stops-too-close", undefined, true)

      await expandCode(page, "same_name_and_description_for_stop")
      const same = "same_name_and_description_for_stop"
      s.entry.data.sameName = { first: await showing(page, same) }
      assert.equal(s.entry.data.sameName.first, "Showing 25 of 132")
      assert.equal((await tableRows(noticeTable(page, same))).length, 25)
      await noticeTable(page, same).getByRole("button", { name: "Show 25 more" }).click()
      s.entry.data.sameName.second = await showing(page, same)
      assert.equal(s.entry.data.sameName.second, "Showing 50 of 132")
      assert.equal((await tableRows(noticeTable(page, same))).length, 50)
      await noticeTable(page, "same_name_and_description_for_stop")
        .getByText(/^Showing /)
        .scrollIntoViewIfNeeded()
      await s.shot(page, "1-same-name-50", undefined, true)

      await expandCode(page, "unknown_column")
      s.entry.data.unknownColumn = {
        rows: (await tableRows(noticeTable(page, "unknown_column"))).length,
        links: await openLinks(page, "unknown_column").count(),
      }
      assert.equal(s.entry.data.unknownColumn.rows, 1)
      assert.equal(s.entry.data.unknownColumn.links, 0, "unknown_column has no Open link")

      // Both downloads equal the stored report.
      const notices = await storedNotices(page)
      assert.equal(notices.length, 191)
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
      const byCode = (list) =>
        Object.fromEntries(
          [...new Set(list.map((notice) => notice.code))]
            .sort()
            .map((code) => [code, list.filter((notice) => notice.code === code).length]),
        )
      const table = csvRows(csv.text).filter((cells) => cells.length > 1)
      const csvKeys = table.slice(1).map((cells) => `${cells[0]}|${cells[2]}|${cells[3]}`)
      const storedKeys = notices.map((n) => `${n.code}|${n.filename ?? ""}|${n.row ?? ""}`)
      s.entry.data.downloads = {
        files: [json.file, csv.file],
        summary: report.summary,
        codes: report.notices.length,
        notices: total,
        csvRows: table.length - 1,
        csvHeader: table[0].join(","),
      }
      assert.equal(json.file, "bart-ok-validation-report.json")
      assert.equal(csv.file, "bart-ok-validation-notices.csv")
      assert.equal(report.summary.gtfsInput, "bart-ok.zip")
      assert.equal(report.summary.dateForValidation, "2026-12-01")
      assert.deepEqual(report.summary.counts, { errors: 0, warnings: 146, infos: 45 })
      assert.equal(total, 191)
      assert.deepEqual(
        Object.fromEntries(report.notices.map((row) => [row.code, row.totalNotices])),
        byCode(notices),
      )
      assert.equal(csv.text.split("\r\n")[0], "code,severity,filename,csv_row_number,notice")
      assert.equal(table.length - 1, 191)
      assert.deepEqual([...csvKeys].sort(), [...storedKeys].sort())

      // A reload on /validation keeps the report.
      await page.reload()
      await page
        .getByRole("heading", { name: "Validation", exact: true })
        .waitFor({ timeout: 120_000 })
      await page.getByRole("list", { name: "Notices by severity" }).waitFor({ timeout: 60_000 })
      await page.waitForTimeout(1500)
      s.entry.data.afterReload = {
        url: page.url(),
        counts: await severityCounts(page),
        stored: await stored(page),
        notices: (await storedNotices(page)).length,
        downloadsEnabled: await page
          .getByRole("button", { name: "Download report (JSON)" })
          .isEnabled(),
      }
      assert.equal(new URL(page.url()).pathname, "/validation")
      assert.deepEqual(s.entry.data.afterReload.counts, {
        Errors: "0",
        Warnings: "146",
        Infos: "45",
      })
      assert.equal(s.entry.data.afterReload.notices, 191)
      assert.ok(s.entry.data.afterReload.downloadsEnabled)
      await s.shot(page, "1-validation-after-reload")
    },
  )

  // ---- 2 -------------------------------------------------------------------------------------
  // A notice's Open link goes to the view that shows its primary subject. Each one is clicked (the
  // app builds its own URLs: they quote the numeric ids), and the entity must be on screen.
  const openFrom = async (page, code, name) => {
    await validationPage(page, `?code=${code}`)
    await noticeTable(page, code).waitFor({ timeout: 60_000 })
    const link = openLinks(page, code).first()
    await link.waitFor({ timeout: 60_000 })
    const label = await link.getAttribute("aria-label")
    const href = await link.getAttribute("href")
    await link.click()
    return { label, id: label.replace(`Open ${name} `, ""), href }
  }

  await scenario(
    "2 Open links: platform, trip, service, station; none for unused_shape",
    async (s) => {
      const { page } = await bartSession()
      s.entry.data = {}

      // A platform: the station's parts map with the part selected.
      await validationPage(page, "?code=stops_too_close")
      const platformLink = page.getByRole("link", { name: "Open stop K10-1", exact: true })
      await platformLink.waitFor({ timeout: 60_000 })
      const platformHref = await platformLink.getAttribute("href")
      await platformLink.click()
      await page.waitForURL((url) => url.pathname === "/stations/parts/map", { timeout: 60_000 })
      const platformUrl = new URL(page.url())

      s.entry.data.platform = {
        href: platformHref,
        url: platformUrl.pathname + platformUrl.search,
        status: await statusText(page, /^Validation: 1 warning/),
      }
      assert.equal(platformUrl.searchParams.get("selectedStationId"), "12TH")
      assert.equal(platformUrl.searchParams.get("selectedNodeId"), "K10-1")
      assert.equal(platformHref, platformUrl.pathname + platformUrl.search)
      await s.shot(page, "2-open-platform")

      // A trip: the trips table with the trip selected.
      const trip = await openFrom(page, "trip_headsign_matches_intermediate_stop", "trip")
      await page.waitForURL((url) => url.pathname === "/trips/table", { timeout: 60_000 })
      const tripUrl = new URL(page.url())
      await page.getByText(trip.id, { exact: true }).first().waitFor({ timeout: 60_000 })
      s.entry.data.trip = {
        ...trip,
        url: tripUrl.pathname + tripUrl.search,
        status: await statusText(page, /^Validation: /),
      }
      assert.equal(JSON.parse(tripUrl.searchParams.get("selectedTripId")), trip.id)
      assert.match(s.entry.data.trip.status, /^Validation: \d+ infos?$/)
      await s.shot(page, "2-open-trip")

      // A service: the route's Service tab with the service selected.
      const service = await openFrom(page, "expired_calendar", "service")
      await page.waitForURL((url) => url.pathname === "/routes/service", { timeout: 60_000 })
      const serviceUrl = new URL(page.url())
      await page.getByText(service.id, { exact: true }).first().waitFor({ timeout: 60_000 })
      s.entry.data.service = {
        ...service,
        url: serviceUrl.pathname + serviceUrl.search,
        banner: await page.getByText(service.id, { exact: true }).first().locator("..").innerText(),
      }
      assert.equal(serviceUrl.searchParams.get("selectedServiceId"), service.id)
      assert.ok(serviceUrl.searchParams.get("selectedRouteId"), "a route for the service")
      assert.match(s.entry.data.service.banner, /SERVICE/i)
      await s.shot(page, "2-open-service")

      // A shape that no trip uses, and a file-level notice: no link.
      await validationPage(page, "?code=unused_shape")
      await noticeTable(page, "unused_shape").waitFor()
      await page.waitForTimeout(1500)
      s.entry.data.unusedShape = {
        rows: (await tableRows(noticeTable(page, "unused_shape"))).length,
        links: await openLinks(page, "unused_shape").count(),
      }
      assert.equal(s.entry.data.unusedShape.rows, 2)
      assert.equal(s.entry.data.unusedShape.links, 0, "unused_shape has no Open link")
      await noticeTable(page, "unused_shape").scrollIntoViewIfNeeded()
      await s.shot(page, "2-unused-shape-no-link", undefined, true)

      // BART has no notice about a station, so a station with one is made: LAKE's stop_desc is its name
      // (same_name_and_description_for_stop is about the stop whatever its location type).
      const source = await JSZip.loadAsync(await readFile(feed("bart-ok.zip")))
      const stops = (await source.file("stops.txt").async("string")).split("\r\n")
      const header = csvRows(stops[0] + "\r\n")[0]
      const columns = Object.fromEntries(header.map((name, i) => [name, i]))
      const edited = stops.map((line) => {
        const cells = csvRows(line + "\r\n")[0]
        if (cells?.[columns.stop_id] !== "LAKE") return line
        cells[columns.stop_desc] = cells[columns.stop_name]
        return cells.map((cell) => `"${cell.replace(/"/g, '""')}"`).join(",")
      })
      source.file("stops.txt", edited.join("\r\n"))
      const stationZip = join(outDir, "bart-station-desc.zip")
      await writeFile(
        stationZip,
        await source.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }),
      )
      s.entry.data.stationZip = stationZip
      const second = await openApp()
      await upload(second.page, stationZip)
      await waitForApp(second.page)
      await validationPage(
        second.page,
        "?code=same_name_and_description_for_stop&subject=stop:LAKE",
      )
      const stationRows = noticeTable(second.page, "same_name_and_description_for_stop")
      await stationRows.waitFor({ timeout: 60_000 })
      const stationLink = stationRows.getByRole("link", { name: "Open stop LAKE", exact: true })
      await stationLink.waitFor({ timeout: 60_000 })
      s.entry.data.station = {
        showing: await showing(second.page, "same_name_and_description_for_stop"),
        href: await stationLink.getAttribute("href"),
      }
      assert.equal(s.entry.data.station.showing, "Showing 1 of 1")
      await noticeTable(second.page, "same_name_and_description_for_stop").scrollIntoViewIfNeeded()
      await s.shot(second.page, "2-station-notice", undefined, true)
      await stationLink.click()
      await second.page.waitForURL((url) => url.pathname.startsWith("/stations/station/LAKE"), {
        timeout: 60_000,
      })
      await second.page
        .getByText("Lake Merritt", { exact: true })
        .first()
        .waitFor({ timeout: 60_000 })
      s.entry.data.station.url = new URL(second.page.url()).pathname
      s.entry.data.station.status = await statusText(second.page, /^Validation: /)
      assert.equal(s.entry.data.station.href, "/stations/station/LAKE")
      assert.match(s.entry.data.station.status, /warning/)
      await s.shot(second.page, "2-open-station")
      await second.context.close()
    },
  )

  // ---- 3 -------------------------------------------------------------------------------------
  // The status of a selection. The parts table selects a row without a map.
  const partsTable = async (page, stationId, partId) => {
    await nav(page, `/stations/parts/table?selectedStationId=${stationId}`)
    const row = page.locator("tbody tr", { hasText: partId }).first()
    await row.waitFor({ timeout: 60_000 })
    await row.click()
  }

  await scenario("3 selection statuses: platform, no issues, trip, station, route", async (s) => {
    const { page } = await bartSession()
    s.entry.data = {}

    // A platform from stops_too_close lists that notice and links to its notices.
    await partsTable(page, "12TH", "K10-1")
    s.entry.data.platform = { status: await statusText(page, /^Validation: 1 warning$/) }
    const line = statusLine(page)
    await line.getByRole("button").click()
    s.entry.data.platform.listed = (await line.innerText()).replace(/\s+/g, " ").trim()
    assert.match(s.entry.data.platform.listed, /Warning\s*Stops too close\s*with stop K10-2/)
    await s.shot(page, "3-platform-status")
    await line.getByRole("link", { name: "See on the Validation page" }).click()
    await page.waitForURL((url) => url.pathname === "/validation", { timeout: 60_000 })
    await page.getByRole("heading", { name: "Validation", exact: true }).waitFor()
    const url = new URL(page.url())
    s.entry.data.platform.url = url.pathname + url.search
    assert.equal(url.searchParams.get("subject"), "stop:K10-1")
    await page.getByTestId("subject-filter").waitFor()
    s.entry.data.platform.filter = (await page.getByTestId("subject-filter").innerText())
      .replace(/\s+/g, " ")
      .trim()
    s.entry.data.platform.counts = await severityCounts(page)
    s.entry.data.platform.codes = (await codeRows(page)).map((cells) => cells.slice(1))
    assert.equal(s.entry.data.platform.filter, "Showing notices about stop K10-1 Show all")
    assert.deepEqual(s.entry.data.platform.counts, { Errors: "0", Warnings: "1", Infos: "0" })
    assert.deepEqual(s.entry.data.platform.codes, [["stops_too_close", "1"]])
    await s.shot(page, "3-validation-for-platform")
    await page.getByRole("link", { name: "Show all" }).click()
    await page.waitForFunction(() => !location.search.includes("subject"))
    await page.getByRole("list", { name: "Notices by severity" }).waitFor()
    s.entry.data.platform.afterShowAll = await severityCounts(page)
    assert.deepEqual(s.entry.data.platform.afterShowAll, {
      Errors: "0",
      Warnings: "146",
      Infos: "45",
    })

    // A stop with no notices.
    await partsTable(page, "LAKE", "A10-1")
    s.entry.data.noIssues = { status: await statusText(page, /^Validation: no issues$/) }
    await s.shot(page, "3-no-issues")

    // A trip with trip_headsign_matches_intermediate_stop lists it.
    await nav(page, "/trips/table?selectedTripId=%221965216%22")
    s.entry.data.trip = { status: await statusText(page, /^Validation: 2 infos$/) }
    const tripLine = statusLine(page)
    await tripLine.getByRole("button").click()
    s.entry.data.trip.listed = (await tripLine.innerText()).replace(/\s+/g, " ").trim()
    assert.match(s.entry.data.trip.listed, /Info\s*Trip headsign matches intermediate stop/)
    await s.shot(page, "3-trip-status")

    // A route (no notices about it).
    await nav(page, "/routes/info?selectedRouteId=%221%22")
    s.entry.data.route = { status: await statusText(page, /^Validation: /) }
    assert.equal(s.entry.data.route.status, "Validation: no issues")
    await s.shot(page, "3-route-status")

    // A station: its parts' notices, each under the part's name.
    await nav(page, "/stations/station/LAKE/info")
    s.entry.data.station = { status: await statusText(page, /^Validation: /) }
    const stationLine = statusLine(page)
    await stationLine.getByRole("button").click()
    s.entry.data.station.listed = (await stationLine.innerText()).replace(/\s+/g, " ").trim()
    assert.equal(s.entry.data.station.status.replace(/ Checking…$/, ""), "Validation: 4 warnings")
    for (const part of ["LAKE_1", "LAKE_2", "LAKE_3", "LAKE_4"]) {
      assert.ok(s.entry.data.station.listed.includes(part), `${part} listed under the station`)
    }
    await s.shot(page, "3-station-status")
  })

  // ---- 4 -------------------------------------------------------------------------------------
  // Edits recheck the stored validation. A platform of Lake Merritt moves onto its neighbour
  // (A10-2 onto A10-1), then back to where it was.
  const A10_1 = { lat: "37.797296", lon: "-122.265287" }
  const A10_2 = { lat: "37.797357", lon: "-122.265232" }
  const editPosition = async (page, position) => {
    await partsTable(page, "LAKE", "A10-2")
    await page.getByRole("button", { name: "Edit", exact: true }).first().click()
    const dialog = page.getByRole("dialog")
    await dialog.waitFor()
    await dialog.getByPlaceholder("eg. 48.865").fill(position.lat)
    await dialog.getByPlaceholder("eg. 2.321").fill(position.lon)
    // What the overlay says while the save runs.
    await page.evaluate(() => {
      window.__overlay = []
      window.__overlayObserver = new MutationObserver(() => {
        const text = document.querySelector('[role="dialog"]')?.innerText ?? ""
        for (const word of ["Saving changes...", "Checking…"]) {
          if (text.includes(word) && !window.__overlay.includes(word)) window.__overlay.push(word)
        }
      })
      window.__overlayObserver.observe(document.body, {
        subtree: true,
        childList: true,
        characterData: true,
      })
    })
    await dialog.getByRole("button", { name: "Edit", exact: true }).click()
    await dialog.waitFor({ state: "detached", timeout: 120_000 })
    return page.evaluate(() => {
      window.__overlayObserver.disconnect()
      return window.__overlay
    })
  }

  // The stored warnings count once the recheck has stored its result (the overlay closes first or
  // after it; either way the count is awaited, not slept for).
  const storedWarnings = (page, warnings) =>
    page.waitForFunction(
      (expected) =>
        JSON.parse(sessionStorage.getItem("gtfs_validation_status")).outcome.counts.warnings ===
        expected,
      warnings,
      { timeout: 60_000 },
    )

  await scenario(
    "4 recheck on save: Checking…, Edited notices, counts, status, back to 146",
    async (s) => {
      const { page } = await bartSession()
      s.entry.data = { before: (await stored(page)).counts }
      assert.deepEqual(s.entry.data.before, { errors: 0, warnings: 146, infos: 45 })

      s.entry.data.overlay = await editPosition(page, A10_1)
      assert.ok(
        s.entry.data.overlay.includes("Checking…"),
        `the save overlay: ${s.entry.data.overlay}`,
      )
      await storedWarnings(page, 147)
      s.entry.data.after = (await stored(page)).counts
      assert.deepEqual(s.entry.data.after, { errors: 0, warnings: 147, infos: 45 })
      const close = (await storedNotices(page)).filter(
        (notice) => notice.code === "stops_too_close",
      )
      s.entry.data.stopsTooClose = close.map((n) => [n.fields.stopId1, n.fields.stopId2, n.origin])
      assert.equal(close.length, 7)
      const added = close.filter((notice) => notice.origin === "edit")
      assert.equal(added.length, 1)
      assert.ok([added[0].fields.stopId1, added[0].fields.stopId2].includes("A10-2"))
      assert.equal(added[0].row, null, "a rechecked notice has no row number")
      assert.equal(
        await menuButton(page).getAttribute("aria-label"),
        "Menu, Validation: 0 errors, 147 warnings",
      )

      // The Validation page marks the notice Edited.
      await validationPage(page, "?code=stops_too_close")
      await noticeTable(page, "stops_too_close").waitFor()
      s.entry.data.page = {
        counts: await severityCounts(page),
        showing: await showing(page, "stops_too_close"),
        edited: await noticeTable(page, "stops_too_close")
          .getByText("Edited", { exact: true })
          .count(),
        note: await page.getByText(/found by rechecking edits\.$/).textContent(),
      }
      assert.deepEqual(s.entry.data.page.counts, { Errors: "0", Warnings: "147", Infos: "45" })
      assert.equal(s.entry.data.page.showing, "Showing 7 of 7")
      assert.equal(s.entry.data.page.edited, 1)
      const edits = (await storedNotices(page)).filter((notice) => notice.origin === "edit")
      s.entry.data.editNotices = edits.map((n) => [
        n.code,
        n.severity,
        n.filename,
        JSON.stringify(n.fields),
      ])
      // Only the new notice is Edited: notices the recheck found again unchanged (the LAKE
      // entrances' same_name_and_description_for_stop) keep their row numbers.
      assert.equal(edits.length, 1, `Edited notices: ${JSON.stringify(s.entry.data.editNotices)}`)
      assert.equal(
        s.entry.data.page.note,
        `Validation report for bart-ok.zip, for service on 2026-12-01. ${edits.length === 1 ? "1 notice was" : `${edits.length} notices were`} found by rechecking edits.`,
      )
      await s.shot(page, "4-validation-edited")

      // The platform's own status lists the new notice.
      await partsTable(page, "LAKE", "A10-2")
      s.entry.data.status = await statusText(page, /^Validation: 1 warning$/)
      const line = statusLine(page)
      await line.getByRole("button").click()
      s.entry.data.listed = (await line.innerText()).replace(/\s+/g, " ").trim()
      assert.match(s.entry.data.listed, /Stops too close\s*with stop A10-1\s*Edited/)
      await s.shot(page, "4-platform-status-edited")

      // Moved back: the counts return.
      s.entry.data.overlayBack = await editPosition(page, A10_2)
      await storedWarnings(page, 146)
      s.entry.data.back = (await stored(page)).counts
      assert.deepEqual(s.entry.data.back, { errors: 0, warnings: 146, infos: 45 })
      const left = (await storedNotices(page)).filter((notice) => notice.origin === "edit")
      s.entry.data.editNoticesAfterBack = left.map((n) => [n.code, n.fields.stopId])
      assert.equal(
        left.filter((notice) => notice.code === "stops_too_close").length,
        0,
        "the stops_too_close notice the edit made is gone",
      )
      assert.equal(left.length, 0, `Edited notices after moving back: ${JSON.stringify(left)}`)
      assert.equal(
        await menuButton(page).getAttribute("aria-label"),
        `Menu, ${BART_WARNINGS_LABEL}`,
      )
      await validationPage(page)
      await page.getByRole("list", { name: "Notices by severity" }).waitFor()
      s.entry.data.pageBack = await severityCounts(page)
      assert.deepEqual(s.entry.data.pageBack, { Errors: "0", Warnings: "146", Infos: "45" })
      s.entry.data.noteBack = await page.getByText(/found by rechecking edits\.$/).count()
      assert.equal(s.entry.data.noteBack, left.length > 0 ? 1 : 0)
      await s.shot(page, "4-validation-back")
    },
  )

  // ---- 5 -------------------------------------------------------------------------------------
  await scenario(
    "5 Skip validation: imports, the page says skipped, no selection status",
    async (s) => {
      const { context, page } = await openApp()
      await upload(page, feed("bart-ok.zip"))
      await page.getByRole("button", { name: "Skip validation" }).click({ timeout: 120_000 })
      await s.shot(page, "5-skipping")
      await waitForApp(page)
      s.entry.data = {
        url: page.url(),
        stored: await stored(page),
        menu: await menuButton(page).getAttribute("aria-label"),
      }
      assert.equal(s.entry.data.stored.skipped, true)
      assert.equal(s.entry.data.menu, "Menu")
      const menu = await checkMenu(page, {
        label: "Validation: validation skipped",
        shot: s.shot,
        file: "5-menu-skipped",
      })
      s.entry.data.menuItem = menu.layout.text
      s.entry.data.menuBadge = menu.layout.badge
      await validationPage(page)
      const note = page.getByRole("note")
      await note.waitFor()
      s.entry.data.note = await note.textContent()
      assert.equal(
        s.entry.data.note,
        "Validation was skipped for this import. Import the feed again to validate it.",
      )
      assert.equal(await page.getByRole("button", { name: "Download report (JSON)" }).count(), 0)
      await s.shot(page, "5-validation-skipped")
      await partsTable(page, "12TH", "K10-1")
      await page.getByRole("button", { name: "Edit", exact: true }).first().waitFor()
      await page.waitForTimeout(1000)
      s.entry.data.statusLines = await page.locator("[data-validation-status]").count()
      assert.equal(s.entry.data.statusLines, 0, "a skipped import shows no selection status")
      await s.shot(page, "5-selection-no-status")
      await context.close()
    },
  )

  // ---- 6 -------------------------------------------------------------------------------------
  await scenario("6 Cancel during validation: nothing imported or stored", async (s) => {
    const { context, page } = await openApp()
    await upload(page, feed("bart-ok.zip"))
    await page.getByText(/^Validating bart-ok\.zip: /).waitFor({ timeout: 120_000 })
    await s.shot(page, "6-validating")
    await page.getByRole("button", { name: "Cancel" }).click()
    await page.getByRole("button", { name: "Upload GTFS Zip File" }).waitFor({ timeout: 120_000 })
    await page.waitForTimeout(3000)
    s.entry.data = {
      url: page.url(),
      stored: await stored(page),
      initialized: await page.evaluate(() => sessionStorage.getItem("gtfs_data_initialized")),
      progressBars: await page.getByRole("progressbar").count(),
      menus: await menuButton(page).count(),
    }
    assert.equal(new URL(page.url()).pathname, "/")
    assert.equal(s.entry.data.stored, null)
    assert.notEqual(s.entry.data.initialized, "true")
    assert.equal(s.entry.data.progressBars, 0)
    await s.shot(page, "6-importer-back")
    await context.close()
  })

  // ---- 7, 8, 9 -------------------------------------------------------------------------------
  await scenario("7 bart-stops-no-stop-id: import fails, report opens", async (s) => {
    const { context } = await failedImport(s, "7", "bart-stops-no-stop-id.zip", {
      errorTitle: "GTFS import failed",
      code: "missing_required_column",
      count: "1",
    })
    await context.close()
  })

  await scenario("8 bart-stops-extra-cell: import fails, report opens", async (s) => {
    const { context } = await failedImport(s, "8", "bart-stops-extra-cell.zip", {
      errorTitle: "GTFS import failed",
      code: "invalid_row_length",
      count: "289",
    })
    await context.close()
  })

  await scenario("9 bart-no-stops: File Validation Error, report, nothing imported", async (s) => {
    const { context, page } = await failedImport(s, "9", "bart-no-stops.zip", {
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

  // ---- 10 ------------------------------------------------------------------------------------
  // A stops.txt with only its header imports (BART's routes are there, so the app opens on Routes);
  // every stop_times row then points at a stop that is not there.
  await scenario(
    "10 bart-stops-header-only: imports, 5-digit badge fits, rows page by 25",
    async (s) => {
      const { context, page } = await openApp()
      await upload(page, feed("bart-stops-header-only.zip"))
      await waitForApp(page)
      s.entry.data = {
        url: page.url(),
        dialogs: await page.getByRole("dialog", { name: "Validation report" }).count(),
        stored: await stored(page),
      }
      assert.equal(s.entry.data.dialogs, 0)
      const label = await menuButton(page).getAttribute("aria-label")
      s.entry.data.menu = label
      assert.match(label, /^Menu, Validation: 81,020 errors, [\d,]+ warnings?$/)
      const item = label.replace(/^Menu, /, "")
      await s.shot(page, "10-app", { x: 0, y: 0, width: 1280, height: 200 })
      s.entry.data.layout = {
        light: await desktopHeaders(page, s.shot, "10", "light", { label: item, badge: "81,020" }),
      }
      await page.getByTitle("Switch to dark mode").first().click()
      await page.waitForFunction(() => document.documentElement.classList.contains("dark"))
      s.entry.data.layout.dark = await desktopHeaders(page, s.shot, "10", "dark", {
        label: item,
        badge: "81,020",
      })
      await page.getByTitle("Switch to light mode").first().click()
      await page.waitForFunction(() => !document.documentElement.classList.contains("dark"))

      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(500)
      await menuButton(page).click()
      const sheet = page.getByRole("dialog")
      await sheet.waitFor()
      await page.waitForTimeout(500)
      const sheetItem = sheet.getByRole("link", { name: item, exact: true })
      s.entry.data.layout.mobile = await itemLayout(sheetItem)
      assertItemFits(s.entry.data.layout.mobile, "mobile sheet 81,020")
      assert.equal(s.entry.data.layout.mobile.badge, "81,020")
      await s.shot(page, "10-mobile-sheet")
      await page.keyboard.press("Escape")
      await sheet.waitFor({ state: "detached" })
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.waitForTimeout(300)

      await validationPage(page)
      await page.getByRole("list", { name: "Notices by severity" }).waitFor()
      const rows = await codeRows(page)
      s.entry.data.rows = rows
      s.entry.data.counts = await severityCounts(page)
      assert.deepEqual(
        rows.find((cells) => cells[1] === "foreign_key_violation"),
        ["Error", "foreign_key_violation", "81,020"],
      )
      await expandCode(page, "foreign_key_violation")
      s.entry.data.foreignKey = { first: await showing(page, "foreign_key_violation") }
      assert.equal(s.entry.data.foreignKey.first, "Showing 25 of 81,020")
      assert.equal((await tableRows(noticeTable(page, "foreign_key_violation"))).length, 25)
      await noticeTable(page, "foreign_key_violation")
        .getByRole("button", { name: "Show 25 more" })
        .click()
      s.entry.data.foreignKey.second = await showing(page, "foreign_key_violation")
      assert.equal(s.entry.data.foreignKey.second, "Showing 50 of 81,020")
      assert.equal((await tableRows(noticeTable(page, "foreign_key_violation"))).length, 50)
      await s.shot(page, "10-validation-page")
      await noticeTable(page, "foreign_key_violation")
        .getByText(/^Showing /)
        .scrollIntoViewIfNeeded()
      await s.shot(page, "10-foreign-key-rows", undefined, true)
      s.entry.notes = "imported (routes only); no import error, so no report dialog"
      await context.close()
    },
  )

  // ---- 11 ------------------------------------------------------------------------------------
  await scenario(
    "11 big feed: imports, the page says too large to validate in the browser",
    async (s) => {
      const { context, page } = await openApp()
      await upload(page, env.GTFS_VALIDATION_LARGE_ZIP)
      const prompt = page.getByRole("heading", { name: "Browser import limit" })
      const dialog = page.getByRole("dialog", { name: "Validation report" })
      const next = (timeout) =>
        Promise.race([
          prompt.waitFor({ timeout }).then(() => "selection prompt"),
          dialog.waitFor({ timeout }).then(() => "report dialog"),
          page.waitForURL((url) => url.pathname !== "/", { timeout }).then(() => "app"),
        ])
      const steps = [await next(900_000)]
      await s.shot(page, "11-first")
      if (steps[0] === "selection prompt") {
        await page.getByRole("button", { name: "Import", exact: true }).click()
        await page.waitForTimeout(1000)
        steps.push(
          await Promise.race([
            dialog.waitFor({ timeout: 900_000 }).then(() => "report dialog"),
            page.waitForURL((url) => url.pathname !== "/", { timeout: 900_000 }).then(() => "app"),
          ]),
        )
      }
      s.entry.data = { steps }
      if (steps.at(-1) === "report dialog") {
        // The import failed, and the validation it ran first said the feed is too large.
        await page.waitForTimeout(500)
        const alerts = await dialog.getByRole("alert").allTextContents()
        s.entry.data.alerts = alerts
        assert.ok(alerts.some((text) => text.includes("too large to validate in the browser")))
        assert.ok(alerts.some((text) => text.includes("gtfs-tools validate")))
        await s.shot(page, "11-report")
      } else {
        await waitForApp(page)
        await validationPage(page)
        const alert = page.getByRole("alert").filter({ hasText: "too large to validate" })
        await alert.waitFor({ timeout: 120_000 })
        s.entry.data.alert = await alert.textContent()
        s.entry.data.menu = await menuButton(page).getAttribute("aria-label")
        assert.match(s.entry.data.alert, /gtfs-tools validate /)
        assert.equal(s.entry.data.menu, "Menu")
        await s.shot(page, "11-validation-too-large")
      }
      s.entry.data.storedAtEnd = await stored(page)
      assert.equal(s.entry.data.storedAtEnd.status, "too-large")
      s.entry.notes = `steps: ${steps.join(", ")}`
      await context.close()
    },
    { skip: env.GTFS_VALIDATION_LARGE_ZIP ? false : "GTFS_VALIDATION_LARGE_ZIP is not set" },
  )

  // ---- 12 ------------------------------------------------------------------------------------
  await scenario(
    "12 mobile 390x844 sheet and Validation page; dark theme with a row preview",
    async (s) => {
      const { page, context } = await bartSession()
      s.entry.data = {}
      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(500)
      await validationPage(page)
      await page.getByRole("list", { name: "Notices by severity" }).waitFor()
      await expandCode(page, "stops_too_close")
      await openLinks(page, "stops_too_close").first().waitFor({ timeout: 30_000 })
      s.entry.data.overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }))
      assert.ok(
        s.entry.data.overflow.scroll <= s.entry.data.overflow.client,
        `the Validation page scrolls sideways: ${JSON.stringify(s.entry.data.overflow)}`,
      )
      await s.shot(page, "12-mobile-validation")

      await menuButton(page).click()
      const sheet = page.getByRole("dialog")
      await sheet.waitFor()
      await page.waitForTimeout(500)
      s.entry.data.sheet = await sheet
        .getByRole("link")
        .evaluateAll((els) =>
          els.map((el) => el.getAttribute("aria-label") ?? el.textContent.trim()),
        )
      s.entry.data.import = await sheet.getByRole("button", { name: "Import" }).count()
      for (const name of ["Routes", "Trips", "Stations", "Export"]) {
        assert.ok(
          s.entry.data.sheet.some((text) => text.includes(name)),
          `${name} in the sheet`,
        )
      }
      assert.ok(
        s.entry.data.sheet.includes(BART_WARNINGS_LABEL),
        "the Validation item in the sheet",
      )
      assert.equal(s.entry.data.import, 1, "Import in the sheet")
      s.entry.data.layout = await itemLayout(
        sheet.getByRole("link", { name: BART_WARNINGS_LABEL, exact: true }),
      )
      assert.equal(s.entry.data.layout.badge, "146")
      assertItemFits(s.entry.data.layout, "mobile sheet 146")
      await s.shot(page, "12-mobile-sheet")
      await page.keyboard.press("Escape")
      await sheet.waitFor({ state: "detached" })

      await page.setViewportSize({ width: 1280, height: 900 })
      await page.waitForTimeout(300)
      await page.getByTitle("Switch to dark mode").first().click()
      await page.waitForFunction(() => document.documentElement.classList.contains("dark"))
      await page.waitForTimeout(400)
      assert.equal(new URL(page.url()).pathname, "/validation")
      assert.ok(await noticeTable(page, "stops_too_close").isVisible(), "a row preview is open")
      await s.shot(page, "12-dark-validation")
      await noticeTable(page, "stops_too_close").scrollIntoViewIfNeeded()
      await s.shot(page, "12-dark-row-preview", undefined, true)
      s.entry.data.dark = await desktopHeaders(page, s.shot, "12", "dark", {
        label: BART_WARNINGS_LABEL,
        badge: "146",
      })
      await context.close()
    },
  )

  // ---- 13 ------------------------------------------------------------------------------------
  await scenario(
    "13 Validate again, then Menu > Import: its validation database closes, the next import validates",
    async (s) => {
      const { context, page } = await openApp()
      await upload(page, feed("bart-ok.zip"))
      await waitForApp(page)
      // A report the app marked out of date (a recheck that could not run), set through the app's
      // own status module (the Vite dev server, whose root is src/, serves the same instance).
      const markOutdated = () =>
        page.evaluate(async () => {
          const status = await import("/lib/gtfs-validation/status.ts")
          status.setValidationStatus({
            ...status.getValidationStatus(),
            outdated: { reason: "Rechecking an edit failed: test" },
          })
        })
      const banner = page.getByTestId("validation-outdated")
      // Validate again: its validation database is a DuckDB-WASM worker of its own.
      const validateAgain = async () => {
        const opened = page.waitForEvent("worker", {
          predicate: (worker) => /duckdb/i.test(worker.url()),
          timeout: 60_000,
        })
        await banner.getByRole("button", { name: "Validate again" }).click()
        const worker = await opened
        const run = { openedAt: Date.now(), closedAt: null }
        worker.on("close", () => (run.closedAt = Date.now()))
        return run
      }
      const untilClosed = async (run, ms) => {
        for (let waited = 0; run.closedAt === null && waited < ms; waited += 50) {
          await page.waitForTimeout(50)
        }
      }
      await markOutdated()
      await validationPage(page)
      await banner.waitFor()
      // Once to its end (it clears the mark): how long a whole run keeps its database open here.
      const whole = await validateAgain()
      await banner.waitFor({ state: "detached", timeout: 120_000 })
      await untilClosed(whole, 10_000)
      assert.ok(whole.closedAt !== null, "a whole Validate again closes its database")
      const wholeMs = whole.closedAt - whole.openedAt

      // Again, and Menu > Import while it runs.
      await markOutdated()
      await banner.waitFor()
      const run = await validateAgain()
      await banner.getByRole("button", { name: "Checking…" }).waitFor()
      await page.waitForTimeout(500)
      const runningAtImport = run.closedAt === null
      await s.shot(page, "13-validating")
      await menuButton(page).click()
      const item = page
        .getByRole("menu", { name: "Menu" })
        .getByRole("menuitem", { name: "Import" })
      await item.waitFor()
      const clicked = Date.now()
      await item.click()
      await page.getByRole("button", { name: "Upload GTFS Zip File" }).waitFor({ timeout: 60_000 })
      await untilClosed(run, wholeMs + 10_000)
      s.entry.data = {
        wholeMs,
        runningAtImport,
        importAfterMs: clicked - run.openedAt,
        openMs: run.closedAt === null ? null : run.closedAt - run.openedAt,
        closeMs: run.closedAt === null ? null : run.closedAt - clicked,
        storedAfterImport: await stored(page),
      }
      assert.ok(runningAtImport, "Validate again still ran when Import was chosen")
      // Stopped, not run to its end: after Import it closed in well under the time a whole run
      // still had left.
      const left = wholeMs - s.entry.data.importAfterMs
      assert.ok(
        s.entry.data.closeMs !== null && s.entry.data.closeMs < left * 0.6,
        `closed ${s.entry.data.closeMs} ms after Import; a whole run had ${left} ms left`,
      )
      assert.equal(s.entry.data.storedAfterImport, null, "nothing stored after Import")
      await s.shot(page, "13-importer")

      // The next import validates and stores its report as usual.
      await upload(page, feed("bart-ok.zip"))
      await waitForApp(page)
      const next = await page.evaluate(() =>
        JSON.parse(sessionStorage.getItem("gtfs_validation_status")),
      )
      s.entry.data.next = {
        counts: next.outcome.counts,
        outdated: next.outdated ?? null,
        menu: await menuButton(page).getAttribute("aria-label"),
      }
      assert.deepEqual(s.entry.data.next.counts, { errors: 0, warnings: 146, infos: 45 })
      assert.equal(s.entry.data.next.outdated, null)
      assert.equal(s.entry.data.next.menu, `Menu, ${BART_WARNINGS_LABEL}`)
      await context.close()
    },
  )
} catch (error) {
  result.failure = String(error?.stack || error)
} finally {
  result.passed =
    !result.failure && result.scenarios.every((entry) => entry.passed || entry.skipped)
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
    scenarios: result.scenarios.map(({ name, passed, skipped }) => ({ name, passed, skipped })),
    errors: result.errors,
  }),
)
process.exit(result.passed ? 0 : 1)
