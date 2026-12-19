// Prova (18/12/2026) del «post-it a condizione»: «Mostralo quando…» nel foglio del post-it (arrivo a S·E,
// nuova stagione, fine serie), (!) giallo nascosto finché la condizione non c'è, finestra gialla una volta sola
// (`noteSeen`, operazione `nseen`, anche su un altro dispositivo), poi resta il normale post-it.
// Usa una libreria finta. Lancia con TZ=UTC.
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
const seasonEps = (s, n, from = 1) => ({ [s]: Object.fromEntries(Array.from({ length: n }, (_, i) => [i + from, '2026-02-01'])) });
const mk = (id, title, status, extra = {}) => ({ type: 'tv', id, title, year: 2020, status, rating: null, added: NOW, last: NOW, fav: null, rewatch: 0, ...extra });
const mm = (id, title, ss, le, ne, st = 'Returning Series') => ({ t: title, p: `/p_tv_${id}.jpg`, b: `/b_tv_${id}.jpg`, st, ss, le, ne, g: [18], l: 'en', c: ['US'], rt: 44, at: Date.now() });
const S2 = [[1, 8, '2024-01-01'], [2, 8, '2025-01-01']];
const film = { type: 'movie', id: 120, title: 'Un film', year: 2020, status: 'completed', rating: null, added: NOW, last: NOW, fav: null, rewatch: 0, seen: '2026-02-01' };

const SERIES = {
  // P: S1 vista, S2 fino a E3; condizione «arrivo a S2·E6» impostata dal foglio
  'tv:200': { it: mk(200, 'Serie P', 'watching', { eps: { ...seasonEps(1, 8), ...seasonEps(2, 3) } }), m: mm(200, 'Serie P', S2, [2, 8, day(-30)], null) },
  // N: tutto visto, condizione «nuova stagione»
  'tv:201': { it: mk(201, 'Serie N', 'uptodate', { eps: { ...seasonEps(1, 8), ...seasonEps(2, 8) } }), m: mm(201, 'Serie N', S2, [2, 8, day(-30)], null) },
  // F: condizione «fine serie»
  'tv:202': { it: mk(202, 'Serie F', 'watching', { eps: seasonEps(1, 7) }), m: mm(202, 'Serie F', [[1, 8, '2024-01-01']], [1, 8, day(-30)], null, 'Ended') },
  // X: finita e senza `le`: «Nuova stagione» e «Fine serie» spente
  'tv:203': { it: mk(203, 'Serie X', 'completed', { eps: seasonEps(1, 8) }), m: mm(203, 'Serie X', [[1, 8, '2024-01-01']], null, null, 'Ended') },
  // già pronte al caricamento: una a condizione avverata, una no, una già mostrata
  'tv:210': { it: mk(210, 'Serie Q', 'completed', { eps: seasonEps(1, 8), note: 'Chiedere a Marta come finisce.', noteWhen: { k: 'end' } }), m: mm(210, 'Serie Q', [[1, 8, '2024-01-01']], [1, 8, day(-30)], null, 'Ended') },
  'tv:211': { it: mk(211, 'Serie R', 'watching', { eps: seasonEps(1, 8), note: 'Dalla S1 in poi tutto cambia.', noteWhen: { k: 's', s: 1, e: 3 } }), m: mm(211, 'Serie R', S2, [2, 8, day(-30)], null) },
  'tv:212': { it: mk(212, 'Serie S', 'watching', { eps: seasonEps(1, 2), note: 'Non ancora.', noteWhen: { k: 's', s: 1, e: 6 } }), m: mm(212, 'Serie S', S2, [2, 8, day(-30)], null) },
  'tv:213': { it: mk(213, 'Serie T', 'completed', { eps: seasonEps(1, 8), note: 'Già visto.', noteWhen: { k: 'end' }, noteSeen: true }), m: mm(213, 'Serie T', [[1, 8, '2024-01-01']], [1, 8, day(-30)], null, 'Ended') },
  // un solo post-it dovuto, per la finestra con «Apri»
  'tv:214': { it: mk(214, 'Serie U', 'completed', { eps: seasonEps(1, 8), note: 'Una sola.\nSu due righe.', noteWhen: { k: 'end' } }), m: mm(214, 'Serie U', [[1, 8, '2024-01-01']], [1, 8, day(-30)], null, 'Ended') },
};

let n = 0;
function setup(keys, { movie = false } = {}) {
  const lib = { v: 1, items: {}, lists: [] };
  const meta = { v: 1, items: {} };
  for (const k of keys) { lib.items[k] = JSON.parse(JSON.stringify(SERIES[k].it)); meta.items[k] = SERIES[k].m; }
  if (movie) lib.items['movie:120'] = JSON.parse(JSON.stringify(film));
  const p = path.join(os.tmpdir(), `vds-prova-postit-${process.pid}-${++n}.json`);
  fs.writeFileSync(p, JSON.stringify(lib));
  const M = makeMocks(p);
  M.files['meta.json'] = JSON.stringify(meta); M.shas['meta.json'] = 'meta0';
  M.lib = lib;
  return M;
}

(async () => {
  const srv = spawn('python3', ['-m', 'http.server', '8145', '--bind', '127.0.0.1', '--directory', ROOT], { stdio: 'ignore' });
  await new Promise((r) => setTimeout(r, 800));
  const browser = await chromium.launch();
  const errors = [];
  const check = (label, ok) => { console.log(`${ok ? 'ok ' : 'NO '} ${label}`); if (!ok) errors.push('fallita: ' + label); };
  const base = 'http://127.0.0.1:8145/vistidisimo/';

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
  const settle = (page) => page.waitForTimeout(2600);
  async function openNote(page, key) {
    await page.goto(base + `#/t/${key.replace(':', '/')}`);
    await page.waitForSelector('.d-head');
    await page.click('[data-act=d-more]');
    await page.waitForSelector('.sheet [data-note]');
    await page.click('.sheet [data-note]');
    await page.waitForSelector('.note-field');
  }

  // 0. regole (derive.js)
  {
    const M = setup(['tv:200']);
    const { ctx, page } = await device(M);
    await page.goto(base + '#/home');
    await page.waitForSelector('#view .pc, #view .home, #view h1');
    const r = await page.evaluate(async () => {
      const D = await import('./js/derive.js');
      const j = (x) => JSON.stringify(x);
      const m = { ss: [[1, 8, '2024-01-01'], [2, 8, '2025-01-01']], le: [2, 8, '2025-02-01'], ne: null };
      const abs = { ss: [[1, 25, '2020-01-01'], [2, 25, '2021-01-01']], le: [2, 50, '2021-06-01'], ne: null };
      const it = (eps, o = {}) => ({ type: 'tv', status: 'watching', eps, ...o });
      const at = (s, e) => ({ [s]: { [e]: '' } });
      const whenS = (s, e, o = {}) => it(at(2, 4), { note: 'x', noteWhen: { k: 's', s, e }, ...o });
      return {
        a1: j(D.epAfter(m, 1, 8)), a2: j(D.epAfter(m, 2, 3)), a3: j(D.epAfter(m, 2, 8)), a4: j(D.epAfter(null, 0, 0)), a5: j(D.epAfter(m, 0, 0)), a6: j(D.epAfter(null, 3, 4)),
        b1: j(D.epBefore(m, 2, 1)), b2: j(D.epBefore(m, 2, 5)), b3: j(D.epBefore(m, 1, 1)), b4: j(D.epBefore(null, 3, 1)),
        absA: j(D.epAfter(abs, 1, 25)), absB: j(D.epBefore(abs, 2, 26)), absB2: j(D.epBefore(abs, 2, 30)),
        r1: D.epReached(it(at(2, 4)), m, 2, 5), r2: D.epReached(it(at(2, 3)), m, 2, 5), r3: D.epReached(it(at(2, 7)), m, 2, 5), r4: D.epReached(it(at(3, 1)), m, 2, 5),
        r5: D.epReached(it(at(1, 8)), m, 2, 1), r6: D.epReached(it(at(1, 7)), m, 2, 1), rAbs: D.epReached(it(at(1, 25)), abs, 2, 26), rAbs2: D.epReached(it(at(1, 24)), abs, 2, 26),
        s1: D.sameWhen({ k: 's', s: 2, e: 5 }, { k: 's', s: 2, e: 5 }), s2: D.sameWhen({ k: 's', s: 2, e: 5 }, { k: 's', s: 2, e: 6 }), s3: D.sameWhen(null, undefined), s4: D.sameWhen({ k: 'end' }, null), s5: D.sameWhen({ k: 'new', n: 2 }, { k: 'new', n: 3 }),
        h1: D.noteHidden({ note: 'x', noteWhen: { k: 'end' } }), h2: D.noteHidden({ note: 'x', noteWhen: { k: 'end' }, noteSeen: true }), h3: D.noteHidden({ note: 'x' }), h4: D.noteHidden({ noteWhen: { k: 'end' } }),
        d1: D.noteDue(whenS(2, 5), m), d2: D.noteDue(whenS(2, 6), m), d3: D.noteDue(whenS(2, 5, { noteSeen: true }), m), d4: D.noteDue(whenS(2, 5, { type: 'movie' }), m), d5: D.noteDue(whenS(2, 5, { note: '' }), m),
        n1: D.noteDue(it({}, { note: 'x', noteWhen: { k: 'new', n: 2 } }), m), n2: D.noteDue(it({}, { note: 'x', noteWhen: { k: 'new', n: 2 } }), { ...m, ss: [...m.ss, [3, 8, '2026-01-01']], le: [3, 1, '2026-01-01'] }),
        n3: D.noteDue(it({}, { note: 'x', noteWhen: { k: 'new', n: 3 } }), { ...m, le: [3, 1, '2026-01-01'] }), n4: D.noteDue(it({}, { note: 'x', noteWhen: { k: 'new', n: 2 } }), null),
        e1: D.noteDue(it({}, { note: 'x', noteWhen: { k: 'end' } }), m), e2: D.noteDue(it({}, { note: 'x', noteWhen: { k: 'end' }, status: 'completed' }), m),
        u1: D.noteDue(it({}, { note: 'x', noteWhen: { k: 'zzz' } }), m),
      };
    });
    const want = {
      a1: '[2,1]', a2: '[2,4]', a3: '[2,9]', a4: '[1,1]', a5: '[1,1]', a6: '[3,5]',
      b1: '[1,8]', b2: '[2,4]', b3: '[0,0]', b4: '[2,null]',
      absA: '[2,26]', absB: '[1,25]', absB2: '[2,29]',
      r1: true, r2: false, r3: true, r4: true, r5: true, r6: false, rAbs: true, rAbs2: false,
      s1: true, s2: false, s3: true, s4: false, s5: false,
      h1: true, h2: false, h3: false, h4: false,
      d1: true, d2: false, d3: false, d4: false, d5: false,
      n1: false, n2: true, n3: false, n4: false,
      e1: false, e2: true, u1: false,
    };
    for (const [k, v] of Object.entries(want)) check(`regola ${k}: ${r[k]}`, r[k] === v);
    await ctx.close();
  }

  // 1. foglio del post-it: «Mostralo quando…», serie P (condizione «arrivo a S2·E6»)
  const M1 = setup(['tv:200', 'tv:201', 'tv:202', 'tv:203'], { movie: true });
  {
    const { ctx, page } = await device(M1);
    await openNote(page, 'tv:200');
    check('serie: c\'è «Mostralo quando…»', (await text(page, '.note-edit-sheet .sheet-label')) === 'Mostralo quando…');
    check(`quattro scelte: ${(await texts(page, '.nw-seg button')).join(' / ')}`, (await texts(page, '.nw-seg button')).join('|') === 'Subito|Arrivo a…|Nuova stagione|Fine serie');
    check('all\'inizio «Subito» è accesa e il selettore S/E è chiuso', (await page.$eval('.nw-seg [data-w=""]', (e) => e.classList.contains('on'))) && (await page.$eval('.nw-pick', (e) => e.hidden)));
    const mn = await page.evaluate(async () => { const D = await import('./js/derive.js'); const S = await import('./js/store.js'); return D.epAfter(S.metaOf('tv:200'), ...D.epAfter(S.metaOf('tv:200'), ...D.furthest(S.item('tv:200')))); });
    console.log('    primo bersaglio possibile:', mn);
    await page.click('.nw-seg [data-w=s]');
    check('«Arrivo a…» apre il selettore', !(await page.$eval('.nw-pick', (e) => e.hidden)));
    const st0 = [await text(page, '[data-v=s]'), await text(page, '[data-v=e]')];
    check(`parte dal primo episodio non ancora raggiunto (${st0.join('·')})`, Number(st0[0]) === mn[0] && Number(st0[1]) === mn[1]);
    check('non si può andare prima (stagione e episodio − spenti)', (await page.$eval('[data-st=s][data-d="-1"]', (e) => e.disabled)) && (await page.$eval('[data-st=e][data-d="-1"]', (e) => e.disabled)));
    await page.click('[data-st=e][data-d="1"]');
    check(`+ episodio: E${mn[1] + 1}`, Number(await text(page, '[data-v=e]')) === mn[1] + 1);
    await shot(page, 'pq1-foglio');
    check('il foglio non esce dallo schermo', await noOverflow(page, '.note-edit-sheet *'));
    await page.fill('.note-field', 'Da qui in poi si capisce tutto.\nNon spoilerarmi.');
    await page.click('[data-ok]');
    await page.waitForTimeout(500);
    check('con la condizione il (!) giallo non c\'è', (await page.$('.note-chip')) == null);
    await settle(page);
    const rp = remote(M1)['tv:200'];
    check(`GitHub: note e noteWhen (${JSON.stringify(rp.noteWhen)})`, rp.note === 'Da qui in poi si capisce tutto.\nNon spoilerarmi.' && JSON.stringify(rp.noteWhen) === JSON.stringify({ k: 's', s: mn[0], e: mn[1] + 1 }) && rp.noteSeen === undefined);
    const msg = M1.log.puts.filter((p) => p.path === 'library.json' && !p.conflict).map((p) => p.message).join(' | ');
    console.log('    commit:', msg);
    check('commit leggibile', /Serie P: post-it|Post-it di Serie P a condizione|Post-it su Serie P/.test(msg));
    // il menu dice «Modifica il post-it» e il foglio ricorda la condizione
    await page.reload();
    await page.waitForSelector('.d-head');
    check('dopo la ricarica il (!) non c\'è ancora', (await page.$('.note-chip')) == null);
    await page.click('[data-act=d-more]');
    await page.waitForSelector('.sheet [data-note]');
    check('menu: «Modifica il post-it»', /Modifica il post-it/.test(await text(page, '.sheet [data-note]')));
    await page.click('.sheet [data-note]');
    await page.waitForSelector('.note-field');
    check('il foglio ricorda «Arrivo a…» e il numero', (await page.$eval('.nw-seg [data-w=s]', (e) => e.classList.contains('on'))) && Number(await text(page, '[data-v=e]')) === mn[1] + 1);
    // salvare senza toccare niente non cambia né condizione né commit
    const putsBefore = M1.log.puts.length;
    await page.click('[data-ok]');
    await settle(page);
    check('risalvare uguale non scrive niente', M1.log.puts.length === putsBefore);
    await shot(page, 'pq2-nascosto');
    await ctx.close();
  }

  // 2. si arriva all'episodio: S·E-1 segnato → la finestra, una volta sola
  {
    const { ctx, page } = await device(M1);
    await page.goto(base + '#/home');
    await page.waitForSelector('#view .pc');
    await page.waitForTimeout(1600);
    check('Home: nessuna finestra prima di arrivarci', (await page.$('.nw-wrap')) == null);
    const tgt = remote(M1)['tv:200'].noteWhen;
    // si segnano gli episodi fino al penultimo prima del bersaglio: non scatta
    const [bs, be] = [tgt.s, tgt.e];
    const prevOf = await page.evaluate(async ([s, e]) => { const D = await import('./js/derive.js'); const S = await import('./js/store.js'); return D.epBefore(S.metaOf('tv:200'), s, e); }, [bs, be]);
    const before2 = await page.evaluate(async ([s, e]) => { const D = await import('./js/derive.js'); const S = await import('./js/store.js'); return D.epBefore(S.metaOf('tv:200'), s, e - 1 > 0 ? e - 1 : e); }, [bs, be]);
    console.log('    bersaglio:', [bs, be], 'episodio da vedere per arrivarci:', prevOf);
    // un episodio prima del bersaglio-1 → ancora niente
    await page.evaluate(async ([s, e]) => { const A = await import('./js/actions.js'); A.markEpisodes('tv:200', [[s, e]]); }, [before2[0], before2[1]]);
    await page.waitForTimeout(1800);
    check('un episodio prima: ancora niente', (await page.$('.nw-wrap')) == null && remote(M1)['tv:200'].noteSeen === undefined);
    // l'episodio che precede il bersaglio → il prossimo da guardare è il bersaglio
    await page.evaluate(async ([s, e]) => { const A = await import('./js/actions.js'); A.markEpisodes('tv:200', [[s, e]]); }, [prevOf[0], prevOf[1]]);
    await page.waitForSelector('.nw-wrap.in .nw');
    check(`finestra «${await text(page, '.nw .ns-k')}»`, (await text(page, '.nw .ns-k')) === 'Post-it');
    check(`scheda: ${(await texts(page, '.nw-card')).join(' / ')}`, /^S2 · E6 Serie P Da qui in poi si capisce tutto\. Non spoilerarmi\.$/.test((await texts(page, '.nw-card'))[0]));
    check('a capo del post-it conservati', await page.$eval('.nw-text', (e) => getComputedStyle(e).whiteSpace === 'pre-wrap'));
    const bg = await page.$eval('.ns.nw', (e) => getComputedStyle(e).backgroundColor);
    check(`carta gialla (${bg})`, bg === 'rgb(247, 229, 138)');
    check('«Ok» e «Apri»', (await texts(page, '.ns-actions .btn')).join('|') === 'Ok|Apri');
    check('niente (!) mentre la finestra è aperta', (await page.$('.note-chip')) == null);
    await shot(page, 'pq3-finestra');
    check('la finestra non esce dallo schermo', await noOverflow(page, '.nw-wrap *'));
    await page.click('[data-nw-ok]');
    await page.waitForSelector('.nw-wrap', { state: 'detached' });
    await settle(page);
    const r2 = remote(M1)['tv:200'];
    check('GitHub: noteSeen, condizione e testo intatti', r2.noteSeen === true && r2.noteWhen.k === 's' && /Non spoilerarmi/.test(r2.note));
    const msg = M1.log.puts.filter((p) => p.path === 'library.json' && !p.conflict).map((p) => p.message).join(' | ');
    check('commit leggibile', /Serie P: post-it mostrato/.test(msg));
    // ora è un normale post-it: il (!) c'è e apre la nota
    await page.goto(base + '#/t/tv/200');
    await page.waitForSelector('.d-head');
    await page.waitForSelector('.note-chip');
    check('dopo: il (!) giallo c\'è', true);
    await page.click('.note-chip');
    await page.waitForSelector('.note-sheet .note-text');
    check('e apre la nota', /Non spoilerarmi/.test(await text(page, '.note-sheet .note-text')));
    await shot(page, 'pq4-normale');
    await page.reload();
    await page.waitForSelector('.d-head');
    await page.waitForTimeout(1800);
    check('riaperta: nessuna finestra', (await page.$('.nw-wrap')) == null);
    await ctx.close();
    // un altro dispositivo non rimostra la finestra
    const other = await device(M1);
    await other.page.goto(base + '#/home');
    await other.page.waitForSelector('#view .pc');
    await other.page.waitForTimeout(1800);
    check('altro dispositivo: nessuna finestra', (await other.page.$('.nw-wrap')) == null);
    await other.ctx.close();
  }

  // 3. nuova stagione: condizione scelta dal foglio, poi arrivano i dati della stagione 3
  {
    const { ctx, page } = await device(M1);
    await openNote(page, 'tv:201');
    check('«Nuova stagione» è accesa e «Fine serie» anche', !(await page.$eval('.nw-seg [data-w=new]', (e) => e.disabled)) && !(await page.$eval('.nw-seg [data-w=end]', (e) => e.disabled)));
    await page.click('.nw-seg [data-w=new]');
    await page.fill('.note-field', 'Ricordati di rivedere la S2.');
    await page.click('[data-ok]');
    await settle(page);
    const r = remote(M1)['tv:201'];
    check(`GitHub: ${JSON.stringify(r.noteWhen)}`, r.noteWhen.k === 'new' && r.noteWhen.n === 2 && r.note === 'Ricordati di rivedere la S2.');
    await page.waitForTimeout(1200);
    check('finché non esce niente: nessuna finestra e nessun (!)', (await page.$('.nw-wrap')) == null && (await page.$('.note-chip')) == null);
    // TMDB aggiorna i dati: esce la stagione 3
    await page.evaluate(async () => {
      const S = await import('./js/store.js');
      const old = S.metaOf('tv:201');
      S.putMeta('tv:201', { ...old, ss: [...old.ss, [3, 8, '2026-12-18']], le: [3, 1, '2026-12-18'], ne: [3, 2, '2026-12-25', ''] });
      S.notify();
    });
    await page.waitForSelector('.nw-wrap.in .nw');
    check(`finestra: ${(await texts(page, '.nw-card'))[0]}`, /^Nuova stagione Serie N Ricordati di rivedere la S2\.$/.test((await texts(page, '.nw-card'))[0]));
    await page.click('[data-nw-go]:not(.ns-card)');
    await page.waitForFunction(() => location.hash === '#/t/tv/201');
    await page.waitForSelector('.note-chip');
    check('«Apri» porta alla serie e il (!) c\'è', true);
    await settle(page);
    check('«Apri» ha segnato il post-it come mostrato', remote(M1)['tv:201'].noteSeen === true);
    await ctx.close();
  }

  // 4. fine serie: «Fine serie» dal foglio, poi la serie diventa completata
  {
    const { ctx, page } = await device(M1);
    await openNote(page, 'tv:202');
    await page.click('.nw-seg [data-w=end]');
    await page.fill('.note-field', 'Guardare l\'ending con Marta.');
    await page.click('[data-ok]');
    await settle(page);
    check('GitHub: {k:"end"}', JSON.stringify(remote(M1)['tv:202'].noteWhen) === '{"k":"end"}');
    await page.waitForTimeout(1200);
    check('prima di finirla niente finestra', (await page.$('.nw-wrap')) == null);
    await page.evaluate(async () => { const A = await import('./js/actions.js'); A.markEpisodes('tv:202', [[1, 8]]); });
    await page.waitForSelector('.nw-wrap.in .nw', { timeout: 6000 }).catch(() => {});
    const st = await page.evaluate(async () => (await import('./js/store.js')).item('tv:202').status);
    console.log('    stato dopo l\'ultimo episodio:', st);
    if (st !== 'completed') await page.evaluate(async () => { const A = await import('./js/actions.js'); A.setStatus('tv:202', 'completed'); });
    await page.waitForSelector('.nw-wrap.in .nw');
    check(`finestra: ${(await texts(page, '.nw-card'))[0]}`, /^Serie finita Serie F Guardare l'ending con Marta\.$/.test((await texts(page, '.nw-card'))[0]));
    await page.click('[data-nw-ok]');
    await page.waitForSelector('.nw-wrap', { state: 'detached' });
    await settle(page);
    check('noteSeen su GitHub', remote(M1)['tv:202'].noteSeen === true);
    await ctx.close();
  }

  // 5. voci spente, film, condizione tolta, testo vuoto
  {
    const { ctx, page } = await device(M1);
    await openNote(page, 'tv:203');
    check('serie già completata: «Fine serie» spenta', await page.$eval('.nw-seg [data-w=end]', (e) => e.disabled));
    console.log('    «Nuova stagione» spenta:', await page.$eval('.nw-seg [data-w=new]', (e) => e.disabled), '(dipende dai dati di TMDB, qui finti)');
    check('nessuna voce spenta è accesa', !(await page.$eval('.nw-seg [data-w=end]', (e) => e.classList.contains('on'))) && !(await page.$eval('.nw-seg [data-w=new]', (e) => e.classList.contains('on'))));
    await page.click('.nw-seg [data-w=s]');
    // si può andare avanti ma non prima del primo bersaglio possibile
    check('il selettore parte dal primo episodio ancora da raggiungere', Number(await text(page, '[data-v=e]')) >= 1);
    await page.click('[data-close]');
    await page.waitForTimeout(400);
    // film: niente scelta
    await page.goto(base + '#/t/movie/120');
    await page.waitForSelector('.d-head');
    await page.click('[data-act=d-more]');
    await page.waitForSelector('.sheet [data-note]');
    await page.click('.sheet [data-note]');
    await page.waitForSelector('.note-field');
    check('film: niente «Mostralo quando…»', (await page.$('.nw-seg')) == null && (await page.$('.sheet-label')) == null);
    await page.fill('.note-field', 'Un film.');
    await page.click('[data-ok]');
    await page.waitForSelector('.note-chip');
    await settle(page);
    check('film: (!) subito, niente noteWhen', remote(M1)['movie:120'].note === 'Un film.' && !('noteWhen' in remote(M1)['movie:120']));
    // serie P: da «Arrivo a» a «Subito» (condizione tolta) → il (!) c'è
    await openNote(page, 'tv:200');
    await page.click('.nw-seg [data-w=""]');
    await page.click('[data-ok]');
    await page.waitForSelector('.note-chip');
    await settle(page);
    check('«Subito»: noteWhen e noteSeen tolti su GitHub, (!) subito', !('noteWhen' in remote(M1)['tv:200']) && !('noteSeen' in remote(M1)['tv:200']));
    // «Togli» toglie anche la condizione
    await openNote(page, 'tv:202');
    await page.click('[data-clear]');
    await page.waitForFunction(() => !document.querySelector('.note-chip'));
    await settle(page);
    const r = remote(M1)['tv:202'];
    check('«Togli»: via nota, condizione e avviso', !('note' in r) && !('noteWhen' in r) && !('noteSeen' in r));
    await ctx.close();
  }

  // 6. riapplicare le operazioni non fa danni; un avviso vecchio non spegne una condizione cambiata
  {
    const M6 = setup(['tv:200']);
    const { ctx, page } = await device(M6);
    await page.goto(base + '#/home');
    await page.waitForSelector('#view .pc');
    const r = await page.evaluate(async () => {
      const S = await import('./js/store.js');
      const A = await import('./js/actions.js');
      const j = (x) => JSON.stringify(x);
      A.setNote('tv:200', 'Una nota', { k: 's', s: 2, e: 9 });
      const a = j(S.item('tv:200'));
      S.dispatch({ op: 'nwhen', key: 'tv:200', v: { k: 's', s: 2, e: 9 } });
      S.dispatch({ op: 'nwhen', key: 'tv:200', v: { k: 's', s: 2, e: 9 } });
      const b = j(S.item('tv:200'));
      S.dispatch({ op: 'nseen', key: 'tv:200', v: { k: 's', s: 2, e: 9 } });
      const c = j(S.item('tv:200'));
      S.dispatch({ op: 'nseen', key: 'tv:200', v: { k: 's', s: 2, e: 9 } });
      const d = j(S.item('tv:200'));
      // la condizione cambia: noteSeen cade; un avviso vecchio (della condizione di prima) non la spegne
      A.setNote('tv:200', 'Una nota', { k: 'end' });
      const e = j(S.item('tv:200'));
      S.dispatch({ op: 'nseen', key: 'tv:200', v: { k: 's', s: 2, e: 9 } });
      const f = j(S.item('tv:200'));
      // «senza condizione» ricevuto due volte
      S.dispatch({ op: 'nwhen', key: 'tv:200', v: null });
      S.dispatch({ op: 'nwhen', key: 'tv:200', v: null });
      const g = j(S.item('tv:200'));
      // nseen su un post-it senza condizione: niente
      S.dispatch({ op: 'nseen', key: 'tv:200', v: { k: 'end' } });
      const h = j(S.item('tv:200'));
      const P = JSON.parse;
      return { same: a === b, seenOnce: JSON.parse(c).noteSeen === true && c === d, afterChange: !('noteSeen' in P(e)) && j(P(e).noteWhen) === '{"k":"end"}', stale: !('noteSeen' in P(f)), removed: !('noteWhen' in P(g)) && !('noteSeen' in P(g)), noCond: !('noteSeen' in P(h)) };
    });
    check('nwhen riapplicata due volte: stesso risultato', r.same);
    check('nseen riapplicata: noteSeen una volta', r.seenOnce);
    check('cambiare la condizione toglie noteSeen', r.afterChange);
    check('un avviso vecchio non spegne una condizione cambiata', r.stale);
    check('nwhen null due volte: condizione tolta', r.removed);
    check('nseen senza condizione: niente', r.noCond);
    await ctx.close();
  }

  // 7. al caricamento: due post-it dovuti → una finestra con due schede; gli altri no
  {
    const M7 = setup(['tv:210', 'tv:211', 'tv:212', 'tv:213']);
    const { ctx, page } = await device(M7);
    await page.goto(base + '#/home');
    await page.waitForSelector('.nw-wrap.in .nw', { timeout: 8000 });
    const cards = await texts(page, '.nw-card');
    check(`due schede (${cards.length}): ${cards.join(' // ')}`, cards.length === 2 && cards.some((c) => /^Serie finita Serie Q /.test(c)) && cards.some((c) => /^S1 · E3 Serie R /.test(c)));
    check('niente «Apri» con più schede, solo «Ok»', (await texts(page, '.ns-actions .btn')).join('|') === 'Ok');
    check('classe «many»', await page.$eval('.ns.nw', (e) => e.classList.contains('many')));
    await shot(page, 'pq5-due');
    check('non esce dallo schermo', await noOverflow(page, '.nw-wrap *'));
    await page.click('.ns-bg', { position: { x: 20, y: 20 } });
    await page.waitForSelector('.nw-wrap', { state: 'detached' });
    await settle(page);
    const r = remote(M7);
    check('Q e R segnati come mostrati; S (non ancora) e T (già) no/come prima', r['tv:210'].noteSeen === true && r['tv:211'].noteSeen === true && r['tv:212'].noteSeen === undefined && r['tv:213'].noteSeen === true);
    // la S non c'era: nessun (!) per lei in libreria? (si vede nella pagina)
    await page.goto(base + '#/t/tv/212');
    await page.waitForSelector('.d-head');
    check('Serie S: condizione ancora da raggiungere, niente (!)', (await page.$('.note-chip')) == null);
    await ctx.close();
  }

  // 8. una sola scheda, con «Apri»; non si sovrappone a «Nuova stagione» né a un foglio
  {
    const M8 = setup(['tv:214']);
    const { ctx, page } = await device(M8);
    await page.goto(base + '#/home');
    await page.waitForSelector('.nw-wrap.in .nw', { timeout: 8000 });
    check('una scheda, «Ok» e «Apri»', (await texts(page, '.nw-card')).length === 1 && (await texts(page, '.ns-actions .btn')).join('|') === 'Ok|Apri');
    check('classe senza «many»', !(await page.$eval('.ns.nw', (e) => e.classList.contains('many'))));
    await shot(page, 'pq6-una');
    await ctx.close();
    // con un foglio aperto aspetta, poi arriva
    const M9 = setup(['tv:212', 'tv:201']);
    const d = await device(M9);
    await d.page.goto(base + '#/t/tv/201');
    await d.page.waitForSelector('.d-head');
    await d.page.click('[data-act=d-more]');
    await d.page.waitForSelector('.sheet [data-note]');
    // intanto la condizione di Serie S si avvera (episodi 3, 4, 5 della stagione 1: «arrivo a S1·E6»)
    await d.page.evaluate(async () => { const A = await import('./js/actions.js'); A.markEpisodes('tv:212', [[1, 3], [1, 4], [1, 5]]); });
    await d.page.waitForTimeout(3500);
    check('con un foglio aperto la finestra aspetta', (await d.page.$('.nw-wrap')) == null);
    await d.page.click('.sheet-wrap', { position: { x: 196, y: 40 } }).catch(() => {});
    await d.page.waitForSelector('.nw-wrap.in .nw', { timeout: 8000 });
    check('chiuso il foglio, la finestra arriva', /^S1 · E6 Serie S Non ancora\.$/.test((await texts(d.page, '.nw-card'))[0]));
    await d.ctx.close();
  }

  await browser.close();
  srv.kill();
  console.log(errors.length ? 'ERRORI:\n' + errors.join('\n') : 'ERRORI: nessuno');
  process.exit(errors.length ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(2); });
