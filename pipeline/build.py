"""Merge the per-source interim files into the site's web/data/*.json (contract: SPEC.md).

Inputs
  data/interim/openalex.json, openalex_images.json, wikidata.json, wikidata_zh.json, laureates.json,
  worldbank.json, grid.json, grid_rules.json
  data/raw/openalex/*.json          (cached OpenAlex pages; used to re-derive field counts per topic)
  pipeline/curated/alliances.json, fields_meta.json, civ_names.json, zh.json (hand-written Chinese texts)
Outputs
  web/data/universities.json, countries.json, grid.json, fields.json, alliances.json, people.json,
  wonders.json, meta.json

Every rule used to turn numbers into game concepts is written down in RULES below and copied
into meta.json["rules"], so the site's "?" panel and the README can show it verbatim.
The only network request this script may make is one cached Wikidata SPARQL query for the
names / demonyms of countries that the World Bank list does not have (e.g. TW, RE).
"""
from __future__ import annotations

import datetime
import math
import re
import statistics
from collections import Counter, defaultdict

import h3

from common import CURATED, INTERIM, WEB_DATA, cache_date, get_cached, read_json, short_id, write_json

try:  # Wikidata's zh fallback chain sometimes yields traditional characters; the site's Chinese UI is simplified
    from opencc import OpenCC
    _T2S = OpenCC("t2s")
except ImportError:  # pip install opencc-python-reimplemented
    _T2S = None


def s2(text):
    """Traditional -> simplified Chinese (no-op without opencc or for None)."""
    return _T2S.convert(text) if (text and _T2S) else text

BUILT = datetime.date.today().isoformat()   # build date stamped into meta.json
# OpenAlex counts_by_year includes the (partial) year the data was retrieved in; the year before is the
# last complete one. Taken from the cache date, so an offline re-run from the cache keeps the same windows.
DATA_YEAR = int((cache_date("openalex") or BUILT)[:4])
LAST_COMPLETE_YEAR = DATA_YEAR - 1
# share of DATA_YEAR elapsed when the data was retrieved; used to annualise the partial year's works
_d = datetime.date.fromisoformat(cache_date("openalex") or BUILT)
DATA_YEAR_FRACTION = max(0.05, (_d - datetime.date(_d.year, 1, 1)).days / 365)
RES = 3
N = 3000

# Field ids used for the culture bonus (OpenAlex: Arts and Humanities, Social Sciences)
CULTURE_FIELDS = ("12", "33")
TIER_CUTS = [(0.02, 1), (0.10, 2), (0.25, 3), (0.50, 4), (1.01, 5)]
GROWTH_MIN_BASE = 500          # growth is null if the earlier 3-year window has fewer works
DISTRICT_MIN_RCA = 1.2
DISTRICT_MIN_SHARE = 0.02
ARTIFACT_MIN_WORKS = 100_000
ARTIFACT_TOPIC_SHARE = 0.20
ADJ_RING = 6
SPIKE_FACTOR = 1.6             # a run of years above 1.6x both neighbouring years ...
SPIKE_MIN_EXCESS = 1000        # ... and by more than 1000 works is a bulk-deposit spike
SPIKE_MAX_RUN = 4
SPIKE_FIRST_YEAR = 2012
CULTURE_AGE_CAP = DATA_YEAR - 1088  # the age of Bologna's traditional founding date
SYSTEM_RE = re.compile(r"\bSystem$")
N_FIXED_COLOURS = 12           # the largest civilizations (the 12 in the legend) get distinct palette colours first

RULES = {
    "universe": f"Top {N} OpenAlex institutions with type education, sorted by works_count, that have coordinates. "
                "When OpenAlex lists the same university twice (same name, one record in the other's lineage), only the record with more works is kept.",
    "h3": f"Each university sits in the H3 resolution-{RES} cell of its OpenAlex coordinates; that cell always counts as land.",
    "works_adj": "Works minus the excess of bulk-deposit spike years (each spike year counted as the mean of its two neighbouring years).",
    "rank": "Rank by spike-adjusted works (works_adj) among the 3000 (1 = most works).",
    "tier": "Tier by rank: 1 = top 2%, 2 = top 10%, 3 = top 25%, 4 = top 50%, 5 = the rest. "
            "Territory: tier 1 claims a 2-ring of cells, tiers 2-3 a 1-ring, others only their own cell.",
    "spike_years": f"A run of 1-{SPIKE_MAX_RUN} consecutive years ({SPIKE_FIRST_YEAR}-{LAST_COMPLETE_YEAR}) whose works all exceed {SPIKE_FACTOR}x "
                   f"the larger of the two neighbouring years (and by more than {SPIKE_MIN_EXCESS}) is a bulk-deposit spike (e.g. datasets). "
                   f"Smooth growth never qualifies, because the following year is as large ({DATA_YEAR} works are annualised). Spike years are left out of oa_share and growth and flagged in spike_years.",
    "oa_share": f"Open-access works / works over {LAST_COMPLETE_YEAR - 4}-{LAST_COMPLETE_YEAR} (OpenAlex counts_by_year), spike years left out.",
    "growth": f"Mean yearly works {LAST_COMPLETE_YEAR - 2}-{LAST_COMPLETE_YEAR} divided by mean yearly works {LAST_COMPLETE_YEAR - 5}-{LAST_COMPLETE_YEAR - 3}, "
              f"spike years left out (at least 2 valid years per window); null if the earlier window averages fewer than {GROWTH_MIN_BASE // 3} works a year.",
    "works_by_year": f"Works per year {LAST_COMPLETE_YEAR - 9}-{LAST_COMPLETE_YEAR} ({DATA_YEAR} is incomplete and left out).",
    "fields": "Estimated share of each OpenAlex field in the institution's works. OpenAlex lists only the top topics "
              "(usually 25) with their works counts, which cover about a third of a typical institution's works; the field counts "
              "of those topics are kept, and the remaining works (works - listed topic counts) are spread over the fields in "
              "proportion to OpenAlex's global field totals (a smoothing prior). Shares sum to 1. "
              f"For institutions with at least {ARTIFACT_MIN_WORKS:,} works, a single topic counting more than "
              f"{int(ARTIFACT_TOPIC_SHARE * 100)}% of all works is treated as an indexing artifact and dropped.",
    "global_field_share": "Field share of the pooled (estimated) field counts of all 3000 universities.",
    "districts": f"Up to 3 fields with RCA = share / global share >= {DISTRICT_MIN_RCA} and share >= {int(DISTRICT_MIN_SHARE * 100)}%, "
                 "ordered by share x ln(RCA), so a large field that is clearly over-represented beats a tiny field with a large ratio.",
    "system": "Records whose OpenAlex name ends in 'System' (e.g. The University of Texas System) are administrative parents of "
              "campuses that are also on the map; they are kept as cities but cannot hold wonders or be a capital.",
    "homepage": "Homepage URL from OpenAlex, kept only if it starts with http:// or https://.",
    "country_name": "Display name: the shorter of the World Bank name and the Wikidata English label, avoiding forms with a comma "
                    "(e.g. 'Korea, Rep.' -> 'South Korea'); the World Bank name is kept as wb_name.",
    "yields": {
        "science": "Citations (OpenAlex cited_by_count), log10 scaled linearly from the minimum (0) to the maximum (99) among the 3000.",
        "production": "Spike-adjusted works (works_adj), log10 scaled from the minimum (0) to the maximum (99) among the 3000.",
        "gold": "Endowment in USD (Wikidata P6589, USD only), log10 scaled 1..99 between the smallest and largest known values; 0 if unknown.",
        "food": "Students (Wikidata P2196, values under 100 or with a fractional part dropped as decimal-separator slips), "
                "log10 scaled 1..99 between the smallest and largest known values; 0 if unknown.",
        "culture": f"round(70 x min(age, {CULTURE_AGE_CAP}) / {CULTURE_AGE_CAP}) with age = {DATA_YEAR} - founded (0 if unknown), "
                   "plus round(29 x min(1, (Arts and Humanities + Social Sciences share) / 0.5)).",
        "faith": "8 if a religious affiliation is recorded on Wikidata (P140), else 0.",
    },
    "laureates": "Nobel, Turing and Fields laureates linked to the university on Wikidata as alumni (P69) or faculty (P108), "
                 "including one hop from sub-units (P361/P749) that are not themselves among the 3000; one count per person per award.",
    "great_people": "Up to 12 laureates, newest award first.",
    "capital": "The capital of a civilization is its university with the most spike-adjusted works (system records excluded).",
    "country_laureates": "Distinct laureates (person and award) across the civilization's universities.",
    "country_color": f"The {N_FIXED_COLOURS} civilizations with the most universities each get their own palette colour (none of the very light ones), "
                     "chosen greedily to differ most from already coloured neighbours; the rest use greedy graph colouring: civilizations "
                     "whose territories touch, or come within 6 H3 cells, get the most different palette colour available.",
    # ---- v2
    "rank_country": f"Rank by spike-adjusted works among the universities of the same country; n_country is the country's number of universities among the {N}.",
    "rank_cites": f"Global ranks among the {N} by citations (rank_cites) and by h-index (rank_h).",
    "cites_per_work": "Citations / works (OpenAlex, all years).",
    "oa_by_year": f"Open-access share of works per year {LAST_COMPLETE_YEAR - 9}-{LAST_COMPLETE_YEAR}; null in spike years.",
    "cites_by_year": f"Citations received per year {LAST_COMPLETE_YEAR - 9}-{LAST_COMPLETE_YEAR} (OpenAlex counts_by_year).",
    "similar": "The 6 universities with the most similar field profile (cosine similarity of field shares) among those within 0.5 log10 "
               "(about 3.2x) of its spike-adjusted works; universities of every country count equally; system records excluded.",
    "image": "Logo priority: Wikidata logo (P154, else seal P158, else coat of arms P94) > OpenAlex image (from Wikimedia Commons) > Wikidata image (P18, often a campus photo); "
             "images are thumbnails linked from Wikimedia Commons. image_kind: 'logo' for P154/P158/P94; for the OpenAlex image 'photo' if it is the "
             "Wikidata P18 file, else 'logo' if it is an SVG or its file name has a logo word (logo, seal, crest, emblem, coat of arms, shield...), else 'photo'.",
    "motto": "Motto from Wikidata P1451, Chinese preferred, then English, then any language; motto_lang is its language code.",
    "names_zh": "Chinese names are Wikidata Chinese labels, fallback zh-cn > zh-hans > zh > zh-hant > zh-tw > zh-hk; a traditional-only label is kept; "
                "without a Chinese label the English name is shown.",
    "country_fields": "Country field shares: the universities' field shares weighted by their spike-adjusted works; districts by the same rule as universities (RCA vs the world).",
    "country_oa": "Country open-access share and citations per work pool the universities (sum of OA works / sum of works; sum of citations / sum of works).",
    "country_ranks": "Ranks among countries by works, citations, laureates and number of universities (1 = most).",
    "founded_by_decade": "Histogram of the country's universities by founding decade, known founding years only.",
    "people": f"people.json lists every laureate linked to one of the {N}: names (en/zh), awards, the specific prize, award years and universities.",
}
RISING_FROM = 1990
SIMILAR_N = 6
SIMILAR_LOG_WINDOW = 0.5


# ---------------------------------------------------------------------------- helpers

def r3(x):
    return None if x is None else round(float(x), 3)


def log_scale(v, lo, hi, out_lo=0, out_hi=99):
    if v is None or v <= 0 or lo is None or hi is None or hi <= lo:
        return 0
    t = (math.log10(v) - math.log10(lo)) / (math.log10(hi) - math.log10(lo))
    return int(round(out_lo + (out_hi - out_lo) * max(0.0, min(1.0, t))))


def spike_years(cby: dict) -> dict:
    """Bulk-deposit spikes: {year: baseline}. A run of 1..SPIKE_MAX_RUN consecutive years whose works all exceed
    SPIKE_FACTOR x the larger neighbouring year (and by more than SPIKE_MIN_EXCESS). The baseline of a spike year
    is the mean of the two neighbours. The right neighbour of the last complete year is the current, partial year,
    annualised by the share of the year elapsed at retrieval."""
    w = {y: v[0] for y, v in cby.items()}
    if DATA_YEAR in w:
        w[DATA_YEAR] = w[DATA_YEAR] / DATA_YEAR_FRACTION  # partial year, annualised
    out = {}
    for run in range(1, SPIKE_MAX_RUN + 1):
        for a in range(SPIKE_FIRST_YEAR, LAST_COMPLETE_YEAR - run + 2):
            b = a + run - 1
            if a - 1 not in w or b + 1 not in w or any(y not in w for y in range(a, b + 1)):
                continue
            if any(y in out for y in range(a, b + 1)):
                continue
            ref = max(w[a - 1], w[b + 1])
            low = min(w[y] for y in range(a, b + 1))
            if low > SPIKE_FACTOR * ref and low - ref > SPIKE_MIN_EXCESS:
                base = (w[a - 1] + w[b + 1]) / 2
                for y in range(a, b + 1):
                    out[y] = base
    return out


def field_counts_for(inst: dict, dropped: list) -> dict:
    """Field -> summed works counts of the institution's listed top topics (artifact topics dropped)."""
    works = inst.get("works") or 0
    fc = Counter()
    for fid, c, name in inst.get("topics") or []:
        if not fid:
            continue
        if works >= ARTIFACT_MIN_WORKS and c > ARTIFACT_TOPIC_SHARE * works:
            dropped.append((inst["name"], name, c, works))
            continue
        fc[fid] += c
    return dict(fc)


def filled_field_counts(fc: dict, works: int, prior: dict) -> tuple[dict, float]:
    """Listed topic counts plus the unlisted works spread by the global prior; returns (counts, total)."""
    listed = sum(fc.values())
    total = max(works or 0, listed)
    rest = total - listed
    return {f: fc.get(f, 0) + rest * p for f, p in prior.items()}, total


def select_universe(oa: list) -> tuple[list, list]:
    """Top N by works, dropping the smaller record of same-name pairs where one is in the other's lineage."""
    norm = lambda s: "".join(ch for ch in (s or "").lower() if ch.isalnum())
    rows = sorted(oa, key=lambda r: -(r.get("works") or 0))
    by_id = {r["id"]: r for r in rows}
    drop = set()
    for r in rows:
        for pid in r.get("lineage") or []:
            p = by_id.get(pid)
            if p is not None and pid != r["id"] and norm(p["name"]) == norm(r["name"]):
                drop.add(min((r, p), key=lambda x: (x.get("works") or 0, x["id"]))["id"])
    kept = [r for r in rows if r["id"] not in drop]
    return kept[:N], [by_id[i] for i in sorted(drop)]


def safe_url(u):
    return u if isinstance(u, str) and re.match(r"^https?://", u, re.I) else None


def wikidata_country_labels(codes: list[str]) -> dict:
    """ISO2 -> list of English labels of current countries/territories with that ISO code (Wikidata P297)."""
    values = " ".join(f'"{c}"' for c in sorted(codes))
    q = f"""SELECT ?c ?iso ?label WHERE {{
      VALUES ?iso {{ {values} }}
      ?c wdt:P297 ?iso . FILTER NOT EXISTS {{ ?c wdt:P576 ?end }}
      ?c rdfs:label ?label FILTER(LANG(?label) = "en")
    }}"""
    data = get_cached("wikidata_build", "https://query.wikidata.org/sparql",
                      {"query": q, "format": "json"}, min_interval=1.1,
                      headers={"Accept": "application/sparql-results+json"})
    out = defaultdict(list)
    for b in data["results"]["bindings"]:
        out[b["iso"]["value"]].append((b["label"]["value"], short_id(b["c"]["value"])))
    return out


def short_name(wb_name: str | None, labels: list) -> tuple[str, str | None]:
    """Shortest comma-free name among the World Bank name and the Wikidata labels -> (name, wikidata qid or None)."""
    cands = ([(wb_name, None)] if wb_name else []) + list(labels)
    if not cands:
        return None, None
    return min(cands, key=lambda c: ("," in c[0], len(c[0]), c[1] is not None, c[0]))


def missing_country_names(codes: list[str]) -> dict:
    """ISO2 -> {name, civ, source} from Wikidata for codes not in the World Bank list."""
    if not codes:
        return {}
    values = " ".join(f'"{c}"' for c in sorted(codes))
    q = f"""SELECT ?c ?iso ?label (GROUP_CONCAT(DISTINCT ?dem; separator="|") AS ?demonym) WHERE {{
      VALUES ?iso {{ {values} }}
      ?c wdt:P297 ?iso . FILTER NOT EXISTS {{ ?c wdt:P576 ?end }}
      ?c rdfs:label ?label FILTER(LANG(?label) = "en")
      OPTIONAL {{ ?c wdt:P1549 ?dem FILTER(LANG(?dem) = "en") }}
    }} GROUP BY ?c ?iso ?label"""
    data = get_cached("wikidata_build", "https://query.wikidata.org/sparql",
                      {"query": q, "format": "json"}, min_interval=1.1,
                      headers={"Accept": "application/sparql-results+json"})
    out = {}
    for b in data["results"]["bindings"]:
        iso = b["iso"]["value"]
        qid = short_id(b["c"]["value"])
        label = b["label"]["value"]
        dems = [d for d in (b.get("demonym") or {}).get("value", "").split("|") if d]
        # prefer an adjective-like form that differs from the country name (same idea as fetch_worldbank)
        dems.sort(key=lambda d: (d == label, not d.endswith(("ese", "ian", "an", "ish", "i", "ic")), d))
        out[iso] = {"name": label, "civ": dems[0] if dems else label,
                    "source": f"https://www.wikidata.org/wiki/{qid}"}
    return out


# Design palette (not data): 18 well-separated hues, mid-light so they read on the dark map.
PALETTE = ["#e6194b", "#3cb44b", "#ffe119", "#4363d8", "#f58231", "#42d4f4", "#f032e6", "#bfef45",
           "#fabed4", "#469990", "#dcbeff", "#c38d4f", "#fffac8", "#aaffc3", "#a9a9f5", "#ff8c69",
           "#7fb3ff", "#d4a017"]


# Design colours for the alliance lens (not data), in alliances.json order.
ALLIANCE_COLORS = [[46, 139, 87], [200, 60, 80], [230, 80, 70], [255, 200, 40], [220, 40, 40], [70, 120, 230],
                   [60, 110, 200], [0, 190, 200], [190, 90, 230], [240, 140, 50]]


LOGO_WORDS = re.compile(r"logo|seal|crest|emblem|coat|arms|shield|wordmark|insignia|badge|escudo|wappen|siegel|brasão|blason|标|徽", re.I)


def _commons_file(url):
    import urllib.parse
    if not url:
        return None
    tail = url.split("/file/")[-1] if "/file/" in url else url.split("FilePath/")[-1]
    return urllib.parse.unquote(tail.split("&")[0].split("?")[0]).replace(" ", "_").lower()


def oa_image_kind(oa_url, wd_photo):
    """OpenAlex copies a Wikidata image without saying which: the P18 photo -> 'photo'; otherwise an SVG or a
    file name with a logo word -> 'logo', else 'photo'."""
    f = _commons_file(oa_url) or ""
    if wd_photo and f == _commons_file(wd_photo):
        return "photo"
    return "logo" if f.endswith(".svg") or LOGO_WORDS.search(f) else "photo"


def fmt(template, params):
    """Fill a hand-written zh template from curated/zh.json with the numbers the English text uses."""
    if isinstance(template, dict):
        return {k: fmt(v, params) for k, v in template.items()}
    return template.format(**params) if isinstance(template, str) else template


def palette():
    return [[int(h[i:i + 2], 16) for i in (1, 3, 5)] for h in PALETTE]


def cdist(a, b):
    """'redmean' perceptual RGB distance."""
    rm = (a[0] + b[0]) / 2
    dr, dg, db = a[0] - b[0], a[1] - b[1], a[2] - b[2]
    return math.sqrt((2 + rm / 256) * dr * dr + 4 * dg * dg + (2 + (255 - rm) / 256) * db * db)


def k_for_tier(t):
    return 2 if t == 1 else 1 if t in (2, 3) else 0


# ---------------------------------------------------------------------------- build

def main():
    import sys
    sys.stdout.reconfigure(encoding="utf-8")
    oa = read_json(INTERIM / "openalex.json")
    wd = read_json(INTERIM / "wikidata.json")
    wb = read_json(INTERIM / "worldbank.json")
    grid = read_json(INTERIM / "grid.json")
    grid_rules = read_json(INTERIM / "grid_rules.json")
    oa_fields = read_json(INTERIM / "openalex_fields.json")
    alliances_cur = read_json(CURATED / "alliances.json")
    fields_meta = read_json(CURATED / "fields_meta.json")
    civ_names = read_json(CURATED / "civ_names.json")
    zh = read_json(CURATED / "zh.json")
    wdzh = read_json(INTERIM / "wikidata_zh.json")
    laur_people = read_json(INTERIM / "laureates.json")
    oa_images = read_json(INTERIM / "openalex_images.json")

    oa, deduped = select_universe(oa)
    land = {h for h, _ in grid["cells"]}
    dropped_topics: list = []

    # --- spikes and spike-adjusted works (rank, tier, production, capital and tie-breaks use works_adj)
    spikes_of, works_adj = {}, {}
    for r in oa:
        cby = {y: (wk, oaw, c) for y, wk, oaw, c in r.get("counts_by_year") or []}
        sp = spike_years(cby)
        spikes_of[r["id"]] = sp
        excess = sum(cby[y][0] - base for y, base in sp.items())
        works_adj[r["id"]] = int(round((r.get("works") or 0) - excess))
    oa.sort(key=lambda r: (-works_adj[r["id"]], -(r.get("works") or 0), r["id"]))

    # --- fields / global share: listed topic counts + unlisted works spread by OpenAlex's global field totals
    field_ids = [f["id"] for f in oa_fields]
    tot_global = sum(f.get("works_count") or 0 for f in oa_fields)
    prior = {f["id"]: (f.get("works_count") or 0) / tot_global for f in oa_fields}
    fcs, ftot = {}, {}
    listed_cover = []
    for r in oa:
        fc = field_counts_for(r, dropped_topics)
        listed_cover.append(sum(fc.values()) / max(1, r.get("works") or 1))
        fcs[r["id"]], ftot[r["id"]] = filled_field_counts(fc, r.get("works") or 0, prior)
    pooled = Counter()
    for fc in fcs.values():
        pooled.update(fc)
    total_pooled = sum(pooled.values())
    global_share = {f: round(pooled.get(f, 0) / total_pooled, 4) for f in field_ids}

    # --- scales for yields
    def rng(vals):
        vals = [v for v in vals if v and v > 0]
        return (min(vals), max(vals)) if vals else (None, None)

    cites_lo, cites_hi = rng(r.get("cites") for r in oa)
    works_lo, works_hi = rng(works_adj.values())
    wdv = [wd.get(r.get("wikidata") or "", {}) for r in oa]
    end_lo, end_hi = rng(e.get("endowment_usd") for e in wdv)
    stu_lo, stu_hi = rng(e.get("students") for e in wdv)

    unis = []
    n_spiky = 0
    for i, r in enumerate(oa):
        rank = i + 1
        w = wd.get(r.get("wikidata") or "", {}) if r.get("wikidata") else {}
        cby = {y: (wk, oaw, c) for y, wk, oaw, c in r.get("counts_by_year") or []}
        L = LAST_COMPLETE_YEAR
        spikes = spikes_of[r["id"]]
        valid = lambda a, b: [y for y in range(a, b + 1) if y in cby and y not in spikes]
        v5 = valid(L - 4, L) or [y for y in range(L - 4, L + 1) if y in cby]
        w5 = sum(cby[y][0] for y in v5)
        oa_share = round(sum(cby[y][1] for y in v5) / w5, 3) if w5 else None
        vb, vr = valid(L - 5, L - 3), valid(L - 2, L)
        growth = None
        if len(vb) >= 2 and len(vr) >= 2:
            base = sum(cby[y][0] for y in vb) / len(vb)
            recent = sum(cby[y][0] for y in vr) / len(vr)
            if base * 3 >= GROWTH_MIN_BASE:
                growth = round(recent / base, 3)
        works_by_year = [[y, cby.get(y, (0, 0, 0))[0]] for y in range(L - 9, L + 1)]
        n_spiky += bool(spikes)

        fc, tot = fcs[r["id"]], ftot[r["id"]]
        shares = {f: c / tot for f, c in fc.items()} if tot else {}
        districts = []
        for f, s in shares.items():
            g = global_share.get(f) or 0
            if g and s >= DISTRICT_MIN_SHARE and s / g >= DISTRICT_MIN_RCA:
                districts.append({"field": f, "rca": round(s / g, 2), "_key": s * math.log(s / g)})
        districts.sort(key=lambda d: -d["_key"])
        districts = [{"field": d["field"], "rca": d["rca"]} for d in districts[:3]]
        fields_out = {f: round(s, 3) for f, s in sorted(shares.items(), key=lambda kv: -kv[1]) if round(s, 3) > 0}

        frac = rank / len(oa)
        tier = next(t for cut, t in TIER_CUTS if frac <= cut)

        founded = w.get("founded")
        age = max(0, DATA_YEAR - founded) if founded is not None else 0
        hum = sum(shares.get(f, 0) for f in CULTURE_FIELDS)
        culture = int(round(70 * min(age, CULTURE_AGE_CAP) / CULTURE_AGE_CAP)) + int(round(29 * min(1.0, hum / 0.5)))
        yields = {
            "science": log_scale(r.get("cites"), cites_lo, cites_hi),
            "production": log_scale(works_adj[r["id"]], works_lo, works_hi),
            "gold": log_scale(w.get("endowment_usd"), end_lo, end_hi, 1, 99),
            "food": log_scale(w.get("students"), stu_lo, stu_hi, 1, 99),
            "culture": min(99, culture),
            "faith": 8 if w.get("religion") else 0,
        }
        lc = w.get("laureate_counts") or {}
        gp = [{"name": l["name"], "award": l["award"], "year": l.get("year"), "rel": l.get("rel"), "id": l.get("wikidata")}
              for l in (w.get("laureates") or [])[:12]]
        # ---- v2 per-university extras
        z = wdzh["unis"].get(r.get("wikidata") or "", {})
        oai = oa_images.get(r["id"]) or [None, None]
        if z.get("logo"):
            image, image_kind = z["logo"], "logo"
        elif oai[0] or oai[1]:
            image, image_kind = oai[0] or oai[1], oa_image_kind(oai[1] or oai[0], z.get("photo"))
        elif z.get("photo"):
            image, image_kind = z["photo"], "photo"
        else:
            image, image_kind = None, None
        oa_by_year = [[y, (None if (y in spikes or not cby.get(y, (0,))[0]) else round(cby[y][1] / cby[y][0], 3))]
                      for y in range(L - 9, L + 1)]
        cites_by_year = [[y, cby.get(y, (0, 0, 0))[2]] for y in range(L - 9, L + 1)]
        lids = []
        for l in w.get("laureates") or []:
            if l.get("wikidata") and l["wikidata"] not in lids:
                lids.append(l["wikidata"])
        motto_lang = z.get("motto_lang")
        v2 = {"name_zh": s2(z.get("name_zh")), "desc_zh": s2(z.get("desc_zh")), "desc_en": z.get("desc_en"),
              "image": image, "image_kind": image_kind,
              "motto": s2(z.get("motto")) if (motto_lang or "").startswith("zh") else z.get("motto"), "motto_lang": motto_lang,
              "cites_per_work": round(r["cites"] / r["works"], 1) if r.get("cites") is not None and r.get("works") else None,
              "oa_by_year": oa_by_year, "cites_by_year": cites_by_year, "laureate_ids": lids,
              "_oa5": (sum(cby[y][1] for y in v5), w5)}
        unis.append({
            "id": r["id"], "rank": rank, "name": r["name"], "acronym": r.get("acronym"),
            "country": r.get("country"), "city": r.get("city"),
            "lat": round(r["lat"], 5), "lng": round(r["lng"], 5),
            "h3": h3.latlng_to_cell(r["lat"], r["lng"], RES),
            "ror": r.get("ror"), "wikidata": r.get("wikidata"), "homepage": safe_url(r.get("homepage")),
            "founded": founded,
            "works": r.get("works"), "works_adj": works_adj[r["id"]], "cites": r.get("cites"), "h_index": r.get("h_index"), "i10": r.get("i10"),
            "mean_citedness_2y": r3(r.get("mean_citedness_2y")),
            "oa_share": oa_share, "growth": growth, "works_by_year": works_by_year,
            **({"spike_years": sorted(y for y in spikes if L - 9 <= y <= L)} if any(L - 9 <= y <= L for y in spikes) else {}),
            "students": w.get("students"), "staff": w.get("staff"), "endowment_usd": w.get("endowment_usd"),
            "religion": w.get("religion"),
            "laureates": {"nobel": lc.get("nobel", 0), "turing": lc.get("turing", 0), "fields": lc.get("fields", 0)},
            "great_people": gp,
            "fields": fields_out, "districts": districts,
            "alliances": [], "yields": yields, "wonders": [], "tier": tier,
            **({"system": True} if SYSTEM_RE.search(r["name"] or "") else {}),
            **v2,
            "_laureate_keys": [(l.get("wikidata") or l["name"], l["award"]) for l in (w.get("laureates") or [])],
        })
    by_id = {u["id"]: u for u in unis}

    # --- v2 ranks: within country, by citations, by h-index
    by_country = defaultdict(list)
    for u in unis:   # unis are in rank (works_adj) order
        by_country[u["country"]].append(u)
    for us in by_country.values():
        for k, u in enumerate(us):
            u["rank_country"], u["n_country"] = k + 1, len(us)
    for key, field in (("cites", "rank_cites"), ("h_index", "rank_h")):
        for k, u in enumerate(sorted(unis, key=lambda u: (-(u[key] or 0), u["rank"]))):
            u[field] = k + 1

    # --- v2 similar universities: cosine of field shares among those within SIMILAR_LOG_WINDOW log10 of works_adj
    import numpy as np
    M = np.array([[u["fields"].get(f, 0.0) for f in field_ids] for u in unis])
    M = M / np.maximum(np.linalg.norm(M, axis=1, keepdims=True), 1e-12)
    lw = np.log10(np.maximum(1, np.array([u["works_adj"] for u in unis], dtype=float)))
    is_sys = np.array([bool(u.get("system")) for u in unis])
    S = M @ M.T
    for k, u in enumerate(unis):
        ok = (np.abs(lw - lw[k]) <= SIMILAR_LOG_WINDOW) & ~is_sys
        ok[k] = False
        idx = np.where(ok)[0]
        best = idx[np.argsort(-S[k, idx], kind="stable")[:SIMILAR_N]]
        u["similar"] = [unis[j]["id"] for j in best]

    # --- alliances: curated ROR -> OpenAlex id
    by_ror = {u["ror"]: u for u in unis if u["ror"]}
    norm = lambda s: "".join(ch for ch in (s or "").lower() if ch.isalnum())
    by_name = {norm(u["name"]): u for u in unis}
    alliances = {}
    unresolved = []
    for aid, a in alliances_cur.items():
        members = []
        for m in a["members"]:
            u = by_ror.get(m.get("ror")) or by_name.get(norm(m.get("name")))
            if u is None:
                unresolved.append((aid, m.get("name"), m.get("ror")))
                continue
            if u["id"] not in members:
                members.append(u["id"])
                u["alliances"].append(aid)
        alliances[aid] = {"name": a["name"], "name_zh": (zh["alliances"].get(aid) or {}).get("name_zh"),
                          "color": ALLIANCE_COLORS[len(alliances) % len(ALLIANCE_COLORS)],
                          "country": a.get("country"), "source": a["source"],
                          "verified": a.get("verified", True), "members": members,
                          "curated_members": len(a["members"])}
        if a.get("checked_against"):
            alliances[aid]["checked_against"] = a["checked_against"]

    # --- wonders
    def top(key, n=10, pred=lambda u: True, asc=False):
        cand = [u for u in unis if key(u) is not None and pred(u) and not u.get("system")]
        if not asc:
            cand = [u for u in cand if key(u) > 0]
        cand.sort(key=lambda u: ((key(u) if asc else -key(u)), -u["works_adj"]))
        return [u["id"] for u in cand[:n]]

    wonders = {
        "oldest-active": {"name": "Studium Generale", "rule": "10 oldest founding years among the 3000 (Wikidata P571, earliest year; ties by spike-adjusted works)",
                          "members": top(lambda u: u["founded"], asc=True)},
        "most-nobel": {"name": "Hall of Laureates", "rule": "Top 10 by Nobel laureates, alumni or faculty, one count per person (Wikidata)",
                       "members": top(lambda u: u["laureates"]["nobel"])},
        "most-turing": {"name": "Analytical Engine", "rule": "Top 10 by Turing Award laureates, alumni or faculty (Wikidata)",
                        "members": top(lambda u: u["laureates"]["turing"])},
        "most-fields": {"name": "House of Proofs", "rule": "Top 10 by Fields Medal laureates, alumni or faculty (Wikidata)",
                        "members": top(lambda u: u["laureates"]["fields"])},
        "highest-h": {"name": "Great Library", "rule": "Top 10 by OpenAlex h-index",
                      "members": top(lambda u: u["h_index"])},
        "largest-endowment": {"name": "Colossus Treasury", "rule": "Top 10 by endowment in USD (Wikidata P6589, USD values only)",
                              "members": top(lambda u: u["endowment_usd"])},
        "fastest-growing": {"name": "Hanging Gardens", "rule": f"Top 10 by growth ({RULES['growth']}), works >= 5000",
                            "members": top(lambda u: u["growth"], pred=lambda u: u["works"] >= 5000)},
        "most-open": {"name": "Lighthouse of Alexandria", "rule": f"Top 10 by open-access share {LAST_COMPLETE_YEAR - 4}-{LAST_COMPLETE_YEAR}, works >= 20000",
                      "members": top(lambda u: u["oa_share"], pred=lambda u: u["works"] >= 20000)},
    }
    # --- v2: params for the zh templates, new wonders, zh names / rules
    L = LAST_COMPLETE_YEAR
    P = {"N": N, "RES": RES, "SPIKE_MAX_RUN": SPIKE_MAX_RUN, "SPIKE_FIRST_YEAR": SPIKE_FIRST_YEAR, "L": L,
         "L2": L - 2, "L3": L - 3, "L4": L - 4, "L5": L - 5, "L9": L - 9, "SPIKE_FACTOR": SPIKE_FACTOR,
         "SPIKE_MIN_EXCESS": SPIKE_MIN_EXCESS, "DATA_YEAR": DATA_YEAR, "GROWTH_MIN_YEAR": GROWTH_MIN_BASE // 3,
         "ARTIFACT_MIN_WORKS": f"{ARTIFACT_MIN_WORKS:,}", "ARTIFACT_PCT": int(ARTIFACT_TOPIC_SHARE * 100),
         "DISTRICT_MIN_RCA": DISTRICT_MIN_RCA, "DISTRICT_MIN_PCT": int(DISTRICT_MIN_SHARE * 100),
         "CULTURE_AGE_CAP": CULTURE_AGE_CAP, "N_FIXED_COLOURS": N_FIXED_COLOURS, "RISING_FROM": RISING_FROM,
         "median_cover": f"{statistics.median(listed_cover):.0%}", "n_dropped": len(dropped_topics), "n_spiky": n_spiky,
         "deduped": "、".join(f"{d['name']}（{d['id']}）" for d in deduped) or "无",
         "zh_uni_pct": f"{sum(1 for u in unis if u['name_zh']) / len(unis):.0%}"}
    rules_zh = fmt(zh["rules"], P)
    P.update({"yield_science": rules_zh["yields"]["science"], "districts": rules_zh["districts"],
              "oa_share": rules_zh["oa_share"], "growth": rules_zh["growth"], "laureates": rules_zh["laureates"],
              "cites_per_work": rules_zh["cites_per_work"]})
    new_w = {
        "most-cited": top(lambda u: u["cites"]),
        "highest-impact": top(lambda u: u["cites_per_work"], pred=lambda u: u["works"] >= 20000),
        "largest-student-body": top(lambda u: u["students"]),
        "rising-stars": top(lambda u: u["works_adj"], pred=lambda u: u["founded"] is not None and u["founded"] >= RISING_FROM),
    }
    for wid, members in new_w.items():
        we = zh["wonders_en"][wid]
        wonders[wid] = {"name": we["name"], "rule": fmt(we["rule"], P), "members": members}
    for wid, wnd in wonders.items():
        wz = zh["wonders"][wid]
        wnd["name_zh"], wnd["rule_zh"] = wz["name_zh"], fmt(wz["rule_zh"], P)
    for wid, wnd in wonders.items():
        for m in wnd["members"]:
            by_id[m]["wonders"].append(wid)

    # --- countries
    cunis = defaultdict(list)
    for u in unis:
        cunis[u["country"]].append(u)
    extra = missing_country_names([c for c in cunis if c not in wb])
    wd_labels = wikidata_country_labels(list(cunis))
    countries = {}
    for iso, us in cunis.items():
        cap = max([u for u in us if not u.get("system")] or us, key=lambda u: u["works_adj"])
        laur = set()
        for u in us:
            laur.update(u["_laureate_keys"])
        src = wb.get(iso)
        if src:
            name, civ = src["name"], (civ_names.get(iso) or {}).get("civ") or src.get("civ") or src["name"]
            wbf = {k: src.get(k) for k in ("tertiary_enrollment", "rd_pct_gdp", "gdp_pc_usd", "population")}
            wy = src.get("wb_year") or {}
            civ_src = (civ_names.get(iso) or {}).get("source")
        else:
            e = extra.get(iso, {"name": iso, "civ": iso, "source": None})
            name, civ, civ_src = e["name"], e["civ"], e["source"]
            wbf = {k: None for k in ("tertiary_enrollment", "rd_pct_gdp", "gdp_pc_usd", "population")}
            wy = {}
        wb_name = name if src else None
        name, name_qid = short_name(name, wd_labels.get(iso, []))
        countries[iso] = {"name": name, "civ": civ, "color": None, "capital_uni": cap["id"],
                          "wb_name": wb_name,
                          "name_source": f"https://www.wikidata.org/wiki/{name_qid}" if name_qid else ("https://data.worldbank.org" if src else civ_src),
                          "uni_count": len(us), "works": sum(u["works"] for u in us),
                          "cites": sum(u["cites"] or 0 for u in us), "laureates": len(laur),
                          **{k: (r3(v) if isinstance(v, float) else v) for k, v in wbf.items()},
                          "wb_year": wy, "civ_source": civ_src, "in_world_bank": bool(src)}
        # ---- v2 country extras
        zc = wdzh["countries"].get(iso) or {}
        name_zh = s2(zh["countries"]["name_zh"].get(iso)
                     or zc.get(name_qid) or (zc[min(zc, key=lambda q: int(q[1:]))] if zc else None))
        wsum = sum(u["works_adj"] for u in us) or 1
        cf = {f: sum(u["fields"].get(f, 0) * u["works_adj"] for u in us) / wsum for f in field_ids}
        cd = []
        for f, sh in cf.items():
            g = global_share.get(f) or 0
            if g and sh >= DISTRICT_MIN_SHARE and sh / g >= DISTRICT_MIN_RCA:
                cd.append((sh * math.log(sh / g), {"field": f, "rca": round(sh / g, 2)}))
        cd.sort(key=lambda x: -x[0])
        oa_n, oa_d = sum(u["_oa5"][0] for u in us), sum(u["_oa5"][1] for u in us)
        known = [u for u in us if u["founded"] is not None]
        lids = []
        for u in us:
            for q in u["laureate_ids"]:
                if q not in lids:
                    lids.append(q)
        countries[iso].update({
            "name_zh": name_zh, "civ_zh": zh["countries"]["civ_zh"].get(iso) or name_zh,
            "top_unis": [u["id"] for u in us[:10]],
            "fields": {f: round(v, 3) for f, v in sorted(cf.items(), key=lambda kv: -kv[1]) if round(v, 3) > 0},
            "districts": [d for _, d in cd[:3]],
            "oa_share": round(oa_n / oa_d, 3) if oa_d else None,
            "cites_per_work": round(countries[iso]["cites"] / countries[iso]["works"], 1) if countries[iso]["works"] else None,
            "founded_by_decade": sorted([d, c] for d, c in Counter(u["founded"] // 10 * 10 for u in known).items()),
            "oldest_uni": min(known, key=lambda u: (u["founded"], -u["works_adj"]))["id"] if known else None,
            "laureate_ids": lids,
        })
    for key in ("works", "cites", "laureates", "uni_count"):
        for k, iso in enumerate(sorted(countries, key=lambda c: (-countries[c][key], c))):
            countries[iso].setdefault("ranks", {})[key] = k + 1

    # --- country adjacency from territory (as the site draws it) + proximity
    owner = {}
    for u in sorted(unis, key=lambda u: -u["works_adj"]):
        k = k_for_tier(u["tier"])
        disk = [c for c in h3.grid_disk(u["h3"], k) if c == u["h3"] or c in land] if k else [u["h3"]]
        for c in disk:
            owner.setdefault(c, u["country"])
    adj = defaultdict(set)
    for c, iso in owner.items():
        for n in h3.grid_disk(c, ADJ_RING):
            o2 = owner.get(n)
            if o2 and o2 != iso:
                adj[iso].add(o2)
                adj[o2].add(iso)
    pal = palette()
    used = Counter()
    color_idx = {}
    # 1) the largest civilizations each get their own colour, never a near-white one
    #    (luma > 200 reads as "unclaimed" on the dark map); farthest from coloured neighbours first
    light = {i for i, c in enumerate(pal) if 0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2] > 200}
    big = sorted(countries, key=lambda c: (-countries[c]["uni_count"], c))[:N_FIXED_COLOURS]
    free = [i for i in range(len(pal)) if i not in light]
    for iso in big:
        nb = [pal[color_idx[n]] for n in adj[iso] if n in color_idx]
        pick = max(free, key=lambda i: (min([cdist(pal[i], c) for c in nb] or [999]) // 60, -i))
        free.remove(pick)
        color_idx[iso] = pick
        used[pick] += 1
    # 2) greedy for the rest: most-connected first; the colour farthest from coloured neighbours, then least used
    for iso in sorted(countries, key=lambda c: (-len(adj[c]), -countries[c]["uni_count"], c)):
        if iso in color_idx:
            continue
        nb = [pal[color_idx[n]] for n in adj[iso] if n in color_idx]
        pick = max(range(len(pal)), key=lambda i: (min([cdist(pal[i], c) for c in nb] or [999]) // 60, -used[i], -i))
        color_idx[iso] = pick
        used[pick] += 1
    for iso in countries:
        countries[iso]["color"] = pal[color_idx[iso]]
    clashes = sum(1 for a in adj for b in adj[a] if color_idx[a] == color_idx[b]) // 2
    min_nb = min((cdist(pal[color_idx[a]], pal[color_idx[b]]), a, b) for a in adj for b in adj[a])

    for u in unis:
        u.pop("_laureate_keys")
        u.pop("_oa5")

    # --- fields.json
    fields = {}
    for f in oa_fields:
        fm = fields_meta.get(f["id"], {})
        fields[f["id"]] = {"name": f["display_name"], "domain": f["domain"],
                           "district": fm.get("district"), "icon": fm.get("icon"), "color": fm.get("color"),
                           "global_share": global_share[f["id"]],
                           "source": fm.get("source") or f"https://openalex.org/fields/{f['id']}"}
        fz = zh["fields"][f["id"]]
        fields[f["id"]].update({"name_zh": fz["name_zh"], "district_zh": fz["district_zh"], "desc": fz["desc"],
                                "desc_zh": fz["desc_zh"], "domain_zh": zh["domains"].get(f["domain"])})

    # --- people.json: every laureate linked to one of the universities
    by_qid = defaultdict(list)
    for u in unis:
        if u["wikidata"]:
            by_qid[u["wikidata"]].append(u["id"])
    prize_names = {q: dict(v) for q, v in wdzh["prizes"].items()}
    for q, v in zh["prizes"].items():
        prize_names.setdefault(q, {}).update({k: x for k, x in v.items() if x})
    people = {}
    for pid, p in sorted(laur_people.items(), key=lambda kv: int(kv[0][1:])):
        pu = []
        for q, rel in p["unis"].items():
            for oid in by_qid.get(q, []):
                if all(x["id"] != oid for x in pu):
                    pu.append({"id": oid, "rel": rel})
        if not pu:
            continue
        pu.sort(key=lambda x: by_id[x["id"]]["rank"])
        pz = wdzh["people"].get(pid) or {}
        awards, years, prizes = [], {}, []
        for award, prize, year in p["awards"]:
            if award not in awards:
                awards.append(award)
            if year is not None and (award not in years or year < years[award]):
                years[award] = year
            pn = prize_names.get(prize, {})
            prizes.append({"award": award, "prize": pn.get("en"), "prize_zh": pn.get("zh"), "year": year})
        # the generic "2007 Nobel Peace Prize"-style items collapse onto the same names; keep one per (prize, year)
        seen, uniq = set(), []
        for x in prizes:
            k = (x["prize"], x["year"])
            if k not in seen:
                seen.add(k)
                uniq.append(x)
        people[pid] = {"name": p["name"], "name_zh": s2(pz.get("name_zh")), "award": awards, "years": years,
                       "prize": " / ".join(x["prize"] for x in uniq if x["prize"]) or None,
                       "prize_zh": "、".join(x["prize_zh"] for x in uniq if x["prize_zh"]) or None,
                       "prizes": uniq, "unis": pu,
                       **({"image": pz["image"]} if pz.get("image") else {})}

    # --- meta.json
    sources = [
        {"id": "openalex", "name": "OpenAlex", "url": "https://openalex.org", "license": "CC0",
         "used_for": "institutions, coordinates, works, citations, h-index, open access, topics and the 26 fields", "retrieved": cache_date("openalex")},
        {"id": "wikidata", "name": "Wikidata", "url": "https://www.wikidata.org", "license": "CC0",
         "used_for": "founding year (P571), students (P2196), staff (P1128), endowment (P6589), religion (P140), Nobel/Turing/Fields laureates (P166, P69, P108), demonyms (P1549), country short names (P297 labels)",
         "retrieved": cache_date("wikidata")},
        {"id": "worldbank", "name": "World Bank World Development Indicators", "url": "https://data.worldbank.org", "license": "CC BY 4.0",
         "used_for": "country names, tertiary enrollment (SE.TER.ENRR), R&D % GDP (GB.XPD.RSDV.GD.ZS), GDP per capita (NY.GDP.PCAP.CD), population (SP.POP.TOTL)",
         "retrieved": cache_date("worldbank")},
        {"id": "naturalearth", "name": "Natural Earth 1:50m (land, glaciated areas, geography regions)", "url": "https://www.naturalearthdata.com",
         "license": "Public domain", "used_for": "land hexes and terrain", "retrieved": cache_date("naturalearth")},
        {"id": "ror", "name": "Research Organization Registry (ROR)", "url": "https://ror.org", "license": "CC0",
         "used_for": "matching curated alliance members to OpenAlex institutions", "retrieved": cache_date("ror")},
        {"id": "alliances", "name": "Alliance membership pages (one source URL per alliance, listed under Alliances)", "url": None,
         "license": "Facts (membership lists) taken from each alliance's public page or Wikipedia (CC BY-SA 4.0) where marked unverified",
         "used_for": "alliances", "retrieved": cache_date("alliances")},
        {"id": "h3", "name": "H3 hexagonal grid (Uber, software)", "url": "https://h3geo.org", "license": "Apache-2.0",
         "used_for": "world grid and city placement", "retrieved": None},
    ]
    lenses = [
        {"id": "civ", "name": "Civilization", "description": "Cities and territory in the colour of their country (civilization)."},
        {"id": "science", "name": "Science", "description": "Science yield: " + RULES["yields"]["science"]},
        {"id": "specialty", "name": "Specialty district", "description": "Colour of the top district: " + RULES["districts"]},
        {"id": "era", "name": "Founding era", "description": "Founding year from Wikidata P571, grouped into eras."},
        {"id": "oa", "name": "Open access", "description": RULES["oa_share"]},
        {"id": "growth", "name": "Growth", "description": RULES["growth"]},
        {"id": "greatpeople", "name": "Great people", "description": RULES["laureates"]},
        {"id": "faith", "name": "Faith origin", "description": "Religious affiliation recorded on Wikidata (P140). None = secular or unknown."},
        {"id": "students", "name": "Students", "description": "Student count, Wikidata P2196 (latest value)."},
        {"id": "tertiary", "name": "Country tertiary enrollment", "description": "World Bank gross tertiary enrollment ratio (%), latest year per country."},
        {"id": "rd", "name": "Country R&D % GDP", "description": "World Bank R&D expenditure (% of GDP), latest year per country."},
    ]
    caveats = [
        "OpenAlex covers English-language STEM best; humanities and the Global South are undercounted.",
        f"Field shares are estimates: OpenAlex lists only an institution's top topics (here they cover a median {statistics.median(listed_cover):.0%} of its works); "
        "the unlisted works are assumed to follow OpenAlex's global field mix, which pulls shares of thinly covered institutions toward the world average.",
        f"Some OpenAlex topic counts are indexing artifacts (e.g. three chromatin topics larger than the University of Michigan's whole output); topics over {int(ARTIFACT_TOPIC_SHARE*100)}% of works at institutions with >= {ARTIFACT_MIN_WORKS:,} works are dropped ({len(dropped_topics)} dropped in this build).",
        f"OpenAlex has bulk-deposit spikes (one to a few years far above both neighbouring years, e.g. the University of Michigan in 2022): {n_spiky} universities have one. "
        "works shows OpenAlex's total as reported; rank, tier, production, capitals and tie-breaks use works_adj, which removes the spike excess; open-access share and growth leave spike years out. "
        "Long-lasting deposit streams (several elevated years in a row with no normal year after them) cannot be told apart from growth.",
        f"OpenAlex citation counts for 2010-2011 are reported as 0 in counts_by_year; {DATA_YEAR} is an incomplete year and is left out of time series.",
        "OpenAlex files the field Arts and Humanities under the domain Social Sciences; this is kept as given.",
        "Founding years are Wikidata's earliest P571 value and sometimes trace a predecessor (e.g. Parma 962, Al-Azhar 970, Hunan University 976 via Yuelu Academy, "
        "Isfahan University of Medical Sciences 1024: established 1946, it traces its origins to a medical school of Avicenna's time, "
        "https://en.wikipedia.org/wiki/Isfahan_University_of_Medical_Sciences). Cities founded before 1088 appear at the start of the timeline.",
        "University systems (OpenAlex records named '... System', e.g. The University of Texas System) sit next to their own campuses, so their works and endowments overlap; they are kept as cities but hold no wonders and are never a capital.",
        f"Duplicate OpenAlex records (same name, one in the other's lineage) are merged by keeping the larger: {', '.join(f'{d['name']} ({d['id']})' for d in deduped) or 'none'} dropped.",
        "OpenAlex affiliation matching is imperfect: e.g. 'Al Azhar University' (I4210161182, Wikidata: Al-Azhar University - Doha) has an Arts & Humanities and Dentistry profile that looks like other Al-Azhar universities' output.",
        "Universities with no founding year on Wikidata appear from 1950 on the timeline and are flagged.",
        "Wikidata rarely records religion (P140) for universities, so most church-founded schools show as secular/unknown.",
        "Students, staff and endowment are present for only part of the universities on Wikidata; missing values give 0 food/gold, not a measured zero.",
        "Laureate counts include alumni and faculty and one hop from sub-units (colleges, institutes) to their parent. The Nobel Memorial Prize in Economic Sciences (Sveriges Riksbank Prize, Q47170) is technically not a Nobel Prize; it is counted as award 'nobel' here, as is common.",
        "World Bank values use each country's latest available year, so years differ across countries and indicators.",
        "Terrain grassland/plains/forest comes from latitude bands only (a coarse proxy, not land cover). " + str(grid_rules.get("caveat", "")),
        "Small islands that cover under 15% of an H3 cell and contain no cell centre are not land on the grid, unless a university sits there (its cell is always land).",
        "Ivy League, C9 and Big Ten membership was checked against Wikipedia, not an official machine-readable page.",
    ]
    caveats += [
        f"Chinese names are Wikidata labels: about {P['zh_uni_pct']} of the universities have one, the rest show the English name; some labels are traditional characters or unofficial renderings and were not checked by hand.",
        "Logos and images are links to Wikimedia Commons (each file has its own license, see its file page); without a P154 logo or an OpenAlex image the P18 image is used, which may be a campus photo rather than a logo.",
    ]
    caveat_ids = ["coverage", "field_estimates", "artifacts", "spikes", "years", "arts_domain", "founding", "systems", "dedup",
                  "affiliation", "no_founding", "religion", "partial_wd", "laureates", "worldbank", "terrain", "islands",
                  "alliance_check", "names_zh", "images"]
    assert len(caveat_ids) == len(caveats), (len(caveat_ids), len(caveats))
    caveats_zh = [fmt(zh["caveats"][c], P) for c in caveat_ids]
    sources.append({"id": "commons", "name": "Wikimedia Commons", "url": "https://commons.wikimedia.org",
                    "license": "Various free licenses, per file (see each file page)",
                    "used_for": "logos, campus and portrait images (hotlinked thumbnails, not copied)", "retrieved": None})
    for src_ in sources:
        src_["used_for_zh"] = zh["sources"].get(src_["id"])

    def quantiles(vals, qs=(0.05, 0.25, 0.5, 0.75, 0.95)):
        v = sorted(x for x in vals if x is not None and x > 0)
        return [round(v[min(len(v) - 1, int(q * len(v)))], 1) for q in qs] if v else None
    lenses += [
        {"id": "impact", "name": "Citation impact", "description": RULES["cites_per_work"],
         "legend": {"key": "cites_per_work", "scale": "log", "quantiles": quantiles(u["cites_per_work"] for u in unis)}},
        {"id": "hindex", "name": "h-index", "description": "OpenAlex h-index: the largest h such that h works have at least h citations each.",
         "legend": {"key": "h_index", "scale": "log", "quantiles": quantiles(u["h_index"] for u in unis)}},
        {"id": "endowment", "name": "Endowment", "description": "Endowment in USD, Wikidata P6589 (USD values only); grey = unknown.",
         "legend": {"key": "endowment_usd", "scale": "log", "quantiles": quantiles(u["endowment_usd"] for u in unis),
                    "known": sum(1 for u in unis if u["endowment_usd"])}},
        {"id": "alliance", "name": "Alliance membership", "description": "Colour of the university's alliance (the first listed if several); grey = none of the listed alliances.",
         "legend": {"key": "alliances", "scale": "category",
                    "items": [{"id": k, "name": a["name"], "name_zh": a["name_zh"], "color": a["color"], "n": len(a["members"])}
                              for k, a in alliances.items()]}},
        {"id": "age", "name": "University age", "description": f"Age = {DATA_YEAR} - founding year (earliest Wikidata P571); grey = unknown.",
         "legend": {"key": "founded", "scale": "linear", "data_year": DATA_YEAR,
                    "quantiles": quantiles(DATA_YEAR - u["founded"] for u in unis if u["founded"] is not None)}},
    ]
    for ln in lenses:
        lz = zh["lenses"][ln["id"]]
        ln["name_zh"], ln["description_zh"] = lz["name_zh"], fmt(lz["description_zh"], P)
    glossary = zh["glossary"]
    enums_zh = {k: zh[k] for k in ("awards", "rel", "religion", "yields", "terrain", "domains")}
    meta = {"built": BUILT, "n": len(unis), "global_field_share": global_share, "lenses": lenses,
            "sources": sources, "caveats": caveats, "rules": RULES,
            "caveats_zh": caveats_zh, "rules_zh": rules_zh, "glossary": glossary, "enums_zh": enums_zh,
            "data_year": DATA_YEAR, "last_complete_year": LAST_COMPLETE_YEAR,
            "yield_scales": {"cites": [cites_lo, cites_hi], "works": [works_lo, works_hi],
                             "endowment_usd": [end_lo, end_hi], "students": [stu_lo, stu_hi]},
            "grid_rules": {k: grid_rules[k] for k in grid_rules if k in ("land", "terrain_order", "terrain", "license")}}

    # --- write
    write_json(WEB_DATA / "universities.json", unis)
    write_json(WEB_DATA / "countries.json", countries)
    write_json(WEB_DATA / "grid.json", {"res": grid["res"], "cells": grid["cells"]})
    write_json(WEB_DATA / "fields.json", fields)
    write_json(WEB_DATA / "alliances.json", alliances)
    write_json(WEB_DATA / "wonders.json", wonders)
    write_json(WEB_DATA / "meta.json", meta)
    write_json(WEB_DATA / "people.json", people)

    # --- sanity report
    print("== UniCiv build sanity report")
    print(f"universities: {len(unis)}; countries: {len(countries)} ({sum(1 for c in countries.values() if not c['in_world_bank'])} not in World Bank: "
          f"{[(k, c['name']) for k, c in countries.items() if not c['in_world_bank']]}); grid cells: {len(grid['cells'])}")

    def cov(key):
        n = sum(1 for u in unis if (u[key] if not callable(key) else key(u)) not in (None, [], {}))
        return f"{n} ({100 * n / len(unis):.1f}%)"
    for k in ("founded", "students", "staff", "endowment_usd", "religion", "wikidata", "ror", "acronym", "homepage", "growth", "oa_share", "districts", "great_people"):
        print(f"  coverage {k:15s} {cov(k)}")
    print(f"  cities on a land cell: {sum(1 for u in unis if u['h3'] in land)}; shared cells: "
          f"{sum(1 for c, n in Counter(u['h3'] for u in unis).items() if n > 1)}")
    print("  tiers:", dict(sorted(Counter(u["tier"] for u in unis).items())))
    print("  top district counts:", Counter(fields_meta.get(u["districts"][0]["field"], {}).get("district") for u in unis if u["districts"]).most_common(12))
    print("  deduped:", [(d["id"], d["name"]) for d in deduped], "; systems:", [u["name"] for u in unis if u.get("system")])
    print(f"  universities with spike years: {n_spiky}; with spike_years in {LAST_COMPLETE_YEAR - 9}-{LAST_COMPLETE_YEAR} window: {sum(1 for u in unis if u.get('spike_years'))}")
    print(f"  dropped artifact topics: {len(dropped_topics)}")
    for d in dropped_topics:
        print("    ", d)
    print("  global field share (top 6):", sorted(global_share.items(), key=lambda kv: -kv[1])[:6])
    print(f"  colours: {len(pal)} palette, adjacency edges {sum(len(v) for v in adj.values()) // 2}, same-colour neighbours {clashes}, closest neighbour pair {min_nb[1]}-{min_nb[2]} distance {min_nb[0]:.0f}")
    print("  alliances:", {k: f"{len(a['members'])}/{a['curated_members']}" for k, a in alliances.items()})
    print("  unresolved alliance members:", unresolved or "none")
    print("  yields (median):", {k: statistics.median(u["yields"][k] for u in unis) for k in unis[0]["yields"]})
    print("== 10 sample rows")
    for u in unis[:5] + unis[1000:1003] + unis[-2:]:
        print(f"  #{u['rank']} {u['name']} [{u['country']}] founded={u['founded']} tier={u['tier']} works={u['works']} "
              f"oa={u['oa_share']} growth={u['growth']} laureates={u['laureates']} yields={u['yields']} "
              f"districts={[(d['field'], fields[d['field']]['district'], d['rca']) for d in u['districts']]} alliances={u['alliances']}")
    print("== wonders")
    for wid, wnd in wonders.items():
        print(f"  {wid} ({wnd['name']}): " + "; ".join(f"{by_id[m]['name']}" for m in wnd["members"]))
    print("== v2 / zh")
    pc = lambda n, d: f"{n}/{d} ({100 * n / max(1, d):.1f}%)"
    print("  universities name_zh", pc(sum(1 for u in unis if u["name_zh"]), len(unis)),
          "| desc_zh", pc(sum(1 for u in unis if u["desc_zh"]), len(unis)),
          "| motto", pc(sum(1 for u in unis if u["motto"]), len(unis)))
    print("  images", pc(sum(1 for u in unis if u["image"]), len(unis)), "| logo", pc(sum(1 for u in unis if u["image_kind"] == "logo"), len(unis)),
          "| photo only", sum(1 for u in unis if u["image_kind"] == "photo"))
    print("  countries name_zh", pc(sum(1 for c in countries.values() if c["name_zh"]), len(countries)),
          "| civ_zh", pc(sum(1 for c in countries.values() if c["civ_zh"]), len(countries)))
    print("  people", len(people), "| name_zh", pc(sum(1 for p in people.values() if p["name_zh"]), len(people)),
          "| prize_zh", pc(sum(1 for p in people.values() if p["prize_zh"]), len(people)),
          "| awards", dict(Counter(a for p in people.values() for a in p["award"])),
          "| economics", sum(1 for p in people.values() for x in p["prizes"] if x["prize_zh"] == "诺贝尔经济学奖"))
    print("  fields zh", pc(sum(1 for f in fields.values() if f["name_zh"] and f["district_zh"] and f["desc_zh"]), len(fields)),
          "| lenses zh", pc(sum(1 for l in lenses if l["name_zh"] and l["description_zh"]), len(lenses)),
          "| wonders zh", pc(sum(1 for w in wonders.values() if w["name_zh"]), len(wonders)),
          "| alliances zh", pc(sum(1 for a in alliances.values() if a["name_zh"]), len(alliances)))
    missing_ids = {q for u in unis for q in u["laureate_ids"]} - set(people)
    print("  laureate_ids not in people.json:", len(missing_ids))
    for q in ("Q16955", "Q16952", "Q13371", "Q34433", "Q7842", "Q131262", "Q49108", "Q35794", "Q15568", "Q273523"):
        u = next((u for u in unis if u["wikidata"] == q), None)
        if u:
            print(f"  {u['name']} -> {u['name_zh']} | {u['desc_zh']} | motto={u['motto']} ({u['motto_lang']}) | {u['image_kind']} "
                  f"| rank {u['rank']} country {u['rank_country']}/{u['n_country']} cites {u['rank_cites']} h {u['rank_h']} "
                  f"| similar {[by_id[x]['name'] for x in u['similar'][:3]]}")
    for iso in ("CN", "US", "GB", "JP", "TW", "KR", "DE"):
        c = countries[iso]
        print(f"  {iso} {c['name_zh']} / {c['civ_zh']}文明 ranks={c['ranks']} oa={c['oa_share']} cpw={c['cites_per_work']} districts={c['districts']}")
    print("== web/data sizes")
    tot = 0
    for p in sorted(WEB_DATA.glob("*.json")):
        s = p.stat().st_size
        tot += s
        print(f"  {p.name:18s} {s / 1024:8.1f} KB")
    print(f"  total {tot / 1024 / 1024:.2f} MB")


if __name__ == "__main__":
    main()
