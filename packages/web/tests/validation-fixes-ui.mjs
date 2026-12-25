// Clicks through the fixes of the real web app (Vite dev server, headless Chromium) and saves
// screenshots for visual review: Fix and Fix all on the Validation page, the review they open on the
// Edits page, Run validation, Save and the report after it. Not part of `yarn test`: it needs a staged
// gtfs extension repository whose build has gtfs_validation_fixes() (gtfs 1.2.0).
//
//   GTFS_VALIDATION_REPOSITORY=<staged repo> [GTFS_CHROMIUM=<exe>] \
//     node packages/web/tests/validation-fixes-ui.mjs <new out dir>
//
// The feed is helpers/fixes-feed.mjs (17 notices, 12 with a fix, 11 edits), the page clock 2026-12-01.
//   1 the Validation page: Fix all with its count, "1 fixable" on the codes with a fix, a Fix link on the
//     notices that have one and none on the others
//   2 Fix (by keyboard) opens the Edits page: the notice, its fix, the problem next to what fixes it, the
//     focus on it, nothing saved; a reload shows the same; Cancel goes back to the notice
//   3 Run validation says the notice is gone and saves nothing; Stop ends one that runs
//   4 Save: the edit is listed below, the header has its Edits tab, the report loses the notice, and the
//     pair of close stops that names the edited stop first now is nothing new
//   5 a link to a fix the report no longer has says so
//   6 Fix all: every edit with its notice, Run validation, Save, an export with every edited file; the
//     report keeps the 5 notices without a fix and has no Fix all; the Edits page's table says what
//     changed in a column it does not have
//   7 a value edited in the app after the validation is not overwritten
//   8 390 px wide: the problem and the fix of every edit are in view, no sideways scroll; the dark
//     theme
//   9 170 edits (longFeedFiles): the review and the lists of saved edits show a page at a time, and the
//     keyboard stays in the list after its last page; Fix all asks to check the names it writes
//  10 a report that may be out of date offers no fixes until Validate again; a fix opened while the last
//     edit is checked waits for it
//  11 the importer's report (a feed without stops.txt) has no Fix
//  12 a second fix opened after a save waits for the save's check too; what a save did to the report is
//     shown until the next edit, a Revert here
// Writes <out>/result.json and the screenshots.
import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer as httpServer } from "node:http"
import { join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const env = process.env
const staged = env.GTFS_VALIDATION_REPOSITORY && resolve(env.GTFS_VALIDATION_REPOSITORY)
const outDir = process.argv[2] && resolve(process.argv[2])
assert.ok(staged && outDir, "set GTFS_VALIDATION_REPOSITORY and pass a new out dir")
await mkdir(outDir, { recursive: false })

const webRoot = fileURLToPath(new URL("..", import.meta.url))
const { chromium } = await import("@playwright/test")
const { createServer } = await import("vite")
const { default: JSZip } = await import("jszip")
const { fixesFeedFiles, longFeedFiles } = await import("./helpers/fixes-feed.mjs")

const repo = httpServer(async (req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*")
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
const MIXED = "mixed_case_recommended_field"
const FIXABLE = 12
const NOTICES = 17
// One less than the notices: two are about the same empty arrival time.
const EDITS = 11
const result = { scenarios: [], errors: [], console: [] }
let browser
let page

const shot = async (name) => {
  await page.waitForTimeout(300)
  await page.screenshot({ path: join(outDir, `${name}.png`), fullPage: true })
}

const scenario = async (name, run) => {
  const entry = { name, passed: false }
  result.scenarios.push(entry)
  console.log(`SCENARIO ${name}`)
  try {
    await run()
    entry.passed = true
  } catch (error) {
    entry.failure = String(error?.stack || error)
    console.log(`  FAILED ${entry.failure.split("\n").slice(0, 4).join("\n  ")}`)
    await shot(`${name.split(" ")[0]}-failure`).catch(() => {})
  }
  if (entry.passed) console.log("  PASS")
}

// A client-side navigation (the router follows popstate): the open dataset stays.
const nav = async (url) => {
  await page.evaluate((target) => {
    history.pushState({}, "", target)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }, url)
  await page.waitForTimeout(500)
}
const path = () => page.evaluate(() => location.pathname + location.search)
const review = () => page.getByTestId("fix-review")
const edits = async () =>
  review()
    .getByTestId("fix-edit")
    .evaluateAll((rows) =>
      rows.map((row) =>
        [...row.children].map((cell) => cell.innerText.replace(/\s+/g, " ").trim()).join(" | "),
      ),
    )
const storedNotices = () =>
  page.evaluate(() =>
    JSON.parse(sessionStorage.getItem("gtfs_validation_status")).outcome.notices.map(
      ({ code, severity }) => ({ code, severity }),
    ),
  )
const editRows = () =>
  page.evaluate(async () => {
    const { default: DuckDB } = await import("/context/duckdbConfig.tsx")
    const { conn } = await DuckDB()
    const { EDIT_TABLES } = await import("/lib/duckdb/DataEditing/editsState.ts")
    let count = 0
    for (const table of EDIT_TABLES) {
      const rows = await conn.query(`SELECT count(*)::INTEGER AS n FROM ${table}`)
      count += rows.toArray()[0].n
    }
    return count
  })
// Counts a recheck as running, and as finished.
const recheckState = (step) =>
  page.evaluate(async (name) => {
    const state = await import("/lib/gtfs-validation/recheckState.ts")
    state[name]()
  }, step)
const openCode = async (code) => {
  await page.getByRole("button", { name: `Show notices of ${code}`, exact: true }).click()
  await page.getByTestId(`notices-${code}`).waitFor()
}
const fixLinks = (code) => page.getByTestId(`notices-${code}`).getByTestId("notice-fix")
// The end of a list that shows a page of rows at a time. The page keeps the view it does not show.
const showing = (list) =>
  list
    .getByText(/^Showing /)
    .filter({ visible: true })
    .innerText()
const moreButton = (list) => list.getByRole("button", { name: /^Show \d+ more$/ })
const focused = () => page.evaluate(() => document.activeElement?.textContent.trim())
const openApp = async () => {
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  page = await context.newPage()
  page.on("pageerror", (error) => result.errors.push(String(error)))
  page.on("console", (message) => {
    if (message.type() === "error") result.console.push(message.text().slice(0, 500))
  })
  await page.clock.setFixedTime(DAY)
  await page.goto(`http://127.0.0.1:${server.httpServer.address().port}/`)
  await page.getByRole("button", { name: "Choose file", exact: true }).waitFor({ timeout: 180_000 })
  await page.waitForTimeout(4000)
}
const choose = (file) => page.locator('input[type="file"]').setInputFiles(join(outDir, file))
const importFeed = async (file = "fixes.zip") => {
  await openApp()
  await choose(file)
  await page.waitForURL((url) => url.pathname !== "/", { timeout: 180_000 })
  await page.getByRole("button", { name: /^File/ }).waitFor({ timeout: 60_000 })
  await page.waitForTimeout(1500)
}

try {
  for (const [file, files] of [
    ["fixes.zip", fixesFeedFiles()],
    ["long.zip", longFeedFiles()],
    ["no-stops.zip", { ...fixesFeedFiles(), "stops.txt": null }],
  ]) {
    const zip = new JSZip()
    for (const [name, text] of Object.entries(files)) if (text !== null) zip.file(name, text)
    await writeFile(join(outDir, file), await zip.generateAsync({ type: "nodebuffer" }))
  }
  await server.listen()
  browser = await chromium.launch({
    executablePath: env.GTFS_CHROMIUM || undefined,
    args: ["--use-angle=swiftshader", "--enable-unsafe-swiftshader"],
  })
  await importFeed()

  await scenario("1 the Validation page offers the fixes", async () => {
    await nav("/validation")
    const all = page.getByTestId("fix-all")
    await all.waitFor()
    assert.match(await all.innerText(), new RegExp(`Fix all\\s+${FIXABLE} of ${NOTICES} notices`))
    assert.equal((await storedNotices()).length, NOTICES)
    const row = (code) => page.locator(`tr[data-code="${code}"]`)
    assert.equal(await row(MIXED).getByTestId("code-fixable").innerText(), "1 fixable")
    assert.equal(await row("unused_station").getByTestId("code-fixable").count(), 0)
    await openCode("missing_recommended_field")
    await openCode("unused_station")
    await openCode(MIXED)
    // Two notices, one of them (a trip without a headsign) with a fix.
    assert.equal(await fixLinks("missing_recommended_field").count(), 1)
    assert.equal(await fixLinks("unused_station").count(), 0)
    assert.equal(await fixLinks(MIXED).count(), 1)
    const size = await fixLinks(MIXED).boundingBox()
    assert.ok(size.height >= 24 && size.width >= 24, "a target of at least 24 px")
    await shot("1-validation")
  })

  let fixUrl
  await scenario("2 Fix shows the problem next to the fix", async () => {
    await fixLinks(MIXED).focus()
    await page.keyboard.press("Enter")
    await review().getByTestId("fix-edit").first().waitFor()
    fixUrl = await path()
    assert.match(fixUrl, /^\/export\?fix=[0-9a-z%"]+$/)
    assert.deepEqual(await edits(), ["stop S1 stops.txt | Stop Name | MAIN STREET | Main Street"])
    assert.equal(
      await review().getByTestId("fix-description").innerText(),
      "Fix: Write the text in mixed case. This is its likeliest spelling: check it.",
    )
    assert.equal(
      await review().getByTestId("fix-plan").innerText(),
      "1 edit in stops.txt, not saved yet.",
    )
    assert.equal(
      await page.evaluate(() => document.activeElement?.getAttribute("data-testid")),
      "fix-review",
      "the review has the focus",
    )
    assert.equal(await page.getByText("No edits to review").isVisible(), false)
    assert.equal(await editRows(), 0, "nothing is saved")
    await shot("2-fix")

    await page.reload()
    await review().getByTestId("fix-edit").first().waitFor({ timeout: 120_000 })
    assert.equal(await path(), fixUrl)
    assert.equal((await edits()).length, 1, "a reload shows the same fix")

    await review().getByRole("link", { name: "Cancel" }).click()
    await page.getByTestId("notice-preview").waitFor({ timeout: 60_000 })
    assert.match(await path(), new RegExp(`^/validation\\?code=${MIXED}&notice=`))
    assert.equal(await editRows(), 0)
  })

  await scenario("3 Run validation checks the fix and saves nothing", async () => {
    await fixLinks(MIXED).click()
    const before = await storedNotices()
    await review().getByRole("button", { name: "Run validation" }).click()
    const check = review().getByTestId("fix-check")
    await check.waitFor({ timeout: 120_000 })
    assert.equal(
      (await check.innerText()).replace(/\s+/g, " ").trim(),
      "Validation no longer finds this notice and finds nothing new. Nothing is saved yet.",
    )
    assert.equal(await check.getAttribute("data-good"), "true")
    await shot("3-checked")
    assert.equal(await editRows(), 0, "a check saves nothing")
    assert.deepEqual(await storedNotices(), before, "the report stays as it is")

    await review().getByRole("button", { name: "Run validation" }).click()
    await review().getByRole("button", { name: "Stop" }).click()
    await review().getByRole("button", { name: "Run validation" }).waitFor({ timeout: 60_000 })
    assert.equal(await review().getByRole("alert").count(), 0, "a stopped check is no error")
  })

  await scenario("4 Save", async () => {
    await review().getByRole("button", { name: "Save", exact: true }).click()
    await review().getByRole("heading", { name: "Saved 1 edit" }).waitFor({ timeout: 60_000 })
    await review().getByTestId("fix-check").waitFor({ timeout: 120_000 })
    assert.equal(await path(), "/export")
    assert.equal(
      (await review().getByTestId("fix-saved").innerText()).trim(),
      "Validation no longer finds this notice and finds nothing new.",
    )
    await page.getByRole("heading", { name: /Station and pathway changes/ }).waitFor()
    await page.getByRole("link", { name: /Edits/ }).first().waitFor()
    await shot("4-saved")
    assert.equal(await editRows(), 1)
    const left = await storedNotices()
    assert.equal(left.length, NOTICES - 1)
    assert.ok(!left.some(({ code }) => code === MIXED))
    assert.ok(left.some(({ code }) => code === "stops_too_close"))
    await review().getByRole("link", { name: "Back to Validation" }).click()
    await page.getByTestId("fix-all").waitFor()
    assert.match(
      await page.getByTestId("fix-all").innerText(),
      new RegExp(`${FIXABLE - 1} of ${NOTICES - 1} notices`),
    )
  })

  await scenario("5 a fix the report no longer has", async () => {
    await nav(fixUrl)
    await review().getByTestId("fix-none").waitFor()
    assert.match(await review().innerText(), /The validation report no longer has this notice/)
    assert.equal(await review().getByRole("button", { name: "Save" }).count(), 0)
    await shot("5-no-longer")
  })

  await scenario("6 Fix all", async () => {
    await nav("/validation")
    await page.getByRole("link", { name: "Fix all", exact: true }).click()
    await review().getByTestId("fix-edit").first().waitFor()
    assert.equal(await path(), "/export?fix=all")
    assert.equal(
      await review().getByRole("heading").first().innerText(),
      `Fix ${FIXABLE - 1} notices`,
    )
    const rows = await edits()
    assert.equal(rows.length, EDITS - 1)
    assert.ok(
      rows.some((row) =>
        /^trip T2, sequence 1 stop_times\.txt \| Arrival \| empty \| 09:00:00 \| .*Missing trip edge/.test(
          row,
        ),
      ),
      "a row in stop_times.txt, with its notices",
    )
    assert.ok(
      rows.includes(
        "service S5 calendar.txt | Whole row | In the file | Deleted | Service has no active day of the week",
      ),
      "a deleted row",
    )
    assert.deepEqual(
      rows.filter((row) => row.startsWith("route R1 ")).map((row) => row.split(" | ")[1]),
      ["Route Long Name", "Route Text Color"],
      "a row's edits are in the order of its file's columns",
    )
    assert.equal(await review().getByTestId("fix-spelling").count(), 0, "no name to check")
    // The edit saved in 4 can still be exported while others are reviewed.
    await page.getByRole("button", { name: "Export Edit Files" }).waitFor()
    await shot("6-fix-all")
    await review().getByRole("button", { name: "Run validation" }).click()
    await review().getByTestId("fix-check").waitFor({ timeout: 120_000 })
    assert.match(
      await review().getByTestId("fix-check").innerText(),
      new RegExp(
        `^Validation no longer finds these ${FIXABLE - 1} notices and finds nothing new\\.`,
      ),
    )
    await shot("6-checked")
    await review().getByRole("button", { name: "Save", exact: true }).click()
    await review()
      .getByRole("heading", { name: `Saved ${EDITS - 1} edits` })
      .waitFor({ timeout: 60_000 })
    await review().getByTestId("fix-check").waitFor({ timeout: 120_000 })
    assert.equal(await review().getByTestId("fix-check").getAttribute("data-good"), "true")
    await shot("6-saved")
    // The export has every edited file, stops.txt too: it had an edit when the page was opened again.
    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 60_000 }),
      page.getByRole("button", { name: "Export Edit Files" }).click(),
    ])
    const exported = await JSZip.loadAsync(await readFile(await download.path()))
    assert.deepEqual(
      Object.values(exported.files)
        .filter(({ dir }) => !dir)
        .map(({ name }) => name)
        .sort(),
      ["calendar", "pathways", "routes", "stop_times", "stops", "trips"].map(
        (table) => `edited_gtfs/${table}.csv`,
      ),
    )
    const left = (await storedNotices()).map(({ code }) => code).sort()
    assert.deepEqual(left, [
      "missing_recommended_field",
      "missing_recommended_file",
      "start_and_end_range_out_of_order",
      "stops_too_close",
      "unused_station",
    ])
    await review().getByRole("link", { name: "Back to Validation" }).click()
    await page.getByRole("heading", { name: "Validation", exact: true }).waitFor()
    assert.equal(await page.getByTestId("fix-all").count(), 0, "nothing is left to fix")
    await shot("6-validation")

    await nav("/export?view=table")
    await page.getByRole("button", { name: "stops.txt" }).click()
    await page.getByRole("cell", { name: "S1", exact: true }).click()
    const others = page.getByTestId("other-field-edit")
    await others.first().waitFor()
    assert.deepEqual(
      (await others.allInnerTexts()).map((text) => text.trim()),
      ["Stop Description: Main Street → empty"],
    )
    await shot("6-table")

    // A trip's stop times, as the feed has them and as they are now.
    await page.getByRole("button", { name: "stop_times.txt" }).click()
    await page.getByRole("button", { name: "Compare", exact: true }).first().click()
    const changed = page.getByRole("row").filter({ hasText: "~" })
    await changed.first().waitFor()
    assert.deepEqual(
      await changed.evaluateAll((rows) =>
        rows.map((row) => [...row.cells].map((cell) => cell.textContent.trim()).join(" ")),
      ),
      ["~ 1 S3 — 09:00:00 ~ 1 S3 09:00:00 09:00:00"],
      "the arrival time that was missing",
    )
    await shot("6-stop-times")
  })

  await scenario("7 a value edited since the validation is not overwritten", async () => {
    await page.context().close()
    await importFeed()
    // The report as it was before the edit: the app rechecks its own saves, another tab's edit or the
    // command line's it does not see.
    await page.evaluate(async () => {
      const { default: DuckDB } = await import("/context/duckdbConfig.tsx")
      const { conn } = await DuckDB()
      const columns = "stop_id, stop_name, stop_lat, stop_lon, location_type_name, parent_station"
      await conn.query(
        `INSERT INTO EditStopTable (row_id, ${columns}, status) SELECT row_id, ${columns}, 'edit' FROM stops WHERE stop_id = 'S1'`,
      )
      await conn.query("UPDATE EditStopTable SET stop_name = 'My Own Name' WHERE stop_id = 'S1'")
    })
    await nav("/validation")
    await openCode(MIXED)
    await fixLinks(MIXED).click()
    await review().getByTestId("fix-skipped").waitFor()
    assert.match(
      await review().getByTestId("fix-skipped").innerText(),
      /1 notice: The value was edited after the feed was validated\./,
    )
    assert.equal(await review().getByRole("button", { name: "Save" }).count(), 0)
    await shot("7-edited-since")
  })

  await scenario("8 390 px wide, and dark", async () => {
    await page.setViewportSize({ width: 390, height: 844 })
    const fits = async (where) =>
      assert.ok(
        await page.evaluate(
          () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
        ),
        `${where}: no sideways scroll`,
      )
    await nav("/validation")
    await page.getByTestId("fix-all").waitFor()
    await fits("the Validation page")
    await shot("8-phone-validation")
    await nav("/export?fix=all")
    await review().getByTestId("fix-edit").first().waitFor()
    await fits("the review")
    const cut = await review()
      .locator('[data-testid="fix-old"], [data-testid="fix-new"]')
      .evaluateAll((cells) =>
        cells
          .filter((cell) => {
            const { left, right } = cell.getBoundingClientRect()
            const inner = cell.firstElementChild.getBoundingClientRect()
            return left < 0 || right > innerWidth || inner.right > right + 1
          })
          .map((cell) => cell.innerText),
      )
    assert.deepEqual(cut, [], "the problem and the fix are in view")
    await shot("8-phone-fix-all")
    await page.setViewportSize({ width: 1280, height: 900 })
    await page.evaluate(() => document.documentElement.classList.add("dark"))
    await review().getByRole("button", { name: "Run validation" }).click()
    await review().getByTestId("fix-check").waitFor({ timeout: 120_000 })
    await shot("8-dark-fix-all")
  })

  await scenario("9 long lists show a page at a time", async () => {
    await page.context().close()
    await importFeed("long.zip")
    await nav("/export?fix=all")
    await review().getByTestId("fix-edit").first().waitFor()
    assert.equal((await edits()).length, 25)
    assert.equal(await showing(review()), "Showing 25 of 170")
    assert.equal(
      await review().getByTestId("fix-spelling").innerText(),
      "For 110 names the fix is the likeliest spelling: check them before you save.",
    )
    await moreButton(review()).click()
    assert.equal((await edits()).length, 50)
    assert.equal(await showing(review()), "Showing 50 of 170")
    assert.match(await focused(), /^Show 25 more$/)
    await review().getByRole("button", { name: "Save", exact: true }).click()
    await review().getByRole("heading", { name: "Saved 170 edits" }).waitFor({ timeout: 60_000 })
    await review().getByTestId("fix-check").waitFor({ timeout: 120_000 })
    assert.equal(await review().getByTestId("fix-check").getAttribute("data-good"), "true")
    assert.equal(await editRows(), 110 + 60 * 3)

    const stops = page.locator("section", {
      has: page.getByRole("heading", { name: "Station and pathway changes (110)" }),
    })
    const views = () => stops.getByRole("link", { name: "View", exact: true }).count()
    assert.equal(await views(), 100)
    assert.equal(await showing(stops), "Showing 100 of 110")
    await shot("9-by-category")
    await moreButton(stops).focus()
    await page.keyboard.press("Enter")
    assert.equal(await showing(stops), "Showing 110 of 110")
    assert.equal(await views(), 110)
    assert.equal(await moreButton(stops).count(), 0, "no more to show")
    assert.equal(await focused(), "Showing 110 of 110", "the keyboard stays in the list")

    await nav("/export?view=table")
    const file = page.getByRole("button", { name: /^stop_times\.txt/ })
    await file.click()
    assert.match(await file.innerText(), /180 edits across 60 trips/)
    const compare = page.getByRole("button", { name: "Compare", exact: true })
    await compare.first().waitFor()
    assert.equal(await compare.count(), 50)
    assert.equal(await showing(page), "Showing 50 of 60")
    await shot("9-by-table")
    await moreButton(page).click()
    assert.equal(await compare.count(), 60)
    assert.equal(await showing(page), "Showing 60 of 60")
  })

  await scenario("10 no fixes from a report that may be out of date", async () => {
    await page.context().close()
    await importFeed()
    await nav("/validation")
    const all = page.getByTestId("fix-all")
    await all.waitFor()
    // What a recheck that fails leaves (recheck.ts markOutdated).
    await page.evaluate(async () => {
      const status = await import("/lib/gtfs-validation/status.ts")
      const stored = status.getValidationStatus()
      status.setValidationStatus({ ...stored, outdated: { reason: "The recheck failed." } })
    })
    const again = page.getByRole("button", { name: "Validate again" })
    await again.waitFor()
    assert.equal(await all.count(), 0)
    await openCode(MIXED)
    assert.equal(await fixLinks(MIXED).count(), 0)
    assert.equal(await page.getByTestId("code-fixable").count(), 0)
    await nav("/export?fix=all")
    await review().getByTestId("fix-outdated").waitFor()
    assert.equal(await review().getByRole("button").count(), 0, "nothing to save")
    await shot("10-outdated")
    await review().getByRole("link", { name: "Back to Validation" }).click()
    await again.click()
    await all.waitFor({ timeout: 120_000 })
    assert.match(await all.innerText(), new RegExp(`${FIXABLE} of ${NOTICES} notices`))

    // A save whose recheck runs.
    await recheckState("recheckStarted")
    await page.getByRole("link", { name: "Fix all", exact: true }).click()
    await review().getByTestId("fix-waiting").waitFor()
    assert.equal(await review().getByRole("button").count(), 0)
    await recheckState("recheckFinished")
    await review().getByTestId("fix-edit").first().waitFor()
    assert.equal((await edits()).length, EDITS)
  })

  await scenario("11 the importer's report has no Fix", async () => {
    await page.context().close()
    await openApp()
    await choose("no-stops.zip")
    const dialog = page.getByRole("dialog", { name: "Validation report" })
    await dialog.waitFor({ timeout: 180_000 })
    const code = "route_long_name_contains_short_name"
    const fixable = await page.evaluate(
      () =>
        JSON.parse(sessionStorage.getItem("gtfs_validation_status")).outcome.notices.filter(
          (notice) => notice.fix,
        ).length,
    )
    assert.ok(fixable > 0, "the report has notices with a fix")
    await dialog.getByRole("button", { name: `Show notices of ${code}`, exact: true }).click()
    await dialog.getByTestId(`notices-${code}`).waitFor()
    for (const id of ["notice-fix", "fix-all", "code-fixable"])
      assert.equal(await dialog.getByTestId(id).count(), 0, id)
    await shot("11-importer")
  })
  await scenario("12 after a save: another fix, a Revert", async () => {
    await page.context().close()
    await importFeed()
    await nav("/validation")
    await openCode("missing_recommended_field")
    await openCode(MIXED)
    const second = await fixLinks("missing_recommended_field").getAttribute("href")
    await fixLinks(MIXED).click()
    const save = review().getByRole("button", { name: "Save", exact: true })
    const saved = review().getByRole("heading", { name: "Saved 1 edit" })
    const check = review().getByTestId("fix-check")
    await save.click()
    await saved.waitFor({ timeout: 60_000 })
    await check.waitFor({ timeout: 120_000 })
    // The page stays open for the next fix; the save's check still runs.
    await recheckState("recheckStarted")
    await nav(second)
    await review().getByTestId("fix-waiting").waitFor()
    assert.equal(await review().getByRole("button").count(), 0)
    await recheckState("recheckFinished")
    await save.click()
    await saved.waitFor({ timeout: 60_000 })
    await check.waitFor({ timeout: 120_000 })
    assert.equal(
      (await check.innerText()).trim(),
      "Validation no longer finds this notice and finds nothing new.",
    )
    assert.equal((await storedNotices()).length, NOTICES - 2)
    await page.getByRole("button", { name: "Revert" }).first().click()
    await review().waitFor({ state: "detached" })
    assert.equal(await editRows(), 1)
  })
} catch (error) {
  result.failure = String(error?.stack || error)
  console.log(result.failure)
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
console.log(JSON.stringify({ passed: result.passed, errors: result.errors }))
process.exit(result.passed ? 0 : 1)
