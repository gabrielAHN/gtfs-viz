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
  // Vite's import.meta.env: not a dev build (the test-only hooks are off).
  define: { "import.meta.env": JSON.stringify({ DEV: false }) },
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
const FIXES_CHECK =
  "SELECT 1 AS found FROM duckdb_functions() WHERE function_name = 'gtfs_validation_fixes' LIMIT 1"
const fakeDb = ({
  functions = ["gtfs_validate_sql", "gtfs_validate"],
  jsonLoaded = true,
  // Whether the extension has gtfs_validation_fixes() (gtfs 1.2.0).
  fixes = false,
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
          if (sql === FIXES_CHECK) return result_(fixes ? [{ found: 1 }] : [])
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
    // This extension has no fixes to read.
    FIXES_CHECK,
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

test("the memory check refuses a feed over the validation budget before registering anything", async () => {
  // Paris's 809 MB stop_times.txt is over it (memory.ts, measured).
  const db = fakeDb()
  const outcome = await v.validateGTFSFeed(
    db,
    feed({ "stop_times.txt": 808_900_000 }),
    opts({ prepare: async () => assert.fail("prepare must not run") }),
  )
  const check = v.checkValidationMemory(
    Object.entries(feed({ "stop_times.txt": 808_900_000 }).files).map(([, file]) => file),
  )
  assert.equal(check.fits, false)
  assert.equal(outcome.status, "too-large")
  assert.equal(outcome.fileName, "stop_times.txt")
  // The memory refusal's own fields; sizeBytes/limitBytes stay a file's size and its limit.
  assert.equal(outcome.estimatedBytes, check.estimatedBytes)
  assert.equal(outcome.budgetBytes, v.VALIDATION_MEMORY_BUDGET_BYTES)
  assert.equal(outcome.sizeBytes, undefined)
  assert.equal(outcome.limitBytes, undefined)
  assert.equal(
    outcome.message,
    v.memoryTooLargeMessage(check.estimatedBytes, v.VALIDATION_MEMORY_BUDGET_BYTES, "bart.zip"),
  )
  assert.match(
    outcome.message,
    /^Validating these files needs about [\d.]+ GB of memory, over the [\d.]+ GB the browser has for validation\. Validate this feed with gtfs-tools instead: gtfs-tools validate bart\.zip$/,
  )
  assert.deepEqual(db.log, [])

  // At the budget it runs.
  const atBudget = fakeDb()
  const ok = await v.validateGTFSFeed(
    atBudget,
    feed({ "stop_times.txt": 808_900_000 }),
    opts({ memoryBudgetBytes: check.estimatedBytes }),
  )
  assert.equal(ok.status, "complete")
})

test("the memory check also counts the bytes read when the zip listed less", async () => {
  const db = fakeDb()
  const listed = feed({ "stop_times.txt": 10 })
  const read = listed.read
  listed.read = async (name) => (name === "stop_times.txt" ? new Uint8Array(4000) : read(name))
  const small = v.checkValidationMemory(listed.files).estimatedBytes
  const outcome = await v.validateGTFSFeed(db, listed, opts({ memoryBudgetBytes: small + 100 }))
  assert.equal(outcome.status, "too-large")
  assert.ok(!db.log.includes(`register ${PREFIX}/stop_times.txt`))
  assertCleanedUp(db)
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

// --- row keys for row-level notices (resolveRowKeys) ----------------------------------------------

const COLUMNS_SQL = "FROM duckdb_columns() WHERE table_name IN"
const columnRows = (table, names) => names.map((name) => ({ table_name: table, column_name: name }))
const TRIPS_COLUMNS = columnRows("gtfs_v_trips", [
  "csv_row_number",
  "route_id",
  "service_id",
  "trip_id",
  "shape_id",
  "trip_headsign",
])
const rowNotice = (code, filename, csv_row_number, notice = "{}") => ({
  code,
  severity: "ERROR",
  filename,
  csv_row_number: BigInt(csv_row_number),
  notice,
})

// A database whose notices and validator row tables are given.
const rowKeyDb = ({ notices, columns, rows = () => [], fail }) => {
  const asked = []
  const db = fakeDb({
    onQuery: (sql) => {
      if (sql.includes("FROM gtfs_validation_notices")) return result_(notices)
      if (sql.includes(COLUMNS_SQL)) {
        asked.push(sql)
        return result_(columns)
      }
      if (/FROM gtfs_v_\w+ WHERE/.test(sql)) {
        asked.push(sql)
        if (fail) throw new Error(fail)
        return result_(rows(sql))
      }
    },
  })
  return { db, asked }
}

test("resolveRowKeys reads the ids of a row-level notice's row from the validator's TEMP table", async () => {
  const { db, asked } = rowKeyDb({
    notices: [
      rowNotice("foreign_key_violation", "trips.txt", 3),
      rowNotice("invalid_url", "trips.txt", 2),
      // About a stop of its own: no row key needed.
      {
        code: "stops_too_close",
        severity: "WARNING",
        filename: "stops.txt",
        csv_row_number: 4n,
        notice: '{"stopId1":"A","stopId2":"B"}',
      },
      // File-level: no row.
      {
        code: "missing_required_column",
        severity: "ERROR",
        filename: "stops.txt",
        csv_row_number: null,
        notice: "{}",
      },
      // A file the app does not key (agency.txt).
      rowNotice("invalid_url", "agency.txt", 2),
    ],
    columns: TRIPS_COLUMNS,
    rows: () => [
      {
        csv_row_number: 2n,
        route_id: "R1",
        service_id: "WKDY",
        trip_id: "T2",
        shape_id: "",
      },
      {
        csv_row_number: 3n,
        route_id: "R9",
        service_id: "WKDY",
        trip_id: "T3",
        shape_id: null,
      },
    ],
  })
  const progress = []
  const outcome = await v.validateGTFSFeed(
    db,
    feed(),
    opts({ includeNotices: true, resolveRowKeys: true, onProgress: (p) => progress.push(p) }),
  )
  assert.equal(outcome.status, "complete")
  // One query for the table's columns, one for the rows; integers inlined; only the columns the
  // table has (it has no stop_id..., the key columns of trips.txt it lacks are not asked for).
  assert.deepEqual(asked, [
    "SELECT table_name, column_name FROM duckdb_columns() WHERE table_name IN ('gtfs_v_trips')",
    'SELECT csv_row_number, "trip_id"::VARCHAR AS "trip_id", "route_id"::VARCHAR AS "route_id", "service_id"::VARCHAR AS "service_id", "shape_id"::VARCHAR AS "shape_id" FROM gtfs_v_trips WHERE csv_row_number IN (2, 3)',
  ])
  const keyOf = (row) =>
    outcome.notices.find((n) => n.filename === row.filename && n.csvRowNumber === row.row)?.rowKey
  assert.deepEqual(keyOf({ filename: "trips.txt", row: 2 }), {
    trip_id: "T2",
    route_id: "R1",
    service_id: "WKDY",
  })
  assert.deepEqual(keyOf({ filename: "trips.txt", row: 3 }), {
    trip_id: "T3",
    route_id: "R9",
    service_id: "WKDY",
  })
  assert.equal(keyOf({ filename: "stops.txt", row: 4 }), undefined)
  assert.equal(keyOf({ filename: "agency.txt", row: 2 }), undefined)
  assert.equal(outcome.notices.filter((n) => n.rowKey).length, 2)
  // Progress says how many notices it reads rows for; the connection closes after.
  assert.deepEqual(
    progress.filter((p) => p.stage === "notices").map((p) => p.message),
    ["Reading the notices", "Reading the rows of 2 notices"],
  )
  const percents = progress.map((p) => p.percent)
  assert.deepEqual(
    percents,
    [...percents].sort((a, b) => a - b),
  )
  const lastQuery = db.log.findLastIndex((line) => line.includes("FROM gtfs_v_trips WHERE"))
  assert.ok(db.log.indexOf("close") > lastQuery, "the rows are read before the connection closes")
  assertCleanedUp(db)
})

test("resolveRowKeys reads the row of a notice whose filename column is empty from its code's file", async () => {
  // bidirectional_exit_gate names no file (the extension stores filename NULL): its row is in pathways.txt.
  const PATHWAYS_COLUMNS = columnRows("gtfs_v_pathways", [
    "csv_row_number",
    "pathway_id",
    "from_stop_id",
    "to_stop_id",
  ])
  const { db, asked } = rowKeyDb({
    notices: [
      rowNotice(
        "bidirectional_exit_gate",
        null,
        6,
        '{"csvRowNumber":6,"pathwayMode":7,"isBidirectional":1}',
      ),
    ],
    columns: PATHWAYS_COLUMNS,
    rows: () => [
      { csv_row_number: 6n, pathway_id: "PW_GATE", from_stop_id: "E2", to_stop_id: "G1" },
    ],
  })
  const outcome = await v.validateGTFSFeed(
    db,
    feed(),
    opts({ includeNotices: true, resolveRowKeys: true }),
  )
  assert.equal(outcome.status, "complete")
  assert.equal(asked.length, 2, asked.join("\n"))
  assert.match(asked[1], /FROM gtfs_v_pathways WHERE csv_row_number IN \(6\)/)
  const gate = outcome.notices.find((n) => n.code === "bidirectional_exit_gate")
  assert.deepEqual(gate.rowKey, { pathway_id: "PW_GATE", from_stop_id: "E2", to_stop_id: "G1" })
  // The notice itself is stored as the validator reported it.
  assert.equal(gate.filename, null)
  assertCleanedUp(db)
})

test("resolveRowKeys asks only when requested", async () => {
  const { db, asked } = rowKeyDb({
    notices: [rowNotice("invalid_url", "trips.txt", 2)],
    columns: TRIPS_COLUMNS,
  })
  const outcome = await v.validateGTFSFeed(db, feed(), opts({ includeNotices: true }))
  assert.deepEqual(asked, [])
  assert.equal(outcome.notices[0].rowKey, undefined)
  // Without notices there is nothing to resolve either.
  const second = rowKeyDb({ notices: [], columns: TRIPS_COLUMNS })
  await v.validateGTFSFeed(second.db, feed(), opts({ resolveRowKeys: true }))
  assert.deepEqual(second.asked, [])
})

test("resolveRowKeys reads at most 2,000 row numbers per query, per file", async () => {
  const stopTimes = Array.from({ length: 4500 }, (_, index) =>
    rowNotice("invalid_integer", "stop_times.txt", index + 2),
  )
  // The same row twice is read once.
  stopTimes.push(rowNotice("missing_required_field", "stop_times.txt", 2))
  const stops = [rowNotice("invalid_float", "stops.txt", 7)]
  const { db, asked } = rowKeyDb({
    notices: [...stopTimes, ...stops],
    columns: [
      ...columnRows("gtfs_v_stop_times", ["csv_row_number", "trip_id", "stop_id", "stop_sequence"]),
      ...columnRows("gtfs_v_stops", ["csv_row_number", "stop_id", "parent_station"]),
    ],
    rows: (sql) => {
      const numbers = sql
        .slice(sql.lastIndexOf("(") + 1, -1)
        .split(", ")
        .map(Number)
      return numbers.map((number) => ({
        csv_row_number: BigInt(number),
        trip_id: `T${number}`,
        stop_id: `S${number}`,
        stop_sequence: number,
        parent_station: "",
      }))
    },
  })
  const outcome = await v.validateGTFSFeed(
    db,
    feed(),
    opts({ includeNotices: true, resolveRowKeys: true }),
  )
  const queries = asked.filter((sql) => sql.includes("WHERE csv_row_number"))
  const sizes = queries.map((sql) => sql.slice(sql.lastIndexOf("(") + 1, -1).split(", ").length)
  assert.deepEqual(sizes, [2000, 2000, 500, 1])
  assert.ok(queries[3].includes("FROM gtfs_v_stops"))
  const hit = outcome.notices.find(
    (n) => n.filename === "stop_times.txt" && n.csvRowNumber === 4001,
  )
  assert.deepEqual(hit.rowKey, { trip_id: "T4001", stop_id: "S4001", stop_sequence: "4001" })
  assert.deepEqual(outcome.notices.find((n) => n.filename === "stops.txt").rowKey, {
    stop_id: "S7",
  })
  assert.equal(outcome.notices.filter((n) => n.rowKey).length, 4501 + 1)
})

test("resolveRowKeys: a table or column the extension lacks gives no row keys, not a failure", async () => {
  const notices = [rowNotice("invalid_url", "trips.txt", 2)]
  // No such table.
  const missing = rowKeyDb({ notices, columns: [] })
  const first = await v.validateGTFSFeed(
    missing.db,
    feed(),
    opts({ includeNotices: true, resolveRowKeys: true }),
  )
  assert.equal(first.status, "complete")
  assert.equal(first.notices[0].rowKey, undefined)
  assert.equal(missing.asked.length, 1, "only the column lookup")
  // A table without csv_row_number.
  const noNumber = rowKeyDb({ notices, columns: columnRows("gtfs_v_trips", ["trip_id"]) })
  const second = await v.validateGTFSFeed(
    noNumber.db,
    feed(),
    opts({ includeNotices: true, resolveRowKeys: true }),
  )
  assert.equal(second.status, "complete")
  assert.equal(second.notices[0].rowKey, undefined)
})

test("resolveRowKeys: a failing query sets no row keys, warns, and the outcome stays complete", async () => {
  const warnings = []
  const { db } = rowKeyDb({
    notices: [rowNotice("invalid_url", "trips.txt", 2), rowNotice("invalid_url", "stops.txt", 3)],
    columns: [...TRIPS_COLUMNS, ...columnRows("gtfs_v_stops", ["csv_row_number", "stop_id"])],
    rows: (sql) =>
      sql.includes("gtfs_v_stops")
        ? [{ csv_row_number: 3n, stop_id: "S1" }]
        : [{ csv_row_number: 2n, trip_id: "T1" }],
    fail: null,
  })
  // Fail the second file's query only: nothing is set, even for the first file.
  const original = db.connect
  db.connect = async () => {
    const conn = await original()
    const query = conn.query
    conn.query = async (sql) => {
      if (sql.includes("FROM gtfs_v_stops WHERE")) throw new Error("Catalog Error: no gtfs_v_stops")
      return query(sql)
    }
    return conn
  }
  const outcome = await v.validateGTFSFeed(
    db,
    feed(),
    opts({
      includeNotices: true,
      resolveRowKeys: true,
      warn: (message, detail) => warnings.push([message, detail]),
    }),
  )
  assert.equal(outcome.status, "complete")
  assert.deepEqual(outcome.counts, { errors: 2, warnings: 1, infos: 1 })
  assert.equal(outcome.notices.length, 2)
  assert.ok(outcome.notices.every((n) => n.rowKey === undefined))
  assert.deepEqual(warnings, [
    ["Could not read the rows of the validation notices:", "Catalog Error: no gtfs_v_stops"],
  ])
  assertCleanedUp(db)
})

test("resolveRowKeys: cancel while reading rows ends the run cancelled and cleans up", async () => {
  const controller = new AbortController()
  const { db } = rowKeyDb({
    notices: [rowNotice("invalid_url", "trips.txt", 2)],
    columns: TRIPS_COLUMNS,
    rows: () => {
      controller.abort()
      return [{ csv_row_number: 2n, trip_id: "T1" }]
    },
  })
  const outcome = await v.validateGTFSFeed(
    db,
    feed(),
    opts({ includeNotices: true, resolveRowKeys: true, signal: controller.signal }),
  )
  assert.equal(outcome.status, "cancelled")
  assertCleanedUp(db)
})

// --- row keys from the raw file for rows the validator dropped ------------------------------------

const clientBuild = await build({
  entryPoints: [`${src}/lib/gtfs-validation/client.ts`],
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
  alias: { "@": src },
  // Vite's import.meta.env: not a dev build (the test-only hooks are off).
  define: { "import.meta.env": JSON.stringify({ DEV: false }) },
})
const clientModule = await import(
  `data:text/javascript;base64,${Buffer.from(clientBuild.outputFiles[0].contents).toString("base64")}`
)

const fieldNotice = (code, filename, csvRowNumber, fields) => ({
  code,
  severity: "ERROR",
  filename,
  csvRowNumber,
  notice: JSON.stringify({ filename, csvRowNumber, ...fields }),
})

test("rawRowAgrees: the raw row must agree with its notice, else it is not the row", () => {
  const agrees = clientModule.rawRowAgrees
  const invalidUrl = fieldNotice("invalid_url", "stops.txt", 2, {
    fieldName: "stop_url",
    fieldValue: "not a url",
  })
  assert.equal(agrees(invalidUrl, { stop_id: "A", stop_url: "not a url" }), true)
  assert.equal(agrees(invalidUrl, { stop_id: "A", stop_url: "https://x.org" }), false)
  assert.equal(agrees(invalidUrl, { stop_id: "A", stop_url: null }), false)
  assert.equal(agrees(invalidUrl, { stop_id: "A" }), false, "no such column")
  // The notice names the value without the spaces around it.
  assert.equal(agrees(invalidUrl, { stop_id: "A", stop_url: " not a url " }), true)
  // A value that is a number in the notice is text in the raw row.
  const integer = fieldNotice("invalid_integer", "stop_times.txt", 3, {
    fieldName: "stop_sequence",
    fieldValue: 12,
  })
  assert.equal(agrees(integer, { stop_sequence: "12" }), true)
  // No field to compare: no row key.
  assert.equal(
    agrees(fieldNotice("invalid_character", "stops.txt", 2, {}), { stop_id: "A" }),
    false,
  )
  const missing = fieldNotice("missing_required_field", "stops.txt", 2, { fieldName: "stop_name" })
  assert.equal(agrees(missing, { stop_id: "A", stop_name: "" }), true)
  assert.equal(agrees(missing, { stop_id: "A", stop_name: "Lake" }), false)
  assert.equal(agrees(missing, { stop_id: "A", stop_name: null }), false)
  // invalid_row_length: only a short row can be counted (its missing values are null).
  const length = fieldNotice("invalid_row_length", "stops.txt", 4, { rowLength: 2, headerCount: 4 })
  assert.equal(agrees(length, { a: "1", b: "2", c: null, d: null }), true)
  assert.equal(agrees(length, { a: "1", b: "2", c: "3", d: null }), false)
  assert.equal(agrees(length, { a: "1", b: "2", c: "3", d: "4" }), false)
  const long = fieldNotice("invalid_row_length", "stops.txt", 4, { rowLength: 6, headerCount: 4 })
  assert.equal(agrees(long, { a: "1", b: "2", c: "3", d: "4" }), false)
})

const RAW_COLUMNS = columnRows("gtfs_v_stops", ["csv_row_number", "stop_id", "parent_station"])
const rawFeed = () => ({
  ...feed(),
  files: [{ name: "stops.txt", sizeBytes: 100 }],
  read: async () => new TextEncoder().encode("stop_id,stop_url\n").buffer,
})

// A database whose gtfs_v_stops has no rows (the validator dropped them) and whose raw file read
// gives `raw` (by row number).
const rawDb = ({ notices, raw, fail }) => {
  const reads = []
  const db = fakeDb({
    onQuery: (sql) => {
      if (sql.includes("FROM gtfs_validation_notices")) return result_(notices)
      if (sql.includes(COLUMNS_SQL)) return result_(RAW_COLUMNS)
      if (sql.includes("FROM gtfs_v_stops WHERE")) return result_([])
      if (sql.includes("read_csv(")) {
        reads.push(sql)
        if (fail) throw new Error(fail)
        const wanted = sql
          .slice(sql.lastIndexOf("n IN (") + 6, -1)
          .split(", ")
          .map(Number)
        return result_(
          wanted
            .filter((n) => raw[n - 1])
            .map((n) => ({ n: String(n), row: JSON.stringify({ n, ...raw[n - 1] }) })),
        )
      }
    },
  })
  return { db, reads }
}

test("raw rows: a dropped row's ids come from the raw file when it agrees with the notice", async () => {
  const { db, reads } = rawDb({
    notices: [
      fieldNotice("invalid_url", "stops.txt", 2, {
        fieldName: "stop_url",
        fieldValue: "not a url",
      }),
      // Row 4 holds another value than the notice says: the numbering drifted, no key.
      fieldNotice("invalid_url", "stops.txt", 4, { fieldName: "stop_url", fieldValue: "bad" }),
      // Nothing to compare: no key.
      fieldNotice("invalid_character", "stops.txt", 3, {}),
    ].map((n) => ({
      code: n.code,
      severity: n.severity,
      filename: n.filename,
      csv_row_number: BigInt(n.csvRowNumber),
      notice: n.notice,
    })),
    raw: [
      { stop_id: "A10-1", stop_url: "not a url", parent_station: "LAKE" },
      { stop_id: "A20", stop_url: "" },
      { stop_id: "A30", stop_url: "https://fine.example" },
    ],
  })
  const progress = []
  const outcome = await v.validateGTFSFeed(
    db,
    rawFeed(),
    opts({
      includeNotices: true,
      resolveRowKeys: true,
      onProgress: (p) => progress.push(p.message),
    }),
  )
  assert.equal(outcome.status, "complete")
  const keys = outcome.notices.map((n) => [n.csvRowNumber, n.rowKey])
  assert.deepEqual(keys, [
    [2, { stop_id: "A10-1", parent_station: "LAKE" }],
    [4, undefined],
    [3, undefined],
  ])
  // One read of the raw file for the file's wanted rows, numbers shifted by the header.
  assert.equal(reads.length, 1)
  assert.ok(reads[0].includes("FROM read_csv('gtfs-validate-test/stops.txt'"))
  assert.ok(reads[0].includes("WHERE n IN (1, 2, 3)"))
  for (const option of [
    "all_varchar = true",
    "delim = ','",
    "quote = '\"'",
    "escape = '\"'",
    "null_padding = true",
  ]) {
    assert.ok(reads[0].includes(option), option)
  }
  assert.ok(progress.includes("Reading the rows of stops.txt"))
  // The file was registered again for the read, and dropped with the rest.
  assert.ok(db.log.includes("register gtfs-validate-test/stops.txt"))
  assertCleanedUp(db)
})

test("raw rows: a failing read gives no keys from the raw file, warns, outcome unchanged", async () => {
  const warnings = []
  const { db } = rawDb({
    notices: [
      {
        code: "invalid_url",
        severity: "ERROR",
        filename: "stops.txt",
        csv_row_number: 2n,
        notice: '{"fieldName":"stop_url","fieldValue":"x"}',
      },
    ],
    raw: [],
    fail: "Invalid Input Error: parallel",
  })
  const outcome = await v.validateGTFSFeed(
    db,
    rawFeed(),
    opts({
      includeNotices: true,
      resolveRowKeys: true,
      warn: (message, detail) => warnings.push([message, detail]),
    }),
  )
  assert.equal(outcome.status, "complete")
  assert.equal(outcome.notices[0].rowKey, undefined)
  assert.deepEqual(warnings, [
    ["Could not read the rows of the validation notices:", "Invalid Input Error: parallel"],
  ])
  assertCleanedUp(db)
})

test("raw rows: nothing is read for a file whose notices all have keys, or is not in the feed", async () => {
  const { db, reads } = rawDb({
    notices: [
      {
        code: "invalid_url",
        severity: "ERROR",
        filename: "trips.txt",
        csv_row_number: 2n,
        notice: '{"fieldName":"x","fieldValue":"y"}',
      },
    ],
    raw: [],
  })
  const outcome = await v.validateGTFSFeed(
    db,
    rawFeed(),
    opts({ includeNotices: true, resolveRowKeys: true }),
  )
  assert.equal(outcome.status, "complete")
  assert.deepEqual(reads, [], "trips.txt is not in the feed")
})

// Notices with fixes: a stop's name, a stop time without its arrival, a value of routes.txt the
// validator could not read (it keeps no typed row, so the row has no key), and a shape's.
const FIXED_NOTICES = [
  rowNotice("mixed_case_recommended_field", "stops.txt", 3),
  rowNotice("stop_time_with_only_arrival_or_departure_time", "stop_times.txt", 5),
  rowNotice("invalid_color", "routes.txt", 2),
  rowNotice("equal_shape_distance_same_coordinates", "shapes.txt", 9),
]
const fixRow = (at, { field, from, to, key }) => {
  const { code, notice, filename, csv_row_number } = FIXED_NOTICES[at]
  const columns = Object.entries(key ?? {}).map(([column, value]) => [`key_${column}`, value])
  return {
    step: 10n * BigInt(at + 1),
    code,
    notice,
    filename,
    csv_row_number,
    field,
    old_value: from,
    new_value: to,
    description: `Fix ${at}.`,
    ...Object.fromEntries(columns),
  }
}
const FIX_ROWS = [
  fixRow(0, { field: "stop_name", from: "MAIN ST", to: "Main St", key: { stop_id: "S1" } }),
  fixRow(1, {
    field: "arrival_time",
    from: null,
    to: "09:00:00",
    key: { trip_id: "T1", stop_sequence: "1" },
  }),
  fixRow(2, { field: "route_color", from: "#1A2B3C", to: "1A2B3C" }),
]
// The rows that the app finds in the files, by their id. They are on the lines of their notices.
const APP_ROWS = {
  S1: { stop_id: "S1", stop_name: "MAIN ST" },
  "T1,1": { trip_id: "T1", stop_sequence: "1", arrival_time: null },
}
const foundRow = (id, values) => ({
  gtfs_viz_id: id,
  ...values,
  gtfs_viz_cells: JSON.stringify(Object.values(values)),
})
const appRow = (id) => foundRow(id, APP_ROWS[id])
const FIXES_TEXT = {
  "stops.txt": "stop_id,stop_name\r\nS0,Old Orchard\r\nS1,MAIN ST\r\n",
  "stop_times.txt": `trip_id,stop_sequence,arrival_time\n${"T0,1,08:00:00\n".repeat(3)}T1,1,\n`,
}
// `reads`: the files read, in order.
const fixesFeed = (texts = FIXES_TEXT, reads = []) => ({
  ...feed(),
  read: async (name) => {
    reads.push(name)
    return new TextEncoder().encode(texts[name] ?? `${name} bytes`).buffer
  },
})
const readFrom = (sql) => /read_csv_auto\('([^']+)'/.exec(sql)[1]
// The ids a file is asked for.
const idsAsked = (sql) =>
  JSON.parse(/from_json\('(.*)', '\["VARCHAR"\]'\)/.exec(sql)[1].replaceAll("''", "'"))
const fixesDb = ({ failOn, onRead } = {}) =>
  fakeDb({
    fixes: true,
    onQuery: (sql) => {
      if (failOn && sql.includes(failOn)) throw new Error("Binder Error: no such thing")
      if (sql.includes("FROM gtfs_validation_notices")) return result_(FIXED_NOTICES)
      const filename = /FROM gtfs_viz_fixes f .*WHERE f\.filename = '([^']+)'/.exec(sql)?.[1]
      if (filename) return result_(FIX_ROWS.filter((row) => row.filename === filename))
      if (sql.includes("read_csv_auto(")) {
        onRead?.(sql)
        return result_(idsAsked(sql).map(appRow))
      }
    },
  })

test("the notices get their fixes, after the report is handed over", async () => {
  const db = fixesDb()
  const progress = []
  const reports = []
  const reads = []
  const outcome = await v.validateGTFSFeed(
    db,
    fixesFeed(FIXES_TEXT, reads),
    opts({
      includeNotices: true,
      onProgress: (p) => progress.push(p),
      onReport: (report) =>
        reports.push({
          at: db.log.length,
          status: report.status,
          fixes: report.notices.filter((notice) => notice.fix).length,
        }),
    }),
  )
  assert.equal(outcome.status, "complete")
  // A worker that fails on the fixes has given its report already.
  assert.deepEqual(reports, [{ at: db.log.indexOf(FIXES_CHECK), status: "complete", fixes: 0 }])
  const byCode = Object.fromEntries(outcome.notices.map((notice) => [notice.code, notice.fix]))
  assert.deepEqual(byCode, {
    mixed_case_recommended_field: {
      description: "Fix 0.",
      edits: [
        {
          filename: "stops.txt",
          key: { stop_id: "S1" },
          field: "stop_name",
          oldValue: "MAIN ST",
          newValue: "Main St",
          step: 10,
        },
      ],
    },
    stop_time_with_only_arrival_or_departure_time: {
      description: "Fix 1.",
      edits: [
        {
          filename: "stop_times.txt",
          key: { trip_id: "T1", stop_sequence: "1" },
          field: "arrival_time",
          oldValue: null,
          newValue: "09:00:00",
          step: 20,
        },
      ],
    },
    // The ids of its row were not read (resolveRowKeys).
    invalid_color: undefined,
    equal_shape_distance_same_coordinates: undefined,
  })
  // Only the files the app edits are asked for: the fixes of shapes.txt need the most work.
  const create = db.log.find((sql) => sql.includes("FROM gtfs_validation_fixes()"))
  assert.match(
    create,
    /WHERE filename IN \('stops\.txt', 'pathways\.txt', 'routes\.txt', 'trips\.txt', 'stop_times\.txt', 'calendar\.txt'\)$/,
  )
  // The files with a fix are read again for its rows. The app has a stop_sequence as a number.
  assert.deepEqual(
    db.log
      .filter((sql) => sql.includes("read_csv_auto("))
      .map((sql) => [
        readFrom(sql),
        /SELECT concat_ws\(',', (.*?)\) AS gtfs_viz_raw_id/.exec(sql)[1],
        /COLUMNS\('(.*?)'\)/.exec(sql)[1],
        idsAsked(sql),
      ]),
    [
      ["gtfs-validate-test/stops.txt", "stop_id", "(?i)^(stop_id|stop_name)$", ["S1"]],
      [
        "gtfs-validate-test/stop_times.txt",
        "trip_id, coalesce(try_cast(stop_sequence AS INTEGER), 0)",
        "(?i)^(trip_id|stop_sequence|arrival_time)$",
        ["T1,1"],
      ],
    ],
  )
  assert.deepEqual(reads.slice(-2), ["stops.txt", "stop_times.txt"], "once more each")
  assert.equal(progress.at(-1).message, "Looking for notices that can be fixed")
  const percents = progress.map((p) => p.percent)
  assert.deepEqual(
    percents,
    [...percents].sort((a, b) => a - b),
  )
  assertCleanedUp(db)
})

test("a fix needs its row in the file, as the import reads the file", async () => {
  const fields = { filename: "routes.txt", csvRowNumber: 2, fieldName: "route_color" }
  const notice = {
    code: "invalid_color",
    severity: "ERROR",
    filename: "routes.txt",
    csv_row_number: 2n,
    notice: JSON.stringify({ ...fields, fieldValue: "#1A2B3C" }),
  }
  // `found`: the rows that the app finds. `line`: the notice's.
  const run = async (found, line = "O'Hare,#1A2B3C") => {
    const asked = []
    const db = fakeDb({
      fixes: true,
      onQuery: (sql) => {
        if (sql.includes("FROM gtfs_validation_notices")) return result_([notice])
        if (sql.includes("read_csv("))
          return result_([{ n: "1", row: '{"n":1,"route_id":"O\'Hare","route_color":"#1A2B3C"}' }])
        if (/FROM gtfs_viz_fixes f .*f\.filename = 'routes\.txt'/.test(sql))
          return result_([{ ...FIX_ROWS[2], notice: notice.notice }])
        if (sql.includes("read_csv_auto(")) {
          asked.push(sql)
          return result_(found)
        }
      },
    })
    const outcome = await v.validateGTFSFeed(
      db,
      {
        ...fixesFeed({ "routes.txt": `route_id,route_color\n${line}\n` }),
        files: [{ name: "routes.txt", sizeBytes: 100 }],
      },
      opts({ includeNotices: true, resolveRowKeys: true, warn: (...parts) => assert.fail(parts) }),
    )
    assert.deepEqual(outcome.notices[0].rowKey, { route_id: "O'Hare" })
    assertCleanedUp(db)
    return { asked, fix: outcome.notices[0].fix }
  }
  const row = { route_id: "O'Hare", route_color: "#1A2B3C" }
  const one = await run([foundRow("O'Hare", row)])
  assert.equal(one.fix.edits[0].newValue, "1A2B3C")
  assert.deepEqual(one.fix.edits[0].key, { route_id: "O'Hare" })
  assert.equal(one.asked.length, 1, "only the file with a fix is read")
  assert.ok(one.asked[0].includes(`from_json('["O''Hare"]', `))
  // PRAGMA gtfs_import's own call, and every column of the file, so that the same rows are lost.
  assert.ok(
    one.asked[0].includes(
      "FROM read_csv_auto('gtfs-validate-test/routes.txt', all_varchar = true, null_padding = true, quote = '\"', ignore_errors = true)",
    ),
  )
  // Neither a row with spaces around its id is found, nor one of two that only such spaces tell apart.
  assert.ok(
    one.asked[0].includes(
      "concat_ws(',', regexp_replace(route_id, '^[\\x00-\\x20]+|[\\x00-\\x20]+$', '', 'g')) AS gtfs_viz_id",
    ),
  )
  assert.ok(
    one.asked[0].includes(
      "any_value(to_json(list_value(*COLUMNS(* EXCLUDE (gtfs_viz_raw_id, gtfs_viz_id)))))::VARCHAR AS gtfs_viz_cells FROM ",
    ),
  )
  assert.match(
    one.asked[0],
    / GROUP BY gtfs_viz_id HAVING count\(\*\) = 1 AND min\(gtfs_viz_raw_id\) = gtfs_viz_id$/,
  )
  assert.equal((await run([])).fix, undefined, "none or two rows have the id")
  const other = { ...row, route_color: "1A2B3C" }
  assert.equal((await run([foundRow("O'Hare", other)])).fix, undefined, "another row")
  assert.equal(
    (await run([foundRow("O'Hare", other)], "O'Hare,1A2B3C")).fix,
    undefined,
    "another value",
  )
  // The import finds a column whatever its case.
  const capitals = { Route_ID: "O'Hare", Route_Color: "#1A2B3C" }
  assert.equal((await run([foundRow("O'Hare", capitals)])).fix.edits[0].newValue, "1A2B3C")
})

test("a line break in a value of a file does not cost its fixes", async () => {
  const reads = []
  const db = fixesDb({
    onRead: (sql) => {
      reads.push(sql)
      if (sql.includes("stops.txt") && !sql.includes("parallel = false"))
        throw new Error(
          "Parameter Not Allowed Error: CSV Error on Line: 9\n The parallel scanner does not support null_padding in conjunction with quoted new lines. Please disable the parallel csv reader with parallel=false\n  file = stops.txt",
        )
    },
  })
  const outcome = await v.validateGTFSFeed(
    db,
    fixesFeed(),
    opts({ includeNotices: true, warn: (...parts) => assert.fail(parts) }),
  )
  assert.deepEqual(
    outcome.notices.filter((notice) => notice.fix).map((notice) => notice.filename),
    ["stops.txt", "stop_times.txt"],
  )
  const [first, again, other] = reads
  assert.equal(
    again,
    first.replace("ignore_errors = true)", "ignore_errors = true, parallel = false)"),
  )
  assert.notEqual(again, first)
  assert.equal(readFrom(other), "gtfs-validate-test/stop_times.txt")
  assert.equal(reads.length, 3)
  assertCleanedUp(db)
})

test("fixes that cannot be read leave the report without them, with a warning", async () => {
  const db = fixesDb({ failOn: "gtfs_validation_fixes()" })
  const warnings = []
  const outcome = await v.validateGTFSFeed(
    db,
    fixesFeed(),
    opts({ includeNotices: true, warn: (...parts) => warnings.push(parts) }),
  )
  assert.equal(outcome.status, "complete")
  assert.equal(outcome.notices.length, FIXED_NOTICES.length)
  assert.ok(outcome.notices.every((notice) => notice.fix === undefined))
  assert.deepEqual(warnings, [
    ["Could not read the fixes of the validation notices:", "Binder Error: no such thing"],
  ])
  assertCleanedUp(db)
})

test("a file whose rows cannot be read costs the fixes in it only, with a warning", async () => {
  const db = fixesDb({ failOn: "read_csv_auto('gtfs-validate-test/stops.txt'" })
  const warnings = []
  const outcome = await v.validateGTFSFeed(
    db,
    fixesFeed(),
    opts({ includeNotices: true, warn: (...parts) => warnings.push(parts) }),
  )
  assert.equal(outcome.status, "complete")
  assert.deepEqual(
    outcome.notices.filter((notice) => notice.fix).map((notice) => notice.filename),
    ["stop_times.txt"],
  )
  assert.deepEqual(warnings, [
    ["Could not read the fixes of the validation notices:", "Binder Error: no such thing"],
  ])
  // Only a line break makes it read the file in another way.
  assert.equal(db.log.filter((sql) => sql.includes("read_csv_auto(")).length, 2)
  assertCleanedUp(db)
})

test("no fixes are read without the notices", async () => {
  const db = fixesDb()
  const outcome = await v.validateGTFSFeed(db, feed(), opts())
  assert.equal(outcome.notices, null)
  assert.ok(!db.log.includes(FIXES_CHECK))
})

test("the downloads do not have the fixes", async () => {
  const outcome = await v.validateGTFSFeed(fixesDb(), fixesFeed(), opts({ includeNotices: true }))
  assert.equal(outcome.notices.filter((notice) => notice.fix).length, 2)
  const report = v.buildReport(outcome.summary, outcome.notices, "bart.zip", DATE)
  assert.doesNotMatch(v.renderReportJson(report), /fix|Main St/i)
  assert.doesNotMatch(v.renderNoticesCsv(outcome.summary, outcome.notices), /fix|Main St/i)
})
