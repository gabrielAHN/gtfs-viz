// A small GTFS feed whose notices are about a service's calendar or a route's fields
// (import-validation-ui.mjs, scenarios 73-74). With the page clock at 2026-12-01 it gives:
//   service SV_OLD  Mon-Sun 2026-01-01..2026-06-30                      expired_calendar (the end date)
//   service SV_DATES  no calendar.txt row, calendar_dates 2026-01-05 and 2026-06-30 (added)
//                                                                        expired_calendar (the last date)
//   service SV_EXC  Mon-Fri 2026-01-01..2027-12-31, 2 added and 16 removed dates (every weekday of
//                   2026-03-02..2026-03-20 and 2026-12-25)               big_gap_in_service (27 Feb to 23 Mar)
//   service SV_FEW  Mon-Sat 2026-01-01..2027-12-31, 1 added and 1 removed date: nothing wrong
//   service SV_NODAY  no weekday set                                     service_has_no_active_day_of_the_week
//   service SV_ENUM  monday = 2                                          unexpected_enum_value (monday)
//   route R1 (route_color "FF00")                                        invalid_color (route_color)
//   route R2 (route_short_name of 13 characters)                         route_short_name_too_long
//   route R3 (white text on a white route)                               route_color_contrast
// R1 has the services SV_OLD, SV_DATES, SV_EXC, SV_FEW, SV_NODAY and SV_ENUM; R2 and R3 SV_FEW.
import JSZip from "jszip"

const csv = (header, rows) =>
  [header, ...rows].map((row) => row.map((cell) => String(cell)).join(",")).join("\r\n") + "\r\n"

const pad = (n) => String(n).padStart(2, "0")

// Every weekday of 2026-03-02..2026-03-20.
const gapDates = () => {
  const dates = []
  for (let day = 2; day <= 20; day++) {
    const weekday = new Date(Date.UTC(2026, 2, day)).getUTCDay()
    if (weekday >= 1 && weekday <= 5) dates.push(`202603${pad(day)}`)
  }
  return dates
}

export const calendarFeedFiles = () => {
  const trips = []
  const times = []
  const trip = (id, route, service) => {
    const start = 8 * 60 + trips.length
    const at = (minutes) => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}:00`
    trips.push([route, service, id, "End Stop"])
    ;[
      ["S1", start],
      ["S2", start + 20],
    ].forEach(([stop, minutes], i) => times.push([id, at(minutes), at(minutes), stop, i + 1]))
  }
  for (const service of ["SV_OLD", "SV_DATES", "SV_EXC", "SV_FEW", "SV_NODAY", "SV_ENUM"]) {
    trip(`T_${service}`, "R1", service)
  }
  trip("T_R2", "R2", "SV_FEW")
  trip("T_R3", "R3", "SV_FEW")
  const week = (days) => days.map((on) => (on ? 1 : 0))
  return {
    "agency.txt": csv(
      ["agency_id", "agency_name", "agency_url", "agency_timezone"],
      [["A1", "Calendar Agency", "https://example.org", "Europe/Paris"]],
    ),
    "stops.txt": csv(
      ["stop_id", "stop_name", "stop_lat", "stop_lon"],
      [
        ["S1", "Start Stop", "48.87", "2.36"],
        ["S2", "End Stop", "48.872", "2.362"],
      ],
    ),
    "routes.txt": csv(
      [
        "route_id",
        "agency_id",
        "route_short_name",
        "route_long_name",
        "route_type",
        "route_color",
        "route_text_color",
      ],
      [
        ["R1", "A1", "1", "Line One", "3", "FF00", "000000"],
        ["R2", "A1", "ABCDEFGHIJKLM", "Line Two", "3", "0055AA", "FFFFFF"],
        ["R3", "A1", "3", "Line Three", "3", "FFFFFF", "FFFFFF"],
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
        ["SV_OLD", ...week([1, 1, 1, 1, 1, 1, 1]), "20260101", "20260630"],
        ["SV_EXC", ...week([1, 1, 1, 1, 1, 0, 0]), "20260101", "20271231"],
        ["SV_FEW", ...week([1, 1, 1, 1, 1, 1, 0]), "20260101", "20271231"],
        ["SV_NODAY", ...week([0, 0, 0, 0, 0, 0, 0]), "20260101", "20271231"],
        ["SV_ENUM", 2, 1, 1, 1, 1, 0, 0, "20260101", "20271231"],
      ],
    ),
    "calendar_dates.txt": csv(
      ["service_id", "date", "exception_type"],
      [
        ["SV_DATES", "20260105", 1],
        ["SV_DATES", "20260630", 1],
        ...gapDates().map((date) => ["SV_EXC", date, 2]),
        ["SV_EXC", "20261225", 2],
        ["SV_EXC", "20260606", 1],
        ["SV_EXC", "20261128", 1],
        ["SV_FEW", "20261225", 2],
        ["SV_FEW", "20261227", 1],
      ],
    ),
    "trips.txt": csv(["route_id", "service_id", "trip_id", "trip_headsign"], trips),
    "stop_times.txt": csv(
      ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
      times,
    ),
  }
}

export const calendarFeedZip = async () => {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(calendarFeedFiles())) zip.file(name, text)
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
}

// The calendar feed plus two services no trip uses (scenario 74c):
//   SV_UNUSED  Mon-Sun 2026-01-01..2026-06-30                          expired_calendar
//   SV_UNUSED_GAP  Mon-Fri 2026-01-01..2027-12-31, every weekday of 2026-03-02..2026-03-20 removed,
//                  2026-06-06 added                                   big_gap_in_service
export const unusedServiceFiles = () => {
  const files = calendarFeedFiles()
  files["calendar.txt"] += csv(
    [],
    [
      ["SV_UNUSED", 1, 1, 1, 1, 1, 1, 1, "20260101", "20260630"],
      ["SV_UNUSED_GAP", 1, 1, 1, 1, 1, 0, 0, "20260101", "20271231"],
    ],
  ).replace(/^\r\n/, "")
  files["calendar_dates.txt"] += csv(
    [],
    [...gapDates().map((date) => ["SV_UNUSED_GAP", date, 2]), ["SV_UNUSED_GAP", "20260606", 1]],
  ).replace(/^\r\n/, "")
  return files
}

export const unusedServiceZip = async () => {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(unusedServiceFiles())) zip.file(name, text)
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
}
