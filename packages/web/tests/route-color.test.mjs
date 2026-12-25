// Route colours are saved as GTFS writes them (six hex digits, no "#"), and the export writes an
// Edit row's colour without its "#" even when the row was saved with one earlier in the session.
// The export's behaviour on real data is in gtfs-export-wasm.test.mjs.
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
    define: { "import.meta.env.DEV": "false" },
    logLevel: "error",
  })
  const code = Buffer.from(result.outputFiles[0].contents).toString("base64")
  return import(`data:text/javascript;base64,${code}#${Math.random()}`)
}

test("toGtfsColor: six hex digits without #, or null", async () => {
  const { toGtfsColor } = await load("src/lib/duckdb/DataEditing/gtfsColor.ts")
  assert.equal(toGtfsColor("#FFFF33"), "FFFF33")
  assert.equal(toGtfsColor("  #4f46e5 "), "4f46e5")
  assert.equal(toGtfsColor("ffffff"), "ffffff")
  assert.equal(toGtfsColor("#abc"), "aabbcc")
  assert.equal(toGtfsColor("##00ff00"), "00ff00")
  for (const bad of ["", "  ", "red", "#12345", "#1234567", "#gggggg", null, undefined, 12, {}])
    assert.equal(toGtfsColor(bad), null, String(bad))
})

test("a route saved from the form (its colours are #rrggbb) has GTFS colours", async () => {
  const { routeEditRow } = await load("src/lib/duckdb/DataEditing/editRoutes.tsx")
  const row = routeEditRow({
    formData: { routeName: "Red", routeColor: "#FF0000", routeTextColor: "#ffffff" },
    SelectRoute: { route_id: "1", row_id: "4", route_color_hex: "#00ff00" },
    status: "edit",
  })
  assert.equal(row.route_color, "FF0000")
  assert.equal(row.route_text_color, "ffffff")
})

test("without form colours the route keeps its own (route_color_hex), without #", async () => {
  const { routeEditRow } = await load("src/lib/duckdb/DataEditing/editRoutes.tsx")
  const row = routeEditRow({
    formData: { routeName: "Red" },
    SelectRoute: {
      route_id: "1",
      row_id: "4",
      route_color_hex: "#FF9933",
      route_text_color_hex: "#000000",
    },
    status: "edit",
  })
  assert.equal(row.route_color, "FF9933")
  assert.equal(row.route_text_color, "000000")
})

test("a route with no colours gets the defaults, without #", async () => {
  const { routeEditRow } = await load("src/lib/duckdb/DataEditing/editRoutes.tsx")
  const row = routeEditRow({ formData: { routeId: "9", routeName: "N" }, status: "new" })
  assert.equal(row.route_color, "4f46e5")
  assert.equal(row.route_text_color, "ffffff")
  // an invalid colour from the form falls back too, rather than being saved
  const bad = routeEditRow({
    formData: { routeId: "9", routeColor: "not a colour", routeTextColor: "#12" },
    status: "new",
  })
  assert.equal(bad.route_color, "4f46e5")
  assert.equal(bad.route_text_color, "ffffff")
})

test("the export strips a leading # from the route colours that an edit changed", async () => {
  const { mergedExportQuery } = await load("src/lib/duckdb/QueryHelper.tsx")
  const routes = ["row_id", "route_id", "route_color", "route_text_color", "route_color_hex"]
  const edit = ["row_id", "route_id", "route_color", "route_text_color"]
  const conn = {
    query: async (sql) => {
      const name = /table_name = '([^']+)'/.exec(sql)?.[1]
      const columns = name === "routes" ? routes : edit
      return { toArray: () => columns.map((column_name) => ({ column_name })) }
    },
  }
  const { columns, query } = await mergedExportQuery(conn, {
    name: "routes",
    removeList: ["row_id", "route_color_hex"],
    editTable: "EditRouteTable",
    mergeId: "route_id",
  })
  assert.deepEqual(columns, ["route_id", "route_color", "route_text_color"])
  const flat = query.replace(/\s+/g, " ")
  for (const column of ["route_color", "route_text_color"]) {
    // One it did not change keeps the file's text.
    const same = `edt.${column} IS NOT DISTINCT FROM b.${column} THEN b.${column}`
    const changed = `ELSE NULLIF(LTRIM(TRIM(edt.${column}), '#'), '') END AS ${column}`
    assert.ok(flat.includes(`${same} ${changed}`), column)
  }
  // other tables' colours (none) and other routes columns are untouched
  assert.match(query, /COALESCE\(edt\.route_id, NULL\) AS route_id/)
})
