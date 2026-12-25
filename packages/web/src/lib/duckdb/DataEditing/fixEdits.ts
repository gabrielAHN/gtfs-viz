// The fixes of validation notices (lib/gtfs-validation/fixes.ts) as edits of the open feed. planFixes
// finds the rows and what they hold now; checkFixes validates the feed with the edits without saving
// them; saveFixes writes them to the Edit tables the way the app's own saves do, so the lists, the
// map, Revert, the export and the recheck all see a fix as an edit.
import { downloaded } from "@/lib/extensions"
import { EXPORT_FILES, exportSources } from "@/lib/duckdb/DataExporting/subFeed"
import { executeQuery, OTHER_FIELDS, toSqlString } from "@/lib/duckdb/QueryHelper"
import { entityKey, noticePlace, noticeSubjects } from "@/lib/gtfs-validation/entities"
import { FIX_KEY_COLUMNS, fixEditsOf, type KeyedEdit } from "@/lib/gtfs-validation/fixes"
import {
  recheckAfterSave,
  recheckBefore,
  recheckTrial,
  revalidateAll,
  type RecheckSeeds,
} from "@/lib/gtfs-validation/recheck"
import type { NoticeRow } from "@/lib/gtfs-validation/report"
import { getValidationStatus, type StoredValidation } from "@/lib/gtfs-validation/status"
import { notifyEditsChanged } from "./editsState"

// An edit, and the codes of the notices it fixes.
export type PlannedEdit = KeyedEdit & { codes: string[] }

export type FixPlan = {
  // What a save writes: one edit per value or deleted row.
  edits: PlannedEdit[]
  // The notices the edits fix.
  notices: NoticeRow[]
  // The notices whose fix no longer fits the data, and why.
  skipped: { notice: NoticeRow; reason: string }[]
}

export const SKIP_REASONS = {
  notImported: "Its file is not in the open feed.",
  noRow: "Its row is not in the open feed. It was deleted, or its id has spaces around it.",
  manyRows: "Several rows have its id.",
  noColumn: "GTFS Viz does not keep this column.",
  changed: "The value was edited after the feed was validated.",
} as const

type FixFile = (typeof EXPORT_FILES)[number]

const fileOf = (filename: string): FixFile | undefined =>
  EXPORT_FILES.find((file) => file.file === filename)

const rowId = (edit: KeyedEdit) => JSON.stringify([edit.filename, ...Object.values(edit.key)])
const cellId = (edit: KeyedEdit) => `${rowId(edit)}${edit.field ?? ""}`

const quoteIdent = (name: string) => `"${name.replace(/"/g, '""')}"`

const INSERT_ROWS = 1_000

const insertRows = async (conn: any, table: string, rows: readonly string[]) => {
  for (let at = 0; at < rows.length; at += INSERT_ROWS) {
    await conn.query(`INSERT INTO ${table} VALUES ${rows.slice(at, at + INSERT_ROWS).join(", ")}`)
  }
}

// `row`'s key columns are the key k1, k2 of `keys`.
const sameKey = (filename: string, row: string, keys: string) =>
  FIX_KEY_COLUMNS[filename]
    .map((column, index) => `CAST(${row}.${column} AS VARCHAR) = ${keys}.k${index + 1}`)
    .join(" AND ")

const keyValues = (edit: KeyedEdit) => {
  const [first, second = null] = Object.values(edit.key)
  return `${toSqlString(first)}, ${toSqlString(second)}`
}

const groupBy = <T, K>(items: Iterable<T>, keyOf: (item: T) => K): Map<K, T[]> => {
  const groups = new Map<K, T[]>()
  for (const item of items) {
    const key = keyOf(item)
    const group = groups.get(key)
    if (group) group.push(item)
    else groups.set(key, [item])
  }
  return groups
}

// Whether two values are the same one written two ways: the validator reads the file's text, the
// app's tables hold numbers and times.
const NUMBER = /^[+-]?\d+(\.\d+)?$/
const plainValue = (value: string | null) => {
  const text = (value ?? "").trim()
  if (NUMBER.test(text)) return String(Number(text))
  return /^\d:\d\d:\d\d$/.test(text) ? `0${text}` : text
}
const sameValue = (a: string | null, b: string | null) => plainValue(a) === plainValue(b)

let plans = 0

// Why each edit cannot be made as the feed is now, by cellId (an edit that can is not in the map), and
// each file's columns in their order.
const blockedEdits = async (
  conn: any,
  edits: readonly KeyedEdit[],
  leftOut: readonly string[],
): Promise<{ blocked: Map<string, string>; columns: Map<string, readonly string[]> }> => {
  const blocked = new Map<string, string>()
  const fileColumns = new Map<string, readonly string[]>()
  const sources = await exportSources(conn, leftOut)
  for (const [filename, inFile] of groupBy(edits, (edit) => edit.filename)) {
    const file = fileOf(filename)
    const source = file && sources[file.table]
    if (!file || !source) {
      for (const edit of inFile) blocked.set(cellId(edit), SKIP_REASONS.notImported)
      continue
    }
    fileColumns.set(filename, source.columns)
    const rows = [...groupBy(inFile, rowId).values()]
    const kept = updatedFields(inFile).filter((field) => source.columns.includes(field))
    const keys = FIX_KEY_COLUMNS[filename]
    const columns = [
      ...keys,
      ...kept.map((field, index) => `CAST(${quoteIdent(field)} AS VARCHAR) AS v${index}`),
    ]
    const values = kept.map((_field, index) => `, any_value(s.v${index}) AS v${index}`).join("")
    // A name of its own: two plans can run at once on the connection.
    const table = `gtfs_viz_fix_rows_${plans++}`
    const read = (from: string) =>
      executeQuery(
        conn,
        `SELECT r.n, count(s.${keys[0]}) AS found${values}
         FROM ${table} r LEFT JOIN (SELECT ${columns.join(", ")} FROM ${from}) s ON ${sameKey(filename, "s", "r")}
         GROUP BY r.n`,
      )
    try {
      await conn.query(`CREATE TEMP TABLE ${table} (n INTEGER, k1 VARCHAR, k2 VARCHAR)`)
      await insertRows(
        conn,
        table,
        rows.map((row, n) => `(${n}, ${keyValues(row[0])})`),
      )
      const now = await read(`(${source.query}) e`)
      const imported = new Map((await read(file.table)).map((row) => [Number(row.n), row]))
      for (const current of now) {
        const n = Number(current.n)
        for (const edit of rows[n]) {
          const index = edit.field === null ? -1 : kept.indexOf(edit.field)
          const text = (row: Record<string, any> | undefined) => {
            const value = row?.[`v${index}`]
            return value === null || value === undefined ? null : String(value)
          }
          const value = text(current)
          const reason =
            Number(current.found) === 0
              ? SKIP_REASONS.noRow
              : Number(current.found) > 1
                ? SKIP_REASONS.manyRows
                : edit.field === null
                  ? null
                  : index < 0
                    ? SKIP_REASONS.noColumn
                    : sameValue(value, edit.oldValue) ||
                        sameValue(value, edit.newValue) ||
                        value === text(imported.get(n))
                      ? null
                      : SKIP_REASONS.changed
          if (reason) blocked.set(cellId(edit), reason)
        }
      }
    } finally {
      await conn.query(`DROP TABLE IF EXISTS ${table}`)
    }
  }
  return { blocked, columns: fileColumns }
}

const FILE_ORDER = new Map<string, number>(EXPORT_FILES.map((file, index) => [file.file, index]))
const { compare } = new Intl.Collator("en", { numeric: true })

// What fixes the notices in the feed as it is now, its edits included. A notice is fixed with all of
// its edits or not at all. Where several notices edit a value, the last step's edit holds the others'
// too; a deleted row needs no other edit.
export const planFixes = async (
  conn: any,
  notices: readonly NoticeRow[],
  leftOut: readonly string[] = [],
): Promise<FixPlan> => {
  const fixes = notices.flatMap((notice) => {
    const edits = fixEditsOf(notice)
    return edits ? [{ notice, edits }] : []
  })
  const { blocked, columns } = await blockedEdits(
    conn,
    fixes.flatMap((fix) => fix.edits),
    leftOut,
  )
  const plan: FixPlan = { edits: [], notices: [], skipped: [] }
  const cells = new Map<string, PlannedEdit>()
  const deleted = new Set<string>()
  for (const { notice, edits } of fixes) {
    const reason = edits.map((edit) => blocked.get(cellId(edit))).find(Boolean)
    if (reason) {
      plan.skipped.push({ notice, reason })
      continue
    }
    plan.notices.push(notice)
    for (const edit of edits) {
      if (edit.field === null) deleted.add(rowId(edit))
      const other = cells.get(cellId(edit))
      const codes = [...new Set([...(other?.codes ?? []), notice.code])]
      cells.set(cellId(edit), { ...(other && other.step > edit.step ? other : edit), codes })
    }
  }
  const columnAt = (edit: KeyedEdit) =>
    edit.field === null ? -1 : (columns.get(edit.filename)?.indexOf(edit.field) ?? -1)
  plan.edits = [...cells.values()]
    .filter((edit) => edit.field === null || !deleted.has(rowId(edit)))
    .sort(
      (a, b) =>
        (FILE_ORDER.get(a.filename) ?? 0) - (FILE_ORDER.get(b.filename) ?? 0) ||
        compare(Object.values(a.key).join(" "), Object.values(b.key).join(" ")) ||
        columnAt(a) - columnAt(b),
    )
  return plan
}

// The Edit row a row gets with its first edit, as the app's own saves write it: its row_id and its
// status. A trip's stop times are kept whole, every one of them "new edit" (StopTimesView hides the
// imported ones then, and the Edits page compares the two lists).
const FIRST_EDIT: Partial<Record<FixFile["table"], { rowId: string; status: string }>> = {
  trips: { rowId: "concat('edit_', b.trip_id)", status: "edit" },
  calendar: { rowId: "concat('edit_', b.service_id)", status: "edit" },
  stop_times: { rowId: "concat('edit_', b.trip_id, '_', b.stop_sequence)", status: "new edit" },
}

// Columns the Edit table holds in another form, as the gtfs extension's macros write it.
const EDIT_COLUMN_SQL: Partial<Record<FixFile["table"], Record<string, [string, string]>>> = {
  stops: {
    location_type: [
      "location_type_name",
      "location_type_to_name(CAST(c.value AS INTEGER), EditStopTable.parent_station)",
    ],
    wheelchair_boarding: ["wheelchair_status", "wheelchair_to_emoji(CAST(c.value AS INTEGER))"],
  },
}

type Column = { name: string; type: string; nullable: boolean }

const columnsOf = async (conn: any, table: string): Promise<Column[]> =>
  (
    await executeQuery(
      conn,
      `SELECT column_name, data_type, is_nullable FROM information_schema.columns WHERE table_name = ${toSqlString(table)}`,
    )
  ).map((row) => ({
    name: String(row.column_name),
    type: String(row.data_type),
    nullable: String(row.is_nullable) !== "NO",
  }))

const updatedFields = (edits: readonly KeyedEdit[]) => [
  ...new Set(edits.flatMap((edit) => (edit.field === null ? [] : edit.field))),
]

// Gives the Edit tables the edits need it for their other_fields (otherFields.ts). Before the edits'
// transaction, so that no other save of the app meets a table being changed; an empty column is no
// edit.
const addOtherFields = async (conn: any, edits: readonly KeyedEdit[]) => {
  for (const [filename, inFile] of groupBy(edits, (edit) => edit.filename)) {
    const file = fileOf(filename)
    if (!file) continue
    const columns = new Set((await columnsOf(conn, file.editTable)).map(({ name }) => name))
    const special = EDIT_COLUMN_SQL[file.table] ?? {}
    if (updatedFields(inFile).every((field) => columns.has(field) || field in special)) continue
    await conn.query(
      `ALTER TABLE ${file.editTable} ADD COLUMN IF NOT EXISTS ${OTHER_FIELDS} MAP(VARCHAR, VARCHAR)`,
    )
  }
}

// A connection of the edits' own, ready for their transaction.
const openForEdits = async (db: any, edits: readonly KeyedEdit[]): Promise<any> => {
  const conn = await db.connect()
  try {
    await addOtherFields(conn, edits)
    return conn
  } catch (error) {
    await conn.close()
    throw error
  }
}

const deleteCalendars = async (conn: any) => {
  const ids = "SELECT k1 FROM gtfs_viz_fix_cells WHERE file = 'calendar.txt' AND field IS NULL"
  await conn.query(`DELETE FROM EditCalendarTable WHERE service_id IN (${ids})`)
  // As the app deletes a service's calendar.txt row (fetchRouteData.tsx).
  await conn.query(`INSERT INTO EditCalendarTable (row_id, service_id, monday, tuesday, wednesday, thursday, friday, saturday, sunday, start_date, end_date, status)
    SELECT concat('del_', k1), k1, 0, 0, 0, 0, 0, 0, 0, '', '', 'deleted' FROM (${ids})`)
}

// Writes the edits to the Edit tables: an Edit row for each row that has none, then the values. `conn`
// is openForEdits', with a transaction open.
const saveFixesWrites = async (conn: any, edits: readonly KeyedEdit[]): Promise<void> => {
  await conn.query(
    "CREATE OR REPLACE TEMP TABLE gtfs_viz_fix_cells (file VARCHAR, k1 VARCHAR, k2 VARCHAR, field VARCHAR, value VARCHAR)",
  )
  await insertRows(
    conn,
    "gtfs_viz_fix_cells",
    edits.map(
      (edit) =>
        `(${toSqlString(edit.filename)}, ${keyValues(edit)}, ${toSqlString(edit.field)}, ${toSqlString(edit.newValue)})`,
    ),
  )
  if (edits.some((edit) => edit.field === null)) await deleteCalendars(conn)
  const updates = edits.filter((edit) => edit.field !== null)
  for (const [filename, inFile] of groupBy(updates, (edit) => edit.filename)) {
    const file = fileOf(filename)
    if (!file) continue
    const { table, editTable } = file
    const imported = new Set((await columnsOf(conn, table)).map((column) => column.name))
    const columns = await columnsOf(conn, editTable)
    const first = FIRST_EDIT[table] ?? { rowId: "b.row_id", status: "edit" }
    const copied = columns.filter(
      ({ name }) => imported.has(name) && name !== "row_id" && name !== "status",
    )
    const wanted = `SELECT 1 FROM gtfs_viz_fix_cells c WHERE c.file = ${toSqlString(filename)} AND c.field IS NOT NULL`
    // stop_times: every row of the trip, unless the trip has edits already (then they are all there).
    // In the file's order, which the export keeps (unsorted_stop_times); without ORDER BY the app's
    // database gives the rows in any order (preserve_insertion_order is off).
    const tripRows = table === "stop_times"
    await conn.query(`
      INSERT INTO ${editTable} (row_id, ${copied.map(({ name }) => name).join(", ")}, status)
      SELECT ${first.rowId}, ${copied
        .map(({ name, nullable }) => (nullable ? `b.${name}` : `COALESCE(b.${name}, '')`))
        .join(", ")}, '${first.status}'
      FROM ${table} b
      WHERE EXISTS (${wanted} AND ${tripRows ? "c.k1 = b.trip_id" : sameKey(filename, "b", "c")})
        AND NOT EXISTS (
          SELECT 1 FROM ${editTable} e
          WHERE ${tripRows ? "e.trip_id = b.trip_id" : `e.${file.mergeId} = b.${file.mergeId}`}
        )
      ORDER BY b.row_id`)
    const types = new Map(columns.map(({ name, type }) => [name, type]))
    const others: string[] = []
    for (const field of updatedFields(inFile)) {
      const special = EDIT_COLUMN_SQL[table]?.[field]
      const type = types.get(field)
      if (!special && !type) {
        others.push(field)
        continue
      }
      const [column, value] = special ?? [field, `CAST(c.value AS ${type})`]
      await conn.query(`
        UPDATE ${editTable} SET ${column} = ${value} FROM gtfs_viz_fix_cells c
        WHERE c.file = ${toSqlString(filename)} AND c.field = ${toSqlString(field)}
          AND ${editTable}.status <> 'deleted' AND ${sameKey(filename, editTable, "c")}`)
    }
    if (others.length === 0) continue
    await conn.query(`
      UPDATE ${editTable}
      SET ${OTHER_FIELDS} = map_concat(coalesce(${editTable}.${OTHER_FIELDS}, MAP {}::MAP(VARCHAR, VARCHAR)), c.fields)
      FROM (
        SELECT k1, k2, map(list(field ORDER BY field), list(value ORDER BY field)) AS fields
        FROM gtfs_viz_fix_cells
        WHERE file = ${toSqlString(filename)} AND field IN (${others.map((name) => toSqlString(name)).join(", ")})
        GROUP BY k1, k2
      ) c
      WHERE ${editTable}.status <> 'deleted' AND ${sameKey(filename, editTable, "c")}`)
  }
  await conn.query("DROP TABLE gtfs_viz_fix_cells")
}

// A recheck names what it reads by id; past this many edited entities it reads the whole feed.
export const MAX_RECHECK_SEEDS = 2_000

const SEEDS: Record<string, keyof RecheckSeeds> = {
  "stops.txt": "stops",
  "pathways.txt": "pathways",
  "routes.txt": "routes",
  "trips.txt": "trips",
  "stop_times.txt": "trips",
  "calendar.txt": "services",
}

// What the edits change, for the recheck; null when it is the whole feed's to check.
export const fixSeeds = (edits: readonly KeyedEdit[]): RecheckSeeds | null => {
  const seeds = new Map<keyof RecheckSeeds, Set<string>>()
  const add = (key: keyof RecheckSeeds, id: string | null | undefined) => {
    if (!id) return
    seeds.set(key, (seeds.get(key) ?? new Set()).add(id))
  }
  for (const edit of edits) {
    add(SEEDS[edit.filename], Object.values(edit.key)[0])
    if (edit.field === "parent_station" || edit.field?.endsWith("_stop_id")) {
      add("stops", edit.oldValue)
      add("stops", edit.newValue)
    }
  }
  let count = 0
  for (const ids of seeds.values()) count += ids.size
  if (count > MAX_RECHECK_SEEDS) return null
  return Object.fromEntries([...seeds].map(([key, ids]) => [key, [...ids]]))
}

// What a plan does to the validation report.
export type FixCheck = {
  // The plan's notices that the validation no longer finds, and those it still does, if with
  // another value.
  fixed: number
  left: number
  // Notices the report does not have now and would have, by code.
  added: { code: string; severity: string; count: number }[]
  // Notices that go although the plan was not made for them.
  alsoFixed: number
}

const noticesOf = (validation: StoredValidation | null): readonly NoticeRow[] =>
  validation?.outcome.status === "complete" ? (validation.outcome.notices ?? []) : []

// A notice found again keeps its text (recheckMerge.ts).
const noticeId = (notice: NoticeRow) => `${notice.code}\n${notice.notice}`

const countIds = (notices: readonly NoticeRow[]) => {
  const counts = new Map<string, number>()
  for (const notice of notices) {
    const id = noticeId(notice)
    counts.set(id, (counts.get(id) ?? 0) + 1)
  }
  return counts
}

// The notices of `some` that `others` does not have, each as often as it is missing there.
const missingFrom = (some: readonly NoticeRow[], others: readonly NoticeRow[]) => {
  const left = countIds(others)
  return some.filter((notice) => {
    const id = noticeId(notice)
    const count = left.get(id) ?? 0
    if (count > 0) left.set(id, count - 1)
    return count === 0
  })
}

const SEVERITY_ORDER = ["ERROR", "WARNING", "INFO"]

// Codes that report each later row of a group of duplicates against its first. The pairs they name
// change with the first row (an edited row moves to the top of the export); which rows are duplicates
// of each other does not.
const GROUP_CODES = ["duplicate_route_name", "duplicate_trips"]

type Pair = [first: string, later: string]

const duplicatePair = (notice: NoticeRow): Pair | null => {
  if (!GROUP_CODES.includes(notice.code)) return null
  const rows = noticeSubjects(notice).map((ref) => `${notice.code} ${entityKey(ref)}`)
  return rows.length === 2 ? [rows[0], rows[1]] : null
}

const splitDuplicates = (notices: readonly NoticeRow[]) => ({
  duplicates: notices.filter((notice) => duplicatePair(notice)),
  others: notices.filter((notice) => !duplicatePair(notice)),
})

// Groups that start as one member each. `join` puts two together and says whether they were apart.
const joinedGroups = () => {
  const parent = new Map<string, string>()
  const group = (member: string) => {
    const path: string[] = []
    let name = member
    for (let next = parent.get(name); next !== undefined; next = parent.get(name)) {
      path.push(name)
      name = next
    }
    // Every member on the way finds the group at once the next time.
    for (const below of path) parent.set(below, name)
    return name
  }
  const join = (a: string, b: string) => {
    const [first, later] = [group(a), group(b)]
    if (first !== later) parent.set(later, first)
    return first !== later
  }
  return { group, join }
}

const duplicateGroupsOf = (notices: readonly NoticeRow[]) => {
  const groups = joinedGroups()
  for (const notice of notices) groups.join(...duplicatePair(notice)!)
  return groups.group
}

// The duplicate notices of `some` whose rows are not duplicates of each other in `others`: in each
// group, one for each row (or group of `others`) that joins another there.
const newDuplicates = (some: readonly NoticeRow[], others: readonly NoticeRow[]) => {
  const now = duplicateGroupsOf(some)
  const old = duplicateGroupsOf(others)
  const met = joinedGroups()
  return some.filter((notice) => {
    const [first, later] = duplicatePair(notice)!
    return met.join(`${now(first)}\n${old(first)}`, `${now(first)}\n${old(later)}`)
  })
}

export const compareReports = (
  before: StoredValidation | null,
  after: StoredValidation | null,
  notices: readonly NoticeRow[],
): FixCheck => {
  const old = splitDuplicates(noticesOf(before))
  const now = splitDuplicates(noticesOf(after))
  const went = missingFrom(old.others, now.others)
  // Those found again with other values neither went nor are new.
  const again = new Set<NoticeRow>()
  const wentAt = groupBy(went, noticePlace)
  const freshOthers = missingFrom(now.others, old.others).filter((notice) => {
    const place = noticePlace(notice)
    const same = place === null ? undefined : wentAt.get(place)?.pop()
    if (same) again.add(same)
    return !same
  })
  const fresh = [...freshOthers, ...newDuplicates(now.duplicates, old.duplicates)]
  const gone = [
    ...went.filter((notice) => !again.has(notice)),
    ...newDuplicates(old.duplicates, now.duplicates),
  ]
  const left = missingFrom(notices, gone).length
  const fixed = notices.length - left
  const added = [...groupBy(fresh, (notice) => notice.code)].map(([code, found]) => ({
    code,
    severity: found[0].severity,
    count: found.length,
  }))
  added.sort(
    (a, b) =>
      SEVERITY_ORDER.indexOf(a.severity) - SEVERITY_ORDER.indexOf(b.severity) ||
      compare(a.code, b.code),
  )
  return { fixed, left, added, alsoFixed: gone.length - fixed }
}

// Saves a plan, in one transaction on a connection of its own (the app's connection answers the
// pages' queries meanwhile): all of its edits or, when one fails, none. Resolves once the app's tables
// show them; `rechecked` resolves with what became of the notices, or null when the report could not
// be brought up to date (it says so itself).
export const saveFixes = async (
  db: any,
  conn: any,
  plan: FixPlan,
): Promise<{ rechecked: Promise<FixCheck | null> }> => {
  const before = getValidationStatus()
  const seeds = fixSeeds(plan.edits)
  const pending = seeds && (await recheckBefore(conn, seeds, true))
  const own = await openForEdits(db, plan.edits)
  try {
    await own.query("BEGIN TRANSACTION")
    try {
      await saveFixesWrites(own, plan.edits)
      await own.query("COMMIT")
    } catch (error) {
      await own.query("ROLLBACK").catch(() => {})
      throw error
    }
  } finally {
    await own.close()
  }
  await (await downloaded(conn)).refresh()
  notifyEditsChanged()
  // No cap on the wait: the page shows that it is checking, and then what the recheck found.
  const recheck = pending ? recheckAfterSave(pending, null) : revalidateAll(conn)
  return {
    rechecked: recheck.then(() => {
      const after = getValidationStatus()
      if (!after || after === before || after.outdated) return null
      return compareReports(before, after, plan.notices)
    }),
  }
}

// Validates the feed as it would be with the plan saved. Nothing is saved.
export const checkFixes = async (
  db: any,
  plan: FixPlan,
  signal?: AbortSignal,
): Promise<FixCheck> => {
  const { before, after } = await recheckTrial(
    () => openForEdits(db, plan.edits),
    fixSeeds(plan.edits),
    (conn) => saveFixesWrites(conn, plan.edits),
    signal,
  )
  return compareReports(before, after, plan.notices)
}
