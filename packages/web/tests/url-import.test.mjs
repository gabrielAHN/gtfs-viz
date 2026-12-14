// The landing page's URL import (lib/gtfs-ingestion/urlImport.ts): which pasted text is a URL the
// browser may download, the file name the import shows, the zip check on the first bytes, and why a
// download failed (the server's CORS policy, an https page and an http link, an HTTP status, a
// network error, not a zip), each with the short text shown under the URL field. The download runs
// against fake fetches built from Node's own Response; the real module, bundled with esbuild.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
const result = await build({
  entryPoints: [`${src}/lib/gtfs-ingestion/urlImport.ts`],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  alias: { "@": src },
  logLevel: "silent",
})
const code = Buffer.from(result.outputFiles[0].contents).toString("utf8")
const m = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`)

const ZIP = Uint8Array.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4, 5, 6])
const EMPTY_ZIP = Uint8Array.from([0x50, 0x4b, 0x05, 0x06, ...Array.from({ length: 18 }, () => 0)])
const HTML = new TextEncoder().encode("<!doctype html><title>Not found</title>")

// A fetch that answers every call with `answer(url, init)`, recording the calls.
const fakeFetch = (answer) => {
  const calls = []
  const fetchImpl = async (url, init = {}) => {
    calls.push({ url, method: init.method ?? "GET", mode: init.mode ?? "cors" })
    return answer(url, init, calls.length)
  }
  return { fetchImpl, calls }
}
const corsBlocked = () => {
  throw new TypeError("Failed to fetch")
}
const failureOf = async (promise) => {
  try {
    await promise
  } catch (error) {
    return error
  }
  assert.fail("the download did not fail")
}

test("checkZipUrl: empty input, other schemes and text that is not a URL are refused", () => {
  for (const input of ["", "   ", "\n\t"]) {
    assert.deepEqual(m.checkZipUrl(input), {
      ok: false,
      reason: "empty",
      message: m.URL_MESSAGES.empty,
    })
  }
  for (const input of [
    "ftp://example.com/feed.zip",
    "file:///Users/me/feed.zip",
    "javascript:alert(1)",
    "data:application/zip;base64,UEsDBA==",
    "blob:https://example.com/0f1e",
  ]) {
    const check = m.checkZipUrl(input)
    assert.equal(check.ok, false, input)
    assert.equal(check.reason, "scheme", input)
    assert.equal(check.message, m.URL_MESSAGES.scheme)
  }
  for (const input of ["example.com/feed.zip", "https://", "not a url", "http//x.org/a.zip"]) {
    const check = m.checkZipUrl(input)
    assert.equal(check.ok, false, input)
    assert.equal(check.reason, "invalid", input)
    assert.equal(check.message, m.URL_MESSAGES.invalid)
  }
})

test("checkZipUrl: http and https URLs pass, trimmed and normalised", () => {
  assert.deepEqual(m.checkZipUrl("  https://example.com/gtfs/feed.zip  "), {
    ok: true,
    url: "https://example.com/gtfs/feed.zip",
  })
  assert.deepEqual(m.checkZipUrl("HTTP://Example.com/a.zip?alt=media"), {
    ok: true,
    url: "http://example.com/a.zip?alt=media",
  })
  assert.equal(m.checkZipUrl("http://127.0.0.1:8080/x").ok, true)
})

test("the messages say why and what to do; the CORS one suggests choosing the zip as a file", () => {
  assert.equal(m.URL_MESSAGES.empty, "Paste a URL first.")
  assert.equal(m.URL_MESSAGES.scheme, "Use an http:// or https:// link.")
  assert.equal(
    m.URL_MESSAGES.invalid,
    "That is not a full link. Paste one that starts with https://.",
  )
  assert.equal(
    m.URL_MESSAGES.cors,
    "This server does not allow downloads from other sites (CORS). Download the zip, then use Choose file.",
  )
  assert.equal(
    m.URL_MESSAGES.insecure,
    "This page is on https, so the browser blocks http:// downloads. Use an https:// link, or download the zip and use Choose file.",
  )
  assert.equal(
    m.URL_MESSAGES.network,
    "Could not reach the server. Check the link and your connection.",
  )
  assert.equal(
    m.URL_MESSAGES.notZip,
    "The link did not return a zip file. Use a direct link to the GTFS zip.",
  )
  assert.equal(
    m.httpMessage(404, "Not Found"),
    "The server answered HTTP 404 (Not Found). Check the link.",
  )
  assert.equal(m.httpMessage(503, ""), "The server answered HTTP 503. Check the link.")
})

test("zipFileName: the link's last path segment, a .zip name when it has none", () => {
  assert.equal(m.zipFileName("https://h.org/gtfs/feed.zip"), "feed.zip")
  assert.equal(
    m.zipFileName("https://storage.googleapis.com/storage/v1/b/x/o/us-cta-gtfs-389.zip?alt=media"),
    "us-cta-gtfs-389.zip",
  )
  assert.equal(m.zipFileName("https://h.org/files/My%20Feed.zip"), "My Feed.zip")
  assert.equal(m.zipFileName("https://h.org/download?id=7"), "download.zip")
  assert.equal(m.zipFileName("https://transit.example.org/"), "transit.example.org.zip")
  assert.equal(m.zipFileName("https://h.org/latest/"), "latest.zip")
})

test("isZipSignature: a local file header or an empty archive's end record", () => {
  assert.equal(m.isZipSignature(ZIP), true)
  assert.equal(m.isZipSignature(EMPTY_ZIP), true)
  assert.equal(m.isZipSignature(HTML), false)
  assert.equal(m.isZipSignature(Uint8Array.from([0x50, 0x4b])), false)
  assert.equal(m.isZipSignature(new Uint8Array()), false)
})

test("downloadZipFromUrl: a zip comes back as a File named after the link, with byte progress", async () => {
  const { fetchImpl, calls } = fakeFetch(
    () => new Response(ZIP, { status: 200, headers: { "content-length": String(ZIP.length) } }),
  )
  const progress = []
  const file = await m.downloadZipFromUrl("https://h.org/gtfs/feed.zip", {
    fetchImpl,
    pageProtocol: "https:",
    onBytes: (loaded, total) => progress.push([loaded, total]),
  })
  assert.equal(file.name, "feed.zip")
  assert.equal(file.type, "application/zip")
  assert.deepEqual(new Uint8Array(await file.arrayBuffer()), ZIP)
  assert.deepEqual(progress.at(0), [0, ZIP.length])
  assert.deepEqual(progress.at(-1), [ZIP.length, ZIP.length])
  assert.deepEqual(calls, [{ url: "https://h.org/gtfs/feed.zip", method: "GET", mode: "cors" }])
})

test("downloadZipFromUrl: blocked by CORS when the request fails but the server answers a no-cors probe", async () => {
  const { fetchImpl, calls } = fakeFetch((url, init) => {
    if (init.mode === "no-cors") return new Response(null, { status: 200 })
    return corsBlocked()
  })
  const error = await failureOf(
    m.downloadZipFromUrl("https://other.org/feed.zip", { fetchImpl, pageProtocol: "http:" }),
  )
  assert.ok(error instanceof m.UrlImportError)
  assert.equal(error.kind, "cors")
  assert.equal(error.message, m.URL_MESSAGES.cors)
  // The probe: one HEAD in no-cors mode, after the GET.
  assert.deepEqual(
    calls.map(({ method, mode }) => `${method} ${mode}`),
    ["GET cors", "HEAD no-cors"],
  )
})

test("downloadZipFromUrl: a network error when the probe fails too", async () => {
  const { fetchImpl } = fakeFetch(() => corsBlocked())
  const error = await failureOf(
    m.downloadZipFromUrl("http://unreachable.invalid/feed.zip", {
      fetchImpl,
      pageProtocol: "http:",
    }),
  )
  assert.equal(error.kind, "network")
  assert.equal(error.message, m.URL_MESSAGES.network)
})

test("downloadZipFromUrl: an http link from an https page is named as such, without a probe", async () => {
  const { fetchImpl, calls } = fakeFetch(() => corsBlocked())
  const error = await failureOf(
    m.downloadZipFromUrl("http://h.org/feed.zip", { fetchImpl, pageProtocol: "https:" }),
  )
  assert.equal(error.kind, "insecure")
  assert.equal(error.message, m.URL_MESSAGES.insecure)
  assert.equal(calls.length, 1)
})

test("downloadZipFromUrl: an HTTP error status says which", async () => {
  for (const [status, statusText, message] of [
    [404, "Not Found", "The server answered HTTP 404 (Not Found). Check the link."],
    [403, "Forbidden", "The server answered HTTP 403 (Forbidden). Check the link."],
    [500, "", "The server answered HTTP 500. Check the link."],
  ]) {
    const { fetchImpl, calls } = fakeFetch(() => new Response("nope", { status, statusText }))
    const error = await failureOf(
      m.downloadZipFromUrl("https://h.org/feed.zip", { fetchImpl, pageProtocol: "https:" }),
    )
    assert.equal(error.kind, "http")
    assert.equal(error.status, status)
    assert.equal(error.message, message)
    assert.equal(calls.length, 1, "no probe after an HTTP answer")
  }
})

test("downloadZipFromUrl: a page that is not a zip is refused on its first bytes", async () => {
  const { fetchImpl } = fakeFetch(
    () => new Response(HTML, { status: 200, headers: { "content-type": "text/html" } }),
  )
  const error = await failureOf(
    m.downloadZipFromUrl("https://h.org/feed.zip", { fetchImpl, pageProtocol: "https:" }),
  )
  assert.equal(error.kind, "not-zip")
  assert.equal(error.message, m.URL_MESSAGES.notZip)
  // An empty body is not a zip either.
  const empty = fakeFetch(() => new Response(new Uint8Array(), { status: 200 }))
  const emptyError = await failureOf(
    m.downloadZipFromUrl("https://h.org/feed.zip", {
      fetchImpl: empty.fetchImpl,
      pageProtocol: "https:",
    }),
  )
  assert.equal(emptyError.kind, "not-zip")
})

test("downloadZipFromUrl: a cancelled download is an AbortError, not a failure to explain", async () => {
  const controller = new AbortController()
  const { fetchImpl, calls } = fakeFetch((url, init) => {
    controller.abort()
    if (init.signal?.aborted) throw new DOMException("The operation was aborted.", "AbortError")
    return new Response(ZIP)
  })
  const error = await failureOf(
    m.downloadZipFromUrl("https://h.org/feed.zip", {
      fetchImpl,
      signal: controller.signal,
      pageProtocol: "https:",
    }),
  )
  assert.equal(error.name, "AbortError")
  assert.equal(error instanceof m.UrlImportError, false)
  assert.equal(calls.length, 1, "no probe after a cancel")
})

test("describeUrlImportFailure: anything else thrown reads as a network error", () => {
  assert.equal(m.describeUrlImportFailure(new m.UrlImportError("http", "x", 404)), "x")
  assert.equal(m.describeUrlImportFailure(new Error("boom")), m.URL_MESSAGES.network)
  assert.equal(m.describeUrlImportFailure("boom"), m.URL_MESSAGES.network)
})
