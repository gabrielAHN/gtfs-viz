// The Validation page's column labels (src/lib/gtfs-validation/fieldLabels.ts): every field of every
// notice the gtfs extension's conformance fixtures expect has an explicit label, and an unknown
// future field falls back to Title Case with "ID" in capitals.
import assert from "node:assert/strict"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
const result = await build({
  entryPoints: [`${src}/lib/gtfs-validation/fieldLabels.ts`],
  bundle: true,
  format: "esm",
  platform: "neutral",
  write: false,
})
const labels = await import(
  `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
)

const FIXTURES =
  "/Users/hidalgo/Projects/personal_project/.gtfs-validator-worktrees/fn-docs/test/validation/feeds"

test("the labels GTFS Viz's own tables use", () => {
  for (const [field, label] of Object.entries({
    stopId1: "Stop ID 1",
    stopId2: "Stop ID 2",
    tripIdA: "Trip ID A",
    tripIdB: "Trip ID B",
    departureTime1: "Departure 1",
    arrivalTime2: "Arrival 2",
    speedKph: "Speed (km/h)",
    distanceKm: "Distance (km)",
    geoDistanceToShape: "Distance to Shape (m)",
    csvRowNumber: "Row",
    csvRowNumber1: "Row 1",
    filename: "File",
    fieldName: "Field",
    fieldValue: "Value",
    prevStopSequence: "Previous Stop Sequence",
    stopLat: "Latitude",
    stopLon: "Longitude",
    stopName: "Stop Name",
    parentStation: "Parent Station",
    locationType: "Location Type",
    pathwayMode: "Pathway Type",
    tripHeadsign: "Headsign",
    serviceId: "Service ID",
    shapeId: "Shape ID",
    blockId: "Block ID",
    agencyId: "Agency ID",
    routeId: "Route ID",
    pathwayId: "Pathway ID",
  })) {
    assert.equal(labels.fieldLabel(field), label, field)
  }
})

test("an unknown field falls back to Title Case with ID in capitals", () => {
  assert.equal(labels.fallbackFieldLabel("fooBarId"), "Foo Bar ID")
  assert.equal(labels.fallbackFieldLabel("newThingId2"), "New Thing ID 2")
  assert.equal(labels.fallbackFieldLabel("wheelchairBoarding"), "Wheelchair Boarding")
  assert.equal(labels.fieldLabel("someFutureField"), "Some Future Field")
  assert.equal(labels.fieldLabel("futureId"), "Future ID")
})

test("no label is empty, a camelCase name or a duplicate of another field's", () => {
  const seen = new Map()
  for (const [field, label] of Object.entries(labels.FIELD_LABELS)) {
    assert.ok(label.trim() !== "" && !/[a-z][A-Z]/.test(label), `${field}: "${label}"`)
    assert.ok(!/\bId\b/.test(label), `${field}: "${label}" spells ID as Id`)
    assert.ok(!seen.has(label), `${field} and ${seen.get(label)} share "${label}"`)
    seen.set(label, field)
  }
})

test(
  "every field of every notice in the extension's fixtures has an explicit label",
  {
    skip: existsSync(FIXTURES) ? false : `${FIXTURES} is missing`,
  },
  () => {
    const fields = new Set()
    const codes = new Set()
    let feeds = 0
    for (const dir of readdirSync(FIXTURES)) {
      const file = `${FIXTURES}/${dir}/expected.json`
      if (!existsSync(file)) continue
      feeds++
      // Some fixtures hold Infinity/NaN values (Python's json writes them): not JSON, so blank them.
      const text = readFileSync(file, "utf8").replace(/: *-?(Infinity|NaN)/g, ": null")
      for (const notice of JSON.parse(text).notices) {
        codes.add(notice.code)
        for (const field of Object.keys(notice.notice)) fields.add(field)
      }
    }
    assert.equal(feeds, 78, "feeds")
    assert.equal(codes.size, 110, "codes")
    const missing = [...fields].filter((field) => !(field in labels.FIELD_LABELS)).sort()
    assert.deepEqual(missing, [], `fields without an explicit label (of ${fields.size})`)
  },
)
