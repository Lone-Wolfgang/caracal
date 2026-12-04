#!/usr/bin/env python3
"""Build test/fixtures/synthetic.xlsx: invented sightings covering the
awkward cases the cleaner must handle. No real people: every name is made
up and every email uses the reserved example.org domain.

    python3 test/fixtures/make_fixture.py

Row numbers below are the 0-based data-row ids the tests refer to.
"""
import datetime as dt
import json
from pathlib import Path

import openpyxl
from shapely.geometry import Polygon, shape

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT = HERE / "synthetic.xlsx"

# the export's real column order (Longitude before Latitude)
HEADER = ["Location", "Date", "Time", "Longitude", "Latitude", "Contact Name",
          "Contact Email", "Activity", "Alone", "Number of People", "Dog",
          "Number of Caracals", "Radio Collar", "Ear Tags", "Tag Colour",
          "Caracal ID", "Caracal Response", "Comments"]


def hole_point():
    """A point strictly inside one of the park's holes (so: not in the park)."""
    geo = json.loads((ROOT / "data" / "tmnp_terrestrial.geojson").read_text())
    for poly in shape(geo["geometry"]).geoms:
        for ring in poly.interiors:
            h = Polygon(ring)
            if h.area > 1e-7:
                p = h.representative_point()
                return round(p.y, 6), round(p.x, 6)
    raise SystemExit("no hole found")


D = dt.datetime
T = dt.time


def row(loc, date, time, lat, lon, name="Pat Example", email="pat@example.org",
        act="Walking", alone=True, people=1, dog=False, cats=1, collar=False,
        tags=False, colour="", cid="", resp="Walked away", comm=""):
    # NB "Latitude" holds the longitude and vice versa, like the real export;
    # pass lat/lon as they should come OUT and they're written swapped here.
    return dict(Location=loc, Date=date, Time=time, Latitude=lon, Longitude=lat,
                **{"Contact Name": name, "Contact Email": email, "Activity": act,
                   "Alone": alone, "Number of People": people, "Dog": dog,
                   "Number of Caracals": cats, "Radio Collar": collar,
                   "Ear Tags": tags, "Tag Colour": colour, "Caracal ID": cid,
                   "Caracal Response": resp, "Comments": comm})


def main():
    hy, hx = hole_point()
    rows = [
        # 0 normal swapped headers, in the park (Table Mountain plateau)
        row("Maclear's Beacon", D(2020, 3, 1), T(6, 15), -33.9625, 18.4039,
            comm="Crossed the path ahead of us"),
        # 1 entered as labelled, 20:45 exactly, email with case and spaces
        {**row("Constantia Nek", D(2021, 7, 15), T(20, 45), 0, 0,
               name="Sam Placeholder", email="  SAM@Example.org ", act="Cyling"),
         "Latitude": -34.012346, "Longitude": 18.412346},
        # 2 swapped AND both signs flipped
        {**row("Noordhoek", D(2022, 2, 2), T(7, 5), 0, 0, act="cycling "),
         "Latitude": -18.43001, "Longitude": 34.05002},
        # 3 an email inside the comment, spaced out too
        row("Kalk Bay", D(2022, 5, 9), T(17, 0), -34.128, 18.448, act="RIDING",
            comm="Reported by pat@example.org, or try j . doe @ example.org"),
        # 4 roster names inside free text, in other case
        row("Scarborough", D(2023, 1, 3), T(18, 30), -34.2, 18.373, act="bird  watching",
            resp="PAT EXAMPLE said it hissed", comm="sam placeholder saw it first"),
        # 5 the real location fix's fingerprint: Location "1", 2015-01-25, no time
        row("1", D(2015, 1, 25), None, -34.0, 18.46, cats=2,
            comm="above the golf course"),
        # 6 empty boolean cells, people as text, caracals as unparseable text
        row("Tokai", D(2023, 4, 4), T(9, 0), -34.06, 18.42, alone=None, dog=None,
            collar=None, tags=None, people="3", cats="2-3"),
        # 7 a "1" location that does NOT match the fix (other date): left alone
        row("1", D(2016, 2, 2), None, -34.01, 18.47),
        # 8 before the project started: dropped and listed
        row("Old Farm", D(2012, 6, 1), T(12, 0), -34.05, 18.45),
        # 9 plain afternoon time (a full datetime in the Time column is covered
        # by a unit test instead: it makes pandas turn empty Time cells into NaT,
        # which crashed the old Python cleaner, so it can't be parity-checked)
        row("Hout Bay", D(2019, 1, 1), T(17, 30), -34.04, 18.35),
        # 10 pandas NA strings, multi-colour tags
        row("Silvermine", D(2024, 8, 8), T(10, 10), -34.08, 18.41, act="N/A",
            comm="None", resp="NA", tags=True,
            colour="Blue left, GREEN right; maybe cyan", cid="TMC99 Testcat"),
        # 11 shares row 0's latitude: a coordinate collision
        row("Kirstenbosch", D(2024, 9, 9), T(8, 0), -33.9625, 18.43),
        # 12 coordinates nowhere in South Africa: unresolved
        {**row("Somewhere Else", D(2024, 10, 1), T(8, 0), 0, 0),
         "Latitude": 50.0, "Longitude": 50.0},
        # 13 strictly inside a hole in the park polygon
        row("Park hole", D(2024, 11, 2), T(5, 55), hy, hx),
        # 14 an activity the map doesn't know
        row("Muizenberg", D(2025, 1, 5), T(19, 1), -34.1, 18.47, act="Walkng"),
        # 15 float counts, blank-looking email, no activity
        row("Fish Hoek", D(2025, 2, 6), T(0, 0), -34.13, 18.43, people=2.0, cats=1.0,
            email="   ", act=""),
        # 16 a time a hair under 20:45, as a raw serial
        row("Clovelly", D(2025, 3, 7), 0.8645833333, -34.13, 18.44),
        # 17 a latitude exactly half-way at the 7th decimal (dyadic: -34 - 2**-7)
        row("Half-way", D(2025, 4, 8), T(11, 11), -34.0078125, 18.4),
        # 18 messy whitespace in comments
        row("Glencairn", D(2025, 5, 9), T(16, 20), -34.16, 18.43,
            comm="  Line one\n\n\n\nLine two   with\t\ttabs  "),
        # 19 empty-string cells everywhere but location/date (pandas: NaN)
        {**{h: "" for h in HEADER}, "Location": "Empty cells", "Date": D(2025, 5, 10)},
        # 20 Sunday, to pin the day-of-week convention (2025-06-01 is a Sunday)
        row("Simon's Town", D(2025, 6, 1), T(6, 0), -34.19, 18.43),
    ]
    # trailing rows of empty strings: pandas drops them. (Blank rows in the
    # MIDDLE crashed the old Python cleaner, so they're covered by unit tests.)
    trailing = [{h: "" for h in HEADER}, {h: "" for h in HEADER}]

    wb = openpyxl.Workbook()
    ws = wb.active
    ws.title = "Sheet1"
    ws.append(HEADER)
    for r in rows + trailing:
        ws.append([r[h] for h in HEADER])
    for (date_cell, time_cell) in ws.iter_rows(min_row=2, min_col=2, max_col=3):
        date_cell.number_format = "dd\\-mmm\\-yy"
        time_cell.number_format = "h:mm"
    wb.save(OUT)
    print(f"wrote {OUT.relative_to(ROOT)} ({len(rows)} rows)")


if __name__ == "__main__":
    main()
