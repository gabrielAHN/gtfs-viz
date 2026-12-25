// The app's current data, edits included, as GTFS files for validation: the export's SQL
// (exportingData.tsx, QueryHelper.tsx mergedExportQuery), optionally filtered to a sub-feed for a
// recheck after a save (lib/gtfs-validation/recheck.ts).
import {
  checkTablesExist,
  generateDynamicSelectQuery,
  mergedExportQuery,
  STOP_TIMES_ORDER,
  stopTimesRows,
  viewExportQuery,
} from "../QueryHelper"

// The export's files, as exportingData.tsx's Datafiles lists them (tests/recheck-subfeed.test.mjs
// checks that the two stay the same).
export const EXPORT_FILES = [
  {
    table: "stops",
    file: "stops.txt",
    removeList: [
      "row_id",
      "wheelchair_boarding_name",
      "location_type_name",
      "wheelchair_status",
      "geom",
    ],
    editTable: "EditStopTable",
    mergeId: "stop_id",
  },
  {
    table: "pathways",
    file: "pathways.txt",
    removeList: ["row_id", "pathway_mode_name", "direction_type"],
    editTable: "EditPathwayTable",
    mergeId: "pathway_id",
  },
  {
    table: "routes",
    file: "routes.txt",
    removeList: [
      "row_id",
      "route_name",
      "route_type_name",
      "route_color_hex",
      "route_text_color_hex",
      "shape_points_json",
      "status",
    ],
    editTable: "EditRouteTable",
    mergeId: "route_id",
  },
  {
    table: "stop_times",
    file: "stop_times.txt",
    view: "StopTimesView",
    removeList: ["row_id", "status"],
    editTable: "EditStopTimesTable",
    mergeId: "row_id",
  },
  {
    table: "calendar",
    file: "calendar.txt",
    removeList: ["row_id", "status"],
    editTable: "EditCalendarTable",
    mergeId: "service_id",
  },
  {
    table: "trips",
    file: "trips.txt",
    removeList: [
      "row_id",
      "route_name",
      "route_type_name",
      "route_color_hex",
      "route_text_color_hex",
      "status",
    ],
    editTable: "EditTripsTable",
    mergeId: "trip_id",
  },
  {
    table: "calendar_dates",
    file: "calendar_dates.txt",
    view: "CalendarDatesView",
    removeList: ["row_id", "status"],
    editTable: "EditCalendarDatesTable",
    mergeId: "row_id",
  },
] as const

// The export has no shapes.txt; validation needs it for the shape rules (unused_shape, the stop and
// trip distance rules), and shapes are not edited, so it comes from the imported table.
export const SHAPE_COLUMNS = [
  "shape_id",
  "shape_pt_lat",
  "shape_pt_lon",
  "shape_pt_sequence",
  "shape_dist_traveled",
]

export type SubFeedFilter = {
  // stop_times: every row of these trips
  trips: readonly string[]
  // stop_times: for each stop every row of one trip through it (not listed above), so "is it used"
  // rules see the stop used. Never a part of a trip, which can look like a duplicate of another
  markerStops: readonly string[]
  // shapes: every point of these shapes
  shapes: readonly string[]
  // stop_times: the first row of this trip, so the file is never empty (an empty file does not
  // parse, which turns rules off feed-wide); the recheck picks a trip with nothing in A
  fillerTrip?: string | null
}

export type FeedFile = { name: string; bytes: Uint8Array; rows: number }

// A stop's coordinate the import could not read, as the feed's file has it ("40,7500"). The app's stop
// has none, and neither has the export, so a recheck would no longer find what is wrong with it.
export type UnreadCoordinate = { stopId: string; field: "stop_lat" | "stop_lon"; text: string }

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`
const list = (values: readonly string[]) =>
  values.length === 0 ? "(NULL)" : `(${values.map(quote).join(", ")})`
// (NOT IN (NULL) is never true.)
const notIn = (column: string, values: readonly string[]) =>
  values.length === 0 ? "TRUE" : `${column} NOT IN ${list(values)}`

const exportQuery = async (conn: any, file: (typeof EXPORT_FILES)[number]) => {
  const view = "view" in file ? file.view : undefined
  if (view) {
    const columns = await generateDynamicSelectQuery(conn, view, [...file.removeList])
    return {
      columns,
      query: `SELECT ${columns.join(", ")} FROM ${view}`,
      fileQuery: viewExportQuery(view, columns),
    }
  }
  return mergedExportQuery(conn, {
    name: file.table,
    removeList: file.removeList,
    editTable: file.editTable,
    mergeId: file.mergeId,
  })
}

let copies = 0

// Writes a query's rows as CSV with a header, the way the export does (COPY ... FORMAT CSV).
//
// The COPY runs through conn.query, not conn.send: send polls a pending query about every 100 ms, and
// any other statement on the connection that arrives in between (a refetch, a recheck's read, the
// other export) ends it, so the COPY fails. query runs the statement in one worker message and the
// other statements wait their turn.
export const copyCsv = async (conn: any, query: string): Promise<Uint8Array> => {
  const name = `gtfs-copy-${Date.now()}-${copies++}.csv`
  try {
    await conn.query(`COPY (${query}) TO '${name}' (FORMAT CSV, HEADER, DELIMITER ',')`)
    return await conn._bindings.copyFileToBuffer(name)
  } finally {
    // A failed COPY can leave its file behind; dropping it must not hide the COPY's own error.
    await conn._bindings.dropFile(name).catch(() => {})
  }
}

const countRows = (bytes: Uint8Array) => {
  // Data rows: lines after the header, ignoring newlines inside quoted fields.
  let rows = 0
  let quoted = false
  for (let i = 0; i < bytes.length; i++) {
    const b = bytes[i]
    if (b === 34) quoted = !quoted
    else if (b === 10 && !quoted) rows++
  }
  if (bytes.length > 0 && bytes[bytes.length - 1] !== 10) rows++
  return Math.max(0, rows - 1)
}

// The rows of `query` (stops.txt), with the text of the coordinates the import could not read where the
// stop still has none. In the query's order, which a join does not keep: a notice about two stops names
// them in the file's order, so in another one it would not be the notice the report has.
const withUnreadCoordinates = (
  columns: readonly string[],
  query: string,
  unread: readonly UnreadCoordinate[],
) => {
  const stops = new Map<string, Partial<Record<UnreadCoordinate["field"], string>>>()
  for (const { stopId, field, text } of unread)
    stops.set(stopId, { ...stops.get(stopId), [field]: text })
  const value = (text: string | undefined) => (text === undefined ? "NULL::VARCHAR" : quote(text))
  const rows = [...stops].map(
    ([id, { stop_lat, stop_lon }]) => `(${quote(id)}, ${value(stop_lat)}, ${value(stop_lon)})`,
  )
  const cells = columns.map((col) =>
    col === "stop_lat" || col === "stop_lon"
      ? `COALESCE(CAST(s.${col} AS VARCHAR), u.${col}) AS ${col}`
      : `s.${col}`,
  )
  return `
    SELECT ${cells.join(", ")} FROM (SELECT *, row_number() OVER () AS export_rank FROM (${query})) s
    LEFT JOIN (VALUES ${rows.join(", ")}) u(stop_id, stop_lat, stop_lon) ON u.stop_id = s.stop_id
    ORDER BY s.export_rank`
}

// query: for reading some of the rows, as a recheck does. fileQuery: for the whole file, when that
// takes another query (viewExportQuery).
export type ExportSource = { file: string; columns: string[]; query: string; fileQuery?: string }

// The export's query for each table present (stops, pathways, routes, stop_times, calendar, trips,
// calendar_dates), keyed by table name: what a recheck reads to find the affected entities, so it
// sees exactly the rows the validated files hold.
//
// `leftOut`: the files the user left out of a limited import. They are not in the feed even when the
// app made an empty table for one (PRAGMA gtfs_empty_calendar), so their tables are skipped.
export const exportSources = async (
  conn: any,
  leftOut: readonly string[] = [],
): Promise<Record<string, ExportSource>> => {
  const sources: Record<string, ExportSource> = {}
  for (const file of EXPORT_FILES) {
    if (leftOut.includes(file.file)) continue
    if (!(await checkTablesExist(conn, ["view" in file ? file.view : file.table]))) continue
    sources[file.table] = { file: file.file, ...(await exportQuery(conn, file)) }
  }
  return sources
}

// Every file of the edited feed (filter null: the whole export plus shapes.txt), or the sub-feed:
// stops, pathways, routes, trips, calendar and calendar_dates complete; stop_times and shapes only
// for the filter's trips, marker stops and shapes. Files in `leftOut` are never in it (a header-only
// stand-in for a file that was not imported would be validated as if it were). `unread`: the
// coordinates the import could not read; without them the stops have none, as in the export.
export const buildFeed = async (
  conn: any,
  filter: SubFeedFilter | null,
  given?: Record<string, ExportSource>,
  leftOut: readonly string[] = [],
  unread: readonly UnreadCoordinate[] = [],
): Promise<FeedFile[]> => {
  const files: FeedFile[] = []
  const sources = given ?? (await exportSources(conn, leftOut))
  for (const file of EXPORT_FILES) {
    if (leftOut.includes(file.file)) continue
    const source = sources[file.table]
    if (!source) continue
    const { columns, query, fileQuery } = source
    let sql = fileQuery ?? query
    if (filter && file.table === "stop_times") {
      const cols = columns.join(", ")
      sql = `
        WITH ranked AS (${stopTimesRows(columns)}),
        markers AS (
          SELECT min(trip_id) AS trip_id FROM ranked
          WHERE stop_id IN ${list(filter.markerStops)} AND ${notIn("trip_id", filter.trips)}
            AND trip_id IS NOT NULL
          GROUP BY stop_id
        ),
        kept AS (
          SELECT * FROM ranked
          WHERE trip_id IN ${list(filter.trips)} OR trip_id IN (SELECT trip_id FROM markers)
          UNION ALL
          SELECT * FROM (
            SELECT * FROM ranked
            WHERE trip_id = ${filter.fillerTrip ? quote(filter.fillerTrip) : "NULL"}
              AND ${notIn("trip_id", filter.trips)}
              AND trip_id NOT IN (SELECT trip_id FROM markers)
              AND ${notIn("stop_id", filter.markerStops)}
            ORDER BY stop_sequence LIMIT 1
          ) filler
        )
        SELECT ${cols} FROM kept ${STOP_TIMES_ORDER}`
    }
    if (file.table === "stops" && unread.length > 0)
      sql = withUnreadCoordinates(columns, sql, unread)
    const bytes = await copyCsv(conn, sql)
    files.push({ name: file.file, bytes, rows: countRows(bytes) })
  }
  if (!leftOut.includes("shapes.txt") && (await checkTablesExist(conn, ["shapes"]))) {
    const present = await generateDynamicSelectQuery(conn, "shapes")
    const columns = SHAPE_COLUMNS.filter((col) => present.includes(col))
    if (columns.includes("shape_id")) {
      const where = filter ? ` WHERE shape_id IN ${list(filter.shapes)}` : ""
      const bytes = await copyCsv(conn, `SELECT ${columns.join(", ")} FROM shapes${where}`)
      files.push({ name: "shapes.txt", bytes, rows: countRows(bytes) })
    }
  }
  return files
}

// Splits CSV text (RFC 4180 quoting, as DuckDB's COPY writes it) into rows of fields.
export const parseCsv = (text: string): string[][] => {
  const rows: string[][] = []
  let row: string[] = []
  let field = ""
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"'
          i++
        } else quoted = false
      } else field += c
    } else if (c === '"') quoted = true
    else if (c === ",") {
      row.push(field)
      field = ""
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && text[i + 1] === "\n") i++
      row.push(field)
      rows.push(row)
      row = []
      field = ""
    } else field += c
  }
  if (field !== "" || row.length > 0) {
    row.push(field)
    rows.push(row)
  }
  return rows
}

// The lines a row takes in its file: a line break inside a value is one more.
const linesOf = (row: readonly string[]) =>
  row.reduce(
    (lines, field) => (field.includes("\n") ? lines + field.split("\n").length - 1 : lines),
    1,
  )

// For each file, the given columns of each data row, by the validator's csv row number: the line the
// row ends on (the header is line 1).
export const rowKeyIndex = (
  files: readonly FeedFile[],
  keyColumns: Readonly<Record<string, readonly string[]>>,
): ((filename: string, csvRowNumber: number) => Record<string, string> | undefined) => {
  const cache = new Map<string, { header: string[]; rows: string[][] } | null>()
  const decoder = new TextDecoder()
  const table = (filename: string) => {
    if (!cache.has(filename)) {
      const file = files.find((item) => item.name === filename)
      if (!file) cache.set(filename, null)
      else {
        const [header = [], ...data] = parseCsv(decoder.decode(file.bytes))
        const rows: string[][] = []
        let line = linesOf(header)
        for (const row of data) {
          line += linesOf(row)
          rows[line] = row
        }
        cache.set(filename, { header, rows })
      }
    }
    return cache.get(filename) ?? null
  }
  return (filename, csvRowNumber) => {
    const columns = keyColumns[filename]
    const data = columns ? table(filename) : null
    const row = data?.rows[csvRowNumber]
    if (!columns || !data || !row) return undefined
    const key: Record<string, string> = {}
    for (const column of columns) {
      const index = data.header.indexOf(column)
      key[column] = index >= 0 ? (row[index] ?? "") : ""
    }
    return key
  }
}
