// The export's merge SQL (src/lib/duckdb/QueryHelper.tsx EditMergeQuery / mergedExportQuery) as
// strings, with a fake connection that only answers the column lookups. Its behaviour on real
// data is tested in DuckDB-WASM by gtfs-export-wasm.test.mjs.
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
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
    define: { "import.meta.env.DEV": "false" },
    logLevel: "error",
  })
  const code = Buffer.from(result.outputFiles[0].contents).toString("base64")
  return import(`data:text/javascript;base64,${code}#${Math.random()}`)
}

// information_schema answers for generateDynamicSelectQuery.
const fakeConn = (tables) => ({
  query: async (sql) => {
    const name = /table_name = '([^']+)'/.exec(sql)?.[1]
    return { toArray: () => (tables[name] ?? []).map((column_name) => ({ column_name })) }
  },
})

const STOPS = [
  "row_id",
  "stop_id",
  "stop_name",
  "stop_lat",
  "stop_lon",
  "parent_station",
  "location_type",
  "wheelchair_boarding",
  "stop_code",
  "location_type_name",
]
const EDIT_STOPS = ["row_id", "stop_id", "stop_name", "stop_lat", "stop_lon", "parent_station"]

test("the merge compares row ids as text (the Edit tables' are text, the imported ones integers)", async () => {
  const { EditMergeQuery } = await load("src/lib/duckdb/QueryHelper.tsx")
  const sql = EditMergeQuery(
    ["a", "b"],
    ["edt.a AS a", "edt.b AS b"],
    "trips",
    "EditTripsTable",
    "trip_id",
  )
  // every comparison of a row id is between two casts
  const comparisons = sql.split("\n").filter((line) => /row_id/.test(line) && /\s=\s/.test(line))
  assert.equal(comparisons.length, 3)
  for (const line of comparisons)
    assert.match(
      line.trim(),
      /^(?:AND |WHERE |ON )?CAST\(\w+\.row_id AS VARCHAR\) = CAST\(\w+\.row_id AS VARCHAR\)$/,
    )
  // the two halves of the union have the same (text) row id
  assert.match(sql, /CAST\(edt\.row_id AS VARCHAR\) AS row_id/)
  assert.match(sql, /CAST\(st\.row_id AS VARCHAR\) AS row_id/)
})

test("an edit or delete row with no imported row of that row id replaces the imported row by its merge id", async () => {
  const { EditMergeQuery } = await load("src/lib/duckdb/QueryHelper.tsx")
  const sql = EditMergeQuery(["a"], ["edt.a AS a"], "trips", "EditTripsTable", "trip_id")
  assert.match(
    sql,
    /edt\.status IN \('deleted', 'edit', 'new edit'\)\s+AND edt\.trip_id = st\.trip_id/,
  )
  assert.match(sql, /edt\.status = 'new edit'\s+OR NOT EXISTS/)
})

test("the export and the recheck's sub-feed build their merge with the same function", async () => {
  const { mergedExportQuery } = await load("src/lib/duckdb/QueryHelper.tsx")
  const conn = fakeConn({ stops: STOPS, EditStopTable: EDIT_STOPS })
  const merged = await mergedExportQuery(conn, {
    name: "stops",
    removeList: ["row_id", "location_type_name"],
    editTable: "EditStopTable",
    mergeId: "stop_id",
  })
  assert.deepEqual(merged.columns, [
    "stop_id",
    "stop_name",
    "stop_lat",
    "stop_lon",
    "parent_station",
    "location_type",
    "wheelchair_boarding",
    "stop_code",
  ])
  assert.match(merged.query, /edt\.stop_name, NULL\) AS stop_name/)
  for (const file of ["exportingData.tsx", "subFeed.ts"]) {
    const text = readFileSync(`${webRoot}src/lib/duckdb/DataExporting/${file}`, "utf8")
    assert.match(text, /mergedExportQuery/, file)
    assert.doesNotMatch(text, /NOT EXISTS/, `${file} has no merge SQL of its own`)
  }
})

test("stop_times is exported from the view's tables, in the file's order; other views as they are", async () => {
  const { viewExportQuery } = await load("src/lib/duckdb/QueryHelper.tsx")
  assert.equal(
    viewExportQuery("CalendarDatesView", ["service_id", "date"]),
    "SELECT service_id, date FROM CalendarDatesView",
  )
  const sql = viewExportQuery("StopTimesView", ["trip_id", "stop_sequence"])
  assert.match(sql, /^SELECT trip_id, stop_sequence FROM \(/)
  assert.match(sql, /ORDER BY export_rank NULLS FIRST, trip_id, stop_sequence$/)
  // The view copies the whole table for each of its NOT EXISTS.
  assert.doesNotMatch(sql, /StopTimesView|NOT EXISTS/)
})

test("an edited row keeps the imported values of the columns the Edit table does not hold", async () => {
  const { mergedExportQuery } = await load("src/lib/duckdb/QueryHelper.tsx")
  const conn = fakeConn({
    stops: STOPS,
    EditStopTable: [...EDIT_STOPS, "location_type_name", "wheelchair_status"],
  })
  const { query } = await mergedExportQuery(conn, {
    name: "stops",
    removeList: ["row_id", "location_type_name"],
    editTable: "EditStopTable",
    mergeId: "stop_id",
  })
  // stop_code and zone_id-like columns: the imported row's (b), never NULL
  assert.match(query, /b\.stop_code AS stop_code/)
  assert.doesNotMatch(query, /NULL AS /)
  // the imported row is the one with the edit's row id or, for an edit, its stop_id
  assert.match(
    query,
    /LEFT JOIN stops b\s+ON CAST\(b\.row_id AS VARCHAR\) = CAST\(edt\.row_id AS VARCHAR\)/,
  )
  // location_type / wheelchair_boarding: the number of the Edit row's name/emoji, the imported
  // number if the edit did not change it
  assert.match(
    query,
    /edt\.location_type_name IS NOT DISTINCT FROM b\.location_type_name\s+THEN b\.location_type/,
  )
  assert.match(query, /WHEN 'Station' THEN 1/)
  assert.match(query, /WHEN 'Exit\/Entrance' THEN 2/)
  assert.match(
    query,
    /edt\.wheelchair_status IS NOT DISTINCT FROM b\.wheelchair_status\s+THEN b\.wheelchair_boarding/,
  )
  assert.match(query, /WHEN '🟢' THEN 1/)
  assert.match(query, /WHEN '🔴' THEN 2/)
})

test("a validation fix of a column the Edit table does not hold is exported", async () => {
  const { mergedExportQuery } = await load("src/lib/duckdb/QueryHelper.tsx")
  const table = {
    name: "stops",
    removeList: ["row_id", "location_type_name"],
    editTable: "EditStopTable",
    mergeId: "stop_id",
  }
  const conn = fakeConn({ stops: STOPS, EditStopTable: [...EDIT_STOPS, "other_fields"] })
  const { columns, query } = await mergedExportQuery(conn, table)
  // The imported value stays unless the map has the column, also when it has it as NULL.
  assert.match(
    query,
    /CASE WHEN map_contains\(edt\.other_fields, 'stop_code'\) THEN edt\.other_fields\['stop_code'\] ELSE CAST\(b\.stop_code AS VARCHAR\) END AS stop_code/,
  )
  // The Edit table's own columns do not come from the map, and the map is no GTFS column.
  assert.doesNotMatch(query, /'stop_name'/)
  assert.ok(!columns.includes("other_fields"))
})
