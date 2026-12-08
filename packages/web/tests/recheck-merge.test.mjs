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
    // the same fields as S1's stored notice, about another row: not S1's notice found again
    missingName("S3", 7),
  ]
  const after = m.applyRecheck(
    before,
    [
      { kind: "stop", id: "S1" },
      { kind: "stop", id: "S3" },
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
      { stop_id: "S3", parent_station: "" },
    ],
  ])
  assert.ok(after.outcome.notices.slice(1).every((row) => row.origin === "edit"))
  assert.ok(after.outcome.notices.slice(1).every((row) => row.csvRowNumber === null))
})

test("a notice the recheck finds again unchanged keeps its row number and is not marked Edited", () => {
  const before = stored([missingName("S1", 2), close("A", "B"), close("A", "B"), expired])
  const rows = [
    // S1's notice again, at the sub-feed's row number
    missingName("S1", 9),
    // one of the two identical stored notices: the other one goes
    close("A", "B"),
    close("A", "C"),
  ]
  const after = m.applyRecheck(
    before,
    [
      { kind: "stop", id: "S1" },
      { kind: "stop", id: "A" },
    ],
    rows,
  )
  assert.deepEqual(
    after.outcome.notices.map((row) => [row.code, row.origin ?? "", row.csvRowNumber]),
    [
      ["missing_recommended_field", "", 2],
      ["stops_too_close", "", null],
      ["expired_calendar", "", null],
      ["stops_too_close", "edit", null],
    ],
  )
  assert.equal(after.outcome.notices[0], before.outcome.notices[0])
  assert.equal(after.outcome.notices[1], before.outcome.notices[1])
  assert.deepEqual(JSON.parse(after.outcome.notices[3].notice), { stopId1: "A", stopId2: "C" })
  assert.deepEqual(after.outcome.counts, { errors: 0, warnings: 4, infos: 0 })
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

// The import reads a row key only for notices whose fields do not name their entity, and leaves
// empty values out; a recheck reads every key column of every row-level notice's row.
const sameDesc = (id, row, extra = {}) =>
  notice(
    "same_name_and_description_for_stop",
    "WARNING",
    { csvRowNumber: row, stopId: id, stopDesc: "Lake Merritt" },
    { filename: "stops.txt", csvRowNumber: row, ...extra },
  )

test("a notice is found again whichever of its row's columns were read", () => {
  const before = stored([
    sameDesc("LAKE_1", 40),
    notice(
      "missing_recommended_field",
      "WARNING",
      { filename: "stops.txt", csvRowNumber: 9, fieldName: "stop_name" },
      { filename: "stops.txt", csvRowNumber: 9, rowKey: { stop_id: "S1" } },
    ),
  ])
  const rows = [
    sameDesc("LAKE_1", 3, { rowKey: { stop_id: "LAKE_1", parent_station: "LAKE" } }),
    missingName("S1", 4),
  ]
  const after = m.applyRecheck(
    before,
    [
      { kind: "stop", id: "LAKE_1" },
      { kind: "stop", id: "S1" },
    ],
    rows,
  )
  assert.equal(after.outcome.notices.length, 2)
  assert.equal(after.outcome.notices[0], before.outcome.notices[0])
  assert.equal(after.outcome.notices[1], before.outcome.notices[1])
  assert.equal(
    after.outcome.notices.some((row) => row.origin === "edit"),
    false,
  )
})

test("replaceAllNotices tells apart notices that differ only in their row", () => {
  // S1's name was fixed: a full validation finds only S2's missing name, with the same fields.
  const before = stored([missingName("S1", 2), missingName("S2", 3)])
  const after = m.replaceAllNotices(before, [missingName("S2", 5)])
  assert.equal(after.outcome.notices.length, 1)
  assert.equal(after.outcome.notices[0], before.outcome.notices[1])
  assert.deepEqual(after.outcome.notices[0].rowKey, { stop_id: "S2", parent_station: "" })
})
