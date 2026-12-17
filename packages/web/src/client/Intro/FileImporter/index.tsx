import { useState, useEffect, useRef, useSyncExternalStore } from "react"
import { useQuery, useQueryClient } from "@tanstack/react-query"
import { useRouter } from "@tanstack/react-router"
import { useDuckDB } from "@/context/duckdb.client"
import { Button } from "@/components/ui/button"
import { Progress } from "@/components/ui/progress"
import { logger } from "@/lib/logger"
import { BiError } from "react-icons/bi"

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
  IMPORT_MODE_LABELS,
  DEFAULT_IMPORT_MODE,
  modePreset,
  runBrowserImport,
  type ImportChoice,
  type ImportMode,
  type ImportPreselection,
} from "@/lib/gtfs-validation/importFlow"
import {
  clearValidationRunning,
  getValidationStatus,
  markValidationRunning,
  setValidationStatus,
  TAB_STOPPED_DETAIL,
  updateValidationStatus,
  useValidationStatus,
  type StoredValidation,
} from "@/lib/gtfs-validation/status"
import { notValidatedFiles } from "@/lib/gtfs-validation/leftOut"
import { validateInBrowser } from "@/lib/gtfs-validation/browser"
import { stopRechecks } from "@/lib/gtfs-validation/recheck"
import { localDate } from "@/lib/gtfs-validation/client"
import { validationStatusText } from "@/client/ValidationReport/ValidationReportView"

import {
  checkZipUrl,
  describeUrlImportFailure,
  downloadZipFromUrl,
  zipFileName,
} from "@/lib/gtfs-ingestion/urlImport"

import ImportBar, { useRefuseFileDropsUnderDialogs } from "./ImportBar"
import ImportPrompt from "./ImportPrompt"
import ValidationReportDialog from "./ValidationReportDialog"

const NO_STOPS_TITLE = "No stations or stops found"
const NO_STOPS_MESSAGE = "Upload complete, but no stations or stops found"

// One progress bar for the whole import: the zip check, then the validation (which runs first, in a
// database of its own), then the import (which starts where the validation ends).
type ProgressBands = { check: [number, number]; validate: [number, number] }
const UPLOAD_BANDS: ProgressBands = { check: [0, 5], validate: [5, 45] }
// The download (an example's, or a pasted URL's) fills the bar up to 18.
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
  // The validation the failed attempt stored: its files are shown, read-only, in the Validation
  // column, and it is not run again.
  stored: StoredValidation | null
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
  // The prompt after an import ran out of memory: the stored validation of the failed attempt.
  stored?: StoredValidation | null
  // The landing page's mode when the prompt opened (Recommended keeps it).
  mode: ImportMode
}

// The Validation column of the prompt after an import ran out of memory: the files the failed
// attempt validated (none when it skipped the validation).
const validatedSelection = (
  plan: GTFSWebImportPlan,
  stored: StoredValidation | null,
): GTFSImportSelection => {
  if (!stored || stored.skipped) return {}
  const notValidated = new Set(notValidatedFiles(stored))
  return Object.fromEntries(
    plan.files.map((item) => [item.name, item.available && !notValidated.has(item.name)]),
  )
}

const selectedFileNames = (selection: GTFSImportSelection) =>
  Object.entries(selection)
    .filter(([, selected]) => selected)
    .map(([fileName]) => fileName)
    .join(", ")

// Tests only: `window.__GTFS_VIZ_TEST_IMPORT_OUT_OF_MEMORY__ = true` makes the next import fail
// as a DuckDB out-of-memory import does (once), so the prompt after an out-of-memory import can be
// tested on a small feed. Compiled out of production builds (import.meta.env.DEV is false there).
const throwTestImportOutOfMemory = () => {
  if (!import.meta.env.DEV) return
  const flags = globalThis as { __GTFS_VIZ_TEST_IMPORT_OUT_OF_MEMORY__?: unknown }
  if (flags.__GTFS_VIZ_TEST_IMPORT_OUT_OF_MEMORY__ !== true) return
  flags.__GTFS_VIZ_TEST_IMPORT_OUT_OF_MEMORY__ = false
  throw new Error("Out of Memory Error: failed to allocate data of size 16.0 KiB (test)")
}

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
  // The prompt's Validation column.
  const [validationSelection, setValidationSelection] = useState<GTFSImportSelection | null>(null)
  // The landing page's mode, for every dataset picked afterwards: component state, so it stays
  // while the page is open and is "Import and validate" again on a reload or a new visit.
  const [importMode, setImportModeState] = useState<ImportMode>(DEFAULT_IMPORT_MODE)
  const importModeRef = useRef(importMode)
  const setImportMode = (mode: ImportMode) => {
    importModeRef.current = mode
    setImportModeState(mode)
  }
  const storedValidation = useValidationStatus()
  const reportOpen = useSyncExternalStore(
    reportDialog.subscribe,
    () => reportDialog.isOpen,
    () => reportDialog.isOpen,
  )
  const setReportOpen = (open: boolean) => reportDialog.setOpen(open)
  const [validationAnnouncement, setValidationAnnouncement] = useState("")
  // Whether the feed is being validated (the progress view then offers Skip validation, unless
  // nothing is imported after it: Validate only).
  const [validating, setValidating] = useState(false)
  const [validatingOnly, setValidatingOnly] = useState(false)
  // Cancel stops the zip check and the validation; Skip validation stops only the validation.
  const checkControllerRef = useRef<AbortController | null>(null)
  const skipControllerRef = useRef<AbortController | null>(null)
  const uploadButtonRef = useRef<HTMLButtonElement | null>(null)
  // The import bar's URL field and why its last link was refused or did not download.
  const [zipUrl, setZipUrl] = useState("")
  const [urlError, setUrlError] = useState<string | null>(null)
  const urlFieldRef = useRef<HTMLTextAreaElement | null>(null)
  const focusUrlFieldRef = useRef(false)
  const viewReportButtonRef = useRef<HTMLButtonElement | null>(null)
  // The memory prompt (the report dialog gives focus back to it when it opened over it).
  const promptRef = useRef<HTMLDivElement>(null)
  // Set while a cancelled prompt resets: the import bar's button (Choose file) gets focus whenever
  // it is back.
  const focusImportButtonRef = useRef(false)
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
    setValidationSelection(null)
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
    stored?: StoredValidation | null,
  ) => {
    setImportedFile(null)
    importValidationRef.current = validation
    setImportPrompt({ file, plan, reason, stored, mode: importModeRef.current })
    // The mode presets the columns (still editable); after an out-of-memory import the Validation
    // column shows what was validated.
    const preset = modePreset(plan, stored !== undefined ? "both" : importModeRef.current)
    setImportSelection(preset.imported)
    setValidationSelection(
      stored !== undefined ? validatedSelection(plan, stored) : preset.validated,
    )
    setErrorMessage(null)
    setLoadingState(false)
    if (!keepProgress) {
      setUploadProgress(0)
      setUploadMessage("")
    }
    setAbortController(null)
  }

  // The answer of the prompt that comes before the validation (checkAndImport): the two columns'
  // files, or null for Cancel. A failed import's prompt has none; Import starts the import itself.
  const promptAnswerRef = useRef<((choice: ImportChoice | null) => void) | null>(null)
  const answerPrompt = (choice: ImportChoice | null) => {
    const answer = promptAnswerRef.current
    promptAnswerRef.current = null
    answer?.(choice)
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
      showImportSelectionPrompt(
        prompt.file,
        prompt.plan,
        prompt.validation,
        prompt.reason,
        false,
        prompt.stored,
      )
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

  const startFromPrompt = (
    file: File,
    selection: GTFSImportSelection,
    validated: GTFSImportSelection,
  ) => {
    const files =
      importPrompt?.plan.files.filter((item) => item.available).map((item) => item.name) || []
    const chosen = normalizeGTFSImportSelection(selection, files)
    // GTFS Viz column empty: normalize keeps stops.txt; nothing ticked means no import.
    const importing = files.some((name) => selection[name])
    const imported = importing ? chosen : {}
    const validatedChosen = Object.fromEntries(
      files.map((name) => [name, Boolean(validated[name])]),
    )
    // The prompt that comes before the validation: the answer starts the validation of the
    // Validation column's files, then the import of the GTFS Viz column's.
    if (promptAnswerRef.current) {
      setImportSelection(importing ? chosen : null)
      setImportPrompt(null)
      setValidationSelection(null)
      setErrorMessage(null)
      setLoadingState(true)
      const validating = files.some((name) => validatedChosen[name])
      setUploadMessage(
        validating ? `Validating ${file.name}: Loading the validator` : `Importing ${file.name}`,
      )
      answerPrompt({ imported, validated: validatedChosen })
      return
    }
    // The prompt after an import ran out of memory: the files to import are chosen again; the
    // validation of the failed attempt is kept (not run again) with the new import's files. The
    // tables were reset after the failure; nothing else of the first attempt is kept.
    const reason = importPrompt?.reason ?? ""
    const preselected: ImportPreselection = {
      imported: chosen,
      stored: importPrompt?.stored ?? null,
    }
    handledErrorRef.current = null
    reportDialog.newImport()
    setImportSelection(null)
    setValidationSelection(null)
    setImportPrompt(null)
    setErrorMessage(null)
    setLoadingState(true)
    setUploadProgress(0)
    setUploadMessage(`Reading ${file.name}...`)
    void checkAndImport(file, UPLOAD_BANDS, reason, preselected).catch((error) => {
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
      throwTestImportOutOfMemory()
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
      setUploadMessage("Import complete. Opening GTFS Viz...")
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
  // `preselected`: the files already chosen (the prompt after an import ran out of memory): no prompt
  // and no validation; the stored report of the failed attempt is kept with the new import's files.
  const checkAndImport = async (
    file: File,
    bands: ProgressBands,
    promptReason: string,
    preselected?: ImportPreselection,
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
        mode: importModeRef.current,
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
        onValidating: ({ validationOnly }) => {
          markValidationRunning(file.name, localDate())
          setValidating(true)
          setValidatingOnly(validationOnly)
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
      if (result.kind === "validated") {
        // Validation only: nothing is imported; the report opens here and the landing page stays.
        setLoadingState(false)
        setUploadProgress(0)
        setUploadMessage("")
        setImportSelection(null)
        setValidationAnnouncement(
          `Validated without importing. ${validationStatusText(result.stored.outcome)}`,
        )
        reportDialog.setOpen(true)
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
    // The same file can be chosen again after a cancel.
    event.target.value = ""
    setUrlError(null)
    if (!isZipSelection(file)) return
    await importZipFile(file)
  }

  // A file dropped anywhere on the landing page: the same checks and import as a chosen one.
  const handleFileDrop = async (file: File | undefined) => {
    setUrlError(null)
    if (!isZipSelection(file)) return
    await importZipFile(file)
  }

  // A link pasted in the import bar: checked (http or https only), downloaded in the browser, then
  // the same check, prompt, validation and import as a chosen file, with the mode chosen. A link that
  // is refused or does not download is explained under the field (urlImport.ts); nothing is imported.
  const handleUrlSubmit = async () => {
    const check = checkZipUrl(zipUrl, window.location.protocol)
    if (!check.ok) {
      setUrlError(check.message)
      urlFieldRef.current?.focus()
      return
    }
    setUrlError(null)
    const name = zipFileName(check.url)
    setLoadingState(true)
    setUploadProgress(0)
    setUploadMessage(`Downloading ${name}...`)
    await postCliStatus(cliLaunchProfile, "importing", "Downloading GTFS dataset")
    await resetBeforeNewUpload()
    if (isCancelledRef.current) return
    const controller = new AbortController()
    setAbortController(controller)
    setUploadMessage(`Downloading ${name}...`)
    setUploadProgress(2)
    let file: File
    try {
      const mb = (n: number) => (n / (1024 * 1024)).toFixed(1)
      file = await downloadZipFromUrl(check.url, {
        signal: controller.signal,
        pageProtocol: window.location.protocol,
        onBytes: (loaded, total) => {
          if (isCancelledRef.current) return
          const frac = total
            ? Math.min(1, loaded / total)
            : 1 - Math.exp(-loaded / (30 * 1024 * 1024))
          setUploadProgress((current) => Math.max(current, 2 + frac * 16))
          setUploadMessage(
            total
              ? `Downloading ${name}... ${mb(loaded)} of ${mb(total)} MB`
              : `Downloading ${name}... ${mb(loaded)} MB`,
          )
        },
      })
    } catch (error) {
      setAbortController(null)
      setLoadingState(false)
      setUploadProgress(0)
      if (error instanceof Error && error.name === "AbortError") {
        logger.log("Download cancelled by user")
        return
      }
      logger.error("URL import failed:", error)
      setUrlError(describeUrlImportFailure(error))
      focusUrlFieldRef.current = true
      await postCliStatus(
        cliLaunchProfile,
        "error",
        "Failed to download GTFS dataset",
        describeUrlImportFailure(error),
      )
      return
    }
    setAbortController(null)
    if (isCancelledRef.current) return
    setUploadMessage("Download complete, reading the zip...")
    setUploadProgress(18)
    try {
      await checkAndImport(file, EXAMPLE_BANDS, "This feed may be too large for browser import.")
    } catch (error) {
      logger.error("Validation error:", error)
      setErrorTitle(FILE_VALIDATION_ERROR_TITLE)
      setErrorMessage(error instanceof Error ? error.message : "Could not read the zip.")
      setLoadingState(false)
      setUploadProgress(0)
    }
  }

  const handleExampleFileUpload = async (url: string, retryCount = 3) => {
    setUrlError(null)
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
      ? "The download timed out."
      : `The download failed: ${lastError?.message || "unknown error"}.`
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

    setUploadMessage("Cancelling...")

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
          setUploadMessage("Opening GTFS Viz...")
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

        setUploadMessage("Opening GTFS Viz...")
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
            stored: getValidationStatus(),
          })
        } catch (planError) {
          logger.error("Failed to prepare reduced import options:", planError)
          setErrorTitle(title)
          setErrorMessage(
            `${message}\n\nBrowser memory ran out, and GTFS Viz could not prepare reduced options.`,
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
  const promptValidation = importPrompt
    ? (validationSelection ?? importPrompt.plan.validation.recommendedSelection)
    : null

  // Recommended: GTFS Viz to the import's recommended set, Validation to every file but those the
  // validation budget cannot take (the prompt after an out-of-memory import keeps its validation).
  const setRecommended = () => {
    if (!importPrompt) return
    setImportSelection(
      normalizeGTFSImportSelection(importPrompt.plan.recommendedSelection, promptAvailableFiles),
    )
    // Recommended keeps the mode: Import only fills the GTFS Viz column only, Validate only the
    // Validation column only (modePreset); the re-prompt's Validation column stays as validated.
    const preset = modePreset(importPrompt.plan, importPrompt.mode)
    if (importPrompt.mode === "validate" && importPrompt.stored === undefined) {
      setImportSelection(preset.imported)
    }
    if (importPrompt.stored === undefined) setValidationSelection(preset.validated)
  }

  const handleValidationFileChange = (fileName: GTFSImportFileName, checked: boolean) => {
    setValidationSelection((current) => ({
      ...(current ?? importPrompt?.plan.validation.recommendedSelection),
      [fileName]: checked,
    }))
  }

  // The GTFS Viz column keeps the importer's dependency rules: unticking stops.txt unticks
  // everything (no import).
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
  // The import bar refuses a zip dragged over an open dialog; without the bar (the memory prompt is
  // up, or an import runs) this does it.
  useRefuseFileDropsUnderDialogs(!showUploadComponents)
  useEffect(() => {
    if (!showUploadComponents) return
    // A URL that did not download: focus on its field, which names the error.
    if (focusUrlFieldRef.current) {
      focusUrlFieldRef.current = false
      urlFieldRef.current?.focus()
    } else if (focusImportButtonRef.current) uploadButtonRef.current?.focus()
  }, [showUploadComponents])
  const errorRecoveryMessage =
    errorTitle === "File Selection Error" || errorTitle === FILE_VALIDATION_ERROR_TITLE
      ? "Nothing was imported. Choose another GTFS zip."
      : errorTitle === NO_STOPS_TITLE
        ? "GTFS Viz needs stations, stops or routes. Choose another GTFS zip."
        : errorTitle === "Download Error"
          ? "The feed did not download. Try again, or download the zip yourself and use Choose file."
          : "The browser database was reset; try a smaller import."
  const showCliLinkInError =
    errorTitle !== "File Selection Error" &&
    errorTitle !== FILE_VALIDATION_ERROR_TITLE &&
    errorTitle !== NO_STOPS_TITLE &&
    errorTitle !== "Download Error"
  // The notice cards (an error, the tab that stopped): compact, one look.
  const noticeCard =
    "w-full rounded-lg border border-yellow-400 bg-yellow-50 px-3 py-2.5 text-left text-yellow-900 dark:bg-yellow-900/20 dark:text-yellow-100"
  // Its buttons: an edge that shows on the yellow card in both themes.
  const noticeButton = "border-yellow-600/60 bg-transparent"

  return (
    <div className="flex w-full flex-col items-center gap-4">
      {ErrorMessage && !importPrompt && (
        <div className={`${noticeCard} space-y-2`} role="alert" data-testid="import-error">
          <p className="text-sm font-semibold">{errorTitle}</p>
          <p className="text-sm">
            {errorRecoveryMessage}
            {showCliLinkInError && (
              <>
                {" "}
                Need the full feed?{" "}
                <a
                  href={CLI_DOCS_URL}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold underline underline-offset-2"
                >
                  Use gtfs-tools
                </a>
                .
              </>
            )}
          </p>
          <details className="text-xs" data-testid="import-error-details">
            <summary className="cursor-pointer select-none rounded font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
              Details
            </summary>
            <p className="mt-1 max-h-40 overflow-y-auto whitespace-pre-wrap break-words">
              {ErrorMessage}
            </p>
          </details>
          <div className="flex flex-wrap gap-2 pt-0.5">
            <Button
              size="sm"
              variant="outline"
              className={noticeButton}
              onClick={async () => {
                setErrorMessage(null)
                await resetBeforeNewUpload()
              }}
            >
              Try again
            </Button>
            {storedValidation && (
              <Button
                ref={viewReportButtonRef}
                size="sm"
                variant="outline"
                className={noticeButton}
                onClick={() => setReportOpen(true)}
              >
                View validation report
              </Button>
            )}
          </div>
        </div>
      )}
      {!ErrorMessage &&
        !importPrompt &&
        !LoadingState &&
        storedValidation?.outcome.status === "out-of-memory" &&
        storedValidation.outcome.detail === TAB_STOPPED_DETAIL && (
          // The tab stopped while validating (status.ts). A dataset kept in memory went with it, so
          // the app reopened here; the report says what happened.
          <div className={`${noticeCard} space-y-2`} data-tab-stopped>
            <p className="text-sm">{storedValidation.outcome.message}</p>
            <Button
              ref={viewReportButtonRef}
              size="sm"
              variant="outline"
              className={noticeButton}
              onClick={() => setReportOpen(true)}
            >
              View validation report
            </Button>
          </div>
        )}
      {importPrompt && promptSelection && promptValidation && (
        <ImportPrompt
          plan={importPrompt.plan}
          reason={importPrompt.reason}
          imported={promptSelection}
          validated={promptValidation}
          validatedLocked={importPrompt.stored !== undefined}
          onImportedChange={handlePromptFileChange}
          onValidatedChange={handleValidationFileChange}
          onRecommended={setRecommended}
          onStart={() => startFromPrompt(importPrompt.file, promptSelection, promptValidation)}
          onCancel={async () => {
            focusImportButtonRef.current = true
            answerPrompt(null)
            setImportPrompt(null)
            setImportSelection(null)
            setValidationSelection(null)
            try {
              await resetBeforeNewUpload()
            } finally {
              uploadButtonRef.current?.focus()
              focusImportButtonRef.current = false
            }
          }}
          dialogRef={promptRef}
        />
      )}
      {showUploadComponents && (
        <ImportBar
          url={zipUrl}
          onUrlChange={(value) => {
            setZipUrl(value)
            setUrlError(null)
          }}
          urlError={urlError}
          urlFieldRef={urlFieldRef}
          onUrlSubmit={() => void handleUrlSubmit()}
          handleFileUpload={handleFileUpload}
          handleFileDrop={handleFileDrop}
          handleExampleFileUpload={handleExampleFileUpload}
          uploadButtonRef={uploadButtonRef}
          mode={importMode}
          onModeChange={setImportMode}
          showMode={!duckDB?.isCliLaunch}
        >
          {duckDB?.storage === "memory" && (
            // In memory (another tab holds the storage, or the origin has none): one line under the
            // bar. Close other GTFS Viz tabs, then Retry storage reopens the database with it.
            <p
              role="alert"
              data-testid="storage-note"
              title="Close other GTFS Viz tabs, then retry."
              className="text-left text-xs leading-5 text-amber-900 dark:text-amber-200"
            >
              <BiError
                aria-hidden="true"
                className="mr-1 inline-block h-3.5 w-3.5 align-[-0.2em]"
              />
              Storage unavailable: large feeds may fail.{" "}
              <button
                type="button"
                onClick={() => {
                  void duckDB?.resetDb?.()
                }}
                className="inline-flex h-6 items-center whitespace-nowrap rounded border border-amber-900/50 px-2 align-middle font-medium ring-offset-background transition-[border-color] hover:border-amber-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1 dark:border-amber-200/50 dark:hover:border-amber-200"
              >
                Retry storage
              </button>
            </p>
          )}
        </ImportBar>
      )}

      {LoadingState && (
        <div
          className="w-full space-y-3 rounded-xl border border-border bg-background p-3 text-left"
          data-testid="import-progress"
        >
          {/* The message is the first <p> beside the bar (the UI suite's sampler reads it). */}
          <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3">
              <p className="truncate text-sm" title={uploadMessage}>
                {uploadMessage}
              </p>
              <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
                {Math.round(uploadProgress)}%
              </span>
            </div>
            <Progress className="h-2" value={uploadProgress} max={100} />
            {!duckDB?.isCliLaunch && (
              <div className="text-xs text-muted-foreground" data-testid="import-mode-progress">
                Mode: {IMPORT_MODE_LABELS[importMode]}
              </div>
            )}
          </div>
          <div className="flex justify-end gap-2">
            {validating && !validatingOnly && (
              <Button size="sm" variant="outline" onClick={skipValidation}>
                Skip validation
              </Button>
            )}
            <Button size="sm" variant="outline" onClick={handleCancel}>
              Cancel
            </Button>
          </div>
        </div>
      )}
      <p className="sr-only" role="status" aria-live="polite">
        {validationAnnouncement}
      </p>
      <ValidationReportDialog
        validation={storedValidation}
        open={reportOpen && !LoadingState}
        returnFocusTo={[viewReportButtonRef, uploadButtonRef, promptRef]}
        onClose={() => setReportOpen(false)}
      />
    </div>
  )
}
