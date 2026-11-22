// Prova (22/11/2026): GitHub che non risponde affatto (richiesta appesa, non rifiutata). Simo ha visto
// «Non riesco a raggiungere GitHub (Load failed)» per più di un minuto con la rete di casa buona: senza un tempo
// massimo una richiesta appesa blocca anche i tentativi automatici (`pullNow` riusa la richiesta in corso).
// 1. avvio normale: nessun avviso;
// 2. GitHub appeso: dopo il tempo massimo (15 s) compare l'avviso di rete «GitHub non risponde», non dopo un minuto;
// 3. GitHub torna: la ripresa automatica (3 s dopo) toglie l'avviso, senza riaprire l'app;
// 4. una modifica mentre il salvataggio è appeso: resta in coda, e arriva su GitHub quando torna la rete.
// Usa una libreria finta (non servono i dati veri).
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeMocks } = require('./mock.js');
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = process.argv[2] || os.tmpdir();

const NOW = '2026-11-01T10:00:00.000Z';
const mk = (type, id, title, status, extra = {}) => ({ type, id, title, year: 2015, status, rating: null, added: NOW, last: NOW, fav: null, rewatch: 0, ...extra });
const lib = {
  v: 1,
  items: {
    'movie:129': mk('movie', 129, 'La città incantata', 'completed', { seen: '2026-10-01' }),
    'movie:130': mk('movie', 130, 'Film da vedere', 'planned'),
    'tv:100': mk('tv', 100, 'Serie in corso', 'watching', { eps: { 1: { 1: '2026-10-01', 2: '2026-10-02' } } }),
  },
  lists: [],
};
const LIB = path.join(os.tmpdir(), 'vds-prova-timeout.json');
fs.writeFileSync(LIB, JSON.stringify(lib));

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8159', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const M = makeMocks(LIB);
  let hang = false; // GitHub accetta la richiesta e non risponde mai
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT' });
  await ctx.route('https://api.github.com/**', (route) => (hang ? new Promise(() => {}) : M.github(route)));
  await ctx.route('https://image.tmdb.org/**', M.image);
  await ctx.route('https://api.themoviedb.org/**', M.tmdb);
  await ctx.route('https://query.wikidata.org/**', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: '{"results":{"bindings":[]}}' }));
  await ctx.addInitScript((sc) => {
    if (!localStorage.getItem('vds.ghToken')) {
      localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y');
      localStorage.setItem('vds.news.scan', JSON.stringify(sc));
    }
  }, M.newsScanned());
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  const check = (label, ok) => { console.log(`${ok ? 'ok ' : 'NO '} ${label}`); if (!ok) errors.push('fallita: ' + label); };
  const base = 'http://127.0.0.1:8159/vistidisimo/';
  const banner = () => page.$eval('.banner.bad', (b) => b.textContent.trim().replace(/\s+/g, ' ')).catch(() => '');
  const remote = (k) => JSON.parse(M.files['library.json']).items[k];

  // ---- 1. avvio normale ----
  await page.goto(base + '#/home');
  await page.waitForSelector('.pc', { timeout: 60000 });
  await page.waitForTimeout(1500);
  check('avvio normale: nessun avviso', !(await banner()));

  // ---- 2. GitHub appeso: l'avviso arriva dopo il tempo massimo, non dopo un minuto ----
  hang = true;
  await page.reload();
  const t0 = Date.now();
  await page.waitForSelector('.banner.bad', { timeout: 40000 });
  const dt = Date.now() - t0;
  const b2 = await banner();
  check(`richiesta appesa: avviso di rete dopo ${(dt / 1000).toFixed(1)} s: «${b2}»`, dt < 25000 && /Non riesco a raggiungere GitHub \(GitHub non risponde\)/.test(b2) && /riprovo da solo/.test(b2));
  check('niente «Apri Impostazioni» (non è il token)', !/Apri Impostazioni/.test(b2) && !(await page.$('a.banner.bad')));
  check('la libreria si vede lo stesso (copia sul dispositivo)', (await page.$$('.pc')).length > 0);
  await page.screenshot({ path: path.join(OUT, 'timeout-1-appeso.png') });

  // ---- 3. GitHub torna: riprova da solo, senza riaprire l'app ----
  hang = false;
  const t1 = Date.now();
  await page.waitForFunction(() => !document.querySelector('.banner.bad'), null, { timeout: 12000 }).catch(() => {});
  check(`GitHub torna: l'avviso sparisce da solo (${((Date.now() - t1) / 1000).toFixed(1)} s)`, !(await banner()));

  // ---- 4. salvataggio appeso: la modifica resta in coda e parte quando torna la rete ----
  await page.goto(base + '#/t/movie/129');
  await page.waitForSelector('.d-head');
  const favBefore = !!remote('movie:129')?.fav;
  hang = true;
  await page.click('[data-act=d-fav]');
  const t2 = Date.now();
  // il salvataggio parte 1,5 s dopo il tocco e dopo 25 s di attesa fallisce; l'avviso rosso sta in Home
  await page.waitForTimeout(29000);
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForSelector('.banner.bad', { timeout: 5000 }).catch(() => {});
  const dt2 = Date.now() - t2;
  const b4 = await banner();
  check(`salvataggio appeso: avviso dopo ${(dt2 / 1000).toFixed(1)} s: «${b4}»`, /Salvataggio non riuscito \(GitHub non risponde\)/.test(b4) && /riprovo tra poco/.test(b4));
  check('la modifica resta in coda sul dispositivo', await page.evaluate(() => JSON.parse(localStorage.getItem('vds.ops') || '[]').length > 0));
  hang = false;
  await page.evaluate(() => window.dispatchEvent(new Event('online')));
  await page.waitForTimeout(4000);
  const favAfter = !!remote('movie:129')?.fav;
  check(`arrivata su GitHub quando torna la rete (preferito ${favBefore} → ${favAfter})`, favAfter !== favBefore);
  check('coda vuota', await page.evaluate(() => JSON.parse(localStorage.getItem('vds.ops') || '[]').length === 0));

  console.log(errors.length ? 'ERRORI:\n' + errors.join('\n') : 'tutto a posto');
  await browser.close();
  srv.kill();
  process.exit(errors.length ? 1 : 0);
})();
