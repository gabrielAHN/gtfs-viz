import { executeQuery, escapeSql, formatSqlValue } from "@/lib/duckdb/QueryHelper"

import {
  insertTableRow,
  deleteEditRow,
  refreshMaterializedTable,
} from "@/lib/duckdb/DataEditing/insertData"
import {
  markCalendarDatesDeleted,
  markStopTimesDeleted,
} from "@/lib/duckdb/DataEditing/deleteCascade"
import { logger } from "@/lib/logger"
import { notifyEditsChanged } from "@/lib/duckdb/DataEditing/editsState"
import type { RecheckSeeds } from "@/lib/gtfs-validation/recheck"
import { markPersistedStopTimeEdits } from "@/lib/tripUtils"
import { queryWithSpatial } from "@/lib/cli/nativeDuckDb"
import { getPathfindingFunctions } from "./pathways/hybridPathfinding"

// The recheck loads on the first save: the route queries here are also used (and tested) without
// the validation modules. Every save here writes Edit tables (calendar, trips, stop_times and the
// delete cascades), so the header reads its has-edits state again as soon as the writes are done,
// before the recheck.
const withRecheck = async <T,>(
  conn: any,
  seeds: RecheckSeeds,
  write: () => Promise<T>,
): Promise<T> =>
  (await import("@/lib/gtfs-validation/recheck")).withRecheck(conn, seeds, async () => {
    try {
      return await write()
    } finally {
      notifyEditsChanged()
    }
  })

export const fetchRouteData = async (props) => {
  const { conn, StationView } = props

  try {
    logger.log(`🔍 Fetching route data for station ${StationView.stop_id}`)

    const functions = await getPathfindingFunctions(conn)

    let query: string
    if (functions.method === "onager_direct") {
      query = `SELECT * FROM get_station_routes_direct('${StationView.stop_id}')`
      logger.log(`  Using Onager direct mode (all-pairs Dijkstra)`)
    } else {
      query = `SELECT * FROM get_station_routes('${StationView.stop_id}')`
      logger.log(`  Using recursive CTE mode (with cache)`)
    }

    const results = await executeQuery(conn, query)

    logger.log(`  ✅ Found ${results.length} routes for station ${StationView.stop_id}`)

    return results
  } catch (error) {
    logger.error("Error executing RouteDataQuery:", error)
    throw error
  }
}

const routeIdListSql = (routeIds: string[]) => {
  return `[${routeIds.map((id) => `'${escapeSql(id)}'`).join(", ")}]`
}

const tableExists = async (conn: any, tableName: string): Promise<boolean> => {
  const rows = await executeQuery(
    conn,
    `SELECT COUNT(*) AS n FROM information_schema.tables WHERE lower(table_name) = lower('${escapeSql(tableName)}')`,
  )
  return Number(rows[0]?.n ?? 0) > 0
}

const loadSpatial = async (conn: any): Promise<void> => {
  if (conn?.__gtfsVizCliNative) return
  try {
    await conn.query("LOAD spatial;")
  } catch {
    await conn.query("INSTALL spatial; LOAD spatial;")
  }
}

// Several maps fill the tables of the separated route lines. They take turns: two at once would insert
// the same lines twice, or empty a table that the other one is reading. Each connection has its own
// turns, because a query never ends if its worker dies, and the next connection must not wait for it.
const turns = new WeakMap<object, Promise<void>>()
const inTurn = <T,>(conn: any, work: () => Promise<T>): Promise<T> => {
  const turn = (turns.get(conn) ?? Promise.resolve()).then(work).finally(() => {
    if (turns.get(conn) === done) turns.delete(conn)
  })
  const done = turn.then(
    () => {},
    () => {},
  )
  turns.set(conn, done)
  return turn
}

const resetCleanupTables = async (conn: any): Promise<void> => {
  try {
    const [{ version: ROUTE_SHAPE_MACRO_VERSION }] = await executeQuery(
      conn,
      "PRAGMA gtfs_route_cache_version",
    )
    await conn.query("PRAGMA gtfs_reset_route_cache")
    await conn.query(
      `INSERT INTO RouteShapeMacroVersion VALUES ('${ROUTE_SHAPE_MACRO_VERSION.replace(/'/g, "")}')`,
    )
  } catch {}
}

export const bandedRouteIds = async (conn: any): Promise<Set<string>> => {
  try {
    const [{ version: ROUTE_SHAPE_MACRO_VERSION }] = await executeQuery(
      conn,
      "PRAGMA gtfs_route_cache_version",
    )
    if (await tableExists(conn, "RouteShapeMacroVersion")) {
      const v = await executeQuery(conn, "SELECT version FROM RouteShapeMacroVersion LIMIT 1")
      if (String(v[0]?.version ?? "") !== ROUTE_SHAPE_MACRO_VERSION) {
        await resetCleanupTables(conn)
        return new Set()
      }
    } else {
      if (!(await tableExists(conn, "RouteShapeBandsTable"))) {
        await resetCleanupTables(conn)
        return new Set()
      }
      const rows = await executeQuery(
        conn,
        "SELECT route_id, MIN(turn_radius) AS r FROM RouteShapeBandsTable GROUP BY route_id",
      )
      await conn.query("PRAGMA gtfs_prepare_route_cache")
      await conn.query(
        `INSERT INTO RouteShapeMacroVersion VALUES ('${ROUTE_SHAPE_MACRO_VERSION.replace(/'/g, "")}')`,
      )
      return new Set(rows.map((r: any) => String(r.route_id)))
    }
    const rows = await executeQuery(
      conn,
      "SELECT route_id, MIN(turn_radius) AS r FROM RouteShapeBandsTable GROUP BY route_id",
    )
    return new Set(rows.map((r: any) => String(r.route_id)))
  } catch {
    await resetCleanupTables(conn)
    return new Set()
  }
}

export const routeShapeLanesReady = async (conn: any): Promise<boolean> => {
  try {
    const rows = await executeQuery(conn, "SELECT COUNT(*) AS n FROM RouteShapeLanesTable")
    return Number(rows[0]?.n ?? 0) > 0
  } catch {
    return false
  }
}

export const prepareRouteShapeLanes = async (
  conn: any,
  onStep?: (done: number, total: number) => void,
): Promise<boolean> => {
  try {
    await loadSpatial(conn)
    const [{ version: ROUTE_SHAPE_MACRO_VERSION }] = await executeQuery(
      conn,
      "PRAGMA gtfs_route_cache_version",
    )
    await conn.query("PRAGMA gtfs_prepare_route_cache")
    await conn.query("DELETE FROM RouteShapeLanesTable")
    await conn.query("DELETE FROM RouteShapeBandsTable")
    await conn.query("DELETE FROM RouteShapeMacroVersion")
    await conn.query(
      `INSERT INTO RouteShapeMacroVersion VALUES ('${ROUTE_SHAPE_MACRO_VERSION.replace(/'/g, "")}')`,
    )
    const groups = [
      "prepare_route_shape_lanes_rail",
      "prepare_route_shape_lanes_bus",
      "prepare_route_shape_lanes_other",
    ]
    for (let i = 0; i < groups.length; i++) {
      await queryWithSpatial(conn, `INSERT INTO RouteShapeLanesTable SELECT * FROM ${groups[i]}()`)
      onStep?.(i + 1, groups.length)
    }
    return true
  } catch (error) {
    logger.warn("Route line cleanup unavailable, using raw shapes:", error)
    return false
  }
}

// Laying out the lanes of a feed takes some seconds if it is large. All other turns are short.
const layOuts = new WeakMap<object, Promise<boolean>>()

/**
 * The routes whose separated lines are finished, or null if the lanes of the feed are not laid out yet.
 * This does not wait while another map lays them out, so that a map can have its plain lines.
 */
export const finishedRouteLanes = async (
  conn: any,
  routeIds: string[],
): Promise<Set<string> | null> => {
  if (layOuts.has(conn)) return null
  return inTurn(conn, async () => {
    const finished = await bandedRouteIds(conn)
    if (routeIds.every((id) => finished.has(id))) return finished
    return (await routeShapeLanesReady(conn)) ? finished : null
  })
}

/** Lays out the lanes of all routes if that is not done yet. Returns null if it is not possible. */
export const layOutRouteLanes = async (
  conn: any,
  routeIds: string[],
  onStep?: (done: number, total: number) => void,
): Promise<Set<string> | null> => {
  const finished = await finishedRouteLanes(conn, routeIds)
  if (finished) return finished
  // Maps that ask at the same time share one layout.
  let layOut = layOuts.get(conn)
  if (!layOut) {
    layOut = inTurn(conn, () => prepareRouteShapeLanes(conn, onStep)).finally(() =>
      layOuts.delete(conn),
    )
    layOuts.set(conn, layOut)
  }
  return (await layOut) ? new Set<string>() : null
}

export const finishRouteShapeBands = (conn: any, routeIds: string[]): Promise<void> =>
  inTurn(conn, async () => {
    if (routeIds.length === 0) return
    const rows = await executeQuery(
      conn,
      `SELECT DISTINCT route_id FROM RouteShapeBandsTable
       WHERE route_id IN (SELECT unnest(${routeIdListSql(routeIds)}))`,
    )
    const finished = new Set(rows.map((row: any) => String(row.route_id)))
    const missing = routeIds.filter((id) => !finished.has(id))
    if (missing.length === 0) return
    await queryWithSpatial(
      conn,
      `INSERT INTO RouteShapeBandsTable SELECT * FROM finish_route_shape_bands(${routeIdListSql(missing)})`,
    )
  })

export const fetchServiceRoutesData = async (conn: any) => {
  return executeQuery(conn, "SELECT * FROM RoutesTable")
}

export const fetchServiceRouteInfoData = async (conn: any, routeId: string) => {
  return (
    await executeQuery(conn, `SELECT * FROM RoutesTable WHERE route_id = '${escapeSql(routeId)}'`)
  )[0]
}

export const fetchServiceRouteTripsData = async (conn: any, routeId: string) => {
  return executeQuery(
    conn,
    `
      SELECT route_id, service_id, trip_id, trip_headsign, trip_short_name,
             direction_id, block_id, shape_id, wheelchair_accessible, bikes_allowed
      FROM TripsView
      WHERE route_id = '${escapeSql(routeId)}'
      ORDER BY trip_id
    `,
  )
}

const ensureServiceTables = async (conn: any) => {
  await conn.query("PRAGMA gtfs_empty_calendar")
  await conn.query("PRAGMA gtfs_empty_calendar_dates")
}

export const fetchServiceRouteServicesData = async (conn: any, routeId: string) => {
  try {
    await ensureServiceTables(conn)
  } catch {
    /* tables may already exist */
  }
  return executeQuery(
    conn,
    `
      WITH route_services AS (
        SELECT route_id, service_id, COUNT(DISTINCT trip_id) AS trip_count,
               COUNT(DISTINCT shape_id) AS shape_count,
               COUNT(DISTINCT block_id) AS block_count,
               COUNT(DISTINCT trip_headsign) AS headsign_count
        FROM TripsView
        WHERE route_id = '${escapeSql(routeId)}'
          AND service_id IS NOT NULL AND service_id != ''
        GROUP BY route_id, service_id
      ),
      all_services AS (
        SELECT rs.route_id, rs.service_id, rs.trip_count, rs.shape_count, rs.block_count, rs.headsign_count
        FROM route_services rs
        UNION ALL
        SELECT '${escapeSql(routeId)}' AS route_id, cv.service_id, 0 AS trip_count, 0 AS shape_count, 0 AS block_count, 0 AS headsign_count
        FROM CalendarView cv
        WHERE cv.status IN ('new', 'new edit')
          AND NOT EXISTS (SELECT 1 FROM route_services rs WHERE rs.service_id = cv.service_id)
      ),
      date_summary AS (
        SELECT service_id,
               SUM(CASE WHEN exception_type = 1 THEN 1 ELSE 0 END) AS added_dates,
               SUM(CASE WHEN exception_type = 2 THEN 1 ELSE 0 END) AS removed_dates,
               MIN(date) AS first_exception_date,
               MAX(date) AS last_exception_date,
               STRING_AGG(date, ',') FILTER (WHERE exception_type = 1) AS added_exception_dates,
               STRING_AGG(date, ',') FILTER (WHERE exception_type = 2) AS removed_exception_dates
        FROM calendar_dates
        GROUP BY service_id
      )
      SELECT rs.route_id, rs.service_id, rs.trip_count, rs.shape_count,
             rs.block_count, rs.headsign_count,
             COALESCE(c.monday, 0) AS monday,
             COALESCE(c.tuesday, 0) AS tuesday,
             COALESCE(c.wednesday, 0) AS wednesday,
             COALESCE(c.thursday, 0) AS thursday,
             COALESCE(c.friday, 0) AS friday,
             COALESCE(c.saturday, 0) AS saturday,
             COALESCE(c.sunday, 0) AS sunday,
             c.start_date, c.end_date,
             COALESCE(ds.added_dates, 0) AS added_dates,
             COALESCE(ds.removed_dates, 0) AS removed_dates,
             ds.first_exception_date,
             ds.last_exception_date,
             ds.added_exception_dates,
             ds.removed_exception_dates
      FROM all_services rs
      LEFT JOIN CalendarView c ON c.service_id = rs.service_id
      LEFT JOIN date_summary ds ON ds.service_id = rs.service_id
      ORDER BY rs.service_id
    `,
  )
}

// One service by id, whether or not a trip (or a route) uses it: the columns of the services table
// (fetchServiceRouteServicesData) without a route, and the number of trips and of routes that use it.
// null when the feed has no such service in calendar.txt or calendar_dates.txt.
export const fetchServiceByIdData = async (conn: any, serviceId: string) => {
  try {
    await ensureServiceTables(conn)
  } catch {
    /* tables may already exist */
  }
  const rows = await executeQuery(
    conn,
    `
      WITH date_summary AS (
        SELECT service_id,
               SUM(CASE WHEN exception_type = 1 THEN 1 ELSE 0 END) AS added_dates,
               SUM(CASE WHEN exception_type = 2 THEN 1 ELSE 0 END) AS removed_dates,
               MIN(date) AS first_exception_date,
               MAX(date) AS last_exception_date,
               STRING_AGG(date, ',') FILTER (WHERE exception_type = 1) AS added_exception_dates,
               STRING_AGG(date, ',') FILTER (WHERE exception_type = 2) AS removed_exception_dates
        FROM calendar_dates
        WHERE service_id = '${escapeSql(serviceId)}'
        GROUP BY service_id
      ),
      usage AS (
        SELECT COUNT(DISTINCT trip_id) AS trip_count, COUNT(DISTINCT route_id) AS route_count
        FROM TripsView
        WHERE service_id = '${escapeSql(serviceId)}'
      )
      SELECT '${escapeSql(serviceId)}' AS service_id,
             usage.trip_count, usage.route_count,
             COALESCE(c.monday, 0) AS monday,
             COALESCE(c.tuesday, 0) AS tuesday,
             COALESCE(c.wednesday, 0) AS wednesday,
             COALESCE(c.thursday, 0) AS thursday,
             COALESCE(c.friday, 0) AS friday,
             COALESCE(c.saturday, 0) AS saturday,
             COALESCE(c.sunday, 0) AS sunday,
             c.start_date, c.end_date,
             COALESCE(ds.added_dates, 0) AS added_dates,
             COALESCE(ds.removed_dates, 0) AS removed_dates,
             ds.first_exception_date,
             ds.last_exception_date,
             ds.added_exception_dates,
             ds.removed_exception_dates,
             (c.service_id IS NOT NULL OR ds.service_id IS NOT NULL) AS found
      FROM usage
      LEFT JOIN CalendarView c ON c.service_id = '${escapeSql(serviceId)}'
      LEFT JOIN date_summary ds ON ds.service_id = '${escapeSql(serviceId)}'
      LIMIT 1
    `,
  )
  const row = rows[0]
  return row && row.found ? row : null
}

export const fetchServiceRouteTripsForServiceData = async (
  conn: any,
  routeId: string,
  serviceId: string,
) => {
  return executeQuery(
    conn,
    `
      WITH parsed_stop_times AS (
        SELECT trip_id,
               NULLIF(arrival_time, '') AS arrival_time,
               NULLIF(departure_time, '') AS departure_time,
               CASE WHEN NULLIF(departure_time, '') IS NULL THEN NULL
                    ELSE COALESCE(TRY_CAST(SPLIT_PART(departure_time, ':', 1) AS INTEGER), 0) * 3600
                       + COALESCE(TRY_CAST(SPLIT_PART(departure_time, ':', 2) AS INTEGER), 0) * 60
                       + COALESCE(TRY_CAST(SPLIT_PART(departure_time, ':', 3) AS INTEGER), 0) END AS departure_seconds,
               CASE WHEN NULLIF(arrival_time, '') IS NULL THEN NULL
                    ELSE COALESCE(TRY_CAST(SPLIT_PART(arrival_time, ':', 1) AS INTEGER), 0) * 3600
                       + COALESCE(TRY_CAST(SPLIT_PART(arrival_time, ':', 2) AS INTEGER), 0) * 60
                       + COALESCE(TRY_CAST(SPLIT_PART(arrival_time, ':', 3) AS INTEGER), 0) END AS arrival_seconds
        FROM stop_times
        WHERE trip_id IS NOT NULL AND trip_id != ''
      ),
      trip_times AS (
        SELECT trip_id,
               MIN(departure_time) AS first_departure_time,
               MAX(arrival_time) AS last_arrival_time,
               MIN(departure_seconds) AS first_departure_seconds,
               MAX(arrival_seconds) AS last_arrival_seconds
        FROM parsed_stop_times
        GROUP BY trip_id
      )
      SELECT t.route_id, t.service_id, t.trip_id, t.trip_headsign, t.trip_short_name,
             t.direction_id, t.block_id, t.shape_id, t.wheelchair_accessible, t.bikes_allowed,
             tt.first_departure_time, tt.last_arrival_time,
             tt.first_departure_seconds, tt.last_arrival_seconds
      FROM TripsView t
      LEFT JOIN trip_times tt ON tt.trip_id = t.trip_id
      WHERE t.route_id = '${escapeSql(routeId)}'
        AND t.service_id = '${escapeSql(serviceId)}'
      ORDER BY COALESCE(tt.first_departure_seconds, 2147483647), t.trip_id
    `,
  )
}

export const fetchServiceTripStopTimesData = async (conn: any, tripId: string) => {
  const tid = escapeSql(tripId)
  const currentStops = await executeQuery(
    conn,
    `
      SELECT st.trip_id, st.stop_sequence, st.arrival_time, st.departure_time,
             st.stop_id, sv.stop_name, sv.location_type_name, sv.parent_station,
             COALESCE(station.stop_name, sv.stop_name) AS station_name,
             st.stop_headsign, st.pickup_type, st.drop_off_type, st.shape_dist_traveled,
             sv.stop_lat, sv.stop_lon, st.status
      FROM StopTimesView st
      LEFT JOIN StopsView sv ON sv.stop_id = st.stop_id
      LEFT JOIN StopsView station
        ON station.stop_id = COALESCE(NULLIF(sv.parent_station, ''), sv.stop_id)
       AND station.location_type_name = 'Station'
      WHERE st.trip_id = '${tid}'
      ORDER BY st.stop_sequence, st.arrival_time, st.departure_time, st.stop_id
    `,
  )
  if (
    !currentStops.some(
      (stop) => stop.status === "new" || stop.status === "new edit" || stop.status === "edit",
    )
  ) {
    return currentStops
  }
  const originalStops = await executeQuery(
    conn,
    `
      SELECT trip_id, stop_sequence, arrival_time, departure_time, stop_id,
             stop_headsign, pickup_type, drop_off_type, shape_dist_traveled
      FROM stop_times
      WHERE trip_id = '${tid}'
      ORDER BY stop_sequence, arrival_time, departure_time, stop_id
    `,
  )
  let stopsWithMetadata = currentStops
  try {
    const [rerouteMetadata] = await executeQuery(
      conn,
      `SELECT edit_type, edit_from_stop_name, edit_to_stop_name
       FROM EditStopTimesTable
       WHERE trip_id = '${tid}' AND edit_type = 'reroute'
       LIMIT 1`,
    )
    if (rerouteMetadata) {
      stopsWithMetadata = currentStops.map((stop) => ({ ...stop, ...rerouteMetadata }))
    }
  } catch {
    stopsWithMetadata = currentStops
  }
  return markPersistedStopTimeEdits(stopsWithMetadata, originalStops)
}

export const fetchAllTripsData = async (conn: any) => {
  return executeQuery(conn, "SELECT * FROM TripsTable")
}

const saveCalendarEditWrites = async (
  conn: any,
  data: {
    service_id: string
    monday: number
    tuesday: number
    wednesday: number
    thursday: number
    friday: number
    saturday: number
    sunday: number
    start_date: string
    end_date: string
  },
  isNew: boolean,
) => {
  const id = data.service_id.replace(/'/g, "''")
  let status = "new"
  if (!isNew) {
    // Check if this was a previously added new service
    const existing = await executeQuery(
      conn,
      `SELECT status FROM EditCalendarTable WHERE service_id = '${id}'`,
    )
    const prevStatus = existing.length > 0 ? String(existing[0].status) : null
    status = prevStatus === "new" ? "new edit" : "edit"
    await conn.query(`DELETE FROM EditCalendarTable WHERE service_id = '${id}'`)
  }
  const mon = Number(data.monday) || 0
  const tue = Number(data.tuesday) || 0
  const wed = Number(data.wednesday) || 0
  const thu = Number(data.thursday) || 0
  const fri = Number(data.friday) || 0
  const sat = Number(data.saturday) || 0
  const sun = Number(data.sunday) || 0
  await conn.query(`
    INSERT INTO EditCalendarTable (row_id, service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date, status)
    VALUES ('edit_${id}', '${id}', ${mon}, ${tue}, ${wed}, ${thu},
            ${fri}, ${sat}, ${sun}, '${(data.start_date || "").replace(/'/g, "''")}', '${(data.end_date || "").replace(/'/g, "''")}', '${status}')
  `)
  await refreshMaterializedTable(conn, "CalendarTable")
}

const deleteCalendarWrites = async (conn: any, serviceId: string) => {
  const id = serviceId.replace(/'/g, "''")
  await conn.query(`DELETE FROM EditCalendarTable WHERE service_id = '${id}'`)
  await conn.query(`INSERT INTO EditCalendarTable (row_id, service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date, status)
    VALUES ('del_${id}', '${id}', 0, 0, 0, 0, 0, 0, 0, '', '', 'deleted')`)
  await refreshMaterializedTable(conn, "CalendarTable")
}

const saveTripEditWrites = async (
  conn: any,
  data: {
    trip_id: string
    route_id: string
    service_id: string
    trip_headsign?: string
    direction_id?: number
    shape_id?: string
  },
  isNew: boolean,
) => {
  const tid = data.trip_id.replace(/'/g, "''")
  let status = "new"
  // The trip form edits the headsign, direction and shape; the trip's other columns are kept as the
  // trip has them now (its earlier edit, else the imported row), not written as NULL.
  let kept: Record<string, unknown> = {}
  if (!isNew) {
    const existing = await executeQuery(
      conn,
      `SELECT status, trip_short_name, block_id, wheelchair_accessible, bikes_allowed
       FROM EditTripsTable WHERE trip_id = '${tid}'`,
    )
    const prevStatus = existing.length > 0 ? String(existing[0].status) : null
    status = prevStatus === "new" ? "new edit" : "edit"
    if (existing.length > 0 && prevStatus !== "deleted") {
      kept = existing[0]
    } else {
      const imported = await executeQuery(
        conn,
        `SELECT trip_short_name, block_id, wheelchair_accessible, bikes_allowed
         FROM trips WHERE trip_id = '${tid}'`,
      )
      kept = imported[0] ?? {}
    }
    await conn.query(`DELETE FROM EditTripsTable WHERE trip_id = '${tid}'`)
  }
  const keep = (column: string) => formatSqlValue(kept[column] ?? null)
  await conn.query(`
    INSERT INTO EditTripsTable (row_id, route_id, service_id, trip_id, trip_headsign, trip_short_name, direction_id, block_id, shape_id, wheelchair_accessible, bikes_allowed, status)
    VALUES ('edit_${tid}', '${data.route_id.replace(/'/g, "''")}', '${data.service_id.replace(/'/g, "''")}', '${tid}',
            ${data.trip_headsign ? `'${data.trip_headsign.replace(/'/g, "''")}'` : "NULL"},
            ${keep("trip_short_name")}, ${data.direction_id != null ? Number(data.direction_id) : "NULL"}, ${keep("block_id")}, ${data.shape_id ? `'${data.shape_id.replace(/'/g, "''")}'` : "NULL"},
            ${keep("wheelchair_accessible")}, ${keep("bikes_allowed")}, '${status}')
  `)
  await refreshMaterializedTable(conn, "TripsTable")
}

const deleteTripWrites = async (conn: any, tripId: string) => {
  const tid = tripId.replace(/'/g, "''")
  await conn.query(`DELETE FROM EditTripsTable WHERE trip_id = '${tid}'`)
  await conn.query(`INSERT INTO EditTripsTable (row_id, route_id, service_id, trip_id, status)
    VALUES ('del_${tid}', '', '', '${tid}', 'deleted')`)
  await refreshMaterializedTable(conn, "TripsTable")
}

export const fetchTripsTimeBounds = async (conn: any) => {
  const rows = await executeQuery(conn, "SELECT * FROM get_trips_time_bounds()")
  const row = rows[0]
  if (!row || row.min_time == null || row.max_time == null) return null
  return { minTime: Number(row.min_time), maxTime: Number(row.max_time) }
}

const saveStopTimesEditsWrites = async (
  conn: any,
  tripId: string,
  stops: Array<{
    stop_sequence: number
    stop_id?: string
    arrival_time?: string
    departure_time?: string
    stop_headsign?: string
    pickup_type?: number
    drop_off_type?: number
    shape_dist_traveled?: number
  }>,
  rerouteMetadata?: {
    edit_source_trip_id: string
    edit_from_stop_name: string
    edit_to_stop_name: string
  },
) => {
  const tid = escapeSql(tripId)
  let preservedRerouteMetadata: Record<string, any> | undefined
  let hasOtherPendingEdits = false
  if (rerouteMetadata) {
    const rows = await executeQuery(
      conn,
      `SELECT COUNT(*) AS count
       FROM EditStopTimesTable
       WHERE trip_id = '${tid}' AND (edit_type IS NULL OR edit_type <> 'reroute')`,
    )
    hasOtherPendingEdits = Number(rows[0]?.count ?? 0) > 0
  } else {
    try {
      const rows = await executeQuery(
        conn,
        `SELECT edit_source_trip_id, edit_from_stop_name, edit_to_stop_name
         FROM EditStopTimesTable
         WHERE trip_id = '${tid}' AND edit_type = 'reroute'
         LIMIT 1`,
      )
      preservedRerouteMetadata = rows[0]
    } catch {
      preservedRerouteMetadata = undefined
    }
  }
  // Clear previous edits for this trip
  await deleteEditRow({
    conn,
    table: "EditStopTimesTable",
    column: "trip_id",
    formData: { trip_id: tripId },
  })

  // Get original stop times to compare
  const origRows = await executeQuery(
    conn,
    `SELECT row_id, stop_id, stop_sequence, arrival_time, departure_time FROM stop_times WHERE trip_id = '${escapeSql(tripId)}' ORDER BY stop_sequence`,
  )

  // Check if anything actually changed
  let hasChanges = origRows.length !== stops.length
  if (!hasChanges) {
    for (let i = 0; i < stops.length; i++) {
      const orig = origRows[i]
      const cur = stops[i]
      if (
        String(orig.stop_id || "") !== (cur.stop_id || "") ||
        String(orig.arrival_time || "") !== (cur.arrival_time || "") ||
        String(orig.departure_time || "") !== (cur.departure_time || "")
      ) {
        hasChanges = true
        break
      }
    }
  }
  if (!hasChanges) return

  // Determine per-stop status using multiset matching
  const origIdCounts = new Map<string, number>()
  for (const r of origRows)
    origIdCounts.set(String(r.stop_id || ""), (origIdCounts.get(String(r.stop_id || "")) || 0) + 1)
  const usedCounts = new Map<string, number>()

  for (const s of stops) {
    const id = s.stop_id || ""
    const used = usedCounts.get(id) || 0
    const isNew = used >= (origIdCounts.get(id) || 0)
    usedCounts.set(id, used + 1)

    await insertTableRow({
      conn,
      table: "EditStopTimesTable",
      formData: {
        row_id: `edit_${tripId}_${s.stop_sequence}`,
        trip_id: tripId,
        stop_sequence: s.stop_sequence,
        stop_id: s.stop_id || "",
        arrival_time: s.arrival_time || "",
        departure_time: s.departure_time || "",
        stop_headsign: s.stop_headsign || null,
        pickup_type: s.pickup_type ?? null,
        drop_off_type: s.drop_off_type ?? null,
        shape_dist_traveled: s.shape_dist_traveled ?? null,
        status: isNew ? "new" : "new edit",
      },
    })
  }

  // Insert 'deleted' rows for removed original stops
  const newIdCounts = new Map<string, number>()
  for (const s of stops)
    newIdCounts.set(s.stop_id || "", (newIdCounts.get(s.stop_id || "") || 0) + 1)
  const toDelete = new Map<string, number>()
  for (const [id, origCount] of origIdCounts) {
    const diff = origCount - (newIdCounts.get(id) || 0)
    if (diff > 0) toDelete.set(id, diff)
  }
  for (const r of origRows) {
    const id = String(r.stop_id || "")
    const left = toDelete.get(id) || 0
    if (left > 0) {
      toDelete.set(id, left - 1)
      await insertTableRow({
        conn,
        table: "EditStopTimesTable",
        formData: {
          row_id: String(r.row_id),
          trip_id: tripId,
          stop_sequence: Number(r.stop_sequence),
          stop_id: id,
          arrival_time: String(r.arrival_time || ""),
          departure_time: String(r.departure_time || ""),
          status: "deleted",
        },
      })
    }
  }

  const appliedRerouteMetadata = rerouteMetadata ?? preservedRerouteMetadata
  if (appliedRerouteMetadata) {
    const metadataTarget =
      rerouteMetadata && !hasOtherPendingEdits
        ? `trip_id = '${tid}'`
        : `row_id = (
          SELECT row_id
          FROM EditStopTimesTable
          WHERE trip_id = '${tid}' AND status IN ('new', 'edit', 'new edit')
          ORDER BY stop_sequence
          LIMIT 1
        )`
    await conn.query(`
      UPDATE EditStopTimesTable
      SET edit_type = 'reroute',
          edit_source_trip_id = '${escapeSql(String(appliedRerouteMetadata.edit_source_trip_id || ""))}',
          edit_from_stop_name = '${escapeSql(String(appliedRerouteMetadata.edit_from_stop_name || ""))}',
          edit_to_stop_name = '${escapeSql(String(appliedRerouteMetadata.edit_to_stop_name || ""))}'
      WHERE ${metadataTarget}
    `)
  }

  // Refresh materialized tables that depend on stop times
  await refreshMaterializedTable(conn, "TripsTable")
}

export const fetchServiceRouteStationsData = async (conn: any, routeId: string) => {
  return executeQuery(conn, `SELECT * FROM get_route_stations('${escapeSql(routeId)}')`)
}

export const fetchServiceRouteStopsData = async (conn: any, routeIds: string[]) => {
  if (routeIds.length === 0) return []
  if (routeIds.length > 25) {
    return executeQuery(
      conn,
      "SELECT * FROM RouteStopsTable ORDER BY route_id, stop_sequence, stop_name, stop_id",
    )
  }
  return executeQuery(conn, `SELECT * FROM get_route_stops_for_routes(${routeIdListSql(routeIds)})`)
}

export const fetchFitZoom = async (
  conn: any,
  minLon: number,
  maxLon: number,
  minLat: number,
  maxLat: number,
) => {
  const result = await conn.query(
    `SELECT fit_zoom(${minLon}, ${maxLon}, ${minLat}, ${maxLat}) AS zoom`,
  )
  const row = result.toArray()[0]
  return Number(row?.zoom ?? row?.toJSON?.()?.zoom ?? 10)
}

const boundsRowToFit = (rawRow: any) => {
  const row = rawRow?.toJSON?.() ?? rawRow
  if (!row || row.min_lon == null) return null
  const minLon = Number(row.min_lon)
  const maxLon = Number(row.max_lon)
  const minLat = Number(row.min_lat)
  const maxLat = Number(row.max_lat)
  const centerLon = Number(row.center_lon)
  const centerLat = Number(row.center_lat)
  const zoom = Number(row.zoom)
  if (
    !Number.isFinite(minLon) ||
    !Number.isFinite(maxLon) ||
    !Number.isFinite(minLat) ||
    !Number.isFinite(maxLat) ||
    !Number.isFinite(centerLon) ||
    !Number.isFinite(centerLat) ||
    !Number.isFinite(zoom)
  )
    return null
  return {
    boundBox: [
      [minLon, minLat],
      [maxLon, maxLat],
    ] as [[number, number], [number, number]],
    viewState: {
      longitude: centerLon,
      latitude: centerLat,
      zoom,
      pitch: 0,
      bearing: 0,
      transitionDuration: 0,
    },
  }
}

export const fetchStationsMapBounds = async (conn: any) => {
  const rows = await executeQuery(conn, "SELECT * FROM get_stations_map_bounds()")
  return boundsRowToFit(rows[0])
}

export const fetchStopsMapBounds = async (conn: any) => {
  const rows = await executeQuery(conn, "SELECT * FROM get_stops_map_bounds()")
  return boundsRowToFit(rows[0])
}

export const fetchRouteMapBounds = async (conn: any, routeIds: string[]) => {
  if (routeIds.length === 0) return null
  if (routeIds.length > 200) {
    const rows = await executeQuery(conn, "SELECT * FROM get_all_shapes_map_bounds()")
    return boundsRowToFit(rows[0])
  }
  const rows = await executeQuery(
    conn,
    `SELECT * FROM get_route_map_bounds(${routeIdListSql(routeIds)})`,
  )
  return boundsRowToFit(rows[0])
}

export const fetchServiceRouteShapesData = async (
  conn: any,
  routeIds: string[],
  options?: {
    routeTypes?: string[]
    offset?: boolean
  },
) => {
  if (routeIds.length === 0) return []

  const isLargeSet = routeIds.length > 200
  const maxPointsPerShape = isLargeSet
    ? 300
    : routeIds.length > 50
      ? 400
      : routeIds.length > 10
        ? 600
        : 900

  if (options?.offset) {
    const routeFilter = isLargeSet
      ? options?.routeTypes && options.routeTypes.length > 0
        ? `r.route_type_name IN (${options.routeTypes.map((t) => `'${escapeSql(t)}'`).join(", ")})`
        : "TRUE"
      : `b.route_id IN (SELECT unnest(${routeIdListSql(routeIds)}))`
    const bandedQuery = (source: string) => `
      WITH banded AS (
        SELECT b.route_id, r.route_name, r.route_color_hex, r.route_text_color_hex,
               r.route_type_name, b.shape_id, b.shape_pt_lat, b.shape_pt_lon,
               b.shape_pt_sequence, NULL::DOUBLE AS shape_dist_traveled,
               b.band_index, b.band_count, b.slot, b.turn_radius,
               ROW_NUMBER() OVER (
                 PARTITION BY b.route_id, b.shape_id ORDER BY b.shape_pt_sequence
               ) AS point_index,
               COUNT(*) OVER (PARTITION BY b.route_id, b.shape_id) AS point_count
        FROM ${source} b
        JOIN RoutesView r ON r.route_id = b.route_id
        WHERE ${routeFilter}
      )
      SELECT route_id, route_name, route_color_hex, route_text_color_hex,
             route_type_name, shape_id, shape_pt_lat, shape_pt_lon,
             shape_pt_sequence, shape_dist_traveled, band_index, band_count, slot, turn_radius
      FROM banded
      ${
        isLargeSet
          ? `WHERE point_count <= ${maxPointsPerShape}
         OR point_index = 1
         OR point_index = point_count
         OR ((point_index - 1) % GREATEST(1, CAST(CEIL(point_count / ${maxPointsPerShape}.0) AS INTEGER))) = 0`
          : ""
      }
      ORDER BY route_id, shape_id, shape_pt_sequence
    `
    try {
      const rows = await executeQuery(conn, bandedQuery("RouteShapeBandsTable"))
      if (rows.length > 0) return rows
    } catch {}
  }

  // For large sets, skip route ID list and filter by route type in SQL
  let routeShapesCte: string
  if (isLargeSet) {
    const typeFilter =
      options?.routeTypes && options.routeTypes.length > 0
        ? `AND r.route_type_name IN (${options.routeTypes.map((t) => `'${escapeSql(t)}'`).join(", ")})`
        : ""
    routeShapesCte = `
      all_route_shapes AS (
        SELECT t.route_id, t.shape_id, COUNT(*) as pt_count,
               ROW_NUMBER() OVER (PARTITION BY t.route_id ORDER BY COUNT(*) DESC) as rn
        FROM (
          SELECT DISTINCT tv.route_id, tv.shape_id
          FROM TripsView tv
          JOIN RoutesView r ON r.route_id = tv.route_id
          WHERE tv.shape_id IS NOT NULL AND tv.shape_id != '' ${typeFilter}
        ) t
        JOIN shapes s ON s.shape_id = t.shape_id
        GROUP BY t.route_id, t.shape_id
      ),
      route_shapes AS (
        SELECT route_id, shape_id FROM all_route_shapes WHERE rn = 1
      )`
  } else {
    routeShapesCte = `
      requested_routes AS (
        SELECT unnest(${routeIdListSql(routeIds)}) AS route_id
      ),
      route_shapes AS (
        SELECT DISTINCT tv.route_id, tv.shape_id
        FROM TripsView tv
        JOIN requested_routes rr ON rr.route_id = tv.route_id
        WHERE tv.shape_id IS NOT NULL AND tv.shape_id != ''
      )`
  }

  return executeQuery(
    conn,
    `
      WITH ${routeShapesCte},
      shape_points AS (
        SELECT rs.route_id, r.route_name, r.route_color_hex, r.route_text_color_hex,
               r.route_type_name, rs.shape_id, s.shape_pt_lat, s.shape_pt_lon,
               s.shape_pt_sequence, s.shape_dist_traveled,
               ROW_NUMBER() OVER (
                 PARTITION BY rs.route_id, rs.shape_id
                 ORDER BY s.shape_pt_sequence
               ) AS point_index,
               COUNT(*) OVER (PARTITION BY rs.route_id, rs.shape_id) AS point_count
        FROM route_shapes rs
        JOIN RoutesView r ON r.route_id = rs.route_id
        JOIN shapes s ON s.shape_id = rs.shape_id
        WHERE s.shape_pt_lat IS NOT NULL AND s.shape_pt_lon IS NOT NULL
      )
      SELECT route_id, route_name, route_color_hex, route_text_color_hex,
             route_type_name, shape_id, shape_pt_lat, shape_pt_lon,
             shape_pt_sequence, shape_dist_traveled
      FROM shape_points
      WHERE point_count <= ${maxPointsPerShape}
         OR point_index = 1
         OR point_index = point_count
         OR ((point_index - 1) % GREATEST(1, CAST(CEIL(point_count / ${maxPointsPerShape}.0) AS INTEGER))) = 0
      ORDER BY route_id, shape_id, shape_pt_sequence
    `,
  )
}

export type ShapePathRecord = {
  route_id: string
  shape_id: string
  route_name?: string
  route_color_hex?: string
  route_text_color_hex?: string
  route_type_name?: string
  band_count: number | null
  lons: Float64Array
  lats: Float64Array
  slots: Float32Array | null
  turnRadii: Float32Array | null
  bandCounts: Float32Array | null
  bundles: Float32Array | null
}

const toFloat64 = (v: any): Float64Array => {
  if (v instanceof Float64Array) return v
  if (v && typeof v.toArray === "function") {
    const a = v.toArray()
    return a instanceof Float64Array ? a : Float64Array.from(a, Number)
  }
  return Float64Array.from(Array.isArray(v) ? v : [], Number)
}

const toFloat32 = (v: any): Float32Array => {
  if (v instanceof Float32Array) return v
  if (v && typeof v.toArray === "function") {
    const a = v.toArray()
    return a instanceof Float32Array ? a : Float32Array.from(a, Number)
  }
  return Float32Array.from(Array.isArray(v) ? v : [], Number)
}

export const fetchRouteShapePaths = async (
  conn: any,
  routeIds: string[],
  options?: { offset?: boolean },
): Promise<ShapePathRecord[]> => {
  if (routeIds.length === 0) return []
  const maxPointsPerShape = routeIds.length > 50 ? 400 : routeIds.length > 10 ? 600 : 900
  // Bands made by an older extension have no `bundle` column.
  const bandedSql = (idList: string) => `
    WITH bands AS (
      SELECT * FROM RouteShapeBandsTable
      UNION ALL BY NAME
      SELECT NULL::FLOAT AS bundle WHERE false
    )
    SELECT b.route_id, b.shape_id, r.route_name, r.route_color_hex, r.route_text_color_hex,
           r.route_type_name, MAX(b.band_count) AS band_count,
           list(b.shape_pt_lon ORDER BY b.shape_pt_sequence) AS lons,
           list(b.shape_pt_lat ORDER BY b.shape_pt_sequence) AS lats,
           list(COALESCE(b.slot, b.band_index - (b.band_count - 1) / 2.0)
                ORDER BY b.shape_pt_sequence) AS slots,
           list(COALESCE(b.turn_radius, 5000.0) ORDER BY b.shape_pt_sequence) AS turn_radii,
           list(COALESCE(b.band_count, 1) ORDER BY b.shape_pt_sequence) AS band_counts,
           CASE WHEN COUNT(b.bundle) = COUNT(*)
                THEN list(b.bundle ORDER BY b.shape_pt_sequence) END AS bundles
    FROM bands b
    JOIN RoutesView r ON r.route_id = b.route_id
    WHERE b.route_id IN (SELECT unnest(${idList}))
      AND b.shape_pt_lat IS NOT NULL AND b.shape_pt_lon IS NOT NULL
    GROUP BY 1, 2, 3, 4, 5, 6
    ORDER BY 1, 2`
  const rawSql = (idList: string) => `
    WITH requested_routes AS (SELECT unnest(${idList}) AS route_id),
    route_shapes AS (
      SELECT DISTINCT tv.route_id, tv.shape_id
      FROM TripsView tv
      JOIN requested_routes rr ON rr.route_id = tv.route_id
      WHERE tv.shape_id IS NOT NULL AND tv.shape_id != ''
    ),
    shape_points AS (
      SELECT rs.route_id, rs.shape_id, s.shape_pt_lat, s.shape_pt_lon, s.shape_pt_sequence,
             ROW_NUMBER() OVER (
               PARTITION BY rs.route_id, rs.shape_id ORDER BY s.shape_pt_sequence
             ) AS point_index,
             COUNT(*) OVER (PARTITION BY rs.route_id, rs.shape_id) AS point_count
      FROM route_shapes rs
      JOIN shapes s ON s.shape_id = rs.shape_id
      WHERE s.shape_pt_lat IS NOT NULL AND s.shape_pt_lon IS NOT NULL
    ),
    kept AS (
      SELECT * FROM shape_points
      WHERE point_count <= ${maxPointsPerShape}
         OR point_index = 1
         OR point_index = point_count
         OR ((point_index - 1) % GREATEST(1, CAST(CEIL(point_count / ${maxPointsPerShape}.0) AS INTEGER))) = 0
    )
    SELECT k.route_id, k.shape_id, r.route_name, r.route_color_hex, r.route_text_color_hex,
           r.route_type_name,
           list(k.shape_pt_lon ORDER BY k.shape_pt_sequence) AS lons,
           list(k.shape_pt_lat ORDER BY k.shape_pt_sequence) AS lats
    FROM kept k
    JOIN RoutesView r ON r.route_id = k.route_id
    GROUP BY 1, 2, 3, 4, 5, 6
    ORDER BY 1, 2`

  const read = async (sql: string, cleaned: boolean): Promise<ShapePathRecord[]> => {
    const table = await conn.query(sql)
    const n = Number(table?.numRows ?? 0)
    if (n === 0) return []
    const col = (name: string) => table.getChild(name)
    const cRoute = col("route_id")
    const cShape = col("shape_id")
    const cName = col("route_name")
    const cColor = col("route_color_hex")
    const cText = col("route_text_color_hex")
    const cType = col("route_type_name")
    const cLons = col("lons")
    const cLats = col("lats")
    const cBand = cleaned ? col("band_count") : null
    const cSlots = cleaned ? col("slots") : null
    const cTurn = cleaned ? col("turn_radii") : null
    const cCounts = cleaned ? col("band_counts") : null
    const cBundles = cleaned ? col("bundles") : null
    const out: ShapePathRecord[] = []
    for (let i = 0; i < n; i++) {
      const lons = toFloat64(cLons?.get(i))
      const lats = toFloat64(cLats?.get(i))
      if (lons.length < 2 || lons.length !== lats.length) continue
      const band = cBand?.get(i)
      out.push({
        route_id: String(cRoute?.get(i)),
        shape_id: String(cShape?.get(i) ?? "shape"),
        route_name: cName?.get(i) ?? undefined,
        route_color_hex: cColor?.get(i) ?? undefined,
        route_text_color_hex: cText?.get(i) ?? undefined,
        route_type_name: cType?.get(i) ?? undefined,
        band_count: cleaned && band != null ? Number(band) : null,
        lons,
        lats,
        slots: cleaned ? toFloat32(cSlots?.get(i)) : null,
        turnRadii: cleaned ? toFloat32(cTurn?.get(i)) : null,
        bandCounts: cleaned ? toFloat32(cCounts?.get(i)) : null,
        bundles: cBundles?.get(i) != null ? toFloat32(cBundles.get(i)) : null,
      })
    }
    return out
  }

  if (options?.offset) {
    let separated: ShapePathRecord[] = []
    try {
      separated = await read(bandedSql(routeIdListSql(routeIds)), true)
    } catch {}
    // A route has no lanes if it was new after they were laid out. It has its plain lines then.
    const done = new Set(separated.map((record) => String(record.route_id)))
    const others = routeIds.filter((id) => !done.has(String(id)))
    if (others.length === 0) return separated
    try {
      return [...separated, ...(await read(rawSql(routeIdListSql(others)), false))]
    } catch (error) {
      if (separated.length === 0) throw error
      logger.warn("Some routes have no line on the map:", error)
      return separated
    }
  }
  return read(rawSql(routeIdListSql(routeIds)), false)
}

export const shapeRowsToPaths = (rows: any[]): ShapePathRecord[] => {
  type Pt = {
    seq: number
    lon: number
    lat: number
    slot: number | null
    r: number | null
    bc: number
    bundle: number | null
  }
  const groups = new Map<string, { rec: any; pts: Pt[] }>()
  for (const row of Array.isArray(rows) ? rows : []) {
    const lon = Number(row?.shape_pt_lon)
    const lat = Number(row?.shape_pt_lat)
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    const key = `${row.route_id}::${row.shape_id ?? "shape"}`
    let g = groups.get(key)
    if (!g) {
      g = { rec: row, pts: [] }
      groups.set(key, g)
    }
    const bandCount = Number(row.band_count) || 1
    g.pts.push({
      seq: Number(row.shape_pt_sequence ?? g.pts.length),
      lon,
      lat,
      slot:
        row.slot != null
          ? Number(row.slot)
          : row.band_index != null
            ? Number(row.band_index) - (bandCount - 1) / 2
            : null,
      r: row.turn_radius != null ? Number(row.turn_radius) : null,
      bc: bandCount,
      bundle: row.bundle != null ? Number(row.bundle) : null,
    })
  }
  const out: ShapePathRecord[] = []
  for (const { rec, pts } of groups.values()) {
    if (pts.length < 2) continue
    pts.sort((a, b) => a.seq - b.seq)
    const n = pts.length
    const cleaned = rec.band_count != null
    const lons = new Float64Array(n)
    const lats = new Float64Array(n)
    const slots = cleaned ? new Float32Array(n) : null
    const turnRadii = cleaned ? new Float32Array(n) : null
    const bandCounts = cleaned ? new Float32Array(n) : null
    const bundles =
      cleaned && pts.every((pt) => pt.bundle != null)
        ? Float32Array.from(pts, (pt) => pt.bundle as number)
        : null
    for (let i = 0; i < n; i++) {
      lons[i] = pts[i].lon
      lats[i] = pts[i].lat
      if (slots) slots[i] = pts[i].slot ?? 0
      if (turnRadii) turnRadii[i] = pts[i].r ?? 5000
      if (bandCounts) bandCounts[i] = pts[i].bc
    }
    out.push({
      route_id: String(rec.route_id),
      shape_id: String(rec.shape_id ?? "shape"),
      route_name: rec.route_name,
      route_color_hex: rec.route_color_hex,
      route_text_color_hex: rec.route_text_color_hex,
      route_type_name: rec.route_type_name,
      band_count: cleaned ? Number(rec.band_count) : null,
      lons,
      lats,
      slots,
      turnRadii,
      bandCounts,
      bundles,
    })
  }
  return out
}

export const fetchTripShapeBands = async (
  conn: any,
  tripIds: string[],
): Promise<Record<string, ShapePathRecord>> => {
  if (!tripIds || tripIds.length === 0) return {}
  return inTurn(conn, () => layOutTripLanes(conn, tripIds))
}

const layOutTripLanes = async (
  conn: any,
  tripIds: string[],
): Promise<Record<string, ShapePathRecord>> => {
  const prefixed = tripIds.map((id) => `trip:${id}`)
  try {
    await loadSpatial(conn)
    await conn.query("PRAGMA gtfs_prepare_route_cache")
    await conn.query("DELETE FROM RouteShapeLanesTable WHERE route_id LIKE 'trip:%'")
    await queryWithSpatial(
      conn,
      `INSERT INTO RouteShapeLanesTable
       SELECT l.* REPLACE ('trip:' || l.route_id AS route_id)
       FROM prepare_route_shape_lanes(${routeIdListSql(tripIds)}, p_kind := 'trip',
              spacing_meters := 7.0, simplify_meters := 0.5, reach_meters := 20.0) l`,
    )
    const rows = (
      await queryWithSpatial(
        conn,
        `SELECT *
       FROM finish_route_shape_bands(${routeIdListSql(prefixed)})
       ORDER BY route_id, shape_id, shape_pt_sequence`,
      )
    )
      .toArray()
      .map((row: any) => row.toJSON())
    const map: Record<string, ShapePathRecord> = {}
    for (const rec of shapeRowsToPaths(rows)) {
      map[String(rec.route_id).replace(/^trip:/, "")] = rec
    }
    return map
  } catch (error) {
    logger.warn("Trip compare cleanup unavailable, using stop-to-stop lines:", error)
    return {}
  } finally {
    try {
      await conn.query("DELETE FROM RouteShapeLanesTable WHERE route_id LIKE 'trip:%'")
    } catch {}
  }
}

export const fetchTripStationLineBands = async (
  conn: any,
  tripIds: string[],
  spacingMeters = 30,
): Promise<Record<string, [number, number][]>> => {
  if (!tripIds || tripIds.length === 0) return {}
  const rows = await executeQuery(
    conn,
    `
      SELECT entity_id AS trip_id, shape_pt_lon, shape_pt_lat
      FROM get_station_line_bands(
             ${routeIdListSql(tripIds)},
             p_kind := 'trip',
             spacing_meters := ${Number(spacingMeters)}
           )
      ORDER BY entity_id, shape_pt_sequence
    `,
  )
  const map: Record<string, [number, number][]> = {}
  for (const r of rows) {
    const id = String(r.trip_id)
    const lon = Number(r.shape_pt_lon)
    const lat = Number(r.shape_pt_lat)
    if (!Number.isFinite(lon) || !Number.isFinite(lat)) continue
    ;(map[id] ??= []).push([lon, lat])
  }
  return map
}

export const fetchRoutesOfTrips = async (conn: any, tripIds: string[]): Promise<string[]> => {
  if (tripIds.length === 0) return []
  const rows = await executeQuery(
    conn,
    `SELECT DISTINCT route_id FROM TripsView
     WHERE route_id IS NOT NULL AND trip_id IN (SELECT unnest(${routeIdListSql(tripIds)}))`,
  )
  return rows.map((row: any) => String(row.route_id))
}

// ─── Edit status queries ──────────────────────────────────────────

export const fetchEditedTripStatuses = async (conn: any) => {
  const stRows = await executeQuery(conn, "SELECT trip_id, status FROM EditStopTimesTable")
  const tRows = await executeQuery(conn, "SELECT trip_id, status FROM EditTripsTable")
  const m = new Map<string, string>()
  const tripStatuses = new Map<string, Set<string>>()
  for (const r of stRows) {
    const id = String(r.trip_id)
    if (!tripStatuses.has(id)) tripStatuses.set(id, new Set())
    tripStatuses.get(id)!.add(String(r.status))
  }
  for (const [id, statuses] of tripStatuses) {
    if (statuses.has("new") && !statuses.has("new edit") && !statuses.has("edit")) m.set(id, "new")
    else m.set(id, "edit")
  }
  for (const r of tRows) m.set(String(r.trip_id), String(r.status))
  return m
}

export const fetchEditedCalendarStatuses = async (conn: any) => {
  const rows = await executeQuery(conn, "SELECT service_id, status FROM EditCalendarTable")
  const m = new Map<string, string>()
  for (const r of rows) m.set(String(r.service_id), String(r.status))
  // A service with only exception-date (calendar_dates) edits still counts as edited.
  let dateRows: any[] = []
  try {
    dateRows = await executeQuery(conn, "SELECT DISTINCT service_id FROM EditCalendarDatesTable")
  } catch {
    /* table may not exist on older datasets */
  }
  for (const r of dateRows) {
    if (!m.has(String(r.service_id))) m.set(String(r.service_id), "edit")
  }
  return m
}

export const fetchEditedTripStatusesForRoute = async (conn: any) => {
  const rows = await executeQuery(conn, "SELECT trip_id, status FROM EditTripsTable")
  const stRows = await executeQuery(conn, "SELECT DISTINCT trip_id FROM EditStopTimesTable")
  const m = new Map<string, string>()
  for (const r of rows) m.set(String(r.trip_id), String(r.status))
  for (const r of stRows) {
    if (!m.has(String(r.trip_id))) m.set(String(r.trip_id), "edit")
  }
  return m
}

export const fetchStopsWithRouteFlag = async (conn: any, routeId: string) => {
  const escapedId = routeId.replace(/'/g, "''")
  return executeQuery(
    conn,
    `
    SELECT s.stop_id, s.stop_name, s.stop_lat, s.stop_lon, s.location_type_name, s.parent_station,
           CASE WHEN rs.stop_id IS NOT NULL THEN true ELSE false END AS on_route
    FROM StopsView s
    LEFT JOIN RouteStopsTable rs ON rs.stop_id = s.stop_id AND rs.route_id = '${escapedId}'
  `,
  )
}

export const fetchRouteStopsForShape = async (conn: any, routeId: string) => {
  const escapedId = routeId.replace(/'/g, "''")
  return executeQuery(
    conn,
    `
    SELECT DISTINCT s.stop_id, s.stop_name, CAST(s.stop_lat AS DOUBLE) AS stop_lat, CAST(s.stop_lon AS DOUBLE) AS stop_lon, s.location_type_name
    FROM RouteStopsView rs
    JOIN StopsView s ON s.stop_id = rs.stop_id
    WHERE rs.route_id = '${escapedId}' AND s.stop_lat IS NOT NULL AND s.stop_lon IS NOT NULL
  `,
  )
}

export const fetchTripMapBounds = async (conn: any, tripId: string) => {
  const rows = await executeQuery(
    conn,
    `SELECT * FROM get_trip_map_bounds('${tripId.replace(/'/g, "''")}')`,
  )
  return boundsRowToFit(rows[0])
}

export const checkTripIdExists = async (conn: any, tripId: string) => {
  if (!tripId.trim()) return false
  const rows = await executeQuery(
    conn,
    `SELECT 1 FROM TripsView WHERE trip_id = '${tripId.replace(/'/g, "''")}' LIMIT 1`,
  )
  return rows.length > 0
}

export const fetchTripsForService = async (conn: any, serviceId: string) => {
  const esc = serviceId.replace(/'/g, "''")
  return executeQuery(
    conn,
    `SELECT trip_id, route_id, service_id FROM TripsView WHERE service_id = '${esc}'`,
  )
}

const deleteServiceCascadeWrites = async (conn: any, serviceId: string, routeId: string) => {
  const esc = serviceId.replace(/'/g, "''")
  const tripsForService = await executeQuery(
    conn,
    `SELECT trip_id, route_id, service_id FROM TripsView WHERE service_id = '${esc}'`,
  )
  for (const t of tripsForService) {
    const tid = String(t.trip_id).replace(/'/g, "''")
    const rid = String(t.route_id || routeId).replace(/'/g, "''")
    const sid = String(t.service_id || serviceId).replace(/'/g, "''")
    // Mark stop times as deleted
    await markStopTimesDeleted(conn, [String(t.trip_id)])
    // Mark trip as deleted
    await conn.query(`DELETE FROM EditTripsTable WHERE trip_id = '${tid}'`)
    await conn.query(
      `INSERT INTO EditTripsTable (row_id, route_id, service_id, trip_id, status) VALUES ('del_${tid}', '${rid}', '${sid}', '${tid}', 'deleted')`,
    )
  }
  await markCalendarDatesDeleted(conn, serviceId)
  await deleteCalendarWrites(conn, serviceId)
  await refreshMaterializedTable(conn, "TripsTable")
}

const deleteTripCascadeWrites = async (conn: any, tripId: string) => {
  await markStopTimesDeleted(conn, [tripId])
  await deleteTripWrites(conn, tripId)
}

// The saves above, each rechecking the stored validation for what it touched (the trip, its old and
// new stops, route, service and shape are read before and after the writes in
// gtfs-validation/recheck.ts).
export const saveCalendarEdit = (
  conn: any,
  data: Parameters<typeof saveCalendarEditWrites>[1],
  isNew: boolean,
) =>
  withRecheck(conn, { services: [data.service_id] }, () =>
    saveCalendarEditWrites(conn, data, isNew),
  )

export const deleteCalendar = (conn: any, serviceId: string) =>
  withRecheck(conn, { services: [serviceId] }, () => deleteCalendarWrites(conn, serviceId))

export const saveTripEdit = (
  conn: any,
  data: Parameters<typeof saveTripEditWrites>[1],
  isNew: boolean,
) =>
  withRecheck(
    conn,
    {
      trips: [data.trip_id],
      routes: [data.route_id],
      services: [data.service_id],
      shapes: [data.shape_id],
    },
    () => saveTripEditWrites(conn, data, isNew),
  )

export const deleteTrip = (conn: any, tripId: string) =>
  withRecheck(conn, { trips: [tripId] }, () => deleteTripCascadeWrites(conn, tripId))

export const saveStopTimesEdits = (
  conn: any,
  tripId: string,
  stops: Parameters<typeof saveStopTimesEditsWrites>[2],
  rerouteMetadata?: Parameters<typeof saveStopTimesEditsWrites>[3],
) =>
  withRecheck(conn, { trips: [tripId], stops: stops.map((stop) => stop.stop_id) }, () =>
    saveStopTimesEditsWrites(conn, tripId, stops, rerouteMetadata),
  )

// The service and every trip it had (the cascade deletes them all).
export const deleteServiceCascade = async (conn: any, serviceId: string, routeId: string) => {
  let trips: string[] = []
  try {
    trips = (await fetchTripsForService(conn, serviceId)).map((row: any) => String(row.trip_id))
  } catch (error) {
    logger.warn("Recheck: could not list the service's trips:", error)
  }
  return withRecheck(conn, { services: [serviceId], trips }, () =>
    deleteServiceCascadeWrites(conn, serviceId, routeId),
  )
}

export const deleteTripCascade = (conn: any, tripId: string) =>
  withRecheck(conn, { trips: [tripId] }, () => deleteTripCascadeWrites(conn, tripId))
