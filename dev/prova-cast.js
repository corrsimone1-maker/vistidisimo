// Prova (19/12/2026) della sezione «Personaggi» in fondo alla scheda di una serie e di un film (cast di TMDB:
// foto dell'attore, nome del personaggio, tocco = ricerca dell'attore fuori dall'app) e della rimozione di un
// campo con `set` ('' per note, poster, backdrop) che sopravvive al JSON della coda. Libreria finta.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeMocks } = require('./mock.js');
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = process.argv[2] || os.tmpdir();
const NOW = '2026-01-01T10:00:00.000Z';

(async () => {
  const lib = { v: 1, items: {
    'tv:300': { type: 'tv', id: 300, title: 'Serie Cast', year: 2020, status: 'watching', rating: null, added: NOW, last: NOW, fav: null, rewatch: 0, eps: { 1: { 1: '2026-02-01' } }, note: 'prova', poster: '/x.jpg' },
    'movie:301': { type: 'movie', id: 301, title: 'Film Cast', year: 2020, status: 'completed', rating: null, added: NOW, last: NOW, fav: null, rewatch: 0, seen: '2026-02-01' },
  }, lists: [] };
  const p = path.join(os.tmpdir(), `vds-prova-cast-${process.pid}.json`);
  fs.writeFileSync(p, JSON.stringify(lib));
  const M = makeMocks(p);
  const srv = spawn('python3', ['-m', 'http.server', '8146', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errors = [];
  const check = (label, ok) => { console.log(`${ok ? 'ok ' : 'NO '} ${label}`); if (!ok) errors.push('fallita: ' + label); };
  const base = 'http://127.0.0.1:8146/vistidisimo/';
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT' });
  await ctx.route('https://api.github.com/**', M.github);
  await ctx.route('https://api.themoviedb.org/**', M.tmdb);
  await ctx.route('https://image.tmdb.org/**', M.image);
  await ctx.addInitScript(() => { if (!localStorage.getItem('vds.ghToken')) { localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y'); } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  const texts = (sel) => page.$$eval(sel, (es) => es.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));

  // film
  await page.goto(base + '#/t/movie/301');
  await page.waitForSelector('.d-cast .cast-card');
  check(`film: personaggi ${(await texts('.cast-name')).join(' | ')}`, (await texts('.cast-name')).join('|') === 'Anna Rossi|Marco');
  check('titolo della sezione «Personaggi»', (await texts('.d-cast h2'))[0] === 'Personaggi');
  check('in fondo: dopo «Liste»', await page.evaluate(() => { const s = [...document.querySelectorAll('#view section')]; const i = s.findIndex((e) => e.classList.contains('d-cast')); return i === s.length - 1 && /Liste/.test(s[i - 1].textContent); }));
  check('nessun nome di attore scritto', !/Attrice Prima|Attore Secondo/.test(await page.$eval('.d-cast', (e) => e.textContent)));
  const a = await page.$eval('.cast-card', (e) => [e.getAttribute('href'), e.target, e.rel]);
  check(`tocco = ricerca dell'attore fuori dall'app (${a[0]})`, a[0] === 'https://www.google.com/search?q=Attrice%20Prima' && a[1] === '_blank' && /noopener/.test(a[2]));
  check('foto dove c\'è, iniziale dove manca', (await page.$$('.cast-card img')).length === 1 && (await texts('.cast-img span')).join('') === 'M');
  check('la riga non esce dallo schermo', await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  await page.$eval('.d-cast', (e) => e.scrollIntoView());
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'cast-film.png') });

  // serie
  await page.goto(base + '#/t/tv/300');
  await page.waitForSelector('.d-cast .cast-card');
  const tv = await texts('.cast-name');
  check(`serie: ${tv.join(' | ')}`, tv.join('|') === 'Adam|Jonas|Martha');
  check('serie: niente ospiti da una puntata né ruoli minori', !tv.includes('Barista') && !tv.includes('Ragazzo'));
  check('serie: Adam e Jonas dello stesso attore cercano lui', (await page.$$eval('.cast-card', (es) => es.slice(0, 2).map((e) => e.getAttribute('href')))).every((h) => h === 'https://www.google.com/search?q=Lui%20Protagonista'));
  await page.$eval('.d-cast', (e) => e.scrollIntoView());
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(OUT, 'cast-serie.png') });

  // titolo non in libreria: la sezione c'è lo stesso
  await page.goto(base + '#/t/movie/302');
  await page.waitForSelector('.d-head');
  await page.waitForTimeout(800);
  check('titolo non in libreria: personaggi anche lì', (await page.$$('.d-cast .cast-card')).length === 2);

  // rimozione che sopravvive al JSON della coda
  const r = await page.evaluate(async () => {
    const S = await import('./js/store.js');
    const A = await import('./js/actions.js');
    A.setNote('tv:300', '');
    const ops = JSON.parse(JSON.stringify(S.S.ops));
    const op = ops[ops.length - 1];
    const doc = { items: { 'tv:300': { type: 'tv', note: 'x', poster: '/p.jpg', backdrop: '/b.jpg', rating: 7 } } };
    return { fields: op.fields, mem: 'note' in S.item('tv:300') };
  });
  check(`«Togli»: l'operazione salvata porta note: '' (${JSON.stringify(r.fields)}) e in memoria il campo non c'è`, r.fields && r.fields.note === '' && !r.mem);
  await page.waitForTimeout(2600);
  check('GitHub: nota tolta', !('note' in JSON.parse(M.files['library.json']).items['tv:300']));
  await page.evaluate(async () => { const A = await import('./js/actions.js'); A.setArtwork('tv:300', 'poster', null); });
  await page.waitForTimeout(2600);
  check('GitHub: copertina ripristinata', !('poster' in JSON.parse(M.files['library.json']).items['tv:300']));

  await browser.close();
  srv.kill();
  console.log(errors.length ? 'ERRORI:\n' + errors.join('\n') : 'ERRORI: nessuno');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
