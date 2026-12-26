// The real export (src/lib/duckdb/DataExporting/exportingData.tsx buildExportFiles, the queries
// the Export page's download runs) after each kind of edit, in real DuckDB-WASM in headless
// Chromium, on a real feed. Each scenario runs the app's own edit function, exports every file and
// checks the rows: the export does not throw, and it holds the right rows with every unchanged
// column as imported. After each scenario the Edit tables are emptied again, so a failing scenario
// does not hide the next one.
//
// Skipped unless GTFS_VALIDATION_REPOSITORY names a staged gtfs extension repository
// (v1.4.3/wasm_eh/gtfs.duckdb_extension.wasm) and GTFS_EXPORT_FEED (or GTFS_RECHECK_FEED) a
// directory holding a feed's .txt files (BART: stop ids FTVL, A20-1, route ids 1..7). Optional:
//   GTFS_EXPORT_OUT   a new directory for result.json
//   GTFS_CHROMIUM     Chromium executable (default: Playwright's)
import assert from "node:assert/strict"
import { mkdir, readdir, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import test from "node:test"
import { startWasmPage } from "./helpers/wasm-page.mjs"

const env = process.env
const staged = env.GTFS_VALIDATION_REPOSITORY
const feedDir = env.GTFS_EXPORT_FEED || env.GTFS_RECHECK_FEED
const skip =
  staged && feedDir
    ? false
    : "set GTFS_VALIDATION_REPOSITORY (staged gtfs repository) and GTFS_EXPORT_FEED (feed dir)"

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
]

const ENTRY = `
import JSZip from "jszip"
import setupGTFSData, { importGTFSFromZip } from "@/lib/gtfs-ingestion"
import { buildExportFiles } from "@/lib/duckdb/DataExporting/exportingData"
import { exportSources, parseCsv } from "@/lib/duckdb/DataExporting/subFeed"
import { refreshRoutesTables } from "@/lib/extensions"
import {
  mutationEditStationFn,
  mutationAddStationFn,
  mutationDeleteStationFn,
  deleteStop,
} from "@/lib/duckdb/DataEditing/editingFn"
import { mutationEditRouteFn, mutationDeleteRouteFn } from "@/lib/duckdb/DataEditing/editRoutes"
import { insertPathway } from "@/lib/duckdb/DataEditing/editPathways"
import {
  saveCalendarEdit,
  saveStopTimesEdits,
  saveTripEdit,
  deleteTripCascade,
  deleteServiceCascade,
} from "@/lib/duckdb/DataFetching/fetchRouteData"
window.__app = {
  JSZip, setupGTFSData, importGTFSFromZip, buildExportFiles, exportSources, parseCsv,
  refreshRoutesTables,
  mutationEditStationFn, mutationAddStationFn, mutationDeleteStationFn, deleteStop,
  mutationEditRouteFn, mutationDeleteRouteFn, insertPathway,
  saveCalendarEdit, saveStopTimesEdits, saveTripEdit, deleteTripCascade, deleteServiceCascade,
}
`

// The page side: everything below runs in Chromium.
async function pageRun({ files, label }) {
  const app = window.__app
  const duckdb = await import("/duckdb/duckdb-browser.mjs")
  const worker = new Worker("/duckdb/duckdb-browser-eh.worker.js")
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
  const log = []
  const note = (text) => {
    log.push(text)
    console.log(`NOTE:${text}`)
  }
  const q = async (conn, sql) =>
    (await conn.query(sql))
      .toArray()
      .map((r) =>
        JSON.parse(JSON.stringify(r.toJSON(), (_, v) => (typeof v === "bigint" ? Number(v) : v))),
      )
  const esc = (v) => String(v).replace(/'/g, "''")
  try {
    await db.instantiate(`${location.origin}/duckdb/duckdb-eh.wasm`)
    await db.open({ allowUnsignedExtensions: true })
    const conn = await db.connect()
    await conn.query("SET memory_limit = '3000MB'")
    const zip = new app.JSZip()
    for (const name of files) zip.file(name, await (await fetch(`/feed/${name}`)).arrayBuffer())
    const blob = await zip.generateAsync({ type: "blob", compression: "STORE" })
    await app.importGTFSFromZip(conn, new File([blob], label, { type: "application/zip" }), db, {})
    await app.setupGTFSData(conn)

    // Test setup, before the baseline: an accessible station with a description and a url, and an
    // imported pathway, so that the checks below see non-empty values.
    await conn.query(`UPDATE stops SET wheelchair_boarding = 1, wheelchair_status = '🟢',
      stop_desc = 'Transfer station', stop_url = 'https://example.com/ftvl' WHERE stop_id = 'FTVL'`)
    await conn.query(`UPDATE stops SET wheelchair_boarding = 2, wheelchair_status = '🔴'
      WHERE stop_id = 'A20-1'`)
    await conn.query(`INSERT INTO pathways BY NAME
      SELECT (SELECT coalesce(max(row_id), 0) + 1 FROM pathways) AS row_id, 'IMP-PW' AS pathway_id, '12TH' AS from_stop_id, '12TH_1' AS to_stop_id,
             1 AS pathway_mode, 1 AS is_bidirectional`)
    await app.refreshRoutesTables(conn)

    const TABLES = [
      "stops",
      "pathways",
      "routes",
      "stop_times",
      "calendar",
      "trips",
      "calendar_dates",
    ]
    const exportAll = async () => {
      const data = {}
      const errors = {}
      for (const table of TABLES) {
        try {
          const out = await app.buildExportFiles({ conn, FileTypes: { [table]: true } })
          const content = out[0].content
          const text = typeof content === "string" ? content : new TextDecoder().decode(content)
          const [header = [], ...rest] = app.parseCsv(text)
          data[table] = rest
            .filter((r) => !(r.length === 1 && r[0] === ""))
            .map((r) => Object.fromEntries(header.map((h, i) => [h, r[i] ?? ""])))
        } catch (error) {
          errors[table] = String(error?.message || error).split("\n")[0]
        }
      }
      return { data, errors }
    }
    const EDIT_TABLES = [
      "EditStopTable",
      "EditPathwayTable",
      "EditRouteTable",
      "EditStopTimesTable",
      "EditTripsTable",
      "EditCalendarTable",
      "EditCalendarDatesTable",
    ]
    const reset = async () => {
      for (const table of EDIT_TABLES) await conn.query(`DELETE FROM ${table}`)
      await app.refreshRoutesTables(conn)
    }

    // "37.77" and "37.770" are the same number; an imported NULL is an empty field.
    const same = (exported, imported) => {
      const a = String(exported ?? "")
      const b = String(imported ?? "")
      return a === b || (a !== "" && b !== "" && Number(a) === Number(b))
    }
    // The exported row's columns against the imported row's (these columns only).
    const diffColumns = (exported, imported, columns) =>
      columns
        .filter((c) => !same(exported?.[c], imported?.[c]))
        .map((c) => `${c}: exported '${exported?.[c]}', imported '${imported?.[c] ?? ""}'`)

    // Referential and uniqueness problems of the exported files.
    const integrity = (data) => {
      const problems = []
      const col = (t, k) => (data[t] ?? []).map((r) => r[k])
      const set = (t, k) => new Set(col(t, k))
      const dup = (t, k) => {
        const seen = new Set()
        for (const v of col(t, k)) {
          if (seen.has(v)) problems.push(`${t}: duplicate ${k} ${v}`)
          seen.add(v)
        }
      }
      for (const [t, k] of [
        ["trips", "trip_id"],
        ["calendar", "service_id"],
        ["routes", "route_id"],
        ["stops", "stop_id"],
        ["pathways", "pathway_id"],
      ])
        dup(t, k)
      const routes = set("routes", "route_id")
      const services = new Set([
        ...col("calendar", "service_id"),
        ...col("calendar_dates", "service_id"),
      ])
      const trips = set("trips", "trip_id")
      const stops = set("stops", "stop_id")
      const calendar = set("calendar", "service_id")
      const orphan = (t, k, known, what) => {
        const missing = new Set(col(t, k).filter((v) => v !== "" && !known.has(v)))
        if (missing.size)
          problems.push(`${t}.${k}: ${missing.size} not in ${what} (e.g. ${[...missing][0]})`)
      }
      if (data.trips && data.routes) orphan("trips", "route_id", routes, "routes")
      if (data.trips && data.calendar) orphan("trips", "service_id", services, "calendar")
      if (data.stop_times && data.trips) orphan("stop_times", "trip_id", trips, "trips")
      if (data.stop_times && data.stops) orphan("stop_times", "stop_id", stops, "stops")
      if (data.calendar_dates && data.calendar)
        orphan("calendar_dates", "service_id", calendar, "calendar")
      if (data.pathways && data.stops) {
        orphan("pathways", "from_stop_id", stops, "stops")
        orphan("pathways", "to_stop_id", stops, "stops")
      }
      if (data.stops) orphan("stops", "parent_station", stops, "stops")
      for (const r of data.routes ?? [])
        for (const k of ["route_color", "route_text_color"])
          if (r[k] !== "" && !/^[0-9A-Fa-f]{6}$/.test(r[k]))
            problems.push(`routes: ${r.route_id} ${k} '${r[k]}' is not six hex digits`)
      return problems
    }

    // stop_times.txt is not read through StopTimesView (QueryHelper.tsx stopTimesRows), but it has the
    // view's rows, and each trip's are together.
    const stopTimesProblems = async (data) => {
      const { query, fileQuery } = (await app.exportSources(conn)).stop_times
      const but = (a, b) => `SELECT * FROM (${a}) EXCEPT ALL SELECT * FROM (${b})`
      const [{ n }] = await q(
        conn,
        `SELECT count(*) AS n FROM ((${but(query, fileQuery)}) UNION ALL (${but(fileQuery, query)}))`,
      )
      const problems = n ? [`stop_times: ${n} rows are not the same as StopTimesView's`] : []
      const trips = (data.stop_times ?? []).map((row) => row.trip_id)
      const pieces = trips.filter((trip, i) => trip !== trips[i - 1])
      if (new Set(pieces).size !== pieces.length)
        problems.push(`stop_times: a trip's rows are in more than one place`)
      return problems
    }

    const baseline = await exportAll()
    const importedCounts = Object.fromEntries(
      await Promise.all(
        [
          ["stops", "stops"],
          ["pathways", "pathways"],
          ["routes", "routes"],
          ["stop_times", "stop_times"],
          ["calendar", "calendar"],
          ["trips", "trips"],
          ["calendar_dates", "calendar_dates"],
        ].map(async ([t, table]) => [
          t,
          (await q(conn, `SELECT count(*) AS n FROM ${table}`))[0].n,
        ]),
      ),
    )
    const baselineProblems = new Set(integrity(baseline.data))
    const count = (data, t) => data[t]?.length

    const results = []
    const scenario = async (name, how, run, check, allow = []) => {
      let editError = null
      let context
      try {
        context = await run()
      } catch (error) {
        editError = String(error?.stack || error)
          .split("\n")
          .slice(0, 3)
          .join(" | ")
      }
      const after = await exportAll()
      const problems = []
      for (const [t, message] of Object.entries(after.errors))
        problems.push(`export ${t} failed: ${message}`)
      problems.push(...(await stopTimesProblems(after.data)))
      if (!editError) {
        for (const p of integrity(after.data))
          if (!baselineProblems.has(p) && !allow.some((prefix) => p.startsWith(prefix)))
            problems.push(`integrity: ${p}`)
        try {
          for (const p of (await check(after.data, context)) ?? []) problems.push(p)
        } catch (error) {
          problems.push(`check threw: ${String(error?.message || error)}`)
        }
      }
      results.push({ name, how, editError, problems })
      note(
        `${name}: ${editError ? `EDIT ERROR ${editError}` : problems.length ? `${problems.length} problem(s)` : "ok"}`,
      )
      await reset()
    }

    const one = async (sql) => (await q(conn, sql))[0]
    const stopRow = (id) => one(`SELECT * FROM StopsView WHERE stop_id = '${esc(id)}'`)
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
    const pick = (data, table, key, value) => (data[table] ?? []).filter((r) => r[key] === value)
    const STOP_COLUMNS = [
      "stop_id",
      "stop_name",
      "stop_lat",
      "stop_lon",
      "parent_station",
      "location_type",
      "wheelchair_boarding",
      "stop_code",
      "stop_desc",
      "zone_id",
      "stop_url",
      "platform_code",
      "level_id",
    ]
    const listSql = (ids) => ids.map((i) => `'${esc(i)}'`).join(", ")

    // ---- bug 1: trips and calendar edits
    await scenario(
      "no edits (baseline)",
      "-",
      async () => {},
      (data) => {
        const problems = []
        for (const t of TABLES)
          if (count(data, t) !== importedCounts[t])
            problems.push(`${t}: ${count(data, t)} rows exported, ${importedCounts[t]} imported`)
        const ftvl = pick(data, "stops", "stop_id", "FTVL")[0]
        if (ftvl?.location_type !== "1" || ftvl?.wheelchair_boarding !== "1")
          problems.push(
            `FTVL: location_type '${ftvl?.location_type}', wheelchair_boarding '${ftvl?.wheelchair_boarding}'`,
          )
        return problems
      },
    )

    const trip = await one("SELECT * FROM trips WHERE route_id = '1' ORDER BY trip_id LIMIT 1")
    await scenario(
      "edit a trip's headsign",
      "saveTripEdit",
      () => app.saveTripEdit(conn, { ...trip, trip_headsign: "Edited headsign" }, false),
      (data) => {
        const rows = pick(data, "trips", "trip_id", trip.trip_id)
        const problems = []
        if (rows.length !== 1)
          problems.push(`trips: ${rows.length} rows for ${trip.trip_id}, expected 1`)
        else {
          if (rows[0].trip_headsign !== "Edited headsign")
            problems.push(`trip_headsign '${rows[0].trip_headsign}'`)
          problems.push(
            ...diffColumns(
              rows[0],
              trip,
              [
                "route_id",
                "service_id",
                "direction_id",
                "shape_id",
                "trip_short_name",
                "block_id",
                "wheelchair_accessible",
                "bikes_allowed",
                "trip_load_information",
              ].filter((c) => c in rows[0]),
            ),
          )
        }
        if (count(data, "trips") !== importedCounts.trips)
          problems.push(`trips: ${count(data, "trips")} rows, ${importedCounts.trips} imported`)
        return problems
      },
    )

    const service = await one("SELECT * FROM calendar ORDER BY service_id LIMIT 1")
    await scenario(
      "edit a calendar's end date",
      "saveCalendarEdit",
      () => app.saveCalendarEdit(conn, { ...service, end_date: "20271231" }, false),
      (data) => {
        const rows = pick(data, "calendar", "service_id", service.service_id)
        const problems = []
        if (rows.length !== 1)
          problems.push(`calendar: ${rows.length} rows for ${service.service_id}, expected 1`)
        else {
          if (rows[0].end_date !== "20271231") problems.push(`end_date '${rows[0].end_date}'`)
          problems.push(
            ...diffColumns(rows[0], service, [
              "monday",
              "tuesday",
              "friday",
              "sunday",
              "start_date",
            ]),
          )
        }
        if (count(data, "calendar") !== importedCounts.calendar)
          problems.push(
            `calendar: ${count(data, "calendar")} rows, ${importedCounts.calendar} imported`,
          )
        return problems
      },
    )

    // ---- bug 2: route colours
    const route = (id) => one(`SELECT * FROM RoutesView WHERE route_id = '${esc(id)}'`)
    await scenario(
      "route colours from the form (with #)",
      "mutationEditRouteFn",
      async () => {
        const r = await route("3")
        await app.mutationEditRouteFn({
          conn,
          SelectRoute: r,
          formData: {
            routeName: r.route_short_name,
            routeColor: "#FFFF33",
            routeTextColor: "#000000",
          },
        })
      },
      async (data) => {
        const rows = pick(data, "routes", "route_id", "3")
        const problems = []
        if (rows.length !== 1) return [`routes: ${rows.length} rows for 3`]
        if (rows[0].route_color !== "FFFF33") problems.push(`route_color '${rows[0].route_color}'`)
        if (rows[0].route_text_color !== "000000")
          problems.push(`route_text_color '${rows[0].route_text_color}'`)
        const view = await route("3")
        if (view.route_color_hex !== "#FFFF33")
          problems.push(`RoutesView.route_color_hex '${view.route_color_hex}'`)
        if (view.route_text_color_hex !== "#000000")
          problems.push(`RoutesView.route_text_color_hex '${view.route_text_color_hex}'`)
        return problems
      },
    )
    const importedRoute4 = await one("SELECT * FROM routes WHERE route_id = '4'")
    await scenario(
      "route name only (the colours fall back to the route's own)",
      "mutationEditRouteFn",
      async () => {
        const r = await route("4")
        await app.mutationEditRouteFn({
          conn,
          SelectRoute: r,
          formData: { routeName: "Orange line" },
        })
      },
      async (data) => {
        const rows = pick(data, "routes", "route_id", "4")
        if (rows.length !== 1) return [`routes: ${rows.length} rows for 4`]
        const problems = []
        for (const k of ["route_color", "route_text_color"])
          if (String(rows[0][k]).toUpperCase() !== String(importedRoute4[k] ?? "").toUpperCase())
            problems.push(`${k} '${rows[0][k]}', imported '${importedRoute4[k] ?? ""}'`)
        const view = await route("4")
        if (
          String(view.route_color_hex).toUpperCase() !==
          `#${String(importedRoute4.route_color).toUpperCase()}`
        )
          problems.push(`RoutesView.route_color_hex '${view.route_color_hex}'`)
        return problems
      },
    )
    const importedRoute5 = await one("SELECT * FROM routes WHERE route_id = '5'")
    await scenario(
      "an Edit row saved with # before the fix (same session)",
      "INSERT INTO EditRouteTable",
      async () => {
        await conn.query(`INSERT INTO EditRouteTable (row_id, route_id, agency_id, route_short_name,
          route_long_name, route_type, route_color, route_text_color, status)
          VALUES ('${importedRoute5.row_id}', '5', '${esc(importedRoute5.agency_id ?? "")}', 'Five', NULL, 1,
                  '#abc123', '#ffffff', 'edit')`)
      },
      (data) => {
        const rows = pick(data, "routes", "route_id", "5")
        if (rows.length !== 1) return [`routes: ${rows.length} rows for 5`]
        const problems = []
        if (rows[0].route_color !== "abc123") problems.push(`route_color '${rows[0].route_color}'`)
        if (rows[0].route_text_color !== "ffffff")
          problems.push(`route_text_color '${rows[0].route_text_color}'`)
        return problems
      },
    )

    // ---- bug 3: stops keep their other columns
    const columnsOf = (data) => Object.keys(data.stops?.[0] ?? {})
    await scenario(
      "edit a station's name (location_type and wheelchair_boarding kept)",
      "mutationEditStationFn",
      () => editStop("FTVL", { name: "Fruitvale station" }),
      async (data) => {
        const rows = pick(data, "stops", "stop_id", "FTVL")
        if (rows.length !== 1) return [`stops: ${rows.length} rows for FTVL`]
        const imported = await one("SELECT * FROM stops WHERE stop_id = 'FTVL'")
        const problems = []
        if (rows[0].stop_name !== "Fruitvale station")
          problems.push(`stop_name '${rows[0].stop_name}'`)
        problems.push(
          ...diffColumns(
            rows[0],
            imported,
            columnsOf(data).filter((c) => c !== "stop_name"),
          ),
        )
        if (count(data, "stops") !== importedCounts.stops)
          problems.push(`stops: ${count(data, "stops")} rows, ${importedCounts.stops} imported`)
        return problems
      },
    )
    await scenario(
      "edit a platform (parent, platform code, wheelchair kept)",
      "mutationEditStationFn",
      () => editStop("A20-1", { name: "Fruitvale platform 1" }),
      async (data) => {
        const rows = pick(data, "stops", "stop_id", "A20-1")
        if (rows.length !== 1) return [`stops: ${rows.length} rows for A20-1`]
        const imported = await one("SELECT * FROM stops WHERE stop_id = 'A20-1'")
        const problems = []
        if (rows[0].stop_name !== "Fruitvale platform 1")
          problems.push(`stop_name '${rows[0].stop_name}'`)
        problems.push(
          ...diffColumns(
            rows[0],
            imported,
            columnsOf(data).filter((c) => c !== "stop_name"),
          ),
        )
        return problems
      },
    )
    await scenario(
      "move a stop (coordinates change, all else kept)",
      "mutationEditStationFn",
      () => editStop("A10-2", { lat: "37.8", lon: "-122.27" }),
      async (data) => {
        const rows = pick(data, "stops", "stop_id", "A10-2")
        if (rows.length !== 1) return [`stops: ${rows.length} rows for A10-2`]
        const imported = await one("SELECT * FROM stops WHERE stop_id = 'A10-2'")
        const problems = []
        if (Number(rows[0].stop_lat) !== 37.8) problems.push(`stop_lat '${rows[0].stop_lat}'`)
        problems.push(
          ...diffColumns(
            rows[0],
            imported,
            columnsOf(data).filter((c) => c !== "stop_lat" && c !== "stop_lon"),
          ),
        )
        return problems
      },
    )
    await scenario(
      "add a stop, a station and an entrance",
      "mutationAddStationFn",
      async () => {
        const add = (stopId, location_type_name, wheelchair, parent_station = "") =>
          app.mutationAddStationFn({
            conn,
            formData: {
              stopId,
              name: `New ${stopId}`,
              wheelchair,
              lat: "37.8",
              lon: "-122.27",
              location_type_name,
              parent_station,
              level_id: "",
            },
          })
        await add("N-STATION", "Station", "🟢")
        await add("N-STOP", "Stop", "🔴")
        await add("N-ENTRANCE", "Exit/Entrance", "🔵", "N-STATION")
      },
      (data) => {
        const get = (id) => pick(data, "stops", "stop_id", id)[0]
        const problems = []
        const want = {
          "N-STATION": ["1", "1", ""],
          "N-STOP": ["0", "2", ""],
          "N-ENTRANCE": ["2", "0", "N-STATION"],
        }
        for (const [id, [type, wheelchair, parent]] of Object.entries(want)) {
          const r = get(id)
          if (!r) problems.push(`${id} is not exported`)
          else if (
            r.location_type !== type ||
            r.wheelchair_boarding !== wheelchair ||
            r.parent_station !== parent
          )
            problems.push(
              `${id}: location_type '${r.location_type}' (want ${type}), wheelchair_boarding '${r.wheelchair_boarding}' (want ${wheelchair}), parent '${r.parent_station}'`,
            )
        }
        return problems
      },
    )

    // ---- stop times: every status StopTimesView reads
    const [edited, cut, saved] = await q(
      conn,
      `SELECT trip_id, min(row_id) AS row_id, count(*) AS n FROM stop_times
       GROUP BY trip_id HAVING count(*) > 3 ORDER BY trip_id LIMIT 3`,
    )
    const savedStops = await q(
      conn,
      `SELECT * FROM stop_times WHERE trip_id = '${esc(saved.trip_id)}' ORDER BY stop_sequence`,
    )
    const other = await one(
      `SELECT stop_id FROM stops WHERE stop_id NOT IN (${listSql(savedStops.map((s) => s.stop_id))})
       ORDER BY stop_id LIMIT 1`,
    )
    await scenario(
      "stop times: a row edited, a row deleted, and a trip saved with its first stop replaced",
      "INSERT INTO EditStopTimesTable, saveStopTimesEdits",
      async () => {
        for (const [status, trip] of [
          ["edit", edited],
          ["deleted", cut],
        ])
          await conn.query(`INSERT INTO EditStopTimesTable (row_id, trip_id, stop_sequence, stop_id,
              arrival_time, departure_time, stop_headsign, status)
            SELECT CAST(row_id AS VARCHAR), trip_id, stop_sequence, stop_id, arrival_time,
                   departure_time, 'Edited', '${status}'
            FROM stop_times WHERE row_id = ${trip.row_id}`)
        const [first, ...rest] = savedStops
        await app.saveStopTimesEdits(conn, saved.trip_id, [
          { ...first, stop_id: other.stop_id },
          ...rest,
        ])
      },
      async (data) => {
        const statuses = await q(
          conn,
          "SELECT DISTINCT status FROM EditStopTimesTable ORDER BY status",
        )
        const rows = (trip) => pick(data, "stop_times", "trip_id", trip.trip_id)
        const problems = []
        const want = (what, found, expected) => {
          if (String(found) !== String(expected))
            problems.push(`${what}: ${found}, expected ${expected}`)
        }
        want("statuses", statuses.map((s) => s.status).join(), "deleted,edit,new,new edit")
        want("rows of the trip with an edited row", rows(edited).length, edited.n)
        const headsigns = rows(edited).filter((row) => row.stop_headsign === "Edited")
        want("its edited rows", headsigns.length, 1)
        want("rows of the trip with a deleted row", rows(cut).length, cut.n - 1)
        want(
          "stops of the saved trip",
          rows(saved).map((row) => row.stop_id),
          [other, ...savedStops.slice(1)].map((s) => s.stop_id),
        )
        want("all rows", count(data, "stop_times"), importedCounts.stop_times - 1)
        return problems
      },
    )

    // ---- bug 4: deletions
    const doomed = await one(
      "SELECT trip_id FROM trips WHERE route_id = '7' ORDER BY trip_id DESC LIMIT 1",
    )
    const doomedTimes = (
      await one(`SELECT count(*) AS n FROM stop_times WHERE trip_id = '${esc(doomed.trip_id)}'`)
    ).n
    await scenario(
      "delete a trip",
      "deleteTripCascade",
      () => app.deleteTripCascade(conn, doomed.trip_id),
      (data) => {
        const problems = []
        if (pick(data, "trips", "trip_id", doomed.trip_id).length)
          problems.push("the trip is still in trips")
        const left = pick(data, "stop_times", "trip_id", doomed.trip_id).length
        if (left)
          problems.push(
            `stop_times: ${left} rows of the deleted trip are left (it had ${doomedTimes})`,
          )
        if (count(data, "stop_times") !== importedCounts.stop_times - doomedTimes)
          problems.push(
            `stop_times: ${count(data, "stop_times")} rows, expected ${importedCounts.stop_times - doomedTimes}`,
          )
        if (count(data, "trips") !== importedCounts.trips - 1)
          problems.push(`trips: ${count(data, "trips")} rows, expected ${importedCounts.trips - 1}`)
        return problems
      },
    )
    // A service that has calendar_dates, and the fewest trips among those.
    const svc = await one(`SELECT t.service_id, count(*) AS n FROM trips t
      WHERE t.service_id IN (SELECT service_id FROM calendar_dates) GROUP BY t.service_id ORDER BY n, t.service_id LIMIT 1`)
    const svcTrips = await q(
      conn,
      `SELECT trip_id, route_id FROM trips WHERE service_id = '${esc(svc.service_id)}'`,
    )
    const svcTimes = (
      await one(
        `SELECT count(*) AS n FROM stop_times WHERE trip_id IN (${listSql(svcTrips.map((t) => t.trip_id))})`,
      )
    ).n
    const svcDates = (
      await one(
        `SELECT count(*) AS n FROM calendar_dates WHERE service_id = '${esc(svc.service_id)}'`,
      )
    ).n
    await scenario(
      `delete a service (${svcTrips.length} trips, ${svcTimes} stop_times, ${svcDates} calendar_dates)`,
      "deleteServiceCascade",
      () => app.deleteServiceCascade(conn, svc.service_id, svcTrips[0].route_id),
      (data) => {
        const problems = []
        if (pick(data, "calendar", "service_id", svc.service_id).length)
          problems.push("the service is still in calendar")
        const t = pick(data, "trips", "service_id", svc.service_id).length
        if (t) problems.push(`trips: ${t} trips of the deleted service are left`)
        const ids = new Set(svcTrips.map((x) => x.trip_id))
        const st = (data.stop_times ?? []).filter((r) => ids.has(r.trip_id)).length
        if (st) problems.push(`stop_times: ${st} rows of the deleted service's trips are left`)
        const cd = pick(data, "calendar_dates", "service_id", svc.service_id).length
        if (cd) problems.push(`calendar_dates: ${cd} rows of the deleted service are left`)
        if (count(data, "stop_times") !== importedCounts.stop_times - svcTimes)
          problems.push(
            `stop_times: ${count(data, "stop_times")} rows, expected ${importedCounts.stop_times - svcTimes}`,
          )
        return problems
      },
    )
    const delRoute = await one(
      `SELECT route_id, count(*) AS n FROM trips GROUP BY route_id ORDER BY n, route_id LIMIT 1`,
    )
    const routeTrips = (
      await q(conn, `SELECT trip_id FROM trips WHERE route_id = '${esc(delRoute.route_id)}'`)
    ).map((t) => t.trip_id)
    const routeTimes = (
      await one(`SELECT count(*) AS n FROM stop_times WHERE trip_id IN (${listSql(routeTrips)})`)
    ).n
    await scenario(
      `delete a route (${routeTrips.length} trips, ${routeTimes} stop_times)`,
      "mutationDeleteRouteFn",
      async () => app.mutationDeleteRouteFn({ conn, SelectRoute: await route(delRoute.route_id) }),
      (data) => {
        const problems = []
        if (pick(data, "routes", "route_id", delRoute.route_id).length)
          problems.push("the route is still in routes")
        const t = pick(data, "trips", "route_id", delRoute.route_id).length
        if (t) problems.push(`trips: ${t} trips of the deleted route are left`)
        const ids = new Set(routeTrips)
        const st = (data.stop_times ?? []).filter((r) => ids.has(r.trip_id)).length
        if (st) problems.push(`stop_times: ${st} rows of the deleted route's trips are left`)
        if (count(data, "trips") !== importedCounts.trips - routeTrips.length)
          problems.push(
            `trips: ${count(data, "trips")} rows, expected ${importedCounts.trips - routeTrips.length}`,
          )
        return problems
      },
    )
    await scenario(
      "delete a stop that an imported and a new pathway use",
      "insertPathway + deleteStop",
      async () => {
        await app.insertPathway({
          conn,
          pathway_id: "NEW-PW",
          from_stop_id: "12TH",
          to_stop_id: "12TH_1",
          pathway_mode: 1,
          is_bidirectional: 1,
        })
        await app.deleteStop({ conn, SelectStop: await stopRow("12TH_1") })
      },
      (data) => {
        const problems = []
        if (pick(data, "stops", "stop_id", "12TH_1").length)
          problems.push("the stop is still in stops")
        const left = (data.pathways ?? []).filter(
          (r) => r.from_stop_id === "12TH_1" || r.to_stop_id === "12TH_1",
        )
        if (left.length)
          problems.push(
            `pathways: ${left.map((r) => r.pathway_id).join(", ")} still use the deleted stop`,
          )
        return problems
      },
      // Trips that stop at a deleted stop keep their stop_times: the validation reports those.
      ["stop_times.stop_id"],
    )
    const kids = (await q(conn, "SELECT stop_id FROM stops WHERE parent_station = '19TH'")).map(
      (r) => r.stop_id,
    )
    await scenario(
      `delete a station (its ${kids.length} parts and their pathways go too)`,
      "insertPathway + mutationDeleteStationFn",
      async () => {
        await app.insertPathway({
          conn,
          pathway_id: "NEW-PW2",
          from_stop_id: "19TH",
          to_stop_id: kids[0],
          pathway_mode: 1,
          is_bidirectional: 1,
        })
        await app.mutationDeleteStationFn({ conn, SelectStation: await stopRow("19TH") })
      },
      (data) => {
        const problems = []
        const gone = new Set(["19TH", ...kids])
        const still = (data.stops ?? []).filter((r) => gone.has(r.stop_id)).length
        if (still) problems.push(`stops: ${still} of the deleted station and its parts are left`)
        const left = (data.pathways ?? []).filter(
          (r) => gone.has(r.from_stop_id) || gone.has(r.to_stop_id),
        )
        if (left.length)
          problems.push(
            `pathways: ${left.map((r) => r.pathway_id).join(", ")} still use the deleted stops`,
          )
        return problems
      },
      ["stop_times.stop_id"],
    )

    // ---- deleting a station or a stop takes everything below it. BART has no part without
    // coordinates and no grandchild; the synthetic feed (evidence C/w3-feed/build_feed.py) adds two
    // stations, SYN and SYN2, each with a generic node without coordinates, a platform, and under the
    // platform two boarding areas (one without coordinates) and a generic node, with pathways.
    const synthetic = (await one("SELECT count(*) AS n FROM stops WHERE stop_id = 'SYN'")).n > 0
    if (synthetic) {
      const namingDeleted = (data, gone) => {
        const stops = (data.stops ?? []).filter(
          (r) => gone.has(r.stop_id) || gone.has(r.parent_station),
        )
        const pathways = (data.pathways ?? []).filter(
          (r) => gone.has(r.from_stop_id) || gone.has(r.to_stop_id),
        )
        return { stops, pathways }
      }
      const report = (data, gone) => {
        const { stops, pathways } = namingDeleted(data, gone)
        const problems = []
        if (stops.length)
          problems.push(
            `stops: ${stops.length} rows still name a deleted stop (${stops.map((r) => r.stop_id).join(", ")})`,
          )
        if (pathways.length)
          problems.push(
            `pathways: ${pathways.length} rows still name a deleted stop (${pathways.map((r) => r.pathway_id).join(", ")})`,
          )
        return problems
      }
      const kept = (data, prefix, stops, pathways) => {
        const problems = []
        const s = (data.stops ?? []).filter((r) => r.stop_id.startsWith(prefix)).length
        const p = (data.pathways ?? []).filter((r) => r.pathway_id.startsWith(prefix)).length
        if (s !== stops) problems.push(`${prefix}: ${s} stops kept, expected ${stops}`)
        if (p !== pathways) problems.push(`${prefix}: ${p} pathways kept, expected ${pathways}`)
        return problems
      }
      const SYN = ["SYN", "SYN_GN", "SYN_P1", "SYN_BA1", "SYN_BA2", "SYN_GN2"]
      await scenario(
        "synthetic: delete a station (generic nodes and boarding areas without coordinates, grandchildren, their pathways)",
        "mutationDeleteStationFn",
        async () => app.mutationDeleteStationFn({ conn, SelectStation: await stopRow("SYN") }),
        (data) => [
          ...report(data, new Set(SYN)),
          ...kept(data, "SYN2", 6, 5),
          ...(count(data, "stops") === importedCounts.stops - SYN.length
            ? []
            : [
                `stops: ${count(data, "stops")} rows, expected ${importedCounts.stops - SYN.length}`,
              ]),
        ],
      )
      const UNDER = ["SYN2_P1", "SYN2_BA1", "SYN2_BA2", "SYN2_GN2"]
      await scenario(
        "synthetic: delete a platform (its boarding areas and generic node below it, their pathways)",
        "deleteStop",
        async () => app.deleteStop({ conn, SelectStop: await stopRow("SYN2_P1") }),
        (data) => {
          const problems = report(data, new Set(UNDER))
          // the station, its generic node and the pathway from outside stay
          if (!pick(data, "stops", "stop_id", "SYN2").length) problems.push("SYN2 was deleted too")
          if (!pick(data, "stops", "stop_id", "SYN2_GN").length)
            problems.push("SYN2_GN was deleted too")
          problems.push(...kept(data, "SYN2-PW", 0, 1))
          return problems
        },
      )
      await scenario(
        "synthetic: delete a stop that was added in this session, with a new part below it",
        "mutationAddStationFn + deleteStop",
        async () => {
          await app.mutationAddStationFn({
            conn,
            formData: {
              stopId: "NEW_PLAT",
              name: "New platform",
              lat: "37.79",
              lon: "-122.25",
              location_type_name: "Platform",
              parent_station: "SYN2",
              wheelchair: "",
            },
          })
          await app.mutationAddStationFn({
            conn,
            formData: {
              stopId: "NEW_BA",
              name: "New boarding area",
              lat: "37.7901",
              lon: "-122.2501",
              location_type_name: "Boarding Area",
              parent_station: "NEW_PLAT",
              wheelchair: "",
            },
          })
          await app.deleteStop({ conn, SelectStop: await stopRow("NEW_PLAT") })
        },
        (data) => [...report(data, new Set(["NEW_PLAT", "NEW_BA"])), ...kept(data, "SYN2", 6, 5)],
      )
    }

    return {
      baselineErrors: baseline.errors,
      baselineProblems: [...baselineProblems],
      synthetic,
      importedCounts,
      results,
      log,
    }
  } finally {
    await db.terminate()
    worker.terminate()
  }
}

test(
  "the export after each kind of edit holds the right rows",
  { skip, timeout: 1_800_000 },
  async () => {
    const outDir = env.GTFS_EXPORT_OUT ? resolve(env.GTFS_EXPORT_OUT) : null
    if (outDir) await mkdir(outDir, { recursive: false })
    const present = new Set(await readdir(feedDir))
    const files = FEED_FILES.filter((name) => present.has(name))
    const label = `${basename(feedDir)}.zip`
    const harness = await startWasmPage({
      entry: ENTRY,
      staged,
      feedDir,
      files,
      chromiumPath: env.GTFS_CHROMIUM,
    })
    let out
    try {
      out = await harness.page.evaluate(pageRun, { files, label })
    } finally {
      await harness.close()
    }
    const result = { feedDir, staged, files, ...out, console: harness.consoleLines.slice(0, 100) }
    if (outDir) await writeFile(join(outDir, "result.json"), `${JSON.stringify(result, null, 2)}\n`)
    console.log(`baseline export errors: ${JSON.stringify(out.baselineErrors)}`)
    for (const r of out.results)
      console.log(
        JSON.stringify({
          scenario: r.name,
          ok: !r.editError && r.problems.length === 0,
          editError: r.editError,
          problems: r.problems,
        }),
      )
    assert.deepEqual(out.baselineErrors, {}, "the unedited export runs")
    for (const r of out.results) {
      assert.equal(r.editError, null, `${r.name}: the edit failed`)
      assert.deepEqual(r.problems, [], `${r.name}: the export is wrong`)
    }
    assert.equal(out.results.length, out.synthetic ? 19 : 16)
  },
)
