// Every two hours (GitHub Actions) this collects the slow-changing data the site needs – upcoming fixtures for the next
// two weeks and every league table – straight from ESPN, and saves it as snapshot.json on the "data" branch.
// The site reads that file first, so a visit asks ESPN only for live scores and match pages.
import fs from 'fs';
const html = fs.readFileSync('index.html', 'utf8');
const LEAGUES = [...html.matchAll(/\{ id: '([\w.]+)',\s+name: '/g)].map(m => m[1]);
const NUM = Object.fromEntries([...html.match(/const LG_NUM = \{([^}]+)\}/)[1].matchAll(/'([\w.]+)': (\d+)/g)].map(m => [m[1], m[2]]));
const BY_NUM = Object.fromEntries(Object.entries(NUM).map(([k, v]) => [v, k]));
const BASE = 'https://site.api.espn.com/apis';
const sleep = ms => new Promise(r => setTimeout(r, ms));
let n = 0, fails = 0;
async function get(url) {
  for (let a = 0; a < 3; a++) {
    await sleep(250); n++;
    try { const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } }); if (r.ok) return await r.json(); if (r.status === 400 || r.status === 404) return null; } catch {}
    await sleep(2000 * (a + 1));
  }
  fails++; return null;
}
const ymd = d => d.toISOString().slice(0, 10);
const shift = (s, k) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return ymd(d); };
const today = ymd(new Date()), from = shift(today, -1), until = shift(today, 14);
const days = []; for (let d = from; d <= until; d = shift(d, 1)) days.push(d);
const fixtures = {}, seen = new Set(), covered = {}, tables = {}, logos = {};
const add = (lg, e) => { if (!seen.has(e.id) && e.status?.type?.state === 'pre') { seen.add(e.id); (fixtures[lg] = fixtures[lg] || []).push(e); } };
for (const d of days) {
  const j = await get(`${BASE}/site/v2/sports/soccer/all/scoreboard?dates=${d.replace(/-/g, '')}&limit=500`);
  if (!j || (j.events || []).length >= 480) continue; // missing or possibly cut short: those days are filled in league by league below
  for (const e of j.events || []) { const lg = BY_NUM[(e.uid || '').match(/l:(\d+)/)?.[1]]; if (!lg) continue; (covered[lg] = covered[lg] || {})[d] = true; add(lg, e); }
}
for (const lg of LEAGUES) {
  const b = await get(`${BASE}/site/v2/sports/soccer/${lg}/scoreboard`);
  if (b) {
    const lo = b.leagues?.[0]?.logos || []; logos[lg] = { logo: lo[0]?.href, logoDark: lo.find(x => (x.rel || []).includes('dark'))?.href };
    for (const e of b.events || []) add(lg, e);
    const cal = [...new Set((b.leagues?.[0]?.calendar || []).filter(d => typeof d === 'string').map(d => d.slice(0, 10)).filter(d => d >= from && d <= until))].slice(0, 11);
    for (const d of cal) if (!covered[lg]?.[d]) { const j = await get(`${BASE}/site/v2/sports/soccer/${lg}/scoreboard?dates=${d.replace(/-/g, '')}`); for (const e of j?.events || []) add(lg, e); }
  }
  const t = await get(`${BASE}/v2/sports/soccer/${lg}/standings`);
  if (t) tables[lg] = { children: t.children || [] };
}
if (fails > 20 || !Object.keys(tables).length) { console.error(`too many failures (${fails}) – keeping the previous snapshot`); process.exit(1); }
// keep the file light: drop links, broadcasts and ticket info the site never uses
const strip = o => { if (Array.isArray(o)) o.forEach(strip); else if (o && typeof o === 'object') for (const k of Object.keys(o)) { if (['links', 'broadcasts', 'geoBroadcasts', 'broadcast', 'tickets', 'headlines', 'leaders'].includes(k)) delete o[k]; else strip(o[k]); } return o; };
strip(fixtures); strip(tables);
fs.writeFileSync('snapshot.json', JSON.stringify({ v: 1, at: new Date().toISOString(), fixtures, tables, logos, covered: Object.keys(covered) }));
console.log(`Saved ${Object.values(fixtures).flat().length} fixtures and ${Object.keys(tables).length} tables with ${n} requests (${fails} failed).`);
