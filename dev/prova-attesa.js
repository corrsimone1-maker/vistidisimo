// Prova (18/12/2026) di «Aspetto che finisca»: etichetta `wait` dal menu ⋯ del titolo, finestra «Stagione
// completa» una volta sola (`waited`, operazione `wan`, anche su un altro dispositivo), nessun doppione con
// «Nuova stagione», stagione già vista tutta = etichetta tolta senza finestra. Usa una libreria finta.
const { chromium } = require('playwright');
const { spawn } = require('child_process');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { makeMocks } = require('./mock.js');
const ROOT = path.resolve(__dirname, '..', '..');
const OUT = process.argv[2] || os.tmpdir();

const pad = (n) => String(n).padStart(2, '0');
const day = (off) => { const d = new Date(); d.setDate(d.getDate() + off); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`; };
const NOW = '2026-01-01T10:00:00.000Z';
const seasonEps = (s, n) => ({ [s]: Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, '2026-02-01'])) });
const mk = (id, title, status, extra = {}) => ({ type: 'tv', id, title, year: 2020, status, rating: null, added: NOW, last: NOW, fav: null, rewatch: 0, ...extra });
const mm = (id, title, ss, le, ne, st = 'Returning Series') => ({ t: title, p: `/p_tv_${id}.jpg`, b: `/b_tv_${id}.jpg`, st, ss, le, ne, g: [18], l: 'en', c: ['US'], rt: 44, at: Date.now() });
const S2 = [[1, 8, '2024-01-01'], [2, 8, '2025-01-01']];

// serie: chiave → { it, m }
const SERIES = {
  'tv:100': { it: mk(100, 'Serie A', 'watching', { eps: seasonEps(1, 8), wait: 2 }), m: mm(100, 'Serie A', S2, [2, 8, day(-1)], null) },
  'tv:101': { it: mk(101, 'Serie B', 'planned', { wait: 1 }), m: mm(101, 'Serie B', [[1, 10, '2025-01-01']], [1, 10, day(-3)], null) },
  'tv:102': { it: mk(102, 'Serie C', 'watching', { eps: seasonEps(1, 8), wait: 2 }), m: mm(102, 'Serie C', S2, [2, 5, day(-1)], [2, 6, day(5), '']) },
  'tv:103': { it: mk(103, 'Serie D', 'uptodate', { eps: { ...seasonEps(1, 8), ...seasonEps(2, 8) }, wait: 2 }), m: mm(103, 'Serie D', S2, [2, 8, day(-2)], null) },
  'tv:104': { it: mk(104, 'Serie E', 'uptodate', { eps: { ...seasonEps(1, 8), ...seasonEps(2, 8) }, wait: 3 }), m: mm(104, 'Serie E', [[1, 8, '2024-01-01'], [2, 8, '2025-01-01'], [3, 8, day(-2)]], [3, 2, day(-1)], [3, 3, day(6), '']) },
  'tv:105': { it: mk(105, 'Serie F', 'dropped', { eps: seasonEps(1, 8), wait: 2 }), m: mm(105, 'Serie F', S2, [2, 8, day(-1)], null) },
  'tv:106': { it: mk(106, 'Serie G', 'uptodate', { eps: { ...seasonEps(1, 8), ...seasonEps(2, 8) } }), m: mm(106, 'Serie G', [[1, 8, '2024-01-01'], [2, 8, '2025-01-01'], [3, 8, day(-1)]], [3, 1, day(-1)], [3, 2, day(6), '']) },
  'tv:107': { it: mk(107, 'Serie H', 'watching', { eps: seasonEps(1, 8), wait: 2, waited: 2 }), m: mm(107, 'Serie H', S2, [2, 8, day(-1)], null) },
  // per il menu ⋯: una stagione in corso, una serie finita
  'tv:110': { it: mk(110, 'Serie in corso', 'watching', { eps: seasonEps(1, 3) }), m: mm(110, 'Serie in corso', [[1, 8, day(-30)]], [1, 3, day(-2)], [1, 4, day(5), '']) },
  'tv:111': { it: mk(111, 'Serie finita', 'completed', { eps: seasonEps(1, 8) }), m: mm(111, 'Serie finita', [[1, 8, '2020-01-01']], [1, 8, '2020-03-01'], null, 'Ended') },
};
const film = { type: 'movie', id: 120, title: 'Un film', year: 2020, status: 'completed', rating: null, added: NOW, last: NOW, fav: null, rewatch: 0, seen: '2026-02-01' };

let n = 0;
function setup(keys, { movie = false } = {}) {
  const lib = { v: 1, items: {}, lists: [] };
  const meta = { v: 1, items: {} };
  for (const k of keys) { lib.items[k] = JSON.parse(JSON.stringify(SERIES[k].it)); meta.items[k] = SERIES[k].m; }
  if (movie) lib.items['movie:120'] = film;
  const p = path.join(os.tmpdir(), `vds-prova-attesa-${process.pid}-${++n}.json`);
  fs.writeFileSync(p, JSON.stringify(lib));
  const M = makeMocks(p, { newSeasons: true });
  M.files['meta.json'] = JSON.stringify(meta); M.shas['meta.json'] = 'meta0';
  M.lib = lib;
  return M;
}

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8144', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errors = [];
  const check = (label, ok) => { console.log(`${ok ? 'ok ' : 'NO '} ${label}`); if (!ok) errors.push('fallita: ' + label); };
  const base = 'http://127.0.0.1:8144/vistidisimo/';

  async function device(M) {
    const ctx = await browser.newContext({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 2, isMobile: true, hasTouch: true, locale: 'it-IT' });
    await ctx.route('https://api.github.com/**', M.github);
    await ctx.route('https://api.themoviedb.org/**', M.tmdb);
    await ctx.route('https://image.tmdb.org/**', M.image);
    await ctx.addInitScript(() => { if (!localStorage.getItem('vds.ghToken')) { localStorage.setItem('vds.ghToken', 'x'); localStorage.setItem('vds.tmdbToken', 'y'); } });
    const page = await ctx.newPage();
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message));
    page.on('console', (m) => { if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) errors.push('console: ' + m.text()); });
    return { ctx, page };
  }
  const shot = async (page, name) => { await page.waitForTimeout(450); await page.screenshot({ path: path.join(OUT, name + '.png') }); };
  const text = (page, sel) => page.$eval(sel, (e) => e.textContent.replace(/\s+/g, ' ').trim()).catch(() => '(manca)');
  const texts = (page, sel) => page.$$eval(sel, (es) => es.map((e) => e.textContent.replace(/\s+/g, ' ').trim()));
  const remote = (M) => JSON.parse(M.files['library.json']).items;
  const noOverflow = (page, sel) => page.evaluate((s) => document.documentElement.scrollWidth <= innerWidth && [...document.querySelectorAll(s)].every((e) => e.getBoundingClientRect().right <= innerWidth + 1), sel);

  // 0. regole (derive.js)
  {
    const M = setup(['tv:100']);
    const { ctx, page } = await device(M);
    await page.goto(base + '#/home');
    await page.waitForSelector('#view .pc, #view .home, #view h1');
    const r = await page.evaluate(async ([d1, f5]) => {
      const D = await import('./js/derive.js');
      const m = (o = {}) => ({ ss: [[1, 8, '2024-01-01'], [2, 8, '2025-01-01']], le: [2, 8, d1], ne: null, st: 'Returning Series', ...o });
      const it = (o = {}) => ({ type: 'tv', status: 'watching', added: '2025-01-01T10:00:00Z', eps: { 1: { 1: '' } }, wait: 2, ...o });
      const all2 = Object.fromEntries(Array.from({ length: 8 }, (_, i) => [i + 1, '']));
      const j = (x) => JSON.stringify(x);
      return {
        finita: D.seasonAired(m(), 2),
        aMeta: D.seasonAired(m({ le: [2, 5, d1], ne: [2, 6, f5, ''] }), 2),
        neStessa: D.seasonAired(m({ ne: [2, 9, f5, ''] }), 2),
        senzaLe: D.seasonAired(m({ le: null }), 2),
        stagioneDopo: D.seasonAired(m({ ss: [[1, 8, '2024-01-01'], [2, 8, '2025-01-01'], [3, 8, d1]], le: [3, 1, d1], ne: [3, 2, f5, ''] }), 2),
        stagioneInesistente: D.seasonAired(m(), 7),
        assoluta: D.seasonAired({ ss: [[1, 25, '2020-01-01'], [2, 25, '2021-01-01']], le: [2, 50, d1], ne: null }, 2),
        assolutaMeta: D.seasonAired({ ss: [[1, 25, '2020-01-01'], [2, 25, '2021-01-01']], le: [2, 49, d1], ne: [2, 50, f5, ''] }, 2),
        wsProssimo: D.waitSeason(m({ le: [2, 5, d1], ne: [2, 6, f5, ''] })),
        wsTraStagioni: D.waitSeason(m({ ss: [[1, 8, '2024-01-01'], [2, 8, '2025-01-01'], [3, 8, f5]], ne: [3, 1, f5, ''] })),
        wsFinita: D.waitSeason(m()),
        wsSenzaProssimo: D.waitSeason(m({ le: [2, 4, d1] })),
        wsNull: D.waitSeason(null),
        done: j(D.waitDone(it(), m())),
        doneVista: j(D.waitDone(it({ eps: { 1: { 1: '' }, 2: all2 } }), m())),
        doneGiaFatta: j(D.waitDone(it({ waited: 2 }), m())),
        doneAbbandonata: j(D.waitDone(it({ status: 'dropped' }), m())),
        doneNoWait: j(D.waitDone(it({ wait: 0 }), m())),
        doneFilm: j(D.waitDone({ ...it(), type: 'movie' }, m())),
        doneNonFinita: j(D.waitDone(it(), m({ le: [2, 5, d1], ne: [2, 6, f5, ''] }))),
        nsSenza: j(D.newSeason(it({ wait: 0, status: 'uptodate', eps: {}, announced: 0 }), m({ ss: [[1, 8, '2024-01-01'], [2, 8, '2025-01-01'], [3, 8, d1]], le: [3, 1, d1], ne: [3, 2, f5, ''] }))),
        nsConWait: j(D.newSeason(it({ wait: 3, status: 'uptodate', eps: {} }), m({ ss: [[1, 8, '2024-01-01'], [2, 8, '2025-01-01'], [3, 8, d1]], le: [3, 1, d1], ne: [3, 2, f5, ''] }))),
      };
    }, [day(-1), day(5)]);
    const want = {
      finita: true, aMeta: false, neStessa: false, senzaLe: false, stagioneDopo: true, stagioneInesistente: false, assoluta: true, assolutaMeta: false,
      wsProssimo: 2, wsTraStagioni: 3, wsFinita: 0, wsSenzaProssimo: 2, wsNull: 0,
      done: JSON.stringify({ n: 2, d: day(-1), cnt: 8, seen: false }),
      doneVista: JSON.stringify({ n: 2, d: day(-1), cnt: 8, seen: true }),
      doneGiaFatta: 'null', doneAbbandonata: 'null', doneNoWait: 'null', doneFilm: 'null', doneNonFinita: 'null',
      nsConWait: 'null',
    };
    for (const [k, v] of Object.entries(want)) check(`regola ${k}: ${r[k]}`, r[k] === v || (typeof v === 'number' && r[k] === v));
    check(`senza etichetta «Nuova stagione» c'è: ${r.nsSenza}`, r.nsSenza !== 'null' && JSON.parse(r.nsSenza).n === 3);
    await ctx.close();
  }

  // 1. due serie con la stagione aspettata finita: una finestra sola, con le altre ignorate
  const M1 = setup(['tv:100', 'tv:101', 'tv:102', 'tv:103', 'tv:104', 'tv:105', 'tv:107']);
  {
    const { ctx, page } = await device(M1);
    await page.goto(base + '#/home');
    await page.waitForSelector('.ns-wrap.in .ns');
    check(`titolo: ${await text(page, '.ns-k')}`, (await text(page, '.ns-k')) === 'Stagioni complete');
    const cards = await texts(page, '.ns-card');
    console.log('    schede:', cards.join(' | '));
    check('due schede (A e B): non C (non finita), D (già vista), E (nuova stagione sospesa), F (abbandonata), H (già mostrata)', cards.length === 2 && cards[0].includes('Serie A') && cards[1].includes('Serie B'));
    const smalls = await texts(page, '.ns-card small');
    check(`righe: ${smalls.join(' / ')}`, smalls[0] === 'Finita ieri · 8 episodi' && smalls[1].startsWith('Finita ') && smalls[1].endsWith(' · 10 episodi'));
    check('stagioni giuste', (await texts(page, '.ns-s')).join(',') === 'Stagione 2,Stagione 1');
    check('solo «Ok» con più serie', (await texts(page, '.ns-actions .btn')).join(',') === 'Ok');
    check('niente esce dallo schermo', await noOverflow(page, '.ns *'));
    await shot(page, 'at1-stagioni-complete');
    await page.click('[data-ns-ok]');
    await page.waitForSelector('.ns-wrap', { state: 'detached' });
    await page.waitForTimeout(2800);
    const r = remote(M1);
    check(`A: waited 2, etichetta tolta, announced ≥ 2 (${r['tv:100'].waited}, ${r['tv:100'].wait}, ${r['tv:100'].announced})`, r['tv:100'].waited === 2 && r['tv:100'].wait === undefined && r['tv:100'].announced >= 2);
    check('B: waited 1, etichetta tolta', r['tv:101'].waited === 1 && r['tv:101'].wait === undefined);
    check('C (non finita) resta in attesa', r['tv:102'].wait === 2 && r['tv:102'].waited === undefined);
    check('D (già vista tutta): etichetta tolta senza finestra', r['tv:103'].wait === undefined && r['tv:103'].waited === 2);
    check('E (nuova stagione sospesa) resta in attesa, niente annuncio', r['tv:104'].wait === 3 && r['tv:104'].announced === undefined && r['tv:104'].waited === undefined);
    check('F (abbandonata) resta com\'è', r['tv:105'].wait === 2 && r['tv:105'].waited === undefined);
    check('H (già mostrata) resta com\'è', r['tv:107'].wait === 2 && r['tv:107'].waited === 2);
    const msg = M1.log.puts.filter((p) => p.path === 'library.json' && !p.conflict).map((p) => p.message).join(' | ');
    console.log('    commit:', msg);
    // (l'app accorpa e accorcia i messaggi: «Serie D: …; Serie E: … e altre N modifiche»)
    check('commit leggibile', /Serie D: stagione 2 già vista, tolgo l'attesa/.test(msg));
    // riaprendo l'app non ricompare
    await page.reload();
    await page.waitForSelector('#view .pc');
    await page.waitForTimeout(1500);
    check('riaperta: nessuna finestra', (await page.$('.ns-wrap')) == null);
    // un «wan» vecchio non abbassa waited né ridà l'etichetta
    const after = await page.evaluate(async () => { const s = await import('./js/store.js'); s.dispatch({ op: 'wan', key: 'tv:100', n: 1 }); const i = s.item('tv:100'); return [i.waited, i.wait === undefined]; });
    check('un avviso vecchio non abbassa waited', after[0] === 2 && after[1]);
    await ctx.close();
    // un altro dispositivo, che non ha mai visto la finestra, scarica waited e non la mostra
    const other = await device(M1);
    await other.page.goto(base + '#/home');
    await other.page.waitForSelector('#view .pc');
    await other.page.waitForTimeout(1500);
    check('altro dispositivo: nessuna finestra', (await other.page.$('.ns-wrap')) == null);
    await other.ctx.close();
  }

  // 2. una serie sola: «Apri» porta alla serie e la segna
  {
    const M2 = setup(['tv:100']);
    const { ctx, page } = await device(M2);
    await page.goto(base + '#/libreria');
    await page.waitForSelector('.ns-wrap.in .ns');
    check('titolo «Stagione completa»', (await text(page, '.ns-k')) === 'Stagione completa');
    check('«Ok» e «Apri»', (await texts(page, '.ns-actions .btn')).join(',') === 'Ok,Apri');
    await shot(page, 'at2-una-stagione');
    await page.click('.ns-actions [data-ns-go]');
    await page.waitForSelector('.ns-wrap', { state: 'detached' });
    await page.waitForSelector('.detail');
    check('aperta la pagina della serie', page.url().endsWith('#/t/tv/100'));
    check('niente clessidra: l\'attesa è finita', (await page.$('.wait-chip')) == null);
    await page.waitForTimeout(2800);
    check('waited su GitHub', remote(M2)['tv:100'].waited === 2);
    const msg2 = M2.log.puts.filter((p) => p.path === 'library.json' && !p.conflict).map((p) => p.message).join(' | ');
    check(`commit leggibile: ${msg2}`, /Serie A: avviso della stagione 2 completa/.test(msg2));
    await ctx.close();
  }

  // 3. una completa e una stagione nuova insieme: «Novità»
  {
    const M3 = setup(['tv:100', 'tv:106']);
    const { ctx, page } = await device(M3);
    await page.goto(base + '#/home');
    await page.waitForSelector('.ns-wrap.in .ns');
    check(`titolo «Novità» (${await text(page, '.ns-k')})`, (await text(page, '.ns-k')) === 'Novità');
    const smalls = await texts(page, '.ns-card small');
    check(`righe: ${smalls.join(' / ')}`, smalls.length === 2 && smalls.some((s) => s === 'Finita ieri · 8 episodi') && smalls.some((s) => s === 'Uscita ieri · 1 episodio su 8'));
    await page.click('[data-ns-ok]');
    await page.waitForSelector('.ns-wrap', { state: 'detached' });
    await page.waitForTimeout(2800);
    const r = remote(M3);
    check('A: waited 2; G: announced 3', r['tv:100'].waited === 2 && r['tv:106'].announced === 3 && r['tv:106'].waited === undefined);
    await ctx.close();
  }

  // 4. menu ⋯: l'etichetta si mette e si toglie; non per una serie finita né per un film
  {
    const M4 = setup(['tv:110', 'tv:111'], { movie: true });
    const { ctx, page } = await device(M4);
    await page.goto(base + '#/t/tv/110');
    await page.waitForSelector('.d-head');
    check('niente clessidra all\'inizio', (await page.$('.wait-chip')) == null);
    await page.click('[data-act=d-more]');
    await page.waitForSelector('.sheet [data-wait]');
    check(`voce nel menu: ${await text(page, '.sheet [data-wait]')}`, (await text(page, '.sheet [data-wait]')) === 'Aspetto che finisca');
    await shot(page, 'at3-menu');
    await page.click('.sheet [data-wait]');
    await page.waitForSelector('.wait-chip');
    check('clessidra accanto allo stato', (await page.$$('.d-status-row .wait-chip')).length === 1);
    check('la riga dello stato non esce dallo schermo', await noOverflow(page, '.d-status-row *'));
    await shot(page, 'at4-clessidra');
    await page.waitForTimeout(2800);
    check(`wait su GitHub (${remote(M4)['tv:110'].wait})`, remote(M4)['tv:110'].wait === 1);
    const msg = M4.log.puts.filter((p) => p.path === 'library.json' && !p.conflict).map((p) => p.message).join(' | ');
    console.log('    commit:', msg);
    check('commit leggibile', /Serie in corso: aspetto la fine della stagione 1/.test(msg));
    // di nuovo il menu: ora toglie
    await page.click('[data-act=d-more]');
    await page.waitForSelector('.sheet [data-wait]');
    check(`voce nel menu: ${await text(page, '.sheet [data-wait]')}`, (await text(page, '.sheet [data-wait]')) === 'Non aspetto più che finisca');
    await page.click('.sheet [data-close], .sheet-wrap .sheet-bg, .sheet-wrap', { position: { x: 196, y: 40 } }).catch(() => {});
    await page.waitForTimeout(400);
    // la clessidra apre il foglio per toglierla
    if (!(await page.$('.wait-chip'))) await page.reload();
    await page.waitForSelector('.wait-chip');
    await page.click('.wait-chip');
    await page.waitForSelector('.wait-sheet [data-clear]');
    check(`foglio: ${await text(page, '.wait-sheet .sheet-label')}`, (await text(page, '.wait-sheet .sheet-label')) === 'Stagione 1');
    await shot(page, 'at5-foglio');
    await page.click('.wait-sheet [data-clear]');
    await page.waitForFunction(() => !document.querySelector('.wait-chip'));
    await page.waitForTimeout(2800);
    check('wait tolto su GitHub', remote(M4)['tv:110'].wait === undefined);
    // serie finita e film: niente voce
    await page.goto(base + '#/t/tv/111');
    await page.waitForSelector('.d-head');
    await page.click('[data-act=d-more]');
    await page.waitForSelector('.sheet [data-note]');
    check('serie finita: niente «Aspetto che finisca»', (await page.$('.sheet [data-wait]')) == null);
    await page.reload();
    await page.waitForSelector('.d-head');
    await page.goto(base + '#/t/movie/120');
    await page.waitForSelector('.d-head');
    await page.click('[data-act=d-more]');
    await page.waitForSelector('.sheet [data-col]');
    check('film: niente «Aspetto che finisca»', (await page.$('.sheet [data-wait]')) == null);
    // un'operazione `wait` riapplicata due volte dà lo stesso risultato; su un film non fa niente
    const r2 = await page.evaluate(async () => {
      const s = await import('./js/store.js'); const a = await import('./js/actions.js');
      s.dispatch({ op: 'wait', key: 'tv:110', n: 2 }, { op: 'wait', key: 'tv:110', n: 2 });
      const v = s.item('tv:110').wait;
      a.setWait('movie:120', true);
      return [v, s.item('movie:120').wait];
    });
    check('«wait» riapplicata: stesso risultato; film senza etichetta', r2[0] === 2 && r2[1] === undefined);
    await ctx.close();
  }

  console.log('ERRORI:', errors.length ? errors.join('\n') : 'nessuno');
  await browser.close(); srv.kill();
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
