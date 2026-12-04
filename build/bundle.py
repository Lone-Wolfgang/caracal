#!/usr/bin/env python3
"""Build the three pages, after checking that data/ holds what it should.

  caracal.html, caracal-mobile.html   the public map (desktop and phone)
  update.html                         the staff data updater

The pages ship as single self-contained HTML files: the map is embedded in an
iframe on the organization's website, and the updater must work with no network
access at all, so everything is inlined rather than fetched. The desktop and
mobile pages share src/core.js; the updater inlines src/clean.js, the vendored
SheetJS library and the park boundary.

Before building, it checks the repository for the mistakes that are easy to make
when uploading through the GitHub website (see check_repo). Those checks are the
backstop: .gitignore does nothing for files uploaded on github.com.

    python3 build/bundle.py [--root DIR] [--out DIR]

--root  repository to check and read data/ from (default: this repo)
--out   where to write the pages (default: the repo root)
"""
import argparse
import json
import os
import re
import subprocess
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "src"
README_FIX = 'the README section "If the spreadsheet was uploaded by mistake"'

# The one spreadsheet allowed in the repository: invented test data.
ALLOWED_SPREADSHEETS = {"test/fixtures/synthetic.xlsx"}
SPREADSHEET_EXT = (".xlsx", ".xls", ".csv")

RECORD_FIELDS = [
    "id", "location", "date", "year", "month", "dow", "time", "hour", "lat", "lon",
    "peninsula", "in_park", "activity", "alone", "people", "dog", "caracals",
    "collar", "tags", "tag_colour", "tag_colors", "caracal_id", "response",
    "comments", "reporter",
]
QUALITY_FIELDS = [
    "total_records", "with_coords", "in_park", "missing_coords", "unresolved_coords",
    "missing_date", "coordinate_collisions", "dropped_before_project_start",
    "activity_values_before", "activity_values_after", "unmapped_activities",
    "location_fixes",
]


class Stop(Exception):
    """A problem staff can fix. The message is shown as-is in the Actions log."""

    def __init__(self, title, message):
        super().__init__(message)
        self.title = title


# ---------------------------------------------------------------------------
# Checks on the repository contents
# ---------------------------------------------------------------------------

def repo_files(root):
    """Files in the repository: what git tracks if this is a checkout (so a
    spreadsheet sitting untracked on a developer's disk is fine), else every
    file under root."""
    if (Path(root) / ".git").exists():
        try:
            out = subprocess.run(["git", "ls-files", "-z"], cwd=root, capture_output=True,
                                 check=True).stdout.decode()
            return [p for p in out.split("\0") if p]
        except (OSError, subprocess.CalledProcessError):
            pass
    files = []
    for dirpath, dirnames, filenames in os.walk(root):
        dirnames[:] = [d for d in dirnames if d not in (".git", "node_modules")]
        for f in filenames:
            files.append(os.path.relpath(os.path.join(dirpath, f), root).replace(os.sep, "/"))
    return files


def check_repo(root):
    root = Path(root)
    files = repo_files(root)

    sheets = [f for f in files if f.lower().endswith(SPREADSHEET_EXT)
              and f not in ALLOWED_SPREADSHEETS]
    if sheets:
        raise Stop(
            "A spreadsheet was uploaded to the repository",
            "These files must never be in the repository:\n"
            + "".join(f"    {f}\n" for f in sheets)
            + "The raw export contains reporters' names and email addresses, and this "
              "repository is public.\n"
              "What to do now:\n"
              "  1. On GitHub, open each file listed above, click the ... menu (top right "
              "of the file) and choose 'Delete file', then commit.\n"
              "  2. Deleting is not enough: the file is still in the repository's history. "
              f"Follow {README_FIX} to remove it from history, or contact Wolfgang today.\n"
              "  3. Only sightings.json (made by the update page) belongs in data/.")

    data = [f for f in files if f.startswith("data/")]
    renamed = [f for f in data
               if re.fullmatch(r"data/sightings.+\.json", f, re.IGNORECASE)
               and f != "data/sightings.json"]
    if renamed:
        names = ", ".join(f'"{f[5:]}"' for f in renamed)
        raise Stop(
            "Uploaded file has the wrong name",
            f"data/ contains {names}. The update page saves a file called sightings.json, "
            "but your browser renamed it because a file of that name was already in your "
            "Downloads folder.\n"
            "What to do now:\n"
            f"  1. On GitHub, open data/{renamed[0][5:]}, click the ... menu and choose "
            "'Delete file', then commit.\n"
            "  2. On your computer, rename the downloaded file to exactly sightings.json "
            "(no number, no brackets).\n"
            "  3. Upload it to data/ again (Add file -> Upload files) and commit.")

    path = root / "data" / "sightings.json"
    if not path.exists():
        raise Stop("data/sightings.json is missing",
                   "There is no data/sightings.json. Make one with the update page and "
                   "upload it to the data/ folder.")
    return load_sightings(path)


def load_sightings(path):
    redo = ("Make a fresh one: open the update page, drop in the spreadsheet, click "
            "Download, and upload that sightings.json to data/ without opening or "
            "editing it.")
    try:
        doc = json.loads(path.read_text(encoding="utf-8"))
    except (UnicodeDecodeError, json.JSONDecodeError) as e:
        raise Stop("data/sightings.json is damaged",
                   f"data/sightings.json is not valid JSON ({e}). Was it edited by hand, "
                   f"or is it a different file renamed? {redo}")
    if isinstance(doc, list):
        raise Stop("data/sightings.json is in the old format",
                   "data/sightings.json is a bare list of records, the format the old "
                   f"Python cleaner wrote. The site now expects the update page's format. {redo}")
    problems = []
    if not isinstance(doc, dict):
        problems.append("it is not a JSON object")
    else:
        for key, kind in (("generated", str), ("source_rows", int),
                          ("records", list), ("quality", dict)):
            if not isinstance(doc.get(key), kind):
                problems.append(f'"{key}" is missing or the wrong type')
    if not problems:
        recs, q = doc["records"], doc["quality"]
        if not recs:
            problems.append("it has no records")
        bad = [i for i, r in enumerate(recs)
               if not isinstance(r, dict) or list(r) != RECORD_FIELDS]
        if bad:
            problems.append(f"{len(bad)} record(s) don't have the expected fields "
                            f"(first at position {bad[0]})")
        missing = [k for k in QUALITY_FIELDS if k not in q]
        if missing:
            problems.append(f"the quality report lacks {', '.join(missing)}")
        elif q["total_records"] != len(recs):
            problems.append(f"the quality report counts {q['total_records']} records "
                            f"but the file holds {len(recs)}")
    if problems:
        raise Stop("data/sightings.json is not in the expected shape",
                   "data/sightings.json doesn't look like a file from the update page: "
                   + "; ".join(problems) + f". {redo}")
    return doc


# ---------------------------------------------------------------------------
# Building
# ---------------------------------------------------------------------------

def script_safe(name, text):
    """JS that goes inside <script> must not contain </script or <script: the
    first would end the element early, the second (after a <!--) can swallow it."""
    low = text.lower()
    for bad in ("</script", "<script"):
        if bad in low:
            raise SystemExit(f"FATAL: {name} contains {bad}, which would break its <script> element")
    return text


def json_payload(value):
    text = json.dumps(value, ensure_ascii=False, separators=(",", ":"))
    # </script> inside a JSON string would close the host <script> element
    return text.replace("</", "<\\/")


def inject(template, payloads):
    """Replace every /*INJECT:NAME*/ marker in one pass, so nothing injected is
    ever scanned for a marker itself."""
    found = set(re.findall(r"/\*INJECT:[A-Z]+\*/", template))
    missing = set(payloads) - found
    unknown = found - set(payloads)
    if missing or unknown:
        raise SystemExit(f"FATAL: markers missing {sorted(missing)} / unknown {sorted(unknown)}")
    return re.sub(r"/\*INJECT:[A-Z]+\*/", lambda m: payloads[m.group(0)], template)


def build(root, out):
    doc = check_repo(root)
    data = Path(root) / "data"
    core = script_safe("src/core.js", (SRC / "core.js").read_text())
    basemap = json.loads((data / "basemap.json").read_text())

    site = {
        "/*INJECT:CORE*/": core,
        "/*INJECT:SIGHTINGS*/": json_payload(doc["records"]),
        "/*INJECT:QUALITY*/": json_payload(doc["quality"]),
        "/*INJECT:BASEMAP*/": json_payload(basemap),
    }
    updater = {
        "/*INJECT:SHEETJS*/": script_safe("src/vendor/xlsx.mini.min.js",
                                          (SRC / "vendor" / "xlsx.mini.min.js").read_text()),
        "/*INJECT:CLEAN*/": script_safe("src/clean.js", (SRC / "clean.js").read_text()),
        "/*INJECT:PARK*/": json_payload(json.loads((data / "tmnp_terrestrial.geojson").read_text())),
    }
    pages = ((SRC / "app.html", "caracal.html", site),
             (SRC / "mobile.html", "caracal-mobile.html", site),
             (SRC / "update.html", "update.html", updater))
    out = Path(out)
    out.mkdir(parents=True, exist_ok=True)
    for tpl, name, payloads in pages:
        dest = out / name
        dest.write_text(inject(tpl.read_text(), payloads))
        print(f"wrote {name} ({dest.stat().st_size / 1024 / 1024:.2f} MB)")


def main(argv=None):
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--root", default=ROOT)
    ap.add_argument("--out", default=None)
    args = ap.parse_args(argv)
    try:
        build(args.root, args.out or args.root)
    except Stop as e:
        print(f"\nBUILD STOPPED: {e.title}\n\n{e}\n", file=sys.stderr)
        if os.environ.get("GITHUB_ACTIONS"):
            # shows as a red box on the run's summary page, not just in the log
            msg = str(e).replace("%", "%25").replace("\r", "").replace("\n", "%0A")
            print(f"::error title={e.title}::{msg}")
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
