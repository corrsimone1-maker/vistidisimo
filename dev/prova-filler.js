// Filler segnati a mano (26/12/2026): righe rosse/verdi nella scheda della serie e in Prossimi.
// Usa library.json e meta.json veri, senza modificarli: in copia mette Naruto in corso all'ep. 25.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const fs = require('fs');
const os = require('os');
const { makeMocks, readMeta } = require('./mock.js');
const ROOT = path.resolve(__dirname, '..', '..');
const DATA = path.join(ROOT, 'vistidisimo-dati');
const OUT = process.argv[2] || os.tmpdir();

(async () => {
  const doc = JSON.parse(fs.readFileSync(path.join(DATA, 'library.json'), 'utf8'));
  const nar = doc.items['tv:46260'];
  nar.status = 'watching'; nar.last = new Date().toISOString();
  nar.eps = { 1: Object.fromEntries(Array.from({ length: 25 }, (_, i) => [i + 1, ''])) };
  const op = doc.items['tv:37854'];
  op.status = 'watching'; op.last = new Date(Date.now() - 1000).toISOString();
  op.eps = { 6: { 195: '' } };
  const tmp = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'vds-')), 'library.json');
  fs.writeFileSync(tmp, JSON.stringify(doc));

  const srv = spawn('python3', ['-m', 'http.server', '8166', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errors = [];
  const check = (label, ok) => { console.log(`${ok ? 'ok ' : 'NO '} ${label}`); if (!ok) errors.push('fallita: ' + label); };
  const base = 'http://127.0.0.1:8166/vistidisimo/';
  const M = makeMocks(tmp, { animeKeys: new Set(['tv:31910', 'tv:46260', 'tv:37854']) });
  M.files['meta.json'] = readMeta(path.join(DATA, 'meta.json')); M.shas['meta.json'] = 'meta0';
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT' });
  await ctx.route('https://api.github.com/**', M.github);
  await ctx.route('https://image.tmdb.org/**', M.image);
  // One Piece senza dettagli dal TMDB finto (avrebbe stagioni inventate): la scheda usa quelle vere di meta.json
  await ctx.route('https://api.themoviedb.org/**', (r) => (/\/3\/tv\/37854$/.test(new URL(r.request().url()).pathname) ? r.fulfill({ status: 404, body: '{}' }) : M.tmdb(r)));
  await ctx.route('https://query.wikidata.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"results":{"bindings":[]}}' }));
  await ctx.addInitScript((sc) => { if (!localStorage.getItem('vds.ghToken')) { localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y'); localStorage.setItem('vds.news.scan', JSON.stringify(sc)); } }, M.newsScanned());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  await page.goto(base + '#/prossimi');
  await page.waitForSelector('.ep-card', { timeout: 15000 });
  await page.waitForTimeout(800);
  const card = (k) => page.$eval(`.ep-card:has([data-key="${k}"])`, (c) => ({ cls: c.className, show: c.querySelector('.ep-show').textContent.replace(/\s+/g, ' ').trim(), code: c.querySelector('.ep-code').textContent }));
  const n = await card('tv:46260');
  check(`Prossimi: Naruto E26 rosso con «filler» (${n.show} ${n.code})`, /fill-salta/.test(n.cls) && /filler$/.test(n.show));
  const o = await card('tv:37854');
  check(`Prossimi: One Piece E196 verde «filler» (${o.show} ${o.code})`, /fill-vedi/.test(o.cls) && /filler$/.test(o.show));
  check('solo quelle due carte sono colorate', (await page.$$('.ep-card.fill')).length === 2);
  await page.screenshot({ path: path.join(OUT, 'filler-prossimi.png') });
  await page.click('.ep-card [data-key="tv:46260"]');
  await page.waitForTimeout(900);
  check('dopo la spunta (E27) Naruto torna normale', !/fill/.test((await card('tv:46260')).cls));

  const rows = async (id, s) => {
    await page.goto(`${base}#/t/tv/${id}`);
    await page.waitForSelector(`[data-act="d-season"][data-s="${s}"]`, { timeout: 15000 });
    const head = page.locator(`[data-act="d-season"][data-s="${s}"]`);
    if (await head.getAttribute('aria-expanded') !== 'true') await head.click();
    await page.waitForTimeout(900);
    return page.$$eval('.season.open li.ep', (l) => l.map((x) => ({ n: Number(x.querySelector('.ep-n')?.textContent), cls: x.className, tag: x.querySelector('.fill-tag')?.textContent || '' })));
  };
  const r = await rows(46260, 1);
  const at = (list, k) => list.find((x) => x.n === k);
  check('scheda Naruto: 26 rosso «filler», 25 normale', /fill-salta/.test(at(r, 26)?.cls) && at(r, 26).tag === 'filler' && !/fill/.test(at(r, 25)?.cls));
  await page.locator('.ep.fill').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, 'filler-scheda.png') });
  const q = await rows(37854, 7);
  check(`scheda One Piece: 196 verde «filler da vedere» (${q.length} righe)`, /fill-vedi/.test(at(q, 196)?.cls) && at(q, 196).tag === 'filler da vedere' && !/fill/.test(at(q, 207)?.cls || ''));
  await page.locator('.ep.fill').first().scrollIntoViewIfNeeded();
  await page.screenshot({ path: path.join(OUT, 'filler-onepiece.png') });
  check('nessuna pagina più larga del telefono', await page.evaluate(() => document.documentElement.scrollWidth <= 393));
  check('il campo filler resta dopo il salvataggio', !!JSON.parse(M.files['library.json']).items['tv:46260'].filler);

  await browser.close(); srv.kill();
  console.log(errors.length ? errors.join('\n') : 'tutto ok');
  process.exit(errors.length ? 1 : 0);
})();
