// «Dove»: il foglio di un titolo (dove vederlo e dove l'ho visto, in una schermata), «Le mie piattaforme» in Impostazioni e i
// filtri «Visti al cinema» e «Disponibili ora» di Libreria e liste.
import { html, icon, img, openSheet } from '../ui.js';
import { item } from '../store.js';
import { tmdbToken } from '../tmdb.js';
import * as A from '../actions.js';
import * as P from '../providers.js';

const SYMBOL = { pirates: icon.skull, cinema: icon.film, dvd: icon.disc };

function logo(p) {
  if (SYMBOL[p.id]) return html`<span class="dv-logo sym ${p.id === P.PIRATES.id ? 'pirate' : ''}">${SYMBOL[p.id]}</span>`;
  return html`<span class="dv-logo">${p.l ? html`<img loading="lazy" decoding="async" src="${img(p.l, 'w92')}" alt="">` : html`<b>${p.n.slice(0, 1)}</b>`}</span>`;
}

// solo quello che serve salvare in library.json
const entry = (p) => ({ id: p.id, n: p.n, ...(p.l ? { l: p.l } : {}) });

// ---------- foglio di un titolo ----------
// Una schermata sola: in alto dove vederlo; se il titolo è in libreria, toccando una voce segni che l'hai visto
// lì. Sotto la riga: Cinema, DVD/Blu-ray e, dietro «Altre», le mie piattaforme che il titolo non ce l'hanno.
export function doveSheet(key) {
  let more = false;
  let error = '';
  const below = new Set(); // le voci già mostrate sotto la riga non spariscono mentre il foglio è aperto
  openSheet(String(html`
    <h3 class="sheet-title">Dove vederlo</h3>
    <div class="dv-body"></div>
    <button class="btn primary wide" data-close>Fatto</button>`), {
    className: 'dv-sheet',
    onMount: (el) => {
      const paint = () => {
        const c = P.cachedProviders(key);
        const msg = c ? (c.list.length ? '' : 'Su nessuna piattaforma in Italia') : (error || 'Carico…');
        const it = item(key);
        const on = new Set((it?.seenOn || []).map((x) => x.id));
        const top = P.watchList(c?.list || []);
        const tile = (p) => {
          const inner = html`${logo(p)}<span class="dv-name">${p.n}</span>${on.has(p.id) ? html`<i class="dv-check">${icon.check}</i>` : ''}`;
          const cls = `dv ${p.mine ? 'mine' : ''} ${on.has(p.id) ? 'on' : ''}`;
          return it
            ? html`<button class="${cls}" data-id="${p.id}" data-seen="${p.id}" aria-pressed="${on.has(p.id) ? 'true' : 'false'}">${inner}</button>`
            : html`<div class="${cls}" data-id="${p.id}">${inner}</div>`;
        };
        const rest = it ? P.seenChoices(it, c?.list || []).filter((p) => !top.some((x) => x.id === p.id)) : [];
        const shown = rest.filter((p) => more || p.id === P.CINEMA.id || p.id === P.DISC.id || on.has(p.id) || below.has(p.id));
        shown.forEach((p) => below.add(p.id));
        el.querySelector('.dv-body').innerHTML = String(html`${msg ? html`<p class="muted dv-msg">${msg}</p>` : ''}
          <div class="dv-grid">${top.map(tile)}</div>
          ${it ? html`<div class="dv-grid dv-other">${shown.map(tile)}${rest.length > shown.length ? html`<button class="dv" data-more><span class="dv-logo sym">${icon.plus}</span><span class="dv-name">Altre</span></button>` : ''}</div>` : ''}`);
      };
      paint();
      const c = P.cachedProviders(key);
      if (tmdbToken() && (!c || Date.now() - c.at > P.DAY)) P.fetchProviders(key).then(paint, () => { error = 'TMDB non raggiungibile'; paint(); });
      el.addEventListener('click', (ev) => {
        if (ev.target.closest('[data-more]')) { more = true; paint(); return; }
        const s = ev.target.closest('[data-seen]');
        if (!s || !item(key)) return;
        const p = P.seenChoices(item(key), P.cachedProviders(key)?.list || []).find((x) => String(x.id) === s.dataset.seen);
        if (p) { A.toggleSeenOn(key, entry(p)); paint(); }
      });
    },
  });
}

// ---------- Impostazioni → Le mie piattaforme ----------
export function platformsSection() {
  const mine = P.myPlatforms();
  return html`<section class="set-sec plat-sec">
    <h2>Le mie piattaforme</h2>
    ${mine.length ? html`<ul class="reorder" data-kind="plat">${mine.map((p) => html`<li class="ro-row" data-id="${p.id}">
      ${logo(p)}<span class="ro-name">${p.n}</span>
      <span class="ro-handle" role="button" aria-label="Trascina per spostare ${p.n}">${icon.grip}</span>
    </li>`)}</ul>` : ''}
    <button class="btn ghost wide" data-act="plat-edit" ${tmdbToken() ? '' : 'disabled'}>Scegli le piattaforme</button>
  </section>`;
}

const norm = (s) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

function platformsSheet() {
  let all = null;
  let error = '';
  let q = '';
  openSheet(String(html`
    <h3 class="sheet-title">Piattaforme</h3>
    <input type="search" class="field pl-q" placeholder="Cerca" autocomplete="off" enterkeyhint="search">
    <div class="opt-list pl-list"></div>
    <button class="btn primary wide" data-close>Fatto</button>`), {
    className: 'pl-sheet',
    onMount: (el) => {
      const list = el.querySelector('.pl-list');
      const rows = () => {
        const out = [P.PIRATES, ...(all || [])];
        for (const p of P.myPlatforms()) if (!out.some((x) => x.id === p.id)) out.push(p);
        return out;
      };
      const paint = () => {
        const mine = new Set(P.myPlatforms().map((p) => p.id));
        const shown = rows().filter((p) => norm(p.n).includes(norm(q.trim())));
        list.innerHTML = String(html`${shown.map((p) => html`<button class="opt list-opt ${mine.has(p.id) ? 'on' : ''}" data-p="${p.id}" aria-pressed="${mine.has(p.id) ? 'true' : 'false'}">${logo(p)}<span class="dv-name">${p.n}</span><span class="box">${mine.has(p.id) ? icon.check : ''}</span></button>`)}
          ${!all ? html`<p class="muted dv-msg">${error || 'Carico…'}</p>` : ''}`);
      };
      paint();
      P.providerCatalog().then((c) => { all = c; paint(); }, () => { error = 'TMDB non raggiungibile'; paint(); });
      el.querySelector('.pl-q').addEventListener('input', (ev) => { q = ev.target.value; paint(); });
      list.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-p]');
        if (!b) return;
        const p = rows().find((x) => String(x.id) === b.dataset.p);
        if (!p) return;
        const cur = P.myPlatforms();
        const on = !cur.some((x) => x.id === p.id);
        A.setPlatforms(on ? [...cur, entry(p)] : cur.filter((x) => x.id !== p.id));
        // si aggiorna solo la riga toccata: le altre (e i loro loghi) restano ferme
        b.classList.toggle('on', on);
        b.setAttribute('aria-pressed', on ? 'true' : 'false');
        b.querySelector('.box').innerHTML = on ? String(icon.check) : '';
      });
    },
  });
}

export const doveActions = { 'plat-edit': () => platformsSheet() };

// ---------- filtri di Libreria e liste ----------
// «Visti al cinema» vale fuori dai «Da guardare», «Disponibili ora» solo lì (e solo con una piattaforma scelta).
export function doveFilters(f, status) {
  return {
    cinema: !!f.cinema && status !== 'planned',
    avail: !!f.avail && status === 'planned' && P.hasRealPlatforms(),
  };
}

// Il tasto del filtro che vale adesso, o niente: «Visti al cinema» compare quando almeno un titolo ce l'ha.
export function doveFilterChip(f, status, anyCinema, attrs) {
  const on = doveFilters(f, status);
  if (status === 'planned') {
    if (!P.hasRealPlatforms()) return '';
    return html`<button class="chip dv-filter ${on.avail ? 'on' : ''}" ${attrs.avail} aria-pressed="${on.avail ? 'true' : 'false'}">Disponibili ora</button>`;
  }
  if (!anyCinema && !on.cinema) return '';
  return html`<button class="chip dv-filter ${on.cinema ? 'on' : ''}" ${attrs.cinema} aria-pressed="${on.cinema ? 'true' : 'false'}">Visti al cinema</button>`;
}

const progressText = (j) => `Controllo ${j.done} di ${j.total}`;
export function availabilityLine(keys) {
  const j = P.providersJob();
  if (j) return html`<p class="muted dv-msg dv-progress">${progressText(j)}</p>`;
  return P.failedAmong(keys) ? html`<p class="muted dv-msg">TMDB non raggiungibile</p>` : '';
}

// Con «Disponibili ora» acceso: controlla i titoli che mancano e ridisegna (una volta sola, per `who`) quando ha finito.
const waiting = new Map(); // who -> ridisegno
export function checkAvailability(who, keys, done) {
  const p = P.ensureProviders(keys, (j) => {
    document.querySelectorAll('.dv-progress').forEach((el) => { el.textContent = progressText(j); });
  });
  if (!p) return;
  waiting.set(who, done);
  p.then(() => { const f = waiting.get(who); waiting.delete(who); f?.(); });
}
