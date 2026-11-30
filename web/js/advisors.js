// Four rule-based advisors. Every remark is computed from the loaded data; nothing is hard-coded.
import { ICONS, fmtNum, fmtPct, fmtUsd, ordinal, esc } from './util.js';

const ADVISORS = [
  { id: 'science', name: 'Science Advisor', color: '--y-science', icon: ICONS.science },
  { id: 'economy', name: 'Economic Advisor', color: '--y-gold', icon: ICONS.gold },
  { id: 'culture', name: 'Culture Advisor', color: '--y-culture', icon: ICONS.culture },
  { id: 'faith', name: 'Faith Advisor', color: '--y-faith', icon: ICONS.faith },
];

/** "1 in N of its papers is X; worldwide 1 in M" for the field with the largest share. */
export function citizensLine(D, u) {
  const top = Object.entries(u.fields || {}).sort((a, b) => b[1] - a[1])[0];
  if (!top || !top[1]) return null;
  const [f, share] = top;
  const g = D.globalShare[f];
  const name = D.fields[f]?.name || `field ${f}`;
  // "1 in N" reads well down to 1 in 3; larger shares become "about K in 10" so it never says "1 in 1"
  const part = (x) => (x > 0.4 ? `about ${Math.min(9, Math.round(x * 10))} in 10` : `1 in ${Math.max(2, Math.round(1 / x))}`);
  return `${part(share)[0].toUpperCase()}${part(share).slice(1)} of its papers ${share > 0.4 ? 'are' : 'is'} ${name}` + (g ? `; worldwide ${part(g)}.` : '.');
}

function fieldName(D, f) { return D.fields[f]?.name || `field ${f}`; }
function findField(D, re) { return Object.keys(D.fields).find((k) => re.test(D.fields[k].name)); }

function cityRemarks(D, u) {
  const out = {};
  // Science: strongest district + h-index rank
  const d = u.districts?.[0];
  const h = D.rank(u, 'h_index');
  let s = d ? `Your ${D.fields[d.field]?.district || 'district'} (${fieldName(D, d.field)}) is ${d.rca.toFixed(1)}× the world average.`
    : (citizensLine(D, u) || 'No field stands out above 1.2× the world average.');
  if (h.r) s += ` Its h-index of ${u.h_index} ranks ${ordinal(h.r)} of ${h.n}.`;
  out.science = s;

  // Economy: endowment, growth, students per staff
  const parts = [];
  if (u.endowment_usd != null) { const r = D.rank(u, 'endowment_usd'); parts.push(`The treasury holds ${fmtUsd(u.endowment_usd)}, ${ordinal(r.r)} of ${r.n} cities with a recorded endowment.`); }
  else parts.push('No endowment in USD is recorded on Wikidata, so its gold yield is 0.');
  if (u.growth != null) parts.push(`Output ${u.growth >= 1 ? 'grew' : 'shrank'} ${Math.abs((u.growth - 1) * 100).toFixed(0)}% versus the previous three years.`);
  else if (u.students && u.staff) parts.push(`About ${(u.students / u.staff).toFixed(1)} students per staff member.`);
  out.economy = parts.slice(0, 2).join(' ');

  // Culture: founding age rank + great people
  const c = [];
  if (u.founded != null) { const r = D.rank(u, 'founded', true); c.push(`Founded in ${u.founded}, it is the ${ordinal(r.r)} oldest of ${r.n} cities with a known founding year.`); }
  else c.push('Its founding year is not on record; the timeline shows it from 1950.');
  if (u.lt > 0) {
    const r = D.rank(u, 'lt');
    const L = u.laureates;
    c.push(`${[L.nobel && `${L.nobel} Nobel`, L.turing && `${L.turing} Turing`, L.fields && `${L.fields} Fields`].filter(Boolean).join(', ')} laureate${u.lt > 1 ? 's' : ''} — ${ordinal(r.r)} for great people.`);
  } else {
    const ah = findField(D, /^Arts/);
    if (ah && u.fields?.[ah] != null) c.push(`Arts and Humanities is ${fmtPct(u.fields[ah], 1)} of its output (world ${fmtPct(D.globalShare[ah], 1)}).`);
  }
  out.culture = c.join(' ');

  // Faith
  const rel = D.unis.filter((x) => x.religion);
  if (u.religion) {
    const same = rel.filter((x) => x.religion === u.religion).length;
    out.faith = `Founded in the ${u.religion} tradition; ${same} of the ${D.unis.length} cities share it.`;
  } else out.faith = `A secular or unrecorded foundation. ${fmtPct(rel.length / D.unis.length)} of cities have a religious affiliation on Wikidata.`;
  return out;
}

function civRemarks(D, iso) {
  const c = D.countries[iso] || {};
  const us = D.countryUnis.get(iso) || [];
  const out = {};
  const totalWorks = D.unis.reduce((a, u) => a + (u.works || 0), 0);
  const works = us.reduce((a, u) => a + (u.works || 0), 0);
  // country field shares, works-weighted, vs global share
  const fs = {};
  for (const u of us) for (const [f, s] of Object.entries(u.fields || {})) fs[f] = (fs[f] || 0) + s * (u.works || 0);
  const best = Object.entries(fs).map(([f, v]) => [f, v / (works || 1) / (D.globalShare[f] || Infinity)]).sort((a, b) => b[1] - a[1])[0];
  out.science = `${c.name || iso} produces ${fmtPct(works / (totalWorks || 1), 1)} of all works among the ${D.unis.length} cities` +
    (best && Number.isFinite(best[1]) ? `; its strongest field is ${fieldName(D, best[0])} at ${best[1].toFixed(1)}× the world share.` : '.');

  const withRd = Object.entries(D.countries).filter(([, x]) => x.rd_pct_gdp != null).sort((a, b) => b[1].rd_pct_gdp - a[1].rd_pct_gdp);
  const rdRank = withRd.findIndex(([k]) => k === iso) + 1;
  const e = [];
  if (c.rd_pct_gdp != null) e.push(`It spends ${c.rd_pct_gdp.toFixed(2)}% of GDP on R&D (${c.wb_year?.rd_pct_gdp ?? 'latest'}), ${ordinal(rdRank)} of ${withRd.length} civilizations with data.`);
  else e.push('The World Bank has no recent R&D spending figure for it.');
  if (c.gdp_pc_usd != null) e.push(`GDP per capita: ${fmtUsd(c.gdp_pc_usd)}.`);
  out.economy = e.join(' ');

  const known = us.filter((u) => u.founded != null).sort((a, b) => a.founded - b.founded);
  const lt = us.reduce((a, u) => a + u.lt, 0);
  out.culture = (known[0] ? `Its oldest city is ${known[0].name} (${known[0].founded}).` : 'No founding years are on record.') +
    ` ${lt} laureate affiliation${lt === 1 ? '' : 's'} across ${us.length} cities.`;

  const rel = us.filter((u) => u.religion);
  const counts = new Map();
  for (const u of rel) counts.set(u.religion, (counts.get(u.religion) || 0) + 1);
  const top = [...counts].sort((a, b) => b[1] - a[1])[0];
  out.faith = rel.length ? `${rel.length} of ${us.length} cities have a religious foundation, most often ${top[0]} (${top[1]}).`
    : `None of its ${us.length} cities has a religious affiliation recorded on Wikidata.`;
  return out;
}

export function renderAdvisors(D, sel) {
  if (!sel) return '<p class="muted">Select a city or a civilization and your advisors will weigh in.</p>';
  const r = sel.type === 'city' ? cityRemarks(D, D.byId.get(sel.id)) : civRemarks(D, sel.id);
  const who = sel.type === 'city' ? D.byId.get(sel.id)?.name : D.countries[sel.id]?.name;
  return `<p class="muted small">On ${esc(who || '')}:</p>` + ADVISORS.map((a) => `
    <div class="advisor" style="--c: var(${a.color})">
      <div class="face">${a.icon}</div>
      <div><h4>${a.name}</h4><p>${esc(r[a.id] || '')}</p></div>
    </div>`).join('');
}

export const ADVISOR_RULES = [
  'Science: the top district (highest RCA ≥ 1.2) and the h-index rank; for a civilization, its share of all works and its strongest field (works-weighted share ÷ global share).',
  'Economic: endowment rank and 3-year growth; for a civilization, World Bank R&D % GDP rank and GDP per capita.',
  'Culture: founding-year rank (oldest first) and laureates; otherwise the Arts & Humanities share.',
  'Faith: the Wikidata religious affiliation and how many cities share it.',
];
