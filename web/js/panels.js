// Right-hand city / civilization panel, search box and the "?" help modal.
import { esc, fmtNum, fmtPct, fmtUsd, yieldChips, rgb, YIELDS, $ } from './util.js';
import { citizensLine, ADVISOR_RULES } from './advisors.js';
import { isVisible } from './data.js';

const AWARD = { nobel: 'Nobel', turing: 'Turing', fields: 'Fields' };
const TILE_SHOWN = 5;
/** Only http(s) links from data go into an href. */
export const safeHref = (h) => (typeof h === 'string' && /^https?:\/\//i.test(h) ? h : null);
const link = (h, text, title = '') => {
  const ok = safeHref(h);
  return ok ? `<a class="tag" href="${esc(ok)}" target="_blank" rel="noopener"${title ? ` title="${esc(title)}"` : ''}>${text}</a>` : `<span class="tag">${text}</span>`;
};

export function civYearLine(D, iso, year) {
  const c = D.countries[iso] || {};
  const us = D.countryUnis.get(iso) || [];
  return `${c.civ || ''} civilization · ${us.filter((u) => isVisible(u, year)).length} of ${us.length} cities on the map in ${year}`;
}

function sparkline(wby, spikes = []) {
  if (!wby?.length) return '<p class="muted small">No yearly counts.</p>';
  const W = 320, H = 48, P = 2;
  const spike = new Set(spikes || []);
  const ys = wby.map((d) => d[1]);
  // bulk-deposit spike years (see meta.rules.spike_years) do not set the scale; they are clipped and marked
  const max = Math.max(...wby.filter((d) => !spike.has(d[0])).map((d) => d[1]), 1);
  const x = (i) => P + (i / Math.max(1, wby.length - 1)) * (W - 2 * P);
  const y = (v) => H - 12 - (Math.min(v, max) / max) * (H - 16);
  const line = wby.map((d, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(d[1]).toFixed(1)}`).join('');
  const area = `${line}L${x(wby.length - 1).toFixed(1)},${H - 12}L${x(0).toFixed(1)},${H - 12}Z`;
  const marks = wby.map((d, i) => (spike.has(d[0]) ? `<circle class="spike" cx="${x(i).toFixed(1)}" cy="${y(d[1]).toFixed(1)}" r="2.5"><title>${d[0]}: ${fmtNum(d[1])} works, a bulk-deposit spike (clipped)</title></circle>` : '')).join('');
  return `<svg class="spark" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="Works per year">
    <path class="area" d="${area}"/><path class="line" d="${line}"/>${marks}
    <text x="${P}" y="${H - 1}">${wby[0][0]}</text><text x="${W - P}" y="${H - 1}" text-anchor="end">${wby[wby.length - 1][0]} · ${fmtNum(ys[ys.length - 1])}</text></svg>${spike.size ? `<p class="muted small">Spike in ${[...spike].join(', ')} (bulk deposit, left out of open-access share and growth).</p>` : ''}`;
}

export function cityPanel(D, u, year) {
  const c = D.countries[u.country] || {};
  const tile = D.cellUnis.get(u.h3) || [];
  const isCapital = c.capital_uni === u.id;
  const links = [
    [`https://openalex.org/${u.id}`, 'OpenAlex'],
    u.wikidata && [`https://www.wikidata.org/wiki/${u.wikidata}`, 'Wikidata'],
    u.ror && [`https://ror.org/${u.ror}`, 'ROR'],
    safeHref(u.homepage) && [u.homepage, 'Homepage'],
  ].filter(Boolean);
  const others = tile.filter((x) => x !== u);
  const cityLink = (x) => `<a href="#" data-city="${x.id}">${esc(x.name)}</a>`;
  const cit = citizensLine(D, u);
  const L = u.laureates || {};
  return `
    <h2 class="p-title">${esc(u.name)}${u.acronym ? ` <span class="muted small">(${esc(u.acronym)})</span>` : ''}</h2>
    <div class="p-sub"><span class="civ-dot" style="background:${rgb(c.color)}"></span>
      <a href="#" data-civ="${esc(u.country)}">${esc(c.civ || c.name || u.country)} civilization</a> · ${esc(u.city || '')}
      ${isCapital ? '<span class="tag wonder" title="Largest university of the country">Capital</span>' : ''}</div>
    <dl class="kv">
      <dt>Rank</dt><dd>#${u.rank} of ${D.unis.length} · tier ${u.tier}</dd>
      <dt>Founded</dt><dd>${u.founded ?? 'unknown'}${u.founded == null ? '<span class="flag" title="No Wikidata P571; the timeline shows it from 1950">shown from 1950</span>' : ''}</dd>
      ${!isVisible(u, year) ? `<dt>Timeline</dt><dd class="muted">not yet founded in ${year}</dd>` : ''}
      <dt>Works</dt><dd>${fmtNum(u.works)}</dd><dt>Citations</dt><dd>${fmtNum(u.cites)}</dd>
      <dt>h-index / i10</dt><dd>${fmtNum(u.h_index)} / ${fmtNum(u.i10)}</dd>
      <dt>2-yr mean citedness</dt><dd>${u.mean_citedness_2y?.toFixed?.(2) ?? '—'}</dd>
      <dt>Open access</dt><dd>${fmtPct(u.oa_share)}</dd><dt>Growth (3y/3y)</dt><dd>${u.growth != null ? u.growth.toFixed(2) + '×' : '—'}</dd>
      <dt>Students / staff</dt><dd>${fmtNum(u.students)} / ${fmtNum(u.staff)}</dd><dt>Endowment</dt><dd>${fmtUsd(u.endowment_usd)}</dd>
      <dt>Faith</dt><dd>${esc(u.religion || 'secular / unknown')}</dd>
    </dl>
    ${others.length ? `<p class="small muted">Shares its tile with ${others.slice(0, TILE_SHOWN).map(cityLink).join(', ')}${others.length > TILE_SHOWN
      ? ` <details class="more"><summary>+${others.length - TILE_SHOWN} more</summary>${others.slice(TILE_SHOWN).map(cityLink).join(', ')}</details>` : ''}${tile[0] === u ? ' (this city is the tile capital)' : ''}.</p>` : ''}
    <div class="section"><h3>Yields</h3>${yieldChips(u.yields)}</div>
    <div class="section"><h3>Districts</h3>
      ${u.districts?.length ? `<ul class="list">${u.districts.map((d) => { const f = D.fields[d.field] || {}; return `<li><span class="ico" style="color:${rgb(f.color)}">${esc(f.icon || '◆')}</span><span>${esc(f.district || d.field)} <span class="muted small">${esc(f.name || '')}</span></span><span class="num">${d.rca.toFixed(1)}× RCA</span></li>`; }).join('')}</ul>` : '<p class="muted small">No field reaches 1.2× its global share.</p>'}
      ${cit ? `<p class="citizens">${esc(cit)}</p>` : ''}
    </div>
    <div class="section"><h3>Great people</h3>
      <p class="small">${L.nobel || 0} Nobel · ${L.turing || 0} Turing · ${L.fields || 0} Fields</p>
      ${u.great_people?.length ? `<ul class="list">${u.great_people.map((g) => `<li><span class="ico">✦</span><span>${esc(g.name)} <span class="muted small">${esc(AWARD[g.award] || g.award)} ${g.year ?? ''} · ${esc(g.rel || '')}</span></span></li>`).join('')}</ul>` : ''}
    </div>
    ${u.alliances?.length ? `<div class="section"><h3>Alliances</h3><div class="tags">${u.alliances.map((a) => { const al = D.alliances[a]; return link(al?.source, esc(al?.name || a), 'Source of membership'); }).join('')}</div></div>` : ''}
    ${u.wonders?.length ? `<div class="section"><h3>Wonders</h3><div class="tags">${u.wonders.map((w) => { const wd = D.wonders[w]; return `<span class="tag wonder" title="${esc(wd?.rule || '')}">${esc(wd?.name || w)}</span>`; }).join('')}</div></div>` : ''}
    <div class="section"><h3>Works per year</h3>${sparkline(u.works_by_year, u.spike_years)}</div>
    <div class="section"><h3>Links</h3><div class="links">${links.map(([h, t]) => (safeHref(h) ? `<a href="${esc(h)}" target="_blank" rel="noopener">${t}</a>` : '')).join('')}</div></div>`;
}

export function civPanel(D, iso, year) {
  const c = D.countries[iso] || { name: iso };
  const us = D.countryUnis.get(iso) || [];
  const vis = us.filter((u) => isVisible(u, year));
  const cap = D.byId.get(c.capital_uni);
  const sum = (k) => us.reduce((a, u) => a + (u.yields?.[k] || 0), 0);
  const wy = c.wb_year || {};
  const yr = (k) => (wy[k] ? ` <span class="faint small">(${wy[k]})</span>` : '');
  const allied = Object.entries(D.alliances).map(([id, a]) => [id, a, (a.members || []).filter((m) => D.byId.get(m)?.country === iso).length]).filter((x) => x[2] > 0);
  return `
    <h2 class="p-title"><span class="civ-dot" style="display:inline-block;width:14px;height:14px;border-radius:50%;background:${rgb(c.color)}"></span> ${esc(c.name)}</h2>
    <div class="p-sub" id="civ-year-line">${esc(civYearLine(D, iso, year))}</div>
    ${cap ? `<p>Capital: <a href="#" data-city="${cap.id}">${esc(cap.name)}</a></p>` : ''}
    <dl class="kv">
      <dt>Cities</dt><dd>${c.uni_count ?? us.length}</dd>
      <dt>Works</dt><dd>${fmtNum(c.works ?? us.reduce((a, u) => a + u.works, 0))}</dd>
      <dt>Citations</dt><dd>${fmtNum(c.cites ?? us.reduce((a, u) => a + u.cites, 0))}</dd>
      <dt>Laureates</dt><dd>${fmtNum(c.laureates ?? us.reduce((a, u) => a + u.lt, 0))}</dd>
    </dl>
    <div class="section"><h3>Total yields</h3>${yieldChips(Object.fromEntries(YIELDS.map(([k]) => [k, sum(k)])))}</div>
    <div class="section"><h3>World Bank context</h3><dl class="kv">
      <dt>Tertiary enrollment</dt><dd>${c.tertiary_enrollment != null ? c.tertiary_enrollment.toFixed(1) + '%' : '—'}${yr('tertiary_enrollment')}</dd>
      <dt>R&D % GDP</dt><dd>${c.rd_pct_gdp != null ? c.rd_pct_gdp.toFixed(2) + '%' : '—'}${yr('rd_pct_gdp')}</dd>
      <dt>GDP per capita</dt><dd>${fmtUsd(c.gdp_pc_usd)}${yr('gdp_pc_usd')}</dd>
      <dt>Population</dt><dd>${fmtNum(c.population)}${yr('population')}</dd>
    </dl></div>
    <div class="section"><h3>Top cities</h3><ul class="list">${us.slice(0, 12).map((u) => `<li class="link" data-city="${u.id}"><span class="ico faint" title="Tier ${u.tier} of 5">T${u.tier}</span><span>${esc(u.name)}</span><span class="num" title="World rank">#${u.rank}</span></li>`).join('')}</ul>
      ${us.length > 12 ? `<p class="small muted">…and ${us.length - 12} more (see Explorer).</p>` : ''}</div>
    ${allied.length ? `<div class="section"><h3>Alliances</h3><div class="tags">${allied.map(([, a, n]) => link(a.source, `${esc(a.name)} · ${n}`, 'Source of membership')).join('')}</div></div>` : ''}`;
}

// ---------------- search ----------------
export function initSearch(D, onPick) {
  const input = $('#search'), list = $('#search-results');
  const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const words = (s) => s.split(/[^a-z0-9]+/).filter(Boolean);
  const civs = Object.entries(D.countries).map(([iso, c]) => {
    const key = norm(c.name + ' ' + c.civ + ' ' + iso);
    return { type: 'civ', id: iso, label: c.name, sub: c.civ, key, words: words(key), exact: [norm(c.name), norm(c.civ), norm(iso)], rank: 0 };
  });
  const cities = D.unis.map((u) => {
    const key = norm(`${u.name} ${u.acronym || ''} ${u.city || ''}`);
    return { type: 'city', id: u.id, label: u.name, sub: `${u.city || ''} ${u.country}`, key, words: words(key),
      exact: [norm(u.name), norm(u.acronym || '')].filter(Boolean), rank: u.rank };
  });
  let items = [], active = 0;
  const draw = () => {
    list.innerHTML = items.map((it, i) => `<li role="option" data-i="${i}" class="${i === active ? 'active' : ''}">${esc(it.label)} <span class="muted small">${esc(it.sub || '')}</span><span class="kind">${it.type === 'civ' ? 'civ' : 'city'}</span></li>`).join('');
    list.hidden = !items.length;
  };
  const search = () => {
    const q = norm(input.value.trim());
    if (q.length < 2) { items = []; draw(); return; }
    // 0 exact name or acronym, 1 a whole word, 2 the start of a word, 3 anywhere; ties by rank (civilizations first)
    const score = (it) => {
      if (it.exact.includes(q)) return 0;
      if (it.words.includes(q)) return 1;
      if (it.words.some((w) => w.startsWith(q)) || it.key.startsWith(q)) return 2;
      return 3;
    };
    items = [...civs, ...cities].filter((c) => c.key.includes(q)).map((it) => [score(it), it])
      .sort((a, b) => a[0] - b[0] || a[1].rank - b[1].rank).slice(0, 12).map((x) => x[1]);
    active = 0; draw();
  };
  const pick = (it) => { if (!it) return; onPick(it); input.value = ''; items = []; draw(); input.blur(); };
  input.addEventListener('input', search);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(items.length - 1, active + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter') pick(items[active]);
    else if (e.key === 'Escape') { items = []; draw(); }
  });
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('li'); if (li) { e.preventDefault(); pick(items[+li.dataset.i]); } });
  input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 150));
  input.addEventListener('focus', () => { if (items.length) list.hidden = false; });
}

// ---------------- help ----------------
export function helpHtml(D, lenses) {
  const m = D.meta;
  const src = Array.isArray(m.sources) ? m.sources : [];
  return `
    ${D.fixture ? '<p class="flag" style="display:inline-block">Fixture mode: synthetic development data, not real numbers.</p>' : ''}
    <p>UniCiv draws the world's universities as a Civilization-style map using only open data.
       Universities are <b>cities</b>, countries are <b>civilizations</b>, research fields are <b>districts</b>,
       Nobel / Turing / Fields laureates are <b>great people</b>, and the founding year drives a timeline from 1088.
       ${m.n ? `This build covers ${m.n} universities` : `This build covers ${D.unis.length} universities`}${m.built ? `, built ${esc(m.built)}` : ''}.</p>
    <h3>The map</h3><ul>
      <li><b>World grid:</b> land hexagons (H3 resolution ${D.gridRes}) colored by terrain: snow/glacier, tundra, desert, mountains, grassland, plains, forest. Coasts are land cells with a non-land neighbour; the lighter water ring is the sea next to land.</li>
      <li><b>Cities:</b> one marker per university, sized by tier (1–5 by works quantile, 1 = top 2%). Labels for tier 1–2 appear as you zoom in. A light outline marks an unknown founding year.</li>
      <li><b>Shared tiles:</b> universities in the same hexagon share it; the one with the most works is the tile capital.</li>
      <li><b>Territory:</b> each university owns its cell plus a ring by tier (tier 1: 2 rings, tier 2–3: 1 ring, others: just the cell), on land only (a university's own cell always counts as land). Conflicts go to the university with more works. Colored lines are frontiers; light lines are borders between two civilizations.</li>
      <li><b>Timeline:</b> only cities founded in or before the selected year appear. Cities with no known founding year are shown from 1950 and flagged in their panel.</li>
      <li><b>Capital of a civilization:</b> its largest university by spike-adjusted works (university systems excluded).</li>
    </ul>
    <h3>Yields</h3><ul>${YIELDS.map(([k, l, r]) => `<li><b>${l}:</b> ${esc(r)}. Small integers 0–99.</li>`).join('')}</ul>
    <h3>Districts and citizens</h3><ul>
      <li>Each university's topic counts are grouped into the 26 OpenAlex fields. RCA (revealed comparative advantage) = the field's share at the university ÷ its global share among all universities. Districts are up to 3 fields with RCA ≥ 1.2 and a share of at least 2%.</li>
      <li>Field shares are estimates from the topics OpenAlex lists for each university, with unlisted works spread by OpenAlex's global field mix (see Caveats). Districts are ordered by share × ln(RCA).</li>
      <li>The citizens line takes the university's largest field: "1 in N of its papers is X; worldwide 1 in M", with N = 1 / its share and M = 1 / the global share (for shares above 40%, "about K in 10").</li>
    </ul>
    <h3>Lenses</h3><ul>${lenses.map((l) => `<li><b>${esc(l.name)}:</b> ${esc(l.desc)}</li>`).join('')}</ul>
    <h3>Advisors</h3><ul>${ADVISOR_RULES.map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    <h3>Wonders</h3><ul>${Object.entries(D.wonders).map(([, w]) => `<li><b>${esc(w.name)}:</b> ${esc(w.rule)} (${(w.members || []).length} holders)</li>`).join('') || '<li class="muted">No wonders in this build.</li>'}</ul>
    <h3>Alliances</h3><ul>${Object.entries(D.alliances).map(([, a]) => `<li><b>${esc(a.name)}</b> (${(a.members || []).length} members on the map) — ${safeHref(a.source) ? `<a href="${esc(a.source)}" target="_blank" rel="noopener">${esc(a.name)} membership list</a>` : 'no source link'}</li>`).join('') || '<li class="muted">No alliances in this build.</li>'}</ul>
    <h3>Explorer</h3><p>Pick any two numeric columns for a scatter plot (log axes optional) and a sortable table. Hovering or clicking a dot or a row highlights the city on the map, and hovering a city on the map highlights it in the Explorer.</p>
    <h3>Sources</h3><ul>${src.map((s) => `<li>${safeHref(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.name)}</a>` : `<b>${esc(s.name)}</b>`}${s.license ? ` · license: ${esc(s.license)}` : ''}${s.used_for ? ` · used for: ${esc(s.used_for)}` : ''}${s.retrieved ? ` · retrieved ${esc(s.retrieved)}` : ''}</li>`).join('') || '<li class="muted">No sources listed in meta.json.</li>'}</ul>
    <h3>Caveats</h3><ul>${(m.caveats || []).map((c) => `<li>${esc(c)}</li>`).join('') || '<li class="muted">None listed.</li>'}</ul>`;
}
