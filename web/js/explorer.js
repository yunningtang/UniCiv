// Explorer drawer: scatter of any two numeric columns (canvas, optional log axes) + sortable table,
// linked with the map both ways through state.hover / state.sel.
import { state, set, on } from './state.js';
import { $, esc, fmtNum, fmtPct, rgb, tok } from './util.js';
import { getPath, isVisible } from './data.js';

export function initExplorer(D, lensById) {
  const ctry = (k) => (u) => D.countries[u.country]?.[k] ?? null;
  const COLS = [
    ['rank', 'Rank', 'rank'], ['works', 'Works', 'works'], ['cites', 'Citations', 'cites'], ['h_index', 'h-index', 'h_index'],
    ['i10', 'i10-index', 'i10'], ['mean_citedness_2y', '2-yr mean citedness', 'mean_citedness_2y'],
    ['oa_share', 'Open-access share', 'oa_share', fmtPct], ['growth', 'Growth (3y/3y)', 'growth', (v) => v.toFixed(2)],
    ['founded', 'Founded', 'founded', (v) => String(v)], ['students', 'Students', 'students'], ['staff', 'Staff', 'staff'],
    ['endowment_usd', 'Endowment (USD)', 'endowment_usd'], ['laureates', 'Laureates', 'lt'],
    ['science', 'Science yield', 'yields.science'], ['production', 'Production yield', 'yields.production'],
    ['gold', 'Gold yield', 'yields.gold'], ['food', 'Food yield', 'yields.food'], ['culture', 'Culture yield', 'yields.culture'],
    ['tier', 'Tier', 'tier'], ['c_tert', 'Country tertiary enrollment %', ctry('tertiary_enrollment')],
    ['c_rd', 'Country R&D % GDP', ctry('rd_pct_gdp')], ['c_gdp', 'Country GDP per capita', ctry('gdp_pc_usd')],
  ].map(([key, label, path, fmt]) => ({ key, label, get: (u) => getPath(u, path), fmt: fmt || ((v) => fmtNum(v)) }));
  const byKey = new Map(COLS.map((c) => [c.key, c]));
  const TABLE = ['rank', 'works', 'cites', 'h_index', 'founded', 'oa_share', 'growth', 'students', 'laureates'];

  const el = { root: $('#explorer'), x: $('#ex-x'), y: $('#ex-y'), lx: $('#ex-logx'), ly: $('#ex-logy'), vis: $('#ex-visible'),
    canvas: $('#ex-canvas'), table: $('#ex-table'), count: $('#ex-count') };
  const opts = COLS.map((c) => `<option value="${c.key}">${esc(c.label)}</option>`).join('');
  el.x.innerHTML = opts; el.y.innerHTML = opts;
  el.x.value = 'works'; el.y.value = 'cites'; el.lx.checked = true; el.ly.checked = true;

  let sortKey = 'rank', sortDir = 1, rows = [], pts = [];
  const isOpen = () => !el.root.hidden;

  function rowsNow() { return el.vis.checked ? D.unis.filter((u) => isVisible(u, state.year)) : D.unis; }

  // ---------- scatter ----------
  function niceTicks(lo, hi, log) {
    if (log) { const t = []; for (let e = Math.floor(lo); e <= Math.ceil(hi); e++) if (e >= lo - 1e-9 && e <= hi + 1e-9) t.push(e); return t; }
    const span = hi - lo || 1, step0 = Math.pow(10, Math.floor(Math.log10(span / 5)));
    const step = [1, 2, 5, 10].map((m) => m * step0).find((s) => span / s <= 6) || step0 * 10;
    const t = []; for (let v = Math.ceil(lo / step) * step; v <= hi + 1e-9; v += step) t.push(+v.toPrecision(12)); return t;
  }
  function drawScatter() {
    const cv = el.canvas, dpr = Math.min(window.devicePixelRatio || 1, 2);
    const W = cv.clientWidth, H = cv.clientHeight;
    if (!W || !H) return;
    cv.width = W * dpr; cv.height = H * dpr;
    const g = cv.getContext('2d'); g.setTransform(dpr, 0, 0, dpr, 0, 0); g.clearRect(0, 0, W, H);
    const cx = byKey.get(el.x.value), cy = byKey.get(el.y.value), lx = el.lx.checked, ly = el.ly.checked;
    const tx = (v) => (v == null || (lx && v <= 0) ? null : lx ? Math.log10(v) : v);
    const ty = (v) => (v == null || (ly && v <= 0) ? null : ly ? Math.log10(v) : v);
    const data = rows.map((u) => [u, tx(cx.get(u)), ty(cy.get(u))]).filter((d) => d[1] != null && d[2] != null);
    const M = { l: 52, r: 12, t: 12, b: 34 };
    const ink = rgb(tok('--ink-muted')), faint = rgb(tok('--panel-border-soft'));
    g.font = '11px Inter, sans-serif'; g.fillStyle = ink;
    if (!data.length) { g.fillText('No cities with both values.', M.l, H / 2); pts = []; return; }
    let [x0, x1] = [Math.min(...data.map((d) => d[1])), Math.max(...data.map((d) => d[1]))];
    let [y0, y1] = [Math.min(...data.map((d) => d[2])), Math.max(...data.map((d) => d[2]))];
    if (x0 === x1) { x0 -= 1; x1 += 1; } if (y0 === y1) { y0 -= 1; y1 += 1; }
    const padX = (x1 - x0) * 0.03, padY = (y1 - y0) * 0.04; x0 -= padX; x1 += padX; y0 -= padY; y1 += padY;
    const sx = (v) => M.l + ((v - x0) / (x1 - x0)) * (W - M.l - M.r);
    const sy = (v) => H - M.b - ((v - y0) / (y1 - y0)) * (H - M.t - M.b);
    // grid + ticks
    g.strokeStyle = faint; g.lineWidth = 1; g.textAlign = 'center';
    for (const t of niceTicks(x0, x1, lx)) { const X = sx(t); g.beginPath(); g.moveTo(X, M.t); g.lineTo(X, H - M.b); g.stroke(); g.fillText(cx.fmt(lx ? Math.pow(10, t) : t), X, H - M.b + 14); }
    g.textAlign = 'right';
    for (const t of niceTicks(y0, y1, ly)) { const Y = sy(t); g.beginPath(); g.moveTo(M.l, Y); g.lineTo(W - M.r, Y); g.stroke(); g.fillText(cy.fmt(ly ? Math.pow(10, t) : t), M.l - 6, Y + 4); }
    g.textAlign = 'center'; g.fillText(cx.label + (lx ? ' (log)' : ''), M.l + (W - M.l - M.r) / 2, H - 4);
    g.save(); g.translate(12, M.t + (H - M.t - M.b) / 2); g.rotate(-Math.PI / 2); g.fillText(cy.label + (ly ? ' (log)' : ''), 0, 0); g.restore();
    // points
    const L = lensById.get(state.lens);
    pts = data.map(([u, a, b]) => ({ u, X: sx(a), Y: sy(b) }));
    g.globalAlpha = 0.85;
    for (const p of pts) { g.fillStyle = rgb(L.cityColor(p.u)); g.beginPath(); g.arc(p.X, p.Y, p.u.tier <= 2 ? 3.6 : 2.6, 0, 7); g.fill(); }
    g.globalAlpha = 1;
    const ring = (id, color, r) => { const p = pts.find((q) => q.u.id === id); if (!p) return; g.strokeStyle = color; g.lineWidth = 2; g.beginPath(); g.arc(p.X, p.Y, r, 0, 7); g.stroke();
      g.fillStyle = rgb(tok('--ink')); g.textAlign = 'left'; g.fillText(p.u.name, Math.min(p.X + r + 4, W - 160), p.Y - r); };
    if (state.sel?.type === 'city') ring(state.sel.id, rgb(tok('--highlight')), 7);
    if (state.hover) ring(state.hover, rgb(tok('--hover-ring')), 6);
  }
  function nearest(e) {
    const r = el.canvas.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
    let best = null, bd = 64;
    for (const p of pts) { const d = (p.X - x) ** 2 + (p.Y - y) ** 2; if (d < bd) { bd = d; best = p.u; } }
    return best;
  }
  el.canvas.addEventListener('mousemove', (e) => { const u = nearest(e); if ((u?.id ?? null) !== state.hover) set({ hover: u?.id ?? null }); });
  el.canvas.addEventListener('mouseleave', () => set({ hover: null }));
  el.canvas.addEventListener('click', (e) => { const u = nearest(e); if (u) set({ sel: { type: 'city', id: u.id }, fly: true }); });

  // ---------- table ----------
  const MAX_ROWS = 300;
  function drawTable() {
    const cols = [{ key: 'name', label: 'University' }, ...TABLE.map((k) => byKey.get(k))];
    const extra = [el.x.value, el.y.value].filter((k) => !TABLE.includes(k));
    for (const k of extra) cols.push(byKey.get(k));
    const thead = el.table.tHead, tbody = el.table.tBodies[0];
    thead.innerHTML = '<tr><th data-k="country">Civ</th>' + cols.map((c) => `<th data-k="${c.key}" class="${c.key === sortKey ? 'sorted' : ''}">${esc(c.label)}${c.key === sortKey ? (sortDir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('') + '</tr>';
    const val = (u, k) => (k === 'name' ? u.name : k === 'country' ? u.country : byKey.get(k).get(u));
    const sorted = rows.slice().sort((a, b) => {
      const va = val(a, sortKey), vb = val(b, sortKey);
      if (va == null && vb == null) return 0; if (va == null) return 1; if (vb == null) return -1;
      return (typeof va === 'string' ? va.localeCompare(vb) : va - vb) * sortDir;
    });
    const selId = state.sel?.type === 'city' ? state.sel.id : null;
    tbody.innerHTML = sorted.slice(0, MAX_ROWS).map((u) => `<tr data-id="${u.id}" class="${u.id === selId ? 'sel' : ''}${u.id === state.hover ? ' hl' : ''}"><td>${esc(u.country)}</td><td title="${esc(u.name)}">${esc(u.name)}</td>` +
      cols.slice(1).map((c) => { const v = c.get(u); return `<td>${v == null ? '—' : esc(c.fmt(v))}</td>`; }).join('') + '</tr>').join('');
    el.count.textContent = `${rows.length} cities${rows.length > MAX_ROWS ? ` (table shows top ${MAX_ROWS} by sort)` : ''}`;
  }
  el.table.tHead.addEventListener('click', (e) => {
    const th = e.target.closest('th'); if (!th) return;
    const k = th.dataset.k;
    if (k === sortKey) sortDir = -sortDir; else { sortKey = k; sortDir = k === 'rank' || k === 'name' || k === 'country' || k === 'founded' ? 1 : -1; }
    drawTable();
  });
  const tbody = el.table.tBodies[0];
  tbody.addEventListener('mouseover', (e) => { const tr = e.target.closest('tr'); if (tr && tr.dataset.id !== state.hover) set({ hover: tr.dataset.id }); });
  tbody.addEventListener('mouseleave', () => set({ hover: null }));
  tbody.addEventListener('click', (e) => { const tr = e.target.closest('tr'); if (tr) set({ sel: { type: 'city', id: tr.dataset.id }, fly: true }); });

  function markRows() {
    const selId = state.sel?.type === 'city' ? state.sel.id : null;
    for (const tr of tbody.rows) { tr.classList.toggle('hl', tr.dataset.id === state.hover); tr.classList.toggle('sel', tr.dataset.id === selId); }
  }
  function refresh() { if (!isOpen()) return; rows = rowsNow(); drawTable(); drawScatter(); }
  for (const c of [el.x, el.y, el.lx, el.ly, el.vis]) c.addEventListener('change', refresh);
  new ResizeObserver(() => isOpen() && drawScatter()).observe(el.canvas);

  let raf = 0;
  on((s, prev) => {
    if (!isOpen()) return;
    if (s.year !== prev.year && el.vis.checked) { cancelAnimationFrame(raf); raf = requestAnimationFrame(refresh); return; }
    if (s.lens !== prev.lens) drawScatter();
    if (s.hover !== prev.hover || s.sel !== prev.sel) {
      markRows(); drawScatter();
      if (s.sel !== prev.sel && s.sel?.type === 'city') tbody.querySelector(`tr[data-id="${s.sel.id}"]`)?.scrollIntoView({ block: 'nearest' });
    }
  });
  return { open() { el.root.hidden = false; document.body.classList.add('explorer-open'); requestAnimationFrame(refresh); },
    close() { el.root.hidden = true; document.body.classList.remove('explorer-open'); }, isOpen };
}
