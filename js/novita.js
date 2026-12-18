// Novità nelle Collezioni (4/11/2026, chiesto da Simo: «al tempo ho visto Horimiya e poi è uscito Horimiya:
// The Missing Pieces; avendo solo Horimiya salvato sull'app la serie nuova non mi viene proposta e io mi perdo
// la continuazione; idem per i film, con Enola Holmes che è uscito il 3 e non lo sapevo»).
//
// In Home, in cima, la riga «Novità» (e «Tutte» → #/novita): i titoli **usciti nell'ultimo anno o in uscita**
// (con una data) che stanno nella Collezione di qualcosa che hai guardato (in corso, in pari o completato; non
// da guardare né abbandonato) e che non hai in libreria. Le regole sono quelle della Collezione
// (js/views/collezione.js), con quello che è già sul telefono. Un titolo sparisce da solo quando lo aggiungi
// alla libreria; con la × lo togli tu (operazione `news`, campo `newsOff` di library.json: vale su ogni
// dispositivo).
//
// In cima alla riga ci sono le carte «Ora su …» (js/arrivi.js): titoli delle Novità o «Da guardare» arrivati
// su una delle sue piattaforme. Un titolo delle Novità arrivato ha una carta sola, quella.
//
// In sottofondo (`scanNews`, dopo l'aggiornamento dei dati di TMDB a ogni apertura dell'app) si rifanno le
// fonti della Collezione dei titoli guardati, dai mai controllati e poi da quelli controllati da più tempo:
// Wikidata e la ricerca per nome (copie di 7 giorni), le saghe, i dati dei titoli collegati; gli stessi
// personaggi (una ventina di richieste a TMDB per titolo) per pochi titoli a volta e al massimo una volta al
// mese. Uno alla volta, e si ferma se l'app va in background.
import { html, raw, icon, img, kindBadge, fmtDay, today, toast } from './ui.js';
import { LS, S, lib, item, metaOf, dispatch, notify } from './store.js';
import { tmdbToken } from './tmdb.js';
import { fetchWiki, cachedWiki } from './wikidata.js';
import { fetchByTitle, cachedByTitle, fetchByCast, castAge, ensureMiniAsync, miniOf } from './collection.js';
import { hasWatched, isAnime } from './derive.js';
import { arrivals, scanArrivals } from './arrivi.js';
import { loadSaga } from './views/saga.js';
import { cachedCollection, xFromMeta } from './views/collezione.js';
import { titleOf } from './views/common.js';

export const NEWS_DAYS = 365; // quanto indietro: uscito nell'ultimo anno (o in uscita)
const DAY = 24 * 3600 * 1000;
const SCAN_TTL = 7 * DAY; // ogni titolo si ricontrolla dopo una settimana
const RETRY_AFTER = 6 * 3600 * 1000; // se qualcosa non ha risposto, dopo 6 ore
const CAST_SCAN_TTL = 30 * DAY; // gli stessi personaggi al massimo una volta al mese
const PER_RUN = 12; // titoli per apertura dell'app
const CAST_PER_RUN = 3; // di questi, quanti anche con gli stessi personaggi
const SOURCES = new Set(['completed', 'uptodate', 'watching']);

// i titoli di cui si cercano le novità: quelli che hai guardato almeno in parte e non hai abbandonato
export function newsSources() {
  const items = lib()?.items || {};
  return Object.keys(items).filter((k) => SOURCES.has(items[k].status) && hasWatched(items[k]));
}

const addDays = (iso, n) => { const d = new Date(`${iso}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };

// ---------- elenco ----------
let ver = 0; // cresce quando il giro in sottofondo porta qualcosa
let memo = { sig: '', at: 0, list: [] };

// [{ key, t, p, d, a, from: [chiavi dei titoli guardati da cui arriva] }]: prima quelli usciti, dal più
// recente, poi quelli in uscita, dal più vicino
export function newsList() {
  const L = lib();
  if (!L) return [];
  const sig = `${S.rev}|${ver}|${Object.keys(S.meta.items).length}|${today()}`;
  // si rifà quando cambia la libreria o arriva qualcosa dal giro; il resto (dati arrivati aprendo una
  // Collezione) dopo 20 s
  if (memo.lib === L && memo.sig === sig && Date.now() - memo.at < 20000) return memo.list;
  const off = new Set(L.newsOff || []);
  const t = today();
  const from = addDays(t, -NEWS_DAYS);
  const found = new Map();
  for (const src of newsSources()) {
    const x = xFromMeta(src);
    if (!x) continue;
    for (const e of cachedCollection(src, x).list) {
      const d = e.ri || e.d; // film: uscita italiana, se si sa
      if (e.self || !e.key || item(e.key) || off.has(e.key) || !d || d.length < 10 || d < from) continue;
      const cur = found.get(e.key);
      if (cur) { if (!cur.from.includes(src)) cur.from.push(src); continue; }
      found.set(e.key, { key: e.key, t: e.t || '', p: e.p || null, d, a: !!e.a, from: [src] });
    }
  }
  const all = [...found.values()];
  const out = all.filter((e) => e.d <= t).sort((a, b) => b.d.localeCompare(a.d))
    .concat(all.filter((e) => e.d > t).sort((a, b) => a.d.localeCompare(b.d)));
  memo = { lib: L, sig, at: Date.now(), list: out };
  return out;
}

// ---------- giro in sottofondo ----------
let running = false;

export async function scanNews({ perRun = PER_RUN, castPerRun = CAST_PER_RUN } = {}) {
  if (running || !tmdbToken() || navigator.onLine === false) return;
  running = true;
  try {
    // i film già in elenco: se manca l'uscita italiana si chiede subito, senza aspettare il loro turno
    if (await ensureMiniAsync(newsList().map((e) => e.key).filter((k) => k.startsWith('movie:')))) { ver += 1; notify(); }
    const times = LS.get('vds.news.scan', {}) || {};
    const now = Date.now();
    const last = (k) => item(k)?.last || '';
    const todo = newsSources()
      .filter((k) => metaOf(k) && now - (times[k] || 0) > SCAN_TTL)
      // prima i mai controllati, dal più guardato di recente; poi quelli controllati da più tempo
      .sort((a, b) => (times[a] || 0) - (times[b] || 0) || last(b).localeCompare(last(a)))
      .slice(0, perRun);
    let castLeft = castPerRun;
    for (const k of todo) {
      // app in background, rete assente o GitHub non raggiungibile: si riprende alla prossima apertura
      if (document.visibilityState === 'hidden' || navigator.onLine === false || S.sync.net) break;
      const x = xFromMeta(k);
      if (!x) continue;
      let ok = true;
      const soft = (p) => p.catch(() => { ok = false; return null; });
      const wd = cachedWiki(k);
      if (!wd || wd.stale) await soft(fetchWiki(k));
      const tt = cachedByTitle(k);
      if ((!tt || tt.stale) && (x.t || x.ot)) await soft(fetchByTitle(k, [x.ot, x.t], x.l));
      if (castLeft > 0 && castAge(k) > CAST_SCAN_TTL) {
        castLeft -= 1;
        await soft(fetchByCast(k, { t: x.t, ot: x.ot, l: x.l, anime: !!x.anime }));
      }
      // la saga del film, poi i dati dei collegati e le saghe dei film collegati (che si sanno coi loro dati)
      if (Array.isArray(x.co)) await loadSaga(x.co[0]);
      for (let round = 0; round < 3; round += 1) {
        const r = cachedCollection(k, x);
        const keys = [...r.missing, ...r.needCo];
        if (!keys.length && !r.sagaPending.length) break;
        await ensureMiniAsync(keys);
        for (const id of r.sagaPending) await loadSaga(id);
      }
      const r = cachedCollection(k, x);
      if (r.missing.length || r.sagaPending.length) ok = false;
      // non riuscito del tutto (Wikidata o TMDB che non rispondono): si riprova fra 6 ore, non fra una settimana
      times[k] = ok ? Date.now() : Date.now() - SCAN_TTL + RETRY_AFTER;
      LS.set('vds.news.scan', times);
      ver += 1;
      notify();
    }
  } finally {
    running = false;
  }
}

// il giro di «Ora su…» (js/arrivi.js) sui titoli delle Novità e sui «Da guardare»
export const scanProviders = () => scanArrivals(newsList().map((e) => e.key));

// ---------- disegno ----------
const dayOf = (d, t) => fmtDay(d, { year: d.slice(0, 4) !== t.slice(0, 4) });

// uscita in digitale in Italia di un film, se TMDB ce l'ha
const digitalOf = (key) => (key.startsWith('movie:') ? metaOf(key)?.dg || miniOf(key)?.dg || null : null);

function whenOf(e, t) {
  const movie = e.key.startsWith('movie:');
  const kind = `${movie ? 'Film' : 'Serie'}${e.a ? ' anime' : ''}`;
  const dg = digitalOf(e.key);
  const line = (d, text) => html`<span class="nv-when${d > t ? ' soon' : ''}">${text}</span>`;
  const digital = (d) => `in digitale ${d > t ? 'il' : 'dal'} ${dayOf(d, t)}`;
  // uscito direttamente in digitale: un dato solo
  if (dg === e.d) return line(e.d, `${kind} · ${digital(dg)}`);
  const first = line(e.d, `${kind} · ${e.d > t ? `esce il ${dayOf(e.d, t)}` : `${movie ? 'uscito' : 'uscita'} il ${dayOf(e.d, t)}`}`);
  return dg ? html`${first}${line(dg, digital(dg).replace('in', 'In'))}` : first;
}

function fromOf(e) {
  const name = (k) => titleOf(k, item(k), metaOf(k));
  const more = e.from.length - 1;
  return `Collezione di ${name(e.from[0])}${more ? ` e di ${more === 1 ? name(e.from[1]) : `altri ${more}`}` : ''}`;
}

// «Amazon Prime Video» → «Prime Video», senza «with Ads»
const platformName = (p) => p.n.replace(/\s+(?:(?:basic|standard)\s+)?with ads$/i, '').replace(/^Amazon (?=Prime Video)/, '');

function card({ key, type, title, poster, anime }, lines, act, label) {
  const id = key.split(':')[1];
  return html`<a class="nv${act === 'arr-off' ? ' now' : ''}" href="#/t/${type}/${id}" data-key="${key}">
    <span class="nv-img">${poster ? html`<img loading="lazy" decoding="async" src="${img(poster, 'w185')}" alt="">` : ''}${kindBadge({ type, anime })}</span>
    <span class="nv-txt">
      <b class="nv-t">${title}</b>
      ${lines}
    </span>
    <button class="nv-x" data-act="${act}" data-key="${key}" aria-label="${label}">${icon.x}</button>
  </a>`;
}

function newsCard(e, t) {
  const type = e.key.split(':')[0];
  return card({ key: e.key, type, title: e.t, poster: e.p, anime: e.a },
    html`${whenOf(e, t)}<span class="nv-from">${fromOf(e)}</span>`, 'news-off', 'Togli dalle novità');
}

// la carta «Ora su …»; `e` è la voce delle Novità, se il titolo è lì
function arrivalCard(a, e) {
  const type = a.key.split(':')[0];
  const it = item(a.key);
  const m = metaOf(a.key);
  const [first, ...more] = a.on;
  const logos = a.on.map((p) => (p.l ? html`<img class="nv-logo" loading="lazy" decoding="async" src="${img(p.l, 'w92')}" alt="">` : ''));
  const info = e
    ? { key: a.key, type, title: e.t, poster: e.p, anime: e.a }
    : { key: a.key, type, title: titleOf(a.key, it, m), poster: it?.poster || m?.p || null, anime: isAnime(it || {}, m) };
  return card(info, html`<span class="nv-on">${logos}<span>Ora su ${platformName(first)}${more.length ? ` +${more.length}` : ''}</span></span>
    ${e ? html`<span class="nv-from">${fromOf(e)}</span>` : ''}`, 'arr-off', 'Togli l’avviso');
}

// prima gli «Ora su», poi le altre Novità (senza ripetere i titoli già lì)
function allCards() {
  const news = newsList();
  const byKey = new Map(news.map((e) => [e.key, e]));
  const now = arrivals(new Set(byKey.keys()));
  const taken = new Set(now.map((a) => a.key));
  return { now: now.map((a) => [a, byKey.get(a.key)]), news: news.filter((e) => !taken.has(e.key)) };
}

// la riga in Home (niente se non c'è niente)
export function newsRow() {
  const { now, news } = allCards();
  const n = now.length + news.length;
  if (!n) return '';
  const t = today();
  return html`<section class="row news">
    <div class="row-head"><h2>Novità</h2><a class="row-all" href="#/novita">Tutte <span>${n}</span></a></div>
    <div class="scroller nv-row" data-scroll="h-novita">${now.map(([a, e]) => arrivalCard(a, e))}${news.slice(0, Math.max(0, 20 - now.length)).map((e) => newsCard(e, t))}</div>
  </section>`;
}

// #/novita
export function renderNews() {
  const { now, news } = allCards();
  const n = now.length + news.length;
  const t = today();
  return html`
  <header class="page-top">
    <button class="icon-btn back" data-act="back" aria-label="Indietro">${icon.back}</button>
    <h1>Novità</h1><span class="count">${n}</span>
  </header>
  ${n ? html`<div class="nv-list">${now.map(([a, e]) => arrivalCard(a, e))}${news.map((e) => newsCard(e, t))}</div>` : html`<p class="row-empty">${raw('Nessuna novità.')}</p>`}`;
}

// ---------- azioni ----------
export const newsActions = {
  'news-off': (el) => {
    const key = el.dataset.key;
    const title = newsList().find((e) => e.key === key)?.t || key;
    dispatch({ op: 'news', off: [key], msg: `Toglie ${title} dalle novità` });
    toast('Tolto dalle novità', { label: 'Annulla', run: () => dispatch({ op: 'news', on: [key], msg: `Rimette ${title} nelle novità` }) });
  },
  // × su «Ora su …»: toglie l'avviso; se il titolo è anche una Novità toglie pure quella (la carta è una)
  'arr-off': (el) => {
    const key = el.dataset.key;
    const { now } = allCards();
    const [a, e] = now.find(([x]) => x.key === key) || [];
    if (!a) return;
    const title = e?.t || item(key)?.title || key;
    const ids = { [key]: a.on.map((p) => p.id) };
    dispatch({ op: 'arr', off: ids, msg: `Toglie l'avviso di ${title}` }, e && { op: 'news', off: [key], msg: `Toglie ${title} dalle novità` });
    toast('Tolto dalle novità', { label: 'Annulla', run: () => dispatch({ op: 'arr', on: ids, msg: `Rimette l'avviso di ${title}` }, e && { op: 'news', on: [key], msg: `Rimette ${title} nelle novità` }) });
  },
};
