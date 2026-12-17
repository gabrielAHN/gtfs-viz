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

// The Example Datasets menu's six links, from the list the menu itself uses (a module of their own,
// so this test reads the real list, not a copy); null when it is missing (its test fails, not the file).
const examples = await build({
  entryPoints: [`${src}/lib/gtfs-ingestion/exampleDatasets.ts`],
  bundle: true,
  format: "esm",
  platform: "browser",
  write: false,
  alias: { "@": src },
  logLevel: "silent",
})
  .then(async (built) => {
    const text = Buffer.from(built.outputFiles[0].contents).toString("utf8")
    return import(`data:text/javascript;base64,${Buffer.from(text).toString("base64")}`)
  })
  .catch(() => null)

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

// ---- safe URLs (import-url) ----------------------------------------------------------------------

// Characters a shown name must never carry: C0/C1 controls, bidi controls and marks, zero-width ones.
// oxlint-disable-next-line no-control-regex -- matching control characters is the point
const UNSAFE = /[\u0000-\u001f\u007f-\u009f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/u

test("the six Example Datasets links pass on an https page, keep their query string, and get a clean name", () => {
  assert.ok(examples, "lib/gtfs-ingestion/exampleDatasets.ts exports the menu's list")
  const list = examples.EXAMPLE_DATASETS
  assert.equal(list.length, 6)
  assert.deepEqual(
    list.map((item) => item.label),
    [
      "NYC Subway",
      "Chicago CTA",
      "Boston MBTA",
      "San Diego Metro",
      "Budapest Metro",
      "Paris Metro",
    ],
  )
  for (const { label, url } of list) {
    const check = m.checkZipUrl(url, "https:")
    assert.deepEqual(check, { ok: true, url }, label)
    // The link fetched is the link pasted: ?alt=media stays.
    assert.equal(new URL(check.url).search, new URL(url).search, label)
    const name = m.zipFileName(check.url)
    assert.match(name, /^[\w.-]+\.zip$/, `${label}: ${name}`)
    assert.ok(!name.includes("?") && !name.includes("alt=media"), `${label}: ${name}`)
    assert.equal(name, decodeURIComponent(new URL(url).pathname.split("/").at(-1)), label)
  }
})

test("checkZipUrl: a link with a user name or password is refused", () => {
  for (const input of [
    "https://user:pass@host.example/f.zip",
    "https://user@host.example/f.zip",
    "https://:pass@host.example/f.zip",
    "http://user:pass@host.example/f.zip",
  ]) {
    assert.deepEqual(
      m.checkZipUrl(input, "https:"),
      { ok: false, reason: "credentials", message: m.URL_MESSAGES.credentials },
      input,
    )
    assert.equal(m.checkZipUrl(input, "http:").reason, "credentials", input)
  }
  assert.equal(
    m.URL_MESSAGES.credentials,
    "Remove the user name and password from the link: the browser does not send them. Use a link that works without signing in, or download the zip and use Choose file.",
  )
})

test("checkZipUrl: an http link is refused up front on an https page, allowed on an http page", () => {
  assert.deepEqual(m.checkZipUrl("http://host.example/f.zip", "https:"), {
    ok: false,
    reason: "insecure",
    message: m.URL_MESSAGES.insecure,
  })
  assert.deepEqual(m.checkZipUrl("http://host.example/f.zip", "http:"), {
    ok: true,
    url: "http://host.example/f.zip",
  })
  // No page protocol (a caller outside a page): as before.
  assert.equal(m.checkZipUrl("http://host.example/f.zip").ok, true)
  assert.equal(m.checkZipUrl("https://host.example/f.zip", "https:").ok, true)
})

test("checkZipUrl: other schemes and text that is not a URL stay refused on an https page", () => {
  for (const [input, reason] of [
    ["javascript:alert(1)", "scheme"],
    ["data:application/zip;base64,UEsDBA==", "scheme"],
    ["file:///etc/passwd", "scheme"],
    ["blob:https://x/y", "scheme"],
    ["not a url", "invalid"],
  ]) {
    assert.equal(m.checkZipUrl(input, "https:").reason, reason, input)
  }
})

test("zipFileName: a signed link's query never reaches the name", () => {
  const link =
    "https://bucket.s3.amazonaws.com/feeds/f.zip?X-Amz-Signature=SECRET&X-Amz-Credential=KEY#frag"
  const check = m.checkZipUrl(link, "https:")
  assert.equal(check.ok, true)
  // Fetched with its query (the signature is what lets it download).
  assert.ok(check.url.includes("X-Amz-Signature=SECRET"))
  const name = m.zipFileName(check.url)
  assert.equal(name, "f.zip")
  for (const secret of ["SECRET", "KEY", "frag", "?", "#"])
    assert.ok(!name.includes(secret), secret)
})

test("zipFileName: control, bidi and zero-width characters are taken out of the name", () => {
  for (const [link, name] of [
    ["https://h.org/feed%E2%80%AEpiz.exe.zip", "feedpiz.exe.zip"],
    ["https://h.org/feed%00.zip", "feed.zip"],
    ["https://h.org/feed%0A.zip", "feed.zip"],
    ["https://h.org/fe%E2%80%8Bed.zip", "feed.zip"],
    ["https://h.org/%E2%80%AE%E2%80%8B%00", "h.org.zip"],
    ["https://h.org/a%09b%0D.zip", "ab.zip"],
  ]) {
    const shown = m.zipFileName(link)
    assert.equal(shown, name, link)
    assert.ok(!UNSAFE.test(shown), link)
  }
})

test("cleanUrlFieldText: no newline or tab gets into the field, pasted or typed", () => {
  assert.equal(m.cleanUrlFieldText("https://h.org/\r\nfeed.zip\t"), "https://h.org/feed.zip")
  assert.equal(m.cleanUrlFieldText("https://h.org/a b.zip"), "https://h.org/a b.zip")
  assert.equal(m.cleanUrlFieldText(""), "")
})

const ONE_GIB = 1024 * 1024 * 1024

test("downloadZipFromUrl: refused up front when Content-Length is over 1 GiB", async () => {
  assert.equal(m.MAX_URL_DOWNLOAD_BYTES, ONE_GIB)
  let pulled = 0
  let cancelled = false
  const body = new ReadableStream({
    // Ends after 64 chunks, so a download that ignores the header still finishes (and fails the test).
    pull(controller) {
      pulled++
      if (pulled > 64) controller.close()
      else controller.enqueue(ZIP)
    },
    cancel() {
      cancelled = true
    },
  })
  const { fetchImpl } = fakeFetch(
    () => new Response(body, { status: 200, headers: { "content-length": String(ONE_GIB + 1) } }),
  )
  const error = await failureOf(
    m.downloadZipFromUrl("https://h.org/big.zip", { fetchImpl, pageProtocol: "https:" }),
  )
  assert.ok(error instanceof m.UrlImportError)
  assert.equal(error.kind, "too-large")
  assert.equal(error.message, m.URL_MESSAGES.tooLarge)
  assert.equal(cancelled, true, "the body is cancelled")
  assert.ok(pulled <= 1, `nothing read beyond the stream's start (${pulled} pulls)`)
  assert.equal(
    m.URL_MESSAGES.tooLarge,
    "This zip is over 1 GB, too large to download in the browser. Use gtfs-tools to import it.",
  )
})

test("downloadZipFromUrl: without Content-Length, reading stops once the bytes pass the cap", async () => {
  const chunk = new Uint8Array(1024)
  chunk.set(ZIP)
  let reads = 0
  let cancelled = false
  const body = new ReadableStream({
    // 64 KiB in all, far past the 4 KiB cap; it ends, so a download without the cap finishes.
    pull(controller) {
      reads++
      if (reads > 64) controller.close()
      else controller.enqueue(reads === 1 ? chunk : new Uint8Array(1024))
    },
    cancel() {
      cancelled = true
    },
  })
  const { fetchImpl } = fakeFetch(() => new Response(body, { status: 200 }))
  const error = await failureOf(
    m.downloadZipFromUrl("https://h.org/endless.zip", {
      fetchImpl,
      pageProtocol: "https:",
      maxBytes: 4096,
    }),
  )
  assert.equal(error.kind, "too-large")
  assert.equal(cancelled, true, "the reader is cancelled")
  assert.ok(reads <= 6, `stopped soon after the cap (${reads} reads)`)
  // At the cap exactly: downloaded.
  const exact = fakeFetch(() => new Response(chunk, { status: 200 }))
  const file = await m.downloadZipFromUrl("https://h.org/ok.zip", {
    fetchImpl: exact.fetchImpl,
    pageProtocol: "https:",
    maxBytes: 1024,
  })
  assert.equal(file.size, 1024)
})

test("httpMessage: the server's status text is shown without invisible characters, at most 60 characters", () => {
  assert.equal(
    m.httpMessage(502, "Bad\u202e Gate\u0000way\u200b"),
    "The server answered HTTP 502 (Bad Gateway). Check the link.",
  )
  const long = m.httpMessage(500, "x".repeat(200))
  assert.equal(long, `The server answered HTTP 500 (${"x".repeat(59)}…). Check the link.`)
  assert.equal(m.httpMessage(404, "\u202e\u0000"), "The server answered HTTP 404. Check the link.")
  assert.equal(m.httpMessage(404, ""), "The server answered HTTP 404. Check the link.")
})
