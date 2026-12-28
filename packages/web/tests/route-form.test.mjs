// Editing a route saves only what was changed in the form. The form shows one name, a color for a route
// that has none, and the longest of the route's shapes: none of these may replace what the feed has.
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

const { routeEditRow } = await load("src/lib/duckdb/DataEditing/editRoutes.tsx")
const { changedFields } = await load("src/components/forms/shared/changedFields.ts")

// A row of RoutesTable, as the form gets it.
const route = (own = {}) => ({
  row_id: "4",
  route_id: "R4",
  route_short_name: "4",
  route_long_name: "Cottage Grove",
  route_name:
    own.route_short_name || own.route_long_name || (own.route_short_name === null ? "R4" : "4"),
  route_type: 3,
  route_color: "00A1DE",
  route_text_color: "FFFFFF",
  route_color_hex: "#00A1DE",
  route_text_color_hex: "#FFFFFF",
  shape_points_json: null,
  status: "",
  ...own,
})
const edit = (SelectRoute, formData) => routeEditRow({ formData, SelectRoute, status: "edit" })
const names = (row) => [row.route_short_name, row.route_long_name]

test("a route keeps both names when another field is edited", () => {
  const row = edit(route(), { routeColor: "#ff0000" })
  assert.deepEqual(names(row), ["4", "Cottage Grove"])
  assert.equal(row.route_color, "ff0000")
  // also when the form's name comes along unchanged
  assert.deepEqual(names(edit(route(), { routeName: "4" })), ["4", "Cottage Grove"])
})

test("a new name replaces the one that the form shows", () => {
  assert.deepEqual(names(edit(route(), { routeName: " 4X " })), ["4X", "Cottage Grove"])
  const longOnly = route({ route_short_name: null, route_long_name: "Red Line" })
  assert.deepEqual(names(edit(longOnly, { routeName: "Red" })), [null, "Red"])
  const emptyShort = route({ route_short_name: "", route_long_name: "Red Line" })
  assert.deepEqual(names(edit(emptyShort, { routeName: "Red" })), [null, "Red"])
  const none = route({ route_short_name: null, route_long_name: null })
  assert.deepEqual(names(edit(none, { routeName: "Red" })), ["Red", null])
})

test("a route with only a long name, or none, keeps it that way", () => {
  const longOnly = route({ route_short_name: null, route_long_name: "Red Line" })
  assert.deepEqual(names(edit(longOnly, { routeName: "Red Line", routeColor: "#ff0000" })), [
    null,
    "Red Line",
  ])
  const none = route({ route_short_name: null, route_long_name: null })
  assert.deepEqual(names(edit(none, { routeName: "R4" })), [null, null])
})

test("a new route has the name as its short name", () => {
  const row = routeEditRow({ formData: { routeId: "N1", routeName: "Night" }, status: "new" })
  assert.deepEqual(names(row), ["Night", null])
  assert.deepEqual(names(routeEditRow({ formData: { routeId: "N1" }, status: "new" })), [
    "N1",
    null,
  ])
})

test("a route without colors gets none unless one is chosen", () => {
  const plain = route({
    route_color: null,
    route_text_color: "",
    route_color_hex: "#4f46e5",
    route_text_color_hex: "#ffffff",
  })
  const row = edit(plain, { routeName: "5" })
  assert.deepEqual([row.route_color, row.route_text_color], [null, null])
  const chosen = edit(plain, { routeTextColor: "#ffffff" })
  assert.deepEqual([chosen.route_color, chosen.route_text_color], [null, "ffffff"])
})

test("the line is saved only when it was edited", () => {
  const drawn = '[{"lat":1,"lon":2},{"lat":3,"lon":4}]'
  assert.equal(edit(route(), { routeColor: "#ff0000" }).shape_points_json, null)
  assert.equal(edit(route({ shape_points_json: drawn }), {}).shape_points_json, drawn)
  assert.equal(edit(route(), { shapePointsJson: drawn }).shape_points_json, drawn)
  assert.equal(
    edit(route({ shape_points_json: drawn }), { shapePointsJson: "" }).shape_points_json,
    null,
  )
})

test("changedFields: the values of the fields that were edited", () => {
  const values = { routeName: "4", routeColor: "#ff0000", shapePointsJson: "" }
  assert.deepEqual(changedFields(values, {}), {})
  assert.deepEqual(changedFields(values, { routeColor: true, shapePointsJson: true }), {
    routeColor: "#ff0000",
    shapePointsJson: "",
  })
  assert.deepEqual(changedFields(values, { routeName: false }), {})
})
