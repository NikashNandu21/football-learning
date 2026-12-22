// Keeps the bookmaker's odds from before each kick-off, so past matches can be replayed with the same information the
// live picks had (ESPN drops the odds once a match is finished). It reads the snapshot that already exists, so it makes
// no requests to ESPN. Usage: node save-odds.mjs <snapshot.json> <folder>  →  <folder>/YYYY-MM.json, by kick-off month
import fs from 'node:fs';
import path from 'node:path';
const [snapFile, dir] = process.argv.slice(2);
const snap = JSON.parse(fs.readFileSync(snapFile, 'utf8'));
const taken = Date.parse(snap.at);
if (!snap.fixtures || !isFinite(taken)) throw new Error('the snapshot has no fixtures or no time');
const side = x => { const o = {}; for (const k of ['open', 'close']) if (x?.[k]?.odds) o[k] = { ...(x[k].line ? { line: x[k].line } : {}), odds: x[k].odds }; return Object.keys(o).length ? o : undefined; };
// the same field names as ESPN, links and tracking dropped, so the site's own dkOdds() can read a saved entry as it is
const slim = o => ({
  provider: { id: o.provider?.id, name: o.provider?.name }, overUnder: o.overUnder,
  moneyline: o.moneyline && { home: side(o.moneyline.home), draw: side(o.moneyline.draw), away: side(o.moneyline.away) },
  total: o.total && { over: side(o.total.over), under: side(o.total.under) },
  pointSpread: o.pointSpread && { home: side(o.pointSpread.home), away: side(o.pointSpread.away) },
});
const months = {};
const load = m => months[m] ??= fs.existsSync(path.join(dir, m + '.json')) ? JSON.parse(fs.readFileSync(path.join(dir, m + '.json'), 'utf8')) : { v: 1, matches: {} };
if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (/^\d{4}-\d\d\.json$/.test(f)) load(f.slice(0, 7));
let added = 0, updated = 0;
for (const [lg, evs] of Object.entries(snap.fixtures)) for (const e of evs) {
  const c = e.competitions?.[0], raw = c?.odds?.find(o => o?.moneyline || o?.total), ko = Date.parse(e.date);
  if (!raw || !(taken < ko)) continue; // only ever odds from before kick-off
  const odds = slim(raw), team = s => { const t = c.competitors?.find(x => x.homeAway === s)?.team; return { id: t?.id, name: t?.displayName }; };
  const M = load(e.date.slice(0, 7)).matches, old = M[e.id];
  if (old && Date.parse(old.at) >= taken) continue;
  if (old && JSON.stringify(old.odds) === JSON.stringify(odds) && old.ko === e.date) continue;
  M[e.id] = { lg, ko: e.date, home: team('home'), away: team('away'), first: old?.first || snap.at, at: snap.at, odds };
  old ? updated++ : added++;
}
// a match moved to another month keeps only its newest entry
const newest = {};
for (const [m, f] of Object.entries(months)) for (const [id, x] of Object.entries(f.matches)) {
  const n = newest[id];
  if (!n) newest[id] = [m, x]; else if (Date.parse(x.at) > Date.parse(n[1].at)) { delete months[n[0]].matches[id]; newest[id] = [m, x]; } else delete f.matches[id];
}
fs.mkdirSync(dir, { recursive: true });
if (added + updated) for (const [m, f] of Object.entries(months)) fs.writeFileSync(path.join(dir, m + '.json'), JSON.stringify(f));
console.log(`Odds saved before kick-off: ${added} new matches, ${updated} with newer odds.`);
