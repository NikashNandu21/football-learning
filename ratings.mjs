// 📈 Team ratings: how strong each team's attack and defence are, learned game by game and carried over between seasons
// (the league table starts from zero every season and doesn't know who a team has played).
// Finished league games come from ESPN's one-list-per-day scoreboard, over GitHub's connection. Results are kept on the
// "ratings" branch, so after the first run only the last few days are requested.
// Usage: node ratings.mjs <index.html> <folder>  →  <folder>/results/YYYY-MM.json and <folder>/ratings.json
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

// second tiers share a pool with the league above, so promoted and relegated teams keep their rating
export const tierOf = lg => { const m = lg.match(/^(\w+)\.(\d)$/); return m ? +m[2] : 1; };
const LR = 0.015, STEP = 0.22, NEW = 0.12, FAST = 2.5, CAP = 2.5;
// games: [{ d (ms), lg, h, a, hg, ag }] in time order. onGame(game, lh, la) sees the expected goals from before each game.
export function rate(games, onGame) {
  const T = {}, L = {};
  for (const g of games) {
    const t = tierOf(g.lg), l = L[g.lg] ??= { mu: Math.log(1.35), ha: 0.12, n: 0 };
    const team = id => {
      const z = T[id] ??= { a: l.n > 100 ? -NEW : 0, d: l.n > 100 ? NEW : 0, n: 0, all: 0, lg: g.lg, at: g.d };
      if (g.d - z.at > 45 * 864e5) z.n = Math.min(z.n, 6); // a new season: move a little faster again
      const up = tierOf(z.lg) - t; if (up) { z.a -= STEP * up; z.d += STEP * up; }
      z.lg = g.lg; z.at = g.d; return z;
    };
    const h = team(g.h), a = team(g.a), lh = Math.exp(l.mu + l.ha + h.a + a.d), la = Math.exp(l.mu - l.ha + a.a + h.d);
    onGame?.(g, lh, la, Math.min(h.all, a.all));
    const c = v => Math.min(CAP, Math.max(-CAP, v)), eh = c(g.hg - lh), ea = c(g.ag - la);
    const k = z => LR * (1 + (FAST - 1) * Math.exp(-z.n / 6)), kh = k(h), ka = k(a);
    h.a += kh * eh; h.d += kh * ea; a.a += ka * ea; a.d += ka * eh; h.n++; a.n++; h.all++; a.all++;
    // each league's home advantage moves slowly: following it faster chased luck. A separate home and away strength per team
    // was tested too and predicted worse or no better, so every team in a league gets the same home advantage.
    l.mu += 0.002 * (eh + ea); l.ha += 0.0005 * (eh - ea); l.n++;
  }
  return { T, L };
}

async function main() {
  const [page, dir] = process.argv.slice(2), html = fs.readFileSync(page, 'utf8');
  const NUM = Object.fromEntries([...html.match(/const LG_NUM = \{([^}]+)\}/)[1].matchAll(/'([\w.]+)': (\d+)/g)].map(m => [m[2], m[1]]));
  const isLeague = lg => /^\w{3}\.\d$/.test(lg); // cups and continental games mix leagues, so they don't move the ratings
  const FIRST = process.env.RATINGS_FROM || '2022-07-01', BASE = process.env.ESPN_BASE || 'https://site.api.espn.com/apis';
  const sleep = ms => new Promise(r => setTimeout(r, ms)), ymd = d => d.toISOString().slice(0, 10);
  const shift = (s, k) => { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + k); return ymd(d); };
  const rdir = path.join(dir, 'results'); fs.mkdirSync(rdir, { recursive: true });
  const months = {}, load = m => months[m] ??= fs.existsSync(path.join(rdir, m + '.json')) ? JSON.parse(fs.readFileSync(path.join(rdir, m + '.json'), 'utf8')) : {};
  for (const f of fs.readdirSync(rdir)) load(f.slice(0, 7));
  const metaFile = path.join(dir, 'days.json'), done = new Set(fs.existsSync(metaFile) ? JSON.parse(fs.readFileSync(metaFile, 'utf8')) : []);
  const today = ymd(new Date()), recent = shift(today, -4), days = [];
  for (let d = FIRST; d <= today; d = shift(d, 1)) if (!done.has(d) || d >= recent) days.push(d);
  let n = 0, fails = 0, row = 0;
  async function get(url) {
    for (let a = 0; a < 3; a++) {
      n++;
      try { const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } }); if (r.ok) return await r.json(); if (r.status === 400 || r.status === 404) return null; } catch {}
      await sleep(3000 * (a + 1));
    }
    fails++; return null;
  }
  const t0 = Date.now(), LIMIT = 25 * 60000; let left = days.length;
  const work = days.slice(), one = async () => {
    while (work.length && row < 8 && Date.now() - t0 < LIMIT) {
      const d = work.shift(), j = await get(`${BASE}/site/v2/sports/soccer/all/scoreboard?dates=${d.replace(/-/g, '')}&limit=900`);
      await sleep(250);
      if (!j?.events) { row++; continue; } // asked again on the next run; stops altogether after several refusals in a row
      row = 0; left--;
      for (const e of j.events) {
        const lg = NUM[(e.uid || '').match(/l:(\d+)/)?.[1]], c = e.competitions?.[0];
        if (!lg || !isLeague(lg) || !c || !(e.status || c.status)?.type?.completed) continue;
        if (/postpon|cancel|abandon|forfeit|walkover/i.test((e.status || c.status).type.name || '')) continue;
        const h = c.competitors?.find(x => x.homeAway === 'home'), a = c.competitors?.find(x => x.homeAway === 'away');
        const hg = parseFloat(h?.score), ag = parseFloat(a?.score);
        if (!h?.team?.id || !a?.team?.id || !isFinite(hg) || !isFinite(ag)) continue;
        const st = (t, k) => { const v = t.statistics?.find(x => x.name === k)?.displayValue; return v == null || v === '' ? null : +v; };
        const sh = [st(h, 'shotsOnTarget'), st(a, 'shotsOnTarget')];
        load(e.date.slice(0, 7))[e.id] = [Date.parse(e.date), lg, h.team.id, a.team.id, hg, ag, ...(sh[0] != null && sh[1] != null ? sh : [])];
      }
      if (d < recent) done.add(d);
    }
  };
  await Promise.all([one(), one()]);
  for (const [m, f] of Object.entries(months)) fs.writeFileSync(path.join(rdir, m + '.json'), JSON.stringify(f));
  fs.writeFileSync(metaFile, JSON.stringify([...done].sort()));
  const games = Object.values(months).flatMap(f => Object.entries(f)).map(([id, [d, lg, h, a, hg, ag]]) => ({ id, d, lg, h, a, hg, ag })).sort((x, y) => x.d - y.d || x.id - y.id);
  console.log(`${games.length} finished league games, ${days.length - left} of ${days.length} days read with ${n} requests (${fails} failed).`);
  if (left > 5) { console.error(`${left} days are still missing – the ratings are only written once the history is complete; run this again.`); process.exitCode = 0; return; }
  const { T, L } = rate(games), r = v => +v.toFixed(4), now = Date.now();
  const out = { v: 1, at: new Date().toISOString(), games: games.length, lgs: {}, t: {} };
  for (const [k, l] of Object.entries(L)) out.lgs[k] = [r(l.mu), r(l.ha), l.n];
  for (const [id, z] of Object.entries(T)) if (now - z.at < 400 * 864e5) out.t[id] = [r(z.a), r(z.d), z.all, z.lg];
  fs.writeFileSync(path.join(dir, 'ratings.json'), JSON.stringify(out));
  console.log(`Rated ${Object.keys(out.t).length} teams in ${Object.keys(out.lgs).length} leagues.`);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
