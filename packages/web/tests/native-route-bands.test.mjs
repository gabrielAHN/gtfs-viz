import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { readFileSync } from "node:fs"
import { createRequire } from "node:module"
import test from "node:test"
import ts from "typescript"
import vm from "node:vm"

const require = createRequire(import.meta.url)
const read = (rel) => readFileSync(new URL(rel, import.meta.url), "utf8")

const transpile = (rel, imports) => {
  const exports = {}
  const out = ts.transpileModule(read(rel), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  vm.runInThisContext(`(function (exports, require) { ${out} })`)(
    exports,
    (id) => imports[id] ?? require(id),
  )
  return exports
}

const result = (rows = []) => ({
  toArray: () => rows.map((row) => ({ ...row, toJSON: () => row })),
})

const nativeDuckDb = transpile("../src/lib/cli/nativeDuckDb.ts", {
  "./launchProfile": {
    buildCliApiUrl: () => "http://cli/sql",
    getStoredCliLaunchProfile: () => null,
    readCliLaunchProfileFromUrl: () => null,
  },
})

const warnings = []
const executeQuery = async (conn, sql) => {
  const rows = await conn.query(sql)
  return rows.toArray().map((row) => row.toJSON())
}
const routeData = transpile("../src/lib/duckdb/DataFetching/fetchRouteData.tsx", {
  "@/lib/cli/nativeDuckDb": nativeDuckDb,
  "@/lib/duckdb/QueryHelper": {
    executeQuery,
    escapeSql: (value) => value.replaceAll("'", "''"),
  },
  "@gtfs-viz/duckdb-client": {
    ROUTE_SHAPE_MACRO_VERSION: "v2-test-version",
  },
  "@/lib/duckdb/DataEditing/insertData": {},
  "@/lib/duckdb/DataEditing/deleteCascade": {},
  "@/lib/duckdb/DataEditing/editsState": { notifyEditsChanged() {} },
  "@/lib/logger": { logger: { log() {}, error() {}, warn: (...args) => warnings.push(args) } },
  "@/lib/tripUtils": { markPersistedStopTimeEdits() {} },
  "./pathways/hybridPathfinding": { getPathfindingFunctions() {} },
})

const spatialSql = /prepare_route_shape_lanes|finish_route_shape_bands/
const processPerQueryConnection = (respond = () => result()) => {
  const calls = []
  return {
    __gtfsVizCliNative: true,
    calls,
    async query(sql) {
      calls.push(sql)
      if (sql === "PRAGMA gtfs_route_cache_version") return result([{ version: "v2-test-version" }])
      if (spatialSql.test(sql) && !/LOAD spatial/i.test(sql)) {
        throw new Error("ST_Simplify exists in the spatial extension")
      }
      return respond(sql)
    },
  }
}

test("native spatial queries load spatial in the same request", async () => {
  const bodies = []
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (_url, init) => {
    bodies.push(JSON.parse(init.body).sql)
    return { ok: true, json: async () => ({ rows: [] }) }
  }
  try {
    const conn = nativeDuckDb.createCliNativeConnection({ sessionId: "s" })
    await nativeDuckDb.queryWithSpatial(conn, "SELECT ST_Simplify(geom, 1) FROM shapes")
    assert.equal(bodies.length, 1)
    assert.match(bodies[0], /LOAD spatial;[\s\S]*ST_Simplify/)
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("native spatial queries do not retry non-extension errors", async () => {
  const binderError = new Error('Binder Error: Referenced column "missing" not found')
  const calls = []
  const conn = {
    __gtfsVizCliNative: true,
    async query(sql) {
      calls.push(sql)
      throw binderError
    },
  }

  await assert.rejects(
    nativeDuckDb.queryWithSpatial(conn, "SELECT missing FROM shapes"),
    (error) => error === binderError,
  )
  assert.equal(calls.length, 1)
})

test("native spatial queries retry a missing spatial extension exactly once", async () => {
  const calls = []
  const conn = {
    __gtfsVizCliNative: true,
    async query(sql) {
      calls.push(sql)
      if (calls.length === 1) {
        throw new Error(
          'IO Error: Extension "spatial" is not installed. Install it first using "INSTALL spatial".',
        )
      }
      return result()
    },
  }

  await nativeDuckDb.queryWithSpatial(conn, "SELECT ST_Simplify(geom, 1) FROM shapes")

  assert.equal(calls.length, 2)
  assert.match(
    calls[1],
    /INSTALL spatial;[\s\S]*LOAD spatial;[\s\S]*SELECT ST_Simplify\(geom, 1\) FROM shapes/,
  )
})

test("native query results expose cleaned route paths through Arrow-style columns", async () => {
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({
    ok: true,
    json: async () => ({
      rows: [
        {
          route_id: "A",
          shape_id: "shape-1",
          route_name: "Route A",
          route_color_hex: "112233",
          route_text_color_hex: "ffffff",
          route_type_name: "Bus",
          band_count: 2,
          lons: [-71.1, -71.0],
          lats: [42.3, 42.4],
          slots: [-0.5, -0.5],
          turn_radii: [120, 140],
          band_counts: [2, 2],
        },
      ],
    }),
  })
  try {
    const conn = nativeDuckDb.createCliNativeConnection({ sessionId: "s" })
    const paths = await routeData.fetchRouteShapePaths(conn, ["A"], { offset: true })

    assert.equal(paths.length, 1)
    assert.equal(paths[0].route_id, "A")
    assert.equal(paths[0].band_count, 2)
    assert.deepEqual([...paths[0].lons], [-71.1, -71])
    assert.deepEqual([...paths[0].lats], [42.3, 42.4])
    assert.deepEqual([...paths[0].slots], [-0.5, -0.5])
    assert.deepEqual([...paths[0].bandCounts], [2, 2])
    assert.equal(paths[0].bundles, null, "bands of an older extension have no bundles")
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("bundles of a current extension reach the route paths", async () => {
  const row = {
    route_id: "A",
    shape_id: "shape-1",
    route_type_name: "Bus",
    band_count: 3,
    lons: [-71.1, -71.05, -71.0],
    lats: [42.3, 42.35, 42.4],
    slots: [0, 0.5, 1],
    turn_radii: [5000, 5000, 5000],
    band_counts: [1, 3, 3],
    bundles: [1, 2.25, 3],
  }
  const originalFetch = globalThis.fetch
  globalThis.fetch = async () => ({ ok: true, json: async () => ({ rows: [row] }) })
  try {
    const conn = nativeDuckDb.createCliNativeConnection({ sessionId: "s" })
    const [path] = await routeData.fetchRouteShapePaths(conn, ["A"], { offset: true })
    assert.deepEqual([...path.bundles], [1, 2.25, 3])
  } finally {
    globalThis.fetch = originalFetch
  }
})

test("a route without lanes has its plain line among the separate ones", async () => {
  const asked = []
  let plainFails = false
  const line = (route_id, more) => ({
    route_id,
    shape_id: route_id,
    lons: [0, 1],
    lats: [0, 1],
    ...more,
  })
  const rowsOf = (sql) => {
    const separate = /RouteShapeBandsTable/.test(sql)
    asked.push([separate ? "separate" : "plain", [...sql.matchAll(/'(\w+)'/g)].map((m) => m[1])])
    if (!separate) return [line("new")]
    return /'A'/.test(sql)
      ? [line("A", { band_count: 2, slots: [0, 0], turn_radii: [9, 9], band_counts: [2, 2] })]
      : []
  }
  const originalFetch = globalThis.fetch
  globalThis.fetch = async (_url, { body }) => {
    const { sql } = JSON.parse(body)
    return plainFails && !/RouteShapeBandsTable/.test(sql)
      ? { ok: false, status: 500, json: async () => ({ error: "Out of Memory Error" }) }
      : { ok: true, json: async () => ({ rows: rowsOf(sql) }) }
  }
  try {
    const conn = nativeDuckDb.createCliNativeConnection({ sessionId: "s" })
    const paths = await routeData.fetchRouteShapePaths(conn, ["A", "new"], { offset: true })
    assert.deepEqual(
      paths.map((path) => [path.route_id, path.band_count]),
      [
        ["A", 2],
        ["new", null],
      ],
    )
    assert.deepEqual(asked, [
      ["separate", ["A", "new"]],
      ["plain", ["new"]],
    ])

    plainFails = true
    const rest = await routeData.fetchRouteShapePaths(conn, ["A", "new"], { offset: true })
    assert.deepEqual(
      rest.map((path) => path.route_id),
      ["A"],
      "the separate lines stay without the plain ones",
    )
    // With no separate lines to keep, the error is not hidden.
    await assert.rejects(
      routeData.fetchRouteShapePaths(conn, ["new"], { offset: true }),
      /Out of Memory/,
    )
  } finally {
    globalThis.fetch = originalFetch
  }
})

const duckdb = process.env.DUCKDB_BIN || "duckdb"
const noDuckDb = spawnSync(duckdb, ["-version"]).status === 0 ? false : "needs DUCKDB_BIN"
test("lanes are read from the tables of any extension version", { skip: noDuckDb }, async () => {
  // What the query itself returns, for tables with and without `bundle`.
  const read = async (columns, rows) => {
    const conn = processPerQueryConnection((sql) => {
      const { status, stdout, stderr } = spawnSync(duckdb, ["-bail", "-json", ":memory:"], {
        encoding: "utf8",
        input: `
          CREATE TABLE RoutesView AS SELECT 'A' route_id, 'A' route_name, '000000' route_color_hex,
            'ffffff' route_text_color_hex, 'Bus' route_type_name;
          CREATE TABLE RouteShapeBandsTable(route_id VARCHAR, shape_id VARCHAR, shape_pt_sequence DOUBLE,
            shape_pt_lat DOUBLE, shape_pt_lon DOUBLE, band_index BIGINT, band_count BIGINT, slot DOUBLE,
            turn_radius DOUBLE${columns});
          INSERT INTO RouteShapeBandsTable VALUES ${rows.join(", ")};
          ${sql};`,
      })
      if (status !== 0) throw new Error(stderr)
      const found = JSON.parse(stdout.trim() || "[]")
      // DuckDB 1.4 writes a list as text.
      const value = (v) => (typeof v === "string" && v.startsWith("[") ? JSON.parse(v) : v)
      return {
        numRows: found.length,
        getChild: (name) =>
          found.length && name in found[0] ? { get: (i) => value(found[i][name]) } : null,
      }
    })
    const [path] = await routeData.fetchRouteShapePaths(conn, ["A"], { offset: true })
    return path
  }
  const point = (n, bundle = "") =>
    `('A', 's', ${n}, ${40 + n / 100}, -74, 1, 2, ${n - 1.5}, 80${bundle})`
  const older = await read("", [point(2), point(1)])
  assert.deepEqual([...older.lats], [40.01, 40.02])
  assert.deepEqual(
    [[...older.slots], [...older.turnRadii]],
    [
      [-0.5, 0.5],
      [80, 80],
    ],
  )
  assert.equal(older.bundles, null)
  const current = await read(", bundle DOUBLE", [point(1, ", 1.5"), point(2, ", 2")])
  assert.deepEqual([...current.bundles], [1.5, 2])
  // A table of an older version that has got the column, but not all of its values.
  const mixed = await read(", bundle DOUBLE", [point(1, ", 1.5"), point(2, ", NULL")])
  assert.deepEqual([[...mixed.slots], mixed.bundles], [[-0.5, 0.5], null])
})

test("bundles of a current extension reach the compared trips, if every point has one", async () => {
  const bandsWith = async (bundles) => {
    const conn = processPerQueryConnection((sql) =>
      /SELECT \*\s+FROM finish_route_shape_bands/.test(sql)
        ? result(
            bundles.map((bundle, i) => ({
              route_id: "trip:T1",
              shape_id: "shape-1",
              shape_pt_sequence: i + 1,
              shape_pt_lat: 40 + i / 10,
              shape_pt_lon: -74 + i / 10,
              band_index: 0,
              band_count: 2,
              slot: 0.5,
              turn_radius: 5000,
              bundle,
            })),
          )
        : result(),
    )
    return (await routeData.fetchTripShapeBands(conn, ["T1"])).T1.bundles
  }
  assert.deepEqual([...(await bandsWith([1.5, 2]))], [1.5, 2])
  assert.equal(await bandsWith([1.5, null]), null)
})

test("native route lane preparation keeps spatial SQL process-local and reports progress", async () => {
  const conn = processPerQueryConnection()
  const progress = []
  const ok = await routeData.prepareRouteShapeLanes(conn, (done, total) =>
    progress.push([done, total]),
  )

  assert.equal(ok, true)
  assert.deepEqual(progress, [
    [1, 3],
    [2, 3],
    [3, 3],
  ])
  const preparation = conn.calls.filter((sql) => /prepare_route_shape_lanes_/.test(sql))
  assert.equal(preparation.length, 3)
  preparation.forEach((sql) => assert.match(sql, /LOAD spatial/i))
})

test("native compared-trip preparation keeps both spatial operations process-local", async () => {
  const conn = processPerQueryConnection((sql) => {
    if (/SELECT \*\s+FROM finish_route_shape_bands/.test(sql)) {
      return result([
        {
          route_id: "trip:T1",
          shape_id: "shape-1",
          shape_pt_sequence: 1,
          shape_pt_lat: 40,
          shape_pt_lon: -74,
          band_index: 0,
          band_count: 1,
          slot: 0,
          turn_radius: 5000,
        },
        {
          route_id: "trip:T1",
          shape_id: "shape-1",
          shape_pt_sequence: 2,
          shape_pt_lat: 40.1,
          shape_pt_lon: -73.9,
          band_index: 0,
          band_count: 1,
          slot: 0,
          turn_radius: 5000,
        },
      ])
    }
    return result()
  })

  const bands = await routeData.fetchTripShapeBands(conn, ["T1"])
  assert.deepEqual(Object.keys(bands), ["T1"])
  assert.equal(bands.T1.bundles, null)
  // By name of its own column only, so that it fits the table of any extension version.
  const insert = conn.calls.find((sql) => /INSERT INTO RouteShapeLanesTable/.test(sql))
  assert.match(insert, /SELECT l\.\* REPLACE \('trip:' \|\| l\.route_id AS route_id\)/)
  const spatialCalls = conn.calls.filter((sql) => spatialSql.test(sql))
  assert.equal(spatialCalls.length, 2)
  spatialCalls.forEach((sql) => assert.match(sql, /LOAD spatial/i))
})

test("valid CLI-precomputed bands survive absent web version metadata", async () => {
  let versionSelects = 0
  const conn = processPerQueryConnection((sql) => {
    if (/information_schema\.tables/i.test(sql) && /RouteShapeMacroVersion/.test(sql)) {
      return result([{ n: 0 }])
    }
    if (/information_schema\.tables/i.test(sql) && /RouteShapeBandsTable/.test(sql)) {
      return result([{ n: 1 }])
    }
    if (/SELECT version FROM RouteShapeMacroVersion/.test(sql)) {
      versionSelects++
      throw new Error("RouteShapeMacroVersion does not exist")
    }
    if (/SELECT route_id, MIN\(turn_radius\)/.test(sql)) {
      return result([{ route_id: "A", r: 50 }])
    }
    return result()
  })

  const ids = await routeData.bandedRouteIds(conn)
  assert.deepEqual([...ids], ["A"])
  assert.equal(versionSelects, 0, "first-run existence detection must not throw")
  assert.equal(
    conn.calls.some((sql) => /DROP TABLE IF EXISTS RouteShapeBandsTable/.test(sql)),
    false,
  )
})

/** A database with the route line tables, where every query takes a moment. */
const lineTables = (feedRoutes) => {
  const tables = { lanes: [], bands: [], version: null }
  const calls = []
  const answer = (sql) => {
    if (sql === "PRAGMA gtfs_route_cache_version") return [{ version: "v2-test-version" }]
    if (/information_schema\.tables/.test(sql)) return [{ n: tables.version === null ? 0 : 1 }]
    if (/SELECT version FROM RouteShapeMacroVersion/.test(sql)) return [{ version: tables.version }]
    if (/INSERT INTO RouteShapeMacroVersion/.test(sql)) tables.version = "v2-test-version"
    if (/DELETE FROM RouteShapeLanesTable(?! WHERE)|gtfs_reset_route_cache/.test(sql))
      tables.lanes = []
    if (/DELETE FROM RouteShapeBandsTable|gtfs_reset_route_cache/.test(sql)) tables.bands = []
    if (/prepare_route_shape_lanes_rail/.test(sql)) tables.lanes.push(...feedRoutes)
    if (/COUNT\(\*\) AS n FROM RouteShapeLanesTable/.test(sql)) return [{ n: tables.lanes.length }]
    if (/INSERT INTO RouteShapeBandsTable/.test(sql))
      tables.bands.push(
        ...sql
          .match(/\[(.*)\]/)[1]
          .matchAll(/'([^']+)'/g)
          .map((match) => match[1]),
      )
    if (/^\s*SELECT .*route_id.* FROM RouteShapeBandsTable/.test(sql))
      return [...new Set(tables.bands)].map((route_id) => ({ route_id }))
    return []
  }
  return {
    tables,
    calls,
    async query(sql) {
      calls.push(sql)
      const rows = answer(sql)
      await new Promise((resolve) => setTimeout(resolve, 1))
      return result(rows)
    },
  }
}

test("maps that open together lay out the lanes and finish the lines once", async () => {
  const conn = lineTables(["1", "2", "3"])
  const steps = []
  const open = async (routeIds) => {
    const finished = await routeData.layOutRouteLanes(conn, ["1", "2", "3"], (done) =>
      steps.push(done),
    )
    assert.ok(finished)
    await routeData.finishRouteShapeBands(
      conn,
      routeIds.filter((id) => !finished.has(id)),
    )
  }
  await Promise.all([open(["1", "2"]), open(["2", "3"]), open(["1", "2", "3"])])
  assert.deepEqual(conn.tables.lanes, ["1", "2", "3"])
  assert.deepEqual(conn.tables.bands.toSorted(), ["1", "2", "3"])
  assert.deepEqual(steps, [1, 2, 3])

  // The next map has nothing left to do.
  const before = conn.calls.length
  await open(["1", "2", "3"])
  assert.ok(!conn.calls.slice(before).some((sql) => /INSERT|DELETE/.test(sql)))
})

test("a map knows whether separate lines need the lanes to be laid out first", async () => {
  const conn = lineTables(["1", "2"])
  assert.equal(await routeData.finishedRouteLanes(conn, ["1", "2"]), null)
  await routeData.layOutRouteLanes(conn, ["1", "2"])
  assert.deepEqual([...(await routeData.finishedRouteLanes(conn, ["1", "2"]))], [])
  await routeData.finishRouteShapeBands(conn, ["1"])
  assert.deepEqual([...(await routeData.finishedRouteLanes(conn, ["1", "2"]))], ["1"])
})

test("a map does not wait for its plain lines while another one lays out the lanes", async () => {
  const conn = lineTables(["1"])
  const order = []
  let layingOut
  await new Promise((started) => {
    layingOut = routeData.layOutRouteLanes(conn, ["1"], started)
  })
  layingOut.then(() => order.push("lanes"))
  assert.equal(await routeData.finishedRouteLanes(conn, ["1"]), null)
  order.push("plain lines")
  // Then it waits for the same layout.
  assert.deepEqual([...(await routeData.layOutRouteLanes(conn, ["1"]))], [])
  assert.deepEqual(order, ["plain lines", "lanes"])
  assert.equal(conn.calls.filter((sql) => /prepare_route_shape_lanes_rail/.test(sql)).length, 1)
  assert.deepEqual([...(await routeData.finishedRouteLanes(conn, ["1"]))], [])
})

test("a map waits for the short work of another one, and then has its separate lines", async () => {
  // Without the wait it would have plain lines for a moment, for example after a change of the filter.
  const conn = lineTables(["1", "2"])
  await routeData.layOutRouteLanes(conn, ["1", "2"])
  const finishing = routeData.finishRouteShapeBands(conn, ["1"])
  assert.deepEqual([...(await routeData.finishedRouteLanes(conn, ["1", "2"]))], ["1"])
  await finishing
})

test("a query that never ends does not stop later maps", { timeout: 5000 }, async () => {
  // A worker that dies does not answer; the app then opens a new connection.
  const dead = { query: () => new Promise(() => {}) }
  routeData.finishRouteShapeBands(dead, ["1"])
  routeData.layOutRouteLanes(dead, ["1"])
  const conn = lineTables(["1"])
  assert.deepEqual([...(await routeData.layOutRouteLanes(conn, ["1"]))], [])
  await routeData.finishRouteShapeBands(conn, ["1"])
  assert.deepEqual(conn.tables.bands, ["1"])
})

test("a map that fails does not stop the maps after it", async () => {
  const conn = lineTables(["1"])
  const broken = {
    async query() {
      throw new Error("Connection Error")
    },
  }
  const [first, second] = await Promise.allSettled([
    routeData.finishRouteShapeBands(broken, ["1"]),
    routeData.layOutRouteLanes(conn, ["1"]),
  ])
  assert.equal(first.status, "rejected")
  assert.deepEqual([...second.value], [])
  assert.equal(await routeData.layOutRouteLanes(broken, ["1"]), null)
})
