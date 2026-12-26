// The link sweep: for every notice code of every feed, up to three rows' Open links (the first, the
// middle and the last row of the code's first page) on the Validation page of the real web app (Vite
// dev server, headless Chromium): where each lands, what that view shows selected, and whether the
// view's selection status (SubjectStatus), as shown on arrival, lists the notice. Not part of
// `yarn test`.
//
//   GTFS_VALIDATION_REPOSITORY=<staged repo> GTFS_SWEEP_FEEDS=<feeds.json> [GTFS_CHROMIUM=<exe>] \
//     [GTFS_SWEEP_ONLY=<feed names, comma separated>] [GTFS_SWEEP_CODES=<codes>] \
//     [GTFS_SWEEP_RECOMMENDED=1] \
//     [GTFS_SWEEP_ROWS=<rows per code, default 3>] \
//     node packages/web/tests/validation-link-sweep.mjs <new out dir> <new tables dir>
//
// feeds.json: [{ "name": "...", "zip": "/abs/path.zip" }, ...]; the name "trip-pairs" and
// "trip-pairs-dup" are built in (helpers/trip-pairs-feed.mjs). <out dir> gets one folder per feed with
// a screenshot per checked row and the raw rows; <tables dir> gets codes.json and codes.md. A feed
// that fails to import ("File Validation Error" or "GTFS import failed") opens the report dialog,
// which has no Open links by design: it is recorded as "import failed". With GTFS_SWEEP_RECOMMENDED
// a feed over the browser memory limit is imported with the prompt's recommended files.
//
// Verdict per checked row (strict):
//   OK       the link's subject is selected on the landing view, and the view's selection status, as
//            shown on arrival (not opened by the sweep, nothing behind "and N more"), lists this
//            notice: an item linking to /validation?code=<code>&subject=<the row's subject>
//   NOTE     the same, for a link that opens the closest place and says so beside the link
//   NO-LINK  the row has no Open link (no subject, or its table was not imported)
//   WRONG    the landing is Not Found, shows no selection, has no selection status, or its status
//            does not list the notice on arrival (NOTE links too)
// Routing (val-ux2 routing/SHARED.md): a row whose code is in groups A-E is also WRONG unless its
// landing shows the group's view (B, D: the trip's Timetable; C: the trip's Map; A: the route's
// service view; E: the route's Info) and at least one visible [data-notice-highlight="<code>"] in the
// viewport (group A: inside the visible calendar strip, [data-service-calendar]; group C: and the
// marked card's map has drawn the notice). GTFS_SWEEP_GROUPS (default ABCDE) limits the groups checked: groups A and E need the
// route views' marks (worker C's branch).
import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer as httpServer } from "node:http"
import { dirname, join, resolve } from "node:path"
import { createRequire } from "node:module"
import { fileURLToPath, pathToFileURL } from "node:url"

const env = process.env
const staged = env.GTFS_VALIDATION_REPOSITORY
const outDir = process.argv[2] && resolve(process.argv[2])
const tablesDir = process.argv[3] && resolve(process.argv[3])
assert.ok(
  staged && env.GTFS_SWEEP_FEEDS && outDir && tablesDir,
  "set GTFS_VALIDATION_REPOSITORY and GTFS_SWEEP_FEEDS, and pass a new out dir and a new tables dir",
)
await mkdir(outDir, { recursive: false })
await mkdir(tablesDir, { recursive: false })

// The app under test: this file's packages/web, or GTFS_SWEEP_WEB_ROOT (another checkout's
// packages/web, read-only) to run this sweep against another build. Packages, helpers and sources
// all come from that root.
const webRoot = resolve(env.GTFS_SWEEP_WEB_ROOT || fileURLToPath(new URL("..", import.meta.url)))
// A package as webRoot's code imports it: its ESM entry ("import" export or "module"), else what
// require would load.
const fromWeb = async (spec) => {
  for (let dir = webRoot; ; dir = dirname(dir)) {
    const pkgDir = join(dir, "node_modules", spec)
    const pkg = await readFile(join(pkgDir, "package.json"), "utf8").then(JSON.parse, () => null)
    if (pkg) {
      const dot = typeof pkg.exports === "object" ? (pkg.exports["."] ?? pkg.exports) : null
      const entry =
        (typeof dot === "object" && dot && (dot.import?.default ?? dot.import)) ||
        pkg.module ||
        createRequire(join(webRoot, "package.json")).resolve(spec)
      return import(pathToFileURL(resolve(pkgDir, entry)).href)
    }
    if (dirname(dir) === dir) throw new Error(`${spec} not found from ${webRoot}`)
  }
}
const { chromium } = await fromWeb("@playwright/test")
const { createServer } = await fromWeb("vite")
const { tripPairsFeedZip } = await import(
  pathToFileURL(join(webRoot, "tests/helpers/trip-pairs-feed.mjs")).href
)
const { build: esbuild } = await fromWeb("esbuild")
const srcRoot = join(webRoot, "src")
const bundled = await esbuild({
  entryPoints: [`${srcRoot}/lib/gtfs-validation/tripNoticeMarks.ts`],
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": srcRoot },
})
const { tripNoticeGroup } = await import(
  `data:text/javascript;base64,${Buffer.from(bundled.outputFiles[0].contents).toString("base64")}`
)
const checkedGroups = new Set((env.GTFS_SWEEP_GROUPS || "ABCDE").toUpperCase().split(""))
const CALENDAR_CODES = new Set([
  "expired_calendar",
  "big_gap_in_service",
  "service_has_no_active_day_of_the_week",
])
const CALENDAR_FILES = new Set(["calendar.txt", "calendar_dates.txt"])

// The routing group of a checked row (SHARED.md), from its code, the file it names (the notice
// table's File or Child File column), its subject and where its link landed; null for F and G.
const routingGroup = (code, file, subjectKey, landed) => {
  const params = landed.searchParams
  if (params.get("compareTripIds")) return null
  const kind = subjectKey?.split(":")[0]
  if (landed.pathname === "/trips/table" && (kind === "trip" || kind === "shape"))
    return tripNoticeGroup(code, file)
  // A stop time at a station (location_with_unexpected_stop_time): its subject is the stop, and the
  // link opens the stop time's trip (group B). Its stop landing (the row's trip unknown) is group G.
  if (landed.pathname === "/trips/table" && kind === "stop")
    return code === "location_with_unexpected_stop_time" ? tripNoticeGroup(code, file) : null
  // A service no trip uses lands on /routes/service without selectedRouteId (review round 5, F5):
  // group A all the same.
  if (landed.pathname === "/routes/service" && kind === "service")
    return CALENDAR_CODES.has(code) || CALENDAR_FILES.has(file) ? "A" : null
  if (landed.pathname === "/routes/info" && kind === "route") return "E"
  return null
}
const GROUP_VIEWS = { A: "Calendar", B: "Timetable", C: "Map", D: "Timetable", E: "Info" }

// What a landing shows for the routing check: the active trip tab and the visible marks of `code`
// in the viewport (waiting up to 15 s for them to be drawn and scrolled to). For group A the view is
// the service's calendar strip (<section data-service-calendar>, ServiceCalendarStrip.tsx), and only
// marks inside the strip count; the strip must be visible in the viewport.
const routingProbe = async (page, code, group) => {
  let found = { tab: null, marks: 0, inViewport: 0 }
  for (let waited = 0; waited <= 15_000; waited += 500) {
    found = await page.evaluate(
      ({ code, group }) => {
        const tab = document.querySelector('[role="tab"][data-state="active"]')
        const inView = (el) => {
          if (el.getClientRects().length === 0) return false
          const r = el.getBoundingClientRect()
          return (
            r.height > 0 &&
            r.width > 0 &&
            r.bottom > 0 &&
            r.top < innerHeight &&
            r.right > 0 &&
            r.left < innerWidth
          )
        }
        const strip = [
          ...document.querySelectorAll(
            "[data-service-calendar], [data-calendar-strip], [data-testid=calendar-strip]",
          ),
        ].find(inView)
        const all = [
          ...document.querySelectorAll(`[data-notice-highlight="${CSS.escape(code)}"]`),
        ].filter((el) => el.getClientRects().length > 0)
        // Group A: only the marks inside the visible calendar strip.
        const marks = group === "A" ? all.filter((el) => strip?.contains(el)) : all
        return {
          tab: tab ? tab.textContent.trim() : null,
          marks: marks.length,
          marksOutsideStrip: all.length - marks.length,
          inViewport: marks.filter(inView).length,
          calendar: !!strip,
          // A trip without tabs (no stop times, or stop_times.txt not imported) shows its summary only.
          summary: !!document.querySelector("[data-trip-summary]"),
        }
      },
      { code, group },
    )
    if (found.inViewport > 0) break
    await page.waitForTimeout(500)
  }
  const view =
    group === "A"
      ? found.calendar
        ? "Calendar"
        : null
      : group === "E"
        ? "Info"
        : (found.tab ?? (found.summary ? "Trip summary" : null))
  return { ...found, view }
}

// Group C: the marked card's map, opened here (the card arrives closed), must have drawn the notice
// before the screenshot. The card's preview must reach data-preview-state="ready" and its map canvas
// must show the notice's colours (the place in orange, the matched point in violet, trip stops in
// blue: PreviewPointsMap.tsx), read from a screenshot of the canvas (deck.gl's WebGL buffer is not
// readable after a frame). Waits up to 20 s; returns { drawn, state, pixels }.
const NOTICE_COLOURS = [
  [249, 115, 22],
  [139, 92, 246],
  [59, 130, 246],
]
const mapDrawn = async (page, code) => {
  const card = page.locator(`[data-notice-highlight="${code}"][data-notice-mark="map"]`).first()
  const preview = card.locator('[data-testid="notice-map-preview"]').first()
  const show = card.locator('[data-testid="notice-map-open"][aria-expanded="false"]')
  let last = { drawn: false, state: "no map card", pixels: 0 }
  for (let waited = 0; waited <= 20_000; waited += 1_000) {
    if ((await card.count()) === 0) {
      last = { drawn: false, state: "no map card", pixels: 0 }
    } else {
      if ((await show.count()) > 0) await show.click().catch(() => {})
      const state = (await preview.getAttribute("data-preview-state").catch(() => null)) ?? "none"
      const canvas = preview.locator("canvas").first()
      if (state === "ready" && (await canvas.count()) > 0) {
        const png = await canvas.screenshot({ timeout: 5_000 }).catch(() => null)
        const pixels = png
          ? await page.evaluate(
              async ({ data, colours }) => {
                const img = new Image()
                img.src = `data:image/png;base64,${data}`
                await img.decode()
                const c = document.createElement("canvas")
                c.width = img.width
                c.height = img.height
                const ctx = c.getContext("2d")
                ctx.drawImage(img, 0, 0)
                const px = ctx.getImageData(0, 0, c.width, c.height).data
                let n = 0
                for (let i = 0; i < px.length; i += 4) {
                  for (const [r, g, b] of colours) {
                    if (
                      Math.abs(px[i] - r) < 40 &&
                      Math.abs(px[i + 1] - g) < 40 &&
                      Math.abs(px[i + 2] - b) < 40
                    ) {
                      n++
                      break
                    }
                  }
                }
                return n
              },
              { data: png.toString("base64"), colours: NOTICE_COLOURS },
            )
          : 0
        last = { drawn: pixels >= 20, state, pixels }
        if (last.drawn) break
      } else {
        last = { drawn: false, state: state === "ready" ? "ready, no canvas" : state, pixels: 0 }
      }
    }
    await page.waitForTimeout(1_000)
  }
  // The card back in view for the row's screenshot.
  if ((await card.count()) > 0)
    await card.evaluate((el) => el.scrollIntoView({ block: "start" })).catch(() => {})
  return last
}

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
const log = (line) => console.log(line)
const only = (env.GTFS_SWEEP_ONLY || undefined)?.split(",").map((part) => part.trim())
// GTFS_SWEEP_CODES: check only these notice codes (to look again at a few rows).
const onlyCodes = (env.GTFS_SWEEP_CODES || undefined)?.split(",").map((part) => part.trim())
let browser
let app

// Codes about a place on the map (two stops, a trip's section, a shape point): worker M's map previews.
const MAP_PREVIEW = new Set([
  "stops_too_close",
  "stations_too_close",
  "child_stop_far_from_parent_station",
  "child_stop_too_far_from_parent_station",
  "stop_too_close_to_non_parent_station",
  "fast_travel_between_consecutive_stops",
  "fast_travel_between_far_stops",
  "stop_too_far_from_shape",
  "stop_too_far_from_shape_using_user_distance",
  "stops_match_shape_out_of_order",
  "stop_has_too_many_matches_for_shape",
  "equal_shape_distance_diff_coordinates",
  "equal_shape_distance_diff_coordinates_distance_below_threshold",
  "equal_shape_distance_same_coordinates",
  "decreasing_shape_distance",
  "single_shape_point",
  "trip_distance_exceeds_shape_distance",
  "trip_distance_exceeds_shape_distance_below_threshold",
  "decreasing_or_equal_stop_time_distance",
  "point_near_origin",
  "point_near_pole",
  "stop_without_location",
])

const escapeRe = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

const openApp = async (viewport = { width: 1280, height: 900 }) => {
  const context = await browser.newContext({ viewport, acceptDownloads: true })
  const page = await context.newPage()
  page.on("pageerror", (error) => (page.errors ??= []).push(String(error)))
  page.on("console", (message) => {
    if (message.type() === "error") (page.consoleErrors ??= []).push(message.text().slice(0, 400))
  })
  await page.clock.setFixedTime(DAY)
  const seen = requests.length
  await page.goto(app)
  await page.getByRole("button", { name: "Choose file", exact: true }).waitFor({ timeout: 180_000 })
  for (let waited = 0; !requests.slice(seen).some((url) => url.includes("gtfs.duckdb")); ) {
    if ((waited += 250) > 180_000) throw new Error("the app never loaded the gtfs extension")
    await page.waitForTimeout(250)
  }
  await page.waitForTimeout(1500)
  return { context, page }
}

const nav = async (page, url) => {
  await page.evaluate((target) => {
    history.pushState({}, "", target)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }, url)
  await page.waitForTimeout(800)
}

const bodyText = (page) =>
  page
    .locator("body")
    .innerText()
    .then((t) => t.replace(/\s+/g, " "))

// Uploads the zip; resolves "imported" (the app left the importer) or "failed" (the report dialog).
const importFeed = async (page, path) => {
  await page.locator('input[type="file"]').setInputFiles(path)
  const dialog = page.getByRole("dialog", { name: "Validation report" })
  const prompt = page.getByText("Browser memory limit")
  const limit = 25 * 60_000
  const started = Date.now()
  while (Date.now() - started < limit) {
    if (new URL(page.url()).pathname !== "/") {
      await page.getByRole("button", { name: /^Menu/ }).waitFor({ timeout: 120_000 })
      await page.waitForTimeout(2000)
      return { state: "imported" }
    }
    if (await dialog.isVisible().catch(() => false)) {
      const alert = await dialog
        .getByRole("alert")
        .first()
        .textContent()
        .catch(() => "")
      const codes = await dialog
        .locator("tbody tr")
        .evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((td) => td.textContent.trim())))
        .catch(() => [])
      return { state: "failed", alert, codes }
    }
    if (env.GTFS_SWEEP_RECOMMENDED && (await prompt.isVisible().catch(() => false))) {
      // The prompt starts at the recommended files: continue with them.
      await page.getByTestId("import-prompt-start").click()
      await page.waitForTimeout(1500)
    }
    await page.waitForTimeout(500)
  }
  throw new Error("the import did not finish in 25 minutes")
}

// The Validation page's code rows: [{ severity, code, count }].
const codeRows = async (page) =>
  (
    await page
      .locator("tr[data-code]")
      .evaluateAll((trs) => trs.map((tr) => [...tr.cells].map((td) => td.textContent.trim())))
  ).map(([severity, code, count]) => ({ severity, code, count: Number(count.replace(/,/g, "")) }))

// What a landing shows selected, read from the page the link opened.
const selectionProbe = async (page, landed, ids) => {
  const text = await bodyText(page)
  const path = landed.pathname
  const found = {}
  const has = (key, regex) => {
    const match = regex.exec(text)
    if (match) found[key] = text.slice(match.index, match.index + 160)
    return !!match
  }
  let selected = false
  const idRe = (id) => escapeRe(id)
  if (path === "/trips/table") {
    // The first trip is the selected one (its header names it, then the Timetable/Timeline/Map tabs); the
    // others are the compare chips (data-compare-trip), which exist only in compare mode.
    const [first, ...rest] = ids
    const chips = await page
      .locator("[data-compare-trip]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-compare-trip")))
    found.compareChips = chips
    // A feed without stop_times.txt has no Timetable tab ("stop_times.txt not imported"): the trip's
    // header with its id is then the selection.
    // A trip with no stop times shows "No stop times available" instead of the timetable.
    const noStopTimes =
      text.includes("stop_times.txt not imported") || text.includes("No stop times available")
    selected =
      (has(`trip ${first}`, new RegExp(`${idRe(first)} .*Timetable`)) ||
        (noStopTimes && has(`trip ${first}`, new RegExp(`${idRe(first)}\\b`)))) &&
      rest.every((id) => chips.includes(id))
  } else if (path === "/stops/map" || path === "/stops/table") {
    selected = ids.every((id) => has(`stop ${id}`, new RegExp(`Stop ID:? ?${idRe(id)}\\b`, "i")))
  } else if (path.startsWith("/stations/station/")) {
    selected = ids.every((id) => text.includes(id) || path.includes(encodeURIComponent(id)))
    found.heading = await page
      .locator("h1, h2")
      .first()
      .textContent()
      .catch(() => "")
  } else if (path === "/stations/parts/map") {
    selected = ids.every((id) => has(`part ${id}`, new RegExp(`Stop Id:? ?${idRe(id)}\\b`, "i")))
  } else if (path.startsWith("/stations/pathways")) {
    found.selectedFlowNodes = await page
      .locator(".react-flow__node.selected")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-id")))
    selected = ids.every(
      (id) =>
        has(`node ${id}`, new RegExp(`Node Information .*Stop ID:? ?${idRe(id)}\\b`, "i")) ||
        has(`pathway ${id}`, new RegExp(`Pathway ID:? ?${idRe(id)}\\b`, "i")),
    )
  } else if (path.startsWith("/routes/route/")) {
    selected = ids.every((id) => has(`route ${id}`, new RegExp(`Route ID:? ?${idRe(id)}\\b`, "i")))
  } else if (path === "/routes/service") {
    selected = ids.every((id) => has(`service ${id}`, new RegExp(`SERVICE ${idRe(id)}\\b`, "i")))
  } else {
    selected = ids.every((id) => text.includes(id))
  }
  return { selected, found, notFound: /Not Found/i.test(text) }
}

// The Subject cell's text ("stop 123", "trip A B") as an entity key ("stop:123").
const subjectKeyOf = (text) => {
  const match = /^(stop|pathway|route|trip|shape|service) (.+)$/.exec(text.trim())
  return match ? `${match[1]}:${match[2]}` : null
}

// The notices a selection status lists on screen, read from each item's link to the Validation page
// (code and subject in its search). The list is only on screen while the status is open.
const statusItems = (page) =>
  page.locator("[data-validation-status]:visible").evaluateAll((els) =>
    els.map((el) => {
      const toggle = el.querySelector("button[aria-expanded]")
      const items = [...el.querySelectorAll("li a[href]")].map((a) => {
        const url = new URL(a.getAttribute("href"), location.origin)
        return { code: url.searchParams.get("code"), subject: url.searchParams.get("subject") }
      })
      return {
        state: el.getAttribute("data-state"),
        expanded: toggle ? toggle.getAttribute("aria-expanded") === "true" : null,
        text: el.innerText.replace(/\s+/g, " ").trim(),
        items,
      }
    }),
  )

// `subjectKeys`: the subjects the notice may be listed under (its own; for a notice about two trips
// opened as a compare, either trip), or null for any.
const listsNotice = (statuses, code, subjectKeys) =>
  statuses.some((status) =>
    status.items.some(
      (item) => item.code === code && (subjectKeys === null || subjectKeys.includes(item.subject)),
    ),
  )

// The selection status as shown on arrival: wait until it lists the notice (an expanded status may
// still be loading a station's parts), or until it has stayed closed or absent for a few seconds.
// Then, for the tables only, what it lists once opened ("listsWhenOpened"; the verdict ignores it).
const statusProbe = async (page, code, subjectKeys) => {
  let statuses = []
  for (let waited = 0; waited <= 8_000; waited += 500) {
    statuses = await statusItems(page)
    if (listsNotice(statuses, code, subjectKeys)) break
    const settled =
      (statuses.length === 0 && waited >= 5_000) ||
      (statuses.length > 0 &&
        statuses.every((status) => status.expanded !== true) &&
        waited >= 3_000)
    if (settled) break
    await page.waitForTimeout(500)
  }
  const onArrival = listsNotice(statuses, code, subjectKeys)
  const result = {
    present: statuses.length > 0,
    lists: onArrival,
    listsCode: statuses.some((status) => status.items.some((item) => item.code === code)),
    expanded: statuses.map((status) => status.expanded),
    text: statuses
      .map((status) => status.text)
      .join(" | ")
      .slice(0, 400),
  }
  if (result.present && !onArrival) {
    const toggles = page.locator("[data-validation-status]:visible button[aria-expanded=false]")
    for (let i = (await toggles.count()) - 1; i >= 0; i--) {
      await toggles
        .nth(i)
        .click()
        .catch(() => {})
    }
    await page.waitForTimeout(300)
    result.listsWhenOpened = listsNotice(await statusItems(page), code, subjectKeys)
  }
  return result
}

// How long the Open links of a page may take to load before the row is WRONG (review round 7, R7-4).
const LINKS_TIMEOUT_MS = Number(env.GTFS_SWEEP_LINKS_MS || 120_000)

// The rows checked per code: the first, the middle and the last of the first page.
const ROWS_PER_CODE = Number(env.GTFS_SWEEP_ROWS || 3)
const sampleRows = (count) =>
  ROWS_PER_CODE <= 1
    ? [0]
    : [...new Set([0, Math.floor((count - 1) / 2), count - 1])].slice(0, ROWS_PER_CODE)

const sweepFeed = async (entry, feedOut) => {
  await mkdir(feedOut, { recursive: false })
  const rows = []
  const zip = entry.zip
  const { context, page } = await openApp()
  try {
    const imported = await importFeed(page, zip)
    if (imported.state === "failed") {
      await page.screenshot({ path: join(feedOut, "import-failed.png") })
      // Why: the importer's own message, which the page shows once the report dialog is closed.
      await page
        .getByRole("dialog", { name: "Validation report" })
        .getByRole("button", { name: "Close" })
        .click()
        .catch(() => {})
      await page.waitForTimeout(500)
      imported.why = await page.evaluate(() => sessionStorage.getItem("gtfs_import_error_message"))
      imported.console = (page.consoleErrors ?? []).slice(0, 5)
      return [
        {
          feed: entry.name,
          code: "(import)",
          verdict: "NO-LINK",
          reason: `import failed: report dialog, no links by design (${(imported.alert ?? "").slice(0, 120)})`,
          reportCodes: imported.codes,
          why: imported.why,
          console: imported.console,
        },
      ]
    }
    await nav(page, "/validation")
    await page
      .getByRole("heading", { name: "Validation", exact: true })
      .waitFor({ timeout: 60_000 })
    await page.waitForTimeout(1500)
    const codes = await codeRows(page)
    log(`  ${entry.name}: ${codes.length} codes`)
    for (const { severity, code, count } of codes) {
      if (onlyCodes && !onlyCodes.includes(code)) continue
      let picks = [0]
      for (let pick = 0; pick < picks.length; pick++) {
        const row = { feed: entry.name, code, severity, count, mapPreview: MAP_PREVIEW.has(code) }
        const shotBase = pick === 0 ? code : `${code}-${picks[pick]}`
        // Seconds spent in each step, for the tables.
        const started = Date.now()
        const lap = (name) => ((row.ms ??= {})[name] = Date.now() - started)
        try {
          await nav(page, `/validation?code=${code}`)
          await page.getByRole("heading", { name: "Validation", exact: true }).waitFor()
          const show = page.getByRole("button", { name: `Show notices of ${code}` })
          if (await show.count()) await show.click()
          const table = page.getByTestId(`notices-${code}`)
          await table.waitFor({ timeout: 60_000 })
          const bodyRows = table.locator("tbody tr:has([data-testid=notice-open-cell])")
          await bodyRows.first().waitFor({ timeout: 60_000 })
          if (pick === 0) picks = sampleRows(await bodyRows.count())
          lap("table")
          row.rowIndex = picks[pick]
          row.rowsOnPage = await bodyRows.count()
          const target = bodyRows.nth(picks[pick])
          const cell = target.getByTestId("notice-open-cell")
          // The links load from the dataset after the table shows: until then an Open cell with a
          // subject shows a "…" placeholder (NoticeRows.tsx). Judge only once no cell of the page
          // shows it (the cell's text also holds the preview toggle, so look for the placeholder
          // itself); a page that never settles is WRONG, not NO-LINK (review round 7, R7-4).
          const pending = () =>
            table.evaluate(
              (el) =>
                [
                  ...el.querySelectorAll(
                    '[data-testid="notice-open-cell"] > span[aria-hidden="true"]',
                  ),
                ].filter((span) => span.textContent.trim() === "…").length,
            )
          let waiting = await pending()
          for (let waited = 0; waiting > 0 && waited < LINKS_TIMEOUT_MS; waited += 250) {
            await page.waitForTimeout(250)
            waiting = await pending()
          }
          lap("links")
          if (waiting > 0) {
            row.verdict = "WRONG"
            row.reason = `links never loaded: ${waiting} Open cell(s) still "…" after ${LINKS_TIMEOUT_MS / 1000} s`
            row.subject = (
              await target
                .locator("td")
                .nth(1)
                .innerText()
                .catch(() => "")
            ).trim()
            await page.screenshot({ path: join(feedOut, `${shotBase}.png`) }).catch(() => {})
            rows.push(row)
            log(`    ${code}#${row.rowIndex}: ${row.verdict} ${row.reason}`)
            continue
          }
          // The cell's first text: the subject label, without an Edited badge.
          row.subject = (
            await target
              .locator("td")
              .nth(1)
              .evaluate((td) => td.firstChild?.textContent ?? td.textContent)
          ).trim()
          row.subjectKey = subjectKeyOf(row.subject)
          // The file the notice names (row-level notices): its File or Child File column.
          row.file = await target.evaluate((tr) => {
            const heads = [...tr.closest("table").querySelectorAll("thead th")].map((th) =>
              th.textContent.trim(),
            )
            const at = heads.findIndex((h) => h === "File")
            const child = heads.findIndex((h) => h === "Child File")
            const cells = tr.querySelectorAll("td")
            const value = (i) => (i >= 0 ? cells[i]?.textContent.trim() || null : null)
            return value(at) ?? value(child)
          })
          row.linksInFirstPage = await table.getByRole("link", { name: /^Open / }).count()
          const link = cell.getByRole("link")
          if (!(await link.count())) {
            row.verdict = "NO-LINK"
            row.reason = row.subject === "—" ? "no subject" : "no view for the subject"
            // A calendar notice about a service always has a place (review round 5, F5): a service no
            // trip uses opens /routes/service without a route. Group A rows without a link are WRONG.
            if (
              checkedGroups.has("A") &&
              row.subjectKey?.startsWith("service:") &&
              (CALENDAR_CODES.has(code) || CALENDAR_FILES.has(row.file))
            ) {
              row.group = "A"
              row.verdict = "WRONG"
              row.reason = "group A: a service notice without an Open link"
            }
            if (pick === 0) await page.screenshot({ path: join(feedOut, `${shotBase}.png`) })
            rows.push(row)
            log(`    ${code} #${row.rowIndex}: ${row.verdict}`)
            continue
          }
          row.label = await link.getAttribute("aria-label")
          row.href = await link.getAttribute("href")
          // Most links have no note: count first (innerText would wait 30 s for a missing one).
          const noteEl = cell.getByTestId("link-note")
          row.note = (await noteEl.count()) ? (await noteEl.innerText()) || null : null
          await link.click()
          await page.waitForFunction(() => location.pathname !== "/validation", undefined, {
            timeout: 30_000,
          })
          lap("landed")
          const landed = new URL(page.url())
          row.landed = landed.pathname + landed.search
          // The ids the link selects: the trips of a compare, else the subject's id.
          const params = landed.searchParams
          const selectedParam = [
            "selectedPathwayId",
            "selectedNodeId",
            "selectedStopId",
            "selectedTripId",
            "selectedServiceId",
            "selectedRouteId",
          ]
            .map((name) => params.get(name))
            .find(Boolean)
            // The URL keeps a numeric-looking id as a JSON string ("1965216"): the view shows it bare.
            ?.replace(/^"(.*)"$/, "$1")
          const ids = params.get("compareTripIds")
            ? [params.get("selectedTripId"), ...params.get("compareTripIds").split(",")].map((id) =>
                id?.replace(/^"(.*)"$/, "$1"),
              )
            : [selectedParam]
          // A subject whose id is in the path (a station, a route): the label names it.
          const labelId = /^Open \w+ (.+?)(?: compared)?$/.exec(row.label ?? "")?.[1]
          const wanted = params.get("compareTripIds") ? ids : [selectedParam ?? labelId]
          // A link that says it opens the closest place (a note) and selects nothing within it: the
          // place opening, not Not Found, is what there is to check here; its status is checked below.
          const closestPlace = !!row.note && !selectedParam
          row.expected = wanted
          // Wait for the view to show its selection (or give up after 45 s and record what is there).
          let probe
          for (let waited = 0; waited < 45_000; waited += 1000) {
            probe = closestPlace
              ? {
                  selected: true,
                  found: { closestPlace: landed.pathname },
                  notFound: /Not Found/i.test(await bodyText(page)),
                }
              : await selectionProbe(page, landed, wanted)
            if (probe.selected || probe.notFound) break
            await page.waitForTimeout(1000)
          }
          lap("selected")
          const subjectKeys = row.subjectKey
            ? [
                row.subjectKey,
                ...(params.get("compareTripIds") && row.subjectKey.startsWith("trip:")
                  ? ids.map((id) => `trip:${id}`)
                  : []),
              ]
            : null
          const status = await statusProbe(page, code, subjectKeys)
          lap("status")
          row.selected = probe.selected
          row.selectedDetail = probe.found
          row.statusPresent = status.present
          row.statusShowsNotice = status.lists
          row.statusListsCode = status.listsCode
          row.statusExpanded = status.expanded
          row.statusListsWhenOpened = status.listsWhenOpened
          row.statusText = status.text
          row.notFound = probe.notFound
          if (probe.notFound) {
            row.verdict = "WRONG"
            row.reason = "Not Found"
          } else if (!probe.selected) {
            row.verdict = "WRONG"
            row.reason = `the view does not show ${wanted.join(", ")} selected`
          } else if (!status.present) {
            row.verdict = "WRONG"
            row.reason = "the view has no selection status"
          } else if (!status.lists) {
            row.verdict = "WRONG"
            row.reason = status.listsWhenOpened
              ? "the status lists the notice only once opened"
              : status.listsCode
                ? "the status lists this code, not for this subject"
                : "the selection status does not list this notice"
          } else if (row.note) {
            row.verdict = "NOTE"
            row.reason = row.note
          } else {
            row.verdict = "OK"
            row.reason = "status lists the notice on arrival"
          }
          // Routing: the group's view, and the data at fault marked in it.
          row.group = routingGroup(code, row.file, row.subjectKey, landed)
          if (row.group && checkedGroups.has(row.group) && !probe.notFound) {
            const routing = await routingProbe(page, code, row.group)
            lap("marks")
            row.view = routing.view
            row.marks = routing.marks
            row.marksInViewport = routing.inViewport
            const expectedView = GROUP_VIEWS[row.group]
            if (row.verdict === "OK" || row.verdict === "NOTE") {
              // A trip without tabs: its summary is where trip fields (D) are marked.
              const viewOk =
                routing.view === expectedView ||
                (row.group === "D" && routing.view === "Trip summary")
              if (!viewOk) {
                row.verdict = "WRONG"
                row.reason = `group ${row.group}: lands on ${routing.view ?? "no view"}, not ${expectedView}`
              } else if (routing.inViewport === 0) {
                row.verdict = "WRONG"
                row.reason =
                  routing.marks > 0
                    ? `group ${row.group}: marked, but not scrolled into view`
                    : row.group === "A" && routing.marksOutsideStrip > 0
                      ? `group A: marked outside the calendar strip only`
                      : `group ${row.group}: nothing marked`
              } else if (row.group === "C" && !(row.map = await mapDrawn(page, code)).drawn) {
                row.verdict = "WRONG"
                row.reason = `group C: the map never drew the notice (${row.map.state}, ${row.map.pixels} notice pixels)`
              } else {
                row.reason = `${row.reason}; group ${row.group}: ${expectedView}, ${routing.inViewport} marked${row.map ? `, map drawn (${row.map.pixels} notice pixels)` : ""}`
              }
            }
          }
          const shot = `${shotBase}.png`
          await page.screenshot({ path: join(feedOut, shot) })
          row.screenshot = join(feedOut.split("/").at(-1), shot)
        } catch (error) {
          row.verdict = "WRONG"
          row.reason = `harness error: ${String(error).split("\n")[0].slice(0, 200)}`
          await page.screenshot({ path: join(feedOut, `${shotBase}-error.png`) }).catch(() => {})
        }
        rows.push(row)
        log(`    ${code} #${row.rowIndex}: ${row.verdict} ${row.landed ?? ""}`)
      }
    }
    return rows
  } finally {
    await context.close()
  }
}

const table = (rows) => {
  const cell = (value) =>
    String(value ?? "")
      .replace(/\|/g, "\\|")
      .replace(/\n/g, " ")
  const head = [
    "feed",
    "code",
    "severity",
    "count",
    "row",
    "subject",
    "link",
    "landed",
    "selected",
    "status lists it on arrival",
    "group",
    "view",
    "marked",
    "verdict",
    "reason",
    "map preview: M",
    "screenshot",
  ]
  const lines = [`| ${head.join(" | ")} |`, `|${head.map(() => " --- ").join("|")}|`]
  for (const r of rows) {
    lines.push(
      `| ${[
        r.feed,
        r.code,
        r.severity,
        r.count,
        r.rowIndex,
        r.subject,
        r.label,
        r.landed,
        r.selected === undefined ? "" : r.selected ? "yes" : "no",
        r.statusPresent === undefined
          ? ""
          : r.statusPresent
            ? r.statusShowsNotice
              ? "yes"
              : "no"
            : "no status here",
        r.group ?? "",
        r.view ?? "",
        r.marksInViewport ?? "",
        r.verdict,
        r.reason,
        r.mapPreview ? "map preview: M" : "",
        r.screenshot,
      ]
        .map(cell)
        .join(" | ")} |`,
    )
  }
  return `${lines.join("\n")}\n`
}

const all = []
try {
  await server.listen()
  app = `http://127.0.0.1:${server.httpServer.address().port}/`
  browser = await chromium.launch({
    headless: true,
    ...(env.GTFS_CHROMIUM ? { executablePath: env.GTFS_CHROMIUM } : {}),
  })
  const feeds = JSON.parse(await readFile(env.GTFS_SWEEP_FEEDS, "utf8"))
  const built = [
    { name: "trip-pairs", build: () => tripPairsFeedZip() },
    { name: "trip-pairs-dup", build: () => tripPairsFeedZip({ duplicateTripId: true }) },
  ]
  for (const entry of feeds) {
    if (only && !only.includes(entry.name)) continue
    const made = built.find((b) => b.name === entry.name)
    if (made && !entry.zip) {
      entry.zip = join(outDir, `${entry.name}.zip`)
      await writeFile(entry.zip, await made.build())
    }
    log(`FEED ${entry.name}`)
    try {
      all.push(...(await sweepFeed(entry, join(outDir, entry.name))))
    } catch (error) {
      all.push({
        feed: entry.name,
        code: "(feed)",
        verdict: "WRONG",
        reason: `harness error: ${String(error).split("\n")[0].slice(0, 200)}`,
      })
    }
    // Partial results survive a crash.
    await writeFile(join(tablesDir, "codes.json"), `${JSON.stringify(all, null, 2)}\n`)
  }
} finally {
  await writeFile(join(tablesDir, "codes.json"), `${JSON.stringify(all, null, 2)}\n`)
  await writeFile(join(tablesDir, "codes.md"), table(all))
  await browser?.close()
  await server.close()
  await new Promise((r) => {
    repo.close(r)
    repo.closeAllConnections()
  })
}
const tally = {}
for (const r of all) tally[r.verdict] = (tally[r.verdict] ?? 0) + 1
console.log(JSON.stringify({ rows: all.length, tally }))
process.exit(0)
