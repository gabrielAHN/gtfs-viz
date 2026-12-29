import { routeModeRank } from "@gtfs-viz/lib/deckgl"
import { parseRouteLineValue } from "@/components/forms/RouteLineInput/routeLine"
import { safeHexToRgb } from "@/components/colorUtil"
import { getRouteTypeColor } from "@/client/Routes/routeTypeColors"
import { shapeRowsToPaths } from "@/lib/duckdb/DataFetching/fetchRouteData"
import { buildRouteShapePaths } from "./FannedPathLayer"

export const routeTypeLineColor = (route: any) =>
  safeHexToRgb(getRouteTypeColor(route.route_type_name))

/** The lines to draw for shape records, with the current names and types of their routes. */
export function buildRouteLines(
  records: any[],
  routeLookup: Map<string, any>,
  cleaned: boolean,
): any[] {
  const enriched = (Array.isArray(records) ? records : []).map((rec: any) => {
    const route = routeLookup.get(String(rec?.route_id)) || rec || {}
    return {
      ...rec,
      route_name: route.route_name || rec?.route_name,
      route_color_hex: route.route_color_hex || rec?.route_color_hex,
      route_text_color_hex: route.route_text_color_hex || rec?.route_text_color_hex,
      route_type_name: route.route_type_name || rec?.route_type_name,
    }
  })
  const out = buildRouteShapePaths(enriched, { cleaned })
  out.sort((a: any, b: any) => routeModeRank(a.route_type_name) - routeModeRank(b.route_type_name))
  return out
}

/** The shapes that were drawn or changed in the route form. They replace the ones of the feed. */
export const drawnRouteShapes = (routes: any[]) =>
  shapeRowsToPaths(
    routes.flatMap((route: any) =>
      parseRouteLineValue(route.shape_points_json).map((point, index) => ({
        route_id: route.route_id,
        route_name: route.route_name,
        route_color_hex: route.route_color_hex,
        route_text_color_hex: route.route_text_color_hex,
        route_type_name: route.route_type_name,
        shape_id: `drawn_${route.route_id}`,
        shape_pt_lat: point.lat,
        shape_pt_lon: point.lon,
        shape_pt_sequence: index,
        shape_dist_traveled: null,
      })),
    ),
  )
