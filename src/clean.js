/* Cleaning rules for the Rooikat Watch sightings export.

   A port of the original build/clean_sightings.py (pandas + geopandas) to plain
   JavaScript, so the spreadsheet can be cleaned in the browser on the staff
   member's own computer and never uploaded anywhere. It runs unchanged in the
   page (update.html, as the global `Clean`) and under Node for the tests.

   The output must match what the Python cleaner produced for the same file,
   field for field, so several helpers below exist only to reproduce Python /
   pandas / openpyxl behaviour exactly (rounding, str(), whitespace, which cells
   count as empty). Each says why.

   Three things the raw file needs fixing for:
     * Latitude/Longitude column headers are swapped (all rows but two)
     * Activity has many spellings of fewer things (case, typos, synonyms)
     * Contact name/email must never leave this code

   Each record is also tagged with whether it falls inside the official Table
   Mountain National Park boundary (SANParks 2017, inlined as GeoJSON). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Clean = factory();
})(typeof self !== "undefined" ? self : this, function () {
"use strict";

/* ======================================================================
   Errors the page shows to staff. Never a stack trace: `code` says which
   check failed and `details` carries what the page needs to explain it.
   ====================================================================== */
function CleanError(code, message, details) {
  var e = new Error(message);
  e.name = "CleanError";
  e.code = code;
  e.details = details || null;
  Object.setPrototypeOf(e, CleanError.prototype);
  return e;
}
CleanError.prototype = Object.create(Error.prototype);
CleanError.prototype.constructor = CleanError;

var EXPECTED_COLUMNS = [
  "Location", "Date", "Time", "Latitude", "Longitude", "Activity", "Alone",
  "Number of People", "Dog", "Number of Caracals", "Radio Collar", "Ear Tags",
  "Tag Colour", "Caracal ID", "Caracal Response", "Comments", "Contact Name",
  "Contact Email"
];

/* ======================================================================
   Constants carried over from clean_sightings.py
   ====================================================================== */

// South Africa's envelope, generous enough for every legitimate sighting.
var SA_LAT = [-35.0, -22.0];
var SA_LON = [16.0, 34.0];

// The peninsula / greater Cape Town view, where 93% of the data lives.
var PEN_LAT = [-34.5, -33.7];
var PEN_LON = [18.2, 18.8];

// The Urban Caracal Project began collecting sightings in 2015. A few rows are
// dated earlier (old sightings reported later, or mistyped years); they are left
// out of the output and listed in the quality report so they can be checked.
var PROJECT_START_YEAR = 2015;

// Row-level corrections for typos in the source spreadsheet. Each fix names the
// row by its own contents (Date, Time and the Location as typed), never by row
// number, so it still finds the right sighting if an export reorders rows.
// A fix applies only if exactly one row matches; otherwise it is skipped and
// reported in quality.location_fixes so staff can see it.
//   date: "YYYY-MM-DD" or null, time: "HH:MM" or null (empty cell)
var LOCATION_FIXES = [
  // Sept 2026 export, row 5: Location was overwritten with "1", but the comment
  // still places it "above the Clovelly Golf Course", which the earlier export had.
  { date: "2015-01-25", time: null, location: "1", fix: "Clovelly Golf Course" }
];

var ACTIVITY_MAP = {
  "walking": "Walking",
  "driving": "Driving",
  "running": "Running",
  "cycling": "Cycling",
  "cyling": "Cycling",
  "cylcling": "Cycling",
  "at home": "At home",
  "at work": "At work",
  "hiking": "Hiking",
  "fishing": "Fishing",
  "parked": "Parked",
  "at restaurant": "At a restaurant",
  "riding cable car": "Cable car",
  "horseback riding": "Horseback riding",
  "riding": "Horseback riding",
  "bird watching": "Birdwatching",
  "birdwatching": "Birdwatching",
  "camera trap": "Camera trap",
  "on camera": "Camera trap",
  "camera footage": "Camera trap"
};

// Tag Colour is free text ("Blue on the left ear, green on the right"), so pull
// out whatever colours are named rather than treating the field as an enum.
var COLOR_WORDS = [
  ["turquoise", "turquoise"], ["cyan", "turquoise"], ["teal", "turquoise"],
  ["blue", "blue"], ["green", "green"], ["red", "red"], ["yellow", "yellow"],
  ["orange", "orange"], ["purple", "purple"], ["violet", "purple"],
  ["white", "white"], ["silver", "silver"], ["pink", "pink"]
];

/* ======================================================================
   Python compatibility helpers
   ====================================================================== */

// Python's str.isspace() / \s set. JS \s and trim() differ (no \x1c-\x1f or
// \x85, but they include ﻿), which would change strip() and split().
var WS = "\\t\\n\\x0b\\x0c\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
var WS_RUN = new RegExp("[" + WS + "]+", "g");
var WS_EDGE = new RegExp("^[" + WS + "]+|[" + WS + "]+$", "g");
function pyStrip(s) { return s.replace(WS_EDGE, ""); }
function pySplit(s) { s = pyStrip(s); return s ? s.split(WS_RUN) : []; }

// Python's \w for str patterns is Unicode-aware: letters, digits, underscore.
var W = "\\p{L}\\p{N}_";

/* Python round(x, 6): correctly rounded on the double's exact decimal value,
   ties to even. Number.prototype.toFixed also works on the exact value but
   breaks ties away from zero, so detect an exact tie and fix it up. Exact
   ties are rare (the value must be a dyadic rational such as 18.0078125) but
   possible, and parity has to hold for every row. */
function pyRound(x, nd) {
  if (!isFinite(x) || x === 0 || Math.abs(x) >= 1e21) return x;
  var ax = Math.abs(x);
  var s = ax.toFixed(nd);                      // exact, but ties go up
  var exact = ax.toFixed(100);                 // the double's exact decimal expansion
  var cut = exact.indexOf(".") + 1 + nd;
  if (/^50*$/.test(exact.slice(cut)) && Number(exact.charAt(cut - 1)) % 2 === 0) {
    s = exact.slice(0, cut);                   // exact tie, even digit: keep it
  }
  var r = Number(s);
  return x < 0 ? -r : r;
}

// Python round() to an integer: ties to even.
function pyRoundInt(x) {
  var f = Math.floor(x), d = x - f;
  if (d > 0.5) return f + 1;
  if (d < 0.5) return f;
  return f % 2 === 0 ? f : f + 1;
}

/* Python repr() of a float, which differs from JS toString for small and
   large exponents (5e-05 vs 0.00005, 1e+16 vs 10000000000000000). */
function pyFloatRepr(x) {
  if (Number.isNaN(x)) return "nan";
  if (x === Infinity) return "inf";
  if (x === -Infinity) return "-inf";
  var ax = Math.abs(x);
  if (ax !== 0 && (ax < 1e-4 || ax >= 1e16)) {
    var m = x.toExponential().split("e");      // shortest digits, JS style
    var exp = Number(m[1]);
    var mant = m[0];
    return mant + "e" + (exp < 0 ? "-" : "+") + (Math.abs(exp) < 10 ? "0" : "") + Math.abs(exp);
  }
  var s = String(x);
  return Number.isInteger(x) ? s + ".0" : s;
}

/* ---------- cell values, as pandas hands them to the Python code ----------
   null            NaN / None / NaT (empty cell, or one of pandas' NA strings)
   string, number, boolean
   {py:"datetime", ms}   ms = naive datetime as UTC milliseconds since 1970
   {py:"time", ms}       ms = milliseconds since midnight
   {py:"timedelta", ms}  from [h]:mm style formats
   pandas turns integral floats into ints, which only matters for str(). */
function isDT(v, kind) { return v !== null && typeof v === "object" && v.py === kind; }

function pad(n, w) { n = String(n); while (n.length < (w || 2)) n = "0" + n; return n; }
function isoDate(ms) {
  var d = new Date(ms);
  return pad(d.getUTCFullYear(), 4) + "-" + pad(d.getUTCMonth() + 1) + "-" + pad(d.getUTCDate());
}

// Python str() of a cell value
function pyStr(v) {
  if (v === null || v === undefined) return "nan";
  if (typeof v === "string") return v;
  if (typeof v === "boolean") return v ? "True" : "False";
  if (typeof v === "number") return Number.isInteger(v) && Math.abs(v) < 1e21 ? String(v) : pyFloatRepr(v);
  var hms = function (msOfDay) {
    var h = Math.floor(msOfDay / 3600000), m = Math.floor(msOfDay / 60000) % 60,
        s = Math.floor(msOfDay / 1000) % 60, ms = msOfDay % 1000;
    return pad(h) + ":" + pad(m) + ":" + pad(s) + (ms ? "." + pad(ms * 1000, 6) : "");
  };
  if (isDT(v, "datetime")) {
    var day = Math.floor(v.ms / 86400000) * 86400000;
    return isoDate(v.ms) + " " + hms(v.ms - day);
  }
  if (isDT(v, "time")) return hms(v.ms);
  if (isDT(v, "timedelta")) return String(v.ms / 86400000);   // never used for output
  return String(v);
}

// Python bool() of a cell value. NOTE bool(NaN) is True, so an EMPTY cell in
// Alone / Dog / Radio Collar / Ear Tags became true in the Python output.
// Kept for parity; see README "Open questions".
function pyBool(v) {
  if (v === null || v === undefined) return true;        // bool(float('nan'))
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return v !== 0;
  if (typeof v === "string") return v.length > 0;
  return true;                                             // datetime/time objects
}

/* ======================================================================
   Reading the workbook (SheetJS) into pandas-equivalent rows
   ====================================================================== */

// pandas read_excel's default na_values: cells holding exactly one of these
// strings become NaN. Empty-string cells are common in the export.
var NA_STRINGS = ["", "#N/A", "#N/A N/A", "#NA", "-1.#IND", "-1.#QNAN", "-NaN",
  "-nan", "1.#IND", "1.#QNAN", "<NA>", "N/A", "NA", "NULL", "NaN", "None",
  "n/a", "nan", "null"];
var NA_SET = {};
NA_STRINGS.forEach(function (s) { NA_SET[s] = true; });

/* An Excel serial date as openpyxl converts it: round the time of day to the
   millisecond (which is also what stops 20:45 coming out as 20:44:59.999),
   apply the 1900 leap-year bug offset, and treat values below 1 as a bare
   time. No time zone is ever involved: everything is UTC arithmetic on a
   naive calendar date. */
var WINDOWS_EPOCH = Date.UTC(1899, 11, 30);
var MAC_EPOCH = Date.UTC(1904, 0, 1);
function fromExcelSerial(value, date1904, timedelta) {
  if (timedelta) return { py: "timedelta", ms: value * 86400000 };
  var day = Math.floor(value), fraction = value - day;
  var diffMs = pyRoundInt(fraction * 86400 * 1000);
  if (value >= 0 && value < 1 && diffMs < 86400000) return { py: "time", ms: diffMs };
  if (value > 0 && value < 60 && !date1904) day += 1;
  return { py: "datetime", ms: (date1904 ? MAC_EPOCH : WINDOWS_EPOCH) + day * 86400000 + diffMs };
}

// openpyxl's is_timedelta_format: an elapsed-time token like [h] or [mm]
function isTimedeltaFormat(fmt) { return /\[(h+|m+|s+)\]/i.test(fmt || ""); }

function cellValue(XLSX, cell, date1904) {
  if (!cell || cell.t === "z") return null;
  var v;
  switch (cell.t) {
    case "s": case "str": v = cell.v == null ? null : String(cell.v); break;
    case "b": return !!cell.v;
    case "e": v = cell.w || null; break;                // e.g. "#N/A", "#DIV/0!"
    case "d": return { py: "datetime", ms: cell.v.getTime() };
    case "n":
      if (cell.z && cell.z !== "General" && XLSX.SSF.is_date(cell.z)) {
        return fromExcelSerial(cell.v, date1904, isTimedeltaFormat(cell.z));
      }
      return typeof cell.v === "number" && Number.isNaN(cell.v) ? null : cell.v;
    default: v = cell.v == null ? null : String(cell.v);
  }
  if (v === null || NA_SET[v]) return null;
  return v;
}

/* Read the first sheet of an .xlsx into objects keyed by column name, the way
   pd.read_excel does: the first row is the header and each data row's id is
   its pandas index (0 = the row under the header).

   Wholly blank rows are skipped. pandas kept blank rows in the middle (they
   still use up an index, so ids here skip them too) but the old Python
   cleaner then crashed on them, so there is no earlier output to match.
   Returns {rows, blankRows, header, sheet}; each row carries its id as _id.
   Throws CleanError("NOT_XLSX") or ("MISSING_COLUMNS"). */
function readWorkbook(XLSX, data) {
  var wb;
  try {
    wb = XLSX.read(data, { type: data instanceof ArrayBuffer ? "array" : "buffer",
                           cellNF: true, cellDates: false, dense: false });
  } catch (err) {
    throw CleanError("NOT_XLSX", "This file could not be read as an Excel workbook (.xlsx).",
                     { reason: String(err && err.message || err) });
  }
  if (!wb.SheetNames || !wb.SheetNames.length) {
    throw CleanError("NOT_XLSX", "This workbook has no sheets.");
  }
  var ws = wb.Sheets[wb.SheetNames[0]];
  var date1904 = !!(wb.Workbook && wb.Workbook.WBProps && wb.Workbook.WBProps.date1904);
  if (!ws || !ws["!ref"]) throw CleanError("MISSING_COLUMNS", "The first sheet is empty.",
                                           { missing: EXPECTED_COLUMNS.slice(), found: [] });
  var range = XLSX.utils.decode_range(ws["!ref"]);
  var header = [], colOf = {};
  for (var c = range.s.c; c <= range.e.c; c++) {
    var hc = ws[XLSX.utils.encode_cell({ r: range.s.r, c: c })];
    var name = hc && hc.v != null ? pyStrip(String(hc.v)) : "";
    header.push(name);
    if (name && !(name in colOf)) colOf[name] = c;   // first wins, like pandas
  }
  var missing = EXPECTED_COLUMNS.filter(function (n) { return !(n in colOf); });
  if (missing.length) {
    throw CleanError("MISSING_COLUMNS", "Some expected columns are missing from the spreadsheet.",
                     { missing: missing, found: header.filter(Boolean) });
  }
  var rows = [], blankRows = [];
  for (var r = range.s.r + 1; r <= range.e.r; r++) {
    var row = { _id: r - range.s.r - 1 }, blank = true;
    for (var i = 0; i < EXPECTED_COLUMNS.length; i++) {
      var col = EXPECTED_COLUMNS[i];
      var v = cellValue(XLSX, ws[XLSX.utils.encode_cell({ r: r, c: colOf[col] })], date1904);
      row[col] = v;
    }
    // blank means empty across *every* column, not just the expected ones
    for (var cc = range.s.c; cc <= range.e.c; cc++) {
      if (cellValue(XLSX, ws[XLSX.utils.encode_cell({ r: r, c: cc })], date1904) !== null) { blank = false; break; }
    }
    if (blank) blankRows.push(row._id); else rows.push(row);
  }
  // trailing blank rows are not part of the sheet at all
  var last = rows.length ? rows[rows.length - 1]._id : -1;
  blankRows = blankRows.filter(function (id) { return id < last; });
  return { rows: rows, blankRows: blankRows, header: header.filter(Boolean), sheet: wb.SheetNames[0] };
}

/* ======================================================================
   The cleaning rules
   ====================================================================== */

function num(v) {
  // Coordinates are numbers in every export so far. Python would crash on a
  // text cell; here a plain number typed as text is read, anything else is
  // unresolved (and listed), so it shows up in the report instead.
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string" && /^\s*[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?\s*$/i.test(v)) return Number(v);
  return null;
}

/* Return [lat, lon] for a row, or [null, null].

   `a` is the "Latitude" cell and `b` the "Longitude" cell, but the headers are
   swapped for all rows but two, and one row additionally has both signs
   flipped. Rather than special-casing row numbers, try the four plausible
   readings in order of likelihood and take the first that lands in South
   Africa. Verified during planning to resolve all rows that have
   coordinates, with zero ambiguity. */
function resolveCoords(a, b) {
  a = num(a); b = num(b);
  if (a === null || b === null) return [null, null];
  var candidates = [
    [b, a],                              // the normal case: headers are swapped
    [a, b],                              // two rows: entered as labelled
    [-Math.abs(b), Math.abs(a)],         // swapped, signs dropped
    [-Math.abs(a), Math.abs(b)]          // as-labelled, signs dropped
  ];
  for (var i = 0; i < candidates.length; i++) {
    var lat = candidates[i][0], lon = candidates[i][1];
    if (SA_LAT[0] <= lat && lat <= SA_LAT[1] && SA_LON[0] <= lon && lon <= SA_LON[1]) {
      return [pyRound(lat, 6), pyRound(lon, 6)];
    }
  }
  return [null, null];
}

// Collapse whitespace, trim, lowercase, look up; unknown values pass through
// trimmed (and are listed in quality.unmapped_activities so a new typo is seen).
function activityKey(v) { return pyStrip(pyStr(v).replace(WS_RUN, " ")).toLowerCase(); }
function normalizeActivity(v) {
  if (v === null || v === undefined) return null;
  var key = activityKey(v);
  if (!key) return null;
  return Object.prototype.hasOwnProperty.call(ACTIVITY_MAP, key) ? ACTIVITY_MAP[key] : pyStrip(pyStr(v));
}

function parseTagColors(v) {
  if (v === null || v === undefined) return [];
  var text = pyStr(v).toLowerCase();
  var found = [];
  COLOR_WORDS.forEach(function (wc) {
    if (text.indexOf(wc[0]) !== -1 && found.indexOf(wc[1]) === -1) found.push(wc[1]);
  });
  return found;
}

var EMAIL_RE_SRC = "[" + W + ".+-]+[" + WS + "]*@[" + WS + "]*[" + W + "-]+(?:\\.[" + W + "-]+)+";
var EMAIL_RE = new RegExp(EMAIL_RE_SRC, "gu");
// The publishing workflow's own check (.github/workflows/pages.yml). Anything
// it would flag must be caught here first, or the deploy fails.
var WORKFLOW_EMAIL_RE = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]*[a-z]{2,}/g;

function reEscape(s) { return s.replace(/[\\^$.*+?()[\]{}|\/]/g, "\\$&"); }
// len(re.escape(s)) in Python 3.7+
function pyEscapedLength(s) { return s.length + (s.match(/[()[\]{}?*+\-|^$\\.&~# \t\n\r\x0b\x0c]/g) || []).length; }

/* Match reporter names that turn up inside other people's free text.

   Commenters sometimes name the person who originally reported a sighting, and
   comments can carry an org email. Stripping the contact columns is not enough
   if the same details survive in the narrative, so redact them there too. Only
   full names (two or more tokens, 6+ characters) are matched, so ordinary words
   in the roster can't blank out unrelated text. Longest first, so "Anne van
   Wyk" wins over "Anne van". */
function buildNameRedactor(names) {
  var patterns = [];
  names.forEach(function (raw) {
    if (raw === null || raw === undefined) return;
    var name = pyStrip(pyStr(raw).replace(WS_RUN, " "));
    if (pySplit(name).length >= 2 && name.length >= 6) patterns.push(name);
  });
  if (!patterns.length) return null;
  // Python sorted by the length of re.escape(name), which also escapes spaces
  // and a few other characters; sort on that same length (stable, like
  // Python's sort) so overlapping names are tried in the same order.
  patterns = patterns.map(function (p, i) { return { p: p, i: i, n: pyEscapedLength(p) }; })
    .sort(function (x, y) { return (y.n - x.n) || (x.i - y.i); })
    .map(function (x) { return x.p; });
  return new RegExp(patterns.map(reEscape).join("|"), "giu");
}

function cleanText(v, redact, nameRe) {
  if (v === null || v === undefined) return null;
  var s = pyStrip(pyStr(v).replace(/[ \t]+/g, " "));
  s = s.replace(/\n{3,}/g, "\n\n");
  if (redact) {
    s = s.replace(EMAIL_RE, "[email withheld]");
    if (nameRe) s = s.replace(nameRe, "[name withheld]");
  }
  return s || null;
}

// Python int() on a cell: floats truncate, text must be a whole number.
function asInt(v) {
  if (v === null || v === undefined) return null;
  if (typeof v === "boolean") return v ? 1 : 0;
  if (typeof v === "number") return Number.isFinite(v) ? Math.trunc(v) : null;
  if (typeof v === "string") {
    var s = pyStrip(v);
    if (!/^[-+]?\d+(_\d+)*$/.test(s)) return null;
    var n = Number(s.replace(/_/g, ""));
    return Number.isSafeInteger(n) ? n : null;
  }
  return null;
}

// pd.Timestamp(date).strftime("%Y-%m-%d"), for the cell types that can occur
function dateISO(v) {
  if (v === null || v === undefined) return null;
  if (isDT(v, "datetime")) return isoDate(v.ms);
  if (typeof v === "string") {
    var m = pyStrip(v).match(/^(\d{4})[-\/](\d{1,2})[-\/](\d{1,2})(?:[ T].*)?$/);
    if (!m) return null;
    var ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
    var back = new Date(ms);
    if (back.getUTCMonth() !== +m[2] - 1 || back.getUTCDate() !== +m[3]) return null;
    return isoDate(ms);
  }
  if (typeof v === "number" && Number.isFinite(v)) {
    return isoDate(Math.floor(v / 1e6));       // pd.Timestamp(number) is nanoseconds
  }
  return null;
}

// t.hour / t.strftime("%H:%M") for time-like cells; anything else has no time
function timeOf(v) {
  var ms;
  if (isDT(v, "time")) ms = v.ms;
  else if (isDT(v, "datetime")) ms = ((v.ms % 86400000) + 86400000) % 86400000;
  else return { time: null, hour: null };
  var h = Math.floor(ms / 3600000), m = Math.floor(ms / 60000) % 60;
  return { time: pad(h) + ":" + pad(m), hour: h };
}

// 0 = Monday .. 6 = Sunday (Python's weekday(), NOT JS getDay())
function dow(iso) {
  var p = iso.split("-");
  var js = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).getUTCDay();   // 0 = Sunday
  return (js + 6) % 7;
}

/* ---------- park boundary: point in (Multi)Polygon with holes ----------
   Matches shapely's covers(): a point on the boundary counts as inside. */
function onSegment(px, py, ax, ay, bx, by) {
  var cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
  if (cross !== 0) return false;
  return Math.min(ax, bx) <= px && px <= Math.max(ax, bx) &&
         Math.min(ay, by) <= py && py <= Math.max(ay, by);
}
// 1 inside, 0 outside, -1 on the boundary
function ringSide(px, py, ring) {
  var inside = false;
  for (var i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    var xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
    if (onSegment(px, py, xj, yj, xi, yi)) return -1;
    if ((yi > py) !== (yj > py) && px < (xj - xi) * (py - yi) / (yj - yi) + xi) inside = !inside;
  }
  return inside ? 1 : 0;
}
function prepareGeometry(geojson) {
  var g = geojson.type === "Feature" ? geojson.geometry : geojson;
  var polys = g.type === "Polygon" ? [g.coordinates] : g.type === "MultiPolygon" ? g.coordinates : null;
  if (!polys) throw new Error("park boundary must be a Polygon or MultiPolygon");
  return polys.map(function (rings) {
    var bb = [Infinity, Infinity, -Infinity, -Infinity];
    rings[0].forEach(function (p) {
      if (p[0] < bb[0]) bb[0] = p[0]; if (p[1] < bb[1]) bb[1] = p[1];
      if (p[0] > bb[2]) bb[2] = p[0]; if (p[1] > bb[3]) bb[3] = p[1];
    });
    return { bbox: bb, rings: rings };
  });
}
function parkCovers(park, lon, lat) {
  for (var k = 0; k < park.length; k++) {
    var P = park[k], bb = P.bbox;
    if (lon < bb[0] || lon > bb[2] || lat < bb[1] || lat > bb[3]) continue;
    var outer = ringSide(lon, lat, P.rings[0]);
    if (outer === 0) continue;
    if (outer === -1) return true;
    var inHole = false;
    for (var h = 1; h < P.rings.length; h++) {
      var s = ringSide(lon, lat, P.rings[h]);
      if (s === 1) { inHole = true; break; }      // strictly inside a hole
      if (s === -1) return true;                  // on a hole's edge: covered
    }
    if (!inHole) return true;
  }
  return false;
}

/* ---------- hashing ---------- */
function hex(buf) {
  var b = new Uint8Array(buf), s = "";
  for (var i = 0; i < b.length; i++) s += (b[i] < 16 ? "0" : "") + b[i].toString(16);
  return s;
}
function defaultSha256() {
  var c = typeof globalThis !== "undefined" && globalThis.crypto;
  if (!c || !c.subtle || typeof TextEncoder === "undefined") return null;
  return function (text) {
    return c.subtle.digest("SHA-256", new TextEncoder().encode(text)).then(hex);
  };
}

/* ======================================================================
   clean(rows, parkGeoJSON, opts) -> Promise<{records, quality}>
   rows: from readWorkbook(). opts.sha256(text) -> Promise<hex>, optional.
   ====================================================================== */
function clean(rows, parkGeo, opts) {
  opts = opts || {};
  var sha256 = opts.sha256 || defaultSha256();
  if (!sha256) {
    return Promise.reject(CleanError("NO_CRYPTO",
      "This browser can't compute the anonymous reporter codes here. " +
      "Open the updater from its web address (https://…) rather than as a file, or use an up-to-date browser."));
  }
  var park = prepareGeometry(parkGeo);
  var nameRe = buildNameRedactor(rows.map(function (r) { return r["Contact Name"]; }));

  var rawActs = {};
  rows.forEach(function (r) {
    var v = r["Activity"];
    if (v !== null) rawActs[typeof v + ":" + pyStr(v)] = true;
  });

  // hash each distinct email once
  var emails = {};
  rows.forEach(function (r) {
    var e = r["Contact Email"];
    if (e !== null && pyStrip(pyStr(e))) emails[pyStrip(pyStr(e)).toLowerCase()] = null;
  });
  var keys = Object.keys(emails);
  return Promise.all(keys.map(function (k) { return sha256(k); })).then(function (digests) {
    keys.forEach(function (k, i) { emails[k] = digests[i].slice(0, 8); });
    return build(rows, park, nameRe, rawActs, emails, opts.locationFixes);
  });
}

function build(rows, park, nameRe, rawActs, emailHash, fixes) {
  // location fixes: match by fingerprint over all source rows
  var fixFor = {}, fixReport = [];
  (fixes || LOCATION_FIXES).forEach(function (f) {
    var matches = [];
    rows.forEach(function (row) {
      if (dateISO(row["Date"]) === f.date && timeOf(row["Time"]).time === f.time &&
          cleanText(row["Location"]) === f.location) matches.push(row._id);
    });
    var status = matches.length === 1 ? "applied" : matches.length === 0 ? "no_match" : "multiple";
    if (status === "applied") fixFor[matches[0]] = f.fix;
    fixReport.push({ date: f.date, time: f.time, location: f.location, fix: f.fix,
                     status: status, rows: matches });
  });

  var records = [], unresolved = [], rowById = {};
  rows.forEach(function (row) {
    var i = row._id;
    rowById[i] = row;
    var ll = resolveCoords(row["Latitude"], row["Longitude"]);
    var lat = ll[0], lon = ll[1];
    if (lat === null && row["Latitude"] !== null) {
      unresolved.push({ row: i, location: pyStr(row["Location"]) });
    }
    var date = dateISO(row["Date"]);
    var t = timeOf(row["Time"]);

    var email = row["Contact Email"], reporter = null;
    if (email !== null && pyStrip(pyStr(email))) reporter = emailHash[pyStrip(pyStr(email)).toLowerCase()];

    var tagColour = cleanText(row["Tag Colour"]);
    records.push({
      id: i,
      location: fixFor[i] || cleanText(row["Location"]),
      date: date,
      year: date === null ? null : Number(date.slice(0, 4)),
      month: date === null ? null : Number(date.slice(5, 7)),
      dow: date === null ? null : dow(date),         // 0 = Monday .. 6 = Sunday
      time: t.time,
      hour: t.hour,
      lat: lat,
      lon: lon,
      peninsula: lat !== null && PEN_LAT[0] <= lat && lat <= PEN_LAT[1] &&
                 PEN_LON[0] <= lon && lon <= PEN_LON[1],
      in_park: lat !== null && parkCovers(park, lon, lat),
      activity: normalizeActivity(row["Activity"]),
      alone: pyBool(row["Alone"]),
      people: asInt(row["Number of People"]),
      dog: pyBool(row["Dog"]),
      caracals: asInt(row["Number of Caracals"]),
      collar: pyBool(row["Radio Collar"]),
      tags: pyBool(row["Ear Tags"]),
      tag_colour: tagColour,
      tag_colors: parseTagColors(tagColour),
      caracal_id: cleanText(row["Caracal ID"]),
      response: cleanText(row["Caracal Response"], true, nameRe),
      comments: cleanText(row["Comments"], true, nameRe),
      reporter: reporter
    });
  });

  var early = function (r) { return r.year !== null && r.year < PROJECT_START_YEAR; };
  var beforeStart = records.filter(early);
  records = records.filter(function (r) { return !early(r); });

  // --- QA: coordinate collisions -------------------------------------------
  // Two unrelated sightings sharing a coordinate to 6 decimal places is
  // essentially impossible by chance, so these are copy-paste artifacts. We
  // cannot tell which row of a pair is wrong without geocoding, so flag only.
  var collisions = [];
  [["lat", "lon"], ["lon", "lat"]].forEach(function (ax) {
    var axis = ax[0], other = ax[1], buckets = new Map();
    records.forEach(function (r) {
      if (r[axis] === null) return;
      if (!buckets.has(r[axis])) buckets.set(r[axis], []);
      buckets.get(r[axis]).push(r);
    });
    buckets.forEach(function (rs, value) {
      var others = new Set(rs.map(function (r) { return r[other]; }));
      if (others.size > 1) {
        collisions.push({
          axis: axis, value: value,
          rows: rs.slice().sort(function (a, b) { return a.id - b.id; }).map(function (r) {
            return { id: r.id, location: r.location, date: r.date, lat: r.lat, lon: r.lon };
          })
        });
      }
    });
  });
  collisions.sort(function (a, b) { return a.rows[0].id - b.rows[0].id; });   // stable, like Python

  // activity values that didn't match ACTIVITY_MAP and went through as typed,
  // so a new typo shows up instead of silently becoming a new category
  var unmapped = new Map();
  records.forEach(function (r) {
    var raw = rowById[r.id]["Activity"];
    if (raw === null || !r.activity) return;
    if (Object.prototype.hasOwnProperty.call(ACTIVITY_MAP, activityKey(raw))) return;
    if (!unmapped.has(r.activity)) unmapped.set(r.activity, []);
    unmapped.get(r.activity).push(r.id);
  });

  var quality = {
    total_records: records.length,
    with_coords: records.filter(function (r) { return r.lat !== null; }).length,
    in_park: records.filter(function (r) { return r.in_park; }).length,
    missing_coords: records.filter(function (r) { return r.lat === null; })
      .map(function (r) { return { id: r.id, location: r.location, date: r.date }; }),
    unresolved_coords: unresolved,
    missing_date: records.filter(function (r) { return r.date === null; })
      .map(function (r) { return { id: r.id, location: r.location }; }),
    coordinate_collisions: collisions,
    dropped_before_project_start: beforeStart.map(function (r) {
      return { id: r.id, location: r.location, date: r.date };
    }),
    activity_values_before: Object.keys(rawActs).length,
    activity_values_after: new Set(records.map(function (r) { return r.activity; }).filter(Boolean)).size,
    unmapped_activities: Array.from(unmapped, function (e) {
      return { value: e[0], count: e[1].length, rows: e[1] };
    }).sort(function (a, b) { return b.count - a.count || (a.value < b.value ? -1 : 1); }),
    location_fixes: fixReport
  };
  return { records: records, quality: quality };
}

/* ======================================================================
   Guard: no PII may reach the output. Same check the Python ran at the end,
   applied to the whole file that will be published (records AND quality),
   plus the publishing workflow's own email pattern.
   ====================================================================== */
function findFields(records, quality, needle, isRegex) {
  var hits = [];
  var test = function (s) {
    if (typeof s !== "string") return false;
    if (isRegex) { needle.lastIndex = 0; return needle.test(s); }
    return s.indexOf(needle) !== -1;
  };
  records.forEach(function (r) {
    Object.keys(r).forEach(function (k) { if (test(r[k])) hits.push({ id: r.id, field: k }); });
  });
  if (!hits.length && test(JSON.stringify(quality))) hits.push({ id: null, field: "quality report" });
  return hits;
}

function checkPII(rows, out) {
  var blob = JSON.stringify(out);
  var bad = [];
  [EMAIL_RE, WORKFLOW_EMAIL_RE].forEach(function (re) {
    re.lastIndex = 0;
    var m = blob.match(re);
    if (m) m.forEach(function (s) { if (bad.indexOf(s) === -1) bad.push(s); });
  });
  if (bad.length) {
    throw CleanError("PII_EMAIL",
      "An email address would still appear in the output, so nothing was produced.",
      { found: bad.slice(0, 5), where: findFields(out.records, out.quality, new RegExp(EMAIL_RE_SRC + "|" + WORKFLOW_EMAIL_RE.source, "gu"), true) });
  }
  var roster = new Set();
  rows.forEach(function (r) {
    ["Contact Name", "Contact Email"].forEach(function (c) {
      // a blank-looking value would match everywhere; Python never met one
      if (r[c] !== null && pyStrip(pyStr(r[c]))) roster.add(pyStr(r[c]));
    });
  });
  var leaked = [];
  roster.forEach(function (v) { if (blob.indexOf(v) !== -1) leaked.push(v); });
  if (leaked.length) {
    var where = [];
    leaked.slice(0, 5).forEach(function (v) {
      findFields(out.records, out.quality, v, false).forEach(function (h) {
        where.push({ id: h.id, field: h.field, value: v });
      });
    });
    throw CleanError("PII_CONTACT",
      "A reporter's name or email from the contact columns would still appear in the output, so nothing was produced.",
      { found: leaked.slice(0, 5), where: where.slice(0, 20) });
  }
}

/* ======================================================================
   Whole pipeline: workbook bytes -> the sightings.json object
   ====================================================================== */
function processWorkbook(XLSX, data, parkGeo, opts) {
  var read;
  try { read = readWorkbook(XLSX, data); } catch (e) { return Promise.reject(e); }
  return clean(read.rows, parkGeo, opts).then(function (res) {
    var out = {
      generated: (opts && opts.now ? opts.now : new Date()).toISOString(),
      source_rows: read.rows.length,    // non-blank data rows in the sheet
      records: res.records,
      quality: res.quality
    };
    checkPII(read.rows, out);
    // not part of the output: shown on the page only
    Object.defineProperty(out, "blankRows", { value: read.blankRows, enumerable: false });
    return out;
  });
}

/* One record per line, so a refresh shows up as a readable diff on GitHub. */
function serialize(out) {
  return "{\"generated\":" + JSON.stringify(out.generated) +
    ",\"source_rows\":" + JSON.stringify(out.source_rows) +
    ",\"records\":[\n" + out.records.map(function (r) { return JSON.stringify(r); }).join(",\n") +
    "\n],\"quality\":" + JSON.stringify(out.quality, null, 1) + "}\n";
}

/* Counts the old script printed, for the summary on the page. */
function summary(out) {
  var R = out.records, q = out.quality;
  return {
    records: R.length,
    with_coords: q.with_coords,
    unresolved: q.unresolved_coords.length,
    missing_coords: q.missing_coords.length,
    missing_date: q.missing_date.length,
    dropped_pre_start: q.dropped_before_project_start.length,
    peninsula: R.filter(function (r) { return r.peninsula; }).length,
    elsewhere: R.filter(function (r) { return r.lat && !r.peninsula; }).length,
    in_park: q.in_park,
    outside_park: q.with_coords - q.in_park,
    activity_before: q.activity_values_before,
    activity_after: q.activity_values_after,
    collision_groups: q.coordinate_collisions.length
  };
}

return {
  CleanError: CleanError,
  EXPECTED_COLUMNS: EXPECTED_COLUMNS,
  PROJECT_START_YEAR: PROJECT_START_YEAR,
  ACTIVITY_MAP: ACTIVITY_MAP,
  COLOR_WORDS: COLOR_WORDS,
  LOCATION_FIXES: LOCATION_FIXES,
  EMAIL_RE: EMAIL_RE,
  // pipeline
  readWorkbook: readWorkbook,
  clean: clean,
  checkPII: checkPII,
  processWorkbook: processWorkbook,
  serialize: serialize,
  summary: summary,
  // pieces, exported for the tests
  resolveCoords: resolveCoords,
  normalizeActivity: normalizeActivity,
  parseTagColors: parseTagColors,
  buildNameRedactor: buildNameRedactor,
  cleanText: cleanText,
  asInt: asInt,
  dateISO: dateISO,
  timeOf: timeOf,
  dow: dow,
  pyRound: pyRound,
  pyBool: pyBool,
  pyStr: pyStr,
  fromExcelSerial: fromExcelSerial,
  prepareGeometry: prepareGeometry,
  parkCovers: parkCovers
};
});
