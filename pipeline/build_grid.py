"""Build the H3 res-3 land grid with a coarse terrain code per cell.

Output: data/interim/grid.json = {"res": 3, "cells": [[h3, terrain], ...]}
Rules are also written to data/interim/grid_rules.json.

Land selection (Natural Earth 1:50m `ne_50m_land`):
  * every res-3 cell whose center lies on a land polygon, plus
  * every cell whose hexagon overlaps land by >= 15 % of its own area (catches small islands
    and coastal slivers). Area ratio is measured in lon/lat degrees, which is a fine
    approximation at the scale of one ~60 km cell, plus
  * the cell of every university in the universe (data/interim/openalex.json, top 3000 by works),
    so no city sits on a sea hex. Their terrain uses the same rules below.

Terrain, first matching rule wins (lat = latitude of the cell center):
  s  snow     : an `ne_50m_glaciated_areas` polygon contains the center, or |lat| > 66 in
                Antarctica (lat < -66) or Greenland (lat > 66 and -58 <= lng <= -11, minus Iceland)
  m  mountain : an `ne_50m_geography_regions_polys` polygon with featurecla "Range/mtn" contains the center
  d  desert   : a geography_regions polygon with featurecla "Desert" contains the center
  t  tundra   : |lat| >= 60 (60-66, or beyond 66 outside Antarctica/Greenland), or a geography_regions
                polygon with featurecla "Tundra" contains the center
  latitude bands for the rest (|lat|):
     [0, 12)  -> f forest (tropics)
     [12, 25) -> p plains
     [25, 35) -> g grassland
     [35, 45) -> p plains
     [45, 60) -> f forest
Caveat: the g/p/f bands are a coarse, honest proxy from latitude only, not a land-cover map.
"""
from __future__ import annotations

import sys
import time
from collections import Counter

import h3
import numpy as np
import shapely
from shapely.geometry import Polygon, shape
from shapely.strtree import STRtree

sys.path.insert(0, str(__import__("pathlib").Path(__file__).resolve().parent))
from common import INTERIM, get_cached, read_json, write_json  # noqa: E402

RES = 3
MIN_SHARE = 0.15
NE_BASE = "https://raw.githubusercontent.com/nvkelso/natural-earth-vector/master/geojson/"
URLS = {
    "land": NE_BASE + "ne_50m_land.geojson",
    "glaciated": NE_BASE + "ne_50m_glaciated_areas.geojson",
    "regions": NE_BASE + "ne_50m_geography_regions_polys.geojson",
}
N_UNIS = 3000


def polar_snow(lat, lng):
    """|lat| > 66 in Antarctica or Greenland (SPEC terrain rule 's')."""
    if lat < -66:
        return True
    iceland = lat < 67 and lng > -25
    return lat > 66 and -58 <= lng <= -11 and not iceland


BANDS = [(0, 12, "f"), (12, 25, "p"), (25, 35, "g"), (35, 45, "p"), (45, 60, "f")]


def load(name):
    fc = get_cached("naturalearth", URLS[name], as_json=True)
    out = []
    for feat in fc["features"]:
        g = feat.get("geometry")
        if not g:
            continue
        geom = shape(g)
        if not geom.is_valid:
            geom = geom.buffer(0)
        if geom.is_empty:
            continue
        # explode multipolygons so the STRtree gets tight boxes
        parts = list(geom.geoms) if hasattr(geom, "geoms") else [geom]
        for p in parts:
            out.append((p, {k.lower(): v for k, v in (feat.get("properties") or {}).items()}))
    return out


def cell_polygon(c):
    """Hexagon as (lng, lat) polygon; unwraps cells crossing the antimeridian to lng > 180."""
    ring = [(lng, lat) for lat, lng in h3.cell_to_boundary(c)]
    lngs = [p[0] for p in ring]
    crosses = max(lngs) - min(lngs) > 180
    if crosses:
        ring = [(lng + 360 if lng < 0 else lng, lat) for lng, lat in ring]
    return Polygon(ring), crosses


def band(lat):
    a = abs(lat)
    for lo, hi, code in BANDS:
        if lo <= a < hi:
            return code
    return "t"


def main():
    t0 = time.time()
    land = [g for g, _ in load("land")]
    glac = [g for g, _ in load("glaciated")]
    regions = load("regions")
    cla = Counter(p.get("featurecla") for _, p in regions)
    print("regions featurecla:", dict(cla.most_common()))
    mtn = [g for g, p in regions if p.get("featurecla") == "Range/mtn"]
    desert = [g for g, p in regions if p.get("featurecla") == "Desert"]
    tundra = [g for g, p in regions if p.get("featurecla") == "Tundra"]
    print(f"polygons: land={len(land)} glaciated={len(glac)} mtn={len(mtn)} desert={len(desert)} tundra={len(tundra)}")

    cells = sorted(c for base in h3.get_res0_cells() for c in h3.cell_to_children(base, RES))
    centers = np.array([h3.cell_to_latlng(c) for c in cells])  # (lat, lng)
    pts = shapely.points(centers[:, 1], centers[:, 0])
    print(f"{len(cells)} res-{RES} cells")

    land_tree = STRtree(land)
    shapely.prepare(land)
    on_land = np.zeros(len(cells), bool)
    idx_pt, _ = land_tree.query(pts, predicate="intersects")
    on_land[np.unique(idx_pt)] = True
    n_center = int(on_land.sum())

    # small islands / coastal cells: hexagon overlaps land by >= MIN_SHARE of its area
    n_share = 0
    for i in np.where(~on_land)[0]:
        poly, crosses = cell_polygon(cells[i])
        cands = list(land_tree.query(poly))
        area_land = sum(poly.intersection(land[j]).area for j in cands) if cands else 0.0
        if crosses:  # also test the copy shifted back by 360 against land west of 180
            shifted = shapely.affinity.translate(poly, xoff=-360)
            area_land += sum(shifted.intersection(land[j]).area for j in land_tree.query(shifted))
        if area_land >= MIN_SHARE * poly.area:
            on_land[i] = True
            n_share += 1
    # every university's own cell is land, so cities never sit on a sea hex
    from build import select_universe  # same universe as build.py (top 3000 after merging duplicates)
    unis, _ = select_universe(read_json(INTERIM / "openalex.json"))
    index = {c: i for i, c in enumerate(cells)}
    n_uni = 0
    for u in unis:
        i = index[h3.latlng_to_cell(u["lat"], u["lng"], RES)]
        if not on_land[i]:
            on_land[i] = True
            n_uni += 1
    print(f"land cells: {n_center} by center + {n_share} by >= {MIN_SHARE:.0%} overlap + {n_uni} university cells")

    def contains_mask(geoms):
        m = np.zeros(len(cells), bool)
        if geoms:
            shapely.prepare(geoms)
            ii, _ = STRtree(geoms).query(pts, predicate="intersects")
            m[np.unique(ii)] = True
        return m

    m_glac, m_mtn, m_des, m_tun = (contains_mask(g) for g in (glac, mtn, desert, tundra))

    out = []
    for i in np.where(on_land)[0]:
        lat, lng = float(centers[i, 0]), float(centers[i, 1])
        if m_glac[i] or polar_snow(lat, lng):
            t = "s"
        elif m_mtn[i]:
            t = "m"
        elif m_des[i]:
            t = "d"
        elif abs(lat) >= 60 or m_tun[i]:
            t = "t"
        else:
            t = band(lat)
        out.append([cells[i], t])

    write_json(INTERIM / "grid.json", {"res": RES, "cells": out})
    rules = {
        "res": RES,
        "land": {
            "source": URLS["land"],
            "rule": f"cell center on land, or hexagon overlaps land by >= {MIN_SHARE:.0%} of its area (lon/lat-degree area ratio), "
                    f"or the cell holds one of the {N_UNIS} universities (forced land, {n_uni} cells)",
        },
        "terrain_order": "first matching rule wins: s, m, d, t, latitude band",
        "terrain": {
            "s": {"rule": "glaciated polygon contains cell center, or |lat| > 66 in Antarctica (lat < -66) or Greenland "
                          "(lat > 66, lng -58..-11, Iceland excluded)", "source": URLS["glaciated"]},
            "m": {"rule": "geography_regions polygon with featurecla 'Range/mtn' contains center", "source": URLS["regions"]},
            "d": {"rule": "geography_regions polygon with featurecla 'Desert' contains center", "source": URLS["regions"]},
            "t": {"rule": "|lat| >= 60 and not s (60-66, or beyond 66 outside Antarctica/Greenland), "
                          "or geography_regions featurecla 'Tundra' contains center", "source": URLS["regions"]},
            "bands": [{"abs_lat_from": lo, "abs_lat_to": hi, "code": c} for lo, hi, c in BANDS],
        },
        "caveat": ("Grassland/plains/forest come only from latitude bands: a coarse, honest proxy, "
                   "not a land-cover or biome map. Mountain/desert polygons are Natural Earth's named "
                   "physical regions (generalized outlines). 'Center' means the H3 cell center."),
        "license": "Natural Earth, public domain (https://www.naturalearthdata.com/about/terms-of-use/)",
        "counts": dict(Counter(t for _, t in out).most_common()),
        "total": len(out),
    }
    write_json(INTERIM / "grid_rules.json", rules, compact=False)
    print("terrain counts:", rules["counts"], "total", len(out))
    print(f"done in {time.time() - t0:.1f}s")


if __name__ == "__main__":
    import shapely.affinity  # noqa: F401
    main()
