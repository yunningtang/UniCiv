// Loads web/data/*.json (or web/dev/fixture/*.json with ?fixture=1) and builds derived indexes:
// land/coast sets, territory candidates, cached H3 edges for border drawing, rankings.

const REQUIRED = ['universities', 'countries', 'grid'];
const OPTIONAL = { fields: {}, alliances: {}, wonders: {}, meta: {} };

export function dataBase() {
  const p = new URLSearchParams(location.search);
  const fixture = p.has('fixture') && p.get('fixture') !== '0';
  return { fixture, base: fixture ? 'dev/fixture/' : 'data/' };
}

export async function loadAll(onMsg = () => {}) {
  const { fixture, base } = dataBase();
  const raw = {};
  const names = [...REQUIRED, ...Object.keys(OPTIONAL)];
  await Promise.all(names.map(async (n) => {
    let r;
    try { r = await fetch(base + n + '.json', { cache: 'no-cache' }); } catch (e) { r = null; }
    if (!r || !r.ok) {
      if (REQUIRED.includes(n)) throw new Error(`Could not load ${base}${n}.json` + (fixture ? '' : ' — run the pipeline, or open with ?fixture=1 for development data'));
      raw[n] = OPTIONAL[n];
      return;
    }
    raw[n] = await r.json();
    onMsg(`Loaded ${n}`);
  }));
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
  return D;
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
