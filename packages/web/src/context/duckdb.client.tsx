import React, { createContext, useState, useContext, ReactNode, FC, useEffect, useRef } from "react"
import { useNavigate } from "@tanstack/react-router"
import { useQueryClient } from "@tanstack/react-query"
import DuckDB, { disposeDuckDB, deleteSessionDatabase, getStorageMode } from "./duckdbConfig"
import { DuckDBContextType } from "@/types/objectTypes"
import { logger } from "@/lib/logger"
import { resetProceduresFlag } from "@/lib/duckdb/DataFetching/pathways/fetchStationPathways"
import { resetStationInfoProceduresFlag } from "@/lib/duckdb/DataFetching/fetchStationInfoData"
import {
  createCliNativeConnection,
  fetchCliNativeDataset,
  getCliNativeLaunchProfile,
} from "@/lib/cli/nativeDuckDb"
import { clearGTFSAvailabilityStorage, fetchGTFSDataAvailability } from "@/lib/gtfs-ingestion"
import { reinstallMacros } from "@/lib/extensions"

const DuckDBContext = createContext<DuckDBContextType | null>(null)

const SESSION_KEY = "duckdb_session_active"
const IMPORT_QUERY_KEYS = new Set(["fetchUploadData", "createFormatedTables"])

export const DuckDBProvider: FC<{ children: ReactNode }> = ({ children }) => {
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const [cliProfile] = useState(() => getCliNativeLaunchProfile())
  const [dbInstance, setDbInstance] = useState<any>(null)
  const [connInstance, setConnInstance] = useState<any>(null)
  const [loading, setLoading] = useState<boolean>(true)
  const [initializationError, setInitializationError] = useState<string | null>(null)
  const [initialized, setInitialized] = useState<boolean>(() => {
    return (
      Boolean(getCliNativeLaunchProfile()) ||
      sessionStorage.getItem("gtfs_data_initialized") === "true"
    )
  })

  const [hasStations, setHasStations] = useState<boolean>(() => {
    return (
      Boolean(getCliNativeLaunchProfile()) || sessionStorage.getItem("gtfs_has_stations") === "true"
    )
  })

  const [hasStops, setHasStops] = useState<boolean>(() => {
    return (
      Boolean(getCliNativeLaunchProfile()) || sessionStorage.getItem("gtfs_has_stops") === "true"
    )
  })

  const [hasRoutes, setHasRoutes] = useState<boolean>(() => {
    return (
      Boolean(getCliNativeLaunchProfile()) || sessionStorage.getItem("gtfs_has_routes") === "true"
    )
  })

  const [hasTrips, setHasTrips] = useState<boolean>(
    () =>
      Boolean(getCliNativeLaunchProfile()) || sessionStorage.getItem("gtfs_has_trips") === "true",
  )
  const [hasStopTimes, setHasStopTimes] = useState<boolean>(
    () =>
      Boolean(getCliNativeLaunchProfile()) ||
      sessionStorage.getItem("gtfs_has_stop_times") === "true",
  )
  const [hasShapes, setHasShapes] = useState<boolean>(
    () =>
      Boolean(getCliNativeLaunchProfile()) || sessionStorage.getItem("gtfs_has_shapes") === "true",
  )
  const [hasCalendar, setHasCalendar] = useState<boolean>(
    () =>
      Boolean(getCliNativeLaunchProfile()) ||
      sessionStorage.getItem("gtfs_has_calendar") === "true",
  )

  const [isResetting, setIsResetting] = useState<boolean>(false)
  const [datasetClosed, setDatasetClosed] = useState<boolean>(false)
  const [storage, setStorage] = useState<"opfs" | "memory" | "unknown">("unknown")
  const [loadingMessage, setLoadingMessage] = useState<string>("")
  const [loadingSubMessage, setLoadingSubMessage] = useState<string>("")

  const initGenRef = useRef(0)
  const initInFlightRef = useRef<Promise<void> | null>(null)

  const initializeDuckDBInner = async (gen: number) => {
    setLoading(true)
    if (cliProfile) {
      const dataset = await fetchCliNativeDataset(cliProfile)
      setConnInstance(createCliNativeConnection(cliProfile, dataset.extensionRepository))
      setDbInstance({ __gtfsVizCliNative: true })
      setInitialized(dataset.status === "ready")
      setHasStations(Number(dataset.counts?.stations || 0) > 0)
      setHasStops(Number(dataset.counts?.stops || 0) > 0)
      setHasRoutes(Number(dataset.counts?.routes || 0) > 0)
      setLoading(false)
      return
    }
    const { conn, db, opfs } = await DuckDB()
    if (gen !== initGenRef.current) return
    setStorage(opfs ? "opfs" : "memory")
    await reinstallMacros(conn)
    if (gen !== initGenRef.current) return
    setConnInstance(conn)
    setDbInstance(db)
    setLoading(false)
  }

  const initializeDuckDB = async () => {
    const gen = ++initGenRef.current
    setInitializationError(null)
    const run = initializeDuckDBInner(gen)
      .catch((error) => {
        if (gen === initGenRef.current) {
          setInitializationError(error instanceof Error ? error.message : String(error))
          setLoading(false)
        }
        throw error
      })
      .finally(() => {
        if (initInFlightRef.current === run) initInFlightRef.current = null
      })
    initInFlightRef.current = run
    return run
  }

  useEffect(() => {
    if (cliProfile) {
      sessionStorage.setItem(SESSION_KEY, "true")
      initializeDuckDB().catch((error) => logger.error("Database initialization failed:", error))
      return
    }

    const currentPath = window.location.pathname
    const isHomePage = currentPath === "/"
    const isHardRefresh = !sessionStorage.getItem(SESSION_KEY)
    sessionStorage.setItem(SESSION_KEY, "true")

    const performReset = async () => {
      logger.log("🔄 Clearing database - fresh start")

      resetProceduresFlag()
      resetStationInfoProceduresFlag()

      queryClient.clear()
      logger.log("  ✅ Cleared React Query cache")

      if (typeof indexedDB !== "undefined") {
        try {
          indexedDB.deleteDatabase("duckdb")
          logger.log("  ✅ Cleared DuckDB IndexedDB")
        } catch {
          logger.log("  ℹ️  No IndexedDB to clear")
        }
      }

      setInitialized(false)
      setHasStations(false)
      setHasStops(false)
      setHasRoutes(false)
      setHasTrips(false)
      setHasStopTimes(false)
      setHasShapes(false)
      setHasCalendar(false)

      await disposeDuckDB()
      await deleteSessionDatabase()
      clearGTFSAvailabilityStorage()

      setDbInstance(null)
      setConnInstance(null)

      logger.log("  🔄 Reinitializing empty database...")
      await initializeDuckDB()

      if (isHardRefresh && !isHomePage) {
        navigate({ to: "/" }).catch(() => {})
      }

      logger.log("✅ Database reset complete - ready for import")
    }

    if (isHardRefresh) {
      performReset().catch((error) => logger.error("Database initialization failed:", error))
    } else {
      initializeDuckDB().catch((error) => logger.error("Database initialization failed:", error))
    }
  }, [navigate, queryClient, cliProfile])

  useEffect(() => {
    if (cliProfile) return
    if (!connInstance) return

    const checkAndResetIfNeeded = async () => {
      const flaggedInitialized = sessionStorage.getItem("gtfs_data_initialized") === "true"
      if (!flaggedInitialized) return

      let present = false
      try {
        const res = await connInstance.query(
          `SELECT COUNT(*) AS n FROM information_schema.tables WHERE table_name = 'StationsTable'`,
        )
        present = Number(res.toArray()[0]?.n ?? 0) > 0
      } catch {
        present = false
      }
      if (present) return

      logger.log("🔄 Data missing after refresh - resetting state...")

      setInitialized(false)
      setHasStations(false)
      setHasStops(false)
      setHasRoutes(false)

      resetProceduresFlag()
      resetStationInfoProceduresFlag()

      queryClient.clear()
      logger.log("  ✅ Cleared React Query cache")

      clearGTFSAvailabilityStorage()

      navigate({ to: "/" }).catch(() => {})

      logger.log("✅ State reset - please import data")
    }

    checkAndResetIfNeeded()
  }, [connInstance, navigate, cliProfile])

  useEffect(() => {
    if (!connInstance || !initialized) return

    let isCancelled = false

    const checkDataAvailability = async () => {
      if (isCancelled || !connInstance || !initialized) return

      try {
        const availability = await fetchGTFSDataAvailability(connInstance)
        if (isCancelled) return

        setHasStations((prev) => {
          if (prev !== availability.hasStations) {
            logger.log("Stations availability changed:", availability.hasStations)
            return availability.hasStations
          }
          return prev
        })

        setHasStops((prev) => {
          if (prev !== availability.hasStops) {
            logger.log("Stops availability changed:", availability.hasStops)
            return availability.hasStops
          }
          return prev
        })

        setHasRoutes((prev) => {
          if (prev !== availability.hasRoutes) {
            logger.log("Routes availability changed:", availability.hasRoutes)
            return availability.hasRoutes
          }
          return prev
        })
        setHasTrips(availability.hasTrips)
        setHasStopTimes(availability.hasStopTimes)
        setHasShapes(availability.hasShapes)
        setHasCalendar(availability.hasCalendar)
      } catch (error) {
        if (isCancelled || !initialized) return

        const errorMsg = error?.message || String(error)

        if (errorMsg.includes("does not exist")) {
          logger.log("⚠️ Tables missing but data flagged as initialized - resetting...")

          setInitialized(false)
          setHasStations(false)
          setHasStops(false)
          setHasRoutes(false)

          resetProceduresFlag()
          resetStationInfoProceduresFlag()

          queryClient.clear()
          logger.log("  ✅ Cleared React Query cache")

          clearGTFSAvailabilityStorage()

          if (!cliProfile) {
            navigate({ to: "/" }).catch(() => {})
          }

          logger.log("✅ Reset complete - navigate to home to import data")
        } else {
          logger.error("Error checking data availability:", error)
        }
      }
    }

    checkDataAvailability()
    const intervalId = setInterval(checkDataAvailability, 2000)

    return () => {
      isCancelled = true
      clearInterval(intervalId)
    }
  }, [connInstance, initialized, cliProfile])

  useEffect(() => {
    if (initialized) {
      sessionStorage.setItem("gtfs_data_initialized", "true")

      queryClient.invalidateQueries({
        predicate: (query) => {
          const key = query.queryKey[0]
          return typeof key !== "string" || !IMPORT_QUERY_KEYS.has(key)
        },
      })
      logger.log("  ✅ Invalidated all queries after initialization")
    } else {
      sessionStorage.removeItem("gtfs_data_initialized")
    }
  }, [initialized, queryClient])

  useEffect(() => {
    if (hasStations) {
      sessionStorage.setItem("gtfs_has_stations", "true")
    } else {
      sessionStorage.removeItem("gtfs_has_stations")
    }
  }, [hasStations])

  useEffect(() => {
    if (hasStops) {
      sessionStorage.setItem("gtfs_has_stops", "true")
    } else {
      sessionStorage.removeItem("gtfs_has_stops")
    }
  }, [hasStops])

  useEffect(() => {
    if (hasRoutes) {
      sessionStorage.setItem("gtfs_has_routes", "true")
    } else {
      sessionStorage.removeItem("gtfs_has_routes")
    }
  }, [hasRoutes])

  const refreshDataAvailability = async () => {
    if (!connInstance) return

    try {
      const availability = await fetchGTFSDataAvailability(connInstance)

      logger.log("Refreshed data availability:", availability)

      setHasStations(availability.hasStations)
      setHasStops(availability.hasStops)
      setHasRoutes(availability.hasRoutes)
      setHasTrips(availability.hasTrips)
      setHasStopTimes(availability.hasStopTimes)
      setHasShapes(availability.hasShapes)
      setHasCalendar(availability.hasCalendar)
    } catch (error) {
      const errorMsg = error?.message || String(error)
      if (!errorMsg.includes("does not exist")) {
        logger.error("Error refreshing data availability:", error)
      }
    }
  }

  const resetDb = async () => {
    if (cliProfile) {
      queryClient.clear()
      await initializeDuckDB()
      return
    }

    logger.log("🔄 Resetting DuckDB instance...")

    initGenRef.current++
    await initInFlightRef.current?.catch(() => {})

    setInitialized(false)
    setHasStations(false)
    setHasStops(false)
    setHasRoutes(false)

    setDbInstance(null)
    setConnInstance(null)
    await new Promise((resolve) => setTimeout(resolve, 0))

    resetProceduresFlag()
    resetStationInfoProceduresFlag()

    queryClient.clear()
    logger.log("  ✅ Cleared React Query cache")

    await new Promise((resolve) => setTimeout(resolve, 50))

    await disposeDuckDB()
    await deleteSessionDatabase()

    clearGTFSAvailabilityStorage()

    await new Promise((resolve) => setTimeout(resolve, 100))

    logger.log("  🔄 Creating fresh DuckDB instance...")
    await initializeDuckDB()
    logger.log("✅ Database reset complete - ready for new data")
  }

  // Runs `task` with the dataset's database closed: its worker ends, which gives back all of its
  // memory (also the peak an import left behind), and the dataset is reopened from its OPFS file
  // afterwards, also when `task` throws. Pages wait meanwhile (no connection). A database in memory
  // (no OPFS, e.g. plain http) would lose the dataset, so it stays open then.
  const runWithDatasetClosed = async <T,>(task: () => Promise<T>): Promise<T> => {
    if (cliProfile || getStorageMode() !== "opfs" || !connInstance) return task()
    initGenRef.current++
    await initInFlightRef.current?.catch(() => {})
    setDatasetClosed(true)
    setDbInstance(null)
    setConnInstance(null)
    await new Promise((resolve) => setTimeout(resolve, 0))
    // A terminated database never answers the queries it was running; cancelled, they run again
    // on the reopened one instead of staying pending.
    await queryClient.cancelQueries()
    await disposeDuckDB({ keepSession: true })
    logger.log("Closed the dataset's database for validation")
    try {
      return await task()
    } finally {
      try {
        await initializeDuckDB()
        void queryClient.invalidateQueries()
        logger.log("Reopened the dataset's database")
      } catch (error) {
        logger.error("Could not reopen the dataset's database:", error)
      } finally {
        setDatasetClosed(false)
      }
    }
  }

  if (initializationError) {
    return (
      <main role="alert" className="m-6 rounded border border-red-500 p-6 break-words">
        <h1 className="mb-3 text-xl font-semibold">Database initialization failed</h1>
        <p>{initializationError}</p>
        <p className="mt-3">
          Check the configured extension repository and matching signed artifacts, then reload.
        </p>
      </main>
    )
  }

  return (
    <DuckDBContext.Provider
      value={{
        db: dbInstance,
        conn: connInstance,
        loading,
        isCliLaunch: Boolean(cliProfile),
        initialized,
        setInitialized,
        hasStations,
        setHasStations,
        hasStops,
        setHasStops,
        hasRoutes,
        setHasRoutes,
        hasTrips,
        hasStopTimes,
        hasShapes,
        hasCalendar,
        refreshDataAvailability,
        resetDb,
        runWithDatasetClosed,
        datasetClosed,
        storage,
        isResetting,
        setIsResetting,
        loadingMessage,
        setLoadingMessage,
        loadingSubMessage,
        setLoadingSubMessage,
      }}
    >
      {children}
    </DuckDBContext.Provider>
  )
}

export const useDuckDB = (): DuckDBContextType | null => {
  return useContext(DuckDBContext)
}
