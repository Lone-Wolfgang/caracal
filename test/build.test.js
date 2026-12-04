/* Build tests: build/bundle.py produces the pages, they pass the publishing
   workflow's own checks, and the upload mistakes stop the build with a message
   staff can act on.   Run: node --test test/        (needs python3) */
"use strict";
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");

const ROOT = path.resolve(__dirname, "..");
const BUNDLE = path.join(ROOT, "build", "bundle.py");
// the exact pattern in .github/workflows/pages.yml
const WORKFLOW_EMAIL = /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+\.[A-Za-z0-9.-]*[a-z]{2,}/;

function tmpdir() { return fs.mkdtempSync(path.join(os.tmpdir(), "rooikat-build-")); }
function bundle(args) {
  const r = spawnSync("python3", [BUNDLE, ...args], { encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "" } });
  return { code: r.status, out: r.stdout, err: r.stderr };
}
/* A throwaway copy of the repo's data/ (no .git, so every file counts). */
function fakeRepo() {
  const dir = tmpdir();
  fs.mkdirSync(path.join(dir, "data"));
  for (const f of ["sightings.json", "basemap.json", "tmnp_terrestrial.geojson"]) {
    fs.copyFileSync(path.join(ROOT, "data", f), path.join(dir, "data", f));
  }
  return dir;
}

test("bundle builds all three pages and they pass the workflow's checks", () => {
  const out = tmpdir();
  const r = bundle(["--out", out]);
  assert.equal(r.code, 0, r.err);
  const files = fs.readdirSync(out).sort();
  assert.deepEqual(files, ["caracal-mobile.html", "caracal.html", "update.html"]);
  for (const f of files) {
    const html = fs.readFileSync(path.join(out, f), "utf8");
    assert.doesNotMatch(html, WORKFLOW_EMAIL, `${f} has email-shaped text`);
    assert.doesNotMatch(html, /\/\*INJECT:[A-Z]+\*\//, `${f} still has a marker`);
  }
  const upd = fs.readFileSync(path.join(out, "update.html"), "utf8");
  assert.match(upd, /make_xlsx_lib/);                        // SheetJS inlined
  assert.match(upd, /function processWorkbook/);             // clean.js inlined
  assert.match(upd, /"MultiPolygon"/);                       // park inlined
  assert.match(upd, /connect-src 'none'/);                   // no network
  assert.doesNotMatch(upd, /<script[^>]+src=|<link[^>]+href=|@import|url\(http/i, "update.html loads something external");
  const map = fs.readFileSync(path.join(out, "caracal.html"), "utf8");
  assert.match(map, /id="quality-data">\{"total_records":/);
});

test("the vendored SheetJS has nothing the workflow's email check would flag", () => {
  const js = fs.readFileSync(path.join(ROOT, "src", "vendor", "xlsx.mini.min.js"), "utf8");
  assert.doesNotMatch(js, WORKFLOW_EMAIL);
  assert.doesNotMatch(js, /<\/?script/i);
});

test("a renamed download stops the build with instructions", () => {
  const repo = fakeRepo();
  fs.copyFileSync(path.join(repo, "data", "sightings.json"), path.join(repo, "data", "sightings (1).json"));
  const r = bundle(["--root", repo, "--out", tmpdir()]);
  assert.equal(r.code, 1);
  assert.match(r.err, /Uploaded file has the wrong name/);
  assert.match(r.err, /"sightings \(1\)\.json"/);
  assert.match(r.err, /rename the downloaded file to exactly sightings\.json/);
});

test("sightings-1.json is caught too", () => {
  const repo = fakeRepo();
  fs.renameSync(path.join(repo, "data", "sightings.json"), path.join(repo, "data", "sightings-1.json"));
  const r = bundle(["--root", repo, "--out", tmpdir()]);
  assert.equal(r.code, 1);
  assert.match(r.err, /wrong name/);
});

test("an uploaded spreadsheet anywhere stops the build and points to the README", () => {
  for (const name of ["data/sightings.xlsx", "Sightings export.XLS", "data/sub/rows.csv"]) {
    const repo = fakeRepo();
    fs.mkdirSync(path.dirname(path.join(repo, name)), { recursive: true });
    fs.writeFileSync(path.join(repo, name), "x");
    const r = bundle(["--root", repo, "--out", tmpdir()]);
    assert.equal(r.code, 1, name);
    assert.match(r.err, /A spreadsheet was uploaded/);
    assert.ok(r.err.includes(name), name);
    assert.match(r.err, /history/);
    assert.match(r.err, /If the spreadsheet was uploaded by mistake/);
  }
});

test("a malformed sightings.json stops the build", () => {
  const cases = {
    "not json": "{nope",
    "old format": "[]",
    "wrong shape": JSON.stringify({ generated: "x", source_rows: 1, records: [{ id: 0 }], quality: {} }),
  };
  const want = { "not json": /not valid JSON/, "old format": /old format/, "wrong shape": /expected shape/ };
  for (const [label, text] of Object.entries(cases)) {
    const repo = fakeRepo();
    fs.writeFileSync(path.join(repo, "data", "sightings.json"), text);
    const r = bundle(["--root", repo, "--out", tmpdir()]);
    assert.equal(r.code, 1, label);
    assert.match(r.err, want[label], label);
    assert.match(r.err, /update page/, label);
  }
});

test("in GitHub Actions the message also becomes an error annotation", () => {
  const repo = fakeRepo();
  fs.writeFileSync(path.join(repo, "data", "x.csv"), "x");
  const r = spawnSync("python3", [BUNDLE, "--root", repo, "--out", tmpdir()],
                      { encoding: "utf8", env: { ...process.env, GITHUB_ACTIONS: "true" } });
  assert.equal(r.status, 1);
  assert.match(r.stdout, /^::error title=A spreadsheet was uploaded to the repository::/m);
});
