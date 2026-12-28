/** The values of the fields that were edited (react-hook-form's dirtyFields), without the others. */
export const changedFields = (
  values: Record<string, unknown>,
  dirtyFields: Record<string, unknown>,
): Record<string, unknown> =>
  Object.fromEntries(Object.entries(values).filter(([name]) => dirtyFields[name]))
