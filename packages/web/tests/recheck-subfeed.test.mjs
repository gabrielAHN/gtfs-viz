// The recheck's sub-feed (src/lib/duckdb/DataExporting/subFeed.ts) holds the export's files with
// the export's columns: its EXPORT_FILES must match exportingData.tsx's Datafiles (same tables, in
// the same order, same removeList, view, edit table and merge id; file names .csv → .txt).
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { fileURLToPath } from "node:url"

const src = fileURLToPath(new URL("../src/lib/duckdb/DataExporting/", import.meta.url))

// The array literal after `const <name> = [`, evaluated with the given identifiers bound.
const literal = (text, name, bindings = {}) => {
  const start = text.indexOf(`const ${name} = [`)
  assert.ok(start >= 0, `${name} is in the file`)
  const open = text.indexOf("[", start)
  let depth = 0
  let end = open
  for (; end < text.length; end++) {
    if (text[end] === "[") depth++
    else if (text[end] === "]" && --depth === 0) break
  }
  const body = text.slice(open, end + 1).replace(/\]\s+as\s+const/, "]")
  return new Function(...Object.keys(bindings), `return ${body}`)(...Object.values(bindings))
}

test("the sub-feed's files are the export's", async () => {
  const exporting = await readFile(`${src}exportingData.tsx`, "utf8")
  const subFeed = await readFile(`${src}subFeed.ts`, "utf8")
  const datafiles = literal(exporting, "Datafiles", { EditMergeQuery: null })
  const exportFiles = literal(subFeed, "EXPORT_FILES")
  const fromExport = datafiles.map((d) => ({
    table: d.orgTable.name,
    file: d.orgTable.file.replace(/\.csv$/, ".txt"),
    ...(d.orgTable.view ? { view: d.orgTable.view } : {}),
    removeList: d.orgTable.removeList,
    editTable: d.editTable.name,
    mergeId: d.editTable.merge_id,
  }))
  assert.equal(exportFiles.length, 7)
  assert.deepEqual(exportFiles, fromExport)
})
