// «Indietro» per profondità (27/12/2026): tasto dell'app e indietro del browser (lo scorrimento da sinistra);
// una sola stagione aperta per volta. Usa library.json vera, senza modificarla.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const path = require('path');
const os = require('os');
const { makeMocks } = require('./mock.js');
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = process.argv[2] || os.tmpdir();

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8167', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errors = [];
  const check = (label, ok) => { console.log(`${ok ? 'ok ' : 'NO '} ${label}`); if (!ok) errors.push('fallita: ' + label); };
  const base = 'http://127.0.0.1:8167/vistidisimo/';
  const M = makeMocks(path.join(ROOT, 'vistidisimo-dati', 'library.json'));
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT' });
  await ctx.route('https://api.github.com/**', M.github);
  await ctx.route('https://image.tmdb.org/**', M.image);
  await ctx.route('https://api.themoviedb.org/**', M.tmdb);
  await ctx.route('https://query.wikidata.org/**', (r) => r.fulfill({ status: 200, contentType: 'application/json', body: '{"results":{"bindings":[]}}' }));
  await ctx.addInitScript((sc) => { if (!localStorage.getItem('vds.ghToken')) { localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y'); localStorage.setItem('vds.news.scan', JSON.stringify(sc)); } }, M.newsScanned());
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));

  const SHOW = '#/t/tv/48866';
  const wait = (ms = 600) => page.waitForTimeout(ms);
  const at = () => page.evaluate(() => ({ h: location.hash || '#/home', d: history.state?.d, y: Math.round(scrollY), route: document.getElementById('view').dataset.route }));
  const tab = async (t) => { await page.click(`#tabs a[data-tab="${t}"]`); await wait(900); };
  const swipe = async () => { await page.goBack(); await wait(); };
  const appBack = async () => { await page.click('[data-act="back"]'); await wait(); };
  const openSeasons = () => page.$$eval('[data-act="d-season"][aria-expanded="true"]', (x) => x.map((e) => Number(e.dataset.s)));
  const head = (s) => page.locator(`[data-act="d-season"][data-s="${s}"]`);
  const topOf = async (s) => Math.round((await head(s).boundingBox()).y);

  await page.goto(base + '#/home');
  await page.waitForSelector('#view a', { timeout: 15000 });
  await wait(1000);
  await tab('libreria');
  await page.evaluate((h) => { location.hash = h; }, SHOW);
  await head(1).waitFor({ timeout: 15000 });
  await wait(900);

  // una stagione per volta, e l'intestazione toccata non si sposta
  await head(1).click(); await wait(900);
  check('aperta la stagione 1', JSON.stringify(await openSeasons()) === '[1]');
  await head(2).evaluate((e) => window.scrollBy(0, e.getBoundingClientRect().top - 200));
  const before = await topOf(2);
  await head(2).click(); await wait(900);
  check('aprendo la 2 si chiude la 1', JSON.stringify(await openSeasons()) === '[2]');
  const after = await topOf(2);
  check(`la stagione 2 resta dov'era (${before} → ${after})`, Math.abs(after - before) <= 2);
  await page.screenshot({ path: path.join(OUT, 'indietro-stagione.png') });
  await head(2).click(); await wait();
  check('toccata di nuovo si chiude', (await openSeasons()).length === 0);
  await head(2).click(); await wait(900);

  // episodio → avanti → avanti → indietro = lista degli episodi
  for (const [name, goBack] of [['tasto', appBack], ['scorrimento', swipe]]) {
    await page.locator('.season.open .ep a.ep-t').nth(2).scrollIntoViewIfNeeded();
    const list = await at();
    await page.locator('.season.open .ep a.ep-t').nth(2).click(); await wait(900);
    const ep = await at();
    await page.click('.epd-nav a.next'); await wait(900);
    await page.click('.epd-nav a.next'); await wait(900);
    const moved = await at();
    check(`${name}: avanti due volte non allunga la cronologia (${ep.h} → ${moved.h}, livello ${moved.d})`, moved.h !== ep.h && moved.d === ep.d);
    await goBack();
    const b = await at();
    check(`${name}: indietro torna alla serie (${b.h})`, b.h === SHOW);
    check(`${name}: stagione ancora aperta e scroll ritrovato (${list.y} → ${b.y})`, JSON.stringify(await openSeasons()) === '[2]' && Math.abs(b.y - list.y) < 5);
  }

  // dalla serie, indietro = Libreria (da cui l'avevi aperta)
  await appBack();
  check('dalla serie indietro va in Libreria', (await at()).h === '#/libreria');
  await page.evaluate((h) => { location.hash = h; }, SHOW); await wait(900);

  // link col nome della serie dall'episodio: risale, non apre una copia
  await page.locator('.season.open .ep a.ep-t').first().click(); await wait(900);
  await page.click('.epd-show'); await wait();
  let p = await at();
  check(`nome della serie nell'episodio: risale (livello ${p.d})`, p.h === SHOW && p.d === 1);

  // Ripasso: cambiare stagione è di lato; episodio → indietro = Ripasso
  await page.locator('.season.open .season-rp').click(); await wait(900);
  const rp = await at();
  await page.click('.rp-seasons a:has-text("Stagione 3")'); await wait(900);
  const rp3 = await at();
  check(`Ripasso: cambio di stagione di lato (${rp3.h}, livello ${rp3.d})`, rp3.h.endsWith('/3') && rp3.d === rp.d);
  await page.locator('.rp-card').first().click(); await wait(900);
  await page.click('.epd-nav a.next'); await wait(900);
  await swipe();
  check('dall’episodio indietro torna al Ripasso', (await at()).h === rp3.h);
  await swipe();
  check('dal Ripasso indietro torna alla serie', (await at()).h === SHOW);

  // scheda della barra: si riparte dalla radice
  await page.locator('.season.open .ep a.ep-t').first().click(); await wait(900);
  await tab('cerca');
  p = await at();
  check(`scheda Cerca da un episodio: radice (${p.h}, livello ${p.d})`, p.h === '#/cerca' && p.d === 0 && p.route === 'cerca');
  await tab('prossimi'); await tab('home');
  p = await at();
  check(`cambiando scheda non si accumula niente (livello ${p.d})`, p.h === '#/home' && p.d === 0);

  // ricaricando su un episodio la profondità resta
  await page.evaluate((h) => { location.hash = h; }, SHOW); await wait(900);
  await head(2).waitFor();
  if (!(await openSeasons()).length) { await head(2).click(); await wait(900); }
  await page.locator('.season.open .ep a.ep-t').first().click(); await wait(900);
  await page.reload(); await page.waitForSelector('.epd-nav', { timeout: 15000 }); await wait(900);
  await page.click('.epd-nav a.next'); await wait(900);
  await appBack();
  check('dopo un ricaricamento indietro torna alla serie', (await at()).h === SHOW);
  await appBack();
  check('e poi alla Home', (await at()).h === '#/home');

  await browser.close();
  srv.kill();
  console.log(errors.length ? errors.join('\n') : 'tutto ok');
  process.exit(errors.length ? 1 : 0);
})();
