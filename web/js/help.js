// The "?" guide, in the current language: Civ concepts -> data, glossary, every rule, sources with links and
// licenses, caveats. Texts from meta.json (rules_zh, caveats_zh, glossary, used_for_zh) win over built-in ones.
import { esc, YIELD_KEYS, yieldName, yieldRule } from './util.js';
import { advisorRules } from './advisors.js';
import { t, lang, pick } from './i18n.js';
import { safeHref } from './panels.js';

// fallback glossary when meta.glossary is absent
const GLOSSARY = [
  ['Works', '论著', 'Publications (articles, books, datasets…) OpenAlex attributes to the institution.', 'OpenAlex 归属于该机构的出版物（论文、书籍、数据集等）。'],
  ['Citations', '被引次数', 'How often those works are cited by other works indexed in OpenAlex (cited_by_count).', '这些论著被 OpenAlex 收录的其他论著引用的总次数（cited_by_count）。'],
  ['h-index', 'h 指数', 'The largest h such that h works have at least h citations each.', '最大的 h，使得有 h 篇论著各被引至少 h 次。'],
  ['i10-index', 'i10 指数', 'Number of works with at least 10 citations.', '被引至少 10 次的论著数量。'],
  ['2-yr mean citedness', '两年平均被引', 'Mean citations received in one year by works published in the two years before (OpenAlex summary_stats).', '前两年发表的论著在一年内获得的平均被引次数（OpenAlex summary_stats）。'],
  ['Citations per work', '篇均被引', 'Citations ÷ works, a size-independent impact measure.', '被引次数 ÷ 论著数，与规模无关的影响力指标。'],
  ['OA share', '开放获取占比', 'Share of works that are open access over the last five complete years, spike years left out.', '最近五个完整年份中开放获取论著的占比，尖峰年份不计。'],
  ['Growth', '增长', 'Mean yearly works of the last three complete years ÷ the three before.', '最近三个完整年份的年均论著数 ÷ 之前三年。'],
  ['RCA', 'RCA（显示性比较优势）', 'A field’s share at a university ÷ its share among all 3000 universities; above 1 means over-represented.', '某领域在该校的占比 ÷ 在全部 3000 所大学中的占比；大于 1 表示相对突出。'],
  ['District', '区域', 'A field with RCA ≥ 1.2 and a share of at least 2%; up to three per city.', 'RCA ≥ 1.2 且占比至少 2% 的领域；每座城市最多三个。'],
  ['Tier', '等级', 'Rank quantile: 1 = top 2%, 2 = top 10%, 3 = top 25%, 4 = top 50%, 5 = the rest.', '按排名分位：1 = 前 2%，2 = 前 10%，3 = 前 25%，4 = 前 50%，5 = 其余。'],
  ['Yields', '产出', 'Six Civ-style integers 0–99 computed from the data (rules below).', '六个《文明》风格的 0–99 整数，由数据计算（规则见下）。'],
  ['Territory', '领土', 'Land cells claimed by a university: its own cell plus rings by tier; conflicts go to the larger one.', '大学占有的陆地格：本格加上按等级的环；冲突归规模更大者。'],
  ['Spike years', '尖峰年份', 'Years with a bulk deposit far above both neighbouring years; clipped in charts and left out of OA share and growth.', '批量存档使某年远高于前后两年；在图中截断，不计入开放获取占比和增长。'],
  ['Founding year', '建校年份', 'Wikidata’s earliest P571 value; it sometimes traces a predecessor institution.', '维基数据最早的 P571 值；有时追溯到前身机构。'],
];

function flatRules(en, zh, prefix = '') {
  const out = [];
  for (const [k, v] of Object.entries(en || {})) {
    const z = zh?.[k];
    if (v && typeof v === 'object' && !Array.isArray(v)) out.push(...flatRules(v, z && typeof z === 'object' ? z : {}, prefix + k + '.'));
    else if (typeof v === 'string') out.push([prefix + k, lang === 'zh' && typeof z === 'string' && z ? z : v]);
  }
  // rules that exist only in Chinese
  if (lang === 'zh') for (const [k, z] of Object.entries(zh || {})) if (typeof z === 'string' && !(en && k in en)) out.push([prefix + k, z]);
  return out;
}

export function helpHtml(D, lenses) {
  const m = D.meta;
  const src = Array.isArray(m.sources) ? m.sources : [];
  const zh = lang === 'zh';
  const caveats = (zh && Array.isArray(m.caveats_zh) && m.caveats_zh.length ? m.caveats_zh : m.caveats) || [];
  const gloss = Array.isArray(m.glossary) && m.glossary.length
    ? m.glossary.map((g) => [pick(g, 'term'), pick(g, 'text')])
    : GLOSSARY.map(([te, tz, xe, xz]) => (zh ? [tz, xz] : [te, xe]));
  const rules = flatRules(m.rules, m.rules_zh).filter(([k]) => !k.startsWith('yields.'));
  const grid = m.grid_rules?.terrain ? Object.entries(m.grid_rules.terrain).map(([k, v]) => [k, v?.rule_zh && zh ? v.rule_zh : v?.rule]).filter((x) => x[1]) : [];
  const concepts = ['city', 'civ', 'capital', 'tile', 'terrain', 'territory', 'tier', 'district', 'yields', 'gp', 'wonder', 'alliance', 'timeline', 'lens', 'advisor'];
  return `
    ${D.fixture ? `<p class="flag" style="display:inline-block">${esc(t('h.fixture'))}</p>` : ''}
    <p>${t('h.intro')} ${esc(t('h.build', { n: m.n || D.unis.length, built: m.built ? t('h.built', { d: m.built }) : '' }))}</p>
    <p class="muted small">${esc(t('h.language'))}</p>
    <h3>${esc(t('h.map'))}</h3>
    <table class="mini concepts"><thead><tr><th>${esc(t('h.concept'))}</th><th>${esc(t('h.data'))}</th></tr></thead><tbody>
      ${concepts.map((c) => `<tr><td><b>${esc(t('h.m.' + c))}</b></td><td>${esc(t('h.m.' + c + '.d', { res: D.gridRes }))}</td></tr>`).join('')}
    </tbody></table>
    <h3>${esc(t('h.glossary'))}</h3>
    <dl class="gloss">${gloss.map(([a, b]) => `<dt>${esc(a)}</dt><dd>${esc(b)}</dd>`).join('')}</dl>
    <h3>${esc(t('h.yields'))}</h3><ul>${YIELD_KEYS.map((k) => `<li><b>${esc(yieldName(k))}:</b> ${esc(yieldRule(k))}. ${esc(t('yr.scale'))}.</li>`).join('')}</ul>
    <p class="small">${esc(t('h.citizens'))}</p>
    <h3>${esc(t('h.rules'))}</h3>
    <dl class="gloss rules">${rules.map(([k, v]) => `<dt><code>${esc(k)}</code></dt><dd>${esc(v)}</dd>`).join('')}
      ${grid.map(([k, v]) => `<dt><code>terrain.${esc(k)}</code></dt><dd>${esc(v)}</dd>`).join('')}</dl>
    <h3>${esc(t('h.lenses'))}</h3><ul>${lenses.map((l) => `<li><b>${esc(l.name)}:</b> ${esc(l.desc)}</li>`).join('')}</ul>
    <h3>${esc(t('h.advisors'))}</h3><ul>${advisorRules().map((r) => `<li>${esc(r)}</li>`).join('')}</ul>
    <h3>${esc(t('h.wonders'))}</h3><ul>${Object.entries(D.wonders).map(([, w]) => `<li><b>${esc(pick(w, 'name'))}:</b> ${esc(pick(w, 'rule'))} (${esc(t('h.holders', { n: (w.members || []).length }))})</li>`).join('') || `<li class="muted">${esc(t('h.noWonders'))}</li>`}</ul>
    <h3>${esc(t('h.alliances'))}</h3><ul>${Object.entries(D.alliances).map(([, a]) => `<li><b>${esc(pick(a, 'name'))}</b> (${esc(t('h.allianceLine', { n: (a.members || []).length }))}) — ${safeHref(a.source) ? `<a href="${esc(a.source)}" target="_blank" rel="noopener">${esc(t('h.allianceSrc'))}</a>` : esc(t('h.noSrc'))}${pick(a, 'desc') ? ` · ${esc(pick(a, 'desc'))}` : ''}</li>`).join('') || `<li class="muted">${esc(t('h.noAlliances'))}</li>`}</ul>
    <h3>${esc(t('h.views'))}</h3><p>${t('h.views.d')}</p>
    <h3>${esc(t('h.sources'))}</h3><ul>${src.map((s) => `<li>${safeHref(s.url) ? `<a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(pick(s, 'name'))}</a>` : `<b>${esc(pick(s, 'name'))}</b>`}${s.license ? ` · ${esc(t('h.license'))}: ${esc(pick(s, 'license'))}` : ''}${pick(s, 'used_for') ? ` · ${esc(t('h.usedFor'))}: ${esc(pick(s, 'used_for'))}` : ''}${s.retrieved ? ` · ${esc(t('h.retrieved'))} ${esc(s.retrieved)}` : ''}</li>`).join('') || `<li class="muted">${esc(t('h.none'))}</li>`}</ul>
    <h3>${esc(t('h.caveats'))}</h3><ul>${caveats.map((c) => `<li>${esc(c)}</li>`).join('') || `<li class="muted">${esc(t('h.none'))}</li>`}</ul>`;
}
