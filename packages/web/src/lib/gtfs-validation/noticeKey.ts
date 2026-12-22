// A stable key per notice, for links into the Validation page (`notice=<key>`): FNV-1a over the
// notice's code, file, row, JSON and origin, in base 36. The same notice gives the same key after a
// reload, and a recheck that keeps a notice keeps its key. Two identical notices share one key (the
// first is selected).
import type { NoticeRow } from "./report"

export const noticeKey = (row: NoticeRow): string => {
  const source = [
    row.code,
    row.filename ?? "",
    row.csvRowNumber ?? "",
    row.notice,
    row.origin ?? "",
  ].join("\u0000")
  let hash = 0x811c9dc5
  for (let i = 0; i < source.length; i++) {
    hash ^= source.charCodeAt(i)
    hash = Math.imul(hash, 0x01000193) >>> 0
  }
  return hash.toString(36)
}

// What `notice=` accepts: a key as noticeKey writes it (a 32-bit number in base 36).
export const NOTICE_KEY_PATTERN = /^[0-9a-z]{1,7}$/
