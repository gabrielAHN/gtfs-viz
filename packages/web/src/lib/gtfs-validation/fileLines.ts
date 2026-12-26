// The lines of a feed's file as they are written. read_csv has no line numbers and leaves out the lines it
// cannot read, so a row it gives does not say where in the file it is.

const LINE_BREAK = 10
// Read in parts: a stop_times.txt can have hundreds of megabytes.
const PART_SIZE = 16 * 1024 * 1024

// The lines with these numbers (the first line is 1), without their line break.
export async function linesOf(
  file: Blob,
  numbers: ReadonlySet<number>,
  partSize = PART_SIZE,
): Promise<Map<number, string>> {
  const lines = new Map<number, string>()
  const decoder = new TextDecoder()
  let number = 1
  const next = (line: Uint8Array) => {
    if (numbers.has(number)) lines.set(number, decoder.decode(line))
    number++
  }
  // The beginning of a line that goes on in the next part.
  let rest = new Uint8Array()
  for (let at = 0; at < file.size && lines.size < numbers.size; at += partSize) {
    const part = new Uint8Array(await file.slice(at, at + partSize).arrayBuffer())
    const bytes = new Uint8Array(rest.length + part.length)
    bytes.set(rest)
    bytes.set(part, rest.length)
    let start = 0
    for (let end = bytes.indexOf(LINE_BREAK); end >= 0; end = bytes.indexOf(LINE_BREAK, start)) {
      next(bytes.subarray(start, end))
      start = end + 1
    }
    rest = bytes.subarray(start)
  }
  next(rest)
  return lines
}

// A cell and what ends it: a value in quotes, with at most one space before them and any after, or any other
// text.
const CELL = / ?"((?:[^"]|"")*)" *(,|$)|([^,]*)(,|$)/y

// The cells of a row as the import (read_csv) reads them. A quote inside a value without quotes is part
// of it: 12" Main.
export const cellsOf = (row: string): string[] => {
  const cells: string[] = []
  let end: string | undefined = ","
  CELL.lastIndex = 0
  while (end === ",") {
    const [, quoted, quotedEnd, plain, plainEnd] = CELL.exec(row) as RegExpExecArray
    cells.push(quoted === undefined ? plain : quoted.replace(/""/g, '"'))
    end = quotedEnd ?? plainEnd
  }
  return cells
}
