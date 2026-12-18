// Prova (18/12/2026): «Ora su…» e data digitale nelle Novità. Libreria finta, TMDB e Wikidata finti:
// - «Da guardare» che arrivano su una mia piattaforma → carta «Ora su Prime Video» col logo (+N se più d'una);
//   il primo controllo di un titolo memorizza soltanto (già su Prime = niente avviso); noleggio/acquisto e
//   piattaforme non mie non contano; titoli non «da guardare» non si controllano;
// - titolo delle Novità (saga) che arriva su Netflix: una carta sola, che prende il posto di quella delle Novità;
// - date digitali nelle carte delle Novità (due righe, solo digitale, in digitale nel futuro);
// - la × toglie l'avviso (arrivi.x su GitHub, anche da titolo delle Novità: newsOff), «Annulla» lo rimette,
//   resta tolto dopo la ricarica, si unisce con quello che un altro dispositivo ha scritto nel frattempo;
// - un controllo a settimana per titolo; il titolo che esce dalla piattaforma perde la carta.
// Lancia con TZ=UTC (le date della prova sono in UTC).
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeMocks } = require('./mock.js');
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = process.argv[2] || os.tmpdir();

const day = (off) => new Date(Date.now() + off * 86400000).toISOString().slice(0, 10);
const MESI = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const fmt = (s) => { const [y, m, d] = s.split('-').map(Number); return `${d} ${MESI[m - 1]}${y === new Date().getUTCFullYear() ? '' : ' ' + y}`; };
const NOW = '2026-11-01T10:00:00.000Z';
const mk = (type, id, title, status, extra = {}) => ({ type, id, title, year: 2024, status, rating: null, added: NOW, last: NOW, fav: null, rewatch: 0, ...(status === 'completed' && type === 'movie' ? { seen: '2026-10-01' } : {}), ...extra });
const plat = (id, n) => ({ id, n, l: `/logo_${id}.jpg` });
const lib = {
  v: 1,
  platforms: [plat(119, 'Amazon Prime Video'), plat(8, 'Netflix'), plat(222, 'Rai Play')],
  arrivi: {
    'movie:1': { v: [337] },
    'movie:3': { v: [] },
    'movie:4': { v: [] },
    'tv:10': { v: [] },
    'movie:6': { v: [] },
    'movie:99002': { v: [] },
  },
  items: Object.fromEntries([
    mk('movie', 1, 'Verity', 'planned'),
    mk('movie', 2, 'Già su Prime', 'planned'),
    mk('movie', 3, 'Solo noleggio', 'planned'),
    mk('movie', 4, 'Su Disney', 'planned'),
    mk('tv', 10, 'Serie gratis', 'planned'),
    mk('movie', 6, 'Già visto', 'completed'),
    mk('movie', 1008, 'Saga 1', 'completed'),
  ].map((it) => [`${it.type}:${it.id}`, it])),
  lists: [],
};
const PROV = {
  'movie:1': { flatrate: [119] },
  'movie:2': { flatrate: [119] },
  'movie:3': { rent: [119], buy: [8] },
  'movie:4': { flatrate: [337] },
  'tv:10': { free: [222], flatrate: [119] },
  'movie:6': { flatrate: [119] },
  'movie:99002': { flatrate: [8] },
};
const rel = (type, d, note = '') => ({ type, release_date: `${d}T00:00:00.000Z`, note });
const FILMS = {
  1008: { release_date: '2020-09-22', it: null, saga: true },
  99001: { title: 'Saga 2', release_date: day(-60), it: [rel(3, day(-25)), rel(4, day(-10))], saga: true },
  99002: { title: 'Saga 3', release_date: day(-5), it: [rel(3, day(-3))], saga: true },
  99003: { title: 'Saga 4', release_date: day(-40), it: [rel(4, day(-30))], saga: true },
  99004: { title: 'Saga 5', release_date: day(-20), it: [rel(3, day(-18)), rel(4, day(10))], saga: true },
};
const SAGA = { id: 55, name: 'Saga - Collezione', parts: Object.keys(FILMS).map(Number).map((id) => ({ id, title: FILMS[id].title || 'Saga 1', release_date: FILMS[id].release_date, poster_path: `/p_movie_${id}.jpg`, genre_ids: [18], original_language: 'en' })) };
const LIB = path.join(os.tmpdir(), 'vds-prova-arrivi.json');
fs.writeFileSync(LIB, JSON.stringify(lib));

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8173', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const M = makeMocks(LIB, { providers: PROV });
  const ok = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT' });
  await ctx.route('https://api.github.com/**', M.github);
  await ctx.route('https://image.tmdb.org/**', M.image);
  await ctx.route('https://query.wikidata.org/**', (r) => ok(r, { head: { vars: [] }, results: { bindings: [] } }));
  await ctx.route('https://api.themoviedb.org/**', (route) => {
    const u = new URL(route.request().url());
    const p = u.pathname.replace(/^\/3/, '');
    if (p === '/search/multi') return ok(route, { results: [] });
    if (p === '/collection/55') return ok(route, SAGA);
    if (/\/(aggregate_credits|credits)$/.test(p)) return ok(route, { cast: [] });
    const m = p.match(/^\/movie\/(\d+)$/);
    const f = m && FILMS[m[1]];
    if (!f) return M.tmdb(route);
    const append = u.searchParams.get('append_to_response') || '';
    return M.tmdb({ request: () => route.request(), fulfill: (o) => {
      const b = JSON.parse(o.body);
      Object.assign(b, { release_date: f.release_date }, f.title ? { title: f.title, original_title: f.title } : {}, f.saga ? { belongs_to_collection: { id: 55, name: SAGA.name } } : {});
      if (append.includes('release_dates')) b.release_dates = { results: [{ iso_3166_1: 'US', release_dates: [rel(3, f.release_date)] }, ...(f.it ? [{ iso_3166_1: 'IT', release_dates: f.it }] : [])] };
      return route.fulfill({ ...o, body: JSON.stringify(b) });
    } });
  });
  // gli altri titoli guardati risultano già controllati: il giro delle Novità prende solo la saga
  await ctx.addInitScript((scan) => {
    if (!localStorage.getItem('vds.ghToken')) { localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y'); localStorage.setItem('vds.news.scan', scan); }
  }, JSON.stringify(Object.fromEntries(Object.keys(lib.items).filter((k) => k !== 'movie:1008').map((k) => [k, Date.now()]))));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
  const check = (label, good) => { console.log(`${good ? 'ok ' : 'NO '} ${label}`); if (!good) errors.push('fallita: ' + label); };
  const wait = (ms) => page.waitForTimeout(ms);
  const shot = (n) => page.screenshot({ path: path.join(OUT, `ar-${n}.png`) });
  const base = 'http://127.0.0.1:8173/vistidisimo/';
  const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.trim().replace(/\s+/g, ' ')));
  const remote = () => JSON.parse(M.files['library.json']);
  const saved = async (test) => { for (let i = 0; i < 80; i++) { if (test(remote())) return true; await wait(100); } return false; };
  const noOverflow = () => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);
  const nowTitles = () => texts('.news .nv.now .nv-t');
  const allTitles = () => texts('.news .nv-t');

  await page.goto(base + '#/home');
  await page.waitForFunction(() => document.querySelectorAll('.news .nv.now').length >= 3, null, { timeout: 60000 }).catch(() => {});
  await wait(1500);
  await shot('1-home');

  // ---------- le carte «Ora su …» ----------
  const now = (await nowTitles()).sort();
  check(`carte «Ora su»: ${now.join(' | ')}`, now.join('|') === 'Saga 3|Serie gratis|Verity');
  const onTexts = await page.$$eval('.news .nv.now', (els) => Object.fromEntries(els.map((e) => [e.querySelector('.nv-t').textContent.trim(), e.querySelector('.nv-on').textContent.trim().replace(/\s+/g, ' ')])));
  check(`Verity: «${onTexts.Verity}»`, onTexts.Verity === 'Ora su Prime Video');
  check(`più piattaforme mie: «${onTexts['Serie gratis']}» (nel mio ordine)`, onTexts['Serie gratis'] === 'Ora su Prime Video +1');
  check(`titolo delle Novità: «${onTexts['Saga 3']}»`, onTexts['Saga 3'] === 'Ora su Netflix');
  check('logo della piattaforma nella carta', await page.$$eval('.news .nv.now[data-key="movie:1"] img.nv-logo', (e) => e.length === 1 && /logo_119/.test(e[0].src)));
  check('due loghi per «+1»', (await page.$$('.news .nv.now[data-key="tv:10"] img.nv-logo')).length === 2);
  check('una carta sola per Saga 3 (non anche quella delle Novità)', (await allTitles()).filter((t) => t === 'Saga 3').length === 1);
  check('le «Ora su» stanno prima delle altre Novità', await page.$$eval('.news .nv', (els) => { const i = els.findIndex((e) => !e.classList.contains('now')); return i === 3; }));
  check('«Tutte N» conta carte e Novità', /Tutte 6$/.test((await texts('.news .row-all'))[0]));
  const all = await allTitles();
  check('niente avviso per chi era già su Prime al primo controllo, noleggio, piattaforma non mia, già visto',
    !all.some((t) => /Già su Prime|Solo noleggio|Su Disney|Già visto/.test(t)));
  check('Home non più larga del telefono', await noOverflow());

  // ---------- date digitali ----------
  const cardText = (k) => page.$eval(`.news .nv[data-key="movie:${k}"]`, (e) => e.textContent.trim().replace(/\s+/g, ' '));
  const t2 = await cardText(99001);
  check(`due date: ${t2}`, t2.includes(`uscito il ${fmt(day(-25))}`) && t2.includes(`In digitale dal ${fmt(day(-10))}`));
  const t4 = await cardText(99003);
  check(`solo digitale: ${t4}`, t4.includes(`Film · in digitale dal ${fmt(day(-30))}`) && !t4.includes('uscito il'));
  const t5 = await cardText(99004);
  check(`digitale nel futuro: ${t5}`, t5.includes(`In digitale il ${fmt(day(10))}`));
  check('digitale futura in blu, le passate no', await page.$$eval('.news .nv[data-key="movie:99004"] .nv-when', (e) => e.length === 2 && !e[0].classList.contains('soon') && e[1].classList.contains('soon')) && await page.$$eval('.news .nv[data-key="movie:99001"] .nv-when.soon', (e) => e.length === 0));
  check('i film in uscita non in digitale restano come prima (una riga)', (await page.$$('.news .nv[data-key="movie:99003"] .nv-when')).length === 1);

  // ---------- salvato su GitHub ----------
  check('arrivi su GitHub: Verity ha Prime come arrivo', await saved((d) => d.arrivi?.['movie:1']?.v.join() === '337,119' && typeof d.arrivi['movie:1'].n?.[119] === 'number'));
  const R = remote().arrivi;
  check('già su Prime: memorizzato e basta (niente `n`)', R['movie:2']?.v.join() === '119' && !R['movie:2'].n);
  check('noleggio e acquisto non si memorizzano', R['movie:3'].v.length === 0 && !R['movie:3'].n);
  check('piattaforma non mia: memorizzata, nessun arrivo', R['movie:4'].v.join() === '337' && !R['movie:4'].n);
  check('serie gratis: gratis + abbonamento, due arrivi', R['tv:10'].v.slice().sort().join() === '119,222' && Object.keys(R['tv:10'].n).sort().join() === '119,222');
  check('titolo della saga: arrivo su Netflix', R['movie:99002'].v.join() === '8' && typeof R['movie:99002'].n?.[8] === 'number');
  check('non «da guardare»: non controllato', R['movie:6'].v.length === 0 && !M.log.providers.includes('movie:6') && !M.log.providers.includes('movie:1008'));
  check('commit leggibile', M.log.puts.some((p) => /Ora sulle tue piattaforme: .*Verity/.test(p.message || '')));
  check('library.json una voce per riga in «arrivi»', /\n"arrivi":\{\n"movie:1":/.test(M.files['library.json']));
  check('un solo controllo per titolo', Object.values(M.log.providers.reduce((a, k) => ((a[k] = (a[k] || 0) + 1), a), {})).every((n) => n === 1));

  // ---------- la × ----------
  const before = M.log.providers.length;
  await page.click('.news .nv.now[data-key="movie:1"] .nv-x');
  await wait(400);
  check('la × toglie «Verity»', !(await allTitles()).includes('Verity'));
  check('avviso con «Annulla»', (await texts('.toast')).some((t) => /Tolto dalle novità\s*Annulla/.test(t)));
  check('arrivi.x su GitHub', await saved((d) => d.arrivi['movie:1'].x?.join() === '119'));
  check('un «da guardare» non finisce in newsOff', !remote().newsOff);
  await page.click('.toast button').catch(() => {});
  await wait(400);
  check('«Annulla» lo rimette', (await allTitles()).includes('Verity'));
  check('e su GitHub x sparisce', await saved((d) => !d.arrivi['movie:1'].x));
  // un altro dispositivo scrive nel frattempo (sha cambiato): le due cose si uniscono
  {
    const d = remote();
    d.arrivi['movie:6'] = { v: [8], n: { 8: 5 } };
    M.files['library.json'] = JSON.stringify(d); M.shas['library.json'] = 'sha-altro';
  }
  await page.click('.news .nv.now[data-key="movie:1"] .nv-x');
  check('due dispositivi: restano tutte e due le modifiche', await saved((d) => d.arrivi['movie:1'].x?.join() === '119' && d.arrivi['movie:6']?.n?.[8] === 5));
  check('(con un conflitto sul salvataggio)', M.log.puts.some((p) => p.conflict));
  await page.click('.news .nv.now[data-key="movie:99002"] .nv-x');
  await wait(400);
  check('× su un titolo delle Novità: sparisce la carta intera', !(await allTitles()).includes('Saga 3'));
  check('…e sta in arrivi.x e in newsOff', await saved((d) => d.arrivi['movie:99002'].x?.join() === '8' && (d.newsOff || []).includes('movie:99002')));
  await shot('2-tolte');
  check('«Tutte» scende a 4', /Tutte 4$/.test((await texts('.news .row-all'))[0]));
  await wait(2000);
  await page.reload();
  await page.waitForSelector('.news .nv', { timeout: 20000 });
  await wait(2500);
  check('ricaricando restano tolte', !(await allTitles()).some((t) => /Verity|Saga 3/.test(t)) && (await nowTitles()).join() === 'Serie gratis');

  // ---------- pagina «Tutte» ----------
  await page.click('.news .row-all');
  await page.waitForSelector('.nv-list .nv');
  await wait(300);
  check('#/novita: le «Ora su» in cima', (await page.$$eval('.nv-list .nv', (e) => e[0].classList.contains('now'))) && (await texts('.page-top .count'))[0] === '4');
  await shot('3-tutte');
  check('#/novita non più larga del telefono', await noOverflow());

  // ---------- una volta a settimana ----------
  await page.goto(base + '#/home');
  await wait(300);
  const n0 = M.log.providers.length;
  await page.reload();
  await page.waitForSelector('.news .nv');
  await wait(6000);
  check(`riaprendo non si ricontrolla niente (${M.log.providers.length - n0} richieste)`, M.log.providers.length === n0);
  // passa più di una settimana per «Serie gratis»; ora esce da Rai Play e Prime
  PROV['tv:10'] = { rent: [119] };
  await page.evaluate(() => { const t = JSON.parse(localStorage.getItem('vds.arr.scan')); t['tv:10'] = Date.now() - 8 * 86400000; localStorage.setItem('vds.arr.scan', JSON.stringify(t)); });
  const puts0 = M.log.puts.length;
  await page.reload();
  await page.waitForSelector('.news .nv');
  await wait(6000);
  check('dopo otto giorni si ricontrolla solo quel titolo', M.log.providers.slice(n0).join() === 'tv:10');
  check('uscito dalle piattaforme: la carta sparisce', !(await nowTitles()).includes('Serie gratis'));
  check('nessuna scrittura inutile su GitHub (niente di nuovo da memorizzare)', M.log.puts.length === puts0);
  await shot('4-uscita');

  console.log(errors.length ? 'ERRORI:\n' + errors.join('\n') : 'tutto a posto');
  await browser.close();
  srv.kill();
  process.exit(errors.length ? 1 : 0);
})();
