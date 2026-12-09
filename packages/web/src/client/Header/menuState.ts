// The header's Menu button says only whether the feed was edited: no validation count or colour
// (those live on the Validation item), so its name is "Menu", or "Menu, edited".
export const menuName = (hasEdits: boolean): string => (hasEdits ? "Menu, edited" : "Menu")
