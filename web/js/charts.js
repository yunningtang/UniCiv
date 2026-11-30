// Small inline SVG charts for the panels: yearly trend lines, field bars vs world share, decade histogram.
import { esc, fmtNum, fmtPct, rgb } from './util.js';
import { t, pick } from './i18n.js';

/**
 * Trend line for [[year, value|null], ...]. opts: {fmt, cls, spikes:[years], label, pct}
 * Spike years do not set the scale; they are clipped and marked.
 */
export function trend(series, opts = {}) {
  const data = (series || []).filter((d) => Array.isArray(d) && d[0] != null);
  if (!data.length || data.every((d) => d[1] == null)) return `<p class="muted small">${esc(t('p.noYearly'))}</p>`;
  const W = 320, H = 54, P = 3, B = 12;
  const fmt = opts.fmt || ((v) => fmtNum(v));
  const spike = new Set(opts.spikes || []);
  const vals = data.filter((d) => d[1] != null && !spike.has(d[0])).map((d) => d[1]);
  const max = opts.max ?? Math.max(...(vals.length ? vals : data.filter((d) => d[1] != null).map((d) => d[1])), 1e-9);
  const x = (i) => P + (i / Math.max(1, data.length - 1)) * (W - 2 * P);
  const y = (v) => H - B - (Math.min(v, max) / max) * (H - B - 6);
  // the line breaks at null values (e.g. spike years in oa_by_year)
  let line = '', pen = false;
  data.forEach((d, i) => {
    if (d[1] == null) { pen = false; return; }
    line += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[1]).toFixed(1)}`; pen = true;
  });
  const valid = data.map((d, i) => [d, i]).filter(([d]) => d[1] != null);
  const first = valid[0], last = valid[valid.length - 1];
  const area = opts.area !== false && valid.length > 1 && valid.length === data.length
    ? `<path class="area" d="${line}L${x(last[1]).toFixed(1)},${H - B}L${x(first[1]).toFixed(1)},${H - B}Z"/>` : '';
  const dots = data.map((d, i) => (d[1] == null ? '' : `<circle class="${spike.has(d[0]) ? 'spike' : 'dot'}" cx="${x(i).toFixed(1)}" cy="${y(d[1]).toFixed(1)}" r="${spike.has(d[0]) ? 2.6 : 1.6}"><title>${esc(spike.has(d[0]) ? t('p.spikeTitle', { year: d[0], v: fmt(d[1]) }) : `${d[0]}: ${fmt(d[1])}`)}</title></circle>`)).join('');
  return `<svg class="spark ${opts.cls || ''}" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(opts.label || '')}">
    ${area}<path class="line" d="${line}"/>${dots}
    <text x="${P}" y="${H - 1}">${data[0][0]}</text><text x="${W - P}" y="${H - 1}" text-anchor="end">${data[data.length - 1][0]} · ${esc(last ? fmt(last[0][1]) : '—')}</text></svg>`;
}

/** Horizontal bars of field shares vs world share, sorted by share. */
export function fieldBars(D, fields, { limit = 8, legendKey = 'p.fieldsLegend' } = {}) {
  const ks = Object.keys(D.fields).length ? Object.keys(D.fields) : Object.keys(D.globalShare);
  const rows = ks.map((k) => [k, fields?.[k] || 0, D.globalShare[k] || 0]).sort((a, b) => b[1] - a[1]);
  if (!rows.length || !rows[0][1]) return '';
  const max = Math.max(...rows.map((r) => Math.max(r[1], r[2])), 0.01);
  const row = ([k, s, g]) => {
    const f = D.fields[k] || {};
    const rca = g ? s / g : null;
    const tip = `${pick(f, 'name') || k}: ${fmtPct(s, 1)} · ${t('p.world')} ${fmtPct(g, 1)}${rca ? ` · ${rca.toFixed(2)}×` : ''}${pick(f, 'desc') ? ' — ' + pick(f, 'desc') : ''}`;
    return `<li title="${esc(tip)}"><span class="fb-name"><span class="fb-ico" style="color:${rgb(f.color)}">${esc(f.icon || '◆')}</span>${esc(pick(f, 'name') || k)}</span>
      <span class="fb-track"><span class="fb-bar${rca >= 1.2 ? ' strong' : ''}" style="width:${((s / max) * 100).toFixed(1)}%;--fc:${rgb(f.color)}"></span><span class="fb-world" style="left:${((g / max) * 100).toFixed(1)}%"></span></span>
      <span class="fb-num">${fmtPct(s, s < 0.1 ? 1 : 0)}</span></li>`;
  };
  const head = rows.slice(0, limit), rest = rows.slice(limit);
  return `<ul class="fbars">${head.map(row).join('')}</ul>
    ${rest.length ? `<details class="fb-more"><summary>${esc(t('p.fieldsMore', { n: rows.length }))}</summary><ul class="fbars">${rest.map(row).join('')}</ul></details>` : ''}
    <p class="muted small">${esc(t(legendKey))}</p>`;
}

/** Founding-decade histogram [[1850, 3], ...]. */
export function decadeHist(decades) {
  const d = (decades || []).filter((x) => Array.isArray(x) && x[1] > 0);
  if (!d.length) return '';
  const lo = Math.min(...d.map((x) => x[0])), hi = Math.max(...d.map((x) => x[0]));
  // compress the long medieval tail: decades before 1800 are binned by century
  const bins = new Map();
  for (const [dec, n] of d) { const k = dec < 1800 ? Math.floor(dec / 100) * 100 : dec; bins.set(k, (bins.get(k) || 0) + n); }
  const keys = [];
  for (let c = Math.floor(lo / 100) * 100; c < Math.min(1800, hi + 1); c += 100) keys.push(c);
  for (let k = Math.max(1800, Math.floor(lo / 10) * 10); k <= hi; k += 10) keys.push(k);
  const W = 320, H = 70, B = 12;
  const max = Math.max(...keys.map((k) => bins.get(k) || 0), 1);
  const bw = (W - 4) / keys.length;
  const bars = keys.map((k, i) => {
    const n = bins.get(k) || 0, h = (n / max) * (H - B - 4);
    return `<rect x="${(2 + i * bw).toFixed(1)}" y="${(H - B - h).toFixed(1)}" width="${Math.max(1, bw - 1).toFixed(1)}" height="${h.toFixed(1)}" class="${k < 1800 ? 'cent' : ''}"><title>${k < 1800 ? `${k}–${k + 99}` : `${k}s`}: ${n}</title></rect>`;
  }).join('');
  const total = d.reduce((a, x) => a + x[1], 0);
  return `<svg class="hist" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="${esc(t('c.decades'))}">${bars}
    <text x="2" y="${H - 1}">${keys[0]}</text><text x="${W - 2}" y="${H - 1}" text-anchor="end">${keys[keys.length - 1]}</text></svg>
    <p class="muted small">${esc(t('c.decadesNote', { n: total }))}</p>`;
}

/** A value vs a reference (world median) as a mini bullet bar. */
export function vsBar(v, ref, fmt) {
  if (v == null) return '—';
  const max = Math.max(v, ref || 0) * 1.1 || 1;
  return `<span class="vs"><span class="vs-val">${esc(fmt(v))}</span><span class="vs-track"><span class="vs-bar" style="width:${((v / max) * 100).toFixed(1)}%"></span>${ref != null ? `<span class="vs-ref" style="left:${((ref / max) * 100).toFixed(1)}%"></span>` : ''}</span>${ref != null ? `<span class="vs-med faint small">${esc(t('c.wbMedian', { v: fmt(ref) }))}</span>` : ''}</span>`;
}
