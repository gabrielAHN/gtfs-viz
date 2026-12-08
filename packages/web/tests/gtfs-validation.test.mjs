// The in-browser validation client (src/lib/gtfs-validation) against a fake DuckDB-WASM database:
// which path it takes, statement order and progress, cancel, cleanup, the size guard, memory errors,
// and the report JSON and CSV. The real DuckDB-WASM run is gtfs-validation-wasm.test.mjs.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
const result = await build({
  entryPoints: [`${src}/lib/gtfs-validation/index.ts`],
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
})
const code = Buffer.from(result.outputFiles[0].contents).toString("base64")
const v = await import(`data:text/javascript;base64,${code}`)

const DATE = "2026-11-25"
const PREFIX = "gtfs-validate-test"

// Arrow rows have toJSON(); BIGINT columns arrive as bigint.
const arrowRow = (row) => ({ toJSON: () => row })
const result_ = (rows) => ({ toArray: () => rows.map(arrowRow) })

const SUMMARY = [
  { severity: "ERROR", code: "foreign_key_violation", total_notices: 2n },
  { severity: "WARNING", code: "unused_shape", total_notices: 1n },
  { severity: "INFO", code: "unknown_column", total_notices: 1n },
]
const NOTICES = [
  {
    code: "unused_shape",
    severity: "WARNING",
    filename: "shapes.txt",
    csv_row_number: 7n,
    notice: '{"shapeId":"s1","csvRowNumber":7}',
  },
  {
    code: "foreign_key_violation",
    severity: "ERROR",
    filename: "trips.txt",
    csv_row_number: 3n,
    notice: '{"childFieldName":"route_id","fieldValue":"say \\"hi\\", then\\nbye"}',
  },
  {
    code: "foreign_key_violation",
    severity: "ERROR",
    filename: "trips.txt",
    csv_row_number: 2n,
    notice: '{"childFieldName":"route_id","fieldValue":"R9"}',
  },
  {
    code: "unknown_column",
    severity: "INFO",
    filename: null,
    csv_row_number: null,
    notice: '{"filename":"stops.txt","fieldName":"x"}',
  },
]
const STATEMENTS = [
  { step: 1, section: "schema", file: null, sql: "-- schema" },
  { step: 2, section: "begin", file: null, sql: "-- begin" },
  { step: 3, section: "load", file: "stops.txt", sql: "-- load stops" },
  { step: 4, section: "missing", file: "pathways.txt", sql: "-- missing pathways" },
  { step: 5, section: "load", file: "stop_times.txt", sql: "-- load stop_times" },
  { step: 6, section: "finish", file: null, sql: "-- finish rules" },
  { step: 7, section: "finish", file: null, sql: "-- finish summary" },
]

// A fake AsyncDuckDB: logs every call, holds registered files, and answers the client's queries.
const JSON_CHECK = "SELECT loaded FROM duckdb_extensions() WHERE extension_name = 'json'"
const fakeDb = ({
  functions = ["gtfs_validate_sql", "gtfs_validate"],
  jsonLoaded = true,
  onQuery,
} = {}) => {
  const log = []
  const files = new Map([["stops.txt", "importer's own file"]])
  const connections = []
  const types = { gtfs_validate_sql: "table", gtfs_validate: "pragma" }
  const db = {
    log,
    files,
    connections,
    async connect() {
      const conn = {
        closed: false,
        async query(sql) {
          assert.equal(conn.closed, false, "query on a closed connection")
          log.push(sql)
          const custom = await onQuery?.(sql)
          if (custom) return custom
          if (sql === JSON_CHECK) return result_([{ loaded: jsonLoaded }])
          if (sql === "LOAD json") jsonLoaded = true
          if (sql.includes("duckdb_functions()")) {
            return result_(
              functions.map((name) => ({ function_name: name, function_type: types[name] })),
            )
          }
          if (sql.includes("FROM gtfs_validate_sql(")) return result_(STATEMENTS)
          if (sql.startsWith("PRAGMA gtfs_validate(")) return result_(SUMMARY)
          if (sql === "-- finish summary") return result_(SUMMARY)
          if (sql.includes("FROM gtfs_validation_notices")) return result_(NOTICES)
          return result_([])
        },
        async close() {
          conn.closed = true
          log.push("close")
        },
      }
      connections.push(conn)
      log.push("connect")
      return conn
    },
    async registerFileBuffer(name, buffer) {
      assert.ok(buffer instanceof Uint8Array)
      files.set(name, buffer)
      log.push(`register ${name}`)
    },
    async dropFile(name) {
      files.delete(name)
      log.push(`drop ${name}`)
    },
  }
  return db
}

const feed = (sizes = {}) => {
  const names = { "stops.txt": 100, "stop_times.txt": 1000, "shapes.txt": 50, "agency.txt": 10 }
  return {
    label: "bart.zip",
    files: Object.entries({ ...names, ...sizes }).map(([name, sizeBytes]) => ({ name, sizeBytes })),
    read: async (name) => new TextEncoder().encode(`${name} bytes`).buffer,
  }
}

// The run left nothing behind: its one connection closed, only the importer's file still registered.
const assertCleanedUp = (db) => {
  assert.equal(db.connections.length, 1)
  assert.equal(db.connections[0].closed, true)
  assert.deepEqual([...db.files.keys()], ["stops.txt"])
  assert.equal(db.files.get("stops.txt"), "importer's own file")
}

const opts = (extra = {}) => ({ date: DATE, prefix: PREFIX, ...extra })

test("prefers gtfs_validate_sql and runs its statements one by one, in step order", async () => {
  const db = fakeDb()
  const progress = []
  const outcome = await v.validateGTFSFeed(
    db,
    feed(),
    opts({ includeNotices: true, onProgress: (p) => progress.push(p) }),
  )
  assert.equal(outcome.status, "complete")
  assert.equal(outcome.mode, "statements")
  assert.deepEqual(db.log, [
    "connect",
    "SELECT function_name, function_type FROM duckdb_functions() WHERE function_name IN ('gtfs_validate_sql', 'gtfs_validate')",
    JSON_CHECK,
    // Only the validated files present, in the import's file order, under the run's prefix.
    `register ${PREFIX}/stops.txt`,
    `register ${PREFIX}/stop_times.txt`,
    `register ${PREFIX}/shapes.txt`,
    `SELECT step, section, file, sql FROM gtfs_validate_sql('${PREFIX}', '${DATE}') ORDER BY step`,
    "-- schema",
    "-- begin",
    // Each file goes as soon as its load section has run, before the rules need the memory.
    "-- load stops",
    `drop ${PREFIX}/stops.txt`,
    "-- missing pathways",
    "-- load stop_times",
    `drop ${PREFIX}/stop_times.txt`,
    "-- finish rules",
    "-- finish summary",
    "SELECT code, severity, filename, csv_row_number, notice::VARCHAR AS notice FROM gtfs_validation_notices ORDER BY code, filename NULLS FIRST, csv_row_number NULLS FIRST, notice::VARCHAR",
    "close",
    // A file without a load section (here shapes.txt) goes at the end.
    `drop ${PREFIX}/shapes.txt`,
  ])
  assertCleanedUp(db)
  assert.deepEqual(outcome.summary, [
    { severity: "ERROR", code: "foreign_key_violation", totalNotices: 2 },
    { severity: "WARNING", code: "unused_shape", totalNotices: 1 },
    { severity: "INFO", code: "unknown_column", totalNotices: 1 },
  ])
  assert.deepEqual(outcome.counts, { errors: 2, warnings: 1, infos: 1 })
  assert.equal(outcome.notices.length, 4)
  assert.equal(outcome.notices[0].csvRowNumber, 7)

  const steps = progress.filter((p) => p.stage === "validate")
  assert.deepEqual(
    steps.map((p) => [p.step, p.total, p.section, p.file]),
    STATEMENTS.map((s) => [s.step, STATEMENTS.length, s.section, s.file]),
  )
  assert.deepEqual(
    steps.map((p) => p.message),
    [
      "Preparing the validator (step 1 of 7)",
      "Preparing the validator (step 2 of 7)",
      "Reading stops.txt (step 3 of 7)",
      "Noting that pathways.txt is not in the feed (step 4 of 7)",
      "Reading stop_times.txt (step 5 of 7)",
      "Running the validation rules (step 6 of 7)",
      "Running the validation rules (step 7 of 7)",
    ],
  )
  const percents = progress.map((p) => p.percent)
  assert.deepEqual(
    percents,
    [...percents].sort((a, b) => a - b),
  )
  assert.ok(percents.every((p) => p >= 0 && p <= 100))
  assert.deepEqual(
    progress.filter((p) => p.stage === "register").map((p) => p.file),
    ["stops.txt", "stop_times.txt", "shapes.txt"],
  )
})

test("falls back to PRAGMA gtfs_validate when gtfs_validate_sql is missing", async () => {
  const db = fakeDb({ functions: ["gtfs_validate"] })
  const outcome = await v.validateGTFSFeed(db, feed(), opts())
  assert.equal(outcome.status, "complete")
  assert.equal(outcome.mode, "pragma")
  assert.ok(db.log.includes(`PRAGMA gtfs_validate('${PREFIX}', '${DATE}')`))
  assert.ok(!db.log.some((sql) => sql.includes("gtfs_validate_sql(")))
  // Notices are read only when asked for.
  assert.equal(outcome.notices, null)
  assert.ok(!db.log.some((sql) => sql.includes("gtfs_validation_notices")))
  assert.deepEqual(outcome.counts, { errors: 2, warnings: 1, infos: 1 })
  assertCleanedUp(db)
})

test("reports unavailable, registering nothing, when the extension has no validation", async () => {
  const db = fakeDb({ functions: [] })
  const outcome = await v.validateGTFSFeed(db, feed(), opts())
  assert.equal(outcome.status, "unavailable")
  assert.equal(
    outcome.message,
    "Validation needs the gtfs DuckDB extension 1.1.0 or later, and the extension loaded here does not have it.",
  )
  assert.ok(!db.log.some((line) => line.startsWith("register")))
  assertCleanedUp(db)
})

test("a failing prepare (the extension does not load) is reported as unavailable", async () => {
  const db = fakeDb()
  const outcome = await v.validateGTFSFeed(
    db,
    feed(),
    opts({
      prepare: async () => {
        throw new Error("HTTP 404")
      },
    }),
  )
  assert.equal(outcome.status, "unavailable")
  assert.equal(outcome.detail, "HTTP 404")
  assert.deepEqual(db.log, [])
})

test("cancel stops between statements and still cleans up", async () => {
  const controller = new AbortController()
  const db = fakeDb({
    onQuery: (sql) => {
      if (sql === "-- load stops") controller.abort()
    },
  })
  const outcome = await v.validateGTFSFeed(db, feed(), opts({ signal: controller.signal }))
  assert.equal(outcome.status, "cancelled")
  assert.equal(outcome.message, "Validation cancelled.")
  assert.ok(db.log.includes("-- load stops"))
  assert.ok(!db.log.includes("-- missing pathways"), "no statement runs after cancel")
  assertCleanedUp(db)
})

test("cancel during registration drops the files registered so far", async () => {
  const controller = new AbortController()
  const db = fakeDb()
  const original = db.registerFileBuffer
  db.registerFileBuffer = async (name, buffer) => {
    await original(name, buffer)
    controller.abort()
  }
  const outcome = await v.validateGTFSFeed(db, feed(), opts({ signal: controller.signal }))
  assert.equal(outcome.status, "cancelled")
  assert.deepEqual(
    db.log.filter((line) => /^(register|drop) /.test(line)),
    [`register ${PREFIX}/stops.txt`, `drop ${PREFIX}/stops.txt`],
  )
  assertCleanedUp(db)
})

test("an already-aborted signal does nothing", async () => {
  const controller = new AbortController()
  controller.abort()
  const db = fakeDb()
  const outcome = await v.validateGTFSFeed(db, feed(), opts({ signal: controller.signal }))
  assert.equal(outcome.status, "cancelled")
  assert.deepEqual(db.log, [])
})

test("an error closes the connection and drops the files", async () => {
  const db = fakeDb({
    onQuery: (sql) => {
      if (sql === "-- finish rules") throw new Error("Binder Error: no such column")
    },
  })
  const outcome = await v.validateGTFSFeed(db, feed(), opts())
  assert.equal(outcome.status, "failed")
  // The dialog's title already says "Validation failed".
  assert.equal(outcome.message, "Binder Error: no such column")
  assert.equal(outcome.detail, "Binder Error: no such column")
  assertCleanedUp(db)
})

test("an out-of-memory error says to validate with gtfs-tools", async () => {
  const db = fakeDb({
    onQuery: (sql) => {
      if (sql === "-- finish rules") {
        throw new Error("Out of Memory Error: failed to allocate data of size 64.0 MiB")
      }
    },
  })
  const outcome = await v.validateGTFSFeed(db, feed(), opts())
  assert.equal(outcome.status, "out-of-memory")
  assert.equal(
    outcome.message,
    "The browser ran out of memory while validating bart.zip. Validate this feed with gtfs-tools instead: gtfs-tools validate bart.zip",
  )
  assert.match(outcome.detail, /failed to allocate/)
  assertCleanedUp(db)
})

test("the size guard refuses a big stop_times.txt before registering anything", async () => {
  // Paris's 809 MB stop_times.txt is over it; CTA's 362 MB and Budapest's 380 MB are not.
  assert.equal(v.VALIDATION_STOP_TIMES_LIMIT_BYTES, 500_000_000)
  const db = fakeDb()
  const outcome = await v.validateGTFSFeed(
    db,
    feed({ "stop_times.txt": 808_900_000 }),
    opts({ prepare: async () => assert.fail("prepare must not run") }),
  )
  assert.equal(outcome.status, "too-large")
  assert.equal(outcome.fileName, "stop_times.txt")
  assert.equal(outcome.sizeBytes, 808_900_000)
  assert.equal(outcome.limitBytes, 500_000_000)
  assert.equal(
    outcome.message,
    "stop_times.txt is 808.9 MB, over the 500 MB limit for validating in the browser. Validate this feed with gtfs-tools instead: gtfs-tools validate bart.zip",
  )
  assert.deepEqual(db.log, [])

  // At the limit it runs.
  const atLimit = fakeDb()
  const ok = await v.validateGTFSFeed(atLimit, feed({ "stop_times.txt": 500_000_000 }), opts())
  assert.equal(ok.status, "complete")
})

// The fake database with Blob registration, as the app's validation database has.
const blobDb = (extra) => {
  const db = fakeDb(extra)
  db.registerFileBlob = async (name, blob) => {
    assert.ok(blob instanceof Blob)
    db.files.set(name, blob)
    db.log.push(`register blob ${name}`)
  }
  return db
}
const blobFeed = (sizes) => {
  const value = feed(sizes)
  value.read = async () => assert.fail("read() must not run when Blobs are registered")
  value.blob = async (name) => new Blob([`${name} bytes`])
  return value
}

test("with registerFileBlob and feed.blob, files are registered as Blobs", async () => {
  const db = blobDb()
  const outcome = await v.validateGTFSFeed(db, blobFeed(), opts())
  assert.equal(outcome.status, "complete")
  assert.deepEqual(
    db.log.filter((line) => /^(register|drop)/.test(line)),
    [
      `register blob ${PREFIX}/stops.txt`,
      `register blob ${PREFIX}/stop_times.txt`,
      `register blob ${PREFIX}/shapes.txt`,
      `drop ${PREFIX}/stops.txt`,
      `drop ${PREFIX}/stop_times.txt`,
      `drop ${PREFIX}/shapes.txt`,
    ],
  )
  assertCleanedUp(db)

  // Without registerFileBlob, read() and buffers as before.
  const buffers = fakeDb()
  const both = feed()
  both.blob = async () => assert.fail("blob() must not run without registerFileBlob")
  assert.equal((await v.validateGTFSFeed(buffers, both, opts())).status, "complete")
  assert.ok(buffers.log.includes(`register ${PREFIX}/stop_times.txt`))
})

test("the size guard checks a Blob's size", async () => {
  const db = blobDb()
  const listed = blobFeed({ "stop_times.txt": 10 })
  listed.blob = async (name) => new Blob([name === "stop_times.txt" ? new Uint8Array(17) : "x"])
  const outcome = await v.validateGTFSFeed(db, listed, opts({ stopTimesLimitBytes: 16 }))
  assert.equal(outcome.status, "too-large")
  assert.equal(outcome.sizeBytes, 17)
  assert.ok(!db.log.includes(`register blob ${PREFIX}/stop_times.txt`))
  assertCleanedUp(db)
})

test("an error after a file was dropped early does not drop it twice", async () => {
  const db = blobDb({
    onQuery: (sql) => {
      if (sql === "-- finish rules") throw new Error("Out of Memory Error: failed to allocate data")
    },
  })
  const outcome = await v.validateGTFSFeed(db, blobFeed(), opts())
  assert.equal(outcome.status, "out-of-memory")
  const drops = db.log.filter((line) => line.startsWith("drop "))
  assert.deepEqual(drops, [
    `drop ${PREFIX}/stops.txt`,
    `drop ${PREFIX}/stop_times.txt`,
    `drop ${PREFIX}/shapes.txt`,
  ])
  assertCleanedUp(db)
})

test("the size guard also refuses a stop_times.txt that reads larger than the zip listed", async () => {
  // A zip's directory can understate a file's size (or list 0); what counts is the bytes read.
  const db = fakeDb()
  const listed = feed({ "stop_times.txt": 10 })
  const read = listed.read
  listed.read = async (name) => (name === "stop_times.txt" ? new Uint8Array(17) : read(name))
  const outcome = await v.validateGTFSFeed(db, listed, opts({ stopTimesLimitBytes: 16 }))
  assert.equal(outcome.status, "too-large")
  assert.equal(outcome.fileName, "stop_times.txt")
  assert.equal(outcome.sizeBytes, 17)
  assert.equal(outcome.limitBytes, 16)
  assert.match(outcome.message, /^stop_times\.txt is 0 MB, over the 0 MB limit/)
  // Never registered, and what was registered before it is dropped.
  assert.ok(!db.log.includes(`register ${PREFIX}/stop_times.txt`))
  assert.ok(!db.log.some((line) => line.startsWith("SELECT step")))
  assertCleanedUp(db)

  // Bytes at the limit run.
  const atLimit = fakeDb()
  const exact = feed({ "stop_times.txt": 10 })
  exact.read = async (name) => (name === "stop_times.txt" ? new Uint8Array(16) : read(name))
  const ok = await v.validateGTFSFeed(atLimit, exact, opts({ stopTimesLimitBytes: 16 }))
  assert.equal(ok.status, "complete")
})

test("the gtfs-tools command shows a plain zip name, or a placeholder", () => {
  assert.equal(v.gtfsToolsCommand("mta-bus_2026.zip"), "gtfs-tools validate mta-bus_2026.zip")
  assert.equal(v.gtfsToolsCommand("my feed.zip"), "gtfs-tools validate <feed.zip>")
  assert.equal(v.gtfsToolsCommand("$(rm).zip"), "gtfs-tools validate <feed.zip>")
})

test("the default date is today in local time", async () => {
  assert.equal(v.localDate(new Date(2026, 0, 5, 23, 59)), "2026-01-05")
  const db = fakeDb({ functions: ["gtfs_validate"] })
  const outcome = await v.validateGTFSFeed(db, feed(), { prefix: PREFIX })
  assert.equal(outcome.date, v.localDate())
  assert.ok(db.log.includes(`PRAGMA gtfs_validate('${PREFIX}', '${v.localDate()}')`))
})

test("each run registers under a new prefix by default", async () => {
  const dirs = []
  for (let i = 0; i < 2; i++) {
    const db = fakeDb({ functions: ["gtfs_validate"] })
    await v.validateGTFSFeed(db, feed(), { date: DATE })
    const pragma = db.log.find((sql) => sql.startsWith("PRAGMA"))
    dirs.push(/^PRAGMA gtfs_validate\('(gtfs-validate-[a-z0-9]+-\d+)'/.exec(pragma)[1])
    assertCleanedUp(db)
  }
  assert.notEqual(dirs[0], dirs[1])
})

test("the report JSON is gtfs-tools' shape, notices parsed and in report order", async () => {
  const db = fakeDb()
  const outcome = await v.validateGTFSFeed(db, feed(), opts({ includeNotices: true }))
  const report = v.buildReport(outcome.summary, outcome.notices, outcome.label, outcome.date)
  assert.equal(
    v.renderReportJson(report),
    `${JSON.stringify(
      {
        summary: {
          validator: "gtfs DuckDB extension",
          dateForValidation: "2026-11-25",
          gtfsInput: "bart.zip",
          counts: { errors: 2, warnings: 1, infos: 1 },
        },
        notices: [
          {
            code: "foreign_key_violation",
            severity: "ERROR",
            totalNotices: 2,
            sampleNotices: [
              { childFieldName: "route_id", fieldValue: "R9" },
              { childFieldName: "route_id", fieldValue: 'say "hi", then\nbye' },
            ],
          },
          {
            code: "unused_shape",
            severity: "WARNING",
            totalNotices: 1,
            sampleNotices: [{ shapeId: "s1", csvRowNumber: 7 }],
          },
          {
            code: "unknown_column",
            severity: "INFO",
            totalNotices: 1,
            sampleNotices: [{ filename: "stops.txt", fieldName: "x" }],
          },
        ],
      },
      null,
      2,
    )}\n`,
  )
})

test("the notices CSV quotes quotes, commas and newlines (RFC 4180)", async () => {
  const db = fakeDb()
  const outcome = await v.validateGTFSFeed(db, feed(), opts({ includeNotices: true }))
  assert.equal(
    v.renderNoticesCsv(outcome.summary, outcome.notices),
    [
      "code,severity,filename,csv_row_number,notice",
      'foreign_key_violation,ERROR,trips.txt,2,"{""childFieldName"":""route_id"",""fieldValue"":""R9""}"',
      'foreign_key_violation,ERROR,trips.txt,3,"{""childFieldName"":""route_id"",""fieldValue"":""say \\""hi\\"", then\\nbye""}"',
      'unused_shape,WARNING,shapes.txt,7,"{""shapeId"":""s1"",""csvRowNumber"":7}"',
      'unknown_column,INFO,,,"{""filename"":""stops.txt"",""fieldName"":""x""}"',
    ]
      .map((line) => `${line}\r\n`)
      .join(""),
  )
  // A field with a real newline and comma is quoted as one field.
  const raw = v.renderNoticesCsv(
    [{ severity: "INFO", code: "c", totalNotices: 1 }],
    [{ code: "c", severity: "INFO", filename: "a,b.txt", csvRowNumber: 1, notice: 'x\ny"z' }],
  )
  assert.equal(
    raw,
    'code,severity,filename,csv_row_number,notice\r\nc,INFO,"a,b.txt",1,"x\ny""z"\r\n',
  )
  // A bare line break, with no quote or comma beside it, is quoted too.
  const lines = v.renderNoticesCsv(
    [{ severity: "INFO", code: "c", totalNotices: 2 }],
    [
      { code: "c", severity: "INFO", filename: "a.txt", csvRowNumber: 1, notice: "a\nb" },
      { code: "c", severity: "INFO", filename: "a.txt", csvRowNumber: 2, notice: "a\rb" },
    ],
  )
  assert.equal(
    lines,
    'code,severity,filename,csv_row_number,notice\r\nc,INFO,a.txt,1,"a\nb"\r\nc,INFO,a.txt,2,"a\rb"\r\n',
  )
})

test("counts add up each severity's notices", () => {
  // Distinct totals per severity, so a mix-up between two of them shows.
  assert.deepEqual(
    v.countNotices([
      { severity: "ERROR", code: "a", totalNotices: 2 },
      { severity: "WARNING", code: "b", totalNotices: 3 },
      { severity: "INFO", code: "c", totalNotices: 5 },
      { severity: "WARNING", code: "d", totalNotices: 7 },
      { severity: "INFO", code: "e", totalNotices: 11 },
    ]),
    { errors: 2, warnings: 10, infos: 16 },
  )
})

test("an empty summary is a clean pass", async () => {
  const db = fakeDb({
    functions: ["gtfs_validate"],
    onQuery: (sql) => (sql.startsWith("PRAGMA") ? result_([]) : undefined),
  })
  const outcome = await v.validateGTFSFeed(db, feed(), opts({ includeNotices: true }))
  assert.equal(outcome.status, "complete")
  assert.deepEqual(outcome.counts, { errors: 0, warnings: 0, infos: 0 })
  const report = v.buildReport(outcome.summary, [], outcome.label, outcome.date)
  assert.deepEqual(report.notices, [])
})

test("loads DuckDB's json extension when it is not loaded, before registering anything", async () => {
  const db = fakeDb({ jsonLoaded: false })
  const outcome = await v.validateGTFSFeed(db, feed(), opts())
  assert.equal(outcome.status, "complete")
  const at = db.log.indexOf(JSON_CHECK)
  assert.deepEqual(db.log.slice(at, at + 3), [JSON_CHECK, "INSTALL json", "LOAD json"])
  assert.ok(db.log.findIndex((line) => line.startsWith("register")) > at + 2)
  assertCleanedUp(db)
})

test("reports validation as unavailable when json cannot be loaded, and cleans up", async () => {
  const db = fakeDb({
    jsonLoaded: false,
    onQuery: (sql) => {
      if (sql === "LOAD json") throw new Error("HTTP 404 json.duckdb_extension.wasm")
    },
  })
  const outcome = await v.validateGTFSFeed(db, feed(), opts())
  assert.equal(outcome.status, "unavailable")
  assert.equal(outcome.message, v.JSON_UNAVAILABLE_MESSAGE)
  assert.match(outcome.detail, /404/)
  assert.ok(!db.log.some((line) => line.startsWith("register")))
  assertCleanedUp(db)
})
