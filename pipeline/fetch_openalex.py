"""Fetch the top OpenAlex education institutions (with coordinates) and the 26 OpenAlex fields.

Outputs:
  data/interim/openalex.json         the top >= 3000 institutions (type:education, has lat/lng; all fetched rows),
                                      sorted by works_count desc
  data/interim/openalex_fields.json  the 26 OpenAlex fields
  data/interim/openalex_images.json  {id: [image_thumbnail_url, image_url]} (Wikimedia Commons links OpenAlex
                                      takes from Wikidata), fetched as a separate select so the main cached pages stay valid

All HTTP goes through common.get_cached (cached under data/raw/openalex/); budget <= 60 requests.
Source: https://api.openalex.org (CC0).
"""
from __future__ import annotations

from collections import Counter

from common import INTERIM, REQUEST_COUNT, get_cached, short_id, write_json

API = "https://api.openalex.org"
SOURCE = "openalex"
BUDGET = 60
TARGET = 3000
SPARE = 50       # a few extra rows so build.py still has 3000 after merging duplicate records
SELECT = ",".join([
    "id", "ror", "display_name", "display_name_acronyms", "country_code", "geo", "homepage_url",
    "works_count", "cited_by_count", "summary_stats", "counts_by_year", "topics", "ids", "lineage",
])


def fetch_fields() -> list[dict]:
    data = get_cached(SOURCE, f"{API}/fields", {"per_page": 50}, budget=BUDGET)
    out = []
    for f in data["results"]:
        out.append({
            "id": short_id(f["id"]),
            "display_name": f["display_name"],
            "domain": (f.get("domain") or {}).get("display_name"),
            "works_count": f.get("works_count"),  # all OpenAlex works in this field (global)
        })
    out.sort(key=lambda f: int(f["id"]))
    return out


def convert(r: dict) -> dict | None:
    geo = r.get("geo") or {}
    lat, lng = geo.get("latitude"), geo.get("longitude")
    if lat is None or lng is None:
        return None
    ss = r.get("summary_stats") or {}
    ids = r.get("ids") or {}
    acr = r.get("display_name_acronyms") or []
    field_counts: Counter = Counter()
    for t in r.get("topics") or []:
        fid = short_id((t.get("field") or {}).get("id"))
        if fid:
            field_counts[fid] += t.get("count") or 0
    cby = sorted(
        ([c["year"], c.get("works_count", 0), c.get("oa_works_count", 0), c.get("cited_by_count", 0)]
         for c in r.get("counts_by_year") or []),
        key=lambda x: x[0],
    )
    return {
        "id": short_id(r["id"]),
        "name": r.get("display_name"),
        "acronym": acr[0] if acr else None,
        "country": geo.get("country_code") or r.get("country_code"),
        "city": geo.get("city"),
        "lat": lat,
        "lng": lng,
        "ror": short_id(r.get("ror")),
        "wikidata": short_id(ids.get("wikidata")),
        "homepage": r.get("homepage_url"),
        "works": r.get("works_count"),
        "cites": r.get("cited_by_count"),
        "h_index": ss.get("h_index"),
        "i10": ss.get("i10_index"),
        "mean_citedness_2y": ss.get("2yr_mean_citedness"),
        "counts_by_year": cby,
        "field_counts": dict(sorted(field_counts.items(), key=lambda kv: -kv[1])),
        # the institution's top topics as OpenAlex lists them: [field id, works count, topic name]
        "topics": [[short_id((t.get("field") or {}).get("id")), t.get("count") or 0, t.get("display_name")]
                   for t in r.get("topics") or []],
        "lineage": [short_id(x) for x in (r.get("lineage") or [])],
    }


def fetch_institutions() -> tuple[list[dict], int]:
    out: list[dict] = []
    seen: set[str] = set()
    skipped = 0
    # NOTE: OpenAlex now answers 401 "API key required for cursor paging" for cursor pages past
    # the first one. Basic page=N paging still works without a key for the first 10,000 results,
    # which covers 3000 rows (~16 pages). We never create or use an API key.
    page = 1
    max_pages = 10_000 // 200
    while page <= max_pages and len(out) < TARGET + SPARE:
        params = {
            "filter": "type:education",
            "sort": "works_count:desc",
            "per_page": 200,
            "select": SELECT,
            "page": page,
        }
        data = get_cached(SOURCE, f"{API}/institutions", params, budget=BUDGET)
        results = data.get("results") or []
        if not results:
            break
        for r in results:
            row = convert(r)
            if row is None:
                skipped += 1
                continue
            if row["id"] in seen:
                continue
            seen.add(row["id"])
            out.append(row)
        page += 1
    out.sort(key=lambda x: -(x["works"] or 0))
    # keep every fetched row (the last page runs past TARGET): build.py takes the top 3000 after
    # merging duplicate records, so it needs a few spare rows
    return out, skipped


IMAGE_SELECT = "id,image_url,image_thumbnail_url"


def fetch_images(ids: list[str]) -> dict:
    """{id: [thumb, url]} for our institutions: the same pages as fetch_institutions with a tiny select, then
    any id not found there (ranking drift since the main fetch) by an openalex filter in batches of 50."""
    out: dict = {}
    want = set(ids)
    n_pages = (len(ids) + 199) // 200 + 1
    for page in range(1, n_pages + 1):
        data = get_cached(SOURCE, f"{API}/institutions", {"filter": "type:education", "sort": "works_count:desc",
                          "per_page": 200, "select": IMAGE_SELECT, "page": page}, budget=BUDGET)
        for r in data.get("results") or []:
            i = short_id(r["id"])
            if i in want:
                out[i] = [r.get("image_thumbnail_url"), r.get("image_url")]
    missing = sorted(want - set(out))
    for k in range(0, len(missing), 50):
        chunk = missing[k:k + 50]
        data = get_cached(SOURCE, f"{API}/institutions", {"filter": "openalex:" + "|".join(chunk),
                          "per_page": 50, "select": IMAGE_SELECT}, budget=BUDGET)
        for r in data.get("results") or []:
            out[short_id(r["id"])] = [r.get("image_thumbnail_url"), r.get("image_url")]
    return out


def main() -> None:
    fields = fetch_fields()
    write_json(INTERIM / "openalex_fields.json", fields, compact=False)
    insts, skipped = fetch_institutions()
    write_json(INTERIM / "openalex.json", insts)
    images = fetch_images([i["id"] for i in insts])
    write_json(INTERIM / "openalex_images.json", images)
    print(f"images: {sum(1 for v in images.values() if v[0] or v[1])}/{len(insts)} institutions with an OpenAlex image")

    countries = Counter(i["country"] for i in insts)
    print(f"fields: {len(fields)}")
    print(f"institutions: {len(insts)} (skipped without coordinates: {skipped})")
    print(f"countries covered: {len(countries)}; top: {countries.most_common(8)}")
    print(f"with wikidata QID: {sum(1 for i in insts if i['wikidata'])}")
    print(f"with ror: {sum(1 for i in insts if i['ror'])}; with field_counts: "
          f"{sum(1 for i in insts if i['field_counts'])}; missing city: {sum(1 for i in insts if not i['city'])}")
    if insts:
        print(f"works range: {insts[0]['works']} .. {insts[-1]['works']}")
    print("top 10:")
    for i in insts[:10]:
        print(f"  {i['works']:>9}  {i['name']} ({i['country']})")
    print(f"network requests this run: {REQUEST_COUNT.get(SOURCE, 0)}")


if __name__ == "__main__":
    main()
