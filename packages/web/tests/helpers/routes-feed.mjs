// A small GTFS feed with one bad routes.txt value per column a route can carry
// (import-validation-ui.mjs, scenario 74b): each route is the subject of the row-level notices of
// the column it is bad in, so every Open link can be checked against the field it names.
//   R_DUP (twice)  route_id duplicated                       duplicate_key
//   R_FK           agency_id "ZZ" (no such agency)           foreign_key_violation
//   R_WS           short / long name, desc, network_id padded with spaces  leading_or_trailing_whitespaces
//   R_TYPE         route_type 99                             unexpected_enum_value
//   R_URL          route_url "not a url"                     invalid_url
//   R_COLOR        route_color "FF00"                        invalid_color
//   R_SORT         route_sort_order -3                       number_out_of_range
//   R_CONT         continuous_pickup 7, continuous_drop_off 8   unexpected_enum_value (x2)
import JSZip from "jszip"

const csv = (header, rows) =>
  [header, ...rows].map((row) => row.map((cell) => String(cell)).join(",")).join("\r\n") + "\r\n"

export const routesFeedFiles = () => {
  const header = [
    "route_id",
    "agency_id",
    "route_short_name",
    "route_long_name",
    "route_desc",
    "route_type",
    "route_url",
    "route_color",
    "route_text_color",
    "route_sort_order",
    "continuous_pickup",
    "continuous_drop_off",
    "network_id",
  ]
  const route = (id, over = {}) =>
    header.map((column) => {
      const base = {
        route_id: id,
        agency_id: "A1",
        route_short_name: id.replace("R_", "").slice(0, 3),
        route_long_name: `Line ${id}`,
        route_desc: `Route ${id} goes somewhere`,
        route_type: 3,
        route_url: "https://example.org/line",
        route_color: "0055AA",
        route_text_color: "FFFFFF",
        route_sort_order: 1,
        continuous_pickup: 1,
        continuous_drop_off: 1,
        network_id: "N1",
      }
      return column in over ? over[column] : base[column]
    })
  const routes = [
    route("R_DUP"),
    route("R_DUP", { route_long_name: "Line R_DUP again" }),
    route("R_FK", { agency_id: "ZZ" }),
    route("R_WS", {
      route_short_name: " W ",
      route_long_name: " Line R_WS ",
      route_desc: " Padded desc ",
      network_id: " N2 ",
    }),
    route("R_TYPE", { route_type: 99 }),
    route("R_URL", { route_url: "not a url" }),
    route("R_COLOR", { route_color: "FF00" }),
    route("R_SORT", { route_sort_order: -3 }),
    route("R_CONT", { continuous_pickup: 7, continuous_drop_off: 8 }),
  ]
  const ids = [...new Set(routes.map((row) => row[0]))]
  const trips = ids.map((id) => [id, "SV", `T_${id}`, "End Stop"])
  const times = ids.flatMap((id, i) => {
    const at = (minutes) =>
      `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`
    return [
      [`T_${id}`, at(480 + i), at(480 + i), "S1", 1],
      [`T_${id}`, at(500 + i), at(500 + i), "S2", 2],
    ]
  })
  return {
    "agency.txt": csv(
      ["agency_id", "agency_name", "agency_url", "agency_timezone"],
      [["A1", "Routes Agency", "https://example.org", "Europe/Paris"]],
    ),
    "stops.txt": csv(
      ["stop_id", "stop_name", "stop_lat", "stop_lon"],
      [
        ["S1", "Start Stop", "48.87", "2.36"],
        ["S2", "End Stop", "48.872", "2.362"],
      ],
    ),
    "routes.txt": csv(header, routes),
    "calendar.txt": csv(
      [
        "service_id",
        "monday",
        "tuesday",
        "wednesday",
        "thursday",
        "friday",
        "saturday",
        "sunday",
        "start_date",
        "end_date",
      ],
      [["SV", 1, 1, 1, 1, 1, 1, 1, "20260101", "20271231"]],
    ),
    "trips.txt": csv(["route_id", "service_id", "trip_id", "trip_headsign"], trips),
    "stop_times.txt": csv(
      ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
      times,
    ),
  }
}

export const routesFeedZip = async () => {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(routesFeedFiles())) zip.file(name, text)
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
}
