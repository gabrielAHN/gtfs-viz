// Whether the open feed has edits, for the header (the Edits tab, the Menu's Edited badge and its
// Export item), and the signal the Edit-table writers send so that state is read again right after a
// save or a revert.

// The Edit tables the Export page counts as pending edits (client/Export/index.tsx sums the rows of
// the seven reads of hooks/useEditsOverview.ts).
export const EDIT_TABLES = [
  "EditTripsTable",
  "EditStopTimesTable",
  "EditCalendarTable",
  "EditCalendarDatesTable",
  "EditStopTable",
  "EditPathwayTable",
  "EditRouteTable",
] as const

export const isEditTable = (table: unknown): boolean =>
  typeof table === "string" && (EDIT_TABLES as readonly string[]).includes(table)

// The Edit tables the database has. The catalogue is asked, not the tables, so a table that does not
// exist is told apart from a read that failed (on DuckDB-WASM and on the CLI dashboard's connection
// alike, whatever the wording of their errors).
const existingEditTables = async (conn: any): Promise<Set<string>> => {
  const names = EDIT_TABLES.map((table) => `'${table}'`).join(", ")
  const result = await conn.query(
    `SELECT table_name FROM information_schema.tables WHERE table_name IN (${names})`,
  )
  return new Set(result.toArray().map((row: any) => String(row.table_name)))
}

// True when any Edit table has a row. One table at a time (a DuckDB-WASM connection runs one query
// at a time), stopping at the first row. A table that does not exist counts as empty; any other
// error rejects, so the caller keeps what it last knew rather than reading "no edits".
export const readHasEdits = async (conn: any): Promise<boolean> => {
  if (!conn) return false
  const existing = await existingEditTables(conn)
  for (const table of EDIT_TABLES) {
    if (!existing.has(table)) continue
    const result = await conn.query(`SELECT 1 FROM ${table} LIMIT 1`)
    if (result.toArray().length > 0) return true
  }
  return false
}

const listeners = new Set<() => void>()
let changes = 0

/** Goes up with each change of the Edit tables, for the key of data that depends on them. */
export const editsVersion = (): number => changes

// The Edit tables changed: every writer calls this after its statements (a save, a revert, a delete's
// cascade), and the header reads the state again.
export const notifyEditsChanged = (): void => {
  changes++
  for (const listener of listeners) listener()
}

export const subscribeEditsChanged = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
