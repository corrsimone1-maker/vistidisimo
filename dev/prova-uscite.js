// Uscita degli episodi (27/12/2026): con TMDB in ritardo un episodio di ieri finisce in «Da vedere»; con
// `airTime` quello di oggi conta solo da quell'ora. E «Poi ne restano N»: solo quelli dopo, senza filler.
// Libreria e meta.json finti, orologio fisso.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { makeMocks } = require('./mock.js');
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = process.argv[2] || os.tmpdir();

const range = (a, b, d = '2026-12-01') => Object.fromEntries(Array.from({ length: b - a + 1 }, (_, i) => [a + i, d]));
const item = (id, title, extra) => [`tv:${id}`, { type: 'tv', id, title, year: 2020, status: 'uptodate', rating: null, added: '2026-01-01T00:00:00Z', last: `2026-12-${30 - id}T10:00:00Z`, fav: null, rewatch: 0, announced: 999, ...extra }];
const items = Object.fromEntries([
  item(1, 'Sabato', { airTime: '17:30', eps: { 1: range(1, 10), 2: range(1, 12) } }),
  item(2, 'Di ieri', { eps: { 1: range(1, 4) } }),
  item(3, 'Di oggi', { eps: { 1: range(1, 4) } }),
  item(4, 'Gia aggiornata', { airTime: '17:30', eps: { 1: range(1, 4) } }),
  item(5, 'Salti', { status: 'watching', filler: { salta: { 1: '7-8' }, vedi: { 1: '9' } }, eps: { 1: { 1: '', 5: '' } } }),
  item(6, 'Solo filler', { status: 'watching', filler: { salta: { 1: '10' } }, eps: { 1: range(1, 8) } }),
  item(7, 'Ultimo', { status: 'watching', eps: { 1: range(1, 9) } }),
]);
const NOW = new Date('2027-01-02T17:00:00+01:00'); // sabato
const meta = (id, ss, le, ne) => [`tv:${id}`, { t: items[`tv:${id}`].title, y: 2020, st: 'Returning Series', ss: ss.map(([n, c]) => [n, c, `${2020 + n}-01-01`]), le, ne, rt: 24, g: [18], l: 'en', c: ['US'], at: NOW.getTime() }];
const metaDoc = { v: 1, items: Object.fromEntries([
  meta(1, [[1, 10], [2, 26]], [2, 12, '2026-12-26'], [2, 13, '2027-01-02', 'Episodio 13']),
  meta(2, [[1, 10]], [1, 4, '2026-12-25'], [1, 5, '2027-01-01', 'Ieri']),
  meta(3, [[1, 10]], [1, 4, '2026-12-26'], [1, 5, '2027-01-02', 'Oggi']),
  meta(4, [[1, 10]], [1, 5, '2027-01-02'], [1, 6, '2027-01-09', 'Fra una settimana']),
  meta(5, [[1, 10]], [1, 10, '2026-12-01'], null),
  meta(6, [[1, 10]], [1, 10, '2026-12-01'], null),
  meta(7, [[1, 10]], [1, 10, '2026-12-01'], null),
]) };

(async () => {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vds-')), 'library.json');
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, items, lists: [] }));
  const srv = spawn('python3', ['-m', 'http.server', '8177', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errors = [];
  const check = (label, ok) => { console.log(`${ok ? 'ok ' : 'NO '} ${label}`); if (!ok) errors.push('fallita: ' + label); };
  const M = makeMocks(tmp);
  M.files['meta.json'] = JSON.stringify(metaDoc); M.shas['meta.json'] = 'meta0';
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT', timezoneId: 'Europe/Rome', serviceWorkers: 'block' });
  await ctx.route('https://api.github.com/**', M.github);
  await ctx.route('https://image.tmdb.org/**', M.image);
  await ctx.route('https://api.themoviedb.org/**', (r) => r.fulfill({ status: 404, body: '{}' }));
  await ctx.route('https://query.wikidata.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"results":{"bindings":[]}}' }));
  await ctx.addInitScript((sc) => { if (!localStorage.getItem('vds.ghToken')) { localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y'); localStorage.setItem('vds.news.scan', JSON.stringify(sc)); } }, Object.fromEntries(Object.keys(items).map((k) => [k, NOW.getTime()])));
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  await page.clock.install({ time: NOW });
  const base = 'http://127.0.0.1:8177/vistidisimo/';

  const cards = () => page.$$eval('.ep-card[data-sec="next"]', (l) => Object.fromEntries(l.map((c) => [c.querySelector('.ep-show').textContent.trim(), `${c.querySelector('.ep-code').firstChild.textContent.trim()} | ${c.querySelector('.ep-left').textContent.trim()}`])));
  const airing = async () => {
    await page.click('[data-act="up-tab"][data-v="air"]');
    await page.waitForTimeout(300);
    const r = await page.$$eval('.day', (l) => l.flatMap((d) => [...d.querySelectorAll('.air-row')].map((a) => `${d.querySelector('.day-head span').textContent}: ${a.querySelector('.ep-show').textContent.trim()} ${a.querySelector('.ep-code').firstChild.textContent.trim()}`)));
    await page.screenshot({ path: path.join(OUT, 'uscite-in-uscita.png') });
    await page.click('[data-act="up-tab"][data-v="next"]');
    await page.waitForTimeout(300);
    return r;
  };

  await page.goto(base + '#/prossimi');
  await page.waitForSelector('.ep-card', { timeout: 15000 });
  await page.waitForTimeout(1500);
  let c = await cards();
  console.log(c);
  check('17:00 · l’episodio di ieri (TMDB in ritardo) è in «Da vedere»', c['Di ieri']?.startsWith('S1 · E5'));
  check('17:00 · quello di oggi senza orario non ancora', !c['Di oggi']);
  check('17:00 · quelli delle 17:30 non ancora (anche se TMDB li dà usciti)', !c.Sabato && !c['Gia aggiornata']);
  check('saltati e filler da saltare non si contano (E9 e E10)', c.Salti === 'S1 · E6 | Poi ne restano 2');
  check('dopo restano solo filler: «Poi ne restano 0»', c['Solo filler'] === 'S1 · E9 | Poi ne restano 0');
  check('ultimo uscito', c.Ultimo === 'S1 · E10 | È l’ultimo uscito');
  await page.screenshot({ path: path.join(OUT, 'uscite-1700.png') });
  let a = await airing();
  console.log(a);
  check('17:00 · «In uscita → Oggi» con Sabato, Di oggi e Già aggiornata', ['Oggi: Sabato S2 · E13', 'Oggi: Di oggi S1 · E5', 'Oggi: Gia aggiornata S1 · E5'].every((x) => a.includes(x)));

  await page.clock.fastForward('31:00'); // 17:31, app sempre aperta
  await page.waitForTimeout(1500);
  c = await cards();
  console.log(c);
  check('17:31 · Sabato E13 compare da solo in «Da vedere»', c.Sabato === 'S2 · E13 | È l’ultimo uscito');
  check('17:31 · Già aggiornata E5 pure', c['Gia aggiornata']?.startsWith('S1 · E5'));
  check('17:31 · quello senza orario resta in uscita', !c['Di oggi']);
  await page.screenshot({ path: path.join(OUT, 'uscite-1731.png') });
  a = await airing();
  check('17:31 · Sabato esce da «In uscita», Già aggiornata mostra la settimana dopo', !a.some((x) => x.includes('Sabato')) && a.some((x) => x.includes('Gia aggiornata S1 · E6')) && a.includes('Oggi: Di oggi S1 · E5'));
  await page.waitForTimeout(2500);
  const saved = JSON.parse(M.files['library.json']).items;
  check('Sabato torna «in corso», airTime e filler restano', saved['tv:1'].status === 'watching' && saved['tv:1'].airTime === '17:30' && !!saved['tv:5'].filler);
  check('meta.json non viene toccato', !M.log.puts.some((p) => p.path === 'meta.json'));

  await browser.close(); srv.kill();
  console.log(errors.length ? errors.join('\n') : 'tutto ok');
  process.exit(errors.length ? 1 : 0);
})();
