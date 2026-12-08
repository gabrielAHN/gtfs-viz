// The pure merge of a recheck into the stored validation (src/lib/gtfs-validation/recheckMerge.ts).
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
const result = await build({
  entryPoints: [`${src}/lib/gtfs-validation/recheckMerge.ts`],
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
})
const m = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
)

const notice = (code, severity, fields, extra = {}) => ({
  code,
  severity,
  filename: extra.filename ?? null,
  csvRowNumber: extra.csvRowNumber ?? null,
  notice: JSON.stringify(fields),
  ...(extra.rowKey ? { rowKey: extra.rowKey } : {}),
})

const close = (a, b) =>
  notice("stops_too_close", "WARNING", {
    csvRowNumber1: 2,
    stopId1: a,
    csvRowNumber2: 3,
    stopId2: b,
  })
const unknownColumn = notice("unknown_column", "INFO", { filename: "stops.txt", fieldName: "x" })
const expired = notice("expired_calendar", "WARNING", { csvRowNumber: 4, serviceId: "WKDY" })
const missingName = (id, row) =>
  notice(
    "missing_recommended_field",
    "WARNING",
    { filename: "stops.txt", csvRowNumber: row, fieldName: "stop_name" },
    { filename: "stops.txt", csvRowNumber: row, rowKey: { stop_id: id, parent_station: "" } },
  )

const stored = (notices) => {
  const summary = m.summarize(notices)
  return {
    version: 1,
    label: "bart.zip",
    skipped: undefined,
    outcome: {
      label: "bart.zip",
      date: "2026-12-01",
      status: "complete",
      mode: "statements",
      summary,
      counts: { errors: 0, warnings: 0, infos: 0 },
      notices,
    },
  }
}

test("replaces the notices about the affected entities and keeps the rest", () => {
  const before = stored([close("A", "B"), close("C", "D"), unknownColumn, expired])
  const frozen = JSON.stringify(before)
  const rows = [
    close("A", "E"),
    // about a context stop only: dropped
    close("C", "D"),
    // file-level artefact of the sub-feed: dropped
    notice("unknown_column", "INFO", { filename: "trips.txt", fieldName: "y" }),
    // about an entity outside A: dropped
    notice("expired_calendar", "WARNING", { csvRowNumber: 9, serviceId: "SAT" }),
  ]
  const after = m.applyRecheck(before, [{ kind: "stop", id: "A" }], rows)
  assert.equal(JSON.stringify(before), frozen, "stored is not mutated")
  const texts = after.outcome.notices.map((row) => `${row.code} ${row.notice} ${row.origin ?? ""}`)
  assert.deepEqual(texts, [
    `stops_too_close ${close("C", "D").notice} `,
    `unknown_column ${unknownColumn.notice} `,
    `expired_calendar ${expired.notice} `,
    `stops_too_close {"stopId1":"A","stopId2":"E"} edit`,
  ])
  const edited = after.outcome.notices.at(-1)
  assert.equal(edited.csvRowNumber, null)
  assert.deepEqual(after.outcome.summary, [
    { severity: "WARNING", code: "expired_calendar", totalNotices: 1 },
    { severity: "WARNING", code: "stops_too_close", totalNotices: 2 },
    { severity: "INFO", code: "unknown_column", totalNotices: 1 },
  ])
  assert.deepEqual(after.outcome.counts, { errors: 0, warnings: 3, infos: 1 })
  assert.equal(after.label, "bart.zip")
  assert.equal(after.outcome.date, "2026-12-01")
})

test("a notice gone after the edit is dropped and its code leaves the summary", () => {
  const before = stored([close("A", "B"), expired])
  const after = m.applyRecheck(before, [{ kind: "stop", id: "B" }], [])
  assert.deepEqual(
    after.outcome.notices.map((row) => row.code),
    ["expired_calendar"],
  )
  assert.deepEqual(after.outcome.summary, [
    { severity: "WARNING", code: "expired_calendar", totalNotices: 1 },
  ])
})

test("row-level notices match by their row key; every row-number key is removed", () => {
  const before = stored([missingName("S1", 2), missingName("S2", 3)])
  const rows = [
    {
      ...notice(
        "fast_travel_between_consecutive_stops",
        "WARNING",
        {
          tripId: "T1",
          csvRowNumber1: 5,
          csvRowNumber2: 6,
          stopId1: "S1",
          stopTimeCsvRowNumber: 3,
        },
        { filename: "stop_times.txt" },
      ),
    },
    missingName("S1", 7),
  ]
  const after = m.applyRecheck(
    before,
    [
      { kind: "stop", id: "S1" },
      { kind: "trip", id: "T1" },
    ],
    rows,
  )
  const byCode = after.outcome.notices.map((row) => [row.code, JSON.parse(row.notice), row.rowKey])
  assert.deepEqual(byCode, [
    [
      "missing_recommended_field",
      { filename: "stops.txt", csvRowNumber: 3, fieldName: "stop_name" },
      { stop_id: "S2", parent_station: "" },
    ],
    ["fast_travel_between_consecutive_stops", { tripId: "T1", stopId1: "S1" }, undefined],
    [
      "missing_recommended_field",
      { filename: "stops.txt", fieldName: "stop_name" },
      { stop_id: "S1", parent_station: "" },
    ],
  ])
  assert.ok(after.outcome.notices.slice(1).every((row) => row.origin === "edit"))
  assert.ok(after.outcome.notices.slice(1).every((row) => row.csvRowNumber === null))
})

test("leaves a stored validation without notices as it is", () => {
  const before = stored([close("A", "B")])
  const dropped = { ...before, outcome: { ...before.outcome, notices: null } }
  assert.equal(m.applyRecheck(dropped, [{ kind: "stop", id: "A" }], [close("A", "B")]), dropped)
  const failed = {
    ...before,
    outcome: { label: "x", date: "d", status: "failed", message: "m", detail: "d" },
  }
  assert.equal(m.applyRecheck(failed, [{ kind: "stop", id: "A" }], []), failed)
})

test("stripRowNumbers keeps other keys in order and leaves non-JSON text alone", () => {
  assert.equal(
    m.stripRowNumbers('{"a":1,"csvRowNumber":2,"prevCsvRowNumber":3,"b":"x"}'),
    '{"a":1,"b":"x"}',
  )
  assert.equal(m.stripRowNumbers("not json"), "not json")
})

test("replaceAllNotices keeps the stored rows a full validation repeats and adds the rest", () => {
  const before = stored([close("A", "B"), unknownColumn, expired])
  const frozen = JSON.stringify(before)
  const rows = [
    // the same notice at other row numbers: the stored one stays
    notice("stops_too_close", "WARNING", {
      csvRowNumber1: 7,
      stopId1: "A",
      csvRowNumber2: 8,
      stopId2: "B",
    }),
    unknownColumn,
    notice("invalid_color", "ERROR", { filename: "routes.txt", csvRowNumber: 3, fieldName: "x" }),
  ]
  const after = m.replaceAllNotices(before, rows)
  assert.equal(JSON.stringify(before), frozen, "stored is not mutated")
  assert.deepEqual(
    after.outcome.notices.map((row) => [row.code, row.origin ?? "", row.csvRowNumber]),
    [
      ["stops_too_close", "", null],
      ["unknown_column", "", null],
      ["invalid_color", "edit", null],
    ],
  )
  assert.equal(after.outcome.notices[0], before.outcome.notices[0])
  assert.doesNotMatch(after.outcome.notices[2].notice, /csvRowNumber/)
  assert.deepEqual(after.outcome.counts, { errors: 1, warnings: 1, infos: 1 })
})
