// The stored validation behind the header's Validation status item
// (src/lib/gtfs-validation/status.ts): persist and restore through sessionStorage, the quota
// fallback, malformed JSON, clear and subscribe; the badge and accessible name for every outcome;
// the decision a browser import makes before it imports (importFlow.ts), with a fake zip check
// and validation; and when the report dialog opens.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))

// React is only needed for the hook; a stub keeps the bundle small and lets the test call it.
const reactStub = {
  name: "react-stub",
  setup(builder) {
    builder.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "react-stub" }))
    builder.onLoad({ filter: /.*/, namespace: "react-stub" }, () => ({
      contents: "export const useSyncExternalStore = (subscribe, get) => get()",
      loader: "js",
    }))
  },
}

const bundle = async (entry) => {
  const result = await build({
    entryPoints: [`${src}/lib/gtfs-validation/${entry}`],
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    alias: { "@": src },
    plugins: [reactStub],
  })
  return Buffer.from(result.outputFiles[0].contents).toString("utf8")
}

const statusCode = await bundle("status.ts")
const flow = await import(
  `data:text/javascript;base64,${Buffer.from(await bundle("importFlow.ts")).toString("base64")}`
)

// Each load is a new module instance, which restores from whatever sessionStorage holds now.
let instance = 0
const loadStatus = (storage) => {
  globalThis.sessionStorage = storage
  const code = `${statusCode}\n// instance ${++instance}\n`
  return import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`)
}

// A fake sessionStorage that refuses values longer than `limit` characters, like a full quota.
const fakeStorage = (limit = Infinity, initial = {}) => {
  const items = new Map(Object.entries(initial))
  const log = []
  return {
    items,
    log,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem(key, value) {
      log.push(["set", key, value.length])
      if (value.length > limit) {
        const error = new Error("The quota has been exceeded.")
        error.name = "QuotaExceededError"
        throw error
      }
      items.set(key, String(value))
    },
    removeItem(key) {
      log.push(["remove", key])
      items.delete(key)
    },
  }
}

const KEY = "gtfs_validation_status"

const notice = (index) => ({
  code: "stops_too_close",
  severity: "WARNING",
  filename: "stops.txt",
  csvRowNumber: index,
  notice: JSON.stringify({ stopId1: `s${index}`, stopId2: `t${index}`, distanceMeters: 0.4 }),
})

const complete = (counts, notices = [notice(2)]) => ({
  label: "bart-ok.zip",
  date: "2026-12-01",
  status: "complete",
  mode: "statements",
  summary: [
    ...(counts.errors
      ? [{ severity: "ERROR", code: "invalid_integer", totalNotices: counts.errors }]
      : []),
    ...(counts.warnings
      ? [{ severity: "WARNING", code: "stops_too_close", totalNotices: counts.warnings }]
      : []),
    ...(counts.infos
      ? [{ severity: "INFO", code: "unknown_column", totalNotices: counts.infos }]
      : []),
  ],
  counts,
  notices,
})

const stored = (outcome, extra = {}) => ({ version: 1, label: "bart-ok.zip", outcome, ...extra })

const problem = (status, extra = {}) => ({
  label: "bart-ok.zip",
  date: "2026-12-01",
  status,
  message: `${status} message`,
  ...extra,
})

test("persists to sessionStorage and a new page restores it", async () => {
  const storage = fakeStorage()
  const first = await loadStatus(storage)
  assert.equal(first.VALIDATION_STATUS_STORAGE_KEY, KEY)
  assert.equal(first.getValidationStatus(), null)
  const value = stored(complete({ errors: 0, warnings: 146, infos: 45 }))
  first.setValidationStatus(value)
  assert.deepEqual(first.getValidationStatus(), value)
  assert.deepEqual(JSON.parse(storage.items.get(KEY)), value)

  const reloaded = await loadStatus(storage)
  assert.deepEqual(reloaded.getValidationStatus(), value)
  assert.equal(reloaded.getValidationStatus().noticesDropped, undefined)
})

test("on a quota error the stored copy drops the notices; memory keeps them", async () => {
  const notices = Array.from({ length: 200 }, (_, index) => notice(index + 2))
  const value = stored(complete({ errors: 0, warnings: 200, infos: 0 }, notices))
  const full = JSON.stringify(value).length
  const storage = fakeStorage(full - 1)
  const status = await loadStatus(storage)
  status.setValidationStatus(value)

  // Memory: the full value, notices and all, and no noticesDropped flag.
  assert.equal(status.getValidationStatus().outcome.notices.length, 200)
  assert.equal(status.getValidationStatus().noticesDropped, undefined)
  // Stored: the same value without the notice list.
  const kept = JSON.parse(storage.items.get(KEY))
  assert.equal(kept.outcome.notices, null)
  assert.equal(kept.noticesDropped, true)
  assert.deepEqual(kept.outcome.summary, value.outcome.summary)
  assert.deepEqual(kept.outcome.counts, value.outcome.counts)

  // After a reload only the summary is left.
  const reloaded = await loadStatus(storage)
  assert.equal(reloaded.getValidationStatus().outcome.notices, null)
  assert.equal(reloaded.getValidationStatus().noticesDropped, true)
})

test("when even the reduced copy does not fit, memory only, and no older copy stays", async () => {
  const older = stored(complete({ errors: 1, warnings: 0, infos: 0 }), { label: "older.zip" })
  const storage = fakeStorage(10, { [KEY]: JSON.stringify(older) })
  const status = await loadStatus(storage)
  assert.equal(status.getValidationStatus().label, "older.zip")
  const value = stored(complete({ errors: 0, warnings: 146, infos: 45 }))
  assert.doesNotThrow(() => status.setValidationStatus(value))
  assert.deepEqual(status.getValidationStatus(), value)
  assert.equal(storage.items.has(KEY), false)
  assert.equal((await loadStatus(storage)).getValidationStatus(), null)
})

test("never throws when sessionStorage itself throws", async () => {
  const throwing = {
    getItem() {
      throw new Error("SecurityError")
    },
    setItem() {
      throw new Error("SecurityError")
    },
    removeItem() {
      throw new Error("SecurityError")
    },
  }
  const status = await loadStatus(throwing)
  assert.equal(status.getValidationStatus(), null)
  const value = stored(problem("too-large"))
  assert.doesNotThrow(() => status.setValidationStatus(value))
  assert.deepEqual(status.getValidationStatus(), value)
  assert.doesNotThrow(() => status.setValidationStatus(null))
  assert.equal(status.getValidationStatus(), null)
})

test("malformed JSON and other versions or shapes are ignored and removed", async () => {
  const bad = [
    "{not json",
    JSON.stringify(null),
    JSON.stringify([1, 2]),
    JSON.stringify({ ...stored(complete({ errors: 0, warnings: 0, infos: 0 })), version: 2 }),
    JSON.stringify({ version: 1, label: "x.zip" }),
    JSON.stringify(stored({ ...complete({ errors: 0, warnings: 0, infos: 0 }), counts: null })),
    JSON.stringify(stored({ ...problem("failed"), status: "exploded" })),
    JSON.stringify(stored(problem("failed"), { skipped: "yes" })),
    JSON.stringify(stored(problem("failed"), { importError: { title: "GTFS import failed" } })),
  ]
  for (const text of bad) {
    const storage = fakeStorage(Infinity, { [KEY]: text })
    const status = await loadStatus(storage)
    assert.equal(status.getValidationStatus(), null, text)
    assert.equal(storage.items.has(KEY), false, text)
  }
})

test("clear, update and subscribe", async () => {
  const storage = fakeStorage()
  const status = await loadStatus(storage)
  const calls = []
  const unsubscribe = status.subscribeValidationStatus(() =>
    calls.push(status.getValidationStatus()?.importError?.title ?? null),
  )

  // No stored validation: an update is a no-op and notifies nobody.
  status.updateValidationStatus({ importError: { title: "x", message: "y" } })
  assert.equal(status.getValidationStatus(), null)
  assert.equal(calls.length, 0)

  status.setValidationStatus(stored(complete({ errors: 1, warnings: 0, infos: 0 })))
  status.updateValidationStatus({
    importError: { title: "GTFS import failed", message: "Binder Error" },
  })
  assert.deepEqual(status.getValidationStatus().importError, {
    title: "GTFS import failed",
    message: "Binder Error",
  })
  assert.deepEqual(JSON.parse(storage.items.get(KEY)).importError, {
    title: "GTFS import failed",
    message: "Binder Error",
  })
  // An undefined field removes it.
  status.updateValidationStatus({ importError: undefined })
  assert.equal("importError" in status.getValidationStatus(), false)
  assert.equal(status.useValidationStatus(), status.getValidationStatus())

  status.setValidationStatus(null)
  assert.equal(status.getValidationStatus(), null)
  assert.equal(storage.items.has(KEY), false)
  assert.deepEqual(calls, [null, "GTFS import failed", null, null])

  unsubscribe()
  status.setValidationStatus(stored(problem("failed")))
  assert.equal(calls.length, 4)
})

test("statusBadge: badge and accessible name for every case", async () => {
  const { statusBadge } = await loadStatus(fakeStorage())
  const cases = [
    [
      stored(complete({ errors: 3, warnings: 146, infos: 45 })),
      { variant: "destructive", text: "3", label: "Validation status: 3 errors, 146 warnings" },
    ],
    [
      stored(complete({ errors: 81020, warnings: 1, infos: 0 })),
      {
        variant: "destructive",
        text: "81,020",
        label: "Validation status: 81,020 errors, 1 warning",
      },
    ],
    [
      stored(complete({ errors: 1, warnings: 0, infos: 0 })),
      { variant: "destructive", text: "1", label: "Validation status: 1 error, 0 warnings" },
    ],
    [
      stored(complete({ errors: 0, warnings: 146, infos: 45 })),
      { variant: "secondary", text: "146", label: "Validation status: 0 errors, 146 warnings" },
    ],
    [
      stored(complete({ errors: 0, warnings: 1234, infos: 0 })),
      { variant: "secondary", text: "1,234", label: "Validation status: 0 errors, 1,234 warnings" },
    ],
    [
      stored(complete({ errors: 0, warnings: 0, infos: 45 })),
      { variant: "outline", text: "OK", label: "Validation status: no errors or warnings" },
    ],
    [
      stored(complete({ errors: 0, warnings: 0, infos: 0 }, null), { noticesDropped: true }),
      { variant: "outline", text: "OK", label: "Validation status: no errors or warnings" },
    ],
    [
      stored(problem("cancelled"), { skipped: true }),
      { variant: null, text: null, label: "Validation status: validation skipped" },
    ],
    [
      stored(problem("too-large", { fileName: "stop_times.txt", sizeBytes: 1, limitBytes: 1 })),
      {
        variant: null,
        text: null,
        label: "Validation status: too large to validate in the browser",
      },
    ],
    [
      stored(problem("unavailable")),
      { variant: null, text: null, label: "Validation status: validation not available" },
    ],
    [
      stored(problem("out-of-memory", { detail: "x" })),
      { variant: null, text: null, label: "Validation status: browser ran out of memory" },
    ],
    [
      stored(problem("failed", { detail: "x" })),
      { variant: null, text: null, label: "Validation status: validation failed" },
    ],
    [null, { variant: null, text: null, label: "Validation status: no validation report" }],
  ]
  for (const [value, expected] of cases) {
    assert.deepEqual(statusBadge(value), expected, expected.label)
  }
})

// --- validateBeforeImport ------------------------------------------------------------------------

const zipCheck = (overrides = {}) => ({
  valid: true,
  errors: [],
  warnings: [],
  files: [{ name: "stops.txt", sizeBytes: 100, uncompressedSizeBytes: 100 }],
  zipSource: { entries: [], getFileBuffer: async () => new ArrayBuffer(0) },
  ...overrides,
})

const harness = () => {
  const stores = []
  return { stores, store: (value) => stores.push(value) }
}

test("unreadable zip: no validation, the zip check's error, nothing stored", async () => {
  const { stores, store } = harness()
  let validated = 0
  const check = {
    valid: false,
    errors: ["Failed to read ZIP file: End of central directory not found"],
    warnings: [],
    files: [],
  }
  const result = await flow.validateBeforeImport({
    file: { name: "broken.zip" },
    zipCheck: async () => check,
    validate: async () => {
      validated++
      return complete({ errors: 0, warnings: 0, infos: 0 })
    },
    store,
  })
  assert.equal(result.kind, "unreadable")
  assert.equal(
    result.message,
    "Validation failed:\nFailed to read ZIP file: End of central directory not found",
  )
  assert.equal(validated, 0)
  assert.deepEqual(stores, [null])
})

test("no stops.txt: validated and stored with the zip check's error, not imported", async () => {
  const { stores, store } = harness()
  const check = zipCheck({ valid: false, errors: ["Missing required file: stops.txt"], files: [] })
  const outcome = complete({ errors: 81021, warnings: 0, infos: 0 })
  let checks = 0
  const seen = []
  const result = await flow.validateBeforeImport({
    file: { name: "bart-no-stops.zip" },
    zipCheck: async () => {
      checks++
      return check
    },
    validate: async (given) => {
      seen.push(given)
      return outcome
    },
    store,
  })
  assert.equal(result.kind, "invalid")
  assert.equal(result.message, "Validation failed:\nMissing required file: stops.txt")
  // The zip is read once and the same result goes to the validation.
  assert.equal(checks, 1)
  assert.equal(seen[0], check)
  assert.deepEqual(stores, [
    null,
    {
      version: 1,
      label: "bart-no-stops.zip",
      outcome,
      importError: {
        title: "File Validation Error",
        message: "Validation failed:\nMissing required file: stops.txt",
      },
    },
  ])
  assert.equal(result.stored, stores[1])
})

test("valid feed: validated, stored, imported", async () => {
  const { stores, store } = harness()
  const outcome = complete({ errors: 0, warnings: 146, infos: 45 })
  const check = zipCheck()
  const result = await flow.validateBeforeImport({
    file: { name: "bart-ok.zip" },
    zipCheck: check,
    validate: async () => outcome,
    signal: new AbortController().signal,
    skipSignal: new AbortController().signal,
    store,
  })
  assert.equal(result.kind, "import")
  assert.equal(result.zipCheck, check)
  assert.deepEqual(stores, [null, { version: 1, label: "bart-ok.zip", outcome }])
})

// A validation that runs until its signal aborts, like the real one between statements.
const waitingValidation = (started) => (check, signal) =>
  new Promise((resolve) => {
    // The running statement ends a little after the abort.
    signal.addEventListener("abort", () =>
      setTimeout(
        () =>
          resolve({
            label: "bart-ok.zip",
            date: "2026-12-01",
            status: "cancelled",
            message: "Validation cancelled.",
          }),
        5,
      ),
    )
    setTimeout(started, 5)
  })

test("skip: the validation stops, its outcome is stored as skipped, and the import goes on", async () => {
  const { stores, store } = harness()
  const skip = new AbortController()
  const cancel = new AbortController()
  const result = await flow.validateBeforeImport({
    file: { name: "bart-ok.zip" },
    zipCheck: zipCheck(),
    validate: waitingValidation(() => skip.abort()),
    signal: cancel.signal,
    skipSignal: skip.signal,
    store,
  })
  assert.equal(result.kind, "import")
  assert.equal(stores.length, 2)
  assert.equal(stores[1].skipped, true)
  assert.equal(stores[1].outcome.status, "cancelled")
  assert.equal(result.stored, stores[1])
})

test("skip after the validation already finished keeps the complete report", async () => {
  const { stores, store } = harness()
  const skip = new AbortController()
  const outcome = complete({ errors: 0, warnings: 1, infos: 0 })
  const result = await flow.validateBeforeImport({
    file: { name: "bart-ok.zip" },
    zipCheck: zipCheck(),
    validate: async () => {
      skip.abort()
      return outcome
    },
    skipSignal: skip.signal,
    store,
  })
  assert.equal(result.kind, "import")
  assert.deepEqual(stores[1], { version: 1, label: "bart-ok.zip", outcome })
})

test("cancel: the validation stops, nothing is stored, nothing is imported", async () => {
  const { stores, store } = harness()
  const cancel = new AbortController()
  const result = await flow.validateBeforeImport({
    file: { name: "bart-ok.zip" },
    zipCheck: zipCheck(),
    validate: waitingValidation(() => cancel.abort()),
    signal: cancel.signal,
    skipSignal: new AbortController().signal,
    store,
  })
  assert.deepEqual(result, { kind: "cancelled" })
  assert.deepEqual(stores, [null])
})

test("cancel during the zip check: no validation", async () => {
  const { stores, store } = harness()
  const cancel = new AbortController()
  let validated = 0
  const result = await flow.validateBeforeImport({
    file: { name: "bart-ok.zip" },
    zipCheck: async () => {
      cancel.abort()
      return zipCheck()
    },
    validate: async () => {
      validated++
      return complete({ errors: 0, warnings: 0, infos: 0 })
    },
    signal: cancel.signal,
    store,
  })
  assert.deepEqual(result, { kind: "cancelled" })
  assert.equal(validated, 0)
  assert.deepEqual(stores, [null])
})

test("outcomes other than complete are stored and never block the import", async () => {
  for (const outcome of [
    problem("too-large", { fileName: "stop_times.txt", sizeBytes: 155e6, limitBytes: 75e6 }),
    problem("unavailable"),
    problem("out-of-memory", { detail: "Out of Memory Error" }),
    problem("failed", { detail: "Binder Error" }),
  ]) {
    const { stores, store } = harness()
    const result = await flow.validateBeforeImport({
      file: { name: "bart-ok.zip" },
      zipCheck: zipCheck(),
      validate: async () => outcome,
      store,
    })
    assert.equal(result.kind, "import", outcome.status)
    assert.deepEqual(stores, [null, { version: 1, label: "bart-ok.zip", outcome }])
  }
})

test("a validation that throws is stored as failed and the import goes on", async () => {
  const { stores, store } = harness()
  const result = await flow.validateBeforeImport({
    file: { name: "bart-ok.zip" },
    zipCheck: zipCheck(),
    validate: async () => {
      throw new Error("The browser database is not ready")
    },
    store,
  })
  assert.equal(result.kind, "import")
  assert.equal(stores[1].outcome.status, "failed")
  assert.equal(stores[1].outcome.message, "The browser database is not ready")
  assert.match(stores[1].outcome.date, /^\d{4}-\d{2}-\d{2}$/)
})

test("without a validation (gtfs-tools launch) the zip check alone decides", async () => {
  const valid = harness()
  const check = zipCheck()
  assert.deepEqual(
    await flow.validateBeforeImport({
      file: { name: "a.zip" },
      zipCheck: check,
      store: valid.store,
    }),
    { kind: "import", zipCheck: check, stored: null },
  )
  assert.deepEqual(valid.stores, [null])
  const invalid = harness()
  const result = await flow.validateBeforeImport({
    file: { name: "a.zip" },
    zipCheck: zipCheck({ valid: false, errors: ["Missing required file: stops.txt"] }),
    store: invalid.store,
  })
  assert.equal(result.kind, "invalid")
  assert.equal(result.stored, null)
  assert.deepEqual(invalid.stores, [null])
})

test("the report dialog opens by itself once per import; Close keeps it closed", () => {
  const dialog = flow.createReportDialogState()
  assert.equal(dialog.isOpen, false)
  // No stored report: nothing to show, and the one automatic opening is not used up.
  assert.equal(dialog.autoOpen(false), false)
  assert.equal(dialog.isOpen, false)
  assert.equal(dialog.autoOpen(true), true)
  assert.equal(dialog.isOpen, true)
  // Close; a later failure of the same import (the reset after an import error) does not reopen it.
  dialog.setOpen(false)
  assert.equal(dialog.autoOpen(true), false)
  assert.equal(dialog.isOpen, false)
  // View validation report reopens it, and closes again.
  dialog.setOpen(true)
  assert.equal(dialog.isOpen, true)
  dialog.setOpen(false)
  assert.equal(dialog.isOpen, false)
  // A new import: it may open by itself again.
  dialog.setOpen(true)
  dialog.newImport()
  assert.equal(dialog.isOpen, false)
  assert.equal(dialog.autoOpen(true), true)
  assert.equal(dialog.isOpen, true)
})

test("each report dialog state is its own", () => {
  const first = flow.createReportDialogState()
  const second = flow.createReportDialogState()
  assert.equal(first.autoOpen(true), true)
  assert.equal(second.isOpen, false)
  assert.equal(second.autoOpen(true), true)
})
