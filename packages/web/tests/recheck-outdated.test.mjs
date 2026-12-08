// A save whose recheck fails, or that the stored report cannot follow (its notices were not kept
// after a reload), marks the report out of date; Validate again (revalidateAll) validates the whole
// edited feed and clears the mark (src/lib/gtfs-validation/recheck.ts, status.ts, recheckMerge.ts).
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))

// React is only needed for the hooks; a stub keeps the bundle small.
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

const result = await build({
  stdin: {
    contents: `
      export * from "./recheck"
      export { getValidationStatus, setValidationStatus, statusBadge, isStoredValidation } from "./status"
      export { getRecheckState } from "./recheckState"
    `,
    resolveDir: `${src}/lib/gtfs-validation`,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
  plugins: [reactStub],
  define: { "import.meta.env": JSON.stringify({ DEV: false }) },
})

const items = new Map()
globalThis.sessionStorage = {
  getItem: (key) => (items.has(key) ? items.get(key) : null),
  setItem: (key, value) => items.set(key, String(value)),
  removeItem: (key) => items.delete(key),
}
const m = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
)

// A database without GTFS tables: the sub-feed is empty and the runner decides the outcome.
const conn = { query: async () => ({ toArray: () => [] }) }

const close = (a, b) => ({
  code: "stops_too_close",
  severity: "WARNING",
  filename: null,
  csvRowNumber: null,
  notice: JSON.stringify({ stopId1: a, stopId2: b }),
})

const complete = (notices) => {
  const warnings = (notices ?? []).length
  return {
    label: "bart.zip",
    date: "2026-12-01",
    status: "complete",
    mode: "statements",
    summary: warnings
      ? [{ severity: "WARNING", code: "stops_too_close", totalNotices: warnings }]
      : [],
    counts: { errors: 0, warnings, infos: 0 },
    notices,
  }
}

const stored = (notices, extra = {}) => ({
  version: 1,
  label: "bart.zip",
  outcome: complete(notices),
  ...extra,
})

const failed = (message) => async () => ({
  label: "bart.zip",
  date: "2026-12-01",
  status: "failed",
  message,
  detail: "",
})

const kept = () => JSON.parse(items.get("gtfs_validation_status"))

const save = async (seeds) => {
  const pending = await m.recheckBefore(conn, seeds)
  await m.recheckAfterSave(pending)
  await m.rechecksIdle()
  return pending
}

test("a failed recheck keeps the notices and marks the report out of date", async () => {
  m.setValidationStatus(stored([close("A", "B")]))
  m.configureRecheckRunner(failed("Out of memory"))
  const pending = await save({ stops: ["A"] })
  assert.notEqual(pending.epoch, null)
  const after = m.getValidationStatus()
  assert.deepEqual(after.outdated, { reason: "Rechecking an edit failed: Out of memory" })
  assert.deepEqual(after.outcome.notices, [close("A", "B")])
  assert.deepEqual(kept().outdated, after.outdated)
  assert.equal(m.statusBadge(after).label, "Validation: 0 errors, 1 warning (may be out of date)")
  assert.deepEqual(m.getRecheckState(), { running: 0, lastError: "Out of memory" })
})

test("later rechecks keep the mark; Validate again validates the whole feed and clears it", async () => {
  const calls = []
  m.configureRecheckRunner(async (label, files, date) => {
    calls.push({ label, date })
    return complete([])
  })
  await save({ stops: ["B"] })
  // The recheck about B replaced the notices about B, but the failed edit's may still be stale.
  assert.deepEqual(m.getValidationStatus().outcome.notices, [])
  assert.equal(m.getValidationStatus().outdated.reason, "Rechecking an edit failed: Out of memory")

  m.configureRecheckRunner(async (label, files, date) => {
    calls.push({ label, date })
    return complete([close("A", "C")])
  })
  await m.revalidateAll(conn)
  const after = m.getValidationStatus()
  assert.equal("outdated" in after, false)
  assert.equal("outdated" in kept(), false)
  assert.deepEqual(
    after.outcome.notices.map((row) => [row.code, JSON.parse(row.notice), row.origin]),
    [["stops_too_close", { stopId1: "A", stopId2: "C" }, "edit"]],
  )
  assert.equal(m.statusBadge(after).label, "Validation: 0 errors, 1 warning")
  assert.deepEqual(calls.at(-1), { label: "bart.zip", date: "2026-12-01" })
  assert.equal(m.getRecheckState().running, 0)
})

test("a failed Validate again keeps the report out of date, with its reason", async () => {
  m.setValidationStatus(stored([close("A", "B")], { outdated: { reason: "earlier" } }))
  m.configureRecheckRunner(failed("Worker terminated"))
  await m.revalidateAll(conn)
  const after = m.getValidationStatus()
  assert.deepEqual(after.outdated, {
    reason: "Validating the edited feed failed: Worker terminated",
  })
  assert.deepEqual(after.outcome.notices, [close("A", "B")])
})

test("a save the report cannot follow (notices not kept after a reload) marks it out of date", async () => {
  m.setValidationStatus(stored(null, { noticesDropped: true }))
  m.getValidationStatus().outcome.counts.warnings = 1
  m.configureRecheckRunner(async () => {
    throw new Error("a report without notices is never rechecked")
  })
  const pending = await save({ stops: ["A"] })
  assert.equal(pending.epoch, null)
  const marked = m.getValidationStatus()
  assert.deepEqual(marked.outdated, { reason: m.NOTICES_NOT_KEPT_REASON })
  assert.equal(marked.outcome.notices, null)

  // Validate again rebuilds the notices from the whole edited feed.
  m.configureRecheckRunner(async () => complete([close("A", "B")]))
  await m.revalidateAll(conn)
  const after = m.getValidationStatus()
  assert.equal("outdated" in after, false)
  assert.equal("noticesDropped" in after, false)
  assert.equal(after.outcome.notices.length, 1)
  assert.deepEqual(after.outcome.counts, { errors: 0, warnings: 1, infos: 0 })
})

test("a new import while a recheck fails is left as it is", async () => {
  m.setValidationStatus(stored([close("A", "B")]))
  const imported = stored([close("X", "Y")])
  m.configureRecheckRunner(async () => {
    m.setValidationStatus(imported)
    return failed("gone")()
  })
  await save({ stops: ["A"] })
  assert.equal(m.getValidationStatus(), imported)
})

test("skipped or unvalidated datasets are never marked", async () => {
  m.configureRecheckRunner(failed("unused"))
  const skipped = stored([], { skipped: true })
  m.setValidationStatus(skipped)
  await save({ stops: ["A"] })
  await m.revalidateAll(conn)
  assert.equal(m.getValidationStatus(), skipped)
  m.setValidationStatus(null)
  await save({ stops: ["A"] })
  assert.equal(m.getValidationStatus(), null)
})

test("the stored shape check accepts the mark and rejects a malformed one", () => {
  assert.equal(m.isStoredValidation(stored([], { outdated: { reason: "x" } })), true)
  assert.equal(m.isStoredValidation(stored([], { outdated: "x" })), false)
  assert.equal(m.isStoredValidation(stored([], { outdated: {} })), false)
})
