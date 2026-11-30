// Dev-only fixture generator: writes SMALL, SYNTHETIC files with the exact SPEC.md schema
// into web/dev/fixture/ so the site can be developed before the real pipeline output exists.
// Load the site with ?fixture=1 to use them. Numbers here are synthetic placeholders (seeded RNG),
// NOT data; coordinates and founding years are approximate public facts used only for layout.
// Run: node web/dev/make_fixture.mjs
import { mkdirSync, writeFileSync, existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const out = join(here, 'fixture');
const cacheDir = join(here, '.cache');
mkdirSync(out, { recursive: true });
mkdirSync(cacheDir, { recursive: true });

// h3-js: the same pinned UMD build the site uses (SPEC.md), cached locally after first download.
const H3_URL = 'https://unpkg.com/h3-js@4.1.0/dist/h3-js.umd.js';
const h3Path = join(cacheDir, 'h3-js-4.1.0.umd.cjs');
if (!existsSync(h3Path)) {
  const r = await fetch(H3_URL);
  if (!r.ok) throw new Error('h3-js download failed ' + r.status);
  writeFileSync(h3Path, await r.text());
}
const h3 = createRequire(import.meta.url)(h3Path);

// seeded RNG
let seed = 1234567;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (a) => a[Math.floor(rnd() * a.length)];

const FIELDS = {
  11: ['Agricultural and Biological Sciences', 'Life Sciences', 'Botanic Garden', '❦'],
  12: ['Arts and Humanities', 'Social Sciences', 'Amphitheater', '♪'],
  13: ['Biochemistry, Genetics and Molecular Biology', 'Life Sciences', 'Genome Lab', '⚕'],
  14: ['Business, Management and Accounting', 'Social Sciences', 'Commercial Hub', '¤'],
  15: ['Chemical Engineering', 'Physical Sciences', 'Refinery', '⚗'],
  16: ['Chemistry', 'Physical Sciences', 'Alchemy Hall', '⚗'],
  17: ['Computer Science', 'Physical Sciences', 'Compute Campus', '⌨'],
  18: ['Decision Sciences', 'Social Sciences', 'Oracle', '⚖'],
  19: ['Earth and Planetary Sciences', 'Physical Sciences', 'Observatory', '◍'],
  20: ['Economics, Econometrics and Finance', 'Social Sciences', 'Exchange', '$'],
  21: ['Energy', 'Physical Sciences', 'Power Plant', 'ϟ'],
  22: ['Engineering', 'Physical Sciences', 'Industrial Zone', '⚙'],
  23: ['Environmental Science', 'Physical Sciences', 'Preserve', '♣'],
  24: ['Immunology and Microbiology', 'Life Sciences', 'Vaccine Works', '✚'],
  25: ['Materials Science', 'Physical Sciences', 'Foundry', '◆'],
  26: ['Mathematics', 'Physical Sciences', 'Academy', '∑'],
  27: ['Medicine', 'Health Sciences', 'Hospital', '✚'],
  28: ['Neuroscience', 'Life Sciences', 'Mind Institute', '◎'],
  29: ['Nursing', 'Health Sciences', 'Infirmary', '♥'],
  30: ['Pharmacology, Toxicology and Pharmaceutics', 'Life Sciences', 'Apothecary', '℞'],
  31: ['Physics and Astronomy', 'Physical Sciences', 'Particle Lab', '⚛'],
  32: ['Psychology', 'Social Sciences', 'Lyceum', 'Ψ'],
  33: ['Social Sciences', 'Social Sciences', 'Forum', '☖'],
  34: ['Veterinary', 'Health Sciences', 'Stables', '♞'],
  35: ['Dentistry', 'Health Sciences', 'Clinic', '◇'],
  36: ['Health Professions', 'Health Sciences', 'Healers Guild', '✦'],
};
const fieldIds = Object.keys(FIELDS);

// [name, acronym, ISO2, city, lat, lng, founded, worksK, religion, specialties]
const U = [
  ['University of Bologna', 'UNIBO', 'IT', 'Bologna', 44.4963, 11.3426, 1088, 210, null, ['12', '27']],
  ['University of Oxford', null, 'GB', 'Oxford', 51.7548, -1.2544, 1096, 520, null, ['12', '27', '31']],
  ['University of Cambridge', null, 'GB', 'Cambridge', 52.2043, 0.1149, 1209, 500, null, ['31', '26', '13']],
  ['Harvard University', null, 'US', 'Cambridge', 42.377, -71.1167, 1636, 1150, null, ['27', '13', '20']],
  ['Massachusetts Institute of Technology', 'MIT', 'US', 'Cambridge', 42.3601, -71.0942, 1861, 330, null, ['17', '22', '31']],
  ['Stanford University', null, 'US', 'Stanford', 37.4275, -122.1697, 1885, 480, null, ['17', '27', '14']],
  ['University of Michigan', 'UM', 'US', 'Ann Arbor', 42.278, -83.7382, 1817, 620, null, ['27', '33']],
  ['University of Toronto', 'UofT', 'CA', 'Toronto', 43.6629, -79.3957, 1827, 610, null, ['27', '28']],
  ['Tsinghua University', null, 'CN', 'Beijing', 40.0, 116.3264, 1911, 450, null, ['22', '25', '17']],
  ['Peking University', 'PKU', 'CN', 'Beijing', 39.9869, 116.3059, 1898, 400, null, ['16', '26']],
  ['ETH Zurich', 'ETH', 'CH', 'Zurich', 47.3763, 8.5477, 1855, 260, null, ['31', '22', '19']],
  ['University of Tokyo', 'UTokyo', 'JP', 'Tokyo', 35.7126, 139.762, 1877, 540, null, ['31', '16']],
  ['Kyoto University', null, 'JP', 'Kyoto', 35.0262, 135.7808, 1897, 330, null, ['16', '13']],
  ['Universidade de São Paulo', 'USP', 'BR', 'São Paulo', -23.5614, -46.7307, 1934, 560, null, ['27', '11', '35']],
  ['Cairo University', null, 'EG', 'Giza', 30.0262, 31.2106, 1908, 150, null, ['30', '27', '34']],
  ['University of Cape Town', 'UCT', 'ZA', 'Cape Town', -33.9577, 18.4612, 1829, 110, null, ['23', '27']],
  ['University of Melbourne', null, 'AU', 'Melbourne', -37.7963, 144.9614, 1853, 380, null, ['27', '29']],
  ['KU Leuven', 'KUL', 'BE', 'Leuven', 50.8779, 4.7003, 1425, 290, 'Catholic', ['27', '12']],
  ['Heidelberg University', null, 'DE', 'Heidelberg', 49.4106, 8.7067, 1386, 230, null, ['27', '28']],
  ['University of Delhi', 'DU', 'IN', 'Delhi', 28.6889, 77.21, null, 90, null, ['16', '11']],
];

const COUNTRIES = {
  IT: ['Italy', 'Italian', [64, 160, 90]], GB: ['United Kingdom', 'British', [200, 60, 70]],
  US: ['United States', 'American', [70, 120, 210]], CA: ['Canada', 'Canadian', [210, 80, 60]],
  CN: ['China', 'Chinese', [220, 180, 40]], CH: ['Switzerland', 'Swiss', [230, 90, 110]],
  JP: ['Japan', 'Japanese', [240, 240, 230]], BR: ['Brazil', 'Brazilian', [60, 180, 120]],
  EG: ['Egypt', 'Egyptian', [210, 160, 90]], ZA: ['South Africa', 'South African', [100, 200, 180]],
  AU: ['Australia', 'Australian', [90, 170, 230]], BE: ['Belgium', 'Belgian', [240, 200, 60]],
  DE: ['Germany', 'German', [150, 150, 160]], IN: ['India', 'Indian', [240, 140, 50]],
};

const lastYear = 2025;
const unis = U.map((r, i) => {
  const [name, acronym, country, city, lat, lng, founded, worksK, religion, spec] = r;
  const works = Math.round(worksK * 1000 * (0.9 + rnd() * 0.2));
  const cites = Math.round(works * (14 + rnd() * 22));
  const raw = {};
  for (const f of fieldIds) raw[f] = 0.2 + rnd();
  spec.forEach((f, j) => (raw[f] += 9 - j * 2.5));
  const tot = Object.values(raw).reduce((a, b) => a + b, 0);
  const fields = {};
  for (const f of fieldIds) fields[f] = +(raw[f] / tot).toFixed(4);
  const base = works / 40;
  const g = 0.92 + rnd() * 0.35;
  const works_by_year = [];
  for (let y = lastYear - 9; y <= lastYear; y++) works_by_year.push([y, Math.round(base * Math.pow(g, (y - lastYear + 9) / 6))]);
  const nobel = Math.max(0, Math.round((worksK / 100) * rnd() * (founded && founded < 1900 ? 4 : 1)) - 1);
  return {
    id: 'IFX' + String(i + 1).padStart(2, '0'), name, acronym, country, city, lat, lng,
    h3: h3.latLngToCell(lat, lng, 3), ror: null, wikidata: null, homepage: null, founded,
    works, cites, h_index: Math.round(Math.sqrt(cites) * 0.18), i10: Math.round(works * 0.25),
    mean_citedness_2y: +(1.5 + rnd() * 4).toFixed(2), oa_share: +(0.35 + rnd() * 0.5).toFixed(3),
    growth: +g.toFixed(3), works_by_year,
    students: rnd() < 0.85 ? Math.round(12000 + rnd() * 80000) : null,
    staff: rnd() < 0.7 ? Math.round(2000 + rnd() * 15000) : null,
    endowment_usd: country === 'US' || country === 'GB' ? Math.round(rnd() * 5e10) : rnd() < 0.3 ? Math.round(rnd() * 3e9) : null,
    religion,
    laureates: { nobel, turing: spec.includes('17') ? Math.round(rnd() * 8) : 0, fields: spec.includes('26') ? Math.round(rnd() * 5) : 0 },
    great_people: [],
    fields, districts: [], alliances: [], yields: {}, wonders: [], tier: 5,
  };
});

// ranks / tiers
unis.sort((a, b) => b.works - a.works);
unis.forEach((u, i) => { u.rank = i + 1; u.tier = i < 2 ? 1 : i < 5 ? 2 : i < 10 ? 3 : i < 15 ? 4 : 5; });

// global field share (works-weighted) and districts by RCA
const gshare = {};
const totalWorks = unis.reduce((a, u) => a + u.works, 0);
for (const f of fieldIds) gshare[f] = +(unis.reduce((a, u) => a + u.fields[f] * u.works, 0) / totalWorks).toFixed(4);
for (const u of unis) {
  u.districts = fieldIds.map((f) => ({ field: f, rca: +(u.fields[f] / gshare[f]).toFixed(2) }))
    .filter((d) => d.rca >= 1.2).sort((a, b) => b.rca - a.rca).slice(0, 3);
  const L = Math.log10;
  const sc = (v, lo, hi) => (v == null || v <= 0 ? 0 : Math.max(0, Math.min(99, Math.round(((L(v) - lo) / (hi - lo)) * 99))));
  const age = u.founded ? Math.min(2026 - u.founded, 600) : 0;
  u.yields = {
    science: sc(u.cites, 5, 8), production: sc(u.works, 4, 6.2), gold: sc(u.endowment_usd, 7, 10.7),
    food: sc(u.students, 3.5, 5.2), culture: Math.min(99, Math.round(age / 10 + (u.fields['12'] + u.fields['33']) * 100)),
    faith: u.religion ? 8 : 0,
  };
  const n = u.laureates.nobel + u.laureates.turing + u.laureates.fields;
  const awards = [...Array(u.laureates.nobel).fill('nobel'), ...Array(u.laureates.turing).fill('turing'), ...Array(u.laureates.fields).fill('fields')];
  u.great_people = awards.slice(0, Math.min(12, n)).map((a, j) => ({
    name: `Fixture laureate ${j + 1}`, award: a, year: 2024 - j * 3, rel: j % 2 ? 'faculty' : 'alumnus',
  }));
  if (n === 0) u.great_people = [];
}

const byName = (s) => unis.find((u) => u.name.includes(s)).id;
const alliances = {
  ivy: { name: 'Ivy League', country: 'US', source: 'https://ivyleague.com/sports/2020/8/5/about-the-ivy-league.aspx', members: [byName('Harvard')] },
  russell: { name: 'Russell Group', country: 'GB', source: 'https://russellgroup.ac.uk/about/our-universities/', members: [byName('Oxford'), byName('Cambridge')] },
  c9: { name: 'C9 League', country: 'CN', source: 'https://en.wikipedia.org/wiki/C9_League', members: [byName('Tsinghua'), byName('Peking')] },
  go8: { name: 'Group of Eight', country: 'AU', source: 'https://go8.edu.au/about/the-go8', members: [byName('Melbourne')] },
  u15: { name: 'U15 Group of Canadian Research Universities', country: 'CA', source: 'https://u15.ca/our-members/', members: [byName('Toronto')] },
  leru: { name: 'League of European Research Universities', country: null, source: 'https://www.leru.org/members', members: [byName('Oxford'), byName('Cambridge'), byName('Leuven'), byName('Heidelberg')] },
  bigten: { name: 'Big Ten', country: 'US', source: 'https://bigten.org/sports/2018/6/12/trads-big10-members.aspx', members: [byName('Michigan')] },
  idea: { name: 'IDEA League', country: null, source: 'https://idealeague.org/members/', members: [byName('ETH')] },
  ru11: { name: 'RU11', country: 'JP', source: 'https://www.ru11.jp/eng/', members: [byName('Tokyo'), byName('Kyoto')] },
};
for (const [id, a] of Object.entries(alliances)) for (const m of a.members) unis.find((u) => u.id === m).alliances.push(id);

const top = (arr, key, n = 10) => arr.filter((u) => key(u) != null).sort((a, b) => key(b) - key(a)).slice(0, n).map((u) => u.id);
const wonders = {
  'oldest-active': { name: 'Studium Generale', rule: '10 oldest founding years among the cities (Wikidata P571)', members: top(unis, (u) => (u.founded == null ? null : -u.founded)) },
  'most-nobel': { name: 'Hall of Laureates', rule: 'Top 10 by Nobel laureates (alumni or faculty)', members: top(unis.filter((u) => u.laureates.nobel > 0), (u) => u.laureates.nobel) },
  'highest-h': { name: 'Great Library', rule: 'Top 10 by OpenAlex h-index', members: top(unis, (u) => u.h_index) },
  'largest-endowment': { name: 'Colossus Treasury', rule: 'Top 10 by endowment in USD (Wikidata P6589)', members: top(unis, (u) => u.endowment_usd) },
  'fastest-growing': { name: 'Hanging Gardens', rule: 'Top 10 by growth, works >= 5000', members: top(unis.filter((u) => u.works >= 5000), (u) => u.growth) },
  'most-open': { name: 'Lighthouse of Alexandria', rule: 'Top 10 by open-access share, works >= 20000', members: top(unis.filter((u) => u.works >= 20000), (u) => u.oa_share) },
};
for (const [id, w] of Object.entries(wonders)) for (const m of w.members) unis.find((u) => u.id === m).wonders.push(id);

const countries = {};
for (const [iso, [name, civ, color]] of Object.entries(COUNTRIES)) {
  const cu = unis.filter((u) => u.country === iso);
  countries[iso] = {
    name, civ, color, capital_uni: cu[0].id, uni_count: cu.length,
    works: cu.reduce((a, u) => a + u.works, 0), cites: cu.reduce((a, u) => a + u.cites, 0),
    laureates: cu.reduce((a, u) => a + u.laureates.nobel + u.laureates.turing + u.laureates.fields, 0),
    tertiary_enrollment: +(20 + rnd() * 75).toFixed(1), rd_pct_gdp: +(0.3 + rnd() * 3.5).toFixed(2),
    gdp_pc_usd: Math.round(3000 + rnd() * 90000), population: Math.round(5e6 + rnd() * 1.3e9),
    wb_year: { tertiary_enrollment: 2022, rd_pct_gdp: 2021, gdp_pc_usd: 2024, population: 2024 },
  };
}

// grid: k-ring (default 3, or --grid-k N for a perf test) around each university, synthetic terrain by latitude band + noise
const GRID_K = +(process.argv[process.argv.indexOf('--grid-k') + 1] || 0) || 3;
const cells = new Map();
for (const u of unis) {
  for (const c of h3.gridDisk(u.h3, GRID_K)) {
    if (cells.has(c)) continue;
    const [lat] = h3.cellToLatLng(c);
    const a = Math.abs(lat);
    const r = rnd();
    let t = a > 66 ? 's' : a > 60 ? 't' : r < 0.12 ? 'm' : a < 35 && r < 0.3 ? 'd' : r < 0.55 ? 'g' : r < 0.78 ? 'p' : 'f';
    cells.set(c, t);
  }
}
const grid = { res: 3, cells: [...cells.entries()] };

const fields = {};
const palette = [[86,180,233],[230,159,0],[0,158,115],[240,228,66],[0,114,178],[213,94,0],[204,121,167],[160,200,120],[200,120,90],[150,150,230]];
fieldIds.forEach((f, i) => {
  const [name, domain, district, icon] = FIELDS[f];
  fields[f] = { name, domain, district, icon, color: palette[i % palette.length], global_share: gshare[f] };
});

unis.sort((a, b) => a.rank - b.rank);
const meta = {
  built: new Date().toISOString().slice(0, 10), n: unis.length, fixture: true, global_field_share: gshare,
  lenses: [],
  sources: [
    { id: 'fixture', name: 'Synthetic development fixture (web/dev/make_fixture.mjs)', url: 'about:blank', license: 'n/a', used_for: 'ALL NUMBERS ARE SYNTHETIC, for layout only', retrieved: new Date().toISOString().slice(0, 10) },
    { id: 'openalex', name: 'OpenAlex', url: 'https://openalex.org', license: 'CC0', used_for: 'institutions, geo, works, citations, topics (real build)', retrieved: null },
  ],
  caveats: ['This is a synthetic fixture: numbers, laureates and terrain are fake.', 'OpenAlex covers English-language STEM best; humanities and the Global South are undercounted'],
};

const w = (name, obj) => writeFileSync(join(out, name + '.json'), JSON.stringify(obj));
w('universities', unis); w('countries', countries); w('grid', grid); w('fields', fields);
w('alliances', alliances); w('wonders', wonders); w('meta', meta);
console.log(`fixture: ${unis.length} universities, ${grid.cells.length} grid cells, ${Object.keys(countries).length} countries -> ${out}`);
