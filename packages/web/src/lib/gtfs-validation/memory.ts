// Whether the browser has enough memory to validate a set of GTFS files, before anything is loaded.
//
// DuckDB-WASM cannot spill to disk: the validation's database holds every validated file's table
// plus the rules' intermediate results in memory, under VALIDATION_MEMORY_LIMIT
// (context/duckdbConfig.tsx). The estimate is a base plus a multiplier per file's uncompressed
// size, fitted to measured runs of the app's validation path (tests/gtfs-validation-wasm.test.mjs
// with GTFS_VALIDATION_MEMORY_TRACE=1) on real feeds and file subsets; the measurements, the fit
// and the line are in the evidence of the change that set these numbers (S/memory-model.md).
// Measured with the CI build of the gtfs extension (gtfs-duckdb 9f3f4e6); re-measure with the
// release build. No imports: the importer's plan (gtfs-ingestion/client.ts) uses it too.

export type ValidationMemoryFile = { name: string; sizeBytes: number }

// Estimated validation memory per byte of each file (uncompressed). stop_times.txt: the typical
// factor of the runs with 100 MB or more of it (DuckDB's peak is loading it; 5.3 to 8.1 per byte by
// feed). The others: at or above every measured run's peak without stop_times.txt.
export const VALIDATION_FILE_MULTIPLIERS: Record<string, number> = {
  "stops.txt": 5,
  "pathways.txt": 5,
  "routes.txt": 5,
  "trips.txt": 5,
  "stop_times.txt": 5.4,
  "shapes.txt": 3.7,
  "calendar.txt": 5,
  "calendar_dates.txt": 5,
}

// shapes.txt with stop_times.txt: the shape-stop matching rule joins them, and it is where every
// measured run with both files ran out of memory. Extra memory per byte of shapes.txt, set between
// the largest run that validated (Budapest) and the smallest that did not (CTA).
export const VALIDATION_SHAPES_WITH_STOP_TIMES_MULTIPLIER = 36.2

// What every validation holds besides the files (the extension, the rules' catalog); below the
// smallest measured peak (BART, 51 MB).
export const VALIDATION_BASE_BYTES = 40 * 1000 * 1000

// The estimate the browser can validate: the validation database's memory limit,
// VALIDATION_MEMORY_LIMIT "3500MB" (context/duckdbConfig.tsx), where the runs that did not validate
// stopped ("Out of Memory Error ... 3.2 GiB/3.2 GiB used"). An upper bound: the browser is not asked
// how much memory it can give the tab (no browser says), so the prompt words it as an estimate.
export const VALIDATION_MEMORY_BUDGET_BYTES = 3500 * 1000 * 1000

// navigator.deviceMemory (Device Memory API; Chromium-based browsers only) is the device's RAM in
// GiB, rounded to a power of two (the headless Chromium of the UI tests reported 16 on a 16 GiB Mac
// mini; browsers may report less). A tab cannot use more than the device has, so a smaller value
// lowers the budget to it; it never raises it. No share of it is taken off for the system and
// other tabs: none was measured.
const GIB = 1024 * 1024 * 1024

const browserDeviceMemoryGiB = (): unknown =>
  (globalThis as { navigator?: { deviceMemory?: unknown } }).navigator?.deviceMemory

// Recommended Validation column: every file, then files dropped in this FIXED order until the
// estimate fits (not a search for the largest set that fits). stop_times.txt first: it is the
// largest by far in every measured feed, and with shapes.txt it is where every measured
// out-of-memory run ran out.
export const VALIDATION_REMOVAL_ORDER = [
  "stop_times.txt",
  "shapes.txt",
  "trips.txt",
  "stops.txt",
  "calendar_dates.txt",
  "pathways.txt",
  "calendar.txt",
  "routes.txt",
]

// Tests only: a page can LOWER the budget (never raise it) with
// `window.__GTFS_VIZ_TEST_VALIDATION_BUDGET_BYTES__ = <bytes>` before the app starts, so a small
// feed reaches the prompt's "not enough memory to validate" check. Compiled out of production
// builds (import.meta.env.DEV is false there).
const testValidationBudgetBytes = (): number | null => {
  if (!import.meta.env.DEV) return null
  const value = (globalThis as { __GTFS_VIZ_TEST_VALIDATION_BUDGET_BYTES__?: unknown })
    .__GTFS_VIZ_TEST_VALIDATION_BUDGET_BYTES__
  return typeof value === "number" && Number.isFinite(value) && value > 0 ? value : null
}

export const getValidationMemoryBudgetBytes = (
  deviceMemoryGiB: unknown = browserDeviceMemoryGiB(),
): number => {
  const device =
    typeof deviceMemoryGiB === "number" && Number.isFinite(deviceMemoryGiB) && deviceMemoryGiB > 0
      ? deviceMemoryGiB * GIB
      : VALIDATION_MEMORY_BUDGET_BYTES
  return Math.min(
    VALIDATION_MEMORY_BUDGET_BYTES,
    device,
    testValidationBudgetBytes() ?? VALIDATION_MEMORY_BUDGET_BYTES,
  )
}

export const estimateValidationBytes = (files: readonly ValidationMemoryFile[]): number => {
  if (files.length === 0) return 0
  const size = (name: string) => files.find((file) => file.name === name)?.sizeBytes ?? 0
  const matching =
    size("stop_times.txt") > 0
      ? size("shapes.txt") * VALIDATION_SHAPES_WITH_STOP_TIMES_MULTIPLIER
      : 0
  return (
    VALIDATION_BASE_BYTES +
    matching +
    files.reduce(
      (total, file) => total + file.sizeBytes * (VALIDATION_FILE_MULTIPLIERS[file.name] ?? 0),
      0,
    )
  )
}

export type ValidationMemoryCheck = {
  estimatedBytes: number
  budgetBytes: number
  fits: boolean
}

export const checkValidationMemory = (
  files: readonly ValidationMemoryFile[],
  budgetBytes: number = getValidationMemoryBudgetBytes(),
): ValidationMemoryCheck => {
  const estimatedBytes = estimateValidationBytes(files)
  return { estimatedBytes, budgetBytes, fits: estimatedBytes <= budgetBytes }
}

// The files to validate by default: every file, minus files in VALIDATION_REMOVAL_ORDER, one at a
// time in that order, until the rest fits.
export const recommendedValidationFiles = (
  files: readonly ValidationMemoryFile[],
  budgetBytes: number = getValidationMemoryBudgetBytes(),
): string[] => {
  let kept = [...files]
  for (const name of VALIDATION_REMOVAL_ORDER) {
    if (checkValidationMemory(kept, budgetBytes).fits) break
    kept = kept.filter((file) => file.name !== name)
  }
  return kept.map((file) => file.name)
}
