// deck.gl map: MapView with no basemap (ocean = CSS background), H3 land grid colored by terrain and
// tinted by territory, frontier/between-civ borders, city markers, city + civ labels.
import { state, set, on, selKey } from './state.js';
import { tok, mix, esc, fmtNum, uname, cname, civName } from './util.js';
import { t, lang } from './i18n.js';
import { computeTerritory, isVisible } from './data.js';

const TIER_R = { 1: 7.5, 2: 6, 3: 4.8, 4: 3.8, 5: 3 };
const bucketOf = (z) => (z < 2.6 ? 0 : z < 3.8 ? 1 : 2);
const OVERVIEW_LABELS = 18; // at the widest zoom, label the largest tier-1 cities only
// labels follow the language: the Chinese name when there is one, else the English name (or its acronym when long)
const cityText = (u) => (lang === 'zh' && u.name_zh ? u.name_zh : u.acronym && u.name.length > 26 ? u.acronym : u.name);
const civText = (D, iso) => { const c = D.countries[iso]; return lang === 'zh' && c?.name_zh ? c.name_zh : (c?.name || iso).toUpperCase(); };
// estimated text width in em: CJK glyphs are about 1 em wide, Latin about 0.58 em (0.9 em for the spaced capitals of civ labels)
const WIDE = /[\u1100-\u11ff\u2e80-\ua4cf\uac00-\ud7af\uf900-\ufaff\uff00-\uffef]/;
function textEm(s, latin = 0.58) {
  let w = 0;
  for (const ch of s) w += WIDE.test(ch) ? 1.02 : latin;
  return w;
}
const LABEL_FONT = 'Inter, "Noto Sans SC", "PingFang SC", "Microsoft YaHei", "Hiragino Sans GB", system-ui, sans-serif';
const CIV_FONT = 'Cinzel, "Noto Serif SC", "Songti SC", "SimSun", Georgia, serif';

/**
 * Screen-space label decluttering (deck.gl's CollisionFilterExtension hid nearly every label here):
 * items are tried in priority order and kept only if their estimated text box does not overlap a kept one.
 * box(item) -> [x, y, w, h] centred box in screen pixels, or null when off screen.
 */
function declutter(items, box, boxes = [], pad = 3) {
  const kept = [];
  for (const it of items) {
    const b = box(it);
    if (!b) continue;
    const [x, y, w, h] = b;
    const r = [x - w / 2 - pad, y - h / 2 - pad, x + w / 2 + pad, y + h / 2 + pad];
    if (boxes.some((o) => r[0] < o[2] && r[2] > o[0] && r[1] < o[3] && r[3] > o[1])) continue;
    boxes.push(r); kept.push(it);
  }
  return kept;
}

/** Screen rectangle of the map not covered by the top bar and open panels / bottom sheets. */
export function freeMapRect(el) {
  const W = el.clientWidth, H = el.clientHeight;
  const box = (sel) => {
    const n = document.querySelector(sel);
    if (!n || n.hidden || getComputedStyle(n).display === 'none') return null; // panels are position:fixed, so no offsetParent
    const r = n.getBoundingClientRect();
    return r.width && r.height ? r : null;
  };
  const top = box('.topbar')?.bottom ?? 0;
  const mobile = matchMedia('(max-width: 767px)').matches;
  let x0 = 0, x1 = W, y0 = top, y1 = H;
  for (const r of ['#left', '#right', '#explorer', '#view', ...(mobile ? ['#advisors'] : [])].map(box).filter(Boolean)) {
    if (mobile || r.width > W * 0.6) y1 = Math.min(y1, r.top);          // bottom sheets / drawers
    else if (r.left < W / 2) x0 = Math.max(x0, r.right);                 // left panel
    else x1 = Math.min(x1, r.left);                                     // right panel
  }
  if (x1 - x0 < 120) { x0 = 0; x1 = W; }
  if (y1 - y0 < 120) { y0 = top; y1 = H; }
  return { x0, x1, y0, y1, W, H };
}

export function initMap(D, lensById, el, tooltipEl) {
  const terrain = {};
  for (const t of ['s', 't', 'd', 'm', 'g', 'p', 'f']) terrain[t] = tok('--terrain-' + t);
  const terrainX = tok('--terrain-x');
  const sand = tok('--coast-sand');
  const ocean = tok('--ocean');
  const T = {
    coastWater: [...tok('--coast-water'), 255], frontierNeutral: [...tok('--border-between'), 150], hexLine: [...tok('--hex-line'), 60], cityStroke: [...tok('--city-stroke'), 255],
    unknownStroke: [...tok('--unknown-stroke'), 255], label: [...tok('--label'), 255], outline: [...tok('--label-outline'), 255],
    between: [...tok('--border-between'), 230], highlight: [...tok('--highlight'), 255], hover: [...tok('--hover-ring'), 255],
    group: [...tok('--gold-bright'), 255],
  };
  const baseColor = new Map(D.cells.map((c) => {
    const b = terrain[c.t] || terrainX;
    return [c.h, c.coast ? mix(b, sand, 0.22) : b];
  }));

  let terr = computeTerritory(D, state.year);
  let visible = D.unis.filter((u) => isVisible(u, state.year));
  let viewState = { longitude: 12, latitude: 30, zoom: 1.7, minZoom: 0.8, maxZoom: 9, pitch: 0, bearing: 0 };
  // initial view: fit the Americas to East Asia into the part of the map the panels leave free
  try {
    const f = freeMapRect(el);
    const fit = new deck.WebMercatorViewport({ width: f.W, height: f.H }).fitBounds([[-125, -38], [148, 60]], {
      padding: { left: f.x0 + 8, right: f.W - f.x1 + 8, top: f.y0 + 8, bottom: f.H - f.y1 + 8 } });
    if (Number.isFinite(fit.zoom)) viewState = { ...viewState, longitude: fit.longitude, latitude: fit.latitude, zoom: Math.max(viewState.minZoom, fit.zoom) };
  } catch (e) { if (matchMedia('(max-width: 767px)').matches) viewState.zoom = 0.9; }
  const waterColor = new Map();
  for (let d = 1; d <= (D.waterRings || 1); d++) waterColor.set(d, [...mix(T.coastWater, ocean, (d - 1) / (D.waterRings || 1)), 255]);

  const lens = () => lensById.get(state.lens);
  const selCity = () => (state.sel?.type === 'city' ? D.byId.get(state.sel.id) : null);
  const selCiv = () => (state.sel?.type === 'civ' ? state.sel.id : selCity()?.country ?? null);

  const deckgl = new deck.Deck({
    parent: el,
    views: [new deck.MapView({ repeat: false })],
    initialViewState: viewState,
    controller: { dragRotate: false, touchRotate: false, keyboard: true },
    useDevicePixels: Math.min(window.devicePixelRatio || 1, 2),
    getCursor: ({ isDragging, isHovering }) => (isDragging ? 'grabbing' : isHovering ? 'pointer' : 'grab'),
    onViewStateChange: ({ viewState: vs }) => {
      viewState = vs;
      scheduleLabels();
      const b = bucketOf(vs.zoom);
      if (b !== state.zoomBucket) set({ zoomBucket: b });
      return vs;
    },
    onHover: (info) => handleHover(info),
    onClick: (info) => handleClick(info),
    layers: [],
  });

  function pickUni(info) {
    if (!info.object) return null;
    if (info.layer.id === 'cities') return info.object;
    if (info.layer.id === 'land') return terr.owner.get(info.object.h) || null;
    return null;
  }
  function handleHover(info) {
    const u = pickUni(info);
    const civ = info.layer?.id === 'civ-labels' ? info.object : null;
    if ((u?.id ?? null) !== state.hover) set({ hover: u?.id ?? null });
    if (!tooltipEl) return;
    if ((u || civ) && info.x != null) {
      const c = civ ? D.countries[civ.iso] : D.countries[u.country];
      tooltipEl.innerHTML = civ
        ? `<b>${esc(cname(c, civ.iso))}</b><br>${esc(t('tooltip.civ', { civ: civName(c, civ.iso), n: c?.uni_count ?? '?' }))}`
        : `<b>${esc(uname(u))}</b><br>${esc(u.city || '')}${u.city ? ', ' : ''}${esc(cname(c, u.country))} · #${u.rank}<br>${esc(t('tooltip.city', { works: fmtNum(u.works), founded: u.founded ?? t('unknown') }))}` +
          (info.layer.id === 'land' ? `<br><span class="faint">${esc(t('tooltip.territory'))}</span>` : '');
      tooltipEl.hidden = false;
      const r = el.getBoundingClientRect();
      const x = Math.min(info.x + r.left + 14, window.innerWidth - 270);
      tooltipEl.style.left = x + 'px';
      tooltipEl.style.top = info.y + r.top + 14 + 'px';
    } else tooltipEl.hidden = true;
  }
  function handleClick(info) {
    if (info.layer?.id === 'civ-labels' && info.object) { set({ sel: { type: 'civ', id: info.object.iso } }); return; }
    const u = pickUni(info);
    if (u) set({ sel: { type: 'city', id: u.id } });
  }

  function landColor(d) {
    const base = baseColor.get(d.h);
    const o = terr.owner.get(d.h);
    if (!o) return [...mix(base, [0, 0, 0], 0.18), 255];
    const civ = selCiv();
    const a = civ ? (o.country === civ ? 0.62 : 0.3) : 0.5;
    return [...mix(base, lens().cellColor(o), a), 255];
  }

  let cityData = [], cityDataFor = null;
  const radScaleOf = (b) => (b === 0 ? 0.85 : b === 1 ? 1 : 1.25);
  // labels are decluttered for the current view, so re-render (throttled) while the map moves
  let labelRaf = 0, labelTimer = 0;
  function scheduleLabels() {
    clearTimeout(labelTimer);
    labelTimer = setTimeout(() => { if (!labelRaf) labelRaf = requestAnimationFrame(() => { labelRaf = 0; render(); }); }, 60);
  }

  function render() {
    const L = lens();
    const sk = selKey();
    const civ = selCiv();
    const sel = selCity();
    const hov = state.hover ? D.byId.get(state.hover) : null;
    const b = state.zoomBucket;
    const maxLabelTier = b === 2 ? 2 : 1;
    if (cityDataFor !== visible) { cityData = visible.slice().reverse(); cityDataFor = visible; } // small cities first, big on top
    const selVisible = sel && isVisible(sel, state.year);
    // one label per tile: its capital among the cities visible this year; a selected city replaces its tile capital's label
    let labelData = visible.filter((u) => u.tier <= maxLabelTier && terr.tileCap.get(u.h3) === u && !(selVisible && u.h3 === sel.h3 && u !== sel));
    if (b === 0) labelData = labelData.slice(0, OVERVIEW_LABELS);
    if (selVisible && !labelData.includes(sel)) labelData.push(sel);
    // a highlighted group (alliance / wonder) labels its members at every zoom
    const grp = state.group?.ids;
    if (grp) for (const id of grp) { const g = D.byId.get(id); if (g && isVisible(g, state.year) && !labelData.includes(g)) labelData.push(g); }
    let civLabels = terr.labels.filter((l) => b < 2 || l.n > 3 || l.iso === civ);
    // declutter against the current view: selected first, then by rank / territory size
    const vp = new deck.WebMercatorViewport({ ...viewState, width: el.clientWidth, height: el.clientHeight });
    const W = el.clientWidth, H = el.clientHeight;
    const onScreen = (x, y) => x > -200 && x < W + 200 && y > -50 && y < H + 50;
    const citySize = (u) => (u.tier === 1 ? 13 : 11.5);
    const civSize = b === 0 ? 12 : b === 1 ? 15 : 18;
    // one occupancy list for both label kinds: country names win at the widest zoom, city names when zoomed in
    const taken = [];
    const inGrp = (u) => (grp && grp.has(u.id) ? 1 : 0);
    const placeCities = () => (labelData = declutter([...labelData].sort((p, q) => (q === sel) - (p === sel) || inGrp(q) - inGrp(p) || p.rank - q.rank), (u) => {
      const [x, y] = vp.project([u.lng, u.lat]);
      if (!onScreen(x, y)) return null;
      const sz = citySize(u), off = (TIER_R[u.tier] || 3) * radScaleOf(b) + 4;
      return [x, y + off + sz * 0.6, textEm(cityText(u)) * sz, sz * 1.25];
    }, taken));
    const placeCivs = () => (civLabels = declutter([...civLabels].sort((p, q) => (q.iso === civ) - (p.iso === civ) || q.n - p.n), (d) => {
      const [x, y] = vp.project(d.position);
      if (!onScreen(x, y)) return null;
      return [x, y - 22, textEm(civText(D, d.iso), 0.9) * civSize, civSize * 1.3];
    }, taken));
    if (b === 0) { placeCivs(); placeCities(); } else { placeCities(); placeCivs(); }
    const civLens = state.lens === 'civ';
    const radScale = radScaleOf(b);
    const hl = [];
    if (sel && isVisible(sel, state.year)) hl.push({ u: sel, c: T.highlight, r: 6 });
    if (hov && hov !== sel) hl.push({ u: hov, c: T.hover, r: 5 });
    const grpData = grp ? [...grp].map((id) => D.byId.get(id)).filter((g) => g && isVisible(g, state.year)) : [];

    deckgl.setProps({
      layers: [
        new deck.H3HexagonLayer({
          id: 'water', data: D.water, getHexagon: (d) => d.h, highPrecision: true, extruded: false, stroked: false,
          getFillColor: (d) => waterColor.get(d.d) || T.coastWater, pickable: false,
        }),
        new deck.H3HexagonLayer({
          id: 'land', data: D.cells, getHexagon: (d) => d.h, highPrecision: true, extruded: false,
          stroked: true, getLineColor: T.hexLine, lineWidthUnits: 'meters', getLineWidth: 1800, lineWidthMinPixels: 0,
          getFillColor: landColor, pickable: true, autoHighlight: false,
          updateTriggers: { getFillColor: [state.lens, state.year, civ] },
        }),
        new deck.PathLayer({
          id: 'frontier', data: terr.frontier, getPath: (d) => d.path, widthUnits: 'pixels', getWidth: (d) => (d.iso === civ ? 3 : 2),
          // civ colours only in the Civilization lens; other lenses colour by data, so frontiers go neutral
          getColor: (d) => (civLens ? [...(D.countries[d.iso]?.color || [200, 200, 200]), 255] : T.frontierNeutral), capRounded: true,
          updateTriggers: { getWidth: [civ], getColor: [civLens] },
        }),
        new deck.PathLayer({
          id: 'between', data: terr.between, getPath: (d) => d.path, widthUnits: 'pixels', getWidth: 2.2, getColor: T.between, capRounded: true,
        }),
        new deck.ScatterplotLayer({
          id: 'cities', data: cityData, getPosition: (u) => [u.lng, u.lat], radiusUnits: 'pixels',
          getRadius: (u) => TIER_R[u.tier] || 3, radiusScale: radScale, stroked: true, lineWidthUnits: 'pixels', getLineWidth: 1.2,
          getFillColor: (u) => [...L.cityColor(u), 255], getLineColor: (u) => (u.founded == null ? T.unknownStroke : T.cityStroke),
          pickable: true, updateTriggers: { getFillColor: [state.lens] },
        }),
        new deck.ScatterplotLayer({
          id: 'highlight', data: hl, getPosition: (d) => [d.u.lng, d.u.lat], radiusUnits: 'pixels',
          getRadius: (d) => (TIER_R[d.u.tier] || 3) * radScale + d.r, filled: false, stroked: true, lineWidthUnits: 'pixels', getLineWidth: 2.5,
          getLineColor: (d) => d.c, pickable: false, updateTriggers: { getRadius: [sk, state.hover, b] },
        }),
        new deck.ScatterplotLayer({
          id: 'group', data: grpData, getPosition: (u) => [u.lng, u.lat], radiusUnits: 'pixels',
          getRadius: (u) => (TIER_R[u.tier] || 3) * radScale + 4, filled: false, stroked: true, lineWidthUnits: 'pixels', getLineWidth: 2,
          getLineColor: T.group, pickable: false, updateTriggers: { getRadius: [b] },
        }),
        new deck.TextLayer({
          id: 'city-labels', data: labelData, getPosition: (u) => [u.lng, u.lat], getText: cityText,
          getSize: (u) => (u.tier === 1 ? 13 : 11.5), getColor: T.label, getPixelOffset: (u) => [0, (TIER_R[u.tier] || 3) * radScale + 4],
          getTextAnchor: 'middle', getAlignmentBaseline: 'top', fontFamily: LABEL_FONT, fontWeight: 600,
          characterSet: 'auto', fontSettings: { sdf: true, fontSize: 64, buffer: 6 }, outlineWidth: 3, outlineColor: T.outline, pickable: false,
        }),
        new deck.TextLayer({
          id: 'civ-labels', data: civLabels, getPosition: (d) => d.position,
          getText: (d) => civText(D, d.iso),
          getSize: b === 0 ? 12 : b === 1 ? 15 : 18,
          getColor: (d) => [...mix(D.countries[d.iso]?.color || [200, 200, 200], [255, 255, 255], 0.35), d.iso === civ ? 255 : 220],
          getTextAnchor: 'middle', getAlignmentBaseline: 'center', fontFamily: CIV_FONT, fontWeight: 700,
          characterSet: 'auto', fontSettings: { sdf: true, fontSize: 64, buffer: 6 }, outlineWidth: 4, outlineColor: T.outline,
          getPixelOffset: [0, -22], pickable: true, updateTriggers: { getColor: [civ] },
        }),
      ],
    });
  }

  on((s, prev) => {
    if (s.year !== prev.year) {
      terr = computeTerritory(D, s.year);
      visible = D.unis.filter((u) => isVisible(u, s.year));
    }
    if (s.year !== prev.year || s.lens !== prev.lens || selKey(s.sel) !== selKey(prev.sel) || s.hover !== prev.hover || s.zoomBucket !== prev.zoomBucket
      || s.lang !== prev.lang || s.group !== prev.group) render();
  });

  /** Fly so that (lng, lat) lands in the middle of the map area left free by panels and bottom sheets. */
  function flyTo(lng, lat, zoom) {
    const z = zoom ?? Math.max(viewState.zoom, 4);
    let center = [lng, lat];
    try {
      const f = freeMapRect(el);
      const px = (f.x0 + f.x1) / 2, py = (f.y0 + f.y1) / 2;
      const vp = new deck.WebMercatorViewport({ width: f.W, height: f.H, longitude: lng, latitude: lat, zoom: z });
      const c = vp.unproject([f.W - px, f.H - py]);
      if (c.every(Number.isFinite)) center = c;
    } catch (e) { /* keep the plain centre */ }
    viewState = { ...viewState, longitude: center[0], latitude: center[1], zoom: z,
      transitionDuration: 900, transitionInterpolator: new deck.FlyToInterpolator({ speed: 2 }) };
    deckgl.setProps({ initialViewState: viewState });
  }
  /** Fit a set of universities into the free map area. */
  function fitTo(us) {
    if (!us.length) return;
    if (us.length === 1) { flyTo(us[0].lng, us[0].lat, 5); return; }
    try {
      const f = freeMapRect(el);
      const lng = us.map((u) => u.lng), lat = us.map((u) => u.lat);
      const pad = 40;
      const fit = new deck.WebMercatorViewport({ width: f.W, height: f.H }).fitBounds(
        [[Math.min(...lng), Math.min(...lat)], [Math.max(...lng), Math.max(...lat)]],
        { padding: { left: f.x0 + pad, right: f.W - f.x1 + pad, top: f.y0 + pad, bottom: f.H - f.y1 + pad }, maxZoom: 6 });
      if (!Number.isFinite(fit.zoom)) return;
      viewState = { ...viewState, longitude: fit.longitude, latitude: fit.latitude, zoom: Math.max(viewState.minZoom, Math.min(6, fit.zoom)),
        transitionDuration: 900, transitionInterpolator: new deck.FlyToInterpolator({ speed: 2 }) };
      deckgl.setProps({ initialViewState: viewState });
    } catch (e) { /* keep the view */ }
  }
  render();
  return { flyTo, fitTo, visibleCount: () => visible.length, civCount: () => terr.civCount, deck: deckgl };
}
