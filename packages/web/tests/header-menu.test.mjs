// The header's Edits tab, Menu and whole-feed export (TASK-H, row H10):
//  - the "has edits" state reads the same seven Edit tables the Export page counts, one query at a
//    time, a missing table counting as empty; every Edit-table writer announces its change;
//  - the feed zip holds one <table>.txt at the zip's root for each table present, written from the
//    export's own queries (exportSources), by COPY on DuckDB-WASM and from executeQuery's rows on the
//    CLI dashboard's native connection (never conn.send);
//  - the Menu's accessible name never carries validation text.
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
const MENU_STATE = "src/client/Header/menuState.ts"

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

test("readHasEdits asks one table at a time, stops at the first row, and a missing table is empty", async () => {
  const { EDIT_TABLES, readHasEdits } = await load(EDIT_STATE)
  const asked = []
  let running = 0
  let overlapped = false
  const conn = (rowsByTable, missing = []) => ({
    query: async (sql) => {
      if (++running > 1) overlapped = true
      await new Promise((resolve) => setTimeout(resolve, 1))
      running--
      const table = /FROM (\w+) LIMIT 1/.exec(sql)?.[1]
      assert.ok(table, `a SELECT 1 FROM <table> LIMIT 1: ${sql}`)
      assert.match(sql, /^\s*SELECT 1 FROM \w+ LIMIT 1\s*$/)
      asked.push(table)
      if (missing.includes(table))
        throw new Error(`Catalog Error: Table with name ${table} does not exist`)
      return rowsOf(rowsByTable[table] ?? [])
    },
  })

  assert.equal(await readHasEdits(conn({})), false)
  assert.deepEqual(asked.splice(0), [...EDIT_TABLES])

  // Every one of the seven alone makes it true.
  for (const table of EDIT_TABLES) {
    assert.equal(await readHasEdits(conn({ [table]: [{ "?column?": 1 }] })), true, table)
    asked.length = 0
  }
  // It stops at the first table with a row.
  assert.equal(await readHasEdits(conn({ [EDIT_TABLES[1]]: [{ x: 1 }] })), true)
  assert.deepEqual(asked.splice(0), EDIT_TABLES.slice(0, 2))
  // A missing table counts as none, the others are still read.
  assert.equal(await readHasEdits(conn({}, [EDIT_TABLES[0], EDIT_TABLES[3]])), false)
  assert.deepEqual(asked.splice(0), [...EDIT_TABLES])
  assert.equal(await readHasEdits(conn({ [EDIT_TABLES[6]]: [{ x: 1 }] }, [EDIT_TABLES[0]])), true)
  assert.equal(overlapped, false)
  assert.equal(await readHasEdits(null), false)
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
const feedConn = ({ native }) => {
  const statements = []
  const copies = new Map()
  const dropped = []
  const conn = {
    statements,
    copies,
    dropped,
    query: async (sql) => {
      statements.push(sql)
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
    conn.send = async (sql) => {
      const match =
        /^\s*COPY \(([\s\S]*)\) TO '([^']+)' \(FORMAT CSV, HEADER, DELIMITER ','\)\s*$/.exec(sql)
      assert.ok(match, `a COPY ... TO file: ${sql}`)
      copies.set(match[2], match[1])
    }
    conn._bindings = {
      copyFileToBuffer: async (name) => new TextEncoder().encode(`header-of:${name}\nrow\n`),
      dropFile: async (name) => dropped.push(name),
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
    assert.ok(copied.includes(source.query), `${table}: its export query is the one copied`)
  }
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

test("a table that is missing is left out of the zip (no pathways.txt for BART)", async () => {
  const { buildFeedZip } = await load(FEED_ZIP)
  const built = await buildFeedZip(feedConn({ native: true }))
  const { names } = await unzip(built.bytes ?? built)
  assert.ok(!names.includes("pathways.txt"))
})

// ---------------------------------------------------------------------------------------------
// The Menu's name

test("the Menu's accessible name is Menu, or Menu, edited: never validation text", async () => {
  const { menuName } = await load(MENU_STATE)
  assert.equal(menuName(false), "Menu")
  assert.equal(menuName(true), "Menu, edited")
  for (const name of [menuName(false), menuName(true)]) {
    assert.doesNotMatch(name, /\d|validation|warning|error|checking/i)
  }
})

test("the header's Menu and side-menu buttons are named from menuName(hasEdits), not from the validation badge", async () => {
  const header = await read("src/client/Header/index.tsx")
  assert.match(header, /menuName\(hasEdits\)/)
  assert.doesNotMatch(header, /menuName\(badge\)/)
  // The Menu trigger (up to the popover's content) carries no validation count, no "Checking…".
  const trigger = header.slice(
    header.indexOf("<PopoverTrigger"),
    header.indexOf("</PopoverTrigger>"),
  )
  assert.ok(trigger.length > 0, "found the Menu trigger")
  assert.doesNotMatch(trigger, /StatusCount|Checking|rechecking|badge/)
})
