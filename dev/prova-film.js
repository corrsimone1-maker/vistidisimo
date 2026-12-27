// Film da vedere in mezzo a una serie (27/12/2026): rettangolo viola al posto dell'episodio in «Da vedere» e tra
// un episodio e l'altro nella pagina della serie; visto il film si torna agli episodi. Libreria e meta.json finti.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { makeMocks } = require('./mock.js');
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = process.argv[2] || os.tmpdir();

const range = (a, b, d = '2026-12-01') => Object.fromEntries(Array.from({ length: b - a + 1 }, (_, i) => [a + i, d]));
const film = (e, id, t) => ({ s: 1, e, id, t });
const item = (id, title, extra) => [`tv:${id}`, { type: 'tv', id, title, year: 2020, status: 'watching', rating: null, added: '2026-01-01T00:00:00Z', last: `2026-12-${30 - id}T10:00:00Z`, fav: null, rewatch: 0, announced: 999, ...extra }];
const items = Object.fromEntries([
  item(1, 'Uno prima', { films: [film(5, 501, 'Il film di mezzo')], eps: { 1: range(1, 4) } }),
  item(2, 'Filler prima', { films: [film(5, 502, 'Un film dal titolo parecchio lungo che deve andare a capo')], filler: { salta: { 1: '4-5' } }, eps: { 1: range(1, 3) } }),
  item(3, 'Scavalcato', { films: [film(5, 503, 'Saltato')], eps: { 1: range(1, 7) } }),
  item(4, 'Gia in pari', { status: 'uptodate', films: [film(10, 504, 'Dopo l’ultimo')], eps: { 1: range(1, 10) } }),
  item(5, 'Finita', { status: 'completed', films: [film(5, 505, 'Film della finita')], eps: { 1: range(1, 10) } }),
]);
const meta = (id) => [`tv:${id}`, { t: items[`tv:${id}`].title, y: 2020, st: id === 5 ? 'Ended' : 'Returning Series', ss: [[1, 10, '2020-01-01']], le: [1, 10, '2026-12-01'], ne: null, rt: 24, g: [16], l: 'ja', c: ['JP'], at: Date.now() }];
const metaDoc = { v: 1, items: Object.fromEntries([1, 2, 3, 4, 5].map(meta)) };

(async () => {
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vds-')), 'library.json');
  fs.writeFileSync(tmp, JSON.stringify({ v: 1, items, lists: [] }));
  const srv = spawn('python3', ['-m', 'http.server', '8178', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errors = [];
  const check = (label, ok) => { console.log(`${ok ? 'ok ' : 'NO '} ${label}`); if (!ok) errors.push('fallita: ' + label); };
  const M = makeMocks(tmp);
  M.files['meta.json'] = JSON.stringify(metaDoc); M.shas['meta.json'] = 'meta0';
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT', timezoneId: 'Europe/Rome', serviceWorkers: 'block' });
  await ctx.route('https://api.github.com/**', M.github);
  await ctx.route('https://image.tmdb.org/**', M.image);
  await ctx.route('https://api.themoviedb.org/**', (r) => (/\/3\/movie\/\d+$/.test(new URL(r.request().url()).pathname) ? M.tmdb(r) : r.fulfill({ status: 404, body: '{}' })));
  await ctx.route('https://query.wikidata.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"results":{"bindings":[]}}' }));
  await ctx.addInitScript((sc) => { if (!localStorage.getItem('vds.ghToken')) { localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y'); localStorage.setItem('vds.news.scan', JSON.stringify(sc)); } }, M.newsScanned());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const base = 'http://127.0.0.1:8178/vistidisimo/';

  // «titolo» -> «FILM nome» oppure «S1 · En»
  const cards = () => page.$$eval('.ep-card[data-sec="next"]', (l) => Object.fromEntries(l.map((c) => [c.querySelector('.ep-show').firstChild.textContent.trim() || c.querySelector('.ep-show span').textContent.trim(),
    c.classList.contains('film-card') ? `FILM ${c.querySelector('.film-name').textContent}` : c.querySelector('.ep-code').firstChild.textContent.trim()])));

  await page.goto(base + '#/prossimi');
  await page.waitForSelector('.ep-card', { timeout: 15000 });
  await page.waitForTimeout(1200);
  let c = await cards();
  console.log(c);
  check('un episodio prima del film: ancora l’episodio', c['Uno prima'] === 'S1 · E5');
  check('davanti solo filler da saltare: c’è già il film', c['Filler prima']?.startsWith('FILM'));
  check('film scavalcato: si va avanti con gli episodi', c.Scavalcato === 'S1 · E8');
  check('in pari col film dopo l’ultimo episodio: c’è il film', c['Gia in pari'] === 'FILM «Dopo l’ultimo»');
  check('serie completata: niente in «Da vedere»', !c.Finita);

  // segno l'episodio prima del film: la scheda diventa viola
  await page.click('.ep-card:has-text("Uno prima") [data-act="up-check"]');
  await page.waitForTimeout(1200);
  c = await cards();
  check('dopo l’E5 la scheda diventa «Guarda il film»', c['Uno prima'] === 'FILM «Il film di mezzo»');
  check('il rettangolo film non ha il cerchio', !(await page.$('.ep-card.film-card .check-btn')));
  check('nessuna larghezza fuori schermo', await page.evaluate(() => document.documentElement.scrollWidth <= 393));
  await page.screenshot({ path: path.join(OUT, 'film-prossimi.png') });

  // pagina della serie: il rettangolo sta tra E5 e E6
  await page.goto(base + '#/t/tv/1');
  await page.click('[data-act="d-season"][data-s="1"]');
  await page.waitForSelector('.ep-film');
  const around = () => page.$eval('.ep-film', (li) => [li.previousElementSibling.querySelector('.ep-n').textContent, li.nextElementSibling.querySelector('.ep-n').textContent, li.textContent.replace(/\s+/g, ' ').trim(), li.classList.contains('seen')]);
  let a = await around();
  check('nella serie: tra E5 e E6', a[0] === '5' && a[1] === '6' && a[2] === 'Guarda il film«Il film di mezzo»' && !a[3]);
  await page.$eval('.ep-film', (el) => el.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(OUT, 'film-serie.png') });

  // tocco sul nome: scheda del film, lo segno visto
  await page.click('.ep-film a');
  await page.waitForSelector('[data-act="d-add"][data-st="completed"]', { timeout: 10000 });
  check('il nome apre la scheda del film', page.url().endsWith('#/t/movie/501'));
  await page.click('[data-act="d-add"][data-st="completed"]');
  await page.waitForTimeout(800);
  await page.goBack();
  await page.waitForSelector('[data-act="d-season"][data-s="1"]');
  await page.waitForTimeout(600);
  // coi dettagli TMDB finti a 404 la stagione non resta aperta: si riapre
  if (!(await page.$('.ep-film'))) await page.click('[data-act="d-season"][data-s="1"]');
  await page.waitForSelector('.ep-film');
  a = await around();
  check('film visto: rettangolo spento', a[3] && a[2].startsWith('Film visto'));
  await page.$eval('.ep-film', (el) => el.scrollIntoView({ block: 'center' }));
  await page.screenshot({ path: path.join(OUT, 'film-serie-visto.png') });
  await page.goto(base + '#/prossimi');
  await page.waitForTimeout(800);
  c = await cards();
  check('film visto: in «Da vedere» torna l’episodio dopo', c['Uno prima'] === 'S1 · E6');

  // dal rettangolo in «Da vedere» si va al film
  await page.click('.ep-card.film-card:has-text("Filler prima") .ep-body');
  await page.waitForTimeout(600);
  check('da «Da vedere» il rettangolo apre il film', page.url().endsWith('#/t/movie/502'));

  await page.waitForTimeout(2500);
  const saved = JSON.parse(M.files['library.json']).items;
  check('il campo films resta dopo il salvataggio', saved['tv:1'].films?.[0].id === 501 && saved['movie:501']?.status === 'completed');

  await browser.close(); srv.kill();
  console.log(errors.length ? errors.join('\n') : 'tutto ok');
  process.exit(errors.length ? 1 : 0);
})();
