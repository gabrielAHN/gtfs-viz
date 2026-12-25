// Two small GTFS feeds whose notices the app can fix (gtfs-fixes-wasm.test.mjs, validation-fixes-ui.mjs).
//
// fixesFeedFiles: every value parses. S1 has two notices on its row (MAIN STREET:
//   mixed_case_recommended_field; same_name_and_description_for_stop, in stop_desc, a column the Edit
//   tables have no column for), S2 one in stop_url (same_stop_and_route_url); ST2 is a station inside a
//   station; R1's name repeats its short name and its text cannot be read on its color; R2's
//   description is its short name; T1 has no headsign and T2 no arrival time at its first stop; W1 has
//   a slope that stairs cannot have; service S3 ends before it starts and S5 runs only on dates.
// cellsFeedFiles: values that cannot be read (a decimal comma, times without seconds, dates with
//   dashes, a color with a #, ...), so the validator skips the rules that read their files. It has a
//   shapes.txt, which the validator asks for once every file parses.
const csv = (header, rows) =>
  [header, ...rows]
    .map((row) =>
      row
        .map((cell) => (/[",\n]/.test(cell) ? `"${String(cell).replace(/"/g, '""')}"` : cell))
        .join(","),
    )
    .join("\r\n") + "\r\n"

const AGENCY = csv(
  ["agency_id", "agency_name", "agency_url", "agency_timezone"],
  [["A", "Fixes Agency", "https://example.org", "America/New_York"]],
)
const DAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"]
const calendar = (rows) => csv(["service_id", ...DAYS, "start_date", "end_date"], rows)
const every = (day) => DAYS.map(() => day)

export const FIXES_DATE = "2026-12-01"

export const fixesFeedFiles = () => ({
  "agency.txt": AGENCY,
  "stops.txt": csv(
    [
      "stop_id",
      "stop_name",
      "stop_desc",
      "stop_lat",
      "stop_lon",
      "location_type",
      "parent_station",
      "stop_url",
    ],
    [
      ["ST1", "Alpha Station", "", "40.7500", "-73.9800", "1", "", ""],
      ["ST2", "Beta Station", "", "40.7600", "-73.9700", "1", "ST1", ""],
      ["A1", "Alpha Platform", "", "40.7501", "-73.9801", "0", "ST1", ""],
      ["E1", "Alpha Entrance", "", "40.7502", "-73.9802", "2", "ST1", ""],
      ["S1", "MAIN STREET", "Main Street", "40.7450", "-73.9850", "0", "", ""],
      ["S2", "Harbor View", "", "40.7650", "-73.9650", "0", "", "https://example.org/r1"],
      ["S3", "Mill Pond", "", "40.7700", "-73.9600", "0", "", ""],
      ["S4", "Old Orchard", "By the gate", "40.7800", "-73.9500", "0", "", ""],
    ],
  ),
  "routes.txt": csv(
    [
      "route_id",
      "agency_id",
      "route_short_name",
      "route_long_name",
      "route_desc",
      "route_type",
      "route_color",
      "route_text_color",
      "route_url",
    ],
    [
      [
        "R1",
        "A",
        "1",
        "1 - Main Street Line",
        "",
        "3",
        "FFFFFF",
        "FFFF00",
        "https://example.org/r1",
      ],
      ["R2", "A", "M15", "Crosstown", "M15", "3", "", "", ""],
    ],
  ),
  "trips.txt": csv(
    ["route_id", "service_id", "trip_id", "trip_headsign"],
    [
      ["R1", "SV", "T1", ""],
      ["R2", "SV", "T2", "Harbor View"],
      ["R2", "S3", "T3", "Harbor View"],
      ["R2", "S5", "T4", "Harbor View"],
    ],
  ),
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    [
      ["T1", "08:00:00", "08:00:00", "S1", "1"],
      ["T1", "08:10:00", "08:10:00", "A1", "2"],
      ["T1", "08:30:00", "08:30:00", "S4", "3"],
      ["T2", "", "09:00:00", "S3", "1"],
      ["T2", "09:10:00", "09:10:00", "S4", "2"],
      ["T2", "09:30:00", "09:30:00", "S2", "3"],
      ["T3", "10:00:00", "10:00:00", "S3", "1"],
      ["T3", "10:30:00", "10:30:00", "S2", "2"],
      ["T4", "11:00:00", "11:00:00", "S3", "1"],
      ["T4", "11:30:00", "11:30:00", "S2", "2"],
    ],
  ),
  "pathways.txt": csv(
    ["pathway_id", "from_stop_id", "to_stop_id", "pathway_mode", "is_bidirectional", "max_slope"],
    [["W1", "E1", "A1", "2", "1", "0.05"]],
  ),
  "calendar.txt": calendar([
    ["SV", ...every("1"), "20260101", "20271231"],
    ["S3", ...every("1"), "20270630", "20260701"],
    ["S5", ...every("0"), "20260101", "20271231"],
  ]),
  "calendar_dates.txt": csv(["service_id", "date", "exception_type"], [["S5", "20261206", "1"]]),
})

export const cellsFeedFiles = () => ({
  "agency.txt": AGENCY,
  "stops.txt": csv(
    ["stop_id", "stop_name", "stop_lat", "stop_lon", "stop_timezone"],
    [
      ["S1", "First Stop", "40,7500", "-73.9800", ""],
      ["S2", " Second Stop ", "40.7600", "-73.9700", ""],
      ["S3", "Third Stop", "40.7700", "-73.9600", "america/new york"],
    ],
  ),
  "routes.txt": csv(
    ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type", "route_color"],
    [["R1", "A", "1", "Main Street", "3.0", "#1A2B3C"]],
  ),
  "trips.txt": csv(
    ["route_id", "service_id", "trip_id", "trip_headsign", "shape_id"],
    [["R1", "SV", "T1", "Third\nStop", "SH1"]],
  ),
  "shapes.txt": csv(
    ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
    [
      ["SH1", "40.7500", "-73.9800", "1"],
      ["SH1", "40.7600", "-73.9700", "2"],
      ["SH1", "40.7700", "-73.9600", "3"],
    ],
  ),
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    [
      ["T1", "8:00", "08:00 AM", "S1", "1"],
      ["T1", "08:10:00", "08:10:00", "S2", "2"],
      ["T1", "08:20:00", "08:20:00", "S3", "3"],
    ],
  ),
  "calendar.txt": calendar([["SV", ...every("1"), "2026-01-01", "2027/12/31"]]),
})
