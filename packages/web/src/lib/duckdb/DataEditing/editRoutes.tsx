import { executeQuery, formatSqlValue } from "@/lib/duckdb/QueryHelper"
import { createEditRouteTable } from "@/lib/extensions"
import { notifyEditsChanged } from "./editsState"
import { keepOtherFields } from "./otherFields"
import { withRecheck } from "@/lib/gtfs-validation/recheck"
import { toGtfsColor } from "./gtfsColor"
import { deleteRouteTripsCascade, routeDeleteSeeds } from "./deleteCascade"

// A GTFS colour: the form's value, else the route's own colour (its "#rrggbb" display form), else
// the default; always six hex digits without "#" (routes.txt would otherwise have invalid_color).
const routeColorValue = (value: unknown, own: unknown, fallback: string) =>
  toGtfsColor(value) ?? toGtfsColor(own) ?? fallback

const routeTypeValue = (value: unknown, fallback: unknown) => {
  const parsed = Number(value ?? fallback ?? 3)
  return Number.isFinite(parsed) ? parsed : 3
}

const routeNameValue = (value: unknown, fallback: unknown) => {
  const next = typeof value === "string" ? value.trim() : ""
  if (next) return next
  return typeof fallback === "string" && fallback.trim() ? fallback.trim() : ""
}

const routeLineValue = (value: unknown, fallback: unknown) => {
  if (typeof value === "string") return value.trim() || null
  return typeof fallback === "string" && fallback.trim() ? fallback.trim() : null
}

export const routeEditRow = ({ formData, SelectRoute, status }: any) => {
  const routeId = SelectRoute?.route_id || formData.routeId
  const routeName = routeNameValue(formData.routeName, SelectRoute?.route_name || routeId)
  return {
    row_id: SelectRoute?.row_id || `edit_${routeId}`,
    route_id: routeId,
    agency_id: SelectRoute?.agency_id || null,
    route_short_name: routeName,
    route_long_name: null,
    route_desc: SelectRoute?.route_desc || null,
    route_type: routeTypeValue(formData.routeType, SelectRoute?.route_type),
    route_url: SelectRoute?.route_url || null,
    route_color: routeColorValue(formData.routeColor, SelectRoute?.route_color_hex, "4f46e5"),
    route_text_color: routeColorValue(
      formData.routeTextColor,
      SelectRoute?.route_text_color_hex,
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
  const routeId = String(SelectRoute?.route_id || "").trim()
  if (!routeId) throw new Error("Route ID is required")
  const status =
    SelectRoute?.status === "new" || SelectRoute?.status === "new edit" ? "new edit" : "edit"
  const restoreOtherFields = await keepOtherFields(conn, "EditRouteTable", "route_id", routeId)
  await deleteEditRowsForRoute(conn, routeId)
  await insertEditRow(conn, routeEditRow({ formData, SelectRoute, status }))
  await restoreOtherFields()
  return { routeId }
}

const mutationDeleteRouteFnWrites = async ({ conn, SelectRoute }: any) => {
  await createEditRouteTable(conn)
  const routeId = String(SelectRoute?.route_id || "").trim()
  if (!routeId) throw new Error("Route ID is required")
  // The route's trips (and their stop_times) go with it: they would name a route that is not in
  // routes.txt. Read before the route's marker hides them.
  await deleteRouteTripsCascade(conn, routeId)
  await deleteEditRowsForRoute(conn, routeId)
  if (SelectRoute?.status === "new" || SelectRoute?.status === "new edit") {
    return { routeId }
  }
  await insertEditRow(
    conn,
    routeEditRow({
      formData: {
        routeName: SelectRoute?.route_name,
        routeType: SelectRoute?.route_type,
        routeColor: SelectRoute?.route_color_hex,
        routeTextColor: SelectRoute?.route_text_color_hex,
        shapePointsJson: SelectRoute?.shape_points_json,
      },
      SelectRoute,
      status: "deleted",
    }),
  )
  return { routeId }
}

// The saves above, each rechecking the stored validation for the route (gtfs-validation/recheck.ts
// adds same-named routes, and the route's trips when its type changes or it goes away).
export const mutationAddRouteFn = (props: any) =>
  withRecheck(props.conn, { routes: [String(props.formData?.routeId ?? "").trim()] }, () =>
    mutationAddRouteFnWrites(props),
  )

export const mutationEditRouteFn = (props: any) =>
  withRecheck(props.conn, { routes: [String(props.SelectRoute?.route_id ?? "").trim()] }, () =>
    mutationEditRouteFnWrites(props),
  )

// The route's trips go with it, so they are seeds too (the stops they visit may be unused now).
export const mutationDeleteRouteFn = async (props: any) =>
  withRecheck(
    props.conn,
    await routeDeleteSeeds(props.conn, String(props.SelectRoute?.route_id ?? "").trim()),
    () => mutationDeleteRouteFnWrites(props),
  )
