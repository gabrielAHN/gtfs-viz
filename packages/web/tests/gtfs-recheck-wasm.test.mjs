// Recheck on save (src/lib/gtfs-validation/recheck.ts) against a full validation, in real
// DuckDB-WASM in headless Chromium. Skipped unless GTFS_VALIDATION_REPOSITORY names a staged gtfs
// extension repository (v1.4.3/wasm_eh/gtfs.duckdb_extension.wasm) and GTFS_RECHECK_FEED a directory
// holding a feed's .txt files. Optional:
//   GTFS_RECHECK_PLAN   "bart" (default: the chained edits below, on BART's ids) or "timing" (a busy
//                       stop's move and a trip's times, for big feeds such as NYC subway)
//   GTFS_RECHECK_DATE   YYYY-MM-DD (default 2026-12-01)
//   GTFS_RECHECK_COMPARE  "0": skip the full validations (timing only)
//   GTFS_RECHECK_OUT    a new directory for result.json
//   GTFS_RECHECK_EXPECT_TWIN  "1": fail unless the "bart" plan found two stop times of one trip with
//                       the same notice and ran the twin step below (set it for rows-feed)
//   GTFS_CHROMIUM       Chromium executable (default: Playwright's)
//
// The page bundles the app's real modules with esbuild and sets its database up as the app does:
// the zip (built from the feed's files) goes through importGTFSFromZip and setupGTFSData. S0 is a
// full validation of the unedited export (lib/duckdb/DataExporting/subFeed.ts buildFeed, the
// export's SQL) in the app's validation database (openValidationDuckDB), its row keys read as the
// import reads them (resolveRowKeys); it becomes the stored validation. Then each edit goes through
// the app's own save function, which rechecks (S_k), and F_k is a full validation of the edited
// export; S_k and F_k, normalised (no origin, rowKey or row numbers; JSON keys sorted) and each with
// the entities and the row it is about (noticeSubjects, rowPosition), must be equal as multisets.
// A feed with two stop times of one trip that have the same notice (such as rows-feed) gets a first
// step that removes one of them: as "equal" cannot tell a kept notice from the recheck's copy, the
// other's notice must also stay as the import found it (its row number, not Edited).
import assert from "node:assert/strict"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { createServer } from "node:http"
import { createRequire } from "node:module"
import { basename, dirname, join, resolve } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const env = process.env
const staged = env.GTFS_VALIDATION_REPOSITORY
const feedDir = env.GTFS_RECHECK_FEED
const skip =
  staged && feedDir
    ? false
    : "set GTFS_VALIDATION_REPOSITORY (staged gtfs repository) and GTFS_RECHECK_FEED (feed dir)"

const FEED_FILES = [
  "agency.txt",
  "stops.txt",
  "pathways.txt",
  "levels.txt",
  "routes.txt",
  "trips.txt",
  "stop_times.txt",
  "shapes.txt",
  "calendar.txt",
  "calendar_dates.txt",
  "frequencies.txt",
  "transfers.txt",
  "feed_info.txt",
]

const isRowNumberKey = (key) => key.includes("CsvRowNumber") || key.includes("csvRowNumber")
const sortKeys = (value) => {
  if (Array.isArray(value)) return value.map(sortKeys)
  if (value && typeof value === "object") {
    const out = {}
    for (const key of Object.keys(value).sort()) {
      if (!isRowNumberKey(key)) out[key] = sortKeys(value[key])
    }
    return out
  }
  return value
}
// A notice without origin, rowKey, csvRowNumber and row-number keys, JSON keys sorted.
const normalise = (row) => {
  let notice
  try {
    notice = sortKeys(JSON.parse(row.notice))
  } catch {
    notice = row.notice
  }
  return JSON.stringify([
    row.code,
    row.severity,
    row.filename ?? null,
    notice,
    row.identity ?? null,
  ])
}
// What one multiset has more than the other.
const difference = (a, b) => {
  const counts = new Map()
  for (const item of b) counts.set(item, (counts.get(item) || 0) + 1)
  const extra = []
  for (const item of a) {
    const n = counts.get(item) || 0
    if (n > 0) counts.set(item, n - 1)
    else extra.push(item)
  }
  return extra
}

const ENTRY = `
import JSZip from "jszip"
import setupGTFSData, { importGTFSFromZip } from "@/lib/gtfs-ingestion"
import { buildFeed, exportSources } from "@/lib/duckdb/DataExporting/subFeed"
import { memoryFeedRunner } from "@/lib/gtfs-validation/recheckRunner"
import { openValidationDuckDB } from "@/context/duckdbConfig"
import { entityKey, noticeSubjects, rowPosition } from "@/lib/gtfs-validation/entities"
import {
  configureRecheckRunner,
  getLastRecheckStats,
  rechecksIdle,
  revalidateAll,
  stopRechecks,
  withRowKeys,
} from "@/lib/gtfs-validation/recheck"
import { getValidationStatus, setValidationStatus } from "@/lib/gtfs-validation/status"
import { getRecheckState } from "@/lib/gtfs-validation/recheckState"
import {
  mutationAddStationFn,
  mutationEditStationFn,
  mutationDeleteStationFn,
  mutationDowngradeToStopFn,
  deleteStop,
  revertEditRows,
} from "@/lib/duckdb/DataEditing/editingFn"
import { mutationEditRouteFn, mutationDeleteRouteFn } from "@/lib/duckdb/DataEditing/editRoutes"
import { insertPathway, deletePathway } from "@/lib/duckdb/DataEditing/editPathways"
import {
  fetchTripRerouteRoutes,
  fetchTripRerouteBoundaryPairs,
  fetchTripReroutePreview,
  saveTripReroute,
} from "@/lib/duckdb/DataEditing/rerouteTrip"
import {
  deleteServiceCascade,
  deleteTripCascade,
  fetchServiceTripStopTimesData,
  saveCalendarEdit,
  saveStopTimesEdits,
  saveTripEdit,
} from "@/lib/duckdb/DataFetching/fetchRouteData"
// Which entities and which of their rows a notice is about, as the recheck merge tells them apart.
const findingIdentity = (row) =>
  noticeSubjects(row).map(entityKey).sort().join(" ") + " @ " + rowPosition(row)
window.__app = {
  JSZip, setupGTFSData, importGTFSFromZip, buildFeed, exportSources, memoryFeedRunner,
  openValidationDuckDB, findingIdentity, revalidateAll, stopRechecks,
  configureRecheckRunner, getLastRecheckStats, rechecksIdle, withRowKeys, getValidationStatus, setValidationStatus, getRecheckState,
  mutationAddStationFn, mutationEditStationFn, mutationDeleteStationFn, mutationDowngradeToStopFn, deleteStop, revertEditRows,
  mutationEditRouteFn, mutationDeleteRouteFn, deleteServiceCascade,
  insertPathway, deletePathway, fetchTripRerouteRoutes, fetchTripRerouteBoundaryPairs,
  fetchTripReroutePreview, saveTripReroute, deleteTripCascade, fetchServiceTripStopTimesData,
  saveCalendarEdit, saveStopTimesEdits, saveTripEdit,
}
`

// The page side: everything below runs in Chromium.
async function pageRun({ files, date, plan, compare, label }) {
  const app = window.__app
  const duckdb = await import("/duckdb/duckdb-browser.mjs")
  const worker = new Worker("/duckdb/duckdb-browser-eh.worker.js")
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
  const log = []
  const note = (text) => {
    log.push(text)
    console.log(`NOTE:${text}`)
  }
  const rows = async (conn, sql) =>
    (await conn.query(sql))
      .toArray()
      .map((r) =>
        JSON.parse(JSON.stringify(r.toJSON(), (_, v) => (typeof v === "bigint" ? Number(v) : v))),
      )
  const esc = (v) => String(v).replace(/'/g, "''")
  try {
    await db.instantiate(`${location.origin}/duckdb/duckdb-eh.wasm`)
    await db.open({ allowUnsignedExtensions: true })
    // The app's database (context/duckdbConfig.tsx: APP_MEMORY_LIMIT; extensions from the staged
    // repository through lib/extensions.ts).
    const conn = await db.connect()
    await conn.query("SET memory_limit = '3000MB'")
    const zip = new app.JSZip()
    for (const name of files) zip.file(name, await (await fetch(`/feed/${name}`)).arrayBuffer())
    const blob = await zip.generateAsync({ type: "blob", compression: "STORE" })
    const file = new File([blob], label, { type: "application/zip" })
    const t0 = performance.now()
    await app.importGTFSFromZip(conn, file, db, {})
    await app.setupGTFSData(conn)
    const importMs = performance.now() - t0
    const runner = app.memoryFeedRunner()
    // The recheck validates with the app's runner; the harness keeps its last sub-feed to explain
    // a difference.
    let lastSub = null
    let runnerCalls = 0
    // behaviour checks swap these in
    let runnerDelay = 0
    let runnerFails = false
    let runnerOverride = null
    app.configureRecheckRunner(async (name, feed, day, options) => {
      runnerCalls++
      lastSub = feed
      if (runnerDelay) await new Promise((r) => setTimeout(r, runnerDelay))
      if (runnerFails) throw new Error("test: the validation database is gone")
      return (runnerOverride ?? runner)(name, feed, day, options)
    })
    const decode = (feed, name) => {
      const file = feed?.find((f) => f.name === name)
      return file ? new TextDecoder().decode(file.bytes).split("\n") : []
    }
    const plain = (row) => {
      let notice = row.notice
      try {
        const value = JSON.parse(row.notice)
        for (const key of Object.keys(value)) if (/csvRowNumber/i.test(key)) delete value[key]
        notice = JSON.stringify(value, Object.keys(value).sort())
      } catch {}
      return `${row.code} ${notice}`
    }
    // Two stop times of one trip with the same row-level notice (equal apart from row numbers): the
    // trip, the notice without row numbers, the first of the two in stored order (the plan removes
    // its stop time) and the second (kept), each with its row number.
    const repeatedRowNotice = (notices) => {
      const seen = new Map()
      for (const row of notices) {
        if (row.filename !== "stop_times.txt" || !row.rowKey?.trip_id) continue
        const id = `${row.rowKey.trip_id}\u0000${plain(row)}`
        const first = seen.get(id)
        if (first)
          return {
            tripId: String(first.rowKey.trip_id),
            stopSequence: Number(first.rowKey.stop_sequence),
            code: first.code,
            finding: plain(first),
            removedRow: first.csvRowNumber,
            keptRow: row.csvRowNumber,
          }
        seen.set(id, row)
      }
      return null
    }
    // For notices on one side only: the stop_times lines of their trips in both feeds.
    const explain = (stored, full, feed) => {
      const a = new Map()
      for (const row of stored) a.set(plain(row), (a.get(plain(row)) || 0) + 1)
      for (const row of full) a.set(plain(row), (a.get(plain(row)) || 0) - 1)
      const differing = [...a.entries()].filter(([, n]) => n !== 0)
      if (!differing.length) return null
      const trips = new Set()
      for (const [key] of differing.slice(0, 5)) {
        const match = /"tripId\d?":"([^"]+)"/.exec(key)
        if (match) trips.add(match[1])
      }
      const lines = (text) =>
        text
          .map((line, i) => [i + 1, line])
          .filter(([, line]) => [...trips].some((t) => line.includes(t)))
          .slice(0, 120)
      return {
        differing: differing.slice(0, 10),
        trips: [...trips],
        sub: lastSub ? lines(decode(lastSub, "stop_times.txt")) : null,
        full: lines(decode(feed, "stop_times.txt")),
      }
    }

    const fullValidation = async () => {
      const start = performance.now()
      const feed = await app.buildFeed(conn, null)
      const built = performance.now()
      const outcome = await runner(label, feed, date, { resolveRowKeys: true })
      if (outcome.status !== "complete")
        throw new Error(`full validation: ${outcome.status} ${outcome.message}`)
      return {
        feed,
        notices: outcome.notices,
        summary: outcome.summary,
        buildMs: built - start,
        validateMs: performance.now() - built,
        rows: Object.fromEntries(feed.map((f) => [f.name, f.rows])),
      }
    }

    const s0 = await fullValidation()
    app.setValidationStatus({
      version: 1,
      label,
      outcome: {
        label,
        date,
        status: "complete",
        mode: "statements",
        summary: s0.summary,
        counts: { errors: 0, warnings: 0, infos: 0 },
        // The validation client gives the row-level notices their row's ids (rowKey) when it reads
        // the outcome at import, as fullValidation does; the recheck needs them to find the stored
        // notices of a row.
        notices: s0.notices,
      },
    })
    const identified = (row) => ({ ...row, identity: app.findingIdentity(row) })
    const steps = []
    const step = async (name, how, run) => {
      const before = app.getValidationStatus()
      let error = null
      let checking = false
      const poll = setInterval(() => {
        if (app.getRecheckState().running > 0) checking = true
      }, 5)
      const start = performance.now()
      try {
        await run()
      } catch (failure) {
        error = String(failure?.stack || failure)
      }
      const saveMs = performance.now() - start
      await app.rechecksIdle()
      clearInterval(poll)
      const stored = app.getValidationStatus()
      const stats = app.getLastRecheckStats()
      const result = {
        name,
        how,
        error,
        saveMs,
        checkingSeen: checking,
        recheckState: app.getRecheckState(),
        merged: stored !== before,
        stats,
        stored: stored.outcome.notices.map(identified),
        storedSummary: stored.outcome.summary,
        storedCounts: stored.outcome.counts,
      }
      if (compare) {
        const full = await fullValidation()
        result.full = full.notices.map(identified)
        result.fullRows = full.rows
        result.fullMs = { build: full.buildMs, validate: full.validateMs }
        result.explain = explain(stored.outcome.notices, full.notices, full.feed)
      }
      steps.push(result)
      note(
        `${name}: ${error ? `ERROR ${error.split("\n")[0]}` : "saved"} in ${Math.round(saveMs)} ms`,
      )
      return result
    }

    // The current trips as the export has them (TripsView cannot compare the edit table's text
    // row ids with the imported integer ones once a trip is edited).
    const trips = async () => `(${(await app.exportSources(conn)).trips.query})`
    const stopRow = async (id) =>
      (await rows(conn, `SELECT * FROM StopsView WHERE stop_id = '${esc(id)}'`))[0]
    const stopForm = (row, patch = {}) => ({
      stopId: row.stop_id,
      name: row.stop_name,
      wheelchair: row.wheelchair_status ?? "",
      lat: String(row.stop_lat),
      lon: String(row.stop_lon),
      location_type_name: row.location_type_name,
      parent_station: row.parent_station ?? "",
      level_id: row.level_id ?? "",
      ...patch,
    })
    const editStop = async (id, patch) => {
      const row = await stopRow(id)
      await app.mutationEditStationFn({ conn, SelectStation: row, formData: stopForm(row, patch) })
    }
    const tripStops = async (tripId) =>
      (await app.fetchServiceTripStopTimesData(conn, tripId)).map((s) => ({
        stop_sequence: Number(s.stop_sequence),
        stop_id: s.stop_id,
        arrival_time: s.arrival_time,
        departure_time: s.departure_time,
        stop_headsign: s.stop_headsign ?? undefined,
        pickup_type: s.pickup_type ?? undefined,
        drop_off_type: s.drop_off_type ?? undefined,
        shape_dist_traveled: s.shape_dist_traveled ?? undefined,
      }))
    const hms = (sec) =>
      [Math.floor(sec / 3600), Math.floor(sec / 60) % 60, sec % 60]
        .map((n) => String(n).padStart(2, "0"))
        .join(":")
    const secs = (t) => {
      const [h, m, s] = String(t).split(":").map(Number)
      return h * 3600 + m * 60 + s
    }
    // Times 20 s apart: far too fast for a subway (fast_travel_*).
    const squeeze = (stops) => {
      const first = secs(stops[0].arrival_time || stops[0].departure_time)
      return stops.map((s, i) => ({
        ...s,
        arrival_time: hms(first + i * 20),
        departure_time: hms(first + i * 20),
      }))
    }

    let fatal = null
    const behaviour = []
    // The twin step's notices with the twin's finding, before and after its save.
    let twinKept = null
    try {
      if (plan === "bart") {
        // Only in a feed that has two stop times of one trip with the same row-level notice, such
        // as rows-feed (BART with stop_headsign and pickup_type set on two stop times of trip
        // 1965118). The first of the two is removed in the trip's stop-times editor: the recheck must
        // keep the notice of the row that still has the problem, not the removed row's.
        const twin = repeatedRowNotice(s0.notices)
        note(
          `two stop times with the same notice: ${twin ? JSON.stringify(twin) : "none in this feed"}`,
        )
        if (twin) {
          const sameFinding = (rows) => rows.filter((row) => plain(row) === twin.finding)
          const before = sameFinding(app.getValidationStatus().outcome.notices).length
          const result = await step(
            "remove one of two stop times with the same notice",
            "saveStopTimesEdits",
            async () =>
              app.saveStopTimesEdits(
                conn,
                twin.tripId,
                (await tripStops(twin.tripId)).filter((s) => s.stop_sequence !== twin.stopSequence),
              ),
          )
          // "equal" cannot tell a kept notice from the recheck's copy of it: check that the notice
          // of the row that still has the problem stays as the import found it.
          twinKept = {
            ...twin,
            before,
            after: sameFinding(result.stored).map((row) => ({
              origin: row.origin ?? null,
              csvRowNumber: row.csvRowNumber ?? null,
            })),
          }
        }
        const a10 = await stopRow("A10-1")
        const a20 = await stopRow("A20-1")
        await step("move a stop next to another", "mutationEditStationFn", () =>
          editStop("A10-1", { lat: String(a20.stop_lat + 0.000005), lon: String(a20.stop_lon) }),
        )
        await step("move it away", "mutationEditStationFn", () =>
          editStop("A10-1", { lat: String(a10.stop_lat), lon: String(a10.stop_lon) }),
        )
        // The app's stop form has no description: an edited stop's description is empty in the export,
        // so renaming an entrance (name = description) makes same_name_and_description_for_stop go.
        await step("rename a stop whose name equals its description", "mutationEditStationFn", () =>
          editStop("12TH_1", { name: "12th St entrance B2" }),
        )
        await step("set a stop's parent to a non-station", "mutationEditStationFn", () =>
          editStop("A20-2", { parent_station: "A30-2" }),
        )
        await step("add a stop no trip uses", "mutationAddStationFn", () =>
          app.mutationAddStationFn({
            conn,
            formData: {
              stopId: "B2-NEW",
              name: "Recheck test stop",
              wheelchair: "",
              lat: "37.8",
              lon: "-122.27",
              location_type_name: "Stop",
              parent_station: "",
              level_id: "",
            },
          }),
        )
        await step("delete a stop trips use", "deleteStop", async () =>
          app.deleteStop({ conn, SelectStop: await stopRow("A40-1") }),
        )
        const [fast] = await rows(
          conn,
          `SELECT trip_id FROM ${await trips()} t WHERE route_id = '1' ORDER BY trip_id LIMIT 1`,
        )
        await step("make a trip's times too fast", "saveStopTimesEdits", async () =>
          app.saveStopTimesEdits(conn, fast.trip_id, squeeze(await tripStops(fast.trip_id))),
        )
        // Reroute: the app's flow (donor route, boundary pair, preview, save).
        const [reroute] = await rows(
          conn,
          `SELECT trip_id FROM ${await trips()} t WHERE route_id = '5' ORDER BY trip_id LIMIT 1`,
        )
        await step("reroute a trip", "fetchTripReroute* + saveTripReroute", async () => {
          const options = await app.fetchTripRerouteRoutes(conn, reroute.trip_id)
          for (const option of options) {
            const pairs = await app.fetchTripRerouteBoundaryPairs(
              conn,
              reroute.trip_id,
              option.donor_trip_id,
            )
            for (const pair of pairs) {
              const preview = await app.fetchTripReroutePreview(
                conn,
                reroute.trip_id,
                option.donor_trip_id,
                pair.fromStation,
                pair.toStation,
              )
              if (!preview.hasChanges) continue
              note(
                `reroute ${reroute.trip_id} via ${option.donor_trip_id} ${pair.fromStation}-${pair.toStation}`,
              )
              await app.saveTripReroute(conn, reroute.trip_id, preview)
              return
            }
          }
          throw new Error(`no reroute with changes for ${reroute.trip_id}`)
        })
        const [lonely] = await rows(
          conn,
          `WITH t AS (SELECT * FROM ${await trips()} x)
         SELECT trip_id, route_id, service_id, trip_headsign, direction_id, shape_id FROM t
         WHERE shape_id IN (SELECT shape_id FROM t GROUP BY shape_id HAVING count(*) = 1)
         ORDER BY trip_id LIMIT 1`,
        )
        const [unused] = await rows(
          conn,
          `SELECT DISTINCT shape_id FROM shapes WHERE shape_id NOT IN (SELECT shape_id FROM ${await trips()} t WHERE shape_id IS NOT NULL) ORDER BY shape_id LIMIT 1`,
        )
        await step("change a trip's shape (unused_shape flips)", "saveTripEdit", () =>
          app.saveTripEdit(conn, { ...lonely, shape_id: unused.shape_id }, false),
        )
        const [doomed] = await rows(
          conn,
          `SELECT trip_id FROM ${await trips()} t WHERE route_id = '7' ORDER BY trip_id DESC LIMIT 1`,
        )
        await step("delete a trip", "deleteTripCascade", () =>
          app.deleteTripCascade(conn, doomed.trip_id),
        )
        const route = async (id) =>
          (await rows(conn, `SELECT * FROM RoutesView WHERE route_id = '${esc(id)}'`))[0]
        await step("route colour with low contrast", "mutationEditRouteFn", async () => {
          const r = await route("3")
          await app.mutationEditRouteFn({
            conn,
            SelectRoute: r,
            formData: {
              routeName: r.route_short_name,
              routeColor: "FFFF33",
              routeTextColor: "FFFF00",
            },
          })
        })
        await step("route short name too long", "mutationEditRouteFn", async () => {
          const r = await route("4")
          await app.mutationEditRouteFn({
            conn,
            SelectRoute: r,
            formData: { routeName: "Orange line towards Richmond and Berryessa" },
          })
        })
        const [service] = await rows(
          conn,
          `SELECT * FROM (${(await app.exportSources(conn)).calendar.query}) c ORDER BY service_id LIMIT 1`,
        )
        await step("a service ending before the date", "saveCalendarEdit", () =>
          app.saveCalendarEdit(
            conn,
            { ...service, start_date: "20260101", end_date: "20261101" },
            false,
          ),
        )
        await step("add a pathway", "insertPathway", () =>
          app.insertPathway({
            conn,
            pathway_id: "B2-PW",
            from_stop_id: "A10-1",
            to_stop_id: "A10-2",
            pathway_mode: 1,
            is_bidirectional: 1,
          }),
        )
        await step("remove the pathway", "deletePathway", async () => {
          const [pw] = await rows(conn, "SELECT * FROM PathwaysView WHERE pathway_id = 'B2-PW'")
          if (!pw) throw new Error("the pathway is not in PathwaysView")
          await app.deletePathway({ conn, SelectPathway: pw })
        })
        await step("edit a station (its children's parent type)", "mutationEditStationFn", () =>
          editStop("FTVL", { name: "Fruitvale station" }),
        )
        await step("revert the moved stop (Export page)", "revertEditRows", () =>
          app.revertEditRows(conn, [{ table: "EditStopTable", field: "stop_id", value: "A10-1" }]),
        )
        // The deletion cascades (a deleted route, service, stop or station takes its trips,
        // stop_times, calendar_dates and pathways with it). BART has no pathways: they are added
        // first, as the "add a pathway" scenario does.
        const smallest = async (sql) => (await rows(conn, sql))[0]
        const delRoute = await smallest(
          `SELECT route_id, count(*) AS n FROM ${await trips()} t
           WHERE route_id NOT IN ('1', '3', '4', '5', '7') GROUP BY route_id ORDER BY n, route_id LIMIT 1`,
        )
        note(`route to delete: ${delRoute.route_id} (${delRoute.n} trips)`)
        await step(
          `delete a route (${delRoute.n} trips and their stop_times go too)`,
          "mutationDeleteRouteFn",
          async () =>
            app.mutationDeleteRouteFn({ conn, SelectRoute: await route(delRoute.route_id) }),
        )
        const delService = await smallest(
          `SELECT service_id, count(*) AS n FROM ${await trips()} t
           WHERE service_id IN (SELECT service_id FROM calendar_dates) GROUP BY service_id ORDER BY n, service_id LIMIT 1`,
        )
        const [svcTrip] = delService
          ? await rows(
              conn,
              `SELECT route_id FROM ${await trips()} t WHERE service_id = '${esc(delService.service_id)}' LIMIT 1`,
            )
          : []
        if (delService && svcTrip) {
          note(`service to delete: ${delService.service_id} (${delService.n} trips)`)
          await step(
            `delete a service (${delService.n} trips, their stop_times and calendar_dates go too)`,
            "deleteServiceCascade",
            () => app.deleteServiceCascade(conn, delService.service_id, svcTrip.route_id),
          )
        }
        const otherKid = await smallest(
          `SELECT parent_station, min(stop_id) AS kid FROM StopsView
           WHERE parent_station IS NOT NULL AND parent_station NOT IN ('19TH', 'FTVL', '12TH')
             AND stop_id NOT IN ('A10-1', 'A20-1', 'A20-2', 'A30-1', 'A30-2', 'A40-1', 'A50-1')
           GROUP BY parent_station ORDER BY parent_station LIMIT 1`,
        )
        const kids = (
          await rows(
            conn,
            "SELECT stop_id FROM StopsView WHERE parent_station = '19TH' ORDER BY stop_id",
          )
        ).map((r) => r.stop_id)
        note(
          `pathway stops: ${otherKid.kid} (station ${otherKid.parent_station}); 19TH parts ${kids.join(" ")}`,
        )
        await step(
          "add pathways for the stop and station deletions",
          "insertPathway ×3",
          async () => {
            for (const [id, from, to] of [
              ["B2-PW-STOP", otherKid.parent_station, otherKid.kid],
              ["B2-PW-IN", "19TH", kids[0]],
              ["B2-PW-OUT", kids[0], otherKid.parent_station],
            ])
              await app.insertPathway({
                conn,
                pathway_id: id,
                from_stop_id: from,
                to_stop_id: to,
                pathway_mode: 1,
                is_bidirectional: 1,
              })
          },
        )
        await step("delete a stop that has a pathway", "deleteStop", async () =>
          app.deleteStop({ conn, SelectStop: await stopRow(otherKid.kid) }),
        )
        await step(
          `delete a station with its ${kids.length} parts and their pathways (one pathway leads to another station)`,
          "mutationDeleteStationFn",
          async () => app.mutationDeleteStationFn({ conn, SelectStation: await stopRow("19TH") }),
        )
        // A station's parts are in the affected set whatever the save does to the station: its
        // downgrade makes them stops without a parent, and deleting it leaves the stop_times of
        // trips that use its platforms naming stops that are gone.
        await step("downgrade a station (LAKE) to a stop", "mutationDowngradeToStopFn", async () =>
          app.mutationDowngradeToStopFn({ conn, SelectStation: await stopRow("LAKE") }),
        )
        await step(
          "delete a station whose platforms trips use (12TH)",
          "mutationDeleteStationFn",
          async () => app.mutationDeleteStationFn({ conn, SelectStation: await stopRow("12TH") }),
        )
        // The synthetic feed (evidence C/w3-feed/build_feed.py) adds two stations with parts BART has
        // none of: generic nodes and boarding areas without coordinates, grandchildren, pathways.
        const [synthetic] = await rows(
          conn,
          "SELECT count(*) AS n FROM stops WHERE stop_id = 'SYN'",
        )
        if (synthetic.n > 0) {
          await step(
            "synthetic: delete a station (parts without coordinates, grandchildren, their pathways)",
            "mutationDeleteStationFn",
            async () => app.mutationDeleteStationFn({ conn, SelectStation: await stopRow("SYN") }),
          )
          await step(
            "synthetic: delete a platform (its boarding areas and generic node below it)",
            "deleteStop",
            async () => app.deleteStop({ conn, SelectStop: await stopRow("SYN2_P1") }),
          )
          await step(
            "synthetic: add a platform with a boarding area, then delete the platform",
            "mutationAddStationFn + deleteStop",
            async () => {
              for (const [stopId, location_type_name, parent_station] of [
                ["NEW_PLAT", "Platform", "SYN2"],
                ["NEW_BA", "Boarding Area", "NEW_PLAT"],
              ])
                await app.mutationAddStationFn({
                  conn,
                  formData: {
                    stopId,
                    name: `New ${stopId}`,
                    wheelchair: "",
                    lat: "37.79",
                    lon: "-122.25",
                    location_type_name,
                    parent_station,
                    level_id: "",
                  },
                })
              await app.deleteStop({ conn, SelectStop: await stopRow("NEW_PLAT") })
            },
          )
        }
        const callsBefore = runnerCalls
        await step(
          "three saves at once (queued scopes join one recheck)",
          "3 × mutationEditStationFn",
          () =>
            Promise.all([
              editStop("A10-1", {
                lat: String(a20.stop_lat + 0.000005),
                lon: String(a20.stop_lon),
              }),
              editStop("A30-1", { name: "Queued one" }),
              editStop("A50-1", { name: "Queued two" }),
            ]),
        )
        behaviour.push({
          name: "three overlapping saves: at most two rechecks",
          runnerCalls: runnerCalls - callsBefore,
          ok: runnerCalls - callsBefore <= 2,
        })

        // Below, the stored validation stops matching the feed on purpose: no more comparisons.
        const checkOnly = async (name, run, expect) => {
          const before = app.getValidationStatus()
          const start = performance.now()
          let error = null
          try {
            await run(before)
          } catch (failure) {
            error = String(failure?.stack || failure)
          }
          const saveMs = performance.now() - start
          const runningAtResolve = app.getRecheckState().running
          await app.rechecksIdle()
          const result = {
            name,
            error,
            saveMs: Math.round(saveMs),
            runningAtResolve,
            lastError: app.getRecheckState().lastError,
            sameStored: app.getValidationStatus() === before,
            sameOutcome: app.getValidationStatus()?.outcome === before?.outcome,
            outdated: app.getValidationStatus()?.outdated?.reason ?? null,
            storedAfter: app.getValidationStatus() === null ? null : "a stored validation",
          }
          result.ok = expect(result, before)
          behaviour.push(result)
          note(`${name}: ${result.ok ? "ok" : "NOT OK"} ${JSON.stringify(result)}`)
        }
        runnerFails = true
        await checkOnly(
          "a failed recheck leaves the save and the notices alone and marks the report out of date",
          () => editStop("A30-1", { name: "Fails" }),
          (r) =>
            r.error === null &&
            !r.sameStored &&
            r.sameOutcome &&
            r.outdated === "Rechecking an edit failed: test: the validation database is gone" &&
            /validation database is gone/.test(r.lastError ?? ""),
        )
        runnerFails = false
        // What an import does before it replaces the feed (FileImporter resetBeforeNewUpload): a
        // running Validate again of the whole feed stops at once and its database is terminated.
        const opened = []
        const disposed = []
        runnerOverride = app.memoryFeedRunner(async () => {
          const scratch = await app.openValidationDuckDB()
          opened.push(performance.now())
          return {
            ...scratch,
            dispose: async () => {
              disposed.push(performance.now())
              return scratch.dispose()
            },
          }
        })
        const stop = {}
        await checkOnly(
          "an import stops a running Validate again at once",
          async (before) => {
            const begun = performance.now()
            let settled = false
            const validating = app.revalidateAll(conn).finally(() => (settled = true))
            while (!opened.length) await new Promise((r) => setTimeout(r, 10))
            // Into the validation: the extension loads, the files are read, the rules run.
            await new Promise((r) => setTimeout(r, 700))
            stop.runningAtStop = !settled && app.getRecheckState().running === 1
            stop.disposedBeforeStop = disposed.length
            const t = performance.now()
            app.setValidationStatus(null)
            await app.stopRechecks()
            stop.stopMs = Math.round(performance.now() - t)
            stop.disposedAtStop = disposed.length
            await validating
            stop.totalMs = Math.round(performance.now() - begun)
            stop.wholeFeedMs = Math.round(s0.validateMs)
            app.setValidationStatus(before)
          },
          (r) => {
            Object.assign(r, stop)
            return (
              r.error === null &&
              stop.runningAtStop &&
              stop.disposedBeforeStop === 0 &&
              stop.disposedAtStop >= 1 &&
              stop.stopMs < 1_000 &&
              stop.totalMs < stop.wholeFeedMs &&
              r.lastError === null &&
              r.sameStored
            )
          },
        )
        runnerOverride = null
        runnerDelay = 16_000
        await checkOnly(
          "a recheck over 15 s: the save resolves, the recheck finishes in the background",
          () => editStop("A30-1", { name: "Slow" }),
          (r) =>
            r.error === null &&
            r.saveMs >= 14_500 &&
            r.saveMs < 16_000 &&
            r.runningAtResolve === 1 &&
            !r.sameStored,
        )
        runnerDelay = 3_000
        let replaced = null
        await checkOnly(
          "an import while a recheck runs discards it",
          async (before) => {
            const save = editStop("A30-1", { name: "Discarded" })
            await new Promise((r) => setTimeout(r, 1_500))
            replaced = { ...before, label: "another.zip" }
            app.setValidationStatus(replaced)
            await save
          },
          (r) => r.error === null && app.getValidationStatus() === replaced,
        )
        await checkOnly(
          "a reset while a recheck runs discards it",
          async () => {
            const save = editStop("A30-1", { name: "Reset" })
            await new Promise((r) => setTimeout(r, 1_500))
            app.setValidationStatus(null)
            await save
          },
          (r) => r.error === null && r.storedAfter === null,
        )
        runnerDelay = 0
        const calls = runnerCalls
        await checkOnly(
          "no stored validation: no recheck",
          () => editStop("A30-1", { name: "Nothing" }),
          (r) => r.error === null && runnerCalls === calls && r.storedAfter === null,
        )
      } else {
        // The busiest stop (most stop_times) moves 300 m; then one trip's times are squeezed.
        const [busy] = await rows(
          conn,
          `SELECT stop_id, count(*) AS n FROM StopTimesView GROUP BY stop_id ORDER BY n DESC, stop_id LIMIT 1`,
        )
        note(`busy stop ${busy.stop_id} (${busy.n} stop_times)`)
        const row = await stopRow(busy.stop_id)
        await step(`move the busiest stop ${busy.stop_id}`, "mutationEditStationFn", () =>
          editStop(busy.stop_id, { lat: String(row.stop_lat + 0.0027) }),
        )
        const [trip] = await rows(
          conn,
          `SELECT trip_id FROM StopTimesView GROUP BY trip_id ORDER BY count(*) DESC, trip_id LIMIT 1`,
        )
        await step(`squeeze trip ${trip.trip_id}'s times`, "saveStopTimesEdits", async () =>
          app.saveStopTimesEdits(conn, trip.trip_id, squeeze(await tripStops(trip.trip_id))),
        )
      }
    } catch (failure) {
      fatal = String(failure?.stack || failure)
    }
    return {
      fatal,
      behaviour,
      twinKept,
      importMs,
      s0: {
        notices: s0.notices,
        summary: s0.summary,
        ms: { build: s0.buildMs, validate: s0.validateMs },
        rows: s0.rows,
      },
      steps,
      log,
    }
  } finally {
    await db.terminate()
    worker.terminate()
  }
}

test(
  "a recheck after each save equals a full validation of the edited export",
  { skip, timeout: 3_600_000 },
  async () => {
    const webRoot = fileURLToPath(new URL("..", import.meta.url))
    const require = createRequire(join(webRoot, "../../package.json"))
    const { chromium } = require("@playwright/test")
    const { build } = require("esbuild")
    const wasmDist = dirname(require.resolve("@duckdb/duckdb-wasm/dist/duckdb-browser.mjs"))
    const plan = env.GTFS_RECHECK_PLAN || "bart"
    const date = env.GTFS_RECHECK_DATE || "2026-12-01"
    const compare = env.GTFS_RECHECK_COMPARE !== "0"
    const outDir = env.GTFS_RECHECK_OUT ? resolve(env.GTFS_RECHECK_OUT) : null
    if (outDir) await mkdir(outDir, { recursive: false })
    const present = new Set(await readdir(feedDir))
    const files = FEED_FILES.filter((name) => present.has(name))
    const label = `${basename(feedDir)}.zip`

    const types = { wasm: "application/wasm", js: "text/javascript", mjs: "text/javascript" }
    const serveFile = async (res, path) => {
      const body = await readFile(path)
      res.writeHead(200, {
        "Content-Type": types[path.split(".").pop()] || "application/octet-stream",
        "Content-Length": body.length,
        "Cache-Control": "no-store",
      })
      res.end(body)
    }
    let origin = ""
    const repo = createServer(async (req, res) => {
      res.setHeader("Access-Control-Allow-Origin", origin || "*")
      const match = /^\/v1\.4\.3\/wasm_(eh|mvp)\/gtfs\.duckdb_extension\.wasm$/.exec(req.url)
      if (!match) {
        res.writeHead(404)
        res.end()
        return
      }
      await serveFile(res, join(staged, `v1.4.3/wasm_${match[1]}/gtfs.duckdb_extension.wasm`))
    })
    await new Promise((r) => repo.listen(0, "127.0.0.1", r))
    const repository = `http://127.0.0.1:${repo.address().port}`

    const bundle = async (options) =>
      (await build({ bundle: true, format: "esm", platform: "browser", write: false, ...options }))
        .outputFiles[0].contents
    const duckdbModule = await bundle({ entryPoints: [join(wasmDist, "duckdb-browser.mjs")] })
    // Vite's `?url` imports (context/duckdbConfig.tsx's DuckDB bundles) become the served paths.
    const viteUrls = {
      name: "vite-url",
      setup(b) {
        b.onResolve({ filter: /\?url$/ }, (args) => ({
          path: basename(args.path.replace(/\?url$/, "")),
          namespace: "vite-url",
        }))
        b.onLoad({ filter: /.*/, namespace: "vite-url" }, (args) => ({
          contents: `export default "/duckdb/${args.path}"`,
          loader: "js",
        }))
      },
    }
    const appModule = await bundle({
      stdin: { contents: ENTRY, resolveDir: join(webRoot, "src"), loader: "ts" },
      alias: { "@": join(webRoot, "src") },
      plugins: [viteUrls],
      define: {
        "import.meta.env": JSON.stringify({
          DEV: false,
          PROD: true,
          MODE: "test",
          BASE_URL: "/",
          VITE_GTFS_ALLOW_UNSIGNED_EXTENSIONS: "true",
          VITE_GTFS_EXTENSION_REPOSITORY: repository,
        }),
        "process.env.NODE_ENV": '"production"',
      },
      loader: { ".sql": "text" },
      logLevel: "error",
    })

    const app = createServer(async (req, res) => {
      try {
        const name = new URL(req.url, "http://localhost").pathname
        if (name === "/") {
          res.writeHead(200, { "Content-Type": "text/html" })
          res.end(
            '<!doctype html><title>gtfs recheck</title><script type="module" src="/app.mjs"></script>',
          )
        } else if (name === "/duckdb/duckdb-browser.mjs" || name === "/app.mjs") {
          res.writeHead(200, { "Content-Type": "text/javascript" })
          res.end(name === "/app.mjs" ? appModule : duckdbModule)
        } else if (
          /^\/duckdb\/(duckdb-browser-(eh|mvp)\.worker\.js|duckdb-(eh|mvp)\.wasm)$/.test(name)
        ) {
          await serveFile(res, join(wasmDist, name.slice("/duckdb/".length)))
        } else if (name.startsWith("/feed/") && files.includes(name.slice(6))) {
          await serveFile(res, join(feedDir, name.slice(6)))
        } else {
          res.writeHead(404)
          res.end()
        }
      } catch (error) {
        res.writeHead(500)
        res.end(String(error))
      }
    })
    await new Promise((r) => app.listen(0, "127.0.0.1", r))
    origin = `http://127.0.0.1:${app.address().port}`

    const t0 = Date.now()
    let browser
    let out
    const consoleLines = []
    try {
      browser = await chromium.launch({
        headless: true,
        ...(env.GTFS_CHROMIUM ? { executablePath: env.GTFS_CHROMIUM } : {}),
      })
      const page = await browser.newPage()
      page.on("console", (message) => {
        const text = message.text()
        if (text.startsWith("NOTE:")) console.log(text)
        if (message.type() === "warning" || message.type() === "error") consoleLines.push(text)
      })
      page.on("pageerror", (error) => consoleLines.push(`pageerror: ${error.message}`))
      await page.goto(origin)
      await page.waitForFunction(() => Boolean(window.__app), null, { timeout: 60_000 })
      out = await page.evaluate(pageRun, { files, date, plan, compare, label })
    } finally {
      await browser?.close()
      await Promise.all(
        [app, repo].map(
          (s) =>
            new Promise((r) => {
              s.close(r)
              s.closeAllConnections()
            }),
        ),
      )
    }

    const scenarios = out.steps.map((step) => {
      const stored = step.stored.map(normalise)
      const full = step.full ? step.full.map(normalise) : null
      const missing = full ? difference(full, stored) : []
      const extra = full ? difference(stored, full) : []
      return {
        name: step.name,
        how: step.how,
        error: step.error,
        equal: full ? missing.length === 0 && extra.length === 0 : null,
        recheckedNotices: stored.length,
        fullNotices: full?.length ?? null,
        editOriginNotices: step.stored.filter((row) => row.origin === "edit").length,
        missing: missing.slice(0, 20),
        extra: extra.slice(0, 20),
        missingCount: missing.length,
        extraCount: extra.length,
        merged: step.merged,
        checkingSeen: step.checkingSeen,
        recheckState: step.recheckState,
        saveMs: Math.round(step.saveMs),
        recheck: step.stats && {
          ...step.stats,
          ms: Object.fromEntries(Object.entries(step.stats.ms).map(([k, v]) => [k, Math.round(v)])),
        },
        storedSummary: step.storedSummary,
        storedCounts: step.storedCounts,
        fullRows: step.fullRows,
        explain: step.explain,
        fullMs: step.fullMs && {
          build: Math.round(step.fullMs.build),
          validate: Math.round(step.fullMs.validate),
        },
      }
    })
    const result = {
      feedDir,
      staged,
      plan,
      date,
      label,
      files,
      importMs: Math.round(out.importMs),
      s0: {
        notices: out.s0.notices.length,
        summary: out.s0.summary,
        rows: out.s0.rows,
        ms: { build: Math.round(out.s0.ms.build), validate: Math.round(out.s0.ms.validate) },
      },
      scenarios,
      fatal: out.fatal,
      behaviour: out.behaviour,
      twinKept: out.twinKept,
      log: out.log,
      console: consoleLines.slice(0, 200),
      wallS: (Date.now() - t0) / 1000,
    }
    if (outDir) await writeFile(join(outDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`)
    for (const s of scenarios) {
      console.log(
        JSON.stringify({
          name: s.name,
          equal: s.equal,
          error: s.error?.split("\n")[0] ?? null,
          fallback: s.recheck?.fallback,
          rechecked: s.recheckedNotices,
          full: s.fullNotices,
          missing: s.missingCount,
          extra: s.extraCount,
          saveMs: s.saveMs,
          recheckMs: s.recheck?.ms?.total,
          affected: s.recheck?.affected,
          files: s.recheck?.files,
        }),
      )
    }

    assert.equal(out.fatal, null, "the edit plan ran to its end")
    for (const b of out.behaviour) {
      console.log(
        JSON.stringify({
          behaviour: b.name,
          ok: b.ok,
          saveMs: b.saveMs,
          runnerCalls: b.runnerCalls,
        }),
      )
    }
    for (const b of out.behaviour) assert.ok(b.ok, `${b.name}: ${JSON.stringify(b)}`)
    if (plan === "bart") assert.equal(out.behaviour.length, 7)
    for (const s of scenarios) {
      assert.equal(s.error, null, `${s.name}: the save failed`)
      assert.equal(s.recheck?.error ?? null, null, `${s.name}: the recheck failed`)
      assert.ok(s.merged, `${s.name}: the recheck merged into the stored validation`)
      if (compare) {
        assert.ok(
          s.equal,
          `${s.name}: rechecked != full (missing ${s.missingCount}, extra ${s.extraCount})\n` +
            `missing: ${s.missing.slice(0, 5).join("\n")}\nextra: ${s.extra.slice(0, 5).join("\n")}`,
        )
      }
    }
    if (plan === "bart") assert.ok(scenarios.length >= 19)
    // The twin step (rows-feed): one notice fewer with the twin's finding, none of them Edited; the
    // kept stop time's notice keeps its row number and the removed one's is gone.
    if (env.GTFS_RECHECK_EXPECT_TWIN === "1")
      assert.ok(
        out.twinKept,
        "GTFS_RECHECK_EXPECT_TWIN=1, but the run found no two stop times of one trip with the same notice",
      )
    if (out.twinKept) {
      const { before, after, keptRow, removedRow } = out.twinKept
      const rows = after.map((row) => row.csvRowNumber)
      assert.ok(
        after.length === before - 1 &&
          after.every((row) => row.origin !== "edit") &&
          rows.includes(keptRow) &&
          !rows.includes(removedRow),
        `the twin's notice after removing one of the two: ${JSON.stringify(out.twinKept)}`,
      )
    }
  },
)
