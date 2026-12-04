#!/usr/bin/env node
/* Developer shortcut: do what update.html does, from the command line.

     node build/clean_local.js [sightings.xlsx] [out.json]

   Defaults: ./sightings.xlsx -> data/sightings.json. Same code as the page
   (src/clean.js + the vendored SheetJS), so the file is byte-for-byte what
   the Download button would give, apart from the "generated" timestamp.
   Staff don't need this; they use the update page. */
"use strict";
const fs = require("fs");
const path = require("path");
const XLSX = require("../src/vendor/xlsx.mini.min.js");
const Clean = require("../src/clean.js");

const ROOT = path.resolve(__dirname, "..");
const src = path.resolve(process.argv[2] || path.join(ROOT, "sightings.xlsx"));
const dest = path.resolve(process.argv[3] || path.join(ROOT, "data", "sightings.json"));
const park = JSON.parse(fs.readFileSync(path.join(ROOT, "data", "tmnp_terrestrial.geojson"), "utf8"));

Clean.processWorkbook(XLSX, fs.readFileSync(src), park).then(out => {
  fs.writeFileSync(dest, Clean.serialize(out));
  const s = Clean.summary(out), q = out.quality;
  const rows = [
    ["records", s.records], ["with coordinates", s.with_coords], ["unresolved coords", s.unresolved],
    ["missing coords", s.missing_coords], ["missing date", s.missing_date],
    [`dropped pre-${Clean.PROJECT_START_YEAR}`, s.dropped_pre_start], ["peninsula", s.peninsula],
    ["elsewhere in SA", s.elsewhere], ["in TMNP", s.in_park], ["outside TMNP", s.outside_park],
    ["activity values", `${s.activity_before} -> ${s.activity_after}`],
    ["coord collisions", `${s.collision_groups} groups`],
    ["location fixes", q.location_fixes.map(f => `${f.fix}: ${f.status}`).join("; ") || "none"],
    ["unmapped activities", q.unmapped_activities.map(u => `${u.value} (${u.count})`).join(", ") || "none"],
    ["wrote", `${path.relative(process.cwd(), dest)} (${Math.round(fs.statSync(dest).size / 1024)} KB)`],
  ];
  rows.forEach(([k, v]) => console.log(k.padEnd(20) + v));
}, err => {
  console.error(`FATAL ${err.code || ""}: ${err.message}`);
  if (err.details) console.error(JSON.stringify(err.details, null, 1));
  process.exit(1);
});
