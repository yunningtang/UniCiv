// Lenses recolor cities and territory. Each lens: {id, name, desc, cityColor(u), cellColor(u), legendHtml()}.
// name / desc are getters in the current language (meta.lenses texts win over the built-in ones).
// Continuous lenses scale between the 2nd and 98th percentile of the actual data.
import { tok, ramp, rgb, esc, quantile, fmtNum, fmtPct, fmtUsd, brighten, cname, civShort } from './util.js';
import { getPath } from './data.js';
import { t, lang, pick } from './i18n.js';

const rampStops = () => ['--ramp-1', '--ramp-2', '--ramp-3', '--ramp-4', '--ramp-5'].map(tok);
const divStops = () => [tok('--div-neg'), tok('--div-mid'), tok('--div-pos')];
const N_CAT = 10;
const cat = (i) => tok(`--cat-${(i % N_CAT) + 1}`);

function gradLegend(stops, lo, hi, log) {
  const g = `linear-gradient(90deg, ${stops.map((c) => rgb(c)).join(',')})`;
  return `<div class="legend-grad" style="background:${g}"></div>
    <div class="legend-scale"><span>${esc(lo)}</span><span>${esc(hi)}</span></div>
    <div class="legend-row"><span class="swatch" style="background:${rgb(tok('--nodata'))}"></span>${esc(t('lg.nodata'))}</div>
    <div class="legend-note">${esc((log ? t('lg.log') : '') + t('lg.range'))}</div>`;
}
const rows = (items) => items.map(([c, label]) => `<div class="legend-row"><span class="swatch" style="background:${rgb(c)}"></span>${esc(label)}</div>`).join('');

function continuous(D, { id, get, fmt = fmtNum, log = false, diverging = false, center = 1, country = false }) {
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
  return { id, kind: country ? 'country' : 'city', cityColor: color, cellColor: color, hasData: vals.length > 0,
    legendHtml: () => gradLegend(stops, show(lo), show(hi), log) };
}

// ids the pipeline may use in meta.lenses for the lenses built here
const ALIASES = {
  impact: ['impact', 'citation_impact', 'cites_per_work', 'cpw'],
  h: ['h', 'h_index', 'hindex'],
  endowment: ['endowment', 'endowment_usd', 'gold'],
  alliance: ['alliance', 'alliances'],
  age: ['age', 'university_age', 'uni_age'],
};

export function buildLenses(D) {
  const nodata = tok('--nodata');
  const metaLens = new Map((Array.isArray(D.meta.lenses) ? D.meta.lenses : []).filter((l) => l && l.id).map((l) => [l.id, l]));
  const civColor = (u) => D.countries[u.country]?.color || nodata;

  // eras
  const ERAS = [[-Infinity, 1500], [1500, 1800], [1800, 1900], [1900, 1946], [1946, Infinity]];
  const eraColor = (u) => { if (u.founded == null) return nodata; const i = ERAS.findIndex(([a, b]) => u.founded >= a && u.founded < b); return cat(i); };

  // faiths: categories present in data, most common first
  const faithCount = new Map();
  const faithZh = new Map();
  for (const u of D.unis) if (u.religion) { faithCount.set(u.religion, (faithCount.get(u.religion) || 0) + 1); if (u.religion_zh) faithZh.set(u.religion, u.religion_zh); }
  const faiths = [...faithCount].sort((a, b) => b[1] - a[1]).map(([r]) => r);
  const faithColor = (u) => (u.religion ? cat(Math.min(faiths.indexOf(u.religion), 7)) : nodata);
  const faithLabel = (f) => (lang === 'zh' && faithZh.get(f)) || f;

  // great people steps
  const GP = [[0, 0], [1, 1], [2, 5], [6, 20], [21, Infinity]];
  const gpLabel = (i) => (i === 0 ? t('lg.gp.none') : GP[i][1] === Infinity ? `${GP[i][0]}+` : GP[i][0] === GP[i][1] ? `${GP[i][0]}` : `${GP[i][0]}–${GP[i][1]}`);
  const gpStops = [nodata, ...rampStops().slice(1)];
  const gpColor = (u) => gpStops[GP.findIndex(([a, b]) => u.lt >= a && u.lt <= b)];

  const fieldColor = (f) => D.fields[f]?.color || nodata;
  const topFields = [...new Set(D.unis.map((u) => u.topDistrict).filter(Boolean))]
    .map((f) => [f, D.unis.filter((u) => u.topDistrict === f).length]).sort((a, b) => b[1] - a[1]);

  // alliances: biggest first, each a categorical colour
  const alls = Object.entries(D.alliances).map(([id, a]) => [id, a, (a.members || []).filter((m) => D.byId.has(m)).length])
    .filter((x) => x[2] > 0).sort((a, b) => b[2] - a[2]);
  const allIdx = new Map(alls.map(([id], i) => [id, i]));
  const allCol = (id, i) => (Array.isArray(D.alliances[id]?.color) ? D.alliances[id].color : cat(i));
  const allColor = (u) => { const a = (u.alliances || []).find((x) => allIdx.has(x)); return a ? allCol(a, allIdx.get(a)) : nodata; };

  const lenses = [
    { id: 'civ', kind: 'city', cityColor: civColor, cellColor: civColor,
      legendHtml: (ctx = {}) => {
        // counts follow the timeline: cities of each civilization on the map in the selected year
        const cnt = ctx.civCount;
        const n = (iso, c) => (cnt ? cnt.get(iso) || 0 : c.uni_count ?? 0);
        const list = Object.entries(D.countries).map(([iso, c]) => [iso, c, n(iso, c)]).filter((x) => x[2] > 0)
          .sort((a, b) => b[2] - a[2] || cname(a[1], a[0]).localeCompare(cname(b[1], b[0])));
        return rows(list.slice(0, 12).map(([iso, c, k]) => [c.color, `${civShort(c, iso)} (${k})`])) +
          `<div class="legend-note">${esc(ctx.year ? t('lg.civNote', { year: ctx.year }) : '')}${list.length > 12 ? esc(t('lg.civMore', { n: list.length - 12 })) : ''}</div>`;
      } },
    continuous(D, { id: 'science', get: 'yields.science' }),
    { id: 'specialty', kind: 'city',
      cityColor: (u) => (u.topDistrict ? fieldColor(u.topDistrict) : nodata), cellColor: (u) => (u.topDistrict ? fieldColor(u.topDistrict) : nodata),
      legendHtml: () => rows(topFields.slice(0, 14).map(([f, n]) => [fieldColor(f), `${D.fields[f]?.icon || ''} ${pick(D.fields[f], 'district') || f} — ${pick(D.fields[f], 'name')} (${n})`])) +
        rows([[nodata, t('lg.noDistrict')]]) },
    { id: 'era', kind: 'city', cityColor: eraColor, cellColor: eraColor,
      legendHtml: () => rows([...ERAS.map((e, i) => [cat(i), t('era.' + i)]), [nodata, t('lg.unknownFounded')]]) },
    continuous(D, { id: 'oa', get: 'oa_share', fmt: (v) => fmtPct(v) }),
    continuous(D, { id: 'growth', get: 'growth', diverging: true, center: 1, log: true, fmt: (v) => v.toFixed(2) + '×' }),
    { id: 'greatpeople', kind: 'city', cityColor: gpColor, cellColor: gpColor,
      legendHtml: () => rows(GP.map((g, i) => [gpStops[i], gpLabel(i)])) },
    { id: 'faith', kind: 'city', cityColor: faithColor, cellColor: faithColor,
      legendHtml: () => rows([...faiths.slice(0, 7).map((f, i) => [cat(i), `${faithLabel(f)} (${faithCount.get(f)})`]), ...(faiths.length > 7 ? [[cat(7), t('lg.otherFaiths')]] : []), [nodata, t('lg.secular')]]) },
    continuous(D, { id: 'students', get: 'students', log: true, fmt: (v) => fmtNum(Math.round(v)) }),
    continuous(D, { id: 'tertiary', get: 'tertiary_enrollment', country: true, fmt: (v) => v.toFixed(0) + '%' }),
    continuous(D, { id: 'rd', get: 'rd_pct_gdp', country: true, fmt: (v) => v.toFixed(1) + '%' }),
    // v2 lenses (computed from v1 fields when the v2 ones are absent)
    continuous(D, { id: 'impact', get: 'cpw', log: true, fmt: (v) => v.toFixed(1) }),
    continuous(D, { id: 'h', get: 'h_index', log: true, fmt: (v) => fmtNum(Math.round(v)) }),
    continuous(D, { id: 'endowment', get: 'endowment_usd', log: true, fmt: (v) => fmtUsd(v) }),
    { id: 'alliance', kind: 'city', cityColor: allColor, cellColor: allColor,
      legendHtml: () => rows([...alls.map(([id, a, n], i) => [allCol(id, i), `${pick(a, 'name')} (${n})`]), [nodata, t('lg.noAlliance')]]) },
    continuous(D, { id: 'age', get: 'age', log: true, fmt: (v) => t('unit.years', { v: Math.round(v) }) }),
  ].filter((l) => l.hasData !== false || ['science', 'oa', 'growth'].includes(l.id));

  for (const l of lenses) {
    const m = metaLens.get(l.id) || (ALIASES[l.id] || []).map((a) => metaLens.get(a)).find(Boolean) || null;
    Object.defineProperty(l, 'name', { get: () => (lang === 'zh' ? m?.name_zh || t('lens.' + l.id) : m?.name || t('lens.' + l.id)), enumerable: true });
    Object.defineProperty(l, 'desc', { get: () => (lang === 'zh' ? m?.description_zh || m?.desc_zh || t('lens.' + l.id + '.d') : m?.description || m?.desc || t('lens.' + l.id + '.d')), enumerable: true });
    l.labelColor = (u) => brighten(l.cityColor(u), 0.2);
  }
  return lenses;
}
