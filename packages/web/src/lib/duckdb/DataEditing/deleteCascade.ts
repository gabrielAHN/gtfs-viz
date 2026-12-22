// What a deletion takes with it. The app represents a deletion as an Edit row with status 'deleted'
// (the export's merge, and the extension's *View, drop the imported row such a marker matches); the
// imported tables are never touched. A deleted route takes its trips and their stop_times, a
// deleted trip its stop_times, a deleted service its trips and calendar_dates, and a deleted stop
// its pathways (a row that names a deleted parent is a foreign_key_violation in the export).
import { executeQuery, formatSqlValue } from "@/lib/duckdb/QueryHelper"
import { refreshMaterializedTable } from "@/lib/duckdb/DataEditing/insertData"
import { logger } from "@/lib/logger"
import { notifyEditsChanged } from "./editsState"
import type { RecheckSeeds } from "@/lib/gtfs-validation/recheck"

const ids = (values: readonly (string | null | undefined)[]) => [
  ...new Set(values.map((value) => String(value ?? "").trim()).filter(Boolean)),
]

// 'a', 'b' (quoted and escaped; never empty: callers pass at least one id)
export const sqlList = (values: readonly string[]) =>
  values.map((value) => formatSqlValue(String(value))).join(", ")

// A stop_times marker must carry the imported row's own row_id (as text): StopTimesView compares
// TRY_CAST(edt.row_id AS BIGINT) with the imported row_id, so a made-up 'del_<n>' never matched and
// the trip's stop_times stayed in the export.
export const stopTimesDeletedSql = (tripIds: readonly string[]) => ({
  clear: `DELETE FROM EditStopTimesTable WHERE trip_id IN (${sqlList(tripIds)})`,
  mark: `
      INSERT INTO EditStopTimesTable (row_id, trip_id, stop_sequence, stop_id, arrival_time, departure_time, status)
      SELECT CAST(row_id AS VARCHAR), trip_id, stop_sequence, stop_id, arrival_time, departure_time, 'deleted'
      FROM stop_times WHERE trip_id IN (${sqlList(tripIds)})
    `,
})

// The same for a service's calendar_dates (CalendarDatesView matches a marker by service_id + date).
export const calendarDatesDeletedSql = (serviceId: string) => ({
  clear: `DELETE FROM EditCalendarDatesTable WHERE service_id = ${sqlList([serviceId])}`,
  mark: `
      INSERT INTO EditCalendarDatesTable (row_id, service_id, date, exception_type, status)
      SELECT CAST(row_id AS VARCHAR), service_id, date, exception_type, 'deleted'
      FROM calendar_dates WHERE service_id = ${sqlList([serviceId])}
    `,
})

// A missing table (a feed without stop_times or calendar_dates) never fails the save.
const runIfTable = async (conn: any, sql: string, what: string) => {
  try {
    await conn.query(sql)
  } catch (error) {
    logger.warn(`Delete cascade: skipped ${what}:`, error)
  }
  notifyEditsChanged()
}

export const markStopTimesDeleted = async (conn: any, tripIds: readonly string[]) => {
  const trips = ids(tripIds)
  if (trips.length === 0) return
  const sql = stopTimesDeletedSql(trips)
  // The edits and new rows of these trips just go; the imported rows get a marker.
  await runIfTable(conn, sql.clear, "the stop_times edits")
  await runIfTable(conn, sql.mark, "the stop_times markers")
}

export const markCalendarDatesDeleted = async (conn: any, serviceId: string) => {
  if (!ids([serviceId]).length) return
  const sql = calendarDatesDeletedSql(serviceId)
  await runIfTable(conn, sql.clear, "the calendar_dates edits")
  await runIfTable(conn, sql.mark, "the calendar_dates markers")
}

export const routeTripsSql = (routeId: string) =>
  `SELECT trip_id FROM TripsView WHERE route_id = ${formatSqlValue(routeId)}`

// The trips of a route as the app sees them now (imported, edited and new ones).
export const tripIdsOfRoute = async (conn: any, routeId: string): Promise<string[]> => {
  if (!ids([routeId]).length) return []
  try {
    return ids((await executeQuery(conn, routeTripsSql(routeId))).map((row: any) => row.trip_id))
  } catch (error) {
    logger.warn("Could not list the route's trips:", error)
    return []
  }
}

// A route's trips with their stop_times: a deleted route must not leave trips that name it.
export const deleteRouteTripsCascade = async (conn: any, routeId: string) => {
  const tripIds = await tripIdsOfRoute(conn, routeId)
  if (tripIds.length === 0) return
  await markStopTimesDeleted(conn, tripIds)
  await conn.query(`DELETE FROM EditTripsTable WHERE trip_id IN (${sqlList(tripIds)})`)
  await conn.query(`
    INSERT INTO EditTripsTable (row_id, route_id, service_id, trip_id, status)
    SELECT 'del_' || trip_id, route_id, service_id, trip_id, 'deleted' FROM TripsView
    WHERE trip_id IN (${sqlList(tripIds)})
  `)
  await refreshMaterializedTable(conn, "TripsTable")
  notifyEditsChanged()
}

// ------------------------------------------------------------ recheck seeds
// A recheck covers the entities a save touched (gtfs-validation/recheck.ts). A cascade touches more
// than the delete's own id, so the seeds are widened before the writes (the recheck reads the
// relations of its seeds before and after): a deleted route's trips (the stops they visit may now
// be unused, their shapes too), and a deleted stop's parts and pathways (the stations on their
// other ends lose a pathway).

export const routeDeleteSeeds = async (conn: any, routeId: string): Promise<RecheckSeeds> => ({
  routes: [routeId],
  trips: await tripIdsOfRoute(conn, routeId),
})

// A stop and everything below it (a station's platforms, their boarding areas).
export const stopWithPartsSql = (stopIds: readonly string[]) => `
  WITH RECURSIVE parts(stop_id) AS (
    SELECT stop_id FROM StopsView WHERE stop_id IN (${sqlList(stopIds)})
    UNION
    SELECT s.stop_id FROM StopsView s JOIN parts p ON s.parent_station = p.stop_id
  )
  SELECT stop_id FROM parts`

// What a deleted stop part needs is its imported row's id: StopsView drops an imported row when an
// Edit row with the same row_id has status 'deleted', and the export's merge does the same by
// stop_id. The marker copies the imported row (coordinates may be NULL: a generic node or a boarding
// area has none). A part the user added or edited is only an Edit row: that goes. The marker is
// written before the Edit rows are removed, because it reads the row_ids from StopsView.
export const stopPartsDeletedSql = (stopIds: readonly string[]) => ({
  mark: `
    INSERT INTO EditStopTable (row_id, stop_id, stop_name, stop_lat, stop_lon, location_type_name,
                               parent_station, level_id, wheelchair_status, status)
    SELECT CAST(st.row_id AS VARCHAR), st.stop_id, st.stop_name, st.stop_lat, st.stop_lon,
           st.location_type_name, st.parent_station, st.level_id, st.wheelchair_status, 'deleted'
    FROM stops st
    WHERE CAST(st.row_id AS VARCHAR) IN (
      SELECT CAST(row_id AS VARCHAR) FROM StopsView
      WHERE stop_id IN (${sqlList(stopIds)}) AND status IN ('', 'edit')
    )
  `,
  clear: `DELETE FROM EditStopTable
          WHERE stop_id IN (${sqlList(stopIds)}) AND status IN ('new', 'new edit', 'edit')`,
})

export const deleteStopPartsCascade = async (conn: any, stopIds: readonly string[]) => {
  const parts = ids(stopIds)
  if (parts.length === 0) return
  const sql = stopPartsDeletedSql(parts)
  await conn.query(sql.mark)
  await conn.query(sql.clear)
  notifyEditsChanged()
}

// The stops below a stop (children, grandchildren, ...), not the stop itself.
export const partsOfStop = async (conn: any, stopId: string): Promise<string[]> => {
  const own = ids([stopId])
  if (own.length === 0) return []
  const all = ids((await executeQuery(conn, stopWithPartsSql(own))).map((row: any) => row.stop_id))
  return all.filter((id) => id !== own[0])
}

export const pathwaysOfStopsSql = (stopIds: readonly string[]) =>
  `SELECT pathway_id FROM PathwaysView
   WHERE from_stop_id IN (${sqlList(stopIds)}) OR to_stop_id IN (${sqlList(stopIds)})`

export const stopDeleteSeeds = async (
  conn: any,
  stopIds: readonly (string | null | undefined)[],
  parents: readonly (string | null | undefined)[] = [],
): Promise<RecheckSeeds> => {
  const own = ids(stopIds)
  const seeds: RecheckSeeds = { stops: [...own, ...ids(parents)] }
  if (own.length === 0) return seeds
  try {
    const parts = ids(
      (await executeQuery(conn, stopWithPartsSql(own))).map((row: any) => row.stop_id),
    )
    seeds.stops = [...new Set([...parts, ...own, ...ids(parents)])]
    seeds.pathways = ids(
      (await executeQuery(conn, pathwaysOfStopsSql(parts.length ? parts : own))).map(
        (row: any) => row.pathway_id,
      ),
    )
  } catch (error) {
    logger.warn("Could not read the parts and pathways of the deleted stops:", error)
  }
  return seeds
}
