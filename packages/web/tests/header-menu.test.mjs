// The header's Edits tab, file menu and whole-feed export (TASK-H, row H10):
//  - the "has edits" state reads the same seven Edit tables the Export page counts, one query at a
//    time, a missing table counting as empty; every Edit-table writer announces its change;
//  - the feed zip holds one <table>.txt at the zip's root for each table present, written from the
//    export's own queries (exportSources), by COPY on DuckDB-WASM and from executeQuery's rows on the
//    CLI dashboard's native connection (never conn.send);
//  - the file button's accessible name is the feed's name, never validation text.
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { build } from "esbuild"

const webRoot = new URL("../", import.meta.url).pathname
const read = (path) => readFile(`${webRoot}${path}`, "utf8")

const load = async (entry) => {
  const result = await build({
    entryPoints: [`${webRoot}${entry}`],
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    alias: { "@": `${webRoot}src` },
    define: {
      "import.meta.env.DEV": "false",
      "import.meta.env.VITE_GTFS_EXTENSION_REPOSITORY": "undefined",
    },
    logLevel: "error",
  })
  const code = Buffer.from(result.outputFiles[0].contents).toString("base64")
  return import(`data:text/javascript;base64,${code}#${Math.random()}`)
}

const EDIT_STATE = "src/lib/duckdb/DataEditing/editsState.ts"
const FEED_ZIP = "src/lib/duckdb/DataExporting/feedZip.ts"
const MENU_STATE = "src/client/Header/fileMenu.ts"

// ---------------------------------------------------------------------------------------------
// Has edits

const rowsOf = (rows) => ({ toArray: () => rows.map((row) => ({ toJSON: () => row, ...row })) })

test("the hook's table list is the seven Edit tables the Export page counts", async () => {
  const { EDIT_TABLES } = await load(EDIT_STATE)
  // The Export page's pending-edit count sums these seven fields of useEditsOverview ...
  const page = await read("src/client/Export/index.tsx")
  const counted = [...page.matchAll(/editsOverview\.(\w+)\.length/g)].map((match) => match[1])
  assert.equal(counted.length, 7)
  // ... each read from one Edit table.
  const overview = await read("src/client/Export/hooks/useEditsOverview.ts")
  const fromOverview = {
    trips: "EditTripsTable",
    stopTimes: "EditStopTimesTable",
    calendar: "EditCalendarTable",
    calendarDates: "EditCalendarDatesTable",
    stops: "EditStopTable",
    pathways: "EditPathwayTable",
    routes: "EditRouteTable",
  }
  for (const field of counted) {
    assert.ok(fromOverview[field], `${field} is a known overview field`)
    assert.match(overview, new RegExp(`FROM ${fromOverview[field]}\\b`), `${field} reads its table`)
  }
  assert.deepEqual([...EDIT_TABLES].sort(), counted.map((field) => fromOverview[field]).sort())
  assert.equal(new Set(EDIT_TABLES).size, 7)
})

test("the hook's query key lives under editsOverview, so every existing invalidation refreshes it", async () => {
  const hook = await read("src/client/Export/hooks/useHasEdits.ts")
  assert.match(hook, /HAS_EDITS_KEY\s*=\s*\[\s*"editsOverview"\s*,/)
  assert.match(hook, /queryKey:\s*HAS_EDITS_KEY/)
  assert.match(hook, /EDIT_TABLES|readHasEdits/)
  assert.match(hook, /refetchInterval/, "a CLI launch refetches on a timer")
  assert.match(hook, /2000|2_000/)
})

// A connection with some Edit tables (`exists`), each with its rows (`rows`); the others are missing,
// as in a database the import has not set up. `broken` tables exist but their read throws (a
// transient failure); `catalogFails` makes the catalogue read throw.
const editConn = ({
  exists = [],
  rows = {},
  broken = [],
  catalogFails = false,
  native = false,
}) => {
  const asked = []
  let running = 0
  let overlapped = false
  const conn = {
    asked,
    get overlapped() {
      return overlapped
    },
    query: async (sql) => {
      if (++running > 1) overlapped = true
      await new Promise((resolve) => setTimeout(resolve, 1))
      running--
      const catalog = /information_schema\.tables/i.test(sql)
      if (catalog) {
        asked.push("catalog")
        if (catalogFails) throw new Error("Connection Error: the database is busy")
        return rowsOf(exists.map((table_name) => ({ table_name })))
      }
      const table = /FROM (\w+) LIMIT 1/.exec(sql)?.[1]
      assert.ok(table, `a SELECT 1 FROM <table> LIMIT 1: ${sql}`)
      assert.match(sql, /^\s*SELECT 1 FROM \w+ LIMIT 1\s*$/)
      asked.push(table)
      if (!exists.includes(table)) {
        throw new Error(`Catalog Error: Table with name ${table} does not exist`)
      }
      if (broken.includes(table)) throw new Error("IO Error: the read failed")
      return rowsOf(rows[table] ?? [])
    },
  }
  if (native) conn.__gtfsVizCliNative = true
  return conn
}

test("readHasEdits: no Edit tables is false, without reading any table", async () => {
  const { readHasEdits } = await load(EDIT_STATE)
  const conn = editConn({})
  assert.equal(await readHasEdits(conn), false)
  assert.deepEqual(conn.asked, ["catalog"], "only the catalogue is read")
  assert.equal(await readHasEdits(null), false)
})

test("readHasEdits: empty tables are false; a row in any one of the seven is true", async () => {
  const { EDIT_TABLES, readHasEdits } = await load(EDIT_STATE)
  const empty = editConn({ exists: [...EDIT_TABLES] })
  assert.equal(await readHasEdits(empty), false)
  assert.deepEqual(empty.asked, ["catalog", ...EDIT_TABLES], "one table at a time, in order")
  assert.equal(empty.overlapped, false)
  for (const table of EDIT_TABLES) {
    const conn = editConn({ exists: [...EDIT_TABLES], rows: { [table]: [{ x: 1 }] } })
    assert.equal(await readHasEdits(conn), true, table)
    assert.equal(conn.overlapped, false)
  }
  // It stops at the first table with a row.
  const early = editConn({ exists: [...EDIT_TABLES], rows: { [EDIT_TABLES[1]]: [{ x: 1 }] } })
  assert.equal(await readHasEdits(early), true)
  assert.deepEqual(early.asked, ["catalog", ...EDIT_TABLES.slice(0, 2)])
})

test("readHasEdits: a missing Edit table counts as empty, the others are still read", async () => {
  const { EDIT_TABLES, readHasEdits } = await load(EDIT_STATE)
  const some = EDIT_TABLES.filter((_, i) => i !== 0 && i !== 3)
  const none = editConn({ exists: some })
  assert.equal(await readHasEdits(none), false)
  assert.deepEqual(none.asked, ["catalog", ...some], "the missing ones are never read")
  const last = editConn({ exists: some, rows: { [EDIT_TABLES[6]]: [{ x: 1 }] } })
  assert.equal(await readHasEdits(last), true)
})

test("readHasEdits: an existing table whose read throws rejects (it is not 'no edits')", async () => {
  const { EDIT_TABLES, readHasEdits } = await load(EDIT_STATE)
  await assert.rejects(
    readHasEdits(editConn({ exists: [...EDIT_TABLES], broken: [EDIT_TABLES[4]] })),
    /the read failed/,
  )
  // Even when an earlier table is fine, and also on the CLI dashboard's connection (which throws
  // new Error(body.error): whatever the text, a table that exists is not swallowed).
  await assert.rejects(
    readHasEdits(editConn({ exists: [...EDIT_TABLES], broken: [EDIT_TABLES[0]], native: true })),
    /the read failed/,
  )
  // A failing catalogue read rejects too.
  await assert.rejects(readHasEdits(editConn({ catalogFails: true })), /the database is busy/)
})

test("query-core keeps the last data when a refetch fails, and useHasEdits is that query", async () => {
  // (This builds its own observer, with retry: false so it need not wait; the app keeps React
  // Query's default of 3 retries. It does not render the hook.)
  const { EDIT_TABLES, readHasEdits } = await load(EDIT_STATE)
  const { QueryClient, QueryObserver } = await import("@tanstack/query-core")
  // The hook's query function is `() => readHasEdits(conn)`, read as the hook returns it:
  // `data === true`. Here the first read finds a row, the second fails, the third finds none.
  const hook = await read("src/client/Export/hooks/useHasEdits.ts")
  assert.match(hook, /queryFn:\s*\(\)\s*=>\s*readHasEdits\(conn\)/)
  assert.match(hook, /data === true/)
  assert.doesNotMatch(hook, /isError|placeholderData|initialData/)
  const state = { rows: { [EDIT_TABLES[4]]: [{ x: 1 }] }, broken: [] }
  const conn = {
    query: (sql) =>
      editConn({ exists: [...EDIT_TABLES], rows: state.rows, broken: state.broken }).query(sql),
  }
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const observer = new QueryObserver(client, {
    queryKey: ["editsOverview", "hasEdits"],
    staleTime: 0,
    queryFn: () => readHasEdits(conn),
  })
  const shown = () => observer.getCurrentResult().data === true
  const unsubscribe = observer.subscribe(() => {})
  await observer.refetch()
  assert.equal(shown(), true)
  state.broken = [EDIT_TABLES[4]]
  await observer.refetch()
  const failed = observer.getCurrentResult()
  assert.equal(failed.status, "error")
  assert.equal(shown(), true, "the failed read leaves the Edits tab and badge showing")
  state.broken = []
  state.rows = {}
  await observer.refetch()
  assert.equal(shown(), false, "a later good read with no rows hides them")
  unsubscribe()
  client.clear()
})

test("a writer's notification reaches a subscriber once its statement has run", async () => {
  // One bundle holds the state module and the writers, so they share the subscriber list.
  const result = await build({
    stdin: {
      contents: `
        export * from "@/lib/duckdb/DataEditing/editsState"
        export * from "@/lib/duckdb/DataEditing/insertData"
      `,
      resolveDir: webRoot,
      loader: "ts",
    },
    bundle: true,
    format: "esm",
    platform: "node",
    write: false,
    alias: { "@": `${webRoot}src` },
    define: {
      "import.meta.env.DEV": "false",
      "import.meta.env.VITE_GTFS_EXTENSION_REPOSITORY": "undefined",
    },
    logLevel: "error",
  })
  const code = Buffer.from(result.outputFiles[0].contents).toString("base64")
  const m = await import(`data:text/javascript;base64,${code}#${Math.random()}`)
  const log = []
  const conn = {
    query: async (sql) => {
      log.push(`sql:${sql.trim().split(/\s+/)[0]}`)
      return rowsOf([])
    },
  }
  const stop = m.subscribeEditsChanged(() => log.push("changed"))
  await m.editTableRow({ conn, table: "EditStopTable", formData: { stop_id: "a" } })
  await m.editNewTableRow({
    conn,
    table: "EditStopTable",
    column: "row_id",
    old_stop: "1",
    formData: { stop_id: "a" },
  })
  await m.insertTableRow({ conn, table: "EditTripsTable", formData: { trip_id: "t" } })
  await m.deleteEditRow({
    conn,
    table: "EditTripsTable",
    column: "trip_id",
    formData: { trip_id: "t" },
  })
  await m.truncateTable({ conn, table: "EditCalendarTable" })
  assert.deepEqual(log, [
    "sql:INSERT",
    "changed",
    "sql:UPDATE",
    "changed",
    "sql:INSERT",
    "changed",
    "sql:DELETE",
    "changed",
    "sql:TRUNCATE",
    "changed",
  ])
  stop()
  await m.insertTableRow({ conn, table: "EditTripsTable", formData: { trip_id: "t" } })
  assert.equal(log.at(-1), "sql:INSERT", "an unsubscribed listener hears nothing")
})

test("the save paths outside insertData announce too", async () => {
  for (const path of [
    "src/lib/duckdb/DataEditing/editRoutes.tsx",
    "src/lib/duckdb/DataEditing/deleteCascade.ts",
    "src/lib/duckdb/DataFetching/fetchRouteData.tsx",
  ]) {
    assert.match(await read(path), /notifyEditsChanged/, `${path} announces its Edit-table writes`)
  }
})

// ---------------------------------------------------------------------------------------------
// The feed zip

const COLUMNS = {
  stops: ["stop_id", "stop_name", "stop_lat", "stop_lon"],
  routes: ["route_id", "route_short_name"],
  trips: ["route_id", "service_id", "trip_id"],
  stop_times: ["trip_id", "stop_id", "stop_sequence"],
  StopTimesView: ["row_id", "trip_id", "stop_id", "stop_sequence", "status"],
  calendar: ["service_id", "monday", "start_date"],
  calendar_dates: ["service_id", "date", "exception_type"],
  CalendarDatesView: ["row_id", "service_id", "date", "exception_type", "status"],
  shapes: ["shape_id", "shape_pt_lat", "shape_pt_lon", "shape_pt_sequence", "extra_col"],
  EditStopTable: ["row_id", "stop_id", "stop_name", "stop_lat", "stop_lon", "status"],
  EditRouteTable: ["row_id", "route_id", "route_short_name", "status"],
  EditTripsTable: ["row_id", "route_id", "service_id", "trip_id", "status"],
  EditCalendarTable: ["row_id", "service_id", "monday", "start_date", "status"],
}
const PRESENT = [
  "stops",
  "routes",
  "trips",
  "StopTimesView",
  "calendar",
  "CalendarDatesView",
  "shapes",
  "EditStopTable",
  "EditRouteTable",
  "EditTripsTable",
  "EditCalendarTable",
]

// A connection with BART's tables (no pathways); `native` answers like the CLI dashboard's.
const feedConn = ({ native, failCopy = false }) => {
  const order = []
  const statements = []
  const copies = new Map()
  const dropped = []
  const conn = {
    order,
    statements,
    copies,
    dropped,
    query: async (sql) => {
      statements.push(sql)
      // A COPY ... TO file (the only statement that writes a file).
      const copy =
        /^\s*COPY \(([\s\S]*)\)\s+TO '([^']+)'\s+\(FORMAT CSV, HEADER, DELIMITER ','\);?\s*$/.exec(
          sql,
        )
      if (copy) {
        if (failCopy) throw new Error("COPY failed: disk is full")
        copies.set(copy[2], copy[1])
        order.push(`copy:${copy[2]}`)
        return rowsOf([])
      }
      const exists = /information_schema\.tables[\s\S]*table_name IN \(([^)]*)\)/i.exec(sql)
      if (exists) {
        const wanted = [...exists[1].matchAll(/'([^']+)'/g)].map((match) => match[1])
        return rowsOf([{ cnt: wanted.filter((name) => PRESENT.includes(name)).length }])
      }
      const columns = /INFORMATION_SCHEMA\.COLUMNS[\s\S]*table_name = '(\w+)'/i.exec(sql)
      if (columns)
        return rowsOf((COLUMNS[columns[1]] ?? []).map((column_name) => ({ column_name })))
      // A data query of the export: two rows (one with a comma and a quote, to check the quoting).
      return rowsOf(
        Array.from({ length: 2 }, (_, i) => ({
          stop_id: `s${i}`,
          stop_name: i === 0 ? 'say "hi", ok' : "plain",
          stop_lat: null,
          stop_lon: 7,
          shape_id: `sh${i}`,
        })),
      )
    },
  }
  if (native) {
    conn.__gtfsVizCliNative = true
    conn.send = () => {
      throw new Error("conn.send must not be used on the native connection")
    }
    Object.defineProperty(conn, "_bindings", {
      get() {
        throw new Error("conn._bindings must not be used on the native connection")
      },
    })
  } else {
    // No conn.send here: a COPY must go through conn.query (a send is cancelled by any query
    // that reaches the connection while it runs).
    conn._bindings = {
      copyFileToBuffer: async (name) => new TextEncoder().encode(`header-of:${name}\nrow\n`),
      dropFile: async (name) => {
        dropped.push(name)
        order.push(`drop:${name}`)
      },
    }
  }
  return conn
}

const unzip = async (bytes) => {
  const zip = await (await import("jszip")).default.loadAsync(bytes)
  const names = Object.keys(zip.files).sort()
  return { zip, names, text: (name) => zip.file(name).async("string") }
}

const EXPECTED_FILES = [
  "calendar.txt",
  "calendar_dates.txt",
  "routes.txt",
  "shapes.txt",
  "stop_times.txt",
  "stops.txt",
  "trips.txt",
]

test("the feed zip holds one <table>.txt at the root for each table present, no folder", async () => {
  const { buildFeedZip, feedZipName } = await load(FEED_ZIP)
  const conn = feedConn({ native: false })
  const built = await buildFeedZip(conn)
  const { names } = await unzip(built.bytes ?? built)
  assert.deepEqual(names, EXPECTED_FILES)
  assert.ok(
    names.every((name) => !name.includes("/")),
    "no folder",
  )
  assert.equal(feedZipName(false), "gtfs.zip")
  assert.equal(feedZipName(true), "gtfs-edited.zip")
})

test("the feed zip's rows are the export's own queries (exportSources), edits merged", async () => {
  const { buildFeedZip } = await load(FEED_ZIP)
  const { exportSources } = await load("src/lib/duckdb/DataExporting/subFeed.ts")
  const conn = feedConn({ native: false })
  const sources = await exportSources(feedConn({ native: false }))
  assert.deepEqual(Object.keys(sources).sort(), [
    "calendar",
    "calendar_dates",
    "routes",
    "stop_times",
    "stops",
    "trips",
  ])
  await buildFeedZip(conn)
  const copied = [...conn.copies.values()]
  for (const [table, source] of Object.entries(sources)) {
    const query = source.fileQuery ?? source.query
    assert.ok(copied.includes(query), `${table}: its export query is the one copied`)
  }
  // The stop times are copied in the file's order.
  assert.match(
    sources.stop_times.fileQuery,
    /\) ORDER BY export_rank NULLS FIRST, trip_id, stop_sequence$/,
  )
  // The stops query merges the Edit table.
  assert.match(sources.stops.query, /EditStopTable/)
  // shapes.txt: the validation sub-feed's columns, the extra column left out.
  const shapes = copied.find((query) => /FROM shapes/.test(query))
  assert.equal(shapes, "SELECT shape_id, shape_pt_lat, shape_pt_lon, shape_pt_sequence FROM shapes")
  assert.equal(copied.length, 7)
  assert.equal(conn.dropped.length, 7, "each COPY's temporary file is dropped")
})

test("with a native (CLI dashboard) connection the zip is built from executeQuery's rows, never conn.send", async () => {
  const { buildFeedZip } = await load(FEED_ZIP)
  const conn = feedConn({ native: true })
  const built = await buildFeedZip(conn)
  const { names, text } = await unzip(built.bytes ?? built)
  assert.deepEqual(names, EXPECTED_FILES)
  // The same CSV quoting as the export's rowsToCsv: a header, quoted comma and quote, empty null.
  const stops = await text("stops.txt")
  assert.equal(stops.split("\n")[0], "stop_id,stop_name,stop_lat,stop_lon")
  assert.equal(stops.split("\n")[1], 's0,"say ""hi"", ok",,7')
  assert.equal(stops.split("\n").length, 3)
  const shapes = await text("shapes.txt")
  assert.equal(shapes.split("\n")[0], "shape_id,shape_pt_lat,shape_pt_lon,shape_pt_sequence")
})

test("the feed zip leaves out the files the user left out of the import (no empty stop_times.txt)", async () => {
  const { buildFeedZip } = await load(FEED_ZIP)
  const conn = feedConn({ native: true })
  const built = await buildFeedZip(conn, ["stop_times.txt", "shapes.txt"])
  const { names } = await unzip(built.bytes ?? built)
  assert.deepEqual(
    names,
    EXPECTED_FILES.filter((name) => name !== "stop_times.txt" && name !== "shapes.txt"),
  )
})

test("the Export page's note names the files left out of the import, in the importer's order", async () => {
  const { exportLeftOutNote } = await load("src/lib/gtfs-validation/leftOut.ts")
  assert.equal(exportLeftOutNote(undefined), null)
  assert.equal(exportLeftOutNote([]), null)
  assert.equal(
    exportLeftOutNote(["shapes.txt", "stop_times.txt"]),
    "Left out of the import, not in this zip: stop_times.txt, shapes.txt",
  )
})

test("a table that is missing is left out of the zip (no pathways.txt for BART)", async () => {
  const { buildFeedZip } = await load(FEED_ZIP)
  const built = await buildFeedZip(feedConn({ native: true }))
  const { names } = await unzip(built.bytes ?? built)
  assert.ok(!names.includes("pathways.txt"))
})

// ---------------------------------------------------------------------------------------------
// A COPY goes through conn.query (conn.send is cancelled by any query that reaches the connection
// while it runs: see copy-csv-wasm.test.mjs)

const SUB_FEED = "src/lib/duckdb/DataExporting/subFeed.ts"
const EXPORTING = "src/lib/duckdb/DataExporting/exportingData.tsx"

test("the header's feed zip never calls conn.send: each COPY goes through conn.query", async () => {
  const { buildFeedZip } = await load(FEED_ZIP)
  const conn = feedConn({ native: false })
  assert.equal(conn.send, undefined)
  const built = await buildFeedZip(conn)
  const { names } = await unzip(built.bytes ?? built)
  assert.deepEqual(names, EXPECTED_FILES)
  assert.equal(conn.copies.size, 7)
  assert.equal(conn.dropped.length, 7)
})

test("buildExportFiles (the Export page's export) completes on a connection with no send, through query", async () => {
  const { buildExportFiles } = await load(EXPORTING)
  const conn = feedConn({ native: false })
  assert.equal(conn.send, undefined)
  const FileTypes = Object.fromEntries(
    ["stops", "routes", "trips", "stop_times", "calendar", "calendar_dates"].map((name) => [
      name,
      true,
    ]),
  )
  const files = await buildExportFiles({ conn, FileTypes })
  assert.deepEqual(files.map((file) => file.file).sort(), [
    "calendar.csv",
    "calendar_dates.csv",
    "routes.csv",
    "stop_times.csv",
    "stops.csv",
    "trips.csv",
  ])
  assert.equal(conn.copies.size, 6, "one COPY per file, each a query")
  for (const file of files) {
    assert.match(new TextDecoder().decode(file.content), /^header-of:.*\nrow\n$/)
  }
  assert.equal(conn.dropped.length, 6, "each COPY's file is dropped")
})

test("the Export page's COPY keeps its options: FORMAT CSV, HEADER, DELIMITER ','", async () => {
  const sub = await read(SUB_FEED)
  const page = await read(EXPORTING)
  assert.match(sub, /\(FORMAT CSV, HEADER, DELIMITER ','\)/)
  assert.doesNotMatch(sub, /\.send\(/)
  assert.doesNotMatch(page, /\.send\(/)
  assert.match(page, /copyCsv/, "buildExportFiles uses the shared copyCsv")
  assert.match(sub, /conn\.query\(`COPY/)
  // One plain comment says why query and not send.
  const at = sub.indexOf("export const copyCsv")
  assert.match(sub.slice(Math.max(0, at - 700), at), /send/)
})

test("a failed COPY drops its file (the COPY is inside the try) and rejects", async () => {
  const { copyCsv } = await load(SUB_FEED)
  const conn = feedConn({ native: false, failCopy: true })
  await assert.rejects(copyCsv(conn, "SELECT 1"), /disk is full/)
  assert.equal(conn.dropped.length, 1, "the file of the failed COPY is dropped")
  const ok = feedConn({ native: false })
  const bytes = await copyCsv(ok, "SELECT 1")
  assert.match(new TextDecoder().decode(bytes), /^header-of:gtfs-copy-/)
  assert.equal(ok.dropped.length, 1)
})

// ---------------------------------------------------------------------------------------------
// The file button's name

test("the feed's name: the stored label, else the file name gtfs-tools imported, else none", async () => {
  const { feedName } = await load(MENU_STATE)
  assert.equal(feedName("bart-ok.zip", null), "bart-ok.zip")
  assert.equal(feedName("  bart-ok.zip ", "other.zip"), "bart-ok.zip")
  // gtfs-tools' /dataset fileName: the imported zip's name (a path keeps only its last segment).
  assert.equal(feedName(null, "city.zip"), "city.zip")
  assert.equal(feedName(undefined, " city.zip "), "city.zip")
  assert.equal(feedName(null, "/home/me/feeds/city.zip"), "city.zip")
  assert.equal(feedName(undefined, "C:\\feeds\\city.zip"), "city.zip")
  assert.equal(feedName("", null), null)
  assert.equal(feedName(null, null), null)
  assert.equal(feedName(null, undefined), null)
  assert.equal(feedName(null, "/"), null)
})

test("a gtfs-tools launch names the feed from /dataset's fileName, never the source it serves", async () => {
  const header = await read("src/client/Header/index.tsx")
  const context = await read("src/context/duckdb.client.tsx")
  assert.match(header, /feedName\(validation\?\.label, duckDB\?\.cliFeedName\)/)
  assert.doesNotMatch(header, /getCliNativeLaunchProfile\(\)\?\.source/)
  assert.match(context, /\(dataset as \{ fileName\?: unknown \}\)\.fileName/)
  assert.match(context, /setCliFeedName\(typeof fileName === "string" \? fileName : null\)/)
})

test("the file button's accessible name is File: <name>, with ', edited' after edits: never validation text", async () => {
  const { fileButtonName } = await load(MENU_STATE)
  assert.equal(fileButtonName("bart-ok.zip", false), "File: bart-ok.zip")
  assert.equal(fileButtonName("bart-ok.zip", true), "File: bart-ok.zip, edited")
  assert.equal(fileButtonName(null, false), "File")
  assert.equal(fileButtonName(null, true), "File, edited")
  for (const name of [fileButtonName(null, false), fileButtonName(null, true)]) {
    assert.doesNotMatch(name, /\d|validation|warning|error|checking/i)
  }
})

test("the header has a file button named from fileButtonName and no Menu button", async () => {
  const header = await read("src/client/Header/index.tsx")
  assert.match(header, /fileButtonName\(/)
  assert.doesNotMatch(header, /menuName/)
  assert.doesNotMatch(header, /BiMenu/)
  assert.doesNotMatch(header, /aria-label="Menu"/)
  assert.doesNotMatch(header, /<span>Menu<\/span>/)
  // The file button (up to the popover's content) carries no validation count, no "Checking…",
  // and is not hidden on phones.
  const trigger = header.slice(
    header.indexOf("<PopoverTrigger"),
    header.indexOf("</PopoverTrigger>"),
  )
  assert.ok(trigger.length > 0, "found the file button")
  assert.doesNotMatch(trigger, /StatusCount|Checking|rechecking|badge/)
  assert.doesNotMatch(trigger, /className="[^"]*(?<![-\w:])hidden(?![-\w])|md:inline-flex/)
})

test("the phone sheet no longer lists Import, Export or Validation", async () => {
  const header = await read("src/client/Header/index.tsx")
  const sheet = header.slice(header.indexOf("<SheetContent"), header.indexOf("</SheetContent>"))
  assert.ok(sheet.length > 0)
  assert.doesNotMatch(sheet, /Import|Validation|BiImport/)
  assert.doesNotMatch(sheet, /<span>Export<\/span>/)
  assert.match(sheet, /Navigation/)
})
