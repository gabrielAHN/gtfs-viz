// GTFS colours (routes.txt route_color, route_text_color) are six hex digits without a leading "#".
// The forms work with "#rrggbb" (the colour input's value); the Edit tables hold the GTFS form.

/** The colour as GTFS writes it ("FFFF33": no "#", six digits), or null if it is not a colour. */
export const toGtfsColor = (value: unknown): string | null => {
  if (typeof value !== "string") return null
  const hex = value.trim().replace(/^#+/, "")
  if (/^[0-9a-fA-F]{6}$/.test(hex)) return hex
  // "#abc" is "#aabbcc", as in CSS
  if (/^[0-9a-fA-F]{3}$/.test(hex)) return [...hex].map((digit) => digit + digit).join("")
  return null
}
