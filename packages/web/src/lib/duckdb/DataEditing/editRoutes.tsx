import { executeQuery, formatSqlValue } from "@/lib/duckdb/QueryHelper"
import { createEditRouteTable } from "@/lib/extensions"
import { notifyEditsChanged } from "./editsState"
import { withRecheck } from "@/lib/gtfs-validation/recheck"
import { toGtfsColor } from "./gtfsColor"
import { deleteRouteTripsCascade, routeDeleteSeeds } from "./deleteCascade"

// A GTFS colour: the form's value (six hex digits without "#"), else the route's own just as it is,
// which can be none. RoutesTable's "#rrggbb" display form has a default for that, so it is not the
// route's. A new route gets the default.
const routeColorValue = (value: unknown, route: any, column: string, fallback: string) => {
  const chosen = toGtfsColor(value)
  if (chosen || !route) return chosen ?? fallback
  return column in route ? route[column] || null : toGtfsColor(route[`${column}_hex`])
}

const routeTypeValue = (value: unknown, fallback: unknown) => {
  const parsed = Number(value ?? fallback ?? 3)
  return Number.isFinite(parsed) ? parsed : 3
}

// Only an empty name is none, as in RoutesTable: the form shows a name of spaces.
const ownName = (value: unknown) => (typeof value === "string" && value !== "" ? value : null)

// The form has one field for the name and shows the short name, else the long one, else the id
// (RoutesTable's route_name). A new name replaces the one it shows; the other one stays.
const routeNames = (value: unknown, route: any, routeId: string) => {
  const short = ownName(route?.route_short_name)
  const long = ownName(route?.route_long_name)
  const next = typeof value === "string" ? value.trim() : ""
  if (!route) return { short: next || routeId, long }
  if (!next || next === (short ?? long ?? String(routeId)).trim()) return { short, long }
  return short === null && long !== null ? { short, long: next } : { short: next, long }
}

const routeLineValue = (value: unknown, fallback: unknown) => {
  if (typeof value === "string") return value.trim() || null
  return typeof fallback === "string" && fallback.trim() ? fallback.trim() : null
}

// The Edit row of a new route, or of SelectRoute (a RoutesTable row) with the fields in formData
// replaced. A field that formData does not have stays as it is.
export const routeEditRow = ({ formData, SelectRoute, status }: any) => {
  const routeId = SelectRoute?.route_id || formData.routeId
  const names = routeNames(formData.routeName, SelectRoute, routeId)
  return {
    row_id: SelectRoute?.row_id || `edit_${routeId}`,
    route_id: routeId,
    agency_id: SelectRoute?.agency_id || null,
    route_short_name: names.short,
    route_long_name: names.long,
    route_desc: SelectRoute?.route_desc || null,
    route_type: routeTypeValue(formData.routeType, SelectRoute?.route_type),
    route_url: SelectRoute?.route_url || null,
    route_color: routeColorValue(formData.routeColor, SelectRoute, "route_color", "4f46e5"),
    route_text_color: routeColorValue(
      formData.routeTextColor,
      SelectRoute,
      "route_text_color",
      "ffffff",
    ),
    route_sort_order: SelectRoute?.route_sort_order ?? null,
    shape_points_json: routeLineValue(formData.shapePointsJson, SelectRoute?.shape_points_json),
    status,
  }
}

const insertEditRow = async (conn: any, row: Record<string, unknown>) => {
  const columns = Object.keys(row)
  const values = columns.map((column) => formatSqlValue(row[column])).join(", ")
  await executeQuery(conn, `INSERT INTO EditRouteTable (${columns.join(", ")}) VALUES (${values})`)
  notifyEditsChanged()
}

const deleteEditRowsForRoute = async (conn: any, routeId: string) => {
  await executeQuery(conn, `DELETE FROM EditRouteTable WHERE route_id = ${formatSqlValue(routeId)}`)
  notifyEditsChanged()
}

// The route as it is stored now. A page holds the row that it read last, which can be from before the
// last save: starting from that row would undo the save. Of two routes with one id (a feed with an
// error) it is the one that the form shows. A route that is not there any more (deleted) is taken as the
// page has it. The id is the feed's own, with any spaces around it.
const storedRoute = async (conn: any, SelectRoute: any) => {
  const routeId = String(SelectRoute?.route_id ?? "")
  if (!routeId.trim()) throw new Error("Route ID is required")
  const rowId = formatSqlValue(String(SelectRoute.row_id ?? ""))
  const [stored] = await executeQuery(
    conn,
    `SELECT * FROM RoutesView WHERE route_id = ${formatSqlValue(routeId)} ORDER BY row_id = ${rowId} DESC`,
  )
  return { routeId, route: stored ?? SelectRoute }
}

const mutationAddRouteFnWrites = async ({ conn, formData }: any) => {
  await createEditRouteTable(conn)
  const routeId = String(formData.routeId || "").trim()
  if (!routeId) throw new Error("Route ID is required")
  await deleteEditRowsForRoute(conn, routeId)
  await insertEditRow(conn, routeEditRow({ formData: { ...formData, routeId }, status: "new" }))
  return { routeId }
}

const mutationEditRouteFnWrites = async ({ conn, formData, SelectRoute }: any) => {
  await createEditRouteTable(conn)
  const { routeId, route } = await storedRoute(conn, SelectRoute)
  const status = route.status === "new" || route.status === "new edit" ? "new edit" : "edit"
  await deleteEditRowsForRoute(conn, routeId)
  await insertEditRow(conn, routeEditRow({ formData, SelectRoute: route, status }))
  return { routeId }
}

const mutationDeleteRouteFnWrites = async ({ conn, SelectRoute }: any) => {
  await createEditRouteTable(conn)
  const { routeId, route } = await storedRoute(conn, SelectRoute)
  // The route's trips (and their stop_times) go with it: they would name a route that is not in
  // routes.txt. Read before the route's marker hides them.
  await deleteRouteTripsCascade(conn, routeId)
  await deleteEditRowsForRoute(conn, routeId)
  if (route.status === "new" || route.status === "new edit") {
    return { routeId }
  }
  await insertEditRow(conn, routeEditRow({ formData: {}, SelectRoute: route, status: "deleted" }))
  return { routeId }
}

// The saves above, each rechecking the stored validation for the route (gtfs-validation/recheck.ts
// adds same-named routes, and the route's trips when its type changes or it goes away).
export const mutationAddRouteFn = (props: any) =>
  withRecheck(props.conn, { routes: [String(props.formData?.routeId ?? "").trim()] }, () =>
    mutationAddRouteFnWrites(props),
  )

export const mutationEditRouteFn = (props: any) =>
  withRecheck(props.conn, { routes: [String(props.SelectRoute?.route_id ?? "")] }, () =>
    mutationEditRouteFnWrites(props),
  )

// The route's trips go with it, so they are seeds too (the stops they visit may be unused now).
export const mutationDeleteRouteFn = async (props: any) =>
  withRecheck(
    props.conn,
    await routeDeleteSeeds(props.conn, String(props.SelectRoute?.route_id ?? "")),
    () => mutationDeleteRouteFnWrites(props),
  )
