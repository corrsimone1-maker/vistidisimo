// «Ora su…» (17/12/2026, chiesto da Simo: «voglio essere avvisato quando un titolo arriva in digitale o su una
// piattaforma, esempio Verity su Prime Video»). Quando un titolo delle Novità o dei «Da guardare» compare,
// compreso nell'abbonamento o gratis, su una delle sue piattaforme, in Home c'è la carta «Ora su …»
// (disegnata in js/novita.js).
//
// Il confronto è con quello che si sapeva prima, in library.json (campo `arrivi`, operazione `arr` in
// store.js), così l'avviso è lo stesso su ogni dispositivo: `v` piattaforme già viste per il titolo, `n`
// quelle sue arrivate dopo ({ id: quando }), `x` gli avvisi tolti con la ×. Il primo controllo di un titolo
// scrive solo `v`: quello che era già disponibile non è un arrivo.
//
// Il giro in sottofondo (`scanArrivals`, a ogni apertura) controlla ogni titolo al massimo una volta a
// settimana (l'ora dell'ultimo controllo sta sul telefono, `vds.arr.scan`).
import { LS, S, lib, item, dispatch, notify } from './store.js';
import { tmdbToken, pool } from './tmdb.js';
import { fetchProviders, cachedProviders, myPlatforms } from './providers.js';
import { miniOf } from './collection.js';

const TTL = 7 * 24 * 3600 * 1000;
const PER_RUN = 60; // titoli per apertura: una richiesta a TMDB l'uno
const KEY = 'vds.arr.scan';

// le sue piattaforme vere («Pirates» non è un provider di TMDB)
const realPlatforms = () => myPlatforms().filter((p) => typeof p.id === 'number');

// Gli avvisi da mostrare, dal più recente: [{ key, at, on: [{ id, n, l }] }], `on` nel suo ordine di
// preferenza. Valgono per i «Da guardare» e per i titoli delle Novità (`newsKeys`).
export function arrivals(newsKeys) {
  const all = lib()?.arrivi;
  if (!all) return [];
  const platforms = realPlatforms();
  const out = [];
  for (const [key, a] of Object.entries(all)) {
    if (!a.n) continue;
    const it = item(key);
    if (it ? it.status !== 'planned' : !newsKeys.has(key)) continue;
    const c = cachedProviders(key);
    // uscito di nuovo da lì (lo dice un controllo fatto dopo l'arrivo): niente «Ora su»
    const gone = (id) => !!c && c.at > a.n[id] && !c.list.some((x) => x.id === id);
    const on = platforms.filter((p) => a.n[p.id] && !a.x?.includes(p.id) && !gone(p.id));
    if (on.length) out.push({ key, on, at: Math.max(...on.map((p) => a.n[p.id])) });
  }
  return out.sort((a, b) => b.at - a.at);
}

let running = false;

export async function scanArrivals(newsKeys = [], { perRun = PER_RUN } = {}) {
  if (running || !lib() || !tmdbToken() || navigator.onLine === false || !realPlatforms().length) return;
  running = true;
  try {
    const times = LS.get(KEY, {}) || {};
    const now = Date.now();
    const items = lib().items;
    const planned = Object.keys(items).filter((k) => items[k].status === 'planned')
      .sort((a, b) => (items[b].added || '').localeCompare(items[a].added || ''));
    // prima i mai controllati (le Novità, poi i «Da guardare» aggiunti da poco), poi i più vecchi
    const todo = [...new Set([...newsKeys, ...planned])]
      .filter((k) => now - (times[k] || 0) > TTL)
      .sort((a, b) => (times[a] || 0) - (times[b] || 0))
      .slice(0, perRun);
    const got = {};
    let down = false; // TMDB o GitHub non raggiungibili: si riprende alla prossima apertura
    await pool(todo, 4, async (k) => {
      if (down || document.visibilityState === 'hidden' || navigator.onLine === false || S.sync.net) return;
      try { got[k] = (await fetchProviders(k)).map((p) => p.id); } catch (e) { if (e.status === 0) down = true; throw e; }
    });

    // si scrive solo quello che cambia
    const known = lib().arrivi || {};
    const platforms = realPlatforms().map((p) => p.id);
    const seen = {};
    const fresh = [];
    for (const [k, ids] of Object.entries(got)) {
      const more = known[k] ? ids.filter((id) => !known[k].v.includes(id)) : null;
      if (more && !more.length) continue;
      seen[k] = ids;
      if (more?.some((id) => platforms.includes(id))) fresh.push(k);
    }
    if (Object.keys(seen).length) {
      const names = fresh.slice(0, 3).map((k) => item(k)?.title || miniOf(k)?.t || k).join(', ');
      const msg = fresh.length ? `Ora sulle tue piattaforme: ${names}${fresh.length > 3 ? ` e altri ${fresh.length - 3}` : ''}` : 'Controlla le piattaforme';
      dispatch({ op: 'arr', seen, mine: platforms, at: Date.now(), msg });
    }
    // l'ora si segna dopo aver messo in coda il risultato: se l'app si chiude prima, il titolo si ricontrolla
    for (const k of Object.keys(got)) times[k] = now;
    LS.set(KEY, times);
    // anche senza niente di nuovo da scrivere: un titolo uscito da una piattaforma perde la sua carta
    if (Object.keys(got).length) notify();
  } finally {
    running = false;
  }
}
