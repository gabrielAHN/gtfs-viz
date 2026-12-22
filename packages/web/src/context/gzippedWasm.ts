import pako from "pako"

// The deploy build ships DuckDB's .wasm files gzipped, as `<name>.wasm.gz`: Railway's static hosting
// refuses a file over 25 MiB, and they are 33 and 38 MiB. Returns the unpacked module, typed so that
// WebAssembly can compile it as a stream. pako is the fallback where DecompressionStream is missing.
export async function fetchGzippedWasm(url: string): Promise<Blob> {
  const response = await fetch(url)
  if (!response.ok) throw new Error(`DuckDB could not be downloaded (HTTP ${response.status})`)
  const type = "application/wasm"
  if (typeof DecompressionStream === "undefined" || !response.body) {
    return new Blob([pako.ungzip(new Uint8Array(await response.arrayBuffer()))], { type })
  }
  const wasm = response.body.pipeThrough(new DecompressionStream("gzip"))
  return new Response(wasm, { headers: { "Content-Type": type } }).blob()
}
