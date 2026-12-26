// The fixes of validation notices, the parts without a database: which edits the app can make and which
// notices get a fix (src/lib/gtfs-validation/fixes.ts), the Edits page's `fix` parameter and words
// (fixText.ts), what a save has the recheck read and what a check says (src/lib/duckdb/DataEditing/
// fixEdits.ts). The edits themselves run in DuckDB-WASM in gtfs-fixes-wasm.test.mjs.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
const stubs = {
  react: "export const useSyncExternalStore = (subscribe, get) => get()",
  "@/lib/extensions": "export const downloaded = async () => ({ refresh: async () => {} })",
}
const bundled = await build({
  stdin: {
    contents: `
      export * from "@/lib/gtfs-validation/fixes"
      export * from "@/lib/gtfs-validation/fixText"
      export { hasValuesOf, rowsEndingOn } from "@/lib/gtfs-validation/fileRows"
      export { noticeKey } from "@/lib/gtfs-validation/noticeKey"
      export { columnLabel } from "@/lib/gtfs-validation/fieldLabels"
      export { otherFieldsOf } from "@/lib/duckdb/DataEditing/otherFields"
      export { compareReports, fixSeeds, MAX_RECHECK_SEEDS } from "@/lib/duckdb/DataEditing/fixEdits"
    `,
    resolveDir: src,
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
  define: { "import.meta.env": JSON.stringify({ DEV: false }) },
  plugins: [
    {
      name: "stubs",
      setup(b) {
        b.onResolve({ filter: /^(react|@\/lib\/extensions)$/ }, ({ path }) => ({
          path,
          namespace: "stub",
        }))
        b.onLoad({ filter: /.*/, namespace: "stub" }, ({ path }) => ({
          contents: stubs[path],
          loader: "js",
        }))
      },
    },
  ],
})
const code = Buffer.from(bundled.outputFiles[0].contents).toString("base64")
const m = await import(`data:text/javascript;base64,${code}`)

const notice = (code_, filename, row, extra = {}) => ({
  code: code_,
  severity: "WARNING",
  filename,
  csvRowNumber: row,
  notice: JSON.stringify({ filename, csvRowNumber: row }),
  ...extra,
})
const fixRow = (row, filename, field, key, extra = {}) => ({
  step: 10,
  code: row.code,
  notice: row.notice,
  filename,
  csv_row_number: 2n,
  field,
  old_value: "a",
  new_value: "b",
  description: "Fix it.",
  key,
  ...extra,
})
const withFix = (row, edits) => ({ ...row, fix: { description: "Fix it.", edits } })
const edit = (filename, key, field = "stop_name", extra = {}) => ({
  filename,
  key,
  field,
  oldValue: "a",
  newValue: "b",
  step: 10,
  ...extra,
})

test("the app edits the values of its files' rows, not their ids", () => {
  for (const [filename, field] of [
    ["stops.txt", "stop_name"],
    // No form edits it: other_fields holds it.
    ["stops.txt", "stop_desc"],
    ["pathways.txt", "max_slope"],
    ["routes.txt", "route_color"],
    ["trips.txt", "trip_headsign"],
    ["stop_times.txt", "arrival_time"],
    ["calendar.txt", "start_date"],
    // A deleted row.
    ["calendar.txt", null],
  ]) {
    assert.equal(m.canEditInApp(filename, field), true, `${filename} ${field}`)
  }
  for (const [filename, field] of [
    ["stops.txt", "stop_id"],
    ["stop_times.txt", "stop_sequence"],
    // The app does not keep edits of it (StopTimesView).
    ["stop_times.txt", "timepoint"],
    ["trips.txt", null],
    ["shapes.txt", "shape_dist_traveled"],
    ["calendar_dates.txt", "exception_type"],
    ["agency.txt", "agency_name"],
  ]) {
    assert.equal(m.canEditInApp(filename, field), false, `${filename} ${field}`)
  }
})

test("a notice has a fix when the app can make every edit of it", () => {
  const name = notice("mixed_case_recommended_field", "stops.txt", 2)
  const both = notice("same_stop_and_route_url", "stops.txt", 3)
  const half = notice("stop_time_timepoint_without_times", "stop_times.txt", 4)
  // Rows the validator could not read. Their ids are known when the row is the notice's own.
  const unread = notice("invalid_color", "routes.txt", 2, {
    rowKey: { route_id: "R2", agency_id: "A" },
  })
  const unknown = notice("invalid_color", "routes.txt", 3)
  const otherRow = notice("unused_trip", "trips.txt", 8, { rowKey: { trip_id: "T8" } })
  const otherFile = notice("invalid_time", "stop_times.txt", 9, {
    rowKey: { trip_id: "T9", stop_sequence: "1" },
  })
  const none = notice("unused_station", "stops.txt", 5)
  const idle = notice("service_has_no_active_day_of_the_week", "calendar.txt", 4)
  const fixes = m.fixesOf(
    [name, both, half, unread, unknown, otherRow, otherFile, none, idle],
    [
      fixRow(name, "stops.txt", "stop_name", { stop_id: "S1" }),
      fixRow(both, "stops.txt", "stop_url", { stop_id: "S2" }, { csv_row_number: 3n }),
      fixRow(both, "routes.txt", "route_url", { route_id: "R1" }, { new_value: null }),
      // The app can make the first edit only: half a fix fixes nothing.
      fixRow(half, "stop_times.txt", "arrival_time", { trip_id: "T1", stop_sequence: "1" }),
      fixRow(half, "stop_times.txt", "timepoint", { trip_id: "T1", stop_sequence: "1" }),
      fixRow(unread, "routes.txt", "route_color", null),
      fixRow(unknown, "routes.txt", "route_color", null, { csv_row_number: 3n }),
      fixRow(otherRow, "trips.txt", "trip_headsign", null, { csv_row_number: 9n }),
      fixRow(otherFile, "trips.txt", "trip_headsign", null, { csv_row_number: 9n }),
      fixRow(idle, "calendar.txt", null, { service_id: "S1" }, { csv_row_number: 4n }),
    ],
  )
  assert.deepEqual(
    fixes.map((item) => item.notice),
    [name, both, unread, idle],
  )
  assert.deepEqual(fixes[1].fix.edits[1], {
    filename: "routes.txt",
    key: { route_id: "R1" },
    field: "route_url",
    oldValue: "a",
    newValue: null,
    step: 10,
  })
  assert.deepEqual(fixes[2].fix.edits[0].key, { route_id: "R2" })
  const cells = (ids, lines, fields) => {
    return { ids: new Set(ids), lines: new Set(lines), fields: new Set(fields) }
  }
  assert.deepEqual(
    [...m.editedCells(fixes)],
    [
      ["stops.txt", cells(["S1", "S2"], [2, 3], ["stop_name", "stop_url"])],
      ["routes.txt", cells(["R1", "R2"], [2], ["route_url", "route_color"])],
      ["calendar.txt", cells(["S1"], [4], [])],
    ],
  )
})

test("the app has a stop_sequence as an integer", () => {
  const cases = [
    ["1", "T1,1"],
    ["003", "T1,3"],
    [" 4 ", "T1,4"],
    ["0x10", null],
    ["99999999999", null],
    ["", null],
  ]
  for (const [stop_sequence, id] of cases) {
    const rowKey = { trip_id: "T1", stop_id: "S1", stop_sequence }
    const time = notice("invalid_time", "stop_times.txt", 2, { rowKey })
    const fixes = m.fixesOf([time], [fixRow(time, "stop_times.txt", "arrival_time", null)])
    const ids = [...(m.editedCells(fixes).get("stop_times.txt")?.ids ?? [])]
    assert.deepEqual(ids, id === null ? [] : [id], stop_sequence)
  }
})

test("no fix edits a row whose id the validator found twice", () => {
  const twice = (filename, fieldName1, fieldValue1) => {
    const fields = { filename, oldCsvRowNumber: 2, newCsvRowNumber: 3, fieldName1, fieldValue1 }
    return notice("duplicate_key", filename, null, { notice: JSON.stringify(fields) })
  }
  const name = notice("mixed_case_recommended_field", "stops.txt", 3)
  const otherName = notice("mixed_case_recommended_field", "stops.txt", 4)
  // The same id in another file.
  const route = notice("same_name_and_description_for_route", "routes.txt", 3)
  const time = notice("missing_trip_edge", "stop_times.txt", 3)
  const otherTime = notice("missing_trip_edge", "stop_times.txt", 4)
  // Its second edit is in the stop.
  const both = notice("same_stop_and_route_url", "stops.txt", 5)
  const stopTwice = twice("stops.txt", "stop_id", "1")
  const timeTwice = twice("stop_times.txt", "trip_id,stop_sequence", "T1,1")
  const fixes = m.fixesOf(
    [stopTwice, timeTwice, name, otherName, route, time, otherTime, both],
    [
      fixRow(name, "stops.txt", "stop_name", { stop_id: "1" }),
      fixRow(otherName, "stops.txt", "stop_name", { stop_id: "2" }),
      fixRow(route, "routes.txt", "route_desc", { route_id: "1" }),
      fixRow(time, "stop_times.txt", "arrival_time", { trip_id: "T1", stop_sequence: "1" }),
      fixRow(otherTime, "stop_times.txt", "arrival_time", { trip_id: "T1", stop_sequence: "2" }),
      fixRow(both, "routes.txt", "route_url", { route_id: "2" }),
      fixRow(both, "stops.txt", "stop_url", { stop_id: "1" }),
    ],
  )
  assert.deepEqual(
    fixes.map((item) => item.notice),
    [otherName, route, otherTime],
  )
})

// What a file has for its edits: rows by their id, each one with the line it ends on.
const onLines = (rows) => ({
  rows: new Map(
    Object.entries(rows).map(([id, [, values]]) => [id, { cells: Object.values(values), values }]),
  ),
  written: new Map(
    Object.values(rows).map(([line, values]) => [line, Object.values(values).join()]),
  ),
})

test("a notice gets its fix when the app finds each row it edits", () => {
  const stop = notice("mixed_case_recommended_field", "stops.txt", 2)
  // Two rows of one file.
  const pair = notice("mixed_case_recommended_field", "stops.txt", 3)
  // The same id in another file, on the same line (S2) and on another one (S1).
  const twin = notice("mixed_case_recommended_field", "stops.txt", 4)
  const route = notice("invalid_url", "routes.txt", 4)
  const both = notice("same_stop_and_route_url", "stops.txt", 2)
  const time = notice("missing_trip_edge", "stop_times.txt", 6)
  const trip = notice("missing_recommended_field", "trips.txt", 7)
  const notices = [stop, pair, twin, route, both, time, trip]
  const on = (line) => ({ csv_row_number: BigInt(line) })
  const fixes = m.fixesOf(notices, [
    fixRow(stop, "stops.txt", "stop_name", { stop_id: "S1" }, on(2)),
    fixRow(pair, "stops.txt", "stop_name", { stop_id: "S1" }, on(2)),
    fixRow(pair, "stops.txt", "stop_name", { stop_id: "S3" }, on(3)),
    fixRow(twin, "stops.txt", "stop_name", { stop_id: "S2" }, on(4)),
    fixRow(route, "routes.txt", "route_url", { route_id: "S2" }, on(4)),
    fixRow(both, "stops.txt", "stop_url", { stop_id: "S1" }, on(2)),
    fixRow(both, "routes.txt", "route_url", { route_id: "R1" }, on(5)),
    fixRow(time, "stop_times.txt", "arrival_time", { trip_id: "T1", stop_sequence: "2" }, on(6)),
    fixRow(trip, "trips.txt", "trip_headsign", { trip_id: "S1" }, on(7)),
  ])
  assert.equal(fixes.length, notices.length)
  const files = new Map([
    // S2 is not one stop (a route has that id and value), nor R1 one route. Nothing is known of trips.txt.
    [
      "stops.txt",
      onLines({
        S1: [2, { stop_id: "S1", stop_name: "a", stop_url: "a" }],
        S3: [3, { stop_id: "S3", stop_name: "a", stop_url: "" }],
      }),
    ],
    ["routes.txt", onLines({ S2: [4, { route_id: "S2", route_url: "a", stop_name: "a" }] })],
    [
      "stop_times.txt",
      onLines({ "T1,2": [6, { trip_id: "T1", stop_sequence: "02", arrival_time: "a" }] }),
    ],
  ])
  m.attachFixes(fixes, files)
  assert.deepEqual(
    notices.map((row) => m.isFixable(row, [])),
    [true, true, false, true, false, true, false],
  )
})

test("a fix needs the very row that the validator means", () => {
  // Whether the app's row of S1 is the row of the notice, which ends on line 5.
  const isRow = (written, cells) => {
    const name = notice("mixed_case_recommended_field", "stops.txt", 5)
    const fixes = m.fixesOf(
      [name],
      [fixRow(name, "stops.txt", "stop_name", { stop_id: "S1" }, { csv_row_number: 5n })],
    )
    const rows = new Map([["S1", { cells, values: { stop_id: "S1", stop_name: "a" } }]])
    m.attachFixes(fixes, new Map([["stops.txt", { rows, written: new Map(written) }]]))
    return m.isFixable(name, [])
  }
  assert.equal(isRow([[5, "S1,a,x"]], ["S1", "a", "x"]), true)
  // Another row with the id: the import lost the one on line 5, for a character that is not UTF-8.
  assert.equal(isRow([[5, "S1,a,caf\ufffd"]], ["S1", "a", null]), false)
  // The same with a value that begins on the line before, which the import does not see.
  assert.equal(isRow([[5, 'S1,a,  "caf\ufffd\nS1,a,"x"']], ["S1", "a", "x"]), false)
  assert.equal(isRow([[4, "S1,a,x"]], ["S1", "a", "x"]), false, "not on this line")
})

test("the rows of a file, by the line they end on", async () => {
  const files = [
    // Any line breaks, and none at the end.
    ["id,name\r\n1,Z\u00fcrich\n\n3,x", { 1: "id,name", 2: "1,Z\u00fcrich", 3: "", 4: "3,x" }],
    // Values on two lines.
    ['1,"a\nb","c\r\nd"\r\n2,x\n', { 3: '1,"a\nb","c\r\nd"', 4: "2,x", 5: "" }],
    // A quote begins a value after any spaces and tabs, but not after a text.
    ['1, \t "a\nb"\n2,12" c\n3,x "d\n', { 2: '1, \t "a\nb"', 3: '2,12" c', 4: '3,x "d', 5: "" }],
    // The text after the quotes of a value is a part of it.
    ['1,"a" "b\n2,"a"b","c\nd"\n', { 1: '1,"a" "b', 3: '2,"a"b","c\nd"', 4: "" }],
    // Two quotes are one in the value.
    ['1,"a""\nb""",c\n2,""\n', { 2: '1,"a""\nb""",c', 3: '2,""', 4: "" }],
    // A comment, and a value that looks like one.
    ['#,"a\n1,"b\n#""\nc"\n', { 1: '#,"a', 4: '1,"b\n#""\nc"', 5: "" }],
    ['1,"a\nb"\n2,"c\nd"', { 2: '1,"a\nb"', 4: '2,"c\nd"' }],
    // A quote that is not closed: its value goes on to the end, and the row is left out.
    ['1,x\n2,"a\nb,c\n', { 1: "1,x" }],
    ['1,x\n2,"a""', { 1: "1,x" }],
    ['1,x\n2,"a"" ""b"', { 1: "1,x", 2: '2,"a"" ""b"' }],
    // Byte order marks. The validator leaves out two at the beginning.
    ['\ufeff\ufeff"a\nb"\n\ufeff"c\n', { 2: '"a\nb"', 3: '\ufeff"c', 4: "" }],
    ['\ufeff\ufeff\ufeff"a\nb"\n', { 1: '\ufeff"a', 2: 'b"', 3: "" }],
  ]
  for (const [text, rows] of files)
    for (const size of [1, 2, 3, 7, undefined]) {
      const file = new Blob([text])
      const all = await m.rowsEndingOn(file, new Set([1, 2, 3, 4, 5]), size)
      assert.deepEqual(Object.fromEntries(all), rows, `${text}, ${size}`)
      const last = Number(Object.keys(rows).at(-1))
      const one = await m.rowsEndingOn(file, new Set([last]), size)
      assert.deepEqual([...one], [[last, rows[last]]], `the last one of ${text}, ${size}`)
    }
  // A row that is not UTF-8 is left out (bytes: \u00e9 in Latin-1, half a character, half a pair, and a character of
  // four bytes cut at the end of the row). One with the sign for such bytes in it is not.
  for (const bytes of [[0xe9], [0xe6, 0x9d], [0xed, 0xa0, 0x80], [0xf0, 0x9f, 0x9a]]) {
    const file = new Blob(["1,x\n2,", Uint8Array.from(bytes), "\n3,\ufffd\ufffd\ufffd\n"])
    assert.deepEqual(
      [...(await m.rowsEndingOn(file, new Set([1, 2, 3])))],
      [
        [1, "1,x"],
        [3, "3,\ufffd\ufffd\ufffd"],
      ],
    )
  }
})

test("a file is read only as far as its rows are needed", async () => {
  const reads = []
  const reading = (size, part) => ({
    size,
    slice: (from, to) => {
      reads.push(from)
      return part(from, to)
    },
  })
  const file = new Blob(["id,name\n1,Main Street\n2,Oak Square\n3,x\n"])
  const part = reading(file.size, (from, to) => file.slice(from, to))
  assert.deepEqual([...(await m.rowsEndingOn(part, new Set([2]), 10))], [[2, "1,Main Street"]])
  assert.deepEqual(reads.splice(0), [0, 0, 10, 20])
  // Nor on and on for a quote that is not closed.
  const size = 16 * 1024 * 1024
  const open = new Blob(['"'.padEnd(size)])
  const long = reading(4 * size, () => open)
  assert.deepEqual([...(await m.rowsEndingOn(long, new Set([2])))], [])
  assert.deepEqual(reads, [0, 0])
})

test("whether the cells of a row in the app are the values of a written one", () => {
  for (const [row, cells, expected] of [
    ["S1,a,x", ["S1", "a", "x"], true],
    ["S1,a,x", ["S1", "a", "y"], false],
    ["S1,a,x", ["S1", "x", "a"], false],
    // Without the quotes of a value.
    ['"S1", "a" ,"x, ""y"""', ["S1", "a", 'x, "y"'], true],
    ['S1,"a","x"', ["S1", '"a"', "x"], false],
    ['S1,"a\r\n\nb",x', ["S1", "a\r\n\nb", "x"], true],
    ['S1,"a\nb",x', ["S1", "a b", "x"], false],
    ['S1,12" Main,x"y"', ["S1", '12" Main', 'x"y"'], true],
    // After two spaces or a tab read_csv keeps them, and a comma in them ends its value.
    ['S1,  "a" ,\t"x"', ["S1", "a", "x"], true],
    ['S1,  "a" ,x', ["S1", '  "a" ', "x"], false],
    ['S1,a,\t"x"', ["S1", "a", '\t"x"'], false],
    ['S1,  "a, b"', ["S1", '  "a', ' b"'], false],
    // With a text after them the row is not in the app, or not with the validator's value ("a"x here).
    ['S1,"a"x,"a"x', ["S1", "a", '"a"x'], false],
    ['S1,"a"x,x', ["S1", '"a"x', "x"], false],
    ['S1,"a"x,x', ["S1", "a", "x"], false],
    ['S1,"a" "b",x', ["S1", "a b", "x"], false],
    ['S1,"a"\u00a0,x', ["S1", "a", "x"], false],
    ['S1,"a"\t,x', ["S1", "a", "x"], true],
    // Spaces are a part of a value.
    ["S1, a ,x", ["S1", " a ", "x"], true],
    ["S1, a ,x", ["S1", "a", "x"], false],
    // Cells that are empty, or not there.
    ['S1,a,"",', ["S1", "a", null, null], true],
    ["S1,a", ["S1", "a", null, null], true],
    ["S1,a,,", ["S1", "a"], true],
    ["S1,a", ["S1", "a", null, "x"], false],
    ["S1,a,x,9", ["S1", "a", "x"], false],
  ])
    assert.equal(m.hasValuesOf(row, cells), expected, `${row} | ${cells.join(" | ")}`)
})

test("a fix needs the value it replaces in the row that the app finds", () => {
  const fixed = (row, field, old_value) => {
    const name = notice("mixed_case_recommended_field", "stops.txt", 2)
    const fixes = m.fixesOf(
      [name],
      [fixRow(name, "stops.txt", field, { stop_id: "S1" }, { old_value })],
    )
    m.attachFixes(fixes, new Map([["stops.txt", onLines({ S1: [2, row] })]]))
    return m.isFixable(name, [])
  }
  const cases = [
    ["MAIN STREET", "MAIN STREET", true],
    ["Aster Station", "MAIN STREET", false],
    // The validator leaves out what is around a value and writes times and numbers its own way.
    [" MAIN STREET\t", "MAIN STREET", true],
    ["\u0001MAIN STREET\0", "MAIN STREET", true],
    ["\u00a0MAIN STREET", "MAIN STREET", false],
    ["8:00:00", "08:00:00", true],
    ["008:00:00", "08:00:00", true],
    ["18:00:00", "08:00:00", false],
    ["00:10:00", "0:10:00", true],
    ["40.7500", "40.75", true],
    [".5", "0.5", true],
    ["5.", "5.0", true],
    ["5.0E-4", "0.0005", true],
    ["5", "50", false],
    ["", null, true],
    [null, null, true],
    ["Aster Station", null, false],
    [null, "MAIN STREET", false],
  ]
  for (const [value, old, expected] of cases)
    assert.equal(fixed({ stop_id: "S1", stop_name: value }, "stop_name", old), expected, value)
  // The file does not have the column.
  assert.equal(fixed({ stop_id: "S1" }, "stop_name", null), true)
  assert.equal(fixed({ stop_id: "S1" }, "stop_name", "MAIN STREET"), false)
  // A row to delete.
  const idle = notice("service_has_no_active_day_of_the_week", "calendar.txt", 4)
  const fixes = m.fixesOf([idle], [fixRow(idle, "calendar.txt", null, { service_id: "S1" })])
  m.attachFixes(fixes, new Map([["calendar.txt", onLines({ S1: [2, { service_id: "S1" }] })]]))
  assert.equal(m.isFixable(idle, []), true)
})

test("a notice is fixable when its rows are in the open feed", () => {
  const two = withFix(notice("same_stop_and_route_url", "stops.txt", 2), [
    edit("stops.txt", { stop_id: "S1" }, "stop_url"),
    edit("routes.txt", { route_id: "R1" }, "route_url"),
  ])
  assert.deepEqual(m.fixEditsOf(two), two.fix.edits)
  assert.equal(m.isFixable(two, []), true)
  assert.equal(m.isFixable(two, ["routes.txt"]), false, "left out of the import")
  assert.equal(m.isFixable(two, ["shapes.txt"]), true)
  const none = notice("unused_station", "stops.txt", 5)
  assert.equal(m.fixEditsOf(none), null)
  assert.equal(m.isFixable(none, []), false)
})

test("the Edits page's fix parameter: a notice's key or all", () => {
  const one = withFix(notice("a_code", "stops.txt", 2), [edit("stops.txt", { stop_id: "S1" })])
  const two = withFix(notice("b_code", "routes.txt", 3), [
    edit("routes.txt", { route_id: "R1" }, "route_url"),
  ])
  const three = notice("c_code", "stops.txt", 4)
  const notices = [one, two, three]
  const key = m.noticeKey(one)
  assert.equal(m.fixSearch("all"), "all")
  assert.equal(m.fixSearch(key), key)
  for (const bad of ["", "ALL", "../x", "<b>", 3, null, undefined, ["all"]]) {
    assert.equal(m.fixSearch(bad), undefined, String(bad))
  }
  assert.deepEqual(m.noticesToFix(notices, "all"), [one, two])
  assert.deepEqual(m.noticesToFix(notices, "all", ["routes.txt"]), [one])
  assert.deepEqual(m.noticesToFix(notices, key), [one])
  assert.deepEqual(m.noticesToFix(notices, m.noticeKey(three)), [], "it has no fix")
  assert.deepEqual(m.noticesToFix(notices, undefined), [])
  assert.deepEqual(m.noticesToFix(null, "all"), [])
})

test("a fix's column has the notices' words", () => {
  for (const [column, label] of [
    ["stop_desc", "Stop Description"],
    ["stop_url", "Stop URL"],
    ["arrival_time", "Arrival"],
    ["trip_headsign", "Headsign"],
    ["pathway_mode", "Pathway Type"],
    ["length", "Length"],
    // No notice has it.
    ["continuous_drop_off", "Continuous Drop Off"],
  ]) {
    assert.equal(m.columnLabel(column), label)
  }
})

test("an Edit row's other fields", () => {
  const fields = [
    { field: "stop_desc", value: null },
    { field: "stop_code", value: "12" },
  ]
  const values = { stop_desc: null, stop_code: "12" }
  assert.deepEqual(m.otherFieldsOf({ stop_id: "S1", other_fields: values }), fields)
  // As Arrow gives a map.
  assert.deepEqual(m.otherFieldsOf({ other_fields: { toJSON: () => values } }), fields)
  assert.deepEqual(m.otherFieldsOf({ stop_id: "S1", other_fields: null }), [])
  assert.deepEqual(m.otherFieldsOf({ stop_id: "S1" }), [], "a table no fix added the column to")
  assert.deepEqual(m.otherFieldsOf(undefined), [])
})

test("the words for a plan", () => {
  const stop = edit("stops.txt", { stop_id: "S1" })
  const stopTime = edit("stop_times.txt", { trip_id: "T1", stop_sequence: "3" }, "arrival_time")
  assert.equal(m.editRowLabel(stop), "stop S1")
  assert.equal(m.editRowLabel(stopTime), "trip T1, sequence 3")
  assert.equal(m.planText({ edits: [stop] }), "1 edit in stops.txt")
  assert.equal(
    m.planText({ edits: [stop, stop, stopTime] }),
    "3 edits in stops.txt and stop_times.txt",
  )
  assert.equal(
    m.planText({ edits: [stop, edit("routes.txt", { route_id: "R" }), stopTime] }),
    "3 edits in stops.txt, routes.txt and stop_times.txt",
  )
  const skipped = ["B.", "A.", "B."].map((reason) => ({ notice: null, reason }))
  assert.deepEqual(m.skippedLines({ skipped }), ["2 notices: B.", "1 notice: A."])

  // Capitals hide how a name is spelled.
  const name = { ...stop, codes: ["mixed_case_recommended_field"] }
  const other = { ...stop, codes: ["same_name_and_description_for_stop"] }
  assert.equal(m.spellingNote({ edits: [other] }), null)
  assert.equal(
    m.spellingNote({ edits: [name, other] }),
    "For 1 name the fix is the likeliest spelling: check it before you save.",
  )
  assert.equal(
    m.spellingNote({ edits: Array.from({ length: 1200 }, () => name) }),
    "For 1,200 names the fix is the likeliest spelling: check them before you save.",
  )
})

test("the words for a check", () => {
  const check = (extra) => m.checkText({ fixed: 0, left: 0, added: [], alsoFixed: 0, ...extra })
  assert.deepEqual(check({ fixed: 1 }), {
    good: true,
    lines: ["Validation no longer finds this notice and finds nothing new."],
  })
  assert.deepEqual(check({ fixed: 12_000, alsoFixed: 1 }), {
    good: true,
    lines: [
      "Validation no longer finds these 12,000 notices and finds nothing new.",
      "1 other notice is gone too.",
    ],
  })
  assert.deepEqual(check({ left: 1 }), {
    good: false,
    lines: ["Validation still finds this notice and finds nothing new."],
  })
  const added = [
    { code: "stop_without_location", severity: "ERROR", count: 2 },
    { code: "unknown_column", severity: "INFO", count: 1 },
  ]
  assert.deepEqual(check({ fixed: 3, left: 2, alsoFixed: 4, added }), {
    good: false,
    lines: [
      "Validation still finds 2 of these 5 notices.",
      "4 other notices are gone too.",
      "It finds these new: Stop without location (2), Unknown column (1).",
    ],
  })
  assert.equal(check({ fixed: 1, added: added.slice(1) }).good, true, "an info is no problem")
  assert.equal(check({ fixed: 1, added: added.slice(0, 1) }).good, false)
})

test("the recheck of a save reads what the edits change", () => {
  assert.deepEqual(
    m.fixSeeds([
      edit("stops.txt", { stop_id: "S1" }),
      edit("stops.txt", { stop_id: "S1" }, "stop_desc"),
      // Both the station it was in and the one it is in now.
      edit("stops.txt", { stop_id: "S2" }, "parent_station", { oldValue: "ST1", newValue: "ST2" }),
      edit("pathways.txt", { pathway_id: "W1" }, "from_stop_id", {
        oldValue: "s1",
        newValue: null,
      }),
      edit("routes.txt", { route_id: "R1" }, "route_color"),
      edit("trips.txt", { trip_id: "T1" }, "trip_headsign"),
      edit("stop_times.txt", { trip_id: "T2", stop_sequence: "1" }, "arrival_time"),
      edit("calendar.txt", { service_id: "WK" }, null),
    ]),
    {
      stops: ["S1", "S2", "ST1", "ST2", "s1"],
      pathways: ["W1"],
      routes: ["R1"],
      trips: ["T1", "T2"],
      services: ["WK"],
    },
  )
  const many = Array.from({ length: m.MAX_RECHECK_SEEDS }, (_, index) =>
    edit("stops.txt", { stop_id: `S${index}` }),
  )
  assert.equal(m.fixSeeds(many).stops.length, m.MAX_RECHECK_SEEDS)
  assert.equal(
    m.fixSeeds([...many, edit("routes.txt", { route_id: "R1" })]),
    null,
    "the whole feed",
  )
})

test("a check compares the notices one by one", () => {
  const report = (notices) => ({ outcome: { status: "complete", notices } })
  const same = notice("stops_too_close", "stops.txt", 2)
  const twin = { ...same }
  const other = notice("unused_station", "stops.txt", 5)
  const fresh = { ...notice("unknown_column", "stops.txt", 1), severity: "INFO" }
  const error = { ...notice("stop_without_location", "stops.txt", 7), severity: "ERROR" }
  // One of two equal notices goes; both were to go.
  assert.deepEqual(
    m.compareReports(report([same, twin, other]), report([same, other]), [same, twin]),
    {
      fixed: 1,
      left: 1,
      added: [],
      alsoFixed: 0,
    },
  )
  assert.deepEqual(
    m.compareReports(report([same, other]), report([fresh, error, { ...error }]), [same]),
    {
      fixed: 1,
      left: 0,
      added: [
        { code: "stop_without_location", severity: "ERROR", count: 2 },
        { code: "unknown_column", severity: "INFO", count: 1 },
      ],
      alsoFixed: 1,
    },
  )
})

test("a check knows a notice that quotes a fixed value", () => {
  const report = (notices) => ({ outcome: { status: "complete", notices } })
  const row = (code, filename, fields, rowKey) => ({
    code,
    severity: "WARNING",
    filename,
    csvRowNumber: null,
    notice: JSON.stringify(fields),
    ...(rowKey && { rowKey }),
  })
  const named = (value) =>
    row(
      "mixed_case_recommended_field",
      "stops.txt",
      { filename: "stops.txt", fieldName: "stop_name", fieldValue: value },
      { stop_id: "S1" },
    )
  const fast = (stopName1, tripId = "T1", stopSequence1 = 1) =>
    row("fast_travel_between_consecutive_stops", null, {
      tripId,
      stopSequence1,
      stopId1: "S1",
      stopName1,
      speedKph: 700,
    })
  const planned = named("MAIN ST")
  const check = (before, after) =>
    m.compareReports(report([planned, ...before]), report(after), [planned])
  const added = [{ code: "fast_travel_between_consecutive_stops", severity: "WARNING", count: 1 }]
  assert.deepEqual(
    check([fast("MAIN ST")], [fast("Main St")]),
    { fixed: 1, left: 0, added: [], alsoFixed: 0 },
    "the same trip and stops",
  )
  assert.deepEqual(
    check([fast("MAIN ST")], [fast("Main St", "T2")]),
    { fixed: 1, left: 0, added, alsoFixed: 1 },
    "another trip",
  )
  assert.deepEqual(
    check([fast("MAIN ST")], [fast("Main St", "T1", 5)]),
    { fixed: 1, left: 0, added, alsoFixed: 1 },
    "another place of the trip",
  )
  assert.deepEqual(
    check([fast("MAIN ST")], [fast("Main St"), fast("Main St")]),
    { fixed: 1, left: 0, added, alsoFixed: 0 },
    "one more than before",
  )
  assert.deepEqual(
    check([], [named("main st")]),
    { fixed: 0, left: 1, added: [], alsoFixed: 0 },
    "a fix whose own value is reported",
  )
})

test("a check compares which rows are duplicates, not the pairs the notices name", () => {
  const report = (notices) => ({ outcome: { status: "complete", notices } })
  const pair = (code, id, first, later, extra = {}) => ({
    code,
    severity: "WARNING",
    filename: null,
    csvRowNumber: null,
    notice: JSON.stringify({ [`${id}1`]: first, [`${id}2`]: later, ...extra }),
  })
  const trips = (first, ...later) =>
    later.map((trip) => pair("duplicate_trips", "tripId", first, trip))
  const routes = (name, first, ...later) =>
    later.map((route) =>
      pair("duplicate_route_name", "routeId", first, route, { routeLongName: name }),
    )
  const planned = notice("missing_trip_edge", "stop_times.txt", 2)
  const check = (before, after) => {
    const { fixed, left, ...rest } = m.compareReports(report([planned, ...before]), report(after), [
      planned,
    ])
    assert.deepEqual({ fixed, left }, { fixed: 1, left: 0 })
    return rest
  }
  const added = (code, count) => [{ code, severity: "WARNING", count }]

  assert.deepEqual(
    check(trips("A", "B", "C", "D"), trips("B", "C", "D")),
    { added: [], alsoFixed: 1 },
    "A, the first trip of four, is no duplicate any more: B is now the first of three",
  )
  assert.deepEqual(
    check(trips("A", "B", "C"), trips("C", "A", "B")),
    { added: [], alsoFixed: 0 },
    "the same trips in another order",
  )
  assert.deepEqual(
    check(trips("A", "B"), trips("C", "A", "B")),
    { added: added("duplicate_trips", 1), alsoFixed: 0 },
    "one more duplicate than before",
  )
  assert.deepEqual(
    check(routes("MAIN", "R5", "R7"), routes("Main", "R5", "R6")),
    { added: added("duplicate_route_name", 1), alsoFixed: 1 },
    "R5 is no duplicate of R7 any more, but one of R6",
  )
  assert.deepEqual(
    check(routes("MAIN", "R5", "R7"), routes("Main", "R5", "R7")),
    { added: [], alsoFixed: 0 },
    "both routes with the new name",
  )
  assert.deepEqual(
    check([...trips("A", "B"), ...trips("C", "D")], trips("A", "B", "C", "D")),
    { added: added("duplicate_trips", 1), alsoFixed: 0 },
    "two groups become one",
  )
  assert.deepEqual(
    check(trips("A", "B", "C", "D"), [...trips("A", "B"), ...trips("C", "D")]),
    { added: [], alsoFixed: 1 },
    "one group becomes two",
  )
  assert.deepEqual(
    check([...trips("A", "B"), ...trips("C", "D")], [...trips("A", "C"), ...trips("B", "D")]),
    { added: added("duplicate_trips", 2), alsoFixed: 2 },
    "two groups swap a trip",
  )
  assert.deepEqual(
    check(trips("A", "B"), routes("Main", "A", "B")),
    { added: added("duplicate_route_name", 1), alsoFixed: 1 },
    "two codes do not make up for each other",
  )

  // Each pair names the trip of the pair before it: looking up every group took a minute.
  const chain = Array.from({ length: 60_000 }, (_, i) => trips(`T${i + 1}`, `T${i}`)[0])
  const start = performance.now()
  assert.deepEqual(check(chain, chain.slice(1)), { added: [], alsoFixed: 1 }, "a long chain")
  assert.ok(performance.now() - start < 10_000, "a long chain is quick")
})

test("a check knows a pair of rows named the other way round", () => {
  const report = (notices) => ({ outcome: { status: "complete", notices } })
  const row = (code, fields) => ({
    code,
    severity: "WARNING",
    filename: null,
    csvRowNumber: null,
    notice: JSON.stringify(fields),
  })
  const close = (stopId1, stopId2) =>
    row("stops_too_close", { stopId1, stopLat1: 40.75, stopId2, stopLat2: 40.75001 })
  const overlap = (tripIdA, serviceIdA, tripIdB, serviceIdB) =>
    row("block_trips_with_overlapping_stop_times", {
      tripIdA,
      serviceIdA,
      tripIdB,
      serviceIdB,
      blockId: "B1",
      intersection: "20261201",
    })
  const planned = notice("mixed_case_recommended_field", "stops.txt", 3)
  const check = (before, after) =>
    m.compareReports(report([planned, ...before]), report(after), [planned])
  // An edited row moves to the top of the export, so the validator reads it first.
  assert.deepEqual(check([close("S0", "S1")], [close("S1", "S0")]), {
    fixed: 1,
    left: 0,
    added: [],
    alsoFixed: 0,
  })
  assert.deepEqual(check([overlap("T1", "WK", "T2", "SA")], [overlap("T2", "SA", "T1", "WK")]), {
    fixed: 1,
    left: 0,
    added: [],
    alsoFixed: 0,
  })
  assert.deepEqual(check([close("S0", "S1")], [close("S1", "S2")]), {
    fixed: 1,
    left: 0,
    added: [{ code: "stops_too_close", severity: "WARNING", count: 1 }],
    alsoFixed: 1,
  })
  // The fields of one of the two rows stay together: here each stop is at the other's place.
  const fast = (stopId1, stopSequence1, stopId2, stopSequence2) =>
    row("fast_travel_between_consecutive_stops", {
      tripId: "T1",
      stopId1,
      stopSequence1,
      stopId2,
      stopSequence2,
    })
  assert.deepEqual(check([fast("S1", 1, "S2", 2)], [fast("S2", 1, "S1", 2)]), {
    fixed: 1,
    left: 0,
    added: [{ code: "fast_travel_between_consecutive_stops", severity: "WARNING", count: 1 }],
    alsoFixed: 1,
  })
})
