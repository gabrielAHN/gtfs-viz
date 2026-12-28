// Editing a route saves only what was changed in the form. The form shows one name, a color for a route
// that has none, and the longest of the route's shapes: none of these may replace what the feed has.
import assert from "node:assert/strict"
import test from "node:test"
import { build } from "esbuild"

const webRoot = new URL("../", import.meta.url).pathname

// The app's extension needs a real DuckDB: here its tables are there already.
const noExtension = {
  name: "no-extension",
  setup: (b) => {
    b.onResolve({ filter: /^@\/lib\/extensions$/ }, () => ({ path: "ext", namespace: "stub" }))
    b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
      contents:
        "export const createEditRouteTable = async () => {}\nexport const refreshRoutesTables = createEditRouteTable\nexport const downloaded = createEditRouteTable",
    }))
  },
}

const load = async (entry) => {
  const result = await build({
    entryPoints: [`${webRoot}${entry}`],
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    alias: { "@": `${webRoot}src` },
    plugins: [noExtension],
    define: { "import.meta.env.DEV": "false" },
    logLevel: "error",
  })
  const code = Buffer.from(result.outputFiles[0].contents).toString("base64")
  return import(`data:text/javascript;base64,${code}#${Math.random()}`)
}

const { routeEditRow, mutationEditRouteFn, mutationDeleteRouteFn } = await load(
  "src/lib/duckdb/DataEditing/editRoutes.tsx",
)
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

test("a name of spaces is a name, as in RoutesTable: it is shown, and kept or replaced", () => {
  const spaces = route({ route_short_name: "  ", route_long_name: "Red Line" })
  assert.deepEqual(names(edit(spaces, { routeColor: "#ff0000" })), ["  ", "Red Line"])
  assert.deepEqual(names(edit(spaces, { routeName: "Blue" })), ["Blue", "Red Line"])
})

test("a color that was not edited stays as the feed has it", () => {
  for (const own of ["ABC", "zz", " 00a1de"])
    assert.equal(edit(route({ route_color: own }), { routeName: "4X" }).route_color, own)
})

// A connection whose RoutesView has these rows. `inserted` is the Edit row that a save writes, and
// `cleared` the route whose Edit rows it takes away first.
const connWith = (...rows) => {
  const conn = {
    inserted: null,
    cleared: null,
    query: async (sql) => {
      const insert = /INSERT INTO EditRouteTable \(([^)]*)\) VALUES \((.*)\)$/s.exec(sql)
      if (insert) {
        const values = insert[2].match(/'(?:[^']|'')*'|[^,\s]+/g)
        conn.inserted = Object.fromEntries(
          insert[1]
            .split(", ")
            .map((c, k) => [c, values[k] === "NULL" ? null : values[k].replace(/^'|'$/g, "")]),
        )
      }
      conn.cleared =
        /DELETE FROM EditRouteTable WHERE route_id = '([^']*)'/.exec(sql)?.[1] ?? conn.cleared
      const read = /FROM RoutesView WHERE route_id = '([^']*)' ORDER BY row_id = '([^']*)' DESC/
      const [, id, rowId] = read.exec(sql) ?? []
      const found = rows
        .filter((row) => row.route_id === id)
        .sort((a, b) => (b.row_id === rowId) - (a.row_id === rowId))
      return { toArray: () => found.map((row) => ({ toJSON: () => row })) }
    },
  }
  return conn
}

test("a save starts from the route as it is stored, not from the row that the page holds", async () => {
  const stored = route({ route_color: "ff0000", shape_points_json: "[1]", status: "edit" })
  const conn = connWith(stored)
  await mutationEditRouteFn({ conn, formData: { routeName: "4X" }, SelectRoute: route() })
  assert.deepEqual(names(conn.inserted), ["4X", "Cottage Grove"])
  assert.equal(conn.inserted.route_color, "ff0000")
  assert.equal(conn.inserted.shape_points_json, "[1]")
  assert.equal(conn.inserted.status, "edit")
})

test("of two routes with one id, the one that the form shows is edited", async () => {
  const beta = route({ row_id: "5", route_short_name: "Beta", route_long_name: "North, South" })
  const conn = connWith(route(), beta)
  await mutationEditRouteFn({ conn, formData: { routeColor: "#ff0000" }, SelectRoute: beta })
  assert.deepEqual(names(conn.inserted), ["Beta", "North, South"])
  assert.equal(conn.inserted.row_id, "5")
})

test("an id with spaces around it is the same id for each step of a save", async () => {
  const spaced = route({ route_id: " R2" })
  const conn = connWith(spaced)
  await mutationEditRouteFn({ conn, formData: { routeName: "2" }, SelectRoute: spaced })
  assert.deepEqual([conn.cleared, conn.inserted.route_id], [" R2", " R2"])
})

test("a new route that is edited stays new, also when the page has no status for it", async () => {
  const conn = connWith(route({ status: "new" }))
  await mutationEditRouteFn({ conn, formData: { routeName: "4X" }, SelectRoute: route() })
  assert.equal(conn.inserted.status, "new edit")
})

test("deleting a route keeps the values that are stored", async () => {
  const conn = connWith(route({ route_color: "ff0000", status: "edit" }))
  await mutationDeleteRouteFn({ conn, SelectRoute: route() })
  assert.deepEqual([conn.inserted.route_color, conn.inserted.status], ["ff0000", "deleted"])
  // a route that was added in the app goes away without a trace
  const added = connWith(route({ status: "new" }))
  await mutationDeleteRouteFn({ conn: added, SelectRoute: route() })
  assert.equal(added.inserted, null)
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
