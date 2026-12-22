// 🧠 Decides by itself whether the learning is on or off, and writes that down in learning/status.json ("learning" branch).
// The site reads that file, so nobody has to remember anything and no new upload is needed when it switches.
//
// Every night: 1) take the matches whose odds were saved before kick-off and that have now finished, 2) rate them with the
// site's own engine as it would have been before kick-off, 3) for each bet type learn a small correction from the results,
// 4) test that correction fairly: every week is only scored with what was learned from the weeks before it.
// Switches ON when there are 1,000 matches and the correction clearly helped on at least 500 it hadn't seen.
// Switches OFF again when it made the last 500 worse. It decides at most once a week, so luck on one night can't flip it.
//
// Usage: node learning.mjs <site.html> <odds folder> <ratings folder> <learning folder>
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { rate } from './ratings.mjs';
export const NEEDED = 1000, WARMUP = 500, RECENT = 500, WEEK = 7 * 864e5;
const logit = p => Math.log(p / (1 - p)), sigm = z => 1 / (1 + Math.exp(-z)), cl = p => Math.min(0.97, Math.max(0.03, p));
// one small shift per bet type, pulled towards zero so that a short lucky or unlucky run hardly moves it
export function fit(rows) {
  const by = {}, out = {};
  for (const m of rows) for (const [k, p, w] of m.r) (by[k] ??= []).push([logit(cl(p)), w]);
  for (const [k, xs] of Object.entries(by)) {
    if (xs.length < 100) continue;
    let b = 0; const prior = 1 / 0.1 ** 2;
    for (let i = 0; i < 12; i++) { let g = -prior * b, h = prior; for (const [l, w] of xs) { const q = sigm(l + b); g += w - q; h += q * (1 - q); } b += g / h; }
    out[k] = +Math.min(0.3, Math.max(-0.3, b)).toFixed(4);
  }
  return out;
}
const loss = (p, w) => -Math.log(w ? cl(p) : 1 - cl(p));
// how much better (+) or worse (-) each match was predicted with the correction learned from earlier weeks only
export function trial(rows) {
  const gains = []; let i = 0;
  while (i < rows.length && i < WARMUP) i++;
  while (i < rows.length) {
    const end = rows[i].d + WEEK, s = fit(rows.slice(0, i));
    for (; i < rows.length && rows[i].d < end; i++) { const r = rows[i].r; gains.push(r.reduce((a, [k, p, w]) => a + loss(p, w) - loss(sigm(logit(cl(p)) + (s[k] || 0)), w), 0) / r.length); }
  }
  return gains;
}
export function decide(prev, rows, now, odds = rows.length) {
  const gains = trial(rows), n = gains.length, mean = a => a.reduce((x, y) => x + y, 0) / (a.length || 1);
  const m = mean(gains), se = n > 1 ? Math.sqrt(gains.reduce((a, g) => a + (g - m) ** 2, 0) / (n - 1) / n) : 0, late = mean(gains.slice(-RECENT));
  let on = !!prev?.on, why = prev?.why, decided = prev?.decided || null;
  const enough = rows.length >= NEEDED && n >= 500, due = !decided || now - Date.parse(decided) >= WEEK;
  if (!enough) { on = false; why = `Waiting for enough matches: ${rows.length} of ${NEEDED} finished with odds saved before kick-off.`; }
  else if (due) {
    decided = new Date(now).toISOString();
    if (on) { on = late >= 0; why = on ? 'On: it still helped on the latest matches.' : 'Switched off: it made the latest 500 matches worse.'; }
    else { on = m - 1.28 * se > 0 && late > 0; why = on ? `Switched on: it helped on ${n} matches it had not seen.` : 'Off: there are enough matches, but learning did not clearly make the predictions better.'; }
  }
  const history = (prev?.history || []).slice(-99);
  if (!prev || !!prev.on !== on) history.push({ at: new Date(now).toISOString(), on, matches: rows.length, why });
  return { v: 1, on, why, checked: new Date(now).toISOString(), decided, saved: odds, matches: rows.length, needed: NEEDED, tested: n, gain: +m.toFixed(6), recentGain: +late.toFixed(6), shift: on ? fit(rows) : {}, history };
}

// the site's own engine, opened without any network
export async function openSite(file) {
  const { JSDOM } = await import('jsdom');
  return new JSDOM(fs.readFileSync(file, 'utf8'), { runScripts: 'dangerously', url: 'https://football-learning.local/#scores', beforeParse(w) {
    w.fetch = () => new Promise(() => {}); w.setInterval = () => 0; w.setTimeout = () => 0; w.scrollTo = () => {};
    w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} }); w.CSS = { escape: s => s };
  } }).window;
}
// every gradable main bet of each match: [bet type, our chance before any correction, landed?]
export function rateMatches(w, list) {
  w.__list = list;
  return w.eval(`(() => { const out = [];
    LEARN = null; rateGoals = () => window.__rg;
    for (const x of window.__list) { window.__rg = x.xg; let pr = null; try { pr = predictMatch(x.e, x.lg, null, null); } catch {} if (!pr) continue;
      const seen = new Set(), r = [];
      for (const c of candidatesFor(pr, { fh: null, fa: null, h2h: null, rk: {}, sh: null, sa: null })) {
        if (seen.has(c.label)) continue; seen.add(c.label);
        const sp = specFromLabel(c.label, pr.hn, pr.an); if (!sp || !AK.common(sp) || !goldHit(sp)) continue;
        const f = goldHit(sp), away = (goldSide(sp) || 'H') === 'A', won = away ? f(x.ag, x.hg) : f(x.hg, x.ag);
        if (won != null) r.push([SINGLE_KIND(sp), +c.p.toFixed(4), won ? 1 : 0]);
      }
      if (r.length) out.push({ d: x.d, r }); }
    return out; })()`);
}
async function main() {
  const [site, oddsDir, ratDir, dir] = process.argv.slice(2), read = f => JSON.parse(fs.readFileSync(f, 'utf8')), files = d => fs.existsSync(d) ? fs.readdirSync(d).filter(f => /^\d{4}-\d\d\.json$/.test(f)).map(f => path.join(d, f)) : [];
  const odds = Object.assign({}, ...files(oddsDir).map(f => read(f).matches));
  const games = files(path.join(ratDir, 'results')).flatMap(f => Object.entries(read(f))).map(([id, [d, lg, h, a, hg, ag]]) => ({ id, d, lg, h, a, hg, ag })).sort((x, y) => x.d - y.d || x.id - y.id);
  if (!games.length) throw new Error('no results found');
  const list = [];
  rate(games, (g, lh, la, n) => {
    const o = odds[g.id]; if (!o || Date.parse(o.at) >= g.d) return;
    const t = (id, ha, name) => ({ homeAway: ha, team: { id, displayName: name, shortDisplayName: name } });
    list.push({ d: g.d, lg: g.lg, hg: g.hg, ag: g.ag, xg: n >= 5 ? [lh, la] : null, e: { id: g.id, date: o.ko, competitions: [{ competitors: [t(g.h, 'home', o.home.name || 'Home'), t(g.a, 'away', o.away.name || 'Away')], odds: [o.odds] }] } });
  });
  const rows = list.length ? rateMatches(await openSite(site), list) : [], file = path.join(dir, 'status.json');
  if (rows.length < list.length * 0.8) throw new Error(`the site's engine only rated ${rows.length} of ${list.length} matches – status left as it was`);
  const prev = fs.existsSync(file) ? read(file) : null, out = decide(prev, rows, Date.now(), Object.keys(odds).length);
  fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, JSON.stringify(out, null, 1));
  console.log(`Learning is ${out.on ? 'ON' : 'OFF'}. ${out.why} (${out.saved} matches with saved odds, ${out.tested} tested)`);
  process.exit(0);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
