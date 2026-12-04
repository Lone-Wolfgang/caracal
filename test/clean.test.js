/* Unit tests for src/clean.js.   Run: node --test test/

   Workbooks for edge cases are built in memory with SheetJS; the committed
   fixture test/fixtures/synthetic.xlsx (invented data, made by
   make_fixture.py) covers the end-to-end run. No real people anywhere. */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");
const XLSX = require("../src/vendor/xlsx.mini.min.js");
const Clean = require("../src/clean.js");

const ROOT = path.resolve(__dirname, "..");
const PARK = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "tmnp_terrestrial.geojson"), "utf8"));
const FIXTURE = path.join(__dirname, "fixtures", "synthetic.xlsx");

/* ---------- helpers ---------- */
const COLS = Clean.EXPECTED_COLUMNS;
// a valid row as the export has it (note Latitude holds the longitude)
function baseRow(over) {
  return Object.assign({
    "Location": "Test Place", "Date": 45000, "Time": 0.25, "Latitude": 18.45, "Longitude": -34.05,
    "Activity": "Walking", "Alone": true, "Number of People": 1, "Dog": false,
    "Number of Caracals": 1, "Radio Collar": false, "Ear Tags": false, "Tag Colour": "",
    "Caracal ID": "", "Caracal Response": "Ran off", "Comments": "",
    "Contact Name": "Pat Example", "Contact Email": "pat@example.org"
  }, over || {});
}
/* rows: array of objects keyed by column (undefined/null = empty cell), or
   null for a wholly blank row. Date cells get a date format, Time cells h:mm. */
function workbook(rows, { columns = COLS } = {}) {
  const aoa = [columns].concat(rows.map(r => r ? columns.map(c => r[c] == null ? null : r[c]) : columns.map(() => null)));
  const ws = XLSX.utils.aoa_to_sheet(aoa);
  const range = XLSX.utils.decode_range(ws["!ref"]);
  columns.forEach((c, ci) => {
    const fmt = c === "Date" ? "dd\\-mmm\\-yy" : c === "Time" ? "h:mm" : null;
    if (!fmt) return;
    for (let r = 1; r <= range.e.r; r++) {
      const cell = ws[XLSX.utils.encode_cell({ r, c: ci })];
      if (cell && cell.t === "n") cell.z = fmt;
    }
  });
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, "Sheet1");
  return XLSX.write(wb, { type: "buffer", bookType: "xlsx" });
}
const run = (rows, opts) => Clean.processWorkbook(XLSX, workbook(rows, opts), PARK, opts);
const sha8 = s => require("crypto").createHash("sha256").update(s).digest("hex").slice(0, 8);

/* ---------- Excel times ---------- */
test("Excel time fractions format without floating-point drift", () => {
  const t = v => Clean.timeOf(Clean.fromExcelSerial(v, false, false));
  assert.deepEqual(t(1245 / 1440), { time: "20:45", hour: 20 });       // 20:45 as Excel stores it
  assert.deepEqual(t(0.8645833333), { time: "20:45", hour: 20 });      // truncated serial, 20:44:59.99999
  assert.deepEqual(t(0.86458333333333337), { time: "20:45", hour: 20 });
  for (let m = 0; m < 1440; m++) {                                     // every minute of the day
    const want = String(Math.floor(m / 60)).padStart(2, "0") + ":" + String(m % 60).padStart(2, "0");
    assert.equal(t(m / 1440).time, want, `minute ${m}`);
  }
  assert.deepEqual(t(0), { time: "00:00", hour: 0 });
  // like openpyxl: rounded to the millisecond, then the minute is truncated
  assert.equal(t((20 * 3600 + 44 * 60 + 59.6) / 86400).time, "20:44");
});

test("a full date-time in the Time column gives its time of day", () => {
  assert.deepEqual(Clean.timeOf(Clean.fromExcelSerial(43466 + 17.5 / 24, false, false)), { time: "17:30", hour: 17 });
});

test("text or plain numbers in the Time column have no time", () => {
  assert.deepEqual(Clean.timeOf("14:30"), { time: null, hour: null });
  assert.deepEqual(Clean.timeOf(0.5), { time: null, hour: null });
  assert.deepEqual(Clean.timeOf(null), { time: null, hour: null });
});

/* ---------- Excel dates ---------- */
test("Excel dates are calendar dates, never shifted by a time zone", () => {
  const d = v => Clean.dateISO(Clean.fromExcelSerial(v, false, false));
  assert.equal(d(45000), "2023-03-15");
  assert.equal(d(45000.99999), "2023-03-15");           // late evening stays on the day
  assert.equal(d(1), "1900-01-01");
  assert.equal(d(61), "1900-03-01");                     // after Excel's phantom 29 Feb 1900
  assert.equal(Clean.dateISO(Clean.fromExcelSerial(0, true, false)), null); // a bare time is no date
  assert.equal(Clean.dateISO(Clean.fromExcelSerial(1, true, false)), "1904-01-02");
  // same answers whatever the computer's time zone is
  for (const tz of ["Pacific/Kiritimati", "America/Los_Angeles", "Africa/Johannesburg", "UTC"]) {
    const out = execFileSync(process.execPath, ["-e",
      `const C=require(${JSON.stringify(path.join(ROOT, "src", "clean.js"))});` +
      `const f=v=>C.dateISO(C.fromExcelSerial(v,false,false));` +
      `process.stdout.write([f(45000),f(45000.999),f(42736),C.dow("2025-06-01")].join(","))`],
      { env: { ...process.env, TZ: tz } }).toString();
    assert.equal(out, "2023-03-15,2023-03-15,2017-01-01,6", tz);
  }
});

test("text dates in ISO form are read; anything else is a missing date", () => {
  assert.equal(Clean.dateISO("2024-02-29"), "2024-02-29");
  assert.equal(Clean.dateISO("2023-02-29"), null);
  assert.equal(Clean.dateISO("last Tuesday"), null);
});

test("dow is 0 = Monday .. 6 = Sunday, not JS getDay()", () => {
  assert.equal(Clean.dow("2025-06-02"), 0);   // a Monday
  assert.equal(Clean.dow("2025-06-01"), 6);   // a Sunday
  assert.equal(Clean.dow("2024-02-29"), 3);   // a Thursday
});

/* ---------- rounding ---------- */
test("coordinates round like Python's round(x, 6), ties to even", () => {
  assert.equal(Clean.pyRound(-34.0078125, 6), -34.007812);   // exact tie, 2 is even: down
  assert.equal(Clean.pyRound(34.0234375, 6), 34.023438);     // exact tie, 7 is odd: up
  assert.equal(Clean.pyRound(18.4123455, 6), 18.412346);     // binary value is just above the half
  // values where naive Math.round(x * 1e6) / 1e6 disagrees with Python (checked
  // against Python on 200,000 seven-decimal coordinates during development)
  assert.equal(Clean.pyRound(-34.2375915, 6), -34.237592);
  assert.equal(Clean.pyRound(-34.6281875, 6), -34.628188);
  assert.equal(Clean.pyRound(-33.9024025, 6), -33.902403);
  assert.equal(Clean.pyRound(-33.96250049, 6), -33.9625);
  assert.equal(Clean.pyRound(18.4, 6), 18.4);
});

/* ---------- coordinates ---------- */
test("resolveCoords tries the four readings in order", () => {
  assert.deepEqual(Clean.resolveCoords(18.45, -34.05), [-34.05, 18.45]);     // swapped headers
  assert.deepEqual(Clean.resolveCoords(-34.05, 18.45), [-34.05, 18.45]);     // as labelled
  assert.deepEqual(Clean.resolveCoords(-18.45, 34.05), [-34.05, 18.45]);     // swapped, signs flipped
  assert.deepEqual(Clean.resolveCoords(34.05, -18.45), [-34.05, 18.45]);     // labelled, signs flipped
  assert.deepEqual(Clean.resolveCoords(50, 50), [null, null]);
  assert.deepEqual(Clean.resolveCoords(null, 18), [null, null]);
});

/* ---------- booleans ---------- */
test("empty boolean cells become true, matching Python's bool(NaN)", async () => {
  // Kept for parity with the old output; flagged as an open question in the README.
  assert.equal(Clean.pyBool(null), true);
  assert.equal(Clean.pyBool(false), false);
  assert.equal(Clean.pyBool("No"), true);      // bool("No") is True in Python too
  assert.equal(Clean.pyBool(0), false);
  const out = await run([baseRow({ "Alone": null, "Dog": null, "Radio Collar": null, "Ear Tags": null })]);
  const r = out.records[0];
  assert.deepEqual([r.alone, r.dog, r.collar, r.tags], [true, true, true, true]);
});

/* ---------- as_int ---------- */
test("asInt behaves like Python int() on the cell", () => {
  assert.equal(Clean.asInt(2.0), 2);
  assert.equal(Clean.asInt(2.9), 2);
  assert.equal(Clean.asInt(-2.9), -2);
  assert.equal(Clean.asInt("3"), 3);
  assert.equal(Clean.asInt(" 3 "), 3);
  assert.equal(Clean.asInt("2-3"), null);
  assert.equal(Clean.asInt("3.0"), null);
  assert.equal(Clean.asInt("about 4"), null);
  assert.equal(Clean.asInt(true), 1);
  assert.equal(Clean.asInt(null), null);
});

/* ---------- text ---------- */
test("activities are normalised through ACTIVITY_MAP", () => {
  assert.equal(Clean.normalizeActivity("  Bird   Watching "), "Birdwatching");
  assert.equal(Clean.normalizeActivity("CYLING"), "Cycling");
  assert.equal(Clean.normalizeActivity(" Paragliding "), "Paragliding");    // unknown: trimmed original
  assert.equal(Clean.normalizeActivity("   "), null);
  assert.equal(Clean.normalizeActivity(null), null);
});

test("tag colours: substring match, first-seen order, deduplicated", () => {
  assert.deepEqual(Clean.parseTagColors("Blue left, GREEN right; maybe cyan"), ["turquoise", "blue", "green"]);
  assert.deepEqual(Clean.parseTagColors("teal and turquoise"), ["turquoise"]);
  assert.deepEqual(Clean.parseTagColors("violet"), ["purple"]);
  assert.deepEqual(Clean.parseTagColors(null), []);
});

test("name redactor: full names only, longest first, any case", () => {
  const re = Clean.buildNameRedactor(["Anne van Wyk", "Anne van", "Bo", "Jo Li", null, "Sam  Placeholder"]);
  const red = s => Clean.cleanText(s, true, re);
  assert.equal(red("Told by ANNE VAN WYK"), "Told by [name withheld]");   // longer name wins
  assert.equal(red("Bo saw it"), "Bo saw it");                             // one word: not matched
  assert.equal(red("Jo Li saw it"), "Jo Li saw it");                       // under 6 characters
  assert.equal(red("sam placeholder said"), "[name withheld] said");      // whitespace collapsed first
  assert.equal(Clean.buildNameRedactor(["Bo", null]), null);
});

test("cleanText collapses spaces and blank lines and redacts emails", () => {
  assert.equal(Clean.cleanText("  a \t b\n\n\n\nc  "), "a b\n\nc");
  assert.equal(Clean.cleanText("   "), null);
  assert.equal(Clean.cleanText("mail x.y+z@example.org now", true), "mail [email withheld] now");
  assert.equal(Clean.cleanText("mail x @ example.co.za", true), "mail [email withheld]");
  assert.equal(Clean.cleanText("mail x@example.org", false), "mail x@example.org");
});

/* ---------- reading the workbook ---------- */
test("ids are the pandas row index, not the Excel row number", async () => {
  const out = await run([baseRow({ "Location": "A" }), null, baseRow({ "Location": "C" })]);
  assert.deepEqual(out.records.map(r => [r.id, r.location]), [[0, "A"], [2, "C"]]);
  assert.deepEqual(out.blankRows, [1]);      // skipped, but it still used up id 1
  assert.equal(out.source_rows, 2);
});

test("empty-string cells and pandas NA strings are empty", async () => {
  const out = await run([baseRow({ "Comments": "N/A", "Caracal Response": "", "Activity": "None", "Tag Colour": "null" })]);
  const r = out.records[0];
  assert.deepEqual([r.comments, r.response, r.activity, r.tag_colour], [null, null, null, null]);
  assert.equal(out.quality.activity_values_before, 0);
});

test("trailing blank rows are not records", async () => {
  const out = await run([baseRow(), null, null]);
  assert.equal(out.records.length, 1);
  assert.deepEqual(out.blankRows, []);
});

test("missing columns are listed by name; extra columns are ignored", async () => {
  const cols = COLS.filter(c => c !== "Dog" && c !== "Contact Email").concat(["Extra"]);
  await assert.rejects(run([baseRow()], { columns: cols }), err => {
    assert.equal(err.code, "MISSING_COLUMNS");
    assert.deepEqual(err.details.missing, ["Dog", "Contact Email"]);
    assert.ok(err.details.found.includes("Extra"));
    return true;
  });
  const ok = await run([baseRow()], { columns: COLS.concat(["Extra"]) });
  assert.equal(ok.records.length, 1);
});

test("a non-spreadsheet file is a readable error", async () => {
  await assert.rejects(Clean.processWorkbook(XLSX, Buffer.from("%PDF-1.4 not a sheet"), PARK),
    err => err.code === "NOT_XLSX" || err.code === "MISSING_COLUMNS");
});

/* ---------- PII guards ---------- */
test("an email in a comment is redacted, and the run succeeds", async () => {
  const out = await run([baseRow({ "Comments": "Ask pat@example.org for photos" })]);
  assert.equal(out.records[0].comments, "Ask [email withheld] for photos");
  assert.equal(out.records[0].reporter, sha8("pat@example.org"));
});

test("a roster name in a comment is redacted, and the run succeeds", async () => {
  const out = await run([baseRow({ "Caracal Response": "pat example says it hissed" })]);
  assert.equal(out.records[0].response, "[name withheld] says it hissed");
});

test("an email where redaction doesn't reach blocks the output", async () => {
  await assert.rejects(run([baseRow({ "Location": "Gate, ask guard@example.org" })]), err => {
    assert.equal(err.code, "PII_EMAIL");
    assert.deepEqual(err.details.where, [{ id: 0, field: "location" }]);
    return true;
  });
});

test("a roster name that isn't redacted blocks the output", async () => {
  // one-word contact names are deliberately not redacted, so the guard must catch them
  await assert.rejects(run([baseRow({ "Contact Name": "Zanzibar", "Comments": "Zanzibar saw it" })]), err => {
    assert.equal(err.code, "PII_CONTACT");
    assert.deepEqual(err.details.where, [{ id: 0, field: "comments", value: "Zanzibar" }]);
    return true;
  });
});

test("a roster email that appears unredacted blocks the output", async () => {
  // the contact email of one row typed (oddly spaced, so EMAIL_RE can't see it) into another's Location
  await assert.rejects(run([baseRow({ "Contact Email": "weird@@example.org", "Location": "weird@@example.org" })]),
    err => err.code === "PII_CONTACT" || err.code === "PII_EMAIL");
});

test("reporter hash: sha256 of trimmed, lowercased email, first 8 hex", async () => {
  const out = await run([baseRow({ "Contact Email": "  Pat@Example.ORG " }), baseRow({ "Contact Email": "   " })]);
  assert.equal(out.records[0].reporter, sha8("pat@example.org"));
  assert.equal(out.records[1].reporter, null);
});

test("without Web Crypto the error says what to do", async () => {
  const desc = Object.getOwnPropertyDescriptor(globalThis, "crypto");
  Object.defineProperty(globalThis, "crypto", { value: undefined, configurable: true });
  try {
    await assert.rejects(run([baseRow()]), err => err.code === "NO_CRYPTO" && /https/.test(err.message));
  } finally {
    Object.defineProperty(globalThis, "crypto", desc);
  }
});

/* ---------- location fixes ---------- */
test("location fixes match on date, time and the typed location", async () => {
  const fix = [{ date: "2023-03-15", time: null, location: "1", fix: "Somewhere Real" }];
  const one = await run([baseRow({ "Location": "1", "Time": null }), baseRow({ "Location": "1" })], { locationFixes: fix });
  assert.deepEqual(one.records.map(r => r.location), ["Somewhere Real", "1"]);
  assert.equal(one.quality.location_fixes[0].status, "applied");
  assert.deepEqual(one.quality.location_fixes[0].rows, [0]);

  const none = await run([baseRow({ "Location": "2", "Time": null })], { locationFixes: fix });
  assert.equal(none.quality.location_fixes[0].status, "no_match");
  assert.equal(none.records[0].location, "2");

  const two = await run([baseRow({ "Location": "1", "Time": null }), baseRow({ "Location": " 1 ", "Time": null })],
                        { locationFixes: fix });
  assert.equal(two.quality.location_fixes[0].status, "multiple");
  assert.deepEqual(two.records.map(r => r.location), ["1", "1"]);   // ambiguous: applied to none
});

/* ---------- quality report ---------- */
test("collisions: grouped per axis, rows by id, groups by first id", async () => {
  const out = await run([
    baseRow({ "Location": "A", "Latitude": 18.40, "Longitude": -34.10 }),
    baseRow({ "Location": "B", "Latitude": 18.50, "Longitude": -34.20 }),
    baseRow({ "Location": "C", "Latitude": 18.60, "Longitude": -34.10 }),    // shares A's lat
    baseRow({ "Location": "D", "Latitude": 18.40, "Longitude": -34.30 }),    // shares A's lon
    baseRow({ "Location": "E", "Latitude": 18.40, "Longitude": -34.10 }),    // same point as A: not a collision with A alone
  ]);
  const g = out.quality.coordinate_collisions.map(c => [c.axis, c.value, c.rows.map(r => r.id)]);
  assert.deepEqual(g, [["lat", -34.1, [0, 2, 4]], ["lon", 18.4, [0, 3, 4]]]);
});

test("unrecognised activity values are listed", async () => {
  const out = await run([baseRow({ "Activity": "Walkng" }), baseRow({ "Activity": "walkng " }), baseRow({ "Activity": "walking" })]);
  assert.deepEqual(out.quality.unmapped_activities, [{ value: "Walkng", count: 1, rows: [0] }, { value: "walkng", count: 1, rows: [1] }]);
  assert.equal(out.quality.activity_values_before, 3);
  assert.equal(out.quality.activity_values_after, 3);
});

test("reports before the project start are dropped and listed", async () => {
  const out = await run([baseRow({ "Date": 40000 }), baseRow()]);
  assert.deepEqual(out.records.map(r => r.id), [1]);
  assert.deepEqual(out.quality.dropped_before_project_start.map(r => r.id), [0]);
});

/* ---------- park boundary ---------- */
test("point in polygon: holes are outside, every boundary counts as inside", () => {
  const sq = (x0, y0, x1, y1) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];
  const park = Clean.prepareGeometry({ type: "MultiPolygon", coordinates: [
    [sq(0, 0, 10, 10), sq(4, 4, 6, 6)],    // square with a square hole
    [sq(20, 0, 21, 1)]
  ] });
  assert.equal(Clean.parkCovers(park, 1, 1), true);
  assert.equal(Clean.parkCovers(park, 5, 5), false);    // in the hole
  assert.equal(Clean.parkCovers(park, 4, 5), true);     // on the hole's edge
  assert.equal(Clean.parkCovers(park, 0, 5), true);     // on the outer edge
  assert.equal(Clean.parkCovers(park, 10, 10), true);   // on a corner
  assert.equal(Clean.parkCovers(park, 20.5, 0.5), true);
  assert.equal(Clean.parkCovers(park, 15, 5), false);
});

/* ---------- the committed fixture, end to end ---------- */
test("synthetic fixture: every awkward case comes out right", async () => {
  const out = await Clean.processWorkbook(XLSX, fs.readFileSync(FIXTURE), PARK);
  const R = Object.fromEntries(out.records.map(r => [r.id, r]));
  assert.equal(out.source_rows, 21);
  assert.deepEqual([R[0].lat, R[0].lon, R[0].in_park], [-33.9625, 18.4039, true]);      // swapped
  assert.deepEqual([R[1].lat, R[1].lon, R[1].time], [-34.012346, 18.412346, "20:45"]); // as labelled
  assert.deepEqual([R[2].lat, R[2].lon], [-34.05002, 18.43001]);                       // signs flipped
  assert.equal(R[1].activity, "Cycling");
  assert.equal(R[4].activity, "Birdwatching");
  assert.equal(R[3].comments, "Reported by [email withheld], or try j . [email withheld]");
  assert.equal(R[4].response, "[name withheld] said it hissed");
  assert.equal(R[4].comments, "[name withheld] saw it first");
  assert.equal(R[5].location, "Clovelly Golf Course");                                 // fingerprint fix
  assert.equal(R[7].location, "1");                                                    // same text, other date
  assert.deepEqual([R[6].alone, R[6].dog, R[6].people, R[6].caracals], [true, true, 3, null]);
  assert.equal(R[8], undefined);                                                       // 2012: dropped
  assert.deepEqual(R[10].tag_colors, ["turquoise", "blue", "green"]);
  assert.deepEqual([R[10].activity, R[10].comments, R[10].response], [null, null, null]); // NA strings
  assert.equal(R[13].in_park, false);                                                  // inside a hole
  assert.equal(R[16].time, "20:45");                                                   // drifted serial
  assert.equal(R[17].lat, -34.007812);                                                 // half-way, to even
  assert.equal(R[18].comments, "Line one\n\nLine two with tabs");
  assert.equal(R[20].dow, 6);
  assert.deepEqual(out.quality.unresolved_coords, [{ row: 12, location: "Somewhere Else" }]);
  assert.deepEqual(out.quality.unmapped_activities.map(u => u.value), ["Walkng"]);
  const blob = Clean.serialize(out);
  assert.doesNotMatch(blob, /example\.org|Pat Example|Sam Placeholder/i);
  assert.deepEqual(JSON.parse(blob), JSON.parse(JSON.stringify(out)));                  // serialize round-trips
});
