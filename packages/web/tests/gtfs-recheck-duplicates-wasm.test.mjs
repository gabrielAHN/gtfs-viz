// The recheck after a save (src/lib/gtfs-validation/recheck.ts) and duplicate_trips, in real DuckDB-WASM
// in headless Chromium. Skipped unless GTFS_VALIDATION_REPOSITORY names a staged gtfs extension
// repository (v1.4.3/wasm_eh/gtfs.duckdb_extension.wasm). GTFS_CHROMIUM: Chromium executable (default:
// Playwright's).
//
// duplicate_trips reports the trips of a group (same service, same stop times) against the group's
// first one, so an edit of one trip can change the notices between the others. After each edit below,
// made with the app's own save, the report must be what a full validation of the edited export finds.
import assert from "node:assert/strict"
import test from "node:test"
import { startWasmPage } from "./helpers/wasm-page.mjs"

const staged = process.env.GTFS_VALIDATION_REPOSITORY
const skip = staged ? false : "set GTFS_VALIDATION_REPOSITORY (staged gtfs repository)"

const ENTRY = `
import JSZip from "jszip"
import setupGTFSData, { importGTFSFromZip } from "@/lib/gtfs-ingestion"
import { buildFeed } from "@/lib/duckdb/DataExporting/subFeed"
import { memoryFeedRunner } from "@/lib/gtfs-validation/recheckRunner"
import { configureRecheckRunner, rechecksIdle } from "@/lib/gtfs-validation/recheck"
import { getValidationStatus, setValidationStatus } from "@/lib/gtfs-validation/status"
import { fetchServiceTripStopTimesData, saveStopTimesEdits } from "@/lib/duckdb/DataFetching/fetchRouteData"
window.__app = {
  JSZip, setupGTFSData, importGTFSFromZip, buildFeed, memoryFeedRunner, configureRecheckRunner,
  rechecksIdle, getValidationStatus, setValidationStatus, fetchServiceTripStopTimesData, saveStopTimesEdits,
}
`

// trips.txt in this order. The G trips have the same stop times; H's third stop is a minute later, and
// P, which ends there, is too.
const TRIPS = ["H", "G0", "G1", "G2", "G3", "P"]
const LATE = new Set(["H", "P"])
const csv = (rows) => `${rows.map((row) => row.join(",")).join("\n")}\n`
const time = (minute) => `08:${String(minute).padStart(2, "0")}:00`
const feed = {
  "agency.txt": csv([
    ["agency_id", "agency_name", "agency_url", "agency_timezone"],
    ["A", "Agency", "https://example.com", "America/New_York"],
  ]),
  "stops.txt": csv([
    ["stop_id", "stop_name", "stop_lat", "stop_lon"],
    ...[0, 1, 2, 3, 4].map((i) => [`S${i}`, `Stop ${i}`, (40 + i / 100).toFixed(4), "-73.9800"]),
  ]),
  "routes.txt": csv([
    ["route_id", "agency_id", "route_short_name", "route_type"],
    ["R1", "A", "1", "3"],
  ]),
  "trips.txt": csv([
    ["route_id", "service_id", "trip_id", "trip_headsign"],
    ...TRIPS.map((trip) => ["R1", "SV", trip, "Center"]),
  ]),
  "stop_times.txt": csv([
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    ...TRIPS.flatMap((trip) =>
      (trip === "P" ? [0, 1, 2] : [0, 1, 2, 3, 4]).map((i) => {
        const at = time(i * 5 + (i === 2 && LATE.has(trip) ? 1 : 0))
        return [trip, at, at, `S${i}`, i + 1]
      }),
    ),
  ]),
  "calendar.txt": csv([
    [
      ...["service_id", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"],
      ...["sunday", "start_date", "end_date"],
    ],
    ["SV", 1, 1, 1, 1, 1, 1, 1, "20260101", "20271231"],
  ]),
}

// [trip, how many minutes its third stop moves, the duplicate_trips after it]
const STEPS = [
  ["G3", 3, ["G0=G1", "G0=G2"]],
  ["G3", -3, ["G0=G1", "G0=G2", "G0=G3"]],
  // The group's first trip leaves it, and comes back.
  ["G0", 3, ["G1=G2", "G1=G3"]],
  ["G0", -3, ["G0=G1", "G0=G2", "G0=G3"]],
  // A trip before the group joins it, and leaves.
  ["H", -1, ["H=G0", "H=G1", "H=G2", "H=G3"]],
  ["H", 1, ["G0=G1", "G0=G2", "G0=G3"]],
  // P's stop times become the first three of the G trips, which go on: no duplicate.
  ["P", -1, ["G0=G1", "G0=G2", "G0=G3"]],
]

// The page side: everything below runs in Chromium.
async function pageRun({ feed, steps }) {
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
  const file = new File([blob], "duplicates.zip", { type: "application/zip" })
  await app.importGTFSFromZip(conn, file, db, {})
  await app.setupGTFSData(conn)

  const runner = app.memoryFeedRunner()
  app.configureRecheckRunner(runner)
  const validate = async () => {
    const outcome = await runner(file.name, await app.buildFeed(conn, null), "2026-12-01", {
      resolveRowKeys: true,
    })
    if (outcome.status !== "complete") throw new Error(`${outcome.status}: ${outcome.message}`)
    return outcome
  }
  // Without the row numbers, which a recheck does not have.
  const plain = (notices) =>
    notices
      .map(({ code, notice }) => {
        const fields = Object.entries(JSON.parse(notice))
        const kept = fields.filter(([name]) => !/csvRowNumber/i.test(name)).sort()
        return `${code} ${JSON.stringify(Object.fromEntries(kept))}`
      })
      .sort()
  const duplicates = (notices) =>
    notices
      .filter(({ code }) => code === "duplicate_trips")
      .map(({ notice }) => JSON.parse(notice))
      .map(({ tripId1, tripId2 }) => `${tripId1}=${tripId2}`)
      .sort()

  const later = (text, minutes) =>
    text.replace(/:(\d\d):/, (_, m) => `:${String(Number(m) + minutes).padStart(2, "0")}:`)
  const outcome = await validate()
  app.setValidationStatus({ version: 1, label: file.name, outcome })
  const result = []
  for (const [trip, minutes] of steps) {
    const rows = await app.fetchServiceTripStopTimesData(conn, trip)
    await app.saveStopTimesEdits(
      conn,
      trip,
      rows.map((row, i) => ({
        stop_sequence: Number(row.stop_sequence),
        stop_id: row.stop_id,
        arrival_time: i === 2 ? later(row.arrival_time, minutes) : row.arrival_time,
        departure_time: i === 2 ? later(row.departure_time, minutes) : row.departure_time,
      })),
    )
    await app.rechecksIdle()
    const report = app.getValidationStatus()
    const full = await validate()
    result.push({
      outdated: report.outdated ?? null,
      duplicates: duplicates(report.outcome.notices),
      report: plain(report.outcome.notices),
      full: plain(full.notices),
    })
  }
  return { imported: duplicates(outcome.notices), steps: result }
}

test("a recheck knows a trip's duplicates", { skip, timeout: 180_000 }, async (t) => {
  const { page, consoleLines, close } = await startWasmPage({
    entry: ENTRY,
    staged,
    feedDir: ".",
    files: [],
    chromiumPath: process.env.GTFS_CHROMIUM,
  })
  t.after(close)
  const result = await page.evaluate(pageRun, { feed, steps: STEPS }).catch((error) => {
    throw new Error(`${error.message}\n${consoleLines.slice(-10).join("\n")}`)
  })
  assert.deepEqual(result.imported, ["G0=G1", "G0=G2", "G0=G3"])
  STEPS.forEach(([trip, minutes, expected], i) => {
    const step = `${trip} by ${minutes} min (step ${i + 1})`
    const { outdated, duplicates, report, full } = result.steps[i]
    assert.equal(outdated, null, step)
    assert.deepEqual(duplicates, expected, step)
    assert.deepEqual(report, full, step)
  })
})
