#!/usr/bin/env python3
"""One-off: turn the SANParks TMNP shapefile into the GeoJSON the updater inlines.

The browser updater (update.html) tags each sighting as inside or outside Table
Mountain National Park. It cannot read shapefiles, so this freezes the exact
geometry the old Python cleaner used: the Terrestrial polygons, reprojected to
EPSG:4326 and dissolved into one (Multi)Polygon. The marine protected area
(Boulders) is dropped: a sighting on land next to the penguins is not "in the
sea park".

Coordinates are written at full float precision and not simplified, so the
in-park test gives the same answer as shapely for every sighting. Staff never
need to run this; it only has to be re-run if the park boundary file changes.

    pip install geopandas shapely
    python3 build/convert_tmnp.py
"""
import json
from pathlib import Path

import geopandas as gpd
from shapely.geometry import mapping
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "data" / "tmnp" / "2017_TMNP_boundary.shp"
OUT = ROOT / "data" / "tmnp_terrestrial.geojson"


def main():
    gdf = gpd.read_file(SRC).to_crs("EPSG:4326")
    gdf = gdf[gdf["Category"] == "Terrestrial"]
    park = unary_union(list(gdf.geometry))
    feature = {
        "type": "Feature",
        "properties": {
            "name": "Table Mountain National Park (terrestrial)",
            "source": "SANParks 2017 TMNP boundary, Category == Terrestrial, "
                      "reprojected to EPSG:4326 and dissolved",
        },
        "geometry": mapping(park),
    }
    # json writes floats with repr(), which round-trips exactly
    OUT.write_text(json.dumps(feature, separators=(",", ":")) + "\n")
    n = sum(len(p.exterior.coords) + sum(len(i.coords) for i in p.interiors)
            for p in getattr(park, "geoms", [park]))
    print(f"wrote {OUT.relative_to(ROOT)}: {park.geom_type}, {n} vertices, "
          f"{OUT.stat().st_size / 1024:.0f} KB")


if __name__ == "__main__":
    main()
