# Developing Rooikat Watch

Staff instructions are in [README.md](README.md). This file is for whoever changes the code, including Claude.

## How it fits together

```
sightings.xlsx ──(update.html, in the browser)──▶ data/sightings.json ──(build/bundle.py, in CI)──▶ caracal.html
                                                                                                    caracal-mobile.html
                                                                                                    update.html
```

| File | What it is |
|---|---|
| `src/clean.js` | **All cleaning rules**: coordinate repair, activity names, tag colours, redaction, location fixes, quality report, PII guard. Pure functions, runs in the page and under Node. The single source of truth. |
| `src/update.html` | The updater page's markup and UI. `/*INJECT:SHEETJS*/`, `/*INJECT:CLEAN*/` and `/*INJECT:PARK*/` are filled in by the build. |
| `src/vendor/xlsx.mini.min.js` | SheetJS Community Edition **0.20.3**, mini build, from the official CDN (`https://cdn.sheetjs.com/xlsx-0.20.3/package/dist/xlsx.mini.min.js`), licence alongside. Not the npm `xlsx` package, which is outdated. |
| `src/app.html`, `src/mobile.html`, `src/core.js` | The public map. `core.js` is shared; `notesHTML` writes the Data notes from the data (no hard-coded counts). |
| `data/sightings.json` | `{generated, source_rows, records, quality}`: the only file staff upload. One record per line so refreshes diff readably. |
| `data/tmnp_terrestrial.geojson` | The park boundary used for `in_park`, made once by `build/convert_tmnp.py` from `data/tmnp/` (Terrestrial polygons, EPSG:4326, dissolved, not simplified). |
| `data/basemap.json` | Coastline and reserves, made by `build/fetch_basemap.py`. |
| `build/bundle.py` | Checks the repo, then inlines everything into the three pages. |
| `build/clean_local.js` | Command-line twin of the updater: `node build/clean_local.js sightings.xlsx` writes `data/sightings.json`. |

### The build (`build/bundle.py`)

Run by `.github/workflows/pages.yml` on every push to `master`, or locally with `python3 build/bundle.py` (no packages needed). Before building it stops, with a message written for staff, if:

- any `.xlsx`, `.xls` or `.csv` is tracked anywhere in the repo (except `test/fixtures/synthetic.xlsx`);
- `data/` holds a renamed download such as `sightings (1).json` or `sightings-1.json`;
- `data/sightings.json` isn't valid JSON or doesn't have the expected shape and fields.

In Actions, the message is also emitted as an `::error` annotation so it shows on the run's summary page.

It then injects `records` at `/*INJECT:SIGHTINGS*/` and `quality` at `/*INJECT:QUALITY*/` in both map templates, and SheetJS, `clean.js` and the park GeoJSON into `update.html`. All markers are replaced in one pass, so injected text is never rescanned. JSON has `</` escaped; inlined JS must not contain `<script` or `</script` (checked).

The workflow then copies only `caracal.html`, `caracal-mobile.html` and `update.html` into the site and fails on any non-HTML file or email-shaped text. Don't weaken those checks.

### Privacy guarantees in the updater

- The page has a Content-Security-Policy of `default-src 'none'` with `connect-src 'none'`: the browser refuses any network request, so the spreadsheet cannot leave the computer even by accident. No web fonts or analytics, nothing external.
- `Clean.checkPII` refuses to produce output if email-shaped text (the cleaner's `EMAIL_RE` *and* the workflow's pattern) or any exact Contact Name / Contact Email value appears anywhere in the output file (records **and** quality report).
- Reporter ids are the first 8 hex characters of SHA-256 of the trimmed, lowercased email (`crypto.subtle`, so the page must be served over https or localhost).

## Tests

```
node --test                          # unit + build tests (needs node ≥ 18 and python3; no packages)
node test/parity.js [sightings.xlsx] # parity with the old Python cleaner, on a real export
```

- `test/clean.test.js`: every parity pitfall (Excel times and dates, Python rounding, `bool(NaN)`, `int()`, pandas NA strings and row ids), each guard, location fixes, collisions, point-in-polygon with holes, and the synthetic fixture end to end.
- `test/build.test.js`: builds into a temp dir, runs the workflow's email pattern over the pages, and checks that each upload mistake stops the build with its message.
- `test/fixtures/synthetic.xlsx`: invented rows (reserved `example.org` addresses, made-up names) covering swapped and sign-flipped coordinates, typo activities, empty and NA cells, a name and emails in comments. Regenerate with `python3 test/fixtures/make_fixture.py` (needs openpyxl, shapely).
- `test/parity.js`: runs the retired `build/clean_sightings.py` (read from git history by `test/parity_reference.py`; needs pandas, openpyxl, geopandas) and `src/clean.js` on the same spreadsheet and lists every difference by row id and field. Free text is never printed. The spreadsheet stays local and gitignored; never commit it or anything derived from it.

Parity was confirmed on the Sept 2026 export (1638 rows → 1635 records) with zero differences, and on the synthetic fixture.

## Changing the cleaning rules

All of these live in `src/clean.js`. After any change: `node --test`, then rebuild (`python3 build/bundle.py`) and commit `src/clean.js` together with the rebuilt `update.html`. The next refresh through the updater applies the new rules; until then the published data is unchanged.

### A new activity spelling (`ACTIVITY_MAP`)

The updater lists unrecognised values under **Activity values not recognised**. Add the value **lowercased, with single spaces** as a key, mapped to the canonical name:

```js
var ACTIVITY_MAP = {
  ...
  "walkng": "Walking",          // typo seen in the Dec 2026 export
  "paragliding": "Paragliding", // a genuinely new activity: identity entry stops the warning
```

Lookup is done by `normalizeActivity()`: collapse whitespace, trim, lowercase, look up; anything not found passes through trimmed and is reported.

### A new tag colour (`COLOR_WORDS`)

`parseTagColors()` finds every listed word as a substring of the Tag Colour text, in list order, deduplicated by canonical colour. Add `["word", "canonical"]` pairs, e.g. `["lilac", "purple"]`. The list order decides the order colours are reported in. Matching is by substring, so short words can match inside others ("red" is in "covered"): prefer distinctive words.

### A typo in one row (`LOCATION_FIXES`)

Fixes find their row by its own contents, never by row number:

```js
var LOCATION_FIXES = [
  { date: "2015-01-25", time: null, location: "1", fix: "Clovelly Golf Course" },
  // date "YYYY-MM-DD" or null; time "HH:MM" or null for an empty Time cell;
  // location exactly as typed (after trimming / collapsing spaces)
];
```

A fix is applied only when exactly one row matches. `quality.location_fixes` records each as `applied`, `no_match` or `multiple`, and the updater warns about the last two. When the source spreadsheet itself gets corrected, the fix starts reporting `no_match`: delete it.

### Other constants

`PROJECT_START_YEAR` (rows dated earlier are dropped and listed), `SA_LAT`/`SA_LON` (the box a coordinate reading must fall in), `PEN_LAT`/`PEN_LON` (the "peninsula" view), `EXPECTED_COLUMNS`.

## Known quirks kept for parity

- **Empty Alone / Dog / Radio Collar / Ear Tags cells become `true`.** The Python cleaner did `bool(row["Alone"])`, and `bool(NaN)` is `True` in Python. `pyBool()` copies that. The Sept 2026 export has no empty cells in these columns (they are real Excel booleans), so nothing is affected today. Open question: should empty mean `false`? That is a one-line change in `pyBool`, and it would change records only where such cells exist.
- **Times** are rounded to the millisecond then truncated to the minute, as openpyxl did. That removes floating-point drift (20:45 never becomes 20:44); a cell that really holds 20:44:59.6 stays 20:44, as before.
- **Behaviour where the Python cleaner crashed** (so there's nothing to match): wholly blank rows in the middle of the sheet are skipped (their row index is still used up, so other rows keep their ids); text coordinates that are plain numbers are read; unreadable text dates count as missing; whitespace-only contact names are ignored by the PII guard.
