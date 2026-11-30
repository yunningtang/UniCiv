"""Wikidata enrichment for the bilingual (zh/en) site (SPEC v2).

Reads data/interim/wikidata.json (university QIDs), data/interim/laureates.json (linked laureates and their
prize items) and data/interim/openalex.json (country codes) and queries the Wikidata SPARQL endpoint for
  universities: Chinese label, zh + en descriptions, logo (P154, else seal P158, else coat of arms P94) and
                image (P18), motto (P1451)
  countries (ISO2 via P297): Chinese label
  laureates: Chinese label, image (P18)
  prize items: English + Chinese label (e.g. Nobel Prize in Physics / 诺贝尔物理学奖)
Writes data/interim/wikidata_zh.json. Every response is cached under data/raw/wikidata/ (batches of <= 150
QIDs, >= 1 s between real requests, common.UA); re-running makes no requests.
"""
from __future__ import annotations

import sys
import urllib.parse
from collections import defaultdict

from common import INTERIM, read_json, short_id, write_json
from fetch_wikidata import BATCH, sparql

# Chinese label fallback chain (SPEC v2); only-traditional labels are kept as they are
ZH_CHAIN = ["zh-cn", "zh-hans", "zh", "zh-hant", "zh-tw", "zh-hk"]
ZH_IN = ", ".join(f'"{l}"' for l in ZH_CHAIN)
MOTTO_PREF = ["zh-cn", "zh-hans", "zh", "zh-hant", "zh-tw", "zh-hk", "en"]

UNI_QUERY = """SELECT ?item ?k ?v WHERE {{
  VALUES ?item {{ {values} }}
  {{ ?item rdfs:label ?v . FILTER(LANG(?v) IN ({zh})) BIND("label" AS ?k) }}
  UNION {{ ?item schema:description ?v . FILTER(LANG(?v) IN ({zh}, "en")) BIND("desc" AS ?k) }}
  UNION {{ ?item wdt:P154 ?v . BIND("logo" AS ?k) }}
  UNION {{ ?item wdt:P18 ?v . BIND("image" AS ?k) }}
  UNION {{ ?item wdt:P1451 ?v . BIND("motto" AS ?k) }}
}}"""

# seal (P158) and coat of arms (P94) images: logo-like fallbacks when there is no P154 logo (own query, so the
# cached main batches stay valid)
EMBLEM_QUERY = """SELECT ?item ?k ?v WHERE {{
  VALUES ?item {{ {values} }}
  {{ ?item wdt:P158 ?v . BIND("seal" AS ?k) }}
  UNION {{ ?item wdt:P94 ?v . BIND("arms" AS ?k) }}
}}"""

PERSON_QUERY = """SELECT ?item ?k ?v WHERE {{
  VALUES ?item {{ {values} }}
  {{ ?item rdfs:label ?v . FILTER(LANG(?v) IN ({zh})) BIND("label" AS ?k) }}
  UNION {{ ?item wdt:P18 ?v . BIND("image" AS ?k) }}
}}"""

PRIZE_QUERY = """SELECT ?item ?v WHERE {{
  VALUES ?item {{ {values} }}
  ?item rdfs:label ?v . FILTER(LANG(?v) IN ({zh}, "en"))
}}"""

COUNTRY_QUERY = """SELECT ?c ?iso ?v WHERE {{
  VALUES ?iso {{ {values} }}
  ?c wdt:P297 ?iso . FILTER NOT EXISTS {{ ?c wdt:P576 ?end }}
  ?c rdfs:label ?v . FILTER(LANG(?v) IN ({zh}))
}}"""

SCHEMA_PREFIX = "PREFIX schema: <http://schema.org/>\n"


def pick_lang(by_lang: dict, chain=ZH_CHAIN):
    for l in chain:
        if by_lang.get(l):
            return by_lang[l], l
    return None, None


def commons_thumb(file_url: str | None, width: int = 320) -> str | None:
    """'http://commons.wikimedia.org/wiki/Special:FilePath/A%20b.svg' -> https FilePath URL with ?width=."""
    if not file_url:
        return None
    name = urllib.parse.unquote(file_url.rsplit("/", 1)[-1])
    return ("https://commons.wikimedia.org/wiki/Special:FilePath/"
            + urllib.parse.quote(name.replace(" ", "_")) + f"?width={width}")


def batched(qids, query, extra_prefix=""):
    rows = []
    for i in range(0, len(qids), BATCH):
        chunk = qids[i:i + BATCH]
        rows += sparql(extra_prefix + query.format(values=" ".join("wd:" + q for q in chunk), zh=ZH_IN))
    return rows


def main():
    wd = read_json(INTERIM / "wikidata.json")
    laur = read_json(INTERIM / "laureates.json")
    oa = read_json(INTERIM / "openalex.json")
    key = lambda q: int(q[1:])

    # ---- universities
    uq = sorted(wd, key=key)
    raw = defaultdict(lambda: defaultdict(list))
    for r in batched(uq, UNI_QUERY, SCHEMA_PREFIX):
        raw[short_id(r["item"])][r["k"]].append((r.get("v@lang", ""), r["v"]))
    need = sorted((q for q in uq if not raw.get(q, {}).get("logo")), key=key)
    for r in batched(need, EMBLEM_QUERY):
        raw[short_id(r["item"])][r["k"]].append(("", r["v"]))
    print(f"universities: {len(uq)} QIDs queried ({len(need)} without P154 also for P158/P94)", flush=True)
    unis = {}
    for q in uq:
        d = raw.get(q, {})
        labels = dict(d.get("label", []))
        descs = dict(d.get("desc", []))
        name_zh, name_lang = pick_lang(labels)
        desc_zh, _ = pick_lang(descs)
        mottos = defaultdict(list)
        for lang, v in d.get("motto", []):
            mottos[lang].append(v)
        motto, motto_lang = None, None
        for l in MOTTO_PREF:
            if mottos.get(l):
                motto, motto_lang = sorted(mottos[l])[0], l
                break
        if motto is None and mottos:
            motto_lang = sorted(mottos)[0]
            motto = sorted(mottos[motto_lang])[0]
        logos = (sorted(v for _, v in d.get("logo", [])) or sorted(v for _, v in d.get("seal", []))
                 or sorted(v for _, v in d.get("arms", [])))
        images = sorted(v for _, v in d.get("image", []))
        unis[q] = {"name_zh": name_zh, "name_zh_lang": name_lang, "desc_zh": desc_zh, "desc_en": descs.get("en"),
                   "logo": commons_thumb(logos[0]) if logos else None,
                   "photo": commons_thumb(images[0]) if images else None,
                   "motto": motto, "motto_lang": motto_lang}

    # ---- laureates
    pq = sorted(laur, key=key)
    praw = defaultdict(lambda: defaultdict(list))
    for r in batched(pq, PERSON_QUERY):
        praw[short_id(r["item"])][r["k"]].append((r.get("v@lang", ""), r["v"]))
    people = {}
    for q in pq:
        d = praw.get(q, {})
        name_zh, _ = pick_lang(dict(d.get("label", [])))
        images = sorted(v for _, v in d.get("image", []))
        people[q] = {"name_zh": name_zh, "image": commons_thumb(images[0], 240) if images else None}
    print(f"laureates: {len(pq)} QIDs queried", flush=True)

    # ---- prize items
    prize_q = sorted({a[1] for p in laur.values() for a in p["awards"]}, key=key)
    lab = defaultdict(dict)
    for r in batched(prize_q, PRIZE_QUERY):
        lab[short_id(r["item"])][r.get("v@lang", "")] = r["v"]
    prizes = {q: {"en": lab[q].get("en"), "zh": pick_lang(lab[q])[0]} for q in prize_q}
    print(f"prize items: {len(prize_q)}", flush=True)

    # ---- countries
    isos = sorted({u["country"] for u in oa if u.get("country")})
    rows = sparql(COUNTRY_QUERY.format(values=" ".join(f'"{c}"' for c in isos), zh=ZH_IN))
    cl = defaultdict(lambda: defaultdict(dict))
    for r in rows:
        cl[r["iso"]][short_id(r["c"])][r.get("v@lang", "")] = r["v"]
    countries = {iso: {qid: pick_lang(ls)[0] for qid, ls in cl[iso].items()} for iso in isos if iso in cl}
    print(f"countries: {len(isos)} ISO codes queried", flush=True)

    write_json(INTERIM / "wikidata_zh.json", {"unis": unis, "people": people, "prizes": prizes,
                                              "countries": countries})

    # ---- sanity report
    n = len(unis)
    for k in ("name_zh", "desc_zh", "desc_en", "logo", "photo", "motto"):
        c = sum(1 for e in unis.values() if e[k])
        print(f"  universities {k:8s} {c:5d} ({100 * c / n:.1f}%)")
    c = sum(1 for e in people.values() if e["name_zh"])
    print(f"  laureates name_zh {c}/{len(people)} ({100 * c / max(1, len(people)):.1f}%); "
          f"image {sum(1 for e in people.values() if e['image'])}")
    print(f"  prizes with zh: {sum(1 for p in prizes.values() if p['zh'])}/{len(prizes)}")
    print(f"  countries with zh: {len(countries)}/{len(isos)}")
    for q in ("Q16955", "Q16952", "Q13371", "Q34433", "Q7842", "Q131262"):
        e = unis.get(q)
        print(f"  {q}: {e and (e['name_zh'], e['desc_zh'], e['motto'], e['motto_lang'])}")


if __name__ == "__main__":
    sys.exit(main())
