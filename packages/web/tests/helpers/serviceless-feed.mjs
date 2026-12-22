// A small GTFS feed whose services no trip uses, because there are no trips: no trips.txt at all
// (`trips: "none"`, as the core-types fixture), or a trips.txt with its header only (`trips:
// "empty"`, as core-types+). Its calendar files carry dates the strip cannot read
// (import-validation-ui.mjs, scenario 82):
//   service SV   Mon-Sun 2026-01-01..2027-12-31; calendar_dates 20260229 (added, no such day),
//                20280229 (exception_type 3), 2026010 (added, seven digits), 2026-12-25 (added,
//                dashes), 2026-13-01 (removed, no 13th month) and 20260704 (removed, a valid date)
//   service SV2  start 20240230 (no such day), end 2026-12-31 (dashes), sunday = 2
//   service SV3  start +0240101, end 20271301 (no 13th month)
import JSZip from "jszip"

const csv = (header, rows) =>
  [header, ...rows].map((row) => row.map((cell) => String(cell)).join(",")).join("\r\n") + "\r\n"

export const servicelessFeedFiles = ({ trips = "none" } = {}) => {
  const files = {
    "agency.txt": csv(
      ["agency_name", "agency_url", "agency_timezone"],
      [["Agency", "https://example.com", "America/New_York"]],
    ),
    "stops.txt": csv(
      ["stop_id", "stop_name", "stop_lat", "stop_lon"],
      [
        ["S1", "First", "40.0", "-74.0"],
        ["S2", "Second", "40.01", "-74.01"],
      ],
    ),
    "routes.txt": csv(["route_id", "route_short_name", "route_type"], [["R1", "1", "3"]]),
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
        ["SV", 1, 1, 1, 1, 1, 1, 1, "20260101", "20271231"],
        ["SV2", 1, 0, 0, 0, 0, 0, 2, "20240230", "2026-12-31"],
        ["SV3", 1, 0, 0, 0, 0, 0, 0, "+0240101", "20271301"],
      ],
    ),
    "calendar_dates.txt": csv(
      ["service_id", "date", "exception_type"],
      [
        ["SV", "20260229", 1],
        ["SV", "20280229", 3],
        ["SV", "2026010", 1],
        ["SV", "2026-12-25", 1],
        ["SV", "2026-13-01", 2],
        ["SV", "20260704", 2],
      ],
    ),
  }
  if (trips === "empty") files["trips.txt"] = "route_id,service_id,trip_id\r\n"
  return files
}

export const servicelessFeedZip = async (options) => {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(servicelessFeedFiles(options))) zip.file(name, text)
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
}
