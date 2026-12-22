// What the app shows for a selection (src/lib/gtfs-validation/subjectStatus.ts): the state for each
// case, the notices and counts of a trip, stop, station with its parts or route, the grouping, the
// status text, and the index of a big notice list being built once. The hook is the pure functions
// bound to the stored validation, so these are the logic.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))

const reactStub = {
  name: "react-stub",
  setup(builder) {
    builder.onResolve({ filter: /^react$/ }, () => ({ path: "react", namespace: "react-stub" }))
    builder.onLoad({ filter: /.*/, namespace: "react-stub" }, () => ({
      contents:
        "export const useSyncExternalStore = (subscribe, get) => get()\nexport const useMemo = (make) => make()",
      loader: "js",
    }))
  },
}

const result = await build({
  stdin: {
    contents: `export * from "./subjectStatus"\nexport { noticeFields, entityKey } from "./entities"\n`,
    resolveDir: `${src}/lib/gtfs-validation`,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
  plugins: [reactStub],
})
const s = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
)

const notice = (code, severity, fields, filename = null, csvRowNumber = null, rowKey) => ({
  code,
  severity,
  filename,
  csvRowNumber,
  notice: JSON.stringify(fields),
  ...(rowKey ? { rowKey } : {}),
})

const NOTICES = [
  notice("stops_too_close", "WARNING", { stopId1: "A", stopId2: "B", distanceMeters: 0.4 }),
  notice("stop_without_stop_time", "INFO", { stopId: "A" }),
  notice("trip_headsign_matches_intermediate_stop", "INFO", { tripId: "T1" }),
  notice("expired_calendar", "WARNING", { serviceId: "WKDY" }),
  notice("route_color_contrast", "WARNING", { routeId: "R1" }),
  // A row-level notice resolved to its row's trip.
  notice("invalid_integer", "ERROR", { fieldName: "x" }, "trips.txt", 5, { trip_id: "T1" }),
  // A row-level notice whose row could not be resolved, and a file-level one: about nothing.
  notice("invalid_url", "WARNING", { fieldName: "stop_url" }, "stops.txt", 9),
  notice("unknown_column", "INFO", { filename: "stops.txt", fieldName: "x" }),
]

const complete = (notices = NOTICES) => ({
  label: "bart-ok.zip",
  date: "2026-12-01",
  status: "complete",
  mode: "statements",
  summary: [],
  counts: { errors: 1, warnings: 4, infos: 3 },
  notices,
})
const stored = (outcome, extra = {}) => ({ version: 1, label: "bart-ok.zip", outcome, ...extra })
const problem = (status) => ({
  label: "bart-ok.zip",
  date: "2026-12-01",
  status,
  message: `${status} message`,
})

const stop = (id) => ({ kind: "stop", id })
const trip = (id) => ({ kind: "trip", id })
const route = (id) => ({ kind: "route", id })

test("not-validated: nothing stored, a CLI launch, skipped, or an outcome that is not complete", () => {
  const unvalidated = {
    state: "not-validated",
    notices: [],
    counts: { errors: 0, warnings: 0, infos: 0 },
  }
  assert.deepEqual(s.subjectNotices(null, [stop("A")]), unvalidated)
  assert.deepEqual(s.subjectNotices(stored(complete()), [stop("A")], true), unvalidated)
  assert.deepEqual(
    s.subjectNotices(stored(problem("cancelled"), { skipped: true }), [stop("A")]),
    unvalidated,
  )
  for (const status of ["too-large", "unavailable", "out-of-memory", "cancelled", "failed"]) {
    assert.equal(
      s.subjectNotices(stored(problem(status)), [stop("A")]).state,
      "not-validated",
      status,
    )
  }
  // A skipped value that still carries a complete outcome (earlier builds) is not validated either.
  assert.equal(
    s.subjectNotices(stored(complete(), { skipped: true }), [stop("A")]).state,
    "not-validated",
  )
  assert.equal(s.subjectStatusText(unvalidated), null)
})

test("unavailable: complete, but the notices were not kept after reloading", () => {
  const value = stored({ ...complete(null) }, { noticesDropped: true })
  const found = s.subjectNotices(value, [stop("A")])
  assert.equal(found.state, "unavailable")
  assert.deepEqual(found.notices, [])
  assert.equal(s.subjectStatusText(found), "Validation: details not kept after reloading the page")
})

test("ok: no notices about these subjects", () => {
  const found = s.subjectNotices(stored(complete()), [stop("Z"), trip("T9")])
  assert.deepEqual(found, {
    state: "ok",
    notices: [],
    counts: { errors: 0, warnings: 0, infos: 0 },
  })
  assert.equal(s.subjectStatusText(found), "Validation: no issues")
  // A complete validation with an empty notice list is ok for everything, and so is no subject.
  assert.equal(s.subjectNotices(stored(complete([])), [stop("A")]).state, "ok")
  assert.equal(s.subjectNotices(stored(complete()), []).state, "ok")
})

test("issues: a stop's notices and counts, with the other stops a notice is about", () => {
  const found = s.subjectNotices(stored(complete()), [stop("A")])
  assert.equal(found.state, "issues")
  assert.deepEqual(
    found.notices.map((n) => n.code),
    ["stops_too_close", "stop_without_stop_time"],
  )
  assert.deepEqual(found.counts, { errors: 0, warnings: 1, infos: 1 })
  assert.equal(s.subjectStatusText(found), "Validation: 1 warning, 1 info")
  assert.equal(s.otherSubjectText(found.notices[0], stop("A")), "with stop B")
  assert.equal(s.otherSubjectText(found.notices[0], stop("B")), "with stop A")
  assert.equal(s.otherSubjectText(found.notices[1], stop("A")), null)
})

test("a trip's notices include the row-level notice resolved to its row", () => {
  const found = s.subjectNotices(stored(complete()), [trip("T1")])
  assert.deepEqual(
    found.notices.map((n) => n.code),
    ["trip_headsign_matches_intermediate_stop", "invalid_integer"],
  )
  assert.deepEqual(found.counts, { errors: 1, warnings: 0, infos: 1 })
  assert.equal(s.subjectStatusText(found), "Validation: 1 error, 1 info")
})

test("a route's notices", () => {
  const found = s.subjectNotices(stored(complete()), [route("R1")])
  assert.deepEqual(
    found.notices.map((n) => n.code),
    ["route_color_contrast"],
  )
  assert.equal(s.subjectStatusText(found), "Validation: 1 warning")
})

test("a notice about several of the subjects is counted once; the order is the report's", () => {
  const found = s.subjectNotices(stored(complete()), [stop("B"), stop("A")])
  assert.deepEqual(
    found.notices.map((n) => n.code),
    ["stops_too_close", "stop_without_stop_time"],
  )
  assert.deepEqual(found.counts, { errors: 0, warnings: 1, infos: 1 })
})

test("counts text: every part but the zero ones, with plurals", () => {
  const text = (errors, warnings, infos) => s.countsText({ errors, warnings, infos })
  assert.equal(text(1, 2, 3), "1 error, 2 warnings, 3 infos")
  assert.equal(text(0, 2, 0), "2 warnings")
  assert.equal(text(3, 0, 1), "3 errors, 1 info")
  assert.equal(text(0, 0, 1), "1 info")
  assert.equal(text(1234, 0, 0), "1,234 errors")
})

test("a station's parts and pathways each get their own notices, subjects without any left out", () => {
  const notices = [
    notice("stops_too_close", "WARNING", { stopId1: "STN", stopId2: "STN-P1" }),
    notice("pathway_loop", "ERROR", { pathwayId: "pw1" }),
    notice("missing_stop_name", "ERROR", { stopId: "STN-P2" }),
    notice("unused_station", "INFO", { stopId: "OTHER" }),
  ]
  const value = stored(complete(notices))
  const refs = [
    stop("STN"),
    stop("STN-P1"),
    stop("STN-P2"),
    stop("STN-P3"),
    { kind: "pathway", id: "pw1" },
    { kind: "pathway", id: "pw2" },
  ]
  const whole = s.subjectNotices(value, refs)
  assert.equal(whole.state, "issues")
  assert.deepEqual(whole.counts, { errors: 2, warnings: 1, infos: 0 })
  assert.equal(s.subjectStatusText(whole), "Validation: 2 errors, 1 warning")
  const groups = s.groupSubjectNotices(value, refs)
  assert.deepEqual(
    groups.map((group) => [s.entityKey(group.ref), group.notices.map((n) => n.code)]),
    [
      ["stop:STN", ["stops_too_close"]],
      ["stop:STN-P1", ["stops_too_close"]],
      ["stop:STN-P2", ["missing_stop_name"]],
      ["pathway:pw1", ["pathway_loop"]],
    ],
  )
  // The station alone, and a part alone.
  assert.equal(s.subjectNotices(value, [stop("STN-P3")]).state, "ok")
})

test("the index is built once per stored value, not per selection", () => {
  const many = Array.from({ length: 100_000 }, (_, index) =>
    notice("stop_without_stop_time", index % 3 === 0 ? "WARNING" : "INFO", {
      stopId: `S${index % 20_000}`,
    }),
  )
  const value = stored(complete(many))
  const started = performance.now()
  const index = s.subjectIndex(value)
  const built = performance.now() - started
  assert.equal(index.size, 20_000)
  assert.equal(s.subjectIndex(value), index, "the same index for the same stored value")
  const selecting = performance.now()
  for (let at = 0; at < 2000; at++) {
    const found = s.subjectNotices(value, [stop(`S${at}`)])
    assert.equal(found.notices.length, 5)
  }
  const selected = performance.now() - selecting
  assert.equal(s.subjectIndex(value), index)
  assert.ok(
    selected < Math.max(1000, built * 4),
    `2,000 selections took ${selected} ms (build ${built} ms)`,
  )
  // A new stored value (a recheck) is a new index; the old one is untouched.
  const next = { ...value, outcome: { ...value.outcome, notices: many.slice(0, 10) } }
  assert.notEqual(s.subjectIndex(next), index)
  assert.equal(s.subjectIndex(value), index)
  // Nothing to index when not validated or the notices are gone.
  assert.equal(s.subjectIndex(null), null)
  assert.equal(s.subjectIndex(stored(problem("failed"))), null)
  assert.equal(s.subjectIndex(stored(complete(null))), null)
})

test("a notice's Validation page link opens the whole report on its code and row; all of them, the subject", () => {
  assert.deepEqual(s.validationPageSearch(stop("A")), { subject: "stop:A" })
  assert.deepEqual(s.validationPageSearch(trip("T1"), "invalid_integer"), {
    code: "invalid_integer",
  })
  assert.deepEqual(s.validationPageSearch(trip("T1"), "invalid_integer", "1342rr2"), {
    code: "invalid_integer",
    notice: "1342rr2",
  })
  // A key never goes without its code.
  assert.deepEqual(s.validationPageSearch(trip("T1"), undefined, "1342rr2"), { subject: "trip:T1" })
  assert.equal(s.MAX_LISTED_NOTICES, 10)
})
