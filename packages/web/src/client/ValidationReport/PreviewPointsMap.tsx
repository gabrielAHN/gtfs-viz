// The map of a notice about stops, a stop and its shape, or shape points: the shape as a line, the
// stops or points the notice names highlighted and labelled, the point each stop matched on the
// shape. The same map components as the trip map (MapContainer, DeckglMap), fitted to the points.
import { useEffect, useMemo, useRef, useState } from "react"
import { LineLayer, PathLayer, ScatterplotLayer, TextLayer } from "@deck.gl/layers"
import MapContainer from "@/components/maps/MapContainer"
import { OtherRoutesLegend, useOtherRoutes } from "@/components/maps/useOtherRoutes"
import DeckglMap from "@/components/maps/DeckglMap.lazy"
import { useThemeContext } from "@/context/theme.client"
import type { ResolvedPreview } from "@/lib/duckdb/DataFetching/fetchNoticeGeometry"

type Points = Extract<ResolvedPreview, { kind: "points" }>

// deck.gl's default font atlas draws ASCII only.
const stripAccents = (s: string) => s.normalize("NFD").replace(/[\u0300-\u036f]/g, "")

const HIGHLIGHT: [number, number, number, number] = [249, 115, 22, 255]
const CONTEXT: [number, number, number, number] = [59, 130, 246, 230]
const MATCH: [number, number, number, number] = [139, 92, 246, 255]

const MAP_WIDTH = 560
const MAP_HEIGHT = 380

// The view that fits the points: the centre of their box and the zoom at which the box fills the map.
export const fitView = (
  points: ReadonlyArray<{ lat: number; lon: number }>,
  width = MAP_WIDTH,
  height = MAP_HEIGHT,
) => {
  let minLat = Infinity
  let maxLat = -Infinity
  let minLon = Infinity
  let maxLon = -Infinity
  for (const p of points) {
    minLat = Math.min(minLat, p.lat)
    maxLat = Math.max(maxLat, p.lat)
    minLon = Math.min(minLon, p.lon)
    maxLon = Math.max(maxLon, p.lon)
  }
  const dLon = Math.max(maxLon - minLon, 1e-9)
  const dLat = Math.max(maxLat - minLat, 1e-9)
  const centreLat = (minLat + maxLat) / 2
  const zoomLon = Math.log2((width / 512) * (360 / dLon))
  const zoomLat = Math.log2(
    ((height / 512) * (180 / dLat)) / (1 / Math.max(Math.cos((centreLat * Math.PI) / 180), 0.05)),
  )
  // One point, or points a few metres apart: a street-level view (the basemap overzooms past 17),
  // never a blank basemap.
  const zoom = Math.min(19, Math.max(2, Math.min(zoomLon, zoomLat) - 0.6))
  return {
    viewState: {
      longitude: (minLon + maxLon) / 2,
      latitude: centreLat,
      zoom,
      pitch: 0,
      bearing: 0,
    },
    boundBox: [
      [minLon, minLat],
      [maxLon, maxLat],
    ] as [number[], number[]],
    zoom,
  }
}

export default function PreviewPointsMap({
  preview,
  shapeId,
  heightClassName = "h-72 sm:h-96",
}: {
  preview: Points
  /** The shape in the preview, if it has one. */
  shapeId?: string
  heightClassName?: string
}) {
  const { theme } = useThemeContext()
  const isDark = theme === "dark"
  // The map's own size (it is narrower than MAP_WIDTH on a phone): the fit keeps every marked point
  // inside it.
  const frame = useRef<HTMLDivElement>(null)
  const [size, setSize] = useState<{ width: number; height: number } | null>(null)
  useEffect(() => {
    const el = frame.current
    if (!el) return
    const measure = () =>
      el.clientWidth > 0 && el.clientHeight > 0
        ? setSize((prev) =>
            prev?.width === el.clientWidth && prev?.height === el.clientHeight
              ? prev
              : { width: el.clientWidth, height: el.clientHeight },
          )
        : undefined
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(el)
    return () => observer.disconnect()
  }, [])
  const fit = useMemo(() => {
    // Fit the marked points and their matches; the shape is context, however long it is.
    const marked = [...preview.points.filter((p) => p.role === "highlight"), ...preview.matches]
    const basis =
      marked.length > 0
        ? marked
        : preview.shape
          ? preview.shape.map(([lon, lat]) => ({ lat, lon }))
          : preview.points
    return fitView(basis, size?.width, size?.height)
  }, [preview, size])
  const [viewState, setViewState] = useState<any>(fit.viewState)
  useEffect(() => setViewState(fit.viewState), [fit])

  const layers = useMemo(() => {
    const list: any[] = []
    if (preview.shape) {
      list.push(
        new PathLayer({
          id: "notice-shape",
          data: [{ path: preview.shape }],
          getPath: (d: { path: Array<[number, number]> }) => d.path,
          getColor: isDark ? [203, 213, 225, 230] : [71, 85, 105, 230],
          getWidth: 4,
          widthUnits: "pixels",
          capRounded: true,
          jointRounded: true,
        }),
      )
    }
    const context = preview.points.filter((p) => p.role === "context")
    const marked = preview.points.filter((p) => p.role === "highlight")
    if (preview.matches.length > 0) {
      const byId = new Map(marked.map((p) => [p.id, p]))
      const joins = preview.matches.flatMap((m) => {
        const stop = byId.get(m.forId)
        return stop ? [{ from: [stop.lon, stop.lat], to: [m.lon, m.lat] }] : []
      })
      if (joins.length > 0)
        list.push(
          new LineLayer({
            id: "notice-match-line",
            data: joins,
            getSourcePosition: (d: any) => d.from,
            getTargetPosition: (d: any) => d.to,
            getColor: MATCH,
            getWidth: 2,
            widthUnits: "pixels",
          }),
        )
    }
    if (context.length > 0)
      list.push(
        new ScatterplotLayer({
          id: "notice-context-points",
          data: context,
          getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
          getFillColor: CONTEXT,
          getRadius: 4,
          radiusUnits: "pixels",
          stroked: true,
          getLineColor: isDark ? [40, 40, 40, 230] : [255, 255, 255, 230],
          getLineWidth: 1,
          lineWidthUnits: "pixels",
        }),
      )
    const labelled = marked.map((p, i) => ({ ...p, side: i % 2 === 0 ? -1 : 1 }))
    list.push(
      new ScatterplotLayer({
        id: "notice-highlight-points",
        data: marked,
        getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
        getFillColor: HIGHLIGHT,
        getRadius: 9,
        radiusUnits: "pixels",
        stroked: true,
        getLineColor: isDark ? [40, 40, 40, 255] : [255, 255, 255, 255],
        getLineWidth: 2,
        lineWidthUnits: "pixels",
      }),
      new TextLayer({
        id: "notice-highlight-labels",
        data: labelled,
        getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
        getText: (d: { label: string }) => stripAccents(d.label).slice(0, 28),
        getSize: 12,
        getColor: isDark ? [255, 255, 255, 255] : [30, 30, 30, 255],
        // Neighbouring labels sit on either side of their markers: stops a few metres apart would
        // otherwise print one over the other.
        getTextAnchor: (d: { side: number }) => (d.side < 0 ? "end" : "start"),
        getAlignmentBaseline: "bottom",
        getPixelOffset: (d: { side: number }) => [d.side * 10, -14],
        fontFamily: "system-ui, sans-serif",
        fontWeight: 700,
        outlineWidth: 3,
        outlineColor: isDark ? [20, 20, 20, 255] : [255, 255, 255, 255],
        sizeUnits: "pixels",
        pickable: false,
      }),
    )
    // The match of each stop is drawn over the stop: a stop on its shape would hide it otherwise.
    if (preview.matches.length > 0)
      list.push(
        new ScatterplotLayer({
          id: "notice-matches",
          data: preview.matches,
          getPosition: (d: { lon: number; lat: number }) => [d.lon, d.lat],
          getFillColor: MATCH,
          getRadius: 5,
          radiusUnits: "pixels",
          stroked: true,
          getLineColor: [255, 255, 255, 255],
          getLineWidth: 1.5,
          lineWidthUnits: "pixels",
        }),
      )
    return list
  }, [preview, isDark])
  const otherRoutes = useOtherRoutes({
    routeIds: [],
    shapeIds: shapeId ? [shapeId] : [],
    viewState,
  })
  const mapLayers = useMemo(() => [...otherRoutes.layers, ...layers], [otherRoutes.layers, layers])

  const hasShape = preview.shape !== null
  const hasMatches = preview.matches.length > 0
  const hasContext = preview.points.some((p) => p.role === "context")
  const swatch = (color: string) => <span className={`h-2 w-2 rounded-full ${color}`} />
  return (
    <div className="space-y-2">
      <div
        className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"
        data-testid="notice-map-legend"
      >
        <span className="flex items-center gap-1.5">
          {swatch("bg-orange-500")}
          Place with this notice
        </span>
        {hasContext && (
          <span className="flex items-center gap-1.5">
            {swatch("bg-blue-500")}
            Trip stop
          </span>
        )}
        {hasShape && (
          <span className="flex items-center gap-1.5">
            <span className="h-0.5 w-4 bg-slate-600 dark:bg-slate-300" />
            Shape
          </span>
        )}
        {hasMatches && (
          <span className="flex items-center gap-1.5">
            {swatch("bg-violet-500")}
            Matched point on the shape
          </span>
        )}
      </div>
      <div className="rounded-md border shadow-sm">
        <div ref={frame} className={`${heightClassName} overflow-hidden`}>
          <MapContainer
            instructionText="Drag to move, scroll to zoom"
            showLegend={otherRoutes.types.length > 0}
            legendContent={<OtherRoutesLegend types={otherRoutes.types} />}
          >
            <div className="h-full w-full">
              <DeckglMap
                viewState={viewState}
                setViewState={setViewState}
                MapLayers={mapLayers}
                BoundBox={fit.boundBox}
                BoundPadding={2}
                MinZoom={Math.max(1, fit.zoom - 4)}
                dragRotate={false}
                maxPitch={0}
                setClickInfo={() => {}}
                setHoverInfo={() => {}}
              />
            </div>
          </MapContainer>
        </div>
      </div>
    </div>
  )
}
