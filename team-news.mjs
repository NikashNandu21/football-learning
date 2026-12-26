// 🩹 Who is missing: for every match in the next few days, the players who are banned, injured or no longer in the squad.
// There is no free official injury list for all these leagues, so it is put together from ESPN's match data and stories:
//   ban  – sent off in an earlier match of the same kind of competition. A second yellow is one match; a straight red is
//          followed for up to three, and ends as soon as the player is back in a matchday squad.
//          Also a player who collected five yellow cards in a league that bans for that (see bookedOut).
//   inj  – named as injured or ruled out in a story from the last 7 days, and not in a squad since that story.
//   doubt – named as a doubt in a story, same rule.
//   out  – a regular starter who wasn't in the matchday squad for the last two matches or more (no reason given).
// Finished matches are read once and kept on the "teamnews" branch, so after the first run only new ones are requested.
// Usage: node team-news.mjs <snapshot.json> <index.html> <folder>  →  <folder>/news.json (read by the site)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const DAY = 864e5, AHEAD = 5 * DAY, KEEP = 45 * DAY, PER_TEAM = 7, MAX_NEW = 600;
export const compType = lg => /^(uefa|caf|afc)\./.test(lg) ? 'continental' : lg.startsWith('eng.') ? 'domestic' : /\.\d$/.test(lg) ? 'league' : 'cup';
const stat = (p, k) => { const s = (p.stats || []).find(x => x.abbreviation === k); return s ? +(s.value ?? s.displayValue) || 0 : 0; };

// one finished match, cut down to who was in each squad: { d, lg, t: { team: { xi, sub, red: { player: 1 (second yellow) | 3 (straight) } } } }
export function slimMatch(s, g, people) {
  const out = { d: g.d, lg: g.lg, t: {} };
  // a booking earlier in the same match, or an event that says so, makes a red card a second yellow
  const events = (s?.keyEvents || []).map(k => [k.type?.text || '', (k.participants || k.athletesInvolved || []).map(x => x.athlete?.id || x.id)[0]]);
  const second = id => events.some(([t, a]) => a === id && /yellow/i.test(t));
  for (const r of s?.rosters || []) {
    const id = r.team?.id, list = (r.roster || []).filter(p => p.athlete?.id);
    if (!id || !list.some(p => p.starter)) continue;
    const t = out.t[id] = { xi: [], sub: [], red: {} };
    for (const p of list) {
      const a = p.athlete, pos = p.position?.abbreviation || '';
      t[p.starter ? 'xi' : 'sub'].push(a.id);
      if (stat(p, 'RC') > 0) t.red[a.id] = stat(p, 'YC') > 0 || second(a.id) ? 1 : 3;
      if (!people[a.id] || (pos && pos !== 'SUB')) people[a.id] = [a.displayName || a.fullName || '', pos === 'SUB' ? people[a.id]?.[1] || '' : pos, a.lastName || ''];
    }
  }
  return out;
}
// each side's top scorer and main creator this season, from an upcoming match's page: { team: [scorer, creator] }
export function keyPlayers(s, people) {
  const out = {};
  for (const x of s?.leaders || []) {
    const top = rx => { const a = (x.leaders || []).find(l => rx.test(l.name || ''))?.leaders?.[0]?.athlete; if (!a?.id) return null; people[a.id] ??= [a.displayName || a.fullName || '', '', a.lastName || '']; return a.id; };
    if (x.team?.id) out[x.team.id] = [top(/goal/i), top(/assist/i)];
  }
  return out;
}

// a ban for collecting yellow cards: how many matches the booking in this league costs, or 0. nth = the player's nth yellow
// of the season, played = how many league matches the team had played by then. Checked on real squads in November and
// December 2026: after a fifth yellow the player was gone from the next squad in 73 of 82 cases (Premier League, League One,
// League Two, Portugal, Belgium, Serie B), against 29 of 382 after a third or fourth.
export function bookedOut(lg, nth, played) {
  if (/^eng\.[1-4]$/.test(lg)) return nth === 5 && played <= 19 ? 1 : nth === 10 && played <= (lg === 'eng.1' ? 32 : 37) ? 2 : 0;
  if (/^(esp|ger|ita|fra)\.[12]$/.test(lg)) return nth === 5 || nth === 10 ? 1 : 0;
  return /^(por|bel)\.1$/.test(lg) && nth === 5 ? 1 : 0;
}

const ABOUT = /injur|ruled out|sidelin|hamstring|knee|ankle|groin|calf|thigh|muscle|doubt|surgery|operation|suspen|\bban\b|banned|concussion|illness|\bknock\b|out for|(will|set to|to) miss|unavailable/i;
const OUT = /ruled out|out for|surgery|operation|sidelin|long-term|torn|ruptur|fractur|broken|(will|set to|to) miss|unavailable|injured|injury blow|suspended|banned/i;
const BACK = /return(s|ed|ing)? (from|to)|back (in|from) |fit again|available again|back in training|nears? return|rescind|overturn|cleared to play|ban (lifted|cancelled|quashed)|shrugs? off/i;
const NOT_ABOUT = /miss(es|ed)? (a |the |his |from )?(penalt|spot|chance|sitter)/i;
// what the stories say about a player: null, or { kind, at, txt }
export function storyOf(name, last, teamNames, stories) {
  const word = n => new RegExp(`(?<![\\p{L}\\p{N}])${n.toLowerCase().replace(/[^\p{L}\p{N} '-]/gu, '.')}(?![\\p{L}\\p{N}])`, 'u'); // whole names only
  const full = name.includes(' ') ? word(name) : null, short = last.length >= 5 ? word(last) : null;
  for (const a of stories) {
    const txt = `${a.headline}. ${a.desc}`, low = txt.toLowerCase();
    const byLast = !!short && short.test(low) && teamNames.some(n => low.includes(n));
    if (!full?.test(low) && !byLast) continue;
    const said = txt.split(/(?<=[.!?])\s+|\n/).filter(x => { const y = x.toLowerCase(); return (full?.test(y) || (byLast && short.test(y))) && ABOUT.test(x) && !NOT_ABOUT.test(x); }).join(' ');
    if (!said) continue;
    if (BACK.test(said)) return null; // the newest story decides
    return { kind: OUT.test(said) ? 'inj' : 'doubt', at: a.at, txt: a.headline };
  }
  return null;
}

// before: how many matches of the same kind the team still plays before this one (a ban can be served there)
// games: that team's earlier matches with a known squad, newest first. Returns [{ id, kind, txt, reg, key }]
export function missing(team, fixture, games, people, stories, teamNames, key = [], booked = {}, before = 0) {
  const sq = games.map(g => ({ ...g.t[team], d: g.d, lg: g.lg })), out = new Map();
  if (!sq.length) return [];
  const inSquad = (g, id) => g.xi.includes(id) || g.sub.includes(id);
  const ids = new Set(sq.flatMap(g => [...g.xi, ...g.sub]));
  const seenIdx = id => sq.findIndex(g => inSquad(g, id)); // how many matches ago the player was last in a squad
  const regular = id => { const k = seenIdx(id), before = sq.slice(k); return before.length >= 3 && before.filter(g => g.xi.includes(id)).length / before.length >= 0.6; };
  const add = (id, kind, txt, at) => { if (!out.has(id)) out.set(id, { id, kind, txt, at, // at: when it became known
     reg: regular(id) ? 1 : 0, key: key[0] === id ? 'scorer' : key[1] === id ? 'creator' : '' }); };
  const type = compType(fixture.lg);
  sq.forEach((g, i) => { for (const [id, len] of Object.entries(g.red)) {
    if (compType(g.lg) !== type || out.has(id)) continue;
    const later = sq.slice(0, i), served = later.filter(x => compType(x.lg) === type).length;
    if (served + before >= len || later.some(x => compType(x.lg) === type && inSquad(x, id))) continue;
    // after one missed match the ban may be over (it can be one to three), so that only counts as a doubt
    if (before && served + before < 3) add(id, 'doubt', 'sent off lately – may be back by then', g.d);
    else if (served) add(id, served > 1 ? 'out' : 'doubt', served > 1 ? `sent off ${i + 1} matches ago, not back yet` : `sent off ${i + 1} matches ago and missed the match since – may be back`, g.d);
    else add(id, 'ban', len === 1 ? 'sent off for a second yellow in the last match' : 'sent off in the last match', g.d);
  } });
  // booked: { player: { at, len, nth, later (league matches played since) } }
  for (const [id, b] of Object.entries(booked)) if (ids.has(id) && b.later + before < b.len) add(id, 'ban', `${b.nth} yellow cards this season – suspended`, b.at);
  for (const id of ids) {
    if (out.has(id)) continue;
    const k = seenIdx(id), [name, , last] = people[id] || [];
    if (!name) continue;
    const st = storyOf(name, last || '', teamNames, stories);
    if (st && st.at > sq[k].d) { add(id, st.kind, st.txt, st.at); continue; }
    if (k >= 2 && regular(id) && sq[0].d - sq[k].d < 40 * DAY) add(id, 'out', `not in the squad for the last ${k} matches`, sq[k - 1].d);
  }
  const rank = { ban: 0, inj: 1, out: 2, doubt: 3 };
  return [...out.values()].sort((a, b) => (b.key ? 1 : 0) - (a.key ? 1 : 0) || b.reg - a.reg || rank[a.kind] - rank[b.kind]);
}

async function main() {
  const [snapFile, page, dir] = process.argv.slice(2), now = Date.now();
  const read = (f, d) => fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : d, file = f => path.join(dir, f);
  const html = fs.readFileSync(page, 'utf8'), snap = read(snapFile);
  const NUM = Object.fromEntries([...html.match(/const LG_NUM = \{([^}]+)\}/)[1].matchAll(/'([\w.]+)': (\d+)/g)].map(m => [m[2], m[1]]));
  const BASE = process.env.ESPN_BASE || 'https://site.api.espn.com/apis', sleep = ms => new Promise(r => setTimeout(r, ms));
  let asked = 0, row = 0;
  async function get(url) {
    if (row >= 8) return null; // refused several times in a row: stop asking, carry on next time
    for (let a = 0; a < 2; a++) {
      asked++; await sleep(process.env.ESPN_BASE ? 0 : 250);
      try { const r = await fetch(url, { headers: { 'user-agent': 'Mozilla/5.0' } }); if (r.ok) { const j = await r.json(); row = 0; return j; } if (r.status === 400 || r.status === 404) return {}; } catch {}
      await sleep(process.env.ESPN_BASE ? 0 : 3000);
    }
    row++; return null;
  }
  fs.mkdirSync(dir, { recursive: true });
  const saved = read(file('squads.json'), {}), squads = saved.v === 2 ? saved : { v: 2, days: [], games: {}, people: {}, key: {} }, { games, people, key } = squads;
  const days = new Set(squads.days);
  // yellow cards of the whole season, from the same daily lists: { match: { d, lg, y: [players] } }
  const oldCards = read(file('cards.json'), {}), cards = oldCards.v === 2 ? oldCards : { v: 2, days: [], m: {} }, cardDays = new Set(cards.days), Y = new Date(now), season = Date.UTC(Y.getUTCFullYear() - (Y.getUTCMonth() < 6 ? 1 : 0), 6, 20);

  // 1) which matches have been played (one list per day)
  const ymd = t => new Date(t).toISOString().slice(0, 10);
  for (let t = Math.min(season, now - KEEP); t <= now + 36e5; t += DAY) {
    const d = ymd(t); if (cardDays.has(d) && (days.has(d) || t < now - KEEP) && t < now - 2.5 * DAY) continue;
    const j = await get(`${BASE}/site/v2/sports/soccer/all/scoreboard?dates=${d.replace(/-/g, '')}&limit=900`);
    if (!j?.events) continue;
    for (const e of j.events) {
      const lg = NUM[(e.uid || '').match(/l:(\d+)/)?.[1]], c = e.competitions?.[0], st = (e.status || c?.status)?.type;
      if (!lg || !st?.completed || /postpon|cancel|abandon/i.test(st.name || '')) continue;
      const y = [...new Set((c.details || []).filter(x => x.yellowCard && !x.redCard).map(x => x.athletesInvolved?.[0]?.id).filter(Boolean))];
      const off = new Set((c.details || []).filter(x => x.redCard).map(x => x.athletesInvolved?.[0]?.id)); // a second yellow counts as a red, not as two bookings
      if (t >= season) cards.m[e.id] = { d: Date.parse(e.date), lg, t: (c.competitors || []).map(x => x.team?.id), y: y.filter(id => !off.has(id)) };
      if (t >= now - KEEP) games[e.id] ??= { d: Date.parse(e.date), lg, ids: (c.competitors || []).map(x => x.team?.id) };
    }
    days.add(d); cardDays.add(d);
  }
  for (const [id, g] of Object.entries(games)) if (g.d < now - KEEP) delete games[id];
  for (const [id, m] of Object.entries(cards.m)) if (m.d < season) delete cards.m[id];
  cards.days = [...cardDays].filter(d => d >= ymd(season)).sort();
  fs.writeFileSync(file('cards.json'), JSON.stringify(cards));
  squads.days = [...days].filter(d => d >= ymd(now - KEEP)).sort();

  // 2) the last few squads of every team that plays soon, the nearest kick-offs first
  const fixtures = Object.entries(snap.fixtures).flatMap(([lg, evs]) => evs.map(e => ({ id: e.id, lg, ko: Date.parse(e.date), t: ['home', 'away'].map(s => e.competitions?.[0]?.competitors?.find(c => c.homeAway === s)?.team) })))
    .filter(f => f.ko > now && f.ko < now + AHEAD && f.t.every(t => t?.id)).sort((a, b) => a.ko - b.ko);
  const byTeam = {};
  for (const [id, g] of Object.entries(games)) for (const t of g.ids) (byTeam[t] ??= []).push([id, g]);
  for (const l of Object.values(byTeam)) l.sort((a, b) => b[1].d - a[1].d);
  const teams = [...new Set(fixtures.flatMap(f => f.t.map(t => t.id)))], todo = [];
  for (let k = 0; k < PER_TEAM; k++) for (const t of teams) { const x = byTeam[t]?.[k]; if (x && !x[1].t && !todo.includes(x[0])) todo.push(x[0]); }
  const work = todo.slice(0, MAX_NEW);
  const one = async () => { while (work.length && row < 8) { const id = work.shift(), s = await get(`${BASE}/site/v2/sports/soccer/${games[id].lg}/summary?event=${id}`); if (s) { const m = slimMatch(s, games[id], people); games[id].t = m.t; } } };
  await Promise.all([one(), one()]);

  // the top scorer and creator of each team, looked up again every three days
  for (const f of fixtures) {
    if (f.t.every(t => now - (key[t.id]?.at || 0) < 3 * DAY)) continue;
    const s = await get(`${BASE}/site/v2/sports/soccer/${f.lg}/summary?event=${f.id}`); if (!s) continue;
    const k = keyPlayers(s, people);
    for (const t of f.t) if (k[t.id]?.some(Boolean) || !key[t.id]) key[t.id] = { at: now, ids: k[t.id] || [] }; else key[t.id].at = now;
  }

  // 3) injury stories of the leagues that play soon
  const stories = {};
  for (const lg of new Set(fixtures.map(f => f.lg))) {
    const j = await get(`${BASE}/site/v2/sports/soccer/${lg}/news?limit=40`);
    stories[lg] = (j?.articles || []).map(a => ({ headline: a.headline || '', desc: a.description || '', at: Date.parse(a.published) })).filter(a => a.headline && now - a.at < 7 * DAY).sort((a, b) => b.at - a.at);
  }

  // league bookings, team by team: when a player's latest one brought a ban
  const lgGames = {};
  for (const m of Object.values(cards.m)) if (compType(m.lg) !== 'cup' && /\.\d$/.test(m.lg)) for (const t of m.t) (lgGames[t + '|' + m.lg] ??= []).push(m);
  for (const l of Object.values(lgGames)) l.sort((a, b) => a.d - b.d);
  const bookedOf = (team, lg) => {
    const l = lgGames[team + '|' + lg] || [], n = {}, out = {};
    l.forEach((m, i) => { for (const id of m.y) { n[id] = (n[id] || 0) + 1; const len = bookedOut(lg, n[id], i + 1); if (len) out[id] = { at: m.d, len, nth: n[id], later: l.length - i - 1 }; } });
    return out;
  };

  // 4) who is missing, match by match
  const matches = {};
  for (const f of fixtures) {
    const side = t => {
      const known = (byTeam[t.id] || []).map(x => x[1]).filter(g => g.t?.[t.id] && g.d < f.ko).slice(0, PER_TEAM);
      const home = known.find(g => /\.\d$/.test(g.lg))?.lg, news = [...(stories[f.lg] || []), ...(home && home !== f.lg ? stories[home] || [] : [])].sort((a, b) => b.at - a.at);
      const names = [t.shortDisplayName, t.displayName, t.name].filter(n => n?.length > 3).map(n => n.toLowerCase());
      return { n: known.length, out: missing(t.id, f, known, people, news, names, key[t.id]?.ids, bookedOf(t.id, f.lg), fixtures.filter(x => x.ko < f.ko && compType(x.lg) === compType(f.lg) && x.t.some(y => y.id === t.id)).length).map(x => ({ p: people[x.id][0], pos: people[x.id][1], kind: x.kind, txt: x.txt, at: new Date(x.at).toISOString(), reg: x.reg, ...(x.key ? { key: x.key } : {}) })).slice(0, 12) };
    };
    matches[f.id] = { h: side(f.t[0]), a: side(f.t[1]) };
  }
  const covered = Object.values(matches).filter(m => m.h.n && m.a.n).length;
  if (fixtures.length && !covered) throw new Error('no squads could be read – the previous file stays');
  // players nobody needs any more are dropped
  const used = new Set(Object.values(games).flatMap(g => Object.values(g.t || {}).flatMap(t => [...t.xi, ...t.sub])).concat(Object.values(key).flatMap(k => k.ids)));
  for (const id of Object.keys(people)) if (!used.has(id)) delete people[id];
  fs.writeFileSync(file('squads.json'), JSON.stringify(squads));
  fs.writeFileSync(file('news.json'), JSON.stringify({ v: 1, at: new Date(now).toISOString(), matches }));
  const all = Object.values(matches).flatMap(m => [...m.h.out, ...m.a.out]), cnt = k => all.filter(x => x.kind === k).length;
  console.log(`${fixtures.length} matches, ${covered} with both squads known: ${cnt('ban')} bans, ${cnt('inj')} injuries, ${cnt('out')} regulars missing, ${cnt('doubt')} doubts. ${asked} requests, ${Math.max(0, todo.length - MAX_NEW)} matches left for next time.`);
}
if (import.meta.url === pathToFileURL(process.argv[1]).href) await main();
