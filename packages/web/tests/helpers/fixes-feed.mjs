// GTFS feeds whose notices the app can fix (gtfs-fixes-wasm.test.mjs, validation-fixes-ui.mjs).
//
// fixesFeedFiles: every value parses. S1 has two notices on its row (MAIN STREET:
//   mixed_case_recommended_field; same_name_and_description_for_stop, in stop_desc, a column the Edit
//   tables have no column for), S2 one in stop_url (same_stop_and_route_url); ST2 is a station inside a
//   station; R1's name repeats its short name and its text cannot be read on its color; R2's
//   description is its short name; T1 has no headsign and T2 no arrival time at its first stop; W1 has
//   a slope that stairs cannot have; service S5 runs only on dates. No fix for service S3, which ends
//   before it starts (one of its dates can have the wrong year); N1, a meter from S1 (stops_too_close
//   names N1 first, the way the file does; once S1 is edited it comes first); and ST3, a station
//   without stops.
// cellsFeedFiles: values that cannot be read (a decimal comma, times without seconds, dates with
//   dashes, a color with a #, ...), so the validator skips the rules that read their files. It has a
//   shapes.txt, which the validator asks for once every file parses. The first stop's name is on two
//   lines, so the validator's row numbers of the stops after it are one more than their place. The last
//   one's is in capitals, which has no fix until every row can be read: another may have its spelling.
// colorFeedFiles: the same with a route whose color is none: "#4080" has no fix, but "4080" would get
//   one. Its text color "#FFF" has a fix, and "FFF" would not.
// rowsFeedFiles: 7,228 stop times. DuckDB reads them 2,048 at a time and may pass on a part with few rows
//   left after the next one, so a trip in two parts can come out in another order or in two pieces.
//   LONG and the C trips have no arrival time at their first stop. LONG has 8 rows in the first part;
//   KEPT, which has nothing to fix, has 12 in the third, where all the others are C's.
// longFeedFiles: 170 fixes, more than the Edits page lists at once: 110 stops with their name in
//   capitals and 60 trips without an arrival time at their first stop.
// idsFeedFiles: ids that their file does not have. T3's route r1 can only be R1, and until it is, R1 may
//   have a trip that goes elsewhere: T1 has no headsign, and no fix for that. A stop time of t9, which
//   can be T9 or a trip that is missing: T9 goes past midnight, and has no fix for its times.
// sharedIdsFeedFiles: two stop times of T2 with one stop_sequence. If the wrong one is S4's, T2 shows
//   Old Orchard and ends at S3, as T1 does: T1 has no headsign, and no fix for that.
// twinRowsFeedFiles: two stops S2 and two routes each of R1, R4 and R5. One R1, R4 and R5 have a color that
//   cannot be read. The other R4 has no notice, and the other R5 has a cell too many: the validator does not
//   read it, the app does. R6 has spaces around its id, in the app too, and so has a second row of S3 and of
//   R7: to the validator they are S3 and R7. The app finds rows by their id, so the fixes of all these have no
//   button; S4 and R2 have the same problems, with one. T1's first stop time (`firstTime`) cannot be read
//   either; the app has its stop_sequence, 01, as a number.
// brokenQuoteFeedFiles: the quotes of R2, after 21,000 other routes, end before its description does. The
//   import loses that route and those after it, the validator reads them: R3 has the same problem as R1, and
//   no button. The app has another R3, whose type the validator cannot read, with the same description.
//   Nor has R5, whose name and description both have quotes that end too early: the app has another R5,
//   which is a part of R4's description to the validator, with the same description and another name.
// latin1FeedFiles: in Latin-1 (`latin1` in the test), where the é of R2 is a byte that is not UTF-8. It is in
//   a column that GTFS does not have, so the validator reads the route, but the import loses it: R2 has the
//   same problem as R1, and no button. Nor has R3, where the app has another one as above, and R4: two
//   spaces and a quote begin a value for the validator, not for the import, so the end of that value on the
//   next line is a route R4 of its own in the app.
// twinTripsFeedFiles: two trips whose ids differ only in their case. t8 goes past midnight, which has a
//   fix as long as trips.txt has both.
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
      ["ST3", "Gamma Station", "", "40.7750", "-73.9550", "1", "", ""],
      ["A1", "Alpha Platform", "", "40.7501", "-73.9801", "0", "ST1", ""],
      ["B1", "Beta Platform", "", "40.7601", "-73.9701", "0", "ST2", ""],
      ["E1", "Alpha Entrance", "", "40.7502", "-73.9802", "2", "ST1", ""],
      ["N1", "Main Street Plaza", "", "40.74501", "-73.9850", "0", "", ""],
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
      ["T3", "10:10:00", "10:10:00", "B1", "2"],
      ["T3", "10:30:00", "10:30:00", "S2", "3"],
      ["T4", "11:00:00", "11:00:00", "S3", "1"],
      ["T4", "11:10:00", "11:10:00", "N1", "2"],
      ["T4", "11:30:00", "11:30:00", "S2", "3"],
    ],
  ),
  "pathways.txt": csv(
    ["pathway_id", "from_stop_id", "to_stop_id", "pathway_mode", "is_bidirectional", "max_slope"],
    [["W1", "E1", "A1", "2", "1", "0.05"]],
  ),
  "calendar.txt": calendar([
    ["SV", ...every("1"), "20260101", "20271231"],
    ["S3", ...every("1"), "20271101", "20260201"],
    ["S5", ...every("0"), "20260101", "20271231"],
  ]),
  "calendar_dates.txt": csv(["service_id", "date", "exception_type"], [["S5", "20261206", "1"]]),
})

const ROWS_TRIPS = [
  ...Array.from({ length: 20 }, (_, i) => [`A${i}`, 102]),
  ["LONG", 100],
  ...Array.from({ length: 19 }, (_, i) => [`B${i}`, 102]),
  ["KEPT", 30],
  ...Array.from({ length: 21 }, (_, i) => [`C${i}`, 100]),
  ...Array.from({ length: 10 }, (_, i) => [`D${i}`, 102]),
]
// 06:00:00 at the first stop, two minutes to the next.
const rowsTime = (i) =>
  `${String(6 + Math.floor(i / 30)).padStart(2, "0")}:${String((i % 30) * 2).padStart(2, "0")}:00`

export const rowsFeedFiles = () => ({
  "agency.txt": AGENCY,
  "stops.txt": csv(
    ["stop_id", "stop_name", "stop_lat", "stop_lon"],
    Array.from({ length: 102 }, (_, i) => [
      `S${i}`,
      `Stop ${i}`,
      (40 + i / 100).toFixed(4),
      "-73.9800",
    ]),
  ),
  "routes.txt": csv(
    ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"],
    [["R1", "A", "1", "Main Street", "3"]],
  ),
  "trips.txt": csv(
    ["route_id", "service_id", "trip_id"],
    ROWS_TRIPS.map(([trip]) => ["R1", "SV", trip]),
  ),
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    ROWS_TRIPS.flatMap(([trip, stops]) =>
      Array.from({ length: stops }, (_, i) => [
        trip,
        i === 0 && /^(LONG|C)/.test(trip) ? "" : rowsTime(i),
        rowsTime(i),
        `S${i}`,
        String(i + 1),
      ]),
    ),
  ),
  "calendar.txt": calendar([["SV", ...every("1"), "20260101", "20271231"]]),
})

export const idsFeedFiles = () => ({
  "agency.txt": AGENCY,
  "stops.txt": csv(
    ["stop_id", "stop_name", "stop_lat", "stop_lon"],
    [
      ["S1", "First Stop", "40.7500", "-73.9800"],
      ["S2", "Second Stop", "40.7600", "-73.9700"],
      ["S3", "Third Stop", "40.7700", "-73.9600"],
      ["S4", "Old Orchard", "40.7800", "-73.9500"],
    ],
  ),
  "routes.txt": csv(
    ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"],
    [
      ["R1", "A", "1", "Main Street", "3"],
      ["R2", "A", "2", "Night Owl", "3"],
    ],
  ),
  "trips.txt": csv(
    ["route_id", "service_id", "trip_id", "trip_headsign"],
    [
      ["R1", "SV", "T1", ""],
      ["R1", "SV", "T2", "Second Stop"],
      ["r1", "SV", "T3", "Second Stop"],
      ["R2", "SV", "T9", "Old Orchard"],
    ],
  ),
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    [
      ["T1", "08:00:00", "08:00:00", "S1", "1"],
      ["T1", "08:20:00", "08:20:00", "S3", "2"],
      ["T2", "09:00:00", "09:00:00", "S1", "1"],
      ["T2", "09:10:00", "09:10:00", "S2", "2"],
      ["T3", "10:00:00", "10:00:00", "S1", "1"],
      ["T3", "10:10:00", "10:10:00", "S2", "2"],
      ["T9", "23:50:00", "23:50:00", "S1", "1"],
      ["T9", "00:20:00", "00:20:00", "S4", "2"],
      ["t9", "00:40:00", "00:40:00", "S2", "3"],
    ],
  ),
  "calendar.txt": calendar([["SV", ...every("1"), "20260101", "20271231"]]),
})

export const twinTripsFeedFiles = () => ({
  ...idsFeedFiles(),
  "trips.txt": csv(
    ["route_id", "service_id", "trip_id", "trip_headsign"],
    [
      ["R1", "SV", "T8", "Third Stop"],
      ["R2", "SV", "t8", "Old Orchard"],
    ],
  ),
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    [
      ["T8", "08:00:00", "08:00:00", "S1", "1"],
      ["T8", "08:20:00", "08:20:00", "S3", "2"],
      ["t8", "23:50:00", "23:50:00", "S1", "1"],
      ["t8", "00:20:00", "00:20:00", "S4", "2"],
    ],
  ),
})

export const sharedIdsFeedFiles = () => ({
  "agency.txt": AGENCY,
  "stops.txt": csv(
    ["stop_id", "stop_name", "stop_lat", "stop_lon"],
    [
      ["S1", "First Stop", "40.7500", "-73.9800"],
      ["S2", "Second Stop", "40.7600", "-73.9700"],
      ["S3", "Third Stop", "40.7700", "-73.9600"],
      ["S4", "Old Orchard", "40.7800", "-73.9500"],
    ],
  ),
  "routes.txt": csv(
    ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"],
    [["R1", "A", "1", "Main Street", "3"]],
  ),
  "trips.txt": csv(
    ["route_id", "service_id", "trip_id", "trip_headsign"],
    [
      ["R1", "SV", "T1", ""],
      ["R1", "SV", "T2", "Old Orchard"],
    ],
  ),
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    [
      ["T1", "08:00:00", "08:00:00", "S1", "1"],
      ["T1", "08:20:00", "08:20:00", "S3", "2"],
      ["T2", "09:00:00", "09:00:00", "S1", "1"],
      ["T2", "09:20:00", "09:20:00", "S3", "2"],
      ["T2", "09:30:00", "09:30:00", "S4", "2"],
    ],
  ),
  "calendar.txt": calendar([["SV", ...every("1"), "20260101", "20271231"]]),
})

const LONG_WORDS =
  "MAIN HARBOR UNION CHURCH FULTON BEDFORD MYRTLE PROSPECT ATLANTIC GRAND LINDEN".split(" ")

export const longFeedFiles = () => ({
  "agency.txt": AGENCY,
  "stops.txt": csv(
    ["stop_id", "stop_name", "stop_lat", "stop_lon"],
    Array.from({ length: 110 }, (_, i) => [
      `S${i}`,
      `${LONG_WORDS[i % 11]} ${LONG_WORDS[Math.floor(i / 11)]} STREET`,
      (40 + i / 100).toFixed(4),
      "-73.9800",
    ]),
  ),
  "routes.txt": csv(
    ["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"],
    [["R1", "A", "1", "Main Street", "3"]],
  ),
  "trips.txt": csv(
    ["route_id", "service_id", "trip_id", "trip_headsign"],
    Array.from({ length: 60 }, (_, i) => ["R1", "SV", `T${i}`, "Harbor View"]),
  ),
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    Array.from({ length: 60 }, (_, i) =>
      ["00", "10", "20"].map((minute, at) => {
        const time = `${String(6 + (i % 12)).padStart(2, "0")}:${minute}:00`
        return [`T${i}`, at === 0 ? "" : time, time, `S${(i * 2 + at) % 110}`, String(at + 1)]
      }),
    ).flat(),
  ),
  "calendar.txt": calendar([["SV", ...every("1"), "20260101", "20271231"]]),
})

const SHAPES = csv(
  ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence"],
  [
    ["SH1", "40.7500", "-73.9800", "1"],
    ["SH1", "40.7600", "-73.9700", "2"],
    ["SH1", "40.7700", "-73.9600", "3"],
    ["SH1", "40.7800", "-73.9500", "4"],
  ],
)

export const cellsFeedFiles = () => ({
  "agency.txt": AGENCY,
  "stops.txt": csv(
    ["stop_id", "stop_name", "stop_lat", "stop_lon", "stop_timezone"],
    [
      ["S1", "First\nStop", "40,7500", "-73.9800", ""],
      ["S2", " Second Stop ", "40.7600", "-73.9700", ""],
      ["S3", "Third Stop", "40.7700", "-73.9600", "america/new york"],
      ["S4", "FOURTH AVENUE", "40.7800", "-73.9500", ""],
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
  "shapes.txt": SHAPES,
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    [
      ["T1", "8:00", "08:00 AM", "S1", "1"],
      ["T1", "08:10:00", "08:10:00", "S2", "2"],
      ["T1", "08:20:00", "08:20:00", "S3", "3"],
      ["T1", "08:30:00", "08:30:00", "S4", "4"],
    ],
  ),
  "calendar.txt": calendar([["SV", ...every("1"), "2026-01-01", "2027/12/31"]]),
})

export const colorFeedFiles = () => ({
  ...cellsFeedFiles(),
  "routes.txt": csv(
    [
      ...["route_id", "agency_id", "route_short_name", "route_long_name", "route_type"],
      ...["route_color", "route_text_color"],
    ],
    [["R1", "A", "1", "Main Street", "3.0", "#4080", "#FFF"]],
  ),
})

// The other files of the two feeds below.
const withRoutes = (routes) => ({
  "agency.txt": AGENCY,
  "stops.txt": csv(
    ["stop_id", "stop_name", "stop_lat", "stop_lon"],
    [
      ["S1", "First Stop", "40.7500", "-73.9800"],
      ["S2", "Second Stop", "40.7600", "-73.9700"],
    ],
  ),
  "routes.txt": routes,
  "trips.txt": csv(
    ["route_id", "service_id", "trip_id", "trip_headsign", "shape_id"],
    [["R1", "SV", "T1", "Second Stop", "SH1"]],
  ),
  "shapes.txt": SHAPES,
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    [
      ["T1", "08:00:00", "08:00:00", "S1", "1"],
      ["T1", "08:10:00", "08:10:00", "S2", "2"],
    ],
  ),
  "calendar.txt": calendar([["SV", ...every("1"), "20260101", "20271231"]]),
})
const ROUTE = [
  "route_id",
  "agency_id",
  "route_short_name",
  "route_long_name",
  "route_type",
  "route_desc",
]

export const brokenQuoteFeedFiles = () =>
  withRoutes(
    [
      csv(ROUTE, [
        ["R1", "A", "1", "Main Street", "3", "Main Street"],
        ["R3", "A", "3", "Elm Court", "bus", "Mill Road"],
        ...Array.from({ length: 21_000 }, (_, n) => [`F${n}`, "A", "", `Filler ${n}`, "3", ""]),
      ]),
      'R4,A,4,Park Lane,3,  "\r\n',
      'R5,A,5,Oak Road,3,"""Oak Road""x"\r\n',
      'R5,A,5,"Oak Road"x,3,"Oak Road"x\r\n',
      'R2,A,2,Harbor Road,3,"By the" harbor\r\n',
      "R3,A,3,Mill Road,3,Mill Road\r\n",
    ].join(""),
  )

export const latin1FeedFiles = () =>
  withRoutes(
    [
      csv(
        [...ROUTE, "line_notes"],
        [
          ["R1", "A", "1", "Main Street", "3", "Main Street", ""],
          ["R2", "A", "2", "Harbor Road", "3", "Harbor Road", "To the caf\u00e9"],
          ["R3", "A", "3", "Mill Road", "3", "Mill Road", "To the caf\u00e9"],
          ["R3", "A", "3", "Elm Court", "bus", "Mill Road", ""],
        ],
      ),
      'R4,A,4,Park Lane,3,Park Lane,  "To the caf\u00e9\r\n',
      'R4,A,4,Oak Road,3,Park Lane,"x"\r\n',
    ].join(""),
  )

export const twinRowsFeedFiles = (firstTime = "8:00") => ({
  "agency.txt": AGENCY,
  "stops.txt": csv(
    ["stop_id", "stop_name", "stop_desc", "stop_lat", "stop_lon"],
    [
      ["S1", "First Stop", "", "40.7500", "-73.9800"],
      ["S2", "Second Stop", "Second Stop", "40.7600", "-73.9700"],
      ["S2", "Second Stop", "By the gate", "40.7600", "-73.9700"],
      ["S3", "Third Stop", "", "40.7700", "-73.9600"],
      ["S4", "Fourth Stop", "Fourth Stop", "40.7800", "-73.9500"],
      [" S3 ", "Fifth Stop", "Fifth Stop", "40.7900", "-73.9400"],
    ],
  ),
  "routes.txt": csv(
    [
      ...["route_id", "agency_id", "route_short_name", "route_long_name", "route_desc"],
      ...["route_type", "route_color"],
    ],
    [
      ["R1", "A", "1", "Main Street", "", "3", "#1A2B3C"],
      ["R1", "A", "1", "Main Street", "Main Street", "3", "1A2B3C"],
      ["R2", "A", "2", "Harbor Road", "", "3", "#2B3C4D"],
      ["R3", "A", "3", "Mill Road", "Mill Road", "3", "1A2B3C"],
      ["R4", "A", "4", "Park Lane", "", "3", "#3C4D5E"],
      ["R4", "A", "4", "Park Lane", "", "3", "1A2B3C"],
      ["R5", "A", "5", "Elm Court", "", "3", "#4D5E6F"],
      ["R5", "A", "5", "Elm Court", "", "3", "1A2B3C", "1"],
      [" R6 ", "A", "6", "Oak Road", "Oak Road", "3", "1A2B3C"],
      ["R7", "A", "7", "Bay Road", "Bay Road", "3", "1A2B3C"],
      [" R7 ", "A", "7", "Bay Road", "Bay Road", "3", "1A2B3C"],
    ],
  ),
  "trips.txt": csv(
    ["route_id", "service_id", "trip_id", "trip_headsign"],
    [
      ["R1", "SV", "T1", "Fourth Stop"],
      ["R2", "SV", "T2", "Fourth Stop"],
      ["R3", "SV", "T3", "Fourth Stop"],
      ["R4", "SV", "T4", "Fourth Stop"],
      ["R5", "SV", "T5", "Fourth Stop"],
    ],
  ),
  "stop_times.txt": csv(
    ["trip_id", "arrival_time", "departure_time", "stop_id", "stop_sequence"],
    [
      ["T1", "08"],
      ["T2", "09"],
      ["T3", "10"],
      ["T4", "11"],
      ["T5", "12"],
    ].flatMap(([trip, hour]) => [
      [trip, trip === "T1" ? firstTime : `${hour}:00:00`, `${hour}:00:00`, "S1", "01"],
      [trip, `${hour}:10:00`, `${hour}:10:00`, "S2", "02"],
      [trip, `${hour}:20:00`, `${hour}:20:00`, "S3", "03"],
      [trip, `${hour}:30:00`, `${hour}:30:00`, "S4", "04"],
    ]),
  ),
  "calendar.txt": calendar([["SV", ...every("1"), "20260101", "20271231"]]),
})
