// The stored validation behind the header menu's Validation item
// (src/lib/gtfs-validation/status.ts): persist and restore through sessionStorage, the quota
// fallback, malformed JSON, clear and subscribe; the badge and accessible name for every outcome;
// the zip check and the validation a browser import makes before it imports (importFlow.ts) with
// fakes: unreadable, no stops.txt, valid, Skip, Cancel, outcomes that do not block; and when the
// report dialog opens.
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

const bundle = async (entry, contents) => {
  const result = await build({
    ...(contents
      ? { stdin: { contents, resolveDir: `${src}/lib/gtfs-validation`, loader: "ts" } }
      : { entryPoints: [`${src}/lib/gtfs-validation/${entry}`] }),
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

test("on a quota error the stored copy drops the notices' fixes first", async () => {
  const fix = {
    description: "Write the text in mixed case.",
    edits: [
      { filename: "stops.txt", field: "stop_name", oldValue: "A", newValue: "B", step: 10 },
      { filename: "stops.txt", field: "stop_desc", oldValue: "A", newValue: null, step: 10 },
    ],
  }
  const plain = Array.from({ length: 200 }, (_, index) => notice(index + 2))
  const counts = { errors: 0, warnings: 200, infos: 0 }
  const value = stored(
    complete(
      counts,
      plain.map((row) => ({ ...row, fix })),
    ),
  )
  const storage = fakeStorage(JSON.stringify(stored(complete(counts, plain))).length + 100)
  const status = await loadStatus(storage)
  status.setValidationStatus(value)
  assert.deepEqual(status.getValidationStatus(), value, "memory keeps them")

  const reloaded = (await loadStatus(storage)).getValidationStatus()
  assert.deepEqual(reloaded, { ...stored(complete(counts, plain)), fixesDropped: true })

  // Both copies surely too long: neither is tried.
  const long = "x".repeat(200_000)
  storage.log.length = 0
  status.setValidationStatus(
    stored(
      complete(
        counts,
        plain.slice(0, 30).map((row) => ({ ...row, notice: long, fix })),
      ),
    ),
  )
  const writes = storage.log.filter(([kind, key]) => kind === "set" && key === KEY)
  assert.equal(writes.length, 1)
  assert.equal(JSON.parse(storage.items.get(KEY)).noticesDropped, true)
  assert.equal("fixesDropped" in JSON.parse(storage.items.get(KEY)), false)
})

test("a stored copy without notices keeps the coordinates the import could not read", async () => {
  const invalid = (id, fieldName, fieldValue, filename = "stops.txt") => ({
    code: "invalid_float",
    severity: "ERROR",
    filename,
    csvRowNumber: 2,
    notice: JSON.stringify({ filename, csvRowNumber: 2, fieldName, fieldValue }),
    rowKey: { stop_id: id },
  })
  const notices = [
    invalid("S1", "stop_lat", "40,7500"),
    invalid("S2", "stop_lon", "-73,9700"),
    invalid("W1", "length", "12,5", "pathways.txt"),
    ...Array.from({ length: 200 }, (_, index) => notice(index + 2)),
  ]
  const value = stored(complete({ errors: 3, warnings: 200, infos: 0 }, notices))
  const storage = fakeStorage(JSON.stringify(value).length - 1)
  const status = await loadStatus(storage)
  status.setValidationStatus(value)
  assert.equal("unread" in status.getValidationStatus(), false, "memory has the notices")

  const reloaded = (await loadStatus(storage)).getValidationStatus()
  assert.equal(reloaded.outcome.notices, null)
  assert.deepEqual(reloaded.unread, [
    { stopId: "S1", field: "stop_lat", text: "40,7500" },
    { stopId: "S2", field: "stop_lon", text: "-73,9700" },
  ])
})

test("a notice list surely too long for sessionStorage is not even tried", async () => {
  // About 6 million characters of notices: over the 5 MiB the guard allows.
  const long = "x".repeat(200_000)
  const notices = Array.from({ length: 30 }, (_, index) => ({ ...notice(index + 2), notice: long }))
  const value = stored(complete({ errors: 0, warnings: 30, infos: 0 }, notices))
  const storage = fakeStorage()
  const status = await loadStatus(storage)
  status.setValidationStatus(value)
  // One write only, the summary without the notices; memory keeps them.
  const writes = storage.log.filter(([kind, key]) => kind === "set" && key === KEY)
  assert.equal(writes.length, 1)
  assert.ok(writes[0][2] < 10_000, `the one write is the reduced copy (${writes[0][2]} chars)`)
  assert.equal(JSON.parse(storage.items.get(KEY)).noticesDropped, true)
  assert.equal(status.getValidationStatus().outcome.notices.length, 30)

  // Just under the guard: the full copy is tried (and fits here).
  const fits = Array.from({ length: 20 }, (_, index) => ({ ...notice(index + 2), notice: long }))
  const small = stored(complete({ errors: 0, warnings: 20, infos: 0 }, fits))
  status.setValidationStatus(small)
  assert.equal(JSON.parse(storage.items.get(KEY)).outcome.notices.length, 20)
})

test("a validation the tab never finished is reported as out of memory on the next page", async () => {
  const RUNNING = "gtfs_validation_running"
  const older = stored(complete({ errors: 1, warnings: 0, infos: 0 }))
  const storage = fakeStorage(Infinity, {
    [KEY]: JSON.stringify(older),
    [RUNNING]: JSON.stringify({ label: "cta.zip", date: "2026-12-07" }),
  })
  const status = await loadStatus(storage)
  assert.equal(status.VALIDATION_RUNNING_STORAGE_KEY, RUNNING)
  const value = status.getValidationStatus()
  assert.deepEqual(value, {
    version: 1,
    label: "cta.zip",
    outcome: {
      label: "cta.zip",
      date: "2026-12-07",
      status: "out-of-memory",
      message:
        "The browser tab stopped while validating cta.zip, most likely because it ran out of memory. Validate this feed with gtfs-tools instead: gtfs-tools validate cta.zip",
      detail: "The page ended while the validation was running.",
    },
  })
  // The note is gone and the report replaced the older one, so a further reload shows it again.
  assert.equal(storage.items.has(RUNNING), false)
  assert.deepEqual(JSON.parse(storage.items.get(KEY)), value)
  assert.deepEqual((await loadStatus(storage)).getValidationStatus(), value)
  assert.equal(status.statusBadge(value).label, "Validation: browser ran out of memory")

  // A malformed note is dropped and the stored report stays.
  const other = fakeStorage(Infinity, { [KEY]: JSON.stringify(older), [RUNNING]: "{bad" })
  const kept = await loadStatus(other)
  assert.deepEqual(kept.getValidationStatus(), older)
  assert.equal(other.items.has(RUNNING), false)

  // mark and clear
  const fresh = fakeStorage()
  const marks = await loadStatus(fresh)
  marks.markValidationRunning("bart-ok.zip", "2026-12-01")
  assert.deepEqual(JSON.parse(fresh.items.get(RUNNING)), {
    label: "bart-ok.zip",
    date: "2026-12-01",
  })
  marks.clearValidationRunning()
  assert.equal(fresh.items.has(RUNNING), false)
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
    JSON.stringify(stored(problem("failed"), { unread: "40,7500" })),
    JSON.stringify(
      stored(problem("failed"), { unread: [{ stopId: "S1", field: "stop_name", text: "x" }] }),
    ),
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
      { variant: "destructive", text: "3", label: "Validation: 3 errors, 146 warnings" },
    ],
    [
      stored(complete({ errors: 81020, warnings: 1, infos: 0 })),
      {
        variant: "destructive",
        text: "81,020",
        label: "Validation: 81,020 errors, 1 warning",
      },
    ],
    [
      stored(complete({ errors: 1, warnings: 0, infos: 0 })),
      { variant: "destructive", text: "1", label: "Validation: 1 error, 0 warnings" },
    ],
    [
      stored(complete({ errors: 0, warnings: 146, infos: 45 })),
      { variant: "secondary", text: "146", label: "Validation: 0 errors, 146 warnings" },
    ],
    [
      stored(complete({ errors: 0, warnings: 1234, infos: 0 })),
      { variant: "secondary", text: "1,234", label: "Validation: 0 errors, 1,234 warnings" },
    ],
    [
      stored(complete({ errors: 0, warnings: 0, infos: 45 })),
      { variant: "outline", text: "OK", label: "Validation: no errors or warnings" },
    ],
    [
      stored(complete({ errors: 0, warnings: 0, infos: 0 }, null), { noticesDropped: true }),
      { variant: "outline", text: "OK", label: "Validation: no errors or warnings" },
    ],
    [
      stored(problem("cancelled"), { skipped: true }),
      { variant: null, text: null, label: "Validation: validation skipped" },
    ],
    [
      stored(problem("too-large", { fileName: "stop_times.txt", sizeBytes: 1, limitBytes: 1 })),
      {
        variant: null,
        text: null,
        label: "Validation: too large to validate in the browser",
      },
    ],
    [
      stored(problem("unavailable")),
      { variant: null, text: null, label: "Validation: validation not available" },
    ],
    [
      stored(problem("out-of-memory", { detail: "x" })),
      { variant: null, text: null, label: "Validation: browser ran out of memory" },
    ],
    [
      stored(problem("failed", { detail: "x" })),
      { variant: null, text: null, label: "Validation: validation failed" },
    ],
    [null, { variant: null, text: null, label: "Validation: not validated" }],
  ]
  for (const [value, expected] of cases) {
    assert.deepEqual(statusBadge(value), expected, expected.label)
  }
  // While a validation runs, whatever report there was.
  for (const value of [null, stored(complete({ errors: 3, warnings: 0, infos: 0 }))]) {
    assert.deepEqual(statusBadge(value, true), {
      variant: "outline",
      text: "…",
      label: "Validation: validating",
    })
  }
})

// --- checkBeforeImport ----------------------------------------------------------------------------

const zipCheck = (overrides = {}) => ({
  valid: true,
  errors: [],
  warnings: [],
  files: [{ name: "stops.txt", sizeBytes: 100, uncompressedSizeBytes: 100 }],
  zipSource: { entries: [], getFileBuffer: async () => new ArrayBuffer(0) },
  ...overrides,
})

test("unreadable zip: the zip check's error, not imported", async () => {
  const check = {
    valid: false,
    errors: ["Failed to read ZIP file: End of central directory not found"],
    warnings: [],
    files: [],
  }
  const result = await flow.checkBeforeImport({ zipCheck: async () => check })
  assert.equal(result.kind, "unreadable")
  assert.equal(
    result.message,
    "Validation failed:\nFailed to read ZIP file: End of central directory not found",
  )
})

test("no stops.txt: invalid, with the zip check's error, not imported", async () => {
  const check = zipCheck({ valid: false, errors: ["Missing required file: stops.txt"], files: [] })
  let checks = 0
  const result = await flow.checkBeforeImport({
    zipCheck: async () => {
      checks++
      return check
    },
  })
  assert.equal(result.kind, "invalid")
  assert.equal(result.zipCheck, check)
  assert.equal(result.message, "Validation failed:\nMissing required file: stops.txt")
  assert.equal(checks, 1)
})

test("valid feed: the zip check says to import", async () => {
  const check = zipCheck()
  assert.deepEqual(await flow.checkBeforeImport({ zipCheck: check }), {
    kind: "import",
    zipCheck: check,
  })
})

test("cancel before or during the zip check: nothing", async () => {
  const cancel = new AbortController()
  const result = await flow.checkBeforeImport({
    zipCheck: async () => {
      cancel.abort()
      return zipCheck()
    },
    signal: cancel.signal,
  })
  assert.deepEqual(result, { kind: "cancelled" })
  let checks = 0
  assert.deepEqual(
    await flow.checkBeforeImport({
      zipCheck: async () => {
        checks++
        return zipCheck()
      },
      signal: cancel.signal,
    }),
    { kind: "cancelled" },
  )
  assert.equal(checks, 0)
})

// --- validateBeforeImport -------------------------------------------------------------------------

const fileOf = (name = "bart-ok.zip") => ({ name })

// The importer's pieces as fakes: a store that records what was stored, and a validation runner that
// waits until `finish` is called or its signal aborts (then it settles once "its database is gone").
const harness = () => {
  const stored = []
  const events = []
  const runs = []
  const validate = ({ zipCheck: given, signal }) =>
    new Promise((resolve) => {
      const run = { zipCheck: given, signal, finish: (outcome) => resolve(outcome) }
      runs.push(run)
      events.push("validate started")
      signal.addEventListener("abort", () => {
        events.push("validation database gone")
        resolve({
          label: "bart-ok.zip",
          date: "2026-12-01",
          status: "cancelled",
          message: "Validation cancelled.",
        })
      })
    })
  return {
    stored,
    events,
    runs,
    options: (extra = {}) => ({
      file: fileOf(),
      zipCheck: zipCheck(),
      validate,
      store: (value) => {
        events.push("stored")
        stored.push(value)
      },
      onValidating: () => events.push("validating"),
      now: () => "2026-12-01",
      ...extra,
    }),
  }
}

test("validateBeforeImport: an unreadable zip is not validated, nothing stored", async () => {
  const h = harness()
  const check = {
    valid: false,
    errors: ["Failed to read ZIP file: End of central directory not found"],
    warnings: [],
    files: [],
  }
  const result = await flow.validateBeforeImport(h.options({ zipCheck: async () => check }))
  assert.equal(result.kind, "unreadable")
  assert.equal(
    result.message,
    "Validation failed:\nFailed to read ZIP file: End of central directory not found",
  )
  assert.deepEqual(h.events, [])
  assert.deepEqual(h.stored, [])
})

test("validateBeforeImport: no stops.txt is validated and stored, not imported", async () => {
  const h = harness()
  const check = zipCheck({ valid: false, errors: ["Missing required file: stops.txt"], files: [] })
  let checks = 0
  const pending = flow.validateBeforeImport(
    h.options({
      zipCheck: async () => {
        checks++
        return check
      },
    }),
  )
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(h.runs.length, 1)
  // The runner gets the zip check's result: the zip is not read twice.
  assert.equal(h.runs[0].zipCheck, check)
  const outcome = complete({ errors: 1, warnings: 0, infos: 0 }, [])
  h.runs[0].finish(outcome)
  const result = await pending
  assert.equal(result.kind, "invalid")
  assert.equal(result.message, "Validation failed:\nMissing required file: stops.txt")
  assert.equal(result.stored.outcome, outcome)
  assert.deepEqual(h.stored, [{ version: 1, label: "bart-ok.zip", outcome }])
  assert.equal(checks, 1)
})

test("validateBeforeImport: a valid feed is validated first, stored, then imported", async () => {
  const h = harness()
  const check = zipCheck()
  let checks = 0
  const pending = flow.validateBeforeImport(
    h.options({
      zipCheck: async () => {
        checks++
        return check
      },
    }),
  )
  await new Promise((resolve) => setImmediate(resolve))
  const outcome = complete({ errors: 0, warnings: 146, infos: 45 })
  h.runs[0].finish(outcome)
  const result = await pending
  assert.equal(result.kind, "import")
  assert.equal(result.zipCheck, check)
  assert.deepEqual(result.stored, { version: 1, label: "bart-ok.zip", outcome })
  assert.deepEqual(h.stored, [result.stored])
  assert.equal("skipped" in h.stored[0], false)
  assert.deepEqual(h.events, ["validating", "validate started", "stored"])
  assert.equal(checks, 1)
})

test("validateBeforeImport: Skip stops the validation, stores it skipped, then imports", async () => {
  const h = harness()
  const skip = new AbortController()
  const pending = flow.validateBeforeImport(h.options({ skipSignal: skip.signal }))
  await new Promise((resolve) => setImmediate(resolve))
  skip.abort()
  const result = await pending
  assert.equal(result.kind, "import")
  assert.equal(h.runs[0].signal.aborted, true)
  assert.equal(h.stored.length, 1)
  assert.equal(h.stored[0].skipped, true)
  assert.equal(h.stored[0].outcome.status, "cancelled")
  assert.equal(result.stored, h.stored[0])
  // The import starts only after the validation database is gone and the outcome stored.
  assert.deepEqual(h.events.slice(-2), ["validation database gone", "stored"])
})

test("validateBeforeImport: Skip before the validation starts still stores it skipped", async () => {
  const h = harness()
  const skip = new AbortController()
  skip.abort()
  const result = await flow.validateBeforeImport(h.options({ skipSignal: skip.signal }))
  assert.equal(result.kind, "import")
  assert.equal(h.runs.length, 0)
  assert.equal(h.stored[0].skipped, true)
})

test("validateBeforeImport: Skip after a finished validation keeps the real outcome", async () => {
  const h = harness()
  const skip = new AbortController()
  const pending = flow.validateBeforeImport(h.options({ skipSignal: skip.signal }))
  await new Promise((resolve) => setImmediate(resolve))
  const outcome = complete({ errors: 0, warnings: 1, infos: 0 })
  h.runs[0].finish(outcome)
  const result = await pending
  skip.abort()
  assert.equal(result.stored.outcome, outcome)
  assert.equal("skipped" in result.stored, false)
})

test("validateBeforeImport: Cancel stores nothing and stops", async () => {
  const h = harness()
  const cancel = new AbortController()
  const pending = flow.validateBeforeImport(h.options({ signal: cancel.signal }))
  await new Promise((resolve) => setImmediate(resolve))
  cancel.abort()
  assert.deepEqual(await pending, { kind: "cancelled" })
  assert.equal(h.runs[0].signal.aborted, true)
  assert.deepEqual(h.stored, [])
  // Before the zip check ends: no validation at all.
  const early = harness()
  const abort = new AbortController()
  const result = await flow.validateBeforeImport(
    early.options({
      signal: abort.signal,
      zipCheck: async () => {
        abort.abort()
        return zipCheck()
      },
    }),
  )
  assert.deepEqual(result, { kind: "cancelled" })
  assert.equal(early.runs.length, 0)
  assert.deepEqual(early.stored, [])
})

test("validateBeforeImport: an outcome other than complete is stored and does not block the import", async () => {
  for (const status of ["too-large", "unavailable", "out-of-memory", "failed"]) {
    const h = harness()
    const pending = flow.validateBeforeImport(h.options())
    await new Promise((resolve) => setImmediate(resolve))
    const outcome = problem(status, { detail: "x", fileName: "stop_times.txt" })
    h.runs[0].finish(outcome)
    const result = await pending
    assert.equal(result.kind, "import", status)
    assert.deepEqual(h.stored, [{ version: 1, label: "bart-ok.zip", outcome }], status)
  }
})

test("validateBeforeImport: a runner that throws is stored as a failed validation, import goes on", async () => {
  const h = harness()
  const result = await flow.validateBeforeImport(
    h.options({
      validate: async () => {
        throw new Error("Could not load the gtfs extension")
      },
    }),
  )
  assert.equal(result.kind, "import")
  assert.equal(h.stored[0].outcome.status, "failed")
  assert.equal(h.stored[0].outcome.message, "Could not load the gtfs extension")
  assert.equal(h.stored[0].outcome.date, "2026-12-01")
})

test("the report dialog opens by itself once per failed import; Close keeps it closed", () => {
  const dialog = flow.createReportDialogState()
  assert.equal(dialog.isOpen, false)
  // No stored report: nothing to show, and the one automatic opening is not used up.
  assert.equal(dialog.autoOpen(false), false)
  assert.equal(dialog.isOpen, false)
  assert.equal(dialog.autoOpen(true), true)
  assert.equal(dialog.isOpen, true)
  // Close; a later failure of the same import does not reopen it.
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

test("the report dialog state tells its subscribers about every change", () => {
  const dialog = flow.createReportDialogState()
  const seen = []
  const unsubscribe = dialog.subscribe(() => seen.push(dialog.isOpen))
  dialog.autoOpen(true)
  dialog.setOpen(true)
  dialog.setOpen(false)
  dialog.newImport()
  unsubscribe()
  dialog.setOpen(true)
  assert.deepEqual(seen, [true, false])
})

test("a too-large report stored before the memory check (file size and limit) still reads", async () => {
  // Stored by the stop_times.txt size guard: sizeBytes/limitBytes are the file's size and limit.
  const old = stored(
    problem("too-large", {
      fileName: "stop_times.txt",
      sizeBytes: 808_900_000,
      limitBytes: 500_000_000,
    }),
  )
  // The memory refusal: estimatedBytes/budgetBytes.
  const memory = stored(
    problem("too-large", {
      fileName: "stop_times.txt",
      estimatedBytes: 4_408_060_000,
      budgetBytes: 3_500_000_000,
    }),
  )
  for (const value of [old, memory]) {
    const storage = fakeStorage(Infinity, { gtfs_validation_status: JSON.stringify(value) })
    const status = await loadStatus(storage)
    assert.deepEqual(status.getValidationStatus(), value)
    assert.equal(
      status.statusBadge(value).label,
      "Validation: too large to validate in the browser",
    )
  }
  // A too-large outcome with a non-number figure is not a stored report.
  for (const field of ["sizeBytes", "limitBytes", "estimatedBytes", "budgetBytes"]) {
    const bad = stored(problem("too-large", { fileName: "stop_times.txt", [field]: "1" }))
    const status = await loadStatus(
      fakeStorage(Infinity, { gtfs_validation_status: JSON.stringify(bad) }),
    )
    assert.equal(status.getValidationStatus(), null, field)
  }
})
