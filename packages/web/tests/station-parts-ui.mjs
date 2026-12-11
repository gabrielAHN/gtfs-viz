// Drives the station page's Parts tab in the real web app (Vite dev server, headless Chromium) and
// saves screenshots for visual review. Not part of `yarn test`: it needs a staged gtfs extension
// repository and a BART zip.
//
//   GTFS_VALIDATION_REPOSITORY=<staged repo> GTFS_STATUS_FEEDS=<dir with bart-ok.zip> \
//     [GTFS_CHROMIUM=<exe>] [GTFS_UI_EXPECT=broken] \
//     [GTFS_UI_ZIP=<feed zip, default <GTFS_STATUS_FEEDS>/bart-ok.zip> GTFS_UI_STATION=<id, default 19TH>] \
//     node packages/web/tests/station-parts-ui.mjs <new out dir>
//
// Imports bart-ok.zip, opens the station page of 19TH (a client-side navigation, so the dataset
// stays loaded), clicks its Parts tab and checks that the parts page of that station opens (no
// "Not Found"), then its Table toggle and the old /stations/station/19TH/parts address. With
// GTFS_UI_EXPECT=broken the same steps are only recorded (a reproduction of the bug on code
// without the fix: the run exits 0 if the Parts tab does show "Not Found").
// If the station has pathways its Pathways tab is checked too: it opens
// /stations/pathways/map/directional?selectedStationId=<id>, with no "Not Found".
// Writes <out>/result.json and the screenshots.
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
const expectBroken = env.GTFS_UI_EXPECT === "broken"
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

const STATION = env.GTFS_UI_STATION || "19TH"
const result = { steps: [], errors: [], console: [] }
const log = (line) => console.log(line)
let browser

try {
  await server.listen()
  const app = `http://127.0.0.1:${server.httpServer.address().port}/`
  browser = await chromium.launch({
    headless: true,
    ...(env.GTFS_CHROMIUM ? { executablePath: env.GTFS_CHROMIUM } : {}),
  })
  const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
  const page = await context.newPage()
  page.on("pageerror", (error) => result.errors.push(String(error)))
  page.on("console", (message) => {
    if (message.type() === "error") result.console.push(message.text().slice(0, 300))
  })
  await page.clock.setFixedTime(new Date(2026, 11, 1, 12, 0, 0))
  const seen = requests.length
  await page.goto(app)
  await page
    .getByRole("button", { name: "Upload GTFS zip", exact: true })
    .waitFor({ timeout: 180_000 })
  for (let waited = 0; !requests.slice(seen).some((url) => url.includes("gtfs.duckdb")); ) {
    if ((waited += 250) > 180_000) throw new Error("the app never loaded the gtfs extension")
    await page.waitForTimeout(250)
  }
  await page.waitForTimeout(1500)
  await page
    .locator('input[type="file"]')
    .setInputFiles(env.GTFS_UI_ZIP || join(feeds, "bart-ok.zip"))
  await page.waitForURL((url) => url.pathname !== "/", { timeout: 300_000 })
  await page.waitForTimeout(3000)

  const shot = async (name) => {
    await page.waitForTimeout(800)
    await page.screenshot({ path: join(outDir, `${name}.png`) })
    return join(outDir, `${name}.png`)
  }
  // A client-side navigation (the router listens to popstate): the loaded dataset stays.
  const go = async (path) => {
    await page.evaluate((to) => {
      window.history.pushState({}, "", to)
      window.dispatchEvent(new PopStateEvent("popstate"))
    }, path)
  }
  const where = () => {
    const url = new URL(page.url())
    return { pathname: url.pathname, search: url.search }
  }
  const notFound = () => page.getByText("Not Found", { exact: false }).count()
  const step = async (name, run) => {
    const entry = { name }
    result.steps.push(entry)
    log(`STEP ${name}`)
    try {
      Object.assign(entry, await run(entry))
    } catch (error) {
      entry.failure = String(error?.stack || error).split("\n")[0]
      log(`  FAILED ${entry.failure}`)
    }
  }

  await step("station page, Info tab", async () => {
    await go(`/stations/station/${STATION}/info`)
    const parts = page.getByRole("link", { name: "Parts", exact: true })
    await parts.waitFor({ timeout: 60_000 })
    await page
      .getByText("Loading station information", { exact: false })
      .waitFor({ state: "detached", timeout: 60_000 })
    return { where: where(), screenshot: await shot("1-station-info"), notFound: await notFound() }
  })

  await step("click the Parts tab", async () => {
    await page.getByRole("link", { name: "Parts", exact: true }).click()
    await page.waitForTimeout(2500)
    const here = where()
    const body = (await page.locator("body").innerText()).slice(0, 400)
    const entry = {
      where: here,
      notFound: await notFound(),
      canvases: await page.locator("canvas").count(),
      stationNameShown:
        (await page.getByText(new RegExp(env.GTFS_UI_NAME || "19th", "i")).count()) > 0,
      body,
    }
    entry.screenshot = await shot("2-parts-tab")
    if (!expectBroken) {
      assert.equal(here.pathname, "/stations/parts/map")
      assert.equal(new URLSearchParams(here.search).get("selectedStationId"), STATION)
      assert.equal(entry.notFound, 0, "no Not Found")
      assert.ok(entry.stationNameShown, "the station's name is on the page")
    }
    return entry
  })

  await step("the Table toggle", async () => {
    const table = page.getByRole("link", { name: "Table", exact: true })
    await table.first().click({ timeout: 15_000 })
    await page.waitForTimeout(2500)
    const here = where()
    const entry = {
      where: here,
      notFound: await notFound(),
      rows: await page.locator("tbody tr").count(),
      screenshot: await shot("3-parts-table"),
    }
    if (!expectBroken) {
      assert.equal(here.pathname, "/stations/parts/table")
      assert.equal(new URLSearchParams(here.search).get("selectedStationId"), STATION)
      assert.equal(entry.notFound, 0, "no Not Found")
      assert.ok(entry.rows > 0, "the parts table has rows")
    }
    return entry
  })

  await step("the old /stations/station/19TH/parts address", async () => {
    await go(`/stations/station/${STATION}/parts`)
    await page.waitForTimeout(5000)
    const here = where()
    const entry = {
      where: here,
      notFound: await notFound(),
      screenshot: await shot("4-old-parts-url"),
    }
    if (!expectBroken) {
      assert.equal(here.pathname, "/stations/parts/map")
      assert.equal(new URLSearchParams(here.search).get("selectedStationId"), STATION)
      assert.equal(entry.notFound, 0, "no Not Found")
    }
    return entry
  })

  await step("the Pathways tab (the station has pathways)", async (record) => {
    await go(`/stations/station/${STATION}/info`)
    const tab = page.getByRole("link", { name: "Pathways", exact: true })
    const present = await tab.waitFor({ timeout: 60_000 }).then(
      () => true,
      () => false,
    )
    if (!present) return { present, skipped: "no Pathways tab: the station has no pathways" }
    await tab.click()
    await page.waitForTimeout(4000)
    const here = where()
    const entry = {
      present,
      where: here,
      notFound: await notFound(),
      canvases: await page.locator("canvas").count(),
      flowNodes: await page.locator(".react-flow__node").count(),
      body: (await page.locator("body").innerText()).slice(0, 400),
      screenshot: await shot("5-pathways-tab"),
    }
    Object.assign(record, entry)
    if (!expectBroken) {
      // The tab opens the station-wide pathways page for the station. That page sends a station
      // whose nodes have no coordinates from the map to its flow view (/flow/column), so both are right.
      assert.match(here.pathname, /^\/stations\/pathways\/(map\/directional|flow\/\w+)$/)
      assert.equal(new URLSearchParams(here.search).get("selectedStationId"), STATION)
      assert.equal(entry.notFound, 0, "no Not Found")
      assert.ok(entry.flowNodes > 0 || entry.canvases > 0, "the pathways view drew something")
    }
    return {}
  })

  const failed = result.steps.filter((s) => s.failure)
  if (expectBroken) {
    const tab = result.steps.find((s) => s.name === "click the Parts tab")
    result.reproduced = Boolean(tab && tab.notFound > 0)
    log(`reproduced Not Found on the Parts tab: ${result.reproduced}`)
    assert.ok(result.reproduced, "expected the Parts tab to show Not Found on the broken code")
  } else {
    assert.equal(failed.length, 0, failed.map((s) => `${s.name}: ${s.failure}`).join("; "))
  }
  result.passed = true
} catch (error) {
  result.passed = false
  result.failure = String(error?.stack || error)
  process.exitCode = 1
  log(result.failure)
} finally {
  await writeFile(join(outDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`)
  log(
    JSON.stringify(
      result.steps.map((s) => ({ ...s, body: undefined })),
      null,
      1,
    ),
  )
  await browser?.close()
  await server.close()
  await new Promise((r) => {
    repo.close(r)
    repo.closeAllConnections()
  })
}
