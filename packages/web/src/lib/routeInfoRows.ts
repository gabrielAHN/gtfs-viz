// The rows of route Info's table. Always: Route ID, Route Name, Type and the counts. Arriving from a
// notice about a route field, that field's row is marked and, when the table does not show it
// (the colours, the short and long name, the description, the URL...), added after Route Name,
// read-only, with the value the route has. Pure: the route and the fields at fault in, rows out.

const BASE: ReadonlyArray<readonly [column: string, name: string]> = [
  ["route_id", "Route ID"],
  ["route_name", "Route Name"],
  ["route_type_name", "Type"],
  ["stop_count", "Stops"],
  ["station_count", "Stations"],
  ["trip_count", "Trips"],
]

// routes.txt fields whose value the table shows under another column.
const SHOWN_AS: Readonly<Record<string, string>> = {
  route_id: "route_id",
  route_type: "route_type_name",
}

// The fields Info can add, in the order it adds them, with the labels GTFS Viz's tables use.
const ADDED: ReadonlyArray<readonly [column: string, name: string]> = [
  ["agency_id", "Agency ID"],
  ["route_short_name", "Short Name"],
  ["route_long_name", "Long Name"],
  ["route_desc", "Description"],
  ["route_url", "URL"],
  ["route_color", "Color"],
  ["route_text_color", "Text Color"],
  ["route_sort_order", "Sort Order"],
  ["continuous_pickup", "Continuous Pickup"],
  ["continuous_drop_off", "Continuous Drop-off"],
  ["network_id", "Network ID"],
]

const titled = (column: string): string =>
  column
    .replace(/^route_/, "")
    .split("_")
    .map((word) => (word === "id" ? "ID" : word.charAt(0).toUpperCase() + word.slice(1)))
    .join(" ")

export type RouteInfoRows = {
  // The route's keys and the names shown for them, in order (PopupTable's ColumnsData / ColumnName).
  columns: string[]
  names: string[]
  // The keys of the rows at fault.
  marked: string[]
  // The route with the values the notice carried for columns it lacks (or has empty): what the table shows.
  data: Record<string, unknown>
  // The added rows whose value comes from the feed file (the notice), not from the route.
  fromFeed: string[]
  // A short note on a row ("routes.txt route_type: 99"): the feed's value where the row shows another.
  notes: Record<string, string>
}

const empty = (value: unknown): boolean => value === null || value === undefined || value === ""

// The rows of route Info for the route and the fields at fault, with the values the notice carries for
// them (routeMarks().values). A field the route has is shown with its own value; one it lacks (or has
// empty) is added with the notice's value, as from the feed; with neither, nothing is added.
export const routeInfoRows = (
  route: Record<string, unknown>,
  fields: ReadonlySet<string>,
  values: Readonly<Record<string, string>> = {},
): RouteInfoRows => {
  const marked: string[] = []
  const fromFeed: string[] = []
  const notes: Record<string, string> = {}
  const data: Record<string, unknown> = { ...route }
  const added: Array<readonly [string, string]> = []
  const known = new Set(ADDED.map(([column]) => column))
  const order = [
    ...ADDED.map(([column]) => column),
    ...[...fields].filter((field) => !known.has(field)).sort(),
  ]
  for (const field of order) {
    if (!fields.has(field)) continue
    const carried = values[field]
    const shown = SHOWN_AS[field]
    if (shown) {
      marked.push(shown)
      if (carried !== undefined && carried !== String(route[shown] ?? "")) {
        notes[shown] = `routes.txt ${field}: ${carried}`
      }
      continue
    }
    const name = ADDED.find(([column]) => column === field)?.[1] ?? titled(field)
    const has = Object.prototype.hasOwnProperty.call(route, field)
    if (has && !empty(route[field])) {
      added.push([field, name])
      marked.push(field)
    } else if (carried !== undefined) {
      data[field] = carried
      added.push([field, name])
      marked.push(field)
      fromFeed.push(field)
    } else if (has) {
      added.push([field, name])
      marked.push(field)
    }
    // Else neither the route nor the notice has a value: nothing to show or mark.
  }
  const rows = [...BASE.slice(0, 2), ...added, ...BASE.slice(2)]
  return {
    columns: rows.map(([column]) => column),
    names: rows.map(([, name]) => name),
    marked,
    data,
    fromFeed,
    notes,
  }
}
