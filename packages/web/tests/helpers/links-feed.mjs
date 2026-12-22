// A small GTFS feed with one validation notice of every link kind (import-validation-ui.mjs, scenario 22):
//   station ST1 (stop_desc = name: same_name_and_description_for_stop) with platforms P1, P2 (boarding
//   area B1), entrances E1, E2, generic nodes G1 and G2, and U1, a platform no pathway reaches;
//   pathways PW_LOOP (pathway_loop), PW_GATE (bidirectional_exit_gate), PW_SLOPE
//   (irrelevant_max_slope_set_for_pathway_mode), PW_BA (pathway_to_platform_with_boarding_areas), PW_WRONG
//   (pathway_to_wrong_location_type), PW_OUT (pathway_to_stop_with_access_outside_of_station_pathways),
//   G2 dangling (pathway_dangling_generic_node), U1 (pathway_unreachable_location);
//   a standalone stop S1 with a notice; route R1 (same_name_and_description_for_route); 63 trips, the
//   last ones sorted after the table's first page: T_zz_headsign (trip_headsign_matches_intermediate_stop),
//   T_zz_shape (uses SH_ONE: single_shape_point), T_zz_noday (service SV_NODAY with no active day).
import JSZip from "jszip"

const csv = (header, rows) =>
  [header, ...rows].map((row) => row.map((cell) => String(cell)).join(",")).join("\r\n") + "\r\n"

export const linksFeedFiles = () => {
  const trips = []
  const times = []
  // Each trip starts at its own minute, so no two are duplicate_trips.
  const trip = (id, route, service, headsign, shape = "") => {
    const start = 8 * 60 + trips.length
    const at = (minutes) =>
      `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}:00`
    trips.push([route, service, id, headsign, shape])
    ;[
      ["S1", start],
      ["MID", start + 10],
      ["S2", start + 20],
    ].forEach(([stop, minutes], i) => times.push([id, at(minutes), at(minutes), stop, i + 1]))
  }
  for (let i = 1; i <= 60; i++) trip(`T_${String(i).padStart(3, "0")}`, "R1", "SV1", "End Stop")
  trip("T_zz_headsign", "R1", "SV1", "Mid")
  trip("T_zz_shape", "R1", "SV1", "End Stop", "SH_ONE")
  trip("T_zz_noday", "R2", "SV_NODAY", "End Stop")
  return {
    "agency.txt": csv(
      ["agency_id", "agency_name", "agency_url", "agency_timezone"],
      [["A1", "Links Agency", "https://example.org", "Europe/Paris"]],
    ),
    "stops.txt": csv(
      [
        "stop_id",
        "stop_name",
        "stop_desc",
        "stop_lat",
        "stop_lon",
        "location_type",
        "parent_station",
      ],
      [
        ["ST1", "Central Station", "Central Station", "48.8566", "2.3522", "1", ""],
        ["P1", "Platform 1", "", "48.85665", "2.35225", "0", "ST1"],
        ["P2", "Platform 2", "", "48.8567", "2.3523", "0", "ST1"],
        ["B1", "Boarding 1", "", "48.85671", "2.35231", "4", "P2"],
        ["E1", "Entrance 1", "", "48.8565", "2.3521", "2", "ST1"],
        ["E2", "Entrance 2", "", "48.85655", "2.3524", "2", "ST1"],
        ["G1", "Node 1", "", "48.8566", "2.35222", "3", "ST1"],
        ["G2", "Node 2 dangling", "", "48.85662", "2.35226", "3", "ST1"],
        ["U1", "Platform unreachable", "", "48.8568", "2.3526", "0", "ST1"],
        ["S1", "Plain Stop", "Plain Stop", "48.87", "2.36", "0", ""],
        ["MID", "Mid", "", "48.871", "2.361", "0", ""],
        ["S2", "End Stop", "", "48.872", "2.362", "0", ""],
      ],
    ),
    "pathways.txt": csv(
      ["pathway_id", "from_stop_id", "to_stop_id", "pathway_mode", "is_bidirectional", "max_slope"],
      [
        ["PW1", "E1", "G1", "1", "1", ""],
        ["PW2", "G1", "P1", "1", "1", ""],
        ["PW3", "G1", "G2", "1", "1", ""],
        ["PW_LOOP", "E1", "E1", "1", "1", ""],
        ["PW_GATE", "E2", "G1", "7", "1", ""],
        ["PW_SLOPE", "E2", "P1", "2", "0", "0.1"],
        ["PW_BA", "G1", "P2", "1", "1", ""],
        ["PW_WRONG", "E1", "ST1", "1", "1", ""],
        ["PW_OUT", "E2", "S1", "1", "1", ""],
      ],
    ),
    "routes.txt": csv(
      ["route_id", "agency_id", "route_short_name", "route_long_name", "route_desc", "route_type"],
      [
        ["R1", "A1", "1", "Line One", "Line One", "3"],
        ["R2", "A1", "2", "Line Two", "", "3"],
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
      [
        ["SV1", 1, 1, 1, 1, 1, 0, 0, "20260101", "20271231"],
        ["SV_NODAY", 0, 0, 0, 0, 0, 0, 0, "20260101", "20271231"],
      ],
    ),
    "calendar_dates.txt": csv(["service_id", "date", "exception_type"], [["SV1", "20261225", "2"]]),
    "shapes.txt": csv(
      ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
      [["SH_ONE", "48.87", "2.36", "1"]],
    ),
    "trips.txt": csv(["route_id", "service_id", "trip_id", "trip_headsign", "shape_id"], trips),
    "stop_times.txt": csv(
      ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
      times,
    ),
  }
}

// The zip, with the files named in `without` left out.
export const linksFeedZip = async (without = []) => {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(linksFeedFiles())) {
    if (!without.includes(name)) zip.file(name, text)
  }
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
}
