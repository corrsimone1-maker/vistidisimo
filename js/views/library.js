import { html, raw, icon } from '../ui.js';
import { lib, metaOf, LS } from '../store.js';
import { category, byLast, watchDate } from '../derive.js';
import { cardFor, titleOf, emptyState } from './common.js';
import { openLibraryMenu, hasPaused } from './menu.js';
import { doveFilters, doveFilterChip, availabilityLine, checkAvailability } from './dove.js';
import { availableNow, seenAtCinema } from '../providers.js';

// Tipo e stato: gli stessi filtri valgono anche nelle liste (menu ⋯ di una lista, lists.js)
export const KINDS = [['serie', 'Serie'], ['film', 'Film'], ['anime', 'Anime']];
export const STATI = [['all', 'Tutti'], ['watching', 'In corso'], ['planned', 'Da guardare'], ['uptodate', 'In pari'], ['completed', 'Completati'], ['dropped', 'Abbandonati']];
export const ALL_KINDS = ['serie', 'film', 'anime'];

// Tocco su un tipo: «Tutto» li riaccende tutti; da «tutti accesi» il tipo toccato resta da solo; poi si
// aggiungono e tolgono, e senza nessuno acceso tornano tutti.
export function toggleKinds(kinds, v) {
  if (v === 'all') return [...ALL_KINDS];
  if (kinds.length === ALL_KINDS.length) return [v];
  const next = kinds.includes(v) ? kinds.filter((x) => x !== v) : [...kinds, v];
  return next.length ? next : [...ALL_KINDS];
}
// Ordini (stessi nomi nelle liste, dove c'è in più «Ordine della lista»): sempre dal più recente / più alto
// (chiesto da Simo il 18/11/2026). «Ultimo visto» = data dell'ultimo episodio o del film visto; «Ultima attività»
// conta anche aggiunte, voti e cambi di stato.
export const SORTS = [['watched', 'Ultimo visto'], ['rating', 'Voto più alto'], ['last', 'Ultima attività'], ['added', 'Aggiunti di recente'], ['year', 'Anno di uscita'], ['title', 'Titolo A–Z']];

const F = Object.assign({ kinds: ['serie', 'film', 'anime'], status: 'all', sort: 'last', q: '' }, LS.get('vds.libf', {}), { q: '' });
const save = () => LS.set('vds.libf', { kinds: F.kinds, status: F.status, sort: F.sort, cinema: !!F.cinema, avail: !!F.avail });

const norm = (s) => (s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function filtered() {
  const L = lib();
  const q = norm(F.q.trim());
  let list = Object.entries(L?.items || {}).map(([k, it]) => ({ k, it, m: metaOf(k) }));
  list = list.filter((x) => F.kinds.includes(category(x.it, x.m)));
  if (F.status !== 'all') list = list.filter((x) => x.it.status === F.status);
  const d = doveFilters(F, F.status);
  if (d.cinema) list = list.filter((x) => seenAtCinema(x.it));
  if (d.avail) list = list.filter((x) => availableNow(x.k));
  if (q) list = list.filter((x) => norm(titleOf(x.k, x.it, x.m)).includes(q) || norm(x.it.title).includes(q) || norm(x.m?.ot).includes(q));
  const t = (x) => titleOf(x.k, x.it, x.m);
  const wd = new Map(list.map((x) => [x.k, watchDate(x.it)]));
  const sorters = {
    watched: (a, b) => (wd.get(b.k) || '').localeCompare(wd.get(a.k) || '') || byLast(a, b),
    last: byLast,
    added: (a, b) => (b.it.added || '').localeCompare(a.it.added || ''),
    title: (a, b) => t(a).localeCompare(t(b), 'it', { sensitivity: 'base' }),
    rating: (a, b) => (b.it.rating ?? -1) - (a.it.rating ?? -1) || byLast(a, b),
    year: (a, b) => ((b.m?.y || b.it.year || 0) - (a.m?.y || a.it.year || 0)) || byLast(a, b),
  };
  return list.sort(sorters[F.sort] || byLast);
}

function gridHtml() {
  let line = '';
  if (doveFilters(F, F.status).avail) {
    const planned = Object.entries(lib()?.items || {}).filter(([, it]) => it.status === 'planned').map(([k]) => k);
    checkAvailability('lib', planned, () => { const g = document.getElementById('lib-grid'); if (g) g.innerHTML = String(gridHtml()); });
    line = availabilityLine(planned);
  }
  const list = filtered();
  if (!list.length) return line || emptyState('Niente qui', F.q ? 'Nessun titolo corrisponde alla ricerca.' : 'Prova a cambiare i filtri.');
  const showRating = F.sort === 'rating'; // ordinati per voto, il voto si legge sulla locandina
  return html`${line}<div class="grid">${list.map((x) => cardFor(x.k, { withTitle: true, showRating }))}</div>`;
}

export function renderLibrary() {
  const L = lib();
  const all = Object.entries(L?.items || {});
  const counts = { serie: 0, film: 0, anime: 0 };
  for (const [k, it] of all) counts[category(it, metaOf(k))] += 1;
  const allOn = F.kinds.length === 3;
  return html`
  <header class="page-top"><h1>Libreria</h1><span class="count">${all.length}</span>
    <button class="icon-btn menu-btn push-right" data-act="lib-menu" aria-label="Menu">${icon.menu}${hasPaused() ? html`<span class="menu-dot"></span>` : ''}</button>
  </header>
  <div class="lib-tools">
    <label class="search-box">${icon.search}<input type="search" data-input="lib-q" placeholder="Filtra per titolo" value="${F.q}" autocomplete="off" enterkeyhint="search"></label>
    <div class="chips" role="group" aria-label="Tipo">
      <button class="chip ${allOn ? 'on' : ''}" data-act="lib-kind" data-v="all">Tutto</button>
      ${KINDS.map(([v, label]) => html`<button class="chip ${!allOn && F.kinds.includes(v) ? 'on' : ''}" data-act="lib-kind" data-v="${v}">${label} <span>${counts[v]}</span></button>`)}
    </div>
    <div class="chips scroll-x" role="group" aria-label="Stato">
      ${STATI.map(([v, label]) => html`<button class="chip st ${v !== 'all' ? 'st-' + v : ''} ${F.status === v ? 'on' : ''}" data-act="lib-status" data-v="${v}">${v !== 'all' ? html`<i></i>` : ''}${label}</button>`)}
    </div>
    <div class="sort-row">
      <label class="sort">Ordina per
        <select data-input="lib-sort">${SORTS.map(([v, label]) => html`<option value="${v}" ${F.sort === v ? 'selected' : ''}>${label}</option>`)}</select>
      </label>
      ${doveFilterChip(F, F.status, all.some(([, it]) => seenAtCinema(it)), { cinema: raw('data-act="lib-cinema"'), avail: raw('data-act="lib-avail"') })}
    </div>
  </div>
  <div id="lib-grid">${gridHtml()}</div>`;
}

export const libraryActions = {
  'lib-kind': (el, { rerender }) => { F.kinds = toggleKinds(F.kinds, el.dataset.v); save(); rerender(); },
  'lib-status': (el, { rerender }) => { F.status = el.dataset.v; save(); rerender(); },
  'lib-cinema': (el, { rerender }) => { F.cinema = !F.cinema; save(); rerender(); },
  'lib-avail': (el, { rerender }) => { F.avail = !F.avail; save(); rerender(); },
  'lib-menu': () => openLibraryMenu(),
};

export const libraryInputs = {
  'lib-q': (el) => { F.q = el.value; const g = document.getElementById('lib-grid'); if (g) g.innerHTML = String(gridHtml()); },
  'lib-sort': (el, { rerender }) => { F.sort = el.value; save(); rerender(); },
};
