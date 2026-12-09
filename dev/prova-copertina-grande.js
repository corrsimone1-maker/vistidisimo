// Prova (9/12/2026): copertina in grande tenendo premuto nella pagina di un film o di una serie, e ricerca
// di un regista dal menu ≡ della Libreria. Libreria finta (non servono i dati veri).
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeMocks } = require('./mock.js');
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = process.argv[2] || os.tmpdir();

const NOW = '2026-11-01T10:00:00.000Z';
const mk = (type, id, title, status, extra = {}) => ({ type, id, title, year: 2014, status, rating: null, added: NOW, last: NOW, fav: null, rewatch: 0, ...extra });
const lib = {
  v: 1,
  items: {
    'movie:157336': mk('movie', 157336, 'Interstellar', 'completed', { seen: '2026-10-01', links: ['movie:27205'] }),
    'movie:27205': mk('movie', 27205, 'Inception', 'completed', { seen: '2026-10-02' }),
    'tv:100': mk('tv', 100, 'Serie in corso', 'watching', { eps: { 1: { 1: '2026-10-01' } } }),
  },
  lists: [],
};
const LIB = path.join(os.tmpdir(), 'vds-prova-copertina.json');
fs.writeFileSync(LIB, JSON.stringify(lib));

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8150', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const M = makeMocks(LIB);
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT' });
  await ctx.route('https://api.github.com/**', M.github);
  await ctx.route('https://api.themoviedb.org/**', M.tmdb);
  await ctx.route('https://image.tmdb.org/**', M.image);
  await ctx.addInitScript((scan) => {
    if (!localStorage.getItem('vds.ghToken')) { localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y'); localStorage.setItem('vds.news.scan', scan); }
  }, JSON.stringify(M.newsScanned()));
  const page = await ctx.newPage();
  const cdp = await ctx.newCDPSession(page);
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const check = (label, ok) => { console.log(`${ok ? 'ok ' : 'NO '} ${label}`); if (!ok) errors.push('fallita: ' + label); };
  const wait = (ms) => page.waitForTimeout(ms);
  const shot = (n) => page.screenshot({ path: path.join(OUT, n + '.png') });
  const base = 'http://127.0.0.1:8150/vistidisimo/';
  const touch = (type, x, y) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x, y }] });
  const mid = async (sel) => { const b = await page.locator(sel).first().boundingBox(); return [b.x + b.width / 2, b.y + b.height / 2, b]; };
  const isOpen = () => page.$('.zm').then(Boolean);
  const card = () => page.$eval('.zm-card', (e) => { const r = e.getBoundingClientRect(); return [r.left, r.top, r.width, r.height].map(Math.round); });
  const hold = async (sel, ms = 900) => { const [x, y] = await mid(sel); await touch('touchStart', x, y); await wait(ms); await touch('touchEnd'); await wait(150); return [x, y]; };

  // ---------- copertina in cima, film ----------
  await page.goto(base + '#/t/movie/157336');
  await page.waitForSelector('.d-poster img');
  await page.waitForSelector('.detail .pc-img img');
  await wait(900);
  const [x, y, small] = await mid('.d-poster');
  await touch('touchStart', x, y); await touch('touchEnd'); await wait(500);
  check('un tocco breve non apre niente', !(await isOpen()));
  await touch('touchStart', x, y); await wait(100); await touch('touchMove', x, y + 60); await wait(500); await touch('touchEnd');
  check('trascinando non si apre', !(await isOpen()));
  await page.evaluate(() => window.scrollTo(0, 0)); await wait(300);

  await touch('touchStart', x, y); await wait(430); await shot('z1-cresce'); await wait(600);
  check('tenendo premuto si apre', await isOpen());
  await touch('touchEnd'); await wait(300);
  check('alzando il dito resta aperta', await isOpen());
  const [l, t, w, h] = await card();
  console.log('    piccola', Math.round(small.width), '×', Math.round(small.height), '→ grande', w, '×', h);
  check('è al centro e non a tutto schermo', Math.abs(l + w / 2 - 196.5) < 2 && Math.abs(t + h / 2 - 426) < 2 && w < 393 * 0.8 && h < 852 * 0.7);
  check('sfondo sfocato', /blur/.test(await page.$eval('.zm-bg', (e) => getComputedStyle(e).backdropFilter || getComputedStyle(e).webkitBackdropFilter)));
  check('arriva la versione grande', (await page.$('.zm-hi.ok[src*="/w780/"]')) != null);
  await shot('z2-aperta');
  await touch('touchStart', 20, 30); await touch('touchEnd'); await wait(120);
  await shot('z3-chiude'); await wait(500);
  check('un tocco ovunque chiude', !(await isOpen()));
  check('la copertina piccola torna visibile', (await page.$eval('.d-poster img', (e) => getComputedStyle(e).visibility)) === 'visible');
  check('si resta sulla pagina', page.url().endsWith('#/t/movie/157336'));
  await hold('.d-poster');
  const [cx, cy] = await mid('.zm-card');
  await touch('touchStart', cx, cy); await touch('touchEnd'); await wait(500);
  check('chiude anche toccando la copertina grande', !(await isOpen()));

  // ---------- copertina della Collezione (è un link) ----------
  await page.locator('.detail .pc-img').first().scrollIntoViewIfNeeded();
  await wait(400);
  const other = '.detail a.pc[href="#/t/movie/27205"] .pc-img';
  await hold(other);
  check('Collezione: tenendo premuto si apre', await isOpen());
  check('Collezione: senza cambiare pagina', page.url().endsWith('#/t/movie/157336'));
  await shot('z4-collezione');
  await touch('touchStart', 20, 30); await touch('touchEnd'); await wait(500);
  check('Collezione: chiusa', !(await isOpen()) && page.url().endsWith('#/t/movie/157336'));
  const [ox, oy] = await mid(other);
  await touch('touchStart', ox, oy); await touch('touchEnd'); await wait(500);
  check('Collezione: il tocco breve apre ancora il titolo', page.url().endsWith('#/t/movie/27205'));

  // ---------- serie, e col mouse (Mac) ----------
  await page.goto(base + '#/t/tv/100');
  await page.waitForSelector('.d-poster img');
  await wait(900);
  const [sx, sy] = await mid('.d-poster');
  await page.mouse.move(sx, sy); await page.mouse.down(); await wait(900); await page.mouse.up(); await wait(200);
  check('serie, col mouse: si apre e resta', await isOpen());
  await page.keyboard.press('Escape'); await wait(500);
  check('Esc chiude', !(await isOpen()));
  await hold('.d-poster');
  await page.evaluate(() => history.back()); await wait(600);
  check('tornando indietro sparisce', !(await isOpen()));

  // ---------- cerca un regista ----------
  await page.goto(base + '#/libreria');
  await page.waitForSelector('.menu-btn');
  await page.click('.menu-btn');
  await page.waitForSelector('[data-m=registi]');
  await wait(400);
  await shot('r1-menu');
  await page.click('[data-m=registi]');
  check('la casella ha già il cursore', await page.evaluate(() => document.activeElement?.matches('[data-pz-d]')));
  await page.keyboard.type('fint');
  await page.waitForSelector('.pz-dir', { timeout: 6000 });
  const found = await page.$$eval('.pz-dir', (e) => e.map((n) => n.textContent.replace(/\s+/g, ' ').trim()));
  console.log('    trovati:', found.join(' | '));
  check('solo chi ha diretto qualcosa', found.length === 1 && found[0].startsWith('Regista Finta'));
  await shot('r2-risultati');
  await page.fill('[data-pz-d]', 'zzzz'); await wait(900);
  check('nessun risultato', /Nessun regista/.test(await page.$eval('.pz-dirs', (e) => e.textContent)));
  await page.fill('[data-pz-d]', 'regista');
  await page.waitForSelector('.pz-dir');
  await page.click('.pz-dir');
  await page.waitForSelector('.person-grid .pc');
  check('apre i suoi film', page.url().endsWith('#/persona/777') && (await page.$eval('.page-top h1', (e) => e.textContent.trim())) === 'Regista Finta');
  check('il foglio si chiude', (await page.$('.sheet-wrap')) == null);
  await shot('r3-film');

  console.log(errors.length ? `\nERRORI:\n${errors.join('\n')}` : '\nTutto a posto.');
  await browser.close(); srv.kill();
  process.exit(errors.length ? 1 : 0);
})();
