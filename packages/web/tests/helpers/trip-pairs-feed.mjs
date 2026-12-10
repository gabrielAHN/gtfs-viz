// A small importable feed of two-trip notices, built from the gtfs extension's conformance fixture
// `routescal-blocks` (trips.txt, stop_times.txt, calendar.txt and calendar_dates.txt verbatim, which
// expect block_trips_with_overlapping_stop_times T1/T2, T6/T7, T9/T8, T10/T11, T20/T21 and
// duplicate_trips T10/T11, T10/T12, T10/T13), plus the agency, stops S1 and S2 and route R1 the
// fixture leaves out so that the feed imports. `duplicateTripId` also repeats trip T1 and its two stop
// times, as the fixture `generated-duplicate-key` does (duplicate_trips with tripId1 = tripId2 = T1).
// shapes.txt is header-only: the fixture has none, and an import without it fails with "Downloaded
// extension does not support skipping indexes". The fixture's trips T14-T19 (notices about unsorted stop
// times, an arrival with no departure and a missing trip edge, none about trip pairs) are left out. The
// rows kept are the fixture's, verbatim. Used by import-validation-ui.mjs, scenarios 37-41, and the link sweep.
import JSZip from "jszip"

const FIXTURE = {
  "trips.txt": `route_id,service_id,trip_id,block_id
R1,SV,T1,B1
R1,SV,T2,B1
R1,SV,T3,B1
R1,WKD,T5,B2
R1,WKE,T6,B2
R1,CD,T7,B2
R1,SV,T8,B3
R1,SV,T9,B3
R1,SV,T10,B4
R1,SV,T11,B4
R1,SV,T12,
R1,SV,T13,
R1,SV,T14,B5
R1,SV,T15,B5
R1,SV,T16,B6
R1,SV,T17,B6
R1,SV,T18,B7
R1,SV,T19,B7
R1,SV,T20,B8
R1,SV,T21,B8
`,
  "stop_times.txt": `trip_id,arrival_time,departure_time,stop_id,stop_sequence
T1,08:00:00,08:00:00,S1,1
T1,08:10:00,08:10:00,S2,2
T2,08:05:00,08:05:00,S1,1
T2,08:20:00,08:21:00,S2,2
T3,08:20:00,08:21:00,S1,1
T3,08:30:00,08:30:00,S2,2
T5,09:00:00,09:00:00,S1,1
T5,09:30:00,09:30:00,S2,2
T6,09:10:00,09:10:00,S1,1
T6,09:40:00,09:40:00,S2,2
T7,09:20:00,09:20:00,S1,1
T7,09:50:00,09:50:00,S2,2
T8,09:00:00,09:00:00,S1,1
T8,10:00:00,10:00:00,S2,2
T9,08:30:00,08:30:00,S1,1
T9,09:30:00,09:30:00,S2,2
T10,10:00:00,10:00:00,S1,1
T10,11:00:00,11:00:00,S2,2
T11,10:00:00,10:00:00,S1,1
T11,11:00:00,11:00:00,S2,2
T12,10:00:00,10:00:00,S1,1
T12,11:00:00,11:00:00,S2,2
T13,10:00:00,10:00:00,S1,1
T13,11:00:00,11:00:00,S2,2
T14,12:00:00,12:00:00,S1,1
T14,13:00:00,13:00:00,S2,2
T15,12:30:00,12:30:00,S1,2
T15,13:30:00,13:30:00,S2,1
T16,14:00:00,14:00:00,S1,1
T16,15:00:00,15:00:00,S2,2
T17,14:30:00,,S1,1
T17,15:30:00,15:30:00,S2,2
T18,16:00:00,16:00:00,S1,1
T18,17:00:00,17:00:00,S2,2
T19,17:00:00,17:00:00,S1,1
T19,18:00:00,18:00:00,S2,2
T20,25:00:00,25:00:00,S1,1
T20,26:00:00,26:00:00,S2,2
T21,25:30:00,25:30:00,S1,1
T21,26:30:00,26:30:00,S2,2
`,
  "calendar.txt": `service_id,monday,tuesday,wednesday,thursday,friday,saturday,sunday,start_date,end_date
SV,1,1,1,1,1,1,1,20260101,20271231
WKD,1,1,1,1,1,0,0,20260101,20271231
WKE,0,0,0,0,0,1,1,20260101,20271231
`,
  "calendar_dates.txt": `service_id,date,exception_type
CD,20260103,2
CD,20260110,1
CD,20260104,1
WKD,20260110,2
`,
}

const csv = (header, rows) =>
  [header, ...rows].map((row) => row.map((cell) => String(cell)).join(",")).join("\r\n") + "\r\n"

const DROPPED = new Set(["T14", "T15", "T16", "T17", "T18", "T19"])
const keepRows = (text) =>
  text
    .split("\n")
    .filter(
      (line, index) => index === 0 || !DROPPED.has(line.split(",")[line.startsWith("R1") ? 2 : 0]),
    )
    .join("\n")

export const tripPairsFeedFiles = ({ duplicateTripId = false, noStopTimes = false } = {}) => {
  const files = {
    ...FIXTURE,
    "trips.txt": keepRows(FIXTURE["trips.txt"]),
    "stop_times.txt": keepRows(FIXTURE["stop_times.txt"]),
    "agency.txt": csv(
      ["agency_id", "agency_name", "agency_url", "agency_timezone"],
      [["A", "Pairs Agency", "https://example.org", "America/New_York"]],
    ),
    "stops.txt": csv(
      ["stop_id", "stop_name", "stop_lat", "stop_lon"],
      [
        ["S1", "First Stop", "40.7500", "-73.9800"],
        ["S2", "Second Stop", "40.7600", "-73.9700"],
      ],
    ),
    // The importer needs every file the other tables relate to (here the shapes of trips.txt): a feed
    // without shapes.txt fails with "Downloaded extension does not support skipping indexes".
    "shapes.txt": csv(["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"], []),
    "routes.txt": csv(
      ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"],
      [["R1", "A", "1", "Main Street", "3"]],
    ),
  }
  if (duplicateTripId) {
    files["trips.txt"] += "R1,SV,T1,B1\n"
    files["stop_times.txt"] += "T1,08:00:00,08:00:00,S1,1\nT1,08:10:00,08:10:00,S2,2\n"
  }
  // stop_times.txt left out of the feed, as when the import prompt leaves it out.
  if (noStopTimes) delete files["stop_times.txt"]
  // stop_times.txt left out of the feed, as when the import prompt leaves it out.
  if (noStopTimes) delete files["stop_times.txt"]
  return files
}

export const tripPairsFeedZip = async (options) => {
  const zip = new JSZip()
  for (const [name, text] of Object.entries(tripPairsFeedFiles(options))) zip.file(name, text)
  return zip.generateAsync({ type: "nodebuffer", compression: "DEFLATE" })
}
