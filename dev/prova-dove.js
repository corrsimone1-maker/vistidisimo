// Prova (17/12/2026): «Dove». Piattaforme scelte e riordinate nelle Impostazioni, foglio «Dove vederlo» (dove
// vederlo e dove l'ho visto in una schermata) nella pagina del titolo, filtri «Visti al cinema» e «Disponibili ora» in Libreria e liste,
// cache sul telefono. Usa una libreria finta (non servono i dati veri).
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
    'movie:1': mk('movie', 1, 'Su Netflix', 'planned'),
    'movie:2': mk('movie', 2, 'Solo a noleggio', 'planned'),
    'movie:3': mk('movie', 3, 'Canale dentro Prime', 'planned'),
    'movie:4': mk('movie', 4, 'Già visto', 'completed', { seen: '2026-10-01', rewatch: 2, note: 'Un appunto' }),
    'tv:10': mk('tv', 10, 'Serie in corso', 'watching', { eps: { 1: { 1: '2026-10-01' } } }),
    'tv:11': mk('tv', 11, 'Su Disney', 'planned'),
  },
  lists: [{ id: 'l1', title: 'Mista', added: NOW, items: [
    { key: 'movie:1', title: 'Su Netflix', year: 2015 }, { key: 'movie:2', title: 'Solo a noleggio', year: 2015 },
    { key: 'movie:3', title: 'Canale dentro Prime', year: 2015 }, { key: 'movie:4', title: 'Già visto', year: 2015 },
  ] }],
};
const PROV = {
  'movie:1': { flatrate: [8], rent: [350] },
  'movie:2': { rent: [119], buy: [350] },
  'movie:3': { flatrate: [582], buy: [119] },
  'movie:4': { free: [222] },
  'tv:10': { flatrate: [119, 8, 1796], free: [222], rent: [350] },
  'tv:11': { flatrate: [337] },
  'movie:99': { flatrate: [337], ads: [359] },
};
const LIB = path.join(os.tmpdir(), 'vds-prova-dove.json');
fs.writeFileSync(LIB, JSON.stringify(lib));

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8147', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const M = makeMocks(LIB, { providers: PROV });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true });
  await ctx.route('https://api.github.com/**', M.github);
  await ctx.route('https://api.themoviedb.org/**', M.tmdb);
  await ctx.route('https://image.tmdb.org/**', M.image);
  await ctx.addInitScript((news) => { if (!localStorage.getItem('vds.ghToken')) { localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y'); localStorage.setItem('vds.news.scan', news); } }, JSON.stringify(M.newsScanned()));
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: 'http://127.0.0.1:8147' });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const check = (label, ok) => { console.log(`${ok ? 'ok ' : 'NO '} ${label}`); if (!ok) errors.push('fallita: ' + label); };
  const remote = () => JSON.parse(M.files['library.json']);
  const saved = async (test) => { for (let i = 0; i < 80; i++) { if (test(remote())) return true; await page.waitForTimeout(100); } return false; };
  const base = 'http://127.0.0.1:8147/vistidisimo/';
  const wide = () => page.evaluate(() => Math.max(document.documentElement.scrollWidth, ...[...document.querySelectorAll('.sheet')].map((s) => s.scrollWidth)) <= 393);
  const texts = (sel) => page.$$eval(sel, (e) => e.map((x) => x.textContent.trim().replace(/\s+/g, ' ')));
  const closeSheet = async () => { await page.click('.sheet-wrap.in button.primary[data-close]'); await page.waitForSelector('.sheet-wrap', { state: 'detached' }); };
  const shot = (n) => page.screenshot({ path: path.join(OUT, n) });

  // ---------- Impostazioni ----------
  await page.goto(base + '#/impostazioni');
  await page.waitForSelector('.plat-sec');
  check('impostazioni: riga di JustWatch nei crediti', /JustWatch/.test(await page.$eval('.tmdb-note', (e) => e.textContent)));
  check('impostazioni: nessuna piattaforma scelta all’inizio', (await page.$$('.plat-sec .ro-row')).length === 0);
  await page.waitForTimeout(500);
  await page.click('[data-act=plat-edit]');
  await page.waitForSelector('.pl-sheet [data-p="8"]');
  const names = await texts('.pl-list .dv-name');
  check('elenco: Pirates in cima, film e serie insieme senza doppioni', names[0] === 'Pirates' && names.includes('Netflix') && names.includes('Mediaset Infinity') && new Set(names).size === names.length);
  for (const id of ['8', '582', 'pirates', '337']) await page.click(`.pl-list [data-p="${id}"]`);
  await shot('70-scelta-piattaforme.png');
  check('elenco: titolo e «Fatto» restano a vista', await page.evaluate(() => [...document.querySelectorAll('.pl-sheet .sheet-title, .pl-sheet button.primary')].every((x) => { const r = x.getBoundingClientRect(); return r.top >= 0 && r.bottom <= 852; })));
  await page.fill('.pl-q', 'para');
  check('elenco: la ricerca filtra', (await texts('.pl-list .dv-name')).every((n) => /para/i.test(n)) && (await page.$$('.pl-list [data-p]')).length === 2);
  check('elenco: niente di più largo dello schermo', await wide());
  await closeSheet();
  check('piattaforme salvate su GitHub nell’ordine di scelta', await saved((d) => (d.platforms || []).map((p) => p.id).join() === '8,582,pirates,337'));
  await page.waitForSelector('.plat-sec .ro-row >> nth=3');

  // trascina «Disney Plus» (ultima) in cima
  const rows = await page.$$('.plat-sec .ro-row');
  const handle = await rows[3].$('.ro-handle');
  await handle.scrollIntoViewIfNeeded();
  const h = await handle.boundingBox();
  const first = await rows[0].boundingBox();
  await page.mouse.move(h.x + h.width / 2, h.y + h.height / 2);
  await page.mouse.down();
  await page.mouse.move(h.x + h.width / 2, first.y + 4, { steps: 12 });
  await page.mouse.up();
  check('trascinando cambia l’ordine (salvato)', await saved((d) => d.platforms.map((p) => p.id).join() === '337,8,582,pirates'));
  await page.waitForTimeout(400);
  check('trascinando le piattaforme le liste restano', remote().lists.length === 1 && remote().lists[0].items.length === 4);
  await shot('71-le-mie-piattaforme.png');

  // ---------- pagina del titolo ----------
  await page.goto(base + '#/t/tv/10');
  await page.waitForSelector('[data-act=d-dove]');
  check('chip «Dove» accanto allo stato', await page.$eval('[data-act=d-dove]', (e) => e.parentElement.classList.contains('d-status-row') && !!e.parentElement.querySelector('.status-pill')));
  check('chip «Dove» alto come lo stato e sulla stessa riga', await page.evaluate(() => { const a = document.querySelector('.status-pill').getBoundingClientRect(); const b = document.querySelector('.dove-chip').getBoundingClientRect(); return Math.abs(a.top - b.top) < 1 && Math.abs(a.height - b.height) < 1; }));
  await page.waitForTimeout(400);
  await shot('72-titolo.png');
  check('aprendo la pagina nessuna richiesta di piattaforme', M.log.providers.length === 0);
  await page.click('[data-act=d-dove]');
  await page.waitForSelector('.dv-sheet .dv[data-id="8"]');
  await page.waitForTimeout(350);
  const ids = (sel) => page.$$eval(sel, (e) => e.map((x) => x.dataset.id || 'altre'));
  const order = await ids('.dv-sheet .dv-grid:not(.dv-other) .dv');
  console.log('    ordine:', order.join(' '));
  check('prima le mie nel mio ordine, poi le altre (no noleggio, no doppione «with Ads», no altri paesi)', order.join() === '8,pirates,119,222');
  check('bordino solo sulle mie', (await ids('.dv-sheet .dv.mine')).join() === '8,pirates');
  check('foglio: niente link', (await page.$$('.dv-sheet a')).length === 0);
  check('una schermata sola: niente schede', (await page.$$('.dv-sheet .seg, .dv-sheet [data-face]')).length === 0);
  check('sotto la riga: Cinema, DVD e «Altre»', (await ids('.dv-sheet .dv-other .dv')).join() === 'cinema,dvd,altre');
  await shot('73-dove-vederlo.png');
  await page.click('.dv-sheet [data-more]');
  console.log('    sotto:', (await texts('.dv-sheet .dv-other .dv-name')).join(' | '));
  check('«Altre»: le mie senza quel titolo, sotto la riga', (await ids('.dv-sheet .dv-other .dv')).join() === '337,582,cinema,dvd');
  await page.click('.dv-sheet [data-seen="8"]');
  await page.click('.dv-sheet [data-seen="cinema"]');
  check('due voci segnate, il foglio resta aperto', (await page.$$('.dv-sheet .dv.on')).length === 2);
  check('spunta sulla voce segnata, bordino solo su quelle che ho', (await page.$$('.dv-sheet .dv.on .dv-check')).length === 2 && (await page.$eval('.dv-sheet [data-id=cinema] .dv-logo', (e) => getComputedStyle(e).outlineStyle)) === 'none');
  check('salvate su GitHub', await saved((d) => (d.items['tv:10'].seenOn || []).map((x) => x.id).join() === '8,cinema'));
  check('commit leggibile', M.log.puts.some((p) => /visto al cinema/.test(p.message || '')));
  await shot('74-dove-l-ho-visto.png');
  await page.click('.dv-sheet [data-seen="cinema"]');
  check('toccata di nuovo si toglie', await saved((d) => (d.items['tv:10'].seenOn || []).map((x) => x.id).join() === '8'));
  await page.waitForTimeout(2000);
  check('`last` non cambia', remote().items['tv:10'].last === NOW);
  await closeSheet();

  // riaprendo: quelle segnate si vedono subito; togliendole non spariscono da sotto le dita
  await page.click('[data-act=d-dove]');
  await page.click('.dv-sheet [data-more]');
  await page.click('.dv-sheet [data-seen="337"]');
  await closeSheet();
  await page.click('[data-act=d-dove]');
  await page.waitForSelector('.dv-sheet .dv[data-id="337"]');
  check('riaprendo: la voce segnata sotto la riga è già in vista', (await ids('.dv-sheet .dv-other .dv')).join() === '337,cinema,dvd,altre');
  await page.click('.dv-sheet [data-seen="337"]');
  check('tolta, resta lì finché il foglio è aperto', (await ids('.dv-sheet .dv-other .dv')).join() === '337,cinema,dvd,altre' && !(await page.$('.dv-sheet [data-id="337"].on')));
  check('tolta anche su GitHub', await saved((d) => (d.items['tv:10'].seenOn || []).map((x) => x.id).join() === '8'));
  await closeSheet();

  // un altro dispositivo segna qualcosa nel frattempo: restano tutte e due
  {
    const d = remote();
    d.items['movie:4'].seenOn = [{ id: 'dvd', n: 'DVD/Blu-ray' }];
    M.files['library.json'] = JSON.stringify(d); M.shas['library.json'] = 'sha-altro';
  }
  await page.goto(base + '#/t/movie/4');
  await page.waitForSelector('[data-act=d-dove]');
  await page.evaluate(() => { document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForSelector('.note-chip');
  check('stato, ↻, «Dove» e post-it stanno sulla stessa riga, dentro lo schermo', await page.evaluate(() => {
    const r = [...document.querySelector('.d-status-row').children].map((x) => x.getBoundingClientRect());
    return r.length === 4 && r.every((x) => Math.abs(x.top - r[0].top) < 1 && x.right <= 393 - 16);
  }));
  await page.screenshot({ path: path.join(OUT, '74b-riga-piena.png') });
  await page.click('[data-act=d-dove]');
  await page.click('.dv-sheet [data-seen="cinema"]');
  check('due dispositivi: si uniscono', await saved((d) => (d.items['movie:4'].seenOn || []).map((x) => x.id).sort().join() === 'cinema,dvd'));
  await closeSheet();

  // non in libreria: solo «Dove vederlo»
  await page.goto(base + '#/t/movie/99');
  await page.waitForSelector('[data-act=d-dove]');
  await page.click('[data-act=d-dove]');
  await page.waitForSelector('.dv-sheet .dv[data-id="337"]');
  check('titolo non in libreria: solo dove vederlo, niente da segnare', (await page.$$('.dv-sheet [data-seen], .dv-sheet .dv-other')).length === 0 && /Dove vederlo/.test(await page.$eval('.dv-sheet .sheet-title', (e) => e.textContent)));
  await page.waitForTimeout(350);
  check('con «Da guardare» e «Visto» la riga non esce dallo schermo', await wide());
  await shot('75-non-in-libreria.png');
  await closeSheet();
  await shot('75b-riga-non-in-libreria.png');

  // solo a noleggio: nessuna piattaforma, resta Pirates
  await page.goto(base + '#/t/movie/2');
  await page.waitForSelector('[data-act=d-dove]');
  await page.click('[data-act=d-dove]');
  await page.waitForSelector('.dv-sheet .dv-msg');
  await page.waitForTimeout(300);
  check('solo noleggio: «Su nessuna piattaforma» e solo Pirates', /nessuna piattaforma/.test(await page.$eval('.dv-sheet .dv-msg', (e) => e.textContent)) && (await page.$$('.dv-sheet .dv-grid:not(.dv-other) .dv')).length === 1);
  await shot('76-solo-noleggio.png');
  await closeSheet();

  // ---------- Libreria ----------
  await page.goto(base + '#/libreria');
  await page.waitForSelector('.grid .pc');
  const cards = async () => (await texts('#lib-grid .pc-title, #list-grid .pc-title')).sort().join('|');
  check('«Visti al cinema» compare perché c’è un titolo segnato', !!(await page.$('[data-act=lib-cinema]')));
  await page.click('[data-act=lib-cinema]');
  check('filtro «Visti al cinema»', (await cards()) === 'Già visto');
  await shot('77-visti-al-cinema.png');
  await page.click('[data-act=lib-cinema]');
  M.log.providers.length = 0;
  await page.evaluate(() => localStorage.removeItem('vds.prov'));
  await page.reload();
  await page.waitForSelector('.grid .pc');
  await page.click('[data-act=lib-status][data-v=planned]');
  check('tra i «Da guardare»: «Disponibili ora» e non «Visti al cinema»', !!(await page.$('[data-act=lib-avail]')) && !(await page.$('[data-act=lib-cinema]')));
  await page.click('[data-act=lib-avail]');
  await page.waitForFunction(() => !document.querySelector('.dv-progress') && document.querySelectorAll('#lib-grid .pc').length === 3, null, { timeout: 8000 }).catch(() => {});
  console.log('    disponibili:', await cards());
  check('«Disponibili ora»: solo quelli sulle mie piattaforme (Pirates non conta)', (await cards()) === 'Canale dentro Prime|Su Disney|Su Netflix');
  await shot('78-disponibili-ora.png');
  check('si chiedono solo i «da guardare»', [...new Set(M.log.providers)].sort().join() === 'movie:1,movie:2,movie:3,tv:11');
  const n = M.log.providers.length;
  await page.waitForTimeout(700);
  await page.reload();
  await page.waitForSelector('#lib-grid .pc');
  await page.waitForTimeout(700);
  check('riaprendo: filtro ricordato e niente richieste nuove', M.log.providers.length === n && (await page.$$('#lib-grid .pc')).length === 3);
  await page.click('[data-act=lib-status][data-v=all]');
  check('fuori dai «Da guardare» il filtro non vale', (await page.$$('#lib-grid .pc')).length === 6);

  // ---------- liste ----------
  await page.goto(base + '#/lista/l1');
  await page.waitForSelector('#list-grid .pc');
  await page.click('[data-act=list-filters]');
  await page.waitForSelector('.lf-sheet [data-lf-cinema]');
  await page.click('.lf-sheet [data-lf-cinema]');
  await page.waitForTimeout(100);
  check('lista: «Visti al cinema»', (await cards()) === 'Già visto' && !!(await page.$('.lf-dot')));
  check('lista: «Copia» segue il filtro', /Copia 1 titolo/.test(await page.$eval('[data-lf-copy]', (e) => e.textContent)));
  await page.click('.lf-sheet [data-lf-status=planned]');
  await page.click('.lf-sheet [data-lf-avail]');
  await page.waitForTimeout(600);
  check('lista: «Disponibili ora»', (await cards()) === 'Canale dentro Prime|Su Netflix');
  await page.waitForTimeout(200);
  await shot('79-filtri-lista.png');
  check('lista: niente di più largo dello schermo', await wide());
  await closeSheet();

  check('nessun errore', errors.length === 0);
  if (errors.length) console.log(errors);
  await browser.close();
  srv.kill();
  process.exit(errors.length ? 1 : 0);
})();
