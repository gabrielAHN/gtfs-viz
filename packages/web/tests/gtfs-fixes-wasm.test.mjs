// The fixes of validation notices (src/lib/gtfs-validation/fixes.ts, src/lib/duckdb/DataEditing/
// fixEdits.ts) in real DuckDB-WASM in headless Chromium, with the app's real modules. Skipped unless
// GTFS_VALIDATION_REPOSITORY names a staged gtfs extension repository
// (v1.4.3/wasm_eh/gtfs.duckdb_extension.wasm). Optional:
//   GTFS_FIXES_FEEDS   directories holding a feed's .txt files, separated by ":" (default: the feeds of
//                      helpers/fixes-feed.mjs)
//   GTFS_FIXES_DATE    YYYY-MM-DD, the date those feeds are validated for (default 2026-12-01)
//   GTFS_FIXES_EACH    how many notices of a code are fixed on their own (default: all)
//   GTFS_FIXES_OUT     a new directory for <feed>.json
//   GTFS_CHROMIUM      Chromium executable (default: Playwright's)
//
// For each feed: the import, the validation of its files as the import validates them, then
//   1. each notice with a fix on its own: planned and validated without saving (the Fix button, then
//      Run validation). The validator must no longer find the notice, nothing new may come up but what
//      any recheck of the feed finds (the import keeps no value it could not read), and nothing may be
//      saved.
//   2. all of them at once (Fix all), validated and then saved: the report after the save must be the
//      one the check announced, however long its recheck takes, and equal to a full validation of the
//      edited export. The export may differ from the one before in the edits' cells only, and its trips
//      keep their rows' order.
// On one feed, a stop gets another name by hand instead: a headsign that was its name has no fix until
// the whole feed is validated again. On another, a fix waits for an id that its file does not have, and
// on a third, for an id that two rows share. On the last, trips are edited whose routes have two rows.
// A staged build without gtfs_validation_fixes() (gtfs before 1.2.0) must validate as before, with no
// fixes.
import assert from "node:assert/strict"
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises"
import { basename, join, resolve } from "node:path"
import test from "node:test"
import {
  brokenQuoteFeedFiles,
  cellsFeedFiles,
  colorFeedFiles,
  FIXES_DATE,
  fixesFeedFiles,
  idsFeedFiles,
  latin1FeedFiles,
  rowsFeedFiles,
  sharedIdsFeedFiles,
  twinRowsFeedFiles,
  twinTripsFeedFiles,
} from "./helpers/fixes-feed.mjs"
import { startWasmPage } from "./helpers/wasm-page.mjs"

const env = process.env
const staged = env.GTFS_VALIDATION_REPOSITORY
const skip = staged ? false : "set GTFS_VALIDATION_REPOSITORY (staged gtfs repository)"

const ENTRY = `
import JSZip from "jszip"
import setupGTFSData, { importGTFSFromZip } from "@/lib/gtfs-ingestion"
import { buildFeed } from "@/lib/duckdb/DataExporting/subFeed"
import { memoryFeedRunner } from "@/lib/gtfs-validation/recheckRunner"
import {
  configureRecheckRunner, getLastRecheckStats, rechecksIdle, revalidateAll,
} from "@/lib/gtfs-validation/recheck"
import { getValidationStatus, setValidationStatus } from "@/lib/gtfs-validation/status"
import { FIX_KEY_COLUMNS, fixEditsOf, isFixable } from "@/lib/gtfs-validation/fixes"
import { checkFixes, planFixes, saveFixes } from "@/lib/duckdb/DataEditing/fixEdits"
import { mutationEditStationFn, revertEditRows } from "@/lib/duckdb/DataEditing/editingFn"
import { mutationEditRouteFn } from "@/lib/duckdb/DataEditing/editRoutes"
import {
  deleteTripCascade, fetchServiceTripStopTimesData, saveStopTimesEdits, saveTripEdit,
} from "@/lib/duckdb/DataFetching/fetchRouteData"
window.__app = {
  JSZip, setupGTFSData, importGTFSFromZip, buildFeed, memoryFeedRunner, configureRecheckRunner,
  rechecksIdle, revalidateAll, getValidationStatus, setValidationStatus, fixEditsOf, isFixable,
  checkFixes, planFixes, saveFixes, mutationEditStationFn, revertEditRows, mutationEditRouteFn,
  saveTripEdit, saveStopTimesEdits, fetchServiceTripStopTimesData, deleteTripCascade, FIX_KEY_COLUMNS,
  getLastRecheckStats,
}
`

// The page side: everything below runs in Chromium.
async function pageRun(feed) {
  const { files, date, label, latin1 } = feed
  const { each, forms, byHand, ids, sharedIds, twinTrips, twinRows } = feed
  const app = window.__app
  const duckdb = await import("/duckdb/duckdb-browser.mjs")
  const worker = new Worker("/duckdb/duckdb-browser-eh.worker.js")
  const db = new duckdb.AsyncDuckDB(new duckdb.VoidLogger(), worker)
  const rows = async (sql) =>
    (await conn.query(sql))
      .toArray()
      .map((r) =>
        JSON.parse(JSON.stringify(r.toJSON(), (_, v) => (typeof v === "bigint" ? Number(v) : v))),
      )
  let conn
  try {
    await db.instantiate(`${location.origin}/duckdb/duckdb-eh.wasm`)
    await db.open({ allowUnsignedExtensions: true })
    conn = await db.connect()
    // As the app's database is set up (context/duckdbConfig.tsx).
    await conn.query("SET threads = 1")
    await conn.query("SET memory_limit = '3000MB'")
    await conn.query("SET preserve_insertion_order = false")
    const zip = new app.JSZip()
    const encoder = new TextEncoder()
    const bytesOf = (text) =>
      latin1 ? Uint8Array.from(text, (char) => char.charCodeAt(0)) : encoder.encode(text)
    for (const [name, text] of Object.entries(files)) zip.file(name, bytesOf(text))
    const blob = await zip.generateAsync({ type: "blob", compression: "STORE" })
    await app.importGTFSFromZip(conn, new File([blob], label, { type: "application/zip" }), db, {})
    await app.setupGTFSData(conn)

    const runner = app.memoryFeedRunner()
    app.configureRecheckRunner(runner)
    const validate = async (feed) => {
      const outcome = await runner(label, feed, date, { resolveRowKeys: true })
      if (outcome.status !== "complete")
        throw new Error(`${outcome.status}: ${outcome.message} ${outcome.detail ?? ""}`)
      return outcome
    }
    const imported = Object.entries(files).map(([name, text]) => ({
      name,
      bytes: bytesOf(text),
      rows: 0,
    }))
    const outcome = await validate(imported)
    app.setValidationStatus({ version: 1, label, outcome })
    const start = app.getValidationStatus()
    const notices = start.outcome.notices
    const fixable = notices.filter((notice) => app.isFixable(notice, []))
    const plain = (row) => ({ code: row.code, severity: row.severity, notice: row.notice })
    const result = {
      supported:
        (
          await rows(
            "SELECT 1 AS found FROM duckdb_functions() WHERE function_name = 'gtfs_validation_fixes' LIMIT 1",
          )
        ).length > 0,
      notices: notices.map(plain),
      fixable: fixable.map(plain),
      alone: [],
    }
    if (!result.supported) return result
    if (byHand) {
      result.byHand = await byHand_()
      return result
    }
    if (ids) {
      result.ids = await ids_()
      return result
    }
    if (sharedIds) {
      result.sharedIds = await sharedIds_()
      return result
    }
    if (twinTrips) {
      result.twinTrips = await twinTrips_()
      return result
    }
    if (twinRows) {
      result.twinRows = await twinRows_()
      return result
    }

    const EDIT_TABLES = [
      "EditStopTable",
      "EditPathwayTable",
      "EditRouteTable",
      "EditTripsTable",
      "EditStopTimesTable",
      "EditCalendarTable",
      "EditCalendarDatesTable",
    ]
    const editRows = async () => {
      const counts = {}
      for (const table of EDIT_TABLES)
        counts[table] = (await rows(`SELECT count(*) AS n FROM ${table}`))[0].n
      return counts
    }
    const decoder = new TextDecoder()
    const exported = async () =>
      Object.fromEntries(
        (await app.buildFeed(conn, null)).map((file) => [file.name, decoder.decode(file.bytes)]),
      )
    const before = await exported()
    result.imported = (await validate(await app.buildFeed(conn, null))).notices.map(plain)

    // 1. each on its own
    const done = new Map()
    for (const notice of fixable) {
      const n = done.get(notice.code) ?? 0
      if (each !== null && n >= each) continue
      done.set(notice.code, n + 1)
      const entry = { ...plain(notice), fix: notice.fix, edits: app.fixEditsOf(notice) }
      const t0 = performance.now()
      try {
        const plan = await app.planFixes(conn, [notice])
        entry.planned = plan.notices.length
        entry.skipped = plan.skipped.map(({ reason }) => reason)
        entry.planMs = performance.now() - t0
        if (plan.notices.length) {
          entry.check = await app.checkFixes(db, plan)
          entry.checkMs = performance.now() - t0 - entry.planMs
        }
      } catch (error) {
        entry.error = String(error?.stack || error)
      }
      entry.sameReport = app.getValidationStatus() === start
      result.alone.push(entry)
    }
    result.savedByChecks = await editRows()
    const unchanged = await exported()
    result.exportChangedByChecks = Object.keys(before).filter((k) => before[k] !== unchanged[k])

    // 2. all at once
    const plan = await app.planFixes(conn, notices)
    result.all = {
      edits: plan.edits,
      planned: plan.notices.map(plain),
      skipped: plan.skipped.map(({ notice, reason }) => ({ ...plain(notice), reason })),
    }
    if (!plan.edits.length) return result
    let t0 = performance.now()
    result.all.check = await app.checkFixes(db, plan)
    result.all.checkMs = performance.now() - t0
    // On the feed the forms are tried on, the recheck takes longer than the 15 s an edit form waits.
    if (forms) {
      app.configureRecheckRunner(async (...args) => {
        await new Promise((resolve) => setTimeout(resolve, 16_000))
        return runner(...args)
      })
    }
    t0 = performance.now()
    const { rechecked } = await app.saveFixes(db, conn, plan)
    result.all.saveMs = performance.now() - t0
    result.all.saved = await rechecked
    result.all.recheckMs = performance.now() - t0 - result.all.saveMs
    app.configureRecheckRunner(runner)
    await app.rechecksIdle()
    const after = app.getValidationStatus()
    result.all.outdated = after.outdated ?? null
    result.all.stored = after.outcome.notices.map(plain)
    result.all.editRows = await editRows()
    const edited = await exported()
    result.all.exportChanged = Object.keys(edited).filter((k) => before[k] !== edited[k])
    result.all.cells = changedCells(before, edited)
    result.all.values = cellValues(edited, plan.edits)
    result.all.moved = movedTrips(before["stop_times.txt"], edited["stop_times.txt"])
    result.all.full = (await validate(await app.buildFeed(conn, null))).notices.map(plain)
    // Planned again: what the save made fixable.
    const again = await app.planFixes(conn, after.outcome.notices)
    result.all.again = {
      codes: [...new Set(again.notices.map((notice) => notice.code))],
      skipped: again.skipped.length,
    }

    // 3. a fix stays an edit like any other
    if (forms) result.forms = await forms_(app, conn, db, { rows, exported, before, edited, plan })
    return result
  } finally {
    await conn?.close()
    await db.terminate()
  }

  function parseCsv(text) {
    const lines = [[]]
    let value = ""
    let quoted = false
    for (let i = 0; i < text.length; i++) {
      const c = text[i]
      if (quoted) {
        if (c !== '"') value += c
        else if (text[i + 1] === '"') value += text[i++]
        else quoted = false
      } else if (c === '"') quoted = true
      else if (c === "," || c === "\n") {
        lines.at(-1).push(value)
        value = ""
        if (c === "\n") lines.push([])
      } else if (c !== "\r") value += c
    }
    if (value || lines.at(-1).length) lines.at(-1).push(value)
    else lines.pop()
    return lines
  }

  // A file's rows by their key: S2, and "S2 #2" for the second row with it.
  function rowsByKey(filename, header, lines) {
    const at = app.FIX_KEY_COLUMNS[filename].map((column) => header.indexOf(column))
    const rows = new Map()
    for (const line of lines) {
      const id = at.map((i) => line[i]).join(" ")
      let key = id
      for (let n = 2; rows.has(key); n++) key = `${id} #${n}`
      rows.set(key, line)
    }
    return rows
  }

  // The cells that differ between two exports, by the row's key: { filename, key, field, value }, without
  // field and value for a row that is gone.
  function changedCells(was, now) {
    const changed = []
    for (const [filename, text] of Object.entries(was)) {
      if (text === now[filename]) continue
      const keyColumns = app.FIX_KEY_COLUMNS[filename]
      const [header, ...lines] = parseCsv(text)
      const [newHeader, ...newLines] = parseCsv(now[filename])
      if (!keyColumns || header.join() !== newHeader.join())
        throw new Error(`${filename}: ${keyColumns ? "other columns" : "not a file of the fixes"}`)
      const left = rowsByKey(filename, newHeader, newLines)
      for (const [key, line] of rowsByKey(filename, header, lines)) {
        const edited = left.get(key)
        left.delete(key)
        if (!edited) changed.push({ filename, key })
        else
          header.forEach((field, i) => {
            if (line[i] !== edited[i]) changed.push({ filename, key, field, value: edited[i] })
          })
      }
      for (const key of left.keys()) changed.push({ filename, key, field: "added" })
    }
    return changed
  }

  // What an export has where the edits are, in the form of changedCells.
  function cellValues(exported, edits) {
    const files = new Map()
    return edits.map(({ filename, key, field }) => {
      if (!files.has(filename)) {
        const [header, ...lines] = parseCsv(exported[filename])
        files.set(filename, { header, lines: rowsByKey(filename, header, lines) })
      }
      const { header, lines } = files.get(filename)
      const id = Object.values(key).join(" ")
      const line = lines.get(id)
      return line
        ? { filename, key: id, field, value: line[header.indexOf(field)] }
        : { filename, key: id }
    })
  }

  // The trips whose rows come in another order than before, or in more pieces.
  function movedTrips(was, now) {
    const trips = (text) => {
      const [header, ...lines] = parseCsv(text)
      const [trip, sequence] = ["trip_id", "stop_sequence"].map((name) => header.indexOf(name))
      const found = new Map()
      lines.forEach((line, i) => {
        const pieces = lines[i - 1]?.[trip] === line[trip] ? "" : "| "
        found.set(line[trip], `${found.get(line[trip]) ?? ""}${pieces}${line[sequence]} `)
      })
      return found
    }
    const before = trips(was)
    return [...trips(now)].filter(([trip, rows]) => before.get(trip) !== rows)
  }

  // As the stop form saves.
  async function renameStop(id, name) {
    const stop = (await rows(`SELECT * FROM StopsView WHERE stop_id = '${id}'`))[0]
    await app.mutationEditStationFn({
      conn,
      formData: {
        stopId: id,
        name,
        wheelchair: stop.wheelchair_status,
        lat: stop.stop_lat,
        lon: stop.stop_lon,
        location_type_name: stop.location_type_name,
        parent_station: stop.parent_station,
        level_id: stop.level_id,
      },
      SelectStation: stop,
    })
  }

  // T1's headsign is the name of its last stop, S4, which gets another name.
  async function byHand_() {
    const headsign = () => {
      const { outcome, outdated = null, fixesDropped = false } = app.getValidationStatus()
      const notice = outcome.notices.find(
        ({ code, rowKey }) => code === "missing_recommended_field" && rowKey?.trip_id === "T1",
      )
      return { fix: app.fixEditsOf(notice)?.[0].newValue ?? null, fixesDropped, outdated }
    }
    const out = { imported: headsign() }
    await renameStop("S4", "New Orchard")
    await app.rechecksIdle()
    out.edited = headsign()
    await app.revalidateAll(conn)
    out.validatedAgain = headsign()
    return out
  }

  // T1's headsign waits until T3's route is known, which a fix does; the times of T9 wait for the stop
  // time of t9, whose trip the app cannot change. Then T9's last stop gets another name.
  async function ids_() {
    const report = () => {
      const { outcome, outdated = null, fixesDropped = false } = app.getValidationStatus()
      const fixOf = (code, trip) => {
        const notice = outcome.notices.find(
          (row) =>
            row.code === code &&
            (row.rowKey?.trip_id === trip || JSON.parse(row.notice).tripId === trip),
        )
        return notice ? (app.fixEditsOf(notice)?.[0].newValue ?? null) : "no notice"
      }
      return {
        route: fixOf("foreign_key_violation", "T3"),
        headsign: fixOf("missing_recommended_field", "T1"),
        time: fixOf("stop_time_with_arrival_before_previous_departure_time", "T9"),
        fixesDropped,
        outdated,
      }
    }
    const out = { imported: report() }
    const plan = await app.planFixes(conn, app.getValidationStatus().outcome.notices)
    out.edits = plan.edits.map(({ filename, field, newValue }) => [filename, field, newValue])
    await (
      await app.saveFixes(db, conn, plan)
    ).rechecked
    await app.rechecksIdle()
    out.saved = report()
    await app.revalidateAll(conn)
    out.validatedAgain = report()
    await renameStop("S4", "New Orchard")
    await app.rechecksIdle()
    out.edited = report()
    return out
  }

  // t8 goes past midnight. T8 is deleted, then only its stop times are reverted (Skipped stops on Edits &
  // Export): they can be stop times of t8, which no edit is about.
  async function twinTrips_() {
    const report = () => {
      const { outcome, outdated = null, fixesDropped = false } = app.getValidationStatus()
      const notice = outcome.notices.find(
        ({ code }) => code === "stop_time_with_arrival_before_previous_departure_time",
      )
      return { fix: app.fixEditsOf(notice)?.[0].newValue ?? null, fixesDropped, outdated }
    }
    const out = { imported: report() }
    await app.deleteTripCascade(conn, "T8")
    await app.rechecksIdle()
    await app.revalidateAll(conn)
    out.deleted = report()
    await app.revertEditRows(conn, [{ table: "EditStopTimesTable", field: "trip_id", value: "T8" }])
    await app.rechecksIdle()
    out.reverted = report()
    await app.revalidateAll(conn)
    out.validatedAgain = report()
    return out
  }

  // Three trips get another headsign. That rechecks their routes, R1, R4 and R5, which two rows have.
  async function twinRows_() {
    const buttons = () =>
      app
        .getValidationStatus()
        .outcome.notices.filter((notice) => app.isFixable(notice, []))
        .map(({ code, notice }) => `${code} ${JSON.parse(notice).csvRowNumber}`)
        .sort()
    const out = { imported: buttons() }
    for (const id of ["T1", "T4", "T5"]) {
      const [trip] = await rows(`SELECT * FROM trips WHERE trip_id = '${id}'`)
      await app.saveTripEdit(conn, { ...trip, trip_headsign: "Harbor Road" }, false)
    }
    await app.rechecksIdle()
    const { error, fallback } = app.getLastRecheckStats()
    return { ...out, edited: buttons(), error, wholeFeed: fallback }
  }

  // T1's headsign waits until T2 has one stop time for each stop_sequence. The trip page numbers the
  // stop times it saves, which it does when one of them has another stop or time.
  async function sharedIds_() {
    const report = () => {
      const { outcome, fixesDropped = false } = app.getValidationStatus()
      const headsign = outcome.notices.find(
        (row) => row.code === "missing_recommended_field" && row.rowKey?.trip_id === "T1",
      )
      return {
        shared: outcome.notices.some((row) => row.code === "duplicate_key"),
        fix: app.fixEditsOf(headsign)?.[0].newValue ?? null,
        fixesDropped,
      }
    }
    const out = { imported: report() }
    const stops = await app.fetchServiceTripStopTimesData(conn, "T2")
    await app.saveStopTimesEdits(
      conn,
      "T2",
      stops.map((stop, i) => ({
        ...stop,
        stop_sequence: i + 1,
        departure_time: stop.stop_id === "S1" ? "09:01:00" : stop.departure_time,
      })),
    )
    await app.rechecksIdle()
    out.edited = report()
    await app.revalidateAll(conn)
    out.validatedAgain = report()
    return out
  }

  // The forms save a whole row; the fixed columns they do not show stay. Revert drops a fix; its notice
  // comes back, a name's without a fix until the whole feed is validated. A value edited after the
  // validation is not overwritten.
  async function forms_(app, conn, db, { rows, exported, before, edited, plan }) {
    // The row whose first column is `id`, by column.
    const cells = (text, id) => {
      const [header, ...lines] = text.split(/\r?\n/).map((line) => line.split(","))
      const row = lines.find((values) => values[0] === id)
      return row ? Object.fromEntries(header.map((name, i) => [name, row[i]])) : null
    }
    const out = { fixed: cells(edited["stops.txt"], "S1"), was: cells(before["stops.txt"], "S1") }
    await renameStop("S1", "Main Street North")
    out.stopForm = cells((await exported())["stops.txt"], "S1")
    const route = (await rows("SELECT * FROM RoutesView WHERE route_id = 'R1'"))[0]
    await app.mutationEditRouteFn({
      conn,
      formData: { routeId: route.route_id, routeName: "Main Street Local" },
      SelectRoute: route,
    })
    out.routeForm = cells((await exported())["routes.txt"], "R1")
    await app.rechecksIdle()
    // Its name was changed by the form after the plan was made.
    const stale = await app.planFixes(
      conn,
      plan.notices.filter((notice) => notice.fix.edits.some((edit) => edit.field === "stop_name")),
    )
    out.stale = stale.skipped.map(({ reason }) => reason)
    await app.revertEditRows(conn, [{ table: "EditStopTable", field: "stop_id", value: "S1" }])
    await app.rechecksIdle()
    out.reverted = cells((await exported())["stops.txt"], "S1")
    // The notices about S1, whether each has a fix, and whether the report says that fixes are missing.
    const about = () => {
      const { outcome, fixesDropped = false } = app.getValidationStatus()
      const notices = outcome.notices.filter(
        (notice) => notice.rowKey?.stop_id === "S1" || JSON.parse(notice.notice).stopId === "S1",
      )
      return {
        fixable: Object.fromEntries(notices.map((n) => [n.code, app.isFixable(n, [])]).sort()),
        fixesDropped,
      }
    }
    out.backInReport = about()
    await app.revalidateAll(conn)
    out.validatedAgain = about()
    return out
  }
}

const feeds = async () => {
  if (!env.GTFS_FIXES_FEEDS)
    return [
      { name: "fixes", files: fixesFeedFiles(), date: FIXES_DATE, forms: true },
      { name: "an edit by hand", files: fixesFeedFiles(), date: FIXES_DATE, byHand: true },
      { name: "ids", files: idsFeedFiles(), date: FIXES_DATE, ids: true },
      { name: "shared ids", files: sharedIdsFeedFiles(), date: FIXES_DATE, sharedIds: true },
      { name: "twin trips", files: twinTripsFeedFiles(), date: FIXES_DATE, twinTrips: true },
      // Its name in capitals gets a fix once the save has made every row readable.
      {
        name: "cells",
        files: cellsFeedFiles(),
        date: FIXES_DATE,
        later: ["mixed_case_recommended_field"],
      },
      { name: "color", files: colorFeedFiles(), date: FIXES_DATE },
      { name: "rows", files: rowsFeedFiles(), date: FIXES_DATE, each: 1 },
      // By code and line. The same problems in lines 2, 3, 6, 8, 10, 11 and 12 of routes.txt and lines 3
      // and 7 of stops.txt have none.
      {
        name: "twin rows",
        files: twinRowsFeedFiles(),
        date: FIXES_DATE,
        buttons: [
          "invalid_color 4",
          "invalid_time 2",
          "same_name_and_description_for_route 5",
          "same_name_and_description_for_stop 6",
        ],
      },
      // Not lines 21006 and 21008. The import reads R4's description as two spaces and a quote: a problem that
      // the export has and the file does not, with or without an edit. After the save it has a fix as well.
      {
        name: "broken quote",
        files: brokenQuoteFeedFiles(),
        date: FIXES_DATE,
        buttons: ["same_name_and_description_for_route 2"],
        added: [{ code: "leading_or_trailing_whitespaces", severity: "WARNING", count: 1 }],
        later: ["leading_or_trailing_whitespaces"],
      },
      // Not lines 3, 4 and 7.
      {
        name: "latin1",
        files: latin1FeedFiles(),
        date: FIXES_DATE,
        latin1: true,
        buttons: ["same_name_and_description_for_route 2"],
      },
      // Every time can be read, or the edits would have the whole feed validated.
      {
        name: "twin rows, an edit by hand",
        files: twinRowsFeedFiles("08:00:00"),
        date: FIXES_DATE,
        twinRows: true,
      },
    ]
  const list = []
  for (const dir of env.GTFS_FIXES_FEEDS.split(":")) {
    const files = {}
    for (const name of (await readdir(dir)).filter((n) => n.endsWith(".txt")).sort())
      files[name] = await readFile(join(dir, name), "utf8")
    list.push({ name: basename(dir), files, date: env.GTFS_FIXES_DATE || FIXES_DATE })
  }
  return list
}

const count = (list) => {
  const counts = new Map()
  for (const { code, notice } of list) {
    const id = `${code} ${notice}`
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}
// A cell as text, a number without its zeros (the export writes 40.75 for 40.7500).
const cellText = ({ filename, key, field, value }) =>
  [filename, key, field, value && !Number.isNaN(Number(value)) ? Number(value) : value].join(" | ")
const missingFrom = (some, others) => {
  const left = count(others)
  return some
    .map(({ code, notice }) => `${code} ${notice}`)
    .filter((id) => {
      const n = left.get(id) ?? 0
      if (n) left.set(id, n - 1)
      return !n
    })
}
// The errors and warnings among `added` that the codes `known` do not explain.
const serious = (added, known = new Set()) =>
  added.filter(({ code, severity }) => severity !== "INFO" && !known.has(code))

test("every fix the app offers clears its notice", { skip, timeout: 3_600_000 }, async (t) => {
  const outDir = env.GTFS_FIXES_OUT ? resolve(env.GTFS_FIXES_OUT) : null
  if (outDir) await mkdir(outDir, { recursive: false })
  for (const feed of await feeds()) {
    await t.test(feed.name, async (t) => {
      const { page, consoleLines, close } = await startWasmPage({
        entry: ENTRY,
        staged,
        feedDir: ".",
        files: [],
        chromiumPath: env.GTFS_CHROMIUM,
      })
      let result
      try {
        result = await page.evaluate(pageRun, {
          files: feed.files,
          date: feed.date,
          label: `${feed.name}.zip`,
          latin1: feed.latin1 === true,
          each: env.GTFS_FIXES_EACH ? Number(env.GTFS_FIXES_EACH) : (feed.each ?? null),
          forms: feed.forms === true,
          byHand: feed.byHand === true,
          ids: feed.ids === true,
          sharedIds: feed.sharedIds === true,
          twinTrips: feed.twinTrips === true,
          twinRows: feed.twinRows === true,
        })
      } finally {
        await close()
      }
      if (outDir) {
        const text = JSON.stringify({ ...result, consoleLines }, null, 1)
        await writeFile(join(outDir, `${feed.name}.json`), text)
      }
      if (!result.supported) {
        assert.deepEqual(result.fixable, [], "no fixes without gtfs_validation_fixes()")
        assert.ok(result.notices.length > 0, "the feed is validated all the same")
        t.diagnostic("the staged gtfs build has no gtfs_validation_fixes(): no fixes, as expected")
        return
      }
      if (result.sharedIds) {
        assert.deepEqual(result.sharedIds, {
          imported: { shared: true, fix: null, fixesDropped: false },
          edited: { shared: false, fix: null, fixesDropped: true },
          validatedAgain: { shared: false, fix: "Third Stop", fixesDropped: false },
        })
        return
      }
      if (!env.GTFS_FIXES_FEEDS) assert.ok(result.fixable.length > 0, "the feed has fixes")
      if (result.byHand) {
        assert.deepEqual(result.byHand, {
          imported: { fix: "Old Orchard", fixesDropped: false, outdated: null },
          edited: { fix: null, fixesDropped: true, outdated: null },
          validatedAgain: { fix: "New Orchard", fixesDropped: false, outdated: null },
        })
        return
      }
      if (result.twinTrips) {
        const now = (fix, fixesDropped) => ({ fix, fixesDropped, outdated: null })
        assert.deepEqual(result.twinTrips, {
          imported: now("24:20:00", false),
          deleted: now("24:20:00", false),
          reverted: now(null, true),
          validatedAgain: now(null, false),
        })
        return
      }
      if (result.twinRows) {
        const buttons = [
          "invalid_color 4",
          "same_name_and_description_for_route 5",
          "same_name_and_description_for_stop 6",
        ]
        assert.deepEqual(result.twinRows, {
          imported: buttons,
          edited: buttons,
          error: null,
          wholeFeed: false,
        })
        return
      }
      if (result.ids) {
        const now = (route, headsign, fixesDropped) => {
          return { route, headsign, time: null, fixesDropped, outdated: null }
        }
        assert.deepEqual(result.ids, {
          imported: now("R1", null, false),
          edits: [["trips.txt", "route_id", "R1"]],
          saved: now("no notice", null, true),
          validatedAgain: now("no notice", "Third Stop", false),
          edited: now("no notice", null, true),
        })
        return
      }
      const unread = new Set(
        missingFrom(result.imported, result.notices).map((id) => id.slice(0, id.indexOf(" "))),
      )
      for (const entry of result.alone) {
        const what = `${entry.code} ${entry.notice}`
        assert.equal(entry.error, undefined, what)
        assert.deepEqual(entry.skipped, [], what)
        assert.equal(entry.check.fixed, 1, `${what} is still found`)
        assert.deepEqual(serious(entry.check.added, unread), [], `${what} adds notices`)
        assert.ok(entry.sameReport, `${what}: the check changed the stored report`)
      }
      assert.deepEqual(
        Object.values(result.savedByChecks).filter((n) => n !== 0),
        [],
        "a check saves nothing",
      )
      assert.deepEqual(result.exportChangedByChecks, [])

      if (feed.buttons) {
        const rows = result.fixable.map(
          ({ code, notice }) => `${code} ${JSON.parse(notice).csvRowNumber}`,
        )
        assert.deepEqual(rows.sort(), feed.buttons, "the rows with a fix")
      }

      const { all } = result
      if (result.fixable.length === 0) return
      assert.ok(all.edits.length > 0, "Fix all has edits")
      assert.deepEqual(all.skipped, [])
      assert.equal(all.planned.length, result.fixable.length)
      assert.equal(all.check.left, 0, "Fix all leaves notices")
      assert.deepEqual(serious(all.check.added), feed.added ?? [], "Fix all adds notices")
      assert.equal(all.outdated, null)
      assert.deepEqual(all.saved, all.check, "the save does what the check announced")
      assert.deepEqual(missingFrom(all.planned, all.stored).length, all.planned.length)
      if (!env.GTFS_FIXES_FEEDS)
        assert.deepEqual(
          all.again,
          { codes: feed.later ?? [], skipped: 0 },
          "fixable after the save",
        )
      const planned = all.edits.map(({ filename, key, field, newValue }) =>
        cellText({
          filename,
          key: Object.values(key).join(" "),
          ...(field === null ? {} : { field, value: newValue ?? "" }),
        }),
      )
      assert.deepEqual(all.values.map(cellText), planned, "the export has the edits")
      assert.deepEqual(
        all.cells.map(cellText).filter((cell) => !planned.includes(cell)),
        [],
        "nothing else changed in the export",
      )
      assert.deepEqual(all.moved, [], "the trips' rows stay in their order")
      t.diagnostic(
        `${result.notices.length} notices, ${result.fixable.length} with a fix, ${all.edits.length} edits, ${all.stored.length} notices left; ${all.exportChanged.join(", ")}`,
      )
      // The stored report starts from the imported files, a full validation reads the export, which
      // writes the values the import could not read as empty: only the fixed notices are compared.
      assert.equal(missingFrom(all.planned, all.full).length, all.planned.length)

      if (!result.forms) return
      const { forms } = result
      const { was, fixed, stopForm, routeForm } = forms
      assert.deepEqual([was.stop_name, was.stop_desc], ["MAIN STREET", "Main Street"])
      assert.deepEqual(fixed, { ...was, stop_name: "Main Street", stop_desc: "" })
      const named = { ...fixed, stop_name: "Main Street North" }
      assert.deepEqual(stopForm, named, "the form keeps the fixed stop_desc")
      assert.equal(routeForm.route_text_color, "000000")
      assert.deepEqual(
        forms.stale,
        ["The value was edited after the feed was validated."],
        "a value edited since is not overwritten",
      )
      assert.deepEqual(forms.reverted, was, "Revert brings the imported row back")
      const back = (nameFix) => ({
        mixed_case_recommended_field: nameFix,
        same_name_and_description_for_stop: true,
      })
      assert.deepEqual(forms.backInReport, { fixable: back(false), fixesDropped: true })
      assert.deepEqual(forms.validatedAgain, { fixable: back(true), fixesDropped: false })
    })
  }
})
