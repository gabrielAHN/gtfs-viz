// Every save reaches the recheck (src/lib/gtfs-validation/recheck.ts). Static: each top-level
// function in packages/web/src that writes an Edit table (the insertData.tsx primitives, or SQL
// that inserts into, updates or deletes from an Edit*Table) is a `*Writes` function, or a helper
// only `*Writes` functions call; each `*Writes` function has a wrapper of the same name without
// the suffix that goes through withRecheck or recheckBefore/recheckAfterSave; and no other module
// calls a `*Writes` function or a write primitive. Besides its wrapper, only a validation of edits
// that are not saved (recheckTrial, which undoes them) may run a `*Writes` function.
import assert from "node:assert/strict"
import { readFile, readdir } from "node:fs/promises"
import { join, relative } from "node:path"
import test from "node:test"
import { fileURLToPath } from "node:url"

const src = fileURLToPath(new URL("../src", import.meta.url))
const PRIMITIVES = [
  "insertTableRow",
  "editTableRow",
  "editNewTableRow",
  "deleteEditRow",
  "truncateTable",
]
// The primitives themselves, and the recheck (which reads Edit tables only).
const EXEMPT = new Set(["lib/duckdb/DataEditing/insertData.tsx", "lib/gtfs-validation/recheck.ts"])
const SQL_WRITE =
  /\b(INSERT\s+INTO|DELETE\s+FROM|UPDATE|TRUNCATE(\s+TABLE)?)\s+["'`]?\$?\{?\s*Edit[A-Za-z]*Table/i
// Deletion cascades: Edit-table writers shared between files (a deleted route, trip, service, stop
// or station takes its trips, stop_times, calendar_dates and pathways with it). They are not saves
// themselves: only `*Writes` functions may call them, so they run inside the save's recheck.
const CASCADE_FILE = "lib/duckdb/DataEditing/deleteCascade.ts"
const CASCADE_EXTRA = new Set([
  "lib/duckdb/DataEditing/editPathways.tsx:deletePathwaysOfStopsCascade",
])
const isCascade = (rel, name) => rel === CASCADE_FILE || CASCADE_EXTRA.has(`${rel}:${name}`)
const PRIMITIVE_CALL = new RegExp(`\\b(${PRIMITIVES.join("|")})\\s*\\(`)

const walk = async (dir) => {
  const out = []
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...(await walk(path)))
    else if (/\.(ts|tsx)$/.test(entry.name)) out.push(path)
  }
  return out
}

// Top-level declarations: `[export] [async] function name` or `[export] const name =`, each up to
// the next top-level declaration.
const declarations = (text) => {
  const re = /^(?:export\s+)?(?:async\s+function\s+|function\s+|const\s+|let\s+)([A-Za-z0-9_$]+)/gm
  const starts = []
  for (let m = re.exec(text); m; m = re.exec(text)) starts.push({ name: m[1], at: m.index })
  return starts.map((d, i) => ({
    name: d.name,
    body: text.slice(d.at, i + 1 < starts.length ? starts[i + 1].at : text.length),
  }))
}

const writes = (body) => PRIMITIVE_CALL.test(body) || SQL_WRITE.test(body)
const calls = (body, name) => new RegExp(`\\b${name.replace(/\$/g, "\\$")}\\b`).test(body)

const files = await Promise.all(
  (await walk(src)).map(async (path) => ({
    rel: relative(src, path),
    text: await readFile(path, "utf8"),
  })),
)

// A function's body without its recheckTrial(...) calls: those undo what they write.
const withoutTrials = (body) => {
  let rest = body
  for (let at = rest.search(/recheckTrial\s*\(/); at >= 0; ) {
    let end = rest.indexOf("(", at)
    let depth = 0
    do {
      if (rest[end] === "(") depth += 1
      if (rest[end] === ")") depth -= 1
      end += 1
    } while (depth > 0 && end < rest.length)
    rest = rest.slice(0, at) + rest.slice(end)
    at = rest.search(/recheckTrial\s*\(/)
  }
  return rest
}

test("every Edit-table writer is a *Writes function or a helper only they call", () => {
  const problems = []
  let writers = 0
  for (const { rel, text } of files) {
    if (EXEMPT.has(rel)) continue
    const decls = declarations(text)
    const writing = decls.filter((d) => writes(d.body))
    for (const d of writing) {
      writers++
      if (d.name.endsWith("Writes") || isCascade(rel, d.name)) continue
      // A helper: every declaration of the file that calls it must be a *Writes function or a
      // helper of the same kind; and no other file may import it.
      const seen = new Set([d.name])
      const queue = [d.name]
      let ok = true
      while (queue.length) {
        const name = queue.pop()
        for (const caller of decls) {
          if (caller.name === name || !calls(caller.body, name)) continue
          if (caller.name.endsWith("Writes") || seen.has(caller.name)) continue
          if (/withRecheck|recheckBefore/.test(caller.body)) continue
          seen.add(caller.name)
          queue.push(caller.name)
          if (/^export\b/.test(caller.body)) ok = false
        }
      }
      if (/^export\b/.test(d.body)) ok = false
      if (!ok) problems.push(`${rel}: ${d.name} writes an Edit table outside a *Writes function`)
    }
  }
  assert.ok(writers >= 15, `found the writers (${writers})`)
  assert.deepEqual(problems, [])
})

test("every *Writes function has a recheck wrapper, and only wrappers call it", () => {
  const problems = []
  const wrapped = []
  for (const { rel, text } of files) {
    const decls = declarations(text)
    for (const d of decls.filter((x) => x.name.endsWith("Writes"))) {
      const base = d.name.slice(0, -"Writes".length)
      const wrapper = decls.find((x) => x.name === base)
      if (!wrapper || !/^export\b/.test(wrapper.body)) {
        problems.push(`${rel}: ${d.name} has no exported wrapper ${base}`)
        continue
      }
      if (!/withRecheck\s*\(|recheckBefore\s*\(/.test(wrapper.body)) {
        problems.push(`${rel}: ${base} does not go through the recheck`)
        continue
      }
      if (/recheckBefore\s*\(/.test(wrapper.body) && !/recheckAfterSave\s*\(/.test(wrapper.body)) {
        problems.push(`${rel}: ${base} starts a recheck it never finishes`)
      }
      wrapped.push(`${rel}:${base}`)
      for (const other of decls) {
        if (other.name === base || other.name.endsWith("Writes") || isCascade(rel, other.name))
          continue
        // another save that rechecks once for several writes (revertEditRows)
        if (/withRecheck\s*\(|recheckBefore\s*\(/.test(other.body)) continue
        if (calls(withoutTrials(other.body), d.name)) {
          problems.push(`${rel}: ${other.name} calls ${d.name}`)
        }
      }
      for (const file of files) {
        if (file.rel !== rel && calls(file.text, d.name)) {
          problems.push(`${file.rel} uses ${d.name}`)
        }
      }
    }
  }
  assert.ok(wrapped.length >= 15, `found the wrappers (${wrapped.length}): ${wrapped.join(", ")}`)
  assert.deepEqual(problems, [])
})

test("a validation of edits that are not saved undoes them", () => {
  const { text } = files.find(({ rel }) => rel === "lib/gtfs-validation/recheck.ts")
  const trial = declarations(text).find(({ name }) => name === "recheckTrial")
  // `write` runs in one place, in a transaction that ends in a ROLLBACK whatever happens.
  assert.equal(trial.body.match(/\bwrite\(/g).length, 1)
  assert.match(
    trial.body,
    /await own\.query\("BEGIN TRANSACTION"\)\s+try \{\s+await write\(own\)\s+return await read\(own\)\s+\} finally \{\s+await own\.query\("ROLLBACK"\)/,
  )
  assert.doesNotMatch(trial.body, /COMMIT/)
})

test("no module outside the save functions calls a write primitive", () => {
  const callers = files
    .filter(({ rel, text }) => !EXEMPT.has(rel) && PRIMITIVE_CALL.test(text))
    .map(({ rel }) => rel)
    .sort()
  assert.deepEqual(callers, [
    "lib/duckdb/DataEditing/editPathways.tsx",
    "lib/duckdb/DataEditing/editingFn.tsx",
    "lib/duckdb/DataFetching/fetchRouteData.tsx",
  ])
})

test("the known save paths go through the recheck", () => {
  const expected = {
    "lib/duckdb/DataEditing/editingFn.tsx": [
      "mutationEditStationFn",
      "mutationAddStationFn",
      "mutationExportFn",
      "mutationUpgradeToStationFn",
      "mutationDowngradeToStopFn",
      "mutationDeleteStationFn",
      "deleteStop",
      "revertEditRows",
    ],
    "lib/duckdb/DataEditing/editRoutes.tsx": [
      "mutationAddRouteFn",
      "mutationEditRouteFn",
      "mutationDeleteRouteFn",
    ],
    "lib/duckdb/DataEditing/editPathways.tsx": ["insertPathway", "updatePathway", "deletePathway"],
    "lib/duckdb/DataFetching/fetchRouteData.tsx": [
      "saveCalendarEdit",
      "deleteCalendar",
      "saveTripEdit",
      "deleteTrip",
      "saveStopTimesEdits",
      "deleteServiceCascade",
      "deleteTripCascade",
    ],
  }
  for (const [rel, names] of Object.entries(expected)) {
    const decls = declarations(files.find((f) => f.rel === rel).text)
    for (const name of names) {
      const d = decls.find((x) => x.name === name)
      assert.ok(d, `${rel}: ${name} exists`)
      assert.match(d.body, /withRecheck\s*\(|recheckBefore\s*\(/, `${rel}: ${name} rechecks`)
    }
  }
  // The trip reroute saves through saveStopTimesEdits; the Export page's reverts through
  // revertEditRows or mutationExportFn.
  const reroute = files.find((f) => f.rel === "lib/duckdb/DataEditing/rerouteTrip.ts").text
  assert.match(reroute, /\bsaveStopTimesEdits\s*\(/)
  const category = files.find((f) => f.rel === "client/Export/CategoryView.tsx").text
  assert.match(category, /\brevertEditRows\s*\(/)
})

// Writes that are not edits: they create the Edit tables (CREATE ... IF NOT EXISTS in the gtfs
// extension's edit-table setup) or refresh the extension's views, and change no row.
const SETUP =
  /\b(createEdit[A-Za-z]*Table|installEnumsAndEditTables)\s*\(|\b(CREATE|DROP|ALTER|COPY)\b[^;`]{0,80}\b[Ee]dit[A-Za-z]*Table|PRAGMA gtfs_refresh/g
const ALLOWED_SETUP = {
  "client/Export/components/PathwaysTable.tsx": "creates the Edit tables before reading them",
  "lib/duckdb/DataEditing/editRoutes.tsx":
    "creates EditRouteTable before a route save (inside the wrapped save)",
  "lib/duckdb/DataEditing/fixEdits.ts":
    "adds the other_fields column a validation fix needs, empty (no edit) until the wrapped save",
  "lib/duckdb/DataEditing/refreshPathwayFlow.ts": "creates the Edit tables before reading pathways",
  "lib/duckdb/DataFetching/pathways/fetchStationPathways.tsx":
    "creates the Edit tables before reading pathways",
  "lib/extensions.ts": "defines the setup (installEnumsAndEditTables, PRAGMA gtfs_refresh)",
}

test("Edit-table setup that is not an edit is allowlisted with a reason", () => {
  const found = files
    .filter(({ rel, text }) => !EXEMPT.has(rel) && new RegExp(SETUP.source).test(text))
    .map(({ rel }) => rel)
    .sort()
  assert.deepEqual(found, Object.keys(ALLOWED_SETUP).sort())
  for (const reason of Object.values(ALLOWED_SETUP)) assert.ok(reason.length > 10)
})

test("the deletion cascades are called only from *Writes functions (inside the save's recheck)", () => {
  const cascade = [
    ["lib/duckdb/DataEditing/deleteCascade.ts", "markStopTimesDeleted"],
    ["lib/duckdb/DataEditing/deleteCascade.ts", "markCalendarDatesDeleted"],
    ["lib/duckdb/DataEditing/deleteCascade.ts", "deleteRouteTripsCascade"],
    ["lib/duckdb/DataEditing/deleteCascade.ts", "deleteStopPartsCascade"],
    ["lib/duckdb/DataEditing/editPathways.tsx", "deletePathwaysOfStopsCascade"],
  ].map(([rel, name]) => ({ rel, name }))
  for (const { rel, name } of cascade) {
    const file = files.find((f) => f.rel === rel)
    assert.ok(
      declarations(file.text).some((d) => d.name === name && /^export\b/.test(d.body)),
      `${rel} exports ${name}`,
    )
  }
  assert.ok(cascade.length >= 4, `found the cascade helpers (${cascade.map((c) => c.name)})`)
  const problems = []
  for (const { rel, text } of files) {
    for (const d of declarations(text)) {
      if (isCascade(rel, d.name)) continue
      for (const c of cascade) {
        if (c.rel === rel && c.name === d.name) continue
        if (calls(d.body, c.name) && !d.name.endsWith("Writes")) {
          problems.push(`${rel}: ${d.name} calls ${c.name}`)
        }
      }
    }
  }
  assert.deepEqual(problems, [])
})
