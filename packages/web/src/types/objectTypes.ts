export interface DuckDBContextType {
  db: any
  conn: any
  loading: boolean
  isCliLaunch: boolean
  initialized: boolean
  setInitialized: (value: boolean) => void
  hasStations: boolean
  setHasStations: (value: boolean) => void
  hasStops: boolean
  setHasStops: (value: boolean) => void
  hasRoutes: boolean
  setHasRoutes: (value: boolean) => void
  hasTrips: boolean
  hasStopTimes: boolean
  hasShapes: boolean
  hasCalendar: boolean
  refreshDataAvailability: () => Promise<void>
  resetDb: () => Promise<void>
  // Runs a task with the dataset's database closed (its memory given back), then reopens it.
  runWithDatasetClosed: <T>(task: () => Promise<T>) => Promise<T>
  // The dataset's database is closed by runWithDatasetClosed.
  datasetClosed: boolean
  storage: "opfs" | "memory" | "unknown"
  isResetting: boolean
  setIsResetting: (value: boolean) => void
  loadingMessage: string
  setLoadingMessage: (value: string) => void
  loadingSubMessage: string
  setLoadingSubMessage: (value: string) => void
}
