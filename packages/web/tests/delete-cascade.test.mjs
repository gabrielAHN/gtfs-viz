// The deletion cascades' SQL (src/lib/duckdb/DataEditing/deleteCascade.ts) with a fake connection.
// Their behaviour on real data is tested in DuckDB-WASM by gtfs-export-wasm.test.mjs.
import assert from "node:assert/strict"
import test from "node:test"
import { build } from "esbuild"

const webRoot = new URL("../", import.meta.url).pathname

const load = async (entry) => {
  const result = await build({
    entryPoints: [`${webRoot}${entry}`],
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    alias: { "@": `${webRoot}src` },
    define: {
      "import.meta.env.DEV": "false",
      "import.meta.env.VITE_GTFS_EXTENSION_REPOSITORY": "undefined",
    },
    logLevel: "error",
  })
  const code = Buffer.from(result.outputFiles[0].contents).toString("base64")
  return import(`data:text/javascript;base64,${code}#${Math.random()}`)
}

// A connection that records its statements and answers the queries by a matching substring.
const fakeConn = (answers = {}, failing = []) => {
  const log = []
  return {
    log,
    query: async (sql) => {
      log.push(sql)
      if (failing.some((word) => sql.includes(word)))
        throw new Error("Catalog Error: no such table")
      const key = Object.keys(answers).find((word) => sql.includes(word))
      const rows = key ? answers[key] : []
      return { toArray: () => rows.map((row) => ({ toJSON: () => row, ...row })) }
    },
  }
}

test("stop_times markers carry the imported row's own row_id as text, never a made-up one", async () => {
  const { stopTimesDeletedSql } = await load("src/lib/duckdb/DataEditing/deleteCascade.ts")
  const { clear, mark } = stopTimesDeletedSql(["t1", "o'brien"])
  assert.match(clear, /DELETE FROM EditStopTimesTable WHERE trip_id IN \('t1', 'o''brien'\)/)
  assert.match(mark, /SELECT CAST\(row_id AS VARCHAR\), trip_id/)
  assert.doesNotMatch(mark, /'del_'/)
  assert.match(mark, /'deleted'\s+FROM stop_times WHERE trip_id IN \('t1', 'o''brien'\)/)
})

test("calendar_dates markers are keyed by the imported row_id and escape the service id", async () => {
  const { calendarDatesDeletedSql } = await load("src/lib/duckdb/DataEditing/deleteCascade.ts")
  const { clear, mark } = calendarDatesDeletedSql("it's")
  assert.match(clear, /service_id = 'it''s'/)
  assert.match(mark, /CAST\(row_id AS VARCHAR\)/)
  assert.match(mark, /FROM calendar_dates WHERE service_id = 'it''s'/)
})

test("a missing stop_times or calendar_dates table does not fail the save", async () => {
  const { markStopTimesDeleted, markCalendarDatesDeleted } = await load(
    "src/lib/duckdb/DataEditing/deleteCascade.ts",
  )
  const conn = fakeConn({}, ["FROM stop_times", "FROM calendar_dates", "EditCalendarDatesTable"])
  await markStopTimesDeleted(conn, ["t1"])
  await markCalendarDatesDeleted(conn, "wk")
  assert.equal(conn.log.length, 4)
  await markStopTimesDeleted(conn, [])
  await markStopTimesDeleted(conn, ["", null])
  assert.equal(conn.log.length, 4, "no ids, no statements")
})

test("a route's trips are deleted with it: stop_times markers, then a deleted marker per trip", async () => {
  const { deleteRouteTripsCascade } = await load("src/lib/duckdb/DataEditing/deleteCascade.ts")
  const conn = fakeConn({ "FROM TripsView WHERE route_id": [{ trip_id: "a" }, { trip_id: "b" }] })
  await deleteRouteTripsCascade(conn, "R1")
  const sql = conn.log.join("\n")
  assert.match(sql, /WHERE route_id = 'R1'/)
  assert.match(sql, /INSERT INTO EditStopTimesTable/)
  assert.match(sql, /DELETE FROM EditTripsTable WHERE trip_id IN \('a', 'b'\)/)
  assert.match(sql, /'del_' \|\| trip_id, route_id, service_id, trip_id, 'deleted' FROM TripsView/)
  // a route with no trips writes nothing
  const none = fakeConn()
  await deleteRouteTripsCascade(none, "R2")
  assert.deepEqual(
    none.log.map((q) => /Edit/.test(q)),
    [false],
  )
})

test("the recheck seeds of a deleted route include its trips", async () => {
  const { routeDeleteSeeds } = await load("src/lib/duckdb/DataEditing/deleteCascade.ts")
  const conn = fakeConn({ "FROM TripsView WHERE route_id": [{ trip_id: "a" }, { trip_id: "b" }] })
  assert.deepEqual(await routeDeleteSeeds(conn, "R1"), { routes: ["R1"], trips: ["a", "b"] })
  // the trip query failing leaves the route as the only seed
  const failing = fakeConn({}, ["TripsView"])
  assert.deepEqual(await routeDeleteSeeds(failing, "R1"), { routes: ["R1"], trips: [] })
})

test("the recheck seeds of a deleted stop include its parts and the pathways touching them", async () => {
  const { stopDeleteSeeds, stopWithPartsSql, pathwaysOfStopsSql } = await load(
    "src/lib/duckdb/DataEditing/deleteCascade.ts",
  )
  const conn = fakeConn({
    "WITH RECURSIVE": [{ stop_id: "S" }, { stop_id: "P1" }, { stop_id: "B1" }],
    "FROM PathwaysView": [{ pathway_id: "pw1" }],
  })
  const seeds = await stopDeleteSeeds(conn, ["S"], ["PARENT"])
  assert.deepEqual(new Set(seeds.stops), new Set(["S", "P1", "B1", "PARENT"]))
  assert.deepEqual(seeds.pathways, ["pw1"])
  const parts = stopWithPartsSql(["S"])
  assert.match(
    parts,
    /JOIN parts p ON s\.parent_station = p\.stop_id/,
    "recursive: platforms' boarding areas",
  )
  assert.match(
    pathwaysOfStopsSql(["S", "P1"]),
    /from_stop_id IN \('S', 'P1'\) OR to_stop_id IN \('S', 'P1'\)/,
  )
  // the queries failing leaves the stop and its parent as the seeds
  const failing = fakeConn({}, ["StopsView"])
  assert.deepEqual(await stopDeleteSeeds(failing, ["S"], ["PARENT"]), { stops: ["S", "PARENT"] })
  assert.deepEqual(await stopDeleteSeeds(failing, [undefined], []), { stops: [] })
})

test("a deleted stop's parts get a marker keyed by the imported row_id, with or without coordinates", async () => {
  const { stopPartsDeletedSql, deleteStopPartsCascade } = await load(
    "src/lib/duckdb/DataEditing/deleteCascade.ts",
  )
  const { mark, clear } = stopPartsDeletedSql(["GN", "o'brien"])
  // The imported row is copied whole, so a part without coordinates (NULL) is marked like the rest.
  assert.match(mark, /INSERT INTO EditStopTable/)
  assert.match(
    mark,
    /SELECT CAST\(st\.row_id AS VARCHAR\), st\.stop_id, st\.stop_name, st\.stop_lat, st\.stop_lon/,
  )
  assert.match(mark, /, 'deleted'\s+FROM stops st/)
  assert.doesNotMatch(
    mark,
    /stop_lat\s+IS NOT NULL|stop_lat\s*>|stop_lat\s*<>/,
    "no coordinate filter",
  )
  // The ids come from StopsView (the part may be edited: its Edit row carries the imported row_id).
  assert.match(
    mark,
    /FROM StopsView\s+WHERE stop_id IN \('GN', 'o''brien'\) AND status IN \('', 'edit'\)/,
  )
  assert.match(
    clear,
    /DELETE FROM EditStopTable\s+WHERE stop_id IN \('GN', 'o''brien'\) AND status IN \('new', 'new edit', 'edit'\)/,
  )
  // the marker is written before the Edit rows go (it reads the row_ids from StopsView)
  const conn = fakeConn()
  await deleteStopPartsCascade(conn, ["GN", "BA", "", null])
  assert.equal(conn.log.length, 2)
  assert.match(conn.log[0], /INSERT INTO EditStopTable/)
  assert.match(conn.log[1], /DELETE FROM EditStopTable/)
  assert.match(conn.log[0], /IN \('GN', 'BA'\)/)
  const none = fakeConn()
  await deleteStopPartsCascade(none, [])
  assert.deepEqual(none.log, [], "no parts, no statements")
})

test("the parts of a stop are every stop below it, not the stop itself", async () => {
  const { partsOfStop, stopWithPartsSql } = await load(
    "src/lib/duckdb/DataEditing/deleteCascade.ts",
  )
  const conn = fakeConn({
    "WITH RECURSIVE": [
      { stop_id: "S" },
      { stop_id: "GN" },
      { stop_id: "P1" },
      { stop_id: "BA1" },
      { stop_id: "BA2" },
    ],
  })
  assert.deepEqual(await partsOfStop(conn, "S"), ["GN", "P1", "BA1", "BA2"])
  // no filter on coordinates anywhere in the set's query
  assert.doesNotMatch(stopWithPartsSql(["S"]), /stop_lat|stop_lon/)
  assert.deepEqual(await partsOfStop(fakeConn(), ""), [])
})

test("deleting a station or a stop deletes every part and the pathways of all of them", async () => {
  const { readFile } = await import("node:fs/promises")
  const source = await readFile(`${webRoot}src/lib/duckdb/DataEditing/editingFn.tsx`, "utf8")
  for (const fn of ["mutationDeleteStationFnWrites", "deleteStopWrites"]) {
    const start = source.indexOf(`const ${fn} =`)
    assert.ok(start > 0, fn)
    const body = source.slice(start, source.indexOf("\nconst ", start + 10))
    assert.match(body, /partsOfStop\(conn, /, `${fn} reads the parts below the stop`)
    assert.match(body, /deleteStopPartsCascade\(conn, partIds\)/, `${fn} marks them deleted`)
    assert.match(
      body,
      /deletePathwaysOfStopsCascade\(conn, \[\w+\.stop_id, \.\.\.partIds\]\)/,
      `${fn} deletes the pathways of all of them`,
    )
    assert.doesNotMatch(body, /missing coordinates/, `${fn} skips no part for lacking coordinates`)
  }
})
