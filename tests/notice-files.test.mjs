// scripts/notice-files.mjs derives packages/web/src/lib/gtfs-validation/noticeFiles.ts (which files
// each notice code needs) from the gtfs DuckDB extension's validation SQL. These tests run it on small
// SQL sets shaped like the extension's (sql/validate_*.sql), and check that it fails loudly on what it
// cannot account for. With GTFS_DUCKDB_REPO (and GTFS_DUCKDB_REV, default 9f3f4e6) set, a last test
// checks that the committed noticeFiles.ts is what the generator writes for that commit.
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"
import test from "node:test"
import {
  deriveNoticeFiles,
  NEVER_EMITTED,
  parseNodes,
  renderNoticeFiles,
  splitStatements,
} from "../scripts/notice-files.mjs"

const registry = (codes) => `
-- The registry (validate_registry.sql): code, severity, groups, ...
CREATE OR REPLACE MACRO gtfs_validation_rules() AS TABLE
SELECT * FROM (VALUES
${codes.map(([code, groups = []]) => `    ('${code}', 'ERROR', [${groups.map((g) => `'${g}'`).join(", ")}]::VARCHAR[], false)`).join(",\n")}
) t(code, severity, groups, x);
`

const schema = `
CREATE OR REPLACE TEMP TABLE gtfs_validation_files (filename VARCHAR, status VARCHAR);
CREATE OR REPLACE TEMP TABLE gtfs_validation_generic_notices (code VARCHAR, notice JSON);
CREATE OR REPLACE TEMP TABLE gtfs_vc_rule_notices (code VARCHAR, notice JSON);
CREATE OR REPLACE TEMP TABLE gtfs_validation_columns (filename VARCHAR, column_name VARCHAR);
CREATE OR REPLACE MACRO gtfs_validation_notice(n) AS (n);
CREATE OR REPLACE MACRO gtfs_validation_parsed(files) AS (
  -- Every file in files was parsed.
  NOT EXISTS (SELECT 1 FROM gtfs_validation_files f WHERE list_contains(files, f.filename)
              AND f.status <> 'PARSABLE_HEADERS_AND_ROWS'));
CREATE OR REPLACE MACRO gtfs_validation_has_column(file, column) AS (
  EXISTS (SELECT 1 FROM gtfs_validation_columns c WHERE c.filename = file AND c.column_name = column));
`

// The per-file load section: {{TABLE}}, {{FILE}} and {{REQUIRED}} filled in once per file.
const load = `
INSERT INTO gtfs_validation_columns SELECT {{FILE}}, 'x';
INSERT INTO gtfs_validation_files VALUES ({{FILE}}, 'PARSABLE_HEADERS_AND_ROWS');
INSERT INTO gtfs_validation_generic_notices
SELECT 'missing_required_field', gtfs_validation_notice(json_object('filename', {{FILE}}))
WHERE {{REQUIRED}};
`

const rulesSql = `
CREATE OR REPLACE MACRO gtfs_vr_helper_name() AS TABLE
SELECT stop_id FROM gtfs_v_stops WHERE gtfs_validation_has_column('stops.txt', 'stop_name');
-- A comment between two macros (the old regex let the first macro swallow the second here).
CREATE OR REPLACE MACRO gtfs_vr_stops_name() AS TABLE
SELECT 'missing_stop_name' AS code, gtfs_validation_notice(json_object('stopId', stop_id)) AS notice
FROM gtfs_vr_helper_name();
/* A block comment naming 'routes.txt' and gtfs_v_routes, which no rule reads. */
CREATE OR REPLACE MACRO gtfs_vr_calendar_presence() AS TABLE
SELECT 'missing_calendar_and_calendar_date_files' AS code, gtfs_validation_notice(json_object()) AS notice
WHERE gtfs_validation_parsed(['calendar.txt', 'calendar_dates.txt']);
CREATE OR REPLACE MACRO gtfs_vr_trips() AS TABLE
SELECT 'missing_required_field' AS code, gtfs_validation_notice(json_object('s', 'a;b')) AS notice
FROM gtfs_v_trips t JOIN gtfs_v_routes r ON t.route_id = r.route_id;
CREATE OR REPLACE TEMP MACRO gtfs_vr_generated() AS TABLE
SELECT 'foreign_key_violation' AS code, gtfs_validation_notice(json_object()) AS notice FROM gtfs_v_trips;
`

const finish = (rules) => `
INSERT INTO gtfs_vc_rule_notices SELECT code, notice FROM gtfs_validation_generic_notices;
${rules.map((rule) => `INSERT INTO gtfs_vc_rule_notices SELECT code, notice FROM ${rule}();`).join("\n")}
`

const CODES = [
  ["missing_stop_name"],
  ["missing_calendar_and_calendar_date_files"],
  ["missing_required_field"],
  ["foreign_key_violation", ["generated"]],
  ["start_and_end_range_equal", ["generated"]],
]
const RULES = [
  "gtfs_vr_stops_name",
  "gtfs_vr_calendar_presence",
  "gtfs_vr_trips",
  "gtfs_vr_generated",
]
const feed = (overrides = {}) =>
  Object.entries({
    "validate_registry.sql": registry(CODES),
    "validate_schema.sql": schema,
    "validate_load.sql": load,
    "validate_rules.sql": rulesSql,
    "validate_finish.sql": finish(RULES),
    ...overrides,
  })

test("comments are removed and statements split on ; outside quotes", () => {
  assert.deepEqual(splitStatements("SELECT ';' -- a; comment\n; /* x; */ SELECT 2;"), [
    "SELECT ';'",
    "SELECT 2",
  ])
  assert.throws(() => splitStatements("SELECT 'open"), /unterminated ' quote/)
})

test("every macro is parsed, a comment between two macros or not", () => {
  const { nodes, macros } = parseNodes(feed())
  assert.equal(macros, 9) // 1 registry, 3 schema, 5 rule macros (one TEMP)
  assert.ok(nodes.has("gtfs_vr_stops_name") && nodes.has("gtfs_vr_calendar_presence"))
  assert.ok(!nodes.get("gtfs_vr_helper_name").includes("missing_stop_name"))
})

test("a rule's files: the file tables and '<file>.txt' names its macros use, transitively", () => {
  const { rules, perNotice, load: loadCodes, counts } = deriveNoticeFiles(feed())
  assert.deepEqual(Object.fromEntries(rules), {
    missing_calendar_and_calendar_date_files: ["calendar.txt", "calendar_dates.txt"],
    missing_required_field: ["routes.txt", "trips.txt"],
    // Through gtfs_vr_helper_name; the comment naming routes.txt is not read.
    missing_stop_name: ["stops.txt"],
  })
  // Generated codes are about the files their notices name, whatever their rules read.
  assert.deepEqual(perNotice, ["foreign_key_violation", "start_and_end_range_equal"])
  // The load section, filled in for each file, inserts notices; gtfs_validation_columns,
  // filled by every file's load, does not add every file to missing_stop_name.
  assert.deepEqual(loadCodes, ["missing_required_field"])
  assert.equal(counts.rules, 4)
})

test("the generated module lists the rules, the generated codes and the load codes", () => {
  const text = renderNoticeFiles(deriveNoticeFiles(feed()), "test")
  assert.match(text, /^\/\/ GENERATED by scripts\/notice-files\.mjs/)
  assert.match(text, /^ {2}missing_stop_name: \["stops\.txt"\],$/m)
  assert.match(text, /PER_NOTICE_FILE_CODES[^\]]*"foreign_key_violation"/)
  assert.match(text, /LOAD_NOTICE_CODES[^\]]*"missing_required_field"/)
})

test("it fails loudly on what it cannot account for", () => {
  const rules = rulesSql
  const cases = [
    [{ "validate_rules.sql": `${rules}\nCREATE MACRO;` }, /CREATE statement it cannot parse/],
    [
      {
        "validate_rules.sql": `${rules}\nCREATE OR REPLACE MACRO gtfs_vr_x() AS TABLE SELECT 'missing_stop_name' AS code, n AS notice FROM gtfs_vr_nowhere();`,
        "validate_finish.sql": finish([...RULES, "gtfs_vr_x"]),
      },
      /resolve to nothing: gtfs_vr_nowhere/,
    ],
    [{ "validate_rules.sql": `${rules}\nSELECT $$a$$;` }, /\$\$ strings/],
    [
      {
        "validate_finish.sql": `${finish(RULES)}\nINSERT INTO gtfs_vc_rule_notices SELECT * FROM x;`,
      },
      /an insert it cannot parse/,
    ],
    [{ "validate_finish.sql": finish(RULES.slice(1)) }, /emitted by no rule .*: missing_stop_name/],
    [
      {
        "validate_registry.sql": registry(
          CODES.filter(([code]) => code !== "start_and_end_range_equal"),
        ),
      },
      /NEVER_EMITTED lists codes that are emitted or not registered: start_and_end_range_equal/,
    ],
    [{ "validate_load.sql": `${load}\nSELECT {{OTHER}};` }, /unknown placeholder \{\{OTHER\}\}/],
    [
      {
        "validate_rules.sql": `${rules}\nCREATE OR REPLACE MACRO gtfs_vr_copy() AS TABLE SELECT code, notice FROM gtfs_validation_generic_notices;`,
        "validate_finish.sql": finish([...RULES, "gtfs_vr_copy"]),
      },
      /gtfs_vr_copy reads notice table\(s\) gtfs_validation_generic_notices/,
    ],
    [{ "validate_finish.sql": undefined }, /sql\/validate_finish\.sql is missing/],
  ]
  for (const [overrides, error] of cases) {
    const files = feed(overrides).filter(([, text]) => text !== undefined)
    assert.throws(() => deriveNoticeFiles(files), error)
  }
  assert.deepEqual([...NEVER_EMITTED], ["start_and_end_range_equal"])
})

const repo = process.env.GTFS_DUCKDB_REPO
test(
  "the committed noticeFiles.ts is what the generator writes for the extension's SQL",
  { skip: repo ? false : "set GTFS_DUCKDB_REPO to a gtfs-duckdb checkout" },
  () => {
    const script = fileURLToPath(new URL("../scripts/notice-files.mjs", import.meta.url))
    const rev = process.env.GTFS_DUCKDB_REV || "9f3f4e6"
    const run = spawnSync(process.execPath, [script, "--repo", repo, "--rev", rev, "--check"], {
      encoding: "utf8",
    })
    assert.equal(run.status, 0, run.stderr)
  },
)
