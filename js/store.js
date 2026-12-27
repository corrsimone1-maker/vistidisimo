// Stato dell'app e sincronizzazione con la repo privata.
//
// La libreria vive in library.json su GitHub. Ogni azione diventa un'"operazione" messa in coda;
// la libreria mostrata è l'ultima versione scaricata con sopra le operazioni in coda. Al salvataggio
// le operazioni vengono riapplicate all'ultima versione su GitHub, così due dispositivi non si
// sovrascrivono a vicenda.
import { ghGet, ghPut, serialize, GhError } from './github.js';
import { tmdbToken, fetchDetails, metaFromDetails, pool } from './tmdb.js';
import { airedCount, watchedCount, isAbsolute, epRange, nextEpisode, isEnded, sameWhen, effectiveMeta, airedOn } from './derive.js';
import { today, statusLabel } from './ui.js';

// Memoria del telefono (22/11/2026). localStorage è piccolo (circa 5 MB per sito, e questo sito è lo stesso di
// giochidisimo e degli altri di Simo su GitHub Pages) e quando finisce setItem lancia un errore: prima l'app lo
// ignorava e non diceva niente, anche per la coda delle modifiche non ancora su GitHub.
// Ora: le chiavi importanti, se non c'è posto, fanno spazio buttando le cache che si possono rifare da internet
// (dalla più pesante); se nemmeno così c'è posto compare un avviso rosso in Home (`S.storageFull`).
// Le cache, se non c'è posto, non si salvano e basta (si rifanno alla prossima volta).
const CRITICAL = new Set(['vds.ops', 'vds.base', 'vds.meta']);
const DISPOSABLE = ['vds.wd', 'vds.col.tm', 'vds.mal.node', 'vds.col.cast', 'vds.col.tt', 'vds.sagas', 'vds.mal.fr', 'vds.mal.map', 'vds.mal.ro', 'vds.prov', 'vds.filler'];
const failed = new Set(); // chiavi importanti che non si sono riuscite a salvare

function markStorage(k, ok) {
  if (ok) failed.delete(k); else failed.add(k);
  const full = failed.size > 0;
  if (S.storageFull !== full) { S.storageFull = full; notify(); }
}

const LS = {
  get(k, fallback = null) { try { const v = localStorage.getItem(k); return v == null ? fallback : JSON.parse(v); } catch { return fallback; } },
  set(k, v) {
    let text;
    try { text = JSON.stringify(v); } catch { return false; }
    const important = CRITICAL.has(k);
    try { localStorage.setItem(k, text); if (important) markStorage(k, true); return true; } catch { /* spazio finito */ }
    if (!important) return false;
    for (const c of DISPOSABLE) {
      try { if (localStorage.getItem(c) == null) continue; localStorage.removeItem(c); console.warn('memoria piena: tolta la copia', c); } catch { continue; }
      try { localStorage.setItem(k, text); markStorage(k, true); return true; } catch { /* ancora niente posto */ }
    }
    markStorage(k, false);
    return false;
  },
  del(k) { try { localStorage.removeItem(k); } catch { /* niente */ } },
};

// Quanto occupa la memoria del sito, in byte (UTF-16: due per carattere, come lo contano i browser più severi):
// `mine` = quello dell'app (chiavi vds.), `other` = gli altri siti di Simo sullo stesso indirizzo.
export function storageUsage() {
  let mine = 0; let other = 0;
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      const n = (k.length + (localStorage.getItem(k) || '').length) * 2;
      if (k.startsWith('vds.')) mine += n; else other += n;
    }
  } catch { /* niente */ }
  return { mine, other };
}

export const S = {
  base: null, baseSha: null,
  ops: [],
  lib: null,
  meta: { v: 1, items: {} }, metaSha: null, metaDirty: false,
  sync: { state: 'idle', msg: '' },
  metaJob: null, // { done, total }
  loaded: false,
  storageFull: false, // una chiave importante non si è riuscita a salvare sul telefono (memoria piena)
  lastFetch: 0,
  lastSaved: null,
  rev: 0, // cresce a ogni cambiamento della libreria (che si modifica sul posto): per chi tiene dei calcoli
};

const subs = new Set();
let notifyQueued = false;
export function subscribe(fn) { subs.add(fn); return () => subs.delete(fn); }
export function notify() {
  if (notifyQueued) return;
  notifyQueued = true;
  requestAnimationFrame(() => { notifyQueued = false; subs.forEach((f) => f()); });
}

export const hasGhToken = () => { try { return !!localStorage.getItem('vds.ghToken'); } catch { return false; } };

// ---------- operazioni ----------
function applyOp(doc, op) {
  doc.items ||= {};
  doc.lists ||= [];
  const it = doc.items[op.key];
  switch (op.op) {
    case 'add':
      if (!it) doc.items[op.key] = { ...op.item };
      break;
    case 'set':
      // `undefined` sparisce dal JSON della coda (localStorage): per togliere un campo si manda '' (note,
      // poster, backdrop) e qui lo si cancella, così la rimozione resta anche se l'app si chiude prima del salvataggio
      if (it) {
        for (const [k, v] of Object.entries(op.fields || {})) {
          if (v === undefined || (v === '' && (k === 'note' || k === 'poster' || k === 'backdrop'))) delete it[k];
          else it[k] = v;
        }
      }
      break;
    case 'del':
      delete doc.items[op.key];
      break;
    case 'eps': {
      if (!it) break;
      it.eps ||= {};
      for (const [s, e, d] of op.add || []) {
        const ss = (it.eps[s] ||= {});
        if (!(e in ss)) ss[e] = d;
      }
      for (const [s, e] of op.rm || []) {
        if (it.eps[s]) { delete it.eps[s][e]; if (!Object.keys(it.eps[s]).length) delete it.eps[s]; }
        // un episodio tolto dai visti non può restare "rivisto"
        if (it.rw?.[s]) { delete it.rw[s][e]; if (!Object.keys(it.rw[s]).length) delete it.rw[s]; if (!Object.keys(it.rw).length) delete it.rw; }
      }
      // ordine stabile di stagioni ed episodi
      const sorted = {};
      for (const s of Object.keys(it.eps).sort((a, b) => a - b)) {
        sorted[s] = {};
        for (const e of Object.keys(it.eps[s]).sort((a, b) => a - b)) sorted[s][e] = it.eps[s][e];
      }
      it.eps = sorted;
      break;
    }
    case 'rw': {
      // rivisioni dei singoli episodi: valori assoluti (volte in più oltre la prima), 0 = mai rivisto.
      // Riapplicarla due volte dà lo stesso risultato.
      if (!it) break;
      for (const [s, e, n] of op.set || []) {
        if (n > 0) { if (it.eps?.[s] && e in it.eps[s]) ((it.rw ||= {})[s] ||= {})[e] = n; } else if (it.rw?.[s]) delete it.rw[s][e];
        if (it.rw?.[s] && !Object.keys(it.rw[s]).length) delete it.rw[s];
      }
      if (it.rw) {
        const sorted = {};
        for (const s of Object.keys(it.rw).sort((a, b) => a - b)) {
          sorted[s] = {};
          for (const e of Object.keys(it.rw[s]).sort((a, b) => a - b)) sorted[s][e] = it.rw[s][e];
        }
        it.rw = sorted;
        if (!Object.keys(it.rw).length) delete it.rw;
      }
      break;
    }
    case 'pause':
      // punto in cui hai lasciato a metà un episodio o un film ({ s, e, t, d } o { t, d }, t in
      // secondi); v null lo toglie. Valore assoluto: riapplicarla due volte dà lo stesso risultato.
      if (!it) break;
      if (op.v) it.pause = { ...op.v }; else delete it.pause;
      break;
    case 'ann':
      // avviso «nuova stagione» già mostrato fino alla stagione n. Tiene il massimo, così riapplicarla
      // (o riceverne una vecchia da un altro dispositivo) non fa riapparire un avviso.
      if (it && op.n > (it.announced || 0)) it.announced = op.n;
      break;
    case 'nwhen':
      // condizione del post-it (`noteWhen`, vedi derive.js): valore assoluto, `v` null la toglie. Cambiare
      // la condizione la riarma (toglie `noteSeen`). Riapplicarla due volte dà lo stesso risultato.
      if (!it) break;
      delete it.noteSeen;
      if (op.v) it.noteWhen = { ...op.v }; else delete it.noteWhen;
      break;
    case 'nseen':
      // finestra del post-it a condizione già mostrata. Vale solo per la condizione `v` che si è vista: se
      // nel frattempo (anche da un altro dispositivo) è stata cambiata, un avviso vecchio non la spegne.
      if (!it?.noteWhen) break;
      if (!op.v || sameWhen(it.noteWhen, op.v)) it.noteSeen = true;
      break;
    case 'wait':
      // etichetta «Aspetto che finisca»: n = stagione aspettata (valore assoluto), 0 la toglie.
      // Riapplicarla due volte dà lo stesso risultato.
      if (!it) break;
      if (op.n > 0) it.wait = op.n; else delete it.wait;
      break;
    case 'wan':
      // finestra «Stagione completa» già mostrata fino alla stagione n (`waited`, tiene il massimo come `ann`,
      // così un avviso vecchio di un altro dispositivo non la fa riapparire). Toglie l'etichetta se era quella
      // stagione (o una prima) e segna anche `announced`, così non compare in più «Nuova stagione».
      if (!it) break;
      if (op.n > (it.waited || 0)) it.waited = op.n;
      if (op.n > (it.announced || 0)) it.announced = op.n;
      if (it.wait > 0 && it.wait <= op.n) delete it.wait;
      break;
    case 'plat':
      // «Le mie piattaforme», in ordine di preferenza: l'elenco intero (valore assoluto, vale l'ultimo)
      if (op.list?.length) doc.platforms = op.list.map((p) => ({ ...p })); else delete doc.platforms;
      break;
    case 'seen': {
      // «dove l'ho visto» (`seenOn`, più voci): aggiunge e toglie per id, così due dispositivi non si
      // cancellano a vicenda e riapplicarla non cambia niente
      if (!it) break;
      const cur = (it.seenOn || []).filter((x) => !op.rm?.includes(x.id));
      for (const e of op.add || []) if (!cur.some((x) => x.id === e.id)) cur.push({ ...e });
      if (cur.length) it.seenOn = cur; else delete it.seenOn;
      break;
    }
    case 'news': {
      // Novità in Home (js/novita.js): titoli tolti con la × (`newsOff`, in cima a library.json). off/on:
      // togliere quello che è già tolto o rimettere quello che c'è non cambia niente.
      const cur = new Set(doc.newsOff || []);
      for (const k of op.off || []) cur.add(k);
      for (const k of op.on || []) cur.delete(k);
      if (cur.size) doc.newsOff = [...cur]; else delete doc.newsOff;
      break;
    }
    case 'arr': {
      // «Ora su…» (js/arrivi.js), campo `arrivi` in cima a library.json: per titolo `v` = piattaforme già
      // viste, `n` = quelle mie arrivate dopo ({ id: quando }), `x` = avvisi tolti. `v` cresce soltanto e un
      // arrivo è quello che non c'era ancora: riapplicarla non cambia niente e due dispositivi si uniscono.
      const all = (doc.arrivi ||= {});
      for (const [k, ids] of Object.entries(op.seen || {})) {
        const cur = all[k];
        if (!cur) { all[k] = { v: [...ids] }; continue; }
        for (const id of ids) {
          if (cur.v.includes(id)) continue;
          cur.v.push(id);
          if (op.mine.includes(id)) (cur.n ||= {})[id] = op.at;
        }
      }
      for (const [k, ids] of Object.entries(op.off || {})) if (all[k]) all[k].x = [...new Set([...(all[k].x || []), ...ids])];
      for (const [k, ids] of Object.entries(op.on || {})) {
        if (!all[k]?.x) continue;
        all[k].x = all[k].x.filter((id) => !ids.includes(id));
        if (!all[k].x.length) delete all[k].x;
      }
      break;
    }
    case 'link': {
      // Collezione: titoli collegati a mano (`links`) e collegamenti automatici nascosti (`nolinks`).
      // add/rm/hide/show: aggiungere quello che c'è già o togliere quello che non c'è non cambia niente,
      // così riapplicarla due volte dà lo stesso risultato.
      if (!it) break;
      const drop = (f, ks) => { if (!it[f] || !ks?.length) return; it[f] = it[f].filter((k) => !ks.includes(k)); if (!it[f].length) delete it[f]; };
      const put = (f, ks) => { const cur = it[f] || []; for (const k of ks || []) if (k !== op.key && !cur.includes(k)) cur.push(k); if (cur.length) it[f] = cur; };
      drop('links', op.rm); drop('nolinks', op.add); put('links', op.add);
      drop('nolinks', op.show); drop('links', op.hide); put('nolinks', op.hide);
      break;
    }
    case 'lnew':
      if (!doc.lists.some((l) => l.id === op.id)) doc.lists.push({ id: op.id, title: op.title, added: op.at, items: [] });
      break;
    case 'lset': {
      const l = doc.lists.find((x) => x.id === op.id);
      if (l) Object.assign(l, op.fields);
      break;
    }
    case 'ldel':
      doc.lists = doc.lists.filter((l) => l.id !== op.id);
      break;
    case 'lorder': {
      // nuovo ordine delle liste; quelle non citate (create altrove nel frattempo) restano in fondo
      const pos = new Map(op.ids.map((id, i) => [id, i]));
      doc.lists = doc.lists
        .map((l, i) => ({ l, k: pos.has(l.id) ? pos.get(l.id) : op.ids.length + i }))
        .sort((a, b) => a.k - b.k)
        .map((x) => x.l);
      break;
    }
    case 'ladd': {
      const l = doc.lists.find((x) => x.id === op.id);
      if (l && !l.items.some((e) => e.key === op.entry.key)) l.items.push(op.entry);
      break;
    }
    case 'lrem': {
      const l = doc.lists.find((x) => x.id === op.id);
      if (l) l.items = l.items.filter((e) => e.key !== op.key);
      break;
    }
    default:
      break;
  }
  return doc;
}

function materialize() {
  const doc = structuredClone(S.base || { v: 1, items: {}, lists: [] });
  for (const op of S.ops) applyOp(doc, op);
  S.lib = doc;
  S.rev += 1;
}

export function dispatch(...ops) {
  const list = ops.flat().filter(Boolean);
  if (!list.length) return;
  for (const op of list) { op.ts = Date.now(); S.ops.push(op); applyOp(S.lib, op); }
  S.rev += 1;
  LS.set('vds.ops', S.ops);
  notify();
  scheduleFlush();
}

export const lib = () => S.lib;
export const item = (key) => S.lib?.items?.[key] || null;
// I dati TMDB come li vede l'app: con l'ultimo episodio uscito aggiornato alla data e all'ora di adesso.
export const rawMeta = (key) => S.meta.items[key] || null;
export const metaOf = (key) => effectiveMeta(rawMeta(key), item(key)?.airTime) || null;

// ---------- salvataggio ----------
let flushTimer = null;
let flushing = false;
export function scheduleFlush(delay = 1500) {
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, delay);
}

function commitMessage(ops) {
  const msgs = [...new Set(ops.map((o) => o.msg).filter(Boolean))];
  if (!msgs.length) return 'Aggiorna la libreria';
  if (msgs.length <= 3) return msgs.join('; ');
  return `${msgs.slice(0, 2).join('; ')} e altre ${msgs.length - 2} modifiche`;
}

// net: errore di rete (GitHub non raggiungibile), che main.js riprova da solo; gli altri (token) no
function setSync(state, msg = '', extra = {}) { S.sync = { state, msg, ...extra }; notify(); }

export async function flush() {
  clearTimeout(flushTimer);
  if (flushing || !S.ops.length || !hasGhToken() || !S.loaded) return;
  if (!navigator.onLine) { setSync('offline', 'Sei offline: le modifiche partono appena torni online.'); return; }
  flushing = true;
  setSync('saving');
  const sending = S.ops.slice();
  try {
    let base = S.base; let sha = S.baseSha;
    for (let attempt = 0; ; attempt++) {
      if (attempt > 0) {
        await new Promise((r) => setTimeout(r, 400 * attempt));
        const r = await ghGet('library.json'); base = r.data || { v: 1, items: {}, lists: [] }; sha = r.sha;
      }
      const next = structuredClone(base || { v: 1, items: {}, lists: [] });
      for (const op of sending) applyOp(next, op);
      next.updated = new Date().toISOString();
      try {
        const newSha = await ghPut('library.json', serialize(next), sha, commitMessage(sending));
        S.base = next; S.baseSha = newSha;
        S.lastSaved = new Date().toISOString();
        LS.set('vds.lastSaved', S.lastSaved);
        break;
      } catch (e) {
        if (e instanceof GhError && e.conflict && attempt < 4) continue;
        throw e;
      }
    }
    S.ops = S.ops.slice(sending.length);
    LS.set('vds.ops', S.ops);
    LS.set('vds.base', { sha: S.baseSha, doc: S.base });
    materialize();
    setSync(S.ops.length ? 'saving' : 'idle');
  } catch (e) {
    console.error(e);
    setSync('error', e.auth ? 'Il token GitHub non funziona più (forse è scaduto). Le modifiche restano su questo dispositivo: incolla un token nuovo in Impostazioni e partono da sole.' : `Salvataggio non riuscito (${e.message}). Le modifiche restano su questo dispositivo e riprovo tra poco.`, { net: !e.auth });
    if (!e.auth) scheduleFlush(20000);
  } finally {
    flushing = false;
    if (S.ops.length && S.sync.state !== 'error') scheduleFlush(300);
  }
}

// ---------- caricamento ----------
export function loadCache() {
  const b = LS.get('vds.base');
  if (b) { S.base = b.doc; S.baseSha = b.sha; }
  S.ops = LS.get('vds.ops', []);
  S.lastSaved = LS.get('vds.lastSaved', null);
  const m = LS.get('vds.meta');
  if (m) { S.meta = m.doc; S.metaSha = m.sha; }
  materialize();
}

export async function pull() {
  if (!hasGhToken()) return;
  try {
    const [libR, metaR, cfgR] = await Promise.all([
      ghGet('library.json'),
      ghGet('meta.json').catch(() => ({ sha: null, data: null })),
      tmdbToken() ? Promise.resolve(null) : ghGet('config.json').catch(() => null),
    ]);
    if (cfgR?.data?.tmdb) { try { localStorage.setItem('vds.tmdbToken', cfgR.data.tmdb); } catch { /* niente */ } }
    S.base = libR.data || { v: 1, items: {}, lists: [] };
    S.baseSha = libR.sha;
    LS.set('vds.base', { sha: S.baseSha, doc: S.base });
    if (metaR.data) {
      // unisce: tiene la voce più recente per ogni titolo
      const merged = { v: 1, items: { ...metaR.data.items } };
      for (const [k, v] of Object.entries(S.meta.items || {})) {
        if (!merged.items[k] || (v.at || 0) > (merged.items[k].at || 0)) merged.items[k] = v;
      }
      S.meta = merged;
      S.metaSha = metaR.sha;
      LS.set('vds.meta', { sha: S.metaSha, doc: S.meta });
    }
    S.loaded = true;
    S.lastFetch = Date.now();
    materialize();
    setSync(S.ops.length ? 'saving' : 'idle');
    notify();
    if (S.ops.length) flush();
    return true;
  } catch (e) {
    console.error(e);
    S.loaded = !!S.base;
    setSync('error', e.auth ? 'Il token GitHub non funziona più (forse è scaduto). Incolla un token nuovo in Impostazioni: i dati sono al sicuro nella repo.' : `Non riesco a raggiungere GitHub (${e.message}). Ti mostro l’ultima copia salvata su questo dispositivo e riprovo da solo.`, { net: !e.auth });
    return false;
  }
}

// ---------- metadati TMDB ----------
const H = 3600 * 1000;
function needsRefresh(key, it, m, now) {
  if (!m) return true;
  const age = now - (m.at || 0);
  if (key.startsWith('tv:')) {
    if (m.st === 'Ended' || m.st === 'Canceled') return age > 30 * 24 * H;
    if (it && it.status === 'dropped') return age > 7 * 24 * H;
    // data del prossimo episodio passata: TMDB sta per aggiornare, si richiede prima
    if (m.ne && m.ne[2] && m.ne[2] < today()) return age > 2 * H;
    return age > 12 * H;
  }
  // film scaricati prima delle saghe (2/11/2026): si riscaricano una volta per sapere la saga
  if (m.co === undefined) return true;
  // e quelli scaricati prima delle date italiane, per saperle
  if (m.ri === undefined) return true;
  if ((m.ri || m.rd || '') > today()) return age > 3 * 24 * H;
  return age > 60 * 24 * H;
}

export function allKeys() {
  const keys = new Set(Object.keys(S.lib?.items || {}));
  for (const l of S.lib?.lists || []) for (const e of l.items) keys.add(e.key);
  return [...keys];
}

// Aggiorna un titolo in meta e, se sono usciti episodi nuovi, rimette in corso le serie in pari/completate.
export function putMeta(key, m) {
  const old = S.meta.items[key];
  S.meta.items[key] = m;
  S.metaDirty = true;
  repairNumbering(key, m);
  const it = item(key);
  if (it && it.type === 'tv' && old && (it.status === 'uptodate' || it.status === 'completed')) {
    const a0 = airedCount(old); const a1 = airedCount(m);
    if (a1 > a0 && watchedCount(it) < a1) {
      dispatch({ op: 'set', key, fields: { status: 'watching' }, msg: `Nuovi episodi: ${it.title}` });
    }
  }
}

// Alcuni anime importati da TV Time hanno una stagione numerata da 1 mentre TMDB la numera in modo
// assoluto (es. Naruto Shippuden stagione 21: 1–8 invece di 480–487). Se tutti gli episodi segnati
// stanno prima dell'inizio della stagione e ci entrano, li sposta sui numeri giusti.
function repairNumbering(key, m) {
  const it = item(key);
  if (!it || it.type !== 'tv' || !isAbsolute(m)) return;
  const add = []; const rm = [];
  for (const [s, eps] of Object.entries(it.eps || {})) {
    const sn = Number(s);
    if (sn === 0) continue;
    const [first, last] = epRange(m, sn);
    const nums = Object.keys(eps).map(Number);
    if (!nums.length || first <= 1 || Math.max(...nums) >= first || Math.max(...nums) > last - first + 1) continue;
    for (const e of nums) { rm.push([s, String(e)]); add.push([s, String(first + e - 1), eps[String(e)]]); }
  }
  if (add.length) dispatch({ op: 'eps', key, rm, add: [], msg: `Corregge la numerazione degli episodi di ${it.title}` }, { op: 'eps', key, add });
}

// Riallinea lo stato delle serie che stai seguendo (in corso / in pari) ai dati di TMDB, come farebbe
// segnando un episodio: se dopo l'ultimo visto ne è uscito un altro → in corso; se li hai visti tutti →
// in pari, o completata se la serie è finita. Le serie con buchi nel mezzo (episodi saltati) restano
// come sono; completate, abbandonate e da guardare non si toccano. `last` non cambia.
export function reconcileStatuses() {
  const ops = [];
  for (const [key, it] of Object.entries(S.lib?.items || {})) {
    if (it.type !== 'tv' || (it.status !== 'watching' && it.status !== 'uptodate')) continue;
    const m = metaOf(key);
    const a = airedCount(m); const w = watchedCount(it);
    if (!m || !a || !w) continue;
    let st = it.status;
    if (nextEpisode(it, m)) st = 'watching';
    else if (w >= a) st = isEnded(m) ? 'completed' : 'uptodate';
    if (st !== it.status) ops.push({ op: 'set', key, fields: { status: st }, msg: `${it.title}: ${statusLabel('tv', st).toLowerCase()}` });
  }
  if (ops.length) dispatch(...ops);
}

// Con l'app aperta un episodio può uscire mentre la guardi (mezzanotte, o l'orario `airTime`): si controlla
// ogni mezzo minuto e al ritorno nell'app, e solo se è cambiato qualcosa si riallinea e si ridisegna.
let clockSig = null;
export function tickClock() {
  if (!S.loaded || !S.lib) return;
  const sig = today() + Object.entries(S.lib.items || {})
    .filter(([, it]) => it.airTime).map(([k, it]) => `|${k}${airedOn(today(), it.airTime) ? 1 : 0}`).join('');
  if (sig === clockSig) return;
  clockSig = sig;
  S.rev += 1;
  if (!metaRunning) reconcileStatuses();
  notify();
}

let metaRunning = false;
export async function refreshMeta({ force = false } = {}) {
  if (metaRunning || !tmdbToken() || !S.lib) return;
  metaRunning = true;
  try {
    const now = Date.now();
    const items = S.lib.items;
    const keys = allKeys()
      .filter((k) => force || needsRefresh(k, items[k], S.meta.items[k], now))
      .sort((a, b) => {
        const ma = S.meta.items[a] ? 1 : 0; const mb = S.meta.items[b] ? 1 : 0;
        if (ma !== mb) return ma - mb; // prima quelli senza dati
        return (items[b]?.last || '').localeCompare(items[a]?.last || '');
      });
    if (!keys.length) { reconcileStatuses(); return; }
    const firstBuild = keys.filter((k) => !S.meta.items[k]).length > 40;
    S.metaJob = { done: 0, total: keys.length, firstBuild };
    notify();
    let sinceSave = 0;
    await pool(keys, 6, async (key) => {
      const [type, id] = key.split(':');
      const d = await fetchDetails(type, Number(id));
      if (d) putMeta(key, metaFromDetails(type, d));
      S.metaJob.done += 1;
      sinceSave += 1;
      if (sinceSave >= 60) { sinceSave = 0; LS.set('vds.meta', { sha: S.metaSha, doc: S.meta }); }
      notify();
    });
    LS.set('vds.meta', { sha: S.metaSha, doc: S.meta });
    await saveMeta();
    reconcileStatuses();
  } finally {
    metaRunning = false;
    S.metaJob = null;
    notify();
  }
}

export async function saveMeta() {
  if (!S.metaDirty || !hasGhToken() || !S.loaded) return;
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const text = JSON.stringify(S.meta);
      S.metaSha = await ghPut('meta.json', text, S.metaSha, 'Aggiorna i dati da TMDB');
      S.metaDirty = false;
      LS.set('vds.meta', { sha: S.metaSha, doc: S.meta });
      return;
    } catch (e) {
      if (!(e instanceof GhError && e.conflict)) { console.warn('meta', e); return; }
      const r = await ghGet('meta.json');
      if (r.data) {
        for (const [k, v] of Object.entries(r.data.items || {})) {
          const mine = S.meta.items[k];
          if (!mine || (v.at || 0) > (mine.at || 0)) S.meta.items[k] = v;
        }
      }
      S.metaSha = r.sha;
    }
  }
}

let metaSaveTimer = null;
export function scheduleMetaSave() {
  LS.set('vds.meta', { sha: S.metaSha, doc: S.meta });
  clearTimeout(metaSaveTimer);
  metaSaveTimer = setTimeout(() => { if (!metaRunning) saveMeta(); }, 8000);
}

// Scarica subito i dati TMDB di un titolo appena aggiunto (episodi totali, locandina…),
// senza aspettare il prossimo avvio dell'app.
const metaPending = new Set();
export async function ensureMeta(key) {
  if (S.meta.items[key] || metaPending.has(key) || !tmdbToken()) return;
  metaPending.add(key);
  try {
    const [type, id] = key.split(':');
    const d = await fetchDetails(type, Number(id));
    if (d && !S.meta.items[key]) { putMeta(key, metaFromDetails(type, d)); scheduleMetaSave(); notify(); }
  } catch (e) { console.warn('meta', key, e); } finally { metaPending.delete(key); }
}

// Scrive config.json (condiviso tra i dispositivi).
export async function saveConfig(patch) {
  const r = await ghGet('config.json');
  const cfg = { ...(r.data || {}), ...patch };
  await ghPut('config.json', JSON.stringify(cfg, null, 2) + '\n', r.sha, 'Aggiorna le impostazioni');
}

export function forgetDevice() {
  ['vds.ghToken', 'vds.tmdbToken', 'vds.base', 'vds.ops', 'vds.meta', 'vds.libf', 'vds.upTab', 'vds.lastSaved'].forEach(LS.del);
}

export function resetMetaCache() {
  S.meta = { v: 1, items: {} };
  S.metaDirty = true;
  LS.del('vds.meta');
}

export { LS };
