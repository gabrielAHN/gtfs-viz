// Recheck on save (SPEC "Recheck semantics"): after a save writes the Edit tables, validate only the
// entities the edit can change and merge the result into the stored validation.
//
//   scope (seeds the save touched, with a snapshot of their relations before the writes)
//     -> affected set A (expandAffected: rule by rule, below)
//     -> sub-feed (lib/duckdb/DataExporting/subFeed.ts: the export's SQL, filtered)
//     -> validation in a separate database (recheckRunner.ts)
//     -> pure merge (recheckMerge.ts applyRecheck) -> setValidationStatus
//
// Save sites call `const pending = await recheckBefore(conn, seeds)` before their writes and
// `await recheckAfterSave(pending)` after them.
import {
  buildFeed,
  exportSources,
  rowKeyIndex,
  type ExportSource,
  type FeedFile,
  type SubFeedFilter,
} from "@/lib/duckdb/DataExporting/subFeed"
import { logger } from "@/lib/logger"
import type { ValidationOutcome } from "./client"
import {
  ROW_KEY_COLUMNS,
  entityKey,
  noticeFields,
  noticeFilename,
  noticeSubjects,
  type EntityKind,
  type EntityRef,
} from "./entities"
import {
  dropLeftOutNotices,
  fileSetFields,
  noticeFiles,
  recheckLeftOut,
  validatedNotImported,
} from "./leftOut"
import { applyRecheck, duplicateGroups, replaceAllNotices } from "./recheckMerge"
import type { RecheckRunner } from "./recheckRunner"
import { recheckFinished, recheckStarted, trialFinished, trialStarted } from "./recheckState"
import { countNotices, summarize, type NoticeRow } from "./report"
import {
  getValidationStatus,
  setValidationStatus,
  unreadCoordinates,
  withUnreadOf,
  type StoredValidation,
} from "./status"

// ---------------------------------------------------------------- scope

// The ids a save touched (old and new ids when it renames, deleted ids too).
export type RecheckSeeds = {
  stops?: readonly (string | null | undefined)[]
  trips?: readonly (string | null | undefined)[]
  routes?: readonly (string | null | undefined)[]
  services?: readonly (string | null | undefined)[]
  shapes?: readonly (string | null | undefined)[]
  pathways?: readonly (string | null | undefined)[]
}

type Ids = string[]

// The seeds' relations, read from the export's rows (what the validated files hold).
export type Snapshot = {
  // the stop's rows (location, name, type, parent), as JSON, and its parents
  stops: Record<string, { rows: string; parents: Ids }>
  // what the trip references, and the stops it visits
  trips: Record<string, { routes: Ids; services: Ids; shapes: Ids; blocks: Ids; stops: Ids }>
  // the route's rows (type and names) and its trips
  routes: Record<string, { types: string; names: [string, string][]; trips: Ids }>
  // whether the service has calendar rows, and its trips (those with a block_id apart)
  services: Record<string, { rows: string; trips: Ids; blockTrips: Ids }>
  // the pathway's end stops
  pathways: Record<string, { stops: Ids }>
}

type Scope = { seeds: Required<{ [K in keyof RecheckSeeds]: Ids }>; before: Snapshot | null }

export type PendingRecheck = {
  conn: any
  scope: Scope
  // the stored validation's lineage when the save began; null: nothing to recheck
  epoch: number | null
  // Validate again (revalidateAll): the whole edited feed, not the affected parts
  full?: boolean
  // Validation on request (validateImported) of a dataset imported without validation
  request?: boolean
  // The save makes fixes of the report, not an edit by hand (recheckMerge.ts applyRecheck)
  fix?: boolean
}

const KEYS = ["stops", "trips", "routes", "services", "shapes", "pathways"] as const

const clean = (values: readonly (string | null | undefined)[] | undefined): Ids => [
  ...new Set((values ?? []).filter((v): v is string => typeof v === "string" && v !== "")),
]

const normalizeSeeds = (seeds: RecheckSeeds): Scope["seeds"] => ({
  stops: clean(seeds.stops),
  trips: clean(seeds.trips),
  routes: clean(seeds.routes),
  services: clean(seeds.services),
  shapes: clean(seeds.shapes),
  pathways: clean(seeds.pathways),
})

// ---------------------------------------------------------------- SQL helpers

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`
const inList = (values: Iterable<string>) => {
  const items = [...values]
  return items.length === 0 ? "(NULL)" : `(${items.map(quote).join(", ")})`
}

// (NOT IN (NULL) is never true.)
const notInList = (column: string, values: Iterable<string>) => {
  const items = [...values]
  return items.length === 0 ? "TRUE" : `${column} NOT IN ${inList(items)}`
}

const rowsOf = async (conn: any, sql: string): Promise<Record<string, unknown>[]> => {
  const result = await conn.query(sql)
  return result.toArray().map((row: any) => {
    const value = row.toJSON() as Record<string, unknown>
    for (const key of Object.keys(value)) {
      if (typeof value[key] === "bigint") value[key] = Number(value[key])
    }
    return value
  })
}

const text = (value: unknown): string | null =>
  value === null || value === undefined || value === "" ? null : String(value)

const has = (source: Record<string, ExportSource>, table: string, column: string) =>
  Boolean(source[table]?.columns.includes(column))

const from = (sources: Record<string, ExportSource>, table: string) =>
  sources[table] ? `(${sources[table].query})` : null

const col = (sources: Record<string, ExportSource>, table: string, column: string) =>
  has(sources, table, column) ? column : `CAST(NULL AS VARCHAR)`

const groupIds = (rows: Record<string, unknown>[], key: string, value: string) => {
  const out = new Map<string, Set<string>>()
  for (const row of rows) {
    const k = text(row[key])
    const v = text(row[value])
    if (k === null) continue
    if (!out.has(k)) out.set(k, new Set())
    if (v !== null) out.get(k)!.add(v)
  }
  return out
}

const sortedJson = (rows: Record<string, unknown>[]) =>
  JSON.stringify(rows.map((row) => JSON.stringify(row)).sort())

// ---------------------------------------------------------------- snapshot

export const takeSnapshot = async (
  conn: any,
  seeds: Scope["seeds"],
  sources: Record<string, ExportSource>,
): Promise<Snapshot> => {
  const snap: Snapshot = { stops: {}, trips: {}, routes: {}, services: {}, pathways: {} }
  const stops = from(sources, "stops")
  const trips = from(sources, "trips")
  const stopTimes = from(sources, "stop_times")
  const routes = from(sources, "routes")
  const pathways = from(sources, "pathways")
  const calendar = from(sources, "calendar")
  const calendarDates = from(sources, "calendar_dates")

  if (seeds.stops.length && stops) {
    // The seeds and their children and grandchildren: a station's save also writes its parts
    // (delete, downgrade), whose rows are compared too.
    const ids = new Set(seeds.stops)
    if (has(sources, "stops", "parent_station")) {
      const kids = await rowsOf(
        conn,
        `SELECT c.stop_id FROM ${stops} c WHERE c.parent_station IN ${inList(seeds.stops)}
         UNION SELECT g.stop_id FROM ${stops} g JOIN ${stops} c ON g.parent_station = c.stop_id
           WHERE c.parent_station IN ${inList(seeds.stops)}`,
      )
      addAll(
        ids,
        kids.map((row) => text(row.stop_id)),
      )
    }
    const rows = await rowsOf(
      conn,
      `SELECT stop_id, stop_lat, stop_lon, stop_name, ${col(sources, "stops", "location_type")} AS location_type,
              ${col(sources, "stops", "parent_station")} AS parent_station
       FROM ${stops} s WHERE stop_id IN ${inList(ids)}`,
    )
    for (const id of ids) {
      const own = rows.filter((row) => text(row.stop_id) === id)
      snap.stops[id] = {
        rows: sortedJson(own),
        parents: clean(own.map((row) => text(row.parent_station))),
      }
    }
  }
  if (seeds.trips.length && trips) {
    const rows = await rowsOf(
      conn,
      `SELECT trip_id, route_id, service_id, ${col(sources, "trips", "shape_id")} AS shape_id,
              ${col(sources, "trips", "block_id")} AS block_id
       FROM ${trips} t WHERE trip_id IN ${inList(seeds.trips)}`,
    )
    const visits = stopTimes
      ? await rowsOf(
          conn,
          `SELECT DISTINCT trip_id, stop_id FROM ${stopTimes} st WHERE trip_id IN ${inList(seeds.trips)}`,
        )
      : []
    const visited = groupIds(visits, "trip_id", "stop_id")
    for (const id of seeds.trips) {
      const own = rows.filter((row) => text(row.trip_id) === id)
      const pick = (key: string) => clean(own.map((row) => text(row[key])))
      snap.trips[id] = {
        routes: pick("route_id"),
        services: pick("service_id"),
        shapes: pick("shape_id"),
        blocks: pick("block_id"),
        stops: [...(visited.get(id) ?? [])],
      }
    }
  }
  if (seeds.routes.length && routes) {
    const rows = await rowsOf(
      conn,
      `SELECT route_id, route_type, ${col(sources, "routes", "route_short_name")} AS short_name,
              ${col(sources, "routes", "route_long_name")} AS long_name
       FROM ${routes} r WHERE route_id IN ${inList(seeds.routes)}`,
    )
    const tripRows = trips
      ? await rowsOf(
          conn,
          `SELECT route_id, trip_id FROM ${trips} t WHERE route_id IN ${inList(seeds.routes)}`,
        )
      : []
    const tripsOf = groupIds(tripRows, "route_id", "trip_id")
    for (const id of seeds.routes) {
      const own = rows.filter((row) => text(row.route_id) === id)
      snap.routes[id] = {
        types: sortedJson(own.map((row) => ({ t: row.route_type }))),
        names: own.map((row) => [text(row.short_name) ?? "", text(row.long_name) ?? ""]),
        trips: [...(tripsOf.get(id) ?? [])],
      }
    }
  }
  if (seeds.services.length) {
    const own = calendar
      ? await rowsOf(
          conn,
          `SELECT * FROM ${calendar} c WHERE service_id IN ${inList(seeds.services)}`,
        )
      : []
    const dates = calendarDates
      ? await rowsOf(
          conn,
          `SELECT * FROM ${calendarDates} d WHERE service_id IN ${inList(seeds.services)}`,
        )
      : []
    const tripRows = trips
      ? await rowsOf(
          conn,
          `SELECT service_id, trip_id, ${col(sources, "trips", "block_id")} AS block_id
           FROM ${trips} t WHERE service_id IN ${inList(seeds.services)}`,
        )
      : []
    for (const id of seeds.services) {
      const mine = tripRows.filter((row) => text(row.service_id) === id)
      snap.services[id] = {
        rows: sortedJson([
          ...own.filter((row) => text(row.service_id) === id),
          ...dates.filter((row) => text(row.service_id) === id),
        ]),
        trips: clean(mine.map((row) => text(row.trip_id))),
        blockTrips: clean(
          mine.filter((row) => text(row.block_id) !== null).map((row) => text(row.trip_id)),
        ),
      }
    }
  }
  if (seeds.pathways.length && pathways) {
    const rows = await rowsOf(
      conn,
      `SELECT pathway_id, from_stop_id, to_stop_id FROM ${pathways} p
       WHERE pathway_id IN ${inList(seeds.pathways)}`,
    )
    for (const id of seeds.pathways) {
      const own = rows.filter((row) => text(row.pathway_id) === id)
      snap.pathways[id] = {
        stops: clean(own.flatMap((row) => [text(row.from_stop_id), text(row.to_stop_id)])),
      }
    }
  }
  return snap
}

// ---------------------------------------------------------------- affected set

export type Affected = Record<
  "stops" | "trips" | "routes" | "services" | "shapes" | "pathways",
  Set<string>
>

export type Context = {
  affected: Affected
  filter: SubFeedFilter
  // how many trips are in the sub-feed only as context (block mates, duplicate candidates, ids that can
  // be one of A's written differently)
  contextTrips: number
}

const KIND: Record<keyof Affected, EntityKind> = {
  stops: "stop",
  trips: "trip",
  routes: "route",
  services: "service",
  shapes: "shape",
  pathways: "pathway",
}

export const affectedRefs = (affected: Affected): EntityRef[] =>
  KEYS.flatMap((key) => [...affected[key]].map((id) => ({ kind: KIND[key], id })))

const addAll = (set: Set<string>, values: Iterable<string | null | undefined>) => {
  for (const value of values) if (value) set.add(value)
}

// An id without what a spreadsheet changes in it, as the gtfs extension compares ids (gtfs_vf_loose_id).
// DuckDB makes each letter small on its own; toLowerCase of the whole id does not (a Σ at its end, İ).
const looseId = (id: string) =>
  /^[0-9]+(\.0)?$/.test(id)
    ? id.replace(/\.0$/, "").replace(/^0+(?=.)/, "")
    : Array.from(id, (letter) => [...letter.toLowerCase()][0]).join("")

// The ids in stop_times.txt that `parent` does not have, but that can be one of `ids` written
// differently, by the report's foreign_key_violation notices. Their rows can be that trip's or stop's
// too, so the extension works out no fix that they could make wrong: a recheck needs them to do the same.
const otherForms = (
  notices: readonly NoticeRow[],
  parent: "trips.txt" | "stops.txt",
  ids: ReadonlySet<string>,
): Ids => {
  const loose = new Set([...ids].map(looseId))
  const values = notices.flatMap((row) => {
    if (row.code !== "foreign_key_violation" || noticeFilename(row) !== "stop_times.txt") return []
    const { parentFilename, fieldValue } = noticeFields(row)
    return parentFilename === parent ? [text(fieldValue)] : []
  })
  return clean(values).filter((id) => loose.has(looseId(id)))
}

// The affected set A for a scope: every entity whose notices the edit can change. Worked out from
// the gtfs extension's rules (sql/validate_rules_*.sql); a notice is replaced when one of its
// subjects (entities.ts NOTICE_SUBJECTS) is in A, so A must hold, for every notice the edit can
// change, at least one of its subjects. `notices`: the report's now. The rule families and why:
export const expandAffected = async (
  conn: any,
  scope: Scope,
  sources: Record<string, ExportSource>,
  notices: readonly NoticeRow[],
): Promise<Context> => {
  const { seeds, before } = scope
  const after = await takeSnapshot(conn, seeds, sources)
  const A: Affected = {
    stops: new Set(seeds.stops),
    trips: new Set(seeds.trips),
    routes: new Set(seeds.routes),
    services: new Set(seeds.services),
    shapes: new Set(seeds.shapes),
    pathways: new Set(seeds.pathways),
  }
  const stops = from(sources, "stops")
  const trips = from(sources, "trips")
  const stopTimes = from(sources, "stop_times")
  const routes = from(sources, "routes")
  const pathways = from(sources, "pathways")

  // Stops whose trips' notices change: fast_travel_* (stop locations, names), the shape rules
  // (stop_too_far_from_shape, stops_match_shape_out_of_order, stop_has_too_many_matches_for_shape:
  // locations and names), trip_headsign_matches_intermediate_stop (names), foreign_key_violation on
  // stop_times.stop_id (a deleted or renamed stop). Their subject is the trip, so the trips through
  // the stop join A. Unknown before-state counts as changed.
  // Every stop the snapshots hold, not only the seeds: a snapshot also records the seeds' children
  // and grandchildren (a station's parts), whose rows a save can change or remove with the
  // station's (downgrading or deleting it), whatever the call site seeded. An id whose rows
  // differ, or that is missing on one side, moved.
  const movedStops = new Set<string>()
  const roots = new Set<string>()
  const stopIds = new Set([
    ...seeds.stops,
    ...Object.keys(before?.stops ?? {}),
    ...Object.keys(after.stops),
  ])
  for (const id of stopIds) {
    const was = before?.stops[id]
    const now = after.stops[id]
    if (!was || !now || was.rows !== now.rows) movedStops.add(id)
    roots.add(id)
    addAll(roots, was?.parents ?? [])
    addAll(roots, now?.parents ?? [])
  }

  // A trip whose own rows changed: the stops it visits before and after (stop_without_stop_time,
  // location_with_unexpected_stop_time: is the stop used), its shapes (unused_shape), services and
  // routes (foreign keys are the trip's own; kept for the service and route views), and the routes
  // of its blocks (inconsistent_route_type_for_block_id lists a block's routes in row order).
  const blocks = new Set<string>()
  for (const id of seeds.trips) {
    for (const snap of [before?.trips[id], after.trips[id]]) {
      if (!snap) continue
      addAll(A.stops, snap.stops)
      addAll(A.shapes, snap.shapes)
      addAll(A.services, snap.services)
      addAll(A.routes, snap.routes)
      addAll(blocks, snap.blocks)
    }
  }

  // Its duplicates (duplicate_trips reports the trips of a group, same service and same stop times,
  // against its first one): it can leave a group, join one, or become its first, as an edited row
  // moves to the top of the export, and then the notices between the others change too. The trips of
  // its groups in the report join here; the ones it equals now, with the context below.
  addAll(A.trips, duplicateGroups(notices, seeds.trips))

  // A route: routes with the same names (duplicate_route_name reports a group's later rows against
  // its first; an edited row moves to the top of the export). When its type changes or it appears
  // or goes away, its trips (fast_travel thresholds, missing_bike_allowance, foreign keys) and the
  // routes sharing a block with them (inconsistent_route_type_for_block_id).
  const names = new Set<string>()
  const typeTrips = new Set<string>()
  for (const id of seeds.routes) {
    const was = before?.routes[id]
    const now = after.routes[id]
    for (const snap of [was, now])
      for (const [s, l] of snap?.names ?? []) names.add(`${s}\u0000${l}`)
    if (!was || !now || was.types !== now.types) {
      addAll(typeTrips, was?.trips ?? [])
      addAll(typeTrips, now?.trips ?? [])
    }
  }
  addAll(A.trips, typeTrips)
  if (names.size && routes) {
    const pairs = [...names].map((key) => key.split("\u0000"))
    const rows = await rowsOf(
      conn,
      `SELECT DISTINCT route_id FROM ${routes} r
       WHERE coalesce(${col(sources, "routes", "route_short_name")}, '') IN ${inList(pairs.map((p) => p[0]))}
          OR coalesce(${col(sources, "routes", "route_long_name")}, '') IN ${inList(pairs.map((p) => p[1]))}`,
    )
    addAll(
      A.routes,
      rows.map((row) => text(row.route_id)),
    )
  }

  // A service: its calendar rules (expired_calendar, big_gap_in_service, ...) are its own. When it
  // appears or goes away, the trips using it (foreign_key_violation on trips.service_id); when its
  // dates change, the block trips using it (block_trips_with_overlapping_stop_times compares the
  // services' dates).
  for (const id of seeds.services) {
    const was = before?.services[id]
    const now = after.services[id]
    const existed = (snap?: { rows: string }) => Boolean(snap && snap.rows !== "[]")
    if (!was || existed(was) !== existed(now)) {
      addAll(A.trips, was?.trips ?? [])
      addAll(A.trips, now?.trips ?? [])
    } else {
      addAll(A.trips, was.blockTrips)
      addAll(A.trips, now?.blockTrips ?? [])
    }
  }

  // A pathway: its end stops before and after, whose stations' pathway graphs change below.
  for (const id of seeds.pathways) {
    addAll(roots, before?.pathways[id]?.stops ?? [])
    addAll(roots, after.pathways[id]?.stops ?? [])
  }

  // Stations: the family of every stop whose row or pathways changed (its parents, children and
  // grandchildren): wrong_parent_location_type and parent_station_missing_timezone (a child's
  // notice shows its parent), unused_station (a station's children), child_stop_*_from_parent_station,
  // pathway_unreachable_location (a station's locations, searched from every entrance over the
  // pathways), pathway_dangling_generic_node, pathway_to_platform_with_boarding_areas and
  // pathway_to_wrong_location_type (a pathway's end stop's type and children). Repeated over the
  // pathways touching the family, and their other ends, until nothing new joins.
  if (roots.size && stops && has(sources, "stops", "parent_station")) {
    const parentCol = "parent_station"
    let frontier = new Set(roots)
    const family = new Set<string>()
    for (let round = 0; frontier.size && round < 20; round++) {
      addAll(family, frontier)
      const rows = await rowsOf(
        conn,
        `WITH f(id) AS (SELECT unnest([${[...frontier].map(quote).join(", ")}]::VARCHAR[]))
         SELECT stop_id AS id FROM ${stops} s WHERE ${parentCol} IN (SELECT id FROM f)
         UNION SELECT ${parentCol} FROM ${stops} s WHERE stop_id IN (SELECT id FROM f)
         UNION SELECT c.stop_id FROM ${stops} c JOIN ${stops} p ON c.${parentCol} = p.stop_id
           WHERE p.${parentCol} IN (SELECT id FROM f)`,
      )
      const next = new Set<string>()
      for (const row of rows) {
        const id = text(row.id)
        if (id && !family.has(id)) next.add(id)
      }
      addAll(family, next)
      if (pathways) {
        const all = [...frontier, ...next]
        const edges = await rowsOf(
          conn,
          `SELECT pathway_id, from_stop_id, to_stop_id FROM ${pathways} p
           WHERE from_stop_id IN ${inList(all)} OR to_stop_id IN ${inList(all)}`,
        )
        for (const edge of edges) {
          addAll(A.pathways, [text(edge.pathway_id)])
          for (const end of [text(edge.from_stop_id), text(edge.to_stop_id)]) {
            if (end && !family.has(end)) next.add(end)
          }
        }
      }
      frontier = next
    }
    addAll(A.stops, family)
  }

  // Trips through a stop whose row changed, and through its children without a location (the
  // travel speed rules then use the parent's).
  if (movedStops.size && stopTimes && stops) {
    const rows = await rowsOf(
      conn,
      `SELECT DISTINCT trip_id FROM ${stopTimes} st
       WHERE stop_id IN ${inList(movedStops)}
          OR stop_id IN (SELECT stop_id FROM ${stops} s
                         WHERE ${col(sources, "stops", "parent_station")} IN ${inList(movedStops)}
                           AND (stop_lat IS NULL OR stop_lon IS NULL))`,
    )
    addAll(
      A.trips,
      rows.map((row) => text(row.trip_id)),
    )
  }

  // Routes of the blocks of A's trips whose block or route changed (inconsistent_route_type_for_block_id).
  if (trips && has(sources, "trips", "block_id")) {
    if (typeTrips.size) {
      const rows = await rowsOf(
        conn,
        `SELECT DISTINCT block_id FROM ${trips} t WHERE trip_id IN ${inList(typeTrips)} AND block_id IS NOT NULL AND block_id <> ''`,
      )
      addAll(
        blocks,
        rows.map((row) => text(row.block_id)),
      )
    }
    if (blocks.size) {
      const rows = await rowsOf(
        conn,
        `SELECT DISTINCT route_id FROM ${trips} t WHERE block_id IN ${inList(blocks)}`,
      )
      addAll(
        A.routes,
        rows.map((row) => text(row.route_id)),
      )
    }
  }

  // ------------------------------------------------ context for the sub-feed
  // Every row the rules about A need. stops, pathways, routes, trips, calendar, calendar_dates are
  // complete. stop_times: every row of A's trips, of their block mates
  // (block_trips_with_overlapping_stop_times pairs a trip of A with them) and of the trips that can
  // be duplicates of one of them (duplicate_trips: same service, same stop times; candidates share
  // service, row count, first and last stop_id and the sums of their times), plus one trip through
  // each stop of A (stop_without_stop_time, location_with_unexpected_stop_time: is the stop used).
  // Whole trips: a part of one can equal a trip of A. The same for the ids that can be a trip or a stop of
  // A written differently (otherForms). shapes: the shapes of A and of A's trips.
  const full = new Set(A.trips)
  const markerStops = [...A.stops, ...otherForms(notices, "stops.txt", A.stops)]
  let contextTrips = 0
  if (A.trips.size && trips) {
    const tripRows = (ids: Iterable<string>) =>
      rowsOf(
        conn,
        `SELECT DISTINCT trip_id, service_id, ${col(sources, "trips", "shape_id")} AS shape_id,
                ${col(sources, "trips", "block_id")} AS block_id
         FROM ${trips} t WHERE trip_id IN ${inList(ids)}`,
      )
    const own = await tripRows(A.trips)
    const services = clean(own.map((row) => text(row.service_id)))
    if (services.length && stopTimes) {
      const secs = (column: string) =>
        `coalesce(TRY_CAST(split_part(${column}, ':', 1) AS BIGINT) * 3600 + TRY_CAST(split_part(${column}, ':', 2) AS BIGINT) * 60 + TRY_CAST(split_part(${column}, ':', 3) AS BIGINT), -1)`
      const rows = await rowsOf(
        conn,
        `WITH cand AS (SELECT DISTINCT trip_id, service_id FROM ${trips} t WHERE service_id IN ${inList(services)}),
         sig AS (
           SELECT st.trip_id, count(*) AS n, min(st.stop_id) AS lo, max(st.stop_id) AS hi,
                  sum(${secs("st.arrival_time")}) AS a, sum(${secs("st.departure_time")}) AS d
           FROM ${stopTimes} st WHERE st.trip_id IN (SELECT trip_id FROM cand)
           GROUP BY st.trip_id
         ),
         keyed AS (SELECT c.trip_id, c.service_id, s.n, s.lo, s.hi, s.a, s.d FROM cand c JOIN sig s USING (trip_id))
         SELECT k.trip_id, bool_or(a.trip_id IN ${inList(seeds.trips)}) AS of_seed
         FROM keyed k JOIN keyed a
           ON a.service_id = k.service_id AND a.n = k.n AND a.lo IS NOT DISTINCT FROM k.lo
          AND a.hi IS NOT DISTINCT FROM k.hi AND a.a = k.a AND a.d = k.d
         WHERE a.trip_id IN ${inList(A.trips)} AND k.trip_id <> a.trip_id
         GROUP BY k.trip_id`,
      )
      addAll(
        full,
        rows.map((row) => text(row.trip_id)),
      )
      const joining = clean(
        rows.filter((row) => row.of_seed === true).map((row) => text(row.trip_id)),
      ).filter((id) => !A.trips.has(id))
      if (joining.length) {
        addAll(A.trips, joining)
        for (const row of await tripRows(joining)) own.push(row)
      }
    }
    const shapes = new Set<string>()
    addAll(
      shapes,
      own.map((row) => text(row.shape_id)),
    )
    const blockIds = clean(own.map((row) => text(row.block_id)))
    if (blockIds.length) {
      const mates = await rowsOf(
        conn,
        `SELECT DISTINCT trip_id FROM ${trips} t WHERE block_id IN ${inList(blockIds)}`,
      )
      addAll(
        full,
        mates.map((row) => text(row.trip_id)),
      )
    }
    addAll(full, otherForms(notices, "trips.txt", A.trips))
    contextTrips = full.size - A.trips.size
    addAll(shapes, A.shapes)
    return {
      affected: A,
      contextTrips,
      filter: { trips: [...full], markerStops, shapes: [...shapes] },
    }
  }
  // No trip of A: stop_times (and shapes, when A has none) would be empty or hold marker trips
  // only, and an empty file does not parse. One filler row (and its shape) of a trip whose route,
  // service, shape and first stop are not in A keeps both files parsing; the rules then say things
  // only about the filler, which the merge leaves out.
  let fillerTrip: string | null = null
  const shapes = new Set(A.shapes)
  if (trips && stopTimes) {
    const shape = col(sources, "trips", "shape_id")
    const [filler] = await rowsOf(
      conn,
      `SELECT t.trip_id, ${shape} AS shape_id FROM ${trips} t
       WHERE ${notInList("t.trip_id", A.trips)} AND ${notInList("t.route_id", A.routes)}
         AND ${notInList("t.service_id", A.services)}
         AND (${shape} IS NULL OR ${notInList(String(shape), A.shapes)})
         AND (SELECT st.stop_id FROM ${stopTimes} st WHERE st.trip_id = t.trip_id
              ORDER BY st.stop_sequence LIMIT 1) IS NOT NULL
         AND ${notInList(
           `(SELECT st.stop_id FROM ${stopTimes} st WHERE st.trip_id = t.trip_id ORDER BY st.stop_sequence LIMIT 1)`,
           A.stops,
         )}
       ORDER BY t.trip_id LIMIT 1`,
    )
    if (filler) {
      fillerTrip = text(filler.trip_id)
      const id = text(filler.shape_id)
      if (id && shapes.size === 0) shapes.add(id)
    }
  }
  return {
    affected: A,
    contextTrips,
    filter: { trips: [...full], markerStops, shapes: [...shapes], fillerTrip },
  }
}

// ---------------------------------------------------------------- parse gate

// A file with a row the loader cannot parse (one of these ERRORs) is UNPARSABLE_ROWS, and every
// file validator that reads it is skipped for the whole feed (validate_core.sql, the files'
// `parsed` flag; gtfs_validation_parsed in each rule). The core group's ERROR codes
// (validate_registry.sql); missing_required_field is also a stop_times rule's, and is counted here
// too, which can only cost a full validation, never a wrong result.
const PARSE_ERRORS = new Set([
  "csv_parsing_failed",
  "duplicated_column",
  "empty_column_name",
  "empty_file",
  "empty_required_file",
  "invalid_character",
  "invalid_color",
  "invalid_date",
  "invalid_float",
  "invalid_integer",
  "invalid_line_ending",
  "invalid_row_length",
  "invalid_time",
  "invalid_timezone",
  "invalid_url",
  "missing_required_column",
  "missing_required_field",
  "missing_required_file",
  "new_line_in_value",
  "number_out_of_range",
])

// The sub-feed holds these files in part only; the others are complete.
const PARTIAL_FILES = new Set(["stop_times.txt", "shapes.txt"])

const noticeFile = (row: NoticeRow): string | null => {
  if (row.filename) return row.filename
  try {
    const value = JSON.parse(row.notice) as { filename?: unknown }
    return typeof value.filename === "string" ? value.filename : null
  } catch {
    return null
  }
}

const unparsedFiles = (
  rows: readonly NoticeRow[],
  keep: (row: NoticeRow) => boolean = () => true,
) => {
  const files = new Set<string>()
  for (const row of rows) {
    if (!PARSE_ERRORS.has(row.code) || !keep(row)) continue
    const file = noticeFile(row)
    if (file) files.add(file)
  }
  return files
}

const sameSet = (a: ReadonlySet<string>, b: ReadonlySet<string>) =>
  a.size === b.size && [...a].every((item) => b.has(item))

// Whether the recheck can be merged: the files that do not parse are the same before the edit, in
// the edited feed and in the sub-feed. For a complete file the sub-feed's state is the edited
// feed's; a partial file also stays unparsable through stored parse errors outside A.
export const parseGateHolds = (
  stored: readonly NoticeRow[],
  rechecked: readonly NoticeRow[],
  affected: readonly EntityRef[],
): boolean => {
  const keys = new Set(affected.map(entityKey))
  const before = unparsedFiles(stored)
  const sub = unparsedFiles(rechecked)
  const outside = unparsedFiles(
    stored,
    (row) =>
      PARTIAL_FILES.has(noticeFile(row) ?? "") &&
      !noticeSubjects(row).some((ref) => keys.has(entityKey(ref))),
  )
  const after = new Set([...sub, ...outside])
  return sameSet(before, after) && sameSet(sub, after)
}

// ---------------------------------------------------------------- runner and stats

let runner: RecheckRunner | null = null

// Tests (the WASM harness) give their own runner; the app uses recheckRunner.ts.
export const configureRecheckRunner = (value: RecheckRunner | null): void => {
  runner = value
}

// Not a static import, and not an import() esbuild would follow: the runner opens the validation
// database (context/duckdbConfig, whose DuckDB bundles are Vite `?url` assets), and the modules that
// save edits are also bundled without Vite (the duckdb-client and web tests).
const getRunner = async (): Promise<RecheckRunner> => {
  if (runner) return runner
  const load = import.meta.glob<{ defaultRecheckRunner: RecheckRunner }>("./recheckRunner.ts")[
    "./recheckRunner.ts"
  ]
  if (!load) throw new Error("The recheck runner is not bundled")
  return (await load()).defaultRecheckRunner
}

export type RecheckStats = {
  affected: Record<keyof Affected, number>
  contextTrips: number
  files: Record<string, number>
  ms: { snapshot: number; expand: number; build: number; validate: number; total: number }
  notices: { sub: number; added: number }
  merged: boolean
  // the edit changed whether a file parses: the whole feed was validated
  fallback: boolean
  error: string | null
}

let lastStats: RecheckStats | null = null
export const getLastRecheckStats = (): RecheckStats | null => lastStats

// ---------------------------------------------------------------- eligibility and lineage

// Only a complete validation with its notices is rechecked (no partial results without an import's
// baseline).
export const canRecheck = (value: StoredValidation | null): value is StoredValidation =>
  Boolean(
    value &&
    !value.skipped &&
    !value.noticesDropped &&
    value.outcome.status === "complete" &&
    value.outcome.notices,
  )

// Validate again also takes a complete validation whose notices were not kept after a reload.
export const canRevalidate = (value: StoredValidation | null): value is StoredValidation =>
  Boolean(value && !value.skipped && value.outcome.status === "complete")

// Validation on request: a dataset imported without validation (Skip validation, or no file in the
// prompt's Validation column).
export const canValidateOnRequest = (value: StoredValidation | null): value is StoredValidation =>
  Boolean(value && value.skipped && !value.validationOnly)

// ---------------------------------------------------------------- file sets
//
// A recheck validates the files that were both validated and imported (recheckLeftOut leaves the
// others out of its feed and drops the notices that only say they are absent). Files validated at
// import but not imported (validatedNotImported) are not in the dataset, so the recheck cannot read
// them: every stored notice that needs one (noticeFiles: the files its rule reads, whatever file
// the notice is about) is kept as stored, and what the recheck says for those notices is dropped
// (it was found without the file). The report then says these notices may be out of date
// (notRechecked).
export const keepingValidatedNotImported = (
  start: StoredValidation,
  merge: (stored: StoredValidation) => StoredValidation,
): StoredValidation => {
  const keep = new Set(validatedNotImported(start))
  const outcome = start.outcome
  if (keep.size === 0 || outcome.status !== "complete" || !outcome.notices) return merge(start)
  const needsKept = (row: NoticeRow) => noticeFiles(row).some((file) => keep.has(file))
  const kept = outcome.notices.filter(needsKept)
  const next = merge({
    ...start,
    outcome: { ...outcome, notices: outcome.notices.filter((row) => !needsKept(row)) },
  })
  if (next.outcome.status !== "complete") return next
  const notices = [...(next.outcome.notices ?? []).filter((row) => !needsKept(row)), ...kept]
  const summary = summarize(notices)
  return {
    ...next,
    outcome: { ...next.outcome, notices, summary, counts: countNotices(summary) },
    notRechecked: { files: [...keep] },
  }
}

// A stored validation and the ones rechecks made from it share an epoch; a new import or a reset
// starts a new one, and rechecks begun in an older epoch are discarded.
const epochs = new WeakMap<object, number>()
let nextEpoch = 1
const epochOf = (value: StoredValidation): number => {
  let epoch = epochs.get(value)
  if (epoch === undefined) {
    epoch = nextEpoch++
    epochs.set(value, epoch)
  }
  return epoch
}

// Stores `next` as the successor of `previous` (same epoch: queued rechecks still apply).
const storeSuccessor = (previous: StoredValidation, next: StoredValidation) => {
  const value = withUnreadOf(previous, next)
  epochs.set(value, epochOf(previous))
  setValidationStatus(value)
}

// The edit's notices were not rechecked, so the stored ones about it may be stale: the report
// says so until the whole edited feed is validated (Validate again) or a new import replaces it.
const markOutdated = (stored: StoredValidation, reason: string) => {
  if (stored.outdated?.reason === reason) return
  storeSuccessor(stored, { ...stored, outdated: { reason } })
}

export const NOTICES_NOT_KEPT_REASON =
  "The report's notices were not kept after the page reloaded, so edits cannot be rechecked."

// ---------------------------------------------------------------- queue

const RECHECK_SAVE_WAIT_MS = 15_000

type Queued = { pending: PendingRecheck; done: () => void }
let queue: Queued[] = []
// Trials (recheckTrial): each runs alone, once the saves' rechecks are done.
let trials: { run: () => Promise<void>; drop: () => void }[] = []
let draining: Promise<void> | null = null

// Reads the feed: `read` gets a connection that sees the rows to validate. A trial's rows exist only
// while `read` runs.
type ReadFeed = <T>(read: (conn: any) => Promise<T>) => Promise<T>

const emptyStats = (): RecheckStats => ({
  affected: { stops: 0, trips: 0, routes: 0, services: 0, shapes: 0, pathways: 0 },
  contextTrips: 0,
  files: {},
  ms: { snapshot: 0, expand: 0, build: 0, validate: 0, total: 0 },
  notices: { sub: 0, added: 0 },
  merged: false,
  fallback: false,
  error: null,
})

const mergeScopes = (items: readonly PendingRecheck[]): Scope => {
  const seeds = normalizeSeeds({})
  let before: Snapshot | null = { stops: {}, trips: {}, routes: {}, services: {}, pathways: {} }
  for (const { scope } of items) {
    for (const key of KEYS) seeds[key] = [...new Set([...seeds[key], ...scope.seeds[key]])]
    if (!scope.before) before = null
    if (before && scope.before) {
      // the earliest snapshot of an id is its state before the whole batch
      for (const kind of ["stops", "trips", "routes", "services", "pathways"] as const) {
        const into = before[kind] as Record<string, unknown>
        for (const [id, value] of Object.entries(scope.before[kind]))
          if (!(id in into)) into[id] = value
      }
    }
  }
  return { seeds, before }
}

const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error))

// The whole edited feed, validated (an edit changed whether a file parses, or Validate again). Its
// row keys are read from the validator's rows, as at import: parsing the whole feed's files again
// in JS (withRowKeys) would hold all of them in memory at once.
const validateWholeFeed = async (
  feed: ReadFeed,
  start: StoredValidation,
  stats: RecheckStats,
  signal: AbortSignal,
): Promise<StoredValidation> => {
  stats.fallback = true
  const leftOut = recheckLeftOut(start)
  // The files left out of the import are not in the dataset, whatever tables exist; those left out
  // of the validation are not in the rechecked feed either (recheckLeftOut).
  const unread = unreadCoordinates(start)
  const all = await feed(async (conn) =>
    buildFeed(conn, null, await exportSources(conn, start.leftOut ?? []), leftOut, unread),
  )
  for (const file of all) stats.files[file.name] = file.rows
  // The runner checks the feed against the validation's memory budget before it loads anything
  // (client.ts checkValidationMemory): a feed over it is refused with the too-large message.
  const whole = await (
    await getRunner()
  )(start.label, all, start.outcome.date, {
    signal,
    resolveRowKeys: true,
    leftOut,
  })
  if (whole.status !== "complete" || !whole.notices) {
    throw new Error(
      whole.status === "complete" ? "The validation returned no notices" : whole.message,
    )
  }
  const rows = dropLeftOutNotices(whole.notices, leftOut)
  return keepingValidatedNotImported(start, (stored) => replaceAllNotices(stored, rows))
}

// The affected parts of the feed, validated and merged into the report; the whole feed when an edit
// changed whether a file parses. `keepFixes`: recheckMerge.ts applyRecheck.
const validateAffected = async (
  feed: ReadFeed,
  start: StoredValidation,
  scope: Scope,
  keepFixes: boolean,
  stats: RecheckStats,
  signal: AbortSignal,
): Promise<StoredValidation> => {
  const leftOut = recheckLeftOut(start)
  const t1 = performance.now()
  const storedRows = start.outcome.status === "complete" ? (start.outcome.notices ?? []) : []
  const unread = unreadCoordinates(start)
  const { context, files, expanded } = await feed(async (conn) => {
    const sources = await exportSources(conn, start.leftOut ?? [])
    const context = await expandAffected(conn, scope, sources, storedRows)
    const expanded = performance.now()
    const files = await buildFeed(conn, context.filter, sources, leftOut, unread)
    return { context, files, expanded }
  })
  const t3 = performance.now()
  for (const key of KEYS) stats.affected[key] = context.affected[key].size
  stats.contextTrips = context.contextTrips
  for (const file of files) stats.files[file.name] = file.rows
  const outcome: ValidationOutcome = await (
    await getRunner()
  )(start.label, files, start.outcome.date, { signal, resolveRowKeys: true, leftOut })
  stats.ms.expand = expanded - t1
  stats.ms.build = t3 - expanded
  stats.ms.validate = performance.now() - t3
  if (outcome.status !== "complete" || !outcome.notices) {
    throw new Error(
      outcome.status === "complete" ? "The recheck returned no notices" : outcome.message,
    )
  }
  const rows = withRowKeys(dropLeftOutNotices(outcome.notices, leftOut), files)
  stats.notices.sub = rows.length
  const affected = affectedRefs(context.affected)
  if (parseGateHolds(storedRows, rows, affected)) {
    return keepingValidatedNotImported(start, (stored) =>
      applyRecheck(stored, affected, rows, keepFixes),
    )
  }
  // Whether a file parses changed (or differs between the sub-feed and the feed): the rules that
  // read it turn off or on for the whole feed, so validate all of it.
  const next = await validateWholeFeed(feed, start, stats, signal)
  stats.ms.validate = performance.now() - t3
  return next
}

// Validation on request of a dataset imported without validation: the imported files, with the
// same memory check as Validate again. The result replaces the skipped report; the files that were
// not imported are not validated.
const validateImportedFeed = async (
  feed: ReadFeed,
  start: StoredValidation,
  stats: RecheckStats,
  signal: AbortSignal,
): Promise<StoredValidation> => {
  stats.fallback = true
  const leftOut = start.leftOut ?? []
  const all = await feed(async (conn) =>
    buildFeed(conn, null, await exportSources(conn, leftOut), leftOut),
  )
  for (const file of all) stats.files[file.name] = file.rows
  const whole = await (
    await getRunner()
  )(start.label, all, start.outcome.date, { signal, resolveRowKeys: true, leftOut })
  if (whole.status === "cancelled") throw new Error(whole.message)
  const outcome: ValidationOutcome =
    whole.status === "complete" && whole.notices
      ? (() => {
          const notices = dropLeftOutNotices(whole.notices, leftOut)
          const summary = summarize(notices)
          return { ...whole, notices, summary, counts: countNotices(summary) }
        })()
      : whole
  return {
    version: 1,
    label: start.label,
    outcome,
    ...fileSetFields(leftOut, leftOut),
  }
}

// The running batch's stop (stopRechecks).
let current: AbortController | null = null

const runBatch = async (items: Queued[]) => {
  const start = getValidationStatus()
  const live = start
    ? items.filter(
        (item) =>
          item.pending.epoch === epochOf(start) &&
          (item.pending.request
            ? canValidateOnRequest(start)
            : item.pending.full
              ? canRevalidate(start)
              : canRecheck(start)),
      )
    : []
  const discarded = items.filter((item) => !live.includes(item))
  for (const item of discarded) {
    recheckFinished(null)
    item.done()
  }
  if (!live.length || !start) return
  let error: string | null = null
  const t0 = performance.now()
  const stats = emptyStats()
  const full = live.some((item) => item.pending.full)
  const request = live.some((item) => item.pending.request)
  const controller = new AbortController()
  current = controller
  try {
    const conn = live[live.length - 1].pending.conn
    const feed: ReadFeed = (read) => read(conn)
    const t1 = performance.now()
    stats.ms.snapshot = t1 - t0
    let next: StoredValidation
    if (request) {
      next = await validateImportedFeed(feed, start, stats, controller.signal)
      stats.ms.validate = performance.now() - t1
    } else if (full) {
      // Validate again: the saves batched with it are covered by the whole feed's validation.
      next = await validateWholeFeed(feed, start, stats, controller.signal)
      stats.ms.validate = performance.now() - t1
    } else {
      const scope = mergeScopes(live.map((item) => item.pending))
      const keepFixes = live.every((item) => item.pending.fix)
      next = await validateAffected(feed, start, scope, keepFixes, stats, controller.signal)
    }
    // A new import or a reset while this ran: its result belongs to a feed that is gone.
    if (getValidationStatus() !== start) return
    stats.notices.added =
      next.outcome.status === "complete"
        ? (next.outcome.notices ?? []).filter((row) => row.origin === "edit").length
        : 0
    storeSuccessor(start, next)
    stats.merged = true
  } catch (failure) {
    error = errorText(failure)
    const stopped = controller.signal.aborted
    if (!stopped) {
      logger.warn(
        "Recheck after save failed; the stored validation is marked out of date:",
        failure,
      )
    }
    if (getValidationStatus() === start && request && !stopped) {
      // Validation on request: the report says why it could not validate (a feed over the memory
      // budget gets the too-large message); the dataset stays as it was imported.
      storeSuccessor(start, {
        ...start,
        outcome: {
          label: start.label,
          date: start.outcome.date,
          status: "failed",
          message: error,
          detail: error,
        },
      })
    } else if (getValidationStatus() === start && !request) {
      markOutdated(
        start,
        stopped
          ? full
            ? "Validating the edited feed was stopped."
            : "Rechecking an edit was stopped."
          : full
            ? `Validating the edited feed failed: ${error}`
            : `Rechecking an edit failed: ${error}`,
      )
    }
  } finally {
    if (current === controller) current = null
    stats.ms.total = performance.now() - t0
    stats.error = error
    lastStats = stats
    // A stop is not a failure to show: the feed it was about is being replaced.
    const shown = controller.signal.aborted ? null : error
    for (const item of live) {
      recheckFinished(shown)
      item.done()
    }
  }
}

const drain = async () => {
  while (queue.length || trials.length) {
    if (queue.length) {
      const batch = queue
      queue = []
      await runBatch(batch)
    } else {
      await trials.shift()?.run()
    }
  }
}

const startDraining = () => {
  if (draining) return
  draining = drain().finally(() => {
    draining = null
    // Queued after drain's last look for work.
    if (queue.length || trials.length) startDraining()
  })
}

// Validates edits that are not saved (the Edits page's Run validation on a fix): the report as it is
// (`before`) and as it would be with them (`after`). `write` makes the edits on a connection of its
// own, in a transaction that is undone once the files are built, so nothing else ever sees them and
// the stored report stays as it is. `seeds`: what the edits change, as for a save; null validates the
// whole feed. Waits for the saves' rechecks. Rejects when it cannot validate, or with an AbortError
// when `signal` (or a new import) stops it.
export const recheckTrial = (
  open: () => Promise<any>,
  seeds: RecheckSeeds | null,
  write: (conn: any) => Promise<void>,
  signal?: AbortSignal,
): Promise<{ before: StoredValidation; after: StoredValidation }> => {
  const stopped = () => new DOMException("Validation stopped.", "AbortError")
  return new Promise((resolve, reject) => {
    const run = async () => {
      const controller = new AbortController()
      const stop = () => controller.abort()
      signal?.addEventListener("abort", stop, { once: true })
      if (signal?.aborted) stop()
      current = controller
      trialStarted()
      let conn: any = null
      try {
        const start = getValidationStatus()
        if (controller.signal.aborted) throw stopped()
        if (!canRecheck(start)) throw new Error("There is no validation report to compare with.")
        conn = await open()
        const own = conn
        const feed: ReadFeed = async (read) => {
          await own.query("BEGIN TRANSACTION")
          try {
            await write(own)
            return await read(own)
          } finally {
            await own.query("ROLLBACK")
          }
        }
        let after: StoredValidation
        if (seeds) {
          const normalized = normalizeSeeds(seeds)
          const sources = await exportSources(own, start.leftOut ?? [])
          const scope = { seeds: normalized, before: await takeSnapshot(own, normalized, sources) }
          after = await validateAffected(feed, start, scope, true, emptyStats(), controller.signal)
        } else {
          after = await validateWholeFeed(feed, start, emptyStats(), controller.signal)
        }
        resolve({ before: start, after })
      } catch (error) {
        reject(controller.signal.aborted ? stopped() : error)
      } finally {
        signal?.removeEventListener("abort", stop)
        if (current === controller) current = null
        await conn?.close?.().catch(() => {})
        trialFinished()
      }
    }
    trials.push({ run, drop: () => reject(stopped()) })
    startDraining()
  })
}

// The recheck's row-level notices that the validator's rows gave no ids get them from the sub-feed's own.
export const withRowKeys = (
  rows: readonly NoticeRow[],
  files: readonly FeedFile[],
): NoticeRow[] => {
  const lookup = rowKeyIndex(files, ROW_KEY_COLUMNS)
  return rows.map((row) => {
    const filename = noticeFilename(row)
    if (row.rowKey || !filename || row.csvRowNumber === null) return row
    const rowKey = lookup(filename, row.csvRowNumber)
    return rowKey ? { ...row, rowKey } : row
  })
}

// Before a save's writes: the seeds and their relations as they are now. `fix`: the writes are fixes
// of the report. Never throws.
export const recheckBefore = async (
  conn: any,
  seeds: RecheckSeeds,
  fix = false,
): Promise<PendingRecheck> => {
  const stored = getValidationStatus()
  const normalized = normalizeSeeds(seeds)
  if (!conn || !canRecheck(stored)) {
    return { conn, scope: { seeds: normalized, before: null }, epoch: null }
  }
  const epoch = epochOf(stored)
  try {
    const before = await takeSnapshot(
      conn,
      normalized,
      await exportSources(conn, stored.leftOut ?? []),
    )
    return { conn, scope: { seeds: normalized, before }, epoch, fix }
  } catch (error) {
    logger.warn("Recheck: could not read the edit's rows before saving:", error)
    return { conn, scope: { seeds: normalized, before: null }, epoch, fix }
  }
}

// After a save's writes: recheck the affected entities, one recheck at a time (saves queued while
// one runs join the next). Resolves when the recheck is merged, or after `waitMs` while it goes on in
// the background (null: no cap). Never throws: a failed recheck keeps the stored notices and marks
// the report out of date, as does a save the report cannot follow (its notices were not kept after a
// reload).
export const recheckAfterSave = (
  pending: PendingRecheck | null | undefined,
  waitMs: number | null = RECHECK_SAVE_WAIT_MS,
): Promise<void> => {
  if (!pending) return Promise.resolve()
  const stored = getValidationStatus()
  if (pending.epoch === null) {
    if (pending.conn && canRevalidate(stored) && !canRecheck(stored)) {
      markOutdated(stored, NOTICES_NOT_KEPT_REASON)
    }
    return Promise.resolve()
  }
  if (!canRecheck(stored) || epochOf(stored) !== pending.epoch) return Promise.resolve()
  return enqueue(pending, waitMs)
}

// Validate again (the Validation page, when the report is out of date): the whole edited feed, in
// the recheck queue. Resolves when it is merged (no 15 s cap: the user waits on the page).
export const revalidateAll = (conn: any): Promise<void> => {
  const stored = getValidationStatus()
  if (!conn || !canRevalidate(stored)) return Promise.resolve()
  return enqueue(
    {
      conn,
      scope: { seeds: normalizeSeeds({}), before: null },
      epoch: epochOf(stored),
      full: true,
    },
    null,
  )
}

// Validation on request (the Validation page, for a dataset imported without validation): the
// imported files, in the recheck queue. Resolves when it is stored.
export const validateImported = (conn: any): Promise<void> => {
  const stored = getValidationStatus()
  if (!conn || !canValidateOnRequest(stored)) return Promise.resolve()
  return enqueue(
    {
      conn,
      scope: { seeds: normalizeSeeds({}), before: null },
      epoch: epochOf(stored),
      full: true,
      request: true,
    },
    null,
  )
}

const SEED_KEYS: Record<EntityKind, keyof RecheckSeeds> = {
  stop: "stops",
  trip: "trips",
  route: "routes",
  service: "services",
  shape: "shapes",
  pathway: "pathways",
}

// The seeds of a notice's subjects (entities.ts noticeSubjects).
export const subjectSeeds = (refs: readonly EntityRef[]): RecheckSeeds => {
  const seeds: Record<string, string[]> = {}
  for (const ref of refs) {
    const key = SEED_KEYS[ref.kind]
    seeds[key] = [...(seeds[key] ?? []), ref.id]
  }
  return seeds as RecheckSeeds
}

// Check again: validates a notice's subjects and the entities they touch, as a save of them would,
// and merges the result. No view offers it at the moment (a page's validation section shows only
// the notice; a save rechecks by itself); kept, with its tests, for a view that does.
// Their state before is unknown, so every relation of theirs counts as changed (expandAffected);
// a notice found again is kept as stored (applyRecheck). Resolves when it is merged (no 15 s cap).
// Never throws: a failure marks the report out of date and is in
// recheckState's lastError, as after a save.
export const recheckSubjects = (conn: any, refs: readonly EntityRef[]): Promise<void> => {
  const stored = getValidationStatus()
  if (!conn || refs.length === 0 || !canRecheck(stored)) return Promise.resolve()
  return enqueue(
    {
      conn,
      scope: { seeds: normalizeSeeds(subjectSeeds(refs)), before: null },
      epoch: epochOf(stored),
    },
    null,
  )
}

// Queues a recheck. Resolves when it is merged, or after `waitMs` while it goes on (null: no cap).
const enqueue = (pending: PendingRecheck, waitMs: number | null): Promise<void> => {
  recheckStarted()
  let done = () => {}
  const finished = new Promise<void>((resolve) => {
    done = resolve
  })
  queue.push({ pending, done })
  startDraining()
  if (waitMs === null) return finished
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    finished,
    new Promise<void>((resolve) => {
      timer = setTimeout(resolve, waitMs)
    }),
  ]).finally(() => clearTimeout(timer))
}

// Resolves once no recheck is queued or running (tests).
export const rechecksIdle = async (): Promise<void> => {
  while (draining) await draining
}

// Before an import validates the feed that replaces this one: drops the queued rechecks and
// Validate again, stops the running one (its validation database is terminated at once), and
// resolves once none runs, so a recheck's validation database is never open beside the import's.
// Their results would be discarded anyway: the import has cleared the stored validation.
export const stopRechecks = async (): Promise<void> => {
  const dropped = queue
  queue = []
  for (const item of dropped) {
    recheckFinished(null)
    item.done()
  }
  const droppedTrials = trials
  trials = []
  for (const trial of droppedTrials) trial.drop()
  current?.abort()
  await rechecksIdle()
}

// The seeds of an Edit table's rows (all of them, or those whose `column` is `value`): for saves
// that revert or clear edits (the Export page).
const EDIT_TABLE_SEEDS: Record<string, [keyof RecheckSeeds, string][]> = {
  EditStopTable: [["stops", "stop_id"]],
  EditPathwayTable: [
    ["pathways", "pathway_id"],
    ["stops", "from_stop_id"],
    ["stops", "to_stop_id"],
  ],
  EditRouteTable: [["routes", "route_id"]],
  EditTripsTable: [["trips", "trip_id"]],
  EditStopTimesTable: [
    ["trips", "trip_id"],
    ["stops", "stop_id"],
  ],
  EditCalendarTable: [["services", "service_id"]],
  EditCalendarDatesTable: [["services", "service_id"]],
}

export const editTableSeeds = async (
  conn: any,
  table: string,
  where?: { column: string; value: unknown },
): Promise<RecheckSeeds> => {
  const columns = EDIT_TABLE_SEEDS[table]
  if (!columns || !conn) return {}
  try {
    const filter =
      where && /^\w+$/.test(where.column)
        ? ` WHERE CAST(${where.column} AS VARCHAR) = ${quote(String(where.value ?? ""))}`
        : ""
    const rows = await rowsOf(
      conn,
      `SELECT DISTINCT ${columns.map(([, column]) => column).join(", ")} FROM ${table}${filter}`,
    )
    const seeds: Record<string, string[]> = {}
    for (const [key, column] of columns) {
      seeds[key] = [...(seeds[key] ?? []), ...clean(rows.map((row) => text(row[column])))]
    }
    return seeds as RecheckSeeds
  } catch (error) {
    logger.warn(`Recheck: could not read ${table}:`, error)
    return {}
  }
}

// One call for a save site whose writes are a single function: snapshot, write, recheck.
export const withRecheck = async <T>(
  conn: any,
  seeds: RecheckSeeds,
  write: () => Promise<T>,
): Promise<T> => {
  const pending = await recheckBefore(conn, seeds)
  const result = await write()
  await recheckAfterSave(pending)
  return result
}
