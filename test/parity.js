#!/usr/bin/env node
/* Parity check: the browser cleaner (src/clean.js) against the original Python
   cleaner, on a real export that stays on this computer.

     node test/parity.js [path/to/sightings.xlsx]      (default: ./sightings.xlsx)

   Needs Python with pandas, openpyxl and geopandas, for the reference only.
   Prints every difference by row id and field; free-text fields are never
   printed, only where they differ, so the output carries no names or emails.
   Exit code 0 means zero unexplained differences. */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { execFileSync } = require("child_process");
const XLSX = require("../src/vendor/xlsx.mini.min.js");
const Clean = require("../src/clean.js");

const ROOT = path.resolve(__dirname, "..");
const src = path.resolve(process.argv[2] || path.join(ROOT, "sightings.xlsx"));
const PARK = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "tmnp_terrestrial.geojson"), "utf8"));
// Deliberate additions (spec: "Intentional behaviour changes"); not compared.
const NEW_QUALITY_KEYS = ["unmapped_activities", "location_fixes"];
const TEXT_FIELDS = new Set(["comments", "response", "location", "tag_colour", "caracal_id"]);

function show(field, v) {
  if (TEXT_FIELDS.has(field) && typeof v === "string") return `<text, ${v.length} chars>`;
  return JSON.stringify(v);
}
function firstDiff(a, b) {
  let i = 0; while (i < a.length && a[i] === b[i]) i++; return i;
}

async function main() {
  if (!fs.existsSync(src)) { console.error(`No spreadsheet at ${src}`); return 2; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "rooikat-parity-"));
  try {
    execFileSync("python3", [path.join(__dirname, "parity_reference.py"), src, tmp],
                 { stdio: ["ignore", "inherit", "inherit"] });
    const pyRecords = JSON.parse(fs.readFileSync(path.join(tmp, "sightings.json"), "utf8"));
    const pyQuality = JSON.parse(fs.readFileSync(path.join(tmp, "quality_report.json"), "utf8"));

    const out = await Clean.processWorkbook(XLSX, fs.readFileSync(src), PARK);
    const diffs = [];

    // records: same ids in the same order, same keys in the same order, same values
    const n = Math.max(pyRecords.length, out.records.length);
    for (let i = 0; i < n; i++) {
      const p = pyRecords[i], j = out.records[i];
      if (!p || !j || p.id !== j.id) {
        diffs.push(`record #${i}: id ${p && p.id} (python) vs ${j && j.id} (js)`); continue;
      }
      const pk = Object.keys(p).join(","), jk = Object.keys(j).join(",");
      if (pk !== jk) diffs.push(`row ${p.id}: field order differs\n  py ${pk}\n  js ${jk}`);
      for (const k of Object.keys(p)) {
        const a = JSON.stringify(p[k]), b = JSON.stringify(j[k]);
        if (a === b) continue;
        let msg = `row ${p.id} ${k}: python ${show(k, p[k])}  js ${show(k, j[k])}`;
        if (TEXT_FIELDS.has(k) && typeof p[k] === "string" && typeof j[k] === "string") {
          msg += ` (first difference at char ${firstDiff(p[k], j[k])})`;
        }
        diffs.push(msg);
      }
    }

    // quality: every key the Python wrote, compared whole
    const qKeys = Object.keys(pyQuality);
    const jsKeys = Object.keys(out.quality).filter(k => !NEW_QUALITY_KEYS.includes(k));
    if (qKeys.join(",") !== jsKeys.join(",")) diffs.push(`quality keys differ:\n  py ${qKeys}\n  js ${jsKeys}`);
    for (const k of qKeys) {
      if (JSON.stringify(pyQuality[k]) !== JSON.stringify(out.quality[k])) {
        const a = pyQuality[k], b = out.quality[k];
        diffs.push(Array.isArray(a)
          ? `quality.${k}: python ${a.length} entries, js ${b && b.length}; ` +
            `first differing index ${a.findIndex((x, i) => JSON.stringify(x) !== JSON.stringify(b[i]))}`
          : `quality.${k}: python ${JSON.stringify(a)}  js ${JSON.stringify(b)}`);
      }
    }

    const s = Clean.summary(out);
    console.log(`rows read ${out.source_rows}, records ${s.records}, with coords ${s.with_coords}, ` +
                `in park ${s.in_park}, collisions ${s.collision_groups}, ` +
                `activities ${s.activity_before} -> ${s.activity_after}`);
    console.log(`location fixes: ${out.quality.location_fixes.map(f => `${f.fix}: ${f.status}`).join("; ")}`);
    console.log(`unmapped activities: ${JSON.stringify(out.quality.unmapped_activities.map(u => [u.value, u.count]))}`);
    if (diffs.length) {
      console.log(`\n${diffs.length} difference(s):`);
      diffs.slice(0, 200).forEach(d => console.log("  " + d));
      return 1;
    }
    console.log(`\nPARITY OK: ${pyRecords.length} records and ${qKeys.length} quality fields identical`);
    return 0;
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
}

main().then(code => process.exit(code), err => {
  console.error(err && err.code ? `${err.code}: ${err.message}` : err);
  process.exit(1);
});
