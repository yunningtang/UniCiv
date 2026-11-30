// Small shared helpers: DOM, formatting, color tokens read from CSS custom properties.

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtNum(n, digits = 1) {
  if (n == null || Number.isNaN(n)) return '—';
  const a = Math.abs(n);
  if (a >= 1e12) return (n / 1e12).toFixed(digits) + 'T';
  if (a >= 1e9) return (n / 1e9).toFixed(digits) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(digits) + 'M';
  if (a >= 1e4) return (n / 1e3).toFixed(0) + 'k';
  if (Number.isInteger(n)) return n.toLocaleString('en-US');
  return n.toFixed(a < 10 ? 2 : 1);
}
export const fmtPct = (x, d = 0) => (x == null ? '—' : (x * 100).toFixed(d) + '%');
export const fmtUsd = (x) => (x == null ? '—' : '$' + fmtNum(x));

export function ordinal(n) {
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

const tokenCache = new Map();
export function cssVar(name) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
export function parseColor(str) {
  str = (str || '').trim();
  if (str.startsWith('#')) {
    let h = str.slice(1);
    if (h.length === 3) h = [...h].map((c) => c + c).join('');
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  const m = str.match(/rgba?\(([^)]+)\)/);
  if (m) return m[1].split(',').slice(0, 3).map((v) => parseFloat(v));
  return [128, 128, 128];
}
/** color token from CSS custom property, e.g. tok('--terrain-g') -> [r,g,b] */
export function tok(name) {
  if (!tokenCache.has(name)) tokenCache.set(name, parseColor(cssVar(name)));
  return tokenCache.get(name);
}

export const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
export function ramp(stops, t) {
  if (t == null || Number.isNaN(t)) return null;
  t = Math.max(0, Math.min(1, t));
  const x = t * (stops.length - 1);
  const i = Math.min(stops.length - 2, Math.floor(x));
  return mix(stops[i], stops[i + 1], x - i);
}
export const rgb = (c, a = 1) => (c ? `rgba(${c.map(Math.round).join(',')},${a})` : 'transparent');
export const brighten = (c, t = 0.35) => mix(c, [255, 255, 255], t);

export function quantile(sorted, q) {
  if (!sorted.length) return null;
  const i = (sorted.length - 1) * q;
  const lo = Math.floor(i), hi = Math.ceil(i);
  return sorted[lo] + (sorted[hi] - sorted[lo]) * (i - lo);
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

// Simple inline SVG icons for the six yields (16x16, fill=currentColor).
export const ICONS = {
  science: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M6 1h4v1.2H9.4v3.9l4.1 7.3A1.1 1.1 0 0 1 12.5 15h-9a1.1 1.1 0 0 1-1-1.6l4.1-7.3V2.2H6zM5.3 10h5.4l-1.9-3.4V2.2H7.2v4.4z"/></svg>',
  production: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M9.6 1.2l5.2 5.2-1.6 1.6-1.4-1.4-1.3 1.3-1.6-1.6-6 6.9a1.3 1.3 0 0 1-1.9-1.8l6.9-6-1.6-1.6 1.3-1.3L6.2 1.2z"/></svg>',
  gold: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 1a7 7 0 1 1 0 14A7 7 0 0 1 8 1zm0 2.2a4.8 4.8 0 1 0 0 9.6 4.8 4.8 0 0 0 0-9.6zM7.3 5h1.4v6H7.3z"/></svg>',
  food: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M7.4 15V5.2C5.6 4.6 5 3 5.2 1.2 7 1.5 8 2.7 8 4.4 8 2.7 9 1.5 10.8 1.2c.2 1.8-.4 3.4-2.2 4v1.9c1-1.3 2.3-1.8 3.8-1.6-.1 1.8-1.4 3-3.8 3.4v1.8c1-1.3 2.3-1.8 3.8-1.6-.1 1.8-1.4 3-3.8 3.4V15zM3.6 5.5c1.5-.2 2.8.3 3.8 1.6v1.4C5 8.1 3.7 7.3 3.6 5.5zm0 3.6c1.5-.2 2.8.3 3.8 1.6v1.4c-2.4-.4-3.7-1.2-3.8-3z"/></svg>',
  culture: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M12.5 1v10.2a2.6 2.6 0 1 1-1.4-2.3V4.3L6.4 5.4v7.4A2.6 2.6 0 1 1 5 10.5V2.6z"/></svg>',
  faith: '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 0.8l1.6 4.4 4.7.2-3.7 2.9 1.3 4.5L8 10.2l-3.9 2.6 1.3-4.5L1.7 5.4l4.7-.2z"/></svg>',
};
export const YIELDS = [
  ['science', 'Science', 'log-scaled citations (OpenAlex cited_by_count)'],
  ['production', 'Production', 'log-scaled works (OpenAlex works_count)'],
  ['gold', 'Gold', 'log-scaled endowment in USD (Wikidata P6589), 0 if unknown'],
  ['food', 'Food', 'log-scaled students (Wikidata P2196), 0 if unknown'],
  ['culture', 'Culture', 'years since founding (capped) plus an Arts & Humanities / Social Sciences share bonus'],
  ['faith', 'Faith', '8 if a religious affiliation is recorded (Wikidata P140), else 0'],
];

export function yieldChips(y) {
  if (!y) return '';
  return '<div class="chips">' + YIELDS.map(([k, label, rule]) =>
    `<span class="chip y-${k}" title="${esc(label)}: ${esc(rule)}">${ICONS[k]}<b>${y[k] ?? 0}</b></span>`).join('') + '</div>';
}
