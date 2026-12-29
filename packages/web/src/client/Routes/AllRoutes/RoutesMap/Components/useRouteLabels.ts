import { useEffect, useMemo, useReducer, useRef } from "react"
import { fanMaxPxForZoom } from "./FannedPathLayer"
import {
  chooseRouteLabels,
  createRouteLabelLayer,
  routeLabelView,
  type PlacedRouteLabel,
} from "./routeLabelLayer"

/** The layer with the names of routes on their lines, or null while the map has none. */
export function useRouteLabels({
  id,
  rows,
  shown,
  viewState,
  zoom,
  fanBundleRef,
  getLineColor,
  pickable,
}: {
  id: string
  rows: any[]
  shown: boolean
  viewState: any
  zoom: number
  fanBundleRef: number
  /** Must stay the same function while the colors are the same. */
  getLineColor: (row: any) => number[]
  pickable: boolean
}) {
  const [, redraw] = useReducer((count: number) => count + 1, 0)
  useEffect(() => {
    // A larger window shows more of the map, but does not change `viewState`.
    const onResize = () => redraw()
    window.addEventListener("resize", onResize)
    return () => window.removeEventListener("resize", onResize)
  }, [])
  const view = shown ? routeLabelView(viewState) : null
  const labelsRef = useRef<PlacedRouteLabel[]>([])
  const lanesAt = (zoom: number) => ({
    fanZoom: zoom,
    fanBundleRef,
    fanMaxPx: fanMaxPxForZoom(zoom),
  })
  const labels = useMemo(() => {
    const placed = view
      ? chooseRouteLabels({
          ...view,
          rows,
          lanesAt,
          previous: labelsRef.current,
        })
      : []
    labelsRef.current = placed
    return placed
  }, [rows, fanBundleRef, view?.zoom, view?.longitude, view?.latitude, view?.width, view?.height])
  return useMemo(
    () =>
      labels.length > 0
        ? createRouteLabelLayer({
            id,
            labels,
            zoom,
            lanes: lanesAt(zoom),
            getLineColor,
            pickable,
          })
        : null,
    [id, labels, zoom, fanBundleRef, getLineColor, pickable],
  )
}
