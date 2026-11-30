// Lenses recolor cities and territory. Each lens: {id, name, desc, cityColor(u), cellColor(u), legendHtml()}.
// Continuous lenses scale between the 2nd and 98th percentile of the actual data.
import { tok, ramp, rgb, esc, quantile, fmtNum, fmtPct, brighten } from './util.js';
import { getPath } from './data.js';

const rampStops = () => ['--ramp-1', '--ramp-2', '--ramp-3', '--ramp-4', '--ramp-5'].map(tok);
const divStops = () => [tok('--div-neg'), tok('--div-mid'), tok('--div-pos')];
const cat = (i) => tok(`--cat-${(i % 8) + 1}`);

function gradLegend(stops, lo, hi, note) {
  const g = `linear-gradient(90deg, ${stops.map((c) => rgb(c)).join(',')})`;
  return `<div class="legend-grad" style="background:${g}"></div>
    <div class="legend-scale"><span>${esc(lo)}</span><span>${esc(hi)}</span></div>
    <div class="legend-row"><span class="swatch" style="background:${rgb(tok('--nodata'))}"></span>No data</div>
    ${note ? `<div class="legend-note">${esc(note)}</div>` : ''}`;
}
const rows = (items) => items.map(([c, label]) => `<div class="legend-row"><span class="swatch" style="background:${rgb(c)}"></span>${esc(label)}</div>`).join('');

function continuous(D, { id, name, desc, get, fmt = fmtNum, log = false, diverging = false, center = 1, country = false }) {
  const valOf = country ? (u) => getPath(D.countries[u.country] || {}, get) : (u) => getPath(u, get);
  const src = country ? Object.values(D.countries).map((c) => getPath(c, get)) : D.unis.map(valOf);
  const vals = src.filter((v) => v != null && (!log || v > 0)).map((v) => (log ? Math.log10(v) : v)).sort((a, b) => a - b);
  let lo = quantile(vals, 0.02) ?? 0, hi = quantile(vals, 0.98) ?? 1;
  if (diverging) { const c = log ? Math.log10(center) : center; const d = Math.max(Math.abs(hi - c), Math.abs(c - lo)) || 1; lo = c - d; hi = c + d; }
  if (hi === lo) hi = lo + 1;
  const stops = diverging ? divStops() : rampStops();
  const nodata = tok('--nodata');
  const color = (u) => {
    let v = valOf(u);
    if (v == null || (log && v <= 0)) return nodata;
    if (log) v = Math.log10(v);
    return ramp(stops, (v - lo) / (hi - lo));
  };
  const show = (x) => fmt(log ? Math.pow(10, x) : x);
  return { id, name, desc, kind: country ? 'country' : 'city', cityColor: color, cellColor: color,
    legendHtml: () => gradLegend(stops, show(lo), show(hi), (log ? 'Log scale. ' : '') + 'Range: 2nd–98th percentile of the data.') };
}

export function buildLenses(D) {
  const nodata = tok('--nodata');
  const metaLens = new Map((Array.isArray(D.meta.lenses) ? D.meta.lenses : []).filter((l) => l && l.id).map((l) => [l.id, l]));
  const civColor = (u) => D.countries[u.country]?.color || nodata;

  // eras
  const ERAS = [[-Infinity, 1500, 'Medieval (before 1500)'], [1500, 1800, 'Renaissance & Enlightenment (1500–1799)'],
    [1800, 1900, 'Industrial (1800–1899)'], [1900, 1946, 'Modern (1900–1945)'], [1946, Infinity, 'Atomic & Information (1946+)']];
  const eraColor = (u) => { if (u.founded == null) return nodata; const i = ERAS.findIndex(([a, b]) => u.founded >= a && u.founded < b); return cat(i); };

  // faiths: categories present in data, most common first
  const faithCount = new Map();
  for (const u of D.unis) if (u.religion) faithCount.set(u.religion, (faithCount.get(u.religion) || 0) + 1);
  const faiths = [...faithCount].sort((a, b) => b[1] - a[1]).map(([r]) => r);
  const faithColor = (u) => (u.religion ? cat(Math.min(faiths.indexOf(u.religion), 7)) : nodata);

  // great people steps
  const GP = [[0, 0, 'None recorded'], [1, 1, '1'], [2, 5, '2–5'], [6, 20, '6–20'], [21, Infinity, '21+']];
  const gpStops = [nodata, ...rampStops().slice(1)];
  const gpColor = (u) => gpStops[GP.findIndex(([a, b]) => u.lt >= a && u.lt <= b)];

  const fieldColor = (f) => D.fields[f]?.color || nodata;
  const topFields = [...new Set(D.unis.map((u) => u.topDistrict).filter(Boolean))]
    .map((f) => [f, D.unis.filter((u) => u.topDistrict === f).length]).sort((a, b) => b[1] - a[1]);

  const lenses = [
    { id: 'civ', name: 'Civilization', desc: 'Cities and territory in the color of their country (civilization).', kind: 'city',
      cityColor: civColor, cellColor: civColor,
      legendHtml: (ctx = {}) => {
        // counts follow the timeline: cities of each civilization on the map in the selected year
        const cnt = ctx.civCount;
        const n = (iso, c) => (cnt ? cnt.get(iso) || 0 : c.uni_count ?? 0);
        const list = Object.entries(D.countries).map(([iso, c]) => [iso, c, n(iso, c)]).filter((x) => x[2] > 0)
          .sort((a, b) => b[2] - a[2] || a[1].name.localeCompare(b[1].name));
        return rows(list.slice(0, 12).map(([, c, k]) => [c.color, `${c.civ || c.name} (${k})`])) +
          `<div class="legend-note">Cities on the map${ctx.year ? ` in ${ctx.year}` : ''}.${list.length > 12 ? ` …and ${list.length - 12} more civilizations.` : ''}</div>`;
      } },
    continuous(D, { id: 'science', name: 'Science', desc: 'Science yield: log-scaled citations.', get: 'yields.science' }),
    { id: 'specialty', name: 'Specialty district', desc: 'Color of the top district: the field with the highest RCA (≥ 1.2) versus the global share.', kind: 'city',
      cityColor: (u) => (u.topDistrict ? fieldColor(u.topDistrict) : nodata), cellColor: (u) => (u.topDistrict ? fieldColor(u.topDistrict) : nodata),
      legendHtml: () => rows(topFields.slice(0, 14).map(([f, n]) => [fieldColor(f), `${D.fields[f]?.icon || ''} ${D.fields[f]?.district || f} — ${D.fields[f]?.name || ''} (${n})`])) +
        rows([[nodata, 'No district (no field with RCA ≥ 1.2)']]) },
    { id: 'era', name: 'Founding era', desc: 'Founding year from Wikidata P571, grouped into eras.', kind: 'city', cityColor: eraColor, cellColor: eraColor,
      legendHtml: () => rows([...ERAS.map((e, i) => [cat(i), e[2]]), [nodata, 'Unknown founding year']]) },
    continuous(D, { id: 'oa', name: 'Open access', desc: 'Share of open-access works over the last 5 complete years (OpenAlex).', get: 'oa_share', fmt: (v) => fmtPct(v) }),
    continuous(D, { id: 'growth', name: 'Growth', desc: 'Works in the last 3 complete years divided by the 3 before (1 = flat).', get: 'growth', diverging: true, center: 1, log: true, fmt: (v) => v.toFixed(2) + '×' }),
    { id: 'greatpeople', name: 'Great people', desc: 'Nobel, Turing and Fields laureates (alumni or faculty, deduplicated per person).', kind: 'city', cityColor: gpColor, cellColor: gpColor,
      legendHtml: () => rows(GP.map((g, i) => [gpStops[i], g[2]])) },
    { id: 'faith', name: 'Faith origin', desc: 'Religious affiliation recorded on Wikidata (P140). None = secular or unknown.', kind: 'city', cityColor: faithColor, cellColor: faithColor,
      legendHtml: () => rows([...faiths.slice(0, 7).map((f, i) => [cat(i), `${f} (${faithCount.get(f)})`]), ...(faiths.length > 7 ? [[cat(7), 'Other faiths']] : []), [nodata, 'Secular / unknown']]) },
    continuous(D, { id: 'students', name: 'Students', desc: 'Student count, Wikidata P2196 (latest value).', get: 'students', log: true, fmt: (v) => fmtNum(Math.round(v)) }),
    continuous(D, { id: 'tertiary', name: 'Country tertiary enrollment', desc: 'World Bank gross tertiary enrollment ratio (%) of the country.', get: 'tertiary_enrollment', country: true, fmt: (v) => v.toFixed(0) + '%' }),
    continuous(D, { id: 'rd', name: 'Country R&D % GDP', desc: 'World Bank research and development expenditure (% of GDP) of the country.', get: 'rd_pct_gdp', country: true, fmt: (v) => v.toFixed(1) + '%' }),
  ];
  for (const l of lenses) {
    const m = metaLens.get(l.id);
    if (m) { if (m.name) l.name = m.name; if (m.description || m.desc) l.desc = m.description || m.desc; }
    l.labelColor = (u) => brighten(l.cityColor(u), 0.2);
  }
  return lenses;
}
