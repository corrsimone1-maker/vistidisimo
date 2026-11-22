// Prova (22/11/2026): memoria del telefono piena. localStorage è piccolo (circa 5 MB per sito, condiviso con gli
// altri siti di Simo su GitHub Pages) e quando finisce setItem lancia un errore: prima l'app lo ignorava.
// A. poco spazio e delle cache da buttare: la coda delle modifiche si salva lo stesso, la cache più pesante
//    (vds.wd) viene tolta, niente avviso;
// B. nessuno spazio e niente da buttare: compare l'avviso rosso in Home, e la modifica arriva comunque su GitHub;
// C. Impostazioni mostra quanto occupa la memoria (app e altri siti).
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
const LIB = path.join(os.tmpdir(), 'vds-prova-memoria.json');
fs.writeFileSync(LIB, JSON.stringify(lib));

// riempie la memoria con una chiave estranea (come farebbero gli altri siti) fino a lasciare `free` caratteri
function fillStorage({ free, drop }) {
  // (drop: prima toglie le cache, nello stesso istante, perché l'app le rifà da sola in sottofondo)
  if (drop) for (const c of ['vds.wd', 'vds.col.tm', 'vds.col.cast', 'vds.col.tt', 'vds.sagas', 'vds.mal.node', 'vds.mal.fr', 'vds.mal.map', 'vds.mal.ro', 'vds.filler']) localStorage.removeItem(c);
  const k = 'altro.sito';
  localStorage.removeItem(k);
  let cur = ''; let chunk = 262144;
  while (chunk >= 1) {
    try { localStorage.setItem(k, cur + 'x'.repeat(chunk)); cur += 'x'.repeat(chunk); } catch { chunk >>= 1; }
  }
  localStorage.setItem(k, cur.slice(0, Math.max(0, cur.length - free)));
  return cur.length;
}

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8160', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const M = makeMocks(LIB);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT' });
  await ctx.route('https://api.github.com/**', M.github);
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
  const base = 'http://127.0.0.1:8160/vistidisimo/';
  const banner = () => page.$eval('.banner.bad', (b) => b.textContent.trim().replace(/\s+/g, ' ')).catch(() => '');
  const remote = (k) => JSON.parse(M.files['library.json']).items[k];
  const ls = (k) => page.evaluate((key) => localStorage.getItem(key), k);

  await page.goto(base + '#/home');
  await page.waitForSelector('.pc', { timeout: 60000 });
  await page.waitForTimeout(1500);
  check('avvio normale: nessun avviso', !(await banner()));

  // ---- C. Impostazioni: quanto occupa la memoria ----
  await page.goto(base + '#/impostazioni');
  await page.waitForSelector('.set-sec');
  const memTxt = await page.$$eval('.set-sec p', (ps) => (ps.map((p) => p.textContent.trim()).find((t) => /Memoria del telefono/.test(t)) || ''));
  check(`Impostazioni mostra la memoria: «${memTxt}»`, /Memoria del telefono: [\d,]+ MB usati su circa 5 \(app [\d,]+/.test(memTxt));

  // ---- A. poco spazio, cache da buttare ----
  await page.goto(base + '#/t/movie/129');
  await page.waitForSelector('.d-head');
  await page.evaluate(() => {
    localStorage.setItem('vds.wd', JSON.stringify({ v: 2, items: { a: 'y'.repeat(300000) } }));
    localStorage.setItem('vds.col.tm', JSON.stringify({ a: 'z'.repeat(100000) }));
  });
  const filled = await page.evaluate(fillStorage, { free: 20, drop: false });
  console.log(`   (memoria riempita: ${filled} caratteri di un sito estraneo, ne restano 20)`);
  const favBefore = !!remote('movie:129')?.fav;
  await page.click('[data-act=d-fav]');
  await page.waitForTimeout(300);
  const wdAfter = await ls('vds.wd');
  const opsRaw = await ls('vds.ops');
  check('poco spazio: la cache più pesante (vds.wd) viene tolta', wdAfter == null);
  check('poco spazio: la coda delle modifiche è salvata sul telefono', !!opsRaw && JSON.parse(opsRaw).length > 0);
  await page.goto(base + '#/home');
  await page.waitForSelector('.pc');
  check('poco spazio: niente avviso (c\'era da buttare)', !/Memoria del telefono piena/.test(await banner()));
  await page.waitForTimeout(3500);
  check(`arrivata su GitHub (preferito ${favBefore} → ${!!remote('movie:129')?.fav})`, !!remote('movie:129')?.fav !== favBefore);

  // ---- B. nessuno spazio e niente da buttare ----
  await page.goto(base + '#/t/movie/130');
  await page.waitForSelector('.d-head');
  await page.waitForTimeout(800);
  await page.evaluate(fillStorage, { free: 0, drop: true });
  const fav2 = !!remote('movie:130')?.fav;
  await page.click('[data-act=d-fav]');
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForSelector('.pc');
  await page.waitForTimeout(200);
  const b2 = await banner();
  check(`memoria piena e niente da buttare: avviso in Home: «${b2}»`, /Memoria del telefono piena/.test(b2) && /tieni aperta l’app/.test(b2));
  await page.screenshot({ path: path.join(OUT, 'memoria-1-piena.png') });
  await page.waitForTimeout(3500);
  check(`la modifica arriva comunque su GitHub (preferito ${fav2} → ${!!remote('movie:130')?.fav})`, !!remote('movie:130')?.fav !== fav2);

  // ---- il posto torna: l'avviso sparisce al primo salvataggio riuscito ----
  await page.evaluate(() => localStorage.removeItem('altro.sito'));
  await page.goto(base + '#/t/movie/130');
  await page.waitForSelector('.d-head');
  await page.click('[data-act=d-fav]');
  await page.waitForTimeout(3500);
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForSelector('.pc');
  check('con di nuovo posto l\'avviso sparisce', !/Memoria del telefono piena/.test(await banner()));

  console.log(errors.length ? 'ERRORI:\n' + errors.join('\n') : 'tutto a posto');
  await browser.close();
  srv.kill();
  process.exit(errors.length ? 1 : 0);
})();
