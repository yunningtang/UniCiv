// Entry point: load data, build lenses, map, panels, views, explorer, advisors; wire the UI to state and language.
import { state, set, on, selKey } from './state.js';
import { $, $$, esc, setYieldRules, cname, uname } from './util.js';
import { loadAll, isVisible } from './data.js';
import { buildLenses } from './lenses.js';
import { initMap } from './map.js';
import { cityPanel, civPanel, civYearLine, initSearch } from './panels.js';
import { helpHtml } from './help.js';
import { initExplorer } from './explorer.js';
import { initViews } from './views.js';
import { renderAdvisors } from './advisors.js';
import { t, lang, setLang, onLang, applyHtmlLang } from './i18n.js';

const MIN_YEAR = 1088, MAX_YEAR = 2026;

/** Static strings in index.html: data-i18n (text), data-i18n-ph (placeholder), data-i18n-title (title + aria-label), data-i18n-aria. */
function applyStatic() {
  applyHtmlLang();
  document.title = t('app.title');
  for (const n of $$('[data-i18n]')) n.textContent = t(n.dataset.i18n);
  for (const n of $$('[data-i18n-ph]')) n.placeholder = t(n.dataset.i18nPh);
  for (const n of $$('[data-i18n-title]')) { n.title = t(n.dataset.i18nTitle); n.setAttribute('aria-label', t(n.dataset.i18nTitle)); }
  for (const n of $$('[data-i18n-aria]')) n.setAttribute('aria-label', t(n.dataset.i18nAria));
  for (const n of $$('#btn-lang [data-l]')) n.classList.toggle('on', n.dataset.l === lang);
}

/** Make sure the label fonts (incl. the CJK subsets the labels need) exist before deck.gl builds its glyph atlases. */
async function loadFonts(D) {
  const sample = lang === 'zh'
    ? [...new Set(D.unis.filter((u) => u.tier <= 2).map((u) => u.name_zh || '').join('') + Object.values(D.countries).map((c) => c.name_zh || '').join('') + '中华文明大学')].join('')
    : '';
  const jobs = [document.fonts.load('700 16px Cinzel'), document.fonts.load('600 16px Inter')];
  if (sample) jobs.push(document.fonts.load('600 16px "Noto Sans SC"', sample), document.fonts.load('700 16px "Noto Serif SC"', sample));
  try { await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 3000))]); } catch { /* fallback fonts */ }
}

async function main() {
  applyStatic();
  state.lang = lang;
  const msg = $('#loading-msg');
  msg.textContent = t('loading');
  if (!window.deck || !window.h3) throw new Error('deck.gl or h3-js failed to load from unpkg.com.');
  const D = await loadAll((n) => { msg.textContent = t('loading.loaded', { n }) + '…'; });
  if (D.fixture) $('#fixture-badge').hidden = false;
  setYieldRules(D.meta);
  await loadFonts(D);

  const lenses = buildLenses(D);
  const lensById = new Map(lenses.map((l) => [l.id, l]));
  const params = new URLSearchParams(location.search);
  if (lensById.has(params.get('lens'))) state.lens = params.get('lens');

  const map = initMap(D, lensById, $('#map'), $('#tooltip'));
  const explorer = initExplorer(D, lensById);
  const views = initViews(D);

  // ---------- left panel: lens, legend, timeline, civ list ----------
  const lensSel = $('#lens');
  const fillLenses = () => {
    lensSel.innerHTML = lenses.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('');
    lensSel.value = state.lens;
  };
  fillLenses();
  lensSel.addEventListener('change', () => set({ lens: lensSel.value }));
  const drawLegend = () => {
    const l = lensById.get(state.lens);
    $('#lens-desc').textContent = l.desc;
    $('#legend').innerHTML = l.legendHtml({ year: state.year, civCount: map.civCount() });
  };
  const isMobile = () => matchMedia('(max-width: 767px)').matches;
  const leftToggleText = () => { $('#left-toggle').textContent = t($('#left').classList.contains('expanded') ? 'left.less' : 'left.more'); };
  $('#left-toggle').addEventListener('click', () => { $('#left').classList.toggle('expanded'); leftToggleText(); });

  const civSel = $('#civ-select');
  const fillCivs = () => {
    const coll = new Intl.Collator(lang === 'zh' ? 'zh-CN' : 'en');
    civSel.innerHTML = `<option value="">${esc(t('left.pickCiv'))}</option>` + Object.entries(D.countries)
      .filter(([iso]) => (D.countryUnis.get(iso) || []).length)
      .sort((a, b) => coll.compare(cname(a[1], a[0]), cname(b[1], b[0])))
      .map(([iso, c]) => `<option value="${esc(iso)}">${esc(cname(c, iso))} (${c.uni_count ?? D.countryUnis.get(iso)?.length ?? 0})</option>`).join('');
    civSel.value = state.sel?.type === 'civ' ? state.sel.id : '';
  };
  fillCivs();
  civSel.addEventListener('change', () => { if (civSel.value) set({ sel: { type: 'civ', id: civSel.value }, fly: true }); });

  const yearIn = $('#year'), yearLabel = $('#year-label'), playBtn = $('#play');
  yearIn.min = MIN_YEAR; yearIn.max = MAX_YEAR;
  yearIn.addEventListener('input', () => set({ year: +yearIn.value, playing: false }));
  let timer = null;
  playBtn.addEventListener('click', () => {
    if (state.playing) { set({ playing: false }); return; }
    set({ playing: true, year: state.year >= MAX_YEAR ? MIN_YEAR : state.year });
  });
  const drawYear = () => {
    yearIn.value = state.year; yearLabel.textContent = state.year;
    $('#city-count').textContent = t('left.cities', { n: map.visibleCount() });
  };
  const tick = () => {
    if (!state.playing) return;
    const y = state.year;
    const step = y < 1500 ? 8 : y < 1800 ? 5 : y < 1900 ? 2 : 1;
    const next = Math.min(MAX_YEAR, y + step);
    set({ year: next, playing: next < MAX_YEAR });
  };
  const drawPlay = () => {
    playBtn.innerHTML = state.playing ? '&#10073;&#10073;' : '&#9654;';
    playBtn.setAttribute('aria-label', t(state.playing ? 'pause' : 'play'));
  };

  // ---------- right panel ----------
  const right = $('#right'), rightBody = $('#right-body');
  let panelYearKey = null;
  const yearKeyOf = (s) => (s?.type === 'city' ? String(isVisible(D.byId.get(s.id), state.year)) : '');
  const panelHtml = (s) => (s.type === 'city' ? cityPanel(D, D.byId.get(s.id), state.year) : civPanel(D, s.id, state.year));
  const drawPanel = () => {
    const s = state.sel;
    if (!s) { right.hidden = true; return; }
    right.hidden = false;
    if (isMobile()) closeSheets('right');
    rightBody.innerHTML = panelHtml(s);
    panelYearKey = yearKeyOf(s);
    right.scrollTop = 0;
  };
  const redrawPanelKeepScroll = () => {
    const s = state.sel;
    if (!s || right.hidden) return;
    const top = right.scrollTop;
    rightBody.innerHTML = panelHtml(s);
    panelYearKey = yearKeyOf(s);
    right.scrollTop = top;
  };
  // a year change only touches the year-dependent bits; the panel keeps its scroll position, hover and focus
  const updatePanelYear = () => {
    const s = state.sel;
    if (!s || right.hidden) return;
    if (s.type === 'civ') {
      const line = $('#civ-year-line', rightBody);
      if (line) { line.textContent = civYearLine(D, s.id, state.year); return; }
    } else if (yearKeyOf(s) === panelYearKey) return;
    redrawPanelKeepScroll();
  };
  $('#right-close').addEventListener('click', () => set({ sel: null }));
  rightBody.addEventListener('click', (e) => {
    const ex = e.target.closest('[data-expand]');
    if (ex) { e.preventDefault(); ex.nextElementSibling.hidden = false; ex.remove(); return; }
    const al = e.target.closest('[data-alliance]');
    if (al) {
      e.preventDefault();
      const id = al.dataset.alliance;
      set(state.group?.kind === 'alliance' && state.group.id === id ? { group: null } : { group: views.groupOf('alliance', id), fitGroup: true });
      return;
    }
    const a = e.target.closest('[data-city],[data-civ]');
    if (!a) return;
    e.preventDefault();
    if (a.dataset.city) set({ sel: { type: 'city', id: a.dataset.city }, fly: true });
    else set({ sel: { type: 'civ', id: a.dataset.civ }, fly: true });
  });

  // ---------- advisors ----------
  const adv = $('#advisors'), advBtn = $('#btn-advisors');
  const drawAdvisors = () => { if (!adv.hidden) $('#advisors-body').innerHTML = renderAdvisors(D, state.sel); };
  const exBtn = $('#btn-explorer');
  // on a phone the panels are bottom sheets: opening one closes (hides) the others
  function closeSheets(keep) {
    if (keep !== 'advisors' && !adv.hidden) { adv.hidden = true; advBtn.classList.remove('active'); }
    if (keep !== 'explorer' && explorer.isOpen()) { explorer.close(); exBtn.classList.remove('active'); }
    if (keep !== 'right' && !right.hidden) right.hidden = true;
    if (keep !== 'view' && state.view !== 'map') set({ view: 'map' });
  }
  const reopenPanel = () => { if (isMobile() && state.sel && right.hidden && adv.hidden && !explorer.isOpen() && state.view === 'map') { right.hidden = false; } };
  advBtn.addEventListener('click', () => {
    adv.hidden = !adv.hidden; advBtn.classList.toggle('active', !adv.hidden);
    if (!adv.hidden && isMobile()) closeSheets('advisors');
    drawAdvisors(); reopenPanel();
  });
  $('#advisors-close').addEventListener('click', () => { adv.hidden = true; advBtn.classList.remove('active'); reopenPanel(); });

  // ---------- explorer ----------
  exBtn.addEventListener('click', () => {
    explorer.isOpen() ? explorer.close() : explorer.open(); exBtn.classList.toggle('active', explorer.isOpen());
    if (explorer.isOpen() && isMobile()) closeSheets('explorer');
    reopenPanel();
  });
  $('#explorer-close').addEventListener('click', () => { explorer.close(); exBtn.classList.remove('active'); reopenPanel(); });

  // ---------- views (map / great people / wonders / alliances) ----------
  for (const b of $$('.view-btn')) b.addEventListener('click', () => {
    const v = b.dataset.view;
    set({ view: v === state.view && v !== 'map' ? 'map' : v });
  });
  const drawViewButtons = () => { for (const b of $$('.view-btn')) b.classList.toggle('active', b.dataset.view === state.view); };
  const drawGroupChip = () => {
    const g = state.group;
    $('#group-chip').hidden = !g;
    if (g) $('#group-chip-text').textContent = t('v.highlight', { name: g.label || g.id });
  };
  $('#group-clear').addEventListener('click', () => set({ group: null }));

  // ---------- help ----------
  const help = $('#help');
  $('#btn-help').addEventListener('click', () => { $('#help-body').innerHTML = helpHtml(D, lenses); help.showModal(); });
  $('#help-close').addEventListener('click', () => help.close());
  help.addEventListener('click', (e) => { if (e.target === help) help.close(); });

  // ---------- search ----------
  const search = initSearch(D, (it) => set({ sel: { type: it.type, id: it.id }, fly: true }));

  // ---------- language ----------
  $('#btn-lang').addEventListener('click', () => setLang(lang === 'zh' ? 'en' : 'zh'));
  onLang((l) => {
    applyStatic(); leftToggleText(); drawPlay();
    fillLenses(); fillCivs(); drawLegend(); drawYear(); drawGroupChip();
    if (state.group) set({ group: views.groupOf(state.group.kind, state.group.id) });
    redrawPanelKeepScroll(); drawAdvisors(); explorer.relabel(); views.render(); search.redraw();
    if (help.open) $('#help-body').innerHTML = helpHtml(D, lenses);
    set({ lang: l });
  });

  // ---------- state wiring ----------
  const flyToSel = (s) => {
    if (s?.type === 'city') {
      const u = D.byId.get(s.id);
      if (u) {
        if (!isVisible(u, state.year)) set({ year: MAX_YEAR, playing: false });
        map.flyTo(u.lng, u.lat, 5);
      }
    } else if (s?.type === 'civ') {
      const c = D.countries[s.id];
      const cap = D.byId.get(c?.capital_uni) || D.countryUnis.get(s.id)?.[0];
      if (cap) map.flyTo(cap.lng, cap.lat, 3.2);
    }
  };
  let legendTimer = null;
  on((s, prev) => {
    if (s.lens !== prev.lens) { drawLegend(); lensSel.value = s.lens; }
    if (s.year !== prev.year) {
      drawYear(); updatePanelYear();
      // legend counts follow the year; while playing, redraw at most a few times a second
      if (!s.playing) drawLegend();
      else if (!legendTimer) legendTimer = setTimeout(() => { legendTimer = null; drawLegend(); }, 300);
    }
    if (s.view !== prev.view) {
      if (s.view !== 'map' && isMobile()) closeSheets('view');
      views.render(); drawViewButtons(); reopenPanel();
    }
    if (s.group !== prev.group) {
      drawGroupChip();
      if (s.view === 'alliances' || s.view === 'wonders') views.render();
      if (s.fitGroup) {
        state.fitGroup = false;
        if (s.group) {
          const ms = [...s.group.ids].map((id) => D.byId.get(id)).filter(Boolean);
          if (ms.some((u) => !isVisible(u, state.year))) set({ year: MAX_YEAR, playing: false });
          map.fitTo(ms);
        }
      }
    }
    if (selKey(s.sel) !== selKey(prev.sel)) {
      drawPanel(); drawAdvisors();
      civSel.value = s.sel?.type === 'civ' ? s.sel.id : '';
    }
    // an explicit pick (search, list, explorer, views) always flies, also to the city that is already selected
    if (s.fly) {
      state.fly = false;
      if (s.sel && right.hidden) drawPanel();
      flyToSel(s.sel);
    }
    if (s.playing !== prev.playing) {
      drawPlay();
      clearInterval(timer);
      if (s.playing) timer = setInterval(tick, 70);
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key !== 'Escape' || help.open) return;
    const ae = document.activeElement;
    if (ae?.id === 'search' || (ae && ae.closest?.('#view') && ae.tagName === 'INPUT')) return;
    if (state.sel) set({ sel: null });
    else if (state.view !== 'map') set({ view: 'map' });
    else if (state.group) set({ group: null });
  });

  drawLegend(); drawYear(); drawPlay(); leftToggleText(); drawGroupChip();
  $('#loading').remove();
  window.__uniciv = { D, state, set, map, uname }; // handy for debugging in the console
}

main().catch((err) => {
  console.error(err);
  const l = $('#loading');
  if (l) { l.classList.add('error'); $('#loading-msg').textContent = t('loading.error') + err.message; }
});
