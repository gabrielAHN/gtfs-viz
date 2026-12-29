import { useMemo, useSyncExternalStore } from "react"
import { keepPreviousData, useQuery } from "@tanstack/react-query"
import { laneWidthPxForRouteType } from "@gtfs-viz/lib/deckgl"
import MapLegend from "@/components/maps/MapLegend"
import RouteLineSwitches from "@/components/maps/RouteLineSwitches"
import { useDuckDB } from "@/context/duckdb.client"
import { editsVersion, subscribeEditsChanged } from "@/lib/duckdb/DataEditing/editsState"
import { useThemeContext } from "@/context/theme.client"
import { getRouteTypeLegendItems } from "@/client/Routes/routeTypeColors"
import FannedPathLayer, {
  fanMaxPxForZoom,
} from "@/client/Routes/AllRoutes/RoutesMap/Components/FannedPathLayer"
import { routeTypeLineColor } from "@/client/Routes/AllRoutes/RoutesMap/Components/routeLines"
import { useRouteLabels } from "@/client/Routes/AllRoutes/RoutesMap/Components/useRouteLabels"
import { fetchRouteLines } from "./fetchOtherRoutes"
import { useRouteLineOptions } from "./routeLineOptions"

const RAW_WIDTH_PX = 3
const NONE: any[] = []
const ALL_LINES = ["fetchRouteShapes", "all-lines"]

// How much of a line's color is left; the rest is the color of the map.
const STRENGTH = 0.4
const MAP_COLORS = { dark: [15, 20, 30], light: [249, 250, 252] }

/**
 * The other routes, faint, for behind the route or trip that a map is about: with the same lanes and
 * names as on the Routes map. `routeIds` and `shapeIds` are what the map draws itself; while
 * `routeIds` is undefined, it is not known yet and there is nothing to draw.
 */
export function useOtherRoutes({
  routeIds,
  shapeIds = NONE,
  viewState,
}: {
  routeIds: string[] | undefined
  shapeIds?: string[]
  viewState: any
}): { layers: any[]; types: { label: string; color: string }[] } {
  const { conn, hasShapes } = useDuckDB() ?? {}
  const { theme } = useThemeContext()
  const { separate, labels } = useRouteLineOptions()
  const edits = useSyncExternalStore(subscribeEditsChanged, editsVersion)
  const { data } = useQuery({
    // Saving a route also refreshes everything under "fetchRouteShapes", once its tables are ready.
    queryKey: [...ALL_LINES, separate, edits],
    queryFn: async ({ signal, client }) => {
      const lines = await fetchRouteLines(conn, separate, signal)
      // No map reads the lines from before an edit again, and there are many in a large feed.
      client.removeQueries({
        queryKey: ALL_LINES,
        type: "inactive",
        predicate: ({ queryKey }) => queryKey.at(-1) !== edits,
      })
      return lines
    },
    // The map comes first: its own queries would wait for this one.
    enabled: !!conn && !!hasShapes && !!routeIds && !!viewState,
    placeholderData: keepPreviousData,
    staleTime: Infinity,
  })

  const ownKey = routeIds ? JSON.stringify([routeIds, shapeIds]) : null
  const rows = useMemo(() => {
    if (!data || !ownKey) return NONE
    const [routes, shapes] = (JSON.parse(ownKey) as [string[], string[]]).map((ids) => new Set(ids))
    return data.rows.filter(
      (row) => !routes.has(String(row.route_id)) && !shapes.has(String(row.shape_id)),
    )
  }, [data, ownKey])

  const getLineColor = useMemo(() => {
    const map = MAP_COLORS[theme === "dark" ? "dark" : "light"]
    return (row: any) =>
      routeTypeLineColor(row).map((value, i) =>
        Math.round(value * STRENGTH + map[i] * (1 - STRENGTH)),
      )
  }, [theme])

  const zoom = Number(viewState?.zoom) || 0
  const isSeparate = data?.separate ?? false
  const fanBundleRef = data?.fanBundleRef ?? 1
  const lines = useMemo(
    () =>
      rows.length > 0
        ? new FannedPathLayer({
            id: "other-routes",
            data: rows,
            getPath: (row: any) => row.path,
            getFanCodes: (row: any) => row.fanCodes,
            positionFormat: "XY",
            _pathType: "open",
            getColor: getLineColor,
            getWidth: (row: any) =>
              isSeparate ? laneWidthPxForRouteType(row.route_type_name) : RAW_WIDTH_PX,
            widthUnits: "pixels",
            capRounded: true,
            jointRounded: true,
            pickable: false,
            fanZoom: isSeparate ? zoom : 0,
            fanBundleRef,
            fanMaxPx: fanMaxPxForZoom(zoom),
            updateTriggers: { getColor: [getLineColor], getWidth: [isSeparate] },
          })
        : null,
    [rows, getLineColor, isSeparate, zoom, fanBundleRef],
  )
  const names = useRouteLabels({
    id: "other-routes-labels",
    rows,
    shown: isSeparate && labels,
    viewState,
    zoom,
    fanBundleRef,
    getLineColor,
    pickable: false,
  })

  const layers = useMemo(() => (lines ? [lines, names] : NONE), [lines, names])
  const types = useMemo(() => getRouteTypeLegendItems(rows), [rows])
  return { layers, types }
}

/** The legend of the routes behind a map's own ones. */
export function OtherRoutesLegend({ types }: { types: { label: string; color: string }[] }) {
  return (
    <MapLegend title="Other Routes" items={types} defaultExpanded={false}>
      <RouteLineSwitches className="mb-1.5 border-b pb-1.5" />
    </MapLegend>
  )
}
