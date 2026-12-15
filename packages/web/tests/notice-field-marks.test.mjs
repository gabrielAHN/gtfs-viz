// Which field of a service's calendar or a route a validation notice is about, so the route views mark
// it on arrival from an Open link (src/lib/gtfs-validation/fieldMarks.ts), and how the service tab's
// Calendar strip reads a service's row (src/lib/serviceCalendar.ts). Pure: notices and rows in, the
// fields to mark and the text to show out.
import assert from "node:assert/strict"
import { fileURLToPath } from "node:url"
import test from "node:test"
import { build } from "esbuild"

const src = fileURLToPath(new URL("../src", import.meta.url))
const load = async (entry) => {
  const result = await build({
    entryPoints: [`${src}/${entry}`],
    bundle: true,
    format: "esm",
    platform: "neutral",
    write: false,
    alias: { "@": src },
  })
  return import(
    `data:text/javascript;base64,${Buffer.from(result.outputFiles[0].contents).toString("base64")}`
  )
}
const m = await load("lib/gtfs-validation/fieldMarks.ts")
const c = await load("lib/serviceCalendar.ts")
const r = await load("lib/routeInfoRows.ts")

// A stored notice: its row columns and the extension's notice fields.
const notice = (code, fields = {}, extra = {}) => ({
  code,
  severity: extra.severity ?? "WARNING",
  filename: extra.filename ?? fields.filename ?? null,
  csvRowNumber: fields.csvRowNumber ?? null,
  notice: JSON.stringify(fields),
  ...(extra.rowKey ? { rowKey: extra.rowKey } : {}),
})
const fieldsOf = (marks) => [...marks.fields].sort()

// ---- which notices are at fault for the arrival -----------------------------------------------

const svc = { kind: "service", id: "SV" }
const focus = (code, subject = svc) => ({ code, subject })

test("only the notices of the linked code about the linked subject are at fault", () => {
  const a = notice("expired_calendar", { serviceId: "SV", csvRowNumber: 2 })
  const b = notice("big_gap_in_service", { serviceId: "SV" })
  assert.deepEqual(m.noticesAtFault([a, b], focus("expired_calendar"), svc), [a])
  assert.deepEqual(m.noticesAtFault([a, b], null, svc), [], "no focus: nothing")
  assert.deepEqual(
    m.noticesAtFault([a, b], focus("expired_calendar", { kind: "service", id: "OTHER" }), svc),
    [],
    "a notice about another service",
  )
  assert.deepEqual(m.noticesAtFault([a, b], focus("route_color_contrast"), svc), [], "foreign code")
  assert.deepEqual(m.noticesAtFault([], focus("expired_calendar"), svc), [])
})

test("the mark's severity is the worst of the notices", () => {
  const warn = notice("x", {}, { severity: "WARNING" })
  const err = notice("x", {}, { severity: "ERROR" })
  const info = notice("x", {}, { severity: "INFO" })
  assert.equal(m.markSeverity([info, warn]), "WARNING")
  assert.equal(m.markSeverity([info, err, warn]), "ERROR")
  assert.equal(m.markSeverity([info]), "INFO")
  assert.equal(m.markSeverity([notice("x", {}, { severity: "odd" })]), "INFO")
})

// ---- group A: the calendar's field -----------------------------------------------------------

test("expired_calendar marks the end date", () => {
  const marks = m.calendarMarks([notice("expired_calendar", { serviceId: "SV", csvRowNumber: 2 })])
  assert.equal(marks.code, "expired_calendar")
  assert.equal(marks.severity, "WARNING")
  assert.deepEqual(fieldsOf(marks), ["end_date"])
  assert.deepEqual(marks.gaps, [])
  assert.equal(marks.dates.size, 0)
})

test("service_extends_far_in_the_future marks the end date too", () => {
  const marks = m.calendarMarks([
    notice("service_extends_far_in_the_future", {
      serviceId: "SV",
      serviceWindowEndDate: "2028-12-01",
    }),
  ])
  assert.deepEqual(fieldsOf(marks), ["end_date"])
})

test("big_gap_in_service names its gap's two dates; without them the dates are marked", () => {
  const marks = m.calendarMarks([
    notice("big_gap_in_service", {
      serviceId: "GAP14",
      gapStartDate: "2026-01-12",
      gapEndDate: "2026-01-27",
      gapDurationDays: 14,
    }),
    notice("big_gap_in_service", {
      serviceId: "GAP14",
      gapStartDate: "2026-03-01",
      gapEndDate: "2026-03-20",
      gapDurationDays: 18,
    }),
  ])
  assert.deepEqual(fieldsOf(marks), [])
  assert.deepEqual(marks.gaps, [
    { start: "20260112", end: "20260127", days: 14 },
    { start: "20260301", end: "20260320", days: 18 },
  ])
  assert.deepEqual([...marks.dates].sort(), ["20260112", "20260127", "20260301", "20260320"])
  const bare = m.calendarMarks([notice("big_gap_in_service", { serviceId: "GAP14" })])
  assert.deepEqual(fieldsOf(bare), ["dates"])
  assert.deepEqual(bare.gaps, [])
  const odd = m.calendarMarks([
    notice("big_gap_in_service", { serviceId: "G", gapStartDate: "soon", gapEndDate: "later" }),
  ])
  assert.deepEqual(fieldsOf(odd), ["dates"], "dates that do not parse are not guessed")
})

test("service_has_no_active_day_of_the_week marks the weekdays", () => {
  const marks = m.calendarMarks([
    notice("service_has_no_active_day_of_the_week", { serviceId: "NOACT", csvRowNumber: 3 }),
  ])
  assert.deepEqual(fieldsOf(marks), ["weekdays"])
})

test("a row of calendar.txt: the field it names", () => {
  const field = (code, fieldName, extra = {}) =>
    fieldsOf(
      m.calendarMarks([
        notice(code, { filename: "calendar.txt", csvRowNumber: 3, fieldName, ...extra }),
      ]),
    )
  assert.deepEqual(field("invalid_date", "end_date", { fieldValue: "2026-12-31" }), ["end_date"])
  assert.deepEqual(field("invalid_date", "start_date", { fieldValue: "x" }), ["start_date"])
  assert.deepEqual(field("unexpected_enum_value", "monday", { fieldValue: 2 }), ["monday"])
  assert.deepEqual(field("invalid_integer", "sunday", { fieldValue: "x" }), ["sunday"])
  assert.deepEqual(field("missing_required_field", "end_date"), ["end_date"])
  assert.deepEqual(field("non_ascii_or_non_printable_char", "service_id"), ["service_id"])
  assert.deepEqual(field("leading_or_trailing_whitespaces", "service_id"), ["service_id"])
  assert.equal(
    m.calendarMarks([
      notice("unknown_column", { filename: "calendar.txt", fieldName: "holiday_name", index: 11 }),
    ]),
    null,
    "a column the strip does not show",
  )
})

test("start_and_end_range_out_of_order on calendar.txt marks both ends", () => {
  const marks = m.calendarMarks([
    notice("start_and_end_range_out_of_order", {
      filename: "calendar.txt",
      csvRowNumber: 3,
      entityId: "SV2",
      startFieldName: "start_date",
      startValue: "20270101",
      endFieldName: "end_date",
      endValue: "20260101",
    }),
  ])
  assert.deepEqual(fieldsOf(marks), ["end_date", "start_date"])
})

test("duplicate_key: the service id of calendar.txt; the date of calendar_dates.txt", () => {
  const cal = m.calendarMarks([
    notice("duplicate_key", {
      filename: "calendar.txt",
      fieldName1: "service_id",
      fieldValue1: "SV",
      oldCsvRowNumber: 2,
      newCsvRowNumber: 3,
    }),
  ])
  assert.deepEqual(fieldsOf(cal), ["service_id"])
  const dates = m.calendarMarks([
    notice("duplicate_key", {
      filename: "calendar_dates.txt",
      fieldName1: "service_id,date",
      fieldValue1: "SV,20260105",
      oldCsvRowNumber: 2,
      newCsvRowNumber: 4,
    }),
  ])
  assert.deepEqual(fieldsOf(dates), ["exceptions"])
  assert.deepEqual([...dates.dates], ["20260105"])
})

test("a row of calendar_dates.txt: the date it names, or the exception type", () => {
  const date = m.calendarMarks([
    notice(
      "invalid_date",
      {
        filename: "calendar_dates.txt",
        csvRowNumber: 2,
        fieldName: "date",
        fieldValue: "20260229",
      },
      { rowKey: { service_id: "SV", date: "20260229" } },
    ),
  ])
  assert.deepEqual(fieldsOf(date), ["exceptions"])
  assert.deepEqual([...date.dates], ["20260229"])
  // The import reads the validator's typed date (2026-12-01); a recheck the CSV text (20261201).
  const typed = m.calendarMarks([
    notice(
      "missing_required_field",
      { filename: "calendar_dates.txt", csvRowNumber: 2, fieldName: "exception_type" },
      { rowKey: { service_id: "SV", date: "2026-12-01" } },
    ),
  ])
  assert.deepEqual(fieldsOf(typed), ["exceptions"])
  assert.deepEqual([...typed.dates], ["20261201"])
  const type = m.calendarMarks([
    notice("unexpected_enum_value", {
      filename: "calendar_dates.txt",
      csvRowNumber: 3,
      fieldName: "exception_type",
      fieldValue: 3,
    }),
  ])
  assert.deepEqual(fieldsOf(type), ["exceptions"])
  assert.equal(type.dates.size, 0)
  const id = m.calendarMarks([
    notice("non_ascii_or_non_printable_char", {
      filename: "calendar_dates.txt",
      csvRowNumber: 563,
      fieldName: "service_id",
      fieldValue: "C41987ASZPÁ-0031",
    }),
  ])
  assert.deepEqual(fieldsOf(id), ["service_id"])
})

test("a foreign key from calendar_dates.txt marks the service id", () => {
  const marks = m.calendarMarks([
    notice("foreign_key_violation", {
      childFilename: "calendar_dates.txt",
      childFieldName: "service_id",
      csvRowNumber: 4,
      fieldValue: "NOPE",
      parentFilename: "calendar.txt",
      parentFieldName: "service_id",
    }),
  ])
  assert.deepEqual(fieldsOf(marks), ["service_id"])
})

test("notices about other files, other codes, or no field mark nothing", () => {
  assert.equal(
    m.calendarMarks([
      notice("invalid_integer", { filename: "trips.txt", fieldName: "direction_id" }),
    ]),
    null,
  )
  assert.equal(m.calendarMarks([notice("stops_too_close", { stopId1: "A", stopId2: "B" })]), null)
  assert.equal(m.calendarMarks([notice("invalid_row_length", { filename: "calendar.txt" })]), null)
  assert.equal(m.calendarMarks([]), null)
})

// ---- group E: the route's field ---------------------------------------------------------------

const routeFields = (code, fields = {}, extra = {}) => {
  const marks = m.routeMarks([notice(code, fields, extra)])
  return marks ? fieldsOf(marks) : null
}

test("route notices that name their own fields", () => {
  assert.deepEqual(routeFields("route_color_contrast", { routeId: "R1", routeColor: "#FFFFFF" }), [
    "route_color",
    "route_text_color",
  ])
  assert.deepEqual(routeFields("route_short_name_too_long", { routeId: "R3" }), [
    "route_short_name",
  ])
  assert.deepEqual(routeFields("route_long_name_contains_short_name", { routeId: "R3" }), [
    "route_long_name",
    "route_short_name",
  ])
  assert.deepEqual(routeFields("route_both_short_and_long_name_missing", { routeId: "R2" }), [
    "route_long_name",
    "route_short_name",
  ])
  assert.deepEqual(routeFields("inconsistent_route_type_for_block_id", { blockId: "B1" }), [
    "route_type",
  ])
})

test("same_name_and_description_for_route marks the name field it names and the description", () => {
  assert.deepEqual(
    routeFields("same_name_and_description_for_route", {
      routeId: "R4",
      specifiedField: "route_long_name",
      routeDesc: "X",
    }),
    ["route_desc", "route_long_name"],
  )
  assert.deepEqual(
    routeFields("same_name_and_description_for_route", {
      routeId: "R4",
      specifiedField: "route_short_name",
    }),
    ["route_desc", "route_short_name"],
  )
  assert.deepEqual(
    routeFields("same_name_and_description_for_route", { routeId: "R4" }),
    ["route_desc"],
    "no named field: only the description is certain",
  )
})

test("duplicate_route_name marks the names it carries", () => {
  assert.deepEqual(
    routeFields("duplicate_route_name", { routeShortName: "D", routeLongName: "Dup" }),
    ["route_long_name", "route_short_name"],
  )
  assert.deepEqual(
    routeFields("duplicate_route_name", { routeShortName: "D", routeLongName: "" }),
    ["route_short_name"],
  )
  assert.deepEqual(routeFields("duplicate_route_name", { routeLongName: "Dup" }), [
    "route_long_name",
  ])
})

test("a row of routes.txt: the field it names", () => {
  const row = (code, fieldName, extra = {}) =>
    routeFields(code, { filename: "routes.txt", csvRowNumber: 3, fieldName, ...extra })
  assert.deepEqual(row("invalid_color", "route_color", { fieldValue: "FF00" }), ["route_color"])
  assert.deepEqual(row("invalid_color", "route_text_color"), ["route_text_color"])
  assert.deepEqual(row("invalid_url", "route_url"), ["route_url"])
  assert.deepEqual(row("mixed_case_recommended_field", "route_long_name"), ["route_long_name"])
  assert.deepEqual(row("unexpected_enum_value", "route_type", { fieldValue: 99 }), ["route_type"])
  assert.deepEqual(row("number_out_of_range", "route_sort_order"), ["route_sort_order"])
  assert.deepEqual(row("missing_required_field", "route_id"), ["route_id"])
  assert.deepEqual(row("missing_recommended_field", "route_desc"), ["route_desc"])
  assert.deepEqual(row("new_line_in_value", "route_long_name"), ["route_long_name"])
})

test("duplicate_key and foreign keys of routes.txt", () => {
  assert.deepEqual(
    routeFields("duplicate_key", {
      filename: "routes.txt",
      fieldName1: "route_id",
      fieldValue1: "R1",
      oldCsvRowNumber: 2,
      newCsvRowNumber: 3,
    }),
    ["route_id"],
  )
  assert.deepEqual(
    routeFields("foreign_key_violation", {
      childFilename: "routes.txt",
      childFieldName: "agency_id",
      csvRowNumber: 3,
      fieldValue: "ZZ",
      parentFilename: "agency.txt",
      parentFieldName: "agency_id",
    }),
    ["agency_id"],
  )
})

test("a row of another file, or no field, marks nothing on a route", () => {
  assert.equal(
    routeFields("mixed_case_recommended_field", { filename: "stops.txt", fieldName: "stop_name" }),
    null,
  )
  assert.equal(routeFields("same_stop_and_route_url", { stopId: "S", routeId: "R" }), null)
  assert.equal(routeFields("invalid_row_length", { filename: "routes.txt" }), null)
  assert.equal(m.routeMarks([]), null)
  assert.equal(
    m.routeMarks([notice("route_short_name_too_long", {}, { severity: "INFO" })]).severity,
    "INFO",
  )
})

// ---- the strip reads a service's row ----------------------------------------------------------

const row = (over = {}) => ({
  service_id: "SV",
  monday: 1,
  tuesday: 1,
  wednesday: 1,
  thursday: 1,
  friday: 1,
  saturday: 0,
  sunday: 0,
  start_date: "20260104",
  end_date: "20260630",
  added_dates: 0,
  removed_dates: 0,
  first_exception_date: null,
  last_exception_date: null,
  added_exception_dates: null,
  removed_exception_dates: null,
  ...over,
})

test("dates read as 4 Jan 2026, with the GTFS value and an ISO date", () => {
  assert.equal(c.formatGtfsDate("20260104"), "4 Jan 2026")
  assert.equal(c.formatGtfsDate("2026-01-04"), "4 Jan 2026")
  assert.equal(c.formatGtfsDate("20261231"), "31 Dec 2026")
  assert.equal(c.formatGtfsDate("20260229"), null, "no such day")
  assert.equal(c.formatGtfsDate("soon"), null)
  assert.equal(c.formatGtfsDate(null), null)
  assert.equal(c.gtfsDigits("2026-01-04"), "20260104")
  assert.equal(c.gtfsDigits(new Date(Date.UTC(2026, 0, 4))), "20260104")
  assert.equal(c.isoDate("20260104"), "2026-01-04")
})

test("a service with a calendar: start, end, weekdays", () => {
  const cal = c.serviceCalendar(row())
  assert.equal(cal.datesOnly, false)
  assert.equal(cal.start, "20260104")
  assert.equal(cal.end, "20260630")
  assert.deepEqual(
    cal.weekdays.map((day) => `${day.label}${day.on ? "+" : "-"}`),
    ["Mon+", "Tue+", "Wed+", "Thu+", "Fri+", "Sat-", "Sun-"],
  )
  assert.deepEqual(cal.weekdays.map((day) => day.key).slice(0, 2), ["monday", "tuesday"])
  assert.equal(cal.runsOnNoDay, false)
  assert.equal(c.serviceCalendar(row({ monday: 2 })).weekdays[0].on, false, "only 1 means it runs")
  assert.equal(c.serviceCalendar(row({ monday: 2 })).weekdays[0].raw, 2)
})

test("exceptions: sorted, the dates that parse and the ones that do not", () => {
  const cal = c.serviceCalendar(
    row({
      added_dates: 2,
      removed_dates: 3,
      added_exception_dates: "20260301,20260101",
      removed_exception_dates: "2026-12-25,20260704,soon",
    }),
  )
  assert.deepEqual(cal.added, ["20260101", "20260301"])
  // A date that is no GTFS date is kept as the feed has it (review round 7, R7-1: serviceless.test.mjs).
  assert.deepEqual(cal.removed, ["2026-12-25", "20260704", "soon"])
})

test("more than six exceptions are collapsed to a count", () => {
  const dates = (n) =>
    Array.from({ length: n }, (_, i) => `202601${String(i + 1).padStart(2, "0")}`)
  const six = c.serviceCalendar(row({ removed_exception_dates: dates(6).join(",") }))
  assert.equal(c.collapsed(six), false, "six are shown")
  const added = c.serviceCalendar(
    row({ added_exception_dates: dates(2).join(","), removed_exception_dates: dates(4).join(",") }),
  )
  assert.equal(c.collapsed(added), false, "two added and four removed are six in all")
  const seven = c.serviceCalendar(
    row({ added_exception_dates: dates(2).join(","), removed_exception_dates: dates(5).join(",") }),
  )
  assert.equal(c.collapsed(seven), true, "seven in all")
  const many = c.serviceCalendar(
    row({
      added_exception_dates: dates(3).join(","),
      removed_exception_dates: dates(12).join(","),
    }),
  )
  assert.equal(c.collapsed(many), true)
  assert.equal(c.exceptionCountText(many), "3 added, 12 removed")
  assert.equal(
    c.exceptionCountText(c.serviceCalendar(row({ removed_exception_dates: "20260101" }))),
    "1 removed",
  )
  assert.equal(c.exceptionCountText(c.serviceCalendar(row())), "No exception dates")
})

test("a service defined only by calendar_dates shows its first and last date and says so", () => {
  const cal = c.serviceCalendar(
    row({
      monday: 0,
      tuesday: 0,
      wednesday: 0,
      thursday: 0,
      friday: 0,
      start_date: null,
      end_date: null,
      added_dates: 2,
      first_exception_date: "20260105",
      last_exception_date: "20260630",
      added_exception_dates: "20260630,20260105",
    }),
  )
  assert.equal(cal.datesOnly, true)
  assert.equal(cal.start, "20260105", "the first date")
  assert.equal(cal.end, "20260630", "the last date")
  assert.equal(cal.runsOnNoDay, false, "dates-only services run on their dates, not on weekdays")
})

test("the weekdays say when a service with a calendar runs on none", () => {
  const none = c.serviceCalendar(
    row({ monday: 0, tuesday: 0, wednesday: 0, thursday: 0, friday: 0, saturday: 0, sunday: 0 }),
  )
  assert.equal(none.runsOnNoDay, true)
  assert.equal(none.datesOnly, false)
})

// ---- route Info's rows -------------------------------------------------------------------------

const route = {
  route_id: "R1",
  route_name: "Line One",
  route_type_name: "Bus",
  stop_count: 4,
  station_count: 0,
  trip_count: 12,
  route_short_name: "1",
  route_long_name: "Line One",
  route_desc: null,
  route_color: "FF00",
  route_text_color: "000000",
}

test("route Info shows what it showed, and the same rows with nothing at fault", () => {
  const rows = r.routeInfoRows(route, new Set())
  assert.deepEqual(rows.columns, [
    "route_id",
    "route_name",
    "route_type_name",
    "stop_count",
    "station_count",
    "trip_count",
  ])
  assert.deepEqual(rows.names, ["Route ID", "Route Name", "Type", "Stops", "Stations", "Trips"])
  assert.deepEqual(rows.marked, [])
})

test("a field Info shows is marked where it is; one it does not show is added, read-only", () => {
  const id = r.routeInfoRows(route, new Set(["route_id"]))
  assert.deepEqual(id.marked, ["route_id"])
  assert.equal(id.columns.length, 6)
  const type = r.routeInfoRows(route, new Set(["route_type"]))
  assert.deepEqual(type.marked, ["route_type_name"], "the Type row shows route_type")
  const color = r.routeInfoRows(route, new Set(["route_color", "route_text_color"]))
  assert.deepEqual(color.marked, ["route_color", "route_text_color"])
  assert.deepEqual(color.columns.slice(0, 4), [
    "route_id",
    "route_name",
    "route_color",
    "route_text_color",
  ])
  assert.deepEqual(color.names.slice(2, 4), ["Color", "Text Color"])
  assert.equal(color.columns.length, 8)
  const names = r.routeInfoRows(route, new Set(["route_long_name", "route_short_name"]))
  assert.deepEqual(names.names.slice(2, 4), ["Short Name", "Long Name"])
  const empty = r.routeInfoRows(route, new Set(["route_desc"]))
  assert.deepEqual(empty.marked, ["route_desc"], "an empty field is shown too (as -)")
  assert.equal(empty.names[2], "Description")
})

test("a field the route has no column for is not guessed", () => {
  const rows = r.routeInfoRows(route, new Set(["route_url", "route_sort_order"]))
  assert.deepEqual(rows.marked, [])
  assert.equal(rows.columns.length, 6)
})

// ---- the value a route notice carries, for a field the route object does not have ---------------

const valuesOf = (code, fields = {}, extra = {}) =>
  m.routeMarks([notice(code, fields, extra)]).values

test("a row of routes.txt carries the value it names", () => {
  const row = (code, fieldName, extra = {}) =>
    valuesOf(code, { filename: "routes.txt", csvRowNumber: 5, fieldName, ...extra })
  assert.deepEqual(row("unexpected_enum_value", "continuous_pickup", { fieldValue: 7 }), {
    continuous_pickup: "7",
  })
  assert.deepEqual(row("invalid_url", "route_url", { fieldValue: "not a url" }), {
    route_url: "not a url",
  })
  assert.deepEqual(row("leading_or_trailing_whitespaces", "network_id", { fieldValue: " N1 " }), {
    network_id: " N1 ",
  })
  assert.deepEqual(row("number_out_of_range", "route_sort_order", { fieldValue: -3 }), {
    route_sort_order: "-3",
  })
  assert.deepEqual(row("unexpected_enum_value", "route_type", { fieldValue: 99 }), {
    route_type: "99",
  })
  assert.deepEqual(row("missing_required_field", "route_id"), {}, "a missing value is no value")
  assert.deepEqual(
    row("invalid_color", "route_color", { fieldValue: "" }),
    {},
    "an empty one neither",
  )
  assert.deepEqual(
    valuesOf("duplicate_key", {
      filename: "routes.txt",
      fieldName1: "route_id",
      fieldValue1: "R1",
      oldCsvRowNumber: 2,
      newCsvRowNumber: 3,
    }),
    { route_id: "R1" },
  )
  assert.deepEqual(
    valuesOf("foreign_key_violation", {
      childFilename: "routes.txt",
      childFieldName: "agency_id",
      csvRowNumber: 3,
      fieldValue: "ZZ",
      parentFilename: "agency.txt",
      parentFieldName: "agency_id",
    }),
    { agency_id: "ZZ" },
  )
})

test("the route codes carry the values they name", () => {
  assert.deepEqual(
    valuesOf("route_color_contrast", {
      routeId: "R3",
      routeColor: "#FFFFFF",
      routeTextColor: "#FFFFFF",
    }),
    { route_color: "FFFFFF", route_text_color: "FFFFFF" },
    "the validator's #RRGGBB is shown as GTFS writes it",
  )
  assert.deepEqual(
    valuesOf("route_short_name_too_long", { routeId: "R2", routeShortName: "ABCDEFGHIJKLM" }),
    {
      route_short_name: "ABCDEFGHIJKLM",
    },
  )
  assert.deepEqual(
    valuesOf("route_long_name_contains_short_name", {
      routeId: "R3",
      routeLongName: "3 Line",
      routeShortName: "3",
    }),
    { route_long_name: "3 Line", route_short_name: "3" },
  )
  assert.deepEqual(
    valuesOf("same_name_and_description_for_route", {
      routeId: "R4",
      specifiedField: "route_long_name",
      routeDesc: "Same",
    }),
    { route_long_name: "Same", route_desc: "Same" },
  )
  assert.deepEqual(
    valuesOf("duplicate_route_name", { routeShortName: "D", routeLongName: "Dup" }),
    {
      route_short_name: "D",
      route_long_name: "Dup",
    },
  )
  assert.deepEqual(valuesOf("route_both_short_and_long_name_missing", { routeId: "R2" }), {})
  assert.deepEqual(valuesOf("inconsistent_route_type_for_block_id", { blockId: "B1" }), {})
})

test("the first value of a column wins over later notices of the code", () => {
  const marks = m.routeMarks([
    notice("unexpected_enum_value", {
      filename: "routes.txt",
      fieldName: "continuous_pickup",
      fieldValue: 7,
    }),
    notice("unexpected_enum_value", {
      filename: "routes.txt",
      fieldName: "continuous_pickup",
      fieldValue: 9,
    }),
  ])
  assert.deepEqual(marks.values, { continuous_pickup: "7" })
})

test("a field the route object lacks is added with the value the notice carries, from the feed", () => {
  const rows = r.routeInfoRows(route, new Set(["continuous_pickup"]), { continuous_pickup: "7" })
  assert.deepEqual(rows.marked, ["continuous_pickup"])
  assert.deepEqual(rows.fromFeed, ["continuous_pickup"])
  assert.ok(rows.columns.includes("continuous_pickup"))
  assert.equal(rows.names[rows.columns.indexOf("continuous_pickup")], "Continuous Pickup")
  assert.equal(rows.data.continuous_pickup, "7")
  assert.equal(route.continuous_pickup, undefined, "the route object is not changed")
  assert.equal(rows.data.route_id, "R1", "the rest of the route is as it was")
})

test("a column the route has but empty takes the notice's value; one with a value keeps its own", () => {
  const empty = r.routeInfoRows(route, new Set(["route_desc"]), { route_desc: "A bad desc" })
  assert.deepEqual(empty.fromFeed, ["route_desc"])
  assert.equal(empty.data.route_desc, "A bad desc")
  const kept = r.routeInfoRows(route, new Set(["route_text_color"]), { route_text_color: "111111" })
  assert.deepEqual(kept.fromFeed, [])
  assert.equal(kept.data.route_text_color, "000000")
  const blank = r.routeInfoRows({ ...route, route_desc: "" }, new Set(["route_desc"]), {
    route_desc: "x",
  })
  assert.deepEqual(blank.fromFeed, ["route_desc"], "an empty string is empty")
})

test("no column and no value: nothing is added and nothing marked", () => {
  const none = r.routeInfoRows(route, new Set(["continuous_pickup", "network_id"]), {})
  assert.deepEqual(none.marked, [])
  assert.deepEqual(none.fromFeed, [])
  assert.equal(none.columns.length, 6)
  const some = r.routeInfoRows(route, new Set(["continuous_pickup", "network_id"]), {
    network_id: "N",
  })
  assert.deepEqual(some.marked, ["network_id"], "only the one that has a value")
})

test("any routes.txt column a row names is added when the notice carries its value", () => {
  const rows = r.routeInfoRows(route, new Set(["cemv_support"]), { cemv_support: "9" })
  assert.deepEqual(rows.marked, ["cemv_support"])
  assert.equal(rows.names[rows.columns.indexOf("cemv_support")], "Cemv Support")
  assert.equal(rows.data.cemv_support, "9")
})

test("route_type and route_id are the rows Info shows; a notice's value is a note on them", () => {
  const type = r.routeInfoRows(route, new Set(["route_type"]), { route_type: "99" })
  assert.deepEqual(type.marked, ["route_type_name"])
  assert.deepEqual(type.notes, { route_type_name: "routes.txt route_type: 99" })
  const id = r.routeInfoRows(route, new Set(["route_id"]), { route_id: "R1" })
  assert.deepEqual(id.notes, {}, "the same value as the row shows: no note")
  const other = r.routeInfoRows(route, new Set(["route_id"]), { route_id: "r1 " })
  assert.deepEqual(other.notes, { route_id: "routes.txt route_id: r1 " })
})

// The route object route Info gets (SELECT * FROM RoutesTable, read in scenario 74b's probe): these
// routes.txt columns, and none of continuous_pickup, continuous_drop_off, network_id or any other.
const dbRoute = {
  row_id: "x",
  route_id: "R4",
  agency_id: "A",
  route_short_name: "4",
  route_long_name: "Fourth Avenue",
  route_name: "4",
  route_desc: "A desc",
  route_type: 3,
  route_type_name: "Bus",
  route_url: "https://example.org",
  route_color: "0055AA",
  route_text_color: "FFFFFF",
  route_color_hex: "#0055AA",
  route_text_color_hex: "#FFFFFF",
  route_sort_order: 1,
  stop_count: 2,
  station_count: 2,
  shape_count: 0,
  trip_count: 1,
  shape_points_json: null,
  status: "x",
}

test("on the database's route: the columns it has show its own value, the others the feed's", () => {
  const own = [
    "agency_id",
    "route_short_name",
    "route_long_name",
    "route_desc",
    "route_url",
    "route_color",
    "route_text_color",
    "route_sort_order",
  ]
  const rows = r.routeInfoRows(
    dbRoute,
    new Set(own),
    Object.fromEntries(own.map((c) => [c, "feed"])),
  )
  assert.deepEqual(rows.fromFeed, [], "all eight are on the route object")
  assert.deepEqual([...rows.marked].sort(), [...own].sort())
  const lacking = ["continuous_pickup", "continuous_drop_off", "network_id"]
  const feed = r.routeInfoRows(dbRoute, new Set(lacking), {
    continuous_pickup: "7",
    continuous_drop_off: "8",
    network_id: " N ",
  })
  assert.deepEqual(feed.fromFeed, lacking)
  assert.deepEqual(feed.columns.slice(2, 5), lacking)
  assert.deepEqual(feed.names.slice(2, 5), [
    "Continuous Pickup",
    "Continuous Drop-off",
    "Network ID",
  ])
})

// ---- big_gap_in_service: the removed exception dates inside the gap -------------------------------

test("the removed dates inside a gap are the ones to mark (both ends included)", () => {
  const gaps = [{ start: "20260227", end: "20260323", days: 23 }]
  const removed = ["20260130", "20260227", "20260302", "20260320", "20260323", "20260324", "soon"]
  assert.deepEqual(m.datesInGaps(gaps, removed), ["20260227", "20260302", "20260320", "20260323"])
  assert.deepEqual(m.datesInGaps(gaps, []), [])
  assert.deepEqual(m.datesInGaps([], removed), [])
  const two = [
    { start: "20260105", end: "20260108", days: 4 },
    { start: "20260530", end: "20260606", days: 8 },
  ]
  assert.deepEqual(
    m.datesInGaps(two, ["20260106", "20260530", "20260606", "20260607"]),
    ["20260106", "20260530", "20260606"],
    "each gap on its own, once, in order",
  )
  assert.deepEqual(
    m.datesInGaps([{ start: "20260320", end: "20260302", days: null }], ["20260310"]),
    ["20260310"],
    "a gap given back to front is still between its two dates",
  )
})
