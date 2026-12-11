// Opens the map preview of the first row of every notice code that has one, in each feed that has
// notices of it, in the real web app (Vite dev server, headless Chromium), and checks that the preview
// highlights the notice's own stops or points. Not part of `yarn test`.
//
//   GTFS_VALIDATION_REPOSITORY=<staged repo> GTFS_SWEEP_ZIPS=<dir of zipped fixture feeds + index.json> \
//     [GTFS_SWEEP_EXTRA=<zip>,<zip>: more feeds: every code with a preview they report is swept] \
//     [GTFS_SWEEP_ONLY=<feed names, comma separated>] [GTFS_CHROMIUM=<exe>] \
//     node packages/web/tests/validation-map-sweep.mjs <new out dir>
//
// GTFS_SWEEP_ZIPS comes from the gtfs-duckdb extension's test/validation/feeds (one zip per feed that
// has a code with a preview; index.json lists each feed's codes). A feed that does not import as it is
// (the extension's fixtures are cut down to the files a test needs) is imported again with the files
// the importer requires added (agency, routes, calendar, trips and stop_times with one trip), which
// leaves the notices under test unchanged; the table says so ("padded").
//
// The page clock is fixed at 2026-12-01 12:00 as in import-validation-ui.mjs. Per (feed, code): the
// first row's toggle is clicked, the preview must reach "ready" and its data-highlight-from/-to must
// equal the ids worked out here from the notice's own fields and the feed's files (not from
// lib/gtfs-validation/noticeGeometry.ts). The first feed of each code also gets 390 px and dark shots.
// Writes <out>/previews.md, <out>/result.json and <out>/shots/*.png.
import assert from "node:assert/strict"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import { createServer as httpServer } from "node:http"
import { basename, join, resolve } from "node:path"
import { fileURLToPath } from "node:url"

const env = process.env
const staged = env.GTFS_VALIDATION_REPOSITORY
const zipsDir = env.GTFS_SWEEP_ZIPS && resolve(env.GTFS_SWEEP_ZIPS)
const outDir = process.argv[2] && resolve(process.argv[2])
assert.ok(
  staged && zipsDir && outDir,
  "set GTFS_VALIDATION_REPOSITORY, GTFS_SWEEP_ZIPS and pass a new out dir",
)
await mkdir(outDir, { recursive: false })
await mkdir(join(outDir, "shots"))

const webRoot = fileURLToPath(new URL("..", import.meta.url))
const { chromium } = await import("@playwright/test")
const { createServer } = await import("vite")
const { default: JSZip } = await import("jszip")
const { build } = await import("esbuild")

const geometry = await (async () => {
  const result = await build({
    entryPoints: [join(webRoot, "src/lib/gtfs-validation/noticeGeometry.ts")],
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
  })
  return import(
    `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
  )
})()
const PREVIEW_CODES = new Set(geometry.PREVIEW_CODES)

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
await server.listen()
const app = server.resolvedUrls.local[0]

const DAY = new Date(2026, 11, 1, 12, 0, 0)
const result = { date: DAY.toString(), rows: [], feeds: [], errors: [], console: [] }
const log = (line) => console.log(line)
const browser = await chromium.launch({
  headless: true,
  ...(env.GTFS_CHROMIUM ? { executablePath: env.GTFS_CHROMIUM } : {}),
})

// ---------------------------------------------------------------------------------------------
// Feeds: files by name, and the ids a notice names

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

// A feed's table as [{column: value}], read when first asked for; the zip's files stay in memory.
class FeedFiles {
  constructor(zip) {
    this.zip = zip
    this.tables = new Map()
  }
  has(name) {
    return Boolean(this.zip.file(name))
  }
  async table(name) {
    if (!this.tables.has(name)) {
      const file = this.zip.file(name)
      const rows = file ? csvRows((await file.async("string")).replace(/^\uFEFF/, "")) : []
      const [header = [], ...data] = rows
      this.tables.set(
        name,
        data.map((cells) => Object.fromEntries(header.map((h, i) => [h.trim(), cells[i] ?? ""]))),
      )
    }
    return this.tables.get(name)
  }
}

const text = (v) =>
  typeof v === "string" && v !== "" ? v : typeof v === "number" ? String(v) : undefined

// The ids the preview of a notice must highlight, worked out from the notice's fields and the feed's
// own files: [from, to], or null when the notice names nothing the preview could mark.
const expectedEnds = async (code, f, files) => {
  const stopAt = async (tripId, sequence) => {
    const rows = await files.table("stop_times.txt")
    return rows.find((r) => r.trip_id === tripId && Number(r.stop_sequence) === Number(sequence))
      ?.stop_id
  }
  const stopAtRow = async (tripId, csvRow) => {
    const rows = await files.table("stop_times.txt")
    const row = rows[csvRow - 2]
    return row && row.trip_id === tripId ? row.stop_id : undefined
  }
  switch (code) {
    case "fast_travel_between_far_stops":
    case "fast_travel_between_consecutive_stops":
      return [f.stopId1, f.stopId2]
    case "decreasing_or_equal_stop_time_distance": {
      const a = Number(f.prevStopSequence)
      const b = Number(f.stopSequence)
      const [first, second] = a <= b ? [a, b] : [b, a]
      return [await stopAt(f.tripId, first), await stopAt(f.tripId, second)]
    }
    case "stop_time_with_arrival_before_previous_departure_time": {
      const [a, b] = [f.prevCsvRowNumber, f.csvRowNumber].sort((x, y) => x - y)
      return [await stopAtRow(f.tripId, a), await stopAtRow(f.tripId, b)]
    }
    case "unsorted_stop_times": {
      const [a, b] = [f.startCsvRowNumber, f.endCsvRowNumber].sort((x, y) => x - y)
      return [await stopAtRow(f.tripId, a), await stopAtRow(f.tripId, b)]
    }
    case "missing_trip_edge":
    case "stop_time_with_only_arrival_or_departure_time":
    case "trip_headsign_matches_intermediate_stop":
    case "stop_time_timepoint_without_times":
    case "missing_timepoint_value": {
      // The notice's own stop when it names one (two stop times can share a sequence), else the stop
      // time of that sequence.
      const id = f.stopId ?? f.stopId1 ?? (await stopAt(f.tripId, f.stopSequence))
      return [id, id]
    }
    case "stops_match_shape_out_of_order":
      return [f.stopId1, f.stopId2]
    case "stop_too_far_from_shape":
    case "stop_too_far_from_shape_using_user_distance":
    case "stop_has_too_many_matches_for_shape":
      return [f.stopId, f.stopId]
    case "trip_distance_exceeds_shape_distance":
    case "trip_distance_exceeds_shape_distance_below_threshold":
    case "trip_with_shape_dist_traveled_but_no_shape_distances": {
      // The trip's last stop time that has a stop with a location.
      const stops = new Map((await files.table("stops.txt")).map((s) => [s.stop_id, s]))
      const times = (await files.table("stop_times.txt"))
        .filter((r) => r.trip_id === f.tripId)
        .sort((x, y) => Number(x.stop_sequence) - Number(y.stop_sequence))
        .filter((r) => {
          const s = stops.get(r.stop_id)
          return s && s.stop_lat !== "" && s.stop_lon !== ""
        })
      const id = times.at(-1)?.stop_id
      return [id, id]
    }
    case "stops_too_close":
    case "stations_too_close":
      return [f.stopId1, f.stopId2]
    case "stop_too_close_to_non_parent_station":
      return [f.stopId, f.stationId]
    case "child_stop_too_far_from_parent_station":
    case "child_stop_far_from_parent_station":
      return [f.childStopId, f.parentStationId]
    case "decreasing_shape_distance":
    case "equal_shape_distance_diff_coordinates":
    case "equal_shape_distance_diff_coordinates_distance_below_threshold":
    case "equal_shape_distance_same_coordinates": {
      const seqs = [f.shapePtSequence, f.prevShapePtSequence].sort((x, y) => x - y)
      return [`${f.shapeId}#${seqs[0]}`, `${f.shapeId}#${seqs.at(-1)}`]
    }
    case "single_shape_point": {
      const points = (await files.table("shapes.txt"))
        .filter((r) => r.shape_id === f.shapeId)
        .map((r) => Number(r.shape_pt_sequence))
        .sort((x, y) => x - y)
      return [`${f.shapeId}#${points[0]}`, `${f.shapeId}#${points.at(-1)}`]
    }
    case "point_near_origin":
    case "point_near_pole": {
      const entity = text(f.entityId)
      const id =
        f.filename === "shapes.txt"
          ? entity
            ? `${entity}@${f.csvRowNumber}`
            : `row ${f.csvRowNumber}`
          : (entity ?? `row ${f.csvRowNumber}`)
      return [id, id]
    }
    default:
      return null
  }
}

// What a feed needs to import when its fixture holds only the files a test reads.
const PAD = {
  "agency.txt":
    "agency_id,agency_name,agency_url,agency_timezone\r\nPAD,Padding Agency,https://example.org,America/New_York\r\n",
  "calendar.txt":
    "service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date\r\nPADSV,1,1,1,1,1,1,1,20260101,20271231\r\n",
  "routes.txt": "route_id,agency_id,route_short_name,route_type\r\nPADR,PAD,P,3\r\n",
  "trips.txt": "route_id,service_id,trip_id\r\nPADR,PADSV,PADT\r\n",
  "stop_times.txt":
    "trip_id,arrival_time,departure_time,stop_id,stop_sequence\r\nPADT,09:00:00,09:00:00,PADS1,1\r\nPADT,09:05:00,09:05:00,PADS2,2\r\n",
  "stops.txt":
    "stop_id,stop_name,stop_lat,stop_lon\r\nPADS1,Pad One,40.0,-74.0\r\nPADS2,Pad Two,40.001,-74.0\r\n",
}
const padded = async (path) => {
  const zip = await JSZip.loadAsync(await readFile(path))
  const added = []
  for (const [name, body] of Object.entries(PAD)) {
    if (zip.file(name)) continue
    let content = body
    if (name === "stops.txt" && zip.file("stop_times.txt")) {
      // Every stop the feed's stop times name, on a grid about 1 km apart, so a preview has stops to
      // draw (the fixture feeds have none when stops.txt was left out).
      const lines = (await zip.file("stop_times.txt").async("string"))
        .split(/\r?\n/)
        .filter(Boolean)
      const header = lines[0].split(",")
      const at = header.indexOf("stop_id")
      const ids = [
        ...new Set(
          lines
            .slice(1)
            .map((line) => line.split(",")[at])
            .filter(Boolean),
        ),
      ].sort()
      if (at >= 0 && ids.length > 0) {
        content = `stop_id,stop_name,stop_lat,stop_lon\r\n${ids
          .map(
            (id, i) =>
              `${id},Stop ${id},${(40 + (i % 5) * 0.009).toFixed(4)},${(-74 + Math.floor(i / 5) * 0.012).toFixed(4)}`,
          )
          .join("\r\n")}\r\n`
      }
    }
    zip.file(name, content)
    added.push(name)
  }
  return { bytes: await zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" }), added }
}

// ---------------------------------------------------------------------------------------------
// The app

const openApp = async (viewport) => {
  const context = await browser.newContext({ viewport })
  const page = await context.newPage()
  page.on("pageerror", (error) => result.errors.push(String(error)))
  page.on("console", (message) => {
    if (message.type() === "error") result.console.push(message.text().slice(0, 400))
  })
  await page.clock.setFixedTime(DAY)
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
  return { context, page }
}
const menuButton = (page) => page.getByRole("button", { name: /^Menu/ })

// The app after an import, or null when the import failed (its report opens by itself).
const importFeed = async (page, file) => {
  await page.locator('input[type="file"]').setInputFiles(file)
  const report = page.getByRole("dialog", { name: "Validation report" })
  const first = await Promise.race([
    page
      .waitForURL((url) => url.pathname !== "/", { timeout: 300_000 })
      .then(() => menuButton(page).waitFor({ timeout: 60_000 }))
      .then(
        () => "app",
        () => "timeout",
      ),
    report.waitFor({ timeout: 300_000 }).then(
      () => "failed",
      () => "timeout",
    ),
  ])
  if (first === "app") {
    await page.waitForTimeout(2000)
    return true
  }
  return false
}

const nav = async (page, url) => {
  await page.evaluate((target) => {
    history.pushState({}, "", target)
    window.dispatchEvent(new PopStateEvent("popstate"))
  }, url)
  await page.waitForTimeout(1000)
}
const noticeTable = (page, code) => page.getByTestId(`notices-${code}`)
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

const storedNotices = (page) =>
  page.evaluate(() => {
    const text = sessionStorage.getItem("gtfs_validation_status")
    if (!text) return []
    const outcome = JSON.parse(text).outcome
    return (outcome.notices ?? []).map((n) => ({
      code: n.code,
      filename: n.filename,
      row: n.csvRowNumber ?? null,
      text: n.notice,
      fields: JSON.parse(n.notice),
    }))
  })

// The first row of a code in the order the page shows (summary order, then filename, row, notice text).
const compareText = (x, y) => (x < y ? -1 : x > y ? 1 : 0)
const firstNotice = (notices, code) =>
  notices
    .filter((n) => n.code === code)
    .sort(
      (a, b) =>
        (a.filename === null
          ? b.filename === null
            ? 0
            : -1
          : b.filename === null
            ? 1
            : compareText(a.filename, b.filename)) ||
        (a.row === null ? (b.row === null ? 0 : -1) : b.row === null ? 1 : a.row - b.row) ||
        compareText(a.text, b.text),
    )[0]

const readPreview = async (page, code) => {
  const preview = noticeTable(page, code).getByTestId("notice-map-preview")
  await preview.waitFor({ timeout: 60_000 })
  await page.waitForFunction(
    (el) => el.getAttribute("data-preview-state") !== "loading",
    await preview.elementHandle(),
    { timeout: 60_000 },
  )
  return {
    preview,
    kind: await preview.getAttribute("data-preview-kind"),
    state: await preview.getAttribute("data-preview-state"),
    from: await preview.getAttribute("data-highlight-from"),
    to: await preview.getAttribute("data-highlight-to"),
    summary: (await preview.getByTestId("notice-map-summary").textContent()).trim(),
    notes: await preview.getByTestId("notice-map-note").allTextContents(),
  }
}

const shotName = (feed, code, variant) =>
  `${feed.replace(/[^\w.-]+/g, "_")}__${code}__${variant}.png`

const only = env.GTFS_SWEEP_ONLY?.split(",").map((s) => s.trim())
const index = JSON.parse(await readFile(join(zipsDir, "index.json"), "utf8"))
const feeds = index
  .filter((entry) => !only || only.includes(entry.feed))
  .map((entry) => ({
    name: entry.feed,
    path: join(zipsDir, `${entry.feed}.zip`),
    listed: entry.codes,
  }))
for (const extra of (env.GTFS_SWEEP_EXTRA ?? "").split(",").filter(Boolean)) {
  feeds.push({ name: basename(extra, ".zip"), path: resolve(extra), listed: null })
}
const sweptCodes = new Set()
let fatal

try {
  for (const entry of feeds) {
    const info = { feed: entry.name, imported: false, padded: [], codes: [] }
    result.feeds.push(info)
    log(`FEED ${entry.name}`)
    let session = await openApp({ width: 1280, height: 900 })
    let path = entry.path
    // A feed that lacks files other files need is padded first: the fixture feeds hold only the files
    // their test reads, and the preview needs the trip's rows (stop times, trips) to be imported.
    let ok = false
    const pad = await padded(entry.path)
    if (pad.added.length > 0) {
      info.padded = pad.added
      await session.context.close()
      path = join(outDir, `${entry.name}-padded.zip`)
      await writeFile(path, pad.bytes)
      session = await openApp({ width: 1280, height: 900 })
    }
    ok = await importFeed(session.page, path)
    info.imported = ok
    if (!ok) {
      log(`  import failed even with ${info.padded.join(", ")} added`)
      await session.context.close()
      continue
    }
    const { page, context } = session
    const files = new FeedFiles(await JSZip.loadAsync(await readFile(path)))
    const notices = await storedNotices(page)
    const reported = [...new Set(notices.map((n) => n.code))].filter((c) => PREVIEW_CODES.has(c))
    info.reported = reported
    info.expectedButNotReported = (entry.listed ?? []).filter((c) => !reported.includes(c))
    for (const code of reported) {
      const row = { feed: entry.name, code, padded: info.padded.join(", ") }
      result.rows.push(row)
      try {
        const notice = firstNotice(notices, code)
        row.noticeFields = notice.fields
        const expected = await expectedEnds(code, notice.fields, files)
        row.expected = expected
        await nav(page, `/validation?code=${code}`)
        await page
          .getByRole("heading", { name: "Validation", exact: true })
          .waitFor({ timeout: 60_000 })
        await noticeTable(page, code).waitFor({ timeout: 60_000 })
        const toggles = noticeTable(page, code).getByTestId("notice-map-toggle")
        await page.waitForTimeout(1500)
        row.rowsShown = await noticeTable(page, code).locator("tbody tr").count()
        row.toggles = await toggles.count()
        if (row.toggles === 0) {
          row.result = "no toggle"
          row.ok = false
          row.shot = `${entry.name}__${code}__no-toggle.png`
          await page.screenshot({ path: join(outDir, "shots", row.shot), fullPage: true })
          continue
        }
        await toggles.first().click()
        const got = await readPreview(page, code)
        Object.assign(row, {
          kind: got.kind,
          state: got.state,
          from: got.from,
          to: got.to,
          summary: got.summary,
          notes: got.notes,
        })
        // A stop time with a location_id and no stop_id (flexible service) has no stop to mark: both
        // sides are then empty, which the table says.
        const same = (a, b) => (a ?? "") === (b ?? "")
        // A trip section is drawn from its earlier stop to its later one, whichever way the notice names
        // them (unsorted_stop_times lists the rows in file order): its two ends are compared as a pair.
        const ends = (a, b) => (got.kind === "trip-section" ? [a, b].sort() : [a, b])
        const [gotA, gotB] = ends(got.from ?? "", got.to ?? "")
        const [wantA, wantB] =
          expected === null ? [null, null] : ends(expected[0] ?? "", expected[1] ?? "")
        row.ok =
          got.state === "ready" && expected !== null && same(gotA, wantA) && same(gotB, wantB)
        const noStop = expected !== null && !expected[0] && !expected[1]
        row.result = row.ok
          ? noStop
            ? "match (no stop id: a stop time with a location_id)"
            : "match"
          : got.state !== "ready"
            ? `state ${got.state}`
            : "ids differ"
        // Screenshots: 1280 light for every feed; the first feed of a code also dark and at 390 px.
        const firstOfCode = !sweptCodes.has(code)
        await page.waitForTimeout(3000)
        row.shot = shotName(entry.name, code, "1280-light")
        await got.preview.screenshot({ path: join(outDir, "shots", row.shot) })
        if (firstOfCode) {
          sweptCodes.add(code)
          await setTheme(page, true)
          await page.waitForTimeout(2500)
          await got.preview.screenshot({
            path: join(outDir, "shots", shotName(entry.name, code, "1280-dark")),
          })
          await page.setViewportSize({ width: 390, height: 844 })
          await page.waitForTimeout(3000)
          await got.preview.screenshot({
            path: join(outDir, "shots", shotName(entry.name, code, "390-dark")),
          })
          await setTheme(page, false).catch(() => {})
          await page.waitForTimeout(2500)
          await got.preview.screenshot({
            path: join(outDir, "shots", shotName(entry.name, code, "390-light")),
          })
          await page.setViewportSize({ width: 1280, height: 900 })
          await page.waitForTimeout(500)
          row.variants = ["1280-light", "1280-dark", "390-dark", "390-light"]
        }
        await toggles.first().click()
      } catch (error) {
        row.ok = false
        row.result = `error: ${String(error?.message ?? error).split("\n")[0]}`
      }
      log(
        `  ${code}: ${row.result} ${JSON.stringify([row.from, row.to])} expected ${JSON.stringify(row.expected)}`,
      )
    }
    await context.close()
  }
} catch (error) {
  fatal = String(error?.stack || error)
} finally {
  const rows = result.rows
  const covered = [...new Set(rows.filter((r) => r.ok).map((r) => r.code))].sort()
  const missing = [...PREVIEW_CODES].filter((c) => !covered.includes(c)).sort()
  result.summary = {
    feeds: result.feeds.length,
    imported: result.feeds.filter((f) => f.imported).length,
    rows: rows.length,
    matched: rows.filter((r) => r.ok).length,
    failed: rows.filter((r) => !r.ok).length,
    codesCovered: covered.length,
    codesWithPreview: PREVIEW_CODES.size,
    codesNotCovered: missing,
  }
  result.fatal = fatal ?? null
  result.passed = !fatal && rows.every((r) => r.ok)
  await writeFile(join(outDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`)
  const cell = (v) =>
    String(v ?? "")
      .replace(/\|/g, "\\|")
      .replace(/\n/g, " ")
  const lines = [
    "| code | feed | kind | highlight (from, to) | the notice's own ids | match | padded | screenshot |",
    "|---|---|---|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${cell(r.code)} | ${cell(r.feed)} | ${cell(r.kind)} | ${cell([r.from, r.to].join(", "))} | ${cell((r.expected ?? []).join(", "))} | ${cell(r.result)} | ${cell(r.padded)} | ${cell(r.shot ? `shots/${r.shot}` : "")} |`,
    ),
  ]
  await writeFile(join(outDir, "previews.md"), `${lines.join("\n")}\n`)
  await browser.close()
  await server.close()
  await new Promise((r) => {
    repo.close(r)
    repo.closeAllConnections()
  })
}
console.log(
  JSON.stringify({
    passed: result.passed,
    summary: result.summary,
    fatal: result.fatal,
    errors: result.errors.slice(0, 5),
  }),
)
process.exit(result.passed ? 0 : 1)
