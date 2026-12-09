import { useState, useEffect, useRef, useSyncExternalStore } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "@tanstack/react-router"
import { useDuckDB } from "@/context/duckdb.client"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Progress } from "@/components/ui/progress"
import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion"
import { logger } from "@/lib/logger"

import {
  clearGTFSAvailabilityStorage,
  createGTFSWebImportPlan,
  downloadGTFSZip,
  fetchGTFSDataAvailability,
  importGTFSFromZip,
  isLikelyDuckDBMemoryError,
  normalizeGTFSImportSelection,
  prepareGTFSZipForWebImport,
  updateGTFSImportSelection,
  validateGTFSZip,
  writeGTFSAvailabilityToStorage,
  type GTFSImportFileName,
  type GTFSImportSelection,
  type GTFSWebImportPlan,
  type ValidationResult,
} from "@/lib/gtfs-ingestion"
import setupGTFSData from "@/lib/gtfs-ingestion"
import { resetProceduresFlag } from "@/lib/duckdb/DataFetching/pathways/fetchStationPathways"
import { resetStationInfoProceduresFlag } from "@/lib/duckdb/DataFetching/fetchStationInfoData"
import { postCliStatus, resolveCliLaunchTarget } from "@/lib/cli"
import { CLI_DOCS_URL } from "@/lib/links"
import {
  FILE_VALIDATION_ERROR_TITLE,
  createReportDialogState,
  runBrowserImport,
} from "@/lib/gtfs-validation/importFlow"
import {
  clearValidationRunning,
  getValidationStatus,
  markValidationRunning,
  setValidationStatus,
  TAB_STOPPED_DETAIL,
  updateValidationStatus,
  useValidationStatus,
} from "@/lib/gtfs-validation/status"
import { validateInBrowser } from "@/lib/gtfs-validation/browser"
import { stopRechecks } from "@/lib/gtfs-validation/recheck"
import { localDate } from "@/lib/gtfs-validation/client"
import { validationStatusText } from "@/client/ValidationReport/ValidationReportView"

import ExampleDatasets from "./ExampleDatasets"
import UploadFile from "./UploadFile"
import ValidationReportDialog from "./ValidationReportDialog"

const CLI_INSTALL_COMMAND = "npm install -g @gabrielahn/gtfs-tools"

const NO_STOPS_TITLE = "No stations or stops found"
const NO_STOPS_MESSAGE = "Upload complete, but no stations or stops found"

// One progress bar for the whole import: the zip check, then the validation (which runs first, in a
// database of its own), then the import (which starts where the validation ends).
type ProgressBands = { check: [number, number]; validate: [number, number] }
const UPLOAD_BANDS: ProgressBands = { check: [0, 5], validate: [5, 45] }
// The download fills the bar up to 18.
const EXAMPLE_BANDS: ProgressBands = { check: [18, 22], validate: [22, 45] }
// Where the import itself starts; its own messages and percentages go from here to 80, then the
// table check fills the rest.
const IMPORT_START = 45
const IMPORT_END = 80

const inBand = ([from, to]: [number, number], percent: number) =>
  from + (Math.max(0, Math.min(100, percent)) / 100) * (to - from)

// The report dialog's open state, outside the component so it survives the importer's remount.
const reportDialog = createReportDialogState()

// The reduced-import prompt a failed import offers. It is ready only after the database reset, by
// then in the importer that mounted meanwhile.
type FailurePrompt = {
  file: File
  plan: GTFSWebImportPlan
  validation: ValidationResult
  reason: string
}
let failurePrompt: FailurePrompt | null = null
const failurePromptListeners = new Set<() => void>()
const offerFailurePrompt = (prompt: FailurePrompt) => {
  failurePrompt = prompt
  for (const listener of failurePromptListeners) listener()
}

type ImportPromptState = {
  file: File
  plan: GTFSWebImportPlan
  reason: string
}

const selectedFileNames = (selection: GTFSImportSelection) =>
  Object.entries(selection)
    .filter(([, selected]) => selected)
    .map(([fileName]) => fileName)
    .join(", ")

export default function FileImporter() {
  const queryClient = useQueryClient()
  const duckDB = useDuckDB()
  const {
    db,
    conn,
    setInitialized,
    setHasStations,
    setHasStops,
    setHasRoutes,
    refreshDataAvailability,
  } = duckDB || {}
  const router = useRouter()

  const [importedFile, setImportedFile] = useState<File | null>(null)
  const [ErrorMessage, setErrorMessage] = useState<string | null>(() => {
    try {
      return sessionStorage.getItem("gtfs_import_error_message")
    } catch {
      return null
    }
  })
  const [errorTitle, setErrorTitle] = useState(() => {
    try {
      return sessionStorage.getItem("gtfs_import_error_title") || "Import Error"
    } catch {
      return "Import Error"
    }
  })
  useEffect(() => {
    try {
      if (ErrorMessage) {
        sessionStorage.setItem("gtfs_import_error_message", ErrorMessage)
        sessionStorage.setItem("gtfs_import_error_title", errorTitle)
      } else {
        sessionStorage.removeItem("gtfs_import_error_message")
        sessionStorage.removeItem("gtfs_import_error_title")
      }
    } catch {}
  }, [ErrorMessage, errorTitle])
  const [LoadingState, setLoadingState] = useState(false)
  const [uploadProgress, setUploadProgress] = useState(0)
  const [uploadMessage, setUploadMessage] = useState("")
  const [abortController, setAbortController] = useState<AbortController | null>(null)
  const [importPrompt, setImportPrompt] = useState<ImportPromptState | null>(null)
  const [importSelection, setImportSelection] = useState<GTFSImportSelection | null>(null)
  const storedValidation = useValidationStatus()
  const reportOpen = useSyncExternalStore(
    reportDialog.subscribe,
    () => reportDialog.isOpen,
    () => reportDialog.isOpen,
  )
  const setReportOpen = (open: boolean) => reportDialog.setOpen(open)
  const [validationAnnouncement, setValidationAnnouncement] = useState("")
  // Whether the feed is being validated (the progress view then offers Skip validation).
  const [validating, setValidating] = useState(false)
  // Cancel stops the zip check and the validation; Skip validation stops only the validation.
  const checkControllerRef = useRef<AbortController | null>(null)
  const skipControllerRef = useRef<AbortController | null>(null)
  const uploadButtonRef = useRef<HTMLButtonElement | null>(null)
  const viewReportButtonRef = useRef<HTMLButtonElement | null>(null)
  const wipeOnLandingRef = useRef(false)
  useEffect(() => {
    if (!duckDB?.initialized || duckDB.isCliLaunch || LoadingState || wipeOnLandingRef.current)
      return
    if (!duckDB.resetDb) return
    wipeOnLandingRef.current = true
    setValidationStatus(null)
    // Stops a running recheck at once (not waited for: an import may start before it ends).
    void stopRechecks()
    setReportOpen(false)
    clearGTFSAvailabilityStorage()
    queryClient.clear()
    duckDB.resetDb().catch((error: unknown) => {
      logger.error("Could not clear the previous dataset:", error)
    })
  }, [duckDB, LoadingState, queryClient])

  const isCancelledRef = useRef(false)
  const handledErrorRef = useRef<unknown>(null)
  const importValidationRef = useRef<ValidationResult | null>(null)
  const cliLaunchProfile = null

  const clearImportWorkflow = () => {
    setLoadingState(false)
    setImportedFile(null)
    setAbortController(null)
    setImportPrompt(null)
    setImportSelection(null)
    importValidationRef.current = null
    queryClient.removeQueries({ queryKey: ["fetchUploadData"] })
    queryClient.removeQueries({ queryKey: ["createFormatedTables"] })
  }

  // `keepProgress`: the prompt of an import that has not started (it comes before the validation): the
  // bar stays where the zip check left it, and never goes backwards.
  const showImportSelectionPrompt = (
    file: File,
    plan: GTFSWebImportPlan,
    validation: ValidationResult,
    reason: string,
    keepProgress = false,
  ) => {
    setImportedFile(null)
    importValidationRef.current = validation
    setImportPrompt({ file, plan, reason })
    setImportSelection(plan.recommendedSelection)
    setErrorMessage(null)
    setLoadingState(false)
    if (!keepProgress) {
      setUploadProgress(0)
      setUploadMessage("")
    }
    setAbortController(null)
  }

  // The answer of the prompt that comes before the validation (checkAndImport): the chosen files,
  // or null for Cancel. A failed import's prompt has none; Import starts the import itself.
  const promptAnswerRef = useRef<((selection: GTFSImportSelection | null) => void) | null>(null)
  const answerPrompt = (selection: GTFSImportSelection | null) => {
    const answer = promptAnswerRef.current
    promptAnswerRef.current = null
    answer?.(selection)
    return Boolean(answer)
  }

  // The report opens by itself once per failed import.
  const openReportOnce = () => {
    reportDialog.autoOpen(Boolean(getValidationStatus()))
  }

  useEffect(() => {
    const take = () => {
      const prompt = failurePrompt
      if (!prompt) return
      failurePrompt = null
      showImportSelectionPrompt(prompt.file, prompt.plan, prompt.validation, prompt.reason)
    }
    take()
    failurePromptListeners.add(take)
    return () => {
      failurePromptListeners.delete(take)
    }
  }, [])

  // A failed import: the validation made before the import is kept with why the import failed, and
  // its report opens by itself (once per import). Nothing is validated again.
  const reportImportFailure = (title: string, message: string) => {
    if (duckDB?.isCliLaunch) return
    updateValidationStatus({ importError: { title, message } })
    const stored = getValidationStatus()
    if (stored && !stored.skipped) {
      setValidationAnnouncement(`The import failed. ${validationStatusText(stored.outcome)}`)
      openReportOnce()
    }
  }

  const startImportWithSelection = (file: File, selection: GTFSImportSelection) => {
    // The prompt that comes before the validation: the answer starts the validation of these files.
    if (promptAnswerRef.current) {
      const files =
        importPrompt?.plan.files.filter((item) => item.available).map((item) => item.name) || []
      const chosen = normalizeGTFSImportSelection(selection, files)
      setImportSelection(chosen)
      setImportPrompt(null)
      setErrorMessage(null)
      setLoadingState(true)
      setUploadMessage(`Validating ${file.name}: Loading the validator`)
      answerPrompt(chosen)
      return
    }
    // The prompt after an import ran out of memory: the files are chosen, so the feed made of them is
    // validated again (the stored report must be about what is imported, not the whole zip) and
    // imported. The tables were reset after the failure; nothing of the first attempt is kept.
    const availableFiles =
      importPrompt?.plan.files.filter((item) => item.available).map((item) => item.name) || []
    const normalized = normalizeGTFSImportSelection(selection, availableFiles)
    const reason = importPrompt?.reason ?? ""
    handledErrorRef.current = null
    reportDialog.newImport()
    setImportSelection(null)
    setImportPrompt(null)
    setErrorMessage(null)
    setLoadingState(true)
    setUploadProgress(0)
    setUploadMessage(`Reading ${file.name}...`)
    void checkAndImport(file, UPLOAD_BANDS, reason, normalized).catch((error) => {
      logger.error("Validation error:", error)
      setErrorTitle(FILE_VALIDATION_ERROR_TITLE)
      setErrorMessage(error instanceof Error ? error.message : "Failed to prepare the import.")
      setLoadingState(false)
      setUploadProgress(0)
    })
  }

  const {
    data: uploadData,
    isError: isUploadError,
    error: uploadError,
  } = useQuery({
    queryKey: ["fetchUploadData", importedFile?.name, importSelection],
    queryFn: async () => {
      if (isCancelledRef.current) {
        throw new Error("Upload cancelled by user")
      }

      if (conn) {
        try {
          logger.log("🧹 Cleaning up any temporary tables...")
          await conn.query(`DROP TABLE IF EXISTS stops_temp`)
          await conn.query(`DROP TABLE IF EXISTS pathways_temp`)
          await conn.query(`DROP TABLE IF EXISTS routes_temp`)
          await conn.query(`DROP TABLE IF EXISTS trips_temp`)
          await conn.query(`DROP TABLE IF EXISTS stop_times_temp`)
          await conn.query(`DROP TABLE IF EXISTS shapes_temp`)
          logger.log("  ✅ Temporary tables cleaned up")
        } catch {
          logger.log("  ℹ️  No temporary tables to clean up")
        }
      }

      setUploadMessage("Importing GTFS data from ZIP...")
      setUploadProgress((current) => Math.max(current, IMPORT_START))
      const result = await importGTFSFromZip(conn, importedFile!, db, {
        selectedFiles: importSelection || undefined,
        validation: importValidationRef.current || undefined,
        onProgress: ({ percent, message }) => {
          if (isCancelledRef.current) return
          setUploadProgress(Math.max(IMPORT_START, inBand([IMPORT_START, IMPORT_END], percent)))
          if (message) setUploadMessage(message)
        },
      })

      if (isCancelledRef.current) {
        throw new Error("Upload cancelled by user")
      }

      setUploadProgress(IMPORT_END)
      return result
    },
    enabled: !!importedFile && !!conn && !!db && !isCancelledRef.current,
    retry: false,
  })

  const {
    data: formattingData,
    isError: isFormattingError,
    error: formattingError,
    isSuccess: isFormattingSuccess,
  } = useQuery({
    queryKey: ["createFormatedTables"],
    queryFn: async () => {
      if (isCancelledRef.current) {
        throw new Error("Upload cancelled by user")
      }

      setUploadMessage("Verifying imported tables...")
      setUploadProgress(80)
      const result = await setupGTFSData(conn, (percent, message) => {
        if (isCancelledRef.current) return
        setUploadProgress(80 + Math.max(0, Math.min(100, percent)) * 0.2)
        setUploadMessage(message)
      })

      if (isCancelledRef.current) {
        throw new Error("Upload cancelled by user")
      }

      setUploadProgress(100)
      setUploadMessage("Processing complete! Loading dashboard...")
      return result
    },
    enabled: !!uploadData && !isUploadError && !!conn && !isCancelledRef.current,
    retry: false,
  })

  const resetBeforeNewUpload = async () => {
    isCancelledRef.current = false
    handledErrorRef.current = null
    // This import replaces the previous dataset itself; the landing wipe must not clear the new
    // import's report later (a feed with no stations still marks the data initialized).
    wipeOnLandingRef.current = true
    setValidationStatus(null)
    reportDialog.newImport()
    // A recheck or Validate again of the feed this replaces: its validation database must not stay
    // open beside this import's, nor read the database the reset below empties.
    await stopRechecks()

    if (abortController) {
      abortController.abort()
      setAbortController(null)
    }

    setErrorMessage(null)
    setUploadProgress(0)
    setUploadMessage("")
    setImportedFile(null)
    setImportPrompt(null)
    setImportSelection(null)
    importValidationRef.current = null
    clearGTFSAvailabilityStorage()
    queryClient.removeQueries({ queryKey: ["fetchUploadData"] })
    queryClient.removeQueries({ queryKey: ["createFormatedTables"] })

    if (duckDB?.resetDb && !duckDB.isCliLaunch && duckDB.initialized) {
      try {
        setUploadMessage("Preparing a clean database...")
        await duckDB.resetDb()
      } catch (error) {
        logger.error("Could not reset the database before import:", error)
      }
    }

    resetProceduresFlag()
    resetStationInfoProceduresFlag()

    if (setInitialized) setInitialized(false)
    if (setHasStations) setHasStations(false)
    if (setHasStops) setHasStops(false)
    if (setHasRoutes) setHasRoutes(false)
  }

  const isZipSelection = (file: File | undefined): file is File => {
    if (!file) {
      setErrorTitle("File Selection Error")
      setErrorMessage("No file selected")
      setLoadingState(false)
      return false
    }

    if (file.type !== "application/zip" && !file.name.endsWith(".zip")) {
      setErrorTitle("File Validation Error")
      setErrorMessage("Please upload a valid ZIP file")
      setLoadingState(false)
      return false
    }

    return true
  }

  // Every browser import: the zip check, then (a feed too large for the browser) the prompt where
  // the user chooses the files, then the validation of the files that are imported (a database of its
  // own, one progress bar for all), then the import. A zip that cannot be read, or without stops.txt,
  // is reported here and not imported; Skip validation goes on with the import, Cancel stops everything.
  // `preselected`: the files already chosen (the prompt after an import ran out of memory): no prompt,
  // the validation and the stored report are those of exactly these files.
  const checkAndImport = async (
    file: File,
    bands: ProgressBands,
    promptReason: string,
    preselected?: GTFSImportSelection,
  ) => {
    const cancelController = new AbortController()
    const skipController = new AbortController()
    checkControllerRef.current = cancelController
    skipControllerRef.current = skipController
    setUploadMessage(`Reading ${file.name}...`)
    // The bar never goes backwards.
    const advance = (value: number) => setUploadProgress((current) => Math.max(current, value))

    const zipCheck = () =>
      validateGTFSZip(file, ({ percent, message }) => {
        if (cancelController.signal.aborted) return
        advance(inBand(bands.check, percent))
        setUploadMessage(message)
      })
    const cli = Boolean(duckDB?.isCliLaunch)

    try {
      const result = await runBrowserImport({
        file,
        zipCheck,
        createPlan: createGTFSWebImportPlan,
        signal: cancelController.signal,
        skipSignal: skipController.signal,
        preselected,
        choose: (plan, check) =>
          new Promise((resolve) => {
            promptAnswerRef.current = resolve
            advance(bands.check[1])
            showImportSelectionPrompt(file, plan, check, promptReason, true)
          }),
        // The CLI dashboard never validates.
        validate: cli
          ? undefined
          : ({ zipCheck: checked, signal, leftOut }) =>
              validateInBrowser({
                file,
                zipCheck: checked,
                signal,
                leftOut,
                resolveRowKeys: true,
                onProgress: ({ percent, message }) => {
                  if (signal.aborted || isCancelledRef.current) return
                  advance(inBand(bands.validate, percent))
                  setUploadMessage(`Validating ${file.name}: ${message}`)
                },
              }),
        store: (value) => {
          // The tab dying meanwhile is reported on reload (status.ts); the note ends here.
          clearValidationRunning()
          if (!isCancelledRef.current) setValidationStatus(value)
        },
        onValidating: () => {
          markValidationRunning(file.name, localDate())
          setValidating(true)
          setUploadMessage(`Validating ${file.name}: Loading the validator`)
          setValidationAnnouncement(`Validating ${file.name}.`)
        },
      })
      clearValidationRunning()
      setValidating(false)
      if (result.kind === "cancelled" || isCancelledRef.current) return

      if (result.kind === "unreadable") {
        // An unreadable zip cannot be validated either: nothing stored.
        failZipCheck(result.message)
        return
      }
      if (result.kind === "invalid") {
        failZipCheck(result.message)
        // The report opens by itself, with why the feed was not imported.
        if (result.stored) reportImportFailure(FILE_VALIDATION_ERROR_TITLE, result.message)
        return
      }
      if (result.stored) {
        setValidationAnnouncement(
          result.stored.skipped
            ? "Validation skipped."
            : validationStatusText(result.stored.outcome),
        )
      }

      // The import: everything, or the files the user chose.
      const limited = result.limited
      const selection = normalizeGTFSImportSelection(
        result.selection,
        result.plan.files.filter((item) => item.available).map((item) => item.name),
      )
      handledErrorRef.current = null
      setUploadMessage(
        limited
          ? `Importing selected files: ${selectedFileNames(selection)}`
          : "Starting import...",
      )
      setErrorMessage(null)
      setLoadingState(true)
      advance(IMPORT_START)
      setImportSelection(limited ? selection : result.plan.selection)
      importValidationRef.current = result.zipCheck
      setImportedFile(file)
      setAbortController(null)
    } finally {
      promptAnswerRef.current = null
      clearValidationRunning()
      setValidating(false)
      if (checkControllerRef.current === cancelController) checkControllerRef.current = null
      if (skipControllerRef.current === skipController) skipControllerRef.current = null
    }
  }

  // The zip check failed: unreadable, or no stops.txt. Nothing is imported.
  const failZipCheck = (message: string) => {
    logger.error("Validation error:", message)
    setErrorTitle(FILE_VALIDATION_ERROR_TITLE)
    setErrorMessage(message)
    setLoadingState(false)
    setUploadProgress(0)
    setAbortController(null)
  }

  const importZipFile = async (file: File) => {
    try {
      setLoadingState(true)
      setUploadProgress(0)
      setUploadMessage("Starting upload...")

      await resetBeforeNewUpload()

      await checkAndImport(file, UPLOAD_BANDS, "This feed may be too large for browser import.")
    } catch (error) {
      logger.error("Validation error:", error)
      setErrorTitle(FILE_VALIDATION_ERROR_TITLE)
      setErrorMessage(
        error instanceof Error
          ? error.message
          : "Failed to validate zip file. Please ensure it's a valid GTFS file.",
      )
      setLoadingState(false)
      setUploadProgress(0)
    }
  }

  const handleFileUpload = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!isZipSelection(file)) return
    await importZipFile(file)
  }

  const handleExampleFileUpload = async (url: string, retryCount = 3) => {
    setLoadingState(true)
    setUploadProgress(0)
    setUploadMessage("Downloading example dataset...")
    await postCliStatus(cliLaunchProfile, "importing", "Downloading GTFS dataset")

    await resetBeforeNewUpload()

    let lastError: Error | null = null

    for (let attempt = 1; attempt <= retryCount; attempt++) {
      try {
        if (isCancelledRef.current) {
          return
        }

        setUploadMessage("Downloading example dataset...")
        setUploadProgress(2)

        const controller = new AbortController()
        setAbortController(controller)
        const timeoutId = setTimeout(() => controller.abort(), 60000)

        let file: File
        try {
          const mb = (n: number) => (n / (1024 * 1024)).toFixed(1)
          file = await downloadGTFSZip(url, controller.signal, (loaded, total) => {
            if (isCancelledRef.current) return
            const frac = total
              ? Math.min(1, loaded / total)
              : 1 - Math.exp(-loaded / (30 * 1024 * 1024))
            setUploadProgress(2 + frac * 16)
            setUploadMessage(
              total
                ? `Downloading example dataset... ${mb(loaded)} of ${mb(total)} MB`
                : `Downloading example dataset... ${mb(loaded)} MB`,
            )
          })
        } finally {
          clearTimeout(timeoutId)
        }

        if (isCancelledRef.current) {
          logger.log("Download cancelled by user")
          setLoadingState(false)
          setUploadProgress(0)
          setAbortController(null)
          return
        }

        setUploadMessage("Download complete, reading the zip...")
        setUploadProgress(18)
        setAbortController(null)

        await checkAndImport(
          file,
          EXAMPLE_BANDS,
          "This example feed may be too large for browser import.",
        )
        return
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") {
          logger.log("Download cancelled by user")
          setLoadingState(false)
          setUploadProgress(0)
          setAbortController(null)
          return
        }

        lastError = error instanceof Error ? error : new Error("Unknown error")
        logger.error(`Download attempt ${attempt} failed:`, error)

        if (attempt < retryCount) {
          setUploadMessage("Retrying download...")
          await new Promise((resolve) => setTimeout(resolve, 2000))
        }
      }
    }

    const downloadErrorMessage = lastError?.message?.includes("aborted")
      ? "Download timed out. The file might be too large or your connection is slow. Please try downloading the file manually and uploading it."
      : `Failed to download file: ${lastError?.message || "Unknown error"}. Please check the URL or try uploading the file manually.`
    setErrorTitle("Download Error")
    setErrorMessage(downloadErrorMessage)
    await postCliStatus(
      cliLaunchProfile,
      "error",
      "Failed to download GTFS dataset",
      lastError?.message || "Unknown error",
    )
    setLoadingState(false)
    setUploadProgress(0)
    setAbortController(null)
  }

  // Stops the validation only; the import goes on once the validation database is gone.
  const skipValidation = () => {
    skipControllerRef.current?.abort()
    setValidating(false)
    setUploadMessage("Stopping the validation...")
    setValidationAnnouncement("Skipping validation.")
  }

  const handleCancel = async () => {
    logger.log("🛑 Cancelling upload process...")

    isCancelledRef.current = true
    handledErrorRef.current = null
    // Also stops the zip check and the validation; a cancelled import keeps no report.
    checkControllerRef.current?.abort()
    checkControllerRef.current = null
    skipControllerRef.current = null
    clearValidationRunning()
    setValidating(false)
    setValidationStatus(null)
    setReportOpen(false)
    setValidationAnnouncement("Import cancelled.")

    setUploadMessage("Cancelling and resetting database...")

    if (abortController) {
      abortController.abort()
      setAbortController(null)
    }

    await queryClient.cancelQueries()
    logger.log("  ✅ React Query queries cancelled")

    if (duckDB?.resetDb) {
      try {
        logger.log("  🔄 Resetting DuckDB to kill all running queries...")
        await duckDB.resetDb()
        logger.log("  ✅ DuckDB reset complete")
      } catch (error) {
        logger.error("  ❌ Error resetting database:", error)
      }
    }

    queryClient.clear()
    logger.log("  ✅ Query cache cleared")

    resetProceduresFlag()
    resetStationInfoProceduresFlag()
    logger.log("  ✅ Procedure flags reset")

    clearGTFSAvailabilityStorage()

    if (setInitialized) {
      setInitialized(false)
    }
    if (setHasStations) {
      setHasStations(false)
    }
    if (setHasStops) {
      setHasStops(false)
    }
    if (setHasRoutes) {
      setHasRoutes(false)
    }

    setLoadingState(false)
    setImportedFile(null)
    setImportPrompt(null)
    setImportSelection(null)
    importValidationRef.current = null
    setErrorMessage(null)
    setUploadProgress(0)
    setUploadMessage("")

    logger.log("✅ Upload cancelled and database reset - ready for new upload")
  }

  useEffect(() => {
    if (isCancelledRef.current) {
      return
    }

    if (!LoadingState) {
      return
    }

    if (!uploadData || !isFormattingSuccess || !formattingData) {
      return
    }

    logger.log("✅ Upload and formatting completed successfully")

    const checkDataAvailability = async () => {
      if (isCancelledRef.current || !conn) {
        return
      }

      try {
        const availability = await fetchGTFSDataAvailability(conn)

        if (isCancelledRef.current) {
          logger.log("⚠️ Cancelled during data check - aborting")
          return
        }

        logger.log("Data availability:", availability)

        if (isCancelledRef.current) {
          logger.log("⚠️ Cancelled before state update - aborting")
          return
        }

        writeGTFSAvailabilityToStorage(availability)

        if (setHasStations) setHasStations(availability.hasStations)
        if (setHasStops) setHasStops(availability.hasStops)
        if (setHasRoutes) setHasRoutes(availability.hasRoutes)

        if (setInitialized) {
          setInitialized(true)
        }

        if (refreshDataAvailability) {
          await refreshDataAvailability()
        }

        const target = await resolveCliLaunchTarget({
          conn,
          profile: cliLaunchProfile,
          hasStations: availability.hasStations,
        })

        await postCliStatus(cliLaunchProfile, "ready", "Import complete")

        if (availability.hasStations || availability.hasStops || availability.hasRoutes) {
          setUploadMessage("Success! Redirecting...")
          // Keep loading state visible — navigate immediately, clear after
          setImportedFile(null)
          setAbortController(null)
          setImportPrompt(null)
          setImportSelection(null)
          if (!isCancelledRef.current) {
            router.navigate({ to: target.to as any, search: target.search as any })
          }
          setTimeout(() => setLoadingState(false), 500)
        } else {
          setUploadMessage(NO_STOPS_MESSAGE)
          setErrorTitle(NO_STOPS_TITLE)
          setErrorMessage(NO_STOPS_MESSAGE)
          await postCliStatus(
            cliLaunchProfile,
            "error",
            "Import complete, but no stations or stops found",
          )
          setLoadingState(false)
          reportImportFailure(NO_STOPS_TITLE, NO_STOPS_MESSAGE)
        }
      } catch (error) {
        logger.error("Error checking data availability:", error)

        if (isCancelledRef.current) {
          logger.log("⚠️ Error occurred but upload was cancelled - not navigating")
          return
        }

        setUploadMessage("Success! Redirecting to stations...")
        await postCliStatus(cliLaunchProfile, "ready", "Import complete")
        clearImportWorkflow()
        setTimeout(() => {
          if (isCancelledRef.current) {
            logger.log("⚠️ Navigation prevented - upload was cancelled")
            return
          }
          router.navigate({ to: "/stations/map" })
        }, 1000)
      }
    }

    checkDataAvailability()
  }, [
    uploadData,
    isFormattingSuccess,
    formattingData,
    LoadingState,
    router,
    setInitialized,
    setHasStations,
    setHasStops,
    setHasRoutes,
    refreshDataAvailability,
    conn,
  ])

  useEffect(() => {
    if (!isUploadError && !isFormattingError) {
      return
    }

    if (isCancelledRef.current) {
      return
    }

    const error = isUploadError ? uploadError : formattingError
    if (!error || handledErrorRef.current === error) {
      return
    }

    handledErrorRef.current = error

    const failedFile = importedFile
    const title = isUploadError ? "GTFS import failed" : "Table creation failed"
    const logLabel = isUploadError ? "GTFS import error:" : "Table creation error:"
    const memoryReason = isUploadError
      ? "Browser memory ran out during import."
      : "Browser memory ran out while building tables."

    const handleImportError = async () => {
      await postCliStatus(
        cliLaunchProfile,
        "error",
        title,
        error instanceof Error ? error.message : String(error),
      )

      logger.error(logLabel, error)
      const message = error instanceof Error ? error.message : "Unknown error"
      setErrorTitle(title)
      setErrorMessage(message)
      setLoadingState(false)
      setUploadProgress(0)
      setImportedFile(null)
      importValidationRef.current = null
      setAbortController(null)

      resetProceduresFlag()
      resetStationInfoProceduresFlag()
      clearGTFSAvailabilityStorage()

      if (setInitialized) {
        setInitialized(false)
      }
      if (setHasStations) {
        setHasStations(false)
      }
      if (setHasStops) {
        setHasStops(false)
      }
      if (setHasRoutes) {
        setHasRoutes(false)
      }

      if (duckDB?.resetDb) {
        try {
          await duckDB.resetDb()
        } catch (resetError) {
          logger.error("Error resetting database:", resetError)
        }
      }

      // The failure viewer: the report of the validation made before the import, with why the
      // import failed. Nothing is validated again.
      if (isCancelledRef.current) return
      reportImportFailure(title, message)

      if (isLikelyDuckDBMemoryError(error) && failedFile) {
        try {
          setUploadMessage("Preparing reduced import options...")
          const analysis = await prepareGTFSZipForWebImport(failedFile)
          offerFailurePrompt({
            file: failedFile,
            plan: analysis.plan,
            validation: analysis.validation,
            reason: memoryReason,
          })
        } catch (planError) {
          logger.error("Failed to prepare reduced import options:", planError)
          setErrorTitle(title)
          setErrorMessage(
            `${message}\n\nBrowser memory ran out, and GTFS Viz could not prepare reduced options. Use the gtfs-tools CLI (${CLI_INSTALL_COMMAND}) for the full dataset.`,
          )
        }
      }
    }

    void handleImportError()
  }, [
    isUploadError,
    isFormattingError,
    uploadError,
    formattingError,
    cliLaunchProfile,
    importedFile,
    duckDB,
    setInitialized,
    setHasStations,
    setHasStops,
    setHasRoutes,
  ])

  const promptAvailableFiles =
    importPrompt?.plan.files.filter((item) => item.available).map((item) => item.name) || []
  const promptSelection = importPrompt
    ? normalizeGTFSImportSelection(
        importSelection || importPrompt.plan.recommendedSelection,
        promptAvailableFiles,
      )
    : null
  const promptSelectedEstimatedBytes = importPrompt
    ? importPrompt.plan.sourceSizeBytes +
      importPrompt.plan.files.reduce((total, file) => {
        return total + (promptSelection?.[file.name] ? file.estimatedBytes : 0)
      }, 0)
    : 0
  const promptSelectedFileCount = promptSelection
    ? Object.values(promptSelection).filter(Boolean).length
    : 0
  const promptMissingRequired = promptSelection ? !promptSelection["stops.txt"] : false
  const promptSelectionOverLimit = importPrompt
    ? promptSelectedEstimatedBytes > importPrompt.plan.duckdbWasmLimitBytes
    : false
  const promptReducedFeatures =
    importPrompt && promptSelection
      ? importPrompt.plan.files.some((file) => file.available && !promptSelection[file.name])
      : false
  const promptHighMemoryFiles = importPrompt
    ? [...importPrompt.plan.files]
        .filter(
          (file) =>
            file.available &&
            file.estimatedBytes + importPrompt.plan.sourceSizeBytes >
              importPrompt.plan.duckdbWasmLimitBytes,
        )
        .sort((left, right) => right.estimatedBytes - left.estimatedBytes)
        .slice(0, 3)
    : []

  const setPromptSelection = (selection: GTFSImportSelection) => {
    setImportSelection(normalizeGTFSImportSelection(selection, promptAvailableFiles))
  }

  const handlePromptFileChange = (fileName: GTFSImportFileName, checked: boolean) => {
    setImportSelection((current) =>
      updateGTFSImportSelection(
        current || importPrompt?.plan.recommendedSelection || {},
        fileName,
        checked,
        promptAvailableFiles,
      ),
    )
  }

  const showUploadComponents = !LoadingState && !importPrompt
  const errorRecoveryMessage =
    errorTitle === "File Selection Error" || errorTitle === FILE_VALIDATION_ERROR_TITLE
      ? "No import was started. Choose another GTFS ZIP."
      : errorTitle === NO_STOPS_TITLE
        ? "GTFS Viz needs stations, stops or routes to show. Choose another GTFS ZIP."
        : errorTitle === "Download Error"
          ? "The download did not complete. You can upload the ZIP manually."
          : "The browser database was reset so you can try a smaller import."
  const showCliLinkInError =
    errorTitle !== "File Selection Error" &&
    errorTitle !== FILE_VALIDATION_ERROR_TITLE &&
    errorTitle !== NO_STOPS_TITLE

  return (
    <div className="flex flex-col items-center w-full max-w-2xl mx-auto">
      {ErrorMessage && !importPrompt && (
        <div className="w-full bg-yellow-50 dark:bg-yellow-900/20 border-2 border-yellow-400 shadow-md rounded-lg mb-4 overflow-hidden">
          <Accordion type="single" collapsible className="w-full">
            <AccordionItem value="import-error" className="border-none">
              <AccordionTrigger className="px-4 py-3 hover:no-underline">
                <span className="font-semibold text-yellow-800 dark:text-yellow-200">
                  {errorTitle}
                </span>
              </AccordionTrigger>
              <AccordionContent className="px-4 pb-4">
                <div className="space-y-3">
                  <p className="text-yellow-700 dark:text-yellow-300 text-sm whitespace-pre-wrap">
                    {ErrorMessage}
                  </p>
                  <p className="text-xs text-yellow-700 dark:text-yellow-300">
                    {errorRecoveryMessage}
                    {showCliLinkInError && (
                      <>
                        {" "}
                        Use the{" "}
                        <a
                          href={CLI_DOCS_URL}
                          target="_blank"
                          rel="noreferrer"
                          className="font-semibold underline"
                        >
                          gtfs-tools CLI
                        </a>{" "}
                        (<code className="font-mono">{CLI_INSTALL_COMMAND}</code>) for the full
                        dataset.
                      </>
                    )}
                  </p>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={async () => {
                      setErrorMessage(null)
                      await resetBeforeNewUpload()
                    }}
                    className="mt-2"
                  >
                    Try Again
                  </Button>
                </div>
              </AccordionContent>
            </AccordionItem>
          </Accordion>
          {storedValidation && (
            <div className="px-4 pb-3">
              <Button
                ref={viewReportButtonRef}
                size="sm"
                variant="outline"
                onClick={() => setReportOpen(true)}
              >
                View validation report
              </Button>
            </div>
          )}
        </div>
      )}
      {!ErrorMessage &&
        !importPrompt &&
        !LoadingState &&
        storedValidation?.outcome.status === "out-of-memory" &&
        storedValidation.outcome.detail === TAB_STOPPED_DETAIL && (
          // The tab stopped while validating (status.ts). A dataset kept in memory went with it, so
          // the app reopened here; the report says what happened.
          <div
            className="w-full bg-yellow-50 dark:bg-yellow-900/20 border-2 border-yellow-400 shadow-md rounded-lg mb-4 px-4 py-3 space-y-2"
            data-tab-stopped
          >
            <p className="text-sm text-yellow-800 dark:text-yellow-200">
              {storedValidation.outcome.message}
            </p>
            <Button
              ref={viewReportButtonRef}
              size="sm"
              variant="outline"
              onClick={() => setReportOpen(true)}
            >
              View validation report
            </Button>
          </div>
        )}
      {importPrompt && promptSelection && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-background/80 backdrop-blur-sm p-4">
          <div className="w-full max-w-2xl max-h-[90vh] bg-yellow-50 dark:bg-yellow-900/20 border-2 border-yellow-400 shadow-lg rounded-lg text-left flex flex-col">
            <div className="shrink-0 px-4 pt-4 pb-3 space-y-3 border-b border-yellow-300/40">
              <div className="space-y-2">
                <h2 className="font-semibold text-yellow-900 dark:text-yellow-100">
                  Browser import limit
                </h2>
                <p className="text-sm text-yellow-800 dark:text-yellow-200">
                  {importPrompt.reason} Use the recommended file set or choose fewer files. Need
                  everything? Use the{" "}
                  <a
                    href={CLI_DOCS_URL}
                    target="_blank"
                    rel="noreferrer"
                    className="font-semibold underline"
                  >
                    gtfs-tools CLI
                  </a>
                  : <code className="font-mono">{CLI_INSTALL_COMMAND}</code>.
                </p>
                <p className="text-xs text-yellow-700 dark:text-yellow-300">
                  Selected: {promptSelectedFileCount} files.
                </p>
                <p
                  className="text-xs text-yellow-700 dark:text-yellow-300"
                  data-testid="import-prompt-validation-note"
                >
                  Only the files you choose are validated.
                </p>
                {promptMissingRequired && (
                  <p className="text-xs font-medium text-yellow-900 dark:text-yellow-100">
                    GTFS Viz requires stops.txt in the browser importer. Removing it also removes
                    dependent files.
                  </p>
                )}
                {promptHighMemoryFiles.length > 0 && (
                  <p className="text-xs font-medium text-yellow-900 dark:text-yellow-100">
                    Try removing: {promptHighMemoryFiles.map((file) => file.name).join(", ")}.
                  </p>
                )}
                {promptSelectionOverLimit && (
                  <p className="text-xs font-medium text-yellow-900 dark:text-yellow-100">
                    Selection is still too large. Remove routes, trips, stop_times, and shapes
                    before importing.
                  </p>
                )}
                {!promptMissingRequired && promptReducedFeatures && (
                  <p className="text-xs text-yellow-700 dark:text-yellow-300">
                    Reduced imports may disable route, trip, shape, service, or pathway features.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setPromptSelection(importPrompt.plan.recommendedSelection)}
                >
                  Recommended
                </Button>
                <Button
                  size="sm"
                  onClick={() => startImportWithSelection(importPrompt.file, promptSelection)}
                  disabled={promptMissingRequired || promptSelectionOverLimit}
                >
                  Import
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={async () => {
                    answerPrompt(null)
                    setImportPrompt(null)
                    setImportSelection(null)
                    await resetBeforeNewUpload()
                  }}
                >
                  Cancel
                </Button>
              </div>
            </div>
            <div className="overflow-y-auto px-4 py-3">
              <div className="grid gap-1.5">
                {importPrompt.plan.files.map((file) => {
                  const missingDependencies = file.dependencies.filter(
                    (dependency) =>
                      !importPrompt.plan.files.some(
                        (candidate) => candidate.name === dependency && candidate.available,
                      ),
                  )
                  const disabled = !file.available || missingDependencies.length > 0
                  const detail = !file.available
                    ? "Not in feed"
                    : missingDependencies.length > 0
                      ? `Requires ${missingDependencies.join(", ")}`
                      : file.dependencies.length > 0
                        ? `Requires ${file.dependencies.join(", ")}`
                        : "Required for GTFS Viz"
                  const checked = Boolean(promptSelection[file.name])

                  const skipped = !checked && file.available
                  const featureImpact = skipped
                    ? file.name === "shapes.txt"
                      ? "Route map shapes disabled"
                      : file.name === "stop_times.txt"
                        ? "Trip stop sequences disabled"
                        : file.name === "trips.txt"
                          ? "Route service & trips disabled"
                          : file.name === "routes.txt"
                            ? "Routes section disabled"
                            : file.name === "calendar.txt"
                              ? "Service calendar filtering disabled"
                              : file.name === "calendar_dates.txt"
                                ? "Service exceptions disabled"
                                : file.name === "pathways.txt"
                                  ? "Station pathways disabled"
                                  : undefined
                    : undefined

                  return (
                    <label
                      key={file.name}
                      className={`flex items-start gap-2.5 rounded-md border px-2.5 py-1.5 text-sm transition-colors ${
                        !file.available
                          ? "bg-muted/30 opacity-50"
                          : skipped
                            ? "bg-yellow-50/50 dark:bg-yellow-900/10 border-yellow-300/50"
                            : "bg-background/70"
                      }`}
                    >
                      <Checkbox
                        checked={checked}
                        disabled={disabled}
                        onCheckedChange={(checked) =>
                          handlePromptFileChange(file.name, checked === true)
                        }
                        className="mt-1"
                      />
                      <span className="min-w-0 flex-1">
                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                          <span
                            className={`font-medium ${skipped ? "line-through text-muted-foreground" : "text-foreground"}`}
                          >
                            {file.label}
                          </span>
                          <span className="font-mono text-xs text-muted-foreground">
                            {file.name}
                          </span>
                        </span>
                        <span className="block text-xs text-muted-foreground">{detail}</span>
                        {featureImpact && (
                          <span className="block text-xs text-yellow-700 dark:text-yellow-400 mt-0.5">
                            {featureImpact}
                          </span>
                        )}
                      </span>
                    </label>
                  )
                })}
              </div>
            </div>
          </div>
        </div>
      )}
      {showUploadComponents && (
        <>
          {duckDB?.storage === "memory" && (
            <div
              role="alert"
              className="mb-3 flex flex-col items-center gap-2 rounded-md border border-amber-500/50 bg-amber-500/10 px-3 py-2 text-center"
            >
              <p className="text-xs">
                Persistent storage is unavailable, so this session runs in memory and large feeds
                may fail to import. Close any other GTFS Viz tabs, then retry.
              </p>
              <Button
                variant="outline"
                size="sm"
                className="w-[30vh]"
                onClick={() => {
                  void duckDB?.resetDb?.()
                }}
              >
                Retry persistent storage
              </Button>
            </div>
          )}
          <UploadFile handleFileUpload={handleFileUpload} uploadButtonRef={uploadButtonRef} />
          <ExampleDatasets handleExampleFileUpload={handleExampleFileUpload} />
        </>
      )}

      {LoadingState && (
        <>
          <div className="w-full max-w-md space-y-2">
            <Progress className="m-4 w-auto" value={uploadProgress} max={100} />
            <div className="flex items-baseline justify-between gap-3 px-4">
              <p className="text-sm text-muted-foreground truncate" title={uploadMessage}>
                {uploadMessage}
              </p>
              <span className="text-xs tabular-nums text-muted-foreground shrink-0">
                {Math.round(uploadProgress)}%
              </span>
            </div>
          </div>
          <div className="mt-4 flex w-full max-w-xs gap-2">
            {validating && (
              <Button variant="outline" onClick={skipValidation} className="flex-1">
                Skip validation
              </Button>
            )}
            <Button variant="destructive" onClick={handleCancel} className="flex-1">
              Cancel
            </Button>
          </div>
        </>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {validationAnnouncement}
      </p>
      <ValidationReportDialog
        validation={storedValidation}
        open={reportOpen && !LoadingState}
        returnFocusTo={[viewReportButtonRef, uploadButtonRef]}
        onClose={() => setReportOpen(false)}
      />
    </div>
  )
}
