// The rows of a feed's file as they are written. read_csv has no line numbers and leaves out the rows it
// cannot read, so a row it gives does not say where in the file it is.

const LINE_BREAK = 10
const SPACE = 32
const QUOTE = 34
const HASH = 35
const COMMA = 44
// Read in parts: a stop_times.txt can have hundreds of megabytes. No row with a notice is as long as a part:
// the validator gives up on a file at a value of 4,097 characters, and at a row of 513 values.
const PART_SIZE = 16 * 1024 * 1024

// Whether a value in quotes goes on after a line. `open`: whether one does before it. By the rules of the
// validator (gtfs_vc_token_re), which are not those of read_csv: a quote begins a value after any number of
// spaces and tabs, and what follows the quote at its end belongs to it. A row that begins with # is a comment.
const isOpenAfter = (line: Uint8Array, open: boolean): boolean => {
  if (!line.includes(QUOTE)) return open
  if (!open && line[0] === HASH) return false
  let at = 0
  for (;;) {
    if (!open) {
      while (line[at] <= SPACE) at++
      open = line[at] === QUOTE
      if (open) at++
    }
    if (open) {
      at = line.indexOf(QUOTE, at) + 1
      if (at === 0) return true
      // Two quotes are one in the value.
      if (line[at] === QUOTE) {
        at++
        continue
      }
      open = false
    }
    at = line.indexOf(COMMA, at) + 1
    if (at === 0) return false
  }
}

// The rows that end on these lines (the first line is 1), without their line break. The validator numbers a
// row by the line it ends on.
export async function rowsEndingOn(
  file: Blob,
  lines: ReadonlySet<number>,
  partSize = PART_SIZE,
): Promise<Map<number, string>> {
  const rows = new Map<number, string>()
  const decoder = new TextDecoder("utf-8", { ignoreBOM: true })
  const add = (number: number, row: Uint8Array) => {
    if (lines.has(number)) rows.set(number, decoder.decode(row).replace(/\r$/, ""))
  }
  // The validator leaves out a byte order mark at the beginning, or two.
  const marks = new Uint8Array(await file.slice(0, 6).arrayBuffer())
  let at = 0
  while (marks[at] === 0xef && marks[at + 1] === 0xbb && marks[at + 2] === 0xbf) at += 3
  let number = 1
  let open = false
  // The beginning of a row that goes on in the next part, and where in it line `number` begins.
  let rest = new Uint8Array()
  let line = 0
  for (; at < file.size && rows.size < lines.size && rest.length < PART_SIZE; at += partSize) {
    const part = new Uint8Array(await file.slice(at, at + partSize).arrayBuffer())
    const bytes = new Uint8Array(rest.length + part.length)
    bytes.set(rest)
    bytes.set(part, rest.length)
    let row = 0
    for (
      let end = bytes.indexOf(LINE_BREAK, line);
      end >= 0;
      end = bytes.indexOf(LINE_BREAK, line)
    ) {
      open = isOpenAfter(bytes.subarray(line, end), open)
      if (!open) {
        add(number, bytes.subarray(row, end))
        row = end + 1
      }
      line = end + 1
      number++
    }
    rest = bytes.subarray(row)
    line -= row
  }
  add(number, rest)
  return rows
}

// A value of a row and what ends it: with its quotes, which spaces can come before and any text after, or
// without any.
const VALUE = /([^!-\uffff]*"([^"]*(?:""[^"]*)*)"[^,]*|[^,]*)(?:,|$)/g

// Whether read_csv's cells are the values of a written row. read_csv leaves out the quotes of a value, or
// keeps them as a part of it, for example after two spaces. It fills up a short row with empty cells.
export const hasValuesOf = (row: string, cells: readonly (string | null)[]): boolean => {
  const values = [...row.matchAll(VALUE)]
  for (let i = 0; i < Math.max(values.length, cells.length); i++) {
    const [, written = "", quoted] = values[i] ?? []
    const cell = cells[i] ?? ""
    if (cell !== written && cell !== quoted?.replace(/""/g, '"')) return false
  }
  return true
}
