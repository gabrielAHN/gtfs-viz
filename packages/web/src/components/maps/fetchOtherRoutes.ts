import { logger } from "@/lib/logger"
import {
  fetchRouteShapePaths,
  fetchServiceRoutesData,
  finishRouteShapeBands,
  layOutRouteLanes,
} from "@/lib/duckdb/DataFetching/fetchRouteData"
import {
  buildRouteLines,
  drawnRouteShapes,
} from "@/client/Routes/AllRoutes/RoutesMap/Components/routeLines"
import {
  fanBundleRefFor,
  largestBundleIn,
} from "@/client/Routes/AllRoutes/RoutesMap/Components/FannedPathLayer"

const CHUNK_SIZE = 50

export type RouteLines = {
  /** One line per shape, with `route_id`, `shape_id` and the names of the route. */
  rows: any[]
  separate: boolean
  fanBundleRef: number
}

/** The lines of all routes, as the Routes map draws them. */
export const fetchRouteLines = async (
  conn: any,
  separate: boolean,
  signal?: AbortSignal,
): Promise<RouteLines> => {
  const routes = await fetchServiceRoutesData(conn)
  const routeIds: string[] = routes.map((route: any) => String(route.route_id))
  const finished = separate ? await layOutRouteLanes(conn, routeIds) : null
  const records: any[] = []
  // In parts, so that other queries of the page do not wait for all of it.
  for (let i = 0; i < routeIds.length; i += CHUNK_SIZE) {
    signal?.throwIfAborted()
    const chunk = routeIds.slice(i, i + CHUNK_SIZE)
    if (finished) {
      try {
        await finishRouteShapeBands(
          conn,
          chunk.filter((id) => !finished.has(id)),
        )
      } catch (error) {
        logger.warn("Some routes keep their plain lines:", error)
      }
    }
    signal?.throwIfAborted()
    records.push(...(await fetchRouteShapePaths(conn, chunk, { offset: finished !== null })))
  }
  const drawn = drawnRouteShapes(routes)
  const drawnIds = new Set(drawn.map((record) => String(record.route_id)))
  const shapes = [...records.filter((record) => !drawnIds.has(String(record.route_id))), ...drawn]
  const isSeparate = shapes.some((record) => record.band_count != null)
  const lookup = new Map(routes.map((route: any) => [String(route.route_id), route]))
  return {
    rows: buildRouteLines(shapes, lookup, isSeparate),
    separate: isSeparate,
    fanBundleRef: fanBundleRefFor(largestBundleIn(shapes)),
  }
}
