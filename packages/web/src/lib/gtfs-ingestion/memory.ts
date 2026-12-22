// Whether a DuckDB-WASM error means the browser ran out of memory. Kept free of imports so UI-free
// modules (the importer and the validation client) can share it.
export const isLikelyDuckDBMemoryError = (error: unknown): boolean => {
  const message = error instanceof Error ? error.message : String(error)
  return /out of memory|memory access out of bounds|allocation failed|cannot enlarge memory|wasm memory|array buffer allocation|maximum call stack|worker.*terminated/i.test(
    message,
  )
}
