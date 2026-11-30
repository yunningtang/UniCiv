"""Wikidata enrichment for the UniCiv universe.

Reads data/interim/openalex.json (for Wikidata QIDs) and queries the Wikidata SPARQL endpoint for:
  founded (P571 earliest year), students (P2196), staff (P1128), endowment_usd (P6589, USD only),
  religion (P140, normalized), English label, and laureates (Nobel / Turing / Fields winners whose
  P69 educated-at or P108 employer is one of our universities).

Writes data/interim/wikidata.json keyed by QID, and data/interim/laureates.json (every laureate linked to one
of our universities, with the specific prize items and years). All responses are cached under data/raw/wikidata/.
"""
from __future__ import annotations

import re
import sys
import time
from collections import defaultdict

from common import INTERIM, get_cached, read_json, write_json, short_id

ENDPOINT = "https://query.wikidata.org/sparql"
BATCH = 150
USD = "Q4917"
SOURCE_URL = "https://www.wikidata.org/wiki/"

PREFIXES = """PREFIX wd: <http://www.wikidata.org/entity/>
PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX p: <http://www.wikidata.org/prop/>
PREFIX ps: <http://www.wikidata.org/prop/statement/>
PREFIX psv: <http://www.wikidata.org/prop/statement/value/>
PREFIX pq: <http://www.wikidata.org/prop/qualifier/>
PREFIX wikibase: <http://wikiba.se/ontology#>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
"""

def sparql(query: str) -> list[dict]:
    # >=1 s between real requests (get_cached sleeps min_interval before each real request)
    data = get_cached("wikidata", ENDPOINT, {"query": PREFIXES + query, "format": "json"},
                      headers={"Accept": "application/sparql-results+json"},
                      min_interval=1.1, timeout=300)
    out = []
    for b in data["results"]["bindings"]:
        row = {k: v.get("value") for k, v in b.items()}
        row.update({k + "@lang": v["xml:lang"] for k, v in b.items() if "xml:lang" in v})
        out.append(row)
    return out


_YEAR_RE = re.compile(r"^([+-]?)(\d+)-")


def parse_year(s: str | None) -> int | None:
    """'1088-01-01T00:00:00Z' -> 1088; '-0500-01-01T..' -> -500; odd/blank -> None."""
    if not s:
        return None
    m = _YEAR_RE.match(s.strip())
    if not m:
        return None
    y = int(m.group(2))
    if m.group(1) == "-":
        y = -y
    if y == 0 or abs(y) > 2100:
        return None
    return y


def to_num(s):
    try:
        return float(s)
    except (TypeError, ValueError):
        return None


# ---- religion normalization -------------------------------------------------------------
RELIGION_RULES = [
    ("Mormon/LDS", ["latter-day", "latter day", "mormon", "lds"]),
    ("Orthodox", ["orthodox"]),  # checked before Jewish so "Orthodox Judaism" -> Jewish handled below
    ("Catholic", ["catholic", "jesuit", "society of jesus", "dominican", "franciscan", "benedictine",
                  "marist", "salesian", "opus dei", "vincentian", "augustinian", "holy cross",
                  "lasallian", "de la salle", "christian brothers", "piarist", "marianist", "carmelite",
                  "ursuline", "sisters of", "basilian", "spiritans", "legion of christ", "pontifical"]),
    ("Protestant", ["protestant", "anglican", "church of england", "episcopal", "methodist", "baptist",
                    "lutheran", "presbyterian", "calvinis", "reformed", "evangelical", "quaker",
                    "religious society of friends", "congregational", "united church", "adventist",
                    "pentecostal", "mennonite", "moravian", "church of christ", "churches of christ",
                    "disciples of christ", "wesleyan", "nazarene", "brethren", "huguenot",
                    "puritan", "unitarian", "assemblies of god", "church of scotland", "pietism"]),
    ("Islamic", ["islam", "muslim", "sunni", "shia", "shi'a"]),
    ("Jewish", ["juda", "jewish"]),
    ("Buddhist", ["buddh", "zen", "jodo", "shingon", "tendai", "nichiren"]),
    ("Hindu", ["hindu", "arya samaj", "vaishnav", "shaiv"]),
]


def normalize_religion(labels: list[str]) -> str | None:
    if not labels:
        return None
    cats = []
    for lab in labels:
        l = lab.lower()
        cat = None
        if ("juda" in l or "jewish" in l):
            cat = "Jewish"
        else:
            for name, keys in RELIGION_RULES:
                if any(k in l for k in keys):
                    cat = name
                    break
        if cat is None:
            # generic "Christianity" / "Christian" without denomination
            cat = "Other"
        cats.append(cat)
    # prefer a specific category over "Other"
    specific = [c for c in cats if c != "Other"]
    if specific:
        # most common specific category, ties by first occurrence
        return max(specific, key=lambda c: (specific.count(c), -specific.index(c)))
    return "Other"


# ---- per-university properties ------------------------------------------------------------
PROP_QUERY = """SELECT ?item ?prop ?v ?t ?unit WHERE {{
  VALUES ?item {{ {values} }}
  {{ ?item p:P571 ?st . ?st psv:P571 ?vn . ?vn wikibase:timeValue ?v .
     ?st wikibase:rank ?rk . FILTER(?rk != wikibase:DeprecatedRank) BIND("P571" AS ?prop) }}
  UNION
  {{ ?item p:P2196 ?st . ?st ps:P2196 ?v . OPTIONAL {{ ?st pq:P585 ?t }}
     ?st wikibase:rank ?rk . FILTER(?rk != wikibase:DeprecatedRank) BIND("P2196" AS ?prop) }}
  UNION
  {{ ?item p:P1128 ?st . ?st ps:P1128 ?v . OPTIONAL {{ ?st pq:P585 ?t }}
     ?st wikibase:rank ?rk . FILTER(?rk != wikibase:DeprecatedRank) BIND("P1128" AS ?prop) }}
  UNION
  {{ ?item p:P6589 ?st . ?st psv:P6589 ?vn . ?vn wikibase:quantityAmount ?v ; wikibase:quantityUnit ?unit .
     OPTIONAL {{ ?st pq:P585 ?t }}
     ?st wikibase:rank ?rk . FILTER(?rk != wikibase:DeprecatedRank) BIND("P6589" AS ?prop) }}
  UNION
  {{ ?item wdt:P140 ?unit . ?unit rdfs:label ?v . FILTER(LANG(?v) = "en") BIND("P140" AS ?prop) }}
  UNION
  {{ ?item rdfs:label ?v . FILTER(LANG(?v) = "en") BIND("label" AS ?prop) }}
}}"""


def latest_value(vals: list[tuple[float, str | None]]):
    """vals: (value, point-in-time string). Value with the latest P585, else the max value."""
    vals = [(v, t) for v, t in vals if v is not None]
    if not vals:
        return None
    dated = [(parse_year(t) or -9999, t, v) for v, t in vals if t]
    if dated:
        best_t = max(t for _, t, _ in dated)  # ISO strings with same sign compare fine for CE dates
        cands = [v for _, t, v in dated if t == best_t]
        return max(cands)
    return max(v for v, _ in vals)


# Head counts (P2196 students, P1128 staff) below this, or with a fractional part, are dropped:
# they are almost always decimal-separator slips (e.g. "22.392" meaning 22,392 students).
MIN_HEADCOUNT = 100


def headcount(s):
    v = to_num(s)
    if v is None or v != int(v) or v < MIN_HEADCOUNT:
        return None
    return v


def fetch_props(qids: list[str]) -> dict:
    raw = defaultdict(lambda: defaultdict(list))
    for i in range(0, len(qids), BATCH):
        chunk = qids[i:i + BATCH]
        rows = sparql(PROP_QUERY.format(values=" ".join("wd:" + q for q in chunk)))
        for r in rows:
            q = short_id(r["item"])
            raw[q][r["prop"]].append(r)
        print(f"  props batch {i // BATCH + 1}/{(len(qids) + BATCH - 1) // BATCH}: {len(rows)} rows",
              flush=True)
    out = {}
    for q in qids:
        d = raw.get(q, {})
        years = [parse_year(r.get("v")) for r in d.get("P571", [])]
        years = [y for y in years if y is not None]
        students = latest_value([(headcount(r.get("v")), r.get("t")) for r in d.get("P2196", [])])
        staff = latest_value([(headcount(r.get("v")), r.get("t")) for r in d.get("P1128", [])])
        endow = latest_value([(to_num(r.get("v")), r.get("t")) for r in d.get("P6589", [])
                              if short_id(r.get("unit")) == USD])
        rel_rows = d.get("P140", [])
        rel_labels = sorted({r["v"] for r in rel_rows})
        rel_qids = sorted({short_id(r["unit"]) for r in rel_rows})
        labels = [r["v"] for r in d.get("label", [])]
        out[q] = {
            "label": labels[0] if labels else None,
            "founded": min(years) if years else None,
            "students": int(students) if students is not None and students > 0 else None,
            "staff": int(staff) if staff is not None and staff > 0 else None,
            "endowment_usd": endow if endow is not None and endow > 0 else None,
            "religion": normalize_religion(rel_labels),
            "religion_raw": rel_labels or None,
            "religion_qids": rel_qids or None,
            "source": SOURCE_URL + q,
        }
    return out


# ---- laureates ----------------------------------------------------------------------------
PRIZE_QUERY = """SELECT DISTINCT ?prize WHERE { ?prize (wdt:P31|wdt:P279)/wdt:P279* wd:Q7191 . }"""
OTHER_PRIZES = {"turing": ["Q185667"], "fields": ["Q28835"]}
# The Sveriges Riksbank Prize in Economic Sciences in Memory of Alfred Nobel is not a subclass of Q7191 on
# Wikidata; it is counted as award "nobel" (as is common), queried as its own group so the cached
# queries of the other groups stay valid. Stated in the caveats.
ECON_PRIZE = "Q47170"

# award statements (year qualifier) + English name; kept separate from the org join to stay fast
AWARDEE_QUERY = """SELECT DISTINCT ?person ?name ?prize ?t WHERE {{
  VALUES ?prize {{ {values} }}
  ?person p:P166 ?aw . ?aw ps:P166 ?prize .
  OPTIONAL {{ ?aw pq:P585 ?t }}
  OPTIONAL {{ ?person rdfs:label ?name . FILTER(LANG(?name) = "en") }}
}}"""

ORG_QUERY = """SELECT DISTINCT ?person ?rel ?org WHERE {{
  VALUES ?prize {{ {values} }}
  ?person wdt:P166 ?prize .
  {{ ?person wdt:P69 ?org . BIND("alumnus" AS ?rel) }}
  UNION
  {{ ?person wdt:P108 ?org . BIND("faculty" AS ?rel) }}
}}"""

# fallback names for laureates without an English label: "mul" (language-neutral) label, else any label
NAME_QUERY = """SELECT ?person ?l WHERE {{
  VALUES ?person {{ {values} }}
  ?person rdfs:label ?l .
}}"""

# one hop up from sub-units (colleges, schools, institutes) to a parent university
PARENT_QUERY = """SELECT ?org ?parent WHERE {{
  VALUES ?org {{ {values} }}
  ?org (wdt:P361|wdt:P749) ?parent .
}}"""


def fetch_laureates(our: set[str], our_main: set[str] | None = None) -> tuple[dict, dict]:
    people = {}  # (pid) -> {name, awards: {(award, prize): year}, orgs: {org: set(rel)}}
    prizes = {"nobel": sorted(short_id(r["prize"]) for r in sparql(PRIZE_QUERY))}
    print(f"  Nobel prize items (P31/P279* Q7191): {len(prizes['nobel'])}", flush=True)
    groups = [("nobel", prizes["nobel"])] + list(OTHER_PRIZES.items())
    if ECON_PRIZE not in prizes["nobel"]:
        groups.append(("nobel", [ECON_PRIZE]))
    for award, plist in groups:
        values = " ".join("wd:" + q for q in plist)
        rows = sparql(AWARDEE_QUERY.format(values=values))
        for r in rows:
            pid = short_id(r["person"])
            p = people.setdefault(pid, {"name": r.get("name") or pid, "awards": {}, "orgs": defaultdict(set)})
            if r.get("name"):
                p["name"] = r["name"]
            key = (award, short_id(r["prize"]))
            y = parse_year(r.get("t"))
            if key not in p["awards"] or (y is not None and (p["awards"][key] is None or y < p["awards"][key])):
                p["awards"][key] = y
        orows = sparql(ORG_QUERY.format(values=values))
        for r in orows:
            pid = short_id(r["person"])
            if pid in people:
                people[pid]["orgs"][short_id(r["org"])].add(r["rel"])
        print(f"  laureates {award} ({len(plist)} prize items): {len({short_id(r['person']) for r in rows})} people, "
              f"{len(orows)} educated-at/employer links", flush=True)
    unnamed = sorted(pid for pid, p in people.items() if p["name"] == pid)
    for i in range(0, len(unnamed), BATCH):
        chunk = unnamed[i:i + BATCH]
        labels = defaultdict(dict)
        for r in sparql(NAME_QUERY.format(values=" ".join("wd:" + q for q in chunk))):
            labels[short_id(r["person"])][r.get("l@lang", "")] = r["l"]
        for pid, ls in labels.items():
            pick = ls.get("mul") or next((ls[k] for k in sorted(ls) if k.startswith("en")), None)                 or next(iter(ls.values()), None)
            if pick:
                people[pid]["name"] = pick
    print(f"  laureates without English label: {len(unnamed)} (fallback label looked up)", flush=True)
    # resolve sub-units not in our set to a parent that is
    # (checked against the main set so the cached parent queries stay valid; orgs in `our` map directly anyway)
    all_orgs = sorted({o for p in people.values() for o in p["orgs"]} - (our_main or our))
    parent = {}
    for i in range(0, len(all_orgs), BATCH):
        chunk = all_orgs[i:i + BATCH]
        for r in sparql(PARENT_QUERY.format(values=" ".join("wd:" + q for q in chunk))):
            o, par = short_id(r["org"]), short_id(r["parent"])
            if par in our:
                parent.setdefault(o, set()).add(par)
    print(f"  parent mapping: {len(all_orgs)} non-universe orgs checked, {len(parent)} mapped to a parent",
          flush=True)

    per_uni = defaultdict(dict)  # qid -> {(pid, award): entry}
    for pid, p in people.items():
        uni_rel = defaultdict(set)
        for o, rels in p["orgs"].items():
            targets = {o} if o in our else parent.get(o, set())
            for t in targets:
                uni_rel[t] |= rels
        if not uni_rel:
            continue
        # one entry per person per award kind; year = earliest year for that kind
        kinds = {}
        for (award, prize), y in p["awards"].items():
            if award not in kinds or (y is not None and (kinds[award] is None or y < kinds[award])):
                kinds[award] = y
        for q, rels in uni_rel.items():
            rel = "both" if len(rels) > 1 else next(iter(rels))
            for award, y in kinds.items():
                per_uni[q][(pid, award)] = {"name": p["name"], "award": award, "year": y, "rel": rel,
                                            "wikidata": pid}
    out = {}
    for q, d in per_uni.items():
        lst = sorted(d.values(), key=lambda e: (-(e["year"] or 0), e["name"]))
        out[q] = lst
    # every linked laureate with the specific prize items: {pid: {name, awards: [[award, prize, year]], unis: {qid: rel}}}
    linked = {}
    for q, d in per_uni.items():
        for (pid, _award), e in d.items():
            p = people[pid]
            ent = linked.setdefault(pid, {"name": p["name"], "awards": sorted(
                ([a, pr, y] for (a, pr), y in p["awards"].items()), key=lambda x: (x[2] or 0, x[1])), "unis": {}})
            ent["unis"][q] = e["rel"]
    stats = {"people": len(people), "linked_people": len(linked), "parent_mapped_orgs": len(parent)}
    return out, stats, linked


def main():
    src = INTERIM / "openalex.json"
    for _ in range(60):
        if src.exists():
            break
        print("waiting for openalex.json ...", flush=True)
        time.sleep(10)
    unis = sorted(read_json(src), key=lambda u: -(u.get("works") or 0))
    # the top 3000 form the main query batches; spare rows (kept for duplicate merging in build.py) are
    # queried in batches of their own, so the cached main batches stay valid
    key = lambda q: int(q[1:])
    main_q = sorted({u["wikidata"] for u in unis[:3000] if u.get("wikidata")}, key=key)
    spare_q = sorted({u["wikidata"] for u in unis[3000:] if u.get("wikidata")} - set(main_q), key=key)
    qids = main_q + spare_q
    our = set(qids)
    print(f"{len(unis)} universities, {len(qids)} with Wikidata QIDs ({len(spare_q)} spare)")

    props = fetch_props(main_q)
    if spare_q:
        props.update(fetch_props(spare_q))
    laureates, lstats, linked = fetch_laureates(our, set(main_q))
    write_json(INTERIM / "laureates.json", linked)

    result = {}
    for q in qids:
        e = props[q]
        lst = laureates.get(q, [])
        e["laureates"] = lst
        e["laureate_counts"] = {k: len({x["wikidata"] for x in lst if x["award"] == k})
                                for k in ("nobel", "turing", "fields")}
        result[q] = e
    write_json(INTERIM / "wikidata.json", result)

    # ---- sanity report ----
    n = len(result)
    print(f"\nwrote {INTERIM / 'wikidata.json'}: {n} QIDs")
    for k in ("label", "founded", "students", "staff", "endowment_usd", "religion"):
        c = sum(1 for e in result.values() if e.get(k) is not None)
        print(f"  coverage {k:14s} {c:5d} ({100 * c / n:.1f}%)")
    c = sum(1 for e in result.values() if e["laureates"])
    print(f"  coverage laureates      {c:5d} ({100 * c / n:.1f}%)  [{lstats}]")
    from collections import Counter
    print("  religion:", dict(Counter(e["religion"] for e in result.values() if e["religion"])))
    by_name = {}
    for u in unis:
        if u.get("wikidata"):
            by_name[u["wikidata"]] = u["name"]
    checks = {"Q131262": "Bologna (1088)", "Q34433": "Oxford (~1096)", "Q13371": "Harvard (1636)",
              "Q35794": "Cambridge", "Q49108": "MIT", "Q49117": "UPenn", "Q131252": "UChicago", "Q174570": "LSE"}
    for q, label in checks.items():
        e = result.get(q)
        if not e:
            print(f"  {label}: {q} not in universe")
            continue
        print(f"  {label}: {e['label']} founded={e['founded']} students={e['students']} staff={e['staff']} "
              f"endow={e['endowment_usd']} religion={e['religion']} laureates={e['laureate_counts']}")
    top = sorted(result.items(), key=lambda kv: -kv[1]["laureate_counts"]["nobel"])[:10]
    print("  top Nobel:", [(by_name.get(q), e["laureate_counts"]["nobel"]) for q, e in top])
    oldest = sorted((e["founded"], by_name.get(q)) for q, e in result.items() if e["founded"])[:10]
    print("  oldest:", oldest)


if __name__ == "__main__":
    sys.exit(main())
