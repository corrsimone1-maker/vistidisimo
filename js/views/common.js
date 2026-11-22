import { html, posterCard, icon } from '../ui.js';
import { nonLatin } from '../tmdb.js';
import { item, metaOf, S } from '../store.js';
import { isAnime, isSpanish, progress, isAnimeResult } from '../derive.js';

// Titolo e anno dei titoli aperti in questa sessione (anche quelli non in libreria): servono alla
// scheda episodio di una serie che non hai ancora aggiunto.
export const seenTitles = new Map(); // key -> { title, year }

export const titleOf = (key, it, m) => {
  const t = m?.t;
  if (t && !nonLatin(t)) return t;
  return (it?.title && !nonLatin(it.title) ? it.title : '') || t || it?.title || '';
};

// Locandina di un titolo della libreria (o di una lista).
// withTitle: titolo piccolo sotto la locandina (griglie della Libreria, «Tutte» e liste; non in Home).
export function cardFor(key, { fallback, removable = false, extra, withTitle = false, here = false, showRating = false } = {}) {
  const it = item(key);
  const m = metaOf(key);
  const type = key.split(':')[0];
  const title = titleOf(key, it, m) || fallback?.title || '';
  if (withTitle) extra = html`${extra || ''}<span class="pc-title">${title}</span>`;
  return posterCard({
    key,
    href: `#/t/${key.replace(':', '/')}`,
    title,
    poster: it?.poster || m?.p || null,
    kind: { type, anime: isAnime(it || {}, m), es: isSpanish(it || {}, m) },
    status: it?.status || null,
    progress: it ? progress(it, m) : 0,
    rating: it?.rating ?? null,
    showRating,
    removable,
    extra,
    paused: !!it?.pause,
    here,
  });
}

// Locandina di un risultato TMDB (ricerca, tendenze).
export function cardForResult(r) {
  const type = r.media_type || (r.title ? 'movie' : 'tv');
  const key = `${type}:${r.id}`;
  const it = item(key);
  if (it) return cardFor(key);
  return posterCard({
    key,
    href: `#/t/${type}/${r.id}`,
    title: r.title || r.name,
    poster: r.poster_path,
    kind: { type, anime: isAnimeResult(r) },
    status: null,
  });
}

export function syncDot() {
  const st = S.sync.state;
  const cls = st === 'error' ? 'bad' : (st === 'saving' || st === 'offline' || S.ops.length) ? 'busy' : 'ok';
  const label = cls === 'bad' ? 'Problema di sincronizzazione' : cls === 'busy' ? 'Salvataggio in corso' : 'Tutto salvato';
  return html`<span class="sync-dot ${cls}" title="${label}" aria-label="${label}"></span>`;
}

export function backButton() {
  return html`<button class="icon-btn back" data-act="back" aria-label="Indietro">${icon.back}</button>`;
}

export function storageBanner() {
  if (!S.storageFull) return '';
  return html`<div class="banner bad"><span>${S.ops.length
    ? 'Memoria del telefono piena: tieni aperta l’app finché le modifiche non sono su GitHub.'
    : 'Memoria del telefono piena: l’app non riesce a tenere una copia della libreria sul telefono. Su GitHub è tutto salvato.'}</span></div>`;
}

export function syncBanner() {
  if (S.sync.state !== 'error') return storageBanner();
  // rete: niente da fare in Impostazioni, l'app riprova da sola (main.js)
  if (S.sync.net) return html`${storageBanner()}<div class="banner bad"><span>${S.sync.msg}</span></div>`;
  return html`${storageBanner()}<a class="banner bad" href="#/impostazioni"><span>${S.sync.msg}</span><b>Apri Impostazioni</b></a>`;
}

export function metaBanner() {
  const j = S.metaJob;
  if (!j || !j.firstBuild) return '';
  return html`<div class="banner">
    <span>Scarico locandine ed episodi da TMDB: ${j.done} di ${j.total}</span>
    <div class="tube st-planned"><i style="--p:${(j.done / Math.max(1, j.total)).toFixed(3)}"></i></div>
  </div>`;
}

export function emptyState(title, text, action) {
  return html`<div class="empty"><p class="empty-title">${title}</p>${text ? html`<p>${text}</p>` : ''}${action || ''}</div>`;
}
