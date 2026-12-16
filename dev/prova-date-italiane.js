// Prova (15/12/2026): date italiane dei film al posto di quelle internazionali, nel dato «Uscita», in
// Prossimi → «In uscita» e nelle Novità. La data digitale si salva in meta.json e non si vede. Libreria finta.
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
const fmt = (s) => { const [y, m, d] = s.split('-').map(Number); return `${d} ${MESI[m - 1]} ${y}`; };
const NOW = '2026-11-01T10:00:00.000Z';
const mk = (id, title, status) => ({ type: 'movie', id, title, year: 2014, status, rating: null, added: NOW, last: NOW, fav: null, rewatch: 0, ...(status === 'completed' ? { seen: '2026-10-01' } : {}) });
const lib = {
  v: 1,
  items: Object.fromEntries([
    mk(1001, 'Al cinema', 'completed'), mk(1002, 'Senza data italiana', 'completed'), mk(1003, 'Solo disco anni dopo', 'completed'),
    mk(1004, 'Solo digitale', 'completed'), mk(1005, 'Tornato in sala', 'completed'), mk(1006, 'Fuori all’estero', 'planned'),
    mk(1007, 'Annunciato', 'planned'), mk(1008, 'Saga 1', 'completed'),
  ].map((it) => [`movie:${it.id}`, it])),
  lists: [],
};
const rel = (type, d, note = '') => ({ type, release_date: `${d}T00:00:00.000Z`, note });
// per ogni film: uscita internazionale e voci italiane
const FILMS = {
  1001: { release_date: '2014-11-05', it: [rel(1, '2014-10-30'), rel(3, '2014-11-06'), rel(4, '2015-03-31'), rel(5, '2015-04-02')] },
  1002: { release_date: '2012-03-10', it: null },
  1003: { release_date: '1960-06-16', it: [rel(5, '2015-09-09')] },
  1004: { release_date: '2021-12-10', it: [rel(4, '2021-12-24')] },
  1005: { release_date: '1999-03-31', it: [rel(3, '2019-04-01', 'Riedizione 20° anniversario'), rel(3, '1999-05-07')] },
  1006: { release_date: day(-30), it: [rel(3, day(20)), rel(4, day(80))] },
  1007: { release_date: day(15), it: [rel(3, day(45))] },
  1008: { release_date: '2020-09-22', it: null, saga: true },
  // nella saga di «Saga 1» e non in libreria: per le Novità
  99001: { title: 'Saga 2', release_date: day(-60), it: [rel(3, day(-25))], saga: true },
  99002: { title: 'Saga 3', release_date: day(-5), it: [rel(3, day(30))], saga: true },
};
const SAGA = { id: 55, name: 'Saga - Collezione', parts: [1008, 99001, 99002].map((id) => ({ id, title: FILMS[id].title || 'Saga 1', release_date: FILMS[id].release_date, poster_path: `/p_movie_${id}.jpg`, genre_ids: [18], original_language: 'en' })) };
const LIB = path.join(os.tmpdir(), 'vds-prova-date.json');
fs.writeFileSync(LIB, JSON.stringify(lib));

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8171', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const M = makeMocks(LIB);
  // meta.json di prima: un film senza la data italiana, che va richiesto una volta
  M.files['meta.json'] = JSON.stringify({ v: 1, items: { 'movie:1001': { t: 'Al cinema', ot: 'Al cinema', y: 2014, g: [18], l: 'en', c: ['US'], rt: 100, rd: '2014-11-05', co: 0, at: Date.now() } } });
  M.shas['meta.json'] = 'meta0';
  const asked = [];
  const ok = (route, body) => route.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(body) });
  const browser = await chromium.launch();
  const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 1, isMobile: true, hasTouch: true, locale: 'it-IT' });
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
    if (!u.searchParams.get('language')?.startsWith('en')) asked.push({ id: Number(m[1]), dates: append.includes('release_dates') });
    return M.tmdb({ request: () => route.request(), fulfill: (o) => {
      const b = JSON.parse(o.body);
      Object.assign(b, { release_date: f.release_date }, f.title ? { title: f.title, original_title: f.title } : {}, f.saga ? { belongs_to_collection: { id: 55, name: SAGA.name } } : {});
      if (append.includes('release_dates')) b.release_dates = { results: [{ iso_3166_1: 'US', release_dates: [rel(3, f.release_date)] }, ...(f.it ? [{ iso_3166_1: 'IT', release_dates: f.it }] : [])] };
      return route.fulfill({ ...o, body: JSON.stringify(b) });
    } });
  });
  await ctx.addInitScript((scan) => {
    if (!localStorage.getItem('vds.ghToken')) { localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y'); localStorage.setItem('vds.news.scan', scan); }
  }, JSON.stringify(Object.fromEntries(Object.keys(lib.items).filter((k) => k !== 'movie:1008').map((k) => [k, Date.now()]))));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const check = (label, good) => { console.log(`${good ? 'ok ' : 'NO '} ${label}`); if (!good) errors.push('fallita: ' + label); };
  const wait = (ms) => page.waitForTimeout(ms);
  const shot = (n) => page.screenshot({ path: path.join(OUT, `dt-${n}.png`) });
  const base = 'http://127.0.0.1:8171/vistidisimo/';
  const texts = (sel) => page.$$eval(sel, (els) => els.map((e) => e.textContent.trim().replace(/\s+/g, ' ')));
  const bodyText = () => page.evaluate(() => document.querySelector('#view, main, body').innerText);

  await page.goto(base + '#/home');
  await page.waitForSelector('.news .nv-t', { timeout: 20000 });
  await wait(12000);
  const meta = () => JSON.parse(M.files['meta.json']).items;
  check('il film già in meta.json senza data italiana è stato richiesto', meta()['movie:1001']?.ri === '2014-11-06');
  check('la data digitale è salvata', meta()['movie:1001']?.dg === '2015-03-31');
  check('senza voci italiane: ri nullo, niente dg', meta()['movie:1002']?.ri === null && !('dg' in meta()['movie:1002']));
  check('la data internazionale resta in rd', meta()['movie:1001']?.rd === '2014-11-05');
  check('tutte le richieste dei film chiedono release_dates', asked.length > 0 && asked.every((a) => a.dates));

  // ---------- Novità: data italiana ----------
  const news = await texts('.news .nv');
  console.log('    ', news);
  check('Novità: uscito con la data italiana', news.some((s) => s.includes('Saga 2') && s.includes(`uscito il ${fmt(day(-25)).replace(/ \d{4}$/, '')}`)));
  check('Novità: non ancora uscito in Italia → «esce il»', news.some((s) => s.includes('Saga 3') && s.includes(`esce il ${fmt(day(30)).replace(/ \d{4}$/, '')}`)));
  await shot('1-home');

  // ---------- «Uscita» ----------
  const uscita = async (id) => {
    await page.goto(base + `#/t/movie/${id}`);
    await page.waitForSelector('.detail');
    await wait(900);
    const t = await bodyText();
    return { date: (t.match(/USCITA\s+([^\n]+)/i) || [])[1]?.trim(), t };
  };
  const cases = [[1001, '2014-11-06', 'cinema'], [1002, '2012-03-10', 'senza data italiana'], [1003, '1960-06-16', 'solo disco anni dopo'],
    [1004, '2021-12-24', 'solo digitale'], [1005, '1999-05-07', 'riedizione ignorata'], [1006, day(20), 'fuori all’estero, non in Italia']];
  for (const [id, want, label] of cases) {
    const r = await uscita(id);
    check(`Uscita, ${label}: ${r.date}`, r.date === fmt(want));
    if (id === 1001) { check('la data digitale non si vede', !/31 mar 2015|digitale/i.test(r.t)); await shot('2-uscita'); }
  }

  // ---------- Prossimi → In uscita ----------
  await page.goto(base + '#/prossimi');
  await page.click('[data-act="up-tab"][data-v="air"]');
  await wait(500);
  const rows = await texts('.day');
  console.log('    ', rows);
  check('In uscita: il film già fuori all’estero compare con la data italiana', rows.length === 2 && rows[0].includes('Fuori all’estero') && rows[0].includes('tra 20 giorni'));
  check('In uscita: l’annunciato è sotto la data italiana', rows[1]?.includes('Annunciato') && rows[1].includes('tra 45 giorni'));
  await shot('3-in-uscita');

  // ---------- riapertura: niente richieste ripetute ----------
  asked.length = 0;
  await page.goto(base + '#/home');
  await page.reload();
  await page.waitForSelector('.news .nv-t');
  await wait(5000);
  check(`riaprendo non si richiede niente (${asked.length})`, asked.length === 0);

  // ---------- copia sul telefono di prima (senza data italiana): si richiede ----------
  await page.evaluate(() => {
    const c = JSON.parse(localStorage.getItem('vds.col.tm'));
    for (const e of Object.values(c)) { delete e.ri; delete e.riAt; }
    localStorage.setItem('vds.col.tm', JSON.stringify(c));
  });
  await page.reload();
  await page.waitForSelector('.news .nv-t');
  await wait(5000);
  const again = await texts('.news .nv');
  check('vecchia copia: la data italiana torna', again.some((s) => s.includes('Saga 2') && s.includes(fmt(day(-25)).replace(/ \d{4}$/, ''))));
  check(`e si richiedono solo i due film delle novità (${asked.map((a) => a.id)})`, asked.length === 2);

  console.log(errors.length ? errors : 'tutto ok');
  await browser.close();
  srv.kill();
  process.exit(errors.length ? 1 : 0);
})();
