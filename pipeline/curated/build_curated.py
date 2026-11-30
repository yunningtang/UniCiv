"""Builds pipeline/curated/alliances.json and pipeline/curated/fields_meta.json.

alliances: member lists checked against the official member pages (fetched and cached under
data/raw/alliances); ROR ids resolved via the ROR API v2 (cached under data/raw/ror).
fields_meta: the 26 OpenAlex fields (names/domains fetched from api.openalex.org/fields) with a
Civ-style district theme (district name, icon, colour) chosen by hand.

Run: .venv/Scripts/python pipeline/curated/build_curated.py
"""
from __future__ import annotations

import html
import re
import sys
import unicodedata
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from common import CURATED, get_cached, short_id, write_json  # noqa: E402

try:
    sys.stdout.reconfigure(encoding="utf-8")
except Exception:
    pass

ROR_API = "https://api.ror.org/v2/organizations"

# Each member: (name as on the member page, ROR search query, ISO2 country)
ALLIANCES = {
    "ivy": {
        "name": "Ivy League", "country": "US",
        "source": "https://ivyleague.com/",
        "fallback": "https://en.wikipedia.org/wiki/Ivy_League", "blocked": True,
        "members": [(n, n, "US") for n in [
            "Brown University", "Columbia University", "Cornell University", "Dartmouth College",
            "Harvard University", "University of Pennsylvania", "Princeton University", "Yale University"]],
    },
    "russell": {
        "name": "Russell Group", "country": "GB",
        "source": "https://russellgroup.ac.uk/about/our-universities/",
        "members": [(n, n, "GB") for n in [
            "University of Birmingham", "University of Bristol", "University of Cambridge", "Cardiff University",
            "Durham University", "University of Edinburgh", "University of Exeter", "University of Glasgow",
            "Imperial College London", "King's College London", "University of Leeds", "University of Liverpool",
            "London School of Economics", "University of Manchester", "Newcastle University",
            "University of Nottingham", "University of Oxford", "Queen Mary University of London",
            "Queen's University Belfast", "University of Sheffield", "University of Southampton",
            "University College London", "University of Warwick", "University of York"]],
    },
    "c9": {
        "name": "C9 League", "country": "CN",
        # The C9 League has no standing public website of its own.
        "source": "https://en.wikipedia.org/wiki/C9_League",
        "members": [(n, n, "CN") for n in [
            "Peking University", "Tsinghua University", "Fudan University", "Shanghai Jiao Tong University",
            "Nanjing University", "Zhejiang University", "University of Science and Technology of China",
            "Harbin Institute of Technology", "Xi'an Jiaotong University"]],
    },
    "go8": {
        "name": "Group of Eight", "country": "AU",
        "source": "https://go8.edu.au/about/members",
        "members": [(n, n, "AU") for n in [
            "The Australian National University", "Monash University", "UNSW Sydney", "Adelaide University",
            "The University of Melbourne", "The University of Queensland", "The University of Sydney",
            "The University of Western Australia"]],
    },
    "u15": {
        "name": "U15 Group of Canadian Research Universities", "country": "CA",
        "source": "https://u15.ca/our-members/",
        "members": [(n, n, "CA") for n in [
            "University of Alberta", "University of British Columbia", "University of Calgary",
            "Dalhousie University", "Université Laval", "University of Manitoba", "McGill University",
            "McMaster University", "Université de Montréal", "University of Ottawa", "Queen's University",
            "University of Saskatchewan", "University of Toronto", "University of Waterloo", "Western University"]],
    },
    "leru": {
        "name": "League of European Research Universities", "country": "EU",
        "source": "https://www.leru.org/members",
        "members": [
            ("University of Amsterdam", "University of Amsterdam", "NL"),
            ("Universitat de Barcelona", "Universitat de Barcelona", "ES"),
            ("University of Cambridge", "University of Cambridge", "GB"),
            ("University of Copenhagen", "University of Copenhagen", "DK"),
            ("Trinity College Dublin", "Trinity College Dublin", "IE"),
            ("University of Edinburgh", "University of Edinburgh", "GB"),
            ("University of Freiburg", "University of Freiburg", "DE"),
            ("Université de Genève", "University of Geneva", "CH"),
            ("Universität Heidelberg", "Heidelberg University", "DE"),
            ("University of Helsinki", "University of Helsinki", "FI"),
            ("Universiteit Leiden", "Leiden University", "NL"),
            ("KU Leuven", "KU Leuven", "BE"),
            ("Imperial College London", "Imperial College London", "GB"),
            ("University College London", "University College London", "GB"),
            ("Lund University", "Lund University", "SE"),
            ("University of Milan", "University of Milan", "IT"),
            ("Ludwig-Maximilians-Universität München", "Ludwig-Maximilians-Universität München", "DE"),
            ("University of Oxford", "University of Oxford", "GB"),
            ("Université Paris-Saclay", "Université Paris-Saclay", "FR"),
            ("Sorbonne University", "Sorbonne Université", "FR"),
            ("University of Strasbourg", "University of Strasbourg", "FR"),
            ("Utrecht University", "Utrecht University", "NL"),
            ("ETH Zurich", "ETH Zurich", "CH"),
            ("University of Zurich", "University of Zurich", "CH"),
        ],
    },
    "bigten": {
        "name": "Big Ten Conference", "country": "US",
        "source": "https://bigten.org/",
        "fallback": "https://en.wikipedia.org/wiki/Big_Ten_Conference", "blocked": True,
        "members": [(n, n, "US") for n in [
            "University of Illinois Urbana-Champaign", "Indiana University Bloomington", "University of Iowa",
            "University of Maryland, College Park", "University of Michigan", "Michigan State University",
            "University of Minnesota", "University of Nebraska-Lincoln", "Northwestern University",
            "Ohio State University", "University of Oregon", "Pennsylvania State University", "Purdue University West Lafayette",
            "Rutgers University-New Brunswick", "University of California, Los Angeles",
            "University of Southern California", "University of Washington", "University of Wisconsin-Madison"]],
    },
    "idea": {
        "name": "IDEA League", "country": "EU",
        "source": "https://idealeague.org/about/",
        "members": [
            ("TU Delft", "Delft University of Technology", "NL"),
            ("ETH Zurich", "ETH Zurich", "CH"),
            ("RWTH Aachen", "RWTH Aachen University", "DE"),
            ("Chalmers University of Technology", "Chalmers University of Technology", "SE"),
            ("Politecnico di Milano", "Politecnico di Milano", "IT"),
        ],
    },
    "ru11": {
        "name": "RU11", "country": "JP",
        "source": "https://www.ru11.jp/eng/",
        "members": [(n, n, "JP") for n in [
            "Hokkaido University", "Tohoku University", "University of Tsukuba", "University of Tokyo",
            "Waseda University", "Keio University", "Institute of Science Tokyo", "Nagoya University",
            "Kyoto University", "Osaka University", "Kyushu University"]],
    },
}

# What must appear on the page (text, link or image alt) to count a member as verified.
# Default: the member name. Overrides where the page uses member-page slugs, logos or local script.
NEEDLES = {
    "u15": {n: s for n, s in [
        ("University of Alberta", "members/university-of-alberta"),
        ("University of British Columbia", "members/the-university-of-british-columbia"),
        ("University of Calgary", "members/university-of-calgary"),
        ("Dalhousie University", "members/dalhousie-university"),
        ("Université Laval", "members/universite-laval"),
        ("University of Manitoba", "members/university-of-manitoba"),
        ("McGill University", "members/mcgill-university"),
        ("McMaster University", "members/mcmaster-university"),
        ("Université de Montréal", "members/universite-de-montreal"),
        ("University of Ottawa", "members/university-of-ottawa"),
        ("Queen's University", "members/queens-university"),
        ("University of Saskatchewan", "members/university-of-saskatchewan"),
        ("University of Toronto", "members/university-of-toronto"),
        ("University of Waterloo", "members/university-of-waterloo"),
        ("Western University", "members/western-university")]},
    "ru11": {n: s for n, s in [
        ("Hokkaido University", "北海道大学"), ("Tohoku University", "東北大学"),
        ("University of Tsukuba", "筑波大学"), ("University of Tokyo", "東京大学"),
        ("Waseda University", "早稲田大学"), ("Keio University", "慶應義塾"),
        ("Institute of Science Tokyo", "東京科学大学"), ("Nagoya University", "名古屋大学"),
        ("Kyoto University", "京都大学"), ("Osaka University", "大阪大学"), ("Kyushu University", "九州大学")]},
    "c9": {"Xi'an Jiaotong University": "Xi'an Jiaotong"},
    "ivy": {"University of Pennsylvania": "Pennsylvania"},
    "bigten": {
        "University of Illinois Urbana-Champaign": "Illinois", "Indiana University Bloomington": "Indiana",
        "University of Iowa": "Iowa", "University of Maryland, College Park": "Maryland",
        "University of Michigan": "Michigan", "Michigan State University": "Michigan State",
        "University of Minnesota": "Minnesota", "University of Nebraska-Lincoln": "Nebraska",
        "Northwestern University": "Northwestern", "Ohio State University": "Ohio State",
        "University of Oregon": "Oregon", "Pennsylvania State University": "Penn State",
        "Purdue University West Lafayette": "Purdue", "Rutgers University-New Brunswick": "Rutgers",
        "University of California, Los Angeles": "UCLA", "University of Southern California": "USC",
        "University of Washington": "Washington", "University of Wisconsin-Madison": "Wisconsin"},
}

# ROR picks the name search cannot settle by itself (ROR id checked by hand on ror.org).
ROR_OVERRIDE: dict[str, str] = {}


def norm(s: str) -> str:
    s = unicodedata.normalize("NFKD", s).encode("ascii", "ignore").decode().lower()
    s = s.replace("&", "and").replace("’", "'")
    s = re.sub(r"^the\s+", "", s)
    return re.sub(r"[^a-z0-9]+", " ", s).strip()


def page_text(url: str) -> str | None:
    try:
        b = get_cached("alliances", url, as_json=False, headers={"Accept": "text/html"}, retries=2)
    except RuntimeError as e:
        print(f"  ! could not fetch {url}: {e}")
        return None
    raw = html.unescape(b.decode("utf-8", "replace"))
    t = re.sub(r"<script.*?</script>|<style.*?</style>", " ", raw, flags=re.S)
    t = re.sub(r"<[^>]+>", " ", t)
    return raw + " " + re.sub(r"\s+", " ", t)


def ror_names(item) -> list[str]:
    return [n["value"] for n in item.get("names", []) if "acronym" not in n.get("types", [])]


def ror_display(item) -> str:
    for n in item.get("names", []):
        if "ror_display" in n.get("types", []):
            return n["value"]
    return ror_names(item)[0]


def ror_country(item) -> str | None:
    for loc in item.get("locations", []):
        cc = (loc.get("geonames_details") or {}).get("country_code")
        if cc:
            return cc
    return None


def find_ror(query: str, country: str):
    data = get_cached("ror", ROR_API, {"query": query})
    items = [it for it in data.get("items", []) if it.get("status") == "active" and ror_country(it) == country]
    edu = [it for it in items if "education" in it.get("types", [])] or items
    if not edu:
        return None
    q = norm(query)
    display = [it for it in edu if norm(ror_display(it)) == q]
    exact = [it for it in edu if any(norm(n) == q for n in ror_names(it))]
    return (display or exact or edu)[0]


def build_alliances():
    out = {}
    for aid, a in ALLIANCES.items():
        print(f"[{aid}] {a['name']}")
        # "blocked": the official site answers scripted requests with HTTP 500 (bot wall, seen 2026-11-29);
        # skipped so that re-runs make zero new requests.
        text = None if a.get("blocked") else page_text(a["source"])
        checked = a["source"] if text else None
        if text is None and a.get("fallback"):
            text = page_text(a["fallback"])
            checked = a["fallback"] if text else None
        low, ntext = (text or "").lower(), norm(text or "")
        members, not_on_page = [], []
        for name, query, cc in a["members"]:
            needle = NEEDLES.get(aid, {}).get(name, name)
            if text is not None and needle.lower() not in low and norm(needle) not in ntext:
                not_on_page.append(name)
            if name in ROR_OVERRIDE:
                ror, label = ROR_OVERRIDE[name], "(override)"
            else:
                it = find_ror(query, cc)
                ror, label = (short_id(it["id"]), ror_display(it)) if it else (None, "(no ROR match)")
            print(f"   {name:45s} -> {ror} {label}")
            members.append({"name": name, "ror": ror, "country": cc})
        if not_on_page:
            print(f"   ! not found on page: {not_on_page}")
        official = checked == a["source"] and not a["source"].startswith("https://en.wikipedia.org")
        entry = {"name": a["name"], "country": a["country"], "source": a["source"],
                 "verified": bool(official and not not_on_page), "checked_against": checked}
        if not official:
            entry["note"] = (f"official member page not machine-readable here; list checked against {checked}"
                             if checked else "no source page reachable; list from maintainer knowledge")
        if not_on_page:
            entry["not_found_on_page"] = not_on_page
        entry["members"] = members
        out[aid] = entry
    return out


# ---- fields -----------------------------------------------------------------------------------
# Theme only: (district, icon). Names, ids and domains come from OpenAlex.
DISTRICTS = {
    # Physical Sciences
    "Chemical Engineering": ("Refinery", "⚗"),
    "Chemistry": ("Alchemy Lab", "🧪"),
    "Computer Science": ("Compute Campus", "⌨"),
    "Earth and Planetary Sciences": ("Geological Survey", "⛰"),
    "Energy": ("Power Plant", "⚡"),
    "Engineering": ("Engineering Works", "⚙"),
    "Environmental Science": ("Ecology Station", "🌿"),
    "Materials Science": ("Foundry", "🔩"),
    "Mathematics": ("Academy of Numbers", "∑"),
    "Physics and Astronomy": ("Observatory", "🔭"),
    # Life Sciences
    "Agricultural and Biological Sciences": ("Experimental Farm", "🌾"),
    "Biochemistry, Genetics and Molecular Biology": ("Genome Institute", "🧬"),
    "Immunology and Microbiology": ("Pathogen Lab", "🦠"),
    "Neuroscience": ("Brain Institute", "🧠"),
    "Pharmacology, Toxicology and Pharmaceutics": ("Apothecary", "💊"),
    # Health Sciences
    "Dentistry": ("Dental Clinic", "🦷"),
    "Health Professions": ("Allied Health College", "🩺"),
    "Medicine": ("Teaching Hospital", "⚕"),
    "Nursing": ("Infirmary", "✚"),
    "Veterinary": ("Veterinary Stables", "🐾"),
    # Social Sciences
    "Arts and Humanities": ("Theater Square", "🎭"),
    "Business, Management and Accounting": ("Commercial Hub", "💼"),
    "Decision Sciences": ("War Room", "♟"),
    "Economics, Econometrics and Finance": ("Exchange", "💰"),
    "Psychology": ("Mind Clinic", "💭"),
    "Social Sciences": ("Forum", "🏛"),
}

# Hue families per domain, all light enough for a dark map:
# Physical = blue/cyan/indigo, Life = green/lime, Health = red/pink/coral, Social = gold/orange/violet.
COLORS = {
    "Physics and Astronomy": [110, 150, 255], "Computer Science": [60, 200, 255],
    "Mathematics": [175, 185, 255], "Engineering": [80, 120, 230], "Chemistry": [50, 225, 225],
    "Chemical Engineering": [130, 235, 215], "Materials Science": [150, 180, 205],
    "Energy": [150, 225, 255], "Earth and Planetary Sciences": [145, 115, 245],
    "Environmental Science": [40, 175, 175],
    "Agricultural and Biological Sciences": [150, 215, 70],
    "Biochemistry, Genetics and Molecular Biology": [70, 220, 120],
    "Immunology and Microbiology": [195, 240, 130], "Neuroscience": [40, 170, 90],
    "Pharmacology, Toxicology and Pharmaceutics": [215, 230, 50],
    "Medicine": [255, 85, 85], "Nursing": [255, 150, 165], "Dentistry": [255, 205, 215],
    "Health Professions": [235, 60, 135], "Veterinary": [255, 125, 75],
    "Social Sciences": [255, 200, 55], "Arts and Humanities": [215, 135, 255],
    "Economics, Econometrics and Finance": [255, 160, 30],
    "Business, Management and Accounting": [235, 220, 140], "Psychology": [255, 130, 225],
    "Decision Sciences": [200, 155, 105],
}


def build_fields():
    data = get_cached("openalex", "https://api.openalex.org/fields", {"per_page": 50}, budget=2)
    out = {}
    for f in sorted(data["results"], key=lambda r: int(short_id(r["id"]))):
        fid, name = short_id(f["id"]), f["display_name"]
        district, icon = DISTRICTS[name]
        out[fid] = {"name": name, "domain": (f.get("domain") or {}).get("display_name"),
                    "district": district, "icon": icon, "color": COLORS[name],
                    "source": f"https://openalex.org/fields/{fid}"}
    return out


def main():
    alliances = build_alliances()
    write_json(CURATED / "alliances.json", alliances, compact=False)
    fields = build_fields()
    write_json(CURATED / "fields_meta.json", fields, compact=False)
    missing = [m["name"] for a in alliances.values() for m in a["members"] if not m["ror"]]
    print(f"alliances: {len(alliances)}, member rows: {sum(len(a['members']) for a in alliances.values())}, "
          f"missing ROR: {missing}")
    print(f"fields: {len(fields)}; unverified alliances: "
          f"{[k for k, a in alliances.items() if not a['verified']]}")


if __name__ == "__main__":
    main()
