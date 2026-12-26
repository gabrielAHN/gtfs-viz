// GTFS columns the Edit tables have no column of their own for (stop_desc, continuous_pickup, ...).
// No form edits them, but a validation fix can: it keeps the value in the Edit row's other_fields, a
// map of column to text that the first such fix adds to the table (fixEdits.ts) and the export reads
// (QueryHelper.tsx mergedExportQuery). A column that is not in the map keeps its imported value.
import { executeQuery, generateDynamicSelectQuery, OTHER_FIELDS, toSqlString } from "../QueryHelper"

type OtherField = { field: string; value: string | null }

export const otherFieldsSql = (fields: readonly OtherField[]) =>
  `MAP {${fields.map(({ field, value }) => `${toSqlString(field)}: ${toSqlString(value)}::VARCHAR`).join(", ")}}`

// The other fields of an Edit row read with `SELECT *`: DuckDB-WASM gives the map as Arrow's MapRow.
export const otherFieldsOf = (row: any): OtherField[] => {
  const map = row?.[OTHER_FIELDS]
  if (!map) return []
  const values: Record<string, unknown> = typeof map.toJSON === "function" ? map.toJSON() : map
  return Object.entries(values).map(([field, value]) => ({
    field,
    value: value === null || value === undefined ? null : String(value),
  }))
}

// For a save that replaces a row's Edit row (a delete, then an insert): reads the row's other fields
// before the delete, and returns what puts them on the new row.
export const keepOtherFields = async (
  conn: any,
  table: string,
  idColumn: string,
  id: string,
): Promise<() => Promise<void>> => {
  const columns = await generateDynamicSelectQuery(conn, table)
  if (!columns.includes(OTHER_FIELDS)) return async () => {}
  const where = `WHERE ${idColumn} = ${toSqlString(id)}`
  const fields = (await executeQuery(
    conn,
    `SELECT unnest(map_keys(${OTHER_FIELDS})) AS field, unnest(map_values(${OTHER_FIELDS})) AS value FROM ${table} ${where}`,
  )) as OtherField[]
  return async () => {
    if (fields.length === 0) return
    await conn.query(`UPDATE ${table} SET ${OTHER_FIELDS} = ${otherFieldsSql(fields)} ${where}`)
  }
}
