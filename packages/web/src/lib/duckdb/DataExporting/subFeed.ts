// The app's current data, edits included, as GTFS files for validation: the export's SQL
// (exportingData.tsx, QueryHelper.tsx EditMergeQuery), optionally filtered to a sub-feed for a
// recheck after a save (lib/gtfs-validation/recheck.ts).
import { checkTablesExist, generateDynamicSelectQuery } from "../QueryHelper"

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
const SHAPE_COLUMNS = [
  "shape_id",
  "shape_pt_lat",
  "shape_pt_lon",
  "shape_pt_sequence",
  "shape_dist_traveled",
]

export type SubFeedFilter = {
  // stop_times: every row of these trips
  trips: readonly string[]
  // stop_times: one row per stop (of a trip not listed above), so "is it used" rules see the stop used
  markerStops: readonly string[]
  // shapes: every point of these shapes
  shapes: readonly string[]
  // stop_times: the first row of this trip, so the file is never empty (an empty file does not
  // parse, which turns rules off feed-wide); the recheck picks a trip with nothing in A
  fillerTrip?: string | null
}

export type FeedFile = { name: string; bytes: Uint8Array; rows: number }

const quote = (value: string) => `'${value.replace(/'/g, "''")}'`
const list = (values: readonly string[]) =>
  values.length === 0 ? "(NULL)" : `(${values.map(quote).join(", ")})`
// (NOT IN (NULL) is never true.)
const notIn = (column: string, values: readonly string[]) =>
  values.length === 0 ? "TRUE" : `${column} NOT IN ${list(values)}`

// Like EditMergeQuery (the export), with two fixes the export needs (see the B2 report): row ids
// compare as text (the trips and calendar saves write text ids such as 'edit_<trip_id>' while the
// imported row ids are integers, which makes the export's comparison throw), and an edit row whose
// row id is no imported row's (those same saves, and their deletes 'del_<id>') replaces the
// imported row with its merge id, as TripsView and CalendarView do.
const mergeQuery = (
  columns: readonly string[],
  mapped: readonly string[],
  table: string,
  editTable: string,
  mergeId: string,
) => `
  SELECT ${columns.join(", ")}
  FROM (
    SELECT edt.row_id, ${mapped.join(", ")}
    FROM ${editTable} edt
    WHERE edt.status IN ('new', 'edit', 'new edit')
    UNION ALL
    SELECT st.row_id, ${columns.join(", ")}
    FROM ${table} st
    WHERE NOT EXISTS (
      SELECT 1 FROM ${editTable} edt
      WHERE edt.status IN ('deleted', 'edit')
        AND CAST(edt.row_id AS VARCHAR) = CAST(st.row_id AS VARCHAR)
    )
    AND NOT EXISTS (
      SELECT 1 FROM ${editTable} edt
      WHERE edt.status IN ('deleted', 'edit', 'new edit')
        AND CAST(edt.${mergeId} AS VARCHAR) = CAST(st.${mergeId} AS VARCHAR)
        AND (edt.status = 'new edit' OR NOT EXISTS (
          SELECT 1 FROM ${table} b WHERE CAST(b.row_id AS VARCHAR) = CAST(edt.row_id AS VARCHAR)
        ))
    )
  ) combined
`

const exportQuery = async (conn: any, file: (typeof EXPORT_FILES)[number]) => {
  const view = "view" in file ? file.view : undefined
  const columns = await generateDynamicSelectQuery(conn, view || file.table, [...file.removeList])
  if (view) return { columns, query: `SELECT ${columns.join(", ")} FROM ${view}` }
  const editColumns = await generateDynamicSelectQuery(conn, file.editTable)
  const mapped = columns.map((col) =>
    editColumns.includes(col) ? `COALESCE(edt.${col}, NULL) AS ${col}` : `NULL AS ${col}`,
  )
  return {
    columns,
    query: mergeQuery(columns, mapped, file.table, file.editTable, file.mergeId),
  }
}

let copies = 0

// Writes a query's rows as CSV with a header, the way the export does (COPY ... FORMAT CSV).
const copyCsv = async (conn: any, query: string): Promise<Uint8Array> => {
  const name = `gtfs-recheck-${Date.now()}-${copies++}.csv`
  await conn.send(`COPY (${query}) TO '${name}' (FORMAT CSV, HEADER, DELIMITER ',')`)
  try {
    return await conn._bindings.copyFileToBuffer(name)
  } finally {
    await conn._bindings.dropFile(name)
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

export type ExportSource = { file: string; columns: string[]; query: string }

// The export's query for each table present (stops, pathways, routes, stop_times, calendar, trips,
// calendar_dates), keyed by table name: what a recheck reads to find the affected entities, so it
// sees exactly the rows the validated files hold.
export const exportSources = async (conn: any): Promise<Record<string, ExportSource>> => {
  const sources: Record<string, ExportSource> = {}
  for (const file of EXPORT_FILES) {
    if (!(await checkTablesExist(conn, ["view" in file ? file.view : file.table]))) continue
    sources[file.table] = { file: file.file, ...(await exportQuery(conn, file)) }
  }
  return sources
}

// Every file of the edited feed (filter null: the whole export plus shapes.txt), or the sub-feed:
// stops, pathways, routes, trips, calendar and calendar_dates complete; stop_times and shapes only
// for the filter's trips, marker stops and shapes.
export const buildFeed = async (
  conn: any,
  filter: SubFeedFilter | null,
  given?: Record<string, ExportSource>,
): Promise<FeedFile[]> => {
  const files: FeedFile[] = []
  const sources = given ?? (await exportSources(conn))
  for (const file of EXPORT_FILES) {
    const source = sources[file.table]
    if (!source) continue
    const { columns, query } = source
    let sql = query
    if (filter && file.table === "stop_times") {
      const cols = columns.join(", ")
      sql = `
        WITH ranked AS (
          SELECT ${cols}, row_number() OVER () AS export_rank FROM (${query}) export_rows
        ),
        kept AS (
          SELECT * FROM ranked WHERE trip_id IN ${list(filter.trips)}
          UNION ALL
          SELECT * EXCLUDE (marker_rank) FROM (
            SELECT *, row_number() OVER (PARTITION BY stop_id ORDER BY trip_id, stop_sequence) AS marker_rank
            FROM ranked
            WHERE stop_id IN ${list(filter.markerStops)} AND ${notIn("trip_id", filter.trips)}
          ) markers WHERE marker_rank = 1
          UNION ALL
          SELECT * FROM (
            SELECT * FROM ranked
            WHERE trip_id = ${filter.fillerTrip ? quote(filter.fillerTrip) : "NULL"}
              AND ${notIn("trip_id", filter.trips)}
              AND ${notIn("stop_id", filter.markerStops)}
            ORDER BY stop_sequence LIMIT 1
          ) filler
        )
        SELECT ${cols} FROM kept ORDER BY export_rank`
    }
    const bytes = await copyCsv(conn, sql)
    files.push({ name: file.file, bytes, rows: countRows(bytes) })
  }
  if (await checkTablesExist(conn, ["shapes"])) {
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

// For each file, the given columns of each data row, by the validator's csv row number (the header
// is row 1, the first data row 2).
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
        const [header = [], ...rows] = parseCsv(decoder.decode(file.bytes))
        cache.set(filename, { header, rows })
      }
    }
    return cache.get(filename) ?? null
  }
  return (filename, csvRowNumber) => {
    const columns = keyColumns[filename]
    const data = columns ? table(filename) : null
    const row = data?.rows[csvRowNumber - 2]
    if (!columns || !data || !row) return undefined
    const key: Record<string, string> = {}
    for (const column of columns) {
      const index = data.header.indexOf(column)
      key[column] = index >= 0 ? (row[index] ?? "") : ""
    }
    return key
  }
}
