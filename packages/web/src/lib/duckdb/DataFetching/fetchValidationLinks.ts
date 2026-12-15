// What lib/gtfs-validation/links.ts needs to turn validation notices into links: which of the
// entities they are about exist in the app's current data (the *View tables merge the edits, as
// the export does), a stop's location type and parents, which trip uses a service or a shape, and
// a pathway's two ends. One query per kind for the ids on screen.
//
// A table left out of the import (the "Browser memory limit" prompt's GTFS Viz column lets the user
// untick files) has no entities: its query finds nothing, so no link points into a view whose data
// is not there, and the other links stay.
import { escapeSql, executeQuery } from "../QueryHelper"
import {
  emptyLinkLookup,
  type LinkIds,
  type LinkLookup,
  type StopLookup,
} from "@/lib/gtfs-validation/links"

const list = (ids: readonly string[]) => ids.map((id) => `'${escapeSql(id)}'`).join(", ")

const text = (value: unknown): string | null =>
  value === null || value === undefined || value === "" ? null : String(value)

// StopsView keeps the location type as its name (location_type_to_name in the gtfs extension).
const LOCATION_TYPES: Readonly<Record<string, number>> = {
  Station: 1,
  "Exit/Entrance": 2,
  "Pathway Node": 3,
  "Boarding Area": 4,
}

// The stops with these ids and their parents and grandparents.
const fetchStops = async (conn: any, ids: readonly string[]): Promise<Map<string, StopLookup>> => {
  const stops = new Map<string, StopLookup>()
  if (ids.length === 0) return stops
  const rows = await executeQuery(
    conn,
    `
    WITH a AS (
      SELECT stop_id, location_type_name, parent_station FROM StopsView WHERE stop_id IN (${list(ids)})
    ),
    b AS (
      SELECT stop_id, location_type_name, parent_station FROM StopsView
      WHERE stop_id IN (SELECT parent_station FROM a WHERE parent_station IS NOT NULL)
    ),
    c AS (
      SELECT stop_id, location_type_name, parent_station FROM StopsView
      WHERE stop_id IN (SELECT parent_station FROM b WHERE parent_station IS NOT NULL)
    )
    SELECT * FROM a UNION SELECT * FROM b UNION SELECT * FROM c
  `,
  )
  for (const row of rows) {
    stops.set(String(row.stop_id), {
      locationType: LOCATION_TYPES[String(row.location_type_name)] ?? 0,
      parentStation: text(row.parent_station),
    })
  }
  return stops
}

// The rows of a query on a table that may not have been imported: none when DuckDB says it is not
// there. (executeQuery is not used: for a missing pathways table it resets the app to its start.)
const optionalRows = async (conn: any, query: string): Promise<any[]> => {
  try {
    return (await conn.query(query)).toArray().map((row: any) => row.toJSON())
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    if (/Catalog Error|does not exist/i.test(message)) return []
    throw error
  }
}

const idsOf = async (conn: any, query: string, column: string): Promise<Set<string>> =>
  new Set((await optionalRows(conn, query)).map((row) => String(row[column])))

// A map from each id to one trip's value (the smallest, so the link never changes between visits).
const firstBy = async (
  conn: any,
  keyColumn: "service_id" | "shape_id",
  valueColumn: "route_id" | "trip_id",
  ids: readonly string[],
): Promise<Map<string, string>> => {
  const map = new Map<string, string>()
  if (ids.length === 0) return map
  const rows = await optionalRows(
    conn,
    `SELECT ${keyColumn} AS k, MIN(${valueColumn}) AS v FROM TripsView
     WHERE ${keyColumn} IN (${list(ids)}) GROUP BY ${keyColumn}`,
  )
  for (const row of rows) map.set(String(row.k), String(row.v))
  return map
}

export const fetchValidationLinks = async (conn: any, ids: LinkIds): Promise<LinkLookup> => {
  const lookup = emptyLinkLookup()
  const pathways = new Map<string, { fromStopId: string | null; toStopId: string | null }>()
  if (ids.pathways.length > 0) {
    const rows = await optionalRows(
      conn,
      `SELECT pathway_id, from_stop_id, to_stop_id FROM PathwaysView
       WHERE pathway_id IN (${list(ids.pathways)})`,
    )
    for (const row of rows) {
      pathways.set(String(row.pathway_id), {
        fromStopId: text(row.from_stop_id),
        toStopId: text(row.to_stop_id),
      })
    }
  }
  const pathwaysImported =
    (await optionalRows(conn, "SELECT pathway_id FROM PathwaysView LIMIT 1")).length > 0
  const stopTimesImported =
    (await optionalRows(conn, "SELECT trip_id FROM StopTimesView LIMIT 1")).length > 0
  const stopIds = new Set(ids.stops)
  for (const { fromStopId, toStopId } of pathways.values()) {
    if (fromStopId) stopIds.add(fromStopId)
    if (toStopId) stopIds.add(toStopId)
  }

  // A trip of a shape is itself a trip to look up.
  const shapeTrips = await firstBy(conn, "shape_id", "trip_id", ids.shapes)
  // The trip of a stop_times.txt row a notice names: the import numbers the file's rows in row_id
  // (file row N, the header row 1, is row_id N - 1), as the Validation page's map previews read them.
  const stopTimeRowTrips = new Map<number, string>()
  const rows = (ids.stopTimeRows ?? []).filter((row) => Number.isInteger(row) && row > 1)
  if (rows.length > 0) {
    for (const row of await optionalRows(
      conn,
      `SELECT row_id + 1 AS r, trip_id FROM stop_times
       WHERE row_id IN (${rows.map((row) => row - 1).join(", ")})`,
    )) {
      if (row.trip_id !== null && row.trip_id !== undefined)
        stopTimeRowTrips.set(Number(row.r), String(row.trip_id))
    }
  }
  const tripIds = new Set([...ids.trips, ...shapeTrips.values(), ...stopTimeRowTrips.values()])
  // The services of the calendar files (either may have been left out of the import).
  const services = new Set<string>()
  if (ids.services.length > 0) {
    for (const view of ["CalendarView", "CalendarDatesView"]) {
      for (const id of await idsOf(
        conn,
        `SELECT DISTINCT service_id FROM ${view} WHERE service_id IN (${list(ids.services)})`,
        "service_id",
      ))
        services.add(id)
    }
  }
  const [stops, routes, trips, serviceRoutes] = await Promise.all([
    fetchStops(conn, [...stopIds]),
    ids.routes.length > 0
      ? idsOf(
          conn,
          `SELECT route_id FROM RoutesView WHERE route_id IN (${list(ids.routes)})`,
          "route_id",
        )
      : new Set<string>(),
    tripIds.size > 0
      ? idsOf(
          conn,
          `SELECT trip_id FROM TripsView WHERE trip_id IN (${list([...tripIds])})`,
          "trip_id",
        )
      : new Set<string>(),
    firstBy(conn, "service_id", "route_id", ids.services),
  ])
  return {
    ...lookup,
    stops,
    pathways,
    pathwaysImported,
    stopTimesImported,
    routes,
    trips,
    serviceRoutes,
    services,
    shapeTrips,
    stopTimeRowTrips,
  }
}
