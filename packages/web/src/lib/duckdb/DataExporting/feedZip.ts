// The whole loaded feed as one GTFS zip, for the header's Export items. One .txt per table present,
// at the zip's root: the tables of the export (EXPORT_FILES in subFeed.ts, read through
// exportSources, so the rows are exactly what validation reads, edits merged) and shapes.txt from
// the shapes table (shapes are not edited). gtfs-viz keeps no copy of the uploaded zip: this rebuilds
// the feed from the tables, with or without edits.
import JSZip from "jszip"
import { checkTablesExist, executeQuery, generateDynamicSelectQuery } from "../QueryHelper"
import { EXPORT_FILES, SHAPE_COLUMNS, copyCsv, exportSources } from "./subFeed"
import { rowsToCsv } from "./exportingData"

export type FeedZipFile = { name: string; content: string | Uint8Array }

// The CLI dashboard's connection answers queries over HTTP: no COPY and no file system.
const isCliNativeConn = (conn: any): boolean => Boolean(conn?.__gtfsVizCliNative)

const csvOf = async (conn: any, columns: string[], query: string): Promise<string | Uint8Array> =>
  isCliNativeConn(conn) ? rowsToCsv(columns, await executeQuery(conn, query)) : copyCsv(conn, query)

// Optional files: a table with no rows is left out (an empty pathways table, which every import
// creates, is no file in the feed). The required four are always written.
const OPTIONAL_FILES = new Set(["pathways.txt", "calendar.txt", "calendar_dates.txt", "shapes.txt"])

const hasNoRows = async (conn: any, query: string): Promise<boolean> => {
  try {
    const rows = await executeQuery(conn, `SELECT COUNT(*) AS n FROM (${query}) AS t`)
    return Number(rows?.[0]?.n) === 0
  } catch {
    return false
  }
}

// The files of the feed, each table's rows as CSV with a header.
//
// `leftOut`: the files the user left out of a limited import. Their tables exist but are empty
// (gtfs_import creates them), and they were never in the feed: no file is written for them.
export const feedFiles = async (
  conn: any,
  leftOut: readonly string[] = [],
): Promise<FeedZipFile[]> => {
  const files: FeedZipFile[] = []
  const sources = await exportSources(conn, leftOut)
  for (const file of EXPORT_FILES) {
    const source = sources[file.table]
    if (!source) continue
    if (OPTIONAL_FILES.has(source.file) && (await hasNoRows(conn, source.query))) continue
    const query = source.fileQuery ?? source.query
    files.push({ name: source.file, content: await csvOf(conn, source.columns, query) })
  }
  if (!leftOut.includes("shapes.txt") && (await checkTablesExist(conn, ["shapes"]))) {
    const present = await generateDynamicSelectQuery(conn, "shapes")
    const columns = SHAPE_COLUMNS.filter((column) => present.includes(column))
    const query = `SELECT ${columns.join(", ")} FROM shapes`
    if (columns.includes("shape_id") && !(await hasNoRows(conn, query))) {
      files.push({
        name: "shapes.txt",
        content: await csvOf(conn, columns, query),
      })
    }
  }
  if (files.length === 0) throw new Error("There are no GTFS tables to export")
  return files
}

export const buildFeedZip = async (
  conn: any,
  leftOut: readonly string[] = [],
): Promise<Uint8Array> => {
  const zip = new JSZip()
  for (const { name, content } of await feedFiles(conn, leftOut)) zip.file(name, content)
  return zip.generateAsync({ type: "uint8array", compression: "DEFLATE" })
}

export const feedZipName = (edited: boolean): string => (edited ? "gtfs-edited.zip" : "gtfs.zip")

// Builds the zip and has the browser save it as gtfs.zip (gtfs-edited.zip with edits).
export const downloadFeedZip = async (
  conn: any,
  edited: boolean,
  leftOut: readonly string[] = [],
): Promise<void> => {
  const bytes = await buildFeedZip(conn, leftOut)
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: "application/zip" }))
  const link = document.createElement("a")
  link.href = url
  link.download = feedZipName(edited)
  document.body.appendChild(link)
  link.click()
  document.body.removeChild(link)
  URL.revokeObjectURL(url)
}
