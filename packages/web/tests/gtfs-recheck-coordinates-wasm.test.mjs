// The recheck after a save (src/lib/gtfs-validation/recheck.ts) and coordinates the import cannot read,
// in real DuckDB-WASM in headless Chromium. Skipped unless GTFS_VALIDATION_REPOSITORY names a staged gtfs
// extension repository (v1.4.3/wasm_eh/gtfs.duckdb_extension.wasm). GTFS_CHROMIUM: Chromium executable
// (default: Playwright's).
//
// Where the file has a coordinate such as "40,7500", the app's stop has none. After each step below,
// made with the app's own save, the report must be what a validation of the imported files with those
// edits finds: the other coordinates keep their notices and their fixes (from gtfs 1.2.0), and Revert
// brings one back, also after a reload. The rules that compare stops are off until every coordinate can
// be read. The recheck reads the stops in the file's order.
import assert from "node:assert/strict"
import test from "node:test"
import { startWasmPage } from "./helpers/wasm-page.mjs"

const staged = process.env.GTFS_VALIDATION_REPOSITORY
const skip = staged ? false : "set GTFS_VALIDATION_REPOSITORY (staged gtfs repository)"

const ENTRY = `
import JSZip from "jszip"
import setupGTFSData, { importGTFSFromZip } from "@/lib/gtfs-ingestion"
import { buildFeed, exportSources } from "@/lib/duckdb/DataExporting/subFeed"
import { memoryFeedRunner } from "@/lib/gtfs-validation/recheckRunner"
import { configureRecheckRunner, rechecksIdle, revalidateAll } from "@/lib/gtfs-validation/recheck"
import {
  getValidationStatus, setValidationStatus, VALIDATION_STATUS_STORAGE_KEY,
} from "@/lib/gtfs-validation/status"
import { mutationEditStationFn, revertEditRows } from "@/lib/duckdb/DataEditing/editingFn"
window.__app = {
  JSZip, setupGTFSData, importGTFSFromZip, buildFeed, exportSources, memoryFeedRunner,
  configureRecheckRunner, rechecksIdle, revalidateAll, getValidationStatus, setValidationStatus,
  VALIDATION_STATUS_STORAGE_KEY, mutationEditStationFn, revertEditRows,
}
`

const range = (count) => Array.from({ length: count }, (_, i) => i)
// More stops with commas, and pairs of stops a meter apart (stops_too_close), found once every
// coordinate can be read.
const COMMAS = range(10).map((i) => `C${i}`)
const comma = (i, coordinates) => [`Comma ${i} Street`, ...coordinates]
const PAIRS = range(10).flatMap((i) => [
  [`Q${i}`, [`Pair ${i} East`, `40.9${i}001`, "-73.9300"]],
  [`P${i}`, [`Pair ${i} West`, `40.9${i}000`, "-73.9300"]],
])
const STOPS = {
  S1: ["First Stop", "40,7500", "-73.9800"],
  S2: ["Second Stop", "40.7600", "-73,9700"],
  S3: ["Third Stop", "40.7700", "-73.9600"],
  S4: ["Fourth Stop", "40.7800", "-73.9500"],
  ...Object.fromEntries(COMMAS.map((id, i) => [id, comma(i, [`40,8${i}00`, "-73,9400"])])),
  ...Object.fromEntries(PAIRS),
}
const UNREAD = Object.entries(STOPS).flatMap(([stopId, [, lat, lon]]) =>
  Object.entries({ stop_lat: lat, stop_lon: lon })
    .filter(([, text]) => text.includes(","))
    .map(([field, text]) => ({ stopId, field, text })),
)
const minute = (i) => `08:${String(i).padStart(2, "0")}:00`
const csv = (rows) =>
  `${rows.map((row) => row.map((v) => (/,/.test(v) ? `"${v}"` : v)).join(",")).join("\n")}\n`
const files = (stops) => ({
  "agency.txt": csv([
    ["agency_id", "agency_name", "agency_url", "agency_timezone"],
    ["A", "Agency", "https://example.com", "America/New_York"],
  ]),
  "stops.txt": csv([
    ["stop_id", "stop_name", "stop_lat", "stop_lon"],
    ...Object.entries(stops).map(([id, stop]) => [id, ...stop]),
  ]),
  "routes.txt": csv([
    ["route_id", "agency_id", "route_short_name", "route_type"],
    ["R1", "A", "1", "3"],
  ]),
  "trips.txt": csv([
    ["route_id", "service_id", "trip_id", "trip_headsign"],
    ["R1", "SV", "T1", "Pair 9 West"],
  ]),
  "stop_times.txt": csv([
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    ...Object.keys(stops).map((id, i) => ["T1", minute(i), minute(i), id, i + 1]),
  ]),
  "calendar.txt": csv([
    [
      ...["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"],
      ...["sunday", "start_date", "end_date"],
    ],
    ["SV", 1, 1, 1, 1, 1, 1, 1, "20260101", "20271231"],
  ]),
})

const S1 = ["First Stop", "40.7500", "-73.9800"]
const S2 = ["Second Stop", "40.7600", "-73.9700"]
// [what, the edited stops' rows (null: Revert; no edits: Validate again), the stops that still have a
// coordinate that cannot be read, whether the page was reloaded before]
const STEPS = [
  ["another stop's name", { S3: ["Third Street", "40.7700", "-73.9600"] }, [...COMMAS, "S1", "S2"]],
  ["a coordinate", { S1 }, [...COMMAS, "S2"]],
  ["Revert", { S1: null }, [...COMMAS, "S1", "S2"]],
  [
    "all but one",
    {
      S1,
      ...Object.fromEntries(COMMAS.map((id, i) => [id, comma(i, [`40.8${i}00`, "-73.9400"])])),
    },
    ["S2"],
  ],
  ["the last one", { S2 }, []],
  ["a name after it", { S4: ["Fourth Street", "40.7800", "-73.9500"] }, []],
  ["Validate again", {}, []],
  ["Revert of the last one after a reload", { S2: null }, ["S2"], true],
]

// The page side: everything below runs in Chromium.
async function pageRun({ feed, unreadCoordinates, steps }) {
  const app = window.__app
  const duckdb = await import("/duckdb/duckdb-browser.mjs")
  const worker = new Worker("/duckdb/duckdb-browser-eh.worker.js")
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
  await db.instantiate(`${location.origin}/duckdb/duckdb-eh.wasm`)
  await db.open({ allowUnsignedExtensions: true })
  const conn = await db.connect()
  // As context/duckdbConfig.tsx sets the app's database.
  await conn.query("SET threads = 1")
  await conn.query("SET preserve_insertion_order = false")
  const zip = new app.JSZip()
  for (const [name, text] of Object.entries(feed)) zip.file(name, text)
  const blob = await zip.generateAsync({ type: "blob", compression: "STORE" })
  const file = new File([blob], "coordinates.zip", { type: "application/zip" })
  await app.importGTFSFromZip(conn, file, db, {})
  await app.setupGTFSData(conn)

  const built = await app.buildFeed(
    conn,
    null,
    await app.exportSources(conn),
    [],
    unreadCoordinates,
  )
  const stopsFile = new TextDecoder().decode(built.find(({ name }) => name === "stops.txt").bytes)

  const runner = app.memoryFeedRunner()
  app.configureRecheckRunner(runner)
  const encoder = new TextEncoder()
  const validate = async (files) => {
    const feedFiles = Object.entries(files).map(([name, text]) => ({
      name,
      bytes: encoder.encode(text),
      rows: 0,
    }))
    const outcome = await runner(file.name, feedFiles, "2026-12-01", { resolveRowKeys: true })
    if (outcome.status !== "complete") throw new Error(`${outcome.status}: ${outcome.message}`)
    return outcome
  }
  // The errors and warnings with what their fixes write, without the row numbers, which a recheck does
  // not have.
  const plain = (notices) =>
    notices
      .filter(({ severity }) => severity !== "INFO")
      .map(({ code, notice, fix }) => {
        const fields = Object.entries(JSON.parse(notice))
        const kept = fields.filter(([name]) => !/csvRowNumber/i.test(name)).sort()
        const values = fix?.edits.map(({ field, newValue }) => `${field}=${newValue}`)
        return `${code} ${JSON.stringify(Object.fromEntries(kept))} ${values ?? "no fix"}`
      })
      .sort()
  const unread = (notices) => {
    const found = notices.filter(({ code }) => code === "invalid_float")
    return [...new Set(found.map(({ rowKey }) => rowKey.stop_id))].sort()
  }
  const save = async (id, [name, lat, lon]) => {
    const query = `SELECT * FROM StopsView WHERE stop_id = '${id}'`
    const now = (await conn.query(query)).toArray()[0].toJSON()
    await app.mutationEditStationFn({
      conn,
      formData: {
        stopId: id,
        name,
        wheelchair: now.wheelchair_status,
        lat: Number(lat),
        lon: Number(lon),
        location_type_name: now.location_type_name,
        parent_station: now.parent_station,
        level_id: now.level_id,
      },
      SelectStation: now,
    })
  }

  const outcome = await validate(feed)
  app.setValidationStatus({ version: 1, label: file.name, outcome })
  const result = []
  for (const { edits, files, reloaded } of steps) {
    // A reload reads the report from sessionStorage.
    if (reloaded)
      app.setValidationStatus(JSON.parse(sessionStorage.getItem(app.VALIDATION_STATUS_STORAGE_KEY)))
    for (const [id, stop] of Object.entries(edits)) {
      if (stop) await save(id, stop)
      else await app.revertEditRows(conn, [{ table: "EditStopTable", field: "stop_id", value: id }])
    }
    if (Object.keys(edits).length === 0) await app.revalidateAll(conn)
    await app.rechecksIdle()
    const report = app.getValidationStatus()
    const { notices } = report.outcome
    result.push({
      outdated: report.outdated ?? null,
      unread: unread(notices),
      marked: plain(notices.filter(({ origin }) => origin === "edit")),
      report: plain(notices),
      full: plain((await validate(files)).notices),
    })
  }
  return { stopsFile, imported: unread(outcome.notices), steps: result }
}

const title = "a coordinate the import cannot read stays in the report until it is edited"
test(title, { skip, timeout: 180_000 }, async (t) => {
  const stops = { ...STOPS }
  const steps = STEPS.map(([, edits, , reloaded = false]) => {
    for (const [id, stop] of Object.entries(edits)) stops[id] = stop ?? STOPS[id]
    return { edits, files: files(stops), reloaded }
  })
  const { page, consoleLines, close } = await startWasmPage({
    entry: ENTRY,
    staged,
    feedDir: ".",
    files: [],
    chromiumPath: process.env.GTFS_CHROMIUM,
  })
  t.after(close)
  const input = { feed: files(STOPS), unreadCoordinates: UNREAD, steps }
  const result = await page.evaluate(pageRun, input).catch((error) => {
    throw new Error(`${error.message}\n${consoleLines.slice(-10).join("\n")}`)
  })
  const rows = result.stopsFile.trim().split("\n").slice(1)
  const ids = rows.map((row) => row.split(",")[0])
  assert.deepEqual(ids, Object.keys(STOPS), "the recheck reads the stops in the file's order")
  for (const { stopId, text } of UNREAD)
    assert.ok(rows[ids.indexOf(stopId)].includes(`"${text}"`), `${stopId} has the file's ${text}`)
  assert.deepEqual(result.imported, [...COMMAS, "S1", "S2"])
  STEPS.forEach(([what, , expected], i) => {
    const step = `${what} (step ${i + 1})`
    const { outdated, unread, report, full } = result.steps[i]
    assert.equal(outdated, null, step)
    assert.deepEqual(unread, expected, step)
    assert.deepEqual(report, full, step)
    const pairs = report.filter((notice) => notice.startsWith("stops_too_close"))
    assert.equal(pairs.length, expected.length > 0 ? 0 : PAIRS.length / 2, step)
  })
  const [name, , , , , last, again] = result.steps
  assert.deepEqual(name.marked, [], "the notices stay as the import found them")
  assert.deepEqual(again, last, "a validation of the whole feed finds the report up to date")
})
