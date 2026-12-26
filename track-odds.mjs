// Keeps EVERY bookmaker price seen before kick-off, not only the newest one, so the site can warn when a price moves
// sharply and the predictions can learn from price moves later. save-odds.mjs stays the "last price" record; this is the
// story in between. It reads the snapshot that already exists, so it makes no requests to ESPN.
// Usage: node track-odds.mjs <snapshot.json> <folder>
//   <folder>/YYYY-MM.json  every price of every match, by kick-off month (kept for good)
//   <folder>/now.json      the same, only for matches that haven't kicked off yet (small: this is what the site loads)
// One match: { lg, ko, h, a, open: [home, draw, away, line, over, under], p: [[time, home, draw, away, line, over, under], …] }
// Prices are American odds, as ESPN gives them; time is in seconds. A new entry is only added when a price has changed.
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const am = s => { const t = String(s ?? '').trim(); if (/^ev(en|s)?$/i.test(t)) return 100; const n = parseFloat(t.replace('+', '')); return isFinite(n) && Math.abs(n) >= 100 ? n : null; };
const ln = s => { const n = parseFloat(String(s ?? '').replace(/^[ou]/i, '')); return isFinite(n) ? n : null; };
// [home, draw, away, line, over, under] at the opening ("open") or current ("close") price
export function prices(o, k) {
  const m = o?.moneyline, t = o?.total, x = [am(m?.home?.[k]?.odds), am(m?.draw?.[k]?.odds), am(m?.away?.[k]?.odds)];
  const g = [ln(t?.over?.[k]?.line ?? (k === 'close' ? o?.overUnder : null)), am(t?.over?.[k]?.odds), am(t?.under?.[k]?.odds)];
  const r = [...(x.every(v => v != null) ? x : [null, null, null]), ...(g.every(v => v != null) ? g : [null, null, null])];
  return r.some(v => v != null) ? r : null;
}
// adds one match as it was at `at`; true when that was a new price
export function record(months, id, m, at) {
  const t = Math.round(Date.parse(at) / 1000), now = prices(m.odds, 'close') || prices(m.odds, 'open');
  if (!now || !(t * 1000 < Date.parse(m.ko))) return false; // only ever prices from before kick-off
  const mk = m.ko.slice(0, 7), was = Object.keys(months).find(k => months[k].matches[id]);
  let x = was && months[was].matches[id];
  if (x && was !== mk) delete months[was].matches[id]; // moved to another month: its history goes with it
  x ||= { lg: m.lg, ko: m.ko, h: m.home?.name, a: m.away?.name, open: null, p: [] };
  x.ko = m.ko; x.open ||= prices(m.odds, 'open');
  (months[mk] ||= { v: 1, matches: {} }).matches[id] = x;
  const last = x.p.at(-1);
  if (last && (last[0] >= t || JSON.stringify(last.slice(1)) === JSON.stringify(now))) return false;
  x.p.push([t, ...now]);
  return true;
}
export function load(dir) {
  const months = {};
  if (fs.existsSync(dir)) for (const f of fs.readdirSync(dir)) if (/^\d{4}-\d\d\.json$/.test(f)) months[f.slice(0, 7)] = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8'));
  return months;
}
export function save(dir, months, at) {
  fs.mkdirSync(dir, { recursive: true });
  for (const [m, f] of Object.entries(months)) fs.writeFileSync(path.join(dir, m + '.json'), JSON.stringify(f));
  const now = {};
  for (const f of Object.values(months)) for (const [id, x] of Object.entries(f.matches)) if (Date.parse(x.ko) > Date.parse(at)) now[id] = { lg: x.lg, ko: x.ko, h: x.h, a: x.a, open: x.open, p: x.p };
  fs.writeFileSync(path.join(dir, 'now.json'), JSON.stringify({ v: 1, at, matches: now }));
  return Object.keys(now).length;
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const [snapFile, dir] = process.argv.slice(2), snap = JSON.parse(fs.readFileSync(snapFile, 'utf8'));
  if (!snap.fixtures || !isFinite(Date.parse(snap.at))) throw new Error('the snapshot has no fixtures or no time');
  const months = load(dir); let added = 0;
  for (const [lg, evs] of Object.entries(snap.fixtures)) for (const e of evs) {
    const c = e.competitions?.[0], odds = c?.odds?.find(o => o?.moneyline || o?.total); if (!odds) continue;
    const team = s => ({ name: c.competitors?.find(x => x.homeAway === s)?.team?.displayName });
    if (record(months, e.id, { lg, ko: e.date, home: team('home'), away: team('away'), odds }, snap.at)) added++;
  }
  const n = save(dir, months, snap.at);
  console.log(`Price history: ${added} new prices, ${n} upcoming matches tracked.`);
}
