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

// Notices on the rows of a trip, a shape or a service carry only their row number and fields, so
// two rows can have the same notice. Their rowKey is the import's (the validator's typed rows:
// stop_sequence 1, date 2026-12-24, empty values left out) or a recheck's (the CSV text).
const headsign = (row, rowKey) =>
  notice(
    "leading_or_trailing_whitespaces",
    "WARNING",
    {
      csvRowNumber: row,
      fieldName: "stop_headsign",
      fieldValue: "Downtown ",
      filename: "stop_times.txt",
    },
    { filename: "stop_times.txt", csvRowNumber: row, rowKey },
  )
const exception = (row, rowKey) =>
  notice(
    "unexpected_enum_value",
    "WARNING",
    {
      csvRowNumber: row,
      fieldName: "exception_type",
      fieldValue: "3",
      filename: "calendar_dates.txt",
    },
    { filename: "calendar_dates.txt", csvRowNumber: row, rowKey },
  )
const point = (row, rowKey) =>
  notice(
    "number_out_of_range",
    "ERROR",
    {
      csvRowNumber: row,
      fieldName: "shape_dist_traveled",
      fieldType: "float",
      fieldValue: -1,
      filename: "shapes.txt",
    },
    { filename: "shapes.txt", csvRowNumber: row, rowKey },
  )

test("a fixed stop time's notice goes and the trip's other row keeps its own", () => {
  // Imported rows 10 (stop A, sequence 1) and 11 (stop B, sequence 2) of trip T1 have the same
  // notice. Row 10 is fixed: the recheck of T1 finds row B's only (sub-feed row 3).
  const before = stored([
    headsign(10, { trip_id: "T1", stop_id: "A", stop_sequence: "1" }),
    headsign(11, { trip_id: "T1", stop_id: "B", stop_sequence: "2" }),
  ])
  const rows = [headsign(3, { trip_id: "T1", stop_id: "B", stop_sequence: "2" })]
  for (const after of [
    m.applyRecheck(before, [{ kind: "trip", id: "T1" }], rows),
    m.replaceAllNotices(before, rows),
  ]) {
    assert.equal(after.outcome.notices.length, 1)
    assert.equal(after.outcome.notices[0], before.outcome.notices[1])
  }
})

test("a fixed calendar date's or shape point's notice goes and the other row's stays", () => {
  const before = stored([
    exception(4, { service_id: "WKDY", date: "2026-12-24" }),
    exception(5, { service_id: "WKDY", date: "2026-12-25" }),
    point(7, { shape_id: "S1", shape_pt_sequence: "1" }),
    point(8, { shape_id: "S1", shape_pt_sequence: "2" }),
  ])
  const rows = [
    exception(3, { service_id: "WKDY", date: "20261225" }),
    point(3, { shape_id: "S1", shape_pt_sequence: "2" }),
  ]
  const after = m.applyRecheck(
    before,
    [
      { kind: "service", id: "WKDY" },
      { kind: "shape", id: "S1" },
    ],
    rows,
  )
  assert.deepEqual(after.outcome.notices, [before.outcome.notices[1], before.outcome.notices[3]])
})

test("the import's typed row keys and a recheck's CSV text name the same rows", () => {
  const before = stored([
    exception(4, { service_id: "WKDY", date: "2026-12-24" }),
    exception(5, { service_id: "WKDY", date: "2026-12-25" }),
    point(7, { shape_id: "S1", shape_pt_sequence: "1" }),
    point(8, { shape_id: "S1", shape_pt_sequence: "2" }),
    headsign(10, { trip_id: "T1", stop_id: "A", stop_sequence: "1" }),
  ])
  const rows = [
    exception(2, { service_id: "WKDY", date: "20261224" }),
    exception(3, { service_id: "WKDY", date: "20261225" }),
    point(2, { shape_id: "S1", shape_pt_sequence: "01" }),
    point(3, { shape_id: "S1", shape_pt_sequence: " 2" }),
    headsign(2, { trip_id: "T1", stop_id: "A ", stop_sequence: "001" }),
  ]
  const after = m.applyRecheck(
    before,
    [
      { kind: "service", id: "WKDY" },
      { kind: "shape", id: "S1" },
      { kind: "trip", id: "T1" },
    ],
    rows,
  )
  assert.equal(after.outcome.notices.length, 5)
  before.outcome.notices.forEach((row, i) => assert.equal(after.outcome.notices[i], row))
  assert.equal(
    after.outcome.notices.some((row) => row.origin === "edit"),
    false,
  )
})

test("a row the validator could not parse keeps its position as text on both sides", () => {
  // The import reads such a row's key from the CSV text, as a recheck does: a stop_sequence too
  // big for the validator's INTEGER or a date written with dashes stays as written.
  const before = stored([
    headsign(10, { trip_id: "T1", stop_id: "A", stop_sequence: "99999999999" }),
    headsign(11, { trip_id: "T1", stop_id: "A", stop_sequence: "999999999999999999999" }),
    exception(4, { service_id: "WKDY", date: "2026-12-24" }),
  ])
  const rows = [
    headsign(2, { trip_id: "T1", stop_id: "A", stop_sequence: "99999999999" }),
    headsign(3, { trip_id: "T1", stop_id: "A", stop_sequence: "999999999999999999999" }),
    exception(2, { service_id: "WKDY", date: "2026-12-24" }),
  ]
  const after = m.applyRecheck(
    before,
    [
      { kind: "trip", id: "T1" },
      { kind: "service", id: "WKDY" },
    ],
    rows,
  )
  assert.equal(after.outcome.notices.length, 3)
  before.outcome.notices.forEach((row, i) => assert.equal(after.outcome.notices[i], row))
  // Two sequences that only differ past a double's precision are two rows.
  const two = m.applyRecheck(
    stored([headsign(11, { trip_id: "T1", stop_id: "A", stop_sequence: "999999999999999999999" })]),
    [{ kind: "trip", id: "T1" }],
    [headsign(3, { trip_id: "T1", stop_id: "A", stop_sequence: "999999999999999999998" })],
  )
  assert.equal(two.outcome.notices.length, 1)
  assert.equal(two.outcome.notices[0].origin, "edit")
})

test("a notice whose fields name its trip is found again whether or not its row was read", () => {
  // The import reads no row key for a notice that names its own subjects; a recheck reads one for
  // every row-level notice.
  const timepoint = (row, extra = {}) =>
    notice(
      "stop_time_timepoint_without_times",
      "ERROR",
      { csvRowNumber: row, specifiedField: "arrival_time", stopSequence: 3, tripId: "T1" },
      { filename: "stop_times.txt", csvRowNumber: row, ...extra },
    )
  const before = stored([timepoint(12)])
  const rows = [timepoint(4, { rowKey: { trip_id: "T1", stop_id: "C", stop_sequence: "3" } })]
  const after = m.applyRecheck(before, [{ kind: "trip", id: "T1" }], rows)
  assert.equal(after.outcome.notices.length, 1)
  assert.equal(after.outcome.notices[0], before.outcome.notices[0])
})

test("notices only their row numbers tell apart: none is kept unless the recheck finds them all", () => {
  // Two stop times of trip T1 with the same flex pickup window: the notice names its trip, not
  // which of its stop times, so its row numbers alone tell the two apart.
  const window = (row) =>
    notice(
      "forbidden_continuous_pickup_drop_off",
      "ERROR",
      {
        endPickupDropOffWindow: "10:00:00",
        routeCsvRowNumber: 2,
        startPickupDropOffWindow: "08:00:00",
        stopTimeCsvRowNumber: row,
        tripId: "T1",
      },
      { filename: "stop_times.txt" },
    )
  const before = stored([window(10), window(11), unknownColumn])
  // One of the two is fixed and which one is unknown: neither stored notice stays (its row number
  // may be the fixed row's); the recheck's notice is added, without row numbers.
  for (const after of [
    m.applyRecheck(before, [{ kind: "trip", id: "T1" }], [window(3)]),
    m.replaceAllNotices(before, [window(3), unknownColumn]),
  ]) {
    const windows = after.outcome.notices.filter((row) => row.code === window(0).code)
    assert.equal(windows.length, 1)
    assert.equal(windows[0].origin, "edit")
    assert.equal(windows[0].csvRowNumber, null)
    assert.equal(JSON.parse(windows[0].notice).stopTimeCsvRowNumber, undefined)
    assert.equal(after.outcome.notices.includes(before.outcome.notices[2]), true)
    assert.equal(after.outcome.counts.errors, 1)
  }
  // Both found again: both stay as they were.
  const both = m.applyRecheck(before, [{ kind: "trip", id: "T1" }], [window(3), window(4)])
  assert.deepEqual(both.outcome.notices, before.outcome.notices)
  // One more than before: which one is new is unknown either, so all three are the recheck's.
  const more = m.applyRecheck(
    before,
    [{ kind: "trip", id: "T1" }],
    [window(3), window(4), window(5)],
  )
  assert.equal(more.outcome.notices.length, 3 + 1)
  assert.equal(more.outcome.notices.filter((row) => row.origin === "edit").length, 3)
  // A single one found again stays as it was.
  const one = stored([window(10)])
  const again = m.applyRecheck(one, [{ kind: "trip", id: "T1" }], [window(3)])
  assert.equal(again.outcome.notices[0], one.outcome.notices[0])
})

test("a composite key's duplicate_key follows the recheck of its trip, shape or service", () => {
  // The extension's shape (CompositeKey joined with ","): no csvRowNumber, so the import reads no
  // row key for it; its subject comes from fieldValue1.
  const dup = (filename, fieldName1, fieldValue1, oldRow, newRow) =>
    notice(
      "duplicate_key",
      "ERROR",
      {
        fieldName1,
        fieldValue1,
        filename,
        newCsvRowNumber: newRow,
        oldCsvRowNumber: oldRow,
      },
      { filename },
    )
  const stopTimes = (oldRow, newRow) =>
    dup("stop_times.txt", "trip_id,stop_sequence", "T1,3", oldRow, newRow)
  const trip = [{ kind: "trip", id: "T1" }]
  const before = stored([stopTimes(5, 6), unknownColumn])
  // An edit removes one of trip T1's two stop times with stop_sequence 3: the notice goes.
  const fixed = m.applyRecheck(before, trip, [])
  assert.deepEqual(fixed.outcome.notices, [unknownColumn])
  assert.equal(fixed.outcome.counts.errors, 0)
  // Another edit of the trip: the recheck finds it again, and it stays as it was.
  const kept = m.applyRecheck(before, trip, [stopTimes(2, 3)])
  assert.deepEqual(kept.outcome.notices, before.outcome.notices)
  // An edit that makes a duplicate: it is added, marked Edited, without row numbers.
  const made = m.applyRecheck(stored([unknownColumn]), trip, [stopTimes(2, 3)])
  const added = made.outcome.notices.filter((row) => row.code === "duplicate_key")
  assert.equal(added.length, 1)
  assert.equal(added[0].origin, "edit")
  assert.deepEqual(JSON.parse(added[0].notice), {
    fieldName1: "trip_id,stop_sequence",
    fieldValue1: "T1,3",
    filename: "stop_times.txt",
  })
  assert.equal(made.outcome.counts.errors, 1)
  // A recheck of another trip leaves it alone.
  const other = m.applyRecheck(before, [{ kind: "trip", id: "T2" }], [])
  assert.deepEqual(other.outcome.notices, before.outcome.notices)
  // Shapes and calendar dates the same way.
  for (const [filename, fieldName1, fieldValue1, ref] of [
    ["shapes.txt", "shape_id,shape_pt_sequence", "SH1,1", { kind: "shape", id: "SH1" }],
    ["calendar_dates.txt", "service_id,date", "SV,20260105", { kind: "service", id: "SV" }],
  ]) {
    const one = stored([dup(filename, fieldName1, fieldValue1, 2, 4)])
    assert.deepEqual(m.applyRecheck(one, [ref], []).outcome.notices, [])
    assert.deepEqual(m.replaceAllNotices(one, []).outcome.notices, [])
  }
})

// The fix of a notice (fixes.ts) is not a part of what the notice is.
const fixed = (row, newValue) => ({
  ...row,
  fix: {
    description: "Fix it.",
    edits: [{ filename: "stops.txt", field: "stop_name", oldValue: "A", newValue, step: 10 }],
  },
})
const newValues = (value) => value.outcome.notices.map((row) => row.fix?.edits[0].newValue ?? null)

test("a trip's duplicate_trips groups are all of their trips", () => {
  const duplicate = (first, later) =>
    notice("duplicate_trips", "WARNING", {
      csvRowNumber1: 2,
      tripId1: first,
      csvRowNumber2: 3,
      tripId2: later,
    })
  const notices = [
    duplicate("A", "B"),
    duplicate("A", "C"),
    duplicate("X", "Y"),
    notice("block_trips_with_overlapping_stop_times", "ERROR", { tripIdA: "A", tripIdB: "Z" }),
  ]
  const groups = (...trips) => [...m.duplicateGroups(notices, trips)].sort()
  assert.deepEqual(groups("A"), ["A", "B", "C"], "of the first trip")
  assert.deepEqual(groups("C"), ["A", "B", "C"], "of a later one")
  assert.deepEqual(groups("B", "Y"), ["A", "B", "C", "X", "Y"])
  assert.deepEqual(groups("Z"), [], "only duplicate_trips has groups")
  assert.deepEqual(groups(), [])
})

test("a notice found again takes the recheck's fix and stays what it was", () => {
  // The time a stop time has, for the one it does not have.
  const halfTime = (trip, row) =>
    notice(
      "stop_time_with_only_arrival_or_departure_time",
      "ERROR",
      { csvRowNumber: row, tripId: trip, stopSequence: 2, specifiedField: "arrival_time" },
      {
        filename: "stop_times.txt",
        csvRowNumber: row,
        rowKey: { trip_id: trip, stop_sequence: "2" },
      },
    )
  const before = stored([fixed(halfTime("T1", 2), "B"), fixed(expired, "same")])
  const frozen = JSON.stringify(before)
  const affected = [{ kind: "trip", id: "T1" }]
  const changed = m.applyRecheck(before, affected, [fixed(halfTime("T1", 9), "C")])
  assert.equal(JSON.stringify(before), frozen, "stored is not mutated")
  assert.deepEqual(newValues(changed), ["C", "same"])
  assert.equal(changed.outcome.notices[0].origin, undefined)
  assert.equal(changed.outcome.notices[0].csvRowNumber, 2)

  const same = m.applyRecheck(before, affected, [fixed(halfTime("T1", 9), "B")])
  assert.equal(same.outcome.notices[0], before.outcome.notices[0])

  // Its fix no longer holds (the edit took what it needed).
  const gone = m.applyRecheck(before, affected, [halfTime("T1", 9)])
  assert.equal("fix" in gone.outcome.notices[0], false)
  assert.equal("fixesDropped" in gone, false, "its own row says so")
  const found = m.applyRecheck(stored([halfTime("T1", 2)]), affected, [
    fixed(halfTime("T1", 9), "D"),
  ])
  assert.deepEqual(newValues(found), ["D"])
})

// A notice of each code whose fix reads more than its row, about a trip, stop, route, pathway or service.
const inFile = (code, filename, key, fields) => (id, row) =>
  notice(
    code,
    "WARNING",
    { filename, csvRowNumber: row, ...fields(id) },
    { filename, csvRowNumber: row, rowKey: { [key]: id } },
  )
const name = (fieldName) => () => ({ fieldName, fieldValue: "MAIN ST" })
const NEEDS_WHOLE_FEED = [
  ["stop", inFile("mixed_case_recommended_field", "stops.txt", "stop_id", name("stop_name"))],
  ["stop", inFile("missing_stop_name", "stops.txt", "stop_id", (stopId) => ({ stopId }))],
  [
    "route",
    inFile("route_long_name_contains_short_name", "routes.txt", "route_id", (routeId) => ({
      routeId,
    })),
  ],
  [
    "route",
    inFile("route_short_name_too_long", "routes.txt", "route_id", (routeId) => ({ routeId })),
  ],
  ["trip", inFile("missing_recommended_field", "trips.txt", "trip_id", name("trip_headsign"))],
  [
    "trip",
    inFile("foreign_key_violation", "trips.txt", "trip_id", () => ({
      childFilename: "trips.txt",
      childFieldName: "route_id",
      parentFilename: "routes.txt",
      parentFieldName: "route_id",
      fieldValue: "r1",
    })),
  ],
  [
    "trip",
    (id, row) =>
      notice("forbidden_continuous_pickup_drop_off", "ERROR", {
        routeCsvRowNumber: 2,
        tripId: id,
        stopTimeCsvRowNumber: row,
        startPickupDropOffWindow: "08:00:00",
        endPickupDropOffWindow: "09:00:00",
      }),
  ],
  [
    "stop",
    (id, row) =>
      notice("wrong_parent_location_type", "ERROR", {
        csvRowNumber: row,
        stopId: id,
        parentCsvRowNumber: 9,
        parentStation: "P",
        expectedLocationType: 1,
      }),
  ],
  [
    "stop",
    (id, row) =>
      notice("station_with_parent_station", "ERROR", {
        csvRowNumber: row,
        stopId: id,
        stopName: "Hub",
        parentStation: "P",
      }),
  ],
  ["pathway", inFile("bidirectional_exit_gate", "pathways.txt", "pathway_id", () => ({}))],
  [
    "service",
    inFile("service_has_no_active_day_of_the_week", "calendar.txt", "service_id", (serviceId) => ({
      serviceId,
    })),
  ],
]
const midnight = inFile(
  "stop_time_with_arrival_before_previous_departure_time",
  "stop_times.txt",
  "trip_id",
  (tripId) => ({ tripId, prevCsvRowNumber: 1, arrivalTime: "00:10:00", departureTime: "23:50:00" }),
)
const distance = (id, row) => ({
  tripId: id,
  shapeId: "SH",
  maxShapeDistanceTraveled: 2200,
  maxTripDistanceTraveled: 2250,
  geoDistanceToShape: 4,
  csvRowNumber: row,
})
const NEEDS_WHOLE_TRIP = [
  ["trip", midnight],
  [
    "trip",
    inFile("start_and_end_range_out_of_order", "stop_times.txt", "trip_id", (entityId) => ({
      entityId,
    })),
  ],
  ["trip", (id, row) => notice("trip_distance_exceeds_shape_distance", "ERROR", distance(id, row))],
  [
    "trip",
    (id, row) =>
      notice("trip_distance_exceeds_shape_distance_below_threshold", "WARNING", distance(id, row)),
  ],
]

test("a fix that needs the whole feed comes from a validation of the whole feed only", () => {
  // A recheck has neither the feed's other names, ids, services and pathways nor its other trips.
  for (const [kind, make] of NEEDS_WHOLE_FEED) {
    const { code } = make("A", 2)
    const report = stored([fixed(make("A", 2), "whole feed"), make("B", 3)])
    const found = ["A", "B", "C"].map((id, i) => fixed(make(id, i + 2), "part of it"))
    const ids = ["A", "B", "C"].map((id) => ({ kind, id }))
    const recheck = m.applyRecheck(report, ids, found, true)
    assert.deepEqual(newValues(recheck), ["whole feed", null, null], code)
    assert.equal(
      recheck.fixesDropped,
      true,
      `${code}: Validate again finds the fix of the new notice`,
    )
    const whole = m.replaceAllNotices(report, found)
    assert.deepEqual(newValues(whole), ["part of it", "part of it", "part of it"], code)
    assert.equal("fixesDropped" in whole, false, code)
    // The part of the feed that a recheck reads can lack what the fix of a new notice needs.
    const unfixed = m.applyRecheck(report, [ids[2]], [make("C", 4)], true)
    assert.equal(unfixed.fixesDropped, true, code)
  }
  // It has all stop times of the trips it is about.
  for (const [kind, make] of NEEDS_WHOLE_TRIP) {
    const { code } = make("A", 2)
    const report = stored([fixed(make("A", 2), "before"), make("B", 3)])
    const found = ["A", "B", "C"].map((id, i) => fixed(make(id, i + 2), "now"))
    const ids = ["A", "B", "C"].map((id) => ({ kind, id }))
    const recheck = m.applyRecheck(report, ids, found, true)
    assert.deepEqual(newValues(recheck), ["now", "now", "now"], code)
    assert.equal("fixesDropped" in recheck, false, code)
  }
  // Nothing is missing when the new notice's fix reads its own row only.
  const spaces = notice(
    "leading_or_trailing_whitespaces",
    "WARNING",
    { filename: "stops.txt", csvRowNumber: 5, fieldName: "stop_name", fieldValue: "Main St " },
    { filename: "stops.txt", csvRowNumber: 5, rowKey: { stop_id: "S5" } },
  )
  const sure = m.applyRecheck(stored([]), [{ kind: "stop", id: "S5" }], [spaces], true)
  assert.equal(sure.outcome.notices.length, 1)
  assert.equal("fixesDropped" in sure, false)
})

test("a stored fix keeps its answer when a saved fix changed the value it replaces", () => {
  const [, name] = NEEDS_WHOLE_FEED[0]
  const recased = (oldValue, newValue) => {
    const row = fixed(name("S1", 2), newValue)
    row.fix.edits[0].oldValue = oldValue
    return row
  }
  // The spaces around MAIN ST are gone. How the feed writes ST is not in a part of it.
  const report = stored([recased(" MAIN ST", "Main ST")])
  const affected = [{ kind: "stop", id: "S1" }]
  const saved = m.applyRecheck(report, affected, [recased("MAIN ST", "Main St")], true)
  const [edit] = saved.outcome.notices[0].fix.edits
  assert.deepEqual([edit.oldValue, edit.newValue], ["MAIN ST", "Main ST"])
  assert.equal(report.outcome.notices[0].fix.edits[0].oldValue, " MAIN ST", "stored is not mutated")
  // The part of the feed leaves two answers.
  const unknown = m.applyRecheck(report, affected, [name("S1", 2)], true)
  assert.equal(unknown.outcome.notices[0], report.outcome.notices[0])
})

test("after an edit by hand, a fix that needs the whole feed waits for a validation of it", () => {
  const headsign = (id, row) =>
    notice(
      "missing_recommended_field",
      "WARNING",
      { filename: "trips.txt", csvRowNumber: row, fieldName: "trip_headsign" },
      { filename: "trips.txt", csvRowNumber: row, rowKey: { trip_id: id } },
    )
  const spaces = (id, row) =>
    notice(
      "leading_or_trailing_whitespaces",
      "WARNING",
      { filename: "stops.txt", csvRowNumber: row, fieldName: "stop_name", fieldValue: "Main St " },
      { filename: "stops.txt", csvRowNumber: row, rowKey: { stop_id: id } },
    )
  // The last stop of T1 gets another name. T2 is not rechecked, but its headsign can come from there too.
  const before = stored([
    fixed(headsign("T1", 2), "Old Orchard"),
    fixed(headsign("T2", 3), "Old Orchard"),
    fixed(spaces("S5", 5), "Main St"),
    fixed(spaces("S6", 6), "Main St"),
  ])
  const frozen = JSON.stringify(before)
  const affected = [
    { kind: "trip", id: "T1" },
    { kind: "stop", id: "S5" },
  ]
  const rows = [fixed(headsign("T1", 2), "New Orchard"), fixed(spaces("S5", 5), "Main St")]
  const edited = m.applyRecheck(before, affected, rows, false)
  assert.deepEqual(newValues(edited), [null, null, "Main St", "Main St"])
  assert.equal(edited.fixesDropped, true, "Validate again finds them")
  assert.deepEqual(edited.outcome.summary, before.outcome.summary, "the notices stay")
  assert.equal(JSON.stringify(before), frozen, "stored is not mutated")

  // A fix that is saved leaves the others as they are.
  const saved = m.applyRecheck(before, affected, rows, true)
  assert.deepEqual(newValues(saved), ["Old Orchard", "Old Orchard", "Main St", "Main St"])
  assert.equal("fixesDropped" in saved, false)

  // A notice without a fix, which the part of the feed leaves only one answer: the edit can have taken
  // the other answers away, a saved fix has not.
  for (const keepFixes of [true, false]) {
    const found = m.applyRecheck(stored([headsign("T1", 2)]), affected, rows, keepFixes)
    assert.equal(newValues(found)[0], null)
    assert.equal(found.fixesDropped ?? false, !keepFixes)
  }
  // Nor is a notice whose fix the edit can only have brought: Validate again finds it.
  for (const [kind, make] of [...NEEDS_WHOLE_FEED, ...NEEDS_WHOLE_TRIP]) {
    const { code } = make("A", 2)
    const report = stored([fixed(make("A", 2), "old"), fixed(make("B", 3), "old")])
    const again = m.applyRecheck(report, [{ kind, id: "A" }], [fixed(make("A", 2), "new")], false)
    assert.deepEqual(newValues(again), [null, null], code)
    assert.equal(again.fixesDropped, true, code)
    const without = m.applyRecheck(stored([make("B", 3)]), [{ kind, id: "A" }], [], false)
    assert.equal(without.fixesDropped, true, code)
  }
  // Trip T1 is deleted, then only its stop times are reverted: they can be those of t1, which is not
  // rechecked and goes past midnight.
  const orphans = notice(
    "foreign_key_violation",
    "ERROR",
    { childFilename: "stop_times.txt", childFieldName: "trip_id", parentFilename: "trips.txt" },
    { filename: "stop_times.txt", rowKey: { trip_id: "T1", stop_sequence: "1" } },
  )
  const reverted = m.applyRecheck(
    stored([fixed(midnight("t1", 4), "24:10:00")]),
    [{ kind: "trip", id: "T1" }],
    [orphans],
    false,
  )
  assert.deepEqual(newValues(reverted), [null, null])
  assert.equal(reverted.fixesDropped, true)
  // Stop hp is deleted, but its stop times stay: they can be those of station HP, which is not rechecked.
  const station = notice("station_with_parent_station", "ERROR", {
    csvRowNumber: 7,
    stopId: "HP",
    stopName: "Hub",
    parentStation: "P",
  })
  const orphan = notice(
    "foreign_key_violation",
    "ERROR",
    { childFilename: "stop_times.txt", childFieldName: "stop_id", parentFilename: "stops.txt" },
    { filename: "stop_times.txt", rowKey: { trip_id: "T1", stop_sequence: "2" } },
  )
  const deleted = m.applyRecheck(
    stored([fixed(station, "")]),
    [
      { kind: "stop", id: "hp" },
      { kind: "trip", id: "T1" },
    ],
    [orphan],
    false,
  )
  assert.deepEqual(newValues(deleted), [null, null])
  assert.equal(deleted.fixesDropped, true)

  // Nothing is missing when no notice had such a fix, or its notice is gone.
  const plain = m.applyRecheck(stored([fixed(spaces("S5", 5), "x")]), affected, [rows[1]], false)
  assert.deepEqual(newValues(plain), ["Main St"])
  assert.equal("fixesDropped" in plain, false)
  const gone = m.applyRecheck(
    stored([fixed(headsign("T1", 2), "Old Orchard")]),
    affected,
    [],
    false,
  )
  assert.deepEqual(gone.outcome.notices, [])
  assert.equal("fixesDropped" in gone, false)
})

test("a notice that never has a fix does not say that some may be missing", () => {
  const about = (code, filename, rowKey, fields) =>
    notice(code, "ERROR", { filename, ...fields }, { filename, rowKey })
  const unknown = (childFilename, childFieldName, parentFilename, rowKey) =>
    about("foreign_key_violation", childFilename, rowKey, {
      childFilename,
      childFieldName,
      parentFilename,
    })
  const never = [
    // The app cannot change what tells its rows apart.
    unknown("stop_times.txt", "trip_id", "trips.txt", { trip_id: "T1", stop_sequence: "1" }),
    unknown("stops.txt", "level_id", "levels.txt", { stop_id: "S1" }),
    about("missing_recommended_field", "stops.txt", { stop_id: "S1" }, { fieldName: "stop_code" }),
    // Which of the two dates is wrong?
    about(
      "start_and_end_range_out_of_order",
      "calendar.txt",
      { service_id: "SV" },
      { startFieldName: "start_date", endFieldName: "end_date", entityId: "SV" },
    ),
    // A boarding area's parent is a platform. Only a station is known by what is in it.
    notice("wrong_parent_location_type", "ERROR", {
      csvRowNumber: 2,
      stopId: "S1",
      parentCsvRowNumber: 3,
      parentStation: "S2",
      expectedLocationType: 0,
    }),
  ]
  const affected = [
    { kind: "trip", id: "T1" },
    { kind: "stop", id: "S1" },
    { kind: "service", id: "SV" },
  ]
  for (const row of never)
    for (const keepFixes of [true, false]) {
      const next = m.applyRecheck(stored([]), affected, [row], keepFixes)
      assert.equal(next.outcome.notices.length, 1, row.notice)
      assert.equal("fixesDropped" in next, false, row.notice)
    }
})

test("an id that is no longer unknown or shared can bring back the fixes that waited for it", () => {
  const unknown = (parentFilename) =>
    notice(
      "foreign_key_violation",
      "ERROR",
      { childFilename: "trips.txt", csvRowNumber: 2, fieldValue: "r1", parentFilename },
      { filename: "trips.txt", csvRowNumber: 2, rowKey: { trip_id: "T1" } },
    )
  // Two stop times of T1 with one stop_sequence.
  const shared = notice("duplicate_key", "ERROR", {
    filename: "stop_times.txt",
    fieldName1: "trip_id,stop_sequence",
    fieldValue1: "T1,2",
  })
  // T2 is of T1's route, or of the one T1 can be of now. The recheck is not about T2.
  const headsign = notice(
    "missing_recommended_field",
    "WARNING",
    { filename: "trips.txt", csvRowNumber: 3, fieldName: "trip_headsign" },
    { filename: "trips.txt", csvRowNumber: 3, rowKey: { trip_id: "T2" } },
  )
  const marked = (rows, again, keepFixes) => {
    const affected = [{ kind: "trip", id: "T1" }]
    return m.applyRecheck(stored(rows), affected, again, keepFixes).fixesDropped ?? false
  }
  for (const id of [unknown("routes.txt"), unknown("stops.txt"), unknown("trips.txt"), shared]) {
    for (const keepFixes of [true, false]) {
      assert.equal(marked([id, headsign], [], keepFixes), true)
      // Still unknown or shared. After an edit by hand the headsign can have a fix for another reason.
      assert.equal(marked([id, headsign], [id], keepFixes), !keepFixes)
      assert.equal(marked([id], [], keepFixes), false, "no notice is left")
    }
    assert.equal(marked([id, fixed(headsign, "X")], [], true), false, "it has its fix")
  }
  const service = unknown("calendar.txt or calendar_dates.txt")
  assert.equal(marked([service, headsign], [], true), false, "no fix waits for a service")

  // C1's parent HUB becomes a station, so the "hub" of C2 can mean it. The recheck is not about C2.
  const noStation = notice("wrong_parent_location_type", "ERROR", {
    csvRowNumber: 2,
    stopId: "C1",
    parentCsvRowNumber: 4,
    parentStation: "HUB",
    expectedLocationType: 1,
  })
  const parent = notice(
    "foreign_key_violation",
    "ERROR",
    {
      childFilename: "stops.txt",
      childFieldName: "parent_station",
      csvRowNumber: 3,
      fieldValue: "hub",
      parentFilename: "stops.txt",
    },
    { filename: "stops.txt", csvRowNumber: 3, rowKey: { stop_id: "C2" } },
  )
  const hub = [
    { kind: "stop", id: "HUB" },
    { kind: "stop", id: "C1" },
  ]
  const station = m.applyRecheck(stored([noStation, parent]), hub, [], true)
  assert.deepEqual([station.outcome.notices.length, station.fixesDropped], [1, true])
  const still = m.applyRecheck(stored([noStation, parent]), hub, [noStation], true)
  assert.equal("fixesDropped" in still, false)
})

test("a validation of the whole feed ends the marks of a report that lost its fixes", () => {
  const before = { ...stored([missingName("S1", 2)]), fixesDropped: true }
  const rows = [fixed(missingName("S1", 2), "B")]
  const partial = m.applyRecheck(before, [{ kind: "stop", id: "S1" }], rows)
  assert.equal(partial.fixesDropped, true, "the other notices still have none")
  const full = m.replaceAllNotices(before, rows)
  assert.equal("fixesDropped" in full, false)
  assert.deepEqual(newValues(full), ["B"])
})
