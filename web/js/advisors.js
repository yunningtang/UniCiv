// Five rule-based advisors, 3–5 remarks each, in the current language. Every remark is computed from the
// loaded data; nothing is hard-coded about any university or country.
import { ICONS, fmtNum, fmtPct, fmtUsd, ordinal, esc, uname, cname, civName } from './util.js';
import { t, lang, pick } from './i18n.js';

const tr = (en, zh) => (lang === 'zh' ? zh : en);

const ADVISORS = [
  { id: 'science', color: '--y-science', icon: ICONS.science },
  { id: 'economy', color: '--y-gold', icon: ICONS.gold },
  { id: 'culture', color: '--y-culture', icon: ICONS.culture },
  { id: 'faith', color: '--y-faith', icon: ICONS.faith },
  { id: 'diplomacy', color: '--y-food', icon: ICONS.food },
];

const fname = (D, f) => pick(D.fields[f], 'name') || `field ${f}`;
const dname = (D, f) => pick(D.fields[f], 'district') || fname(D, f);
const rk = (r) => (lang === 'zh' ? `第 ${r.r} / ${r.n}` : `${ordinal(r.r)} of ${r.n}`);

/** "1 in N of its papers is X; worldwide 1 in M" for the field with the largest share. */
export function citizensLine(D, u, fields = u.fields) {
  const top = Object.entries(fields || {}).sort((a, b) => b[1] - a[1])[0];
  if (!top || !top[1]) return null;
  const [f, share] = top;
  const g = D.globalShare[f];
  const name = fname(D, f);
  if (lang === 'zh') {
    const part = (x) => (x > 0.4 ? `约十分之 ${Math.min(9, Math.round(x * 10))}` : `每 ${Math.max(2, Math.round(1 / x))} 篇有 1 篇`);
    return `它的论著中${part(share)}属于${name}` + (g ? `；全世界${part(g)}。` : '。');
  }
  const part = (x) => (x > 0.4 ? `about ${Math.min(9, Math.round(x * 10))} in 10` : `1 in ${Math.max(2, Math.round(1 / x))}`);
  return `${part(share)[0].toUpperCase()}${part(share).slice(1)} of its papers ${share > 0.4 ? 'are' : 'is'} ${name}` + (g ? `; worldwide ${part(g)}.` : '.');
}

function cityRemarks(D, u) {
  const out = { science: [], economy: [], culture: [], faith: [], diplomacy: [] };
  const S = out.science;
  // ---- science ----
  const d = u.districts?.[0];
  if (d) S.push(tr(`Your ${dname(D, d.field)} (${fname(D, d.field)}) is ${d.rca.toFixed(1)}× the world average.`,
    `你的${dname(D, d.field)}（${fname(D, d.field)}）是世界平均水平的 ${d.rca.toFixed(1)} 倍。`));
  else S.push(tr('No field stands out above 1.2× the world average.', '没有哪个领域超过世界平均的 1.2 倍。'));
  const cit = citizensLine(D, u);
  if (cit) S.push(cit);
  const h = D.rank(u, 'h_index');
  if (h.r) S.push(tr(`Its h-index of ${u.h_index} ranks ${ordinal(h.r)} of ${h.n}.`, `h 指数 ${u.h_index}，在 ${h.n} 所中排第 ${h.r}。`));
  const c = D.rank(u, 'cpw');
  if (c.r && u.cpw != null) S.push(tr(`Each work is cited ${u.cpw.toFixed(1)} times on average (${ordinal(c.r)} of ${c.n}).`,
    `篇均被引 ${u.cpw.toFixed(1)} 次（${c.n} 所中第 ${c.r}）。`));
  if (u.mean_citedness_2y != null) {
    const m = D.rank(u, 'mean_citedness_2y');
    S.push(tr(`Recent papers: ${u.mean_citedness_2y.toFixed(2)} citations each within two years (${ordinal(m.r)}).`,
      `近期论文两年内平均被引 ${u.mean_citedness_2y.toFixed(2)} 次（第 ${m.r}）。`));
  }
  // ---- economy ----
  const E = out.economy;
  if (u.endowment_usd != null) { const r = D.rank(u, 'endowment_usd'); E.push(tr(`The treasury holds ${fmtUsd(u.endowment_usd)}, ${ordinal(r.r)} of ${r.n} cities with a recorded endowment.`, `国库有 ${fmtUsd(u.endowment_usd)}，在有记录的 ${r.n} 座城市中排第 ${r.r}。`)); }
  else E.push(tr('No endowment in USD is recorded on Wikidata, so its gold yield is 0.', '维基数据没有以美元记录的捐赠基金，所以金币产出为 0。'));
  if (u.growth != null) E.push(tr(`Output ${u.growth >= 1 ? 'grew' : 'shrank'} ${Math.abs((u.growth - 1) * 100).toFixed(0)}% versus the previous three years.`,
    `论著产出比前三年${u.growth >= 1 ? '增长' : '下降'}了 ${Math.abs((u.growth - 1) * 100).toFixed(0)}%。`));
  E.push(tr(`Production: ${fmtNum(D.worksOf(u))} spike-adjusted works, ${ordinal(u.rank)} in the world and ${ordinal(u.rankC)} of ${u.nC} at home.`,
    `生产力：调整后论著 ${fmtNum(D.worksOf(u))} 篇，世界第 ${u.rank}，国内 ${u.nC} 所中第 ${u.rankC}。`));
  if (u.students && u.staff) E.push(tr(`About ${(u.students / u.staff).toFixed(1)} students per staff member.`, `每位教职工约对应 ${(u.students / u.staff).toFixed(1)} 名学生。`));
  else if (u.students) { const r = D.rank(u, 'students'); E.push(tr(`${fmtNum(u.students)} students, ${ordinal(r.r)} of ${r.n} with a recorded count.`, `学生 ${fmtNum(u.students)} 人，在有记录的 ${r.n} 所中第 ${r.r}。`)); }
  // ---- culture ----
  const C = out.culture;
  if (u.founded != null) { const r = D.rank(u, 'founded', true); C.push(tr(`Founded in ${u.founded}, it is the ${ordinal(r.r)} oldest of ${r.n} cities with a known founding year.`, `建于 ${u.founded} 年，在建校年份已知的 ${r.n} 座城市中第 ${r.r} 古老。`)); }
  else C.push(tr('Its founding year is not on record; the timeline shows it from 1950.', '没有建校年份记录；时间线从 1950 年起显示它。'));
  if (u.lt > 0) {
    const r = D.rank(u, 'lt');
    const L = u.laureates;
    C.push(tr(`${[L.nobel && `${L.nobel} Nobel`, L.turing && `${L.turing} Turing`, L.fields && `${L.fields} Fields`].filter(Boolean).join(', ')} laureate${u.lt > 1 ? 's' : ''}: ${ordinal(r.r)} for great people.`,
      `${[L.nobel && `诺贝尔奖 ${L.nobel} 位`, L.turing && `图灵奖 ${L.turing} 位`, L.fields && `菲尔兹奖 ${L.fields} 位`].filter(Boolean).join('、')}：伟人数排第 ${r.r}。`));
    const newest = u.people?.[0]?.p;
    if (newest?.year) C.push(tr(`The most recent: ${newest.name} (${newest.year}).`, `最近一位：${pick(newest, 'name')}（${newest.year} 年）。`));
  } else C.push(tr('No Nobel, Turing or Fields laureate is linked to it on Wikidata.', '维基数据中没有与它关联的诺贝尔、图灵或菲尔兹奖得主。'));
  const ah = Object.keys(D.fields).find((k) => /^Arts/.test(D.fields[k].name));
  if (ah && u.fields?.[ah] != null) C.push(tr(`Arts and Humanities is ${fmtPct(u.fields[ah], 1)} of its output (world ${fmtPct(D.globalShare[ah], 1)}).`,
    `${fname(D, ah)}占其产出的 ${fmtPct(u.fields[ah], 1)}（世界 ${fmtPct(D.globalShare[ah], 1)}）。`));
  if (u.yields?.culture != null) C.push(tr(`Culture yield ${u.yields.culture} of 99.`, `文化产出 ${u.yields.culture} / 99。`));
  // ---- faith ----
  const F = out.faith;
  const rel = D.unis.filter((x) => x.religion);
  const relName = (x) => (lang === 'zh' && x.religion_zh) || x.religion;
  if (u.religion) {
    const same = rel.filter((x) => x.religion === u.religion);
    F.push(tr(`Founded in the ${u.religion} tradition; ${same.length} of the ${D.unis.length} cities share it.`, `源自${relName(u)}传统；${D.unis.length} 座城市中有 ${same.length} 座与它相同。`));
    const home = same.filter((x) => x.country === u.country).length;
    F.push(tr(`${home} of them are in ${cname(D.countries[u.country], u.country)}.`, `其中 ${home} 座在${cname(D.countries[u.country], u.country)}。`));
    const big = same[0];
    if (big && big !== u) F.push(tr(`The largest city of this faith is ${uname(big)}.`, `这一信仰中规模最大的城市是${uname(big)}。`));
    else if (big === u) F.push(tr('It is the largest city of this faith.', '它是这一信仰中规模最大的城市。'));
  } else {
    F.push(tr('A secular or unrecorded foundation.', '世俗或无记录的建校背景。'));
    F.push(tr(`${fmtPct(rel.length / D.unis.length)} of cities have a religious affiliation on Wikidata.`, `${fmtPct(rel.length / D.unis.length)} 的城市在维基数据中有宗教背景。`));
    const homeRel = rel.filter((x) => x.country === u.country).length;
    const homeN = D.countryUnis.get(u.country)?.length || 0;
    F.push(tr(`In ${cname(D.countries[u.country], u.country)}: ${homeRel} of ${homeN} cities.`, `在${cname(D.countries[u.country], u.country)}：${homeN} 座中有 ${homeRel} 座。`));
  }
  // ---- diplomacy: alliances, wonders, similar, tile ----
  const P = out.diplomacy;
  if (u.alliances?.length) P.push(tr(`Member of ${u.alliances.map((a) => pick(D.alliances[a], 'name') || a).join(', ')}.`, `成员：${u.alliances.map((a) => pick(D.alliances[a], 'name') || a).join('、')}。`));
  else P.push(tr('It belongs to none of the listed alliances.', '它不属于任何已收录的联盟。'));
  if (u.wonders?.length) P.push(tr(`It holds ${u.wonders.length} wonder${u.wonders.length > 1 ? 's' : ''}: ${u.wonders.map((x) => pick(D.wonders[x], 'name') || x).join(', ')}.`, `拥有 ${u.wonders.length} 座奇观：${u.wonders.map((x) => pick(D.wonders[x], 'name') || x).join('、')}。`));
  const sim = D.similarOf(u);
  const foreign = sim.find((x) => x.country !== u.country);
  if (foreign) P.push(tr(`Its closest foreign counterpart by field mix: ${uname(foreign)} (${cname(D.countries[foreign.country], foreign.country)}).`, `领域构成最接近的外国同行：${uname(foreign)}（${cname(D.countries[foreign.country], foreign.country)}）。`));
  const tile = D.cellUnis.get(u.h3) || [];
  if (tile.length > 1) P.push(tr(`${tile.length - 1} other universit${tile.length > 2 ? 'ies share' : 'y shares'} its tile.`, `另有 ${tile.length - 1} 所大学与它同处一格。`));
  for (const k in out) out[k] = out[k].filter(Boolean).slice(0, 5);
  return out;
}

function civRemarks(D, iso) {
  const c = D.countries[iso] || {};
  const A = c._agg || {};
  const us = D.countryUnis.get(iso) || [];
  const out = { science: [], economy: [], culture: [], faith: [], diplomacy: [] };
  const nm = cname(c, iso);
  const totalWorks = D.unis.reduce((a, u) => a + (u.works || 0), 0);
  const works = us.reduce((a, u) => a + (u.works || 0), 0);
  // ---- science ----
  const S = out.science;
  S.push(tr(`${nm} produces ${fmtPct(works / (totalWorks || 1), 1)} of all works among the ${D.unis.length} cities.`, `${nm}贡献了 ${D.unis.length} 座城市全部论著的 ${fmtPct(works / (totalWorks || 1), 1)}。`));
  const best = Object.entries(A.fields || {}).map(([f, v]) => [f, v / (D.globalShare[f] || Infinity)]).filter((x) => Number.isFinite(x[1])).sort((a, b) => b[1] - a[1]);
  if (best[0]) S.push(tr(`Its strongest field is ${fname(D, best[0][0])} at ${best[0][1].toFixed(1)}× the world share.`, `最强的领域是${fname(D, best[0][0])}，为世界占比的 ${best[0][1].toFixed(1)} 倍。`));
  const weak = best[best.length - 1];
  if (weak && best.length > 3) S.push(tr(`Its weakest: ${fname(D, weak[0])} at ${weak[1].toFixed(2)}×.`, `最弱的是${fname(D, weak[0])}，${weak[1].toFixed(2)} 倍。`));
  if (A.cpw != null) S.push(tr(`Citations per work: ${A.cpw.toFixed(1)}.`, `篇均被引 ${A.cpw.toFixed(1)} 次。`));
  if (A.ranks?.cites?.r) S.push(tr(`Citations rank ${rk(A.ranks.cites)} among civilizations.`, `被引总数在各文明中${rk(A.ranks.cites)}。`));
  // ---- economy ----
  const E = out.economy;
  const withRd = Object.entries(D.countries).filter(([, x]) => x.rd_pct_gdp != null).sort((a, b) => b[1].rd_pct_gdp - a[1].rd_pct_gdp);
  const rdRank = withRd.findIndex(([k]) => k === iso) + 1;
  if (c.rd_pct_gdp != null) E.push(tr(`It spends ${c.rd_pct_gdp.toFixed(2)}% of GDP on R&D (${c.wb_year?.rd_pct_gdp ?? 'latest'}), ${ordinal(rdRank)} of ${withRd.length} civilizations with data.`,
    `研发支出占 GDP 的 ${c.rd_pct_gdp.toFixed(2)}%（${c.wb_year?.rd_pct_gdp ?? '最新'}），在有数据的 ${withRd.length} 个文明中第 ${rdRank}。`));
  else E.push(tr('The World Bank has no recent R&D spending figure for it.', '世界银行没有它近期的研发支出数据。'));
  if (c.gdp_pc_usd != null) E.push(tr(`GDP per capita: ${fmtUsd(c.gdp_pc_usd)} (world median ${fmtUsd(D.wbMedian.gdp_pc_usd)}).`, `人均 GDP：${fmtUsd(c.gdp_pc_usd)}（各国中位数 ${fmtUsd(D.wbMedian.gdp_pc_usd)}）。`));
  if (c.population && works) E.push(tr(`${fmtNum((works / c.population) * 1e6)} works per million people.`, `每百万人口 ${fmtNum((works / c.population) * 1e6)} 篇论著。`));
  const endow = us.filter((u) => u.endowment_usd != null);
  if (endow.length) E.push(tr(`${endow.length} cities record an endowment, together ${fmtUsd(endow.reduce((a, u) => a + u.endowment_usd, 0))}.`, `${endow.length} 座城市记录了捐赠基金，合计 ${fmtUsd(endow.reduce((a, u) => a + u.endowment_usd, 0))}。`));
  // ---- culture ----
  const C = out.culture;
  const old = A.oldest;
  C.push(old ? tr(`Its oldest city is ${uname(old)} (${old.founded}).`, `最古老的城市是${uname(old)}（${old.founded} 年）。`) : tr('No founding years are on record.', '没有建校年份记录。'));
  const lt = A.laureates ?? us.reduce((a, u) => a + u.lt, 0);
  C.push(tr(`${lt} laureate${lt === 1 ? '' : 's'} across ${us.length} cities${A.ranks?.laureates?.r ? `, ${ordinal(A.ranks.laureates.r)} among civilizations` : ''}.`,
    `${us.length} 座城市共 ${lt} 位获奖者${A.ranks?.laureates?.r ? `，在各文明中第 ${A.ranks.laureates.r}` : ''}。`));
  const peak = [...(A.decades || [])].sort((a, b) => b[1] - a[1])[0];
  if (peak) C.push(tr(`The busiest founding decade was the ${peak[0]}s (${peak[1]} cities).`, `建校最多的年代是 ${peak[0]} 年代（${peak[1]} 所）。`));
  const top = us.find((u) => u.lt > 0 && u.lt === Math.max(...us.map((x) => x.lt)));
  if (top) C.push(tr(`Most great people: ${uname(top)} (${top.lt}).`, `伟人最多：${uname(top)}（${top.lt} 位）。`));
  // ---- faith ----
  const F = out.faith;
  const rel = us.filter((u) => u.religion);
  const counts = new Map();
  for (const u of rel) counts.set(u.religion, (counts.get(u.religion) || 0) + 1);
  const tops = [...counts].sort((a, b) => b[1] - a[1]);
  const relZh = (r) => (lang === 'zh' && us.find((u) => u.religion === r)?.religion_zh) || r;
  if (rel.length) {
    F.push(tr(`${rel.length} of ${us.length} cities have a religious foundation.`, `${us.length} 座城市中有 ${rel.length} 座有宗教背景。`));
    F.push(tr(`Most often ${tops[0][0]} (${tops[0][1]}).`, `最常见的是${relZh(tops[0][0])}（${tops[0][1]} 座）。`));
    if (tops[1]) F.push(tr(`Then ${tops[1][0]} (${tops[1][1]}).`, `其次是${relZh(tops[1][0])}（${tops[1][1]} 座）。`));
  } else {
    F.push(tr(`None of its ${us.length} cities has a religious affiliation recorded on Wikidata.`, `它的 ${us.length} 座城市在维基数据中都没有宗教背景记录。`));
  }
  const all = D.unis.filter((u) => u.religion).length;
  F.push(tr(`Worldwide, ${fmtPct(all / D.unis.length)} of cities do.`, `全世界 ${fmtPct(all / D.unis.length)} 的城市有宗教背景。`));
  // ---- diplomacy ----
  const P = out.diplomacy;
  const allied = Object.entries(D.alliances).map(([id, a]) => [a, (a.members || []).filter((m) => D.byId.get(m)?.country === iso).length]).filter((x) => x[1] > 0);
  if (allied.length) P.push(tr(`Alliances present: ${allied.map(([a, n]) => `${pick(a, 'name')} (${n})`).join(', ')}.`, `本国的联盟：${allied.map(([a, n]) => `${pick(a, 'name')}（${n}）`).join('、')}。`));
  else P.push(tr('None of the listed alliances has members here.', '已收录的联盟在这里都没有成员。'));
  const wonders = Object.values(D.wonders).filter((w) => (w.members || []).some((m) => D.byId.get(m)?.country === iso));
  if (wonders.length) P.push(tr(`It holds ${wonders.length} wonder type${wonders.length > 1 ? 's' : ''}: ${wonders.map((w) => pick(w, 'name')).join(', ')}.`, `拥有 ${wonders.length} 类奇观：${wonders.map((w) => pick(w, 'name')).join('、')}。`));
  if (A.ranks?.uni_count?.r) P.push(tr(`${us.length} universities among the 3000: ${ordinal(A.ranks.uni_count.r)} of ${A.ranks.uni_count.n} civilizations.`, `3000 所中有 ${us.length} 所，在 ${A.ranks.uni_count.n} 个文明中第 ${A.ranks.uni_count.r}。`));
  const cap = D.byId.get(c.capital_uni);
  if (cap) P.push(tr(`Its capital ${uname(cap)} ranks ${ordinal(cap.rank)} in the world.`, `首都${uname(cap)}世界排名第 ${cap.rank}。`));
  for (const k in out) out[k] = out[k].filter(Boolean).slice(0, 5);
  return out;
}

export function remarksFor(D, sel) {
  if (!sel) return null;
  return sel.type === 'city' ? cityRemarks(D, D.byId.get(sel.id)) : civRemarks(D, sel.id);
}

export function renderAdvisors(D, sel, compact = false) {
  if (!sel) return `<p class="muted">${esc(t('adv.prompt'))}</p>`;
  const r = remarksFor(D, sel);
  const who = sel.type === 'city' ? uname(D.byId.get(sel.id)) : civName(D.countries[sel.id], sel.id);
  return (compact ? '' : `<p class="muted small">${esc(t('adv.on', { name: who || '' }))}</p>`) + ADVISORS.map((a) => (r[a.id]?.length ? `
    <div class="advisor${compact ? ' compact' : ''}" style="--c: var(${a.color})">
      <div class="face">${a.icon}</div>
      <div><h4>${esc(t('adv.' + a.id))}</h4><ul>${r[a.id].map((x) => `<li>${esc(x)}</li>`).join('')}</ul></div>
    </div>` : '')).join('');
}

export function advisorRules() {
  return lang === 'zh' ? [
    '科技顾问：首要区域（RCA 最高且 ≥ 1.2）、“市民”一句、h 指数排名、篇均被引排名、两年平均被引；对文明：论著占比、最强 / 最弱领域（按论著加权的占比 ÷ 世界占比）、篇均被引、被引排名。',
    '经济顾问：捐赠基金排名、近 3 年增长、调整后论著的世界 / 国内排名、师生比或学生数；对文明：世界银行研发占 GDP 排名、人均 GDP 对比各国中位数、每百万人口论著数、捐赠基金合计。',
    '文化顾问：建校年份排名（越老越前）、获奖者数与排名、最近一位获奖者、艺术人文占比、文化产出；对文明：最古老城市、获奖者数、建校最多的年代、伟人最多的城市。',
    '信仰顾问：维基数据记录的宗教背景、同一信仰的城市数（全球 / 本国）及其中最大者；对文明：有宗教背景的城市数和最常见的信仰。',
    '外交顾问：所属联盟、奇观、领域构成最接近的外国大学、同格大学；对文明：本国联盟成员、奇观、大学数排名、首都排名。',
  ] : [
    'Science: the top district (highest RCA ≥ 1.2), the citizens line, h-index rank, citations-per-work rank, 2-yr mean citedness; for a civilization, its share of all works, strongest / weakest field (works-weighted share ÷ global share), citations per work and citation rank.',
    'Economic: endowment rank, 3-year growth, world / country rank by spike-adjusted works, students per staff or student count; for a civilization, World Bank R&D % GDP rank, GDP per capita vs the world median, works per million people, total recorded endowment.',
    'Culture: founding-year rank (oldest first), laureates and their rank, the most recent laureate, the Arts & Humanities share, culture yield; for a civilization, its oldest city, laureates, busiest founding decade and the city with most great people.',
    'Faith: the Wikidata religious affiliation, how many cities share it (world / country) and the largest of them; for a civilization, how many cities have a religious foundation and the most common faiths.',
    'Foreign: alliances, wonders, the closest foreign university by field mix, tile neighbours; for a civilization, alliances present, wonders, university-count rank and the capital’s rank.',
  ];
}
