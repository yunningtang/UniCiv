"""World Bank indicators per country + civilization names from Wikidata demonyms.

Outputs:
  data/interim/worldbank.json   keyed by ISO2
  pipeline/curated/civ_names.json   ISO2 -> {civ, source}
All HTTP goes through common.get_cached (cached under data/raw/).
"""
from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from common import CURATED, INTERIM, get_cached, write_json  # noqa: E402

WB = "https://api.worldbank.org/v2"
INDICATORS = {
    "tertiary_enrollment": "SE.TER.ENRR",
    "rd_pct_gdp": "GB.XPD.RSDV.GD.ZS",
    "gdp_pc_usd": "NY.GDP.PCAP.CD",
    "population": "SP.POP.TOTL",
}
SPARQL = "https://query.wikidata.org/sparql"
DEMONYM_QUERY = """
SELECT ?item ?iso ?dem ?rank ?dissolved WHERE {
  ?item wdt:P297 ?iso .
  OPTIONAL { ?item p:P1549 ?st . ?st ps:P1549 ?dem ; wikibase:rank ?rank .
             FILTER(LANG(?dem) = "en") }
  OPTIONAL { ?item wdt:P576 ?dissolved . }
}
"""


def wb_pages(path: str, params: dict) -> list:
    """Fetch all pages of a WB v2 endpoint; returns the concatenated row list."""
    rows, page = [], 1
    while True:
        p = dict(params, page=page)
        data = get_cached("worldbank", f"{WB}/{path}", p)
        if not isinstance(data, list) or len(data) < 2:
            raise RuntimeError(f"unexpected World Bank response for {path}: {str(data)[:200]}")
        meta, chunk = data[0], data[1] or []
        rows.extend(chunk)
        if page >= int(meta.get("pages", 1)):
            return rows
        page += 1


def countries() -> dict:
    out = {}
    for c in wb_pages("country", {"format": "json", "per_page": 400}):
        if (c.get("region") or {}).get("id") == "NA":
            continue  # aggregate
        iso2 = c.get("iso2Code")
        if not iso2 or len(iso2) != 2:
            continue
        out[iso2] = {"name": c["name"].strip(), "region": c["region"]["value"].strip(), "iso3": c.get("id")}
    return out


def latest(ind: str) -> dict:
    """ISO2 -> (value, year) of the latest non-null observation 2010..2025."""
    rows = wb_pages(f"country/all/indicator/{ind}",
                    {"format": "json", "per_page": 20000, "date": "2010:2025"})
    best: dict[str, tuple] = {}
    for r in rows:
        v = r.get("value")
        if v is None:
            continue
        iso2 = (r.get("country") or {}).get("id")
        try:
            year = int(r["date"])
        except (KeyError, ValueError):
            continue
        if iso2 and (iso2 not in best or year > best[iso2][1]):
            best[iso2] = (v, year)
    return best


ADJ_SUFFIXES = ("ish", "ese", "ian", "an", "i", "ic", "ch", "ine", "ss", "ek", "ai", "ao", "ot")


def _common_prefix(a: str, b: str) -> int:
    n = 0
    for x, y in zip(a.lower(), b.lower()):
        if x != y:
            break
        n += 1
    return n


def demonyms(names: dict) -> dict:
    """ISO2 -> (English demonym, QID) from Wikidata P1549, fetched with ONE SPARQL query.

    Wikidata often lists several English forms (Aussie/Australian, Briton/British, Dane/Danish).
    Selection rule, in order: current entity (no P576) > preferred rank > adjective-like suffix
    (-ish, -ese, -ian, -an, -i, -ic, ...) > longest common prefix with the World Bank country
    name > alphabetical. Plural forms (when the singular is listed) and lowercase-initial forms are dropped.
    """
    data = get_cached("wikidata_sparql", SPARQL, {"query": DEMONYM_QUERY, "format": "json"},
                      headers={"Accept": "application/sparql-results+json"}, min_interval=1.0)
    rank_order = {"http://wikiba.se/ontology#PreferredRank": 0,
                  "http://wikiba.se/ontology#NormalRank": 1,
                  "http://wikiba.se/ontology#DeprecatedRank": 9}
    raw: dict[str, list] = {}
    for b in data["results"]["bindings"]:
        if "dem" not in b:
            continue
        rank = rank_order.get(b.get("rank", {}).get("value"), 5)
        if rank >= 9:
            continue
        iso = b["iso"]["value"].upper()
        raw.setdefault(iso, []).append((1 if "dissolved" in b else 0, rank, b["dem"]["value"].strip(),
                                        b["item"]["value"].rsplit("/", 1)[-1]))
    out = {}
    for iso, rows in raw.items():
        forms = {r[2] for r in rows}
        cname = names.get(iso, "")
        best = None
        for dissolved, rank, dem, qid in rows:
            if (dem.endswith("s") and dem[:-1] in forms) or " people" in dem or not dem[:1].isupper():
                continue
            key = (dissolved, rank, 0 if dem.lower().endswith(ADJ_SUFFIXES) else 1,
                   -_common_prefix(dem, cname), dem)
            if best is None or key < best[0]:
                best = (key, dem, qid)
        if best:
            out[iso] = (best[1], best[2])
    return out


def main():
    cs = countries()
    print(f"World Bank countries (non-aggregate): {len(cs)}")
    vals = {}
    for field, ind in INDICATORS.items():
        vals[field] = latest(ind)
        n = sum(1 for k in cs if k in vals[field])
        print(f"  {ind:<20} {field:<20} {n}/{len(cs)} countries")

    dem = demonyms({k: c["name"] for k, c in cs.items()})
    civ_names, n_fallback = {}, 0
    for iso, c in sorted(cs.items()):
        if iso in dem:
            name, qid = dem[iso]
            civ_names[iso] = {"civ": name, "source": f"https://www.wikidata.org/wiki/{qid}#P1549"}
        else:
            n_fallback += 1
            civ_names[iso] = {"civ": c["name"], "source": f"https://api.worldbank.org/v2/country/{iso}?format=json",
                              "fallback": "country name (no English P1549 demonym on Wikidata)"}
    write_json(CURATED / "civ_names.json", civ_names, compact=False)
    print(f"civ_names.json: {len(civ_names)} rows, {n_fallback} fall back to country name")

    out = {}
    for iso, c in sorted(cs.items()):
        row = {"name": c["name"], "region": c["region"], "civ": civ_names[iso]["civ"]}
        years = {}
        for field in INDICATORS:
            v = vals[field].get(iso)
            row[field] = (int(v[0]) if field == "population" else round(float(v[0]), 3)) if v else None
            if v:
                years[field] = v[1]
        row["wb_year"] = years
        out[iso] = row
    write_json(INTERIM / "worldbank.json", out)
    print(f"worldbank.json: {len(out)} countries")


if __name__ == "__main__":
    main()
