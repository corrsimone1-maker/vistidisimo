// «Dove» (16/12/2026): su quali piattaforme si vede un titolo in Italia (TMDB watch/providers, dati JustWatch).
// Solo incluso nell'abbonamento o gratis (flatrate, free, ads): noleggio e acquisto non si leggono nemmeno.
// Quello che TMDB risponde sta in una cache usa-e-getta sul telefono (vds.prov), ricontrollata ogni tanto.
// Le mie piattaforme (`platforms`) e dove ho visto un titolo (`seenOn`) stanno invece in library.json.
import { tm, tmdbToken, pool } from './tmdb.js';
import { LS, lib } from './store.js';

// Voci che non vengono da TMDB. «Pirates» è solo un'etichetta personale: sempre disponibile per ogni titolo,
// nessun link, nessuna ricerca.
export const PIRATES = { id: 'pirates', n: 'Pirates' };
export const CINEMA = { id: 'cinema', n: 'Cinema' };
export const DISC = { id: 'dvd', n: 'DVD/Blu-ray' };

const KEY = 'vds.prov';
export const DAY = 24 * 3600 * 1000;
const TTL = 3 * DAY; // per il filtro «Disponibili ora»; il foglio di un titolo ricontrolla dopo un giorno

// { d: { idProvider: [nome, logo] }, t: { 'movie:129': [quando, [id, …]] } }
let cache = null;
const store = () => (cache ||= Object.assign({ d: {}, t: {} }, LS.get(KEY, {})));
let saveTimer = null;
function save() { clearTimeout(saveTimer); saveTimer = setTimeout(() => LS.set(KEY, store()), 300); }

export const myPlatforms = () => lib()?.platforms || [];
// piattaforme vere (senza «Pirates», se no sarebbe tutto disponibile)
export const hasRealPlatforms = () => myPlatforms().some((p) => p.id !== PIRATES.id);

// I provider inclusi o gratis in Italia, nell'ordine di TMDB. I canali aggiuntivi (Paramount+ dentro Prime…)
// sono provider a sé e restano separati.
export function parseIncluded(json) {
  const it = json?.results?.IT || {};
  const byId = new Map();
  for (const p of [...(it.flatrate || []), ...(it.free || []), ...(it.ads || [])]) if (!byId.has(p.provider_id)) byId.set(p.provider_id, p);
  return [...byId.values()]
    .sort((a, b) => (a.display_priority ?? 999) - (b.display_priority ?? 999))
    .map((p) => ({ id: p.provider_id, n: p.provider_name, l: p.logo_path || null }));
}

export function cachedProviders(key) {
  const c = store();
  const t = c.t[key];
  if (!t) return null;
  return { at: t[0], list: t[1].map((id) => ({ id, n: c.d[id]?.[0] || '', l: c.d[id]?.[1] || null })) };
}

const flying = new Map();
export function fetchProviders(key) {
  if (flying.has(key)) return flying.get(key);
  const [type, id] = key.split(':');
  const p = tm(`/${type}/${id}/watch/providers`, { language: null }).then((json) => {
    const list = parseIncluded(json);
    const c = store();
    for (const x of list) c.d[x.id] = [x.n, x.l];
    c.t[key] = [Date.now(), list.map((x) => x.id)];
    save();
    return list;
  }).finally(() => flying.delete(key));
  flying.set(key, p);
  return p;
}

// «Disponibili ora»: almeno una delle mie piattaforme (Pirates esclusa), incluso o gratis.
export function availableNow(key) {
  const mine = new Set(myPlatforms().map((p) => p.id));
  mine.delete(PIRATES.id);
  return !!cachedProviders(key)?.list.some((p) => mine.has(p.id));
}

// Chiede a TMDB i titoli mai controllati o controllati da tempo, 6 per volta. Torna una promessa (quella in
// corso, se ce n'è una) oppure null se non c'è niente da fare.
let job = null; // { done, total, promise }
const failed = new Map(); // key -> quando è fallita: per un minuto non si riprova
export const providersJob = () => job;
export const failedAmong = (keys) => keys.some((k) => failed.has(k) && !cachedProviders(k));
export function ensureProviders(keys, onStep) {
  if (job) return job.promise;
  if (!tmdbToken() || navigator.onLine === false) return null;
  const now = Date.now();
  const todo = keys.filter((k) => {
    const t = store().t[k];
    return (!t || now - t[0] > TTL) && !(now - (failed.get(k) || 0) < 60000);
  });
  if (!todo.length) return null;
  job = { done: 0, total: todo.length };
  let down = false; // TMDB non raggiungibile: gli altri non si provano nemmeno
  job.promise = pool(todo, 6, async (k) => {
    if (down) failed.set(k, Date.now());
    else {
      try { await fetchProviders(k); failed.delete(k); } catch (e) { failed.set(k, Date.now()); down = e.status === 0; }
    }
    job.done += 1;
    onStep?.(job);
  }).then(() => { job = null; });
  return job.promise;
}

// L'elenco delle piattaforme che TMDB conosce in Italia (film e serie insieme), per le Impostazioni.
let catalog = null;
export function providerCatalog() {
  catalog ||= Promise.all(['movie', 'tv'].map((t) => tm(`/watch/providers/${t}`, { watch_region: 'IT' }))).then((rs) => {
    const byId = new Map();
    for (const r of rs) {
      for (const p of r?.results || []) {
        const pr = p.display_priorities?.IT ?? p.display_priority ?? 999;
        const old = byId.get(p.provider_id);
        if (!old || pr < old.pr) byId.set(p.provider_id, { id: p.provider_id, n: p.provider_name, l: p.logo_path || null, pr });
      }
    }
    if (!byId.size) throw new Error('nessuna piattaforma');
    return [...byId.values()].sort((a, b) => a.pr - b.pr || a.n.localeCompare(b.n, 'it')).map(({ id, n, l }) => ({ id, n, l }));
  }).catch((e) => { catalog = null; throw e; });
  return catalog;
}

// La versione «con pubblicità» dello stesso servizio («Netflix Standard with Ads» accanto a «Netflix») si
// mostra una volta sola, a meno che sia proprio quella tra le mie.
const AD_VARIANT = /\s+(?:(?:basic|standard)\s+)?with ads$/i;
function dropAdTwins(list) {
  const names = new Set(list.map((p) => p.n.toLowerCase()));
  const mine = new Set(myPlatforms().map((p) => p.id));
  return list.filter((p) => mine.has(p.id) || !AD_VARIANT.test(p.n) || !names.has(p.n.replace(AD_VARIANT, '').toLowerCase()));
}

// La parte alta del foglio (dove vederlo): prima le mie, nel mio ordine, poi le altre; «Pirates» c'è sempre.
export function watchList(list) {
  const mine = myPlatforms();
  const rank = new Map(mine.map((p, i) => [p.id, i]));
  return [...dropAdTwins(list), PIRATES]
    .map((p, i) => ({ ...p, mine: rank.has(p.id), r: rank.get(p.id) ?? mine.length + i }))
    .sort((a, b) => a.r - b.r);
}

// Tutto quello che si può segnare come «l'ho visto lì»: le mie, quelle del titolo, Pirates, quelle già segnate
// (anche se il titolo da lì è uscito), Cinema e DVD/Blu-ray.
export function seenChoices(it, list) {
  const out = [...myPlatforms()];
  const add = (p) => { if (!out.some((x) => x.id === p.id)) out.push(p); };
  dropAdTwins(list).forEach(add);
  add(PIRATES);
  for (const p of it?.seenOn || []) if (p.id !== CINEMA.id && p.id !== DISC.id) add(p);
  add(CINEMA);
  add(DISC);
  return out;
}

export const seenAtCinema = (it) => !!it?.seenOn?.some((x) => x.id === CINEMA.id);
