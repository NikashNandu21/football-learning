// 🔎 Why a price moved: for every match whose price moved, look for team news that came out before the move and write it down
// with links. Everything is free, needs no key and no person:
//   Fantasy Premier League – every injury and ban in the Premier League, with the date it was reported
//   EFL Fantasy            – the same for the Championship, League One and League Two
//   Wikipedia              – the "managerial changes" table of each league (sacked, resigned, who took over)
//   BBC Sport news feeds   – one per club (England, Scotland and the biggest clubs abroad): the club's latest stories, in one sentence each
//   "teamnews" branch      – sent-off players and regulars missing from the squad, for every league
// The list is made from scratch each time, so an old reason disappears by itself.
// A source can't say WHY a bookmaker changed a price, only what was known by then. So a reason is never called certain.
// Usage: node why.mjs <now.json> <snapshot.json> <news.json> <squads.json> <out.json>
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const DAY = 864e5, DAY_MIN = 0.03, OPEN_MIN = 0.04; // a little lower than on the site, which also sees the price of this minute
const UA = { 'user-agent': 'football-learning/1.0 (GitHub Actions; personal project)' };
const FPL = ['Fantasy Premier League: injuries and bans', 'https://fantasy.premierleague.com/the-scout/player-news'];
const EFL = ['EFL Fantasy: injuries and bans', 'https://fantasy.efl.com/'];
const WIKI = { 'eng.1': 'Premier League', 'eng.2': 'EFL Championship', 'eng.3': 'EFL League One', 'eng.4': 'EFL League Two', 'sco.1': 'Scottish Premiership', 'sco.2': 'Scottish Championship',
  'esp.1': 'La Liga', 'esp.2': 'Segunda División', 'ger.1': 'Bundesliga', 'ger.2': '2. Bundesliga', 'ita.1': 'Serie A', 'ita.2': 'Serie B', 'fra.1': 'Ligue 1', 'fra.2': 'Ligue 2',
  'por.1': 'Primeira Liga', 'ned.1': 'Eredivisie', 'bel.1': 'Belgian Pro League', 'tur.1': 'Süper Lig', 'aus.1': 'A-League Men', 'ksa.1': 'Saudi Pro League' };

// ---- names ----
export const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ø/gi, 'o').replace(/ł/gi, 'l').replace(/ı/g, 'i').toLowerCase().replace(/&/g, ' and ').replace(/[.'’]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
const teamKey = s => norm(s).replace(/\b(fc|afc|cf|sc|ac|as|rc|cd|ud|sd|calcio|football club)\b/g, ' ').replace(/\bmilton keynes\b/, 'mk').replace(/\bnottm\b/, 'nottingham').replace(/\bspurs\b/, 'tottenham').replace(/\bman (city|utd|united)\b/, 'manchester $1').replace(/\butd\b/, 'united').replace(/\s+/g, ' ').trim();
// is this the same club? "Leeds" and "Leeds United" are, "Dundee" and "Dundee United" aren't (all: every club it could be)
export function sameTeam(name, all) {
  const k = teamKey(name), keys = all.map(teamKey), exact = keys.indexOf(k);
  if (!k) return -1;
  if (exact >= 0) return exact;
  const part = (a, b) => (' ' + a + ' ').startsWith(' ' + b + ' ') || (' ' + a + ' ').endsWith(' ' + b + ' ');
  const hit = keys.map((x, i) => x && (part(x, k) || part(k, x)) ? i : -1).filter(i => i >= 0);
  return hit.length === 1 ? hit[0] : -1;
}
export function samePlayer(a, b) {
  const x = norm(a).split(' '), y = norm(b).split(' ');
  if (x.join(' ') === y.join(' ')) return true;
  return x[0][0] === y[0][0] && (x.at(-1) === y.at(-1) || (x.length > 1 && y.includes(x.at(-1))) || (y.length > 1 && x.includes(y.at(-1)))) && x.at(-1).length > 2;
}
const slug = n => norm(n).replace(/ /g, '-');
const when = t => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', timeZone: 'Europe/London' });
const list = a => a.length < 2 ? a.join('') : a.slice(0, -1).join(', ') + ' and ' + a.at(-1);

// ---- the price ----
const prob = a => a == null || !isFinite(a) || !a ? null : a < 0 ? -a / (100 - a) : 100 / (100 + +a);
const fair = p => p.some(x => x == null) ? null : p.map(x => x / p.reduce((s, y) => s + y, 0));
const point = (t, a) => { const r = fair(a.slice(0, 3).map(prob)), g = fair([prob(a[4]), prob(a[5])]); return { t, l: a[3], v: { H: r?.[0], D: r?.[1], A: r?.[2], O: g?.[0], U: g?.[1] } }; };
// which way it moved: { side, dp, from (when the price it is compared with was seen), last (when it last changed) }, or null
export function moveOf(m, now) {
  const pts = [m.open && point(0, m.open), ...(m.p || []).map(p => point(p[0] * 1000, p.slice(1)))].filter(Boolean), end = pts.at(-1);
  if (pts.length < 2 || !end.t) return null;
  const first = pts.find(p => p.t).t, day = pts.filter(p => p.t && p.t <= now - DAY).at(-1), out = [];
  for (const side of 'HDAOU') for (const [was, min, sharp] of [[day, DAY_MIN, 0.04], [pts[0], OPEN_MIN, 0.05]]) {
    if (!was || was === end || was.v[side] == null || end.v[side] == null || ('OU'.includes(side) && was.l !== end.l)) continue;
    const dp = end.v[side] - was.v[side];
    // the day before is told apart from "since it opened": then the news of the week before the first price we saw counts too
    if (dp >= min) out.push({ side, dp, sharp: dp >= sharp, from: was === day ? was.t : first - 7 * DAY, last: end.t });
  }
  // the same choice as the site: a sharp move in the result comes before one in the goals
  const best = l => l.sort((a, b) => b.dp - a.dp)[0];
  return best(out.filter(x => x.sharp && 'HDA'.includes(x.side))) || best(out.filter(x => x.sharp)) || best(out) || null;
}

// ---- Wikipedia: [{ team, out, how, at, inn, inAt }] ----
export function managerChanges(wikitext) {
  const i = wikitext.search(/^=+ *Managerial changes *=+ *$/m), start = i < 0 ? -1 : wikitext.indexOf('{|', i);
  if (start < 0) return [];
  let table = wikitext.slice(start, wikitext.indexOf('\n|}', start) + 1 || undefined);
  table = table.replace(/<!--[\s\S]*?-->/g, '').replace(/<ref[^>]*\/>/g, '').replace(/<ref[\s\S]*?<\/ref>/g, '');
  while (/\{\{[^{}]*\}\}/.test(table)) table = table.replace(/\{\{([^{}]*)\}\}/g, (_, x) => { const a = x.split('|').map(y => y.trim()); return /^(dts|sort|sortname|nowrap|small|start date|abbr)$/i.test(a[0]) ? (/^abbr$/i.test(a[0]) ? a.slice(1, 2) : a.slice(/^sort$/i.test(a[0]) ? 2 : 1)).filter(y => !y.includes('=')).join(' ') : ''; });
  const clean = s => s.replace(/\[\[(?:[^\]|]*\|)?([^\]]*)\]\]/g, '$1').replace(/<[^>]+>/g, ' ').replace(/'{2,}/g, '').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
  const rows = [], carry = [];
  let head = null;
  for (const part of table.split(/\n\|-[^\n]*/)) {
    const cells = [];
    // links hold a "|" too: hide it while the cells are told apart
    const text = part.replace(/\[\[[^\]]*\]\]/g, x => x.replace(/\|/g, '\u0001'));
    for (const line of text.split(/\n(?=[|!])/)) {
      if (!/^[|!]/.test(line) || /^\|[}+]/.test(line)) continue;
      for (const c of line.slice(1).split(line[0] === '!' ? /!!|\|\|/ : /\|\|/)) {
        const m = c.match(/^([^|]*?\b(?:rowspan|colspan|data-sort-value|style|align|scope|class|bgcolor)\b[^|]*)\|([\s\S]*)$/i);
        cells.push({ h: line[0] === '!', v: clean((m ? m[2] : c).replace(/\u0001/g, '|')), n: +(m?.[1].match(/rowspan\s*=\s*"?(\d+)/i)?.[1] || 1), w: +(m?.[1].match(/colspan\s*=\s*"?(\d+)/i)?.[1] || 1) });
      }
    }
    if (!cells.length) continue;
    const row = [], title = cells.every(x => x.h);
    for (let c = 0; cells.length || carry[c]?.n > 0; c++) {
      if (carry[c]?.n > 0) { row[c] = carry[c].v; carry[c].n--; continue; }
      const x = cells.shift();
      for (let k = 0; k < x.w; k++) { row[c + k] = x.v; carry[c + k] = { v: x.v, n: x.n - 1 }; }
      c += x.w - 1;
    }
    if (title && !rows.length) head = row.map((h, c) => `${head?.[c] || ''} ${h}`.toLowerCase().trim()); else rows.push(row); // the column titles can take two rows
  }
  const col = rx => (head || []).findIndex(h => rx.test(h)), C = { team: col(/team|club/), out: col(/outgoing/), how: col(/manner|reason/), at: col(/vacancy|date of departure|departure date|exit date/), inn: col(/incoming|replaced|new /), inAt: col(/appoint|incoming date/) };
  if (C.team < 0 || C.out < 0 || C.at < 0) return [];
  const who = s => { const m = String(s || '').match(/^(.+?) \([^)]*\) (.+)$/); return m && m[2].split(' ').some(w => m[1].includes(w)) ? m[2] : s || ''; }; // "Name (footballer) Name" → "Name"
  const date = s => { const d = String(s || '').match(/\d{1,2} [A-Z][a-z]+ \d{4}/); return d ? Date.parse(d[0] + ' UTC') : null; };
  return rows.map(r => ({ team: r[C.team], out: who(r[C.out]), how: r[C.how] || '', at: date(r[C.at]), inn: /[a-z]/i.test(r[C.inn] || '') && !/^(tbd|tba|vacant)/i.test(r[C.inn]) ? who(r[C.inn]) : '', inAt: date(r[C.inAt]) })).filter(r => r.team && r.out && r.at);
}

// ---- injuries and bans ----
// "Hamstring injury - Expected back 2 Jan" → { what: 'hamstring injury', back: time or null }
export function readFpl(news, now) {
  const [what, rest = ''] = news.split(/ - /), d = news.match(/(?:back|until) (\d{1,2} [A-Z][a-z]{2})/);
  let back = null;
  if (d) { const y = new Date(now).getUTCFullYear(); back = [y - 1, y, y + 1].map(x => Date.parse(`${d[1]} ${x} UTC`)).sort((a, b) => Math.abs(a - now) - Math.abs(b - now))[0]; }
  return { what: /^suspended/i.test(what) ? 'suspended' : /unspecified/i.test(what) ? 'injured (the club has not said how)' : what.trim().toLowerCase(), back, chance: +(rest.match(/(\d+)% chance/)?.[1] || 0) };
}
const POS = { 1: 'goalkeeper', 2: 'defender', 3: 'midfielder', 4: 'forward', GK: 'goalkeeper', DEF: 'defender', MID: 'midfielder', FWD: 'forward' };
const espnPos = p => !p ? '' : /^G/.test(p) ? 'goalkeeper' : /^(CD|CB|LB|RB|D|LWB|RWB|SW)/.test(p) ? 'defender' : /^(F|CF|ST|S|LW|RW|LF|RF)\b/.test(p) ? 'forward' : 'midfielder';

export function fplTeams(j, now) {
  const out = {};
  for (const t of j.teams) {
    const all = j.elements.filter(p => p.team === t.id && p.status !== 'u'), top = Math.max(1, ...all.map(p => p.minutes));
    out[t.name] = { src: FPL, players: all.map(p => {
      const first = p.first_name.split(' ')[0], name = `${p.first_name} ${p.second_name}`.split(' ').length > 3 ? `${first} ${p.second_name.split(' ')[0]}` : `${p.first_name} ${p.second_name}`;
      const o = { p: name, pos: POS[p.element_type] || '', main: p.minutes >= top * 0.45 };
      if (p.news && 'isd'.includes(p.status)) { const n = readFpl(p.news, now); Object.assign(o, { kind: p.status === 's' ? 'ban' : p.status === 'i' ? 'inj' : 'doubt', at: Date.parse(p.news_added) || null, ...n }); }
      return o;
    }) };
  }
  return out;
}
export function eflTeams(players, squads) {
  const out = {};
  for (const t of squads) {
    const all = players.filter(p => p.squadId === t.id && p.status !== 'eliminated'), top = Math.max(1, ...all.map(p => p.appearances));
    out[t.name] = { src: EFL, players: all.map(p => {
      const o = { p: `${p.firstName} ${p.lastName}`, pos: POS[p.position] || '', main: p.appearances >= top * 0.5 }, i = p.injuryDetails, s = p.suspensionDetails, day = d => d ? Date.parse(d) || null : null;
      if (p.status === 'injured') { const w = String(i?.type || '').toLowerCase().replace(/\bacl\b/, 'cruciate ligament (ACL)').replace(/\bmcl\b/, 'knee ligament (MCL)');
        Object.assign(o, { kind: /questionable|doubt/i.test(i?.status) ? 'doubt' : 'inj', at: day(i?.startDate), back: day(i?.expectedEndDate), what: !w || w === 'unknown' ? 'injured (the club has not said how)' : /injur|broken|rupture|illness|concussion|knock/.test(w) ? w : `${w} injury` }); }
      if (p.status === 'suspended') Object.assign(o, { kind: 'ban', at: day(s?.startDate), back: day(s?.endDate), what: 'suspended', why: /yellow/i.test(s?.description) ? 'too many yellow cards' : /red/i.test(s?.description) ? `red card${s.matches > 1 ? `, ${s.matches}-match ban` : ''}` : '' });
      return o;
    }) };
  }
  return out;
}

// ---- BBC: the club's stories ----
const unxml = s => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1').replace(/&(lt|gt|quot|apos|#39|#x27);/g, (_, x) => ({ lt: '<', gt: '>', quot: '"', apos: "'" }[x] || "'")).replace(/&amp;/g, '&').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
export function readFeed(xml) {
  const tag = (x, t) => unxml(x.match(new RegExp(`<${t}[^>]*>([\\s\\S]*?)</${t}>`))?.[1] || '');
  return [...xml.matchAll(/<item>([\s\S]*?)<\/item>/g)].map(([, x]) => ({ title: tag(x, 'title'), desc: tag(x, 'description'), url: tag(x, 'link').split('?')[0], at: Date.parse(tag(x, 'pubDate')) })).filter(a => a.title && a.at && /^https:\/\/www\.bbc\.(co\.uk|com)\//.test(a.url));
}
const HURT = /injur|ruled out|sidelin|hamstring|knee|ankle|groin|calf|thigh|surgery|operation|suspen|\bban(ned)?\b|concussion|illness|fractur|broken|ruptur|torn|(will|set to|to) miss|out (for|until)|sent off|red card/i;
const BACK = /return(s|ed|ing)? (from|to)|back (in|from) |fit again|available again|nears? return|rescind|overturn|ban (lifted|quashed)|successful appeal/i;
// the newest story that says how this player got hurt or banned
export function storyAbout(player, stories, now) {
  const n = norm(player).split(' '), full = n.join(' '), last = n.at(-1);
  for (const s of stories) {
    if (now - s.at > 60 * DAY) break;
    if (s.url.includes('/videos/')) continue;
    const t = norm(`${s.title}. ${s.desc}`), has = x => (' ' + t + ' ').includes(' ' + x + ' ');
    if (!(has(full) || (has(n[0]) && last.length > 3 && has(last)))) continue;
    if (BACK.test(`${s.title}. ${s.desc}`)) return null;
    if (HURT.test(`${s.title}. ${s.desc}`)) return s;
  }
  return null;
}

// the players of a club from the matchday squads the "teamnews" job keeps: [{ p, pos, main, seen (last time in a squad) }]
export function squadOf(sq, team) {
  const games = Object.values(sq?.games || {}).filter(g => g.t?.[team]).sort((a, b) => b.d - a.d), by = {};
  for (const g of games) for (const k of ['xi', 'sub']) for (const id of g.t[team][k]) { const x = by[id] ??= { seen: g.d, xi: 0, n: 0 }; x.n++; if (k === 'xi') x.xi++; }
  return Object.entries(by).filter(([id]) => sq.people?.[id]).map(([id, x]) => ({ p: sq.people[id][0], pos: sq.people[id][1], seen: x.seen, main: x.xi >= 2 && x.xi / x.n >= 0.5 }));
}

// ---- one side of a match: everything known to be wrong with it ----
export function sideNews({ name, ko, cup, fantasy, squad = [], tn, changes, stories, now }) {
  const out = [], off = [];
  // manager
  const ch = changes.filter(c => c.at <= now && now - Math.max(c.at, c.inAt && c.inAt <= now ? c.inAt : 0) < 21 * DAY).sort((a, b) => b.at - a.at)[0];
  // the story that tells it, best with the news in its headline and written rather than filmed
  const tells = s => { const last = norm(ch.out).split(' ').at(-1), t = norm(s.title); return !t.includes(last) && !norm(s.desc).includes(last) ? 0 : (/\b(sack(s|ed)?|leaves?|left|departs?|part|parts|resigns?|quits?|appoint(s|ed)?)\b/.test(t) ? 4 : 0) + (t.includes(last) ? 2 : 0) + (s.url.includes('/videos/') ? 0 : 1); };
  const bossStory = ch && stories.filter(s => Math.abs(s.at - ch.at) < 3 * DAY && tells(s) >= 5).sort((a, b) => tells(b) - tells(a) || a.at - b.at)[0];
  if (ch && now - ch.at < 21 * DAY) {
    const how = /leave|absence|medical|illness/i.test(ch.how) ? `${ch.out} has been away since ${when(ch.at)} (${ch.how.toLowerCase()})` : /sack|dismiss|terminat/i.test(ch.how) ? `They sacked ${ch.out} on ${when(ch.at)}` : /resign|step/i.test(ch.how) ? `${ch.out} resigned on ${when(ch.at)}` : /mutual/i.test(ch.how) ? `${ch.out} left by agreement on ${when(ch.at)}` : /interim|caretaker/i.test(ch.how) ? '' : /sign/i.test(ch.how) ? `${ch.out} left on ${when(ch.at)} (${ch.how[0].toLowerCase()}${ch.how.slice(1)})` : `${ch.out} left on ${when(ch.at)}`;
    const next = ch.inn && ch.inn !== ch.out ? ch.inAt && ch.inAt > now ? ` ${ch.inn} takes over on ${when(ch.inAt)}.` : ` ${ch.inn.replace(/ \((caretaker|interim)\)/i, '')} took over${ch.inAt ? ` on ${when(ch.inAt)}` : ''}.` : '';
    out.push({ boss: 1, at: ch.at, rank: 5, txt: `${name} ${!next || ch.inAt > now ? 'have no permanent manager' : /caretaker|interim/i.test(ch.inn) ? 'have a temporary manager' : 'have a new manager'}.${how ? ` ${how}.` : ''}${next}`, line: bossStory ? `BBC: “${bossStory.desc || bossStory.title}”` : '', src: bossStory ? ['BBC Sport: ' + bossStory.title, bossStory.url] : ['Wikipedia: managerial changes', ch.page] });
  }
  const add = (o, src) => {
    const s = storyAbout(o.p, stories, now), fresh = s && (!o.at || Math.abs(s.at - o.at) < 30 * DAY) ? s : null;
    const back = o.back && o.kind !== 'ban' ? `, expected back ${when(o.back)}` : '', extra = o.why ? ` (${o.why})` : '';
    const what = o.kind === 'doubt' ? `a doubt, ${o.what}` : o.what;
    out.push({ ...o, sure: o.kind !== 'doubt', rank: (o.kind === 'doubt' ? 0.5 : 1) * (o.key ? 3 : o.pos === 'goalkeeper' && o.main ? 2.5 : o.main ? 2 : 1), short: `${o.p} (${o.what.replace(/ \(the club.*\)|, no reason given| – may be back.*/g, '')}${o.why ? `, ${o.why}` : ''})`,
      line: `${name} – ${o.p}${o.pos ? ` (${o.pos}${o.key ? `, top ${o.key}` : ''})` : ''}: ${what}${extra}${back}${o.at ? `${o.kind === 'out' || src === EFL ? ', since' : ', reported'} ${when(o.at)}` : ''}.${fresh ? ` BBC: “${fresh.desc || fresh.title}”` : ''}`, src, src2: fresh ? ['BBC Sport: ' + fresh.title, fresh.url] : null });
  };
  const missing = tn?.out || [], gone = t => /sent off/.test(t.txt) ? t.txt : `${t.txt}, no reason given`;
  for (const o of fantasy?.players || []) {
    const t = missing.find(x => samePlayer(x.p, o.p));
    if (t) off.push(t);
    if (!o.kind || (o.back && o.back <= ko)) { if (!o.kind && t && t.kind === 'out' && t.reg) add({ p: o.p, pos: o.pos, main: true, key: t.key, kind: 'out', what: gone(t), at: t.at ? Date.parse(t.at) : null }, null); continue; }
    if (o.kind === 'ban' && cup && t?.kind !== 'ban') continue; // league bookings don't count in a cup
    if (!o.main && !t?.key) continue;
    add({ ...o, key: t?.key, why: o.why || (o.kind === 'ban' && t?.kind === 'ban' ? t.txt.replace(/ – suspended$/, '') : '') }, fantasy.src);
  }
  for (const t of missing) {
    if (off.includes(t) || !(t.reg || t.key) || (t.kind === 'ban' && fantasy && !cup)) continue; // the fantasy games know the bans of their own league
    add({ p: t.p, pos: espnPos(t.pos), main: !!t.reg, key: t.key, kind: t.kind, at: t.at ? Date.parse(t.at) : null, what: t.kind === 'ban' ? `suspended, ${t.txt}` : t.kind === 'inj' ? `injured, ESPN: “${t.txt}”` : t.kind === 'doubt' ? t.txt : gone(t) }, null);
  }
  // clubs outside the fantasy games: a player named as hurt or banned by the BBC and not in a squad since
  if (!fantasy) for (const q of squad) {
    if (!q.main || out.some(x => !x.boss && samePlayer(x.p, q.p))) continue;
    const s = storyAbout(q.p, stories, now);
    if (s && s.at > q.seen) add({ p: q.p, pos: espnPos(q.pos), main: true, kind: 'inj', at: s.at, what: 'injured or banned' }, null);
  }
  return out.sort((a, b) => b.rank - a.rank || (b.at || 0) - (a.at || 0));
}

// ---- the reason, in the shape the site reads ----
export function explain(m, mv, home, away, sees, now) {
  // a manager who left stays news for longer than an injury does
  const fresh = x => x.at && x.at >= mv.from - (x.boss ? 8 : 1) * DAY && x.at <= mv.last, src = [], seen = new Set();
  const cite = x => { for (const s of [x.src, x.src2]) if (s && !seen.has(s[1])) { seen.add(s[1]); src.push(s); } };
  const club = x => x.line.split(' – ')[0], names = l => list(l.slice(0, 3).map(x => x.short));
  const say = l => {
    const boss = l.find(x => x.boss), pl = l.filter(x => !x.boss), out = pl.filter(x => x.sure), doubt = pl.filter(x => !x.sure).slice(0, 2);
    return [boss?.txt, out.length ? `${club(out[0])} are ${boss ? 'also ' : ''}missing ${names(out)}.` : '', doubt.length ? `${club(doubt[0])} may ${out.length ? 'also ' : ''}be without ${names(doubt)}.` : ''].filter(Boolean).join(' ');
  };
  const real = x => x.boss || ((x.main || x.key) && x.rank >= 1);
  let why = '', sure = 'maybe', more = [];
  const show = (l, n, pre = '') => { for (const x of l.filter(x => x.line).slice(0, n)) { more.push(pre + x.line); cite(x); } for (const x of l.filter(x => x.boss)) cite(x); };
  if (mv.side === 'H' || mv.side === 'A') {
    const [them, us] = mv.side === 'H' ? [away, home] : [home, away], un = mv.side === 'H' ? m.h : m.a, tn = mv.side === 'H' ? m.a : m.h;
    const hit = them.filter(x => fresh(x) && real(x)), old = them.filter(x => !hit.includes(x) && x.at && x.at < mv.from - DAY && real(x)), late = them.filter(x => x.at > mv.last && real(x));
    if (hit.length) { why = say(hit); if (hit.every(x => x.at < mv.from - DAY)) more.push('That was already known before the latest move, so it may not be the whole reason.'); }
    else { sure = 'none'; why = old.length ? `We found no new team news that explains it. ${tn} were already missing ${list(old.filter(x => !x.boss).slice(0, 2).map(x => x.p)) || 'a permanent manager'} before the price moved, so the price should already have included that.` : `We found no team news that explains it. It can simply be a lot of money going on ${un}.`; }
    show([...hit, ...old], 4);
    const against = us.filter(x => x.at && x.at <= mv.last && real(x)); show(against, 2, 'Against that: ');
    if (late.length) more.push(`Since the price moved: ${late.slice(0, 2).map(x => x.line || x.txt).join(' ')}`);
  } else if (mv.side === 'O' || mv.side === 'U') {
    const back = x => /goalkeeper|defender/.test(x.pos || ''), up = x => x.pos === 'forward' || x.key, pick = mv.side === 'O' ? back : up;
    const hit = [...home, ...away].filter(x => !x.boss && fresh(x) && real(x) && pick(x) && x.kind !== 'doubt').sort((a, b) => b.rank - a.rank);
    const known = [...home, ...away].filter(x => !x.boss && !hit.includes(x) && x.at && x.at <= mv.last && real(x) && pick(x));
    if (hit.length) { const teams = [...new Set(hit.map(club))]; why = `${list(teams)} ${mv.side === 'O' ? 'are short at the back' : 'are short up front'}: ${names(hit)}. That can mean ${mv.side === 'O' ? 'more' : 'fewer'} goals.`; }
    else { sure = 'none'; why = `We found no ${known.length ? 'new ' : ''}team news that explains it. It can simply be a lot of money going on ${mv.side === 'O' ? 'many' : 'few'} goals.`; }
    show([...hit, ...known], 4);
  } else { sure = 'none'; why = 'We found no team news that explains it. A lower draw price often means a close match is expected.'; }
  if (sees !== 'all') more.push(`For this match we can only see squad lists, manager changes and ${sees === 'bbc' ? 'BBC stories' : 'a few English stories'}, so we may have missed something.`);
  return { side: mv.side, at: new Date(now).toISOString(), sure, why, more: more.slice(0, 8), src: src.slice(0, 6) };
}

async function main() {
  const [nowFile, snapFile, tnFile, sqFile, outFile] = process.argv.slice(2), now = Date.now(), read = f => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const hist = read(nowFile), snap = read(snapFile), tn = read(tnFile), sq = read(sqFile), failed = [];
  if (!hist?.matches) throw new Error('no price history');
  const get = async (url, json) => { for (let a = 0; a < 2; a++) { try { const r = await fetch(url, { headers: UA, signal: AbortSignal.timeout(20000) }); if (r.ok) return json ? await r.json() : await r.text(); if (r.status === 404) return null; } catch {} await new Promise(r => setTimeout(r, 2000)); } failed.push(url.split('?')[0]); return null; };
  const ev = Object.fromEntries(Object.values(snap?.fixtures || {}).flat().map(e => [e.id, e]));
  const todo = Object.entries(hist.matches).map(([id, m]) => ({ id, m, ko: Date.parse(m.ko), mv: Date.parse(m.ko) > now ? moveOf(m, now) : null })).filter(x => x.mv);
  const clubs = [...new Set(todo.flatMap(x => [x.m.h, x.m.a]))];

  // the fantasy games, Wikipedia and one BBC feed per club (a club without one simply answers "not found")
  const fpl = await get('https://fantasy.premierleague.com/api/bootstrap-static/', true), ep = await get('https://fantasy.efl.com/json/fantasy/players.json', true), es = await get('https://fantasy.efl.com/json/fantasy/squads.json', true);
  const games = {};
  for (const f of [() => fplTeams(fpl, now), () => eflTeams(ep, es)]) try { Object.assign(games, f()); } catch (e) { failed.push(`fantasy: ${e.message}`); }
  const d = new Date(now), y = d.getUTCFullYear() - (d.getUTCMonth() < 6 ? 1 : 0), season = `${y}–${String(y + 1).slice(2)}`;
  const wiki = await get('https://en.wikipedia.org/w/api.php?action=query&format=json&formatversion=2&redirects=1&prop=revisions&rvprop=content&rvslots=main&titles=' + encodeURIComponent(Object.values(WIKI).map(n => `${season} ${n}`).join('|')), true);
  const changes = (wiki?.query?.pages || []).flatMap(p => { const lg = Object.keys(WIKI).find(k => p.title === `${season} ${WIKI[k]}`); try { return managerChanges(p.revisions?.[0]?.slots?.main?.content || '').map(c => ({ ...c, lg: lg || '', page: 'https://en.wikipedia.org/wiki/' + encodeURIComponent(p.title.replace(/ /g, '_')) + '#Managerial_changes' })); } catch (e) { failed.push(`${p.title}: ${e.message}`); return []; } });
  const feeds = {}, queue = [...clubs];
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) { const c = queue.shift(), x = await get(`https://feeds.bbci.co.uk/sport/football/teams/${slug(c)}/rss.xml`); if (x) feeds[c] = readFeed(x).sort((a, b) => b.at - a.at); } }));

  const gameNames = Object.keys(games), out = { v: 1, at: new Date(now).toISOString(), matches: {} };
  for (const { id, m, ko, mv } of todo) {
    const land = m.lg.slice(0, 4), side = (s, full) => {
      const c = ev[id]?.competitions?.[0]?.competitors?.find(c => c.homeAway === (s === 'h' ? 'home' : 'away'))?.team, g = land === 'eng.' ? sameTeam(full, gameNames) : -1;
      return { name: c?.shortDisplayName || full, fantasy: g < 0 ? null : games[gameNames[g]], feed: !!feeds[full], squad: squadOf(sq, c?.id), news: null, full };
    };
    const S = { h: side('h', m.h), a: side('a', m.a) }, pair = { h: S.h.name, a: S.a.name };
    for (const k of ['h', 'a']) S[k].news = sideNews({ name: S[k].name, ko, now, cup: !/\.\d$/.test(m.lg), fantasy: S[k].fantasy, squad: S[k].squad, tn: tn?.matches?.[id]?.[k], stories: feeds[S[k].full] || [],
      changes: changes.filter(c => c.lg.startsWith(land) && sameTeam(c.team, clubs.filter(x => hist.matches && todo.some(t => t.m.lg.startsWith(land) && (t.m.h === x || t.m.a === x)))) >= 0 && sameTeam(c.team, [S[k].full]) === 0) });
    out.matches[id] = explain(pair, mv, S.h.news, S.a.news, ['h', 'a'].every(k => S[k].fantasy) ? 'all' : ['h', 'a'].every(k => S[k].feed) ? 'bbc' : 'little', now);
  }
  fs.writeFileSync(outFile, JSON.stringify(out));
  const n = Object.values(out.matches), c = k => n.filter(x => x.sure === k).length;
  console.log(`${n.length} price moves: ${c('maybe')} with a possible reason, ${c('none')} without. ${gameNames.length} fantasy clubs, ${changes.length} manager changes, ${Object.keys(feeds).length} of ${clubs.length} BBC feeds.${failed.length ? ` No answer from: ${[...new Set(failed)].join(', ')}` : ''}`);
  if (process.env.SHOW) for (const [id, x] of Object.entries(out.matches)) console.log(`\n${id} ${hist.matches[id].lg} ${hist.matches[id].h} v ${hist.matches[id].a} → ${x.side} [${x.sure}]\n  ${x.why}\n${x.more.map(l => '   · ' + l).join('\n')}\n   ${x.src.map(s => s.join(' ')).join(' | ')}`);
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
