// Right-hand city / civilization panel and the search box. Every data string goes through esc().
import { esc, fmtNum, fmtPct, fmtUsd, fmtInt, yieldChips, rgb, YIELD_KEYS, $, uname, unameAlt, cname, civName } from './util.js';
import { citizensLine, renderAdvisors } from './advisors.js';
import { isVisible } from './data.js';
import { t, lang, pick } from './i18n.js';
import { trend, fieldBars, decadeHist, vsBar } from './charts.js';

const TILE_SHOWN = 5;
const PEOPLE_SHOWN = 12;
/** Only http(s) links from data go into an href / src. */
export const safeHref = (h) => (typeof h === 'string' && /^https?:\/\//i.test(h) ? h : null);
const link = (h, text, title = '') => {
  const ok = safeHref(h);
  return ok ? `<a class="tag" href="${esc(ok)}" target="_blank" rel="noopener"${title ? ` title="${esc(title)}"` : ''}>${text}</a>` : `<span class="tag">${text}</span>`;
};
const cityLink = (x) => `<a href="#" data-city="${esc(x.id)}">${esc(uname(x))}</a>`;

export function civYearLine(D, iso, year) {
  const c = D.countries[iso] || {};
  const us = D.countryUnis.get(iso) || [];
  return t('civ.yearLine', { civ: civName(c, iso), vis: us.filter((u) => isVisible(u, year)).length, n: us.length, year });
}

const awardShort = (a) => t('aw.short.' + a) === 'aw.short.' + a ? a : t('aw.short.' + a);
const relText = (r) => (r ? (t('rel.' + r) === 'rel.' + r ? r : t('rel.' + r)) : '');

/** One laureate row. uniCtx: show the university (for civ lists) */
export function personRow(D, p, rel, { showUni = false } = {}) {
  const awards = p.awards.map((a) => `${pick(a, 'prize') || awardShort(a.award)}${a.year ? ' ' + a.year : ''}`).join(' · ');
  const alt = lang === 'zh' && p.name_zh && p.name !== p.name_zh ? p.name : null;
  const uni = showUni && p.unis[0] ? D.byId.get(p.unis[0].id) : null;
  return `<li${uni ? ` class="link" data-city="${esc(uni.id)}"` : ''}><span class="ico">✦</span><span>${esc(pick(p, 'name'))}${alt ? ` <span class="faint small">${esc(alt)}</span>` : ''}
    <span class="muted small">${esc(awards)}${rel ? ' · ' + esc(relText(rel)) : ''}${uni ? ' · ' + esc(uname(uni)) : ''}</span></span></li>`;
}

function peopleList(D, entries, opts) {
  if (!entries.length) return '';
  const rows = entries.map((e) => personRow(D, e.p || e, e.rel, opts));
  return `<ul class="list people">${rows.slice(0, PEOPLE_SHOWN).join('')}</ul>${rows.length > PEOPLE_SHOWN
    ? `<details class="more-list"><summary>${esc(t('p.showAll', { n: rows.length }))}</summary><ul class="list people">${rows.slice(PEOPLE_SHOWN).join('')}</ul></details>` : ''}`;
}

function rankBox(label, r, n, title = '') {
  return `<div class="rank-box"${title ? ` title="${esc(title)}"` : ''}><span class="rb-label">${esc(label)}</span><span class="rb-val">${r != null ? '#' + r : '—'}</span><span class="rb-of faint">${n ? esc(t('p.rankOf', { n })) : ''}</span></div>`;
}

export function cityPanel(D, u, year) {
  const c = D.countries[u.country] || {};
  const tile = D.cellUnis.get(u.h3) || [];
  const isCapital = c.capital_uni === u.id;
  const links = [
    [`https://openalex.org/${u.id}`, 'OpenAlex'],
    u.wikidata && [`https://www.wikidata.org/wiki/${u.wikidata}`, 'Wikidata'],
    u.ror && [`https://ror.org/${u.ror}`, 'ROR'],
    safeHref(u.homepage) && [u.homepage, t('p.homepage')],
  ].filter(Boolean);
  const others = tile.filter((x) => x !== u);
  const cit = citizensLine(D, u);
  const L = u.laureates || {};
  const img = safeHref(u.image);
  const alt = unameAlt(u);
  const desc = lang === 'zh' ? u.desc_zh || u.desc_en : u.desc_en;
  const rc = u.rank_cites ?? D.rank(u, 'cites').r;
  const rh = u.rank_h ?? D.rank(u, 'h_index').r;
  const sim = D.similarOf(u);
  const knownPeople = u.people || [];
  const capped = !D.peopleFull && u.lt > knownPeople.length;
  const oaSeries = Array.isArray(u.oa_by_year) ? u.oa_by_year : null;
  const citeSeries = Array.isArray(u.cites_by_year) ? u.cites_by_year : null;
  return `
    <div class="p-head">
      ${img ? `<img class="p-logo" src="${esc(img)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : ''}
      <div class="p-head-text">
        <h2 class="p-title">${esc(uname(u))}${u.acronym ? ` <span class="muted small">(${esc(u.acronym)})</span>` : ''}</h2>
        ${alt ? `<div class="p-alt">${esc(alt)}</div>` : ''}
        <div class="p-sub"><span class="civ-dot" style="background:${rgb(c.color)}"></span>
          <a href="#" data-civ="${esc(u.country)}">${esc(civName(c, u.country))}</a>${u.city ? ` · ${esc(pick(u, 'city') || u.city)}` : ''}
          ${isCapital ? `<span class="tag wonder" title="${esc(t('p.capitalTitle'))}">${esc(t('p.capital'))}</span>` : ''}</div>
      </div>
    </div>
    ${desc ? `<p class="p-desc">${esc(desc)}</p>` : ''}
    ${u.motto ? `<p class="p-motto" title="${esc(t('p.motto'))}"><span class="faint small">${esc(t('p.motto'))}</span> “${esc(u.motto)}”</p>` : ''}
    <div class="rank-grid">
      ${rankBox(t('p.rankWorld'), u.rank, D.unis.length)}
      ${rankBox(t('p.rankCountry'), u.rankC, u.nC)}
      ${rankBox(t('p.rankCites'), rc, D.unis.length)}
      ${rankBox(t('p.rankH'), rh, D.unis.length)}
    </div>
    <dl class="kv">
      <dt>${esc(t('p.founded'))}</dt><dd>${u.founded ?? esc(t('unknown'))}${u.founded == null ? `<span class="flag" title="${esc(t('p.flag1950Title'))}">${esc(t('p.flag1950'))}</span>` : ''} · ${esc(t('p.tier', { t: u.tier }))}</dd>
      ${!isVisible(u, year) ? `<dt>${esc(t('p.timeline'))}</dt><dd class="muted">${esc(t('p.notYet', { year }))}</dd>` : ''}
      <dt>${esc(t('p.works'))}</dt><dd>${fmtNum(u.works)}</dd><dt>${esc(t('p.cites'))}</dt><dd>${fmtNum(u.cites)}</dd>
      <dt>${esc(t('p.citesPerWork'))}</dt><dd>${u.cpw != null ? u.cpw.toFixed(1) : '—'}</dd>
      <dt>${esc(t('p.hi10'))}</dt><dd>${fmtNum(u.h_index)} / ${fmtNum(u.i10)}</dd>
      <dt>${esc(t('p.mc2y'))}</dt><dd>${u.mean_citedness_2y?.toFixed?.(2) ?? '—'}</dd>
      <dt>${esc(t('p.oa'))}</dt><dd>${fmtPct(u.oa_share)}</dd><dt>${esc(t('p.growth'))}</dt><dd>${u.growth != null ? u.growth.toFixed(2) + '×' : '—'}</dd>
      <dt>${esc(t('p.studentsStaff'))}</dt><dd>${fmtNum(u.students)} / ${fmtNum(u.staff)}</dd><dt>${esc(t('p.endowment'))}</dt><dd>${fmtUsd(u.endowment_usd)}</dd>
      <dt>${esc(t('p.faith'))}</dt><dd>${esc(pick(u, 'religion') || t('p.secular'))}</dd>
    </dl>
    ${others.length ? `<p class="small muted">${t('p.tileShare', { list: others.slice(0, TILE_SHOWN).map(cityLink).join(lang === 'zh' ? '、' : ', ') })}${others.length > TILE_SHOWN
      ? ` <a href="#" class="expand" data-expand="1">${esc(t('p.tileMore', { n: others.length - TILE_SHOWN }))}</a><span hidden>${lang === 'zh' ? '、' : ', '}${others.slice(TILE_SHOWN).map(cityLink).join(lang === 'zh' ? '、' : ', ')}</span>` : ''}${tile[0] === u ? esc(t('p.tileCapital')) : ''}${lang === 'zh' ? '。' : '.'}</p>` : ''}
    <div class="section"><h3>${esc(t('p.yields'))}</h3>${yieldChips(u.yields)}<p class="faint small">${esc(t('p.yieldsNote'))}</p></div>
    <div class="section"><h3>${esc(t('p.districts'))}</h3>
      ${u.districts?.length ? `<ul class="list">${u.districts.map((d) => { const f = D.fields[d.field] || {}; return `<li><span class="ico" style="color:${rgb(f.color)}">${esc(f.icon || '◆')}</span><span>${esc(pick(f, 'district') || d.field)} <span class="muted small">${esc(pick(f, 'name'))}</span></span><span class="num">${esc(t('p.rca', { x: d.rca.toFixed(1) }))}</span></li>`; }).join('')}</ul>` : `<p class="muted small">${esc(t('p.noDistrict'))}</p>`}
      ${cit ? `<p class="citizens">${esc(cit)}</p>` : ''}
    </div>
    <div class="section"><h3>${esc(t('p.fields'))}</h3>${fieldBars(D, u.fields)}</div>
    <div class="section"><h3>${esc(t('p.trends'))}</h3>
      <div class="trend"><span class="trend-label">${esc(t('p.worksYear'))}</span>${trend(u.works_by_year, { spikes: u.spike_years, label: t('p.worksYear') })}</div>
      ${u.spike_years?.length ? `<p class="muted small">${esc(t('p.spike', { years: u.spike_years.join(', ') }))}</p>` : ''}
      ${oaSeries ? `<div class="trend"><span class="trend-label">${esc(t('p.oaYear'))}</span>${trend(oaSeries, { fmt: (v) => fmtPct(v), max: 1, cls: 'oa', area: false, label: t('p.oaYear') })}</div>` : ''}
      ${citeSeries ? `<div class="trend"><span class="trend-label">${esc(t('p.citesYear'))}</span>${trend(citeSeries, { cls: 'cites', label: t('p.citesYear') })}</div>` : ''}
    </div>
    <div class="section"><h3>${esc(t('p.greatPeople'))}</h3>
      <p class="small">${esc(t('p.lcount', { nobel: L.nobel || 0, turing: L.turing || 0, fields: L.fields || 0 }))}</p>
      ${knownPeople.length ? peopleList(D, knownPeople) : (u.lt ? '' : `<p class="muted small">${esc(t('p.noPeople'))}</p>`)}
      ${capped ? `<p class="faint small">${esc(t('p.gpCapped', { n: knownPeople.length }))}</p>` : ''}
    </div>
    ${sim.length ? `<div class="section"><h3>${esc(t('p.similar'))}</h3><ul class="list">${sim.map((x) => `<li class="link" data-city="${esc(x.id)}"><span class="civ-dot" style="background:${rgb(D.countries[x.country]?.color)}"></span><span>${esc(uname(x))} <span class="muted small">${esc(cname(D.countries[x.country], x.country))}</span></span><span class="num">#${x.rank}</span></li>`).join('')}</ul><p class="faint small">${esc(t('p.similarNote'))}</p></div>` : ''}
    ${u.alliances?.length ? `<div class="section"><h3>${esc(t('p.alliances'))}</h3><div class="tags">${u.alliances.map((a) => { const al = D.alliances[a]; return `<a href="#" class="tag" data-alliance="${esc(a)}">${esc(pick(al, 'name') || a)}</a>${safeHref(al?.source) ? `<a class="tag src" href="${esc(al.source)}" target="_blank" rel="noopener" title="${esc(t('p.allianceSrc'))}">↗</a>` : ''}`; }).join('')}</div></div>` : ''}
    ${u.wonders?.length ? `<div class="section"><h3>${esc(t('p.wonders'))}</h3><ul class="list wonders">${u.wonders.map((w) => { const wd = D.wonders[w]; return `<li><span class="ico gold">★</span><span><b>${esc(pick(wd, 'name') || w)}</b><br><span class="muted small">${esc(pick(wd, 'rule'))}</span></span></li>`; }).join('')}</ul></div>` : ''}
    <div class="section"><h3>${esc(t('p.advisors'))}</h3>${renderAdvisors(D, { type: 'city', id: u.id }, true)}</div>
    <div class="section"><h3>${esc(t('p.links'))}</h3><div class="links">${links.map(([h, tx]) => (safeHref(h) ? `<a href="${esc(h)}" target="_blank" rel="noopener">${esc(tx)}</a>` : '')).join('')}</div></div>`;
}

export function civPanel(D, iso, year) {
  const c = D.countries[iso] || { name: iso };
  const A = c._agg || {};
  const us = D.countryUnis.get(iso) || [];
  const cap = D.byId.get(c.capital_uni);
  const sum = (k) => us.reduce((a, u) => a + (u.yields?.[k] || 0), 0);
  const wy = c.wb_year || {};
  const yr = (k) => (wy[k] ? ` <span class="faint small">(${esc(wy[k])})</span>` : '');
  const allied = Object.entries(D.alliances).map(([id, a]) => [id, a, (a.members || []).filter((m) => D.byId.get(m)?.country === iso).length]).filter((x) => x[2] > 0);
  const R = A.ranks || {};
  const alt = lang === 'zh' ? (c.name_zh && c.name !== c.name_zh ? c.name : null) : c.name_zh || null;
  const people = A.people || [];
  const M = D.wbMedian || {};
  const top = A.top || [];
  return `
    <h2 class="p-title"><span class="civ-dot big" style="background:${rgb(c.color)}"></span> ${esc(cname(c, iso))}</h2>
    ${alt ? `<div class="p-alt">${esc(alt)}</div>` : ''}
    <div class="p-sub" id="civ-year-line">${esc(civYearLine(D, iso, year))}</div>
    <dl class="kv">
      ${cap ? `<dt>${esc(t('c.capital'))}</dt><dd>${cityLink(cap)}</dd>` : ''}
      ${A.oldest ? `<dt>${esc(t('c.oldest'))}</dt><dd>${cityLink(A.oldest)} <span class="faint small">${A.oldest.founded}</span></dd>` : ''}
    </dl>
    <div class="section"><h3>${esc(t('c.ranks'))}</h3><div class="rank-grid">
      ${rankBox(t('c.rankWorks'), R.works?.r, R.works?.n)}
      ${rankBox(t('c.rankCites'), R.cites?.r, R.cites?.n)}
      ${rankBox(t('c.rankLaureates'), R.laureates?.r, R.laureates?.n)}
      ${rankBox(t('c.rankUnis'), R.uni_count?.r, R.uni_count?.n)}
    </div></div>
    <dl class="kv">
      <dt>${esc(t('c.cities'))}</dt><dd>${A.uni_count ?? us.length}</dd>
      <dt>${esc(t('p.works'))}</dt><dd>${fmtNum(A.works)}</dd>
      <dt>${esc(t('p.cites'))}</dt><dd>${fmtNum(A.cites)}</dd>
      <dt>${esc(t('p.citesPerWork'))}</dt><dd>${A.cpw != null ? A.cpw.toFixed(1) : '—'}</dd>
      <dt>${esc(t('c.laureates'))}</dt><dd>${fmtNum(A.laureates)}</dd>
      <dt>${esc(t('c.oaShare'))}</dt><dd>${fmtPct(A.oa)}</dd>
    </dl>
    <div class="section"><h3>${esc(t('c.totalYields'))}</h3>${yieldChips(Object.fromEntries(YIELD_KEYS.map((k) => [k, sum(k)])))}</div>
    <div class="section"><h3>${esc(t('c.wb'))}</h3><dl class="kv kv-wide">
      <dt>${esc(t('c.tertiary'))}${yr('tertiary_enrollment')}</dt><dd>${vsBar(c.tertiary_enrollment, M.tertiary_enrollment, (v) => v.toFixed(1) + '%')}</dd>
      <dt>${esc(t('c.rd'))}${yr('rd_pct_gdp')}</dt><dd>${vsBar(c.rd_pct_gdp, M.rd_pct_gdp, (v) => v.toFixed(2) + '%')}</dd>
      <dt>${esc(t('c.gdp'))}${yr('gdp_pc_usd')}</dt><dd>${vsBar(c.gdp_pc_usd, M.gdp_pc_usd, fmtUsd)}</dd>
      <dt>${esc(t('c.pop'))}${yr('population')}</dt><dd>${vsBar(c.population, M.population, (v) => fmtNum(v))}</dd>
    </dl></div>
    <div class="section"><h3>${esc(t('c.top'))}</h3>
      <table class="mini"><thead><tr><th>${esc(t('c.th.name'))}</th><th>${esc(t('c.th.rank'))}</th><th>${esc(t('c.th.works'))}</th><th>${esc(t('c.th.cites'))}</th><th>${esc(t('c.th.lt'))}</th></tr></thead>
      <tbody>${top.map((u) => `<tr data-city="${esc(u.id)}"><td title="${esc(uname(u))}">${esc(uname(u))}</td><td>#${u.rank}</td><td>${fmtNum(u.works)}</td><td>${fmtNum(u.cites)}</td><td>${u.lt || ''}</td></tr>`).join('')}</tbody></table>
      ${us.length > top.length ? `<p class="small muted">${esc(t('c.topMore', { n: us.length - top.length }))}</p>` : ''}</div>
    <div class="section"><h3>${esc(t('c.fields'))}</h3>${fieldBars(D, A.fields, { legendKey: 'p.fieldsLegendCiv' })}</div>
    ${A.decades?.length ? `<div class="section"><h3>${esc(t('c.decades'))}</h3>${decadeHist(A.decades)}</div>` : ''}
    ${people.length ? `<div class="section"><h3>${esc(t('c.people'))} <span class="faint small">${people.length}</span></h3>${peopleList(D, people.map((p) => ({ p })), { showUni: true })}
      ${!D.peopleFull ? `<p class="faint small">${esc(t('v.people.fallback'))}</p>` : ''}</div>` : ''}
    ${allied.length ? `<div class="section"><h3>${esc(t('c.alliances'))}</h3><div class="tags">${allied.map(([id, a, n]) => `<a href="#" class="tag" data-alliance="${esc(id)}">${esc(pick(a, 'name'))} · ${n}</a>`).join('')}</div></div>` : ''}
    <div class="section"><h3>${esc(t('p.advisors'))}</h3>${renderAdvisors(D, { type: 'civ', id: iso }, true)}</div>`;
}

// ---------------- search ----------------
const CJK = /[㐀-鿿豈-﫿]/;
export function initSearch(D, onPick) {
  const input = $('#search'), list = $('#search-results');
  const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const words = (s) => s.split(/[^a-z0-9㐀-鿿]+/).filter(Boolean);
  const civs = Object.entries(D.countries).map(([iso, c]) => {
    const key = norm([c.name, c.civ, iso, c.name_zh, c.civ_zh, c.civ_zh && c.civ_zh + '文明', c.wb_name].filter(Boolean).join(' '));
    return { type: 'civ', id: iso, key, words: words(key), exact: [c.name, c.civ, iso, c.name_zh, c.civ_zh].filter(Boolean).map(norm), rank: 0 };
  });
  const cities = D.unis.map((u) => {
    const key = norm([u.name, u.acronym, u.city, u.name_zh, u.city_zh].filter(Boolean).join(' '));
    return { type: 'city', id: u.id, key, words: words(key), exact: [u.name, u.acronym, u.name_zh].filter(Boolean).map(norm), rank: u.rank };
  });
  const labelOf = (it) => {
    if (it.type === 'civ') { const c = D.countries[it.id]; return [cname(c, it.id), civName(c, it.id)]; }
    const u = D.byId.get(it.id);
    const alt = unameAlt(u);
    return [uname(u), [alt, u.city, cname(D.countries[u.country], u.country)].filter(Boolean).join(' · ')];
  };
  let items = [], active = 0;
  const draw = () => {
    list.innerHTML = items.map((it, i) => { const [label, sub] = labelOf(it); return `<li role="option" data-i="${i}" class="${i === active ? 'active' : ''}"><span class="sr-main">${esc(label)} <span class="muted small">${esc(sub || '')}</span></span><span class="kind">${esc(t(it.type === 'civ' ? 'search.civ' : 'search.city'))}</span></li>`; }).join('');
    list.hidden = !items.length;
  };
  const search = () => {
    const q = norm(input.value.trim());
    if (q.length < (CJK.test(q) ? 1 : 2)) { items = []; draw(); return; }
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
  const pickIt = (it) => { if (!it) return; onPick(it); input.value = ''; items = []; draw(); input.blur(); };
  input.addEventListener('input', search);
  input.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') { active = Math.min(items.length - 1, active + 1); draw(); e.preventDefault(); }
    else if (e.key === 'ArrowUp') { active = Math.max(0, active - 1); draw(); e.preventDefault(); }
    else if (e.key === 'Enter' && !e.isComposing) pickIt(items[active]);
    else if (e.key === 'Escape') { items = []; draw(); }
  });
  list.addEventListener('mousedown', (e) => { const li = e.target.closest('li'); if (li) { e.preventDefault(); pickIt(items[+li.dataset.i]); } });
  input.addEventListener('blur', () => setTimeout(() => { list.hidden = true; }, 150));
  input.addEventListener('focus', () => { if (items.length) list.hidden = false; });
  return { redraw: () => { if (items.length) draw(); } };
}
