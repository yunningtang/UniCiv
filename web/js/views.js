// Extra views from the top bar: 伟人堂 Great People, 奇观 Wonders, 联盟 Alliances.
// They render into #view (a side sheet on desktop, a bottom sheet on a phone); picking a university flies the map.
import { state, set } from './state.js';
import { $, esc, fmtNum, rgb, uname, cname } from './util.js';
import { t, lang, pick } from './i18n.js';
import { personRow, safeHref } from './panels.js';

const MAX_PEOPLE = 400;
const AWARDS = ['nobel', 'turing', 'fields'];

export function initViews(D) {
  const root = $('#view'), body = $('#view-body'), title = $('#view-title');
  const pf = { award: '', decade: '', country: '', q: '' };
  let allSort = { k: 'works', dir: -1 };

  // ---------- people ----------
  const decades = [...new Set(D.peopleList.map((p) => (p.year != null ? Math.floor(p.year / 10) * 10 : null)).filter((x) => x != null))].sort((a, b) => b - a);
  const pCountries = new Map();
  for (const p of D.peopleList) for (const iso of p.countries) pCountries.set(iso, (pCountries.get(iso) || 0) + 1);
  const peopleFilter = (p) => {
    if (pf.award && !p.awards.some((a) => a.award === pf.award)) return false;
    if (pf.decade && !p.awards.some((a) => a.year != null && Math.floor(a.year / 10) * 10 === +pf.decade && (!pf.award || a.award === pf.award))) return false;
    if (pf.country && !p.countries.includes(pf.country)) return false;
    if (pf.q) { const q = pf.q.toLowerCase(); if (!(p.name.toLowerCase().includes(q) || (p.name_zh || '').includes(pf.q))) return false; }
    return true;
  };
  function peopleHtml() {
    const opt = (v, label, cur) => `<option value="${esc(v)}"${String(cur) === String(v) ? ' selected' : ''}>${esc(label)}</option>`;
    const ctry = [...pCountries].sort((a, b) => b[1] - a[1]);
    return `<p class="muted small">${esc(t('v.people.desc'))}</p>
      ${!D.peopleFull ? `<p class="flag-note small">${esc(t('v.people.fallback'))}</p>` : ''}
      <div class="filters">
        <label>${esc(t('v.people.award'))}<select data-f="award">${opt('', t('v.all'), pf.award)}${AWARDS.map((a) => opt(a, t('aw.' + a), pf.award)).join('')}</select></label>
        <label>${esc(t('v.people.decade'))}<select data-f="decade">${opt('', t('v.all'), pf.decade)}${decades.map((d) => opt(d, lang === 'zh' ? `${d} 年代` : `${d}s`, pf.decade)).join('')}</select></label>
        <label>${esc(t('v.people.country'))}<select data-f="country">${opt('', t('v.all'), pf.country)}${ctry.map(([iso, n]) => opt(iso, `${cname(D.countries[iso], iso)} (${n})`, pf.country)).join('')}</select></label>
        <label class="grow">${esc(t('v.people.q'))}<input type="search" data-f="q" value="${esc(pf.q)}" autocomplete="off"></label>
      </div>
      <div id="people-list">${peopleListHtml()}</div>`;
  }
  function peopleListHtml() {
    const list = D.peopleList.filter(peopleFilter);
    if (!list.length) return `<p class="muted">${esc(t('v.people.none'))}</p>`;
    return `<p class="small muted">${esc(t('v.people.count', { n: list.length }))}${list.length > MAX_PEOPLE ? esc(t('v.people.shown', { n: MAX_PEOPLE })) : ''}</p>
      <ul class="list people big">${list.slice(0, MAX_PEOPLE).map((p) => {
        const row = personRow(D, p, null);
        const unis = p.unis.map((x) => D.byId.get(x.id)).filter(Boolean);
        return row.replace('</li>', `<span class="p-unis">${unis.map((u) => `<a href="#" class="tag" data-city="${esc(u.id)}" title="${esc(cname(D.countries[u.country], u.country))}">${esc(uname(u))}</a>`).join('')}</span></li>`);
      }).join('')}</ul>`;
  }

  // ---------- wonders ----------
  function wondersHtml() {
    const ws = Object.entries(D.wonders);
    if (!ws.length) return `<p class="muted">${esc(t('h.noWonders'))}</p>`;
    return `<p class="muted small">${esc(t('v.wonders.desc'))}</p>` + ws.map(([id, w]) => {
      const ms = (w.members || []).map((m) => D.byId.get(m)).filter(Boolean);
      const on = state.group?.kind === 'wonder' && state.group.id === id;
      return `<div class="card${on ? ' on' : ''}">
        <div class="card-head"><span class="ico gold">★</span><h3>${esc(pick(w, 'name') || id)}</h3>
          <button class="btn btn-small${on ? ' active' : ''}" data-group="wonder" data-id="${esc(id)}">${esc(on ? t('v.alliances.clear') : t('v.wonders.show'))}</button></div>
        <p class="small">${esc(pick(w, 'rule'))}</p>
        <ol class="members">${ms.map((u) => `<li><a href="#" data-city="${esc(u.id)}">${esc(uname(u))}</a> <span class="faint small">${esc(cname(D.countries[u.country], u.country))}</span></li>`).join('')}</ol>
      </div>`;
    }).join('');
  }

  // ---------- alliances ----------
  const allStats = Object.entries(D.alliances).map(([id, a]) => {
    const ms = (a.members || []).map((m) => D.byId.get(m)).filter(Boolean);
    const works = ms.reduce((s, u) => s + (u.works || 0), 0), cites = ms.reduce((s, u) => s + (u.cites || 0), 0);
    const hs = ms.map((u) => u.h_index).filter((v) => v != null).sort((x, y) => x - y);
    // laureates: distinct people across members when the people list is known, else the sum of counts
    const ppl = new Set(ms.flatMap((u) => (u.people || []).map((e) => e.p.id)));
    const lt = D.peopleFull ? ppl.size : ms.reduce((s, u) => s + u.lt, 0);
    return { id, a, ms, n: ms.length, works, cites, cpw: works ? cites / works : null, lt, h: hs.length ? hs[Math.floor((hs.length - 1) / 2)] : null };
  });
  function alliancesHtml() {
    if (!allStats.length) return `<p class="muted">${esc(t('h.noAlliances'))}</p>`;
    const cols = [['name', 'v.alliances.th.name'], ['n', 'v.alliances.th.members'], ['works', 'v.alliances.th.works'], ['cites', 'v.alliances.th.cites'],
      ['cpw', 'v.alliances.th.cpw'], ['lt', 'v.alliances.th.lt'], ['h', 'v.alliances.th.h']];
    const rows = [...allStats].sort((x, y) => {
      const k = allSort.k;
      const vx = k === 'name' ? pick(x.a, 'name') : x[k], vy = k === 'name' ? pick(y.a, 'name') : y[k];
      return (typeof vx === 'string' ? vx.localeCompare(vy) : (vx ?? -1) - (vy ?? -1)) * allSort.dir;
    });
    const max = Math.max(...allStats.map((s) => s.works), 1);
    const sel = state.group?.kind === 'alliance' ? state.group.id : null;
    const selS = allStats.find((s) => s.id === sel);
    return `<p class="muted small">${esc(t('v.alliances.desc'))}</p>
      ${selS ? `<p class="small hl-note">${esc(t('v.alliances.selected', { n: selS.n, name: pick(selS.a, 'name') }))} <button class="btn btn-small" data-clear="1">${esc(t('v.alliances.clear'))}</button></p>` : ''}
      <div class="table-scroll"><table class="mini alliances"><thead><tr>${cols.map(([k, l]) => `<th data-sort="${k}" class="${allSort.k === k ? 'sorted' : ''}">${esc(t(l))}${allSort.k === k ? (allSort.dir > 0 ? ' ▲' : ' ▼') : ''}</th>`).join('')}<th></th></tr></thead>
      <tbody>${rows.map((s) => `<tr data-alliance="${esc(s.id)}" class="${s.id === sel ? 'sel' : ''}">
        <td><span class="civ-dot" style="background:${rgb(D.countries[s.a.country]?.color)}"></span>${esc(pick(s.a, 'name') || s.id)}${s.a.verified === false ? ` <span class="faint small" title="${esc(t('v.alliances.unverified'))}">*</span>` : ''}
          <span class="bar-under"><span style="width:${((s.works / max) * 100).toFixed(1)}%"></span></span></td>
        <td>${s.n}</td><td>${fmtNum(s.works)}</td><td>${fmtNum(s.cites)}</td><td>${s.cpw != null ? s.cpw.toFixed(1) : '—'}</td><td>${s.lt}</td><td>${s.h ?? '—'}</td>
        <td>${safeHref(s.a.source) ? `<a href="${esc(s.a.source)}" target="_blank" rel="noopener" title="${esc(t('v.alliances.src'))}">↗</a>` : ''}</td></tr>`).join('')}</tbody></table></div>
      ${allStats.some((s) => s.a.verified === false) ? `<p class="faint small">* ${esc(t('v.alliances.unverified'))}</p>` : ''}
      ${selS ? `<ol class="members cols">${selS.ms.map((u) => `<li><a href="#" data-city="${esc(u.id)}">${esc(uname(u))}</a> <span class="faint small">#${u.rank}</span></li>`).join('')}</ol>` : ''}`;
  }

  const TITLES = { people: 'v.people.title', wonders: 'v.wonders.title', alliances: 'v.alliances.title' };
  function render() {
    const v = state.view;
    if (!TITLES[v]) { root.hidden = true; document.body.classList.remove('view-open'); return; }
    root.hidden = false; document.body.classList.add('view-open');
    title.textContent = t(TITLES[v]);
    const top = body.scrollTop;
    body.innerHTML = v === 'people' ? peopleHtml() : v === 'wonders' ? wondersHtml() : alliancesHtml();
    body.scrollTop = top;
  }

  const groupOf = (kind, id) => {
    if (kind === 'alliance') { const a = D.alliances[id]; return a && { kind, id, ids: new Set((a.members || []).filter((m) => D.byId.has(m))), label: pick(a, 'name') }; }
    const w = D.wonders[id]; return w && { kind, id, ids: new Set((w.members || []).filter((m) => D.byId.has(m))), label: pick(w, 'name') };
  };
  function toggleGroup(kind, id) {
    if (state.group?.kind === kind && state.group.id === id) set({ group: null });
    else set({ group: groupOf(kind, id), fitGroup: true });
  }

  body.addEventListener('click', (e) => {
    const city = e.target.closest('[data-city]');
    if (city) { e.preventDefault(); set({ sel: { type: 'city', id: city.dataset.city }, fly: true }); return; }
    const g = e.target.closest('[data-group]');
    if (g) { toggleGroup(g.dataset.group, g.dataset.id); return; }
    if (e.target.closest('[data-clear]')) { set({ group: null }); return; }
    const th = e.target.closest('th[data-sort]');
    if (th) { const k = th.dataset.sort; allSort = allSort.k === k ? { k, dir: -allSort.dir } : { k, dir: k === 'name' ? 1 : -1 }; render(); return; }
    if (e.target.closest('a[href^="http"]')) return;
    const tr = e.target.closest('tr[data-alliance]');
    if (tr) toggleGroup('alliance', tr.dataset.alliance);
  });
  body.addEventListener('change', (e) => {
    const f = e.target.dataset.f;
    if (f && f !== 'q') { pf[f] = e.target.value; $('#people-list', body).innerHTML = peopleListHtml(); }
  });
  body.addEventListener('input', (e) => {
    if (e.target.dataset.f === 'q') { pf.q = e.target.value.trim(); $('#people-list', body).innerHTML = peopleListHtml(); }
  });
  $('#view-close').addEventListener('click', () => set({ view: 'map' }));
  return { render, groupOf, isOpen: () => !root.hidden };
}
