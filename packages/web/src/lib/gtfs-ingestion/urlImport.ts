// A GTFS zip from a URL the user pasted on the landing page: which text is a link the browser may
// download, the download itself (in the browser, with byte progress, refused on its first bytes when
// it is not a zip), and why a download failed, in the words shown under the URL field. Nothing here
// runs before the user submits the link.

export type ZipUrlCheck =
  | { ok: true; url: string }
  | { ok: false; reason: "empty" | "invalid" | "scheme"; message: string }

export type UrlImportFailureKind = "cors" | "insecure" | "http" | "network" | "not-zip"

export const URL_MESSAGES = {
  empty: "Paste a URL first.",
  invalid: "That is not a full link. Paste one that starts with https://.",
  scheme: "Use an http:// or https:// link.",
  cors: "This server does not allow downloads from other sites (CORS). Download the zip, then use Choose file.",
  insecure:
    "This page is on https, so the browser blocks http:// downloads. Use an https:// link, or download the zip and use Choose file.",
  network: "Could not reach the server. Check the link and your connection.",
  notZip: "The link did not return a zip file. Use a direct link to the GTFS zip.",
} as const

export const httpMessage = (status: number, statusText: string) =>
  `The server answered HTTP ${status}${statusText ? ` (${statusText})` : ""}. Check the link.`

export class UrlImportError extends Error {
  readonly kind: UrlImportFailureKind
  readonly status?: number
  constructor(kind: UrlImportFailureKind, message: string, status?: number) {
    super(message)
    this.name = "UrlImportError"
    this.kind = kind
    this.status = status
  }
}

// The text shown for anything a URL import threw (a cancel is handled before this).
export const describeUrlImportFailure = (error: unknown): string =>
  error instanceof UrlImportError ? error.message : URL_MESSAGES.network

// Only http(s) links are downloaded; the text is trimmed and normalised by the URL parser.
export function checkZipUrl(input: string): ZipUrlCheck {
  const text = input.trim()
  if (!text) return { ok: false, reason: "empty", message: URL_MESSAGES.empty }
  let url: URL
  try {
    url = new URL(text)
  } catch {
    return { ok: false, reason: "invalid", message: URL_MESSAGES.invalid }
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    return { ok: false, reason: "scheme", message: URL_MESSAGES.scheme }
  }
  return { ok: true, url: url.href }
}

// The name the import shows (and stores as the report's label): the link's last path segment, with
// .zip added when it has none; the host when the path is empty.
export function zipFileName(link: string): string {
  const url = new URL(link)
  const segments = url.pathname.split("/").filter(Boolean)
  let name = segments.at(-1) ?? ""
  try {
    name = decodeURIComponent(name)
  } catch {}
  if (!name) name = url.hostname
  return /\.zip$/i.test(name) ? name : `${name}.zip`
}

// A zip starts with a local file header (PK\3\4), or, when empty, its end record (PK\5\6); a
// spanned archive with PK\7\8.
export const isZipSignature = (bytes: Uint8Array): boolean =>
  bytes.length >= 4 &&
  bytes[0] === 0x50 &&
  bytes[1] === 0x4b &&
  ((bytes[2] === 3 && bytes[3] === 4) ||
    (bytes[2] === 5 && bytes[3] === 6) ||
    (bytes[2] === 7 && bytes[3] === 8))

const isAbort = (error: unknown) =>
  (error instanceof DOMException || error instanceof Error) && error.name === "AbortError"

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export type DownloadZipOptions = {
  signal?: AbortSignal
  onBytes?: (loaded: number, total: number | null) => void
  fetchImpl?: FetchLike
  // The page's own protocol (location.protocol): an https page cannot fetch an http link.
  pageProtocol?: string
}

// Why a request failed before any HTTP answer. The browser reports a CORS refusal and an
// unreachable server the same way (a TypeError), so a HEAD request in no-cors mode tells them apart:
// it gets an opaque answer from a server that is there, and fails like the first one when it is not.
async function failureWithoutAnswer(
  url: string,
  fetchImpl: FetchLike,
  pageProtocol: string | undefined,
  signal: AbortSignal | undefined,
): Promise<UrlImportError> {
  if (pageProtocol === "https:" && url.startsWith("http:")) {
    return new UrlImportError("insecure", URL_MESSAGES.insecure)
  }
  try {
    await fetchImpl(url, { method: "HEAD", mode: "no-cors", cache: "no-store", signal })
    return new UrlImportError("cors", URL_MESSAGES.cors)
  } catch (error) {
    if (isAbort(error)) throw error
    return new UrlImportError("network", URL_MESSAGES.network)
  }
}

// Downloads `url` (already checked by checkZipUrl) as a File. Throws an AbortError when `signal`
// aborts, and a UrlImportError for every other failure.
export async function downloadZipFromUrl(
  url: string,
  { signal, onBytes, fetchImpl, pageProtocol }: DownloadZipOptions = {},
): Promise<File> {
  const doFetch: FetchLike = fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  let response: Response
  try {
    response = await doFetch(url, {
      signal,
      headers: { Accept: "application/zip, application/octet-stream" },
    })
  } catch (error) {
    if (isAbort(error) || signal?.aborted) throw error
    throw await failureWithoutAnswer(url, doFetch, pageProtocol, signal)
  }
  if (!response.ok) {
    throw new UrlImportError(
      "http",
      httpMessage(response.status, response.statusText),
      response.status,
    )
  }

  const lengthHeader = Number(response.headers.get("content-length"))
  const total = Number.isFinite(lengthHeader) && lengthHeader > 0 ? lengthHeader : null
  const chunks: Uint8Array[] = []
  let loaded = 0
  let head = new Uint8Array()
  onBytes?.(0, total)
  try {
    const reader = response.body?.getReader()
    if (reader) {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value) continue
        chunks.push(value)
        loaded += value.byteLength
        // The first four bytes decide: a page that is not a zip is not downloaded to its end.
        if (head.length < 4) {
          const joined = new Uint8Array(head.length + value.byteLength)
          joined.set(head)
          joined.set(value, head.length)
          head = joined.slice(0, 4)
          if (head.length >= 4 && !isZipSignature(head)) {
            await reader.cancel().catch(() => {})
            throw new UrlImportError("not-zip", URL_MESSAGES.notZip)
          }
        }
        onBytes?.(loaded, total)
      }
    }
  } catch (error) {
    if (error instanceof UrlImportError || isAbort(error) || signal?.aborted) throw error
    throw new UrlImportError("network", URL_MESSAGES.network)
  }
  if (!isZipSignature(head)) throw new UrlImportError("not-zip", URL_MESSAGES.notZip)
  return new File(chunks as BlobPart[], zipFileName(url), { type: "application/zip" })
}
