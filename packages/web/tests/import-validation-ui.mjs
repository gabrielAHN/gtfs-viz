// Clicks through the validation flow of the real web app (Vite dev server, headless Chromium) and
// saves screenshots for visual review: every browser import validates first behind one progress bar
// (with Skip validation and Cancel), the slim header with its file menu (Import, Export, Validation), the
// Validation page with the troubled rows (each opens a preview: the warning, an Open link to the page
// that shows it, and the feed rows, calendar or map, one view at a time), each selection's validation
// status (closed, one line a notice),
// the recheck on save, and the report a failed import opens. Not part of `yarn test`: it needs a
// staged gtfs extension repository with validation and the broken-feed zips.
//
//   GTFS_VALIDATION_REPOSITORY=<staged repo> GTFS_STATUS_FEEDS=<dir with bart-*.zip> \
//     [GTFS_VALIDATION_LARGE_ZIP=<zip too large to validate in the browser>] \
//     [GTFS_VALIDATION_SCENARIOS=<numbers, e.g. 1,2: run only these; 2, 3, 4 and 12 import bart-ok.zip
//       themselves when 1 did not run>] \
//     [GTFS_CHROMIUM=<exe>] \
//     node packages/web/tests/import-validation-ui.mjs <new out dir>
//
// The page clock is fixed at 2026-12-01 12:00 local time, so the date rules (expired_calendar) give
// BART 191 notices: Errors 0, Warnings 146, Infos 45, in 7 codes. Scenarios:
//   1 bart-ok.zip upload: "Validating bart-ok.zip: ..." under one progress bar that never goes
//     backwards, then the import, then the app; the file button is named "File: bart-ok.zip" (no
//     validation count on it) and the Validation item shows the badge; the header is at most 48 px tall and
//     nothing is clipped at 1280x800 and 1024x768; the Validation page (counts, 7 codes, rows with a
//     select button and no link until selected, Show 25 more), both downloads against the stored
//     report, a reload on /validation
//   2 Open links from the previews: a platform (stops_too_close), a trip
//     (trip_headsign_matches_intermediate_stop), a service (expired_calendar), each landing selected
//     with the notice's warning; none for unused_shape; in a feed whose station has a notice of its
//     own (BART has none), a station, whose warning links back to the notice's preview
//   3 selection statuses: a platform from stops_too_close lists its notice and links to the whole
//     report on its row (code= and notice=, no subject=), a platform without notices says
//     "Validation: no issues", a trip, a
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
//   12 mobile 390x844: the sheet lists the items, the Validation page (a notice's preview open) has no
//     horizontal overflow; the dark theme: the Validation page with the preview open
//   13 a report marked out of date: Validate again runs to its end once (its time), then again with
//     File > Import while it runs: its validation database (a DuckDB-WASM worker) closes in under
//     60% of the time a whole run still had left, nothing is stored, and bart-ok.zip imported next
//     validates as usual
//   14-21 the header's Edits tab, file menu and whole-feed export, on one bart-ok.zip session (the stop
//     edit of 16 is reverted by 20; each one sets up what it needs when run alone):
//   14 the header at 20 widths (320-1920, height 800), light, no edits, and dark at 390, 820, 1280:
//     at most 48 px, no two controls overlapping, every control in the viewport, no sideways scroll
//   15 tabs: labels from 1024, icons only at 768-1023 (names kept, tooltips on hover and focus), no
//     tab row below 768; the file button named "File: bart-ok.zip" without digits or "Checking" (at 1280 and 390);
//     the Validation item keeps 146 and says "Checking…" during Validate again; File > Export
//     downloads gtfs.zip (BART's 7 files, each with its table's row count), the URL unchanged
//   16 a stop edit through the UI: within 2 s Edits after Stops, the Edited badge ("File: bart-ok.zip, edited"),
//     the file button never shows a digit or "Checking" while the recheck runs, badge contrast
//     >= 4.5 in both themes, File > Export goes to /export with no download
//   17 the same 20 widths with edits
//   18 Export edited feed downloads gtfs-edited.zip (the same files, the edited stop, the overlay)
//   19 390x844 with edits: Edited on the file button; the sheet (Navigation, Edits, Export edited feed) has no
//     Import, Export or Validation; File > Export goes to /export
//   20 reverting the edit on /export: the Edits tab and the badge go within 2 s; File > Export
//     downloads gtfs.zip again
//   21 a failed export: "Export failed: ..." alert below the header, the overlay cleared
//   22-28 a limited import (the page lowers the browser import limit to 12 MB, a test-only hook, so
//     bart-ok.zip gets the "Browser memory limit" prompt, which starts at the recommended files).
//     Each run: nothing validated or stored before the answer; the chosen files validated (the bar
//     never goes backwards), then imported; the stored report records leftOut and has no notice
//     caused by a left-out file; the header's tabs and every list and map view open without a page
//     error; the Validation page says which files were not validated; Validate again keeps the
//     file set, the notices, the counts and the note
//   22 stop_times.txt left out (Recommended)
//   23 Cancel in the prompt: nothing validated, imported or stored
//   24 Skip validation after the prompt: stored skipped, the chosen files imported
//   25, 26 GTFS_PARIS_ZIP=<paris.zip> (skipped without it; the real import limit): the recommended
//     files (26 also unticks pathways.txt); records the selected files, the validation's status,
//     counts and time, the import's time, the tabs, the Chromium processes' peak memory
//     (GTFS_PARIS_VALIDATE_AGAIN=1 also runs Validate again on Paris, which crashes the tab)
//   27 stop_times.txt, calendar.txt and calendar_dates.txt left out
//   28 stop_times.txt and shapes.txt left out
//   37-41 the Validation page's notice tables (helpers/trip-pairs-feed.mjs: two-trip notices): the
//     Subject column is first, a select button in each row; GTFS Viz column labels (data-field keeps the
//     validator's name); duplicate_trips and block_trips_with_overlapping_stop_times open the trips view
//     comparing both trips; a duplicated trip id opens that trip with its note; the Subject column at
//     the left at 390 and 1280 px, light and dark
//   42-46 (removed by agent/notice-landing) drew a notice's map on the Validation page
//   53-55 the compact landing page (agent/landing-slim; the import bar since agent/landing-url):
//   53 the landing panel: wordmark title and tagline, the one-line mode switch, Choose file (click,
//     Tab + Enter opens the picker), a zip dropped anywhere on the page (the overlay), the Examples
//     menu (its six names, Escape), the small icon buttons; fits 1280x900 and 390x844
//   54 the memory prompt: one-sentence reason, two chips, a one-line row per file, Details collapsed,
//     at most 60% of 1280x900
//   55 the progress card (Skip validation, Cancel) and the error card (Details collapsed, Try again)
//   56 the memory prompt by keyboard: focus moves in, Tab stays inside, Escape is Cancel
//   57-61 a view reached with a notice in its URL (noticeCode, noticeSubject, as the Open links build
//     them) has its selection status listing the notice, closed on arrival with the notice first
//     (agent/link-status; the links feed):
//   57 a service notice: the services tab, the service's status listing it; a status not linked to
//     is closed
//   58 the pathways flow: a pathway's and a node's status in their panel; a pathway the flow
//     cannot draw is listed by the station's
//   59 a shape notice is listed by its trip's status under the shape; a boarding area's by its
//     platform's
//   60 a two-trip notice is listed by the selected trip's status
//   61 over ten notices on one subject: the linked notice first, the rest behind "and N more"
//   62-71 the import bar (agent/landing-url, agent/import-one): one URL field with one button
//     (Choose file while the field is empty, Load URL once it holds text), the mode and an Examples
//     menu; a second server on another port serves the URL fixtures (/cors/* with CORS, /plain/*
//     without):
//   62 a URL with CORS lands like a chosen file in each mode (Import + validate, Import, Validate)
//     and gets the memory prompt over the import limit; nothing fetched before the submit or from
//     the page's query string
//   63 a URL without CORS: the inline CORS error (download the zip, then Choose file), nothing imported
//   64 inline errors: HTTP 404, not a zip, network error, another scheme; an empty field submits
//     nothing
//   65 the Examples menu by keyboard (Enter, arrows, Escape, Enter loads the example, answered by
//     page.route with bart-ok.zip)
//   66 a zip dropped anywhere on the landing page: the overlay while dragging, then the import
//   67 the storage note (OPFS blocked by the test): one line, Retry storage reopens storage
//   68 layout: at most 140 px under the tagline at 1280, one row for the field and its button, focus
//     rings, hover keeps text and background colours, text >= 4.5:1 and edges >= 3:1, light and dark
//   69 one import button: Choose file (type=button, opens the picker, imports) while the field is
//     empty, the same element named Load URL (type=submit; Enter and click submit) once it holds a
//     link, one width in both states, Clear URL, an empty Enter does nothing; 1280 and 390, light and
//     dark
//   70 the GitHub, Docs and theme buttons on /: one row centred under the import bar (within 24 px,
//     after the storage note), not in the top-right corner; Tab order, hover, the theme still switches
//   71 a zip dragged over an open dialog (the validation report, the memory prompt) is refused: no
//     overlay, the drag cancelled, nothing imported, the dialog stays
//   72 (agent/import-one) hover on a selection status's links keeps text and background colours,
//     light and dark
//   73-74 a view reached with a notice in its URL marks the data at fault (agent/calendar-view;
//     helpers/calendar-feed.mjs):
//   73 a calendar notice (expired_calendar, big_gap_in_service, service_has_no_active_day_of_the_week,
//     unexpected_enum_value): the service tab's Calendar strip under the banner (dates as 4 Jan 2026 with
//     the GTFS value and <time datetime>, weekdays, exceptions folded behind "Show dates" above six, a
//     dates-only service says so) with the field at fault marked [data-notice-highlight] (the end date
//     as "Ended <date>", the gap, the weekdays, the weekday named), in view, edge and icon >= 3:1, light
//     and dark at 1280 and 390, no colour change on hover; selecting another service, a foreign or
//     malformed noticeCode mark nothing; with GTFS_NYC_SUBWAY_ZIP the user's case (expired_calendar for
//     service ASP26GEN-1038-Sunday-00_C41 on route 1)
//   74 a route notice (invalid_color, route_short_name_too_long, route_color_contrast): route Info marks
//     the field it names, adding its row (Color, Short Name, Text Color) when the table does not show it
//   74b every routes.txt column: a row-level route notice marks the row on Info; a column the route
//     object lacks (continuous_pickup, continuous_drop_off, network_id) is added with the notice's value
//     and the note "Value from the feed file (routes.txt)"; the stoptimes-continuous+ fixture (route R4)
//   74c a service no trip uses: /routes/service?selectedServiceId=<id> with no route shows the service's
//     panel (title, note, calendar strip with its marks, status listing the notice) instead of a
//     redirect
//   hover on a marked row keeps its colours (74, light and dark); a big_gap_in_service marks the removed
//     dates inside the gap and unfolds them (73, NYC Saturday service ASP26GEN-1039-Saturday-00_C63)
//   83 the import field (agent/import-url): 48 px with 16 px text, grows to show a whole link, Clear
//     shrinks it; refused links (credentials, other schemes) explained with no request; a signed
//     link's query only in the field and its download; the six Example Datasets links downloaded
//     through the field (real network; GTFS_URL_NETWORK=0 skips that part)
//   84 a service with no calendar.txt row (agent/dates-only; helpers/dates-only-feed.mjs): First and
//     Last date come from its valid dates; a value that is no GTFS date (2026-13-01, 2026-12-25,
//     2026010) is never one of them and is listed as written, marked; 1280 and 390
//   85-89 a notice row on the Validation page opens a preview (agent/notice-landing): the warning, an
//     Open link (or why no page shows it) and the feed rows and map behind Table/Map tabs: 85 selection
//     by mouse and keyboard, one preview per table, the tabs, nothing navigates until Open; 86 Open lands
//     on the platform, its section closed, the notice its one line (an edit that fixes it: fixed);
//     87 a notice no page shows says why; 88 a platform's status link opening its notice's preview, in
//     view and focused; 89 the preview and the landing warning at 390 and 1280 px, light and dark
//   90-94 the header's file button (agent/file-menu): the feed's name (cut with an ellipsis, the full
//     name in its accessible name and tooltip), its dropdown (Import, Export, Validation with the
//     count) by mouse and keyboard, Escape closing it at once, the phone sheet with navigation only
//   95-97 long validation output scrolls in a box of its own (agent/notice-size): 95 an opened code's
//     rows, the table's head and the opened notice in view; 96 over ten notices in a selection's
//     section, and in a map's popup and the pathways editor's panel, which scroll themselves; 97 an id
//     or a code wider than a phone's screen breaks into lines, and a calendar's weekdays stay whole
// Writes <out>/result.json, the screenshots and the downloaded report files.
import assert from "node:assert/strict"
import { execFile } from "node:child_process"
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
const { linksFeedFiles, linksFeedZip } = await import("./helpers/links-feed.mjs")
const { mapFeedFiles, mapFeedZip } = await import("./helpers/map-feed.mjs")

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
  await page.getByRole("button", { name: "Choose file", exact: true }).waitFor({ timeout: 180_000 })
  // The app loads gtfs into its database at start; wait for that before importing.
  for (let waited = 0; !requests.slice(seen).some((url) => url.includes("gtfs.duckdb")); ) {
    if ((waited += 250) > 180_000) throw new Error("the app never loaded the gtfs extension")
    await page.waitForTimeout(250)
  }
  await page.waitForTimeout(1500)
  return { context, page }
}

const upload = (page, path) => page.locator('input[type="file"]').setInputFiles(path)
// After File > Import the landing page is taken down and built again while the database resets, under an
// overlay: a file given before the overlay is gone is lost.
const resetDone = (page) =>
  page
    .getByText("Resetting database...", { exact: true })
    .waitFor({ state: "hidden", timeout: 60_000 })
// The Examples menu has run its open effects (focus on an item, Escape and outside clicks handled).
const menuReady = (page) =>
  page.waitForFunction(() => document.activeElement?.getAttribute("role") === "menuitem", null, {
    timeout: 10_000,
  })

// The header's file button (the feed's name; its dropdown holds Import, Export and Validation).
const menuButton = (page) => page.getByRole("button", { name: /^File/ })
// The phone's hamburger, which opens the navigation sheet.
const navButton = (page) => page.getByRole("button", { name: "Navigation", exact: true })
const BART_FILE_BUTTON = "File: bart-ok.zip"

// The import is done when the app has left the importer and its header has the file button.
const waitForApp = async (page) => {
  // A failed import fails here at once with the importer's own message (not a 5-minute timeout);
  // an error box already there (an earlier import on this page) is not watched.
  const stale = await page.getByTestId("import-error").count()
  const failed = (
    stale ? new Promise(() => {}) : page.getByTestId("import-error").waitFor({ timeout: 300_000 })
  )
    .then(async () => {
      const box = page.getByTestId("import-error")
      const details = page.getByTestId("import-error-details")
      if (await details.count()) await details.evaluate((el) => (el.open = true)).catch(() => {})
      return (await box.innerText().catch(() => "")).replace(/\s+/g, " ").trim()
    })
    .catch(() => null)
  const left = page.waitForURL((url) => url.pathname !== "/", { timeout: 300_000 }).then(() => null)
  const error = await Promise.race([left, failed.then((text) => text ?? new Promise(() => {}))])
  if (error) throw new Error(`the import failed: ${error}`)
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

// The Validation page's rows by code: [severity, code, count]. The code is the row's: its cell also has
// the code's notes ("may be out of date", "12 fixable").
const codeRows = (page) =>
  page.locator("tr[data-code]").evaluateAll((trs) =>
    trs.map((tr) => {
      const [severity, , count] = [...tr.cells].map((td) => td.textContent.trim())
      return [severity, tr.getAttribute("data-code"), count]
    }),
  )

// "stops_too_close" -> "Stops too close" (lib/gtfs-validation/entities.ts codeTitle)
const codeTitleOf = (code) => {
  const words = code.replace(/_/g, " ")
  return words.charAt(0).toUpperCase() + words.slice(1)
}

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

// Round 10 (agent/notice-landing): a notice row on the Validation page is selected through its
// Subject button (notice-select) and opens a short preview under it (notice-preview): the warning
// (severity, title, one-line description) and an Open link (notice-open) to the page that shows it,
// or a line saying why no page does (notice-no-page), then the feed rows at fault and a map
// (notice-panel) when the notice has them.
const inlineRows = (page, code) => noticeTable(page, code).getByTestId("notice-row")
const inlineSelect = (page, code, n) => inlineRows(page, code).nth(n).getByTestId("notice-select")
// The box a code's rows scroll in (notice-box): its visible size, how far it scrolls, and where the
// table's head, last column, open row and preview are, in px from the visible part's top left. `page`
// is the page around it: how far it scrolls sideways, and where it is.
const readBox = (page, code) =>
  noticeTable(page, code)
    .getByTestId("notice-box")
    .evaluate((box) => {
      const { top, left } = box.getBoundingClientRect()
      const at = (selector) => {
        const r = box.querySelector(selector)?.getBoundingClientRect()
        if (!r) return null
        const y = top + box.clientTop
        const x = left + box.clientLeft
        return { top: r.top - y, bottom: r.bottom - y, left: r.left - x, right: r.right - x }
      }
      return {
        width: box.clientWidth,
        height: box.clientHeight,
        scrolls: { x: box.scrollWidth - box.clientWidth, y: box.scrollHeight - box.clientHeight },
        head: at("thead"),
        lastColumn: at("thead th:last-child"),
        row: at("tr[data-selected=true]"),
        preview: at("[data-testid=notice-preview]"),
        page: { x: document.documentElement.scrollWidth - innerWidth, y: scrollY },
      }
    })
// What the open preview of `code`'s table shows, once it knows whether a page shows the notice.
const readPreview = async (page, code) => {
  const preview = noticeTable(page, code).getByTestId("notice-preview")
  await preview.waitFor({ timeout: 60_000 })
  await page.waitForFunction(
    (el) => el.getAttribute("data-state") !== "loading",
    await preview.elementHandle(),
    { timeout: 60_000 },
  )
  return preview.evaluate((el) => {
    const text = (sel) => el.querySelector(sel)?.textContent.replace(/\s+/g, " ").trim() ?? null
    const link = el.querySelector("[data-testid=notice-open]")
    const box = el.getBoundingClientRect()
    return {
      state: el.getAttribute("data-state"),
      severity: text("[data-testid=notice-severity]"),
      title: text("[data-testid=notice-title]"),
      description: text("[data-testid=notice-description]"),
      fields: el.querySelectorAll("[data-testid=notice-fields] [data-field]").length,
      link: link
        ? { name: link.textContent.replace(/\s+/g, " ").trim(), href: link.getAttribute("href") }
        : null,
      note: text("[data-testid=link-note]"),
      noPage: text("[data-testid=notice-no-page]"),
      links: el.querySelectorAll("a[href]").length,
      tables: el.querySelectorAll("table").length,
      maps: el.querySelectorAll("canvas, [data-testid=notice-map-preview]").length,
      rows: el.querySelector("[data-testid=notice-panel]")?.getAttribute("data-state") ?? null,
      feedRows: el.querySelectorAll("[data-testid=notice-in-feed] tbody tr").length,
      map: !!el.querySelector("[data-testid=notice-map]"),
      height: Math.round(box.height),
      width: Math.round(box.width),
      inView: box.top < innerHeight && box.bottom > 0,
    }
  })
}
// Where a selection status's "See on the Validation page" lands: the whole report (no subject filter)
// with the notice's code open and its row selected, its preview open and in view.
const readLanding = async (page, code) => {
  await page.waitForURL((url) => url.pathname === "/validation", { timeout: 60_000 })
  const url = new URL(page.url())
  await readPreview(page, code)
  // The row scrolls into view a frame after the page's own scroll to the code row.
  await page.waitForTimeout(500)
  const preview = await readPreview(page, code)
  const selected = noticeTable(page, code).locator("[data-selected=true]")
  const count = await selected.count()
  return {
    url: url.pathname + url.search,
    subject: url.searchParams.get("subject"),
    code: url.searchParams.get("code"),
    notice: url.searchParams.get("notice"),
    filter: await page.getByTestId("subject-filter").count(),
    selected: count,
    selectedText: count ? (await selected.first().innerText()).replace(/\s+/g, " ").trim() : null,
    inView: preview.inView,
    link: preview.link?.name ?? null,
  }
}
// Asserts readLanding's result: the whole report, on one selected row of `code` matching `row`.
const assertLanding = (landed, code, row) => {
  assert.equal(landed.subject, null, "the link opens the whole report, not a subject filter")
  assert.equal(landed.filter, 0, "no subject filter")
  assert.equal(landed.code, code)
  assert.match(landed.notice ?? "", /^[0-9a-z]{1,7}$/)
  assert.equal(landed.selected, 1, "the notice's row is selected")
  assert.match(landed.selectedText ?? "", row)
  assert.ok(landed.inView, "the preview is in view")
}
// Selects `code`'s n-th notice (on /validation?code=<code>) and reads its preview.
const openPreview = async (page, code, n = 0) => {
  if (!new URL(page.url()).search.includes(`code=${code}`)) {
    await validationPage(page, `?code=${code}`)
  }
  await noticeTable(page, code).waitFor({ timeout: 60_000 })
  const button = inlineSelect(page, code, n)
  await button.waitFor({ timeout: 60_000 })
  if ((await button.getAttribute("aria-expanded")) !== "true") await button.click()
  assert.equal(await button.getAttribute("aria-expanded"), "true", `${code} #${n} expanded`)
  return readPreview(page, code)
}
// The index of the first notice of `code` whose row text matches `match`.
const rowWhere = async (page, code, match) => {
  if (!new URL(page.url()).search.includes(`code=${code}`)) {
    await validationPage(page, `?code=${code}`)
  }
  await noticeTable(page, code).waitFor({ timeout: 60_000 })
  await inlineRows(page, code).first().waitFor({ timeout: 60_000 })
  // Each row's cells joined with " | " (their text runs together otherwise: "T1", "2" -> "T12").
  const texts = await inlineRows(page, code).evaluateAll((rows) =>
    rows.map((row) =>
      [...row.cells].map((cell) => cell.textContent.replace(/\s+/g, " ").trim()).join(" | "),
    ),
  )
  const n = texts.findIndex((text) =>
    typeof match === "string" ? text.includes(match) : match.test(text),
  )
  assert.ok(n >= 0, `${code}: a notice matching ${match} (${texts.slice(0, 5).join(" | ")})`)
  return n
}
// Selects the first notice of `code` whose row text matches `match` and reads its preview.
const openPreviewWhere = async (page, code, match) =>
  openPreview(page, code, await rowWhere(page, code, match))
// The open preview's Open link.
const previewLink = (page, code) => noticeTable(page, code).getByTestId("notice-open")
// Selects `code`'s n-th notice (or the one matching `match`), clicks its preview's Open link and
// waits for the page it opens; returns the preview and the link's href.
const openFromPreview = async (page, code, match = 0) => {
  const preview =
    typeof match === "number"
      ? await openPreview(page, code, match)
      : await openPreviewWhere(page, code, match)
  assert.equal(preview.state, "link", `${code}: an Open link (${preview.noPage})`)
  const link = previewLink(page, code)
  const href = await link.getAttribute("href")
  await link.click()
  await page.waitForURL((url) => url.pathname !== "/validation", { timeout: 60_000 })
  return { ...preview, href, id: preview.link.name.replace(/^Open \S+ /, "") }
}
// The open previews on the page: the code tables holding one.
const openPreviews = (page) =>
  page
    .locator("[data-testid=notice-preview]")
    .evaluateAll((els) =>
      els.map((el) => el.closest("[data-testid^=notices-]")?.getAttribute("data-testid")),
    )
// No Open column, no separate Map toggle, and no link in any notice table but in an open preview and
// the Fix of a notice that has one (validation-fixes-ui.mjs).
const noOpenColumn = async (page) => {
  const found = await page.locator("[data-testid^=notices-]").evaluateAll((tables) =>
    tables.map((t) => ({
      id: t.getAttribute("data-testid"),
      open: [...t.querySelectorAll("thead th")].some((th) => th.textContent.trim() === "Open"),
      links: [...t.querySelectorAll("a[href]")].filter(
        (a) =>
          !a.closest("[data-testid=notice-preview]") &&
          !a.matches('[data-testid=notice-fix][href^="/export?fix="]'),
      ).length,
      cells: t.querySelectorAll("[data-testid=notice-open-cell]").length,
      toggles: t.querySelectorAll("[data-testid=notice-map-toggle]").length,
    })),
  )
  for (const t of found) {
    assert.equal(t.open, false, `${t.id}: no Open column`)
    assert.equal(t.links, 0, `${t.id}: no link outside the preview`)
    assert.equal(t.cells, 0, `${t.id}: no Open cell`)
    assert.equal(t.toggles, 0, `${t.id}: no separate Map toggle`)
  }
  return found.length
}
// The preview: the warning, its link, and the feed rows (a table) and map when the notice has them;
// not the notice's values (the row has them).
const assertPreview = (preview, code) => {
  assert.equal(preview.title, codeTitleOf(code), `${code}: title`)
  assert.match(preview.severity, /^(Error|Warning|Info)$/)
  assert.equal(preview.fields, 0, `${code}: no notice values in the preview (the row has them)`)
  assert.ok(preview.links <= 1, `${code}: at most the Open link (${preview.links})`)
}

// The notice the page an Open link lands on: listed first in the selection's validation section
// (SubjectStatus, data-notice-focus), which stays closed on arrival and lists each notice as its error
// line. Notes whether the section was closed, opens it and reads the notice's line.
const landingSection = (page) =>
  page.locator("[data-validation-status][data-notice-focus]:visible").first()
const landingWarning = (page) =>
  page.locator("[data-notice-landing]:visible [data-testid=notice-warning]").first()
const readLandingWarning = async (page, timeout = 60_000) => {
  const section = landingSection(page)
  await section.waitFor({ timeout })
  const toggle = section.locator("button[aria-expanded]").first()
  const closed = (await toggle.getAttribute("aria-expanded")) === "false"
  if (closed) await toggle.click()
  const warning = landingWarning(page)
  await warning.waitFor({ timeout })
  const read = await warning.evaluate((el) => {
    const text = (sel) => el.querySelector(sel)?.textContent.replace(/\s+/g, " ").trim() ?? null
    const back = [...el.querySelectorAll("a[href]")].find((a) =>
      a.textContent.includes("See on the Validation page"),
    )
    const box = el.getBoundingClientRect()
    return {
      severity: text("[data-testid=notice-severity]") ?? el.getAttribute("data-severity"),
      title: text("[data-testid=notice-title]"),
      description: text("[data-testid=notice-description]"),
      // The notice's line as shown: the error, what else it is about, its link.
      line: el.closest("li")?.innerText.replace(/\s+/g, " ").trim() ?? null,
      // Nothing more than the error: no details, no rows, no map, no Check again.
      more: el.querySelectorAll(
        "[data-testid=notice-panel], [data-testid=notice-details-toggle], [data-testid=notice-check], table, canvas",
      ).length,
      fixed: !!el.closest("li")?.querySelector("[data-testid=notice-fixed]"),
      back: back?.getAttribute("href") ?? null,
      width: Math.round(box.width),
      right: Math.round(box.right),
      inView: box.top < innerHeight && box.bottom > 0,
    }
  })
  return { ...read, closed }
}
// The Open links of `code`'s notices on the page, row by row (each row's preview): { name, href,
// note } for a row a page shows, null for one none does. Leaves the last preview open.
const rowLinks = async (page, code) => {
  if (!new URL(page.url()).search.includes(`code=${code}`)) {
    await validationPage(page, `?code=${code}`)
  }
  await noticeTable(page, code).waitFor({ timeout: 60_000 })
  await inlineRows(page, code).first().waitFor({ timeout: 60_000 })
  const count = await inlineRows(page, code).count()
  const links = []
  for (let n = 0; n < count; n += 1) {
    const preview = await openPreview(page, code, n)
    links.push(preview.link ? { ...preview.link, note: preview.note } : null)
  }
  if (count > 0) await inlineSelect(page, code, count - 1).click()
  return links
}
// Opens the preview of `code`'s notice whose Open link is named `name` (and leaves it open);
// returns the link (a Locator), its href and note.
const rowLink = async (page, code, name) => {
  if (!new URL(page.url()).search.includes(`code=${code}`)) {
    await validationPage(page, `?code=${code}`)
  }
  await noticeTable(page, code).waitFor({ timeout: 60_000 })
  await inlineRows(page, code).first().waitFor({ timeout: 60_000 })
  const count = await inlineRows(page, code).count()
  const seen = []
  for (let n = 0; n < count; n += 1) {
    const preview = await openPreview(page, code, n)
    seen.push(preview.link?.name ?? null)
    if (preview.link?.name === name) {
      return { link: previewLink(page, code), href: preview.link.href, note: preview.note }
    }
  }
  assert.fail(`${code}: no Open link named ${name} (${seen.join(", ")})`)
}
// Clicks the Open link `name` of `code`'s notices on the Validation page; returns the landing URL.
const clickOpen = async (page, code, name) => {
  await validationPage(page, `?code=${code}`)
  const { link, href } = await rowLink(page, code, name)
  await link.click()
  await page.waitForFunction(() => location.pathname !== "/validation", undefined, {
    timeout: 30_000,
  })
  return { href, url: new URL(page.url()) }
}
// A search without the notice's key (it depends on the notice's values, which tests do not fix).
const withoutKey = (search) => {
  const params = new URLSearchParams(search)
  assert.match(params.get("noticeKey") ?? "", /^[0-9a-z]{1,7}$/, `a notice key in ${search}`)
  params.delete("noticeKey")
  const rest = params.toString()
  return rest ? `?${rest}` : ""
}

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
        // The file button's name may end in an ellipsis by design (agent/file-menu): allowed when
        // the full name is in the button's accessible name and tooltip.
        const designed =
          inner.matches("[data-testid=file-name]") &&
          getComputedStyle(inner).textOverflow === "ellipsis" &&
          el.getAttribute("title") === inner.textContent &&
          (el.getAttribute("aria-label") ?? "").includes(inner.textContent)
        if (
          !designed &&
          inner.scrollWidth > inner.clientWidth + 1 &&
          getComputedStyle(inner).display !== "inline"
        ) {
          cutOff.push(name)
        }
      }
      if (rect.height > 40) wrapped.push(name)
    }
    const menu = [...header.querySelectorAll("button")].find((button) =>
      button.getAttribute("aria-label")?.startsWith("File"),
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
  assert.ok(layout.badgeInsideMenu, `${where}: the badge is inside the file button`)
  assert.ok(!layout.pageOverflow, `${where}: horizontal overflow`)
}

// An item of the file menu (a popover) or of the mobile sheet: its text on one line, nothing cut off,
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

// Opens the header's file menu (desktop), checks its items and closes it. Returns the Validation item's
// layout; `shot` saves the open menu.
const checkMenu = async (page, { label, badge, shot, file }) => {
  await menuButton(page).click()
  const menu = page.getByRole("menu", { name: "File" })
  await menu.waitFor()
  const items = await menu
    .getByRole("menuitem")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label") ?? el.textContent.trim()))
  assert.equal(items.length, 3, `the file menu's items: ${items}`)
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

// The desktop header at 1280x800 and 1024x768: its layout, the open file menu's item, a screenshot of each.
const desktopHeaders = async (
  page,
  shot,
  prefix,
  theme,
  { label, badge, edited = false, file = "bart-ok.zip" },
) => {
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
    assert.equal(
      header.menu.name,
      edited ? `File: ${file}, edited` : `File: ${file}`,
      `${where}: the file button's name`,
    )
    await shot(page, `${prefix}-header-${width}-${theme}`, { x: 0, y: 0, width, height: 80 })
    const menu = await checkMenu(page, {
      label,
      badge,
      shot,
      file: `${prefix}-menu-${width}-${theme}`,
    })
    assertItemFits(menu.layout, `${where} file menu item`)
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
  // A scenario that closed the shared session's context (12 does) leaves it unusable: open again.
  if (shared?.page.isClosed()) shared = null
  if (shared) current = shared.page
  if (!shared) {
    shared = await openApp()
    await upload(shared.page, feed("bart-ok.zip"))
    await waitForApp(shared.page)
  }
  return shared
}

// Whether the session has edits right now, read from the app's own database through its own
// reader (the one the header uses), not from what the scenarios ran before.
const sessionHasEdits = (page) =>
  page.evaluate(async () => {
    const { default: DuckDB } = await import("/context/duckdbConfig.tsx")
    const { readHasEdits } = await import("/lib/duckdb/DataEditing/editsState.ts")
    const { conn } = await DuckDB()
    return readHasEdits(conn)
  })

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
    "1 bart-ok.zip upload: one progress bar, file button, header fit, Validation page, downloads, reload",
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

      // The file button and the Validation item.
      const counts = await stored(page)
      s.entry.data.stored = counts
      assert.deepEqual(counts.counts, { errors: 0, warnings: 146, infos: 45 })
      assert.equal(counts.status, "complete")
      await menuButton(page).waitFor()
      assert.equal(await menuButton(page).getAttribute("aria-label"), BART_FILE_BUTTON)
      await page.getByRole("button", { name: BART_FILE_BUTTON, exact: true }).waitFor()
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
      // Each row opens in place (agent/validation-inline): a select button on each, no link.
      await inlineSelect(page, "stops_too_close", 0).waitFor({ timeout: 30_000 })
      s.entry.data.stopsTooClose.selects = await noticeTable(page, "stops_too_close")
        .getByTestId("notice-select")
        .count()
      assert.equal(s.entry.data.stopsTooClose.selects, 6, "a select button on each row")
      assert.equal(s.entry.data.stopsTooClose.links, 0, "no Open link")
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
      assert.equal(s.entry.data.unknownColumn.links, 0, "unknown_column has no link")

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
  // A notice opens in place on the Validation page (agent/validation-inline; it was an Open link to
  // the view of its subject): the panel shows the feed rows the notice is about, the field at fault
  // marked, and a map when it has a place. The entity's own view lists the notice, its link opening
  // the notice on the Validation page.
  await scenario(
    "2 Open links from the previews: platform, trip, service, station, each landing with the notice's warning; none for unused_shape",
    async (s) => {
      const { page } = await bartSession()
      s.entry.data = {}

      // A platform: the station's parts map with the part selected and the notice's warning.
      const platform = await openFromPreview(page, "stops_too_close", "K10-1")
      assertPreview(platform, "stops_too_close")
      await page.waitForURL((url) => url.pathname === "/stations/parts/map", { timeout: 60_000 })
      const platformUrl = new URL(page.url())
      s.entry.data.platform = {
        href: platform.href,
        url: platformUrl.pathname + platformUrl.search,
        warning: await readLandingWarning(page),
        status: await statusText(page, /^Validation: 1 warning/),
      }
      assert.equal(platformUrl.searchParams.get("selectedStationId"), "12TH")
      assert.equal(platformUrl.searchParams.get("selectedNodeId"), "K10-1")
      assert.equal(platform.href, platformUrl.pathname + platformUrl.search)
      assert.equal(s.entry.data.platform.warning.title, "Stops too close")
      assert.match(s.entry.data.platform.warning.line, /with stop K10-2/)
      assert.ok(s.entry.data.platform.warning.closed, "the section is closed on arrival")
      assert.equal(s.entry.data.platform.warning.more, 0, "just the notice's line")
      await s.shot(page, "2-open-platform")

      // A trip: the trips table with the trip selected.
      await validationPage(page, "?code=trip_headsign_matches_intermediate_stop")
      const trip = await openFromPreview(page, "trip_headsign_matches_intermediate_stop")
      await page.waitForURL((url) => url.pathname === "/trips/table", { timeout: 60_000 })
      const tripUrl = new URL(page.url())
      await page.getByText(trip.id, { exact: true }).first().waitFor({ timeout: 60_000 })
      s.entry.data.trip = {
        ...trip,
        url: tripUrl.pathname + tripUrl.search,
        warning: await readLandingWarning(page),
        status: await statusText(page, /^Validation: /),
      }
      assert.equal(JSON.parse(tripUrl.searchParams.get("selectedTripId")), trip.id)
      assert.equal(
        s.entry.data.trip.warning.title,
        codeTitleOf("trip_headsign_matches_intermediate_stop"),
      )
      // Opened from its Open link the status lists the notices after the counts once opened.
      assert.match(s.entry.data.trip.status, /^Validation: \d+ infos?\b/)
      await s.shot(page, "2-open-trip")

      // A service: the route's Service tab with the service selected.
      await validationPage(page, "?code=expired_calendar")
      const service = await openFromPreview(page, "expired_calendar")
      await page.waitForURL((url) => url.pathname === "/routes/service", { timeout: 60_000 })
      const serviceUrl = new URL(page.url())
      await page.getByText(service.id, { exact: true }).first().waitFor({ timeout: 60_000 })
      s.entry.data.service = {
        ...service,
        url: serviceUrl.pathname + serviceUrl.search,
        banner: await page.getByText(service.id, { exact: true }).first().locator("..").innerText(),
        warning: await readLandingWarning(page),
      }
      assert.equal(serviceUrl.searchParams.get("selectedServiceId"), service.id)
      assert.ok(serviceUrl.searchParams.get("selectedRouteId"), "a route for the service")
      assert.match(s.entry.data.service.banner, /SERVICE/i)
      assert.equal(s.entry.data.service.warning.title, codeTitleOf("expired_calendar"))
      await s.shot(page, "2-open-service")

      // A shape that no trip uses: no page shows it, so no link.
      await validationPage(page, "?code=unused_shape")
      s.entry.data.unusedShape = {
        rows: (await tableRows(noticeTable(page, "unused_shape"))).length,
        links: await rowLinks(page, "unused_shape"),
      }
      assert.equal(s.entry.data.unusedShape.rows, 2)
      assert.deepEqual(
        s.entry.data.unusedShape.links,
        [null, null],
        "unused_shape has no Open link",
      )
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
      const code = "same_name_and_description_for_stop"
      await validationPage(second.page, `?code=${code}&subject=stop:LAKE`)
      await noticeTable(second.page, code).waitFor({ timeout: 60_000 })
      s.entry.data.station = { showing: await showing(second.page, code) }
      assert.equal(s.entry.data.station.showing, "Showing 1 of 1")
      s.entry.data.station.preview = await openPreview(second.page, code)
      assertPreview(s.entry.data.station.preview, code)
      assert.equal(s.entry.data.station.preview.link?.name, "Open stop LAKE")
      await noticeTable(second.page, code).scrollIntoViewIfNeeded()
      await s.shot(second.page, "2-station-notice", undefined, true)
      const stationHref = new URL(s.entry.data.station.preview.link.href, "http://app.invalid")
      assert.equal(stationHref.pathname, "/stations/station/LAKE")
      assert.equal(stationHref.searchParams.get("noticeCode"), code)
      assert.equal(stationHref.searchParams.get("noticeSubject"), "stop:LAKE")
      await previewLink(second.page, code).click()
      await second.page.waitForURL((url) => url.pathname.startsWith("/stations/station/LAKE"), {
        timeout: 60_000,
      })
      await second.page
        .getByText("Lake Merritt", { exact: true })
        .first()
        .waitFor({ timeout: 60_000 })
      s.entry.data.station.url = new URL(second.page.url()).pathname
      s.entry.data.station.warning = await readLandingWarning(second.page)
      assert.equal(s.entry.data.station.warning.title, codeTitleOf(code))
      s.entry.data.station.status = await statusText(second.page, /^Validation: /)
      assert.match(s.entry.data.station.status, /warning/)
      await s.shot(second.page, "2-open-station")
      // The warning's link goes back to the notice on the Validation page, its preview open.
      await landingWarning(second.page)
        .getByRole("link", { name: "See on the Validation page" })
        .click()
      await second.page.waitForURL((url) => url.pathname === "/validation", { timeout: 60_000 })
      s.entry.data.station.back = await readPreview(second.page, code)
      assert.equal(s.entry.data.station.back.link?.name, "Open stop LAKE")
      await s.shot(second.page, "2-station-back")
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
    await line.getByRole("button").first().click()
    s.entry.data.platform.listed = (await line.innerText()).replace(/\s+/g, " ").trim()
    assert.match(s.entry.data.platform.listed, /Stops too close · Two stops[\s\S]*with stop K10-2/)
    await s.shot(page, "3-platform-status")
    await line.getByRole("link", { name: "See on the Validation page" }).last().click()
    // The whole report, on the notice's row: selected, its preview open and in view.
    s.entry.data.platform.landed = await readLanding(page, "stops_too_close")
    assertLanding(s.entry.data.platform.landed, "stops_too_close", /K10-1/)
    s.entry.data.platform.counts = await severityCounts(page)
    assert.deepEqual(s.entry.data.platform.counts, { Errors: "0", Warnings: "146", Infos: "45" })
    await s.shot(page, "3-validation-for-platform")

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
    assert.match(s.entry.data.trip.listed, /Trip headsign matches intermediate stop · /)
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
    if (shared && page === shared.page) shared.edited = true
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
      // The file button no longer says anything about validation; the edit makes it "edited".
      assert.equal(await menuButton(page).getAttribute("aria-label"), `${BART_FILE_BUTTON}, edited`)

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
      await line.getByRole("button").first().click()
      s.entry.data.listed = (await line.innerText()).replace(/\s+/g, " ").trim()
      assert.match(s.entry.data.listed, /Stops too close[\s\S]*with stop A10-1\s*Edited/)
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
      // Moved back, the stop still has its Edit row: the file button stays "edited".
      assert.equal(await menuButton(page).getAttribute("aria-label"), `${BART_FILE_BUTTON}, edited`)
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
      assert.equal(s.entry.data.menu, BART_FILE_BUTTON)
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
    await page
      .getByRole("button", { name: "Choose file", exact: true })
      .waitFor({ timeout: 120_000 })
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
    const code = "invalid_row_length"
    const { context, page } = await failedImport(s, "8", "bart-stops-extra-cell.zip", {
      errorTitle: "GTFS import failed",
      code,
      count: "289",
    })
    // The dialog's rows open nothing: the box they scroll in takes the focus, and the keys scroll it.
    await page.getByRole("button", { name: "View validation report" }).click()
    await expandCode(page, code)
    s.entry.data.box = await readBox(page, code)
    assert.ok(s.entry.data.box.height <= 0.7 * 900, `the box's height: ${s.entry.data.box.height}`)
    assert.ok(s.entry.data.box.scrolls.y > 0, "25 rows scroll in the box")
    const box = page.getByRole("region", { name: `Notices of ${code}` })
    await box.focus()
    await page.keyboard.press("PageDown")
    await page.waitForFunction((el) => el.scrollTop > 0, await box.elementHandle(), {
      timeout: 5_000,
    })
    await s.shot(page, "8-box-scrolled")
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
      s.entry.data.menu = await menuButton(page).getAttribute("aria-label")
      assert.equal(
        s.entry.data.menu,
        "File: bart-stops-header-only.zip",
        "the file button carries no validation count",
      )
      // The Validation item's name, from the stored counts (the file menu's items are checked below).
      const { errors, warnings } = s.entry.data.stored.counts
      const item = `Validation: ${errors.toLocaleString("en-US")} errors, ${warnings.toLocaleString("en-US")} warning${warnings === 1 ? "" : "s"}`
      assert.match(item, /^Validation: 81,020 errors, [\d,]+ warnings?$/)
      await s.shot(page, "10-app", { x: 0, y: 0, width: 1280, height: 200 })
      s.entry.data.layout = {
        light: await desktopHeaders(page, s.shot, "10", "light", {
          label: item,
          badge: "81,020",
          file: "bart-stops-header-only.zip",
        }),
      }
      await page.getByTitle("Switch to dark mode").first().click()
      await page.waitForFunction(() => document.documentElement.classList.contains("dark"))
      s.entry.data.layout.dark = await desktopHeaders(page, s.shot, "10", "dark", {
        label: item,
        badge: "81,020",
        file: "bart-stops-header-only.zip",
      })
      await page.getByTitle("Switch to light mode").first().click()
      await page.waitForFunction(() => !document.documentElement.classList.contains("dark"))

      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(500)
      // On a phone the Validation item is in the file menu (agent/file-menu), not the sheet.
      const mobileMenu = await checkMenu(page, {
        label: item,
        badge: "81,020",
        shot: s.shot,
        file: "10-mobile-file-menu",
      })
      s.entry.data.layout.mobile = mobileMenu.layout
      assertItemFits(s.entry.data.layout.mobile, "mobile file menu 81,020")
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
      const prompt = page.getByRole("heading", { name: "Browser memory limit" })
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
        await page.getByTestId("import-prompt-start").click()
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
        assert.match(s.entry.data.menu, /^File: /)
        assert.doesNotMatch(s.entry.data.menu, /Validation|\d+ (errors|warnings)/)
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
      // A notice's preview at 390: the warning and its Open link (agent/notice-landing).
      s.entry.data.preview = await openPreview(page, "stops_too_close")
      assertPreview(s.entry.data.preview, "stops_too_close")
      assert.equal(s.entry.data.preview.state, "link")
      assert.ok(s.entry.data.preview.width <= 390, `inside: ${s.entry.data.preview.width}`)
      s.entry.data.overflow = await page.evaluate(() => ({
        scroll: document.documentElement.scrollWidth,
        client: document.documentElement.clientWidth,
      }))
      assert.ok(
        s.entry.data.overflow.scroll <= s.entry.data.overflow.client,
        `the Validation page scrolls sideways: ${JSON.stringify(s.entry.data.overflow)}`,
      )
      await s.shot(page, "12-mobile-validation")

      // The sheet (the hamburger) keeps the navigation; Import, Export and Validation are in the
      // file menu, which shows on phones too (agent/file-menu).
      await navButton(page).click()
      const sheet = page.getByRole("dialog")
      await sheet.waitFor()
      await page.waitForTimeout(500)
      // The file menu's Export is a download button with no edits and the /export link with edits:
      // decided from the session's real edit state, not from which scenarios ran before.
      const edited = await sessionHasEdits(page)
      s.entry.data.edited = edited
      s.entry.data.sheet = await sheet.locator("a, button").evaluateAll((els) =>
        els.map((el) => ({
          tag: el.tagName.toLowerCase(),
          name: el.getAttribute("aria-label") ?? el.textContent.trim(),
          href: el.getAttribute("href"),
        })),
      )
      for (const name of ["Routes", "Trips", "Stations"]) {
        assert.ok(
          s.entry.data.sheet.some((item) => item.tag === "a" && item.name.includes(name)),
          `${name} in the sheet`,
        )
      }
      for (const name of ["Export", "Import"]) {
        assert.equal(
          await sheet.getByRole("link", { name, exact: true }).count(),
          0,
          `no ${name} link in the sheet`,
        )
        assert.equal(
          await sheet.getByRole("button", { name, exact: true }).count(),
          0,
          `no ${name} button in the sheet`,
        )
      }
      assert.equal(
        await sheet.getByRole("link", { name: /^Validation/ }).count(),
        0,
        "no Validation item in the sheet",
      )
      await s.shot(page, "12-mobile-sheet")
      await page.keyboard.press("Escape")
      await sheet.waitFor({ state: "detached" })

      // The file menu at 390: Import, Export, Validation with its count, the badge inside the item.
      const fileMenu = await checkMenu(page, {
        label: BART_WARNINGS_LABEL,
        badge: "146",
        shot: s.shot,
        file: "12-mobile-file-menu",
      })
      s.entry.data.fileMenu = fileMenu.items
      s.entry.data.layout = fileMenu.layout
      assertItemFits(s.entry.data.layout, "mobile file menu 146")
      await menuButton(page).click()
      await page.getByRole("menu", { name: "File" }).waitFor()
      await page.waitForTimeout(300)
      const exportItem = page
        .getByRole("menu", { name: "File" })
        .getByRole("menuitem", { name: /Export$/ })
      s.entry.data.export = await exportItem.evaluate((el) => ({
        tag: el.tagName.toLowerCase(),
        href: el.getAttribute("href"),
      }))
      if (edited) {
        assert.equal(s.entry.data.export.tag, "a", "with edits Export is a link")
        assert.equal(s.entry.data.export.href, "/export")
      } else {
        assert.equal(s.entry.data.export.tag, "button", "with no edits Export is a download button")
      }
      await page.keyboard.press("Escape")
      await page.getByRole("menu", { name: "File" }).waitFor({ state: "detached" })

      await page.setViewportSize({ width: 1280, height: 900 })
      await page.waitForTimeout(300)
      await page.getByTitle("Switch to dark mode").first().click()
      await page.waitForFunction(() => document.documentElement.classList.contains("dark"))
      await page.waitForTimeout(400)
      assert.equal(new URL(page.url()).pathname, "/validation")
      assert.ok(await noticeTable(page, "stops_too_close").isVisible(), "the notice table is open")
      assert.equal(
        await noticeTable(page, "stops_too_close").getByTestId("notice-preview").count(),
        1,
        "its preview too",
      )
      await s.shot(page, "12-dark-validation")
      await noticeTable(page, "stops_too_close").scrollIntoViewIfNeeded()
      await s.shot(page, "12-dark-row-preview", undefined, true)
      s.entry.data.dark = await desktopHeaders(page, s.shot, "12", "dark", {
        label: BART_WARNINGS_LABEL,
        badge: "146",
        edited: await sessionHasEdits(page),
      })
      await context.close()
    },
  )

  // ---- 13 ------------------------------------------------------------------------------------
  await scenario(
    "13 Validate again, then File > Import: its validation database closes, the next import validates",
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

      // Again, and File > Import while it runs.
      await markOutdated()
      await banner.waitFor()
      const run = await validateAgain()
      await banner.getByRole("button", { name: "Checking…" }).waitFor()
      await page.waitForTimeout(500)
      const runningAtImport = run.closedAt === null
      await s.shot(page, "13-validating")
      await menuButton(page).click()
      const item = page
        .getByRole("menu", { name: "File" })
        .getByRole("menuitem", { name: "Import" })
      await item.waitFor()
      const clicked = Date.now()
      await item.click()
      await page
        .getByRole("button", { name: "Choose file", exact: true })
        .waitFor({ timeout: 60_000 })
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
      await resetDone(page)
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
      assert.equal(s.entry.data.next.menu, BART_FILE_BUTTON)
      await context.close()
    },
  )
  // ---- 14 - 21 -------------------------------------------------------------------------------
  // The header's Edits tab, file menu and whole-feed export (TASK-H). One session shared by 14-21:
  // bart-ok.zip imported, then (16) a real stop edit, kept until the revert of 20.
  const WIDTHS = [
    320, 360, 390, 414, 600, 640, 700, 767, 768, 800, 820, 900, 1000, 1023, 1024, 1100, 1180, 1280,
    1440, 1920,
  ]
  const SHOT_WIDTHS = [390, 768, 820, 1023, 1024, 1280]
  const DARK_WIDTHS = [390, 820, 1280]
  const BART_FILES = [
    "calendar.txt",
    "calendar_dates.txt",
    "routes.txt",
    "shapes.txt",
    "stop_times.txt",
    "stops.txt",
    "trips.txt",
  ]

  // The header's controls (links, buttons, the title) at the viewport's size: each one's box, the
  // pairs that overlap by more than half a pixel (a control inside another does not count), the ones
  // outside the viewport or the header, and the page's horizontal overflow.
  const fitReport = (page) =>
    page.evaluate(() => {
      const header = document.querySelector("header")
      const box = header.getBoundingClientRect()
      const viewport = document.documentElement.clientWidth
      const shown = (el) => {
        const style = getComputedStyle(el)
        const rect = el.getBoundingClientRect()
        return (
          style.visibility !== "hidden" &&
          style.display !== "none" &&
          rect.width > 0 &&
          rect.height > 0
        )
      }
      const nameOf = (el) =>
        el.getAttribute("aria-label") || el.textContent.trim().slice(0, 30) || el.tagName
      const controls = [...header.querySelectorAll('a, button, h1, [role="link"]')]
        .filter(shown)
        .map((el) => ({
          el,
          name: nameOf(el),
          title: el.getAttribute("title") ?? "",
          rect: el.getBoundingClientRect(),
        }))
      const overlaps = []
      const outside = []
      for (const [i, a] of controls.entries()) {
        if (
          a.rect.left < -0.5 ||
          a.rect.right > viewport + 0.5 ||
          a.rect.top < -0.5 ||
          a.rect.bottom > window.innerHeight + 0.5
        ) {
          outside.push(`${a.name} (${Math.round(a.rect.left)}..${Math.round(a.rect.right)})`)
        } else if (a.rect.top < box.top - 0.5 || a.rect.bottom > box.bottom + 0.5) {
          outside.push(`${a.name} (outside the header)`)
        }
        for (const b of controls.slice(i + 1)) {
          if (a.el.contains(b.el) || b.el.contains(a.el)) continue
          const x = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left)
          const y = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top)
          if (x > 0.5 && y > 0.5) overlaps.push([a.name, b.name, Math.round(x * 10) / 10])
        }
      }
      return {
        headerHeight: box.height,
        controls: controls.map((control) => control.name),
        titles: controls.map((control) => control.title),
        overlaps,
        outside,
        overflow: [document.documentElement.scrollWidth, viewport],
      }
    })

  const setTheme = async (page, dark) => {
    const isDark = await page.evaluate(() => document.documentElement.classList.contains("dark"))
    if (isDark === dark) return
    await page
      .getByTitle(dark ? "Switch to dark mode" : "Switch to light mode")
      .first()
      .click()
    await page.waitForFunction(
      (want) => document.documentElement.classList.contains("dark") === want,
      dark,
    )
    await page.waitForTimeout(300)
  }

  // H1: the header at each width: at most 48 px, no two controls overlapping, every control in the
  // viewport, no sideways scrolling. Returns every problem found (not only the first).
  const sweep = async (page, { widths, theme, state, prefix, shot }) => {
    const problems = []
    const reports = {}
    // The same page in every state (a page of its own can be wider than a narrow screen).
    await page.setViewportSize({ width: 1280, height: 800 })
    await nav(page, "/stations/map")
    await page.getByRole("button", { name: /^File/ }).first().waitFor()
    for (const width of widths) {
      await page.setViewportSize({ width, height: 800 })
      await page.waitForTimeout(250)
      const report = await fitReport(page)
      reports[width] = {
        height: report.headerHeight,
        controls: report.controls.length,
        overlaps: report.overlaps,
      }
      const at = `${theme}/${state} ${width}px`
      if (report.headerHeight > 48) problems.push(`${at}: header ${report.headerHeight}px tall`)
      // GitHub and Docs are in the side sheet below 768 px, not in the header; from 768 px they
      // are in the header. The theme switcher is in the header at every width.
      for (const name of ["GitHub", "Docs"]) {
        const shown = report.controls.filter((control) => control === name).length
        if (width < 768 && shown > 0) problems.push(`${at}: the header shows ${name} below 768 px`)
        if (width >= 768 && shown !== 1) problems.push(`${at}: the header shows ${shown} ${name}`)
      }
      if (!report.titles.some((title) => /^Switch to (dark|light) mode$/.test(title))) {
        problems.push(`${at}: no theme switcher in the header`)
      }
      for (const [a, b, px] of report.overlaps) {
        problems.push(`${at}: "${a}" overlaps "${b}" by ${px}px`)
      }
      for (const name of report.outside) problems.push(`${at}: outside: ${name}`)
      if (report.overflow[0] > report.overflow[1]) {
        problems.push(
          `${at}: scrollWidth ${report.overflow[0]} > clientWidth ${report.overflow[1]}`,
        )
      }
      if (SHOT_WIDTHS.includes(width) && theme === "light") {
        await shot(page, `${prefix}-header-${width}-${state}`, { x: 0, y: 0, width, height: 80 })
      }
      if (DARK_WIDTHS.includes(width) && theme === "dark") {
        await shot(page, `${prefix}-header-${width}-dark-${state}`, {
          x: 0,
          y: 0,
          width,
          height: 80,
        })
      }
    }
    return { problems, reports }
  }

  // bart-ok.zip imported once for scenarios 14-21; `edited` says whether the stop edit is in.
  let headerSession
  const downloads = []
  const menuSession = async (wantEdited) => {
    if (!headerSession) {
      if (shared) {
        await shared.context.close().catch(() => {})
        shared = null
      }
      const opened = await openApp()
      opened.page.on("download", (download) => downloads.push(download.suggestedFilename()))
      await upload(opened.page, feed("bart-ok.zip"))
      await waitForApp(opened.page)
      headerSession = { ...opened, edited: false }
    }
    current = headerSession.page
    const { page } = headerSession
    await page.setViewportSize({ width: 1280, height: 900 })
    if (wantEdited && !headerSession.edited) {
      await editPosition(page, A10_1)
      headerSession.edited = true
      await edits(page)
        .waitFor({ timeout: 10_000 })
        .catch(() => {})
    } else if (!wantEdited && headerSession.edited) {
      await revertStopEdit(page)
      headerSession.edited = false
    }
    return headerSession
  }

  const mainNav = (page) => page.getByRole("navigation", { name: "Main" })
  const edits = (page) => mainNav(page).getByRole("link", { name: "Edits", exact: true })
  const exportEdited = (page) =>
    page.getByRole("button", { name: "Export edited feed", exact: true })

  // The visible file button (at every width): its name, its text and its Edited badge.
  const menuTrigger = (page) =>
    page.evaluate(() => {
      const button = [...document.querySelectorAll("button")].find(
        (el) =>
          el.getAttribute("aria-label")?.startsWith("File") && el.getBoundingClientRect().width > 0,
      )
      if (!button) return null
      const badge = button.querySelector('[data-testid="edited-badge"]')
      return {
        name: button.getAttribute("aria-label"),
        text: button.textContent.trim(),
        popover: button.getAttribute("aria-haspopup") === "menu",
        badge: badge && {
          text: badge.textContent.trim(),
          visible: badge.getBoundingClientRect().width > 0,
        },
      }
    })

  // The visible buttons and links inside `rootSelector` that have no accessible name (aria-label,
  // aria-labelledby, visible text, an image's alt, or a title, as the accessible name computation
  // takes them), described by their tag and classes.
  const unnamedControls = (page, rootSelector) =>
    page.evaluate((selector) => {
      const textOf = (el) => {
        if (el.getAttribute("aria-hidden") === "true") return ""
        if (el.tagName === "IMG") return el.getAttribute("alt") ?? ""
        let text = ""
        for (const node of el.childNodes) {
          if (node.nodeType === Node.TEXT_NODE) text += node.textContent
          else if (node.nodeType === Node.ELEMENT_NODE) text += textOf(node)
        }
        return text
      }
      const nameOf = (el) => {
        const label = el.getAttribute("aria-label")?.trim()
        if (label) return label
        const by = el.getAttribute("aria-labelledby")
        if (by) {
          const text = by
            .split(/\s+/)
            .map((id) => document.getElementById(id)?.textContent ?? "")
            .join(" ")
            .trim()
          if (text) return text
        }
        return textOf(el).trim() || el.getAttribute("title")?.trim() || ""
      }
      const found = []
      for (const root of document.querySelectorAll(selector)) {
        for (const el of root.querySelectorAll('a, button, [role="button"], [role="link"]')) {
          const rect = el.getBoundingClientRect()
          if (rect.width === 0 || rect.height === 0) continue
          if (!nameOf(el))
            found.push(`${el.tagName.toLowerCase()}.${String(el.className).slice(0, 60)}`)
        }
      }
      return found
    }, rootSelector)

  // The Edited badge's text against its background, from the computed colours (the canvas turns any
  // CSS colour into sRGB; translucent backgrounds are composited down the ancestors).
  const badgeContrast = (page) =>
    page.evaluate(() => {
      const badge = [...document.querySelectorAll('[data-testid="edited-badge"]')].find(
        (el) => el.getBoundingClientRect().width > 0,
      )
      if (!badge) return null
      const ctx = document.createElement("canvas").getContext("2d", { willReadFrequently: true })
      const rgba = (css) => {
        ctx.clearRect(0, 0, 1, 1)
        ctx.fillStyle = "#000"
        ctx.fillStyle = css
        ctx.fillRect(0, 0, 1, 1)
        const [r, g, b, a] = ctx.getImageData(0, 0, 1, 1).data
        return [r, g, b, a / 255]
      }
      const over = (top, bottom) => {
        const a = top[3] + bottom[3] * (1 - top[3])
        return [0, 1, 2]
          .map((i) => (top[i] * top[3] + bottom[i] * bottom[3] * (1 - top[3])) / (a || 1))
          .concat(a)
      }
      let background = [255, 255, 255, 1]
      const chain = []
      for (let el = badge; el; el = el.parentElement) chain.push(el)
      for (const el of chain.reverse()) {
        const colour = rgba(getComputedStyle(el).backgroundColor)
        if (colour[3] > 0) background = over(colour, background)
      }
      const text = over(rgba(getComputedStyle(badge).color), background)
      const luminance = ([r, g, b]) =>
        [r, g, b]
          .map((v) => v / 255)
          .map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4))
          .reduce((sum, v, i) => sum + v * [0.2126, 0.7152, 0.0722][i], 0)
      const [hi, lo] = [luminance(text), luminance(background)].sort((x, y) => y - x)
      return {
        ratio: Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100,
        text: text.slice(0, 3).map(Math.round),
        background: background.slice(0, 3).map(Math.round),
      }
    })

  // What a tab shows at the current width: its label (is the text visible, how wide is the link).
  const tabReport = (page) =>
    page.evaluate(() => {
      const nav = document.querySelector('nav[aria-label="Main"]')
      const navShown =
        !!nav && getComputedStyle(nav).display !== "none" && nav.getBoundingClientRect().width > 0
      const tabs = {}
      for (const label of ["Routes", "Trips", "Stations", "Stops", "Edits"]) {
        const link = [...(nav?.querySelectorAll('a, [role="link"]') ?? [])].find(
          (a) => a.textContent.replace(/[^\p{L}]/gu, "") === label,
        )
        if (!link) continue
        // The element holding the label's text (a screen-reader-only label is a 1 px box).
        let labelWidth = 0
        const walker = document.createTreeWalker(link, NodeFilter.SHOW_TEXT)
        for (let node = walker.nextNode(); node; node = walker.nextNode()) {
          if (node.textContent.trim() !== label) continue
          labelWidth = node.parentElement.getBoundingClientRect().width
        }
        const rect = link.getBoundingClientRect()
        tabs[label] = {
          shown: rect.width > 0,
          labelWidth,
          linkWidth: rect.width,
          disabled: link.getAttribute("aria-disabled") === "true",
        }
      }
      return { navShown, tabs }
    })

  // The zip a download saved: its names, and each file's rows.
  const zipOf = async (download, file) => {
    const path = join(outDir, file)
    await download.saveAs(path)
    const zip = await JSZip.loadAsync(await readFile(path))
    const names = Object.keys(zip.files).sort()
    const files = {}
    for (const name of names) {
      const rows = csvRows(await zip.file(name).async("string")).filter(
        (row) => !(row.length === 1 && row[0] === ""),
      )
      files[name] = { header: rows[0], rows: rows.slice(1) }
    }
    return { suggested: download.suggestedFilename(), names, files }
  }

  const waitDownload = async (page, action) => {
    const download = page.waitForEvent("download", { timeout: 60_000 })
    // (A rejection while the action is still running must not be an unhandled one.)
    download.catch(() => {})
    await action()
    return download
  }

  // Reverts the stop edit on the Export page; returns when the page says there are no edits.
  const revertStopEdit = async (page) => {
    await nav(page, "/export")
    await page.getByRole("button", { name: "Revert" }).first().waitFor({ timeout: 60_000 })
    await page.getByRole("button", { name: "Revert" }).first().click()
    await page.getByRole("heading", { name: "No edits to review" }).waitFor({ timeout: 120_000 })
  }

  // ---- 14 ------------------------------------------------------------------------------------
  await scenario("14 header at 20 widths, light and dark, no edits (H1)", async (s) => {
    const { page } = await menuSession(false)
    await setTheme(page, false)
    const light = await sweep(page, {
      widths: WIDTHS,
      theme: "light",
      state: "noedits",
      prefix: "14",
      shot: s.shot,
    })
    await setTheme(page, true)
    const dark = await sweep(page, {
      widths: DARK_WIDTHS,
      theme: "dark",
      state: "noedits",
      prefix: "14",
      shot: s.shot,
    })
    await setTheme(page, false)
    s.entry.data = {
      light: light.reports,
      dark: dark.reports,
      problems: [...light.problems, ...dark.problems],
    }
    assert.deepEqual(
      s.entry.data.problems,
      [],
      `header problems:\n${s.entry.data.problems.join("\n")}`,
    )
  })

  // ---- 15 ------------------------------------------------------------------------------------
  await scenario(
    "15 tabs by width, file button name, Validation count, Export downloads gtfs.zip (H2 H3 H4 H5)",
    async (s) => {
      const { page } = await menuSession(false)
      s.entry.data = {}

      // H2: full tabs from 1024, icons only at 768-1023 (names kept, tooltips), no tab row below 768.
      s.entry.data.tabs = {}
      for (const width of [1024, 1180, 1440, 1023, 900, 768, 767, 640, 390]) {
        await page.setViewportSize({ width, height: 800 })
        await page.waitForTimeout(250)
        const report = await tabReport(page)
        const trigger = await menuTrigger(page)
        s.entry.data.tabs[width] = { ...report, menu: trigger?.name, popover: trigger?.popover }
        if (width >= 1024) {
          assert.ok(report.navShown, `${width}: the tab row`)
          for (const label of ["Routes", "Trips", "Stations", "Stops"]) {
            assert.ok(
              report.tabs[label]?.labelWidth > 20,
              `${width}: the ${label} label is visible`,
            )
          }
        } else if (width >= 768) {
          assert.ok(report.navShown, `${width}: the tab row`)
          for (const label of ["Routes", "Trips", "Stations", "Stops"]) {
            const tab = report.tabs[label]
            assert.ok(tab, `${width}: the ${label} tab`)
            assert.ok(
              tab.labelWidth <= 2,
              `${width}: ${label} shows only its icon (${tab.labelWidth}px)`,
            )
            assert.ok(
              tab.linkWidth < 56,
              `${width}: ${label} is an icon button (${tab.linkWidth}px)`,
            )
            assert.equal(
              await mainNav(page).getByRole("link", { name: label, exact: true }).count(),
              1,
              `${width}: the accessible name of the ${label} tab`,
            )
          }
        } else {
          assert.ok(!report.navShown, `${width}: no tab row`)
          assert.ok(trigger, `${width}: the file button is visible`)
          assert.ok(
            await navButton(page).isVisible(),
            `${width}: the navigation (hamburger) button is visible`,
          )
        }
        assert.equal(trigger?.popover, true, `${width}: the file menu button`)
      }
      // Hover and focus show a tab's name in a tooltip at 900 px.
      await page.setViewportSize({ width: 900, height: 800 })
      await page.waitForTimeout(300)
      s.entry.data.tooltips = {}
      const tabs900 = (await tabReport(page)).tabs
      for (const label of ["Routes", "Trips", "Stations", "Stops"]) {
        const link = mainNav(page).getByRole("link", { name: label, exact: true })
        // A tab the feed has nothing for keeps its "No ... in the file" tooltip.
        // (Radix renders the text twice: visible, and for screen readers.)
        const expected = tabs900[label].disabled ? /^No \w+ in the file/ : new RegExp(`^${label}`)
        const tooltip = () =>
          page
            .locator("[data-radix-popper-content-wrapper]")
            .filter({ hasText: expected })
            .first()
            .waitFor({ state: "visible", timeout: 4000 })
            .then(
              () => true,
              () => false,
            )
        await link.hover()
        const byHover = await tooltip()
        await page.mouse.move(600, 500)
        await page
          .locator("[data-radix-popper-content-wrapper]")
          .waitFor({ state: "detached", timeout: 4000 })
          .catch(() => {})
        await link.focus()
        const byFocus = await tooltip()
        await link.blur()
        await page.waitForTimeout(300)
        s.entry.data.tooltips[label] = {
          hover: byHover,
          focus: byFocus,
          disabled: tabs900[label].disabled,
        }
        assert.ok(byHover, `hovering ${label} shows its tooltip`)
        assert.ok(byFocus, `focusing ${label} shows its tooltip`)
      }
      await mainNav(page).getByRole("link", { name: "Routes", exact: true }).hover()
      await page
        .locator("[data-radix-popper-content-wrapper]")
        .filter({ hasText: /^Routes/ })
        .first()
        .waitFor({ state: "visible", timeout: 4000 })
      // The views list under the tab does not cover the tooltip (the tooltip is the topmost thing
      // at its centre).
      s.entry.data.tooltipOnTop = await page.evaluate(() => {
        const tip = [...document.querySelectorAll("[data-radix-popper-content-wrapper]")].find(
          (el) => el.textContent.startsWith("Routes"),
        )
        const box = tip.getBoundingClientRect()
        const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2)
        const list = document.querySelector("nav ul")?.getBoundingClientRect()
        return {
          ok: tip.contains(at),
          tip: [box.left, box.top, box.right, box.bottom].map(Math.round),
          list: list && [list.left, list.top, list.right, list.bottom].map(Math.round),
          covering: at && `${at.tagName}.${String(at.className).slice(0, 80)}`,
        }
      })
      assert.equal(
        s.entry.data.tooltipOnTop.ok,
        true,
        `the views list does not cover the tooltip: ${JSON.stringify(s.entry.data.tooltipOnTop)}`,
      )
      await s.shot(page, "15-tabs-icons-900", { x: 0, y: 0, width: 900, height: 120 })
      await page.mouse.move(600, 500)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.waitForTimeout(300)

      // H3: the file button: name File: bart-ok.zip, no digit from validation, no "Checking", no
      // Edited badge; at both widths.
      s.entry.data.trigger = {}
      for (const width of [1280, 390]) {
        await page.setViewportSize({ width, height: width === 390 ? 844 : 900 })
        await page.waitForTimeout(300)
        const trigger = await menuTrigger(page)
        s.entry.data.trigger[width] = trigger
        assert.ok(trigger, `${width}: a file button`)
        assert.equal(trigger.name, BART_FILE_BUTTON, `${width}: the file button's name`)
        assert.doesNotMatch(trigger.text, /\d|Checking/, `${width}: the file button's text`)
        assert.equal(trigger.badge, null, `${width}: no Edited badge without edits`)
      }
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.waitForTimeout(300)

      // H4: the Validation item keeps the count.
      const menu = await checkMenu(page, {
        label: BART_WARNINGS_LABEL,
        badge: "146",
        shot: s.shot,
        file: "15-menu-open",
      })
      s.entry.data.menuItems = menu.items

      // H5: File > Export with no edits downloads gtfs.zip and stays on the page.
      const before = page.url()
      await menuButton(page).click()
      const exportItem = page
        .getByRole("menu", { name: "File" })
        .getByRole("menuitem", { name: /Export$/ })
      const download = await waitDownload(page, () => exportItem.click())
      const zip = await zipOf(download, "15-gtfs.zip")
      s.entry.data.zip = {
        suggested: zip.suggested,
        files: Object.fromEntries(Object.entries(zip.files).map(([k, v]) => [k, v.rows.length])),
      }
      assert.equal(zip.suggested, "gtfs.zip")
      assert.equal(page.url(), before, "the page stays where it was")
      assert.deepEqual(zip.names, BART_FILES)
      const counts = await page.evaluate(async () => {
        const { default: DuckDB } = await import("/context/duckdbConfig.tsx")
        const { conn } = await DuckDB()
        const count = async (table) =>
          Number((await conn.query(`SELECT COUNT(*) AS n FROM ${table}`)).toArray()[0].n)
        return {
          "calendar.txt": await count("calendar"),
          "calendar_dates.txt": await count("CalendarDatesView"),
          "routes.txt": await count("routes"),
          "shapes.txt": await count("shapes"),
          "stop_times.txt": await count("StopTimesView"),
          "stops.txt": await count("stops"),
          "trips.txt": await count("trips"),
        }
      })
      s.entry.data.appCounts = counts
      for (const name of BART_FILES) {
        assert.ok(zip.files[name].header.length >= 2, `${name} has a header`)
        assert.equal(zip.files[name].rows.length, counts[name], `${name}: the rows of its table`)
      }

      // H4: "Checking…" on the Validation item during a recheck (Validate again on an out-of-date
      // report), and none on the file button.
      await page.evaluate(async () => {
        const status = await import("/lib/gtfs-validation/status.ts")
        status.setValidationStatus({
          ...status.getValidationStatus(),
          outdated: { reason: "Rechecking an edit failed: test" },
        })
      })
      await validationPage(page)
      const banner = page.getByTestId("validation-outdated")
      await banner.waitFor()
      await banner.getByRole("button", { name: "Validate again" }).click()
      await banner.getByRole("button", { name: "Checking…" }).waitFor()
      const during = await menuTrigger(page)
      assert.equal(during.name, BART_FILE_BUTTON)
      assert.doesNotMatch(during.text, /\d|Checking/)
      await menuButton(page).click()
      const item = page
        .getByRole("menu", { name: "File" })
        .getByRole("menuitem", { name: /^Validation/ })
      await item.waitFor()
      s.entry.data.checking = (await item.innerText()).replace(/\s+/g, " ").trim()
      assert.match(s.entry.data.checking, /Checking…/, "the Validation item says Checking…")
      await s.shot(page, "15-menu-checking", { x: 0, y: 0, width: 1280, height: 260 })
      await page.keyboard.press("Escape")
      await banner.waitFor({ state: "detached", timeout: 180_000 })
      await page.getByRole("list", { name: "Notices by severity" }).waitFor()
      assert.deepEqual(await severityCounts(page), { Errors: "0", Warnings: "146", Infos: "45" })

      // On a phone with no edits: File > Export downloads gtfs.zip and the page stays where it was
      // (the user's "File > Export downloads the existing dataset"); the sheet no longer has Export.
      assert.equal(await sessionHasEdits(page), false, "this session has no edits")
      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(400)
      const pathBefore = new URL(page.url()).pathname
      await navButton(page).click()
      const sheet = page.getByRole("dialog")
      await sheet.waitFor()
      await page.waitForTimeout(500)
      assert.equal(
        await sheet.getByRole("button", { name: "Export", exact: true }).count(),
        0,
        "no Export button in the sheet",
      )
      assert.equal(await sheet.getByRole("link", { name: /Export/ }).count(), 0, "no Export link")
      await page.keyboard.press("Escape")
      await sheet.waitFor({ state: "detached", timeout: 10_000 })
      await menuButton(page).click()
      const mobileExport = page
        .getByRole("menu", { name: "File" })
        .getByRole("menuitem", { name: /Export$/ })
      const mobileDownload = await waitDownload(page, () => mobileExport.click())
      s.entry.data.mobileDownload = mobileDownload.suggestedFilename()
      assert.equal(s.entry.data.mobileDownload, "gtfs.zip")
      await page.waitForTimeout(500)
      assert.equal(new URL(page.url()).pathname, pathBefore, "the page stays where it was")
      assert.equal(await page.getByText("Exporting data...").count(), 0, "the overlay is cleared")
      await page.setViewportSize({ width: 1280, height: 900 })
    },
  )

  // ---- 16 ------------------------------------------------------------------------------------
  await scenario(
    "16 after a stop edit: Edits tab, Edited badge, File > Export goes to /export (H3 H6)",
    async (s) => {
      const hs = await menuSession(false)
      const { page } = hs
      s.entry.data = {}
      await page.evaluate(() => {
        window.__menuSeen = new Map()
        window.__menuTimer = setInterval(() => {
          for (const button of document.querySelectorAll("button")) {
            const name = button.getAttribute("aria-label")
            if (!name?.startsWith("File") || button.getBoundingClientRect().width === 0) continue
            const key = `${name}|${button.textContent.trim()}`
            window.__menuSeen.set(key, (window.__menuSeen.get(key) ?? 0) + 1)
          }
        }, 30)
      })
      s.entry.data.overlay = await editPosition(page, A10_1)
      hs.edited = true
      const saved = Date.now()
      assert.ok(
        s.entry.data.overlay.includes("Checking…"),
        `a recheck ran: ${s.entry.data.overlay}`,
      )

      // H6: within 2 s of the save: Edits right after Stops, the Edited badge.
      await edits(page).waitFor({ timeout: 2000 })
      await page
        .getByRole("button", { name: `${BART_FILE_BUTTON}, edited`, exact: true })
        .waitFor({ timeout: 2000 })
      s.entry.data.editsAfterMs = Date.now() - saved
      const order = await page.evaluate(() => {
        const links = [
          ...document.querySelectorAll(
            'nav[aria-label="Main"] a, nav[aria-label="Main"] [role="link"]',
          ),
        ]
          .filter(
            (a) =>
              a.getBoundingClientRect().width > 0 && getComputedStyle(a).visibility !== "hidden",
          )
          .map((a) => ({
            text: a.textContent.replace(/[^\p{L}]/gu, ""),
            left: a.getBoundingClientRect().left,
            right: a.getBoundingClientRect().right,
          }))
        return links
      })
      s.entry.data.order = order.map((tab) => tab.text)
      const names = order
        .map((tab) => tab.text)
        .filter((text) => ["Routes", "Trips", "Stations", "Stops", "Edits"].includes(text))
      assert.deepEqual(names, ["Routes", "Trips", "Stations", "Stops", "Edits"])
      const stops = order.find((tab) => tab.text === "Stops")
      const editsTab = order.find((tab) => tab.text === "Edits")
      assert.ok(editsTab.left >= stops.right - 0.5, "Edits sits right of Stops")
      assert.ok(await exportEdited(page).isVisible(), "the Export edited feed button")
      s.entry.data.unnamedDesktop = await unnamedControls(page, "header")
      assert.deepEqual(s.entry.data.unnamedDesktop, [], "unnamed controls in the desktop header")
      // Its icon is a real 16 px glyph in a button of at least 28 px.
      s.entry.data.exportIcon = await exportEdited(page).evaluate((el) => ({
        button: el.getBoundingClientRect().width,
        icon: el.querySelector("svg").getBoundingClientRect().width,
      }))
      assert.ok(
        s.entry.data.exportIcon.icon >= 14,
        `export icon: ${s.entry.data.exportIcon.icon}px`,
      )
      assert.ok(s.entry.data.exportIcon.button >= 28, "the export button is at least 28 px wide")
      const trigger = await menuTrigger(page)
      s.entry.data.trigger = trigger
      assert.equal(trigger.name, `${BART_FILE_BUTTON}, edited`)
      assert.equal(trigger.badge?.text, "Edited")
      assert.ok(trigger.badge.visible)
      assert.doesNotMatch(trigger.text.replace("Edited", ""), /\d|Checking/)
      await s.shot(page, "16-header-edited", { x: 0, y: 0, width: 1280, height: 80 })

      // H3: while the recheck ran, the file button never carried a digit or "Checking".
      await storedWarnings(page, 147)
      const seen = await page.evaluate(() => {
        clearInterval(window.__menuTimer)
        return [...window.__menuSeen.keys()]
      })
      s.entry.data.menuSeen = seen
      assert.ok(seen.length > 0)
      for (const key of seen) {
        const [name, text] = key.split("|")
        assert.ok(
          [BART_FILE_BUTTON, `${BART_FILE_BUTTON}, edited`].includes(name),
          `the file button's name while saving: ${key}`,
        )
        assert.doesNotMatch(text, /\d|Checking/, `the file button's text while saving: ${key}`)
      }

      // Badge contrast, both themes, both buttons.
      s.entry.data.contrast = {}
      for (const theme of ["light", "dark"]) {
        await setTheme(page, theme === "dark")
        for (const width of [1280, 390]) {
          await page.setViewportSize({ width, height: 900 })
          await page.waitForTimeout(300)
          const contrast = await badgeContrast(page)
          s.entry.data.contrast[`${theme} ${width}`] = contrast
          assert.ok(contrast, `${theme} ${width}: the Edited badge`)
          assert.ok(contrast.ratio >= 4.5, `${theme} ${width}: contrast ${contrast.ratio}`)
        }
      }
      await setTheme(page, false)
      await page.setViewportSize({ width: 1280, height: 900 })
      await page.waitForTimeout(300)

      // File > Export with edits: /export, no download.
      const before = downloads.length
      await menuButton(page).click()
      await page
        .getByRole("menu", { name: "File" })
        .getByRole("menuitem", { name: /Export$/ })
        .click()
      await page.waitForURL((url) => url.pathname === "/export", { timeout: 10_000 })
      await page.waitForTimeout(1500)
      assert.equal(downloads.length, before, "no download")
      await s.shot(page, "16-export-page")
    },
  )

  // ---- 17 ------------------------------------------------------------------------------------
  await scenario("17 header at 20 widths, light and dark, with edits (H1)", async (s) => {
    const { page } = await menuSession(true)
    await setTheme(page, false)
    const light = await sweep(page, {
      widths: WIDTHS,
      theme: "light",
      state: "edits",
      prefix: "17",
      shot: s.shot,
    })
    await setTheme(page, true)
    const dark = await sweep(page, {
      widths: DARK_WIDTHS,
      theme: "dark",
      state: "edits",
      prefix: "17",
      shot: s.shot,
    })
    await setTheme(page, false)
    s.entry.data = {
      light: light.reports,
      dark: dark.reports,
      problems: [...light.problems, ...dark.problems],
    }
    assert.deepEqual(
      s.entry.data.problems,
      [],
      `header problems:\n${s.entry.data.problems.join("\n")}`,
    )
  })

  // ---- 18 ------------------------------------------------------------------------------------
  await scenario(
    "18 Export edited feed downloads gtfs-edited.zip with the edit merged (H7)",
    async (s) => {
      const { page } = await menuSession(true)
      s.entry.data = {}
      await page.evaluate(() => {
        window.__exportOverlay = []
        window.__exportObserver = new MutationObserver(() => {
          const text = document.body.innerText
          for (const word of ["Exporting data...", "Preparing GTFS files for download"]) {
            if (text.includes(word) && !window.__exportOverlay.includes(word))
              window.__exportOverlay.push(word)
          }
        })
        window.__exportObserver.observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
        })
      })
      const download = await waitDownload(page, () => exportEdited(page).click())
      const zip = await zipOf(download, "18-gtfs-edited.zip")
      s.entry.data.overlay = await page.evaluate(() => {
        window.__exportObserver.disconnect()
        return window.__exportOverlay
      })
      s.entry.data.zip = {
        suggested: zip.suggested,
        files: Object.fromEntries(Object.entries(zip.files).map(([k, v]) => [k, v.rows.length])),
      }
      assert.equal(zip.suggested, "gtfs-edited.zip")
      assert.deepEqual(zip.names, BART_FILES)
      assert.deepEqual(s.entry.data.overlay, [
        "Exporting data...",
        "Preparing GTFS files for download",
      ])
      const { header, rows } = zip.files["stops.txt"]
      const row = rows.find((cells) => cells[header.indexOf("stop_id")] === "A10-2")
      assert.ok(row, "A10-2 in stops.txt")
      s.entry.data.stop = {
        lat: row[header.indexOf("stop_lat")],
        lon: row[header.indexOf("stop_lon")],
      }
      assert.equal(s.entry.data.stop.lat, A10_1.lat, "the edited latitude")
      assert.notEqual(s.entry.data.stop.lat, A10_2.lat, "not the old latitude")
      assert.equal(s.entry.data.stop.lon, A10_1.lon)
      // The overlay is gone and nothing else changed on the page.
      await page.waitForTimeout(500)
      assert.equal(await page.getByText("Exporting data...").count(), 0)
    },
  )

  // ---- 19 ------------------------------------------------------------------------------------
  await scenario(
    "19 mobile 390x844 with edits: Edited on the file button, Edits and Export edited feed in the sheet, File > Export to /export (H9)",
    async (s) => {
      const { page } = await menuSession(true)
      s.entry.data = {}
      await page.setViewportSize({ width: 390, height: 844 })
      await page.waitForTimeout(400)
      const trigger = await menuTrigger(page)
      s.entry.data.trigger = trigger
      assert.equal(trigger.name, `${BART_FILE_BUTTON}, edited`)
      assert.equal(trigger.popover, true, "the file button is a menu button on phones too")
      assert.equal(trigger.badge?.text, "Edited")
      assert.ok(trigger.badge.visible, "the Edited badge shows without opening the sheet")
      await s.shot(page, "19-mobile-header", { x: 0, y: 0, width: 390, height: 80 })
      await navButton(page).click()
      const sheet = page.getByRole("dialog")
      await sheet.waitFor()
      await page.waitForTimeout(500)
      // Every button and link in the header and in the open sheet has an accessible name (the
      // GitHub button had none).
      s.entry.data.unnamed = {
        header: await unnamedControls(page, "header"),
        sheet: await unnamedControls(page, '[role="dialog"]'),
      }
      assert.deepEqual(s.entry.data.unnamed.header, [], "unnamed controls in the header")
      assert.deepEqual(s.entry.data.unnamed.sheet, [], "unnamed controls in the sheet")
      s.entry.data.sheet = await sheet
        .locator("a, button")
        .evaluateAll((els) =>
          els.map((el) => el.getAttribute("aria-label") ?? el.textContent.trim()),
        )
      // The side sheet lists GitHub, Docs and the theme switcher (they are not in the header here).
      for (const name of ["GitHub", "Docs"]) {
        assert.ok(s.entry.data.sheet.includes(name), `${name} in the sheet`)
      }
      assert.equal(
        await sheet.getByTitle(/^Switch to (dark|light) mode$/).count(),
        1,
        "the theme switcher in the sheet",
      )
      assert.ok(
        await sheet.getByRole("link", { name: "Edits", exact: true }).isVisible(),
        "Edits in the sheet",
      )
      assert.equal(
        await sheet.getByRole("link", { name: "Edits", exact: true }).getAttribute("href"),
        "/export",
      )
      assert.ok(
        await sheet.getByRole("button", { name: "Export edited feed", exact: true }).isVisible(),
        "Export edited feed in the sheet",
      )
      await s.shot(page, "19-mobile-sheet")
      // Export edited feed downloads.
      const download = await waitDownload(page, () =>
        sheet.getByRole("button", { name: "Export edited feed", exact: true }).click(),
      )
      s.entry.data.download = download.suggestedFilename()
      assert.equal(s.entry.data.download, "gtfs-edited.zip")
      await sheet.waitFor({ state: "detached", timeout: 10_000 })
      // The sheet keeps no Export, Import or Validation (they are in the file menu).
      await nav(page, "/stops/map")
      await navButton(page).click()
      await sheet.waitFor()
      await page.waitForTimeout(500)
      // Exact names: "Export edited feed" stays in the sheet (no other way to it on a phone).
      for (const name of ["Export", "Import", /^Validation/]) {
        const exact = typeof name === "string"
        assert.equal(await sheet.getByRole("link", { name, exact }).count(), 0, `no ${name} link`)
        assert.equal(
          await sheet.getByRole("button", { name, exact }).count(),
          0,
          `no ${name} button`,
        )
      }
      await page.keyboard.press("Escape")
      await sheet.waitFor({ state: "detached", timeout: 10_000 })
      // File > Export (with edits) goes to /export without a download.
      await menuButton(page).click()
      const before = downloads.length
      await page
        .getByRole("menu", { name: "File" })
        .getByRole("menuitem", { name: /Export$/ })
        .click()
      await page.waitForURL((url) => url.pathname === "/export", { timeout: 10_000 })
      await page.waitForTimeout(1000)
      assert.equal(downloads.length, before, "no download")
      await page.setViewportSize({ width: 1280, height: 900 })
    },
  )

  // ---- 20 ------------------------------------------------------------------------------------
  await scenario(
    "20 reverting the edit on /export: Edits tab and badge go, Export downloads gtfs.zip (H8)",
    async (s) => {
      const hs = await menuSession(true)
      const { page } = hs
      s.entry.data = {}
      await nav(page, "/export")
      await edits(page).waitFor()
      const buttons = await page.getByRole("button", { name: "Revert" }).count()
      assert.equal(buttons, 1, "one stop edit to revert")
      await page.getByRole("button", { name: "Revert" }).first().click()
      await page.getByRole("heading", { name: "No edits to review" }).waitFor({ timeout: 120_000 })
      hs.edited = false
      const settled = Date.now()
      await edits(page).waitFor({ state: "detached", timeout: 2000 })
      await page
        .getByRole("button", { name: BART_FILE_BUTTON, exact: true })
        .waitFor({ timeout: 2000 })
      s.entry.data.goneAfterMs = Date.now() - settled
      const trigger = await menuTrigger(page)
      s.entry.data.trigger = trigger
      assert.equal(trigger.name, BART_FILE_BUTTON)
      assert.equal(trigger.badge, null)
      assert.equal(await exportEdited(page).count(), 0)
      await s.shot(page, "20-header-reverted", { x: 0, y: 0, width: 1280, height: 80 })
      await menuButton(page).click()
      const download = await waitDownload(page, () =>
        page
          .getByRole("menu", { name: "File" })
          .getByRole("menuitem", { name: /Export$/ })
          .click(),
      )
      s.entry.data.download = download.suggestedFilename()
      assert.equal(s.entry.data.download, "gtfs.zip")
      assert.equal(new URL(page.url()).pathname, "/export", "the page stays where it was")
    },
  )

  // ---- 21 ------------------------------------------------------------------------------------
  await scenario(
    "21 a failed export: a dismissible alert below the header, the overlay cleared",
    async (s) => {
      const { page } = await menuSession(false)
      s.entry.data = {}
      await page.setViewportSize({ width: 1280, height: 900 })
      // The export's COPY fails (the app's own connection, for this one export). Both query and send
      // refuse a COPY, whichever of them the export runs it on; every other statement (refetches,
      // the header's reads) goes to the original method unchanged. Refusals are counted.
      await page.evaluate(async () => {
        const { default: DuckDB } = await import("/context/duckdbConfig.tsx")
        const { conn } = await DuckDB()
        window.__copyRefused = 0
        window.__restoreCopy = { query: conn.query, send: conn.send }
        for (const method of ["query", "send"]) {
          const original = conn[method]
          if (typeof original !== "function") continue
          conn[method] = function (...args) {
            if (typeof args[0] === "string" && /^\s*COPY\b/i.test(args[0])) {
              window.__copyRefused++
              return Promise.reject(new Error("disk is full"))
            }
            return original.apply(this, args)
          }
        }
      })
      const restoreCopy = () =>
        page.evaluate(async () => {
          const { default: DuckDB } = await import("/context/duckdbConfig.tsx")
          const { conn } = await DuckDB()
          for (const method of ["query", "send"]) {
            if (window.__restoreCopy?.[method]) conn[method] = window.__restoreCopy[method]
          }
          return window.__copyRefused
        })
      const before = downloads.length
      await menuButton(page).click()
      await page
        .getByRole("menu", { name: "File" })
        .getByRole("menuitem", { name: /Export$/ })
        .click()
      const alert = page.getByRole("alert").filter({ hasText: "Export failed" })
      try {
        await alert.waitFor({ timeout: 30_000 })
      } finally {
        s.entry.data.copyRefused = await restoreCopy()
      }
      assert.ok(
        s.entry.data.copyRefused >= 1,
        `COPY statements refused: ${s.entry.data.copyRefused}`,
      )
      s.entry.data.alert = (await alert.innerText()).replace(/\s+/g, " ").trim()
      assert.match(s.entry.data.alert, /^Export failed: .*disk is full/)
      assert.equal(downloads.length, before, "no download")
      s.entry.data.insideHeader = await alert.evaluate((el) => Boolean(el.closest("header")))
      assert.equal(s.entry.data.insideHeader, false, "the alert is outside the header")
      s.entry.data.headerHeight = (await fitReport(page)).headerHeight
      assert.ok(s.entry.data.headerHeight <= 48)
      assert.equal(await page.getByText("Exporting data...").count(), 0, "the overlay is cleared")
      await s.shot(page, "21-export-failed")
      await alert.getByRole("button", { name: /Dismiss/ }).click()
      await alert.waitFor({ state: "detached" })
      // The export works again.
      await menuButton(page).click()
      const download = await waitDownload(page, () =>
        page
          .getByRole("menu", { name: "File" })
          .getByRole("menuitem", { name: /Export$/ })
          .click(),
      )
      assert.equal(download.suggestedFilename(), "gtfs.zip")
    },
  )

  // ---- 22 - 28: a limited import ---------------------------------------------------------------
  // A page that LOWERS the browser import limit (a test-only hook; the production limit is 4 GiB), so
  // bart-ok.zip (about 29 MB estimated) gets the "Browser memory limit" prompt at 12 MB, which starts
  // at the recommended files (stop_times.txt left out). The Paris zip runs at the real limit.
  const BART_LIMIT = 12_000_000
  const openLimitedApp = async (limit) => {
    const context = await browser.newContext({
      viewport: { width: 1280, height: 900 },
      acceptDownloads: true,
    })
    await context.addInitScript((bytes) => {
      window.__GTFS_VIZ_TEST_IMPORT_LIMIT_BYTES__ = bytes
    }, limit)
    const page = await context.newPage()
    current = page
    page.on("pageerror", (error) => result.errors.push(String(error)))
    page.on("console", (message) => {
      if (message.type() === "error") result.console.push(message.text().slice(0, 500))
    })
    await page.clock.setFixedTime(DAY)
    const seen = requests.length
    await page.goto(app)
    await page
      .getByRole("button", { name: "Choose file", exact: true })
      .waitFor({ timeout: 180_000 })
    for (let waited = 0; !requests.slice(seen).some((url) => url.includes("gtfs.duckdb")); ) {
      if ((waited += 250) > 180_000) throw new Error("the app never loaded the gtfs extension")
      await page.waitForTimeout(250)
    }
    await page.waitForTimeout(1500)
    return { context, page }
  }
  const promptHeading = (page) => page.getByRole("heading", { name: "Browser memory limit" })
  // The prompt's GTFS Viz column (imported files).
  const tick = (page, name) => page.getByRole("checkbox", { name: `Import ${name}` }).click()
  const ticked = (page) =>
    page
      .locator('button[role="checkbox"][data-column="import"]')
      .evaluateAll((boxes) =>
        boxes.filter((box) => box.dataset.state === "checked").map((box) => box.dataset.file),
      )
  // The Validation column made the same as the GTFS Viz column: these scenarios validate exactly the
  // files they import.
  const matchValidation = async (page) => {
    const imported = await ticked(page)
    for (const box of await page.locator('button[role="checkbox"][data-column="validate"]').all()) {
      if (await box.isDisabled()) continue
      const on = (await box.getAttribute("data-state")) === "checked"
      if (on !== imported.includes(await box.getAttribute("data-file"))) await box.click()
    }
  }
  const storedFull = (page) =>
    page.evaluate(() => {
      const text = sessionStorage.getItem("gtfs_validation_status")
      return text ? JSON.parse(text) : null
    })
  const LEFT_OUT_NOTE = (files) => `Not validated (left out of the validation): ${files.join(", ")}`
  // The stored report keeps every notice of a small feed; a large one (Paris) keeps the summary only.
  const codesOf = (full) =>
    [...new Set((full.outcome.notices ?? full.outcome.summary).map((notice) => notice.code))].sort()

  // The validation of the chosen files is stored before the import starts.
  const waitForStoredReport = async (page, ms = 2_400_000) => {
    for (let waited = 0; ; waited += 500) {
      if (await storedFull(page)) return
      if (waited > ms) throw new Error("the validation never stored a report")
      await page.waitForTimeout(500)
    }
  }
  // The app, or a failed import (the report opens by itself): then the import's error is thrown.
  const waitForAppOrFailure = async (page, ms = 1_800_000) => {
    const report = page.getByRole("dialog", { name: "Validation report" })
    const first = await Promise.race([
      page
        .waitForURL((url) => url.pathname !== "/", { timeout: ms })
        .then(() => menuButton(page).waitFor({ timeout: 120_000 }))
        .then(
          () => "app",
          () => "timeout",
        ),
      report.waitFor({ timeout: ms }).then(
        () => "failed",
        () => "timeout",
      ),
    ])
    if (first === "app") return
    const importError = await page.evaluate(() => {
      const text = sessionStorage.getItem("gtfs_validation_status")
      return text ? (JSON.parse(text).importError ?? null) : null
    })
    throw new Error(`the import did not finish (${first}): ${JSON.stringify(importError)}`)
  }
  // The header's tabs (desktop): which are enabled. The Stops tab is disabled ("No stops in the file")
  // without stop_times.txt: the app lists the stops that have a stop time.
  const appTabs = (page) =>
    page
      .locator('nav[aria-label="Main"]')
      .first()
      .evaluate((nav) =>
        [...nav.querySelectorAll("a, [role=link]")].map((el) => ({
          label:
            el.querySelector("span:not([aria-hidden])")?.textContent?.trim() ??
            el.textContent.trim(),
          disabled: el.getAttribute("aria-disabled") === "true",
        })),
      )
  // Every list and map view of the app, by URL: none crashes (no page error, something on screen),
  // whether its table is empty or not.
  const SMOKE_URLS = [
    "/stops/map",
    "/stops/table",
    "/stations/map",
    "/stations/table",
    "/routes/map",
    "/routes/table",
    "/trips/table",
  ]
  const smokeViews = async (page) => {
    const views = []
    for (const url of SMOKE_URLS) {
      const before = result.errors.length
      await nav(page, url)
      await page.waitForTimeout(1500)
      const view = await page.evaluate(() => ({
        path: location.pathname,
        text: document.body.innerText.trim().length,
      }))
      views.push({ url, ...view, pageErrors: result.errors.length - before })
    }
    return views
  }
  // The Chromium processes' resident memory, sampled while a run goes on (the peak, in MB).
  const watchMemory = () => {
    let peakKb = 0
    let stopped = false
    const sample = () =>
      execFile("ps", ["-axo", "rss=,command="], (error, out) => {
        if (error || stopped) return
        let sum = 0
        for (const line of out.split("\n")) {
          if (!line.includes("chrome-headless-shell")) continue
          sum += Number(line.trim().split(/\s+/)[0]) || 0
        }
        peakKb = Math.max(peakKb, sum)
      })
    const timer = setInterval(sample, 1500)
    return () => {
      stopped = true
      clearInterval(timer)
      return Math.round(peakKb / 1024)
    }
  }

  // One limited import, from the prompt to the app. `limit` null: the production limit.
  //   untick       files toggled after Recommended
  //   leftOut      what must be recorded
  //   absent       notice codes that must not be reported (they only say a file is absent, or need it)
  //   present      notice codes that must still be reported (the validated files are validated fully)
  //   skip         Skip validation during the validation (stored skipped, still imported)
  //   again        Validate again after the import: the same set, notices, counts and note
  //   cancel       Cancel in the prompt
  const limitedRun = async (s, number, o) => {
    const { context, page } = o.limit ? await openLimitedApp(o.limit) : await openApp()
    const d = (s.entry.data = {})
    const stopMemory = watchMemory()
    try {
      await startSampler(page)
      const started = Date.now()
      await upload(page, o.zip)
      await promptHeading(page).waitFor({ timeout: 600_000 })
      d.promptAfterMs = Date.now() - started
      await page.waitForTimeout(1000)
      d.beforeAnswer = {
        stored: await stored(page),
        validating: await page.getByText(/^Validating /).count(),
        note: await page.getByTestId("import-prompt-validation-note").textContent(),
        recommended: await ticked(page),
      }
      assert.equal(d.beforeAnswer.stored, null, "nothing validated before the answer")
      assert.equal(d.beforeAnswer.validating, 0)
      assert.equal(d.beforeAnswer.note, "Only the files you choose are validated.")
      await s.shot(page, `${number}-prompt`)
      if (o.cancel) {
        await page.getByRole("button", { name: "Cancel" }).click()
        await page
          .getByRole("button", { name: "Choose file", exact: true })
          .waitFor({ timeout: 60_000 })
        await page.waitForTimeout(3000)
        d.afterCancel = {
          url: page.url(),
          stored: await stored(page),
          validating: await page.getByText(/^Validating /).count(),
          prompts: await promptHeading(page).count(),
        }
        assert.equal(new URL(page.url()).pathname, "/")
        assert.equal(d.afterCancel.stored, null)
        assert.equal(d.afterCancel.validating, 0)
        assert.equal(d.afterCancel.prompts, 0)
        return
      }
      for (const name of o.untick ?? []) await tick(page, name)
      d.selected = await ticked(page)
      await matchValidation(page)
      const importClicked = Date.now()
      await page.getByTestId("import-prompt-start").click()
      await page
        .getByText(new RegExp(`^Validating ${o.label.replace(/\./g, "\\.")}: `))
        .waitFor({ timeout: 600_000 })
      if (o.skip) {
        await page.getByRole("button", { name: "Skip validation" }).click()
      } else {
        await waitForStoredReport(page)
        d.validationMs = Date.now() - importClicked
      }
      await waitForAppOrFailure(page)
      d.importAndValidationMs = Date.now() - importClicked
      if (!o.skip) d.importMs = d.importAndValidationMs - d.validationMs
      const bar = await endSampler(page)
      d.bar = { monotonic: bar.monotonic, phases: bar.phases.slice(0, 5) }
      assert.ok(bar.monotonic, "the bar never goes backwards")
      await page.waitForTimeout(2000)

      const full = await storedFull(page)
      assert.deepEqual([...(full.leftOut ?? [])].sort(), [...o.leftOut].sort())
      d.stored = {
        status: full.outcome.status,
        skipped: full.skipped ?? false,
        counts: full.outcome.counts ?? null,
        leftOut: full.leftOut,
        codes: Object.fromEntries(
          (full.outcome.summary ?? []).map((row) => [row.code, row.totalNotices]),
        ),
      }
      if (o.skip) {
        assert.equal(full.skipped, true)
      } else {
        assert.equal(full.outcome.status, "complete", `status ${full.outcome.status}`)
        assert.ok(!full.skipped)
        const notices = full.outcome.notices ?? []
        const codes = codesOf(full)
        for (const code of o.absent ?? []) assert.ok(!codes.includes(code), `${code} is reported`)
        for (const code of o.present ?? []) assert.ok(codes.includes(code), `${code} is missing`)
        d.noticesStored = notices.length
        d.causedByLeftOut = notices.filter(
          (notice) =>
            CAUSED_BY_LEFT_OUT.includes(notice.code) ||
            (notice.code === "foreign_key_violation" &&
              o.leftOut.some((file) => notice.notice.includes(`"parentFilename":"${file}"`))),
        ).length
        assert.equal(d.causedByLeftOut, 0)
        for (const code of CAUSED_BY_LEFT_OUT)
          assert.ok(!codes.includes(code), `${code} is reported`)
        for (const file of o.leftOut) {
          assert.ok(!notices.some((n) => n.filename === file), `a notice names ${file}`)
        }
        assert.deepEqual(
          full.outcome.summary.map((row) => row.code).sort(),
          codes,
          "the summary follows the notices",
        )
      }

      // The app with the tables that were left out: tabs and views, none crashes.
      d.tabs = await appTabs(page)
      d.views = await smokeViews(page)
      for (const view of d.views) {
        assert.equal(view.pageErrors, 0, `${view.url} threw`)
        assert.ok(view.text > 20, `${view.url} is blank`)
      }
      if (o.tabs) {
        for (const [label, disabled] of Object.entries(o.tabs)) {
          const tab = d.tabs.find((item) => item.label === label)
          assert.ok(tab, `the ${label} tab`)
          assert.equal(
            tab.disabled,
            disabled,
            `the ${label} tab ${disabled ? "is" : "is not"} disabled`,
          )
        }
      }

      if (o.skip) return
      await validationPage(page)
      await page.getByRole("list", { name: "Notices by severity" }).waitFor({ timeout: 120_000 })
      d.note = await page.getByTestId("validation-left-out").textContent()
      assert.equal(d.note, LEFT_OUT_NOTE(sortedLeftOut(o.leftOut)))
      d.rows = await codeRows(page)
      await s.shot(page, `${number}-validation-page`)

      if (o.again) {
        await page.evaluate(async () => {
          const status = await import("/lib/gtfs-validation/status.ts")
          status.setValidationStatus({
            ...status.getValidationStatus(),
            outdated: { reason: "Rechecking an edit failed: test" },
          })
        })
        const banner = page.getByTestId("validation-outdated")
        await banner.waitFor()
        const againStarted = Date.now()
        await banner.getByRole("button", { name: "Validate again" }).click()
        // The banner goes when the whole feed is validated; a failed run keeps it with the new reason.
        const settled = await banner.waitFor({ state: "detached", timeout: 900_000 }).then(
          () => true,
          () => false,
        )
        d.againMs = Date.now() - againStarted
        d.againStats = await page
          .evaluate(async () => {
            const recheck = await import("/lib/gtfs-validation/recheck.ts")
            const stats = recheck.getLastRecheckStats()
            return stats && { error: stats.error, ms: stats.ms }
          })
          .catch(() => null)
        if (!settled) {
          d.againBanner = await banner.textContent().catch(() => null)
          await s.shot(page, `${number}-validate-again-stuck`)
          throw new Error(`Validate again did not finish: ${d.againBanner}`)
        }
        await page.waitForTimeout(1000)
        const again = await storedFull(page)
        d.again = { leftOut: again.leftOut, counts: again.outcome.counts, codes: codesOf(again) }
        assert.deepEqual(again.leftOut, full.leftOut)
        assert.deepEqual(again.outcome.counts, full.outcome.counts)
        assert.deepEqual(d.again.codes, codesOf(full))
        assert.equal(again.outdated, undefined)
        assert.equal(await page.getByTestId("validation-left-out").textContent(), d.note)
        await s.shot(page, `${number}-validate-again`)
      }
    } finally {
      d.peakChromiumMemoryMB = stopMemory()
      await context.close()
    }
  }
  // The importer's order: stop_times.txt, shapes.txt, calendar.txt, calendar_dates.txt, pathways.txt first.
  const FILE_ORDER = [
    "stops.txt",
    "pathways.txt",
    "routes.txt",
    "trips.txt",
    "stop_times.txt",
    "shapes.txt",
    "calendar.txt",
    "calendar_dates.txt",
  ]
  const sortedLeftOut = (files) =>
    [...files].sort((a, b) => FILE_ORDER.indexOf(a) - FILE_ORDER.indexOf(b))
  const CAUSED_BY_LEFT_OUT = [
    "missing_required_file",
    "missing_recommended_file",
    "missing_calendar_and_calendar_date_files",
  ]
  const BART = feed("bart-ok.zip")
  const NO_STOP_TIMES = ["stop_without_stop_time", "trip_headsign_matches_intermediate_stop"]

  await scenario(
    "22 limited import, stop_times.txt left out: prompt first, validated without it, imported, views fine, Validate again keeps it",
    async (s) =>
      limitedRun(s, "22", {
        zip: BART,
        limit: BART_LIMIT,
        label: "bart-ok.zip",
        leftOut: ["stop_times.txt"],
        absent: [...NO_STOP_TIMES, "missing_required_file"],
        present: ["expired_calendar", "unused_shape", "stops_too_close"],
        tabs: { Routes: false, Trips: false, Stations: false, Stops: true },
        again: true,
      }),
  )
  await scenario(
    "23 limited import: Cancel in the prompt validates and imports nothing",
    async (s) =>
      limitedRun(s, "23", { zip: BART, limit: BART_LIMIT, label: "bart-ok.zip", cancel: true }),
  )
  await scenario(
    "24 limited import: Skip validation after the prompt imports the chosen files",
    async (s) =>
      limitedRun(s, "24", {
        zip: BART,
        limit: BART_LIMIT,
        label: "bart-ok.zip",
        leftOut: ["stop_times.txt"],
        skip: true,
      }),
  )

  const paris = env.GTFS_PARIS_ZIP
  const parisOnly = { skip: paris ? false : "GTFS_PARIS_ZIP is not set" }
  await scenario(
    "25 Paris: recommended files, validated without stop_times.txt, imported",
    async (s) =>
      limitedRun(s, "25", {
        zip: paris,
        limit: null,
        label: "paris.zip",
        leftOut: ["stop_times.txt"],
        absent: [...NO_STOP_TIMES, "missing_required_file"],
        // Validate again exports and validates the whole imported feed again in the page: on Paris
        // that crashes the tab (GTFS_PARIS_VALIDATE_AGAIN=1 runs it to record what happens).
        again: Boolean(env.GTFS_PARIS_VALIDATE_AGAIN),
      }),
    parisOnly,
  )
  await scenario(
    "26 Paris: recommended files and no pathways.txt, validated, imported",
    async (s) =>
      limitedRun(s, "26", {
        zip: paris,
        limit: null,
        label: "paris.zip",
        untick: ["pathways.txt"],
        leftOut: ["pathways.txt", "stop_times.txt"],
        absent: [...NO_STOP_TIMES, "missing_required_file", "pathway_unreachable_location"],
      }),
    parisOnly,
  )

  await scenario(
    "27 limited import, the calendar files and stop_times.txt left out: imported, no service notices, views fine, Validate again keeps them",
    async (s) =>
      limitedRun(s, "27", {
        zip: BART,
        limit: BART_LIMIT,
        label: "bart-ok.zip",
        untick: ["calendar.txt", "calendar_dates.txt"],
        leftOut: ["stop_times.txt", "calendar.txt", "calendar_dates.txt"],
        absent: [
          ...NO_STOP_TIMES,
          "missing_required_file",
          "missing_calendar_and_calendar_date_files",
          "expired_calendar",
        ],
        present: ["unused_shape", "stops_too_close"],
        again: true,
      }),
  )
  await scenario(
    "28 limited import, shapes.txt and stop_times.txt left out: imported, the Routes tab opens the table, Validate again keeps them",
    async (s) =>
      limitedRun(s, "28", {
        zip: BART,
        limit: BART_LIMIT,
        label: "bart-ok.zip",
        untick: ["shapes.txt"],
        leftOut: ["stop_times.txt", "shapes.txt"],
        absent: [
          ...NO_STOP_TIMES,
          "unused_shape",
          "missing_recommended_file",
          "missing_required_file",
        ],
        present: ["expired_calendar", "stops_too_close"],
        again: true,
      }),
  )

  // ---- 29 ------------------------------------------------------------------------------------
  // Every kind of notice on the small feed of helpers/links-feed.mjs, opened in place: its subject's
  // feed row marked (read from the DOM); then (29b) each selection's own status link back.
  const pageText = (page) =>
    page
      .locator("body")
      .innerText()
      .then((t) => t.replace(/\s+/g, " "))

  // agent/validation-inline: a view honours a URL carrying a notice (noticeCode, noticeSubject:
  // SubjectStatus keeps the status closed, listing it first; the views mark its fields). Checks that `code` lists `subject` on the
  // Validation page, then arrives at `path` with the notice in the URL, the landing the Open link
  // built at 9a61692 (as recorded by the runs of that build). Returns the URL arrived at.
  const arriveFrom = async (page, code, subject, path) => {
    await validationPage(page, `?code=${code}`)
    await noticeTable(page, code).waitFor({ timeout: 60_000 })
    await inlineSelect(page, code, 0).waitFor({ timeout: 60_000 })
    const id = subject.slice(subject.indexOf(":") + 1)
    const texts = await inlineRows(page, code).evaluateAll((rows) =>
      rows.map((row) => row.textContent.replace(/\s+/g, " ")),
    )
    assert.ok(
      texts.some((text) => text.includes(id)),
      `${code}: ${subject} is listed (${texts.slice(0, 4).join(" | ")})`,
    )
    const href = `${path}${path.includes("?") ? "&" : "?"}noticeCode=${code}&noticeSubject=${encodeURIComponent(subject)}`
    await nav(page, href)
    await page.waitForFunction(() => location.pathname !== "/validation", undefined, {
      timeout: 30_000,
    })
    return { href, url: new URL(page.url()) }
  }

  // What a landing shows: the page's text once `ready` holds in it, and what React Flow marks selected.
  const landed = async (page, ready, timeout = 60_000) => {
    await page.waitForFunction(
      ({ source }) => new RegExp(source).test(document.body.innerText.replace(/\s+/g, " ")),
      { source: ready.source },
      { timeout },
    )
    const text = await pageText(page)
    assert.ok(!/Not Found/i.test(text), `Not Found: ${text.slice(0, 300)}`)
    return {
      text,
      selectedFlowNodes: await page
        .locator(".react-flow__node.selected")
        .evaluateAll((els) => els.map((el) => el.getAttribute("data-id"))),
      selectedFlowEdges: await page.locator(".react-flow__edge.selected").count(),
    }
  }

  const linksSession = async (build = linksFeedZip) => {
    const zip = join(outDir, "links.zip")
    await writeFile(zip, await build())
    const { page, context } = await openApp()
    await upload(page, zip)
    await waitForApp(page)
    return { page, context }
  }

  // Each notice of the links feed opens in place (agent/validation-inline; they were Open links to
  // the subject's view): its file's row of the subject marked, with the field at fault.
  await scenario(
    "29 every Open link lands on its view with the subject selected and the notice's warning",
    async (s) => {
      const { page, context } = await linksSession()
      s.entry.data = {}
      const record = async (key, code, name, ready, check) => {
        const { href, url } = await clickOpen(page, code, name)
        const landing = await landed(page, ready)
        const warning = await readLandingWarning(page)
        assert.equal(warning.title, codeTitleOf(code), `${key}: the notice's warning`)
        assert.ok(warning.closed, `${key}: the section is closed on arrival`)
        assert.equal(warning.more, 0, `${key}: just the notice's line`)
        s.entry.data[key] = {
          href,
          landed: url.pathname + url.search,
          warning: warning.title,
          selectedFlowNodes: landing.selectedFlowNodes,
          selectedFlowEdges: landing.selectedFlowEdges,
          text: landing.text.slice(0, 400),
        }
        if (check) check(url, landing)
        await s.shot(page, `29-${key}`)
        return { url, landing }
      }
      const flow = "/stations/pathways/flow/column"

      // Pathways: the station's flow view with the pathway's connection panel open on its id.
      for (const [code, id] of [
        ["pathway_loop", "PW_LOOP"],
        ["bidirectional_exit_gate", "PW_GATE"],
        ["irrelevant_max_slope_set_for_pathway_mode", "PW_SLOPE"],
        ["pathway_to_platform_with_boarding_areas", "PW_BA"],
      ]) {
        await record(
          `pathway-${id}`,
          code,
          `Open pathway ${id}`,
          new RegExp(`Pathway ID:? ?${id}\\b`),
          (url) => {
            assert.equal(url.pathname, flow)
            assert.equal(url.searchParams.get("selectedStationId"), "ST1")
            assert.equal(url.searchParams.get("selectedPathwayId"), id)
          },
        )
      }

      // A pathway that ends at a station is drawn by no pathways view: no pathway link, the station keeps its own.
      await validationPage(page, "?code=pathway_to_wrong_location_type")
      s.entry.data.wrongLocationType = (await rowLinks(page, "pathway_to_wrong_location_type")).map(
        (link) => link && [link.name, link.href, link.note],
      )
      assert.deepEqual(
        s.entry.data.wrongLocationType.map((link) => link?.[0]),
        ["Open pathway PW_WRONG"],
      )
      assert.equal(
        withoutKey(new URL(s.entry.data.wrongLocationType[0][1], "http://x").search),
        "?selectedStationId=ST1&noticeCode=pathway_to_wrong_location_type&noticeSubject=pathway%3APW_WRONG",
      )
      s.entry.data.wrongLocationTypeNote = s.entry.data.wrongLocationType[0][2]
      assert.match(s.entry.data.wrongLocationTypeNote, /one end is a station/)
      await s.shot(page, "29-wrong-location-type-row")
      {
        const { url } = await clickOpen(
          page,
          "pathway_to_wrong_location_type",
          "Open pathway PW_WRONG",
        )
        await landed(page, /Central Station/)
        assert.equal(url.pathname, flow)
        assert.equal(url.searchParams.get("selectedPathwayId"), null)
        s.entry.data.wrongLocationTypeLanded = url.pathname + url.search
        await s.shot(page, "29-wrong-location-type-landed")
      }

      // A location of the pathway graph: the flow view with the node selected, its Node Information open.
      for (const [code, id] of [
        ["pathway_dangling_generic_node", "G2"],
        ["pathway_unreachable_location", "U1"],
      ]) {
        await record(
          `node-${id}`,
          code,
          `Open stop ${id}`,
          new RegExp(`Node Information .*Stop ID:? ?${id}\\b`),
          (url) => {
            assert.equal(url.pathname, flow)
            assert.equal(url.searchParams.get("selectedNodeId"), id)
            // The Node Information panel (the ready pattern) names the node: React Flow's own .selected class is not what this view uses.
          },
        )
      }
      // A boarding area is no node of the flow view and no child of the station on the parts map: its
      // notice opens the parts map with its platform (P2) selected and the row says so.
      await validationPage(page, "?code=pathway_unreachable_location")
      s.entry.data.boardingAreaNote = (
        await rowLink(page, "pathway_unreachable_location", "Open stop B1")
      ).note
      assert.match(
        s.entry.data.boardingAreaNote,
        /Boarding area not shown on this map: its platform is selected/,
      )
      await record(
        "part-B1",
        "pathway_unreachable_location",
        "Open stop B1",
        /Stop Id:? ?P2\b/,
        (url) => {
          assert.equal(url.pathname, "/stations/parts/map")
          assert.equal(url.searchParams.get("selectedNodeId"), "P2")
        },
      )
      // ... and the flow view says why: asked for B1 it selects nothing.
      await nav(page, `${flow}?selectedStationId=ST1&selectedNodeId=B1`)
      await page.waitForTimeout(4000)
      s.entry.data.flowWithBoardingArea = {
        selected: await page.locator(".react-flow__node.selected").count(),
        nodeInformation: await page.getByText("Node Information").count(),
        boardingNode: await page.locator('.react-flow__node[data-id="B1"]').count(),
      }
      assert.equal(
        s.entry.data.flowWithBoardingArea.boardingNode,
        0,
        "the flow lists no boarding areas",
      )

      // A station, a standalone stop, a route, a trip, a service and a shape.
      await record(
        "station-ST1",
        "same_name_and_description_for_stop",
        "Open stop ST1",
        /Central Station/,
        (url) => {
          assert.match(url.pathname, /^\/stations\/station\/ST1/)
        },
      )
      await record(
        "stop-S1",
        "same_name_and_description_for_stop",
        "Open stop S1",
        /Stop ID:? ?S1\b/,
        (url) => {
          assert.equal(url.pathname, "/stops/map")
          assert.equal(url.searchParams.get("selectedStopId"), "S1")
        },
      )
      await record(
        "route-R1",
        "same_name_and_description_for_route",
        "Open route R1",
        /Route ID:? ?R1\b/,
        (url) => {
          assert.match(url.pathname, /^\/routes\/(route\/R1|info)/)
        },
      )
      // The trip is the 62nd of 63 sorted by id: far from a first page of the table.
      await record(
        "trip-T_zz_headsign",
        "trip_headsign_matches_intermediate_stop",
        "Open trip T_zz_headsign",
        /T_zz_headsign .*Timetable/,
        (url) => {
          assert.equal(url.pathname, "/trips/table")
          assert.equal(url.searchParams.get("selectedTripId"), "T_zz_headsign")
        },
      )
      await record(
        "service-SV_NODAY",
        "service_has_no_active_day_of_the_week",
        "Open service SV_NODAY",
        /SERVICE SV_NODAY/,
        (url) => {
          assert.equal(url.pathname, "/routes/service")
          assert.equal(url.searchParams.get("selectedServiceId"), "SV_NODAY")
        },
      )
      await record(
        "shape-SH_ONE",
        "single_shape_point",
        "Open shape SH_ONE",
        /T_zz_shape .*Timetable/,
        (url) => {
          assert.equal(url.pathname, "/trips/table")
          assert.equal(url.searchParams.get("selectedTripId"), "T_zz_shape")
        },
      )
      await context.close()
    },
  )

  await scenario(
    "29b a selection's status links open the whole Validation report on the notice's row, in view",
    async (s) => {
      const { page, context } = await linksSession()
      s.entry.data = {}
      // [where the selection is, the subject, the code its status lists]
      for (const [key, where, ready, subject, code] of [
        [
          "stop-S1",
          "/stops/map?selectedStopId=S1",
          /Stop ID:? ?S1\b/,
          "stop S1",
          "same_name_and_description_for_stop",
        ],
        [
          "route-R1",
          "/routes/info?selectedRouteId=R1",
          /Route ID:? ?R1\b/,
          "route R1",
          "same_name_and_description_for_route",
        ],
        [
          "trip-T_zz_headsign",
          "/trips/table?selectedTripId=T_zz_headsign",
          /T_zz_headsign .*Timetable/,
          "trip T_zz_headsign",
          "trip_headsign_matches_intermediate_stop",
        ],
        [
          "part-U1",
          "/stations/parts/map?selectedStationId=ST1&selectedNodeId=U1",
          /Stop Id:? ?U1\b/,
          "stop U1",
          "pathway_unreachable_location",
        ],
      ]) {
        await nav(page, where)
        await landed(page, ready)
        const line = statusLine(page)
        await line.waitFor({ timeout: 60_000 })
        await line.getByRole("button").first().click()
        // The notice's line in the section: its link to the Validation page.
        const item = line.locator(`[data-notice-item=${code}]`).first()
        const link = item.getByRole("link", { name: "See on the Validation page" })
        await link.waitFor()
        const href = await link.getAttribute("href")
        await s.shot(page, `29b-${key}-status`)
        await link.click()
        // The whole report, on this selection's notice: its row selected, its preview in view.
        s.entry.data[key] = { href, ...(await readLanding(page, code)) }
        const id = subject.split(" ")[1]
        assertLanding(s.entry.data[key], code, new RegExp(`\\b${id}\\b`))
        await s.shot(page, `29b-${key}-validation`)
      }
      // A station's status lists its parts' notices; each notice's link names its code and key.
      await nav(page, "/stations/station/ST1/info")
      await landed(page, /Central Station/)
      const stationLine = statusLine(page)
      await stationLine.waitFor({ timeout: 60_000 })
      await stationLine.getByRole("button").click()
      const hrefs = await stationLine
        .getByRole("link")
        .evaluateAll((as) => as.map((a) => a.getAttribute("href")))
      s.entry.data.station = { hrefs }
      assert.ok(
        hrefs.some(
          (href) =>
            /code=pathway_unreachable_location/.test(href) && /notice=[0-9a-z]{1,7}/.test(href),
        ),
        hrefs.join(" "),
      )
      // Only "See all" (no code) filters on a subject.
      assert.ok(
        hrefs.filter((href) => /code=/.test(href)).every((href) => !/subject=/.test(href)),
        hrefs.join(" "),
      )
      await s.shot(page, "29b-station-status")
      // The pathways flow view shows no status line (a gap, recorded).
      await nav(
        page,
        "/stations/pathways/flow/column?selectedStationId=ST1&selectedPathwayId=PW_LOOP",
      )
      await landed(page, /Pathway ID:? ?PW_LOOP/)
      s.entry.data.flowStatusLines = await page.locator("[data-validation-status]:visible").count()
      await context.close()
    },
  )

  // ---- 30 ------------------------------------------------------------------------------------
  // Files left out at the "Browser memory limit" prompt (the budget is lowered by the test hook
  // window.__GTFS_VIZ_TEST_IMPORT_LIMIT_BYTES__ of lib/gtfs-ingestion/client.ts). The import completes
  // with the left-out files' tables empty, the validation covers only the files imported, and a
  // notice's panel says a file was left out instead of drawing it empty; the others show their rows.
  await scenario(
    "30 files left out of the import: no link into a view without its data, the others land selected with their warning",
    async (s) => {
      s.entry.data = {}
      const files = linksFeedFiles()
      // lib/gtfs-ingestion/client.ts FILE_IMPORT_MULTIPLIERS
      const multiplier = {
        "stops.txt": 4,
        "pathways.txt": 3,
        "routes.txt": 3,
        "trips.txt": 4,
        "stop_times.txt": 5,
        "shapes.txt": 4,
        "calendar.txt": 3,
        "calendar_dates.txt": 3,
      }
      const weight = (name) => Buffer.byteLength(files[name]) * multiplier[name]
      const zipPath = join(outDir, "links30.zip")
      await writeFile(zipPath, await linksFeedZip())
      const full =
        (await readFile(zipPath)).length +
        Object.keys(multiplier).reduce((sum, name) => sum + weight(name), 0)
      const flow = "/stations/pathways"
      const plans = [
        {
          label: "no-pathways",
          leftOut: ["pathways.txt"],
          // The budget fits everything but pathways.txt, so the prompt starts at the recommended set.
          limit: full - weight("pathways.txt"),
          // The views whose table is left empty: no link may land in them.
          noLinkPath: [flow],
          emptyViews: ["PathwaysView"],
        },
        {
          label: "no-stop-times-calendar",
          leftOut: ["stop_times.txt", "calendar.txt", "calendar_dates.txt"],
          limit:
            full - weight("stop_times.txt") - weight("calendar.txt") - weight("calendar_dates.txt"),
          noLinkPath: [],
          emptyViews: ["StopTimesView", "CalendarView", "CalendarDatesView"],
        },
      ]
      for (const plan of plans) {
        const { label } = plan
        const errorsBefore = result.errors.length
        const { page, context } = await openLimitedApp(plan.limit)
        await upload(page, zipPath)
        await promptHeading(page).waitFor({ timeout: 180_000 })
        // Start from what the prompt recommends, then make the selection exactly the plan's.
        const wanted = Object.keys(multiplier).filter((name) => !plan.leftOut.includes(name))
        for (const name of Object.keys(multiplier)) {
          const on = (await ticked(page)).includes(name)
          if (on !== wanted.includes(name)) await tick(page, name)
        }
        s.entry.data[`${label}-ticked`] = await ticked(page)
        assert.deepEqual(
          [...(await ticked(page))].sort(),
          [...wanted].sort(),
          `${label}: the selection`,
        )
        await s.shot(page, `30-${label}-prompt`)
        await matchValidation(page)
        await page.getByTestId("import-prompt-start").click()
        await waitForAppOrFailure(page)

        // The left-out tables exist and are empty (not missing): the others have rows.
        const counts = await page.evaluate(async (views) => {
          const { default: DuckDB } = await import("/context/duckdbConfig.tsx")
          const { conn } = await DuckDB()
          const out = {}
          for (const view of [...views, "StopsView", "RoutesView", "TripsView"]) {
            try {
              const r = await conn.query(`SELECT COUNT(*) AS n FROM ${view}`)
              out[view] = Number(r.toArray()[0].n)
            } catch (error) {
              out[view] = `error: ${String(error.message).slice(0, 80)}`
            }
          }
          return out
        }, plan.emptyViews)
        s.entry.data[`${label}-counts`] = counts
        for (const view of plan.emptyViews)
          assert.equal(counts[view], 0, `${label}: ${view} is empty, not missing`)

        // The report says what was not validated.
        await validationPage(page)
        await page.getByRole("list", { name: "Notices by severity" }).waitFor({ timeout: 120_000 })
        const note = await page.getByTestId("validation-left-out").textContent()
        s.entry.data[`${label}-note`] = note
        assert.equal(note, LEFT_OUT_NOTE(plan.leftOut), `${label}: the left-out note`)
        const rows = await codeRows(page)
        s.entry.data[`${label}-codes`] = rows.map((cells) => cells.slice(1).join(" "))
        await s.shot(page, `30-${label}-validation`)

        // Every Open link of every code on the page (each notice's preview): none into a view of an
        // empty table, and each kind that is left lands with its subject selected and its warning.
        const links = {}
        for (const cells of rows) {
          const code = cells[1]
          await validationPage(page, `?code=${code}`)
          links[code] = (await rowLinks(page, code))
            .filter((link) => link !== null)
            .map((link) => [link.name, link.href])
        }
        s.entry.data[`${label}-links`] = links
        const all = Object.values(links).flat()
        for (const [name, href] of all) {
          for (const path of plan.noLinkPath) {
            assert.ok(!href.startsWith(path), `${label}: ${name} must not open ${path}: ${href}`)
          }
        }
        // A pathway link needs PathwaysView; the trip, shape and service links need TripsView, which is imported here.
        if (label === "no-pathways") {
          assert.ok(!all.some(([name]) => name.startsWith("Open pathway ")), "no pathway link")
        }
        // The kinds whose tables are imported still link: a stop and a route notice at least.
        const withLink = (re) =>
          Object.entries(links).find(([, list]) => list.some(([name]) => re.test(name)))
        const stopCode = withLink(/^Open stop S1$/)
        const routeCode = withLink(/^Open route R1$/)
        assert.ok(stopCode, `${label}: the standalone stop S1 keeps its link`)
        assert.ok(routeCode, `${label}: route R1 keeps its link`)
        {
          const { url } = await clickOpen(page, stopCode[0], "Open stop S1")
          await landed(page, /Stop ID:? ?S1\b/)
          assert.ok((await readLandingWarning(page)).title, `${label}: the warning`)
          assert.equal(url.pathname, "/stops/map")
          assert.equal(url.searchParams.get("selectedStopId"), "S1")
          await s.shot(page, `30-${label}-stop-S1`)
        }
        {
          const { url } = await clickOpen(page, routeCode[0], "Open route R1")
          await landed(page, /Route ID:? ?R1\b/)
          assert.ok((await readLandingWarning(page)).title, `${label}: the warning`)
          assert.match(url.pathname, /^\/routes\/(route\/R1|info)/)
          await s.shot(page, `30-${label}-route-R1`)
        }
        if (label === "no-pathways") {
          // The calendar and trips are imported: the service and the shape's trip land selected.
          {
            const { url } = await clickOpen(
              page,
              "service_has_no_active_day_of_the_week",
              "Open service SV_NODAY",
            )
            await landed(page, /SERVICE SV_NODAY/)
            assert.ok((await readLandingWarning(page)).title, `${label}: the warning`)
            assert.equal(url.pathname, "/routes/service")
            assert.equal(url.searchParams.get("selectedServiceId"), "SV_NODAY")
            await s.shot(page, `30-${label}-service`)
          }
          {
            const { url } = await clickOpen(page, "single_shape_point", "Open shape SH_ONE")
            await landed(page, /T_zz_shape .*Timetable/)
            assert.ok((await readLandingWarning(page)).title, `${label}: the warning`)
            assert.equal(url.pathname, "/trips/table")
            await s.shot(page, `30-${label}-shape-trip`)
          }
          // No pathways in the report at all: the validation covered only the files imported.
          assert.ok(
            !rows.some((cells) => /^pathway_|^bidirectional_exit_gate/.test(cells[1])),
            "no pathway notice when pathways.txt is left out",
          )
        } else {
          // Pathways are imported: a pathway and a node land selected in the flow. No service or trip
          // notice exists without stop_times and the calendar, and no such link is offered.
          {
            const { url } = await clickOpen(page, "bidirectional_exit_gate", "Open pathway PW_GATE")
            await landed(page, /Pathway ID:? ?PW_GATE\b/)
            assert.ok((await readLandingWarning(page)).title, `${label}: the warning`)
            assert.equal(url.pathname, "/stations/pathways/flow/column")
            assert.equal(url.searchParams.get("selectedPathwayId"), "PW_GATE")
            await s.shot(page, `30-${label}-pathway`)
          }
          {
            const { url } = await clickOpen(page, "pathway_dangling_generic_node", "Open stop G2")
            await landed(page, /Node Information .*Stop ID:? ?G2\b/)
            assert.ok((await readLandingWarning(page)).title, `${label}: the warning`)
            assert.equal(url.searchParams.get("selectedNodeId"), "G2")
            await s.shot(page, `30-${label}-node-G2`)
          }
          assert.ok(
            !all.some(([name]) => name.startsWith("Open service ")),
            "no service link without a calendar",
          )
        }
        assert.equal(result.errors.length, errorsBefore, `${label}: no page error`)
        await context.close()
      }
    },
  )

  // ---- 31 ------------------------------------------------------------------------------------
  // Paris (the user's feed), cut down to the files the validator can read in the browser (see the
  // task's derive_paris.py): pathway and stop notices, clicked and checked against the DOM.
  await scenario(
    "31 Paris sub-feed: pathway and stop notices land on the subject selected, with the notice's warning",
    async (s) => {
      s.entry.data = {}
      const { page, context } = await openApp()
      await upload(page, env.GTFS_LINKS_PARIS_ZIP)
      await waitForApp(page)
      await validationPage(page, "")
      await page.waitForTimeout(3000)
      const codes = await codeRows(page)
      s.entry.data.codes = codes.map((cells) => cells.slice(0, 3).join(" "))
      await s.shot(page, "31-validation")
      const visited = []
      const wanted = [
        ...codes
          .map((c) => c[1])
          .filter((code) => /^pathway_|^bidirectional_exit_gate|^irrelevant_max_slope/.test(code)),
        ...codes
          .map((c) => c[1])
          .filter((code) =>
            /^(stops_too_close|stop_without_stop_time|same_name_and_description_for_stop|stop_too_far|unused_station|location_without|platform_without|stop_access|wrong_parent|station_with)/.test(
              code,
            ),
          ),
      ]
      for (const code of wanted) {
        if (visited.length >= 14) break
        await validationPage(page, `?code=${code}`)
        await noticeTable(page, code).waitFor({ timeout: 60_000 })
        await inlineRows(page, code).first().waitFor({ timeout: 60_000 })
        const count = await inlineRows(page, code).count()
        s.entry.data[code] = { rows: count }
        // The first notice, then the last of the page's rows (a different station).
        const picks = /^pathway_|^bidirectional|^irrelevant/.test(code)
          ? [0, Math.floor(count / 2), count - 1]
          : [0, count - 1]
        for (const index of picks.filter((v, i, all) => all.indexOf(v) === i)) {
          if (visited.length >= 14) break
          await validationPage(page, `?code=${code}`)
          const preview = await openPreview(page, code, index)
          assertPreview(preview, code)
          if (!preview.link) {
            s.entry.data[code][`noPage${index}`] = preview.noPage
            continue
          }
          const { name: label, href } = preview.link
          await previewLink(page, code).click()
          await page.waitForFunction(() => location.pathname !== "/validation", undefined, {
            timeout: 30_000,
          })
          const url = new URL(page.url())
          const id = label.replace(/^Open \w+ /, "")
          // The page's text once it shows the subject's id (a big station's flow takes a while to lay out).
          await page
            .waitForFunction((value) => document.body.innerText.includes(value), id, {
              timeout: 90_000,
            })
            .catch(() => {})
          await page.waitForTimeout(1500)
          const text = await pageText(page)
          const warning = await readLandingWarning(page, 30_000).catch(() => null)
          const entry = {
            code,
            label,
            href,
            landed: url.pathname + url.search,
            notFound: /Not Found/i.test(text),
            hasId: text.includes(id),
            warning: warning?.title ?? null,
            selectedFlowNodes: await page
              .locator(".react-flow__node.selected")
              .evaluateAll((els) => els.map((el) => el.getAttribute("data-id"))),
            selectedFlowEdges: await page.locator(".react-flow__edge.selected").count(),
            panel: (text.match(
              /(Pathway Connections|Node Information|Stop ID:? ?\S+|Stop Id:? ?\S+).{0,160}/,
            ) ?? [""])[0],
          }
          visited.push(entry)
          await s.shot(page, `31-${String(visited.length).padStart(2, "0")}-${code}`)
        }
      }
      s.entry.data.visited = visited
      await writeFile(join(outDir, "paris-visited.json"), JSON.stringify(visited, null, 2))
      assert.ok(
        visited.filter((v) => v.landed.startsWith("/stations/pathways")).length >= 3,
        "three pathway notices clicked",
      )
      assert.ok(
        visited.filter((v) => /^\/(stops|stations\/parts|stations\/station)/.test(v.landed))
          .length >= 2,
        "two stop notices clicked",
      )
      for (const v of visited) {
        assert.ok(!v.notFound, `${v.label}: Not Found`)
        assert.ok(v.hasId, `${v.label}: the page shows its id (${v.landed})`)
        assert.equal(
          v.warning,
          codeTitleOf(v.code),
          `${v.label}: the notice's warning (${v.landed})`,
        )
      }
      await context.close()
    },
    { skip: env.GTFS_LINKS_PARIS_ZIP ? false : "GTFS_LINKS_PARIS_ZIP is not set" },
  )

  // --- agent/import-columns scenarios ---
  // The "Browser memory limit" prompt's two columns (GTFS Viz: imported; Validation: validated),
  // each with its memory check, and the landing page's mode. Test-only hooks (dev server only):
  // __GTFS_VIZ_TEST_IMPORT_LIMIT_BYTES__ lowers the import limit, __GTFS_VIZ_TEST_VALIDATION_BUDGET_BYTES__
  // the validation budget (bart-ok.zip: about 124 MB estimated with every file, 48 MB without
  // stop_times.txt), __GTFS_VIZ_TEST_IMPORT_OUT_OF_MEMORY__ makes the next import fail as an
  // out-of-memory import does. Checkbox states and the column checks are read, not page text.
  const BART_VALIDATION_BUDGET = 100_000_000
  const openHookedApp = async ({ importLimit, validationBudget, outOfMemory, viewport } = {}) => {
    const context = await browser.newContext({
      viewport: viewport ?? { width: 1280, height: 900 },
      acceptDownloads: true,
    })
    await context.addInitScript(
      ({ importLimit, validationBudget, outOfMemory }) => {
        if (importLimit) window.__GTFS_VIZ_TEST_IMPORT_LIMIT_BYTES__ = importLimit
        if (validationBudget) window.__GTFS_VIZ_TEST_VALIDATION_BUDGET_BYTES__ = validationBudget
        // Once per page load (a reload in the scenario must not fail its import again).
        if (outOfMemory && !sessionStorage.getItem("test_oom_armed")) {
          sessionStorage.setItem("test_oom_armed", "1")
          window.__GTFS_VIZ_TEST_IMPORT_OUT_OF_MEMORY__ = true
        }
      },
      { importLimit, validationBudget, outOfMemory },
    )
    const page = await context.newPage()
    current = page
    page.on("pageerror", (error) => result.errors.push(String(error)))
    page.on("console", (message) => {
      if (message.type() === "error") result.console.push(message.text().slice(0, 500))
    })
    await page.clock.setFixedTime(DAY)
    const seen = requests.length
    await page.goto(app)
    await page
      .getByRole("button", { name: "Choose file", exact: true })
      .waitFor({ timeout: 180_000 })
    for (let waited = 0; !requests.slice(seen).some((url) => url.includes("gtfs.duckdb")); ) {
      if ((waited += 250) > 180_000) throw new Error("the app never loaded the gtfs extension")
      await page.waitForTimeout(250)
    }
    await page.waitForTimeout(1500)
    return { context, page }
  }
  const columnTicked = (page, column) =>
    page
      .locator(`button[role="checkbox"][data-column="${column}"]`)
      .evaluateAll((boxes) =>
        boxes.filter((box) => box.dataset.state === "checked").map((box) => box.dataset.file),
      )
  const columnDisabled = (page, column) =>
    page
      .locator(`button[role="checkbox"][data-column="${column}"]`)
      .evaluateAll((boxes) => boxes.filter((box) => box.disabled).map((box) => box.dataset.file))
  const promptChecks = async (page) => ({
    importCheck: await page.getByTestId("import-check-text").textContent(),
    importFits: await page.getByTestId("import-check").getAttribute("data-fits"),
    validationCheck: await page.getByTestId("validation-check-text").textContent(),
    validationFits: await page.getByTestId("validation-check").getAttribute("data-fits"),
    label: await page.getByTestId("import-prompt-start").textContent(),
    disabled: await page.getByTestId("import-prompt-start").isDisabled(),
    blocked: (await page.getByTestId("import-prompt-blocked").count())
      ? await page.getByTestId("import-prompt-blocked").textContent()
      : null,
  })
  const setColumn = async (page, column, wanted) => {
    const verb = column === "import" ? "Import" : "Validate"
    for (const name of FILE_ORDER) {
      const box = page.getByRole("checkbox", { name: `${verb} ${name}`, exact: true })
      if (!(await box.count()) || (await box.isDisabled())) continue
      const on = (await box.getAttribute("data-state")) === "checked"
      if (on !== wanted.includes(name)) await box.click()
    }
  }
  // The Validation page; on a failure, the URL, the page's text and a screenshot, for the report.
  const openValidationPage = async (page, s, name) => {
    // After an import the app lands on the routes map; navigating before it does is undone.
    await page.waitForURL("**/routes/map", { timeout: 120_000 })
    await page.getByText("Click a route to view details").waitFor({ timeout: 60_000 })
    try {
      for (let attempt = 1; ; attempt++) {
        try {
          await nav(page, "/validation")
          await page
            .getByRole("heading", { name: "Validation", exact: true })
            .waitFor({ timeout: 20_000 })
          break
        } catch (error) {
          if (attempt === 3) throw error
        }
      }
    } catch (error) {
      s.entry.data.failedPage = {
        url: page.url(),
        text: (
          await page
            .locator("body")
            .innerText()
            .catch(() => "")
        ).slice(0, 1500),
      }
      await s.shot(page, `${name}-validation-page-failed`)
      throw error
    }
  }
  // The landing page's toggle: a radiogroup named "What to do with the feed"; read aria-checked.
  const modeGroup = (page) => page.getByRole("radiogroup", { name: "What to do with the feed" })
  const modeRadio = (page, name) => modeGroup(page).getByRole("radio", { name, exact: true })
  const modeChecked = (page) =>
    modeGroup(page)
      .getByRole("radio")
      .evaluateAll((radios) =>
        radios.filter((r) => r.getAttribute("aria-checked") === "true").map((r) => r.textContent),
      )
  const chooseMode = async (page, name) => {
    await modeRadio(page, name).click()
    assert.deepEqual(await modeChecked(page), [name], `${name} chosen`)
  }
  // The toggle, the import bar, its Choose file button and its Examples menu button: their boxes.
  const landingBoxes = (page) =>
    page.evaluate(() => {
      const box = (el) => {
        const r = el.getBoundingClientRect()
        return { left: Math.round(r.left), right: Math.round(r.right), width: Math.round(r.width) }
      }
      const group = document.querySelector('[role="radiogroup"]')
      const bar = document.querySelector('[data-testid="import-bar"]')
      const upload = document.querySelector('[data-testid="upload-file"]')
      const examples = document.querySelector('[data-testid="example-datasets"]')
      return {
        viewport: window.innerWidth,
        scroll: document.documentElement.scrollWidth,
        group: box(group),
        bar: box(bar),
        upload: box(upload),
        examples: examples ? box(examples) : null,
      }
    })
  // A column's chip: "<the ticked files' estimate> / <the column's limit> · fits | too large".
  const ENOUGH = /^\d+(\.\d+)? (MB|GB) \/ \d+(\.\d+)? (MB|GB) · fits$/
  const FITS = ENOUGH
  const NOT_ENOUGH = /^\d+(\.\d+)? (MB|GB) \/ \d+(\.\d+)? (MB|GB) · too large$/
  // The way out, under the buttons, when the validation is too large.
  const NOT_ENOUGH_BLOCKED =
    "Too large to validate in the browser: untick stop_times.txt or use gtfs-tools validate."
  // BART_FILES (above): bart-ok.zip's files.
  const noOverflow = (page) =>
    page.evaluate(() => {
      const dialog = document.querySelector('[aria-labelledby="import-prompt-heading"]')
      const wide = [...(dialog?.querySelectorAll("*") ?? [])].filter(
        (el) => el.getBoundingClientRect().right > window.innerWidth + 0.5,
      )
      return {
        page: document.documentElement.scrollWidth <= window.innerWidth,
        dialog: dialog ? dialog.scrollWidth <= dialog.clientWidth : null,
        outside: wide.length,
      }
    })

  await scenario(
    "32 two columns, each with its memory check; Recommended; the start button's label and rules; 390 px",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openHookedApp({
        importLimit: BART_LIMIT,
        validationBudget: BART_VALIDATION_BUDGET,
      })
      try {
        await upload(page, BART)
        await promptHeading(page).waitFor({ timeout: 300_000 })
        await page.waitForTimeout(500)
        d.recommended = {
          import: await columnTicked(page, "import"),
          validate: await columnTicked(page, "validate"),
          ...(await promptChecks(page)),
        }
        const everyButStopTimes = BART_FILES.filter((name) => name !== "stop_times.txt")
        assert.deepEqual(d.recommended.import.sort(), [...everyButStopTimes].sort())
        assert.deepEqual(d.recommended.validate.sort(), [...everyButStopTimes].sort())
        assert.match(d.recommended.importCheck, FITS)
        assert.match(d.recommended.validationCheck, ENOUGH)
        assert.match(d.recommended.validationCheck, / \/ 100 MB · fits$/)
        // The browser's navigator.deviceMemory (GiB; it can only lower the budget).
        d.deviceMemory = await page.evaluate(() => navigator.deviceMemory ?? null)
        assert.equal(d.recommended.label, "Import + validate")
        assert.equal(d.recommended.disabled, false)
        assert.equal(await stored(page), null, "nothing validated before the answer")
        await s.shot(page, "32-prompt")

        // Validation of every file is over the (lowered) budget: said in text, the button disabled.
        await page.getByRole("checkbox", { name: "Validate stop_times.txt", exact: true }).click()
        d.validateAll = await promptChecks(page)
        assert.match(d.validateAll.validationCheck, NOT_ENOUGH)
        assert.equal(d.validateAll.blocked, NOT_ENOUGH_BLOCKED)
        assert.equal(d.validateAll.validationFits, "false")
        assert.equal(d.validateAll.disabled, true)
        // The import of every file is over the (lowered) import limit.
        await page.getByRole("checkbox", { name: "Import stop_times.txt", exact: true }).click()
        d.importAll = await promptChecks(page)
        assert.match(d.importAll.importCheck, / · too large$/)
        assert.equal(d.importAll.importFits, "false")
        assert.equal(d.importAll.disabled, true)
        await s.shot(page, "32-too-large")

        // Recommended sets both columns back.
        await page.getByRole("button", { name: "Recommended", exact: true }).click()
        assert.deepEqual(
          (await columnTicked(page, "validate")).sort(),
          [...everyButStopTimes].sort(),
        )
        assert.deepEqual((await columnTicked(page, "import")).sort(), [...everyButStopTimes].sort())

        // An empty column: no validation, or no import; both empty: nothing to start.
        await setColumn(page, "validate", [])
        d.importOnly = await promptChecks(page)
        assert.equal(d.importOnly.label, "Import")
        assert.equal(d.importOnly.validationCheck, "Nothing validated")
        assert.equal(d.importOnly.disabled, false)
        await setColumn(page, "import", [])
        d.nothing = await promptChecks(page)
        assert.equal(d.nothing.disabled, true)
        assert.equal(d.nothing.importCheck, "Nothing imported")
        await setColumn(page, "validate", ["stop_times.txt"])
        d.validateOnly = await promptChecks(page)
        assert.equal(d.validateOnly.label, "Validate")
        assert.match(d.validateOnly.validationCheck, ENOUGH)
        assert.equal(d.validateOnly.disabled, false)

        // 390 px: nothing wider than the screen.
        await page.getByRole("button", { name: "Recommended", exact: true }).click()
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForTimeout(500)
        d.overflow390 = await noOverflow(page)
        assert.deepEqual(d.overflow390, { page: true, dialog: true, outside: 0 })
        await s.shot(page, "32-prompt-390")
        await page.getByRole("button", { name: "Cancel", exact: true }).click()
        await page.getByRole("button", { name: "Choose file", exact: true }).waitFor()
        assert.equal(await stored(page), null)
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "33 mode Validate only: default Import and validate, not kept on reload; over the import limit but fits validation: no prompt, report dialog, nothing imported, toggle stays; preset when it does not fit",
    async (s) => {
      const d = (s.entry.data = {})
      // bart-ok.zip over the (lowered) import limit: Validate only does not need the import.
      const { context, page } = await openHookedApp({ importLimit: BART_LIMIT })
      try {
        // The toggle: Import and validate checked by default; inside the import bar with Choose file
        // and Examples, nothing wider than the screen.
        d.radios = await modeGroup(page).getByRole("radio").count()
        assert.equal(d.radios, 3)
        assert.deepEqual(await modeChecked(page), ["Import + validate"])
        d.landing1280 = await landingBoxes(page)
        await s.shot(page, "33-landing-mode")
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForTimeout(300)
        d.landing390 = await landingBoxes(page)
        await s.shot(page, "33-landing-mode-390")
        await page.setViewportSize({ width: 1280, height: 900 })
        for (const at of [d.landing1280, d.landing390]) {
          assert.ok(at.scroll <= at.viewport, "no horizontal scroll")
          for (const [name, part] of Object.entries({
            toggle: at.group,
            upload: at.upload,
            examples: at.examples,
          }))
            assert.ok(
              part.left >= at.bar.left && part.right <= at.bar.right,
              `${name} inside the bar`,
            )
          assert.ok(at.group.right <= at.viewport)
        }
        // The arrow keys move the choice.
        await modeRadio(page, "Import + validate").focus()
        await page.keyboard.press("ArrowRight")
        assert.deepEqual(await modeChecked(page), ["Import"])
        await page.keyboard.press("ArrowLeft")
        assert.deepEqual(await modeChecked(page), ["Import + validate"])
        // Not persisted: a reload is a new visit, back to Import and validate.
        await chooseMode(page, "Validate")
        await page.reload()
        await page
          .getByRole("button", { name: "Choose file", exact: true })
          .waitFor({ timeout: 180_000 })
        await page.waitForTimeout(1500)
        assert.deepEqual(await modeChecked(page), ["Import + validate"], "reset on reload")
        await chooseMode(page, "Validate")

        await upload(page, BART)
        await page.getByTestId("import-mode-progress").waitFor({ timeout: 120_000 })
        d.progressMode = await page.getByTestId("import-mode-progress").textContent()
        await s.shot(page, "33-progress-mode")
        assert.equal(d.progressMode, "Mode: Validate")
        const report = page.getByRole("dialog", { name: "Validation report" })
        await report.waitFor({ timeout: 600_000 })
        await page.waitForTimeout(1000)
        d.prompts = await promptHeading(page).count()
        assert.equal(d.prompts, 0, "every file fits: no prompt")
        const full = await storedFull(page)
        d.stored = {
          validationOnly: full.validationOnly,
          leftOut: full.leftOut ?? null,
          notValidated: full.notValidated ?? null,
          status: full.outcome.status,
          counts: full.outcome.counts,
        }
        assert.equal(full.validationOnly, true)
        assert.equal(full.outcome.status, "complete")
        assert.equal(full.leftOut, undefined)
        assert.equal(full.notValidated, undefined, "every file was validated")
        await s.shot(page, "33-report")
        // Nothing imported: the landing page stays.
        assert.equal(new URL(page.url()).pathname, "/")
        d.stopsRows = await page.evaluate(async () => {
          const { default: DuckDB } = await import("/context/duckdbConfig.tsx")
          const { conn } = await DuckDB()
          try {
            const r = await conn.query("SELECT COUNT(*) AS n FROM StopsView")
            return Number(r.toArray()[0].n)
          } catch {
            return "no table"
          }
        })
        assert.ok(d.stopsRows === 0 || d.stopsRows === "no table", `stops: ${d.stopsRows}`)
        await page.keyboard.press("Escape")
        await page.getByRole("button", { name: "Choose file", exact: true }).waitFor()
        // The landing page stays, the toggle still on Validate only.
        d.afterReport = await modeChecked(page)
        assert.deepEqual(d.afterReport, ["Validate"])
      } finally {
        await context.close()
      }

      // Validation that does not fit: the prompt, its GTFS Viz column empty, Validation recommended.
      const second = await openHookedApp({ validationBudget: BART_VALIDATION_BUDGET })
      try {
        await chooseMode(second.page, "Validate")
        await upload(second.page, BART)
        await promptHeading(second.page).waitFor({ timeout: 300_000 })
        d.preset = {
          import: await columnTicked(second.page, "import"),
          validate: await columnTicked(second.page, "validate"),
          ...(await promptChecks(second.page)),
        }
        assert.deepEqual(d.preset.import, [])
        assert.ok(!d.preset.validate.includes("stop_times.txt"))
        assert.ok(d.preset.validate.includes("stops.txt"))
        assert.equal(d.preset.label, "Validate")
        assert.equal(d.preset.disabled, false)
        await s.shot(second.page, "33-prompt-validate-only")
        await second.page.getByRole("button", { name: "Cancel", exact: true }).click()
      } finally {
        await second.context.close()
      }
    },
  )

  await scenario(
    "34 mode Import only: the prompt starts with no validation, imports, stored skipped, no validation ran; validate on request",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openHookedApp({ importLimit: BART_LIMIT })
      try {
        // Dark theme for this run's screenshots (landing, prompt at 1280 and 390).
        await page.getByTitle("Switch to dark mode").first().click()
        await page.waitForFunction(() => document.documentElement.classList.contains("dark"))
        await chooseMode(page, "Import")
        await s.shot(page, "34-landing-dark")
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForTimeout(300)
        await s.shot(page, "34-landing-dark-390")
        await page.setViewportSize({ width: 1280, height: 900 })
        await upload(page, BART)
        await promptHeading(page).waitFor({ timeout: 300_000 })
        d.preset = {
          import: await columnTicked(page, "import"),
          validate: await columnTicked(page, "validate"),
          ...(await promptChecks(page)),
        }
        assert.deepEqual(d.preset.validate, [])
        assert.ok(!d.preset.import.includes("stop_times.txt"))
        assert.equal(d.preset.label, "Import")
        assert.equal(d.preset.validationCheck, "Nothing validated")
        // Recommended keeps the mode: it fills the GTFS Viz column only.
        await page.getByRole("button", { name: "Recommended", exact: true }).click()
        d.recommended = {
          import: await columnTicked(page, "import"),
          validate: await columnTicked(page, "validate"),
        }
        assert.deepEqual(d.recommended.validate, [])
        assert.deepEqual(d.recommended.import, d.preset.import)
        await s.shot(page, "34-prompt-dark")
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForTimeout(300)
        d.overflow390 = await noOverflow(page)
        assert.deepEqual(d.overflow390, { page: true, dialog: true, outside: 0 })
        await s.shot(page, "34-prompt-dark-390")
        await page.setViewportSize({ width: 1280, height: 900 })
        let validatingSeen = 0
        const watch = setInterval(async () => {
          validatingSeen += await page
            .getByText(/^Validating /)
            .count()
            .catch(() => 0)
        }, 250)
        try {
          await page.getByTestId("import-prompt-start").click()
          await waitForAppOrFailure(page)
        } finally {
          clearInterval(watch)
        }
        d.validatingSeen = validatingSeen
        assert.equal(validatingSeen, 0, "no validation ran")
        const full = await storedFull(page)
        d.stored = { skipped: full.skipped, leftOut: full.leftOut, status: full.outcome.status }
        assert.equal(full.skipped, true)
        assert.deepEqual(full.leftOut, ["stop_times.txt"])
        await openValidationPage(page, s, "34")
        try {
          await page.getByTestId("validation-on-request").waitFor({ timeout: 60_000 })
        } catch (error) {
          d.validationText = await page
            .locator('section[aria-labelledby="validation"]')
            .innerText()
            .catch(() => null)
          await s.shot(page, "34-validation-page-missing")
          throw error
        }
        d.onRequest = await page.getByTestId("validation-on-request").textContent()
        await s.shot(page, "34-validation-page")
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "35 a file GTFS Viz leaves out is validated: its notices are reported, no Open link into its empty view, and they say why",
    async (s) => {
      const d = (s.entry.data = {})
      const files = linksFeedFiles()
      const multiplier = {
        "stops.txt": 4,
        "pathways.txt": 3,
        "routes.txt": 3,
        "trips.txt": 4,
        "stop_times.txt": 5,
        "shapes.txt": 4,
        "calendar.txt": 3,
        "calendar_dates.txt": 3,
      }
      const weight = (name) => Buffer.byteLength(files[name]) * multiplier[name]
      const zipPath = join(outDir, "links35.zip")
      await writeFile(zipPath, await linksFeedZip())
      const full =
        (await readFile(zipPath)).length +
        Object.keys(multiplier).reduce((sum, name) => sum + weight(name), 0)
      const { context, page } = await openHookedApp({ importLimit: full - weight("pathways.txt") })
      try {
        await upload(page, zipPath)
        await promptHeading(page).waitFor({ timeout: 300_000 })
        const all = Object.keys(multiplier)
        await setColumn(
          page,
          "import",
          all.filter((name) => name !== "pathways.txt"),
        )
        await setColumn(page, "validate", all)
        d.columns = {
          import: await columnTicked(page, "import"),
          validate: await columnTicked(page, "validate"),
          ...(await promptChecks(page)),
        }
        assert.ok(!d.columns.import.includes("pathways.txt"))
        assert.ok(d.columns.validate.includes("pathways.txt"))
        assert.equal(d.columns.label, "Import + validate")
        await s.shot(page, "35-prompt")
        await page.getByTestId("import-prompt-start").click()
        await waitForAppOrFailure(page)
        await page.waitForTimeout(1500)
        const stored35 = await storedFull(page)
        d.stored = { leftOut: stored35.leftOut, notValidated: stored35.notValidated }
        assert.deepEqual(stored35.leftOut, ["pathways.txt"])
        assert.deepEqual(stored35.notValidated, [])
        const pathwayNotices = (stored35.outcome.notices ?? []).filter(
          (notice) => notice.filename === "pathways.txt",
        )
        d.pathwayCodes = [...new Set(pathwayNotices.map((notice) => notice.code))]
        assert.ok(pathwayNotices.length > 0, "the validated pathways.txt has its notices")

        await validationPage(page)
        await page.getByRole("list", { name: "Notices by severity" }).waitFor({ timeout: 120_000 })
        assert.equal(await page.getByTestId("validation-left-out").count(), 0, "all validated")
        await s.shot(page, "35-validation")
        // Every notice's preview (they had Open links, none into the pathways view): no link into the
        // pathways view, which has no data; a pathways.txt notice no page shows says the file was
        // left out of the import.
        const links = {}
        const noPage = {}
        for (const cells of await codeRows(page)) {
          const code = cells[1]
          await validationPage(page, `?code=${code}`)
          await inlineRows(page, code).first().waitFor({ timeout: 60_000 })
          const count = await inlineRows(page, code).count()
          for (let n = 0; n < count; n += 1) {
            const preview = await openPreview(page, code, n)
            if (preview.link) (links[code] ??= []).push(preview.link.href)
            else (noPage[code] ??= []).push(preview.noPage)
          }
        }
        d.links = links
        d.noPage = noPage
        const intoPathways = Object.values(links)
          .flat()
          .filter((href) => href?.startsWith("/stations/pathways"))
        assert.deepEqual(intoPathways, [], "no link into the pathways view, which has no data")
        assert.ok(Object.values(links).flat().length > 0, "the other links are there")
        assert.ok(
          d.pathwayCodes.some((code) =>
            (noPage[code] ?? []).includes(
              "pathways.txt was left out of the import: no page in GTFS Viz shows it.",
            ),
          ),
          `a pathways.txt notice says the file was left out: ${JSON.stringify(noPage)}`,
        )
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "36 after an out-of-memory import the prompt keeps the validated files, read-only, and does not validate again",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openHookedApp({ importLimit: BART_LIMIT, outOfMemory: true })
      try {
        await upload(page, BART)
        await promptHeading(page).waitFor({ timeout: 300_000 })
        await setColumn(page, "validate", BART_FILES)
        d.first = {
          import: await columnTicked(page, "import"),
          validate: await columnTicked(page, "validate"),
        }
        assert.ok(d.first.validate.includes("stop_times.txt"), "stop_times.txt validated")
        assert.ok(!d.first.import.includes("stop_times.txt"))
        await page.getByTestId("import-prompt-start").click()
        await waitForStoredReport(page)
        const first = await storedFull(page)
        // The import fails (out of memory): the report opens by itself, and the prompt comes back.
        await promptHeading(page).waitFor({ state: "attached", timeout: 300_000 })
        await page.waitForTimeout(1000)
        // The failed import's report opens by itself (once) over the prompt: close it.
        const report = page.getByRole("dialog", { name: "Validation report" })
        await report.waitFor({ timeout: 60_000 })
        d.reportOpened = true
        await report.getByRole("button", { name: "Close", exact: true }).last().click()
        await report.waitFor({ state: "detached", timeout: 30_000 })
        await page.waitForTimeout(1500)
        d.reportAgain = await report.count()
        assert.equal(d.reportAgain, 0, "the report does not open again")
        await promptHeading(page).waitFor({ timeout: 120_000 })
        await page.waitForTimeout(500)
        d.again = {
          import: await columnTicked(page, "import"),
          validate: await columnTicked(page, "validate"),
          validateDisabled: await columnDisabled(page, "validate"),
          ...(await promptChecks(page)),
        }
        assert.deepEqual(d.again.validate.sort(), [...BART_FILES].sort(), "the validated files")
        assert.deepEqual(
          d.again.validateDisabled.filter((name) => BART_FILES.includes(name)).sort(),
          [...BART_FILES].sort(),
          "read-only",
        )
        assert.equal(d.again.validationCheck, "Already validated")
        assert.equal(d.again.label, "Import")
        await s.shot(page, "36-prompt-again")
        let validatingSeen = 0
        const watch = setInterval(async () => {
          validatingSeen += await page
            .getByText(/^Validating /)
            .count()
            .catch(() => 0)
        }, 250)
        try {
          await page.getByTestId("import-prompt-start").click()
          await waitForAppOrFailure(page)
        } finally {
          clearInterval(watch)
        }
        d.validatingSeen = validatingSeen
        assert.equal(validatingSeen, 0, "not validated again")
        const after = await storedFull(page)
        d.stored = {
          leftOut: after.leftOut,
          notValidated: after.notValidated ?? null,
          importError: after.importError ?? null,
          counts: after.outcome.counts,
        }
        assert.deepEqual(after.outcome.counts, first.outcome.counts)
        assert.deepEqual(after.notValidated ?? [], [])
        assert.equal(after.importError, undefined)
        await openValidationPage(page, s, "36")
        await page.getByRole("list", { name: "Notices by severity" }).waitFor({ timeout: 120_000 })
        assert.equal(await page.getByTestId("validation-left-out").count(), 0)
        await s.shot(page, "36-validation")
      } finally {
        await context.close()
      }
    },
  )
  await scenario(
    "48 the default mode needs no extra click: a picked dataset imports and validates, no prompt",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openHookedApp({})
      try {
        assert.deepEqual(await modeChecked(page), ["Import + validate"])
        let prompts = 0
        const watch = setInterval(async () => {
          prompts += await promptHeading(page)
            .count()
            .catch(() => 0)
        }, 250)
        try {
          await upload(page, BART)
          await waitForAppOrFailure(page)
        } finally {
          clearInterval(watch)
        }
        d.prompts = prompts
        assert.equal(prompts, 0, "no prompt")
        const full = await storedFull(page)
        d.stored = { status: full.outcome.status, skipped: full.skipped ?? false }
        assert.equal(full.outcome.status, "complete")
        assert.equal(full.skipped ?? false, false)
      } finally {
        await context.close()
      }
    },
  )

  // --- agent/notice-table scenarios ---
  // 37-41 (worker L, branch agent/notice-table): the Validation page's notice tables, on
  // helpers/trip-pairs-feed.mjs (the extension's routescal-blocks fixture: block_trips_with_overlapping_stop_times
  // T1/T2, T6/T7, T9/T8, T10/T11, T20/T21 and duplicate_trips T10/T11, T10/T12, T10/T13).
  //   37 Subject is the first column: its header is first, each row's first cell holds its select button
  //   38 GTFS Viz column labels with data-field and the validator's name as the title; the stored notices keep theirs
  //   39 two-trip notices open both trips side by side, the differing columns marked
  //   40 a duplicated trip id opens that trip, its id marked
  //   41 the Subject column at the left at 390 and 1280 px, light and dark; the importer's report has
  //     no select button
  const { tripPairsFeedZip } = await import("./helpers/trip-pairs-feed.mjs")
  const pairsSession = async (name, options) => {
    const zip = join(outDir, `${name}.zip`)
    await writeFile(zip, await tripPairsFeedZip(options))
    const { page, context } = await openApp()
    await upload(page, zip)
    await waitForApp(page)
    return { page, context }
  }
  const headerCells = (page, code) =>
    noticeTable(page, code)
      .locator("thead th")
      .evaluateAll((ths) =>
        ths.map((th) => ({
          text: th.textContent.trim(),
          field: th.getAttribute("data-field"),
          title: th.getAttribute("title"),
          x: Math.round(th.getBoundingClientRect().x),
        })),
      )
  // The Validation page's notice table of `code`, its rows loaded (each with its select button).
  const loadedNotices = async (page, code) => {
    await validationPage(page, `?code=${code}`)
    await noticeTable(page, code).waitFor({ timeout: 60_000 })
    await inlineSelect(page, code, 0).waitFor({ timeout: 60_000 })
    return noticeTable(page, code)
  }
  const darkMode = (page, dark) =>
    page.evaluate((want) => document.documentElement.classList.toggle("dark", want), dark)
  const BLOCK = "block_trips_with_overlapping_stop_times"

  // agent/validation-inline: no Open column; the Subject column comes first and holds each row's
  // select button.
  await scenario(
    "37 Subject is the first column of every notice table, a select button in each row",
    async (s) => {
      const { page, context } = await pairsSession("pairs", {})
      s.entry.data = {}
      for (const code of ["duplicate_trips", BLOCK, "missing_recommended_field"]) {
        const table = await loadedNotices(page, code)
        const headers = await headerCells(page, code)
        s.entry.data[code] = headers.map((h) => h.text)
        assert.equal(headers[0].text, "Subject", `${code}: Subject first`)
        assert.ok(!headers.some((h) => h.text === "Open"), `${code}: no Open column`)
        const rows = await inlineRows(page, code).count()
        assert.ok(rows > 0, `${code}: rows`)
        for (let i = 0; i < rows; i++) {
          const first = inlineRows(page, code).nth(i).locator("td").first()
          assert.equal(
            await first.getByTestId("notice-select").count(),
            1,
            `${code} row ${i}: select`,
          )
          // Its only link is its Fix.
          const links = inlineRows(page, code)
            .nth(i)
            .locator('a[href]:not([data-testid=notice-fix][href^="/export?fix="])')
          assert.equal(await links.count(), 0)
        }
        assert.equal(await table.locator("[data-testid=notice-open-cell]").count(), 0)
      }
      await s.shot(page, "37-subject-first")
      await context.close()
    },
  )

  await scenario(
    "38 notice columns carry GTFS Viz labels; the stored notices keep the validator's names",
    async (s) => {
      const { page, context } = await pairsSession("pairs", {})
      await loadedNotices(page, BLOCK)
      const headers = await headerCells(page, BLOCK)
      s.entry.data.headers = headers
      const byField = Object.fromEntries(headers.filter((h) => h.field).map((h) => [h.field, h]))
      for (const [field, label] of Object.entries({
        blockId: "Block ID",
        csvRowNumberA: "Row A",
        csvRowNumberB: "Row B",
        intersection: "Intersection",
        serviceIdA: "Service ID A",
        serviceIdB: "Service ID B",
        tripIdA: "Trip ID A",
        tripIdB: "Trip ID B",
      })) {
        assert.ok(byField[field], `${field} column`)
        assert.equal(byField[field].text, label, field)
        assert.equal(byField[field].title, field, `${field}: the validator's name as the title`)
      }
      await loadedNotices(page, "missing_recommended_field")
      const other = await headerCells(page, "missing_recommended_field")
      s.entry.data.other = other.map((h) => [h.field, h.text])
      assert.deepEqual(
        other.filter((h) => h.field).map((h) => [h.field, h.text]),
        [
          ["csvRowNumber", "Row"],
          ["fieldName", "Field"],
          ["filename", "File"],
        ].sort(
          (a, b) =>
            other.findIndex((h) => h.field === a[0]) - other.findIndex((h) => h.field === b[0]),
        ),
      )
      // The stored report (and so the downloaded JSON) is what the validator wrote.
      const notices = await storedNotices(page)
      const block = notices.find((n) => n.code === BLOCK)
      assert.deepEqual(Object.keys(block.fields).sort(), [
        "blockId",
        "csvRowNumberA",
        "csvRowNumberB",
        "intersection",
        "serviceIdA",
        "serviceIdB",
        "tripIdA",
        "tripIdB",
      ])
      await s.shot(page, "38-labels")
      await context.close()
    },
  )

  // The trips view's state after a compare link: the selected trip, the compare chips, the active tab.
  const compareLanding = async (page, selected, compared, view) => {
    await page.waitForFunction(
      ({ ids }) =>
        ids.every((id) => document.querySelector(`[data-compare-trip="${id}"]`)) &&
        document.body.innerText.includes("Timetable"),
      { ids: compared },
      { timeout: 60_000 },
    )
    const header = await pageText(page)
    assert.match(header, new RegExp(`${selected} .*Timetable`))
    const chips = await page
      .locator("[data-compare-trip]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-compare-trip")))
    assert.deepEqual(chips, compared)
    const tab = await page
      .getByRole("tab", { selected: true })
      .evaluateAll((els) => els.map((el) => el.textContent.trim()))
    assert.ok(tab.includes(view), `the ${view} tab is active (${tab})`)
    return { chips, tab }
  }

  // agent/validation-inline: a two-trip notice opens in place with both trips side by side (it was
  // an Open link to the trips view comparing them).
  await scenario(
    "39 two-trip notices open the trips view comparing both trips, with the warning",
    async (s) => {
      const { page, context } = await pairsSession("pairs", {})
      s.entry.data = {}
      for (const [code, key, name, selected, compared, view, expectedSearch] of [
        [
          BLOCK,
          "block-T1-T2",
          "Open trips T1 and T2 compared",
          "T1",
          ["T2"],
          "Timeline",
          "?selectedTripId=T1&compareTripIds=T2&view=timeline",
        ],
        [
          "duplicate_trips",
          "dup-T10-T11",
          "Open trips T10 and T11 compared",
          "T10",
          ["T11"],
          "Timetable",
          "?selectedTripId=T10&compareTripIds=T11",
        ],
      ]) {
        await loadedNotices(page, code)
        const { url } = await clickOpen(page, code, name)
        assert.equal(url.pathname, "/trips/table")
        assert.equal(
          withoutKey(url.search),
          `${expectedSearch}&noticeCode=${code}&noticeSubject=trip%3A${selected}`,
        )
        s.entry.data[key] = {
          landed: url.pathname + url.search,
          ...(await compareLanding(page, selected, compared, view)),
          warning: (await readLandingWarning(page)).title,
        }
        assert.equal(s.entry.data[key].warning, codeTitleOf(code))
        await s.shot(page, `39-${key}`)
      }
      // Every row of both codes opens a comparison of the two trips its own fields name.
      for (const code of [BLOCK, "duplicate_trips"]) {
        await loadedNotices(page, code)
        const links = (await rowLinks(page, code))
          .map((link) => link?.name)
          .filter((name) => /^Open trips /.test(name ?? ""))
        const fieldNames = code === BLOCK ? ["tripIdA", "tripIdB"] : ["tripId1", "tripId2"]
        const expected = (await storedNotices(page))
          .filter((n) => n.code === code)
          .map(
            (n) => `Open trips ${n.fields[fieldNames[0]]} and ${n.fields[fieldNames[1]]} compared`,
          )
        assert.deepEqual([...links].sort(), [...expected].sort(), code)
        s.entry.data[`${code}-links`] = links
      }
      await context.close()
    },
  )

  await scenario(
    "40 a duplicated trip id opens that trip alone, with its note and the warning",
    async (s) => {
      // A feed with a duplicated trip id does not import (generated-duplicate-key fails by design), so
      // the page has no such notice to click: the stored report gets the fixture's own duplicate_trips
      // notice (tripId1 and tripId2 both T1, csv rows 2 and 2) beside the feed's real ones, then reloads.
      const { page, context } = await pairsSession("pairs", {})
      await page.evaluate(() => {
        const value = JSON.parse(sessionStorage.getItem("gtfs_validation_status"))
        value.outcome.notices.push({
          code: "duplicate_trips",
          severity: "WARNING",
          filename: null,
          csvRowNumber: null,
          notice: JSON.stringify({
            csvRowNumberTripId1FirstStopTime: 2,
            csvRowNumberTripId2FirstStopTime: 2,
            tripId1: "T1",
            tripId2: "T1",
          }),
        })
        const row = value.outcome.summary.find((entry) => entry.code === "duplicate_trips")
        row.totalNotices += 1
        value.outcome.counts.warnings += 1
        sessionStorage.setItem("gtfs_validation_status", JSON.stringify(value))
      })
      await page.reload()
      await menuButton(page).waitFor({ timeout: 120_000 })
      await loadedNotices(page, "duplicate_trips")
      const { link, note } = await rowLink(page, "duplicate_trips", "Open trip T1")
      assert.equal(note, "Both notices name trip T1: its id is duplicated")
      s.entry.data.note = note
      await s.shot(page, "40-row")
      await link.click()
      await page.waitForFunction(() => location.pathname !== "/validation")
      const url = new URL(page.url())
      assert.equal(url.pathname, "/trips/table")
      assert.equal(url.searchParams.get("selectedTripId"), "T1")
      assert.equal(url.searchParams.get("compareTripIds"), null)
      await landed(page, /T1 .*Timetable/)
      assert.equal(await page.locator("[data-compare-trip]").count(), 0)
      s.entry.data.warning = await readLandingWarning(page)
      assert.equal(s.entry.data.warning.title, codeTitleOf("duplicate_trips"))
      assert.ok(s.entry.data.warning.closed, "the section is closed on arrival")
      assert.equal(s.entry.data.warning.more, 0, "just the notice's line")
      s.entry.data.landed = url.pathname + url.search
      await s.shot(page, "40-landed")
      await context.close()
    },
  )

  await scenario(
    "41 the Subject column at the left, its select button on screen: 390 and 1280 px, light and dark; the importer's report has no select button",
    async (s) => {
      const { page, context } = await pairsSession("pairs", {})
      s.entry.data = {}
      for (const [width, height] of [
        [1280, 900],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        for (const dark of [false, true]) {
          await darkMode(page, dark)
          const table = await loadedNotices(page, BLOCK)
          const box = await table.locator("thead th").first().boundingBox()
          const container = await table.locator("table").evaluate((el) => {
            const wrap = el.parentElement
            return { left: wrap.getBoundingClientRect().left, scrollLeft: wrap.scrollLeft }
          })
          const select = inlineSelect(page, BLOCK, 0)
          const selectBox = await select.boundingBox()
          const key = `${width}-${dark ? "dark" : "light"}`
          s.entry.data[key] = { subjectHeader: box, select: selectBox, container }
          assert.ok(
            selectBox.x >= 0 && selectBox.x + selectBox.width <= width,
            `${key}: the select button is on screen`,
          )
          assert.ok(
            Math.abs(box.x - container.left) < 2,
            `${key}: Subject is the table's left edge`,
          )
          assert.equal(container.scrollLeft, 0)
          await s.shot(page, `41-${key}`)
        }
      }
      await darkMode(page, false)
      await context.close()

      // The importer's report: the same table, its rows not selectable (no feed to read them from).
      const failed = await openApp()
      await upload(failed.page, feed("bart-stops-no-stop-id.zip"))
      const dialog = failed.page.getByRole("dialog", { name: "Validation report" })
      await dialog.waitFor({ timeout: 180_000 })
      const toggle = dialog.getByRole("button", { name: /^Show notices of / }).first()
      await toggle.click()
      const headers = await dialog
        .locator("table table thead th, [data-testid^='notices-'] thead th")
        .evaluateAll((ths) => ths.map((th) => th.textContent.trim()))
      s.entry.data.dialogHeaders = headers
      assert.ok(
        headers.length > 0 && headers[0] === "Subject" && !headers.includes("Open"),
        String(headers),
      )
      assert.equal(await dialog.getByTestId("notice-select").count(), 0, "no select button")
      assert.equal(await dialog.getByTestId("notice-preview").count(), 0, "no preview")
      await s.shot(failed.page, "41-importer-report")
      await failed.context.close()
    },
  )

  // --- agent/notice-map scenarios (42-46): removed by agent/notice-landing ---
  // They drew a notice's map on the Validation page (in its row, then in its panel). The Validation
  // page now shows a short preview with an Open link (85-89); the pages it opens draw the subject on
  // their own maps, with the stop at fault marked (76).

  // TripMap is shared with the Trips page and the Edits compare view: its change (a cancelled fit is
  // tried again; an optional fitTo) must leave their maps as they were.
  await scenario(
    "47 TripMap regression: the Trips page's map view still fits the trip and draws its stops",
    async (s) => {
      const { page } = await bartSession()
      s.entry.data = {}
      await nav(page, "/trips/table?selectedTripId=%221965216%22&view=map")
      const canvas = page.locator("canvas").first()
      await canvas.waitFor({ timeout: 60_000 })
      await page.waitForTimeout(4000)
      s.entry.data.noStopTimes = await page.getByText("No stop times available").count()
      assert.equal(s.entry.data.noStopTimes, 0)
      const { PNG } = await import("pngjs")
      const png = PNG.sync.read(await canvas.screenshot())
      let coloured = 0
      for (let i = 0; i < png.data.length; i += 4) {
        const [r, g, b] = [png.data[i], png.data[i + 1], png.data[i + 2]]
        if (Math.max(r, g, b) - Math.min(r, g, b) > 90) coloured++
      }
      s.entry.data.colouredPixels = coloured
      assert.ok(coloured > 200, `the trip's line and stops are drawn (${coloured} coloured pixels)`)
      await s.shot(page, "47-trips-map", undefined, true)
    },
  )

  await scenario(
    "49 stop_times.txt validated but not imported: an edit keeps stop_without_stop_time and marks it may be out of date",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openHookedApp({ importLimit: BART_LIMIT })
      try {
        await upload(page, BART)
        await promptHeading(page).waitFor({ timeout: 300_000 })
        await page.getByRole("button", { name: "Recommended", exact: true }).click()
        await setColumn(page, "validate", BART_FILES)
        d.columns = {
          import: await columnTicked(page, "import"),
          validate: await columnTicked(page, "validate"),
        }
        assert.ok(!d.columns.import.includes("stop_times.txt"), "stop_times.txt not imported")
        assert.ok(d.columns.validate.includes("stop_times.txt"), "stop_times.txt validated")
        await page.getByTestId("import-prompt-start").click()
        await waitForAppOrFailure(page)
        await page.waitForURL("**/routes/map", { timeout: 120_000 })
        const withoutStopTime = async () =>
          (await storedFull(page)).outcome.notices
            .filter((row) => row.code === "stop_without_stop_time")
            .map((row) => JSON.parse(row.notice).stopId)
            .sort()
        const first = await storedFull(page)
        const firstRaw = await page.evaluate(() => sessionStorage.getItem("gtfs_validation_status"))
        d.stored = { leftOut: first.leftOut, notValidated: first.notValidated }
        assert.deepEqual(first.leftOut, ["stop_times.txt"])
        assert.deepEqual(first.notValidated, [])
        d.before = await withoutStopTime()
        assert.deepEqual(d.before, ["E30-1", "Y10-3"])

        // Move Antioch's platform E30-1 (named by stop_without_stop_time) a little, and save.
        // The app may route to the map once more after the import settles: try again.
        await page.getByText("Click a route to view details").waitFor({ timeout: 60_000 })
        try {
          for (let attempt = 1; ; attempt++) {
            try {
              await nav(page, "/stations/parts/table?selectedStationId=ANTC")
              const row = page.locator("tbody tr", { hasText: "E30-1" }).first()
              await row.waitFor({ timeout: 20_000 })
              await row.click()
              break
            } catch (error) {
              if (attempt === 3) throw error
            }
          }
        } catch (error) {
          d.partsPage = {
            url: page.url(),
            text: (
              await page
                .locator("body")
                .innerText()
                .catch(() => "")
            ).slice(0, 1500),
          }
          await s.shot(page, "49-parts-failed")
          throw error
        }
        await page.getByRole("button", { name: "Edit", exact: true }).first().click()
        const dialog = page.getByRole("dialog")
        await dialog.waitFor()
        await dialog.getByPlaceholder("eg. 48.865").fill("37.995400")
        await dialog.getByPlaceholder("eg. 2.321").fill("-121.780373")
        await dialog.getByRole("button", { name: "Edit", exact: true }).click()
        await dialog.waitFor({ state: "detached", timeout: 120_000 })
        // The recheck has stored its result: the stored report changed.
        await page.waitForFunction(
          (before) => sessionStorage.getItem("gtfs_validation_status") !== before,
          firstRaw,
          { timeout: 120_000 },
        )
        const after = await storedFull(page)
        d.after = await withoutStopTime()
        d.notRechecked = after.notRechecked
        assert.deepEqual(d.after, ["E30-1", "Y10-3"], "the notices are still there")
        assert.deepEqual(after.notRechecked, { files: ["stop_times.txt"] })

        await validationPage(page)
        await page.getByRole("list", { name: "Notices by severity" }).waitFor({ timeout: 120_000 })
        d.note = await page.getByTestId("validation-not-rechecked").innerText()
        assert.equal(
          d.note,
          "This report may be out of date: notices that need stop_times.txt, which was validated at import but not imported, were not rechecked after your edits.",
        )
        d.marked = await page
          .locator("tr[data-code]")
          .evaluateAll((rows) =>
            rows
              .filter((row) => row.querySelector('[data-testid="code-not-rechecked"]'))
              .map((row) => row.getAttribute("data-code")),
          )
        assert.ok(d.marked.includes("stop_without_stop_time"), `marked: ${d.marked}`)
        assert.ok(!d.marked.includes("stops_too_close"), "stops_too_close was rechecked")
        d.markText = await page
          .locator('tr[data-code="stop_without_stop_time"] [data-testid="code-not-rechecked"]')
          .innerText()
        assert.equal(d.markText, "(may be out of date)")
        await s.shot(page, "49-validation-not-rechecked")
      } finally {
        await context.close()
      }
    },
  )
  await scenario(
    "50 bart-no-stops.zip follows the mode: Validate only opens its report, Import only validates nothing",
    async (s) => {
      const d = (s.entry.data = {})
      const NO_STOPS = feed("bart-no-stops.zip")
      const first = await openApp()
      try {
        const { page } = first
        await chooseMode(page, "Validate")
        await upload(page, NO_STOPS)
        const report = page.getByRole("dialog", { name: "Validation report" })
        await report.waitFor({ timeout: 300_000 })
        await page.waitForTimeout(1000)
        const full = await storedFull(page)
        d.validateOnly = {
          validationOnly: full.validationOnly ?? null,
          importError: full.importError ?? null,
          status: full.outcome.status,
          alerts: await report.getByRole("alert").allTextContents(),
          errorTitle: await page.getByText("File Validation Error", { exact: true }).count(),
          path: new URL(page.url()).pathname,
          rows: (await tableRows(report)).map((cells) => cells[1]),
        }
        await s.shot(page, "50-validate-only-report")
        assert.equal(full.validationOnly, true)
        assert.equal(full.importError, undefined)
        assert.equal(full.outcome.status, "complete")
        assert.ok(d.validateOnly.rows.includes("missing_required_file"), "the report says why")
        assert.equal(d.validateOnly.errorTitle, 0, "no File Validation Error")
        assert.ok(
          !d.validateOnly.alerts.some((text) => /could not be imported/.test(text)),
          "no import failure in the report",
        )
        assert.equal(d.validateOnly.path, "/")
      } finally {
        await first.context.close()
      }

      const second = await openApp()
      try {
        const { page } = second
        await chooseMode(page, "Import")
        await upload(page, NO_STOPS)
        await page.getByText("File Validation Error", { exact: true }).first().waitFor({
          timeout: 180_000,
        })
        await page.waitForTimeout(1500)
        d.importOnly = {
          stored: await page.evaluate(() => sessionStorage.getItem("gtfs_validation_status")),
          reports: await page.getByRole("dialog", { name: "Validation report" }).count(),
          viewReport: await page.getByRole("button", { name: "View validation report" }).count(),
          path: new URL(page.url()).pathname,
        }
        await s.shot(page, "50-import-only-failed")
        assert.equal(d.importOnly.stored, null, "no validation stored")
        assert.equal(d.importOnly.reports, 0)
        assert.equal(d.importOnly.viewReport, 0)
      } finally {
        await second.context.close()
      }
    },
  )

  await scenario(
    "52 without stop_times.txt a two-trip notice opens the first trip alone, with its note and the warning",
    async (s) => {
      // The compare view shows how two trips' stop times differ: with stop_times.txt left out it would
      // show nothing, so the link opens the first trip and says why. The stored report gets a
      // duplicate_trips notice (as scenario 40 does): a feed without stop times has none of its own.
      const { page, context } = await pairsSession("pairs-no-stop-times", { noStopTimes: true })
      await page.evaluate(() => {
        const value = JSON.parse(sessionStorage.getItem("gtfs_validation_status"))
        value.outcome.notices.push({
          code: "duplicate_trips",
          severity: "WARNING",
          filename: null,
          csvRowNumber: null,
          notice: JSON.stringify({
            csvRowNumberTripId1FirstStopTime: 2,
            csvRowNumberTripId2FirstStopTime: 3,
            tripId1: "T1",
            tripId2: "T2",
          }),
        })
        const row = value.outcome.summary.find((entry) => entry.code === "duplicate_trips")
        if (row) row.totalNotices += 1
        else
          value.outcome.summary.push({
            code: "duplicate_trips",
            severity: "WARNING",
            totalNotices: 1,
          })
        value.outcome.counts.warnings += 1
        sessionStorage.setItem("gtfs_validation_status", JSON.stringify(value))
      })
      await page.reload()
      await menuButton(page).waitFor({ timeout: 120_000 })
      await loadedNotices(page, "duplicate_trips")
      const { link, note } = await rowLink(page, "duplicate_trips", "Open trip T1")
      assert.equal(
        note,
        "Stop times not imported: trips cannot be compared, so only trip T1 is opened",
      )
      s.entry.data = { note }
      await s.shot(page, "52-row")
      await link.click()
      await page.waitForFunction(() => location.pathname !== "/validation")
      const url = new URL(page.url())
      assert.equal(url.pathname, "/trips/table")
      assert.equal(url.searchParams.get("selectedTripId"), "T1")
      assert.equal(url.searchParams.get("compareTripIds"), null)
      assert.equal(await page.locator("[data-compare-trip]").count(), 0)
      s.entry.data.landed = url.pathname + url.search
      s.entry.data.warning = await readLandingWarning(page)
      assert.equal(s.entry.data.warning.title, codeTitleOf("duplicate_trips"))
      await s.shot(page, "52-landed")
      await context.close()
    },
  )
  // --- agent/landing-slim scenarios ---
  // The compact upload / validate tab: the landing panel, the memory prompt, the progress card and
  // the error card. Sizes at 1280x900 (and 390x844 for the landing page).
  const rectOf = (page, selector) =>
    page.evaluate((selector) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return {
        top: Math.round(r.top),
        bottom: Math.round(r.bottom),
        width: Math.round(r.width),
        height: Math.round(r.height),
      }
    }, selector)
  // The import bar's button, Choose file while the URL field is empty (the drop zone before
  // agent/landing-url).
  const dropZone = (page) => page.getByRole("button", { name: "Choose file", exact: true })

  await scenario(
    "53 compact landing: wordmark title and tagline, one-line mode switch, Choose file (keys), a zip dropped on the page, the Examples menu, small icon buttons; 1280 and 390 px",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openHookedApp()
      // Playwright reports a file picker only some time after the first listener is added: one that a key
      // opens right then is missed. So listen from the start.
      page.on("filechooser", () => {})
      try {
        for (const [width, height] of [
          [1280, 900],
          [390, 844],
        ]) {
          await page.setViewportSize({ width, height })
          await page.waitForTimeout(300)
          const at = await page.evaluate(() => {
            const box = (el) => {
              const r = el.getBoundingClientRect()
              return {
                top: Math.round(r.top),
                bottom: Math.round(r.bottom),
                width: Math.round(r.width),
                height: Math.round(r.height),
              }
            }
            const h1 = document.querySelector("h1")
            const examples = document.querySelector('[data-testid="example-datasets"]')
            return {
              h1: box(h1),
              tagline: h1.nextElementSibling?.textContent ?? null,
              radios: [...document.querySelectorAll('[role="radio"]')].map((r) => ({
                text: r.textContent,
                height: Math.round(r.getBoundingClientRect().height),
              })),
              zone: box(document.querySelector('[data-testid="import-bar"]')),
              examples: box(examples),
              icons: ["GitHub", "Docs"]
                .map((name) => document.querySelector(`[aria-label="${name}"]`))
                .concat(document.querySelector('[title^="Switch to"]'))
                .map((el) => box(el).width),
              // The icon buttons' class h-8 (was h-10), measured on a probe: the root font is not 16 px.
              h8: (() => {
                const probe = document.createElement("div")
                probe.className = "h-8"
                document.body.append(probe)
                const px = Math.round(probe.getBoundingClientRect().height)
                probe.remove()
                return px
              })(),
              content:
                box(h1).top <= box(examples).bottom ? box(examples).bottom - box(h1).top : null,
              scrollX: document.documentElement.scrollWidth > window.innerWidth,
              scrollY: document.documentElement.scrollHeight > window.innerHeight,
            }
          })
          d[`at${width}`] = at
          assert.ok(at.h1.height <= 64, `${width}: the title is wordmark size (${at.h1.height}px)`)
          assert.equal(at.tagline, "View, edit and validate GTFS feeds in your browser.")
          assert.deepEqual(
            at.radios.map((r) => r.text),
            ["Import + validate", "Import", "Validate"],
          )
          for (const radio of at.radios)
            assert.ok(radio.height <= 32, `${width}: ${radio.text} on one line`)
          assert.ok(at.zone.width <= 480, `${width}: the panel is compact`)
          assert.ok(at.content <= 420, `${width}: title to examples ${at.content}px`)
          for (const w of at.icons)
            assert.ok(w <= at.h8, `${width}: icon button ${w}px (h-8 ${at.h8}px)`)
          assert.equal(at.scrollX, false, `${width}: no horizontal scroll`)
          assert.equal(at.scrollY, false, `${width}: the landing page fits without scrolling`)
          await s.shot(page, `53-landing-${width}`)
        }
        await page.setViewportSize({ width: 1280, height: 900 })

        // The examples: six items in the Examples menu.
        await page.getByRole("button", { name: "Examples", exact: true }).click()
        const examples = page.getByRole("menu", { name: "Examples" })
        await menuReady(page)
        d.examples = await examples.getByRole("menuitem").allTextContents()
        assert.deepEqual(d.examples, [
          "NYC Subway",
          "Chicago CTA",
          "Boston MBTA",
          "San Diego Metro",
          "Budapest Metro",
          "Paris Metro",
        ])
        await page.keyboard.press("Escape")
        await examples.waitFor({ state: "detached", timeout: 10_000 })
        // Closing returns focus to the Examples button, and Radix's focus scope does it once more in a
        // timer after the menu unmounts: a focus moved before that timer runs is taken back (the
        // flake: Tab or Enter then acted from the Examples button). Wait until focus is on the
        // button and has stayed there for 300 ms with no focus change.
        d.refocus = await page.evaluate(
          () =>
            new Promise((resolve) => {
              const started = performance.now()
              let changed = performance.now()
              let moves = 0
              const onFocus = () => {
                changed = performance.now()
                moves++
              }
              document.addEventListener("focusin", onFocus, true)
              const check = () => {
                const now = performance.now()
                const onButton = document.activeElement?.textContent?.trim() === "Examples"
                if ((onButton && now - changed >= 300) || now - started > 5000) {
                  document.removeEventListener("focusin", onFocus, true)
                  resolve({ onButton, moves, ms: Math.round(now - started) })
                } else setTimeout(check, 50)
              }
              setTimeout(check, 50)
            }),
        )
        assert.equal(
          d.refocus.onButton,
          true,
          `focus back on Examples: ${JSON.stringify(d.refocus)}`,
        )

        // Choose file by keyboard: Tab from the (empty) URL field, a focus ring, Enter opens the picker.
        await page.getByRole("textbox", { name: "Paste a GTFS zip URL", exact: true }).focus()
        await page.keyboard.press("Tab")
        d.focused = await page.evaluate(() => ({
          name: document.activeElement?.textContent?.trim(),
          ring: getComputedStyle(document.activeElement).boxShadow,
        }))
        assert.equal(d.focused.name, "Choose file")
        assert.notEqual(d.focused.ring, "none", "a focus ring")
        await s.shot(page, "53-dropzone-focus")
        // Still on Choose file when Enter is pressed (the screenshot takes time).
        assert.equal(
          await page.evaluate(() => document.activeElement?.textContent?.trim()),
          "Choose file",
        )
        const chooser = page.waitForEvent("filechooser", { timeout: 10_000 })
        await page.keyboard.press("Enter")
        d.chooserOpened = Boolean(await chooser)
        assert.ok(d.chooserOpened, "Enter opens the file picker")

        // A zip dropped on the import bar: the page's drop overlay while it is over it, then the
        // import starts with the mode chosen; Cancel brings the landing page back.
        const bytes = (await readFile(BART)).toString("base64")
        const dataTransfer = await page.evaluateHandle((b64) => {
          const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
          const transfer = new DataTransfer()
          transfer.items.add(new File([raw], "bart-ok.zip", { type: "application/zip" }))
          return transfer
        }, bytes)
        const zone = page.getByTestId("import-bar")
        await zone.dispatchEvent("dragenter", { dataTransfer })
        await zone.dispatchEvent("dragover", { dataTransfer })
        // The overlay is React state set by a window listener: it shows on the next render, which
        // isVisible() does not wait for (the flake: false under load). Nothing ends the drag here,
        // so it must show and stay.
        d.dragging = await page
          .getByTestId("drop-overlay")
          .waitFor({ state: "visible", timeout: 5_000 })
          .then(() => true)
          .catch(() => false)
        assert.equal(d.dragging, true)
        await page.waitForTimeout(300)
        assert.equal(await page.getByTestId("drop-overlay").isVisible(), true, "the overlay stays")
        await s.shot(page, "53-dropzone-dragging")
        await zone.dispatchEvent("drop", { dataTransfer })
        await page
          .getByText(/^Validating bart-ok\.zip: /)
          .first()
          .waitFor({ timeout: 120_000 })
        d.dropped = await page.getByTestId("import-mode-progress").textContent()
        assert.equal(d.dropped, "Mode: Import + validate")
        await page.getByRole("button", { name: "Cancel", exact: true }).click()
        await dropZone(page).waitFor({ timeout: 120_000 })
        assert.equal(await stored(page), null, "cancelled: nothing stored")
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "54 compact memory prompt: one-line reason, two chips, a row per file, details collapsed, at most 60% of 1280x900",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openHookedApp({ importLimit: BART_LIMIT })
      try {
        await upload(page, BART)
        await promptHeading(page).waitFor({ timeout: 300_000 })
        await page.waitForTimeout(500)
        const dialog = page.locator('[aria-labelledby="import-prompt-heading"]')
        d.box = await rectOf(page, '[aria-labelledby="import-prompt-heading"]')
        d.reason = await page.locator("#import-prompt-reason").textContent()
        d.chips = await promptChecks(page)
        d.rows = await dialog.locator("tbody tr").evaluateAll((rows) =>
          rows.map((row) => ({
            file: row.dataset.file,
            height: Math.round(row.getBoundingClientRect().height),
          })),
        )
        d.detailsOpen = await dialog
          .locator("details")
          .first()
          .evaluate((el) => el.open)
        d.scrolls = await dialog.evaluate((el) =>
          [...el.querySelectorAll("*")].some(
            (child) =>
              child.scrollHeight > child.clientHeight + 1 &&
              getComputedStyle(child).overflowY === "auto",
          ),
        )
        assert.ok(d.box.height <= 540, `the prompt is ${d.box.height}px tall (at most 60% of 900)`)
        assert.equal(d.scrolls, false, "nothing scrolls inside the prompt")
        assert.equal(d.reason.trim().split(/(?<=\.)\s/).length, 1, "a one-sentence reason")
        assert.match(d.chips.importCheck, FITS)
        assert.match(d.chips.validationCheck, ENOUGH)
        assert.equal(d.chips.label, "Import + validate")
        assert.ok(d.rows.length >= 7)
        for (const row of d.rows)
          assert.ok(row.height <= 40, `${row.file}: one line (${row.height}px)`)
        assert.equal(d.detailsOpen, false, "the details start collapsed")
        await s.shot(page, "54-prompt")

        // The details: what leaving a file out disables, what each file needs.
        await dialog.locator("details > summary").click()
        d.summary = await dialog.locator("details > summary").textContent()
        d.impacts = await page.getByTestId("import-prompt-impacts").innerText()
        assert.equal(d.summary, "Details · 1 feature disabled")
        assert.match(d.impacts, /stop_times\.txt left out: Trip stop sequences disabled/)
        await s.shot(page, "54-prompt-details")

        // 390 px: nothing wider than the screen.
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForTimeout(400)
        d.overflow390 = await noOverflow(page)
        assert.deepEqual(d.overflow390, { page: true, dialog: true, outside: 0 })
        await s.shot(page, "54-prompt-390")
        await page.getByRole("button", { name: "Cancel", exact: true }).click()
        await dropZone(page).waitFor({ timeout: 60_000 })
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "55 compact progress card and error card: one card each, Skip validation and Cancel, details collapsed, Try again",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openHookedApp()
      try {
        await upload(page, BART)
        await page
          .getByText(/^Validating bart-ok\.zip: /)
          .first()
          .waitFor({ timeout: 120_000 })
        d.progress = await rectOf(page, '[data-testid="import-progress"]')
        const card = page.getByTestId("import-progress")
        d.progressButtons = await card.getByRole("button").allTextContents()
        assert.ok(d.progress.height <= 140, `the progress card is ${d.progress.height}px tall`)
        // No wider than the landing column the import bar sits in (max-w-md, 448 px).
        assert.ok(d.progress.width <= 448, `the progress card is ${d.progress.width}px wide`)
        assert.deepEqual(d.progressButtons, ["Skip validation", "Cancel"])
        await s.shot(page, "55-progress")
        await card.getByRole("button", { name: "Cancel", exact: true }).click()
        await dropZone(page).waitFor({ timeout: 120_000 })

        await upload(page, feed("bart-no-stops.zip"))
        const report = page.getByRole("dialog", { name: "Validation report" })
        await report.waitFor({ timeout: 300_000 })
        await report.getByRole("button", { name: "Close" }).click()
        await report.waitFor({ state: "detached", timeout: 10_000 })
        const error = page.getByTestId("import-error")
        d.error = await rectOf(page, '[data-testid="import-error"]')
        d.errorText = (await error.innerText()).split("\n").filter(Boolean)
        d.errorButtons = await error.getByRole("button").allTextContents()
        d.errorDetailsOpen = await page
          .getByTestId("import-error-details")
          .evaluate((el) => el.open)
        assert.equal(d.errorText[0], "File Validation Error")
        assert.equal(d.errorText[1], "Nothing was imported. Choose another GTFS zip.")
        assert.equal(d.errorDetailsOpen, false)
        assert.deepEqual(d.errorButtons, ["Try again", "View validation report"])
        assert.ok(d.error.height <= 160, `the error card is ${d.error.height}px tall`)
        await s.shot(page, "55-error")
        await error.getByRole("button", { name: "Try again" }).click()
        await error.waitFor({ state: "detached", timeout: 30_000 })
        await dropZone(page).waitFor({ timeout: 60_000 })
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "56 memory prompt keyboard: focus moves in on open, Tab and Shift+Tab stay inside, Escape is Cancel, focus back on the drop zone",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openHookedApp({ importLimit: BART_LIMIT })
      const dialogSel = '[aria-labelledby="import-prompt-heading"]'
      // Where focus is: inside the prompt, and what it is.
      const focusInfo = () =>
        page.evaluate((sel) => {
          const dialog = document.querySelector(sel)
          const el = document.activeElement
          return {
            inside: Boolean(dialog && el && dialog.contains(el)),
            dialogItself: el === dialog,
            role: el?.getAttribute("role") ?? el?.tagName.toLowerCase() ?? null,
            name: el?.getAttribute("aria-label") ?? el?.textContent?.trim().slice(0, 40) ?? null,
            testId: el?.getAttribute("data-testid") ?? null,
          }
        }, dialogSel)
      // What a closed prompt left behind: the page, the stored validation, the mode, focus, the stops.
      const leftBehind = async () => ({
        path: new URL(page.url()).pathname,
        stored: await stored(page),
        mode: await modeChecked(page),
        focus: await page.evaluate(
          () => document.activeElement?.getAttribute("data-testid") ?? null,
        ),
        stops: await page.evaluate(async () => {
          const { default: DuckDB } = await import("/context/duckdbConfig.tsx")
          const { conn } = await DuckDB()
          try {
            const r = await conn.query("SELECT COUNT(*) AS n FROM StopsView")
            return Number(r.toArray()[0].n)
          } catch {
            return "no table"
          }
        }),
      })
      // Opens the prompt from the drop zone (focused, as after a keyboard upload).
      const openPrompt = async () => {
        await dropZone(page).focus()
        await upload(page, BART)
        await promptHeading(page).waitFor({ timeout: 300_000 })
        await page.waitForTimeout(500)
      }
      let validatingSeen = 0
      const watch = setInterval(async () => {
        validatingSeen += await page
          .getByText(/^Validating /)
          .count()
          .catch(() => 0)
      }, 250)
      try {
        await chooseMode(page, "Import + validate")
        await openPrompt()
        d.onOpen = await focusInfo()
        assert.equal(d.onOpen.inside, true, "focus moves into the prompt")
        assert.equal(d.onOpen.dialogItself, false)
        assert.ok(
          d.onOpen.role === "checkbox" || d.onOpen.testId === "import-prompt-start",
          `the first checkbox or the start button has focus: ${JSON.stringify(d.onOpen)}`,
        )
        // 40 Tab presses, then 40 Shift+Tab presses: focus never leaves, and it moves.
        for (const key of ["Tab", "Shift+Tab"]) {
          const seen = new Set()
          let outside = 0
          for (let i = 0; i < 40; i++) {
            await page.keyboard.press(key)
            const f = await focusInfo()
            if (!f.inside) outside++
            seen.add(`${f.role}|${f.name}|${f.testId}`)
          }
          d[key] = { outside, distinct: seen.size }
          assert.equal(outside, 0, `${key}: focus left the prompt ${outside} of 40 times`)
          assert.ok(seen.size >= 5, `${key}: focus moved through ${seen.size} controls`)
        }
        await s.shot(page, "56-prompt-focus")

        // Escape: the prompt closes as with Cancel.
        await page.keyboard.press("Escape")
        await page.locator(dialogSel).waitFor({ state: "detached", timeout: 30_000 })
        await dropZone(page).waitFor({ timeout: 60_000 })
        await page.waitForTimeout(1000)
        d.afterEscape = await leftBehind()
        assert.equal(d.afterEscape.path, "/")
        assert.equal(d.afterEscape.stored, null, "nothing validated")
        assert.ok(
          d.afterEscape.stops === 0 || d.afterEscape.stops === "no table",
          "nothing imported",
        )
        assert.deepEqual(d.afterEscape.mode, ["Import + validate"], "mode kept")
        assert.equal(d.afterEscape.focus, "upload-file", "focus back on Choose file")

        // Cancel leaves the same state.
        await openPrompt()
        await page.getByRole("button", { name: "Cancel", exact: true }).click()
        await page.locator(dialogSel).waitFor({ state: "detached", timeout: 30_000 })
        await dropZone(page).waitFor({ timeout: 60_000 })
        await page.waitForTimeout(1000)
        d.afterCancel = await leftBehind()
        assert.deepEqual(d.afterEscape, d.afterCancel, "Escape == Cancel")

        // The mode chosen on the landing page stays through Escape.
        await chooseMode(page, "Import")
        await openPrompt()
        await page.keyboard.press("Escape")
        await page.locator(dialogSel).waitFor({ state: "detached", timeout: 30_000 })
        await dropZone(page).waitFor({ timeout: 60_000 })
        await page.waitForTimeout(1000)
        d.afterEscapeImport = await leftBehind()
        assert.deepEqual(d.afterEscapeImport, { ...d.afterEscape, mode: ["Import"] })
        d.validatingSeen = validatingSeen
        assert.equal(validatingSeen, 0, "no validation ran")
      } finally {
        clearInterval(watch)
        await context.close()
      }
    },
  )
  // --- agent/link-status scenarios ---
  // A view reached with a notice in its URL (noticeCode and noticeSubject, as the Open links carried
  // them) has its selection status list the notice, closed on arrival with the notice first: the services tab, the pathways
  // flow (pathway panel, node panel, the station when the flow cannot draw the pathway), a trip with
  // its shape, a platform with its boarding area, a two-trip compare, a subject with over ten notices.

  // The selection statuses on screen: open or not, their text and the notices they list, in order.
  const shownStatuses = (page) =>
    page.locator("[data-validation-status]:visible").evaluateAll((els) =>
      els.map((el) => ({
        expanded: el.querySelector("button[aria-expanded]")?.getAttribute("aria-expanded") ?? null,
        focus: el.getAttribute("data-notice-focus"),
        text: el.innerText.replace(/\s+/g, " ").trim(),
        // Each listed notice as "<subject> <code>" (the warning card, open or closed).
        items: [...el.querySelectorAll("li[data-notice-item]")].map(
          (li) =>
            `${li.getAttribute("data-notice-subject")} ${li.getAttribute("data-notice-item")}`,
        ),
      })),
    )

  // Waits until a status lists `code` for `subject` ("kind:id"); returns that status, with
  // `arrived`: the landing status's (data-notice-focus) aria-expanded when first seen, "false"
  // when it was closed on arrival. It opens the landing status to read its notices.
  const statusListing = async (page, code, subject, timeout = 60_000) => {
    const item = `${subject} ${code}`
    let statuses = []
    let opened = false
    let arrived = null
    for (let waited = 0; waited <= timeout; waited += 500) {
      statuses = await shownStatuses(page)
      arrived ??= statuses.find((status) => status.focus !== null)?.expanded ?? null
      const found = statuses.find((status) => status.items.includes(item))
      if (found) return { ...found, arrived }
      const landing = page.locator("[data-validation-status][data-notice-focus]:visible").first()
      if (!opened && (await landing.count())) {
        const toggle = landing.locator("button[aria-expanded]").first()
        // The landing may have rendered after this poll's shownStatuses: read it before the click.
        const expanded = await toggle.getAttribute("aria-expanded")
        arrived ??= expanded
        if (expanded === "false") await toggle.click()
        opened = true
      }
      await page.waitForTimeout(500)
    }
    assert.fail(`no status lists ${item} on arrival: ${JSON.stringify(statuses).slice(0, 600)}`)
  }

  // The four looks of a landing: 1280 and 390 px, light and dark.
  const statusShots = async (s, page, name) => {
    for (const dark of [false, true]) {
      await setTheme(page, dark)
      for (const [width, height] of [
        [1280, 900],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(400)
        const status = page.locator("[data-validation-status][data-notice-focus]:visible").first()
        await status.scrollIntoViewIfNeeded().catch(() => {})
        await s.shot(page, `${name}-${width}-${dark ? "dark" : "light"}`, undefined, true)
      }
    }
    await setTheme(page, false)
    await page.setViewportSize({ width: 1280, height: 900 })
  }

  await scenario(
    "57 a service notice lands on the services tab with the service's status closed, listing it",
    async (s) => {
      const { page, context } = await linksSession()
      const d = (s.entry.data = {})
      const code = "service_has_no_active_day_of_the_week"
      const { href, url } = await arriveFrom(
        page,
        code,
        "service:SV_NODAY",
        "/routes/service?selectedRouteId=R2&selectedServiceId=SV_NODAY",
      )
      d.href = href
      d.landed = url.pathname + url.search
      assert.equal(url.pathname, "/routes/service")
      assert.equal(url.searchParams.get("selectedServiceId"), "SV_NODAY")
      assert.equal(url.searchParams.get("noticeCode"), code)
      assert.equal(url.searchParams.get("noticeSubject"), "service:SV_NODAY")
      await landed(page, /SERVICE SV_NODAY/)
      d.status = await statusListing(page, code, "service:SV_NODAY")
      assert.equal(d.status.arrived, "false", "closed on arrival")
      assert.equal(d.status.expanded, "true", "open once opened")
      assert.equal(d.status.focus, code)
      assert.match(d.status.text, /^Validation: /)
      assert.equal(d.status.items[0], `service:SV_NODAY ${code}`)
      await statusShots(s, page, "57-service")
      // Closed by the user, it stays closed; another service's status is closed on arrival.
      await page
        .locator("[data-validation-status]:visible button[aria-expanded=true]")
        .first()
        .click()
      d.closed = (await shownStatuses(page))[0]
      assert.equal(d.closed.expanded, "false")
      await nav(page, "/routes/service?selectedRouteId=R1&selectedServiceId=SV1")
      await page.waitForTimeout(3000)
      d.plain = await shownStatuses(page)
      assert.ok(
        d.plain.every((status) => status.expanded !== "true"),
        "a status not linked to is not opened",
      )
      await context.close()
    },
  )

  await scenario(
    "58 pathways flow: a pathway's and a node's status in their panel; a pathway the flow cannot draw is listed by the station's",
    async (s) => {
      const { page, context } = await linksSession()
      const d = (s.entry.data = {})
      for (const [key, code, path, ready, subject] of [
        [
          "pathway",
          "pathway_loop",
          "/stations/pathways/flow/column?selectedStationId=ST1&selectedPathwayId=PW_LOOP",
          /Pathway ID:? ?PW_LOOP\b/,
          "pathway:PW_LOOP",
        ],
        [
          "node",
          "pathway_dangling_generic_node",
          "/stations/pathways/flow/column?selectedStationId=ST1&selectedNodeId=G2",
          /Node Information .*Stop ID:? ?G2\b/,
          "stop:G2",
        ],
        [
          "station",
          "pathway_to_wrong_location_type",
          "/stations/pathways/flow/column?selectedStationId=ST1",
          /Central Station/,
          "pathway:PW_WRONG",
        ],
      ]) {
        const { url } = await arriveFrom(page, code, subject, path)
        assert.equal(url.pathname, "/stations/pathways/flow/column")
        assert.equal(url.searchParams.get("noticeCode"), code)
        assert.equal(url.searchParams.get("noticeSubject"), subject)
        await landed(page, ready)
        const status = await statusListing(page, code, subject)
        d[key] = { landed: url.pathname + url.search, status }
        assert.equal(status.arrived, "false", `${key}: closed on arrival`)
        assert.equal(status.expanded, "true", `${key}: open once opened`)
        assert.equal(status.items[0], `${subject} ${code}`, `${key}: the notice first`)
        await statusShots(s, page, `58-${key}`)
      }
      // The station's status names each part it lists.
      assert.match(d.station.status.text, /Pathway PW_WRONG/)
      await context.close()
    },
  )

  await scenario(
    "59 a shape notice is listed by its trip's status under the shape; a boarding area's by its platform's",
    async (s) => {
      const { page, context } = await linksSession()
      const d = (s.entry.data = {})
      {
        const { url } = await arriveFrom(
          page,
          "single_shape_point",
          "shape:SH_ONE",
          "/trips/table?selectedTripId=T_zz_shape",
        )
        assert.equal(url.searchParams.get("selectedTripId"), "T_zz_shape")
        await landed(page, /T_zz_shape .*Timetable/)
        d.shape = await statusListing(page, "single_shape_point", "shape:SH_ONE")
        assert.equal(d.shape.expanded, "true")
        assert.match(d.shape.text, /Shape SH_ONE/)
        await statusShots(s, page, "59-shape")
      }
      {
        const { url } = await arriveFrom(
          page,
          "pathway_unreachable_location",
          "stop:B1",
          "/stations/parts/map?selectedStationId=ST1&selectedNodeId=P2",
        )
        assert.equal(url.pathname, "/stations/parts/map")
        assert.equal(url.searchParams.get("selectedNodeId"), "P2")
        await landed(page, /Stop Id:? ?P2\b/)
        d.boardingArea = await statusListing(page, "pathway_unreachable_location", "stop:B1")
        assert.equal(d.boardingArea.expanded, "true")
        assert.match(d.boardingArea.text, /Boarding 1 \(B1\)/)
        await statusShots(s, page, "59-boarding-area")
      }
      // Without a link, a trip whose shape has no notice lists its own as before (no names).
      await nav(page, "/trips/table?selectedTripId=T_zz_headsign")
      await landed(page, /T_zz_headsign .*Timetable/)
      await page.waitForTimeout(2000)
      d.plainTrip = await shownStatuses(page)
      assert.ok(d.plainTrip.length >= 1)
      assert.doesNotMatch(d.plainTrip[0].text, /Trip T_zz_headsign|Shape /)
      await context.close()
    },
  )

  await scenario("60 a two-trip notice is listed by the selected trip's status", async (s) => {
    const { page, context } = await pairsSession("pairs", {})
    const d = (s.entry.data = {})
    for (const [code, path, trip] of [
      [BLOCK, "/trips/table?selectedTripId=T1&compareTripIds=T2&view=timeline", "T1"],
      ["duplicate_trips", "/trips/table?selectedTripId=T10&compareTripIds=T11", "T10"],
    ]) {
      const { url } = await arriveFrom(page, code, `trip:${trip}`, path)
      assert.equal(url.searchParams.get("noticeSubject"), `trip:${trip}`)
      const status = await statusListing(page, code, `trip:${trip}`)
      d[code] = { landed: url.pathname + url.search, status }
      assert.equal(status.expanded, "true")
      await statusShots(s, page, `60-${code}`)
    }
    await context.close()
  })

  await scenario(
    "61 over ten notices on one subject: the linked notice is listed first, the rest behind 'and N more'",
    async (s) => {
      const { page, context } = await linksSession()
      const d = (s.entry.data = {})
      // Twelve more notices about U1, ahead of its pathway_unreachable_location in the report.
      await page.evaluate(() => {
        const value = JSON.parse(sessionStorage.getItem("gtfs_validation_status"))
        const extra = Array.from({ length: 12 }, (_, i) => ({
          code: "same_name_and_description_for_stop",
          severity: "WARNING",
          filename: "stops.txt",
          csvRowNumber: 100 + i,
          notice: JSON.stringify({
            csvRowNumber: 100 + i,
            stopId: "U1",
            stopName: "Platform unreachable",
            stopDesc: "Platform unreachable",
            fieldName: "stop_desc",
          }),
        }))
        value.outcome.notices.unshift(...extra)
        const row = value.outcome.summary.find(
          (entry) => entry.code === "same_name_and_description_for_stop",
        )
        row.totalNotices += extra.length
        value.outcome.counts.warnings += extra.length
        sessionStorage.setItem("gtfs_validation_status", JSON.stringify(value))
      })
      await page.reload()
      await menuButton(page).waitFor({ timeout: 120_000 })
      // Without a link the status lists ten notices of U1, the linked one not among them.
      await nav(page, "/stations/pathways/flow/column?selectedStationId=ST1&selectedNodeId=U1")
      await landed(page, /Node Information .*Stop ID:? ?U1\b/)
      const plain = statusLine(page)
      await plain.waitFor({ timeout: 60_000 })
      await page.waitForTimeout(1500)
      d.plainBefore = (await shownStatuses(page))[0]
      assert.equal(d.plainBefore.expanded, "false", "closed without a link")
      await plain.getByRole("button").first().click()
      d.plain = (await shownStatuses(page))[0]
      assert.equal(d.plain.items.length, 10)
      assert.ok(!d.plain.items.includes("stop:U1 pathway_unreachable_location"))
      assert.match(d.plain.text, /and \d+ more/)
      // Arriving with the notice in the URL (it was its Open link): listed first.
      const { url } = await arriveFrom(
        page,
        "pathway_unreachable_location",
        "stop:U1",
        "/stations/pathways/flow/column?selectedStationId=ST1&selectedNodeId=U1",
      )
      d.landed = url.pathname + url.search
      await landed(page, /Node Information .*Stop ID:? ?U1\b/)
      d.linked = await statusListing(page, "pathway_unreachable_location", "stop:U1")
      assert.equal(d.linked.expanded, "true")
      assert.equal(d.linked.items.length, 10)
      assert.equal(d.linked.items[0], "stop:U1 pathway_unreachable_location")
      assert.match(d.linked.text, /and \d+ more/)
      await statusShots(s, page, "61-over-ten")
      await context.close()
    },
  )
  // --- agent/landing-url scenarios ---
  // The import bar: one row with the URL field (Load submits it) and Choose file; under it the mode
  // and the Examples menu; a zip dropped anywhere on the landing page; the storage note. A second
  // server, on another port (another origin), serves the fixtures: /cors/* with
  // Access-Control-Allow-Origin, /plain/* without it, so the browser's CORS check blocks those.
  const URL_FIELD = "Paste a GTFS zip URL"
  const URL_MESSAGES = {
    empty: "Paste a URL first.",
    scheme: "Use an http:// or https:// link.",
    cors: "This server does not allow downloads from other sites (CORS). Download the zip, then use Choose file.",
    network: "Could not reach the server. Check the link and your connection.",
    notZip: "The link did not return a zip file. Use a direct link to the GTFS zip.",
    notFound: "The server answered HTTP 404 (Not Found). Check the link.",
  }
  const EXAMPLE_LABELS = [
    "NYC Subway",
    "Chicago CTA",
    "Boston MBTA",
    "San Diego Metro",
    "Budapest Metro",
    "Paris Metro",
  ]
  const CTA_URL =
    "https://storage.googleapis.com/storage/v1/b/mdb-latest/o/us-illinois-chicago-transit-authority-cta-gtfs-389.zip?alt=media"
  // The landing page at af7a5e5 (the mode switch, the drop zone and the example list) with the
  // storage note, measured by redesign2/U2/scripts/landing-states.mjs at 390x844 (and 1280x900):
  // 367 px from the tagline's bottom to the importer's bottom (redesign2/U2/runs/before-1/result.json,
  // "before-storage-light-390"). The import bar must not be taller there.
  const BEFORE_BLOCK_390 = 367
  const bartBytes = await readFile(BART)
  const fixtureRequests = []
  const fixture = httpServer((req, res) => {
    fixtureRequests.push(`${req.method} ${req.url}`)
    const [, policy, name] = /^\/(cors|plain)\/([^?]+)/.exec(req.url) ?? []
    if (policy === "cors") res.setHeader("Access-Control-Allow-Origin", "*")
    const body =
      name === "bart-ok.zip"
        ? bartBytes
        : name === "page.zip"
          ? Buffer.from("<!doctype html><title>Feeds</title><p>Download the feed below.</p>")
          : null
    if (!body) {
      res.writeHead(404, { "Content-Type": "text/plain" })
      res.end(req.method === "HEAD" ? undefined : "Not found")
      return
    }
    res.writeHead(200, {
      "Content-Type": body === bartBytes ? "application/zip" : "text/html",
      "Content-Length": body.length,
    })
    res.end(req.method === "HEAD" ? undefined : body)
  })
  await new Promise((r) => fixture.listen(0, "127.0.0.1", r))
  fixture.unref()
  const fixtureUrl = (path) => `http://127.0.0.1:${fixture.address().port}${path}`

  // The app with the test hooks of openHookedApp, a theme, and OPFS blocked until the page sets
  // window.__opfsBlocked = false (the app then runs in memory: the storage note).
  const openBarApp = async ({ importLimit, theme, noOpfs, viewport, search = "" } = {}) => {
    const context = await browser.newContext({
      viewport: viewport ?? { width: 1280, height: 900 },
      acceptDownloads: true,
    })
    await context.addInitScript(
      ({ importLimit, theme, noOpfs }) => {
        if (importLimit) window.__GTFS_VIZ_TEST_IMPORT_LIMIT_BYTES__ = importLimit
        if (theme) localStorage.setItem("gtfs-viz-theme", theme)
        if (noOpfs) {
          window.__opfsBlocked = true
          const original = StorageManager.prototype.getDirectory
          StorageManager.prototype.getDirectory = function () {
            if (window.__opfsBlocked)
              return Promise.reject(new DOMException("blocked by the test", "SecurityError"))
            return original.call(this)
          }
        }
      },
      { importLimit, theme, noOpfs },
    )
    const page = await context.newPage()
    current = page
    page.on("pageerror", (error) => result.errors.push(String(error)))
    page.on("console", (message) => {
      if (message.type() === "error") result.console.push(message.text().slice(0, 500))
    })
    await page.clock.setFixedTime(DAY)
    const seen = requests.length
    await page.goto(`${app}${search}`)
    await page
      .getByRole("button", { name: "Choose file", exact: true })
      .waitFor({ timeout: 180_000 })
    for (let waited = 0; !requests.slice(seen).some((url) => url.includes("gtfs.duckdb")); ) {
      if ((waited += 250) > 180_000) throw new Error("the app never loaded the gtfs extension")
      await page.waitForTimeout(250)
    }
    await page.waitForTimeout(1500)
    return { context, page }
  }
  const urlField = (page) => page.getByRole("textbox", { name: URL_FIELD, exact: true })
  const fileButton = (page) => page.getByRole("button", { name: "Choose file", exact: true })
  // The same button once the field holds text (agent/import-one).
  const loadButton = (page) => page.getByRole("button", { name: "Load URL", exact: true })
  const urlError = (page) => page.getByTestId("url-error")
  const examplesButton = (page) => page.getByRole("button", { name: "Examples", exact: true })
  const examplesMenu = (page) => page.getByRole("menu", { name: "Examples" })
  const focusedText = (page) =>
    page.evaluate(() => document.activeElement?.textContent?.trim() ?? null)
  // Types `value` (which clears an earlier error) and submits it with Enter.
  const submitUrl = async (page, value) => {
    await urlField(page).fill(value)
    assert.equal(await urlError(page).count(), 0, "typing clears the error")
    await urlField(page).press("Enter")
  }
  // A URL that must fail inline: the error under the field, nothing imported or stored.
  const failsInline = async (page, value, message) => {
    const before = fixtureRequests.length
    await submitUrl(page, value)
    await urlError(page).waitFor({ timeout: 60_000 })
    const out = {
      text: await urlError(page).textContent(),
      role: await urlError(page).getAttribute("role"),
      invalid: await urlField(page).getAttribute("aria-invalid"),
      describedBy: await urlField(page).getAttribute("aria-describedby"),
      errorId: await urlError(page).getAttribute("id"),
      value: await urlField(page).inputValue(),
      path: new URL(page.url()).pathname,
      stored: await stored(page),
      requests: fixtureRequests.slice(before),
    }
    assert.equal(out.text, message)
    assert.equal(out.role, "alert")
    assert.equal(out.invalid, "true")
    assert.ok(out.describedBy?.split(" ").includes(out.errorId), "the field names its error")
    assert.equal(out.value, value, "the URL stays in the field")
    assert.equal(out.path, "/")
    assert.equal(out.stored, null, "nothing validated or imported")
    return out
  }
  const stopsCount = (page) =>
    page.evaluate(async () => {
      const { default: DuckDB } = await import("/context/duckdbConfig.tsx")
      const { conn } = await DuckDB()
      try {
        const r = await conn.query("SELECT COUNT(*) AS n FROM StopsView")
        return Number(r.toArray()[0].n)
      } catch {
        return "no table"
      }
    })
  // A zip in a DataTransfer, for dispatched drag events.
  const bartTransfer = (page) =>
    page.evaluateHandle((b64) => {
      const raw = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const transfer = new DataTransfer()
      transfer.items.add(new File([raw], "bart-ok.zip", { type: "application/zip" }))
      return transfer
    }, bartBytes.toString("base64"))

  await scenario(
    "62 URL import with CORS: lands like a chosen file in each mode (Import + validate, Import, Validate), the memory prompt too; nothing fetched before the submit or from the query string",
    async (s) => {
      const d = (s.entry.data = {})
      const url = fixtureUrl("/cors/bart-ok.zip")
      // The page's query string is never read, and nothing is fetched before a submit.
      {
        const before = fixtureRequests.length
        const { context, page } = await openBarApp({ search: `?url=${encodeURIComponent(url)}` })
        try {
          await page.waitForTimeout(1500)
          d.queryString = {
            field: await urlField(page).inputValue(),
            requests: fixtureRequests.slice(before),
            progress: await page.getByTestId("import-progress").count(),
          }
          assert.deepEqual(d.queryString, { field: "", requests: [], progress: 0 })
        } finally {
          await context.close()
        }
      }
      for (const mode of ["Import + validate", "Import", "Validate"]) {
        const m = (d[mode] = {})
        const before = fixtureRequests.length
        const { context, page } = await openBarApp()
        try {
          await chooseMode(page, mode)
          assert.deepEqual(fixtureRequests.slice(before), [], "nothing fetched before the submit")
          await startSampler(page)
          await submitUrl(page, url)
          await page.getByTestId("import-mode-progress").waitFor({ timeout: 60_000 })
          m.progressMode = await page.getByTestId("import-mode-progress").textContent()
          assert.equal(m.progressMode, `Mode: ${mode}`)
          if (mode === "Validate") {
            const report = page.getByRole("dialog", { name: "Validation report" })
            await report.waitFor({ timeout: 600_000 })
            await page.waitForTimeout(500)
          } else {
            await waitForApp(page)
          }
          const run = await endSampler(page)
          m.phases = run.phases.slice(0, 12)
          m.monotonic = run.monotonic
          m.requests = fixtureRequests.slice(before)
          assert.deepEqual(m.requests, ["GET /cors/bart-ok.zip"], "one download, on the submit")
          assert.ok(
            run.phases.some((text) => (text ?? "").startsWith("Downloading bart-ok.zip")),
            "download progress",
          )
          assert.ok(run.monotonic, "the bar never goes backwards")
          const full = await storedFull(page)
          m.stored = full && {
            label: full.label,
            skipped: full.skipped ?? false,
            validationOnly: full.validationOnly ?? false,
            status: full.outcome.status,
            counts: full.outcome.counts ?? null,
          }
          m.path = new URL(page.url()).pathname
          // What a chosen bart-ok.zip gives in the same mode (scenarios 1, 34, 33).
          if (mode === "Import + validate") {
            assert.notEqual(m.path, "/", "the app opened")
            assert.equal(m.stored.label, "bart-ok.zip")
            assert.equal(m.stored.skipped, false)
            assert.deepEqual(m.stored.counts, { errors: 0, warnings: 146, infos: 45 })
          } else if (mode === "Import") {
            assert.notEqual(m.path, "/", "the app opened")
            assert.equal(m.stored.label, "bart-ok.zip")
            assert.equal(m.stored.skipped, true, "Import: no validation")
            assert.ok(
              !run.phases.some((text) => (text ?? "").startsWith("Validating ")),
              "no validation ran",
            )
          } else {
            assert.equal(m.path, "/", "Validate: nothing imported, the landing page stays")
            assert.equal(m.stored.validationOnly, true)
            assert.equal(m.stored.status, "complete")
            assert.deepEqual(m.stored.counts, { errors: 0, warnings: 146, infos: 45 })
            m.stops = await stopsCount(page)
            assert.ok(m.stops === 0 || m.stops === "no table", `stops: ${m.stops}`)
            await s.shot(page, "62-validate-report")
          }
        } finally {
          await context.close()
        }
      }
      // Over the (lowered) import limit: the URL's zip gets the memory prompt, as a chosen one does.
      const { context, page } = await openBarApp({ importLimit: BART_LIMIT })
      try {
        await submitUrl(page, url)
        await promptHeading(page).waitFor({ timeout: 300_000 })
        d.prompt = await promptChecks(page)
        assert.equal(d.prompt.label, "Import + validate")
        assert.equal(await stored(page), null, "nothing validated before the answer")
        await s.shot(page, "62-url-prompt")
        await page.getByRole("button", { name: "Cancel", exact: true }).click()
        await loadButton(page).waitFor({ timeout: 60_000 })
        assert.equal(await stored(page), null)
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "63 URL without CORS: an inline error that says the server blocks downloads from other sites and suggests Choose file; nothing imported",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openBarApp()
      try {
        d.cors = await failsInline(page, fixtureUrl("/plain/bart-ok.zip"), URL_MESSAGES.cors)
        // The download, then the probe that tells CORS from a network error.
        assert.deepEqual(d.cors.requests, ["GET /plain/bart-ok.zip", "HEAD /plain/bart-ok.zip"])
        d.stops = await stopsCount(page)
        assert.ok(d.stops === 0 || d.stops === "no table", `stops: ${d.stops}`)
        d.focusAfter = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"))
        await s.shot(page, "63-cors-error")
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "64 URL errors inline: 404, not a zip, network error, other scheme (no request); an empty field submits nothing",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openBarApp()
      try {
        d.notFound = await failsInline(page, fixtureUrl("/cors/missing.zip"), URL_MESSAGES.notFound)
        assert.deepEqual(d.notFound.requests, ["GET /cors/missing.zip"])
        await s.shot(page, "64-404")
        d.notZip = await failsInline(page, fixtureUrl("/cors/page.zip"), URL_MESSAGES.notZip)
        assert.deepEqual(d.notZip.requests, ["GET /cors/page.zip"])
        // A port nothing listens on (bound, then closed): the connection is refused.
        const closed = httpServer()
        await new Promise((r) => closed.listen(0, "127.0.0.1", r))
        const closedPort = closed.address().port
        await new Promise((r) => closed.close(r))
        d.network = await failsInline(
          page,
          `http://127.0.0.1:${closedPort}/feed.zip`,
          URL_MESSAGES.network,
        )
        d.scheme = await failsInline(page, "ftp://example.com/feed.zip", URL_MESSAGES.scheme)
        assert.deepEqual(d.scheme.requests, [])
        // Empty: there is no Load URL to press (the button is Choose file) and Enter submits nothing;
        // emptying the field took the last error away.
        await urlField(page).fill("")
        const beforeEmpty = fixtureRequests.length
        await urlField(page).press("Enter")
        await page.waitForTimeout(500)
        d.empty = {
          loadButtons: await loadButton(page).count(),
          errors: await urlError(page).count(),
          requests: fixtureRequests.slice(beforeEmpty),
        }
        assert.deepEqual(d.empty, { loadButtons: 0, errors: 0, requests: [] })
        await s.shot(page, "64-empty")
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "65 Examples menu by keyboard: Enter opens it on the first example, the arrows move, Escape closes to the button, Enter loads the example",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openBarApp()
      // The example's public URL answered here with bart-ok.zip (no internet in the suite).
      const routed = []
      await page.route(CTA_URL, (route) => {
        routed.push(route.request().url())
        return route.fulfill({
          status: 200,
          headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "application/zip" },
          body: bartBytes,
        })
      })
      try {
        const button = examplesButton(page)
        d.closed = {
          expanded: await button.getAttribute("aria-expanded"),
          haspopup: await button.getAttribute("aria-haspopup"),
        }
        assert.deepEqual(d.closed, { expanded: "false", haspopup: "menu" })
        await button.focus()
        await page.keyboard.press("Enter")
        await examplesMenu(page).waitFor({ timeout: 10_000 })
        await menuReady(page)
        d.items = await examplesMenu(page).getByRole("menuitem").allTextContents()
        assert.deepEqual(d.items, EXAMPLE_LABELS)
        assert.equal(await button.getAttribute("aria-expanded"), "true")
        d.first = await focusedText(page)
        assert.equal(d.first, "NYC Subway", "focus on the first example")
        await page.keyboard.press("ArrowDown")
        d.second = await focusedText(page)
        assert.equal(d.second, "Chicago CTA")
        await page.keyboard.press("ArrowUp")
        await page.keyboard.press("ArrowUp")
        d.wrapped = await focusedText(page)
        assert.equal(d.wrapped, "Paris Metro", "ArrowUp from the first goes to the last")
        await s.shot(page, "65-examples-open")
        await page.keyboard.press("Escape")
        await examplesMenu(page).waitFor({ state: "detached", timeout: 10_000 })
        d.afterEscape = await focusedText(page)
        assert.equal(d.afterEscape, "Examples", "Escape: focus back on the button")
        assert.deepEqual(routed, [], "nothing downloaded yet")

        // Open, ArrowDown to Chicago CTA, Enter: its download starts, with the mode.
        await page.keyboard.press("Enter")
        await examplesMenu(page).waitFor({ timeout: 10_000 })
        await menuReady(page)
        await page.keyboard.press("ArrowDown")
        await page.keyboard.press("Enter")
        await page
          .getByText(/^Validating /)
          .first()
          .waitFor({ timeout: 120_000 })
        d.routed = routed
        assert.deepEqual(routed, [CTA_URL])
        d.mode = await page.getByTestId("import-mode-progress").textContent()
        assert.equal(d.mode, "Mode: Import + validate")
        await page.getByRole("button", { name: "Cancel", exact: true }).click()
        await fileButton(page).waitFor({ timeout: 120_000 })
        assert.equal(await stored(page), null, "cancelled: nothing stored")
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "66 drop anywhere on the landing page: the overlay while dragging, a drop on the title imports the zip; leaving the window hides the overlay",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openBarApp()
      try {
        const overlay = page.getByTestId("drop-overlay")
        assert.equal(await overlay.count(), 0, "no overlay before a drag")
        // Dragged over the page, then out of the window: the overlay comes and goes.
        const transfer = await bartTransfer(page)
        await page.locator("h1").dispatchEvent("dragenter", { dataTransfer: transfer })
        await overlay.waitFor({ timeout: 5_000 })
        await page.evaluate(() =>
          document.documentElement.dispatchEvent(
            new DragEvent("dragleave", { bubbles: true, relatedTarget: null }),
          ),
        )
        await overlay.waitFor({ state: "detached", timeout: 5_000 })
        // Dragged over the title (far from the bar), dropped there.
        await chooseMode(page, "Import")
        const again = await bartTransfer(page)
        await page.locator("h1").dispatchEvent("dragenter", { dataTransfer: again })
        await page.locator("h1").dispatchEvent("dragover", { dataTransfer: again })
        await overlay.waitFor({ timeout: 5_000 })
        d.overlay = {
          text: (await overlay.innerText()).split("\n").filter(Boolean),
          box: await overlay.boundingBox(),
        }
        assert.ok(d.overlay.text.includes("Drop the GTFS zip"), JSON.stringify(d.overlay.text))
        assert.ok(d.overlay.text.includes("Mode: Import"), "the overlay names the mode")
        assert.ok(d.overlay.box.width >= 1200 && d.overlay.box.height >= 800, "covers the page")
        await s.shot(page, "66-dragging")
        await page.locator("h1").dispatchEvent("drop", { dataTransfer: again })
        await page.getByTestId("import-mode-progress").waitFor({ timeout: 60_000 })
        d.mode = await page.getByTestId("import-mode-progress").textContent()
        assert.equal(d.mode, "Mode: Import")
        assert.equal(await overlay.count(), 0, "the overlay goes on the drop")
        await waitForApp(page)
        const full = await storedFull(page)
        d.stored = { label: full.label, skipped: full.skipped ?? false }
        assert.deepEqual(d.stored, { label: "bart-ok.zip", skipped: true })
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "67 storage note: one line with Retry storage when the app runs in memory; Retry storage opens storage again and the note goes",
    async (s) => {
      const d = (s.entry.data = {})
      const { context, page } = await openBarApp({ noOpfs: true })
      try {
        const note = page.getByTestId("storage-note")
        await note.waitFor({ timeout: 60_000 })
        d.note = {
          text: (await note.innerText()).replace(/\s+/g, " ").trim(),
          role: await note.getAttribute("role"),
          box: await note.boundingBox(),
          lineHeight: await note.evaluate((el) => parseFloat(getComputedStyle(el).lineHeight)),
          button: await note.getByRole("button", { name: "Retry storage", exact: true }).count(),
        }
        assert.equal(d.note.text, "Storage unavailable: large feeds may fail. Retry storage")
        assert.equal(d.note.role, "alert")
        assert.equal(d.note.button, 1)
        assert.ok(d.note.box.height <= d.note.lineHeight * 1.6, `one line: ${d.note.box.height}px`)
        await s.shot(page, "67-storage-note")
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForTimeout(300)
        await s.shot(page, "67-storage-note-390")
        await page.setViewportSize({ width: 1280, height: 900 })
        // Storage is free again: Retry storage reopens the database with it.
        await page.evaluate(() => {
          window.__opfsBlocked = false
        })
        await note.getByRole("button", { name: "Retry storage", exact: true }).click()
        await note.waitFor({ state: "detached", timeout: 60_000 })
        d.retried = true
        await fileButton(page).waitFor({ timeout: 60_000 })
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "68 import bar layout: at most 140 px under the tagline at 1280 (storage note included), not taller than before at 390; one row for the URL field and its button; focus rings; hover keeps colours; contrast in light and dark",
    async (s) => {
      const d = (s.entry.data = {})
      for (const theme of ["light", "dark"]) {
        const t = (d[theme] = {})
        const { context, page } = await openBarApp({ noOpfs: true, theme })
        try {
          await page.getByTestId("storage-note").waitFor({ timeout: 60_000 })
          for (const [width, height] of [
            [1280, 900],
            [390, 844],
          ]) {
            await page.setViewportSize({ width, height })
            await page.waitForTimeout(300)
            const at = await page.evaluate(() => {
              const box = (el) => {
                const r = el.getBoundingClientRect()
                return {
                  top: Math.round(r.top),
                  bottom: Math.round(r.bottom),
                  left: Math.round(r.left),
                  right: Math.round(r.right),
                  height: Math.round(r.height),
                }
              }
              const tagline = document.querySelector("h1").nextElementSibling
              const bar = document.querySelector('[data-testid="import-bar"]')
              const block = tagline.parentElement.nextElementSibling
              return {
                tagline: box(tagline),
                block: box(block),
                bar: box(bar),
                field: box(document.querySelector('[aria-label="Paste a GTFS zip URL"]')),
                file: box(document.querySelector('[data-testid="upload-file"]')),
                mode: box(document.querySelector('[role="radiogroup"]')),
                examples: box(document.querySelector('[data-testid="example-datasets"]')),
                note: box(document.querySelector('[data-testid="storage-note"]')),
                scrollX: document.documentElement.scrollWidth > window.innerWidth,
              }
            })
            at.underTagline = at.block.bottom - at.tagline.bottom
            t[`at${width}`] = at
            assert.equal(at.scrollX, false, `${width}: no horizontal scroll`)
            // One row: the field and its button share a line.
            const mid = (b) => (b.top + b.bottom) / 2
            assert.ok(
              Math.abs(mid(at.field) - mid(at.file)) <= 2,
              `${width}: field and file in a row`,
            )
            assert.ok(at.note.top >= at.bar.top && at.note.bottom <= at.block.bottom)
            if (width === 1280) {
              assert.ok(at.underTagline <= 140, `1280: ${at.underTagline}px under the tagline`)
              assert.ok(
                Math.abs(mid(at.mode) - mid(at.examples)) <= 2,
                "mode and Examples in a row",
              )
            } else {
              assert.ok(
                at.underTagline <= BEFORE_BLOCK_390,
                `390: ${at.underTagline}px under the tagline (before: ${BEFORE_BLOCK_390}px)`,
              )
            }
            await s.shot(page, `68-bar-${theme}-${width}`)
          }
          await page.setViewportSize({ width: 1280, height: 900 })

          // Contrast: text against what is behind it (>= 4.5), control edges against the page (>= 3).
          t.contrast = await page.evaluate(() => {
            const parse = (c) => {
              const m = c.match(/rgba?\(([^)]+)\)/)
              if (!m) return null
              const [r, g, b, a = 1] = m[1]
                .split(/[ ,/]+/)
                .filter(Boolean)
                .map(Number)
              return [r, g, b, a]
            }
            const lum = ([r, g, b]) => {
              const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
              return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
            }
            const ratio = (a, b) => {
              const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
              return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100
            }
            const blend = (top, under) =>
              [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]))
            // The colour behind `el`: its ancestors' backgrounds, blended from the page up.
            const behind = (el) => {
              const layers = []
              for (let node = el; node; node = node.parentElement) {
                const bg = parse(getComputedStyle(node).backgroundColor)
                if (bg && bg[3] > 0) layers.push(bg)
              }
              let colour = [255, 255, 255]
              for (const layer of layers.reverse()) colour = blend(layer, colour)
              return colour
            }
            const block = document.querySelector("h1").parentElement.nextElementSibling
            const text = []
            for (const el of block.querySelectorAll("*")) {
              const own = [...el.childNodes].some((n) => n.nodeType === 3 && n.textContent.trim())
              const placeholder =
                (el.tagName === "INPUT" || el.tagName === "TEXTAREA") && el.placeholder
              if (!own && !placeholder) continue
              const style = getComputedStyle(el, placeholder ? "::placeholder" : undefined)
              const fg = parse(style.color)
              const under = behind(el)
              text.push({
                text: (placeholder ? el.placeholder : el.textContent).trim().slice(0, 40),
                ratio: ratio(blend(fg, under), under),
              })
            }
            const page = behind(block)
            const edges = [
              ["URL field", document.querySelector('[data-testid="url-group"]')],
              ["Choose file", document.querySelector('[data-testid="upload-file"]')],
              ["Examples", document.querySelector('[data-testid="example-datasets"]')],
              ["mode", document.querySelector('[role="radiogroup"]')],
            ].map(([name, el]) => {
              const border = parse(getComputedStyle(el).borderTopColor)
              return { name, ratio: ratio(blend(border, page), page) }
            })
            return { text, edges }
          })
          for (const item of t.contrast.text)
            assert.ok(item.ratio >= 4.5, `${theme}: "${item.text}" ${item.ratio}:1`)
          for (const edge of t.contrast.edges)
            assert.ok(edge.ratio >= 3, `${theme}: ${edge.name} edge ${edge.ratio}:1`)

          // Focus: Tab from the (empty) field reaches Choose file, the mode and Examples, each with a ring.
          await urlField(page).focus()
          const ringOf = () =>
            page.evaluate(() => {
              const el = document.activeElement
              // The URL field's ring is drawn once around the whole control (field and button).
              const control = el.closest('[data-testid="url-control"]')
              const style = getComputedStyle(
                control && el.matches("input, textarea") ? control : el,
              )
              return {
                name: el.getAttribute("aria-label") ?? el.textContent.trim(),
                ring: style.boxShadow !== "none" || style.outlineStyle !== "none",
              }
            })
          t.focus = [await ringOf()]
          for (let i = 0; i < 3; i++) {
            await page.keyboard.press("Tab")
            t.focus.push(await ringOf())
          }
          assert.deepEqual(
            t.focus.map((f) => f.name),
            [URL_FIELD, "Choose file", "Import + validate", "Examples"],
          )
          for (const f of t.focus) assert.ok(f.ring, `${theme}: a focus ring on ${f.name}`)
          if (theme === "light") await s.shot(page, "68-focus-examples")

          // Hover: text and background colours stay; the cue is the border, underline or shadow.
          await page.mouse.move(5, 5)
          await page.evaluate(() => document.activeElement?.blur())
          t.hover = []
          for (const [name, locator] of [
            ["Choose file", fileButton(page)],
            ["Examples", examplesButton(page)],
            ["Import", modeRadio(page, "Import")],
            ["Retry storage", page.getByRole("button", { name: "Retry storage", exact: true })],
          ]) {
            const read = () =>
              locator.evaluate((el) => {
                const style = getComputedStyle(el)
                return {
                  color: style.color,
                  background: style.backgroundColor,
                  cue: `${style.borderTopColor}|${style.textDecorationLine}|${style.boxShadow}`,
                }
              })
            const idle = await read()
            await locator.hover()
            await page.waitForTimeout(250)
            const hovered = await read()
            await page.mouse.move(5, 5)
            await page.waitForTimeout(250)
            t.hover.push({ name, idle, hovered })
            assert.equal(hovered.color, idle.color, `${theme}: ${name} text colour on hover`)
            assert.equal(
              hovered.background,
              idle.background,
              `${theme}: ${name} background on hover`,
            )
            assert.notEqual(hovered.cue, idle.cue, `${theme}: ${name} shows a hover cue`)
          }
        } finally {
          await context.close()
        }
      }
    },
  )
  await scenario(
    "69 one import button: Choose file while the URL field is empty (opens the picker, imports), the same element named Load URL once it holds a link (Enter and click submit), one width in both states; Clear URL; an empty Enter does nothing; 1280 and 390, light and dark",
    async (s) => {
      const d = (s.entry.data = {})
      const PLACEHOLDER = "Paste a GTFS zip URL or choose a file"
      // At 16 px (agent/import-url) the long one does not fit at 390 px: the short one is shown there.
      const PLACEHOLDER_SHORT = "Paste a GTFS zip URL"
      // Row 1 (the form): the field, its placeholder and whether it fits, and every visible button
      // with its name, type and box; the URL group's box.
      const readRow = (page) =>
        page.locator('[data-testid="import-bar"] form').evaluate((form) => {
          const box = (el) => {
            const r = el.getBoundingClientRect()
            const round = (n) => Math.round(n * 10) / 10
            return {
              left: round(r.left),
              right: round(r.right),
              top: round(r.top),
              bottom: round(r.bottom),
              width: round(r.width),
              height: round(r.height),
            }
          }
          // The field by its name (an input before agent/import-url, a textarea since).
          const field = form.querySelector('[aria-label="Paste a GTFS zip URL"]')
          const group = form.querySelector('[data-testid="url-group"]')
          const style = getComputedStyle(field, "::placeholder")
          const ctx = document.createElement("canvas").getContext("2d")
          ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`
          const fieldStyle = getComputedStyle(field)
          const room =
            field.clientWidth -
            parseFloat(fieldStyle.paddingLeft) -
            parseFloat(fieldStyle.paddingRight)
          return {
            fieldName: field.getAttribute("aria-label"),
            placeholder: field.placeholder,
            placeholderFits: ctx.measureText(field.placeholder).width <= room + 0.5,
            field: box(field),
            group: box(group),
            buttons: [...form.querySelectorAll("button")]
              .filter((el) => el.getClientRects().length > 0)
              .map((el) => ({
                name: el.getAttribute("aria-label") ?? el.innerText.trim(),
                type: el.type,
                inField: group.contains(el),
                box: box(el),
              })),
          }
        })
      const mid = (b) => (b.top + b.bottom) / 2
      const mainButton = (row) => row.buttons.filter((b) => !b.inField)
      for (const theme of ["light", "dark"]) {
        const t = (d[theme] = {})
        const { context, page } = await openBarApp({ theme })
        let choosers = 0
        page.on("filechooser", () => {
          choosers += 1
        })
        try {
          for (const [width, height] of [
            [1280, 900],
            [390, 844],
          ]) {
            await page.setViewportSize({ width, height })
            await page.waitForTimeout(300)
            const w = (t[`at${width}`] = {})
            await urlField(page).fill("")
            await page.mouse.move(5, 5)
            // Empty: one button in the row, Choose file, type=button, joined to the field's right edge.
            w.empty = await readRow(page)
            assert.equal(w.empty.fieldName, URL_FIELD)
            assert.equal(w.empty.placeholder, width === 390 ? PLACEHOLDER_SHORT : PLACEHOLDER)
            assert.deepEqual(
              w.empty.buttons.map((b) => [b.name, b.type]),
              [["Choose file", "button"]],
              `${theme} ${width}: one button in row 1`,
            )
            const choose = w.empty.buttons[0].box
            // The button sits in the field's top-right corner (the field's box runs under it).
            assert.ok(
              Math.abs(choose.right - w.empty.group.right) <= 1 &&
                Math.abs(choose.top - w.empty.group.top) <= 1,
              `in the field's top-right corner: ${JSON.stringify([choose, w.empty.group])}`,
            )
            assert.ok(Math.abs(mid(choose) - mid(w.empty.group)) <= 1, "one line")
            assert.ok(Math.abs(choose.height - w.empty.group.height) <= 1, "as tall as the field")
            assert.ok(w.empty.placeholderFits, `${theme} ${width}: the placeholder fits the field`)
            await fileButton(page).evaluate((el) => {
              el.__u3 = true
            })
            await s.shot(page, `69-${theme}-${width}-empty`)

            // A link: the same element, now Load URL (type=submit), the same width; Clear URL
            // inside the field, a 24 px target at least.
            await urlField(page).fill(fixtureUrl("/cors/missing.zip"))
            await page.mouse.move(5, 5)
            w.link = await readRow(page)
            assert.deepEqual(
              mainButton(w.link).map((b) => [b.name, b.type]),
              [["Load URL", "submit"]],
              `${theme} ${width}: one button beside the field`,
            )
            assert.deepEqual(
              w.link.buttons.filter((b) => b.inField).map((b) => b.name),
              ["Clear URL"],
            )
            const load = mainButton(w.link)[0].box
            const clear = w.link.buttons.find((b) => b.inField).box
            w.sameElement = await loadButton(page).evaluate((el) => el.__u3 === true)
            assert.ok(w.sameElement, "Choose file and Load URL are one element")
            assert.ok(
              Math.abs(load.width - choose.width) <= 0.5,
              `width ${choose.width} -> ${load.width}`,
            )
            assert.ok(Math.abs(load.left - choose.left) <= 0.5, "the button does not move")
            // 48 px at the field's top, however many lines the link takes (two at 390 px).
            assert.ok(Math.abs(load.top - w.link.group.top) <= 1, "level with the field's top")
            assert.ok(Math.abs(load.height - 48) <= 0.5, `the button 48 px (${load.height})`)
            assert.ok(
              clear.width >= 32 && clear.height >= 32,
              `Clear URL ${clear.width}x${clear.height}`,
            )
            await s.shot(page, `69-${theme}-${width}-link`)
          }
          await page.setViewportSize({ width: 1280, height: 900 })

          // The label changes under focus: focus stays on the button.
          await urlField(page).fill("")
          await fileButton(page).focus()
          await page.evaluate((value) => {
            const input = document.querySelector(
              '[data-testid="import-bar"] [aria-label="Paste a GTFS zip URL"]',
            )
            const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(input), "value").set
            set.call(input, value)
            input.dispatchEvent(new Event("input", { bubbles: true }))
          }, fixtureUrl("/cors/missing.zip"))
          await loadButton(page).waitFor({ timeout: 5_000 })
          t.focusKept = await page.evaluate(() => ({
            name: document.activeElement?.textContent?.trim(),
            marked: document.activeElement?.__u3 === true,
          }))
          assert.deepEqual(t.focusKept, { name: "Load URL", marked: true })

          // Hover on Load URL: text and background colours stay, an edge cue shows.
          await page.evaluate(() => document.activeElement?.blur())
          const read = () =>
            loadButton(page).evaluate((el) => {
              const style = getComputedStyle(el)
              return {
                color: style.color,
                background: style.backgroundColor,
                cue: `${style.borderTopColor}|${style.textDecorationLine}|${style.boxShadow}`,
              }
            })
          const idle = await read()
          await loadButton(page).hover()
          await page.waitForTimeout(250)
          const hovered = await read()
          await page.mouse.move(5, 5)
          t.hover = { idle, hovered }
          assert.equal(hovered.color, idle.color, `${theme}: Load URL text colour on hover`)
          assert.equal(
            hovered.background,
            idle.background,
            `${theme}: Load URL background on hover`,
          )
          assert.notEqual(hovered.cue, idle.cue, `${theme}: Load URL shows a hover cue`)

          // Enter submits the link; so does a click on Load URL (the same handler: inline errors).
          let before = fixtureRequests.length
          await urlField(page).fill(fixtureUrl("/cors/missing.zip"))
          await urlField(page).press("Enter")
          await urlError(page).waitFor({ timeout: 60_000 })
          t.enter = {
            error: await urlError(page).textContent(),
            requests: fixtureRequests.slice(before),
          }
          assert.deepEqual(t.enter, {
            error: URL_MESSAGES.notFound,
            requests: ["GET /cors/missing.zip"],
          })
          before = fixtureRequests.length
          await urlField(page).fill(fixtureUrl("/cors/page.zip"))
          await loadButton(page).click()
          await urlError(page).waitFor({ timeout: 60_000 })
          t.click = {
            error: await urlError(page).textContent(),
            requests: fixtureRequests.slice(before),
            choosers,
          }
          assert.deepEqual(t.click, {
            error: URL_MESSAGES.notZip,
            requests: ["GET /cors/page.zip"],
            choosers: 0,
          })
          if (theme === "light") await s.shot(page, "69-light-1280-error")

          // Clear URL: the field empties, focus goes back into it, the button is Choose file again
          // and the error went with the edit.
          await page.getByRole("button", { name: "Clear URL", exact: true }).click()
          await fileButton(page).waitFor({ timeout: 5_000 })
          t.cleared = {
            value: await urlField(page).inputValue(),
            focus: await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
            errors: await urlError(page).count(),
            clearButtons: await page.getByRole("button", { name: "Clear URL" }).count(),
          }
          assert.deepEqual(t.cleared, { value: "", focus: URL_FIELD, errors: 0, clearButtons: 0 })

          // Enter in the empty field (and in one holding only spaces): nothing happens.
          for (const value of ["", "   "]) {
            await urlField(page).fill(value)
            before = fixtureRequests.length
            const choosersBefore = choosers
            await urlField(page).press("Enter")
            await page.waitForTimeout(500)
            const empty = {
              errors: await urlError(page).count(),
              requests: fixtureRequests.slice(before),
              choosers: choosers - choosersBefore,
              progress: await page.getByTestId("import-progress").count(),
              button: (await fileButton(page).count()) === 1,
            }
            t[value ? "spacesEnter" : "emptyEnter"] = empty
            assert.deepEqual(
              empty,
              { errors: 0, requests: [], choosers: 0, progress: 0, button: true },
              `Enter with ${JSON.stringify(value)}`,
            )
          }

          if (theme === "light") {
            // Choose file opens the picker; the chosen zip is imported (Import: no validation).
            await urlField(page).fill("")
            await chooseMode(page, "Import")
            const chooser = page.waitForEvent("filechooser", { timeout: 10_000 })
            await fileButton(page).click()
            await (await chooser).setFiles(BART)
            await waitForApp(page)
            const full = await storedFull(page)
            t.imported = {
              path: new URL(page.url()).pathname,
              label: full?.label,
              skipped: full?.skipped ?? false,
            }
            assert.notEqual(t.imported.path, "/", "the app opened")
            assert.equal(t.imported.label, "bart-ok.zip")
            assert.equal(t.imported.skipped, true)
          }
        } finally {
          await context.close()
        }
      }
    },
  )
  await scenario(
    "70 the GitHub, Docs and theme buttons on /: one row centred on the import bar, under it within 24 px (after the storage note), none in the top-right corner; Tab reaches them after Examples and the storage note; 24 px targets; hover keeps colours; the theme button still switches the theme; 1280 and 390, light and dark",
    async (s) => {
      const d = (s.entry.data = {})
      const ICONS = ["GitHub", "Docs", "Theme"]
      // The bar (its storage note included), and the three buttons' boxes, colours and edges.
      const readIcons = (page) =>
        page.evaluate(() => {
          const box = (el) => {
            const r = el.getBoundingClientRect()
            const round = (n) => Math.round(n * 10) / 10
            return {
              left: round(r.left),
              right: round(r.right),
              top: round(r.top),
              bottom: round(r.bottom),
              width: round(r.width),
              height: round(r.height),
            }
          }
          const icon = {
            GitHub: document.querySelector('[aria-label="GitHub"]'),
            Docs: document.querySelector('[aria-label="Docs"]'),
            Theme: document.querySelector('[title^="Switch to"]'),
          }
          return {
            viewport: { width: window.innerWidth, height: window.innerHeight },
            bar: box(document.querySelector('[data-testid="import-bar"]')),
            note: document.querySelector('[data-testid="storage-note"]') ? true : false,
            icons: Object.entries(icon).map(([name, el]) => (el ? { name, ...box(el) } : { name })),
          }
        })
      // Centred on the bar, under it within 24 px, one row, not in the top-right corner, 24 px targets.
      const checkPlace = (at, label) => {
        for (const icon of at.icons)
          assert.ok(icon.width !== undefined, `${label}: ${icon.name} shown`)
        const left = Math.min(...at.icons.map((i) => i.left))
        const right = Math.max(...at.icons.map((i) => i.right))
        const top = Math.min(...at.icons.map((i) => i.top))
        at.centreDelta =
          Math.round(((left + right) / 2 - (at.bar.left + at.bar.right) / 2) * 10) / 10
        at.gap = Math.round((top - at.bar.bottom) * 10) / 10
        assert.ok(
          Math.abs(at.centreDelta) <= 2,
          `${label}: centred on the bar (${at.centreDelta}px)`,
        )
        assert.ok(at.gap >= 0 && at.gap <= 24, `${label}: ${at.gap}px under the bar`)
        for (const icon of at.icons) {
          assert.ok(Math.abs(icon.top - top) <= 1, `${label}: ${icon.name} in the row`)
          assert.ok(
            !(icon.top < 100 && icon.right > at.viewport.width - 100),
            `${label}: ${icon.name} not in the top-right corner`,
          )
          assert.ok(icon.width >= 24 && icon.height >= 24, `${label}: ${icon.name} target`)
        }
      }
      const iconLocator = (page, name) =>
        name === "Theme"
          ? page.getByTitle(/^Switch to (dark|light) mode$/)
          : page.getByLabel(name, { exact: true })

      // Without the storage note (light, 1280): under the bar too.
      {
        const { context, page } = await openBarApp({ theme: "light" })
        try {
          d.noNote = await readIcons(page)
          assert.equal(d.noNote.note, false)
          checkPlace(d.noNote, "light 1280 without the note")
          await s.shot(page, "70-light-1280-no-note")
        } finally {
          await context.close()
        }
      }
      for (const theme of ["light", "dark"]) {
        const t = (d[theme] = {})
        const { context, page } = await openBarApp({ theme, noOpfs: true })
        try {
          await page.getByTestId("storage-note").waitFor({ timeout: 60_000 })
          for (const [width, height] of [
            [1280, 900],
            [390, 844],
          ]) {
            await page.setViewportSize({ width, height })
            await page.waitForTimeout(300)
            const at = (t[`at${width}`] = await readIcons(page))
            assert.equal(at.note, true)
            checkPlace(at, `${theme} ${width}`)
            await s.shot(page, `70-${theme}-${width}`)
          }
          await page.setViewportSize({ width: 1280, height: 900 })

          // Tab order: Examples, the storage note's Retry storage, then GitHub, Docs and the theme.
          await examplesButton(page).focus()
          t.tabs = []
          for (let i = 0; i < 4; i++) {
            await page.keyboard.press("Tab")
            t.tabs.push(
              await page.evaluate(() => {
                const el = document.activeElement
                const title = el?.getAttribute("title") ?? ""
                return title.startsWith("Switch to")
                  ? "Theme"
                  : (el?.getAttribute("aria-label") ?? el?.textContent?.trim())
              }),
            )
          }
          assert.deepEqual(t.tabs, ["Retry storage", ...ICONS])

          // Hover: text and background colours stay; an edge, ring or underline is the cue.
          await page.evaluate(() => document.activeElement?.blur())
          t.hover = []
          for (const name of ICONS) {
            const locator = iconLocator(page, name)
            const read = () =>
              locator.evaluate((el) => {
                const style = getComputedStyle(el)
                return {
                  color: style.color,
                  background: style.backgroundColor,
                  cue: `${style.borderTopColor}|${style.textDecorationLine}|${style.boxShadow}|${style.outlineStyle}`,
                }
              })
            await page.mouse.move(5, 5)
            await page.waitForTimeout(250)
            const idle = await read()
            await locator.hover()
            await page.waitForTimeout(250)
            const hovered = await read()
            t.hover.push({ name, idle, hovered })
            assert.equal(hovered.color, idle.color, `${theme}: ${name} text colour on hover`)
            assert.equal(
              hovered.background,
              idle.background,
              `${theme}: ${name} background on hover`,
            )
            assert.notEqual(hovered.cue, idle.cue, `${theme}: ${name} shows a hover cue`)
          }
          await page.mouse.move(5, 5)

          // The theme button still switches the theme (and back).
          const isDark = () =>
            page.evaluate(() => document.documentElement.classList.contains("dark"))
          t.themeBefore = await isDark()
          assert.equal(t.themeBefore, theme === "dark")
          await iconLocator(page, "Theme").click()
          await page.waitForFunction(
            (dark) => document.documentElement.classList.contains("dark") === dark,
            !t.themeBefore,
          )
          t.themeAfter = await isDark()
          await iconLocator(page, "Theme").click()
          await page.waitForFunction(
            (dark) => document.documentElement.classList.contains("dark") === dark,
            t.themeBefore,
          )
          assert.equal(t.themeAfter, !t.themeBefore)
        } finally {
          await context.close()
        }
      }
    },
  )
  await scenario(
    "71 a zip dragged over an open dialog is refused: over the validation report and over the memory prompt there is no overlay, the drag is cancelled with dropEffect none, nothing is imported and the dialog stays; with the report closed a drag shows the overlay again",
    async (s) => {
      const d = (s.entry.data = {})
      // Dispatches a drag event with the zip on the open dialog; returns whether the page cancelled
      // it (so the browser does not open the zip) and the drop effect it set.
      const dragOnDialog = (page, type, transfer) =>
        page.evaluate(
          ([type, transfer]) => {
            const target = document.querySelector('[role="dialog"]')
            const event = new DragEvent(type, {
              bubbles: true,
              cancelable: true,
              dataTransfer: transfer,
            })
            target.dispatchEvent(event)
            return { cancelled: event.defaultPrevented, effect: transfer.dropEffect }
          },
          [type, transfer],
        )
      // Whether an import's progress card shows from now on (a MutationObserver in the page).
      const watchProgress = (page) =>
        page.evaluate(() => {
          window.__progressSeen = false
          const seen = () => {
            if (document.querySelector('[data-testid="import-progress"]'))
              window.__progressSeen = true
          }
          new MutationObserver(seen).observe(document.body, { childList: true, subtree: true })
          seen()
        })
      // Both parts run, then their checks (so a failure in one still records the other).
      const checks = []
      // Over the report: Validate a link (the report opens on the landing page), then a zip dragged
      // over the report and dropped on it. (A DataTransfer made by the page keeps dropEffect "none"
      // whatever a listener sets, so the effect is recorded but tells nothing.)
      {
        const { context, page } = await openBarApp()
        try {
          await chooseMode(page, "Validate")
          await submitUrl(page, fixtureUrl("/cors/bart-ok.zip"))
          const report = page.getByRole("dialog", { name: "Validation report" })
          await report.waitFor({ timeout: 600_000 })
          await page.waitForTimeout(1000)
          const storedBefore = JSON.stringify(await storedFull(page))
          const requestsBefore = fixtureRequests.length
          await watchProgress(page)
          const transfer = await bartTransfer(page)
          const events = {}
          for (const type of ["dragenter", "dragover"])
            events[type] = await dragOnDialog(page, type, transfer)
          const overlayWhileDragging = await page.getByTestId("drop-overlay").count()
          await s.shot(page, "71-drag-over-report")
          events.drop = await dragOnDialog(page, "drop", transfer)
          await page.waitForTimeout(6000)
          d.report = {
            events,
            overlayWhileDragging,
            overlayAfter: await page.getByTestId("drop-overlay").count(),
            reportOpen: await report.isVisible(),
            progressSeen: await page.evaluate(() => window.__progressSeen),
            path: new URL(page.url()).pathname,
            storedSame: JSON.stringify(await storedFull(page)) === storedBefore,
            requests: fixtureRequests.slice(requestsBefore),
          }
          checks.push(() =>
            assert.deepEqual(d.report, {
              events: {
                dragenter: { cancelled: true, effect: "none" },
                dragover: { cancelled: true, effect: "none" },
                drop: { cancelled: true, effect: "none" },
              },
              overlayWhileDragging: 0,
              overlayAfter: 0,
              reportOpen: true,
              progressSeen: false,
              path: "/",
              storedSame: true,
              requests: [],
            }),
          )
          // The report closed: a zip dragged over the page shows the overlay again.
          if (d.report.progressSeen)
            await page
              .getByTestId("import-progress")
              .waitFor({ state: "detached", timeout: 600_000 })
          if (await report.isVisible()) await page.keyboard.press("Escape")
          await report.waitFor({ state: "detached", timeout: 30_000 })
          const again = await bartTransfer(page)
          await page.locator("h1").dispatchEvent("dragenter", { dataTransfer: again })
          await page.locator("h1").dispatchEvent("dragover", { dataTransfer: again })
          await page.getByTestId("drop-overlay").waitFor({ timeout: 5_000 })
          d.overlayAfterClose = true
          await page.evaluate(() =>
            document.documentElement.dispatchEvent(
              new DragEvent("dragleave", { bubbles: true, relatedTarget: null }),
            ),
          )
          await page.getByTestId("drop-overlay").waitFor({ state: "detached", timeout: 5_000 })
        } finally {
          await context.close()
        }
      }
      // Over the memory prompt (the import bar is not on the page then).
      {
        const { context, page } = await openBarApp({ importLimit: BART_LIMIT })
        try {
          await submitUrl(page, fixtureUrl("/cors/bart-ok.zip"))
          await promptHeading(page).waitFor({ timeout: 300_000 })
          await watchProgress(page)
          const transfer = await bartTransfer(page)
          const events = {}
          for (const type of ["dragenter", "dragover", "drop"])
            events[type] = await dragOnDialog(page, type, transfer)
          await page.waitForTimeout(3000)
          d.prompt = {
            events,
            overlay: await page.getByTestId("drop-overlay").count(),
            promptOpen: await promptHeading(page).isVisible(),
            progressSeen: await page.evaluate(() => window.__progressSeen),
            stored: await stored(page),
          }
          checks.push(() =>
            assert.deepEqual(d.prompt, {
              events: {
                dragenter: { cancelled: true, effect: "none" },
                dragover: { cancelled: true, effect: "none" },
                drop: { cancelled: true, effect: "none" },
              },
              overlay: 0,
              promptOpen: true,
              progressSeen: false,
              stored: null,
            }),
          )
          if (d.prompt.promptOpen) {
            await page.getByRole("button", { name: "Cancel", exact: true }).click()
            await loadButton(page).waitFor({ timeout: 60_000 })
          }
        } finally {
          await context.close()
        }
      }
      for (const check of checks) check()
    },
  )
  await scenario(
    "72 hover keeps colours: the links in a selection status (each notice, See on the Validation page) keep their text and background colours and thicken their underline, light and dark, as shown and inside a muted container",
    async (s) => {
      const d = (s.entry.data = {})
      const { page, context } = await linksSession()
      try {
        const code = "service_has_no_active_day_of_the_week"
        await arriveFrom(
          page,
          code,
          "service:SV_NODAY",
          "/routes/service?selectedRouteId=R2&selectedServiceId=SV_NODAY",
        )
        await landed(page, /SERVICE SV_NODAY/)
        await statusListing(page, code, "service:SV_NODAY")
        // One notice: its own "See on the Validation page" ("See all" only comes with several).
        const links = page.locator("[data-validation-status][data-notice-focus]:visible a[href]")
        const count = await links.count()
        assert.ok(count >= 1, `links in the status: ${count}`)
        assert.equal((await links.first().innerText()).trim(), "See on the Validation page")
        const read = (link) =>
          link.evaluate((el) => {
            const style = getComputedStyle(el)
            return {
              color: style.color,
              background: style.backgroundColor,
              cue: `${style.textDecorationThickness}|${style.textDecorationLine}|${style.boxShadow}`,
            }
          })
        const status = page.locator("[data-validation-status][data-notice-focus]:visible").first()
        for (const [dark, muted] of [
          [false, false],
          [true, false],
          [false, true],
          [true, true],
        ]) {
          await setTheme(page, dark)
          // "muted": the status inside a muted container (its colour set to --muted-foreground), as
          // the links inherit their colour: then a hover:text-* class would show.
          await status.evaluate((el, muted) => {
            el.style.color = muted ? "hsl(var(--muted-foreground))" : ""
          }, muted)
          const theme = `${dark ? "dark" : "light"}${muted ? " muted" : ""}`
          d[theme] = []
          for (let i = 0; i < count; i++) {
            const link = links.nth(i)
            await page.mouse.move(2, 2)
            await page.waitForTimeout(150)
            const idle = await read(link)
            await link.hover()
            await page.waitForTimeout(250)
            const hovered = await read(link)
            const name = (await link.innerText()).trim()
            d[theme].push({ name, idle, hovered })
            if (i === 0) await s.shot(page, `72-hover-${theme.replace(" ", "-")}`)
          }
        }
        await setTheme(page, false)
        // Colours first (every theme and context), then the cue.
        for (const [theme, rows] of Object.entries(d))
          for (const { name, idle, hovered } of rows) {
            assert.equal(hovered.color, idle.color, `${theme}: "${name}" text colour on hover`)
            assert.equal(hovered.background, idle.background, `${theme}: "${name}" background`)
          }
        for (const [theme, rows] of Object.entries(d))
          for (const { name, idle, hovered } of rows)
            assert.notEqual(hovered.cue, idle.cue, `${theme}: "${name}" shows a hover cue`)
      } finally {
        await context.close()
      }
    },
  )
  // --- agent/notice-views ---
  // 75-79 (agent/notice-views, val-ux2 routing worker T): a notice in the URL of the trip view
  // that shows the data at fault, marked (data-notice-highlight="<code>", an inset left bar or a ring
  // in the severity's colour and an icon named "<Severity>: <Code title>"), scrolled into view:
  //   75 group B, fast_travel_between_far_stops on TF (helpers/map-feed.mjs): Timetable active, both
  //     stop-time rows (sequences 1 and 10) marked and in the viewport; the status lists the notice
  //   76 group C, stop_too_far_from_shape on TA1: Map active (view=map in the URL), the notice's map
  //     card names stop G3 and shape SA in two lines, and Show close-up draws them
  //   77 group D, trip_headsign_matches_intermediate_stop on T_zz_headsign (helpers/links-feed.mjs): the
  //     summary's Headsign field marked, and the stop row it matches (MID, sequence 2)
  //   78 the mark goes when another trip is selected (the selected-trip bar, then TB1 in the table)
  //   79 a foreign or malformed noticeCode, or a noticeSubject naming another trip, marks nothing and
  //     throws nothing
  //   80 (review round 5, F4) location_with_unexpected_stop_time on T_zz_station, whose second stop
  //     time is at station ST1: its trip's Timetable, the row marked, the stop the subject (the trip's
  //     status lists the stop's notice)
  //   81 (review round 5, F5) expired_calendar on SV_OLD, a service no trip uses: its panel shows the
  //     service's calendar.txt row (agent/validation-inline; it was an Open link to /routes/service
  //     without a route)
  // Each at 1280x900 and 390x844, light and dark: the marks in the viewport, the mark's colour at least
  // 3:1 against its background and the text at least 4.5:1; hover changes no text or background colour.
  const markSessions = {}
  const markSession = async (name, build) => {
    if (markSessions[name]) {
      current = markSessions[name].page
      return markSessions[name]
    }
    const zip = join(outDir, `${name}.zip`)
    await writeFile(zip, await build())
    const session = await openApp()
    await upload(session.page, zip)
    await waitForApp(session.page)
    markSessions[name] = session
    return session
  }

  const marks = (page, code) =>
    page.locator(code ? `[data-notice-highlight="${code}"]` : "[data-notice-highlight]")

  // What a landing marks, read from the DOM: each visible mark's kind, sequence or field, its icon's
  // name, whether it is in the viewport, its colours, and the contrast of the mark and its text.
  const readMarks = (page, code) =>
    marks(page, code).evaluateAll((els) => {
      const parse = (text) => {
        const m = /rgba?\(([^)]+)\)/.exec(text || "")
        if (m) {
          const [r, g, b, a = 1] = m[1]
            .split(/[,\s/]+/)
            .filter(Boolean)
            .map(Number)
          return [r, g, b, a]
        }
        const h = /#([0-9a-f]{6})/i.exec(text || "")
        if (h) return [0, 2, 4].map((i) => parseInt(h[1].slice(i, i + 2), 16)).concat(1)
        return null
      }
      // The background an element is drawn on: its own and its ancestors' backgrounds, composed.
      const backdrop = (el) => {
        const layers = []
        for (let node = el; node; node = node.parentElement) {
          const c = parse(getComputedStyle(node).backgroundColor)
          if (c && c[3] > 0) layers.push(c)
          if (c && c[3] >= 1) break
        }
        let out = [255, 255, 255]
        for (const [r, g, b, a] of layers.reverse())
          out = [r * a + out[0] * (1 - a), g * a + out[1] * (1 - a), b * a + out[2] * (1 - a)]
        return out
      }
      const lum = (c) => 0.2126 * ch(c[0]) + 0.7152 * ch(c[1]) + 0.0722 * ch(c[2])
      function ch(v) {
        const s = v / 255
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4
      }
      const ratio = (a, b) => {
        const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x)
        return Math.round(((hi + 0.05) / (lo + 0.05)) * 100) / 100
      }
      return els
        .filter((el) => el.getClientRects().length > 0)
        .map((el) => {
          const rect = el.getBoundingClientRect()
          const style = getComputedStyle(el)
          const mark = parse(style.getPropertyValue("--notice-mark"))
          const bg = backdrop(el)
          const textEl = el.querySelector("[data-notice-text]") ?? el
          const text = parse(getComputedStyle(textEl).color)
          const icon = el.querySelector("[data-notice-icon]")
          return {
            tag: el.tagName.toLowerCase(),
            kind: el.getAttribute("data-notice-mark"),
            sequence: el.getAttribute("data-stop-sequence"),
            field: el.getAttribute("data-trip-field"),
            icon: icon?.getAttribute("aria-label") ?? null,
            text: el.innerText.replace(/\s+/g, " ").trim().slice(0, 120),
            inViewport:
              rect.bottom > 0 &&
              rect.top < innerHeight &&
              rect.right > 0 &&
              rect.left < innerWidth &&
              rect.height > 0,
            markContrast: mark ? ratio(mark, bg) : null,
            textContrast: text ? ratio(text, backdrop(textEl)) : null,
            colours: `${style.color}|${style.backgroundColor}`,
            hoverProbe: `${textEl === el ? "" : getComputedStyle(textEl).color}`,
          }
        })
    })

  const activeTab = (page) =>
    page
      .locator('[role="tab"][data-state="active"]:visible')
      .first()
      .innerText()
      .then((t) => t.trim())
      .catch(() => null)

  // Waits for `count` visible marks of `code` (at least one); returns them.
  const awaitMarks = async (page, code, count = 1, timeout = 60_000) => {
    let found = []
    for (let waited = 0; waited <= timeout; waited += 500) {
      found = await readMarks(page, code)
      if (found.length >= count) return found
      await page.waitForTimeout(500)
    }
    assert.fail(`${count} marks of ${code} expected, found ${JSON.stringify(found).slice(0, 600)}`)
  }

  // The four looks: each mark in the viewport (scrolled there on arrival, and again after a resize
  // by the landing's own scroll), its colours, and no colour change on hover.
  const markLooks = async (s, page, code, name) => {
    const looks = {}
    for (const dark of [false, true]) {
      await setTheme(page, dark)
      for (const [width, height] of [
        [1280, 900],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(500)
        await marks(page, code).first().scrollIntoViewIfNeeded()
        await page.waitForTimeout(300)
        const found = await readMarks(page, code)
        const first = marks(page, code).first()
        await page.mouse.move(1, 1)
        const idle = await first.evaluate((el) => {
          const s = getComputedStyle(el)
          return `${s.color}|${s.backgroundColor}`
        })
        await first.hover()
        await page.waitForTimeout(250)
        const hovered = await first.evaluate((el) => {
          const s = getComputedStyle(el)
          return `${s.color}|${s.backgroundColor}`
        })
        await page.mouse.move(1, 1)
        const key = `${width}-${dark ? "dark" : "light"}`
        looks[key] = { found, idle, hovered }
        await s.shot(page, `${name}-${key}`, undefined, true)
        assert.ok(found.length > 0, `${key}: no visible mark`)
        assert.ok(found[0].inViewport, `${key}: the first mark is not in the viewport`)
        for (const mark of found) {
          assert.ok(mark.markContrast >= 3, `${key}: mark contrast ${mark.markContrast}`)
          assert.ok(mark.textContrast >= 4.5, `${key}: text contrast ${mark.textContrast}`)
          assert.match(mark.icon ?? "", /^(Error|Warning|Info): /, `${key}: icon name`)
        }
        assert.equal(hovered, idle, `${key}: hover changed the mark's colours`)
      }
    }
    await setTheme(page, false)
    await page.setViewportSize({ width: 1280, height: 900 })
    return looks
  }

  const mapMarkSession = () => markSession("notice-views-map", () => mapFeedZip())
  const linksMarkSession = () => markSession("notice-views-links", () => linksFeedZip())

  await scenario(
    "75 a stop-time pair notice lands on the trip's Timetable with both rows marked and in view",
    async (s) => {
      const { page } = await mapMarkSession()
      const code = "fast_travel_between_far_stops"
      const d = (s.entry.data = {})
      const { href, url } = await arriveFrom(
        page,
        code,
        "trip:TF",
        "/trips/table?selectedTripId=TF",
      )
      d.href = href
      assert.equal(url.pathname, "/trips/table")
      assert.equal(url.search, `?selectedTripId=TF&noticeCode=${code}&noticeSubject=trip%3ATF`)
      const found = await awaitMarks(page, code, 2)
      d.tab = await activeTab(page)
      assert.equal(d.tab, "Timetable")
      d.rows = found.map((mark) => ({
        kind: mark.kind,
        sequence: mark.sequence,
        inViewport: mark.inViewport,
      }))
      assert.deepEqual(
        found.filter((mark) => mark.kind === "stop-time").map((mark) => mark.sequence),
        ["1", "10"],
      )
      // The validation section above is closed on arrival: the rows the page marks are in view.
      assert.ok(
        found.every((mark) => mark.inViewport),
        "both rows in the viewport on arrival",
      )
      assert.equal(found[0].icon, "Warning: Fast travel between far stops")
      // The status lists the notice once opened.
      await statusListing(page, code, "trip:TF")
      d.looks = await markLooks(s, page, code, "75-pair")
    },
  )

  await scenario(
    "76 a shape notice lands on the trip's Map with the stop at fault marked",
    async (s) => {
      const { page } = await mapMarkSession()
      const code = "stop_too_far_from_shape"
      const d = (s.entry.data = {})
      const { url } = await arriveFrom(
        page,
        code,
        "trip:TA1",
        "/trips/table?selectedTripId=TA1&view=map",
      )
      assert.equal(url.pathname, "/trips/table")
      assert.equal(
        url.search,
        `?selectedTripId=TA1&view=map&noticeCode=${code}&noticeSubject=trip%3ATA1`,
      )
      const found = await awaitMarks(page, code, 1)
      d.tab = await activeTab(page)
      assert.equal(d.tab, "Map")
      d.marks = found.map(({ kind, text, inViewport, icon }) => ({ kind, text, inViewport, icon }))
      const card = found.find((mark) => mark.kind === "map")
      assert.ok(card, "the map card is marked")
      assert.match(card.text, /Stop G3/)
      assert.match(card.text, /shape SA/)
      assert.ok(card.inViewport, "the map card is in the viewport on arrival")
      // The card arrives closed: the notice and what it names, with the trip's own map under it.
      const preview = page.locator('[data-notice-highlight][data-notice-mark="map"]').first()
      const toggle = preview.getByTestId("notice-map-open")
      const heightOf = () => preview.evaluate((el) => Math.round(el.getBoundingClientRect().height))
      d.closed = { height: await heightOf(), button: await toggle.innerText() }
      assert.equal(await toggle.getAttribute("aria-expanded"), "false")
      assert.equal(d.closed.button, "Show close-up")
      assert.equal(await preview.locator("canvas").count(), 0, "nothing drawn until Show close-up")
      assert.ok(d.closed.height <= 80, `the closed card's height: ${d.closed.height}`)
      // Show close-up draws the stop and the shape (a map canvas) and says which ids it marks.
      await toggle.focus()
      await page.keyboard.press("Enter")
      assert.equal(await toggle.getAttribute("aria-expanded"), "true")
      await preview.locator("canvas").first().waitFor({ timeout: 60_000 })
      const drawn = preview.locator('[data-testid="notice-map-preview"]')
      d.highlight = await drawn.getAttribute("data-highlight-from")
      assert.equal(d.highlight, "G3")
      assert.equal(await toggle.getAttribute("aria-controls"), await drawn.getAttribute("id"))
      assert.equal(await preview.getByTestId("notice-map-summary").count(), 1, "said once")
      d.open = { height: await heightOf(), button: await toggle.innerText() }
      await s.shot(page, "76-shape-open")
      await toggle.click()
      assert.equal(d.open.button, "Hide close-up")
      assert.equal(await preview.locator("canvas").count(), 0)
      assert.equal(await heightOf(), d.closed.height, "closed again")
      await statusListing(page, code, "trip:TA1")
      d.looks = await markLooks(s, page, code, "76-shape")
    },
  )

  await scenario("77 a trip-field notice marks the field in the trip summary", async (s) => {
    const { page } = await linksMarkSession()
    const code = "trip_headsign_matches_intermediate_stop"
    const d = (s.entry.data = {})
    const { url } = await arriveFrom(
      page,
      code,
      "trip:T_zz_headsign",
      "/trips/table?selectedTripId=T_zz_headsign",
    )
    assert.equal(
      url.search,
      `?selectedTripId=T_zz_headsign&noticeCode=${code}&noticeSubject=trip%3AT_zz_headsign`,
    )
    const found = await awaitMarks(page, code, 2)
    d.tab = await activeTab(page)
    assert.equal(d.tab, "Timetable")
    d.marks = found.map(({ kind, field, sequence, text }) => ({ kind, field, sequence, text }))
    const field = found.find((mark) => mark.kind === "field")
    assert.equal(field?.field, "trip_headsign")
    assert.match(field.text, /Headsign/)
    assert.match(field.text, /Mid/)
    const row = found.find((mark) => mark.kind === "stop-time")
    assert.equal(row?.sequence, "2")
    assert.match(row.text, /MID|Mid/)
    d.looks = await markLooks(s, page, code, "77-field")
  })

  await scenario("78 the mark goes when another trip is selected", async (s) => {
    const { page } = await mapMarkSession()
    const code = "fast_travel_between_far_stops"
    const d = (s.entry.data = {})
    await arriveFrom(page, code, "trip:TF", "/trips/table?selectedTripId=TF")
    await awaitMarks(page, code, 2)
    // The selected-trip bar unselects the trip; then TB1 is chosen in the table.
    await page.locator('[role="button"]', { hasText: "TF" }).first().click()
    await page.locator("tr", { hasText: "TB1" }).first().click()
    await page.waitForFunction(
      () => new URL(location.href).searchParams.get("selectedTripId") === "TB1",
    )
    await page.waitForTimeout(2500)
    d.url = page.url()
    d.marks = await readMarks(page)
    assert.deepEqual(d.marks, [])
    await s.shot(page, "78-other-trip")
  })

  await scenario(
    "79 a foreign or malformed noticeCode marks nothing and throws nothing",
    async (s) => {
      const { page } = await mapMarkSession()
      const d = (s.entry.data = {})
      const errorsBefore = result.errors.length
      for (const [key, search] of [
        ["foreign", "?selectedTripId=TF&noticeCode=stops_too_close&noticeSubject=trip%3ATF"],
        ["unknown", "?selectedTripId=TF&noticeCode=zzz_not_a_code&noticeSubject=trip%3ATF"],
        ["malformed", "?selectedTripId=TF&noticeCode=Not-A-Code%3Cb%3E&noticeSubject=trip%3ATF"],
        [
          "bad-subject",
          "?selectedTripId=TF&noticeCode=fast_travel_between_far_stops&noticeSubject=nope",
        ],
        [
          "other-trip",
          "?selectedTripId=TF&noticeCode=fast_travel_between_far_stops&noticeSubject=trip%3ATA1",
        ],
        [
          "map-foreign",
          "?selectedTripId=TA1&view=map&noticeCode=unused_trip&noticeSubject=trip%3ATA1",
        ],
      ]) {
        await nav(page, `/trips/table${search}`)
        await page.getByRole("tab", { name: "Timetable" }).waitFor({ timeout: 60_000 })
        await page.waitForTimeout(2500)
        d[key] = { marks: await marks(page).count(), tab: await activeTab(page) }
        assert.equal(d[key].marks, 0, key)
      }
      await s.shot(page, "79-foreign")
      d.pageErrors = result.errors.slice(errorsBefore)
      assert.deepEqual(d.pageErrors, [])
    },
  )
  // links-feed with trip T_zz_station (its second stop time at station ST1, stop_times.txt row 192)
  // and SV_OLD, a calendar that ended in 2020 that no trip uses.
  const stationMarkSession = () =>
    markSession("notice-views-station", async () => {
      const files = linksFeedFiles()
      files["trips.txt"] += "R1,SV1,T_zz_station,End Stop,\r\n"
      files["stop_times.txt"] +=
        "T_zz_station,09:30:00,09:30:00,S1,1\r\n" +
        "T_zz_station,09:40:00,09:40:00,ST1,2\r\n" +
        "T_zz_station,09:50:00,09:50:00,S2,3\r\n"
      files["calendar.txt"] += "SV_OLD,1,1,1,1,1,0,0,20200101,20201231\r\n"
      const zip = new JSZip()
      for (const [name, text] of Object.entries(files)) zip.file(name, text)
      return zip.generateAsync({ type: "nodebuffer" })
    })

  await scenario(
    "80 a stop time at a station lands on its trip's Timetable with the row marked",
    async (s) => {
      const { page } = await stationMarkSession()
      const code = "location_with_unexpected_stop_time"
      const d = (s.entry.data = {})
      const { href, url } = await arriveFrom(
        page,
        code,
        "stop:ST1",
        "/trips/table?selectedTripId=T_zz_station",
      )
      d.href = href
      assert.equal(url.pathname, "/trips/table")
      assert.equal(
        url.search,
        `?selectedTripId=T_zz_station&noticeCode=${code}&noticeSubject=stop%3AST1`,
      )
      const found = await awaitMarks(page, code, 1)
      d.tab = await activeTab(page)
      assert.equal(d.tab, "Timetable")
      d.marks = found.map(({ kind, sequence, text, inViewport, icon }) => ({
        kind,
        sequence,
        text,
        inViewport,
        icon,
      }))
      assert.deepEqual(
        found.map((mark) => [mark.kind, mark.sequence]),
        [["stop-time", "2"]],
      )
      assert.match(found[0].text, /Central Station/)
      assert.ok(found[0].inViewport, "the row is in the viewport on arrival")
      // The trip's status lists the stop's notice, open, under the stop.
      await statusListing(page, code, "stop:ST1")
      d.looks = await markLooks(s, page, code, "80-station")
    },
  )

  await scenario(
    "81 a calendar notice on a service no trip uses links to the service alone, which shows the warning",
    async (s) => {
      const { page } = await stationMarkSession()
      const code = "expired_calendar"
      const d = (s.entry.data = {})
      await validationPage(page, `?code=${code}`)
      const { link, href } = await rowLink(page, code, "Open service SV_OLD")
      d.href = href
      const url = new URL(d.href, "http://localhost")
      assert.equal(url.pathname, "/routes/service")
      assert.match(url.searchParams.get("noticeKey") ?? "", /^[0-9a-z]{1,7}$/)
      url.searchParams.delete("noticeKey")
      assert.deepEqual(Object.fromEntries(url.searchParams), {
        selectedServiceId: "SV_OLD",
        noticeCode: code,
        noticeSubject: "service:SV_OLD",
      })
      await s.shot(page, "81-service-link")
      await link.click()
      await page.waitForURL((u) => u.pathname === "/routes/service", { timeout: 60_000 })
      d.warning = await readLandingWarning(page)
      assert.equal(d.warning.title, codeTitleOf(code))
      await s.shot(page, "81-service-landed")
    },
  )
  // --- end agent/notice-views ---
  // --- agent/calendar-view scenarios ---
  // 73-74: a view reached with a notice in its URL marks the data at fault. The route service tab shows
  // the selected service's calendar (a Calendar strip: start, end, weekdays, exception dates), and a
  // calendar notice in the URL (expired_calendar, big_gap_in_service, ...) marks the field at fault; route Info
  // marks the route field a route notice names (and shows it when the table does not). Every mark
  // is a [data-notice-highlight="<code>"] element with a bar or ring in the severity's colour, an
  // icon named "<Severity>: <Code title>", and nothing that changes on hover.
  const { calendarFeedZip } = await import("./helpers/calendar-feed.mjs")

  const calendarSession = async () => {
    const zip = join(outDir, "calendar.zip")
    await writeFile(zip, await calendarFeedZip())
    const { page, context } = await openApp()
    await upload(page, zip)
    await waitForApp(page)
    return { page, context }
  }

  // Every visible mark on the page: its code, the field it is on, its text, its icon's name, whether it
  // is inside the viewport, and the contrast (>= 3 needed) of its edge (left border or ring) and its
  // icon against what is behind them.
  const marksOnScreen = (page) =>
    page.evaluate(() => {
      const parse = (c) => {
        const m = c.match(/rgba?\(([^)]+)\)/)
        if (!m) return null
        const [r, g, b, a = 1] = m[1]
          .split(/[ ,/]+/)
          .filter(Boolean)
          .map(Number)
        return [r, g, b, a]
      }
      const lum = ([r, g, b]) => {
        const f = (v) => ((v /= 255) <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
        return 0.2126 * f(r) + 0.7152 * f(g) + 0.0722 * f(b)
      }
      const ratio = (a, b) => {
        const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p)
        return Math.round(((x + 0.05) / (y + 0.05)) * 100) / 100
      }
      const blend = (top, under) => [0, 1, 2].map((i) => top[i] * top[3] + under[i] * (1 - top[3]))
      const behind = (el) => {
        const layers = []
        for (let node = el; node; node = node.parentElement) {
          const bg = parse(getComputedStyle(node).backgroundColor)
          if (bg && bg[3] > 0) layers.push(bg)
        }
        let colour = [255, 255, 255]
        for (const layer of layers.reverse()) colour = blend(layer, colour)
        return colour
      }
      const shown = (el) => {
        const rect = el.getBoundingClientRect()
        const style = getComputedStyle(el)
        return rect.width > 0 && rect.height > 0 && style.visibility !== "hidden"
      }
      return [...document.querySelectorAll("[data-notice-highlight]")].filter(shown).map((el) => {
        const rect = el.getBoundingClientRect()
        const edgeEl = el.tagName === "TR" ? el.cells[0] : el
        const style = getComputedStyle(edgeEl)
        const bar = parse(style.borderLeftColor)
        const ring = parse((style.boxShadow.match(/rgba?\([^)]+\)/) ?? [""])[0])
        const edge = parseFloat(style.borderLeftWidth) >= 3 ? bar : ring
        const icon = el.querySelector('[role="img"]')
        const iconColour = icon ? parse(getComputedStyle(icon).color) : null
        return {
          code: el.getAttribute("data-notice-highlight"),
          field: el.getAttribute("data-calendar-field") ?? el.getAttribute("data-field"),
          date:
            el.querySelector("[data-exception-date]")?.getAttribute("data-exception-date") ?? null,
          text: el.innerText.replace(/\s+/g, " ").trim(),
          icon: icon?.getAttribute("aria-label") ?? null,
          barWidth: parseFloat(style.borderLeftWidth),
          ringShadow: style.boxShadow,
          edgeContrast: edge ? ratio(edge, behind(edgeEl)) : null,
          iconContrast: iconColour ? ratio(iconColour, behind(icon)) : null,
          inView:
            rect.top >= 0 &&
            rect.left >= 0 &&
            rect.bottom <= innerHeight &&
            rect.right <= innerWidth,
        }
      })
    })

  // The Calendar strip on screen: its text, its fields' text, the weekdays that run.
  const readStrip = (page) =>
    page
      .locator("[data-service-calendar]:visible")
      .first()
      .evaluate((el) => {
        const field = (name) =>
          el
            .querySelector(`[data-calendar-field="${name}"]`)
            ?.innerText.replace(/\s+/g, " ")
            .trim() ?? null
        const time = (name) => {
          const t = el.querySelector(`[data-calendar-field="${name}"] time`)
          return t ? { datetime: t.getAttribute("datetime"), title: t.getAttribute("title") } : null
        }
        const rect = el.getBoundingClientRect()
        const banner = el.previousElementSibling
        return {
          text: el.innerText.replace(/\s+/g, " ").trim(),
          datesOnly: el.getAttribute("data-dates-only"),
          start: field("start_date"),
          end: field("end_date"),
          startTime: time("start_date"),
          endTime: time("end_date"),
          runs: [...el.querySelectorAll("[data-runs]")].map(
            (day) => `${day.getAttribute("data-calendar-field")}:${day.getAttribute("data-runs")}`,
          ),
          dates: [...el.querySelectorAll("[data-exception-date]")]
            .filter((d) => d.getBoundingClientRect().width > 0)
            .map((d) => d.getAttribute("data-exception-date")),
          toggle: (() => {
            const button = [...el.querySelectorAll("button")].find((b) =>
              b.textContent.trim().endsWith("dates"),
            )
            return button
              ? { text: button.textContent.trim(), expanded: button.getAttribute("aria-expanded") }
              : null
          })(),
          height: Math.round(rect.height),
          width: Math.round(rect.width),
          bannerText: banner?.innerText.replace(/\s+/g, " ").trim() ?? null,
          next: el.nextElementSibling?.hasAttribute("data-validation-status") ?? false,
          overflow: [document.documentElement.scrollWidth, innerWidth],
        }
      })

  const noMarks = async (page, why) => {
    await page.waitForTimeout(800)
    const marks = await marksOnScreen(page)
    assert.deepEqual(marks, [], `${why}: nothing is marked`)
  }

  // The four looks of a marked landing: 1280 and 390 px, light and dark. Each is checked: the marks
  // are inside the viewport, their edge and icon have >= 3:1 against what is behind them, the page
  // does not scroll sideways.
  const markShots = async (s, page, name, expectCount, record) => {
    for (const dark of [false, true]) {
      await setTheme(page, dark)
      for (const [width, height] of [
        [1280, 900],
        [390, 844],
      ]) {
        await page.setViewportSize({ width, height })
        await page.waitForTimeout(500)
        // The first mark in the middle of the screen (the notice's warning above it can push it to
        // the bottom edge at 390, the next mark below it): the marks fit on screen together.
        await page
          .locator("[data-notice-highlight]:visible")
          .first()
          .evaluate((el) => el.scrollIntoView({ block: "center" }))
          .catch(() => {})
        const look = `${dark ? "dark" : "light"} ${width}`
        const marks = await marksOnScreen(page)
        record[look] = marks
        assert.equal(
          marks.length,
          expectCount,
          `${look}: ${expectCount} marks, got ${marks.length}`,
        )
        for (const mark of marks) {
          assert.ok(
            mark.edgeContrast >= 3,
            `${look}: ${mark.field} edge contrast ${mark.edgeContrast}`,
          )
          assert.ok(
            mark.iconContrast >= 3,
            `${look}: ${mark.field} icon contrast ${mark.iconContrast}`,
          )
          assert.ok(mark.icon, `${look}: ${mark.field} has an icon with a name`)
          assert.ok(mark.inView, `${look}: ${mark.field} is in view`)
        }
        const overflow = await page.evaluate(() => [
          document.documentElement.scrollWidth,
          innerWidth,
        ])
        assert.ok(overflow[0] <= overflow[1], `${look}: sideways scroll ${overflow}`)
        await s.shot(page, `${name}-${width}-${dark ? "dark" : "light"}`, undefined, true)
      }
    }
    await setTheme(page, false)
    await page.setViewportSize({ width: 1280, height: 900 })
  }

  // Hover over a mark changes no colour: text, background, border and ring stay as they were.
  const markHoverKeepsLook = async (page) => {
    const mark = page.locator("[data-notice-highlight]:visible").first()
    const read = () =>
      mark.evaluate((el) => {
        // A table row paints its own background (hover:bg-muted): read the row and its cells.
        const els = el.tagName === "TR" ? [el, ...el.cells] : [el]
        return els
          .map((node) => {
            const style = getComputedStyle(node)
            return [
              style.color,
              style.backgroundColor,
              style.borderLeftColor,
              style.boxShadow,
              style.textDecorationLine,
            ].join("|")
          })
          .join(" // ")
      })
    await page.mouse.move(2, 2)
    const idle = await read()
    await mark.hover()
    await page.waitForTimeout(250)
    assert.equal(await read(), idle, "hover over a mark changes no colour")
    await page.mouse.move(2, 2)
  }

  const storedNoticeFor = async (page, code, key, id) =>
    (await storedNotices(page)).find((notice) => notice.code === code && notice.fields[key] === id)

  await scenario(
    "73 a calendar notice lands on the service tab: the Calendar strip shows the service's dates and the field at fault is marked",
    async (s) => {
      const d = (s.entry.data = {})
      const { page, context } = await calendarSession()
      try {
        // ---- expired_calendar: the end date, marked "Ended 30 Jun 2026" -----------------------
        {
          const code = "expired_calendar"
          // Its preview on the Validation page: the rows, or the service's calendar, one at a time.
          {
            await openPreview(page, code, 0)
            const preview = noticeTable(page, code).getByTestId("notice-preview")
            await preview.getByTestId("notice-view-calendar").waitFor({ timeout: 60_000 })
            const view = () =>
              preview.evaluate((el) => ({
                view: el.querySelector("[data-testid=notice-panel]")?.getAttribute("data-view"),
                tabs: [...el.querySelectorAll("[role=tab]")].map((tab) => tab.textContent.trim()),
                strips: [...el.querySelectorAll("[data-service-calendar]")].filter(
                  (strip) => strip.getBoundingClientRect().height > 0,
                ).length,
                tables: [...el.querySelectorAll("table")].filter(
                  (table) => table.getBoundingClientRect().height > 0,
                ).length,
              }))
            d.expiredPreview = { table: await view() }
            assert.deepEqual(d.expiredPreview.table.tabs, ["Table", "Calendar"])
            assert.equal(d.expiredPreview.table.view, "table")
            assert.equal(d.expiredPreview.table.strips, 0, "the calendar waits behind its tab")
            assert.ok(d.expiredPreview.table.tables >= 1, "the rows")
            await preview.getByTestId("notice-view-calendar").click()
            await preview.locator("[data-service-calendar]").first().waitFor({ timeout: 30_000 })
            d.expiredPreview.calendar = await view()
            assert.equal(d.expiredPreview.calendar.strips, 1, "the service's calendar")
            assert.equal(d.expiredPreview.calendar.tables, 0, "the rows wait behind their tab")
            await s.shot(page, "73-preview-calendar")
          }
          const { href, url } = await arriveFrom(
            page,
            code,
            "service:SV_OLD",
            "/routes/service?selectedRouteId=R1&selectedServiceId=SV_OLD",
          )
          d.expiredHref = href
          assert.equal(url.pathname, "/routes/service")
          assert.equal(url.searchParams.get("selectedServiceId"), "SV_OLD")
          assert.equal(url.searchParams.get("noticeCode"), code)
          await landed(page, /SERVICE SV_OLD/)
          await page.locator("[data-service-calendar]:visible").first().waitFor({ timeout: 60_000 })
          const strip = (d.expired = await readStrip(page))
          // The section under it is closed on arrival, one line; opened, the notice is its error line.
          const section = async () =>
            page
              .locator("[data-validation-status]:visible")
              .first()
              .evaluate((el) => ({
                expanded: el.querySelector("button[aria-expanded]")?.getAttribute("aria-expanded"),
                strips: el.querySelectorAll("[data-service-calendar]").length,
                tables: el.querySelectorAll("table").length,
                height: Math.round(el.getBoundingClientRect().height),
              }))
          d.expiredSection = { arrival: await section() }
          assert.equal(d.expiredSection.arrival.expanded, "false", "closed on arrival")
          assert.ok(
            d.expiredSection.arrival.height <= 48,
            `one line: ${d.expiredSection.arrival.height}px`,
          )
          d.expiredSection.warning = await readLandingWarning(page)
          assert.equal(d.expiredSection.warning.title, codeTitleOf(code))
          assert.equal(d.expiredSection.warning.more, 0, "just the notice's line")
          d.expiredSection.open = await section()
          assert.equal(d.expiredSection.open.strips, 0, "no second calendar strip")
          assert.equal(d.expiredSection.open.tables, 0, "no rows")
          assert.ok(
            d.expiredSection.open.height <= 120,
            `the section: ${d.expiredSection.open.height}px`,
          )
          assert.match(strip.start, /^Start 1 Jan 2026$/)
          assert.deepEqual(strip.startTime, {
            datetime: "2026-01-01",
            title: "GTFS value 20260101",
          })
          assert.match(strip.end, /^Ended 30 Jun 2026$/)
          assert.deepEqual(strip.endTime, { datetime: "2026-06-30", title: "GTFS value 20260630" })
          assert.deepEqual(strip.runs, [
            "monday:true",
            "tuesday:true",
            "wednesday:true",
            "thursday:true",
            "friday:true",
            "saturday:true",
            "sunday:true",
          ])
          assert.match(strip.bannerText, /SV_OLD/, "the strip is right under the service banner")
          assert.equal(strip.next, true, "and right above the validation status")
          assert.ok(strip.height <= 110, `one or two lines at 1280: ${strip.height}px`)
          const marks = (d.expiredMarks = await marksOnScreen(page))
          assert.equal(marks.length, 1, JSON.stringify(marks))
          assert.equal(marks[0].code, code)
          assert.equal(marks[0].field, "end_date")
          assert.match(marks[0].text, /^Ended 30 Jun 2026$/)
          assert.equal(marks[0].icon, "Warning: Expired calendar")
          assert.equal(marks[0].inView, true)
          await markHoverKeepsLook(page)
          await markShots(s, page, "73-expired", 1, (d.looks = {}))

          // ---- the user's selection: another service, the marks leave -------------------------
          // The banner's x clears the selection and shows the services table again.
          await page
            .locator("[data-service-calendar]")
            .first()
            .evaluate((el) => el.previousElementSibling.querySelector("button").click())
          await page
            .getByRole("row", { name: /SV_FEW/ })
            .first()
            .click({ timeout: 15_000 })
          await page.waitForFunction(() =>
            /SV_FEW/.test(
              document.querySelector("[data-service-calendar]")?.previousElementSibling
                ?.innerText ?? "",
            ),
          )
          await noMarks(page, "another service is selected")
          d.few = await readStrip(page)
          assert.match(d.few.start, /^Start 1 Jan 2026$/)
          assert.match(d.few.end, /^End 31 Dec 2027$/, "not marked: End, not Ended")
          assert.deepEqual(d.few.dates.sort(), ["20261225", "20261227"])
          assert.equal(d.few.toggle, null, "two exception dates are shown, nothing to fold")
          assert.match(d.few.text, /Added \(1\) 27 Dec 2026/)
          assert.match(d.few.text, /Removed \(1\) 25 Dec 2026/)
          assert.ok(d.few.height <= 110, `SV_FEW strip ${d.few.height}px`)
        }

        // ---- a code the service has no notice of, a bad code: nothing marked, nothing thrown ----
        {
          const errors = result.errors.length
          await nav(
            page,
            "/routes/service?selectedRouteId=R1&selectedServiceId=SV_OLD&noticeCode=route_color_contrast&noticeSubject=service:SV_OLD",
          )
          await page.locator("[data-service-calendar]:visible").first().waitFor()
          await noMarks(page, "a foreign noticeCode")
          await nav(
            page,
            "/routes/service?selectedRouteId=R1&selectedServiceId=SV_OLD&noticeCode=Bad%20code!&noticeSubject=service:SV_OLD",
          )
          await noMarks(page, "a malformed noticeCode")
          await nav(
            page,
            "/routes/service?selectedRouteId=R1&selectedServiceId=SV_OLD&noticeCode=expired_calendar&noticeSubject=service:SV_NODAY",
          )
          await noMarks(page, "a notice about another service")
          assert.equal(result.errors.length, errors, "no page error")
        }

        // ---- a service made only of calendar_dates.txt: first and last date, and it says so ----
        // (The validation extension this suite uses reports no expired_calendar for a dates-only
        // service, so it is opened by the service id; nothing is marked, nothing is at fault.)
        {
          await nav(page, "/routes/service?selectedRouteId=R1&selectedServiceId=SV_DATES")
          await landed(page, /SERVICE SV_DATES/)
          await page.locator("[data-service-calendar]:visible").first().waitFor()
          const strip = (d.datesOnly = await readStrip(page))
          assert.equal(strip.datesOnly, "true")
          assert.match(strip.start, /^First date 5 Jan 2026$/)
          assert.match(strip.end, /^Last date 30 Jun 2026$/)
          assert.match(strip.text, /Dates only: no calendar\.txt row/)
          assert.deepEqual(strip.runs, [], "no weekdays for a dates-only service")
          assert.deepEqual(strip.dates.sort(), ["20260105", "20260630"])
          await noMarks(page, "no notice linked")
          await s.shot(page, "73-dates-only-1280", undefined, true)
        }

        // ---- big_gap_in_service: the gap's two dates; more than six exceptions are folded ------
        {
          const code = "big_gap_in_service"
          const notice = await storedNoticeFor(page, code, "serviceId", "SV_EXC")
          assert.ok(notice, "the validator reports a gap in SV_EXC")
          d.gapNotice = notice.fields
          await arriveFrom(
            page,
            code,
            "service:SV_EXC",
            "/routes/service?selectedRouteId=R1&selectedServiceId=SV_EXC",
          )
          await landed(page, /SERVICE SV_EXC/)
          await page.locator("[data-service-calendar]:visible").first().waitFor()
          let strip = (d.gap = await readStrip(page))
          assert.match(strip.text, /2 added, 16 removed/)
          // More than six dates are folded, but some inside the gap are marked: they open on arrival.
          assert.deepEqual(strip.toggle, { text: "Hide dates", expanded: "true" })
          assert.equal(strip.dates.length, 18)
          const marks = (d.gapMarks = await marksOnScreen(page))
          const gapMark = marks.filter((mark) => mark.field === "gap")
          assert.equal(gapMark.length, 1)
          assert.equal(gapMark[0].code, code)
          const month = (digits) => {
            const [y, m, day] = [digits.slice(0, 4), digits.slice(5, 7), digits.slice(8, 10)]
            return `${Number(day)} ${["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(m) - 1]} ${y}`
          }
          assert.ok(gapMark[0].text.includes(month(notice.fields.gapStartDate)), gapMark[0].text)
          assert.ok(gapMark[0].text.includes(month(notice.fields.gapEndDate)), gapMark[0].text)
          assert.ok(
            gapMark[0].text.includes(`${notice.fields.gapDurationDays} days`),
            gapMark[0].text,
          )
          assert.equal(gapMark[0].icon, "Info: Big gap in service")
          // The removed dates inside the gap (every weekday of 2-20 March) are marked, no other date is.
          const inGap = marks.filter((mark) => mark.field === "exception_date")
          const weekdays = []
          for (let day = 2; day <= 20; day++) {
            const weekday = new Date(Date.UTC(2026, 2, day)).getUTCDay()
            if (weekday >= 1 && weekday <= 5) weekdays.push(`202603${String(day).padStart(2, "0")}`)
          }
          assert.deepEqual(inGap.map((mark) => mark.date).sort(), weekdays)
          assert.equal(marks.length, 1 + weekdays.length, "the gap and its dates, nothing else")
          assert.ok(!inGap.some((mark) => mark.date === "20261225"), "25 Dec is outside the gap")
          await s.shot(page, "73-gap-open-1280", undefined, true)
          // The page's strip, not the one in the notice's details below it.
          await page
            .locator("[data-service-calendar]:visible")
            .first()
            .getByRole("button", { name: "Hide dates" })
            .click()
          strip = d.gapFolded = await readStrip(page)
          assert.deepEqual(strip.toggle, { text: "Show dates", expanded: "false" })
          assert.deepEqual(strip.dates, [])
          assert.match(strip.text, /2 added, 16 removed/, "folded to a count")
          assert.equal(
            (await marksOnScreen(page)).length,
            1,
            "only the gap while the dates are folded",
          )
          await s.shot(page, "73-gap-folded-1280", undefined, true)
          // The page's strip, not the one in the notice's details below it.
          await page
            .locator("[data-service-calendar]:visible")
            .first()
            .getByRole("button", { name: "Show dates" })
            .click()
          await page.setViewportSize({ width: 390, height: 844 })
          await page.waitForTimeout(400)
          d.gap390 = await readStrip(page)
          assert.ok(d.gap390.overflow[0] <= d.gap390.overflow[1], "no sideways scroll at 390")
          await s.shot(page, "73-gap-open-390", undefined, true)
          // The page's strip, not the one in the notice's details below it.
          await page
            .locator("[data-service-calendar]:visible")
            .first()
            .getByRole("button", { name: "Hide dates" })
            .click()
          await s.shot(page, "73-gap-folded-390", undefined, true)
          await page.setViewportSize({ width: 1280, height: 900 })
        }

        // ---- no active day: the weekdays; a row-level notice: the weekday it names -------------
        {
          const code = "service_has_no_active_day_of_the_week"
          await arriveFrom(
            page,
            code,
            "service:SV_NODAY",
            "/routes/service?selectedRouteId=R1&selectedServiceId=SV_NODAY",
          )
          await landed(page, /SERVICE SV_NODAY/)
          await page.locator("[data-service-calendar]:visible").first().waitFor()
          const strip = (d.noDay = await readStrip(page))
          assert.ok(
            strip.runs.every((day) => day.endsWith(":false")),
            strip.runs.join(),
          )
          assert.match(strip.text, /on no day of the week/)
          const marks = await marksOnScreen(page)
          assert.deepEqual(
            marks.map((mark) => [mark.code, mark.field]),
            [[code, "weekdays"]],
          )
          await markShots(s, page, "73-no-day", 1, (d.noDayLooks = {}))
        }
        {
          const code = "unexpected_enum_value"
          await arriveFrom(
            page,
            code,
            "service:SV_ENUM",
            "/routes/service?selectedRouteId=R1&selectedServiceId=SV_ENUM",
          )
          await landed(page, /SERVICE SV_ENUM/)
          await page.locator("[data-service-calendar]:visible").first().waitFor()
          const marks = (d.enum = await marksOnScreen(page))
          assert.deepEqual(
            marks.map((mark) => [mark.code, mark.field]),
            [[code, "monday"]],
          )
          const strip = await readStrip(page)
          assert.ok(strip.runs.includes("monday:false"), "monday = 2 is not 1: it does not run")
          assert.ok(strip.runs.includes("tuesday:true"))
          await s.shot(page, "73-weekday-1280", undefined, true)
        }
      } finally {
        await context.close()
      }

      // ---- the user's case: the NYC Subway feed, expired_calendar for service ASP26GEN-1038-Sunday-00_C41
      const nyc = env.GTFS_NYC_SUBWAY_ZIP
      if (!nyc) {
        s.entry.notes = "NYC Subway part skipped: GTFS_NYC_SUBWAY_ZIP is not set"
        return
      }
      const session = await openApp()
      try {
        const { page } = session
        await upload(page, nyc)
        await waitForApp(page)
        const service = "ASP26GEN-1038-Sunday-00_C41"
        const code = "expired_calendar"
        const notice = await storedNoticeFor(page, code, "serviceId", service)
        assert.ok(notice, `the validator reports ${code} for ${service}`)
        const { url } = await arriveFrom(
          page,
          code,
          `service:${service}`,
          `/routes/service?selectedRouteId=%221%22&selectedServiceId=${service}`,
        )
        assert.equal(url.pathname, "/routes/service")
        assert.match(
          url.searchParams.get("selectedRouteId"),
          /^"?1"?$/,
          "route 1 (a numeric id is a JSON string in the URL)",
        )
        assert.equal(url.searchParams.get("selectedServiceId"), service)
        await landed(page, new RegExp(`SERVICE ${service}`), 180_000)
        await page.locator("[data-service-calendar]:visible").first().waitFor({ timeout: 60_000 })
        const strip = (d.nyc = await readStrip(page))
        d.nycMarks = await marksOnScreen(page)
        assert.match(strip.start, /^Start \d{1,2} [A-Z][a-z]{2} \d{4}$/)
        assert.match(strip.end, /^Ended \d{1,2} [A-Z][a-z]{2} \d{4}$/)
        assert.deepEqual(
          strip.runs.filter((day) => day.endsWith(":true")),
          ["sunday:true"],
        )
        assert.equal(d.nycMarks.length, 1)
        assert.equal(d.nycMarks[0].field, "end_date")
        assert.equal(d.nycMarks[0].code, code)
        assert.equal(d.nycMarks[0].inView, true)
        assert.match(d.nycMarks[0].text, /^Ended \d{1,2} [A-Z][a-z]{2} \d{4}$/)
        await markShots(s, page, "73-nyc", 1, (d.nycLooks = {}))

        // ---- the same feed's Saturday service: a gap, and the removed dates inside it ----------
        const saturday = "ASP26GEN-1039-Saturday-00_C63"
        const gapCode = "big_gap_in_service"
        const gap = await storedNoticeFor(page, gapCode, "serviceId", saturday)
        assert.ok(gap, `the validator reports ${gapCode} for ${saturday}`)
        d.nycGap = gap.fields
        await arriveFrom(
          page,
          gapCode,
          `service:${saturday}`,
          `/routes/service?selectedRouteId=%221%22&selectedServiceId=${saturday}`,
        )
        await landed(page, new RegExp(`SERVICE ${saturday}`), 180_000)
        await page.locator("[data-service-calendar]:visible").first().waitFor({ timeout: 60_000 })
        const satStrip = (d.nycSat = await readStrip(page))
        const satMarks = (d.nycSatMarks = await marksOnScreen(page))
        assert.equal(satMarks.filter((mark) => mark.field === "gap").length, 1)
        assert.deepEqual(
          satMarks.filter((mark) => mark.field === "exception_date").map((mark) => mark.date),
          ["20260530", "20260606"],
          "30 May and 6 Jun are the removed dates inside the gap",
        )
        assert.ok(satStrip.dates.includes("20260530"), "the dates are listed (unfolded) on arrival")
        await s.shot(page, "73-nyc-saturday-1280", undefined, true)
      } finally {
        await session.context.close()
      }
    },
  )

  await scenario(
    "74 a route notice lands on route Info and marks the route field it names (shown read-only when the table does not show it)",
    async (s) => {
      const d = (s.entry.data = {})
      const { page, context } = await calendarSession()
      try {
        const rows = (page) =>
          page
            .locator("tbody tr[data-field]")
            .evaluateAll((trs) =>
              trs.map((tr) => [
                tr.getAttribute("data-field"),
                tr.innerText.replace(/\s+/g, " ").trim(),
              ]),
            )

        // ---- no link: Info as it was -------------------------------------------------------
        await nav(page, "/routes/info?selectedRouteId=R1")
        await landed(page, /Route ID:? ?R1\b/)
        d.plain = await rows(page)
        assert.deepEqual(
          d.plain.map(([key]) => key),
          [
            "route_id",
            "route_name",
            "route_type_name",
            "stop_count",
            "station_count",
            "trip_count",
          ],
        )
        await noMarks(page, "no notice linked")

        // ---- invalid_color: the Color row, with the value that is wrong -------------------------
        {
          const code = "invalid_color"
          const notice = (await storedNotices(page)).find((n) => n.code === code)
          assert.ok(notice, "the validator reports invalid_color for R1")
          const { url } = await arriveFrom(
            page,
            code,
            "route:R1",
            "/routes/info?selectedRouteId=R1",
          )
          assert.match(url.pathname, /^\/routes\/(route\/R1|info)/)
          await landed(page, /Route ID:? ?R1\b/)
          await page.locator("tr[data-field]:visible").first().waitFor()
          d.colour = await rows(page)
          assert.deepEqual(
            d.colour.map(([key]) => key),
            [
              "route_id",
              "route_name",
              "route_color",
              "route_type_name",
              "stop_count",
              "station_count",
              "trip_count",
            ],
          )
          const marks = (d.colourMarks = await marksOnScreen(page))
          assert.equal(marks.length, 1, JSON.stringify(marks))
          assert.equal(marks[0].code, code)
          assert.equal(marks[0].field, "route_color")
          assert.match(marks[0].text, /^Color .*Invalid color FF00$/)
          const label = { ERROR: "Error", WARNING: "Warning", INFO: "Info" }[notice.severity]
          assert.equal(marks[0].icon, `${label}: Invalid color`)
          assert.equal(marks[0].inView, true)
          await markHoverKeepsLook(page)
          await setTheme(page, true)
          await markHoverKeepsLook(page)
          await setTheme(page, false)
          await markShots(s, page, "74-colour", 1, (d.colourLooks = {}))
        }

        // ---- route_short_name_too_long on R2; route_color_contrast marks both colours on R3 ------
        {
          const code = "route_short_name_too_long"
          await arriveFrom(page, code, "route:R2", "/routes/info?selectedRouteId=R2")
          await landed(page, /Route ID:? ?R2\b/)
          await page.locator("tr[data-field]:visible").first().waitFor()
          const marks = (d.shortMarks = await marksOnScreen(page))
          assert.deepEqual(
            marks.map((mark) => [mark.code, mark.field]),
            [[code, "route_short_name"]],
          )
          assert.match(marks[0].text, /^Short Name .*ABCDEFGHIJKLM$/)
          await s.shot(page, "74-short-name-1280", undefined, true)
        }
        {
          const code = "route_color_contrast"
          await arriveFrom(page, code, "route:R3", "/routes/info?selectedRouteId=R3")
          await landed(page, /Route ID:? ?R3\b/)
          await page.locator("tr[data-field]:visible").first().waitFor()
          const marks = (d.contrastMarks = await marksOnScreen(page))
          assert.deepEqual(
            marks.map((mark) => [mark.code, mark.field]),
            [
              [code, "route_color"],
              [code, "route_text_color"],
            ],
          )
          await markShots(s, page, "74-contrast", 2, (d.contrastLooks = {}))
        }

        // ---- the marks leave with the selection; a foreign or bad code marks nothing ------------
        {
          const errors = result.errors.length
          await nav(
            page,
            "/routes/info?selectedRouteId=R2&noticeCode=route_color_contrast&noticeSubject=route:R3",
          )
          await landed(page, /Route ID:? ?R2\b/)
          await noMarks(page, "another route is selected")
          await nav(
            page,
            "/routes/info?selectedRouteId=R1&noticeCode=route_short_name_too_long&noticeSubject=route:R1",
          )
          await landed(page, /Route ID:? ?R1\b/)
          await noMarks(page, "a code R1 has no notice of")
          await nav(
            page,
            "/routes/info?selectedRouteId=R1&noticeCode=Bad%20code!&noticeSubject=route:R1",
          )
          await noMarks(page, "a malformed noticeCode")
          d.afterRows = await rows(page)
          assert.equal(d.afterRows.length, 6, "Info is back to its six rows")
          assert.equal(result.errors.length, errors, "no page error")
        }
      } finally {
        await context.close()
      }
    },
  )
  await scenario(
    "74b route notices on every routes.txt column: Info shows the field at fault, with the feed's value when the route lacks it",
    async (s) => {
      const d = (s.entry.data = {})
      const { routesFeedZip } = await import("./helpers/routes-feed.mjs")
      const zip = join(outDir, "routes.zip")
      await writeFile(zip, await routesFeedZip())
      // routes.txt of the feed, by csvRowNumber - 2.
      const routeAt = [
        "R_DUP",
        "R_DUP",
        "R_FK",
        "R_WS",
        "R_TYPE",
        "R_URL",
        "R_COLOR",
        "R_SORT",
        "R_CONT",
      ]
      // Arrives at the route's Info with the notice in the URL (it was the notice's Open link).
      const openRoute = async (page, code, routeId) => {
        await arriveFrom(page, code, `route:${routeId}`, `/routes/info?selectedRouteId=${routeId}`)
        await landed(page, new RegExp(`Route ID:? ?${routeId}\\b`))
        await page.locator("tr[data-field]:visible").first().waitFor()
      }
      // The marked rows on screen: column -> its text, whether its value is the feed's, its note.
      const markedRows = (page) =>
        page.locator("tr[data-notice-highlight]").evaluateAll((trs) =>
          Object.fromEntries(
            trs.map((tr) => [
              tr.getAttribute("data-field"),
              {
                text: tr.innerText.replace(/\s+/g, " ").trim(),
                source: tr.getAttribute("data-value-source") ?? "route",
                feedNote: tr.querySelector("[data-feed-note]")?.innerText ?? null,
                value: tr.cells[tr.cells.length - 1].innerText.trim(),
              },
            ]),
          ),
        )
      const { page, context } = await openApp()
      try {
        await upload(page, zip)
        await waitForApp(page)
        const stored = (await storedNotices(page)).filter((n) => n.filename === "routes.txt")
        d.stored = stored.map(
          (n) => `${n.code} row ${n.row} ${n.fields.fieldName}=${n.fields.fieldValue}`,
        )
        // What this validation build reports on the feed's routes.txt (every row-level notice with a
        // field and a value must land on a marked row with that value on screen).
        const named = stored.filter((n) => n.fields.fieldName)
        const columns = new Set(named.map((n) => n.fields.fieldName))
        for (const column of [
          "route_color",
          "route_url",
          "route_sort_order",
          "route_type",
          "continuous_pickup",
          "continuous_drop_off",
        ]) {
          assert.ok(columns.has(column), `the validator reports a notice on routes.txt ${column}`)
        }
        d.rows = {}
        for (const [code, routeId] of [
          ...new Set(named.map((n) => `${n.code}|${routeAt[n.row - 2]}`)),
        ].map((key) => key.split("|"))) {
          await openRoute(page, code, routeId)
          const mine = named.filter((n) => n.code === code && routeAt[n.row - 2] === routeId)
          const rows = (d.rows[`${code} ${routeId}`] = await markedRows(page))
          // Every named column is a marked row, and shows the notice's value.
          for (const notice of mine) {
            const column =
              notice.fields.fieldName === "route_type" ? "route_type_name" : notice.fields.fieldName
            const row = rows[column]
            assert.ok(row, `${code} on ${routeId}: ${column} is marked (${Object.keys(rows)})`)
            if (notice.fields.fieldName === "route_type") {
              assert.match(
                row.text,
                new RegExp(`routes\\.txt route_type: ${notice.fields.fieldValue}`),
              )
            } else {
              assert.ok(
                row.value.includes(String(notice.fields.fieldValue)),
                `${code} on ${routeId}: ${column} shows ${notice.fields.fieldValue}, shows "${row.value}"`,
              )
            }
          }
          assert.deepEqual(
            Object.keys(rows).sort(),
            mine
              .map((n) =>
                n.fields.fieldName === "route_type" ? "route_type_name" : n.fields.fieldName,
              )
              .sort(),
            `${code} on ${routeId}: the marked rows`,
          )
          const marks = await marksOnScreen(page)
          assert.equal(marks.length, mine.length)
          for (const mark of marks) assert.equal(mark.code, code)
        }
        // The case the Info table cannot read from the database: continuous_pickup 7 on R_CONT.
        await openRoute(page, "unexpected_enum_value", "R_CONT")
        const cont = (d.cont = await markedRows(page))
        assert.equal(cont.continuous_pickup.value, "7")
        assert.equal(
          cont.continuous_pickup.source,
          "feed",
          "a column no query reads: the feed's value",
        )
        assert.match(cont.continuous_pickup.feedNote, /Value from the feed file \(routes\.txt\)/)
        assert.equal(cont.continuous_drop_off.value, "8")
        assert.match(cont.continuous_pickup.text, /^Continuous Pickup .*Unexpected enum value.*7$/)
        await markShots(s, page, "74b-continuous", 2, (d.contLooks = {}))
        // Info with no link: back to its six rows.
        await nav(page, "/routes/info?selectedRouteId=R_CONT")
        await landed(page, /Route ID:? ?R_CONT\b/)
        await noMarks(page, "no notice linked")
        assert.equal(await page.locator("tr[data-field]").count(), 6)
      } finally {
        await context.close()
      }

      // ---- the fixture of the sweep: stoptimes-continuous+, route R4 has continuous_pickup=7 -------
      const fixture = env.GTFS_CONTINUOUS_ZIP
      if (!fixture) {
        s.entry.notes = "stoptimes-continuous+ part skipped: GTFS_CONTINUOUS_ZIP is not set"
        return
      }
      const session = await openApp()
      try {
        const { page } = session
        await upload(page, fixture)
        await waitForApp(page)
        const notice = (await storedNotices(page)).find(
          (n) => n.code === "unexpected_enum_value" && n.fields.fieldName === "continuous_pickup",
        )
        assert.ok(notice, "the validator reports continuous_pickup on routes.txt")
        assert.equal(String(notice.fields.fieldValue), "7")
        await arriveFrom(
          page,
          "unexpected_enum_value",
          "route:R4",
          "/routes/info?selectedRouteId=R4",
        )
        await landed(page, /Route ID:? ?R4\b/)
        await page.locator("tr[data-field]:visible").first().waitFor()
        const rows = (d.r4 = await markedRows(page))
        assert.deepEqual(Object.keys(rows), ["continuous_pickup"])
        assert.equal(rows.continuous_pickup.value, "7")
        assert.equal(rows.continuous_pickup.source, "feed")
        assert.match(rows.continuous_pickup.feedNote, /Value from the feed file/)
        const marks = await marksOnScreen(page)
        assert.deepEqual(
          marks.map((mark) => [mark.code, mark.field, mark.inView]),
          [["unexpected_enum_value", "continuous_pickup", true]],
        )
        await s.shot(page, "74b-r4-1280", undefined, true)
      } finally {
        await session.context.close()
      }
    },
  )
  await scenario(
    "74c a service no trip uses: /routes/service?selectedServiceId=<id> with no route shows the service's panel (title, calendar strip with its marks, status listing the notice, the note)",
    async (s) => {
      const d = (s.entry.data = {})
      const { unusedServiceZip } = await import("./helpers/calendar-feed.mjs")
      const zip = join(outDir, "unused-service.zip")
      await writeFile(zip, await unusedServiceZip())
      const { page, context } = await openApp()
      try {
        await upload(page, zip)
        await waitForApp(page)
        const stored = await storedNotices(page)
        for (const [code, id] of [
          ["expired_calendar", "SV_UNUSED"],
          ["big_gap_in_service", "SV_UNUSED_GAP"],
        ]) {
          assert.ok(
            stored.some((n) => n.code === code && n.fields.serviceId === id),
            `the validator reports ${code} for ${id}`,
          )
        }
        const open = async (id, code, subject = `service%3A${id}`) => {
          await nav(
            page,
            `/routes/service?selectedServiceId=${id}&noticeCode=${code}&noticeSubject=${subject}`,
          )
          await page.waitForTimeout(500)
          assert.equal(new URL(page.url()).pathname, "/routes/service", "no redirect away")
        }
        const panel = async () => {
          await page.locator("[data-service-panel]:visible").waitFor({ timeout: 60_000 })
          await page.locator("[data-service-calendar]:visible").first().waitFor({ timeout: 60_000 })
          return page.locator("[data-service-panel]:visible").evaluate((el) => ({
            title: el.querySelector("h2")?.innerText.trim() ?? null,
            note: el.querySelector("[data-service-note]")?.innerText.trim() ?? null,
            id: el.getAttribute("data-service-panel"),
          }))
        }

        // ---- expired_calendar: the end date marked, the status listing the notice ---------------
        {
          const code = "expired_calendar"
          await open("SV_UNUSED", code)
          d.expired = await panel()
          assert.equal(d.expired.title, "Service SV_UNUSED")
          assert.equal(d.expired.id, "SV_UNUSED")
          assert.equal(d.expired.note, "No trip uses this service")
          const strip = (d.expiredStrip = await readStrip(page))
          assert.match(strip.start, /^Start 1 Jan 2026$/)
          assert.match(strip.end, /^Ended 30 Jun 2026$/)
          const marks = await marksOnScreen(page)
          assert.deepEqual(
            marks.map((mark) => [mark.code, mark.field, mark.icon]),
            [[code, "end_date", "Warning: Expired calendar"]],
          )
          assert.ok(marks[0].inView)
          d.status = await statusListing(page, code, "service:SV_UNUSED")
          assert.equal(d.status.arrived, "false", "closed on arrival")
          assert.equal(d.status.expanded, "true", "open once opened")
          assert.equal(d.status.focus, code)
          assert.equal(d.status.items[0], `service:SV_UNUSED ${code}`)
          await markShots(s, page, "74c-expired", 1, (d.expiredLooks = {}))
        }

        // ---- big_gap_in_service: the gap and the removed dates inside it, listed ---------------
        {
          const code = "big_gap_in_service"
          await open("SV_UNUSED_GAP", code)
          d.gap = await panel()
          assert.equal(d.gap.title, "Service SV_UNUSED_GAP")
          const strip = (d.gapStrip = await readStrip(page))
          assert.deepEqual(strip.toggle, { text: "Hide dates", expanded: "true" })
          const marks = await marksOnScreen(page)
          assert.equal(marks.filter((mark) => mark.field === "gap").length, 1)
          assert.equal(marks.filter((mark) => mark.field === "exception_date").length, 15)
          assert.equal(marks.length, 16)
          d.gapStatus = await statusListing(page, code, "service:SV_UNUSED_GAP")
          assert.equal(d.gapStatus.expanded, "true")
          await s.shot(page, "74c-gap-1280", undefined, true)
          await page.setViewportSize({ width: 390, height: 844 })
          await page.waitForTimeout(400)
          const narrow = await readStrip(page)
          assert.ok(narrow.overflow[0] <= narrow.overflow[1], "no sideways scroll at 390")
          await s.shot(page, "74c-gap-390", undefined, true)
          await page.setViewportSize({ width: 1280, height: 900 })
        }

        // ---- a foreign code, another subject, an unknown service: nothing marked ----------------
        {
          await open("SV_UNUSED", "route_color_contrast")
          d.foreign = await panel()
          await noMarks(page, "a foreign noticeCode")
          await open("SV_UNUSED", "expired_calendar", "service%3ASV_UNUSED_GAP")
          await panel()
          await noMarks(page, "a notice about another service")
          await open("SV_NOPE", "expired_calendar")
          await page.getByText("Service SV_NOPE is not in this feed").waitFor({ timeout: 60_000 })
          assert.equal(await page.locator("[data-service-calendar]:visible").count(), 0)
          await nav(page, "/routes/service?selectedServiceId=SV_UNUSED")
          d.plain = await panel()
          await noMarks(page, "no notice linked")
        }

        // ---- a service a trip uses, opened under its route: the route's page as before -----------
        await nav(page, "/routes/service?selectedRouteId=R1&selectedServiceId=SV_OLD")
        await landed(page, /SERVICE SV_OLD/)
        assert.equal(await page.locator("[data-service-panel]").count(), 0)
      } finally {
        await context.close()
      }
    },
  )
  // --- agent/serviceless (round 6) ---
  //   82 a calendar notice about a service of a feed with no trips (no trips.txt, as the core-types
  //     fixture; a trips.txt with its header only, as core-types+): every invalid_date and
  //     unexpected_enum_value about a service, in the URL of /routes/service
  //     without a route, which shows the service's panel (no redirect to Info), its calendar strip
  //     with the field at fault marked and in view, a date the strip cannot read shown as written
  //     (2026-12-31, 20240230, +0240101, 2026010, ...), and its status listing the notice; 1280 and
  //     390, light and dark. /routes/service without a service id still goes to Info.
  await scenario(
    "82 a calendar notice in a feed with no trips opens the service on its own, the value at fault marked as written",
    async (s) => {
      const { servicelessFeedZip } = await import("./helpers/serviceless-feed.mjs")
      const d = (s.entry.data = {})
      for (const trips of ["none", "empty"]) {
        const dv = (d[trips] = {})
        const zip = join(outDir, `serviceless-${trips}.zip`)
        await writeFile(zip, await servicelessFeedZip({ trips }))
        const { page, context } = await openApp()
        try {
          await upload(page, zip)
          await waitForApp(page)
          dv.flags = await page.evaluate(() => ({
            trips: sessionStorage.getItem("gtfs_has_trips"),
            calendar: sessionStorage.getItem("gtfs_has_calendar"),
          }))
          // The calendar notices about a service the validator reports, with the value each names.
          // calendar.txt rows 2-4 are SV, SV2, SV3; every calendar_dates.txt row is SV's.
          const service = (n) =>
            n.fields.serviceId ??
            (n.filename === "calendar.txt"
              ? ({ 2: "SV", 3: "SV2", 4: "SV3" }[n.row] ?? null)
              : n.filename === "calendar_dates.txt"
                ? "SV"
                : null)
          const wanted = (await storedNotices(page)).filter(
            (n) =>
              (n.code === "invalid_date" || n.code === "unexpected_enum_value") &&
              (n.filename === "calendar.txt" || n.filename === "calendar_dates.txt"),
          )
          dv.notices = wanted.map((n) => [
            n.code,
            n.filename,
            n.row,
            n.fields.fieldName,
            n.fields.fieldValue,
          ])
          for (const [code, file, row] of [
            ["invalid_date", "calendar.txt", 3],
            ["invalid_date", "calendar.txt", 4],
            ["invalid_date", "calendar_dates.txt", 4],
            // Review round 7, R7-1: a dashed date and a 13th month in calendar_dates.txt.
            ["invalid_date", "calendar_dates.txt", 5],
            ["invalid_date", "calendar_dates.txt", 6],
            ["unexpected_enum_value", "calendar.txt", 3],
          ]) {
            assert.ok(
              wanted.some((n) => n.code === code && n.filename === file && n.row === row),
              `${trips}: the validator reports ${code} on ${file} row ${row}`,
            )
          }
          // Each code and service once: the landing with the notice in its URL, the marks and the status.
          const seen = new Set()
          for (const n of wanted) {
            const id = service(n)
            const key = `${n.code}|${id}`
            if (!id || seen.has(key)) continue
            seen.add(key)
            const visit = (dv[key] = {})
            // Arrives at the service with the notice in the URL, without a route (it was the
            // notice's Open link).
            const { href, url } = await arriveFrom(
              page,
              n.code,
              `service:${id}`,
              `/routes/service?selectedServiceId=${encodeURIComponent(id)}`,
            )
            visit.href = href
            assert.equal(url.pathname, "/routes/service")
            await page.locator("[data-service-panel]:visible").waitFor({ timeout: 60_000 })
            assert.equal(new URL(page.url()).pathname, "/routes/service", "no redirect to Info")
            await page
              .locator("[data-service-calendar]:visible")
              .first()
              .waitFor({ timeout: 60_000 })
            visit.title = await page.locator("[data-service-panel]:visible h2").innerText()
            assert.equal(visit.title, `Service ${id}`)
            let marks = []
            for (let waited = 0; waited <= 30_000 && marks.length === 0; waited += 500) {
              marks = await marksOnScreen(page)
              if (marks.length === 0) await page.waitForTimeout(500)
            }
            visit.marks = marks.map(({ code, field, date, text, icon, inView }) => ({
              code,
              field,
              date,
              text,
              icon,
              inView,
            }))
            assert.ok(marks.length > 0, `${trips} ${key}: nothing marked`)
            assert.ok(marks.every((mark) => mark.code === n.code))
            assert.ok(marks[0].inView, `${trips} ${key}: the mark is in view`)
            const inStrip = await page
              .locator(`[data-service-calendar]:visible [data-notice-highlight="${n.code}"]`)
              .count()
            assert.equal(inStrip, marks.length, "every mark is in the strip")
            // Every date value the notices of this code and service name is on screen, as written,
            // inside a mark.
            for (const other of wanted) {
              if (other.code !== n.code || service(other) !== id) continue
              const name = other.fields.fieldName
              if (!["start_date", "end_date", "date"].includes(name)) continue
              const value = String(other.fields.fieldValue)
              assert.ok(
                marks.some((mark) => mark.text.includes(value)),
                `${trips} ${key}: ${name} "${value}" shown as written in a mark: ${JSON.stringify(visit.marks)}`,
              )
            }
            visit.status = await statusListing(page, n.code, `service:${id}`)
            assert.equal(visit.status.arrived, "false", "the status is closed on arrival")
            assert.equal(visit.status.expanded, "true", "the status lists the notice once opened")
          }
          assert.ok(seen.has("invalid_date|SV2") && seen.has("invalid_date|SV"), [...seen].join())
          // The looks of SV2's landing: start and end marked, as written.
          await arriveFrom(
            page,
            "invalid_date",
            "service:SV2",
            "/routes/service?selectedServiceId=SV2",
          )
          await page.locator("[data-service-calendar]:visible").first().waitFor({ timeout: 60_000 })
          await page.waitForTimeout(800)
          const strip = (dv.sv2Strip = await readStrip(page))
          assert.match(strip.start, /20240230/)
          assert.match(strip.end, /2026-12-31/)
          const sv2Count = wanted.filter(
            (n) => n.code === "invalid_date" && n.filename === "calendar.txt" && n.row === 3,
          ).length
          await markShots(s, page, `82-${trips}-sv2`, sv2Count, (dv.sv2Looks = {}))
          // The dates of calendar_dates.txt the validator calls invalid, as written, marked.
          await arriveFrom(
            page,
            "invalid_date",
            "service:SV",
            "/routes/service?selectedServiceId=SV",
          )
          await page.locator("[data-service-calendar]:visible").first().waitFor({ timeout: 60_000 })
          await page.waitForTimeout(800)
          dv.svMarks = await marksOnScreen(page)
          for (const n of wanted.filter(
            (n) => n.code === "invalid_date" && n.filename === "calendar_dates.txt",
          ))
            assert.ok(
              dv.svMarks.some((mark) => mark.text.includes(String(n.fields.fieldValue))),
              `SV: ${n.fields.fieldValue} as written in a mark`,
            )
          // Review round 7, R7-1: the lists show calendar_dates.txt dates as the feed has them. One
          // that is no GTFS date is text (no <time>, data-as-written), marked when a notice names it;
          // a valid one reads as a date, unmarked.
          dv.svList = await page
            .locator("[data-service-calendar]:visible [data-exception-date]")
            .evaluateAll((els) =>
              els.map((el) => ({
                date: el.dataset.exceptionDate,
                text: el.textContent.trim(),
                asWritten: el.querySelector("[data-as-written]") !== null,
                time: el.querySelector("time")?.getAttribute("datetime") ?? null,
                marked: el.closest("[data-notice-highlight]") !== null,
              })),
            )
          const listedAs = (date) => dv.svList.find((item) => item.date === date)
          for (const date of ["2026-12-25", "2026-13-01", "2026010", "20260229"]) {
            assert.deepEqual(
              listedAs(date),
              { date, text: date, asWritten: true, time: null, marked: true },
              `${trips}: ${date} listed as written, marked: ${JSON.stringify(dv.svList)}`,
            )
          }
          assert.deepEqual(listedAs("20260704"), {
            date: "20260704",
            text: "4 Jul 2026",
            asWritten: false,
            time: "2026-07-04",
            marked: false,
          })
          await s.shot(page, `82-${trips}-sv-1280`, undefined, true)
          await page.setViewportSize({ width: 390, height: 844 })
          await page.waitForTimeout(500)
          await page.locator("[data-notice-highlight]:visible").first().scrollIntoViewIfNeeded()
          await s.shot(page, `82-${trips}-sv-390`, undefined, true)
          await page.setViewportSize({ width: 1280, height: 900 })
          // A visit without a service id still goes to Info; one under a route too (no trips).
          await nav(page, "/routes/service")
          await page.waitForURL((u) => u.pathname === "/routes/info", { timeout: 30_000 })
          await nav(page, "/routes/service?selectedRouteId=R1")
          await page.waitForURL((u) => u.pathname === "/routes/info", { timeout: 30_000 })
          dv.redirects = "both to /routes/info"
          // Review round 7, R7-2: the memory prompt's Details say what each file needs; without
          // trips.txt the calendar files are optional (not "required for GTFS Viz").
          const limited = await openLimitedApp(1000)
          try {
            await upload(limited.page, zip)
            await promptHeading(limited.page).waitFor({ timeout: 300_000 })
            const dialog = limited.page.locator('[aria-labelledby="import-prompt-heading"]')
            await dialog.locator("details > summary").click()
            dv.details = await dialog.locator("details li").allInnerTexts()
            const needs = (name) =>
              dv.details.find((line) => line.startsWith(`${name}: `))?.slice(name.length + 2)
            const calendarNeeds =
              trips === "none"
                ? "optional, for the service pages (this feed has no trips.txt)"
                : "requires routes.txt, trips.txt"
            assert.equal(needs("stops.txt"), "required for GTFS Viz")
            assert.equal(needs("calendar.txt"), calendarNeeds, JSON.stringify(dv.details))
            assert.equal(needs("calendar_dates.txt"), calendarNeeds)
            assert.equal(
              needs("trips.txt"),
              trips === "none" ? "not in this feed" : "requires stops.txt, routes.txt",
            )
            await s.shot(limited.page, `82-${trips}-prompt-details`)
          } finally {
            await limited.context.close()
          }
        } finally {
          await context.close()
        }
      }
    },
  )
  // --- end agent/serviceless ---

  // --- agent/import-url ---
  // The landing's import field: 48 px tall with 16 px text, growing taller (wrapping anywhere) to
  // show the whole link while it holds one; safe links (no credentials, no other scheme, no request
  // before a refused link, a signed link's query nowhere but in the field and its download); and real
  // downloads of the six Example Datasets links through the field (network: GTFS_URL_NETWORK=0 skips
  // that part).
  const IMPORT_URL_MESSAGES = {
    credentials:
      "Remove the user name and password from the link: the browser does not send them. Use a link that works without signing in, or download the zip and use Choose file.",
    scheme: "Use an http:// or https:// link.",
    invalid: "That is not a full link. Paste one that starts with https://.",
  }
  // The menu's own list (the module the Examples menu reads), not a copy.
  const EXAMPLE_LINKS = [
    ...(
      await readFile(join(webRoot, "src/lib/gtfs-ingestion/exampleDatasets.ts"), "utf8")
    ).matchAll(/label: "([^"]+)",\s*url: "([^"]+)"/g),
  ].map(([, label, url]) => ({ label, url }))
  // The field's row: the group (the field's edge), the field, the joined button, the row under it.
  const readField = (page) =>
    page.locator('[data-testid="import-bar"]').evaluate((bar) => {
      const box = (el) => {
        const r = el.getBoundingClientRect()
        const round = (n) => Math.round(n * 10) / 10
        return {
          left: round(r.left),
          right: round(r.right),
          top: round(r.top),
          width: round(r.width),
          height: round(r.height),
        }
      }
      const group = bar.querySelector('[data-testid="url-group"]')
      const field = group.querySelector('[aria-label="Paste a GTFS zip URL"]')
      const button = bar.querySelector('[data-testid="upload-file"]')
      const below = bar.querySelector('[data-testid="example-datasets"]')
      const control = bar.querySelector('[data-testid="url-control"]')
      const clear = bar.querySelector('[aria-label="Clear URL"]')
      const style = getComputedStyle(field)
      const shadow = (el) => (el ? getComputedStyle(el).boxShadow : null)
      const placeholderStyle = getComputedStyle(field, "::placeholder")
      const ctx = document.createElement("canvas").getContext("2d")
      ctx.font = `${placeholderStyle.fontWeight} ${placeholderStyle.fontSize} ${placeholderStyle.fontFamily}`
      const room =
        field.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
      return {
        tag: field.tagName,
        value: field.value,
        group: box(group),
        field: box(field),
        button: box(button),
        below: box(below),
        fontSize: style.fontSize,
        buttonFontSize: getComputedStyle(button).fontSize,
        placeholder: field.placeholder,
        placeholderFits: ctx.measureText(field.placeholder).width <= room + 0.5,
        // Every character visible: nothing scrolled off to the side, nothing below the field's box.
        clippedX: field.scrollWidth > field.clientWidth + 1,
        clippedY: field.scrollHeight > field.clientHeight + 1,
        attrs: ["inputmode", "autocapitalize", "spellcheck", "autocomplete"].map((name) =>
          field.getAttribute(name),
        ),
        lines: Math.round((field.clientHeight - 22) / 24),
        control: control && box(control),
        clear: clear && box(clear),
        clearGlyph: clear && box(clear.querySelector("svg")),
        paddingRight: parseFloat(style.paddingRight),
        corners: {
          groupBottomRight: getComputedStyle(group).borderBottomRightRadius,
          buttonTopRight: getComputedStyle(button).borderTopRightRadius,
          buttonBottomRight: getComputedStyle(button).borderBottomRightRadius,
        },
        // Rings: the control's (around field and button), the group's and the field's own.
        rings: {
          control: shadow(control),
          group: shadow(group),
          // Visible outline only (Tailwind's outline-none is a transparent 2 px solid outline).
          fieldOutline:
            style.outlineStyle === "none" ||
            /^rgba\(.*,\s*0\)$|^transparent$/.test(style.outlineColor)
              ? "none"
              : `${style.outlineStyle} ${style.outlineColor}`,
          button: shadow(button),
        },
        focus:
          document.activeElement?.getAttribute("aria-label") ??
          document.activeElement?.textContent?.trim(),
      }
    })
  // The button 48 px in the field's top-right corner, whatever the field's height; the field's box
  // runs under it, so its own bottom-right corner rounds; the button's bottom-right corner rounds
  // only when it is the field's corner too (one line).
  const assertSeam = (r, at) => {
    assert.ok(Math.abs(r.button.height - 48) <= 0.5, `${at}: the button 48 px (${r.button.height})`)
    assert.ok(Math.abs(r.button.top - r.group.top) <= 1, `${at}: the button at the field's top`)
    assert.ok(Math.abs(r.button.right - r.group.right) <= 1, `${at}: in the field's right corner`)
    assert.equal(r.corners.groupBottomRight, "8px", `${at}: the field's bottom-right corner rounds`)
    assert.equal(r.corners.buttonTopRight, "8px", at)
    assert.equal(
      r.corners.buttonBottomRight,
      r.lines > 1 ? "0px" : "8px",
      `${at}: the button's bottom-right corner (${r.lines} lines)`,
    )
  }
  // Clear: a 32 px target on the first line, the glyph about 16 px, and the text kept off it.
  const assertClear = (r, at) => {
    assert.ok(r.clear, `${at}: Clear URL shown`)
    assert.ok(
      r.clear.height >= 32 && r.clear.width >= 32,
      `${at}: Clear ${r.clear.width}x${r.clear.height}`,
    )
    assert.ok(r.clearGlyph.width <= 20, `${at}: the glyph ${r.clearGlyph.width} px`)
    assert.ok(
      Math.abs(r.clear.top + r.clear.height / 2 - (r.group.top + 24)) <= 2,
      `${at}: Clear on the first line`,
    )
    assert.ok(r.clear.left >= r.field.right - 0.5, `${at}: the text box ends before Clear`)
    assert.ok(r.paddingRight >= 8, `${at}: ${r.paddingRight} px between the text and Clear`)
    assert.ok(r.clear.right <= r.button.left + 0.5, `${at}: Clear clear of the button`)
  }
  await scenario(
    "83 import field: 48 px with 16 px text, grows to show the whole link, Clear shrinks it; refused links explained with no request; a signed link's query only in the field and its download; the six example links downloaded through the field; 1280 and 390, light and dark",
    async (s) => {
      const d = (s.entry.data = {})
      const paris = EXAMPLE_LINKS.find((item) => item.label === "Paris Metro")?.url
      assert.equal(EXAMPLE_LINKS.length, 6, "the six example links")
      assert.ok(paris)
      for (const theme of ["light", "dark"]) {
        const t = (d[theme] = {})
        const { context, page } = await openBarApp({ theme })
        try {
          for (const [width, height] of [
            [1280, 900],
            [390, 844],
          ]) {
            await page.setViewportSize({ width, height })
            await page.waitForTimeout(300)
            const w = (t[`at${width}`] = {})
            await urlField(page).fill("")
            await page.mouse.move(5, 5)
            w.empty = await readField(page)
            assert.ok(
              Math.abs(w.empty.group.height - 48) <= 0.5,
              `${theme} ${width}: 48 px (${w.empty.group.height})`,
            )
            assert.ok(
              Math.abs(w.empty.button.height - 48) <= 0.5,
              `${theme} ${width}: the button 48 px`,
            )
            assert.equal(w.empty.fontSize, "16px")
            assert.equal(w.empty.buttonFontSize, "16px")
            assert.ok(w.empty.placeholderFits, `${theme} ${width}: "${w.empty.placeholder}" fits`)
            assert.deepEqual(w.empty.attrs, ["url", "off", "false", "off"])
            assertSeam(w.empty, `${theme} ${width} empty`)
            await s.shot(page, `83-${theme}-${width}-empty`)

            // A short link (one that fits the field's width at 390 px): one line, still 48 px.
            await urlField(page).fill("https://a.org/f.zip")
            await page.mouse.move(5, 5)
            w.short = await readField(page)
            assert.ok(
              Math.abs(w.short.group.height - 48) <= 0.5,
              `${theme} ${width}: a short link on one line`,
            )
            assert.equal(w.short.clippedX || w.short.clippedY, false)
            assertSeam(w.short, `${theme} ${width} short`)
            assertClear(w.short, `${theme} ${width} short`)
            await s.shot(page, `83-${theme}-${width}-short`)

            // The Paris link: taller, every character visible, the button still joined and as tall,
            // the row under it moved by the growth alone.
            await urlField(page).fill(paris)
            await page.mouse.move(5, 5)
            w.long = await readField(page)
            assert.equal(w.long.value, paris)
            assert.equal(w.long.clippedX, false, `${theme} ${width}: no horizontal clipping`)
            assert.equal(w.long.clippedY, false, `${theme} ${width}: every line visible`)
            if (width === 390)
              assert.ok(
                w.long.group.height > 48,
                `${theme} ${width}: grows (${w.long.group.height})`,
              )
            assert.equal(w.long.lines, width === 390 ? 5 : 4, `${theme} ${width}: Paris lines`)
            assertSeam(w.long, `${theme} ${width} long`)
            assertClear(w.long, `${theme} ${width} long`)
            // It grows downward: its top (and all above it) stays, the row under it moves by the
            // growth alone.
            const grew = w.long.group.height - w.empty.group.height
            assert.ok(
              Math.abs(w.long.group.top - w.empty.group.top) <= 1,
              `the field's top stays: ${w.empty.group.top} -> ${w.long.group.top}`,
            )
            assert.ok(
              Math.abs(w.long.below.top - w.empty.below.top - grew) <= 1,
              `the row under it moves by the growth (${grew}): ${w.empty.below.top} -> ${w.long.below.top}`,
            )
            await s.shot(page, `83-${theme}-${width}-long`)

            // Six lines (the cap; a longer link scrolls inside): the same seam.
            await urlField(page).fill(`https://example.org/${"feeds/".repeat(60)}gtfs.zip`)
            await page.mouse.move(5, 5)
            w.six = await readField(page)
            assert.equal(w.six.lines, 6, `${theme} ${width}: six lines`)
            assert.ok(Math.abs(w.six.group.height - 168) <= 0.5, `six lines: ${w.six.group.height}`)
            assertSeam(w.six, `${theme} ${width} six`)
            assertClear(w.six, `${theme} ${width} six`)
            await s.shot(page, `83-${theme}-${width}-six`)

            // Focus: one ring around the whole control (field and button), none on the field or its
            // group alone; the control's box is the field's (the button inside its corner).
            await urlField(page).fill(paris)
            await urlField(page).focus()
            w.focusField = await readField(page)
            assert.equal(w.focusField.focus, URL_FIELD)
            assert.notEqual(w.focusField.rings.control, null, "a url-control wrapper")
            assert.notEqual(
              w.focusField.rings.control,
              "none",
              `${theme} ${width}: the control's ring`,
            )
            assert.equal(w.focusField.rings.group, "none", "no second ring on the group")
            assert.equal(w.focusField.rings.fieldOutline, "none", "no outline on the field")
            for (const side of ["left", "right", "top", "height"])
              assert.ok(
                Math.abs(w.focusField.control[side] - w.focusField.group[side]) <= 1,
                `the ring's box is the field's (${side})`,
              )
            await s.shot(page, `83-${theme}-${width}-focus-field`)
            // Tab: Clear, then the button: the control's ring stays and the button shows its own.
            await page.keyboard.press("Tab")
            assert.equal(
              await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
              "Clear URL",
            )
            await page.keyboard.press("Tab")
            await page.waitForTimeout(400) // the button's shadow transition
            w.focusButton = await readField(page)
            assert.equal(w.focusButton.focus, "Load URL")
            assert.notEqual(
              w.focusButton.rings.control,
              "none",
              "the control's ring on the button's focus",
            )
            // An opaque inset layer with a width: the mark is drawn, not a transparent placeholder.
            assert.match(
              w.focusButton.rings.button,
              /rgb\(\d+, \d+, \d+\) 0px 0px 0px [1-9][\d.]*px inset/,
              `the button's own focus mark: ${w.focusButton.rings.button}`,
            )
            await s.shot(page, `83-${theme}-${width}-focus-button`)
            // Nothing focused: no ring.
            // (fill focuses the field: blur after it.)
            await urlField(page).fill("")
            await page.evaluate(() => document.activeElement?.blur())
            await page.mouse.move(5, 5)
            await page.waitForTimeout(400)
            w.idle = await readField(page)
            assert.equal(w.idle.rings.control, "none", "no ring without focus")
            await urlField(page).fill(paris)

            // Clear: back to one 48 px line, focus in the field.
            await page.getByRole("button", { name: "Clear URL", exact: true }).click()
            w.cleared = await readField(page)
            assert.equal(w.cleared.value, "")
            assert.ok(Math.abs(w.cleared.group.height - 48) <= 0.5, "Clear shrinks it back")
            assert.equal(
              await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
              URL_FIELD,
            )
          }
        } finally {
          await context.close()
        }
      }

      // One line only: a pasted newline or tab is taken out; Shift+Enter adds no line; Enter submits.
      const { context, page } = await openBarApp()
      const seen = []
      page.on("request", (request) => seen.push(request.url()))
      const consoleLines = []
      page.on("console", (message) => consoleLines.push(message.text()))
      try {
        await urlField(page).fill("https://example.org/\r\nfeed\t.zip")
        d.pasted = await urlField(page).inputValue()
        assert.equal(d.pasted, "https://example.org/feed.zip")
        await urlField(page).press("Shift+Enter")
        assert.equal(await urlField(page).inputValue(), "https://example.org/feed.zip")
        const before = fixtureRequests.length
        await urlField(page).fill(fixtureUrl("/cors/missing.zip"))
        await urlField(page).press("Enter")
        await urlError(page).waitFor({ timeout: 60_000 })
        assert.equal(await urlError(page).textContent(), URL_MESSAGES.notFound)
        assert.ok(fixtureRequests.length > before, "Enter submitted the link")

        // Refused links: the message under the field, not one request.
        d.refused = []
        for (const [link, message] of [
          ["https://user:pass@host.example/f.zip", IMPORT_URL_MESSAGES.credentials],
          ["https://user@host.example/f.zip", IMPORT_URL_MESSAGES.credentials],
          ["javascript:alert(1)", IMPORT_URL_MESSAGES.scheme],
          ["data:application/zip;base64,UEsDBA==", IMPORT_URL_MESSAGES.scheme],
          ["file:///etc/passwd", IMPORT_URL_MESSAGES.scheme],
          ["blob:https://x/y", IMPORT_URL_MESSAGES.scheme],
          ["not a url", IMPORT_URL_MESSAGES.invalid],
        ]) {
          const requestsBefore = seen.length
          const fixtureBefore = fixtureRequests.length
          await urlField(page).fill(link)
          await urlField(page).press("Enter")
          await urlError(page).waitFor({ timeout: 10_000 })
          await page.waitForTimeout(500)
          const outside = seen
            .slice(requestsBefore)
            .filter((url) => !url.startsWith(app) && !url.startsWith("data:"))
          const entry = {
            link,
            text: await urlError(page).textContent(),
            requests: outside.length + fixtureRequests.length - fixtureBefore,
            path: new URL(page.url()).pathname,
          }
          d.refused.push(entry)
          assert.equal(entry.text, message, link)
          assert.equal(entry.requests, 0, `${link}: no request (${outside.join(", ")})`)
          assert.equal(entry.path, "/", link)
        }
        await s.shot(page, "83-refused-credentials")

        // A signed link (a bidi character in its name): imported, its query only in the field (until
        // the import leaves the page) and in its own download.
        const SIGNED_HOST = "https://signed.example.test"
        const signed = `${SIGNED_HOST}/feeds/feed%E2%80%AE.zip?X-Amz-Signature=SECRET123&X-Amz-Credential=KEY456#part`
        await page.route(`${SIGNED_HOST}/**`, (route) =>
          route.fulfill({
            status: 200,
            headers: { "Access-Control-Allow-Origin": "*", "Content-Type": "application/zip" },
            body: bartBytes,
          }),
        )
        const texts = []
        const watch = setInterval(() => {
          page
            .evaluate(() => document.body.innerText)
            .then((text) => texts.push(text))
            .catch(() => {})
        }, 100)
        try {
          await urlField(page).fill(signed)
          await loadButton(page).click()
          await waitForApp(page)
        } finally {
          clearInterval(watch)
        }
        const secrets = /SECRET123|KEY456|X-Amz|#part|\u202e/
        d.signed = {
          requests: seen.filter((url) => secrets.test(url)),
          console: consoleLines.filter((line) => secrets.test(line)),
          storage: await page.evaluate(() =>
            Object.entries(sessionStorage).filter(([, value]) =>
              /SECRET123|KEY456|X-Amz|#part|\u202e/.test(value),
            ),
          ),
          texts: texts.filter((text) => secrets.test(text)).map((text) => text.slice(0, 200)),
          named: texts.some((text) => text.includes("feed.zip")),
        }
        assert.ok(d.signed.requests.length >= 1, "the download carries its query")
        for (const url of d.signed.requests)
          assert.ok(url.startsWith(`${SIGNED_HOST}/feeds/`), `only the download: ${url}`)
        assert.deepEqual(d.signed.console, [], "no console line")
        assert.deepEqual(d.signed.storage, [], "no sessionStorage value")
        assert.deepEqual(d.signed.texts, [], "no page text (the field is not page text)")
        assert.ok(d.signed.named, "shown as feed.zip")
      } finally {
        await context.close()
      }

      // The six example links, downloaded through the field (real network). Each must pass the zip
      // check (bytes counted after the first four); San Diego, the smallest, is imported in full,
      // the others cancelled once bytes arrive.
      if (process.env.GTFS_URL_NETWORK === "0") {
        d.examples = "skipped (GTFS_URL_NETWORK=0)"
        return
      }
      d.examples = []
      const order = [...EXAMPLE_LINKS].sort(
        (a, b) => (a.label === "San Diego Metro") - (b.label === "San Diego Metro"),
      )
      for (const { label, url } of order) {
        const { context, page } = await openBarApp()
        const entry = { label, host: new URL(url).host }
        d.examples.push(entry)
        page.on("response", (response) => {
          if (response.url() === url && response.request().method() === "GET") {
            entry.status = response.status()
            entry.contentLength = Number(response.headers()["content-length"] ?? NaN) || null
          }
        })
        try {
          await urlField(page).fill(url)
          await loadButton(page).click()
          const progress = page.getByText(/^Downloading .+\.zip\.\.\. [\d.]+ (of [\d.]+ )?MB$/)
          const started = Date.now()
          for (;;) {
            if (await urlError(page).count()) {
              entry.error = await urlError(page).textContent()
              break
            }
            const text = await progress
              .first()
              .textContent({ timeout: 250 })
              .catch(() => null)
            const mb = text ? Number(/\.\.\. ([\d.]+)/.exec(text)[1]) : 0
            if (mb >= 0.5 || (label === "San Diego Metro" && mb > 0)) {
              entry.progress = text
              entry.name = /^Downloading (.+\.zip)\.\.\./.exec(text)[1]
              entry.mbRead = mb
              break
            }
            if (Date.now() - started > 180_000) throw new Error(`${label}: no bytes in 180 s`)
            await page.waitForTimeout(250)
          }
          entry.firstBytesMs = Date.now() - started
          assert.equal(entry.error, undefined, `${label}: ${entry.error}`)
          assert.ok(!entry.name.includes("?") && !entry.name.includes("alt="), entry.name)
          if (label === "San Diego Metro") {
            await waitForApp(page)
            entry.imported = new URL(page.url()).pathname
            entry.stored = await stored(page)
          } else {
            await page.getByRole("button", { name: "Cancel", exact: true }).click()
            await dropZone(page).waitFor({ timeout: 60_000 })
            entry.cancelled = true
          }
          assert.equal(entry.status, 200, `${label}: HTTP ${entry.status}`)
          if (label === "Paris Metro") await s.shot(page, "83-paris-cancelled")
        } finally {
          await context.close()
        }
      }
    },
  )
  // --- end agent/import-url ---
  // --- agent/dates-only scenarios ---
  await scenario(
    "84 a service with no calendar.txt row: First and Last date come from its valid dates; a value that is no GTFS date is never one of them and is shown as written",
    async (s) => {
      const { datesOnlyFeedZip } = await import("./helpers/dates-only-feed.mjs")
      const d = (s.entry.data = {})
      const zip = join(outDir, "dates-only.zip")
      await writeFile(zip, await datesOnlyFeedZip())
      const { page, context } = await openApp()
      try {
        await upload(page, zip)
        await waitForApp(page)
        const invalid = (await storedNotices(page)).filter(
          (n) => n.code === "invalid_date" && n.filename === "calendar_dates.txt",
        )
        d.invalid = invalid.map((n) => [n.row, n.fields.fieldValue])
        for (const value of ["2026-13-01", "2026-12-25", "2026010"]) {
          assert.ok(
            invalid.some((n) => n.fields.fieldValue === value),
            `the validator reports invalid_date for ${value}: ${JSON.stringify(d.invalid)}`,
          )
        }
        const visit = async (id, code) => {
          await nav(
            page,
            code
              ? `/routes/service?selectedServiceId=${id}&noticeCode=${code}&noticeSubject=service%3A${id}`
              : `/routes/service?selectedServiceId=${id}`,
          )
          await page.locator("[data-service-calendar]:visible").first().waitFor({ timeout: 60_000 })
          await page.waitForTimeout(800)
          const strip = await readStrip(page)
          // The First and Last date fields: text, <time>, as written, title, marked.
          const fields = await page
            .locator("[data-service-calendar]:visible")
            .first()
            .evaluate((el) =>
              Object.fromEntries(
                ["start_date", "end_date"].map((name) => {
                  const field = el.querySelector(`[data-calendar-field="${name}"]`)
                  const written = field.querySelector("[data-as-written]")
                  return [
                    name,
                    {
                      text: field.innerText.replace(/\s+/g, " ").trim(),
                      time: field.querySelector("time")?.getAttribute("datetime") ?? null,
                      timeTitle: field.querySelector("time")?.getAttribute("title") ?? null,
                      asWritten: written !== null,
                      title: written?.getAttribute("title") ?? null,
                      marked: field.hasAttribute("data-notice-highlight"),
                    },
                  ]
                }),
              ),
            )
          return { strip, fields, marks: await marksOnScreen(page) }
        }
        const rewritten = (title) =>
          assert.equal(title, null, "a real date does not claim to be as written")

        // ---- SVO: 2026-13-01 sorts first as text; the first date is 1 Mar -------------------------
        {
          const v = (d.svo = await visit("SVO", "invalid_date"))
          assert.equal(v.strip.datesOnly, "true")
          assert.match(
            v.fields.start_date.text,
            /^First date 1 Mar 2026$/,
            JSON.stringify(v.fields),
          )
          assert.match(v.fields.end_date.text, /^Last date 4 Jul 2026$/)
          assert.equal(v.fields.start_date.time, "2026-03-01")
          assert.equal(v.fields.start_date.timeTitle, "GTFS value 20260301")
          assert.equal(v.fields.end_date.time, "2026-07-04")
          for (const f of Object.values(v.fields)) {
            rewritten(f.title)
            assert.equal(f.marked, false, "a valid First/Last date is not marked for another date")
          }
          assert.ok(!v.strip.text.includes("20261301"), "2026-13-01 is never read as 20261301")
          // The list keeps it as written, marked.
          assert.deepEqual(
            v.marks.map((mark) => [mark.field, mark.date]),
            [["exception_date", "2026-13-01"]],
          )
          await s.shot(page, "84-svo-1280", undefined, true)
        }
        // ---- SVP: 2026-12-25 is no GTFS date: not the last date, which is 1 Mar -------------------
        {
          const v = (d.svp = await visit("SVP", "invalid_date"))
          assert.match(
            v.fields.start_date.text,
            /^First date 1 Mar 2026$/,
            JSON.stringify(v.fields),
          )
          assert.match(v.fields.end_date.text, /^Last date 1 Mar 2026$/)
          assert.ok(!/25 Dec 2026/.test(v.strip.text), "2026-12-25 is not read as 25 Dec 2026")
          assert.deepEqual(
            v.marks.map((mark) => [mark.field, mark.date]),
            [["exception_date", "2026-12-25"]],
          )
        }
        // ---- SVM: valid dates out of order in the file: date order --------------------------------
        {
          const v = (d.svm = await visit("SVM", null))
          assert.match(v.fields.start_date.text, /^First date 5 Jan 2026$/)
          assert.match(v.fields.end_date.text, /^Last date 25 Dec 2026$/)
          assert.deepEqual(v.marks, [], "no notice linked: nothing marked")
        }
        // ---- SVN: no valid date: the values as written, the tooltip says so, marked ---------------
        {
          const v = (d.svn = await visit("SVN", "invalid_date"))
          assert.equal(v.strip.datesOnly, "true")
          assert.match(
            v.fields.start_date.text,
            /^First date 2026-12-25$/,
            JSON.stringify(v.fields),
          )
          assert.match(v.fields.end_date.text, /^Last date 2026010$/)
          for (const [name, value] of [
            ["start_date", "2026-12-25"],
            ["end_date", "2026010"],
          ]) {
            const f = v.fields[name]
            assert.equal(f.asWritten, true)
            assert.equal(f.time, null, "no <time> for a value that is no date")
            assert.equal(f.title, `As written in the feed, not a GTFS date (YYYYMMDD): ${value}`)
            assert.equal(f.marked, true, `${value} is named by a notice: marked`)
          }
          // The three listed values, as written, marked: and the two fields.
          assert.deepEqual(v.marks.map((mark) => [mark.field, mark.date]).sort(), [
            ["end_date", null],
            ["exception_date", "2026-12-25"],
            ["exception_date", "2026-13-01"],
            ["exception_date", "2026010"],
            ["start_date", null],
          ])
          assert.ok(v.marks.every((mark) => mark.edgeContrast >= 3 || mark.ringShadow !== "none"))
          await markShots(s, page, "84-svn", v.marks.length, (d.svnLooks = {}))
          // A foreign code and no code: the values are shown as written, nothing marked.
          for (const code of ["expired_calendar", null]) {
            const other = await visit("SVN", code)
            assert.deepEqual(other.marks, [], `${code}: nothing marked`)
            assert.match(other.fields.start_date.text, /^First date 2026-12-25$/)
            assert.equal(other.fields.start_date.asWritten, true)
            assert.equal(other.fields.start_date.marked, false)
          }
        }
        // ---- 390: the values wrap, no sideways scroll ----------------------------------------------
        await page.setViewportSize({ width: 390, height: 844 })
        const narrow = await visit("SVN", "invalid_date")
        assert.ok(narrow.strip.overflow[0] <= narrow.strip.overflow[1], "no sideways scroll at 390")
        await s.shot(page, "84-svn-390", undefined, true)
        await page.setViewportSize({ width: 1280, height: 900 })
      } finally {
        await context.close()
      }
    },
  )
  // --- end agent/dates-only scenarios ---
  // --- agent/file-menu scenarios ---
  // The header's file button (the feed's name) and its dropdown (Import, Export, Validation) replace
  // the Menu button; on phones it shows too and the sheet keeps navigation only.
  const LONG_FEED =
    "bart-ok-a-very-long-feed-file-name-that-cannot-fit-in-the-header-2026-12-16.zip"
  const fileButtonState = (page) =>
    page.evaluate(() => {
      const button = [...document.querySelectorAll("header button")].find((el) =>
        el.getAttribute("aria-label")?.startsWith("File"),
      )
      if (!button) return null
      const name = [...button.querySelectorAll("span")].find(
        (el) => el.dataset.testid === "file-name",
      )
      const rect = button.getBoundingClientRect()
      const style = getComputedStyle(button)
      return {
        label: button.getAttribute("aria-label"),
        title: button.getAttribute("title") ?? name?.getAttribute("title") ?? null,
        text: name?.textContent ?? null,
        truncated: name ? name.scrollWidth > name.clientWidth + 1 : null,
        nameWidth: name?.getBoundingClientRect().width ?? 0,
        icons: button.querySelectorAll("svg").length,
        box: { left: rect.left, right: rect.right, width: rect.width, height: rect.height },
        background: style.backgroundColor,
        color: style.color,
        border: style.borderTopColor,
        viewport: document.documentElement.clientWidth,
      }
    })
  const menuWords = (page) =>
    page.evaluate(() =>
      [...document.querySelectorAll("header *")]
        .filter((el) => {
          const label = el.getAttribute("aria-label") ?? ""
          const title = el.getAttribute("title") ?? ""
          const own = [...el.childNodes]
            .filter((node) => node.nodeType === Node.TEXT_NODE)
            .map((node) => node.textContent)
            .join("")
          return [label, title, own].some((text) => /\bMenu\b/i.test(text))
        })
        .map(
          (el) => `${el.tagName}[${el.getAttribute("aria-label") ?? el.textContent.slice(0, 20)}]`,
        ),
    )
  const fileMenuOf = (page) => page.getByRole("menu", { name: "File" })

  await scenario(
    "90 the file button shows the feed's name (bart-ok.zip) with a file icon and a chevron, named File: bart-ok.zip; a long name truncates with the full name in its accessible name and tooltip; no Menu in the header; 1280, light and dark",
    async (s) => {
      const { page } = await menuSession(false)
      s.entry.data = {}
      for (const theme of ["light", "dark"]) {
        await setTheme(page, theme === "dark")
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.waitForTimeout(300)
        const state = await fileButtonState(page)
        s.entry.data[theme] = state
        assert.equal(state.label, "File: bart-ok.zip", `${theme}: the accessible name`)
        assert.equal(state.text, "bart-ok.zip", `${theme}: the visible name`)
        assert.equal(state.truncated, false, `${theme}: a short name is not truncated`)
        assert.ok(state.icons >= 2, `${theme}: a file icon and a chevron (${state.icons} icons)`)
        assert.ok(
          state.box.height >= 32 && state.box.height <= 36,
          `${theme}: height ${state.box.height}`,
        )
        assert.deepEqual(await menuWords(page), [], `${theme}: nothing in the header is named Menu`)
        assert.equal(await page.getByRole("button", { name: /^Menu/ }).count(), 0, "no Menu button")
        const layout = await fitReport(page)
        assert.ok(layout.headerHeight <= 48, `${theme}: header ${layout.headerHeight}px`)
        assert.deepEqual(layout.overlaps, [], `${theme}: overlapping controls`)
        await s.shot(page, `90-file-button-1280-${theme}`, { x: 0, y: 0, width: 1280, height: 80 })
      }
      await setTheme(page, false)
      await page.setViewportSize({ width: 1280, height: 900 })
      assert.equal(await fileMenuOf(page).count(), 0)
      await s.shot(page, "90-header-1280-light-once", { x: 0, y: 0, width: 1280, height: 80 })
    },
  )

  await scenario(
    "90b a long file name truncates inside a bounded button at every width 320-1920 (header one row, 48 px, nothing off screen), the full name in the accessible name and the tooltip",
    async (s) => {
      if (shared) {
        await shared.context.close().catch(() => {})
        shared = null
      }
      const longPath = join(outDir, LONG_FEED)
      await writeFile(longPath, await readFile(feed("bart-ok.zip")))
      const { context, page } = await openApp()
      s.entry.data = {}
      try {
        await upload(page, longPath)
        await waitForApp(page)
        for (const width of WIDTHS) {
          await page.setViewportSize({ width, height: 800 })
          await page.waitForTimeout(250)
          const state = await fileButtonState(page)
          const layout = await fitReport(page)
          s.entry.data[width] = { state, height: layout.headerHeight }
          const at = `${width}px`
          assert.equal(
            state.label,
            `File: ${LONG_FEED}`,
            `${at}: the full name in the accessible name`,
          )
          assert.equal(state.title, LONG_FEED, `${at}: the full name in the tooltip`)
          assert.ok(
            state.box.left >= 0 && state.box.right <= state.viewport,
            `${at}: inside the viewport`,
          )
          assert.ok(layout.headerHeight <= 48, `${at}: header ${layout.headerHeight}px`)
          assert.deepEqual(layout.overlaps, [], `${at}: overlapping controls`)
          assert.deepEqual(layout.outside, [], `${at}: controls outside`)
          assert.ok(layout.overflow[0] <= layout.overflow[1], `${at}: sideways scrolling`)
          assert.ok(state.box.width <= 320, `${at}: the button is ${state.box.width}px wide`)
          if (width >= 360)
            assert.ok(state.truncated, `${at}: the long name is cut with an ellipsis`)
        }
        await page.setViewportSize({ width: 1280, height: 900 })
        await page.waitForTimeout(300)
        await s.shot(page, "90b-long-name-1280", { x: 0, y: 0, width: 1280, height: 80 })
        await page.setViewportSize({ width: 390, height: 844 })
        await page.waitForTimeout(300)
        await s.shot(page, "90b-long-name-390", { x: 0, y: 0, width: 390, height: 80 })
        // The dropdown names the whole file on a quiet line.
        await menuButton(page).click()
        await fileMenuOf(page).waitFor()
        assert.ok(
          (await fileMenuOf(page).innerText()).includes(LONG_FEED),
          "the full name in the dropdown",
        )
        await page.keyboard.press("Escape")
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "91 the file dropdown: role menu named File, focus moves to Import on open, items Import, Export and Validation (146), arrows, Home, End, Escape back to the button, a choice closes it; visible focus ring; hover keeps colours; light and dark",
    async (s) => {
      const { page } = await menuSession(false)
      s.entry.data = {}
      await nav(page, "/stations/map")
      for (const theme of ["light", "dark"]) {
        await setTheme(page, theme === "dark")
        const button = menuButton(page)
        // Hover keeps the button's colours.
        const before = await fileButtonState(page)
        await button.hover()
        await page.waitForTimeout(250)
        const hovered = await fileButtonState(page)
        assert.equal(hovered.background, before.background, `${theme}: hover keeps the background`)
        assert.equal(hovered.color, before.color, `${theme}: hover keeps the text colour`)
        assert.equal(hovered.border, before.border, `${theme}: hover keeps the border colour`)
        await page.mouse.move(600, 500)
        // The keyboard opens it: a visible focus ring first.
        await button.focus()
        await page.keyboard.press("Tab")
        await page.keyboard.press("Shift+Tab")
        const ring = await button.evaluate((el) => {
          const style = getComputedStyle(el)
          return {
            focus: el.matches(":focus-visible"),
            shadow: style.boxShadow,
            outline: style.outlineStyle,
          }
        })
        assert.ok(
          ring.focus && (ring.shadow !== "none" || ring.outline !== "none"),
          `${theme}: a focus ring ${JSON.stringify(ring)}`,
        )
        assert.equal(await button.getAttribute("aria-haspopup"), "menu")
        assert.equal(await button.getAttribute("aria-expanded"), "false")
        await page.keyboard.press("Enter")
        const menu = fileMenuOf(page)
        await menu.waitFor()
        await menuReady(page)
        assert.equal(await button.getAttribute("aria-expanded"), "true")
        const items = await menu
          .getByRole("menuitem")
          .evaluateAll((els) =>
            els.map((el) => el.getAttribute("aria-label") ?? el.textContent.trim()),
          )
        s.entry.data[theme] = { items }
        assert.equal(items.length, 3)
        assert.equal(items[0], "Import")
        assert.match(items[1], /Export$/)
        assert.equal(items[2], BART_WARNINGS_LABEL)
        // The focused item's name: its aria-label, else its text without the aria-hidden icon.
        const focusedItem = () =>
          page.evaluate(() => {
            const el = document.activeElement
            if (!el) return ""
            const label = el.getAttribute("aria-label")
            if (label) return label
            const copy = el.cloneNode(true)
            for (const hidden of copy.querySelectorAll("[aria-hidden=true]")) hidden.remove()
            return copy.textContent.trim()
          })
        assert.equal(await focusedItem(), "Import", "focus moves in on open")
        await page.keyboard.press("ArrowDown")
        assert.match(await focusedItem(), /Export$/)
        await page.keyboard.press("ArrowDown")
        assert.match(await focusedItem(), /^Validation/)
        await page.keyboard.press("ArrowDown")
        assert.equal(await focusedItem(), "Import", "ArrowDown wraps")
        await page.keyboard.press("ArrowUp")
        assert.match(await focusedItem(), /^Validation/, "ArrowUp wraps")
        await page.keyboard.press("Home")
        assert.equal(await focusedItem(), "Import")
        await page.keyboard.press("End")
        assert.match(await focusedItem(), /^Validation/)
        // The focused item shows a highlight once its 150 ms colour transition has run.
        const bg = await page
          .waitForFunction(
            () => {
              const colour = getComputedStyle(document.activeElement).backgroundColor
              return colour !== "rgba(0, 0, 0, 0)" && colour
            },
            undefined,
            { timeout: 5_000 },
          )
          .then((handle) => handle.jsonValue())
          .catch(() => "rgba(0, 0, 0, 0)")
        assert.notEqual(bg, "rgba(0, 0, 0, 0)", `${theme}: the focused item is highlighted`)
        await s.shot(page, `91-file-menu-${theme}`, { x: 0, y: 0, width: 1280, height: 260 })
        await page.keyboard.press("Escape")
        await menu.waitFor({ state: "detached" })
        assert.equal(
          await page.evaluate(() => document.activeElement?.getAttribute("aria-label")),
          BART_FILE_BUTTON,
          `${theme}: Escape returns focus to the file button`,
        )
      }
      await setTheme(page, false)
    },
  )

  await scenario(
    "92 File > Import opens the importer for a new file (Resetting… while it runs), and the next import names the new file in the button",
    async (s) => {
      if (shared) {
        await shared.context.close().catch(() => {})
        shared = null
      }
      const { context, page } = await openApp()
      s.entry.data = {}
      try {
        await upload(page, feed("bart-ok.zip"))
        await waitForApp(page)
        assert.equal(await menuButton(page).getAttribute("aria-label"), BART_FILE_BUTTON)
        await menuButton(page).click()
        await fileMenuOf(page).getByRole("menuitem", { name: "Import" }).click()
        await page
          .getByRole("button", { name: "Choose file", exact: true })
          .waitFor({ timeout: 60_000 })
        assert.equal(await menuButton(page).count(), 0, "the landing has no file button")
        s.entry.data.stored = await stored(page)
        assert.equal(s.entry.data.stored, null, "nothing stored after Import")
        await s.shot(page, "92-importer")
        await resetDone(page)
        await upload(page, feed("bart-stops-header-only.zip"))
        await waitForApp(page)
        s.entry.data.label = await menuButton(page).getAttribute("aria-label")
        assert.equal(s.entry.data.label, "File: bart-stops-header-only.zip")
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "93 File > Export (no edits: downloads gtfs.zip and stays; edits: goes to /export, no download) and File > Validation (link to /validation with its count); the file button says edited with edits",
    async (s) => {
      const { page } = await menuSession(false)
      s.entry.data = {}
      // A menu left open by an earlier failed scenario would make the first click close it.
      if (await fileMenuOf(page).count()) {
        await page.keyboard.press("Escape")
        await fileMenuOf(page).waitFor({ state: "detached" })
      }
      await nav(page, "/stations/map")
      const before = page.url()
      await menuButton(page).click()
      const download = await waitDownload(page, () =>
        fileMenuOf(page)
          .getByRole("menuitem", { name: /Export$/ })
          .click(),
      )
      assert.equal(download.suggestedFilename(), "gtfs.zip")
      assert.equal(page.url(), before, "the page stays where it was")
      await page.waitForTimeout(500)
      // Validation: a link with its count.
      await menuButton(page).click()
      const validation = fileMenuOf(page).getByRole("menuitem", {
        name: BART_WARNINGS_LABEL,
        exact: true,
      })
      assert.equal(await validation.getAttribute("href"), "/validation")
      assert.equal(await validation.locator('[data-testid="status-badge"]').textContent(), "146")
      await validation.click()
      await page.waitForURL((url) => url.pathname === "/validation", { timeout: 10_000 })
      await fileMenuOf(page).waitFor({ state: "detached" })
      // On the Validation page its item is the active one.
      await menuButton(page).click()
      const active = await fileMenuOf(page)
        .getByRole("menuitem", { name: BART_WARNINGS_LABEL, exact: true })
        .evaluate((el) => el.className.includes("bg-primary"))
      assert.ok(active, "the Validation item is marked on the Validation page")
      await page.keyboard.press("Escape")
      // With edits: Export goes to /export; the button says edited.
      await menuSession(true)
      await nav(page, "/stations/map")
      assert.equal(await menuButton(page).getAttribute("aria-label"), `${BART_FILE_BUTTON}, edited`)
      const count = downloads.length
      await menuButton(page).click()
      await fileMenuOf(page)
        .getByRole("menuitem", { name: /Export$/ })
        .click()
      await page.waitForURL((url) => url.pathname === "/export", { timeout: 10_000 })
      await page.waitForTimeout(800)
      assert.equal(downloads.length, count, "no download")
      await s.shot(page, "93-export-from-file-menu", { x: 0, y: 0, width: 1280, height: 120 })
      await menuSession(false)
    },
  )

  await scenario(
    "94 phones 320, 360 and 390: the file button shows beside the other controls, the header stays one row inside the screen, the sheet has Navigation only (no Import, Export, Validation), the dropdown fits the screen; light and dark",
    async (s) => {
      const { page } = await menuSession(false)
      s.entry.data = {}
      for (const theme of ["light", "dark"]) {
        await setTheme(page, theme === "dark")
        for (const width of [320, 360, 390]) {
          await page.setViewportSize({ width, height: 800 })
          await nav(page, "/stations/map")
          await page.waitForTimeout(300)
          const at = `${theme} ${width}px`
          const state = await fileButtonState(page)
          const layout = await fitReport(page)
          s.entry.data[at] = { state, layout }
          assert.ok(state, `${at}: the file button`)
          assert.ok(state.box.width >= 40, `${at}: the button is ${state.box.width}px wide`)
          assert.ok(state.box.left >= 0 && state.box.right <= width, `${at}: inside the screen`)
          assert.ok(layout.headerHeight <= 48, `${at}: header ${layout.headerHeight}px`)
          assert.deepEqual(layout.overlaps, [], `${at}: overlapping controls`)
          assert.deepEqual(layout.outside, [], `${at}: controls outside`)
          assert.ok(layout.overflow[0] <= layout.overflow[1], `${at}: sideways scrolling`)
          assert.ok(await navButton(page).isVisible(), `${at}: the hamburger`)
          assert.deepEqual(await menuWords(page), [], `${at}: nothing named Menu`)
          await s.shot(page, `94-header-${width}-${theme}`, { x: 0, y: 0, width, height: 80 })
          // The dropdown opens inside the screen.
          await menuButton(page).click()
          const menu = fileMenuOf(page)
          await menu.waitFor()
          await menuReady(page)
          const box = await menu.boundingBox()
          assert.ok(
            box.x >= 0 && box.x + box.width <= width,
            `${at}: the dropdown is inside the screen ${JSON.stringify(box)}`,
          )
          assert.equal(await menu.getByRole("menuitem").count(), 3, `${at}: three items`)
          if (width === 320) await s.shot(page, `94-menu-320-${theme}`)
          // Escape closes it (once: the menu closes it itself when Radix does not, see HeaderMenu).
          await page.keyboard.press("Escape")
          await menu.waitFor({ state: "detached", timeout: 5_000 })
          // The sheet: navigation, GitHub, Docs and theme only.
          await navButton(page).click()
          const sheet = page.getByRole("dialog")
          await sheet.waitFor()
          await page.waitForTimeout(400)
          const names = await sheet
            .locator("a, button")
            .evaluateAll((els) =>
              els.map((el) => el.getAttribute("aria-label") ?? el.textContent.trim()),
            )
          s.entry.data[at].sheet = names
          for (const name of ["Import", "Export", "Resetting..."]) {
            assert.ok(!names.includes(name), `${at}: no ${name} in the sheet: ${names}`)
          }
          assert.ok(
            !names.some((name) => /^Validation/.test(name)),
            `${at}: no Validation in the sheet`,
          )
          assert.ok(
            // The sheet's links start with their icon (🚌 Routes).
            names.some((name) => /Routes$/.test(name)),
            `${at}: Navigation is in the sheet`,
          )
          if (width === 390) await s.shot(page, `94-sheet-390-${theme}`)
          await page.keyboard.press("Escape")
          await sheet.waitFor({ state: "detached", timeout: 10_000 })
        }
      }
      await setTheme(page, false)
      await page.setViewportSize({ width: 1280, height: 900 })
    },
  )
  // --- end agent/file-menu ---
  // --- agent/notice-landing scenarios ---
  // 85-89: selecting a notice row on the Validation page (its Subject button, or the row) opens a
  // preview under it: the warning (severity, title, one-line description), an Open link to the page
  // that shows the notice (or why no page does), and the feed rows at fault, the service's calendar or
  // a map, one at a time behind tabs. The page the link opens marks what the notice is about; its
  // validation section stays closed, the notice its error line once opened.
  //   85 BART: the preview by mouse and keyboard, one per table, the Table/Map tabs, no navigation
  //   86 BART: Open lands on the platform, the section closed, the notice one line; an edit that fixes
  //      it leaves it listed, marked fixed
  //   87 BART: notices no page shows say why (a column of a file, a shape no trip uses)
  //   88 BART: a platform's status link opens its notice's preview, in view and focused
  //   89 the preview and the landing warning at 390 and 1280 px, light and dark
  await scenario(
    "85 a selected notice shows a preview: the warning, an Open link, the rows at fault and a map behind Table and Map tabs; mouse and keyboard, one per table, nothing navigates until Open",
    async (s) => {
      const d = (s.entry.data = {})
      const { page } = await bartSession()
      await validationPage(page, "?code=stops_too_close")
      await noticeTable(page, "stops_too_close").waitFor({ timeout: 60_000 })
      d.tables = await noOpenColumn(page)
      assert.ok(d.tables >= 1, `the code's table checked (${d.tables})`)

      d.platform = await openPreviewWhere(page, "stops_too_close", "K10-1")
      assertPreview(d.platform, "stops_too_close")
      assert.equal(d.platform.state, "link")
      assert.ok(d.platform.description, "a one-line description")
      assert.equal(d.platform.link.name, "Open stop K10-1")
      const href = new URL(d.platform.link.href, "http://app.invalid")
      assert.equal(href.pathname, "/stations/parts/map")
      assert.equal(href.searchParams.get("selectedNodeId"), "K10-1")
      assert.equal(href.searchParams.get("noticeCode"), "stops_too_close")
      assert.equal(href.searchParams.get("noticeSubject"), "stop:K10-1")
      assert.match(href.searchParams.get("noticeKey") ?? "", /^[0-9a-z]{1,7}$/)
      // The rows at fault, then the map behind its tab: one view at a time.
      const preview = noticeTable(page, "stops_too_close").getByTestId("notice-preview")
      await preview
        .locator("[data-testid=notice-panel][data-state=ready]")
        .waitFor({ timeout: 60_000 })
      await preview.getByTestId("notice-view-map").waitFor({ timeout: 60_000 })
      d.tabs = await preview.getByRole("tab").allInnerTexts()
      assert.deepEqual(d.tabs, ["Table", "Map"])
      d.platformRows = await readPreview(page, "stops_too_close")
      assert.equal(d.platformRows.feedRows, 2, `the two stops' rows: ${d.platformRows.feedRows}`)
      assert.equal(d.platformRows.map, false, "the map waits behind its tab")
      await s.shot(page, "85-preview")
      await preview.getByTestId("notice-view-map").click()
      await preview.locator("[data-testid=notice-map] canvas").first().waitFor({ timeout: 60_000 })
      d.platformMap = await readPreview(page, "stops_too_close")
      assert.ok(d.platformMap.map, "the map")
      assert.equal(d.platformMap.feedRows, 0, "the rows wait behind their tab")
      await s.shot(page, "85-preview-map")
      assert.equal(new URL(page.url()).pathname, "/validation", "no navigation")
      d.tablesOpen = await noOpenColumn(page)

      // The keyboard: another row's button opens its preview and closes the first (one per table).
      const second = inlineSelect(page, "stops_too_close", 1)
      await second.focus()
      await page.keyboard.press("Enter")
      assert.equal(await second.getAttribute("aria-expanded"), "true")
      d.second = await readPreview(page, "stops_too_close")
      assertPreview(d.second, "stops_too_close")
      d.open = await openPreviews(page)
      assert.equal(
        d.open.filter((table) => table === "notices-stops_too_close").length,
        1,
        `one preview per table: ${d.open}`,
      )
      await page.keyboard.press("Enter")
      assert.equal(await second.getAttribute("aria-expanded"), "false")
      assert.equal(
        await noticeTable(page, "stops_too_close").getByTestId("notice-preview").count(),
        0,
      )
      // The row selects too.
      await inlineRows(page, "stops_too_close").nth(2).locator("td").nth(1).click()
      assert.equal(
        await inlineSelect(page, "stops_too_close", 2).getAttribute("aria-expanded"),
        "true",
      )
      assert.equal(new URL(page.url()).pathname, "/validation", "still no navigation")
    },
  )

  await scenario(
    "86 Open lands on the platform with its validation section closed, the notice one line; an edit that fixes the notice leaves it listed, marked fixed",
    async (s) => {
      const d = (s.entry.data = {})
      const { page, context } = await openApp()
      try {
        await upload(page, feed("bart-ok.zip"))
        await waitForApp(page)
        await validationPage(page, "?code=stops_too_close")
        d.opened = await openFromPreview(page, "stops_too_close", "K10-1")
        const url = new URL(page.url())
        d.url = url.pathname + url.search
        assert.equal(url.pathname, "/stations/parts/map")
        assert.match(url.searchParams.get("noticeKey") ?? "", /^[0-9a-z]{1,7}$/)
        d.warning = await readLandingWarning(page)
        assert.ok(d.warning.closed, "the section is closed on arrival")
        assert.equal(d.warning.title, "Stops too close")
        assert.match(d.warning.severity, /^(Error|Warning|Info)$/)
        assert.ok(d.warning.description, "the description")
        assert.equal(
          d.warning.more,
          0,
          "just the notice's line: no values, rows, map or Check again",
        )
        assert.match(d.warning.back ?? "", /notice=[0-9a-z]{1,7}/)
        // The section scrolls with the platform's fields (MapClickPopup details): they keep their room.
        d.popup = await landingWarning(page).evaluate((el) => {
          const box = el.closest(".overflow-y-auto").getBoundingClientRect()
          return { height: Math.round(box.height), top: Math.round(box.top) }
        })
        assert.ok(d.popup.height >= 200, `the fields' area keeps its height: ${d.popup.height}`)
        await s.shot(page, "86-landed")

        // An edit on the same page that fixes it: K10-1 moves about 110 m north of K10-2. The save
        // rechecks K10-1 by itself, and the section lists the notice, marked fixed.
        await page.getByRole("button", { name: "Edit", exact: true }).first().click()
        const dialog = page.getByRole("dialog")
        await dialog.waitFor()
        const lat = dialog.getByPlaceholder("eg. 48.865")
        d.lat = await lat.inputValue()
        assert.match(d.lat, /^-?\d+\.\d+$/)
        await lat.fill((Number(d.lat) + 0.001).toFixed(6))
        await dialog.getByRole("button", { name: "Edit", exact: true }).click()
        await dialog.waitFor({ state: "detached", timeout: 120_000 })
        // The save's recheck first: no stops_too_close about K10-1 is stored any more.
        const aboutK10 = async () =>
          (await storedNotices(page)).filter(
            (notice) =>
              notice.code === "stops_too_close" &&
              [notice.fields.stopId1, notice.fields.stopId2].includes("K10-1"),
          )
        const until = Date.now() + 120_000
        while ((await aboutK10()).length > 0 && Date.now() < until) await page.waitForTimeout(500)
        d.left = await aboutK10()
        d.afterSave = {
          url: new URL(page.url()).search,
          warnings: await landingWarning(page).count(),
          status: (await statusLines(page)).map((line) => line.text.slice(0, 200)),
        }
        await s.shot(page, "86-after-save")
        assert.equal(d.left.length, 0, `no stops_too_close about K10-1: ${JSON.stringify(d.left)}`)
        // The save reloads the view: the section is closed again; opened, it lists the notice, fixed.
        for (let waited = 0; waited <= 15_000; waited += 500) {
          d.fixed = await readLandingWarning(page)
          if (d.fixed.fixed) break
          await page.waitForTimeout(500)
        }
        assert.equal(d.fixed.title, "Stops too close", "the notice stays, as it was")
        assert.ok(d.fixed.fixed, "marked fixed")
        assert.equal(d.fixed.more, 0, "just the notice's line")
        assert.equal(new URL(page.url()).searchParams.get("noticeCode"), "stops_too_close")
        await s.shot(page, "86-fixed")
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "87 a notice no page shows says why in its preview: a column of a file, a shape no trip uses",
    async (s) => {
      const d = (s.entry.data = {})
      const { page } = await bartSession()
      d.unknown = await openPreview(page, "unknown_column")
      assertPreview(d.unknown, "unknown_column")
      assert.equal(d.unknown.state, "none")
      assert.equal(d.unknown.link, null)
      assert.match(d.unknown.noPage ?? "", /^About the column /)
      await noticeTable(page, "unknown_column").scrollIntoViewIfNeeded()
      await s.shot(page, "87-unknown-column", undefined, true)
      d.unusedShape = await openPreview(page, "unused_shape")
      assertPreview(d.unusedShape, "unused_shape")
      assert.equal(d.unusedShape.state, "none")
      assert.equal(d.unusedShape.noPage, "No page in GTFS Viz shows it.")
      await noticeTable(page, "unused_shape").scrollIntoViewIfNeeded()
      await s.shot(page, "87-unused-shape", undefined, true)
    },
  )

  await scenario(
    "88 a platform's status link opens its notice's preview, in view and focused; a stale key opens none",
    async (s) => {
      const d = (s.entry.data = {})
      const { page } = await bartSession()
      await partsTable(page, "12TH", "K10-1")
      await statusText(page, /^Validation: 1 warning$/)
      const line = statusLine(page)
      // The section is closed until opened; each notice is its error line and its link.
      assert.equal(await line.getByRole("button").first().getAttribute("aria-expanded"), "false")
      assert.equal(await line.locator("[data-notice-item]").count(), 0)
      await line.getByRole("button").first().click()
      const item = line.locator("[data-notice-item=stops_too_close]").first()
      d.item = await item.evaluate((el) => ({
        title: el.querySelector("[data-testid=notice-title]")?.textContent ?? null,
        description: !!el.querySelector("[data-testid=notice-description]"),
        more: el.querySelectorAll(
          "[data-testid=notice-panel], [data-testid=notice-details-toggle], [data-testid=notice-check], table",
        ).length,
      }))
      assert.deepEqual(d.item, { title: "Stops too close", description: true, more: 0 })
      await s.shot(page, "88-section")
      await item.getByRole("link", { name: "See on the Validation page" }).click()
      await page.waitForURL((url) => url.pathname === "/validation", { timeout: 60_000 })
      const url = new URL(page.url())
      d.url = url.pathname + url.search
      assert.equal(url.searchParams.get("code"), "stops_too_close")
      assert.match(url.searchParams.get("notice") ?? "", /^[0-9a-z]{1,7}$/)
      // The whole report, not the notices about the platform only.
      assert.equal(url.searchParams.get("subject"), null)
      assert.equal(await page.getByTestId("subject-filter").count(), 0)
      d.landed = await readPreview(page, "stops_too_close")
      await page.waitForTimeout(500)
      d.landed = await readPreview(page, "stops_too_close")
      assert.ok(d.landed.inView, "the preview is in view")
      d.focused = await page.evaluate(
        () =>
          document.activeElement?.getAttribute("data-testid") ?? document.activeElement?.tagName,
      )
      assert.equal(d.focused, "notice-preview", "the preview has focus")
      const selected = noticeTable(page, "stops_too_close").locator("[data-selected=true]")
      assert.equal(await selected.count(), 1)
      assert.match(await selected.innerText(), /K10-1/)
      assert.equal(d.landed.link?.name, "Open stop K10-1")
      await s.shot(page, "88-in-from-status")
      // One notice: no "See all" link (its own link is enough).
      await partsTable(page, "12TH", "K10-1")
      await statusText(page, /^Validation: 1 warning$/)
      await statusLine(page).getByRole("button").first().click()
      assert.equal(
        await statusLine(page)
          .getByRole("link", { name: "See all on the Validation page" })
          .count(),
        0,
      )
      // A stale notice key selects nothing and throws nothing.
      await validationPage(page, "?code=stops_too_close&notice=zzzzzzz")
      await noticeTable(page, "stops_too_close").waitFor({ timeout: 60_000 })
      assert.equal(
        await noticeTable(page, "stops_too_close").getByTestId("notice-preview").count(),
        0,
      )
      d.errors = result.errors.length
    },
  )

  await scenario(
    "89 the preview and the landing's notice line at 390 and 1280 px, light and dark: inside the screen, focus visible",
    async (s) => {
      const d = (s.entry.data = {})
      for (const width of [1280, 390]) {
        const { page, context } = await openApp({ width, height: width === 390 ? 844 : 900 })
        try {
          await upload(page, feed("bart-ok.zip"))
          await waitForApp(page)
          for (const dark of [false, true]) {
            const key = `${width}-${dark ? "dark" : "light"}`
            await validationPage(page, "?code=stops_too_close")
            await setTheme(page, dark)
            const p = await openPreviewWhere(page, "stops_too_close", "K10-1")
            const geometry = await page.evaluate(() => ({
              scrollX: document.documentElement.scrollWidth - innerWidth,
              preview: (() => {
                const r = document
                  .querySelector("[data-testid=notice-preview]")
                  .getBoundingClientRect()
                return { left: Math.round(r.left), right: Math.round(r.right) }
              })(),
            }))
            d[key] = { preview: { width: p.width, height: p.height, ...geometry } }
            assert.ok(geometry.scrollX <= 1, `${key}: the page does not scroll sideways`)
            assert.ok(
              geometry.preview.left >= 0 && geometry.preview.right <= width,
              `${key}: the preview is inside`,
            )
            // Keyboard focus on the select button is visible.
            const select = inlineSelect(page, "stops_too_close", 0)
            await select.focus()
            await page.keyboard.press("Shift+Tab")
            await page.keyboard.press("Tab")
            const ring = await select.evaluate((el) => {
              const c = getComputedStyle(el)
              return {
                shadow: c.boxShadow,
                outline: c.outlineStyle,
                focus: el.matches(":focus-visible"),
              }
            })
            d[key].ring = ring
            assert.ok(
              ring.focus && (ring.shadow !== "none" || ring.outline !== "none"),
              `${key}: visible focus (${JSON.stringify(ring)})`,
            )
            await s.shot(page, `89-${key}-preview`)
            // The landing's notice line fits the screen too.
            await validationPage(page, "?code=stops_too_close")
            await openFromPreview(page, "stops_too_close", "K10-1")
            const w = await readLandingWarning(page)
            const scrollX = await page.evaluate(
              () => document.documentElement.scrollWidth - innerWidth,
            )
            d[key].landing = { width: w.width, right: w.right, scrollX }
            assert.ok(scrollX <= 1, `${key}: the landing page does not scroll sideways`)
            assert.ok(w.right <= width, `${key}: the warning is inside (${w.right})`)
            await s.shot(page, `89-${key}-landing`)
          }
        } finally {
          await context.close()
        }
      }
    },
  )
  // --- end agent/notice-landing ---
  // --- agent/notice-size ---
  // Long validation output scrolls in a box of its own (76: the trip Map tab's card arrives closed;
  // 8: the importer's dialog):
  //   95 BART: an opened code's rows, in a laptop's window and a phone's
  //   96 over ten notices about one trip, at 1280 and 390 px; about one platform in a map's popup; and
  //      about a platform and a pair of pathways in the pathways editor's panel, at both widths
  //   97 a long code (BART) and long ids (the links feed) at 320 px, and a calendar at 375 and 320 px

  // The open notice in its box: the row under the table's head, the preview down to its end or, when
  // it is taller, to the box's.
  const openInBox = async (page, code, what) => {
    let looks
    for (let waited = 0; waited <= 10_000; waited += 250) {
      looks = await readBox(page, code)
      const underHead = looks.row.top - looks.head.bottom
      if (underHead > -1 && (looks.preview.bottom < looks.height + 1 || underHead < 1)) return looks
      await page.waitForTimeout(250)
    }
    assert.fail(`${what}: the open notice is out of view in its box: ${JSON.stringify(looks)}`)
  }

  await scenario(
    "95 an opened code's rows scroll in their own box, at most 70% of the window high: the table's head and the opened notice stay in view unless the reader scrolls, every column can be reached, the page never moves",
    async (s) => {
      const d = (s.entry.data = {})
      const { page } = await bartSession()
      const code = "trip_headsign_matches_intermediate_stop"
      // As the window shows it (`shot` scrolls everything on this page to the top first).
      const shot = (name) => s.shot(page, `95-${name}`, undefined, true)
      const box = noticeTable(page, code).getByTestId("notice-box")
      const preview = box.getByTestId("notice-preview")
      try {
        for (const [width, height] of [
          [1280, 800],
          [390, 844],
        ]) {
          await page.setViewportSize({ width, height })
          await validationPage(page, `?code=${code}`)
          await inlineRows(page, code).first().waitFor({ timeout: 60_000 })
          await page.waitForTimeout(500)
          const looks = (d[width] = { rows: await readBox(page, code) })
          assert.ok(looks.rows.height <= 0.7 * height, `${width}: ${looks.rows.height} px high`)
          assert.ok(looks.rows.scrolls.y > 0, `${width}: 25 rows scroll in the box`)
          assert.ok(looks.rows.page.x <= 0, `${width}: the page does not scroll sideways`)

          // A row further down opens in view in the box, its rows and then its map; the page stays.
          const select = inlineSelect(page, code, 20)
          await select.scrollIntoViewIfNeeded()
          const before = await readBox(page, code)
          assert.ok(Math.abs(before.head.top) < 1, `${width}: the head stays at the box's top`)
          await select.click()
          await preview
            .locator("[data-testid=notice-panel][data-state=ready]")
            .waitFor({ timeout: 60_000 })
          looks.open = await openInBox(page, code, `${width}, the feed rows`)
          await shot(`${width}-rows`)
          await preview.getByTestId("notice-view-map").click()
          await preview.locator("canvas").first().waitFor({ timeout: 60_000 })
          looks.map = await openInBox(page, code, `${width}, the map`)
          await shot(`${width}-map`)

          // Scrolled by hand while the map loads, the box stays where the reader left it. The next press in
          // the preview brings the notice into view again.
          const drawn = preview.locator("canvas").first()
          await preview.getByTestId("notice-view-table").click()
          await drawn.waitFor({ state: "detached", timeout: 60_000 })
          await box.evaluate((el) => {
            el.querySelector("[data-testid=notice-view-map]").dispatchEvent(
              new MouseEvent("mousedown", { bubbles: true }),
            )
            el.scrollTop = 0
          })
          await drawn.waitFor({ timeout: 60_000 })
          await page.waitForTimeout(1000)
          looks.byHand = await box.evaluate((el) => el.scrollTop)
          assert.equal(looks.byHand, 0, `${width}: the box moved after the reader scrolled it`)
          await preview.getByTestId("notice-view-table").click()
          await drawn.waitFor({ state: "detached", timeout: 60_000 })
          await preview.getByTestId("notice-view-map").click()
          await drawn.waitFor({ timeout: 60_000 })
          looks.again = await openInBox(page, code, `${width}, the map again`)
          for (const [view, seen] of [
            ["the feed rows", looks.open],
            ["the map", looks.map],
          ]) {
            assert.equal(seen.page.y, before.page.y, `${width}: ${view} moved the page`)
            assert.ok(seen.page.x <= 0, `${width}: ${view} made the page scroll sideways`)
            assert.ok(seen.height <= 0.7 * height, `${width}: ${view}: ${seen.height} px high`)
            // On a laptop the notice is whole in the box, with its rows and with its map.
            if (width === 1280)
              assert.ok(seen.preview.bottom < seen.height + 1, `${view}: ${JSON.stringify(seen)}`)
          }

          // The last column can be reached; the preview stays in the visible part.
          await box.evaluate((el) => (el.scrollLeft = el.scrollWidth))
          looks.right = await readBox(page, code)
          if (width === 390) assert.ok(looks.right.scrolls.x > 0, "390: a table wider than its box")
          assert.ok(looks.right.lastColumn.right <= looks.right.width + 1, `${width}: last column`)
          assert.ok(looks.right.preview.left > -1, `${width}: the preview's left edge`)
          assert.ok(looks.right.preview.right <= looks.right.width + 1, `${width}: its right edge`)
          await shot(`${width}-right`)
          // Closed for the next width.
          await select.click()
          await preview.waitFor({ state: "detached", timeout: 5_000 })
        }
      } finally {
        await page.setViewportSize({ width: 1280, height: 900 })
      }
    },
  )

  await scenario(
    "96 over ten notices about one subject: the open section's list scrolls in at most 256 px, the page under it in view; in a map's popup, or a panel of the pathways editor that scrolls, it scrolls with that",
    async (s) => {
      const d = (s.entry.data = {})
      // A second pathway between two nodes of the station: the editor draws the two as one line, with one
      // panel.
      const { page, context } = await linksSession(() => {
        const zip = new JSZip()
        for (const [name, text] of Object.entries(linksFeedFiles()))
          zip.file(
            name,
            name === "pathways.txt" ? `${text.trimEnd()}\r\nPW_BA2,G1,P2,1,1,\r\n` : text,
          )
        return zip.generateAsync({ type: "nodebuffer" })
      })
      try {
        // Twelve more of a trip's notice, a platform's and a pathway's, each about a row of its own.
        await page.evaluate(() => {
          const value = JSON.parse(sessionStorage.getItem("gtfs_validation_status"))
          const { notices, summary, counts } = value.outcome
          for (const [code, id] of [
            ["trip_headsign_matches_intermediate_stop", "T_zz_headsign"],
            ["pathway_unreachable_location", "U1"],
            ["pathway_to_platform_with_boarding_areas", "PW_BA"],
          ]) {
            const first = notices.find(
              (notice) => notice.code === code && notice.notice.includes(`"${id}"`),
            )
            for (let row = 1001; row <= 1012; row++)
              notices.push({
                ...first,
                csvRowNumber: row,
                notice: JSON.stringify({ ...JSON.parse(first.notice), csvRowNumber: row }),
              })
            summary.find((entry) => entry.code === code).totalNotices += 12
            counts[`${first.severity.toLowerCase()}s`] += 12
          }
          sessionStorage.setItem("gtfs_validation_status", JSON.stringify(value))
        })
        await page.reload()
        await menuButton(page).waitFor({ timeout: 120_000 })

        const section = statusLine(page)
        const list = section.locator("[data-notice-list]")
        const readList = () =>
          list.evaluate((el) => {
            const box = el.getBoundingClientRect()
            const items = [...el.querySelectorAll("li")]
            const last = items.at(-1).getBoundingClientRect()
            return {
              items: items.length,
              height: el.clientHeight,
              scrolls: el.scrollHeight - el.clientHeight,
              overflow: getComputedStyle(el).overflowY,
              lastInView: last.top > box.top - 1 && last.bottom < box.bottom + 1,
              page: { x: document.documentElement.scrollWidth - innerWidth, y: scrollY },
            }
          })
        const seeAll = section.getByRole("link", { name: "See all on the Validation page" })
        const inWindow = (el) => {
          const { top, bottom } = el.getBoundingClientRect()
          return top >= 0 && bottom <= innerHeight
        }
        const openSection = async () => {
          const toggle = section.getByRole("button").first()
          if ((await toggle.getAttribute("aria-expanded")) === "false") await toggle.click()
          await section.scrollIntoViewIfNeeded()
        }
        for (const [width, height] of [
          [1280, 900],
          [390, 844],
        ]) {
          await page.setViewportSize({ width, height })
          await nav(page, "/trips/table?selectedTripId=T_zz_headsign")
          await statusText(page, /^Validation: .*1\d infos/)
          await openSection()
          const looks = (d[width] = { open: await readList() })
          assert.equal(looks.open.items, 10)
          assert.ok(looks.open.height <= 256, `${width}: the list is ${looks.open.height} px high`)
          assert.ok(looks.open.scrolls > 0, `${width}: the list scrolls`)
          assert.ok(looks.open.page.x <= 0, `${width}: the page does not scroll sideways`)
          assert.match((await list.innerText()).trim(), /and \d+ more$/, "the end of the list")
          assert.ok(await seeAll.evaluate(inWindow), `${width}: See all is in view under the list`)
          await s.shot(page, `96-trip-${width}`)
          await list.evaluate((el) => (el.scrollTop = el.scrollHeight))
          looks.end = await readList()
          assert.ok(looks.end.lastInView, `${width}: the last notice can be reached`)
          assert.equal(looks.end.page.y, looks.open.page.y, `${width}: the page stays`)
        }
        await page.setViewportSize({ width: 1280, height: 900 })

        // The popup of a platform on its station's map scrolls itself: one scrollbar, not two.
        await nav(page, "/stations/parts/map?selectedStationId=ST1&selectedNodeId=U1")
        await statusText(page, /^Validation: /)
        await section.getByRole("button").first().click()
        d.popup = await readList()
        assert.equal(d.popup.items, 10)
        assert.equal(d.popup.overflow, "visible", "the list has no scroll of its own in the popup")
        await seeAll.scrollIntoViewIfNeeded()
        assert.ok(await seeAll.evaluate(inWindow), "See all can be reached in the popup")
        await s.shot(page, "96-popup")

        // So does a panel of the pathways editor on a phone and, with two pathways, on a desktop.
        const panelScrolls = () =>
          section.evaluate((el) => {
            let panel = el.parentElement
            while (panel && !/auto|scroll/.test(getComputedStyle(panel).overflowY))
              panel = panel.parentElement
            return panel ? panel.scrollHeight - panel.clientHeight : 0
          })
        for (const [key, width, selected, title, panelMoves] of [
          ["node-1280", 1280, "selectedNodeId=U1", "Node Information", false],
          ["node-390", 390, "selectedNodeId=U1", "Node Information", true],
          ["pathways-1280", 1280, "selectedPathwayId=PW_BA", "Pathway Connections", true],
          ["pathways-390", 390, "selectedPathwayId=PW_BA", "Pathway Connections", true],
        ]) {
          await page.setViewportSize({ width, height: 844 })
          // From another page, as a notice's link: the editor keeps a selection it has.
          await nav(page, "/trips")
          await nav(page, `/stations/pathways/flow/column?selectedStationId=ST1&${selected}`)
          await page.getByRole("heading", { name: title }).waitFor({ timeout: 60_000 })
          await statusText(page, /^Validation: .*1\d (errors|warnings)/)
          await openSection()
          const looks = (d[key] = { ...(await readList()), panel: await panelScrolls() })
          assert.equal(looks.items, 10, key)
          assert.equal(looks.overflow, panelMoves ? "visible" : "auto", `${key}: ${looks.overflow}`)
          if (panelMoves) assert.ok(looks.panel > 0, `${key}: the panel scrolls`)
          else {
            assert.equal(looks.panel, 0, `${key}: only the list scrolls`)
            assert.ok(looks.height <= 256 && looks.scrolls > 0, `${key}: ${looks.height} px high`)
          }
          await seeAll.scrollIntoViewIfNeeded()
          assert.ok(await seeAll.evaluate(inWindow), `${key}: See all can be reached`)
          await s.shot(page, `96-${key}`)
        }
      } finally {
        await context.close()
      }
    },
  )

  await scenario(
    "97 an id or a code wider than a phone's screen breaks into lines and a short word does not: in the preview, with its rows, its map and its calendar, on the trip's map card and in the page's section",
    async (s) => {
      const d = (s.entry.data = {})
      // How far a frame's content runs past its right edge. A table in a box of its own does not count.
      const past = (frame) => frame.evaluate((el) => el.scrollWidth - el.clientWidth)
      const previewOf = (page, code) => noticeTable(page, code).getByTestId("notice-preview")
      const phone = { width: 320, height: 700 }

      const { page: bart } = await bartSession()
      try {
        await bart.setViewportSize(phone)
        await openPreview(bart, "trip_headsign_matches_intermediate_stop")
        d.code = await past(previewOf(bart, "trip_headsign_matches_intermediate_stop"))
      } finally {
        await bart.setViewportSize({ width: 1280, height: 900 })
      }

      // A trip and its shape, each with an id that has over 70 characters and no space.
      const long = (id) => `${id}_${"LONGIDENTIFIER".repeat(5)}`
      const { page } = await markSession("notice-size-ids", () => {
        const zip = new JSZip()
        for (const [name, text] of Object.entries(linksFeedFiles()))
          zip.file(name, text.replace(/\b(?:T_zz_shape|SH_ONE)\b/g, long))
        return zip.generateAsync({ type: "nodebuffer" })
      })
      await page.setViewportSize(phone)
      const code = "stop_too_far_from_shape"
      const preview = previewOf(page, code)
      await openPreviewWhere(page, code, /T_zz_shape_LONG/)
      await preview
        .locator("[data-testid=notice-panel][data-state=ready]")
        .waitFor({ timeout: 60_000 })
      d.rows = await past(preview)
      await preview.getByTestId("notice-view-map").click()
      await preview.locator("canvas").first().waitFor({ timeout: 60_000 })
      d.map = await past(preview)
      await s.shot(page, "97-preview", undefined, true)

      // A calendar's weekdays stay whole: in one line at 375 px, in two where one has no room for them.
      const noDay = "service_has_no_active_day_of_the_week"
      const strip = previewOf(page, noDay)
      await openPreview(page, noDay)
      await strip.getByTestId("notice-view-calendar").click()
      const weekdays = strip.getByRole("group", { name: "Weekdays the service runs" })
      await weekdays.waitFor({ timeout: 60_000 })
      for (const width of [375, 320]) {
        await page.setViewportSize({ width, height: 700 })
        await page.waitForTimeout(500)
        const { lines, tops } = await weekdays.evaluate((el) => ({
          lines: [...el.children].map((day) => {
            const name = document.createRange()
            name.selectNodeContents(day.firstChild)
            return name.getClientRects().length
          }),
          tops: [...el.children].map((day) => Math.round(day.getBoundingClientRect().top)),
        }))
        assert.deepEqual(lines, Array(7).fill(1), `${width}: lines per weekday`)
        if (width === 375) assert.equal(new Set(tops).size, 1, `${width}: the days in one line`)
        d[`calendar${width}`] = await past(strip)
        await s.shot(page, `97-calendar-${width}`, undefined, true)
      }

      await openFromPreview(page, code, /T_zz_shape_LONG/)
      const card = page.locator('[data-notice-highlight][data-notice-mark="map"]').first()
      await card.waitFor({ timeout: 60_000 })
      assert.match(await card.innerText(), new RegExp(long("SH_ONE")))
      d.card = await past(card)
      await card.getByTestId("notice-map-open").click()
      await card.locator("canvas").first().waitFor({ timeout: 60_000 })
      d.cardOpen = await past(card)
      const section = statusLine(page)
      await section.getByRole("button").first().click()
      const list = section.locator("[data-notice-list]")
      assert.match(await list.innerText(), /Shape SH_ONE_LONG/)
      d.section = await past(section)
      d.list = await past(list)
      await s.shot(page, "97-trip")
      for (const [frame, px] of Object.entries(d))
        assert.ok(px <= 0, `${frame}: ${px} px past its right edge: ${JSON.stringify(d)}`)
    },
  )
  // --- end agent/notice-size ---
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
