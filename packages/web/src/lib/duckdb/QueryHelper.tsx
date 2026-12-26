import { logger } from "@/lib/logger"

export const buildAndQuery = (baseQuery: string, conditions: string[]): string => {
  return conditions.length > 0 ? `${baseQuery} WHERE ${conditions.join(" AND ")}` : baseQuery
}

const convertBigIntsToNumbers = (obj: any): any => {
  if (obj === null || obj === undefined) return obj

  if (typeof obj === "bigint") {
    return Number(obj)
  }

  if (Array.isArray(obj)) {
    return obj.map(convertBigIntsToNumbers)
  }

  if (typeof obj === "object") {
    const converted: any = {}
    for (const key in obj) {
      converted[key] = convertBigIntsToNumbers(obj[key])
    }
    return converted
  }

  return obj
}

export const executeQuery = async (conn: any, query: string): Promise<any[]> => {
  try {
    const result = await conn.query(query)

    return result.toArray().map((row: any) => convertBigIntsToNumbers(row.toJSON()))
  } catch (error) {
    const errorMsg = error?.message || String(error)

    if (errorMsg.includes("worker is not set")) {
      return []
    }

    if (errorMsg.includes("does not exist")) {
      const criticalTables = ["stops", "pathways", "StationsTable", "StopsTable", "StopsView"]
      const isCriticalTable = criticalTables.some(
        (table) => errorMsg.includes(`Table with name ${table}`) || errorMsg.includes(`"${table}"`),
      )

      if (isCriticalTable) {
        logger.log(`⚠️ Critical table missing - resetting app state`)

        sessionStorage.removeItem("gtfs_data_initialized")
        sessionStorage.removeItem("gtfs_has_stations")
        sessionStorage.removeItem("gtfs_has_stops")
        sessionStorage.removeItem("gtfs_has_routes")

        if (typeof window !== "undefined" && window.location.pathname !== "/") {
          window.location.href = "/"
        }

        return []
      }
    } else {
      logger.error(`[QueryHelper] Error executing query:`, error)
      logger.error(`[QueryHelper] Query was:`, query)
      logger.error(`[QueryHelper] Error details:`, {
        message: error?.message,
        stack: error?.stack,
        name: error?.name,
      })
    }
    throw error
  }
}

export const executeColumnQuery = async (
  conn: any,
  query: string,
  columnName: string,
): Promise<{ label: string; value: string }[]> => {
  try {
    const result = await conn.query(query)
    return result.toArray().map((row) => {
      const value = row[columnName]
      const convertedValue = typeof value === "bigint" ? Number(value) : value
      return { label: String(convertedValue), value: String(convertedValue) }
    })
  } catch (error) {
    logger.error(`Error fetching data from column ${columnName}:`, error)
    return []
  }
}

export const formFormat = ({ formData }) => {
  if (!formData || typeof formData !== "object") {
    throw new Error("Invalid formData: must be a non-null object")
  }

  const columns = Object.keys(formData).join(", ")

  const values = Object.values(formData)
    .map((value) => formatSqlValue(value))
    .join(", ")
  return { columns, values }
}

export const formatSqlValue = (value: unknown) => {
  if (value === null || value === undefined || value === "") return "NULL"
  if (typeof value === "string") return `'${value.replace(/'/g, "''")}'`
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE"
  return value
}

export const buildUpdateClause = (formData) => {
  return Object.entries(formData)
    .map(([key, value]) => `${key} = ${formatSqlValue(value)}`)
    .join(", ")
}

export const generateDynamicSelectQuery = async (
  conn: any,
  table: string,
  removeList: string[] = [],
): Promise<string[]> => {
  const result = await conn.query(`
    SELECT "column_name"
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE table_name = '${table}';
  `)

  const columnList = result.toArray().map((row) => {
    const colName = row.column_name
    return typeof colName === "bigint" ? String(colName) : colName
  })

  const filterList = columnList.filter((column) => !removeList.includes(column))
  return filterList
}

/** Escape a string for safe SQL interpolation */
export const escapeSql = (value: string) => value.replace(/'/g, "''")

/** Format a value for SQL: strings are quoted+escaped, null/undefined/empty → NULL */
export const toSqlString = (value?: string | null) => {
  if (value === null || value === undefined || value === "") return "NULL"
  return `'${escapeSql(value)}'`
}

/** Format a number for SQL: null/undefined → NULL */
export const toSqlNumber = (value?: number | null) => {
  if (value === null || value === undefined) return "NULL"
  return String(value)
}

/** Format a string array for SQL list: ['a','b'] */
export const toSqlStringList = (values?: string[] | null) => {
  if (!values || values.length === 0) return "NULL"
  return `[${values.map((v) => toSqlString(v)).join(", ")}]`
}

/** Check if required tables exist in DuckDB */
export const checkTablesExist = async (conn: any, tables: string[]): Promise<boolean> => {
  try {
    const placeholders = tables.map((t) => `'${escapeSql(t)}'`).join(", ")
    const result = await conn.query(`
      SELECT COUNT(*) AS cnt
      FROM information_schema.tables
      WHERE table_name IN (${placeholders})
    `)
    const count = Number(result.toArray()[0]?.cnt ?? 0)
    return count >= tables.length
  } catch {
    return false
  }
}

/** Fetch distinct values from a column with optional conditions */
export const fetchDistinctColumnValues = async (
  conn: any,
  table: string,
  column: string,
  conditions: string[] = [],
): Promise<{ label: string; value: string }[]> => {
  const baseQuery = `SELECT DISTINCT ${column} FROM ${table}`
  const query = buildAndQuery(baseQuery, conditions)
  return executeColumnQuery(conn, query, column)
}

// The merged rows of a table: the Edit table's new/edited rows plus the imported rows that no edit
// replaces or deletes. The Edit tables' row_id is text and the imported tables' is an integer (the
// trip, calendar and new-stop saves write 'edit_<id>', their deletes 'del_<id>'), so row ids
// compare as text; an Edit row whose row_id is no imported row's (those saves) replaces the
// imported row that has its merge id, as TripsView and CalendarView do. In an edited row's column
// expressions (mappedColumns), edt is the Edit row and b the imported row it replaces (NULL for a
// new row), so a column the Edit table does not hold keeps its imported value.
export const EditMergeQuery = (
  columns: string[],
  mappedColumns: string[],
  tableName: string,
  editTable: string,
  merge_id: string,
) => `
  SELECT ${columns.join(", ")}
  FROM (
    SELECT
      CAST(edt.row_id AS VARCHAR) AS row_id,
      ${mappedColumns.join(", ")}
    FROM ${editTable} edt
    LEFT JOIN ${tableName} b
      ON CAST(b.row_id AS VARCHAR) = CAST(edt.row_id AS VARCHAR)
      OR (edt.status = 'edit' AND b.${merge_id} = edt.${merge_id})
    WHERE edt.status IN ('new', 'edit', 'new edit')
    UNION ALL
    SELECT
      CAST(st.row_id AS VARCHAR) AS row_id,
      ${columns.join(", ")}
    FROM ${tableName} st
    WHERE NOT EXISTS (
      SELECT 1
      FROM ${editTable} edt
      WHERE edt.status IN ('deleted', 'edit')
        AND CAST(edt.row_id AS VARCHAR) = CAST(st.row_id AS VARCHAR)
    )
    AND NOT EXISTS (
      SELECT 1
      FROM ${editTable} edt
      WHERE edt.status IN ('deleted', 'edit', 'new edit')
        AND edt.${merge_id} = st.${merge_id}
        AND (
          edt.status = 'new edit'
          OR NOT EXISTS (
            SELECT 1
            FROM ${tableName} b
            WHERE CAST(b.row_id AS VARCHAR) = CAST(edt.row_id AS VARCHAR)
          )
        )
    )
  ) combined
`

// A route's colour (see EXPORT_COLUMN_SQL).
const exportedColor = (column: string) => `CASE
        WHEN b.row_id IS NOT NULL AND edt.${column} IS NOT DISTINCT FROM b.${column} THEN b.${column}
        ELSE NULLIF(LTRIM(TRIM(edt.${column}), '#'), '')
      END`

// Columns whose exported value is not the Edit table's value as it is (edt: the Edit row, b: the
// imported row it replaces, NULL for a new row).
// - routes: Edit rows saved before colours were saved without "#" (an open session) have
//   "#rrggbb"; GTFS has "rrggbb". A value the edit did not change keeps the file's text: a fix of
//   another cell must not make "#4080", which is no colour, the "4080" of a colour without its zeros.
// - stops: the Edit table holds the location type and the wheelchair status the way the app shows
//   them (location_type_to_name and wheelchair_to_emoji of the gtfs extension); stops.txt has the
//   numbers. A value the edit did not change keeps the imported number (an imported NULL stays
//   NULL).
const EXPORT_COLUMN_SQL: Readonly<Record<string, Readonly<Record<string, string>>>> = {
  routes: {
    route_color: exportedColor("route_color"),
    route_text_color: exportedColor("route_text_color"),
  },
  stops: {
    location_type: `CASE
        WHEN b.row_id IS NOT NULL AND edt.location_type_name IS NOT DISTINCT FROM b.location_type_name
          THEN b.location_type
        ELSE CASE edt.location_type_name
          WHEN 'Stop' THEN 0
          WHEN 'Platform' THEN 0
          WHEN 'Station' THEN 1
          WHEN 'Exit/Entrance' THEN 2
          WHEN 'Entrance/Exit' THEN 2
          WHEN 'Pathway Node' THEN 3
          WHEN 'Generic Node' THEN 3
          WHEN 'Boarding Area' THEN 4
          ELSE b.location_type
        END
      END`,
    wheelchair_boarding: `CASE
        WHEN b.row_id IS NOT NULL AND edt.wheelchair_status IS NOT DISTINCT FROM b.wheelchair_status
          THEN b.wheelchair_boarding
        ELSE CASE edt.wheelchair_status
          WHEN '🔵' THEN 0
          WHEN '🟢' THEN 1
          WHEN '🔴' THEN 2
          ELSE NULL
        END
      END`,
  },
}

// The Edit tables' map of the edited columns they have no column for (DataEditing/otherFields.ts).
export const OTHER_FIELDS = "other_fields"

// The export's query for one table, and its columns: the imported table's columns (minus the
// removed ones), each filled from the Edit table's column of the same name. Shared by the export
// (DataExporting/exportingData.tsx) and the recheck's sub-feed (DataExporting/subFeed.ts), so both
// read the same rows.
export const mergedExportQuery = async (
  conn: any,
  table: {
    name: string
    removeList: readonly string[]
    editTable: string
    mergeId: string
  },
): Promise<{ columns: string[]; query: string }> => {
  const columns = await generateDynamicSelectQuery(conn, table.name, [...table.removeList])
  const editColumns = await generateDynamicSelectQuery(conn, table.editTable)
  const mapped = columns.map((col) => {
    const sql = EXPORT_COLUMN_SQL[table.name]?.[col]
    if (sql) return `${sql} AS ${col}`
    if (editColumns.includes(col)) return `COALESCE(edt.${col}, NULL) AS ${col}`
    // A column the Edit table does not hold (stop_code, zone_id, trip_load_information, ...) keeps
    // the imported row's value, unless a validation fix changed it.
    if (!editColumns.includes(OTHER_FIELDS)) return `b.${col} AS ${col}`
    const name = `'${escapeSql(col)}'`
    return `CASE WHEN map_contains(edt.${OTHER_FIELDS}, ${name}) THEN edt.${OTHER_FIELDS}[${name}] ELSE CAST(b.${col} AS VARCHAR) END AS ${col}`
  })
  return {
    columns,
    query: EditMergeQuery(columns, mapped, table.name, table.editTable, table.mergeId),
  }
}

// StopTimesView's rows, each with its place in the imported file as export_rank (an edited trip's
// rows have none). They come from the view's two tables, because the view needs too much memory for a
// whole file: each of its NOT EXISTS copies the table first, 2.6 GB of the app's 3 GB for the 5.4
// million stop times of MBTA. tests/gtfs-fixes-wasm.test.mjs checks that they are the view's rows.
export const stopTimesRows = (columns: readonly string[]) => `
  SELECT TRY_CAST(row_id AS BIGINT) AS export_rank, ${columns.join(", ")}
  FROM EditStopTimesTable WHERE status IN ('new', 'edit', 'new edit')
  UNION ALL
  SELECT st.row_id, ${columns.map((column) => `st.${column}`).join(", ")} FROM stop_times st
  ANTI JOIN (SELECT trip_id FROM EditStopTimesTable WHERE status = 'new edit') whole
    ON whole.trip_id = st.trip_id
  ANTI JOIN (
    SELECT TRY_CAST(row_id AS BIGINT) AS row_id FROM EditStopTimesTable
    WHERE status IN ('deleted', 'edit')
  ) own ON own.row_id = st.row_id`

// The file's order, the edited trips first. Without it DuckDB gives a join's rows in any order: a part
// of the file with few rows left can come after the next one, which cuts a trip that has no edit in
// two (unsorted_stop_times).
export const STOP_TIMES_ORDER = "ORDER BY export_rank NULLS FIRST, trip_id, stop_sequence"

// The export's query for a whole file that has a merged *View.
export const viewExportQuery = (view: string, columns: readonly string[]) =>
  view === "StopTimesView"
    ? `SELECT ${columns.join(", ")} FROM (${stopTimesRows(columns)}) ${STOP_TIMES_ORDER}`
    : `SELECT ${columns.join(", ")} FROM ${view}`
