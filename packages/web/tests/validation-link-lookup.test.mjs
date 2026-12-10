// What the Validation page's links read from the app's data when tables were left out of the import
// (src/lib/duckdb/DataFetching/fetchValidationLinks.ts): a table that is not there has no entities,
// so its links go; the others stay, and nothing throws or resets the app.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
const result = await build({
  entryPoints: [`${src}/lib/duckdb/DataFetching/fetchValidationLinks.ts`],
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
  define: { "import.meta.env.DEV": "false" },
})
const f = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
)

// A connection answering from `tables` (view or table name -> rows); a statement that reads a name
// that is not there fails as DuckDB does.
const connection = (tables) => {
  const log = []
  return {
    log,
    conn: {
      query: async (sql) => {
        log.push(sql)
        if (sql.includes("information_schema")) {
          return {
            toArray: () =>
              Object.keys(tables).map((name) => ({
                toJSON: () => ({ table_name: name }),
                table_name: name,
              })),
          }
        }
        const read = [...sql.matchAll(/FROM (\w+)/g)].map((m) => m[1])
        const missing = read.find((name) => !(name in tables) && !/^[abc]$/.test(name))
        if (missing) throw new Error(`Catalog Error: Table with name ${missing} does not exist!`)
        const rows = tables[read[0]]?.(sql) ?? []
        return { toArray: () => rows.map((row) => ({ toJSON: () => row })) }
      },
    },
  }
}

const ids = {
  stops: ["ST1"],
  pathways: ["PW1"],
  routes: ["R1"],
  trips: ["T1"],
  services: ["SV1"],
  shapes: ["SH1"],
}

test("tables that were not imported have no entities and do not fail the lookup", async () => {
  const { conn } = connection({
    StopsView: () => [{ stop_id: "ST1", location_type_name: "Station", parent_station: null }],
    RoutesView: () => [{ route_id: "R1" }],
  })
  const lookup = await f.fetchValidationLinks(conn, ids)
  assert.deepEqual([...lookup.stops.keys()], ["ST1"])
  assert.deepEqual([...lookup.routes], ["R1"])
  assert.equal(lookup.pathways.size, 0)
  assert.equal(lookup.pathwaysImported, false)
  assert.equal(lookup.trips.size, 0)
  assert.equal(lookup.serviceRoutes.size, 0)
  assert.equal(lookup.shapeTrips.size, 0)
})

test("a table that is there is read as before", async () => {
  const { conn } = connection({
    StopsView: () => [{ stop_id: "ST1", location_type_name: "Station", parent_station: null }],
    RoutesView: () => [{ route_id: "R1" }],
    PathwaysView: () => [{ pathway_id: "PW1", from_stop_id: "ST1", to_stop_id: null }],
    TripsView: (sql) =>
      sql.includes("GROUP BY service_id")
        ? [{ k: "SV1", v: "R1" }]
        : sql.includes("GROUP BY shape_id")
          ? [{ k: "SH1", v: "T1" }]
          : [{ trip_id: "T1" }],
  })
  const lookup = await f.fetchValidationLinks(conn, ids)
  assert.deepEqual([...lookup.pathways.keys()], ["PW1"])
  assert.equal(lookup.pathwaysImported, true)
  assert.deepEqual([...lookup.trips], ["T1"])
  assert.deepEqual([...lookup.serviceRoutes], [["SV1", "R1"]])
  assert.deepEqual([...lookup.shapeTrips], [["SH1", "T1"]])
})

test("the empty tables of left-out files (they exist, with no rows) give no links", async () => {
  // PRAGMA gtfs_import creates the empty tables of a file that is absent: a view that answers with
  // no rows is not data, so no pathway, trip, service or shape link and no "pathways imported".
  const { conn } = connection({
    StopsView: () => [{ stop_id: "ST1", location_type_name: "Station", parent_station: null }],
    RoutesView: () => [],
    PathwaysView: () => [],
    TripsView: () => [],
  })
  const lookup = await f.fetchValidationLinks(conn, ids)
  assert.deepEqual([...lookup.stops.keys()], ["ST1"])
  assert.equal(lookup.pathwaysImported, false)
  for (const key of ["pathways", "routes", "trips", "serviceRoutes", "shapeTrips"]) {
    assert.equal(lookup[key].size, 0, key)
  }
})

test("stop times are imported when StopTimesView has rows; a missing or empty table is not", async () => {
  const withRows = connection({
    StopsView: () => [],
    TripsView: () => [{ trip_id: "T1" }],
    StopTimesView: () => [{ trip_id: "T1" }],
  })
  assert.equal((await f.fetchValidationLinks(withRows.conn, ids)).stopTimesImported, true)
  const empty = connection({
    StopsView: () => [],
    TripsView: () => [{ trip_id: "T1" }],
    StopTimesView: () => [],
  })
  assert.equal((await f.fetchValidationLinks(empty.conn, ids)).stopTimesImported, false)
  const missing = connection({ StopsView: () => [], TripsView: () => [{ trip_id: "T1" }] })
  assert.equal((await f.fetchValidationLinks(missing.conn, ids)).stopTimesImported, false)
})
