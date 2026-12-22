// The header's file button shows the loaded feed's name. Its accessible name is that name, or only
// "File" when none is known, plus ", edited" after edits: no validation count or colour (those live
// on the Validation item of its dropdown).

// The last path segment of a file name or path, or null when there is none.
const lastSegment = (source: string): string | null => {
  const parts = source.split(/[\\/]/).filter((part) => part.trim() !== "")
  return parts.length > 0 ? parts[parts.length - 1].trim() : null
}

// The loaded feed's name: the stored validation/import label (the zip's file name); else, for a
// gtfs-tools launch, the file name of the feed it imported (its /dataset `fileName`; the source it
// passes is always its own /__gtfs_viz/feed.zip, so it never names the feed); else null.
export const feedName = (
  label: string | null | undefined,
  cliFileName: string | null | undefined,
): string | null => {
  const stored = label?.trim()
  if (stored) return stored
  return cliFileName ? lastSegment(cliFileName) : null
}

export const fileButtonName = (name: string | null, hasEdits: boolean): string =>
  `${name ? `File: ${name}` : "File"}${hasEdits ? ", edited" : ""}`
