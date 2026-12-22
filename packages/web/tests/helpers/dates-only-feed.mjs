// A small GTFS feed whose services SVO, SVP, SVN and SVM have no calendar.txt row, only
// calendar_dates.txt dates (import-validation-ui.mjs, scenario 84; the r8 probe of review round 8):
//   SVO  20260301 (added), 2026-13-01 (removed, no 13th month), 20260704 (added): the text order puts
//        2026-13-01 first, the date order does not
//   SVP  20260301 (added), 2026-12-25 (added, dashes: not a GTFS date, and a later day than 1 Mar)
//   SVN  2026-12-25 and 2026010 (added), 2026-13-01 (removed): no valid date at all
//   SVM  20261225 and 20260105 (added), 20260630 (removed): valid dates, out of order in the file
// SV keeps a calendar.txt row, so the feed has a calendar; no trips.txt (no trip uses any service).
import JSZip from "jszip"

const csv = (header, rows) =>
  [header, ...rows].map((row) => row.map((cell) => String(cell)).join(",")).join("\r\n") + "\r\n"

export const datesOnlyFeedFiles = () => ({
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
    [["SV", 1, 1, 1, 1, 1, 1, 1, "20260101", "20271231"]],
  ),
  "calendar_dates.txt": csv(
    ["service_id", "date", "exception_type"],
    [
      ["SVO", "20260301", 1],
      ["SVO", "2026-13-01", 2],
      ["SVO", "20260704", 1],
      ["SVP", "20260301", 1],
      ["SVP", "2026-12-25", 1],
      ["SVN", "2026-12-25", 1],
      ["SVN", "2026010", 1],
      ["SVN", "2026-13-01", 2],
      ["SVM", "20261225", 1],
      ["SVM", "20260105", 1],
      ["SVM", "20260630", 2],
    ],
  ),
})

export const datesOnlyFeedZip = async () => {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(datesOnlyFeedFiles())) zip.file(name, text)
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
}
