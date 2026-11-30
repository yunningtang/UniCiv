// Loads web/data/*.json (or web/dev/fixture/*.json with ?fixture=1) and builds derived indexes:
// land/coast sets, territory candidates, cached H3 edges for border drawing, rankings.

const REQUIRED = ['universities', 'countries', 'grid'];
const OPTIONAL = { fields: {}, alliances: {}, wonders: {}, meta: {}, people: null };

export function dataBase() {
  const p = new URLSearchParams(location.search);
  const fixture = p.has('fixture') && p.get('fixture') !== '0';
  return { fixture, base: fixture ? 'dev/fixture/' : 'data/' };
}

export async function loadAll(onMsg = () => {}) {
  const { fixture, base } = dataBase();
  const raw = {};
  // people.json only exists in v2 builds (universities then carry laureate_ids); it is fetched after the
  // others so that a v1 build does not log a 404
  const names = [...REQUIRED, ...Object.keys(OPTIONAL).filter((n) => n !== 'people')];
  await Promise.all(names.map(async (n) => {
    let r;
    try { r = await fetch(base + n + '.json', { cache: 'no-cache' }); } catch (e) { r = null; }
    if (!r || !r.ok) {
      if (REQUIRED.includes(n)) throw new Error(`Could not load ${base}${n}.json` + (fixture ? '' : ' — run the pipeline, or open with ?fixture=1 for development data'));
      raw[n] = OPTIONAL[n];
      return;
    }
    raw[n] = await r.json();
    onMsg(n);
  }));
  raw.people = null;
  if (Array.isArray(raw.universities) && raw.universities.some((u) => Array.isArray(u.laureate_ids))) {
    try {
      const r = await fetch(base + 'people.json', { cache: 'no-cache' });
      if (r.ok) { raw.people = await r.json(); onMsg('people'); }
    } catch { /* optional */ }
  }
  return prepare(raw, fixture);
}

const kForTier = (t) => (t === 1 ? 2 : t === 2 || t === 3 ? 1 : 0);

function prepare(raw, fixture) {
  const h3 = window.h3;
  const D = {
    fixture,
    unis: [...raw.universities].sort((a, b) => a.rank - b.rank),
    countries: raw.countries || {},
    fields: raw.fields || {},
    alliances: raw.alliances || {},
    wonders: raw.wonders || {},
    meta: raw.meta || {},
    people: raw.people && typeof raw.people === 'object' ? raw.people : null,
    gridRes: raw.grid.res ?? 3,
  };
  D.byId = new Map(D.unis.map((u) => [u.id, u]));
  D.globalShare = { ...Object.fromEntries(Object.entries(D.fields).map(([k, f]) => [k, f.global_share])), ...(D.meta.global_field_share || {}) };

  // land cells + coasts (land with a non-land neighbour) + water rings 1..WATER_RINGS cells off the coast
  // (ring 1 = shallow coast water; outer rings fade toward the deep-ocean background, so narrow seas
  // read as continuous water instead of holes)
  D.land = new Map(raw.grid.cells.map(([h, t]) => [h, t]));
  const WATER_RINGS = 3;
  const waterD = new Map();
  D.cells = raw.grid.cells.map(([h, t]) => {
    let coast = false;
    for (const n of h3.gridDisk(h, 1)) if (!D.land.has(n)) { coast = true; waterD.set(n, 1); }
    return { h, t, coast };
  });
  let front = [...waterD.keys()];
  for (let d = 2; d <= WATER_RINGS; d++) {
    const next = [];
    for (const c of front) for (const n of h3.gridDisk(c, 1)) if (!D.land.has(n) && !waterD.has(n)) { waterD.set(n, d); next.push(n); }
    front = next;
  }
  D.water = [...waterD].map(([h, d]) => ({ h, d }));
  D.waterRings = WATER_RINGS;

  // per-university derived fields
  for (const u of D.unis) {
    const L = u.laureates || {};
    u.lt = (L.nobel || 0) + (L.turing || 0) + (L.fields || 0);
    u.foundedEff = u.founded ?? 1950;
    u.topDistrict = u.districts?.[0]?.field ?? null;
    const k = kForTier(u.tier);
    // territory is land only (the pipeline makes every university's own cell land)
    const disk = (k ? h3.gridDisk(u.h3, k) : [u.h3]).filter((c) => D.land.has(c));
    u.disk = disk.length ? disk : [u.h3];
  }
  // spike-adjusted works (works_adj) decide tile capitals and territory conflicts, like rank does
  D.worksOf = (u) => u.works_adj ?? u.works ?? 0;
  D.byWorks = [...D.unis].sort((a, b) => D.worksOf(b) - D.worksOf(a));

  // universities per cell (bigger first = capital of the tile) and per country
  D.cellUnis = new Map();
  D.countryUnis = new Map();
  for (const u of D.byWorks) {
    if (!D.cellUnis.has(u.h3)) D.cellUnis.set(u.h3, []);
    D.cellUnis.get(u.h3).push(u);
  }
  for (const u of D.unis) {
    if (!D.countryUnis.has(u.country)) D.countryUnis.set(u.country, []);
    D.countryUnis.get(u.country).push(u);
  }
  // country fallback entries for codes missing in countries.json
  for (const iso of D.countryUnis.keys()) {
    if (!D.countries[iso]) D.countries[iso] = { name: iso, civ: iso, color: [160, 160, 160], capital_uni: D.countryUnis.get(iso)[0].id, uni_count: D.countryUnis.get(iso).length };
  }

  // rankings: rank(u, key) among universities with a value, 1 = highest (or lowest with asc)
  const rankCache = new Map();
  D.rank = (u, key, asc = false) => {
    const ck = key + (asc ? ':a' : ':d');
    if (!rankCache.has(ck)) {
      const vals = D.unis.map((x) => [x.id, getPath(x, key)]).filter(([, v]) => v != null);
      vals.sort((a, b) => (asc ? a[1] - b[1] : b[1] - a[1]));
      const m = new Map();
      let lastV, lastR = 0;
      vals.forEach(([id, v], i) => { if (v !== lastV) { lastR = i + 1; lastV = v; } m.set(id, lastR); });
      rankCache.set(ck, { m, n: vals.length });
    }
    const { m, n } = rankCache.get(ck);
    return { r: m.get(u.id) ?? null, n };
  };

  // cached H3 directed edges: cell -> [[dest, [[lng,lat],[lng,lat]]], ...]
  const edgeMemo = new Map();
  D.cellEdges = (c) => {
    let e = edgeMemo.get(c);
    if (!e) {
      e = h3.originToDirectedEdges(c).map((ed) => {
        const b = h3.directedEdgeToBoundary(ed).map(([lat, lng]) => [lng, lat]);
        if (Math.abs(b[0][0] - b[1][0]) > 180) b[1][0] += b[1][0] < b[0][0] ? 360 : -360;
        return [h3.getDirectedEdgeDestination(ed), b];
      });
      edgeMemo.set(c, e);
    }
    return e;
  };
  const centerMemo = new Map();
  D.cellCenter = (c) => {
    let p = centerMemo.get(c);
    if (!p) { const [lat, lng] = h3.cellToLatLng(c); p = [lng, lat]; centerMemo.set(c, p); }
    return p;
  };
  deriveV2(D);
  return D;
}

const NOW = 2026;
function median(a) {
  const s = a.filter((v) => v != null && Number.isFinite(v)).sort((x, y) => x - y);
  if (!s.length) return null;
  const i = (s.length - 1) / 2, lo = Math.floor(i), hi = Math.ceil(i);
  return (s[lo] + s[hi]) / 2;
}

/**
 * Everything the v2 data adds (ranks, people, similar, country aggregates) is also derived here from v1 fields
 * when missing, so the site works with both builds. Values present in the data always win.
 */
function deriveV2(D) {
  const relZh = D.meta.enums_zh?.religion || {};
  for (const u of D.unis) {
    if (u.religion && !u.religion_zh && relZh[u.religion]) u.religion_zh = relZh[u.religion];
    u.cpw = u.cites_per_work ?? (u.works ? u.cites / u.works : null);
    u.age = u.founded != null ? Math.max(0, NOW - u.founded) : null;
  }
  for (const [, us] of D.countryUnis) {
    const sorted = [...us].sort((a, b) => D.worksOf(b) - D.worksOf(a));
    sorted.forEach((u, i) => { u.rankC = u.rank_country ?? i + 1; u.nC = u.n_country ?? sorted.length; });
  }
  // ---- people: people.json, else the capped great_people lists merged per person ----
  const list = [];
  if (D.people) {
    for (const [qid, p] of Object.entries(D.people)) {
      if (!p) continue;
      const aw = Array.isArray(p.award) ? p.award : p.award ? [p.award] : Object.keys(p.years || {});
      // `prizes` (one entry per prize, e.g. Curie's two Nobels) wins over award + years
      const awards = Array.isArray(p.prizes) && p.prizes.length
        ? p.prizes.map((x) => ({ award: x.award, year: x.year ?? null, prize: x.prize || null, prize_zh: x.prize_zh || null }))
        : aw.map((a) => ({ award: a, year: p.years?.[a] ?? null, prize: aw.length === 1 ? p.prize || null : null, prize_zh: aw.length === 1 ? p.prize_zh || null : null }));
      const unis = (p.unis || []).filter((x) => x && D.byId.has(x.id));
      list.push({ id: qid, name: p.name || qid, name_zh: p.name_zh || null, prize: p.prize || null, prize_zh: p.prize_zh || null,
        awards, unis, image: p.image || null });
    }
    D.peopleFull = true;
  } else {
    const m = new Map();
    for (const u of D.unis) for (const g of u.great_people || []) {
      const k = g.name + '|' + g.award;
      let p = m.get(k);
      if (!p) m.set(k, (p = { id: k, name: g.name, name_zh: g.name_zh || null, awards: [{ award: g.award, year: g.year ?? null }], unis: [] }));
      if (!p.unis.some((x) => x.id === u.id)) p.unis.push({ id: u.id, rel: g.rel || null });
    }
    list.push(...m.values());
    D.peopleFull = false;
  }
  for (const p of list) {
    const ys = p.awards.map((a) => a.year).filter((y) => y != null);
    p.year = ys.length ? Math.min(...ys) : null;
    p.countries = [...new Set(p.unis.map((x) => D.byId.get(x.id)?.country).filter(Boolean))];
  }
  list.sort((a, b) => (b.year ?? 0) - (a.year ?? 0) || a.name.localeCompare(b.name));
  D.peopleList = list;
  D.personById = new Map(list.map((p) => [p.id, p]));
  const ofUni = new Map();
  for (const p of list) for (const x of p.unis) {
    if (!ofUni.has(x.id)) ofUni.set(x.id, []);
    ofUni.get(x.id).push({ p, rel: x.rel });
  }
  for (const u of D.unis) {
    // a v2 university lists laureate_ids (all of them); keep that coverage when present
    if (Array.isArray(u.laureate_ids) && D.people) {
      const rel = new Map((ofUni.get(u.id) || []).map((e) => [e.p.id, e.rel]));
      u.people = u.laureate_ids.map((q) => D.personById.get(q)).filter(Boolean).map((p) => ({ p, rel: rel.get(p.id) ?? null }));
    } else u.people = ofUni.get(u.id) || [];
    u.people.sort((a, b) => (b.p.year ?? 0) - (a.p.year ?? 0));
  }

  // ---- similar universities (v2: u.similar), else the same rule computed here ----
  const fkeys = Object.keys(D.fields).length ? Object.keys(D.fields) : Object.keys(D.globalShare);
  const vec = new Map(), nrm = new Map();
  for (const u of D.unis) {
    const v = fkeys.map((k) => u.fields?.[k] || 0);
    vec.set(u.id, v); nrm.set(u.id, Math.hypot(...v) || 1);
  }
  D.similarOf = (u) => {
    if (Array.isArray(u.similar)) return u.similar.map((id) => D.byId.get(id)).filter(Boolean);
    if (u._sim) return u._sim;
    const lw = Math.log10(Math.max(1, D.worksOf(u)));
    const a = vec.get(u.id), na = nrm.get(u.id);
    const cand = [];
    for (const x of D.unis) {
      if (x === u || x.system) continue;
      if (Math.abs(Math.log10(Math.max(1, D.worksOf(x))) - lw) > 0.5) continue;
      const b = vec.get(x.id);
      let dot = 0;
      for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
      cand.push([dot / (na * nrm.get(x.id)), x]);
    }
    cand.sort((p, q) => q[0] - p[0]);
    return (u._sim = cand.slice(0, 6).map((c) => c[1]));
  };

  // ---- country aggregates (v2 fields when present) ----
  const isoList = Object.keys(D.countries);
  for (const iso of isoList) {
    const c = D.countries[iso];
    const us = D.countryUnis.get(iso) || [];
    const agg = (c._agg = {});
    agg.works = c.works ?? us.reduce((a, u) => a + (u.works || 0), 0);
    agg.cites = c.cites ?? us.reduce((a, u) => a + (u.cites || 0), 0);
    agg.laureates = c.laureates ?? us.reduce((a, u) => a + u.lt, 0);
    agg.uni_count = c.uni_count ?? us.length;
    agg.cpw = c.cites_per_work ?? (agg.works ? agg.cites / agg.works : null);
    const oaW = us.filter((u) => u.oa_share != null).reduce((a, u) => a + (u.works || 0), 0);
    agg.oa = c.oa_share ?? (oaW ? us.reduce((a, u) => a + (u.oa_share != null ? u.oa_share * (u.works || 0) : 0), 0) / oaW : null);
    let fs = c.fields;
    if (!fs || typeof fs !== 'object') {
      fs = {};
      const wsum = us.reduce((a, u) => a + (u.works || 0), 0) || 1;
      for (const u of us) for (const [f, sh] of Object.entries(u.fields || {})) fs[f] = (fs[f] || 0) + (sh * (u.works || 0)) / wsum;
    }
    agg.fields = fs;
    const top = Array.isArray(c.top_unis) ? c.top_unis.map((id) => D.byId.get(id)).filter(Boolean) : [];
    agg.top = top.length ? top : us.slice(0, 10);
    agg.oldest = D.byId.get(c.oldest_uni) || us.filter((u) => u.founded != null).sort((a, b) => a.founded - b.founded || D.worksOf(b) - D.worksOf(a))[0] || null;
    let dec = c.founded_by_decade;
    if (!Array.isArray(dec)) {
      const m = new Map();
      for (const u of us) if (u.founded != null) { const d = Math.floor(u.founded / 10) * 10; m.set(d, (m.get(d) || 0) + 1); }
      dec = [...m].sort((a, b) => a[0] - b[0]);
    }
    agg.decades = dec;
    agg.people = Array.isArray(c.laureate_ids) && D.people
      ? c.laureate_ids.map((q) => D.personById.get(q)).filter(Boolean)
      : D.peopleList.filter((p) => p.countries.includes(iso));
  }
  const rankBy = (key) => {
    const arr = isoList.map((iso) => [iso, D.countries[iso]._agg[key]]).filter(([iso, v]) => v != null && (D.countryUnis.get(iso) || []).length).sort((a, b) => b[1] - a[1]);
    const m = new Map();
    let last, lr = 0;
    arr.forEach(([iso, v], i) => { if (v !== last) { lr = i + 1; last = v; } m.set(iso, lr); });
    return { m, n: arr.length };
  };
  const RK = { works: rankBy('works'), cites: rankBy('cites'), laureates: rankBy('laureates'), uni_count: rankBy('uni_count') };
  for (const iso of isoList) {
    const c = D.countries[iso], r = c.ranks || {};
    c._agg.ranks = Object.fromEntries(Object.keys(RK).map((k) => [k, { r: r[k] ?? RK[k].m.get(iso) ?? null, n: RK[k].n }]));
  }
  D.wbMedian = Object.fromEntries(['tertiary_enrollment', 'rd_pct_gdp', 'gdp_pc_usd', 'population'].map((k) => [k, median(isoList.map((iso) => D.countries[iso][k]))]));
}

export function getPath(o, path) {
  if (typeof path === 'function') return path(o);
  let v = o;
  for (const p of path.split('.')) { if (v == null) return null; v = v[p]; }
  return typeof v === 'number' && Number.isFinite(v) ? v : v ?? null;
}

export const isVisible = (u, year) => u.foundedEff <= year;

/**
 * Territory for a year: each visible university claims its cell + k-ring by tier;
 * conflicts go to the university with more works (processed in works order).
 * Returns owner map, border segments, country label anchors, tile capitals and visible city counts per civ.
 */
export function computeTerritory(D, year) {
  const owner = new Map();
  const tileCap = new Map();      // cell -> biggest university visible in that year (the tile capital)
  const civCount = new Map();     // ISO2 -> cities on the map in that year
  for (const u of D.byWorks) {
    if (!isVisible(u, year)) continue;
    if (!tileCap.has(u.h3)) tileCap.set(u.h3, u);
    civCount.set(u.country, (civCount.get(u.country) || 0) + 1);
    for (const c of u.disk) if (!owner.has(c)) owner.set(c, u);
  }
  const frontier = [];
  const between = [];
  const acc = new Map();
  for (const [c, u] of owner) {
    for (const [dest, path] of D.cellEdges(c)) {
      const o2 = owner.get(dest);
      if (o2 && o2.country === u.country) continue;
      if (!o2) frontier.push({ path, iso: u.country });
      else if (u.country < o2.country) between.push({ path, iso: u.country, iso2: o2.country });
    }
    const [lng, lat] = D.cellCenter(c);
    let a = acc.get(u.country);
    if (!a) acc.set(u.country, (a = { x: 0, y: 0, lat: 0, n: 0 }));
    const r = (lng * Math.PI) / 180;
    a.x += Math.cos(r); a.y += Math.sin(r); a.lat += lat; a.n++;
  }
  const labels = [...acc].map(([iso, a]) => ({
    iso, n: a.n, position: [(Math.atan2(a.y, a.x) * 180) / Math.PI, a.lat / a.n],
  }));
  return { owner, frontier, between, labels, tileCap, civCount };
}
