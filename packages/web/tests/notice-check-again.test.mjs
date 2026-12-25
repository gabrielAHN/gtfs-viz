// Check again, on the page a notice's Open link lands on (src/lib/gtfs-validation/recheck.ts
// recheckSubjects, subjectSeeds): it validates the notice's subjects again and merges the result as
// a save's recheck does. A notice found again is kept as it was (same key, not marked Edited), a
// notice no longer found goes, the notices about other entities stay, and a failed check keeps the
// notices and says why.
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
      export { getValidationStatus, setValidationStatus } from "./status"
      export { getRecheckState } from "./recheckState"
      export { noticeKey } from "./noticeKey"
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

const close = (a, b, row = null) => ({
  code: "stops_too_close",
  severity: "WARNING",
  filename: "stops.txt",
  csvRowNumber: row,
  notice: JSON.stringify({ stopId1: a, stopId2: b }),
})

const complete = (notices) => ({
  label: "bart.zip",
  date: "2026-12-01",
  status: "complete",
  mode: "statements",
  summary: notices.length
    ? [{ severity: "WARNING", code: "stops_too_close", totalNotices: notices.length }]
    : [],
  counts: { errors: 0, warnings: notices.length, infos: 0 },
  notices,
})

const stored = (notices, extra = {}) => ({
  version: 1,
  label: "bart.zip",
  outcome: complete(notices),
  ...extra,
})

const linked = close("A", "B", 7)
const other = close("C", "D", 9)
const subjectsOf = [
  { kind: "stop", id: "A" },
  { kind: "stop", id: "B" },
]

test("subjectSeeds: a notice's subjects as the seeds of a save's recheck", () => {
  assert.deepEqual(
    m.subjectSeeds([
      { kind: "stop", id: "A" },
      { kind: "trip", id: "T1" },
      { kind: "stop", id: "B" },
      { kind: "service", id: "WK" },
      { kind: "pathway", id: "PW" },
    ]),
    { stops: ["A", "B"], trips: ["T1"], services: ["WK"], pathways: ["PW"] },
  )
  assert.deepEqual(m.subjectSeeds([]), {})
})

test("a notice the check finds again stays as it was; the others stay", async () => {
  m.setValidationStatus(stored([linked, other]))
  const files = []
  m.configureRecheckRunner(async (label, sub) => {
    files.push(sub)
    return complete([close("A", "B")])
  })
  await m.recheckSubjects(conn, subjectsOf)
  const after = m.getValidationStatus()
  assert.equal(files.length, 1, "one recheck ran")
  assert.deepEqual(after.outcome.notices, [linked, other])
  assert.equal(m.noticeKey(after.outcome.notices[0]), m.noticeKey(linked), "same key")
  assert.equal("outdated" in after, false)
  assert.deepEqual(m.getRecheckState(), { running: 0, trials: 0, lastError: null })
})

test("a notice the check no longer finds goes; the notices about other stops stay", async () => {
  m.setValidationStatus(stored([linked, other]))
  m.configureRecheckRunner(async () => complete([]))
  await m.recheckSubjects(conn, subjectsOf)
  const after = m.getValidationStatus()
  assert.deepEqual(after.outcome.notices, [other])
  assert.deepEqual(after.outcome.counts, { errors: 0, warnings: 1, infos: 0 })
})

test("found again with other values: the stored one goes, the new one is marked Edited", async () => {
  m.setValidationStatus(stored([linked]))
  m.configureRecheckRunner(async () => complete([close("A", "B2")]))
  // B2 is not a subject of the check: the recheck's notice about A is kept, about A and B2.
  await m.recheckSubjects(conn, subjectsOf)
  const notices = m.getValidationStatus().outcome.notices
  assert.deepEqual(
    notices.map((row) => [JSON.parse(row.notice), row.origin, row.csvRowNumber]),
    [[{ stopId1: "A", stopId2: "B2" }, "edit", null]],
  )
  assert.notEqual(m.noticeKey(notices[0]), m.noticeKey(linked))
})

test("a failed check keeps the notices, marks the report out of date and says why", async () => {
  m.setValidationStatus(stored([linked]))
  m.configureRecheckRunner(async () => ({
    label: "bart.zip",
    date: "2026-12-01",
    status: "failed",
    message: "Out of memory",
    detail: "",
  }))
  await m.recheckSubjects(conn, subjectsOf)
  const after = m.getValidationStatus()
  assert.deepEqual(after.outcome.notices, [linked])
  assert.deepEqual(after.outdated, { reason: "Rechecking an edit failed: Out of memory" })
  assert.deepEqual(m.getRecheckState(), { running: 0, trials: 0, lastError: "Out of memory" })
})

test("nothing to check: no connection, no subjects, or a report that cannot be rechecked", async () => {
  let runs = 0
  m.configureRecheckRunner(async () => {
    runs += 1
    return complete([])
  })
  m.setValidationStatus(stored([linked]))
  await m.recheckSubjects(null, subjectsOf)
  await m.recheckSubjects(conn, [])
  m.setValidationStatus(stored([linked], { skipped: true }))
  await m.recheckSubjects(conn, subjectsOf)
  m.setValidationStatus(stored([linked], { noticesDropped: true }))
  await m.recheckSubjects(conn, subjectsOf)
  assert.equal(runs, 0)
})
