// 📊 Team stats ahead of time: the season numbers (corners, cards, fouls) and results of every team with a match in the next 6 days,
// so the site's Bets page doesn't have to ask ESPN for them team by team. Written after every snapshot to stats/stats.json on
// the "stats" branch. Only plain facts are saved; the site does all the working out itself, exactly as it does with ESPN's answers.
// Teams that haven't played since the last run are kept from the previous file for up to 12 hours, which saves requests.
// Usage: node team-stats.mjs <snapshot.json> <previous stats.json or missing> <out.json>
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const HOUR = 36e5, DAYS = 6, KEEP = 12 * HOUR, OVER = 4 * HOUR; // a match and ESPN's update of the numbers are done 4 hours after kick-off
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/soccer', CORE = 'https://sports.core.api.espn.com/v2/sports/soccer';
export const seasonYear = d => d.getUTCMonth() >= 6 ? d.getUTCFullYear() : d.getUTCFullYear() - 1; // same rule as the site
// a team's own league, picked from its matches the way the site does it for teams in European cups
export const homeLeagueOf = rows => {
  const n = {};
  for (const r of rows) if (r[2] && !/^uefa|cup|copa|coppa|pokal|taca|super|friendly|trophy|shield/i.test(r[2])) n[r[2]] = (n[r[2]] || 0) + 1;
  return Object.entries(n).sort((a, b) => b[1] - a[1])[0]?.[0];
};
// one match: [id, date, league, league name, finished, home?, goals for, goals against, opponent]
export const row = (e, tid) => {
  const c = e.competitions?.[0], me = c?.competitors?.find(x => x.team?.id === tid), op = c?.competitors?.find(x => x.team?.id !== tid);
  const s = x => { const v = x?.score && typeof x.score === 'object' ? x.score.displayValue ?? x.score.value : x?.score; return v == null ? null : String(v); };
  return [e.id, e.date, e.league?.slug || '', e.league?.name || '', c?.status?.type?.completed && me && op ? 1 : 0, me?.homeAway === 'home' ? 1 : 0, s(me), s(op), op?.team?.shortDisplayName || op?.team?.displayName || ''];
};
// [matches, corners won, yellow cards, red cards, fouls], or 0 when ESPN has none for this team
export const nums = j => {
  const all = (j?.splits?.categories || []).flatMap(c => c.stats || []), v = n => +(all.find(s => s.name === n)?.value) || 0;
  return v('appearances') ? ['appearances', 'wonCorners', 'yellowCards', 'redCards', 'foulsCommitted'].map(v) : 0;
};

export async function build(snap, prev, get, now = Date.now()) {
  const teams = {}; // team → { lgs, k: kick-offs from now on }
  for (const [lg, evs] of Object.entries(snap.fixtures || {})) for (const e of evs) {
    const ko = Date.parse(e.date);
    for (const c of e.competitions?.[0]?.competitors || []) if (c.team?.id) {
      const t = teams[c.team.id] = teams[c.team.id] || { lgs: new Set(), k: [], soon: false };
      t.k.push(ko);
      if (ko < now + DAYS * 24 * HOUR) { t.soon = true; t.lgs.add(lg); }
    }
  }
  const season = seasonYear(new Date(now)), out = { v: 1, at: new Date(now).toISOString(), season, t: {} };
  let kept = 0, failed = 0;
  for (const [id, t] of Object.entries(teams)) {
    if (!t.soon) continue;
    const old = prev?.v === 1 && prev.season === season ? prev.t?.[id] : null;
    if (old && now - old.at < KEEP && !old.k.some(k => k <= now) && [...t.lgs].every(l => l in old.s)) { out.t[id] = { ...old, k: soonest(t.k) }; kept++; continue; }
    const j = await get(`${SITE}/all/teams/${id}/schedule`);
    if (!j) { failed++; continue; } // left out: the site asks ESPN itself for this team
    const r = (j.events || []).map(e => row(e, id)), x = {}, s = {};
    let ok = true;
    for (const lg of t.lgs) if (!r.some(m => m[2] === lg)) { // some teams' full list misses a competition: take that competition's own list
      const l = await get(`${SITE}/${lg}/teams/${id}/schedule`);
      if (l) x[lg] = (l.events || []).map(e => row(e, id)); else if (l === undefined) ok = false;
    }
    const home = [...t.lgs].some(l => /^uefa\./.test(l)) ? homeLeagueOf(r) : null;
    for (const lg of new Set([...t.lgs, ...(home ? [home] : [])])) {
      const n = await get(`${CORE}/leagues/${lg}/seasons/${season}/types/1/teams/${id}/statistics`);
      if (n === undefined) ok = false; else s[lg] = nums(n);
    }
    if (!ok) { failed++; continue; }
    // a match that kicked off in the last few hours may not be counted yet: its kick-off is noted too, so the site won't use this team's numbers
    out.t[id] = { at: now, k: soonest([...r.map(m => Date.parse(m[1])).filter(d => d > now - OVER), ...t.k]), r, ...(Object.keys(x).length ? { x } : {}), s };
  }
  return { out, kept, failed, total: Object.values(teams).filter(t => t.soon).length };
}
const soonest = k => [...new Set(k)].sort((a, b) => a - b).slice(0, 4);

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , snapFile, prevFile, outFile] = process.argv, sleep = ms => new Promise(r => setTimeout(r, ms));
  let n = 0;
  // the answer, null when ESPN has nothing (400 / 404), or undefined when it couldn't be reached
  const get = async url => {
    for (let a = 0; a < 3; a++) {
      await sleep(250); n++;
      try { const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(20000) }); if (r.ok) return await r.json(); if (r.status === 400 || r.status === 404) return null; } catch {}
      await sleep(2000 * (a + 1));
    }
    return undefined;
  };
  let prev = null; try { prev = JSON.parse(fs.readFileSync(prevFile, 'utf8')); } catch {}
  const { out, kept, failed, total } = await build(JSON.parse(fs.readFileSync(snapFile, 'utf8')), prev, get);
  if (total && failed > total / 3) { console.error(`too many failures (${failed} of ${total} teams) – keeping the previous file`); process.exit(1); }
  fs.writeFileSync(outFile, JSON.stringify(out));
  console.log(`Saved ${Object.keys(out.t).length} of ${total} teams (${kept} kept from last time, ${failed} failed) with ${n} requests.`);
}
