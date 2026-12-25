// The recheck's sub-feed (src/lib/duckdb/DataExporting/subFeed.ts) holds the export's files with
// the export's columns: its EXPORT_FILES must match exportingData.tsx's Datafiles (same tables, in
// the same order, same removeList, view, edit table and merge id; file names .csv → .txt). Its rows are
// found by the validator's row numbers (rowKeyIndex).
import assert from "node:assert/strict"
import { readFile } from "node:fs/promises"
import test from "node:test"
import { fileURLToPath } from "node:url"
import { build } from "esbuild"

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

test("a row is found by the line it ends on, as the validator numbers it", async () => {
  const { outputFiles } = await build({
    entryPoints: [`${src}subFeed.ts`],
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    alias: { "@": fileURLToPath(new URL("../src", import.meta.url)) },
    define: { "import.meta.env.DEV": "false" },
  })
  const code = Buffer.from(outputFiles[0].contents).toString("base64")
  const { rowKeyIndex } = await import(`data:text/javascript;base64,${code}`)
  const files = {
    "stops.txt":
      'stop_id,stop_desc\nS1,"two\nlines"\nS2,"a ""quote"", and\r\ntwo\nbreaks"\nS3,\nS4,one line\n',
    "trips.txt": "route_id,trip_id\nR1,T1\nR1,T2\n",
  }
  const lookup = rowKeyIndex(
    Object.entries(files).map(([name, text]) => ({
      name,
      bytes: new TextEncoder().encode(text),
      rows: 0,
    })),
    { "stops.txt": ["stop_id"], "trips.txt": ["trip_id"] },
  )
  const found = (filename, last) =>
    Array.from({ length: last }, (_, i) => i + 1).flatMap((line) => {
      const key = lookup(filename, line)
      return key ? [[line, Object.values(key).join()]] : []
    })
  assert.deepEqual(found("stops.txt", 10), [
    [3, "S1"],
    [6, "S2"],
    [7, "S3"],
    [8, "S4"],
  ])
  assert.deepEqual(found("trips.txt", 5), [
    [2, "T1"],
    [3, "T2"],
  ])
  assert.equal(lookup("routes.txt", 2), undefined, "a file that is not in the feed")
})
