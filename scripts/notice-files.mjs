// Generates packages/web/src/lib/gtfs-validation/noticeFiles.ts from the gtfs DuckDB extension's
// validation SQL: for every notice code, which GTFS files the rules that emit it read. A recheck in
// the browser keeps (and marks) the stored notices that need a file it cannot read
// (lib/gtfs-validation/recheck.ts keepingValidatedNotImported), so a file missed here would drop a
// notice silently: the parser fails loudly on anything it cannot account for.
//
// Read only; nothing is downloaded or vendored. Point it at a gtfs-duckdb checkout:
//   node scripts/notice-files.mjs --repo <gtfs-duckdb checkout> --rev <commit>   (git show, any rev)
//   node scripts/notice-files.mjs --sql <directory with the validate_*.sql files> --rev <label>
// Options: --out <file> (default: the committed noticeFiles.ts), --check (exit 1 when the file
// differs instead of writing it).
//
// How it reads the SQL: comments are removed and the text is split into statements on every `;`
// outside quotes. Every `CREATE [OR REPLACE] [TEMP] MACRO|FUNCTION|TABLE|VIEW|...` statement is a
// node (overloads and re-definitions add to it), and `INSERT INTO <table> ...` adds its body to that
// table's node, except gtfs_vc_rule_notices (the rules' output, below). validate_finish.sql's
// `INSERT INTO gtfs_vc_rule_notices SELECT code, notice FROM gtfs_vr_<rule>()` statements are the
// rules; `... FROM gtfs_validation_generic_notices` is the per-file load checks. A rule's closure
// is every node its body names (gtfs_* words, in code or in strings), transitively. Its files are
// the gtfs_v_<file> tables and the '<file>.txt' literals in the closure; its codes are the
// registry codes written as literals in it. Checks: every CREATE ... MACRO in the text is parsed,
// every statement that starts with CREATE is understood, every rule INSERT has the expected
// form, every gtfs_* word in a closure resolves (to a node, a gtfs_v_<file> table, or a name in
// RUNTIME_NAMES), and every registry code is emitted by a rule or by the load checks.
import { spawnSync } from "node:child_process"
import { readFile, readdir, writeFile } from "node:fs/promises"
import { join, resolve } from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import { parseArgs } from "node:util"

export const GTFS_FILES = [
  "stops",
  "pathways",
  "routes",
  "trips",
  "stop_times",
  "shapes",
  "calendar",
  "calendar_dates",
]

// gtfs_* words a closure may name that no SQL statement creates (the extension's C++ functions and
// the loader's tables). Anything else unresolved is an error.
export const RUNTIME_NAMES = new Set([])

// Registry codes the SQL never emits for the validated files. Listed so that any other code no rule
// or load check emits fails the run, and checked: a listed code that is emitted fails too.
// start_and_end_range_equal: validate_rules_generated.sql (9f3f4e6) lines 190-192, "never generated
// for them"; test/validation/rules.md "cannot fire for these files".
export const NEVER_EMITTED = new Set(["start_and_end_range_equal"])

const fail = (message) => {
  throw new Error(`notice-files: ${message}`)
}

// The SQL without comments (`--` to the end of the line, `/* */`), split into statements on `;`
// outside quotes ('...' with '' escapes, "...").
export const splitStatements = (text, name = "sql") => {
  const statements = []
  let current = ""
  let i = 0
  while (i < text.length) {
    const c = text[i]
    if (c === "'" || c === '"') {
      const end = text.indexOf(c, i + 1)
      if (end < 0) fail(`${name}: unterminated ${c} quote`)
      current += text.slice(i, end + 1)
      i = end + 1
      continue
    }
    if (c === "-" && text[i + 1] === "-") {
      const end = text.indexOf("\n", i)
      i = end < 0 ? text.length : end
      continue
    }
    if (c === "/" && text[i + 1] === "*") {
      const end = text.indexOf("*/", i + 2)
      if (end < 0) fail(`${name}: unterminated /* comment`)
      current += " "
      i = end + 2
      continue
    }
    if (c === "$" && text[i + 1] === "$") fail(`${name}: $$ strings are not supported`)
    if (c === ";") {
      if (current.trim()) statements.push(current.trim())
      current = ""
      i++
      continue
    }
    current += c
    i++
  }
  if (current.trim()) statements.push(current.trim())
  return statements
}

const CREATE =
  /^CREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?(MACRO|FUNCTION|TABLE|VIEW|SEQUENCE|TYPE|INDEX|SCHEMA)\s+(?:IF\s+NOT\s+EXISTS\s+)?(?:\w+\.)?(\w+)/i
const MACRO_WORD = /\bCREATE\s+(?:OR\s+REPLACE\s+)?(?:TEMP(?:ORARY)?\s+)?(?:MACRO|FUNCTION)\b/gi

// Nodes (name -> body) of every CREATE statement; throws when a CREATE ... MACRO is not parsed.
export const parseNodes = (files) => {
  const nodes = new Map()
  const inserts = []
  const tables = new Set()
  const sources = new Map()
  let declared = 0
  let parsed = 0
  for (const [name, text] of files) {
    const statements = splitStatements(text, name)
    for (const statement of statements) {
      declared += (statement.match(MACRO_WORD) ?? []).length
      // Rows inserted into a table: the load checks' notices (below).
      const insert = statement.match(/^INSERT\s+INTO\s+(?:\w+\.)?(\w+)/i)
      if (insert) {
        inserts.push([insert[1], statement.slice(insert[0].length)])
        continue
      }
      if (!/^CREATE\b/i.test(statement)) continue
      const match = statement.match(CREATE)
      if (!match) fail(`${name}: a CREATE statement it cannot parse: ${statement.slice(0, 120)}`)
      if (/^(MACRO|FUNCTION)$/i.test(match[1])) parsed++
      const node = match[2]
      nodes.set(node, `${nodes.get(node) ?? ""}\n${statement.slice(match[0].length)}`)
      if (/^TABLE$/i.test(match[1])) tables.add(node)
      sources.set(node, name)
    }
  }
  const insertsInto = new Map()
  for (const [table, body] of inserts) {
    if (table === "gtfs_vc_rule_notices") continue
    insertsInto.set(table, [...(insertsInto.get(table) ?? []), body])
  }
  if (declared !== parsed) {
    fail(`${declared} CREATE ... MACRO in the SQL, ${parsed} parsed as statements`)
  }
  return { nodes, insertsInto, tables, sources, macros: parsed }
}

// The registry: code -> groups (sql/validate_registry.sql).
export const parseRegistry = (text) => {
  const rows = new Map()
  const row =
    /\(\s*'([a-z0-9_]+)'\s*,\s*'(ERROR|WARNING|INFO)'\s*,\s*\[([^\]]*)\]\s*::\s*VARCHAR\[\]/g
  for (const match of text.matchAll(row)) {
    rows.set(
      match[1],
      [...match[3].matchAll(/'(\w+)'/g)].map((group) => group[1]),
    )
  }
  const seen = [...text.matchAll(/\(\s*'([a-z0-9_]+)'\s*,\s*'(?:ERROR|WARNING|INFO)'/g)].length
  if (rows.size === 0 || seen !== rows.size) {
    fail(`registry: ${seen} code rows, ${rows.size} parsed with their groups`)
  }
  return rows
}

// The rules and the load checks inserted into gtfs_vc_rule_notices (sql/validate_finish.sql).
export const parseEntries = (text) => {
  const rules = []
  let load = null
  for (const statement of splitStatements(text, "validate_finish.sql")) {
    if (!/^INSERT\s+INTO\s+gtfs_vc_rule_notices\b/i.test(statement)) continue
    const match = statement.match(
      /^INSERT\s+INTO\s+gtfs_vc_rule_notices\s+SELECT\s+code\s*,\s*notice\s+FROM\s+(gtfs_\w+)\s*(\(\s*\))?$/i,
    )
    if (!match) fail(`validate_finish.sql: an insert it cannot parse: ${statement.slice(0, 120)}`)
    if (match[1] === "gtfs_validation_generic_notices") load = match[1]
    else if (match[2]) rules.push(match[1])
    else fail(`validate_finish.sql: ${match[1]} is not called as a rule`)
  }
  if (rules.length === 0) fail("validate_finish.sql: no rules")
  if (!load) fail("validate_finish.sql: no insert of gtfs_validation_generic_notices")
  return { rules, load }
}

const isFileTable = (word) => GTFS_FILES.some((file) => word === `gtfs_v_${file}`)

// The extension runs validate_load.sql (or validate_missing.sql) once per file, with {{TABLE}} the
// file's table name, {{FILE}} 'stops.txt' and {{REQUIRED}} true/false (src/gtfs_extension.cpp
// ValidateSections); {{PATH}}, {{DATE}} and {{DIRECTORY}} are values. The same here, for every file.
export const instantiateTemplates = (files) => {
  const out = []
  for (const [name, text] of files) {
    const perFile = /\{\{(TABLE|FILE|REQUIRED)\}\}/.test(text)
    const copies = perFile
      ? GTFS_FILES.map((file) => [
          `${name}#${file}`,
          text
            .replaceAll("{{TABLE}}", file)
            .replaceAll("{{FILE}}", `'${file}.txt'`)
            .replaceAll("{{REQUIRED}}", "true"),
        ])
      : [[name, text]]
    for (const [copy, sql] of copies) {
      const values = sql.replace(/\{\{(PATH|DATE|DIRECTORY)\}\}/g, "NULL")
      const left = values.match(/\{\{\w+\}\}/)
      if (left) fail(`${copy}: unknown placeholder ${left[0]}`)
      out.push([copy, values])
    }
  }
  return out
}

// The bodies `text` runs: every gtfs_* node it names, transitively (a table's node is its CREATE
// statement, not what is inserted into it).
const closureOf = (nodes, text) => {
  const seen = new Set()
  const bodies = [text]
  const unresolved = new Set()
  const visitText = (body) => {
    for (const [word] of body.matchAll(/\bgtfs_\w+\b/g)) {
      // A file's table is the file itself: not followed into how it is loaded.
      if (isFileTable(word)) continue
      if (nodes.has(word)) visit(word)
      else if (!RUNTIME_NAMES.has(word)) unresolved.add(word)
    }
  }
  const visit = (name) => {
    if (seen.has(name)) return
    seen.add(name)
    bodies.push(nodes.get(name))
    visitText(nodes.get(name))
  }
  visitText(text)
  return { body: bodies.join("\n"), names: seen, unresolved }
}

const filesIn = (body) =>
  GTFS_FILES.filter(
    (file) => new RegExp(`\\bgtfs_v_${file}\\b`).test(body) || body.includes(`'${file}.txt'`),
  ).map((file) => `${file}.txt`)

const codesIn = (body, registry) =>
  [...new Set([...body.matchAll(/'([a-z0-9_]+)'/g)].map((match) => match[1]))].filter((code) =>
    registry.has(code),
  )

// { rules: code -> files, perNotice: codes, load: codes, counts } from the SQL files (name -> text).
export const deriveNoticeFiles = (sqlFiles) => {
  const files = instantiateTemplates(sqlFiles)
  const byName = new Map(files)
  const need = (name) => byName.get(name) ?? fail(`sql/${name} is missing`)
  const { nodes, insertsInto, tables, sources, macros } = parseNodes(files)
  // The registry's macros list every code (with its severity); they do not emit them.
  const codeBody = (closure, text) =>
    [
      text,
      ...[...closure.names]
        .filter((name) => sources.get(name) !== "validate_registry.sql")
        .map((name) => nodes.get(name)),
    ].join("\n")
  const registry = parseRegistry(need("validate_registry.sql"))
  const entries = parseEntries(need("validate_finish.sql"))
  const unresolved = new Map()
  const closures = (label, text) => {
    const closure = closureOf(nodes, text)
    for (const word of closure.unresolved) unresolved.set(word, label)
    return closure
  }
  // Tables that hold notices (a `code VARCHAR` or `notice JSON` column). A rule reading one could pass
  // on codes that are not literals in its own macros, which this derivation would miss: fail.
  const noticeTables = [...tables].filter((table) =>
    /\bcode\s+VARCHAR\b|\bnotice\s+(?:JSON|VARCHAR)\b/i.test(nodes.get(table)),
  )
  if (noticeTables.length === 0) fail("no table with a code or notice column")
  // Rules: the files and the codes written in the macros a rule runs.
  const rules = new Map()
  for (const entry of entries.rules) {
    if (!nodes.has(entry)) fail(`${entry} is not defined in the SQL`)
    const closure = closures(entry, `${entry}()`)
    const reads = noticeTables.filter((table) => closure.names.has(table))
    if (reads.length > 0)
      fail(`${entry} reads notice table(s) ${reads}: its codes may not be literals`)
    const read = filesIn(closure.body)
    for (const code of codesIn(codeBody(closure, ""), registry)) {
      rules.set(code, new Set([...(rules.get(code) ?? []), ...read]))
    }
  }
  // Load checks: the codes of every statement that inserts into a notice table (the per-file
  // load and missing sections, ...), with what those run.
  const loadText = noticeTables.flatMap((table) => insertsInto.get(table) ?? []).join("\n")
  const load = new Set(codesIn(codeBody(closures(entries.load, loadText), loadText), registry))
  if (unresolved.size > 0) {
    fail(
      `gtfs_* names that resolve to nothing: ${[...unresolved].map(([word, rule]) => `${word} (in ${rule})`).join(", ")}`,
    )
  }
  const perNotice = new Set(
    [...registry].filter(([, groups]) => groups.includes("generated")).map(([code]) => code),
  )
  const emitted = (code) => rules.has(code) || load.has(code)
  const orphans = [...registry.keys()].filter((code) => !emitted(code) && !NEVER_EMITTED.has(code))
  if (orphans.length > 0) fail(`registry codes emitted by no rule and no load check: ${orphans}`)
  const stale = [...NEVER_EMITTED].filter((code) => emitted(code) || !registry.has(code))
  if (stale.length > 0)
    fail(`NEVER_EMITTED lists codes that are emitted or not registered: ${stale}`)
  const ruleFiles = new Map(
    [...rules]
      .filter(([code]) => !perNotice.has(code))
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([code, read]) => [code, [...read].sort()]),
  )
  return {
    rules: ruleFiles,
    perNotice: [...perNotice].sort(),
    load: [...load].sort(),
    counts: {
      statements: files.reduce(
        (total, [name, text]) => total + splitStatements(text, name).length,
        0,
      ),
      nodes: nodes.size,
      macros,
      rules: entries.rules.length,
      registryCodes: registry.size,
    },
  }
}

// The TypeScript module, laid out the way the repo's formatter writes it (print width 100).
export const renderNoticeFiles = ({ rules, perNotice, load }, source) => {
  const list = (values) => values.map((value) => JSON.stringify(value))
  const lines = [
    `// GENERATED by scripts/notice-files.mjs from the gtfs DuckDB extension's validation SQL`,
    `// (${source}); do not edit by hand. Regenerate: node scripts/notice-files.mjs --repo <gtfs-duckdb>`,
    "// --rev <commit>. RULE_NOTICE_FILES: for each code a rule emits, the files that rule reads (the",
    "// gtfs_v_<file> tables and '<file>.txt' names of its macros, transitively). A rule that emits",
    "// several codes counts every file it reads for each: an over-approximation, the safe side for",
    "// keeping notices a recheck cannot reproduce. PER_NOTICE_FILE_CODES: the generated rules (one",
    "// notice per file row) and LOAD_NOTICE_CODES: the per-file load checks; both are about the files",
    "// their notice names (filename, childFilename, parentFilename). A code can be in several.",
    "",
    "export const RULE_NOTICE_FILES: Readonly<Record<string, readonly string[]>> = {",
  ]
  for (const [code, read] of rules) {
    const one = `  ${code}: [${list(read).join(", ")}],`
    if (one.length <= 100) lines.push(one)
    else lines.push(`  ${code}: [`, ...list(read).map((value) => `    ${value},`), "  ],")
  }
  lines.push("}", "")
  for (const [name, codes] of [
    ["PER_NOTICE_FILE_CODES", perNotice],
    ["LOAD_NOTICE_CODES", load],
  ]) {
    lines.push(`export const ${name}: ReadonlySet<string> = new Set([`)
    lines.push(...list(codes).map((value) => `  ${value},`), "])", "")
  }
  return lines.join("\n")
}

const readSqlFromGit = (repo, rev) => {
  const git = (...args) => {
    const run = spawnSync("git", ["-C", repo, ...args], { encoding: "utf8", maxBuffer: 1 << 28 })
    if (run.status !== 0) fail(`git ${args.join(" ")}: ${run.stderr.trim()}`)
    return run.stdout
  }
  return git("ls-tree", "--name-only", rev, "sql/")
    .split("\n")
    .filter((path) => path.endsWith(".sql"))
    .map((path) => [path.slice("sql/".length), git("show", `${rev}:${path}`)])
}

const readSqlFromDirectory = async (directory) => {
  const names = (await readdir(directory)).filter((name) => name.endsWith(".sql")).sort()
  return Promise.all(
    names.map(async (name) => [name, await readFile(join(directory, name), "utf8")]),
  )
}

const main = async () => {
  const { values } = parseArgs({
    options: {
      repo: { type: "string" },
      sql: { type: "string" },
      rev: { type: "string" },
      out: { type: "string" },
      check: { type: "boolean", default: false },
    },
  })
  if (!values.rev || !values.repo === !values.sql) {
    fail("pass --repo <gtfs-duckdb checkout> --rev <commit>, or --sql <directory> --rev <label>")
  }
  const files = values.repo
    ? readSqlFromGit(resolve(values.repo), values.rev)
    : await readSqlFromDirectory(resolve(values.sql))
  const derived = deriveNoticeFiles(files)
  const text = renderNoticeFiles(derived, `gtfs-duckdb ${values.rev}`)
  const out = resolve(
    values.out ??
      fileURLToPath(
        new URL("../packages/web/src/lib/gtfs-validation/noticeFiles.ts", import.meta.url),
      ),
  )
  console.log(JSON.stringify({ ...derived.counts, codes: derived.rules.size, out }))
  if (values.check) {
    const current = await readFile(out, "utf8").catch(() => "")
    if (current !== text) {
      console.error(`${out} differs from the SQL at ${values.rev}`)
      process.exit(1)
    }
    return
  }
  await writeFile(out, text)
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  await main()
}
