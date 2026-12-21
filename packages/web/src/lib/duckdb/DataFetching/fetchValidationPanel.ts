// The feed rows behind the Validation page's notice panel (lib/gtfs-validation/noticePanel.ts says
// which rows and what to mark; this reads them). Read when a notice is selected, one panel at a
// time, never per visible row.
//
// The rows come from the import's own tables (stops, stop_times, trips, routes, calendar,
// calendar_dates, shapes, pathways), which keep every column of the file, those the app's views do
// not read included, and number the file's rows in row_id: the file's row N (header = row 1) is
// row_id N - 1. The columns the import adds (row_id, geom, *_name, the route colours as hex...) are
// left out. A file the user left out of the import is said as such, not read.
import { escapeSql } from "../QueryHelper"
import { fetchServiceByIdData } from "./fetchRouteData"
import {
  notImportedTable,
  rowsTable,
  serviceTables,
  shapeTable,
  stopTimesTable,
  tripPairTable,
  type FeedRecord,
  type FeedTable,
  type NoticePanelPlan,
} from "@/lib/gtfs-validation/noticePanel"

export type PanelData = {
  tables: FeedTable[]
  // The service the calendar strip draws (fetchServiceByIdData's row), for calendar notices.
  service: Record<string, unknown> | null
  // stop_id -> stop_name, for the stop ids in the stop-time tables.
  stopNames: Record<string, string>
}

// The columns the import adds to a file's table, not in the feed.
const ADDED_COLUMNS = new Set([
  "row_id",
  "geom",
  "status",
  "location_type_name",
  "wheelchair_status",
  "route_name",
  "route_type_name",
  "route_color_hex",
  "route_text_color_hex",
  "pathway_mode_name",
  "direction_type",
])

const TABLES: Readonly<Record<string, string>> = {
  "stops.txt": "stops",
  "stop_times.txt": "stop_times",
  "trips.txt": "trips",
  "routes.txt": "routes",
  "calendar.txt": "calendar",
  "calendar_dates.txt": "calendar_dates",
  "shapes.txt": "shapes",
  "pathways.txt": "pathways",
}

// A trip's stop times and a shape's points are read whole, up to this many rows.
const MAX_ROWS = 20000

const quote = (value: string) => `'${escapeSql(value)}'`

const rowsOf = async (conn: any, query: string): Promise<Array<Record<string, unknown>>> => {
  try {
    return (await conn.query(query)).toArray().map((row: any) => row.toJSON())
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    // A file with no table (not in the feed, not imported).
    if (/Catalog Error|does not exist|not found/i.test(message)) return []
    throw error
  }
}

// What was read, as rows of the file: the row number, and the file's columns only.
const records = (rows: Array<Record<string, unknown>>): FeedRecord[] =>
  rows.map((row) => {
    const values: Record<string, unknown> = {}
    for (const [key, value] of Object.entries(row)) {
      if (key === "__row" || ADDED_COLUMNS.has(key)) continue
      values[key] = value
    }
    return { row: Number(row.__row), values }
  })

// Drops the columns no record has a value in (a column the import adds empty when the feed lacks it),
// except the ones to keep (the fields at fault).
const withValues = (list: FeedRecord[], keep: readonly string[]): FeedRecord[] => {
  const used = new Set(keep)
  for (const record of list)
    for (const [key, value] of Object.entries(record.values))
      if (value !== null && value !== undefined && value !== "") used.add(key)
  return list.map((record) => ({
    row: record.row,
    values: Object.fromEntries(Object.entries(record.values).filter(([key]) => used.has(key))),
  }))
}

const select = (table: string, where: string, order = "row_id") =>
  `SELECT row_id + 1 AS __row, * FROM ${table} WHERE ${where} ORDER BY ${order} LIMIT ${MAX_ROWS}`

const rowIds = (rows: readonly number[]) => rows.map((row) => Math.trunc(row) - 1).join(", ")

// The value of `column` in the rows at these row numbers (the trip of a stop_times row...).
const idAtRows = async (
  conn: any,
  table: string,
  column: string,
  rows: readonly number[],
): Promise<string | null> => {
  if (rows.length === 0) return null
  const found = await rowsOf(
    conn,
    `SELECT ${column} AS id FROM ${table} WHERE row_id IN (${rowIds(rows)}) LIMIT 1`,
  )
  const id = found[0]?.id
  return id === null || id === undefined ? null : String(id)
}

export const fetchValidationPanel = async (
  conn: any,
  plan: NoticePanelPlan,
  leftOut: readonly string[] = [],
): Promise<PanelData> => {
  const tables: FeedTable[] = []
  let service: Record<string, unknown> | null = null
  const stopIds = new Set<string>()
  const left = (file: string) => leftOut.includes(file)

  for (const part of plan.parts) {
    if (part.kind === "rows") {
      if (left(part.file)) {
        tables.push(notImportedTable(part.file))
        continue
      }
      const table = TABLES[part.file]
      if (!table) continue
      const csv = part.refs.flatMap((r) => (r.csv !== undefined ? [r.csv] : []))
      const ids =
        part.idColumn === null
          ? []
          : part.refs.flatMap((r) => (r.csv === undefined && r.id !== undefined ? [r.id] : []))
      const where = [
        csv.length > 0 ? `row_id IN (${rowIds(csv)})` : null,
        ids.length > 0 ? `CAST(${part.idColumn} AS VARCHAR) IN (${ids.map(quote).join(", ")})` : null,
      ].filter(Boolean)
      if (where.length === 0) continue
      const read = records(await rowsOf(conn, select(table, where.join(" OR "))))
      const marked = part.refs.flatMap((r) => r.fields)
      tables.push(rowsTable(part, withValues(read, marked), plan.carried))
    } else if (part.kind === "stop-times") {
      if (left("stop_times.txt")) {
        tables.push(notImportedTable("stop_times.txt"))
        continue
      }
      const tripId =
        part.tripId ??
        (await idAtRows(
          conn,
          "stop_times",
          "trip_id",
          part.refs.flatMap((r) => (r.csv !== undefined ? [r.csv] : [])),
        ))
      const read = tripId
        ? records(
            await rowsOf(
              conn,
              select("stop_times", `trip_id = ${quote(tripId)}`, "stop_sequence, row_id"),
            ),
          )
        : []
      const marked = part.refs.flatMap((r) => r.fields).concat(part.last?.fields ?? [])
      const table = stopTimesTable({ ...part, tripId }, withValues(read, marked), plan.carried)
      for (const row of table.rows) if (row.values.stop_id) stopIds.add(row.values.stop_id)
      tables.push(table)
    } else if (part.kind === "shape") {
      if (left("shapes.txt")) {
        tables.push(notImportedTable("shapes.txt"))
        continue
      }
      const shapeId =
        part.shapeId ??
        (await idAtRows(
          conn,
          "shapes",
          "shape_id",
          part.refs.flatMap((r) => (r.csv !== undefined ? [r.csv] : [])),
        ))
      const read = shapeId
        ? records(
            await rowsOf(
              conn,
              select("shapes", `shape_id = ${quote(shapeId)}`, "shape_pt_sequence, row_id"),
            ),
          )
        : []
      tables.push(shapeTable({ ...part, shapeId }, withValues(read, part.fields), plan.carried))
    } else if (part.kind === "trip-pair") {
      if (left("trips.txt")) {
        tables.push(notImportedTable("trips.txt"))
        continue
      }
      const read = records(
        await rowsOf(
          conn,
          select("trips", `trip_id IN (${part.tripIds.map(quote).join(", ")})`),
        ),
      )
      tables.push(tripPairTable(part, withValues(read, part.fields)))
    } else if (part.kind === "service") {
      const bothLeft = left("calendar.txt") && left("calendar_dates.txt")
      if (bothLeft) {
        tables.push(notImportedTable("calendar.txt"), notImportedTable("calendar_dates.txt"))
        continue
      }
      const id = quote(part.serviceId)
      const calendar = left("calendar.txt")
        ? []
        : records(await rowsOf(conn, select("calendar", `service_id = ${id}`)))
      const dateWhere = [
        `service_id = ${id}`,
        part.dateRows.length > 0 ? `row_id IN (${rowIds(part.dateRows)})` : null,
      ]
        .filter(Boolean)
        .join(" OR ")
      const dates = left("calendar_dates.txt")
        ? []
        : records(await rowsOf(conn, select("calendar_dates", dateWhere)))
      tables.push(
        ...serviceTables(
          part,
          withValues(calendar, part.calendarFields),
          withValues(dates, part.dateFields),
          plan.carried,
        ),
      )
      if (left("calendar.txt")) tables.push(notImportedTable("calendar.txt"))
      if (left("calendar_dates.txt")) tables.push(notImportedTable("calendar_dates.txt"))
      // The calendar strip's row: a service no trip uses, or a feed with no trips.txt, still has one.
      try {
        service = (await fetchServiceByIdData(conn, part.serviceId)) ?? null
      } catch {
        service = null
      }
    }
  }

  const stopNames: Record<string, string> = {}
  if (stopIds.size > 0 && !left("stops.txt")) {
    const names = await rowsOf(
      conn,
      `SELECT stop_id, stop_name FROM stops WHERE stop_id IN (${[...stopIds].map(quote).join(", ")})`,
    )
    for (const row of names)
      if (row.stop_name !== null && row.stop_name !== undefined && row.stop_name !== "")
        stopNames[String(row.stop_id)] = String(row.stop_name)
  }
  return { tables, service, stopNames }
}
