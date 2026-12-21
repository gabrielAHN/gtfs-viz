// Where in GTFS Viz a validation notice is best shown: its primary subject's view (a station's
// page, a platform on its station's parts map, a stop on the stops map, a trip in the trips table,
// a route's page, a service on its route's service tab, a pathway on its station's pathways flow view).
//
// The mapping is pure. What it needs to know about the dataset (a stop's location type and
// parent, which trip uses a shape, ...) comes in as a `LinkLookup`, which
// lib/duckdb/DataFetching/fetchValidationLinks.ts reads from the app's current data, edits included.
import { entityKey, parseEntityKey, subjectLabel, type EntityRef } from "./entities"
import { noticeFocusSearch } from "./noticeFocus"
import { NOTICE_KEY_PATTERN } from "./noticeKey"
import { MAP_VIEW_CODES, STOP_ROW_CODES } from "./tripNoticeMarks"

// A TanStack Router target: `to` is the route's path pattern (with `$param`s in `params`).
export type LinkTarget = {
  to: string
  params?: Record<string, string>
  search?: Record<string, string>
  // Set when the target is the closest place, not the subject itself: why the subject is not
  // selected there (the Validation row says it beside the link).
  note?: string
}

// What the dataset says about a stop, from stops.txt as edited.
export type StopLookup = {
  // GTFS location_type; a missing value is 0 (a stop or platform).
  locationType: number
  parentStation: string | null
}

export type LinkLookup = {
  // The stops that were asked for, and their parents and grandparents (to find a station).
  stops: ReadonlyMap<string, StopLookup>
  // Pathways that exist, with their two ends.
  pathways: ReadonlyMap<string, { fromStopId: string | null; toStopId: string | null }>
  // Whether the dataset has any pathways (pathways.txt may have been left out of the import).
  pathwaysImported: boolean
  // Whether the dataset has any stop times (stop_times.txt may have been left out of the import):
  // without them the trips view has nothing to compare.
  stopTimesImported: boolean
  routes: ReadonlySet<string>
  trips: ReadonlySet<string>
  // A route one of whose trips uses the service; absent when no trip uses it.
  serviceRoutes: ReadonlyMap<string, string>
  // The services in calendar.txt or calendar_dates.txt (used by a trip or not).
  services: ReadonlySet<string>
  // A trip that uses the shape; absent when no trip uses it.
  shapeTrips: ReadonlyMap<string, string>
  // The trip of a stop_times.txt row (the file's row number, header = 1) a notice names.
  stopTimeRowTrips: ReadonlyMap<number, string>
}

export const emptyLinkLookup = (): LinkLookup => ({
  stops: new Map(),
  pathways: new Map(),
  pathwaysImported: false,
  stopTimesImported: false,
  routes: new Set(),
  trips: new Set(),
  serviceRoutes: new Map(),
  services: new Set(),
  shapeTrips: new Map(),
  stopTimeRowTrips: new Map(),
})

const STATION = 1

// The ids a set of subjects needs the lookup to answer, by kind (what fetchValidationLinks reads).
export type LinkIds = {
  stops: string[]
  pathways: string[]
  routes: string[]
  trips: string[]
  services: string[]
  shapes: string[]
  // stop_times.txt rows whose trip a link opens (linkStopTimeRow).
  stopTimeRows: number[]
}

export const linkIds = (
  refs: readonly EntityRef[],
  stopTimeRows: readonly number[] = [],
): LinkIds => {
  const sets = {
    stop: new Set<string>(),
    pathway: new Set<string>(),
    route: new Set<string>(),
    trip: new Set<string>(),
    service: new Set<string>(),
    shape: new Set<string>(),
  }
  for (const ref of refs) sets[ref.kind].add(ref.id)
  const sorted = (set: Set<string>) => [...set].sort()
  return {
    stops: sorted(sets.stop),
    pathways: sorted(sets.pathway),
    routes: sorted(sets.route),
    trips: sorted(sets.trip),
    services: sorted(sets.service),
    shapes: sorted(sets.shape),
    stopTimeRows: [...new Set(stopTimeRows)].sort((a, b) => a - b),
  }
}

// What a notice's link knows about the notice beyond its fields: a notice found by rechecking edits
// names rows of the rechecked files, not of the import; `noticeKey` (noticeKey.ts) is carried in the
// landing's URL so its warning shows that notice.
export type LinkOptions = { edited?: boolean; noticeKey?: string }

// The stop_times.txt row whose trip a notice's link opens (STOP_ROW_CODES: a stop time at a station
// or entrance), or null.
export const linkStopTimeRow = (
  code: string,
  fields?: Readonly<Record<string, unknown>>,
  options?: LinkOptions,
): number | null => {
  if (!STOP_ROW_CODES.has(code) || options?.edited) return null
  const row = fields?.stopTimeCsvRowNumber
  return typeof row === "number" && Number.isInteger(row) && row > 1 ? row : null
}

// The station a stop belongs to: itself when it is one, else its parent, else its grandparent
// (a boarding area's parent is a platform), when that is a station.
export const stationOfStop = (id: string, lookup: LinkLookup): string | null => {
  let current = id
  for (let depth = 0; depth < 3; depth++) {
    const stop = lookup.stops.get(current)
    if (!stop) return null
    if (stop.locationType === STATION) return current
    if (!stop.parentStation) return null
    current = stop.parentStation
  }
  return null
}

// The pathway-graph notices whose subject is a location, not a pathway. The pathways flow view
// shows such a location selected (a platform, entrance or generic node, also one no pathway
// reaches), which the parts map cannot: it draws no pathways.
const PATHWAY_LOCATION_CODES: ReadonlySet<string> = new Set([
  "pathway_unreachable_location",
  "pathway_dangling_generic_node",
])
const BOARDING_AREA = 4

const stopTarget = (id: string, lookup: LinkLookup, code?: string): LinkTarget | null => {
  const stop = lookup.stops.get(id)
  if (!stop) return null
  if (stop.locationType === STATION) {
    return { to: "/stations/station/$stationId", params: { stationId: id } }
  }
  if (stop.parentStation) {
    const station = stationOfStop(stop.parentStation, lookup)
    if (station) {
      // A boarding area is not a node of the flow view (it lists no boarding areas), and without
      // pathways in the import the flow has nothing to show: the parts map.
      if (
        code &&
        PATHWAY_LOCATION_CODES.has(code) &&
        lookup.pathwaysImported &&
        stop.locationType !== BOARDING_AREA
      ) {
        return {
          to: "/stations/pathways/flow/column",
          search: { selectedStationId: station, selectedNodeId: id },
        }
      }
      // The parts map lists only a station's own children: a boarding area (its parent is a
      // platform) or a stop under another stop cannot be selected there, so its parent is, with a note.
      if (stop.parentStation !== station) {
        return {
          to: "/stations/parts/map",
          search: { selectedStationId: station, selectedNodeId: stop.parentStation },
          note:
            stop.locationType === BOARDING_AREA
              ? "Boarding area not shown on this map: its platform is selected"
              : "Stop not shown on this map: its parent stop is selected",
        }
      }
      // /stations/station/$stationId/parts redirects to a parts/map route that does not exist
      // (it shows "Not Found"); the station parts map is /stations/parts/map.
      return {
        to: "/stations/parts/map",
        search: { selectedStationId: station, selectedNodeId: id },
      }
    }
  }
  // The stops map and table list the stops with no parent (StopsTable): a stop whose parent is not
  // in the feed has no row there, so no view shows it.
  if (stop.parentStation) return null
  return { to: "/stops/map", search: { selectedStopId: id } }
}

// A trip's landing. A notice about the trip against its shape, or about a shape opened through the
// trip (tripNoticeMarks.ts group C), opens the trip's Map, which draws the stop or shape point at
// fault; the others the Timetable (no `view`, as before). Without stop times the trips view has no
// tabs, so the trip opens as before.
const tripTarget = (id: string, lookup: LinkLookup, code?: string): LinkTarget | null => {
  if (!lookup.trips.has(id)) return null
  const map = code !== undefined && MAP_VIEW_CODES.has(code) && lookup.stopTimesImported
  return { to: "/trips/table", search: { selectedTripId: id, ...(map ? { view: "map" } : {}) } }
}

// The view that best shows the entity, or null when there is none: the entity no longer exists
// (deleted, or a foreign key's missing parent), nothing in the dataset uses it (an unused shape,
// a service without trips) or it has no view of its own.
//
// `code` is the notice's code: some codes about a stop are best shown in another view.
export const noticeLinkTarget = (
  ref: EntityRef,
  lookup: LinkLookup,
  code?: string,
): LinkTarget | null => {
  switch (ref.kind) {
    case "stop":
      return stopTarget(ref.id, lookup, code)
    case "trip":
      return tripTarget(ref.id, lookup, code)
    case "route":
      return lookup.routes.has(ref.id)
        ? { to: "/routes/route/$routeId", params: { routeId: ref.id } }
        : null
    case "service": {
      const routeId = lookup.serviceRoutes.get(ref.id)
      if (routeId !== undefined) {
        return {
          to: "/routes/service",
          search: { selectedRouteId: routeId, selectedServiceId: ref.id },
        }
      }
      // A service no trip uses has no route: the service view shows it alone (its calendar strip,
      // marks and status).
      return lookup.services?.has(ref.id)
        ? { to: "/routes/service", search: { selectedServiceId: ref.id } }
        : null
    }
    case "shape": {
      const tripId = lookup.shapeTrips.get(ref.id)
      const target = tripId === undefined ? null : tripTarget(tripId, lookup, code)
      // The trips view has no shape page: the notice opens a trip that uses the shape, and says so.
      // The trip's selection status also lists its shape's notices, under the shape's name.
      return target
        ? { ...target, note: `Shape ${ref.id} has no page: a trip that uses it is opened` }
        : null
    }
    case "pathway": {
      const pathway = lookup.pathways.get(ref.id)
      if (!pathway) return null
      const station =
        (pathway.fromStopId && stationOfStop(pathway.fromStopId, lookup)) ||
        (pathway.toStopId && stationOfStop(pathway.toStopId, lookup)) ||
        null
      // The flow draws no station, no boarding area, no end that is not a stop of the feed and only
      // the pathways with both ends in its station, so a pathway with such an end, or between two
      // stations, has no edge there and nothing could be selected: the notice opens the station's
      // pathways view, whose status lists the pathway, and says why.
      const ends = [pathway.fromStopId, pathway.toStopId]
      const unseen = ends.find((end) => end && !lookup.stops.has(end))
      const hidden = ends.find((end) => {
        const type = end ? lookup.stops.get(end)?.locationType : undefined
        return type === STATION || type === BOARDING_AREA
      })
      const stations = ends.map((end) => (end ? stationOfStop(end, lookup) : null))
      const crossing = Boolean(stations[0] && stations[1] && stations[0] !== stations[1])
      if (station && (unseen || hidden || crossing)) {
        return {
          to: "/stations/pathways/flow/column",
          search: { selectedStationId: station },
          note: unseen
            ? "Pathway not shown: one end is not a stop of the feed"
            : hidden
              ? lookup.stops.get(hidden)?.locationType === STATION
                ? "Pathway not shown: one end is a station, which the pathways view does not draw"
                : "Pathway not shown: one end is a boarding area, which the pathways view does not draw"
              : "Pathway not shown: its ends are in two stations",
        }
      }
      return station
        ? {
            // /stations/pathways alone is an empty layout; only the flow editor selects a pathway from
            // selectedPathwayId (the pathways map does not).
            to: "/stations/pathways/flow/column",
            search: { selectedStationId: station, selectedPathwayId: ref.id },
          }
        : null
    }
  }
}

// The codes whose notice names two trips, and the trips view's `view` that shows how the two differ
// (undefined: the timetable, side by side). The compare view lists both trips' stops in one table.
export const TWO_TRIP_VIEWS: Readonly<Record<string, "timetable" | "timeline" | "map">> = {
  duplicate_trips: "timetable",
  block_trips_with_overlapping_stop_times: "timeline",
}
export const TWO_TRIP_CODES: ReadonlySet<string> = new Set(Object.keys(TWO_TRIP_VIEWS))

// The notice fields naming its two trips. The subjects list holds each trip once, so a duplicated
// trip id (both fields the same) is one subject: the fields tell it from a notice with one trip.
const TWO_TRIP_FIELDS: Readonly<Record<string, readonly [string, string]>> = {
  duplicate_trips: ["tripId1", "tripId2"],
  block_trips_with_overlapping_stop_times: ["tripIdA", "tripIdB"],
}

// The subjects a notice's link needs the lookup to know: both trips of a two-trip code, else the
// primary subject only.
export const linkSubjects = (code: string, subjects: readonly EntityRef[]): EntityRef[] =>
  subjects.slice(0, TWO_TRIP_CODES.has(code) ? 2 : 1)

// A notice's link: where it opens and the accessible name of the link.
export type NoticeLink = { target: LinkTarget; label: string }

const twoTripLink = (code: string, lookup: LinkLookup, a: string, b: string): NoticeLink | null => {
  const single = (id: string, note?: string): NoticeLink | null => {
    const target = tripTarget(id, lookup)
    return target ? { target: note ? { ...target, note } : target, label: `Open trip ${id}` } : null
  }
  if (a === b) return single(a, `Both notices name trip ${a}: its id is duplicated`)
  const hasA = lookup.trips.has(a)
  const hasB = lookup.trips.has(b)
  if (!hasA || !hasB) {
    if (!hasA && !hasB) return null
    return single(hasA ? a : b, `Trip ${hasA ? b : a} is not in the dataset`)
  }
  // The compare view shows how two trips' stop times differ: with no stop times there is nothing to
  // see, so the first trip opens alone and the note says why.
  if (!lookup.stopTimesImported) {
    return single(
      a,
      `Stop times not imported: trips cannot be compared, so only trip ${a} is opened`,
    )
  }
  const view = TWO_TRIP_VIEWS[code]
  return {
    target: {
      to: "/trips/table",
      search: {
        selectedTripId: a,
        compareTripIds: b,
        ...(view && view !== "timetable" ? { view } : {}),
      },
    },
    label: `Open trips ${a} and ${b} compared`,
  }
}

// The link of a notice from its subjects (primary first): the view that best shows it, or null.
// A two-trip notice opens the trips view comparing both trips.
export const noticeLink = (
  code: string,
  subjects: readonly EntityRef[],
  lookup: LinkLookup,
  fields?: Readonly<Record<string, unknown>>,
  options?: LinkOptions,
): NoticeLink | null => {
  const [first, second] = subjects
  if (!first) return null
  // A stop time at a station or entrance: the trip of its row, on the Timetable with the row marked
  // (the subject stays the stop); the stop's view when the row's trip is not known.
  const row = first.kind === "stop" ? linkStopTimeRow(code, fields, options) : null
  if (row !== null) {
    const tripId = lookup.stopTimeRowTrips?.get(row)
    const target = tripId === undefined ? null : tripTarget(tripId, lookup, code)
    if (target) return { target, label: `Open trip ${tripId}` }
  }
  if (TWO_TRIP_CODES.has(code) && first.kind === "trip") {
    const names = TWO_TRIP_FIELDS[code]
    const a = fields && names ? fields[names[0]] : undefined
    const b = fields && names ? fields[names[1]] : undefined
    if (typeof a === "string" && typeof b === "string" && a !== "" && b !== "") {
      return twoTripLink(code, lookup, a, b)
    }
    if (second?.kind === "trip") return twoTripLink(code, lookup, first.id, second.id)
  }
  const target = noticeLinkTarget(first, lookup, code)
  return target ? { target, label: `Open ${subjectLabel(first)}` } : null
}

// The entity whose selection status lists the notice on the landing view: the trip a two-trip link
// selects (the notice is about both trips), else the notice's primary subject (a station, trip or
// stop status lists it under that subject: a pathway, a shape or a child stop too).
const focusSubject = (link: NoticeLink, first: EntityRef): EntityRef => {
  const tripId = link.target.search?.selectedTripId
  return first.kind === "trip" && link.target.to === "/trips/table" && tripId
    ? { kind: "trip", id: tripId }
    : first
}

// A notice's link carrying the notice (`noticeCode`, `noticeSubject`, `noticeKey`): arriving from
// it, the landing view's selection status opens by itself with the notice's warning and the notice
// listed first.
export const focusedNoticeLink = (
  code: string,
  subjects: readonly EntityRef[],
  lookup: LinkLookup,
  fields?: Readonly<Record<string, unknown>>,
  options?: LinkOptions,
): NoticeLink | null => {
  const link = noticeLink(code, subjects, lookup, fields, options)
  if (!link) return null
  const focus = noticeFocusSearch(code, focusSubject(link, subjects[0]), options?.noticeKey)
  return { ...link, target: { ...link.target, search: { ...link.target.search, ...focus } } }
}

// The Validation page's search parameters: `code` (a notice code), `subject` (`kind:id`) and
// `notice` (noticeKey.ts: the notice whose row opens selected, its panel open). Anything else, or a
// malformed value, is dropped; a well-formed key no notice has selects nothing.
export type ValidationSearch = { code?: string; subject?: string; notice?: string }

export const validationSearch = (search: Record<string, unknown>): ValidationSearch => {
  const result: ValidationSearch = {}
  if (typeof search.code === "string" && /^[a-z][a-z0-9_]*$/.test(search.code)) {
    result.code = search.code
  }
  if (typeof search.subject === "string") {
    const ref = parseEntityKey(search.subject)
    if (ref) result.subject = entityKey(ref)
  }
  if (typeof search.notice === "string" && NOTICE_KEY_PATTERN.test(search.notice)) {
    result.notice = search.notice
  }
  return result
}
