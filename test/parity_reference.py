#!/usr/bin/env python3
"""Run the original Python cleaner on a spreadsheet, writing into a temp dir.

Used only by test/parity.js. The reference is build/clean_sightings.py if it is
still in the tree, otherwise the last committed version of it, pulled from git
history, so parity stays checkable after the Python cleaner is retired.

    python3 test/parity_reference.py SPREADSHEET OUTDIR
writes OUTDIR/sightings.json and OUTDIR/quality_report.json
"""
import contextlib
import importlib.util
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
REF = ROOT / "build" / "clean_sightings.py"


def reference_source():
    if REF.exists():
        return REF.read_text()
    # the last commit that touched it: either it still has the file, or it is
    # the commit that deleted it, whose parent has it
    rev = subprocess.run(
        ["git", "rev-list", "-n", "1", "HEAD", "--", "build/clean_sightings.py"],
        cwd=ROOT, capture_output=True, text=True, check=True).stdout.strip()
    for ref in (rev, rev + "^"):
        got = subprocess.run(["git", "show", f"{ref}:build/clean_sightings.py"],
                             cwd=ROOT, capture_output=True, text=True)
        if got.returncode == 0:
            return got.stdout
    raise SystemExit("can't find build/clean_sightings.py in git history")


def main(src, outdir):
    outdir = Path(outdir)
    with tempfile.TemporaryDirectory() as tmp:
        mod_path = Path(tmp) / "clean_sightings_ref.py"
        mod_path.write_text(reference_source())
        spec = importlib.util.spec_from_file_location("clean_sightings_ref", mod_path)
        mod = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(mod)
    mod.SRC = Path(src).resolve()
    mod.OUT = outdir / "sightings.json"
    mod.QA_OUT = outdir / "quality_report.json"
    mod.TMNP = ROOT / "data" / "tmnp" / "2017_TMNP_boundary.shp"
    mod.ROOT = outdir           # only used to print the output paths
    with contextlib.redirect_stdout(sys.stderr):
        return mod.main()

if __name__ == "__main__":
    sys.exit(main(sys.argv[1], sys.argv[2]))
