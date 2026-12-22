// A small GTFS feed with one validation notice of every map-preview kind (import-validation-ui.mjs,
// scenarios 42-46). Its rows are the gtfs-duckdb extension's own conformance fixtures
// (test/validation/feeds/*), so each notice is one the extension really reports:
//   trip TF: F1 (seq 1, 08:00) then F2 (seq 10, 08:10), 84 km apart: fast_travel_between_far_stops
//     (core-types-unicode); F3 follows 1 km away
//   shape SA, trips TA1 (stop G3 is 100 m off the shape: stop_too_far_from_shape) and TA3 (G4 before G1:
//     stops_match_shape_out_of_order) (shapes-match-geo); shape SB, 760 m east of the stops, and trip
//     TB1 on it (two more stop_too_far_from_shape rows, G1 and G2, for the one-preview-at-a-time scenario)
//   shape SHD, whose shape_dist_traveled decreases: decreasing_shape_distance (shapes-sequence)
//   stops C1, C2 on one spot: stops_too_close (stops-distance); stop PO at (0.5, -0.5):
//     point_near_origin (generated-lat-lon)
//   stop_without_stop_time (C1, C2, PO) and unused_shape (SHD): notices with no place
import JSZip from "jszip"

const csv = (header, rows) =>
  [header, ...rows].map((row) => row.map((cell) => String(cell)).join(",")).join("\r\n") + "\r\n"

export const mapFeedFiles = () => ({
  "agency.txt": csv(
    ["agency_id", "agency_name", "agency_url", "agency_timezone"],
    [["A", "Map Agency", "https://example.org", "America/New_York"]],
  ),
  "routes.txt": csv(
    ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"],
    [
      ["R1", "A", "1", "Bus", "3"],
      ["R2", "A", "2", "Rail", "2"],
    ],
  ),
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
  "stops.txt": csv(
    ["stop_id", "stop_name", "stop_lat", "stop_lon"],
    [
      ["F1", "First Stop", "40.7000000", "-74.0000000"],
      ["F2", "Second Stop", "41.4600000", "-74.0000000"],
      ["F3", "Third Stop", "41.4700000", "-74.0000000"],
      ["G1", "Stop G1", "40.7010000", "-73.9794069"],
      ["G2", "Stop G2", "40.7110000", "-73.9788195"],
      ["G3", "Stop G3", "40.7210000", "-73.9788075"],
      ["G4", "Stop G4", "40.7310000", "-73.9798813"],
      ["C1", "Close One", "40.86", "-73.95"],
      ["C2", "Close Two", "40.86", "-73.95"],
      ["PO", "Origin Stop", "0.5", "-0.5"],
    ],
  ),
  "shapes.txt": csv(
    ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence", "shape_dist_traveled"],
    [
      ...[0, 1, 2, 3, 4, 5, 6, 7, 8].map((i) => [
        "SA",
        (40.7 + i * 0.005).toFixed(7),
        "-73.9800000",
        i + 1,
        "",
      ]),
      ...[0, 1, 2, 3].map((i) => ["SB", (40.7 + i * 0.01).toFixed(7), "-73.9700000", i + 1, ""]),
      ["SHD", "40.7010", "-74.0000", 2, 5],
      ["SHD", "40.7000", "-74.0000", 1, 10],
      ["SHD", "40.7020", "-74.0000", 3, ""],
      ["SHD", "40.7030", "-74.0000", 4, 4],
    ],
  ),
  "trips.txt": csv(
    ["route_id", "service_id", "trip_id", "trip_headsign", "shape_id"],
    [
      ["R1", "SV", "TF", "Far", ""],
      ["R1", "SV", "TA1", "Head", "SA"],
      ["R1", "SV", "TA2", "Head", "SA"],
      ["R1", "SV", "TA3", "Head", "SA"],
      ["R1", "SV", "TB1", "Head", "SB"],
    ],
  ),
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    [
      ["TF", "08:00:00", "08:00:00", "F1", 1],
      ["TF", "08:10:00", "08:10:00", "F2", 10],
      ["TF", "08:30:00", "08:30:00", "F3", 11],
      ["TA1", "08:00:00", "08:00:00", "G1", 1],
      ["TA1", "08:01:00", "08:01:00", "G2", 2],
      ["TA1", "08:02:00", "08:02:00", "G3", 3],
      ["TA1", "08:03:00", "08:03:00", "G4", 4],
      ["TA2", "08:00:00", "08:00:00", "G1", 1],
      ["TA2", "08:01:00", "08:01:00", "G3", 2],
      ["TA2", "08:02:00", "08:02:00", "G4", 3],
      ["TA3", "08:00:00", "08:00:00", "G4", 1],
      ["TA3", "08:01:00", "08:01:00", "G1", 2],
      ["TB1", "08:00:00", "08:00:00", "G1", 1],
      ["TB1", "08:01:00", "08:01:00", "G2", 2],
    ],
  ),
})

// The zip, with the files named in `without` left out.
export const mapFeedZip = async (without = []) => {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(mapFeedFiles())) {
    if (!without.includes(name)) zip.file(name, text)
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
}
