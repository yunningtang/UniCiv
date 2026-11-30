# UniCiv

> **中文简介**：UniCiv 是一张《文明》风格的世界地图，全部用开放数据制作。3000 所大学是"城市"，国家是"文明"，研究领域是"区域"，诺贝尔、图灵和菲尔兹奖得主是"伟人"，时间轴从 1088 年（博洛尼亚大学）开始。数据来自 OpenAlex、Wikidata、世界银行和 Natural Earth，每条数据都有来源和许可证。用 `.venv/Scripts/python pipeline/run_all.py` 生成数据，用 `python -m http.server -d web 8000` 打开网站。数值有局限（见下方 Caveats），不要当作大学排名。

A Civilization-style world map of the world's 3000 most prolific universities, built only from open data.
It is a static site (deck.gl + H3, no build step) fed by a small Python pipeline. Every number on the map
comes from a cited open source, and every rule that turns numbers into game concepts is written down in
`web/data/meta.json` (`rules`) and shown in the site's "?" panel.

## How Civ concepts map to data

| Civ concept | UniCiv | Data |
|---|---|---|
| City | University (top 3000 OpenAlex `type:education` institutions by works) | OpenAlex |
| City tile | H3 resolution-3 cell (~12,400 km²) of the university's coordinates; universities in the same cell share it, the biggest is the tile capital | OpenAlex + H3 |
| Civilization | Country (ISO2); name from the World Bank, civilization name from the Wikidata demonym (P1549) | World Bank, Wikidata |
| Capital | The country's university with the most works | OpenAlex |
| Territory | Each university claims its cell plus a ring by tier (tier 1: 2 rings, tiers 2-3: 1 ring); conflicts go to the bigger one | derived |
| Tier | 1 = top 2% by works, 2 = top 10%, 3 = top 25%, 4 = top 50%, 5 = rest | OpenAlex |
| Districts | Up to 3 OpenAlex fields with RCA (share / global share) ≥ 1.2 and share ≥ 2% | OpenAlex topics |
| Great people | Nobel, Turing and Fields laureates among alumni (P69) or faculty (P108) | Wikidata |
| Wonders | Top-10 lists by stated rules: oldest founding year, most Nobel / Turing / Fields laureates, highest h-index, largest endowment, fastest growth (works ≥ 5000), most open access (works ≥ 20000) | OpenAlex, Wikidata |
| Alliances | Ivy League, Russell Group, C9, Group of Eight, U15, LERU, Big Ten, IDEA League, RU11; curated with ROR ids and a source URL each | curated + ROR |
| Timeline | Founding year (Wikidata P571), 1088 → 2026; unknown years appear from 1950 and are flagged | Wikidata |
| Terrain | Land hexes and snow / tundra / desert / mountains from Natural Earth 1:50m; grassland / plains / forest from latitude bands | Natural Earth |

**Yields** (integers 0-99):
- **Science**: log-scaled citations.
- **Production**: log-scaled works.
- **Gold**: log-scaled endowment in USD (Wikidata P6589); 0 if unknown.
- **Food**: log-scaled students (Wikidata P2196); 0 if unknown.
- **Culture**: age since founding, capped at 938 years and worth up to 70, plus up to 29 for the Arts & Humanities and Social Sciences share.
- **Faith**: 8 if Wikidata records a religious affiliation (P140).

The exact formulas and the scale endpoints are in `meta.json` under `rules` and `yield_scales`.

## Data sources and licenses

| Source | Used for | License |
|---|---|---|
| [OpenAlex](https://openalex.org) | institutions, coordinates, works, citations, h-index, open access, topics, the 26 fields | CC0 |
| [Wikidata](https://www.wikidata.org) | founding year, students, staff, endowment, religion, laureates, demonyms | CC0 |
| [World Bank WDI](https://data.worldbank.org) | country names, tertiary enrollment, R&D % GDP, GDP per capita, population | CC BY 4.0 |
| [Natural Earth](https://www.naturalearthdata.com) 1:50m | land, glaciated areas, geography regions (terrain) | Public domain |
| [ROR](https://ror.org) | matching curated alliance members to OpenAlex | CC0 |
| Alliance pages (URL per alliance in `web/data/alliances.json`) | alliance membership | facts; Wikipedia (CC BY-SA 4.0) where marked unverified |
| [H3](https://h3geo.org), [deck.gl](https://deck.gl) | grid and rendering (software) | Apache-2.0, MIT |

Data was retrieved on 2026-11-29.

## Running it

Pipeline (Python 3.12 venv; `pip install -r requirements.txt` for `requests`, `h3` 4.x, `shapely` 2.x and `opencc-python-reimplemented`, which converts traditional Wikidata labels to simplified Chinese):

```
.venv/Scripts/python pipeline/run_all.py
```

This runs `fetch_openalex.py`, `fetch_wikidata.py`, `fetch_worldbank.py`, `build_grid.py` and `build.py` in that order.
- Every HTTP response is cached under `data/raw/`, so a re-run is fully offline.
- Per-source outputs go to `data/interim/`.
- The final files go to `web/data/` (about 3.4 MB in total).
- `build.py` prints a sanity report: coverage, sample rows, wonders and file sizes.

The curated tables in `pipeline/curated/` (alliances, field themes, civilization names) are inputs. They are regenerated with `pipeline/curated/build_curated.py`.

OpenAlex is used without an API key. Its anonymous budget is small, so the fetcher pages with `page=` and `per_page=200`, about 15 requests in all. Cursor paging needs a key.

Site:

```
python -m http.server -d web 8000     # then open http://localhost:8000/
```

`?fixture=1` loads the synthetic development data in `web/dev/fixture/` instead of `web/data/`.

## Caveats

These are also listed in `meta.json` and the "?" panel.

**Coverage and fields**
- OpenAlex covers English-language STEM best. Humanities and the Global South are undercounted.
- Field shares come from the ~25 top topics OpenAlex lists per institution, not from all works, so small fields are undercounted. The "citizens line" and districts inherit this.

**Indexing artifacts.** OpenAlex has artifacts from bulk deposits such as datasets and thesis repositories.
- **Topics:** a single topic larger than 20% of works at an institution with ≥ 100k works is dropped (12 topics at Michigan, Nagoya, Hokkaido and Cape Town).
- **Year spikes:** a year with more than 3× the institution's median yearly output is flagged in `spike_years` and left out of open-access share and growth. This affects 418 universities; Michigan in 2022 is one example.
- These spikes still count in `works` and therefore in rank and tier, as OpenAlex reports them. Michigan is #1 partly because of its 2022 spike.

**Time series.** 2026 is incomplete and is left out of time series. OpenAlex reports 2010-2011 citation counts as 0.

**Founding years** are Wikidata's earliest P571 value. Some trace a predecessor institution (Parma 962, Al-Azhar 970, Hunan 976), which shapes the "oldest" wonder.

**Wikidata coverage**
- Founding year: 96% of universities.
- Students: 43%.
- Staff: 26%.
- Endowment in USD: 9%.
- Religion: 1.6%.
- Missing values give 0 food or gold, which is not a measured zero.

**Laureates**
- Laureates are alumni or faculty, plus sub-units (colleges, institutes) credited to their parent.
- The Economics prize is not included.
- Wikidata already lists some 2026 awards.

**Countries and terrain**
- World Bank values use each country's latest year, so years differ across countries.
- Taiwan and Réunion are not in the World Bank list; their names come from Wikidata and they have no World Bank context.
- Grassland, plains and forest come from latitude bands, which is a coarse proxy and not land cover.
- Very small islands are not on the land grid.

**Alliances.** Ivy League, C9 and Big Ten membership was checked against Wikipedia, not an official machine-readable page.

**Not a ranking.** The yields are game mechanics, not a university ranking.

## Layout

See `SPEC.md` for the data contract between `pipeline/` and `web/`. `build.py` adds a few optional fields beyond the contract:
- universities: `spike_years`
- countries: `civ_source`, `in_world_bank`
- alliances: `verified`, `curated_members`, `checked_against`
- fields: `source`
- meta: `rules`, `yield_scales`, `grid_rules`
