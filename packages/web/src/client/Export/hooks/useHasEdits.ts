import { useEffect } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useDuckDB } from "@/context/duckdb.client"
import {
  readHasEdits,
  subscribeEditsChanged,
} from "@/lib/duckdb/DataEditing/editsState"

// Under "editsOverview", so every invalidateQueries({ queryKey: ["editsOverview"] }) of a save or a
// revert refreshes it too.
export const HAS_EDITS_KEY = ["editsOverview", "hasEdits"] as const

// A CLI launch shares its database with gtfs-tools, which can edit it: read it again on a timer.
const CLI_REFETCH_MS = 2000

// How long a burst of writes (a save is several statements) waits before one read.
const SETTLE_MS = 80

/** True when any Edit table has a row: the Edits tab and the Menu's Edited badge. */
export function useHasEdits(): boolean {
  const duckDB = useDuckDB()
  const queryClient = useQueryClient()
  const conn = duckDB?.conn
  const initialized = duckDB?.initialized ?? false
  const isCliLaunch = duckDB?.isCliLaunch ?? false

  const { data } = useQuery<boolean>({
    queryKey: HAS_EDITS_KEY,
    enabled: !!conn && initialized,
    staleTime: 0,
    refetchInterval: isCliLaunch ? CLI_REFETCH_MS : false,
    queryFn: () => readHasEdits(conn),
  })

  // The Edit-table writers announce each change; read once after the burst.
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const stop = subscribeEditsChanged(() => {
      clearTimeout(timer)
      timer = setTimeout(() => {
        void queryClient.invalidateQueries({ queryKey: HAS_EDITS_KEY })
      }, SETTLE_MS)
    })
    return () => {
      clearTimeout(timer)
      stop()
    }
  }, [queryClient])

  // After an import or a reset there is no connection (or no data) and so no edits, whatever the
  // cache held.
  return Boolean(conn) && initialized && data === true
}
