// The Map toggle on a Validation notice row whose problem is a place, and the full-width row with
// the map under it. One preview is open per table at a time: each map is a WebGL context and
// browsers cap them. The data is read when the preview opens.
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react"
import { useQuery } from "@tanstack/react-query"
import { BiMap } from "react-icons/bi"
import { Button } from "@/components/ui/button"
import { TripMap } from "@/client/Trips/components/Map"
import { useDuckDB } from "@/context/duckdb.client"
import {
  fetchNoticeGeometry,
  fetchPreviewAvailability,
  type ResolvedPreview,
} from "@/lib/duckdb/DataFetching/fetchNoticeGeometry"
import { noticeFields, noticeSubjects, subjectLabel } from "@/lib/gtfs-validation/entities"
import {
  canPreview,
  highlightEnds,
  noticeGeometry,
  type NoticeGeometry,
} from "@/lib/gtfs-validation/noticeGeometry"
import type { NoticeRow } from "@/lib/gtfs-validation/report"
import PreviewPointsMap, { fitView } from "./PreviewPointsMap"

const subjectOf = (row: NoticeRow, index: number): string => {
  const subject = noticeSubjects(row)[0]
  return subject ? subjectLabel(subject) : `notice ${index + 1}`
}

// One empty set for every map: TripMap's default is a new Set per render, which recomputes its points
// (and cancels its fit to the trip) on every render.
const NO_DELETED_STOPS: ReadonlySet<number> = new Set()

type TripSection = Extract<ResolvedPreview, { kind: "trip-section" }>

function TripSectionMap({ preview, tripId }: { preview: TripSection; tripId: string }) {
  const trips = useMemo(
    () => [
      { trip: { trip_id: tripId, trip_headsign: `Trip ${tripId}` }, stopTimes: preview.stops },
    ],
    [preview.stops, tripId],
  )
  const range = useMemo(
    () => ({ fromStopIdx: preview.fromIdx, toStopIdx: preview.toIdx }),
    [preview.fromIdx, preview.toIdx],
  )
  // The map fits the section's own stops, for the smallest map it is drawn in (h-72 by a phone's width):
  // the trip map's own fit is for the whole trip and leaves a long section running off the map.
  const fitTo = useMemo(() => {
    const ends = [preview.fromIdx, preview.toIdx].sort((a, b) => a - b)
    const points = preview.stops
      .slice(ends[0], ends[1] + 1)
      .map((stop) => ({ lat: Number(stop.stop_lat), lon: Number(stop.stop_lon) }))
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
    return points.length > 0 ? fitView(points, 330, 288) : undefined
  }, [preview.stops, preview.fromIdx, preview.toIdx])
  return (
    <div className="space-y-2">
      <div
        className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground"
        data-testid="notice-map-legend"
      >
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-blue-500" />
          Trip
        </span>
        <span className="flex items-center gap-1.5">
          <span className="h-2 w-2 rounded-full bg-orange-500" />
          Section with this notice
        </span>
      </div>
      <TripMap
        trips={trips}
        heightClassName="h-72 sm:h-96"
        highlightedSegmentRange={range}
        fitTo={fitTo}
        deletedStopIndices={NO_DELETED_STOPS as Set<number>}
      />
    </div>
  )
}

type PanelProps = {
  id: string
  geometry: NoticeGeometry
  // The notice's code and the table's data, so a cached preview is never another notice's.
  cacheKey: string
  // Whether the map fills its container's width.
  fill?: boolean
}

export function NoticeMapPanel({ id, geometry, cacheKey, fill = false }: PanelProps) {
  const duckDB = useDuckDB()
  const conn = duckDB?.conn
  const { data: imported } = useQuery({
    queryKey: ["noticePreviewAvailability"],
    queryFn: () => fetchPreviewAvailability(conn),
    enabled: !!conn && (duckDB?.initialized ?? false),
  })
  const { data, isError, error } = useQuery({
    queryKey: ["noticePreview", cacheKey],
    queryFn: () => fetchNoticeGeometry(conn, geometry, imported!),
    enabled: !!conn && !!imported,
    // The data changes with edits: read it again each time the preview opens.
    gcTime: 0,
  })

  // The map is as wide as the table's visible part, not the whole (scrolling) table.
  const wrapper = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState<number | undefined>()
  useEffect(() => {
    if (fill) return
    const scroller = wrapper.current?.closest(".overflow-x-auto")
    if (!scroller) return
    const measure = () => setWidth(scroller.clientWidth - 2)
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(scroller)
    return () => observer.disconnect()
  }, [fill])

  let state: "loading" | "ready" | "empty" | "error" = "loading"
  let ends: { from: string; to: string } | null = null
  let body: ReactNode = <div className="h-16 animate-pulse rounded border" />
  const notes: string[] = []
  if (isError) {
    state = "error"
    body = (
      <p className="text-xs text-destructive">{`Could not load the map: ${(error as Error)?.message ?? error}`}</p>
    )
  } else if (data) {
    if (data.kind === "empty") {
      state = "empty"
      body = null
      notes.push(data.reason)
    } else if (data.kind === "trip-section") {
      state = "ready"
      ends = { from: data.fromId, to: data.toId }
      if (data.note) notes.push(data.note)
      body = (
        <TripSectionMap
          preview={data}
          tripId={geometry.kind === "trip-section" ? geometry.tripId : ""}
        />
      )
    } else {
      state = "ready"
      ends = highlightEnds(data.highlightIds)
      notes.push(...data.notes)
      body = (
        <PreviewPointsMap
          preview={data}
          shapeId={"shapeId" in geometry ? geometry.shapeId : undefined}
        />
      )
    }
  }

  return (
    <div
      ref={wrapper}
      id={id}
      data-testid="notice-map-preview"
      data-preview-kind={geometry.kind}
      data-preview-state={state}
      data-highlight-from={ends?.from}
      data-highlight-to={ends?.to}
      className={fill ? "space-y-2" : "sticky left-0 space-y-2 p-2"}
      style={!fill && width ? { width } : undefined}
    >
      <p className="text-xs font-medium" data-testid="notice-map-summary">
        {geometry.summary}
      </p>
      {body}
      {notes.map((note) => (
        <p key={note} className="text-xs text-muted-foreground" data-testid="notice-map-note">
          {note}
        </p>
      ))}
    </div>
  )
}

export type NoticePreviews = {
  // The Map button of a row, or null when the row's problem is no place (or nothing can be drawn).
  toggle: (row: NoticeRow, index: number) => ReactNode
  // The row under a notice row while its preview is open, or null.
  panel: (index: number, columns: number) => ReactNode
}

// The Map buttons and the open preview of one notice table's visible rows (the Validation page's).
export function useNoticePreviews(
  code: string,
  rows: readonly NoticeRow[],
  enabled: boolean,
): NoticePreviews {
  const duckDB = useDuckDB()
  const conn = duckDB?.conn
  const baseId = useId()
  // The notice whose preview is open (a recheck gives new notice objects, which close it).
  const [openRow, setOpenRow] = useState<NoticeRow | null>(null)
  const open = openRow === null ? -1 : rows.indexOf(openRow)
  const { data: imported } = useQuery({
    queryKey: ["noticePreviewAvailability"],
    queryFn: () => fetchPreviewAvailability(conn),
    enabled: enabled && !!conn && (duckDB?.initialized ?? false),
  })
  useEffect(() => setOpenRow(null), [code])

  const geometries = useMemo(
    () =>
      rows.map((row) =>
        noticeGeometry(row.code, noticeFields(row), { edited: row.origin === "edit" }),
      ),
    [rows],
  )
  const panelId = (index: number) => `${baseId}-map-${index}`
  return {
    toggle: (row, index) => {
      const geometry = geometries[index]
      if (!enabled || !geometry || !imported || !canPreview(geometry, imported)) return null
      const isOpen = open === index
      const subject = subjectOf(row, index)
      return (
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="ml-2 h-6 gap-1 px-2 text-xs"
          aria-expanded={isOpen}
          aria-controls={panelId(index)}
          aria-label={`${isOpen ? "Hide" : "Show"} map of ${subject}`}
          data-testid="notice-map-toggle"
          onClick={() => setOpenRow(isOpen ? null : row)}
        >
          <BiMap className="h-3.5 w-3.5" aria-hidden="true" />
          Map
        </Button>
      )
    },
    panel: (index, columns) => {
      const geometry = geometries[index]
      if (open !== index || !geometry) return null
      return (
        <tr data-testid="notice-map-row" className="border-b bg-muted/20">
          <td colSpan={columns} className="p-0">
            <NoticeMapPanel
              id={panelId(index)}
              geometry={geometry}
              cacheKey={`${code}|${index}|${rows[index]?.notice}`}
            />
          </td>
        </tr>
      )
    },
  }
}
