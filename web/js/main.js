// Entry point: load data, build lenses, map, panels, explorer, advisors; wire the UI to state.
import { state, set, on, selKey } from './state.js';
import { $, esc } from './util.js';
import { loadAll, isVisible } from './data.js';
import { buildLenses } from './lenses.js';
import { initMap } from './map.js';
import { cityPanel, civPanel, civYearLine, initSearch, helpHtml } from './panels.js';
import { initExplorer } from './explorer.js';
import { renderAdvisors } from './advisors.js';

const MIN_YEAR = 1088, MAX_YEAR = 2026;

async function main() {
  const msg = $('#loading-msg');
  if (!window.deck || !window.h3) throw new Error('deck.gl or h3-js failed to load from unpkg.com.');
  const D = await loadAll((m) => { msg.textContent = m + '…'; });
  if (D.fixture) $('#fixture-badge').hidden = false;
  // make sure fonts exist before deck.gl builds its glyph atlases
  try { await Promise.race([Promise.all([document.fonts.load('700 16px Cinzel'), document.fonts.load('600 16px Inter')]), new Promise((r) => setTimeout(r, 2500))]); } catch { /* fallback fonts */ }

  const lenses = buildLenses(D);
  const lensById = new Map(lenses.map((l) => [l.id, l]));
  const params = new URLSearchParams(location.search);
  if (lensById.has(params.get('lens'))) state.lens = params.get('lens');

  const map = initMap(D, lensById, $('#map'), $('#tooltip'));
  const explorer = initExplorer(D, lensById);

  // ---------- left panel: lens, legend, timeline, civ list ----------
  const lensSel = $('#lens');
  lensSel.innerHTML = lenses.map((l) => `<option value="${l.id}">${esc(l.name)}</option>`).join('');
  lensSel.value = state.lens;
  lensSel.addEventListener('change', () => set({ lens: lensSel.value }));
  const drawLegend = () => {
    const l = lensById.get(state.lens);
    $('#lens-desc').textContent = l.desc;
    $('#legend').innerHTML = l.legendHtml({ year: state.year, civCount: map.civCount() });
  };
  const isMobile = () => matchMedia('(max-width: 767px)').matches;
  $('#left-toggle').addEventListener('click', () => {
    const ex = $('#left').classList.toggle('expanded');
    $('#left-toggle').textContent = ex ? 'Less' : 'More';
  });

  const civSel = $('#civ-select');
  civSel.innerHTML += Object.entries(D.countries).sort((a, b) => a[1].name.localeCompare(b[1].name))
    .map(([iso, c]) => `<option value="${iso}">${esc(c.name)} (${c.uni_count ?? D.countryUnis.get(iso)?.length ?? 0})</option>`).join('');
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
    $('#city-count').textContent = `${map.visibleCount()} cities`;
  };
  const tick = () => {
    if (!state.playing) return;
    const y = state.year;
    const step = y < 1500 ? 8 : y < 1800 ? 5 : y < 1900 ? 2 : 1;
    const next = Math.min(MAX_YEAR, y + step);
    set({ year: next, playing: next < MAX_YEAR });
  };

  // ---------- right panel ----------
  const right = $('#right'), rightBody = $('#right-body');
  let panelYearKey = null;
  const yearKeyOf = (s) => (s?.type === 'city' ? String(isVisible(D.byId.get(s.id), state.year)) : '');
  const drawPanel = () => {
    const s = state.sel;
    if (!s) { right.hidden = true; return; }
    right.hidden = false;
    if (isMobile()) closeSheets('right');
    rightBody.innerHTML = s.type === 'city' ? cityPanel(D, D.byId.get(s.id), state.year) : civPanel(D, s.id, state.year);
    panelYearKey = yearKeyOf(s);
    right.scrollTop = 0;
  };
  // a year change only touches the year-dependent bits; the panel keeps its scroll position, hover and focus
  const updatePanelYear = () => {
    const s = state.sel;
    if (!s || right.hidden) return;
    if (s.type === 'civ') {
      const line = $('#civ-year-line', rightBody);
      if (line) { line.textContent = civYearLine(D, s.id, state.year); return; }
    } else if (yearKeyOf(s) === panelYearKey) return;
    const top = right.scrollTop;
    rightBody.innerHTML = s.type === 'city' ? cityPanel(D, D.byId.get(s.id), state.year) : civPanel(D, s.id, state.year);
    panelYearKey = yearKeyOf(s);
    right.scrollTop = top;
  };
  $('#right-close').addEventListener('click', () => set({ sel: null }));
  rightBody.addEventListener('click', (e) => {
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
  }
  const reopenPanel = () => { if (isMobile() && state.sel && right.hidden && adv.hidden && !explorer.isOpen()) { right.hidden = false; } };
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

  // ---------- help ----------
  const help = $('#help');
  $('#btn-help').addEventListener('click', () => { $('#help-body').innerHTML = helpHtml(D, lenses); help.showModal(); });
  $('#help-close').addEventListener('click', () => help.close());
  help.addEventListener('click', (e) => { if (e.target === help) help.close(); });

  // ---------- search ----------
  initSearch(D, (it) => set({ sel: { type: it.type, id: it.id }, fly: true }));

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
    if (selKey(s.sel) !== selKey(prev.sel)) {
      drawPanel(); drawAdvisors();
      civSel.value = s.sel?.type === 'civ' ? s.sel.id : '';
    }
    // an explicit pick (search, list, explorer) always flies, also to the city that is already selected
    if (s.fly) {
      state.fly = false;
      if (s.sel && right.hidden) drawPanel();
      flyToSel(s.sel);
    }
    if (s.playing !== prev.playing) {
      playBtn.innerHTML = s.playing ? '&#10073;&#10073;' : '&#9654;';
      playBtn.setAttribute('aria-label', s.playing ? 'Pause timeline' : 'Play timeline');
      clearInterval(timer);
      if (s.playing) timer = setInterval(tick, 70);
    }
  });
  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && !help.open && document.activeElement?.id !== 'search') set({ sel: null });
  });

  drawLegend(); drawYear();
  $('#loading').remove();
  window.__uniciv = { D, state, set, map }; // handy for debugging in the console
}

main().catch((err) => {
  console.error(err);
  const l = $('#loading');
  if (l) { l.classList.add('error'); $('#loading-msg').textContent = 'Could not start UniCiv: ' + err.message; }
});
