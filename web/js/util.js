// Small shared helpers: DOM, formatting (language-aware), names, color tokens read from CSS custom properties.
import { lang, pick, t } from './i18n.js';

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];

export function esc(s) {
  return String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

export function fmtNum(n, digits = 1) {
  if (n == null || Number.isNaN(n)) return '—';
  const a = Math.abs(n);
  if (lang === 'zh') {
    if (a >= 1e12) return (n / 1e12).toFixed(digits) + '万亿';
    if (a >= 1e8) return (n / 1e8).toFixed(a >= 1e10 ? 0 : digits) + '亿';
    if (a >= 1e4) return (n / 1e4).toFixed(a >= 1e6 ? 0 : digits) + '万';
    if (Number.isInteger(n)) return n.toLocaleString('zh-CN');
    return n.toFixed(a < 10 ? 2 : 1);
  }
  if (a >= 1e12) return (n / 1e12).toFixed(digits) + 'T';
  if (a >= 1e9) return (n / 1e9).toFixed(digits) + 'B';
  if (a >= 1e6) return (n / 1e6).toFixed(digits) + 'M';
  if (a >= 1e4) return (n / 1e3).toFixed(0) + 'k';
  if (Number.isInteger(n)) return n.toLocaleString('en-US');
  return n.toFixed(a < 10 ? 2 : 1);
}
export const fmtPct = (x, d = 0) => (x == null ? '—' : (x * 100).toFixed(d) + '%');
export const fmtUsd = (x) => (x == null ? '—' : lang === 'zh' ? fmtNum(x) + ' 美元' : '$' + fmtNum(x));
export const fmtInt = (n) => (n == null ? '—' : Math.round(n).toLocaleString(lang === 'zh' ? 'zh-CN' : 'en-US'));

export function ordinal(n) {
  if (lang === 'zh') return '第 ' + n;
  const s = ['th', 'st', 'nd', 'rd'];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// ---- names in the current language ----
/** University display name. */
export const uname = (u) => (u ? pick(u, 'name') || u.name || u.id : '');
/** The other-language name, for a subtitle (null when equal / missing). */
export const unameAlt = (u) => {
  if (!u) return null;
  const alt = lang === 'zh' ? u.name : u.name_zh;
  return alt && alt !== uname(u) ? alt : null;
};
/** Country display name. */
export const cname = (c, iso = '') => (c ? pick(c, 'name') || iso : iso);
/** "中华文明" / "Chinese civilization". */
export function civName(c, iso = '') {
  if (!c) return iso;
  if (lang === 'zh') return (c.civ_zh || c.name_zh || c.civ || c.name || iso) + (c.civ_zh || c.name_zh ? '文明' : ' 文明');
  return t('civ.of', { name: c.civ || c.name || iso });
}
/** Bare civ adjective/name ("中华" / "Chinese"). */
export const civShort = (c, iso = '') => (c ? (lang === 'zh' ? c.civ_zh || c.name_zh || c.civ || c.name : c.civ || c.name) || iso : iso);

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
export const YIELD_KEYS = ['science', 'production', 'gold', 'food', 'culture', 'faith'];
let yieldRuleSrc = { en: {}, zh: {} };
/** meta.rules.yields / meta.rules_zh.yields override the built-in rule texts when present. */
export function setYieldRules(meta) {
  yieldRuleSrc = { en: meta?.rules?.yields || {}, zh: meta?.rules_zh?.yields || {} };
}
export const yieldName = (k) => t('y.' + k);
export function yieldRule(k) {
  if (lang === 'zh') return (typeof yieldRuleSrc.zh[k] === 'string' && yieldRuleSrc.zh[k]) || t('yr.' + k);
  return (typeof yieldRuleSrc.en[k] === 'string' && yieldRuleSrc.en[k]) || t('yr.' + k);
}

export function yieldChips(y) {
  if (!y) return '';
  return '<div class="chips">' + YIELD_KEYS.map((k) =>
    `<span class="chip y-${k}" tabindex="0" data-tip="${esc(yieldName(k) + ': ' + yieldRule(k))}" title="${esc(yieldName(k))}: ${esc(yieldRule(k))}">${ICONS[k]}<span class="chip-name">${esc(yieldName(k))}</span><b>${y[k] ?? 0}</b></span>`).join('') + '</div>';
}
