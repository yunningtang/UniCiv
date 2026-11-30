# UniCiv — spec and data contract

A Civilization-style world map of real universities, built only from open data.
Universities are **cities**, countries are **civilizations**, research fields are **districts**,
Nobel / Turing / Fields laureates are **great people**, founding year drives a **timeline from 1088**.

This file is the contract between the data pipeline (`pipeline/`) and the static site (`web/`).
If you change a field here, change both sides.

## Layout

```
pipeline/            Python 3.12, run with .venv/Scripts/python (h3 4.x, shapely 2.x, requests)
  common.py          shared helpers: cached HTTP GET (cache under data/raw/), polite UA, retries
  fetch_openalex.py  -> data/interim/openalex.json
  fetch_wikidata.py  -> data/interim/wikidata.json      (reads openalex.json for Wikidata QIDs)
  fetch_worldbank.py -> data/interim/worldbank.json
  build_grid.py      -> data/interim/grid.json          (land hexes + terrain from Natural Earth)
  curated/           hand-curated tables WITH a source URL per row: alliances.json, fields.json
  build.py           merges everything -> web/data/*.json ; prints a sanity report
  run_all.py         runs the steps in order
data/raw/            HTTP cache (git-ignored)
data/interim/        per-source outputs (git-ignored)
web/                 static site, no build step. index.html + js/*.js (ES modules) + css/
web/data/            final JSON consumed by the site (committed)
```

Libraries in the browser come from CDNs with pinned versions only:
deck.gl `https://unpkg.com/deck.gl@9.0.38/dist.min.js`, h3-js `https://unpkg.com/h3-js@4.1.0/dist/h3-js.umd.js`.
No bundler, no npm install needed to run the site: `python -m http.server -d web 8000`.

## Network budget (important)

OpenAlex without an API key shares a **$0.10/day budget per IP (~1000 requests)**. Never ask for or create an API key.
Every HTTP response is cached in `data/raw/` and reused; re-running must make zero new requests.
Use `per_page=200` + `cursor` paging and `select=` to keep requests low. Hard cap for OpenAlex: 300 requests per run.
Wikidata SPARQL: batches of <=200 QIDs via `VALUES`, 1 request/sec, User-Agent `UniCiv/0.1 (open-data research map)`.
Do not put any personal data (names, emails) in requests.

## Universe

Top **3000** OpenAlex institutions with `type:education`, sorted by `works_count` desc, that have a latitude/longitude.
Duplicate OpenAlex records (same name, one in the other's `lineage`) are merged by keeping the one with more works.
H3 resolution **3** (~12,400 km² cells, ~60 km edge) for city placement and the world grid.
If two universities fall in the same cell they share the cell; the bigger one is the "capital" of that tile.

## web/data files

### `universities.json` — array, sorted by `rank` asc
```jsonc
{
  "id": "I27837315",            // OpenAlex short id
  "rank": 1,                    // by works_adj among the 3000
  "name": "University of Michigan",
  "acronym": "UM",              // or null
  "country": "US",              // ISO2
  "city": "Ann Arbor",
  "lat": 42.27756, "lng": -83.74088,
  "h3": "832ab5fffffffff",      // res 3
  "ror": "00jmfr291",           // or null
  "wikidata": "Q230492",        // or null
  "homepage": "https://...",    // or null
  "founded": 1817,              // year, Wikidata P571; null if unknown
  "works": 1034528, "cites": 29526514, "h_index": 1489, "i10": 282207,
  "works_adj": 600251,          // works minus bulk-deposit spike excess (spike year counted as the mean of its neighbours)
  "mean_citedness_2y": 4.73,
  "oa_share": 0.74,             // oa_works / works over last 5 complete years from counts_by_year
  "growth": 1.12,               // works in last 3 complete years / works in the 3 before; null if too small
  "works_by_year": [[2016, 21000], ...],  // last 10 complete years
  "spike_years": [2022],        // optional: bulk-deposit spike years in that window (1-4 consecutive years > 1.6x both neighbours)
  "students": 47907,            // Wikidata P2196 latest value, or null
  "staff": 7000,                // Wikidata P1128 latest value, or null
  "endowment_usd": 1.79e10,     // Wikidata P6589 (only when unit is USD), or null
  "religion": "Catholic",       // normalized label from Wikidata P140, or null (= secular/unknown)
  "laureates": {"nobel": 26, "turing": 1, "fields": 0},   // alumni ∪ faculty, deduplicated per person
  "great_people": [{"name": "...", "award": "nobel", "year": 1999, "rel": "alumnus"}],  // up to 12, newest first
  "fields": {"17": 0.21, "27": 0.18},  // OpenAlex field id -> estimated share of works (sums to 1): listed top-topic counts,
                                       // unlisted works spread by OpenAlex's global field totals
  "districts": [{"field": "17", "rca": 3.1}],  // up to 3 fields with RCA >= 1.2 (share / global share) and share >= 2%,
                                               // ordered by share x ln(RCA)
  "alliances": ["russell"],     // ids from alliances.json
  "yields": {"science": 0, "production": 0, "gold": 0, "food": 0, "culture": 0, "faith": 0},
  "wonders": ["oldest-active"], // ids from wonders.json
  "tier": 1,                     // 1..5 by rank quantile (1 = top 2%), sets territory radius
  "system": true                 // optional: OpenAlex name ends in "System" (a parent of campuses); no wonders, never a capital
}
```

**Yields** — Civ-style small integers 0–99, computed in `build.py`, each documented in sources.json:
- science  = log-scaled `cites`
- production = log-scaled `works_adj`
- gold = log-scaled `endowment_usd` (0 if unknown)
- food = log-scaled `students` (0 if unknown)
- culture = years since founding (capped) + Arts & Humanities / Social Sciences share bonus
- faith = 8 if `religion` is set, else 0

**Citizens line** (the usaciv "1 in 4 workers is an engineer" idea) is computed in the browser from `fields`
against the global shares in `meta.json`: "1 in N of its papers is Computer Science; worldwide 1 in M".

### `countries.json` — object keyed by ISO2
```jsonc
{"US": {"name": "United States", "wb_name": "United States", "civ": "American", "color": [r,g,b], "capital_uni": "I136199984",
        "uni_count": 412, "works": 0, "cites": 0, "laureates": 0,
        "tertiary_enrollment": 79.4, "rd_pct_gdp": 3.46, "gdp_pc_usd": 82769, "population": 334914895,
        "wb_year": {"tertiary_enrollment": 2021, ...}}}
```
`name`: short display name (shortest comma-free of the World Bank name and the Wikidata label); `wb_name`: World Bank name or null.
`capital_uni`: the university with the most `works_adj`, systems excluded.
`color`: stable, distinct, readable on the dark map; neighbors should differ; the 12 largest civilizations get distinct colours.

### `grid.json`
```jsonc
{"res": 3, "cells": [["832ab5fffffffff", "g"], ...]}   // land cells only (every university's own cell is land); terrain code
```
Terrain codes, all derived from real data (Natural Earth 1:50m physical layers, latitude, distance to coast):
`s` snow/glacier (ne glaciated areas, or |lat|>66 with Antarctica/Greenland), `t` tundra (|lat| 60–66 not glaciated),
`d` desert (ne geography_regions_polys featurecla Desert), `m` mountains (featurecla Range/mtn), `g` grassland,
`p` plains, `f` forest — g/p/f by a documented rule from latitude bands (and nothing invented).
One code per cell; the site works out coasts itself (land cells with a non-land neighbor).

### `fields.json` — the 26 OpenAlex fields
```jsonc
{"17": {"name": "Computer Science", "domain": "Physical Sciences", "district": "Compute Campus",
        "icon": "⌨", "color": [r,g,b], "global_share": 0.071}}
```

### `alliances.json`
```jsonc
{"russell": {"name": "Russell Group", "country": "GB", "source": "https://russellgroup.ac.uk/about/our-universities/",
             "members": ["I40120149", ...]}}   // OpenAlex ids resolved by build.py from curated ROR ids / names
```
At least: Ivy League, Russell Group, C9 League, Group of Eight, U15 (Canada), LERU, Big Ten, IDEA League, RU11 (Japan).

### `wonders.json` — rule-based, every rule stated
```jsonc
{"oldest-active": {"name": "Studium Generale", "rule": "10 oldest founding years among the 3000",
                   "members": ["I...", ...]}}
```
At least: oldest universities (by founding year), most Nobel laureates (top 10), highest h-index (top 10),
largest endowment (top 10), fastest growing (top 10 by growth, works>=5000), most open (top 10 by oa_share, works>=20000).

### `meta.json`
```jsonc
{"built": "2026-11-29", "n": 3000, "global_field_share": {"17": 0.071, ...},
 "lenses": [...], "sources": [{"id": "openalex", "name": "OpenAlex", "url": "https://openalex.org", "license": "CC0",
                               "used_for": "institutions, geo, works, citations, topics", "retrieved": "2026-11-29"}],
 "caveats": ["OpenAlex covers English-language STEM best; humanities and the Global South are undercounted", ...]}
```

## The site

Dark Civ-like map (deck.gl, OrthographicView or MapView, no tile server needed):
- **World grid**: land hexes from grid.json colored by terrain; cells inside a civilization's territory get the country color border/tint.
- **Territory**: each university owns its cell plus a k-ring by tier (tier1 k=2, tier2–3 k=1, else 0).
  Conflicts go to the university with more works. Borders between different countries are drawn.
- **Cities**: a marker per university, size by tier, label for tier 1–2 when zoomed in; click → city panel.
- **City panel**: name, civ, founded, yields row, districts (icon + name + RCA), citizens line, great people,
  alliances, wonders, works-by-year sparkline, links (OpenAlex, Wikidata, ROR, homepage).
- **Timeline**: slider 1088 → 2026 with play button; only cities founded ≤ year are shown (unknown founding = shown from 1950 and flagged).
- **Lenses** (dropdown, recolors cities/territory): Civilization, Science, Specialty district, Founding era,
  Open access, Growth, Great people, Faith origin, Students, Country tertiary enrollment, Country R&D % GDP.
  Each lens has a legend.
- **Advisors** (4+): short rule-based remarks computed from data for the selected city or civ
  (Science, Economic, Culture, Faith), e.g. "Your Compute Campus is 4.1× the world average."
- **Civilization panel**: click a country label or pick from list → stats, capital, top cities, World Bank context.
- **Explorer**: pick any two numeric columns → scatter plot (canvas/SVG, log axes option) + sortable table;
  hovering/clicking a row or dot highlights the city on the map, and vice versa.
- **Search** by university name.
- **"?" panel**: what everything means, every rule, and links to every data source and its license, plus caveats.

Must work at 1280×800 and stay usable on a phone (panels become bottom sheets). No horizontal page scroll.

## v2 additions: Chinese (zh) + more detail

Language: the site is bilingual, **Chinese by default**, English via a toggle (`?lang=en`, remembered in localStorage).
Every display string that comes from data has a `_zh` sibling; the site shows `x_zh || x` in Chinese mode, `x` in English.
Chinese names come from Wikidata labels (fallback chain zh-cn → zh-hans → zh → zh-hant → zh-tw → zh-hk); hand-written
Chinese text (rules, lens texts, district names, wonder names, caveats) lives in `pipeline/curated/zh.json` and is
merged by build.py. Missing zh → fall back to English, never to machine-garbled text.

### universities.json — new fields (all optional, null when unknown)
```jsonc
"name_zh": "清华大学", "desc_zh": "中华人民共和国北京市的公立大学", "desc_en": "public university in Beijing, China",
"image": "https://commons.wikimedia.org/wiki/Special:FilePath/<file>?width=320",   // Wikidata P154 logo, else P18
"motto": "自强不息，厚德载物",                     // Wikidata P1451, prefer zh, else any language; "motto_lang": "zh"
"rank_country": 3, "n_country": 394,              // by works_adj within the country
"rank_cites": 25, "rank_h": 30,                   // global ranks among the 3000
"cites_per_work": 32.3,
"oa_by_year": [[2016, 0.41], ...],                // last 10 complete years, spike years marked null
"cites_by_year": [[2016, 400000], ...],           // citations received per year (OpenAlex counts_by_year), last 10 complete years
"similar": ["I...", ...],                         // 6 nearest by cosine of `fields` among universities within 0.5 log10 of works_adj, other countries first-class
"laureate_ids": ["Q937", ...]                     // all laureates (people.json keys), not capped
```

### countries.json — new fields
```jsonc
"name_zh": "中国", "civ_zh": "中华",              // civ_zh + "文明" is shown as 中华文明
"top_unis": ["I...", ...],                        // top 10 by works_adj
"fields": {"17": 0.11, ...}, "districts": [{"field": "17", "rca": 1.8}],   // works-weighted field shares, RCA vs world
"oa_share": 0.6, "cites_per_work": 18.2,
"founded_by_decade": [[1850, 3], ...],            // founding decade histogram of its universities
"oldest_uni": "I...", "laureate_ids": ["Q..."],
"ranks": {"works": 2, "cites": 2, "laureates": 5, "uni_count": 1}   // among countries
```

### New files
- `people.json`: `{QID: {name, name_zh, award: ["nobel"...], years: {nobel: 1957}, prize_zh?: "诺贝尔物理学奖", prize: "Nobel Prize in Physics",
  unis: [{id, rel}], image?}}` — every laureate linked to one of the 3000.
- `wonders.json` / `alliances.json` / `fields.json`: add `name_zh`, `rule_zh`, `district_zh`, `desc_zh` (fields: one-sentence explanation).
- `meta.json`: every lens gets `name_zh`, `description_zh`; `rules_zh`, `caveats_zh`, sources get `used_for_zh`; `glossary` list
  `[{term, term_zh, text, text_zh}]` explaining every metric (works, citations, h-index, i10, 2-yr mean citedness, OA share,
  growth, RCA, district, tier, yields, territory, spike years, founding-date caveats).

### More wonders (each with a stated rule)
most-cited (top 10 by cites), highest-impact (cites_per_work, works ≥ 20 000), largest-student-body (top 10 students),
rising-stars (founded ≥ 1990, top 10 by works_adj), plus the existing ones.

### More lenses
Citation impact (cites_per_work), h-index, Endowment, Alliance membership (colour by alliance), University age (years).

### Site additions
- Top bar: language toggle 中/EN; views: 地图 · 伟人堂 (people list with filters by award / decade / country, click → city) ·
  奇观 (all wonders with members and rules) · 联盟 (alliance comparison table; selecting one highlights members on the map) · 探索器.
- City panel: logo, zh description, motto; global rank / country rank / citation rank; yields with tooltips;
  all 26 fields as a sorted horizontal bar chart vs world share; trend charts (works, OA %, citations per year);
  full laureate list; similar universities (clickable); alliances; wonders; inline advisor remarks.
- Civ panel: ranks among countries; World Bank figures vs world median; top-10 table; field strength bars;
  founding-decade histogram; laureate list; oldest and capital; alliances present.
- Advisors give 3–5 remarks each, in the current language.
- Help ("?"): full Chinese/English guide — how Civ concepts map to data, glossary, every rule, sources with links/licenses, caveats.
