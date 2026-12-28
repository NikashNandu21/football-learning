// 💱 More prices: finds each upcoming match on Polymarket (a prediction market with open, keyless data) and writes down
// which of its markets belong to it. The site then asks Polymarket itself for the price of the moment, so a price is never old.
// A match is only linked when the kick-off time and BOTH team names agree and there is exactly one candidate. No guessing.
// Usage: node prices.mjs <snapshot.json> <out.json>
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const API = 'https://gamma-api.polymarket.com/events', DAYS = 5, HOUR = 36e5;
// words that don't tell two clubs apart
const DROP = new Set('fc afc cf sc ac as cd ud sd rc rcd ca ss ssc us sv vfb vfl tsg fsv bsc club de futbol football calcio saudi deportivo the and e'.split(' '));
// the same club under two names (ESPN's words → Polymarket's words), only where the words themselves don't match
export const ALIAS = { 'wolves': 'wolverhampton wanderers', 'benfica': 'sport lisboa benfica', 'braga': 'sporting braga', 'hearts': 'heart midlothian', 'mk dons': 'milton keynes dons',
  'psg': 'paris saint germain', 'inter milan': 'internazionale', 'inter': 'internazionale' };
export const words = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/ø/g, 'o').replace(/ß/g, 'ss').replace(/&/g, ' and ')
  .replace(/[^a-z0-9]+/g, ' ').trim().split(' ').filter(w => w && !DROP.has(w));
const inside = (a, b) => a.length > 0 && a.every(w => b.includes(w));
export const sameTeam = (espn, theirs) => {
  const b = words(theirs);
  return espn.some(n => { const a = words(n), x = ALIAS[a.join(' ')]; return inside(a, b) || inside(b, a) || (x && inside(words(x), b)); });
};
const OTHER = /\b(women|w|u\d\d|u-\d\d|reserves|youth|ladies|femenino|feminine|b|ii)\b/i; // another team of the same club
const names = t => [t.displayName, t.shortDisplayName, t.name, t.location].filter(Boolean);

// { eventId: { u: slug, m: { H, D, A, 'o1.5', 'o2.5', 'o3.5', btts, hg, ag } } } with Polymarket's market numbers
export function link(fixtures, events) {
  const base = events.filter(e => e.markets?.length === 3 && e.markets.every(m => m.sportsMarketType === 'moneyline'));
  const more = Object.fromEntries(events.filter(e => /-more-markets$/.test(e.slug)).map(e => [e.slug.replace(/-more-markets$/, ''), e]));
  const out = {}, missed = [], used = {};
  for (const [lg, evs] of Object.entries(fixtures)) for (const f of evs) {
    const c = f.competitions?.[0]?.competitors || [], h = c.find(x => x.homeAway === 'home')?.team, a = c.find(x => x.homeAway === 'away')?.team, ko = Date.parse(f.date);
    if (!h || !a) continue;
    const hits = base.map(e => {
      const d = e.markets.find(m => /^draw\b/i.test(m.groupItemTitle || '')), [t1, t2] = String(e.title).split(/ vs\.? /);
      const H = e.markets.find(m => m !== d && m.groupItemTitle === t1), A = e.markets.find(m => m !== d && m.groupItemTitle === t2);
      if (!d || !H || !A || Math.abs(Date.parse(H.gameStartTime || e.endDate) - ko) > 10 * 6e4) return null;
      const odd = n => OTHER.test(n);
      if (odd(t1) !== odd(h.displayName) || odd(t2) !== odd(a.displayName)) return null;
      return sameTeam(names(h), t1) && sameTeam(names(a), t2) ? { e, H, D: d, A, t1, t2 } : null;
    }).filter(Boolean);
    if (hits.length !== 1) { missed.push({ id: f.id, lg, date: f.date, h: h.displayName, a: a.displayName, n: hits.length }); continue; }
    const x = hits[0], m = { H: x.H.id, D: x.D.id, A: x.A.id };
    for (const k of more[x.e.slug]?.markets || []) {
      const t = k.sportsMarketType, l = +k.line, two = String(k.outcomes).replace(/\s/g, '');
      if (t === 'totals' && [1.5, 2.5, 3.5].includes(l) && two === '["Over","Under"]') m['o' + l] = k.id;
      if (t === 'both_teams_to_score' && two === '["Yes","No"]') m.btts = k.id;
      if (t === 'soccer_team_totals' && l === 1.5 && two === '["Over","Under"]') for (const [s, n] of [['hg', x.t1], ['ag', x.t2]]) if (String(k.question).endsWith(`: ${n} O/U 1.5`)) m[s] = k.id;
    }
    out[f.id] = { u: x.e.slug, m };
    (used[x.e.slug] ??= []).push(f.id);
  }
  for (const ids of Object.values(used)) if (ids.length > 1) ids.forEach(i => delete out[i]); // one market can't be two matches
  return { out, missed, base };
}

async function main() {
  const [snap, file] = process.argv.slice(2), { fixtures } = JSON.parse(fs.readFileSync(snap, 'utf8')), now = Date.now(), events = [];
  const soon = Object.fromEntries(Object.entries(fixtures).map(([l, es]) => [l, es.filter(e => { const t = Date.parse(e.date); return t > now - HOUR && t < now + DAYS * 24 * HOUR; })]));
  // one day at a time: the list has a limit on how deep it can be paged
  for (let d = 0; d < DAYS; d++) for (let o = 0; o < 2000; o += 100) {
    const q = new URLSearchParams({ tag_slug: 'soccer', closed: 'false', end_date_min: new Date(now - HOUR + d * 24 * HOUR).toISOString(), end_date_max: new Date(now - HOUR + (d + 1) * 24 * HOUR).toISOString(), limit: '100', offset: String(o), order: 'endDate', ascending: 'true' });
    let r = null;
    for (let i = 0; i < 3 && !r; i++) { const x = await fetch(`${API}?${q}`).catch(() => null); if (x?.ok) r = await x.json(); else await new Promise(s => setTimeout(s, 3000 * (i + 1))); }
    if (!Array.isArray(r)) throw new Error('Polymarket did not answer'); // keep the last good file
    events.push(...r);
    if (r.length < 100) break;
  }
  const { out, missed, base } = link(soon, events), n = Object.keys(out).length;
  console.log(`${n} matches linked, ${missed.length} not found, ${base.length} football matches on Polymarket`);
  if (process.env.SHOW) { for (const x of missed) console.log('-', x.lg, x.date, x.h, 'v', x.a, x.n); for (const [i, x] of Object.entries(out)) { const f = Object.values(soon).flat().find(e => e.id === i); console.log('+', f.name, '=', x.u, Object.keys(x.m).length); } }
  fs.writeFileSync(file, JSON.stringify({ v: 1, at: new Date().toISOString(), m: out }));
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
