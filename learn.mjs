// Nightly learning for the Live Football site.
// Opens the site's own index.html (kept in this repository) in a headless browser page, lets it run its
// "test on recent matches" replay against real ESPN data, and saves what the learning model learned to learned.json.
// The site reads learned.json when it opens, so it starts from last night's learning even if nobody opened it.
import { JSDOM } from 'jsdom';
import fs from 'node:fs';

const html = fs.readFileSync(new URL('./index.html', import.meta.url), 'utf8');
const prev = fs.existsSync('learned.json') ? JSON.parse(fs.readFileSync('learned.json', 'utf8')) : null;
const dom = new JSDOM(html, {
  runScripts: 'dangerously', pretendToBeVisual: true, url: 'https://football-learning.local/#scores',
  beforeParse(w) {
    w.fetch = (u, o) => fetch(String(u), o);
    w.matchMedia = () => ({ matches: false, addEventListener() {}, addListener() {} });
    w.scrollTo = () => {}; w.Element.prototype.scrollIntoView = () => {};
    w.Notification = undefined; w.AudioContext = undefined; w.confirm = () => true; w.alert = () => {};
    w.CSS = { escape: s => String(s).replace(/[^\w-]/g, c => '\\' + c) };
    // start from the last run, so the replay covers everything since then
    if (prev?.last) w.localStorage.setItem('btLast', JSON.stringify(prev.last));
    if (prev?.log) w.localStorage.setItem('btLog', JSON.stringify(prev.log));
  },
});
const w = dom.window;
const sleep = ms => new Promise(r => setTimeout(r, ms));
await sleep(3000);
// run a fresh replay (covers everything since the last run) and wait for it to finish
const start = Date.now();
while (Date.parse(w.eval('BT.last && BT.last.at') || 0) < start) {
  if (!w.eval('BT.running')) {
    if (w.eval('BT.msg') && Date.now() - start > 60000) { console.error('replay failed:', w.eval('BT.msg')); process.exit(1); }
    w.eval('runBacktest()');
  }
  if (Date.now() - start > 20 * 60000) { console.error('timed out'); process.exit(1); }
  await sleep(3000);
}
const last = w.eval('BT.last'), log = w.eval('BT.log'), weights = w.eval('mlWeights()');
if (!last?.n || !log?.length) { console.error('no result:', w.eval('BT.msg')); process.exit(1); }
const out = { v: 1, at: last.at, last, w: weights, log };
// every other league learns from its own results too (each row is tagged with its league and only teaches that league).
// A failure here never loses the main learning: last night's per-league data is kept instead.
try {
  w.eval('window.__lgDone = null; runBacktestLeagues().then(r => window.__lgDone = r, e => window.__lgDone = { err: String(e) })');
  const t0 = Date.now();
  while (!w.eval('window.__lgDone') && Date.now() - t0 < 18 * 60000) await sleep(3000);
  const r = w.eval('window.__lgDone');
  if (r && !r.err && r.matches) {
    out.lastNew = w.eval('BT.lastNew'); out.logNew = w.eval('BT.logNew');
    const v = Object.values(out.lastNew.by), n = v.reduce((x, b) => x + b.n, 0), won = v.reduce((x, b) => x + b.w, 0);
    console.log(`Other leagues: ${out.lastNew.matches} matches in ${Object.keys(out.lastNew.by).length} leagues, strongest pick landed ${won} of ${n}. Rows: ${out.logNew.length}.`);
  } else throw new Error(r?.err || 'timed out or no matches');
} catch (e) {
  console.error('other leagues skipped:', e.message);
  if (prev?.logNew) { out.logNew = prev.logNew; out.lastNew = prev.lastNew; }
}
fs.writeFileSync('learned.json', JSON.stringify(out));
console.log(`Learned from ${last.matches} matches: our singles landed ${last.w} of ${last.n}. Training rows: ${log.length}.`);
process.exit(0);
