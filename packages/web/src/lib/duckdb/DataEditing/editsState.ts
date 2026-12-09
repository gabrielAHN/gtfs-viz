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

// True when any Edit table has a row. One table at a time (a DuckDB-WASM connection runs one query
// at a time), stopping at the first row; a table that does not exist (or cannot be read) counts as
// empty.
export const readHasEdits = async (conn: any): Promise<boolean> => {
  if (!conn) return false
  for (const table of EDIT_TABLES) {
    try {
      const result = await conn.query(`SELECT 1 FROM ${table} LIMIT 1`)
      if (result.toArray().length > 0) return true
    } catch {
      // A missing table is no edits.
    }
  }
  return false
}

const listeners = new Set<() => void>()

// The Edit tables changed: every writer calls this after its statements (a save, a revert, a delete's
// cascade), and the header reads the state again.
export const notifyEditsChanged = (): void => {
  for (const listener of [...listeners]) listener()
}

export const subscribeEditsChanged = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
