// The "Browser memory limit" prompt's two columns (GTFS Viz: imported, Validation: validated), each
// with its own memory check; validation-only and import-only runs; the stored validation keeps the
// validated and the imported files apart; a recheck validates the files both validated and imported.
// Real modules (importFlow, leftOut, memory, recheck's merge helper, createGTFSWebImportPlan),
// bundled with esbuild as validation-selection-plan.test.mjs does.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"
import { NEVER_EMITTED } from "../../../scripts/notice-files.mjs"

const src = fileURLToPath(new URL("../src", import.meta.url))

const result = await build({
  stdin: {
    contents: `
      export * from "./importFlow"
      export * from "./leftOut"
      export * from "./memory"
      export * from "./noticeFiles"
      export { keepingValidatedNotImported } from "./recheck"
      export { replaceAllNotices } from "./recheckMerge"
      export { NOTICE_SUBJECTS } from "./entities"
      export { isStoredValidation, statusBadge, OUTDATED_LABEL } from "./status"
      export { createGTFSWebImportPlan, normalizeGTFSImportSelection } from "@/lib/gtfs-ingestion/client"
    `,
    resolveDir: `${src}/lib/gtfs-validation`,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  alias: { "@": src },
  external: ["@duckdb/duckdb-wasm", "jszip", "react"],
  define: { "import.meta.env": JSON.stringify({ DEV: false }) },
  logLevel: "silent",
})
const stub = (text) => `data:text/javascript;base64,${Buffer.from(text).toString("base64")}`
const code = Buffer.from(result.outputFiles[0].contents)
  .toString("utf8")
  .replace(
    /from ?"@duckdb\/duckdb-wasm"/g,
    `from "${stub("export const DuckDBDataProtocol={BROWSER_FILEREADER:2};export default {}")}"`,
  )
  .replace(/from ?"jszip"/g, `from "${stub("export default class JSZip{}")}"`)
  .replace(
    /from ?"react"/g,
    `from "${stub("export const useSyncExternalStore=(s,g)=>g();export default {}")}"`,
  )
const m = await import(stub(code))

const MB = 1e6
const FILES = [
  "stops.txt",
  "pathways.txt",
  "routes.txt",
  "trips.txt",
  "stop_times.txt",
  "shapes.txt",
  "calendar.txt",
  "calendar_dates.txt",
]
const zipCheckOf = (sizes) => ({
  valid: true,
  errors: [],
  warnings: [],
  files: Object.entries(sizes).map(([name, size]) => ({
    name,
    sizeBytes: size,
    uncompressedSizeBytes: size,
  })),
  zipSource: { entries: [] },
})
const only = (names) => Object.fromEntries(FILES.map((name) => [name, names.includes(name)]))
const tickedOf = (selection) => FILES.filter((name) => selection[name])

// ---------------------------------------------------------------- the measured model

// S/memory-model.md's measured sets: the check says "enough" for every set that validated and "not
// enough" for every set that ran out of memory.
const MODEL = JSON.parse(
  await readFile(new URL("./fixtures/validation-memory-sets.json", import.meta.url), "utf8"),
)

test("the validation check's verdict on every measured set", () => {
  assert.ok(MODEL.sets.length >= 10, "the measured sets")
  for (const set of MODEL.sets) {
    const files = Object.entries(set.sizes).map(([name, sizeBytes]) => ({ name, sizeBytes }))
    const check = m.checkValidationMemory(files, m.VALIDATION_MEMORY_BUDGET_BYTES)
    assert.equal(
      check.fits,
      set.passed,
      `${set.name}: estimate ${Math.round(check.estimatedBytes / MB)} MB, budget ${Math.round(check.budgetBytes / MB)} MB, measured ${set.passed ? "validated" : "out of memory"}`,
    )
  }
})

test("the validation estimate: base plus a multiplier per file, nothing for no files", () => {
  assert.equal(m.estimateValidationBytes([]), 0)
  const one = m.estimateValidationBytes([{ name: "stops.txt", sizeBytes: 10 * MB }])
  assert.equal(one, m.VALIDATION_BASE_BYTES + 10 * MB * m.VALIDATION_FILE_MULTIPLIERS["stops.txt"])
  for (const name of FILES) assert.ok(m.VALIDATION_FILE_MULTIPLIERS[name] > 0, name)
  assert.ok(m.VALIDATION_MEMORY_BUDGET_BYTES > 0)
  // The budget is a production limit: no test hook in a production build.
  assert.equal(m.getValidationMemoryBudgetBytes(), m.VALIDATION_MEMORY_BUDGET_BYTES)
})

test("the device's memory can lower the validation budget, never raise it", () => {
  const GiB = 1024 ** 3
  assert.equal(m.getValidationMemoryBudgetBytes(2), 2 * GiB, "2 GiB device")
  assert.equal(m.getValidationMemoryBudgetBytes(0.5), 0.5 * GiB)
  assert.equal(m.getValidationMemoryBudgetBytes(4), m.VALIDATION_MEMORY_BUDGET_BYTES)
  assert.equal(m.getValidationMemoryBudgetBytes(8), m.VALIDATION_MEMORY_BUDGET_BYTES)
  for (const value of [undefined, null, 0, -1, Number.NaN, "2"]) {
    assert.equal(m.getValidationMemoryBudgetBytes(value), m.VALIDATION_MEMORY_BUDGET_BYTES)
  }
  // Read from navigator.deviceMemory when there is one.
  const had = Object.getOwnPropertyDescriptor(globalThis.navigator, "deviceMemory")
  Object.defineProperty(globalThis.navigator, "deviceMemory", { value: 1, configurable: true })
  try {
    assert.equal(m.getValidationMemoryBudgetBytes(), GiB)
    const plan = m.createGTFSWebImportPlan(zipCheckOf(SMALL), 0)
    assert.equal(plan.validation.budgetBytes, GiB)
  } finally {
    if (had) Object.defineProperty(globalThis.navigator, "deviceMemory", had)
    else delete globalThis.navigator.deviceMemory
  }
  assert.equal(m.getValidationMemoryBudgetBytes(), m.VALIDATION_MEMORY_BUDGET_BYTES)
})

test("the recommended Validation column drops files in a fixed order until the rest fits", () => {
  assert.equal(m.VALIDATION_REMOVAL_ORDER[0], "stop_times.txt")
  const sizes = MODEL.feeds.paris
  const files = Object.entries(sizes).map(([name, sizeBytes]) => ({ name, sizeBytes }))
  const kept = m.recommendedValidationFiles(files, m.VALIDATION_MEMORY_BUDGET_BYTES)
  assert.deepEqual(
    kept,
    FILES.filter((name) => name !== "stop_times.txt" && sizes[name] !== undefined),
  )
  // The order is fixed, not by size: shapes.txt goes before a larger trips.txt.
  const order = [
    { name: "stops.txt", sizeBytes: MB },
    { name: "trips.txt", sizeBytes: 100 * MB },
    { name: "shapes.txt", sizeBytes: 10 * MB },
  ]
  const all = m.estimateValidationBytes(order)
  const withoutShapes = m.estimateValidationBytes(order.filter((f) => f.name !== "shapes.txt"))
  assert.ok(withoutShapes < all)
  assert.deepEqual(m.recommendedValidationFiles(order, withoutShapes), ["stops.txt", "trips.txt"])
  assert.deepEqual(m.recommendedValidationFiles(order, withoutShapes - 1), ["stops.txt"])
  // A small feed keeps every file.
  const small = [{ name: "stops.txt", sizeBytes: MB }]
  assert.deepEqual(m.recommendedValidationFiles(small, m.VALIDATION_MEMORY_BUDGET_BYTES), [
    "stops.txt",
  ])
})

// ---------------------------------------------------------------- the plan's two columns

const PARIS = MODEL.feeds.paris
const SMALL = { "stops.txt": MB, "routes.txt": MB, "trips.txt": MB, "stop_times.txt": 2 * MB }

test("the plan gives both columns' estimates and recommended sets", () => {
  const plan = m.createGTFSWebImportPlan(zipCheckOf(PARIS), 0)
  // GTFS Viz: today's import rule (4 GiB, FILE_IMPORT_MULTIPLIERS, REMOVAL_ORDER).
  assert.equal(plan.shouldLimit, true)
  assert.equal(plan.recommendedSelection["stop_times.txt"], false)
  assert.equal(plan.recommendedSelection["stops.txt"], true)
  // Validation: every file does not fit; recommended is every file but stop_times.txt.
  assert.equal(plan.validation.shouldLimit, true)
  assert.ok(plan.validation.estimatedBytes > plan.validation.budgetBytes)
  assert.deepEqual(
    tickedOf(plan.validation.recommendedSelection),
    FILES.filter((name) => name !== "stop_times.txt"),
  )
  assert.ok(plan.validation.recommendedEstimatedBytes <= plan.validation.budgetBytes)

  const small = m.createGTFSWebImportPlan(zipCheckOf(SMALL), 0)
  assert.equal(small.shouldLimit, false)
  assert.equal(small.validation.shouldLimit, false)
  assert.deepEqual(tickedOf(small.validation.recommendedSelection), Object.keys(SMALL))
})

// ---------------------------------------------------------------- the start button and checks

test("the start button names what happens and is disabled when it cannot start", () => {
  const plan = m.createGTFSWebImportPlan(zipCheckOf(PARIS), 0)
  const recommended = plan.recommendedSelection
  const validated = plan.validation.recommendedSelection
  const none = only([])

  const both = m.promptState(plan, recommended, validated)
  assert.equal(both.label, "Import + validate")
  assert.equal(both.disabled, false)
  // The compact chips: the ticked files' estimate / the column's limit, then fits or too large.
  assert.match(both.importCheck, /^\d+(\.\d+)? (MB|GB) \/ \d+(\.\d+)? (MB|GB) · fits$/)
  assert.equal(
    both.importCheck,
    `${m.formatMemory(both.importEstimatedBytes)} / ${m.formatMemory(both.importLimitBytes)} · fits`,
  )
  assert.equal(
    both.validationCheck,
    `${m.formatMemory(both.validationEstimatedBytes)} / ${m.formatMemory(both.validationBudgetBytes)} · fits`,
  )
  assert.equal(both.blocked, null)

  const importOnly = m.promptState(plan, recommended, none)
  assert.equal(importOnly.label, "Import")
  assert.equal(importOnly.disabled, false)
  assert.equal(importOnly.validationCheck, "Nothing validated")

  const validateOnly = m.promptState(plan, none, validated)
  assert.equal(validateOnly.label, "Validate")
  assert.equal(validateOnly.disabled, false)
  assert.equal(validateOnly.importCheck, "Nothing imported")

  // Both columns empty.
  const nothing = m.promptState(plan, none, none)
  assert.equal(nothing.disabled, true)
  assert.equal(nothing.action, null)
  assert.equal(nothing.blocked, "Tick files to import or to validate.")

  // GTFS Viz files without stops.txt.
  const noStops = m.promptState(plan, only(["routes.txt"]), validated)
  assert.equal(noStops.disabled, true)
  assert.match(noStops.blocked, /stops\.txt/)

  // A column with files over its limit.
  const everyFile = only(FILES)
  const tooMuchValidation = m.promptState(plan, recommended, everyFile)
  assert.equal(tooMuchValidation.validationFits, false)
  assert.equal(tooMuchValidation.disabled, true)
  const tooMuch = m.checkValidationMemory(
    plan.files.map((item) => ({ name: item.name, sizeBytes: item.sizeBytes })),
    plan.validation.budgetBytes,
  )
  assert.equal(
    tooMuchValidation.validationCheck,
    `${m.formatMemory(tooMuch.estimatedBytes)} / ${m.formatMemory(tooMuch.budgetBytes)} · too large`,
  )
  // The way out is in the blocked line under the buttons.
  assert.equal(
    tooMuchValidation.blocked,
    "Too large to validate in the browser: untick stop_times.txt or use gtfs-tools validate.",
  )
  const tooMuchImport = m.promptState(plan, everyFile, validated)
  assert.equal(tooMuchImport.importFits, false)
  assert.equal(tooMuchImport.disabled, true)
  assert.match(tooMuchImport.importCheck, / · too large$/)
  assert.equal(
    tooMuchImport.blocked,
    "Too large to import in the browser: untick stop_times.txt or use gtfs-tools.",
  )

  // The prompt after an out-of-memory import: the validation is not run again.
  const locked = m.promptState(plan, recommended, validated, true)
  assert.equal(locked.label, "Import")
  assert.equal(locked.disabled, false)
  assert.equal(locked.validationCheck, "Already validated")
  assert.equal(m.promptState(plan, none, validated, true).disabled, true)
  assert.equal(m.promptState(plan, none, validated, true).blocked, "Tick the files to import.")
})

test("the column checks use the column's own numbers", () => {
  const plan = m.createGTFSWebImportPlan(zipCheckOf(PARIS), 0)
  const validated = only(["stops.txt", "shapes.txt"])
  const state = m.promptState(plan, plan.recommendedSelection, validated)
  const expected = m.checkValidationMemory(
    [
      { name: "stops.txt", sizeBytes: PARIS["stops.txt"] },
      { name: "shapes.txt", sizeBytes: PARIS["shapes.txt"] },
    ],
    plan.validation.budgetBytes,
  )
  assert.equal(state.validationEstimatedBytes, expected.estimatedBytes)
  assert.equal(
    state.validationCheck,
    `${m.formatMemory(expected.estimatedBytes)} / ${m.formatMemory(plan.validation.budgetBytes)} · fits`,
  )
  assert.equal(state.importLimitBytes, plan.duckdbWasmLimitBytes)
})

// ---------------------------------------------------------------- runs

const runImport = async (sizes, choice, extra = {}) => {
  const seen = { prompted: false, validatedWithout: undefined, validations: 0 }
  const stored = []
  const result = await m.runBrowserImport({
    file: { name: "feed.zip", size: 0 },
    zipCheck: zipCheckOf(sizes),
    createPlan: m.createGTFSWebImportPlan,
    choose: async (plan) => {
      seen.prompted = true
      return choice ? choice(plan) : null
    },
    validate: async ({ leftOut }) => {
      seen.validations++
      seen.validatedWithout = [...leftOut]
      return {
        label: "feed.zip",
        date: "2026-12-09",
        status: "complete",
        mode: "rows",
        summary: [],
        counts: { errors: 0, warnings: 0, infos: 0 },
        notices: [],
      }
    },
    store: (value) => stored.push(value),
    now: () => "2026-12-09",
    ...extra,
  })
  return { result, seen, stored }
}

test("both columns fit: no prompt, every file validated, then imported", async () => {
  const runs = []
  const { result, seen, stored } = await runImport(SMALL, undefined, {
    onValidating: (run) => runs.push(run),
  })
  assert.deepEqual(runs, [{ validationOnly: false }], "Skip validation goes on with the import")
  assert.equal(seen.prompted, false)
  assert.deepEqual(seen.validatedWithout, [])
  assert.equal(result.kind, "import")
  assert.deepEqual(result.leftOut, [])
  assert.deepEqual(result.notValidated, [])
  assert.equal(stored[0].leftOut, undefined)
  assert.equal(stored[0].notValidated, undefined)
})

test("the validation can cover files the import leaves out, and the reverse; stored apart", async () => {
  const { result, seen, stored } = await runImport(PARIS, (plan) => ({
    imported: plan.recommendedSelection,
    validated: only(FILES.filter((name) => !["stop_times.txt", "pathways.txt"].includes(name))),
  }))
  assert.equal(seen.prompted, true)
  assert.deepEqual(seen.validatedWithout, ["pathways.txt", "stop_times.txt"])
  assert.equal(result.kind, "import")
  assert.deepEqual(result.leftOut, ["stop_times.txt"])
  assert.deepEqual(result.notValidated, ["pathways.txt", "stop_times.txt"])
  assert.equal(stored.length, 1)
  assert.deepEqual(stored[0].leftOut, ["stop_times.txt"])
  assert.deepEqual(stored[0].notValidated, ["pathways.txt", "stop_times.txt"])
  assert.equal(stored[0].validationOnly, undefined)
  assert.equal(m.isStoredValidation(stored[0]), true)
})

test("validation only: the report is stored, nothing is imported", async () => {
  const runs = []
  const { result, seen, stored } = await runImport(
    PARIS,
    (plan) => ({ imported: only([]), validated: plan.validation.recommendedSelection }),
    { onValidating: (run) => runs.push(run) },
  )
  // The progress view offers no Skip validation: there is no import to go on with.
  assert.deepEqual(runs, [{ validationOnly: true }])
  assert.equal(result.kind, "validated")
  assert.equal(seen.validations, 1)
  assert.deepEqual(seen.validatedWithout, ["stop_times.txt"])
  assert.equal(stored.length, 1)
  assert.equal(stored[0].validationOnly, true)
  assert.deepEqual(stored[0].notValidated, ["stop_times.txt"])
  assert.equal(stored[0].leftOut, undefined, "nothing was imported, so no import file set")
})

test("import only: no validation runs, stored as skipped", async () => {
  const { result, seen, stored } = await runImport(PARIS, (plan) => ({
    imported: plan.recommendedSelection,
    validated: only([]),
  }))
  assert.equal(seen.validations, 0)
  assert.equal(result.kind, "import")
  assert.equal(stored.length, 1)
  assert.equal(stored[0].skipped, true)
  assert.equal(stored[0].outcome.status, "cancelled")
  assert.deepEqual(stored[0].leftOut, ["stop_times.txt"])
})

test("both columns empty, or Cancel: nothing stored, nothing imported", async () => {
  const empty = await runImport(PARIS, () => ({ imported: only([]), validated: only([]) }))
  assert.equal(empty.result.kind, "cancelled")
  assert.equal(empty.stored.length, 0)
  const cancelled = await runImport(PARIS, null)
  assert.equal(cancelled.result.kind, "cancelled")
  assert.equal(cancelled.stored.length, 0)
})

test("after an out-of-memory import: no validation again, the stored one keeps its files", async () => {
  const before = {
    version: 1,
    label: "feed.zip",
    outcome: {
      label: "feed.zip",
      date: "2026-12-09",
      status: "complete",
      mode: "rows",
      summary: [],
      counts: { errors: 0, warnings: 0, infos: 0 },
      notices: [],
    },
    leftOut: ["stop_times.txt"],
    notValidated: ["stop_times.txt"],
    importError: { title: "Import failed", message: "Out of Memory" },
  }
  const { result, seen, stored } = await runImport(PARIS, null, {
    preselected: { imported: only(["stops.txt", "routes.txt"]), stored: before },
  })
  assert.equal(seen.prompted, false)
  assert.equal(seen.validations, 0)
  assert.equal(result.kind, "import")
  assert.deepEqual(
    result.leftOut,
    FILES.filter((name) => !["stops.txt", "routes.txt"].includes(name)),
  )
  assert.equal(stored.length, 1)
  assert.deepEqual(stored[0].notValidated, ["stop_times.txt"])
  assert.deepEqual(stored[0].leftOut, result.leftOut)
  assert.equal(stored[0].importError, undefined)
})

test("the gtfs-tools dashboard (no validator): no prompt, every file imported", async () => {
  const { result, seen } = await runImport(PARIS, () => assert.fail("no prompt"), {
    validate: undefined,
  })
  assert.equal(seen.prompted, false)
  assert.equal(result.kind, "import")
  assert.equal(result.limited, false)
  assert.deepEqual(tickedOf(result.selection), FILES)
})

// ---------------------------------------------------------------- the landing page's mode

test("the mode: labels and default; not persisted (Import + validate on every visit)", () => {
  assert.deepEqual(
    m.IMPORT_MODES.map((mode) => m.IMPORT_MODE_LABELS[mode]),
    ["Import + validate", "Import", "Validate"],
  )
  assert.equal(m.DEFAULT_IMPORT_MODE, "both")
  // The choice is the landing page's state only: nothing reads or writes it in storage.
  assert.equal(m.readImportMode, undefined)
  assert.equal(m.writeImportMode, undefined)
})

test("the start button's labels match the mode toggle", () => {
  assert.deepEqual(
    ["import-and-validate", "import-only", "validate-only"].map(
      (action) => m.PROMPT_ACTION_LABELS[action],
    ),
    m.IMPORT_MODES.map((mode) => m.IMPORT_MODE_LABELS[mode]),
  )
})

test("the prompt after an out-of-memory Import only run: nothing marked validated, Import", () => {
  const paris = m.createGTFSWebImportPlan(zipCheckOf(PARIS), 0)
  const none = only([])
  const state = m.promptState(paris, paris.recommendedSelection, none, true)
  assert.equal(state.validationCheck, "Not validated")
  assert.equal(state.label, "Import")
  assert.equal(state.disabled, false)
})

test("the mode decides whether the prompt shows and presets its columns", () => {
  const paris = m.createGTFSWebImportPlan(zipCheckOf(PARIS), 0)
  // Paris: neither every-file import nor every-file validation fits.
  for (const mode of m.IMPORT_MODES) assert.equal(m.modeNeedsPrompt(paris, mode), true, mode)
  // A plan whose import does not fit but whose validation does, and the reverse.
  const importTight = {
    ...paris,
    shouldLimit: true,
    validation: { ...paris.validation, shouldLimit: false },
  }
  assert.equal(m.modeNeedsPrompt(importTight, "both"), true)
  assert.equal(m.modeNeedsPrompt(importTight, "import"), true)
  assert.equal(m.modeNeedsPrompt(importTight, "validate"), false)
  const validationTight = {
    ...paris,
    shouldLimit: false,
    validation: { ...paris.validation, shouldLimit: true },
  }
  assert.equal(m.modeNeedsPrompt(validationTight, "both"), true)
  assert.equal(m.modeNeedsPrompt(validationTight, "import"), false)
  assert.equal(m.modeNeedsPrompt(validationTight, "validate"), true)

  const both = m.modePreset(paris, "both")
  assert.deepEqual(both.imported, paris.recommendedSelection)
  assert.deepEqual(both.validated, paris.validation.recommendedSelection)
  const importOnly = m.modePreset(paris, "import")
  assert.deepEqual(importOnly.imported, paris.recommendedSelection)
  assert.deepEqual(tickedOf(importOnly.validated), [])
  assert.equal(m.promptState(paris, importOnly.imported, importOnly.validated).label, "Import")
  const validateOnly = m.modePreset(paris, "validate")
  assert.deepEqual(tickedOf(validateOnly.imported), [])
  assert.deepEqual(validateOnly.validated, paris.validation.recommendedSelection)
  assert.equal(
    m.promptState(paris, validateOnly.imported, validateOnly.validated).label,
    "Validate",
  )
})

test("Import only without a prompt: every file imported, nothing validated, stored skipped", async () => {
  const { result, seen, stored } = await runImport(SMALL, () => assert.fail("no prompt"), {
    mode: "import",
  })
  assert.equal(seen.prompted, false)
  assert.equal(seen.validations, 0)
  assert.equal(result.kind, "import")
  assert.deepEqual(tickedOf(result.selection), Object.keys(SMALL))
  assert.equal(stored.length, 1)
  assert.equal(stored[0].skipped, true)
})

test("Validate only without a prompt: every file validated, nothing imported", async () => {
  const { result, seen, stored } = await runImport(SMALL, () => assert.fail("no prompt"), {
    mode: "validate",
  })
  assert.equal(seen.prompted, false)
  assert.equal(seen.validations, 1)
  assert.deepEqual(seen.validatedWithout, [])
  assert.equal(result.kind, "validated")
  assert.equal(stored[0].validationOnly, true)
})

test("a mode whose work does not fit gets the prompt, with the mode's preset", async () => {
  let preset = null
  const { result } = await runImport(
    PARIS,
    (plan) => {
      preset = m.modePreset(plan, "validate")
      return preset
    },
    { mode: "validate" },
  )
  assert.ok(preset, "prompted")
  assert.equal(result.kind, "validated")
})

// ---------------------------------------------------------------- stored file sets and rechecks

test("not validated: notValidated, or leftOut in reports made before the two columns", () => {
  assert.deepEqual(m.notValidatedFiles({ leftOut: ["shapes.txt"] }), ["shapes.txt"])
  assert.deepEqual(m.notValidatedFiles({ leftOut: ["shapes.txt"], notValidated: [] }), [])
  assert.deepEqual(m.notValidatedFiles({ notValidated: ["stop_times.txt", "pathways.txt"] }), [
    "pathways.txt",
    "stop_times.txt",
  ])
  assert.equal(
    m.leftOutNote(["stop_times.txt"]),
    "Not validated (left out of the validation): stop_times.txt",
  )
  assert.equal(m.leftOutNote([]), null)
})

test("a recheck validates the files both validated and imported", () => {
  const stored = { leftOut: ["shapes.txt"], notValidated: ["stop_times.txt"] }
  assert.deepEqual(m.recheckLeftOut(stored), ["stop_times.txt", "shapes.txt"])
  assert.deepEqual(m.validatedNotImported(stored), ["shapes.txt"])
  assert.deepEqual(m.recheckLeftOut({}), [])
  // Before the two columns, leftOut meant both.
  assert.deepEqual(m.recheckLeftOut({ leftOut: ["shapes.txt"] }), ["shapes.txt"])
  assert.deepEqual(m.validatedNotImported({ leftOut: ["shapes.txt"] }), [])
})

test("notices about files validated but not imported are kept as stored, not rechecked", () => {
  const notice = (code, filename, entity) => ({
    code,
    severity: "WARNING",
    filename,
    csvRowNumber: 2,
    notice: JSON.stringify({ filename, csvRowNumber: 2, shapeId: entity }),
  })
  const shapeNotice = notice("unused_shape", "shapes.txt", "s1")
  const stopNotice = notice("stops_too_close", "stops.txt", null)
  const start = {
    version: 1,
    label: "feed.zip",
    leftOut: ["shapes.txt"],
    notValidated: [],
    outcome: {
      label: "feed.zip",
      date: "2026-12-09",
      status: "complete",
      mode: "rows",
      summary: [],
      counts: { errors: 0, warnings: 2, infos: 0 },
      notices: [shapeNotice, stopNotice],
    },
  }
  let seen = null
  const next = m.keepingValidatedNotImported(start, (stored) => {
    seen = stored.outcome.notices
    // The recheck's merge replaces every notice it is given (none left here).
    return { ...stored, outcome: { ...stored.outcome, notices: [] } }
  })
  assert.deepEqual(seen, [stopNotice], "the merge never sees the shapes.txt notice")
  assert.deepEqual(next.outcome.notices, [shapeNotice])
  assert.equal(next.outcome.counts.warnings, 1)
  assert.deepEqual(
    next.outcome.summary.map((row) => [row.code, row.totalNotices]),
    [["unused_shape", 1]],
  )
})

// ---- review round 1, M1: notices that need a file validated but not imported

const ruleNotice = (code, fields, filename = null) => ({
  code,
  severity: "WARNING",
  filename,
  csvRowNumber: fields.csvRowNumber ?? null,
  notice: JSON.stringify(fields),
})
const storedWith = (notices, leftOut) => ({
  version: 1,
  label: "feed.zip",
  leftOut,
  notValidated: [],
  outcome: {
    label: "feed.zip",
    date: "2026-12-09",
    status: "complete",
    mode: "rows",
    summary: [],
    counts: { errors: 0, warnings: notices.length, infos: 0 },
    notices,
  },
})

test("the files each rule's notices need come from the extension's rules (spot checks)", () => {
  // The reviewer's subset probe (review/probe/subset-probe.md): these go when the file is absent.
  for (const [code, file] of [
    ["stop_without_stop_time", "stop_times.txt"],
    ["trip_headsign_matches_intermediate_stop", "stop_times.txt"],
    ["pathway_unreachable_location", "pathways.txt"],
    ["fast_travel_between_consecutive_stops", "stops.txt"],
    ["fast_travel_between_far_stops", "stop_times.txt"],
    ["unused_shape", "trips.txt"],
  ]) {
    assert.ok(m.RULE_NOTICE_FILES[code]?.includes(file), `${code} needs ${file}`)
  }
  for (const files of Object.values(m.RULE_NOTICE_FILES)) {
    for (const file of files) assert.ok(FILES.includes(file), file)
  }
  // Codes about the files their notice names.
  assert.deepEqual(
    m.noticeFiles(
      ruleNotice("foreign_key_violation", {
        childFilename: "trips.txt",
        parentFilename: "calendar.txt or calendar_dates.txt",
        csvRowNumber: 3,
      }),
    ),
    ["trips.txt", "calendar.txt", "calendar_dates.txt"],
  )
  assert.deepEqual(
    m.noticeFiles(ruleNotice("invalid_float", { filename: "shapes.txt" }, "shapes.txt")),
    ["shapes.txt"],
  )
})

// For every code a rule emits and every file it needs: a recheck without that file (validated at
// import, not imported) keeps the stored notice, drops what the recheck says for that code, and
// marks the report.
for (const [code, files] of Object.entries(m.RULE_NOTICE_FILES ?? {})) {
  for (const file of files) {
    test(`a recheck without ${file} keeps ${code} and marks it`, () => {
      const stored = ruleNotice(code, { csvRowNumber: 7, stopId: "S1" })
      const other =
        code === "stops_too_close"
          ? ruleNotice("duplicate_route_name", { routeId1: "R1" }, "routes.txt")
          : ruleNotice("stops_too_close", { stopId1: "S1", stopId2: "S2" }, "stops.txt")
      const start = storedWith([stored, other], [file])
      let seen = null
      const next = m.keepingValidatedNotImported(start, (value) => {
        seen = value.outcome.notices
        // The recheck's sub-feed (without the file) says the opposite: no stored notice of the
        // code, and an invented one.
        const invented = ruleNotice(code, { csvRowNumber: 9, stopId: "S9" })
        return {
          ...value,
          outcome: { ...value.outcome, notices: [...value.outcome.notices, invented] },
        }
      })
      assert.ok(!seen.includes(stored), "the merge never sees the kept notice")
      assert.equal(
        seen.includes(other),
        !m.noticeFiles(other).includes(file),
        "a notice that does not need the file is rechecked",
      )
      const ofCode = next.outcome.notices.filter((row) => row.code === code)
      assert.deepEqual(ofCode, [stored], "kept as stored, nothing invented")
      assert.deepEqual(next.notRechecked, { files: [file] })
    })
  }
}

test("a recheck with every validated file imported keeps nothing apart and marks nothing", () => {
  const stored = ruleNotice("stop_without_stop_time", { csvRowNumber: 7, stopId: "S1" })
  const start = storedWith([stored], [])
  const next = m.keepingValidatedNotImported(start, (value) => ({
    ...value,
    outcome: { ...value.outcome, notices: [] },
  }))
  assert.deepEqual(next.outcome.notices, [])
  assert.equal(next.notRechecked, undefined)
})

test("notices that do not need the missing file are rechecked as before", () => {
  const close = ruleNotice("stops_too_close", { stopId1: "S1", stopId2: "S2" }, "stops.txt")
  const start = storedWith([close], ["stop_times.txt"])
  const next = m.keepingValidatedNotImported(start, (value) => ({
    ...value,
    outcome: { ...value.outcome, notices: [] },
  }))
  assert.deepEqual(next.outcome.notices, [], "stops_too_close is the recheck's to drop")
  assert.deepEqual(next.notRechecked, { files: ["stop_times.txt"] })
})

test("the report says which notices were not rechecked, and the status says out of date", () => {
  const start = storedWith(
    [ruleNotice("stop_without_stop_time", { stopId: "S1" })],
    ["stop_times.txt"],
  )
  const marked = { ...start, notRechecked: { files: ["stop_times.txt"] } }
  assert.equal(m.isStoredValidation(marked), true)
  assert.equal(m.isStoredValidation({ ...start, notRechecked: { files: "x" } }), false)
  assert.ok(m.statusBadge(marked).label.endsWith(m.OUTDATED_LABEL))
  assert.ok(!m.statusBadge(start).label.endsWith(m.OUTDATED_LABEL))
  assert.equal(
    m.notRecheckedNote(["stop_times.txt"]),
    "This report may be out of date: notices that need stop_times.txt, which was validated at import but not imported, were not rechecked after your edits.",
  )
  assert.equal(
    m.notRecheckedNote(["pathways.txt", "stop_times.txt"]),
    "This report may be out of date: notices that need pathways.txt or stop_times.txt, which were validated at import but not imported, were not rechecked after your edits.",
  )
  assert.deepEqual(
    [...m.notRecheckedCodes(marked.outcome.notices, marked.notRechecked)],
    ["stop_without_stop_time"],
  )
})

// ---- review round 1, L1: a zip without stops.txt follows the mode

const NO_STOPS = { "routes.txt": 1 * MB, "trips.txt": 2 * MB, "stop_times.txt": 5 * MB }
const noStopsCheck = () => ({
  ...zipCheckOf(NO_STOPS),
  valid: false,
  errors: ["Missing required file: stops.txt"],
})

test("no stops.txt, Import only: no validation runs or is stored; the import fails", async () => {
  const runs = []
  const { result, seen, stored } = await runImport(NO_STOPS, undefined, {
    zipCheck: noStopsCheck(),
    mode: "import",
    onValidating: (run) => runs.push(run),
  })
  assert.equal(result.kind, "invalid")
  assert.equal(result.stored, undefined)
  assert.match(result.message, /stops\.txt/)
  assert.equal(seen.validations, 0)
  assert.deepEqual(runs, [])
  assert.deepEqual(stored, [])
  assert.equal(seen.prompted, false)
})

test("no stops.txt, Validate only: validated whole and stored as validation only", async () => {
  const runs = []
  const { result, seen, stored } = await runImport(NO_STOPS, undefined, {
    zipCheck: noStopsCheck(),
    mode: "validate",
    onValidating: (run) => runs.push(run),
  })
  assert.equal(result.kind, "validated", "the validate-only dialog, not an import failure")
  assert.equal(seen.validations, 1)
  assert.deepEqual(seen.validatedWithout, [])
  assert.deepEqual(runs, [{ validationOnly: true }], "Cancel only, no Skip validation")
  assert.equal(stored.length, 1)
  assert.equal(stored[0].validationOnly, true)
  assert.equal(stored[0].importError, undefined)
  assert.equal(stored[0].outcome.status, "complete")
  assert.equal(result.stored, stored[0])
})

test("no stops.txt, Import and validate: validated whole, stored, not imported (as before)", async () => {
  const { result, seen, stored } = await runImport(NO_STOPS, undefined, {
    zipCheck: noStopsCheck(),
  })
  assert.equal(result.kind, "invalid")
  assert.equal(seen.validations, 1)
  assert.equal(stored.length, 1)
  assert.equal(stored[0].validationOnly, undefined)
})

// ---- review round 2, N1: a rule code that is also a per-file load notice keeps its own file

// A stored notice about `file` (its filename, as load-time notices carry it).
const fileNotice = (code, file, fields = {}) => ({
  code,
  severity: "ERROR",
  filename: file,
  csvRowNumber: fields.csvRowNumber ?? 2,
  notice: JSON.stringify({ filename: file, csvRowNumber: 2, ...fields }),
})
// Validate again, or an edit that changes parsing: the whole feed, validated without `file`, says
// nothing about it.
const recheckWholeFeedWithout = (stored, file) =>
  m.keepingValidatedNotImported(storedWith([stored], [file]), (value) =>
    m.replaceAllNotices(value, []),
  )

test("a notice's own file counts with its rule's files", () => {
  assert.deepEqual(
    m.noticeFiles(fileNotice("missing_required_field", "shapes.txt")).sort(),
    [...m.RULE_NOTICE_FILES.missing_required_field, "shapes.txt"].sort(),
  )
  assert.ok(
    m.noticeFiles(fileNotice("missing_recommended_field", "trips.txt")).includes("trips.txt"),
  )
  // Not counted twice.
  const stops = m.noticeFiles(fileNotice("stops_too_close", "stops.txt"))
  assert.equal(stops.filter((name) => name === "stops.txt").length, 1)
})

// The reviewer's repro (review/r2/probe/m1b.mjs): load-time notices of codes a rule also emits.
for (const [code, file, fields] of [
  ["missing_required_field", "shapes.txt", { csvRowNumber: 5, fieldName: "shape_pt_lon" }],
  ["missing_required_field", "calendar.txt", { csvRowNumber: 2, fieldName: "monday" }],
  ["missing_required_field", "pathways.txt", { csvRowNumber: 3, fieldName: "is_bidirectional" }],
  ["missing_recommended_field", "trips.txt", { csvRowNumber: 4, fieldName: "shape_id" }],
  ["invalid_float", "shapes.txt", { csvRowNumber: 6, fieldName: "shape_pt_lat" }],
]) {
  test(`Validate again without ${file} keeps ${code} in ${file} and marks it`, () => {
    const stored = fileNotice(code, file, fields)
    const next = recheckWholeFeedWithout(stored, file)
    assert.deepEqual(next.outcome.notices, [stored])
    assert.deepEqual(next.notRechecked, { files: [file] })
  })
}

// Every rule code, carrying each file its rule does not read as its own filename.
for (const [code, ruleFiles] of Object.entries(m.RULE_NOTICE_FILES ?? {})) {
  test(`${code} about a file its rule does not read is kept when that file is not imported`, () => {
    const others = FILES.filter((file) => !ruleFiles.includes(file))
    for (const file of others) {
      const stored = fileNotice(code, file)
      const next = recheckWholeFeedWithout(stored, file)
      assert.deepEqual(next.outcome.notices, [stored], `${code} in ${file}`)
      assert.deepEqual(next.notRechecked, { files: [file] }, `${code} in ${file}`)
    }
  })
}

// ---- review round 2, N2: noticeFiles.ts accounts for every notice code the app knows

test("noticeFiles.ts accounts for every notice code (NOTICE_SUBJECTS), and only for those", () => {
  const codes = Object.keys(m.NOTICE_SUBJECTS)
  const listed = new Set([
    ...Object.keys(m.RULE_NOTICE_FILES),
    ...m.PER_NOTICE_FILE_CODES,
    ...(m.LOAD_NOTICE_CODES ?? []),
  ])
  // Every code is emitted by a rule (its files listed), a generated rule or a load check (about the
  // files its notices name), or is one the extension never emits.
  assert.deepEqual(
    codes.filter((code) => !listed.has(code) && !NEVER_EMITTED.has(code)),
    [],
  )
  assert.deepEqual(
    [...listed].filter((code) => !(code in m.NOTICE_SUBJECTS)),
    [],
  )
  for (const [code, files] of Object.entries(m.RULE_NOTICE_FILES)) {
    assert.ok(files.length > 0, code)
    for (const file of files) assert.ok(FILES.includes(file), `${code}: ${file}`)
  }
})
