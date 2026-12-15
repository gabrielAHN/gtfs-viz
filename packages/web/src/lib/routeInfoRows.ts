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
}

export const routeInfoRows = (
  route: Record<string, unknown>,
  fields: ReadonlySet<string>,
): RouteInfoRows => {
  const marked: string[] = []
  const added: Array<readonly [string, string]> = []
  const known = new Set(ADDED.map(([column]) => column))
  const order = [
    ...ADDED.map(([column]) => column),
    ...[...fields].filter((field) => !known.has(field)).sort(),
  ]
  for (const field of order) {
    if (!fields.has(field)) continue
    const shown = SHOWN_AS[field]
    if (shown) {
      marked.push(shown)
    } else if (Object.prototype.hasOwnProperty.call(route, field)) {
      added.push([field, ADDED.find(([column]) => column === field)?.[1] ?? titled(field)])
      marked.push(field)
    }
    // Else the route has no such column: nothing to show or mark.
  }
  const rows = [...BASE.slice(0, 2), ...added, ...BASE.slice(2)]
  return {
    columns: rows.map(([column]) => column),
    names: rows.map(([, name]) => name),
    marked,
  }
}
