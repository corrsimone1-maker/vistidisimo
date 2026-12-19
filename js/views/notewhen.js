// Post-it a condizione (18/12/2026, chiesto da Simo): un post-it con «Mostralo quando…» resta nascosto (niente
// (!) giallo) finché la condizione non si avvera; allora compare una finestra gialla, una volta sola, e poi
// resta il normale post-it. Si controlla a ogni cambiamento della libreria e all'arrivo dei dati TMDB.
// Una volta sola su tutti i dispositivi: chiudendo la finestra si segna `noteSeen` (operazione `nseen`).
import { html } from '../ui.js';
import { S, dispatch, metaOf, subscribe } from '../store.js';
import { noteDue } from '../derive.js';

let open = false;
let retry = null;
let tick = null;

export function dueNotes() {
  const out = [];
  for (const [key, it] of Object.entries(S.lib?.items || {})) {
    if (noteDue(it, metaOf(key))) out.push({ key, it, m: metaOf(key) || {} });
  }
  out.sort((a, b) => (b.it.last || '').localeCompare(a.it.last || ''));
  return out;
}

// quello che è successo, in due parole (dato, non spiegazione)
function what(it) {
  const w = it.noteWhen;
  if (w.k === 's') return `S${w.s} · E${w.e}`;
  if (w.k === 'new') return 'Nuova stagione';
  return 'Serie finita';
}

function card(x) {
  return html`<a class="nw-card" href="#/t/tv/${x.key.split(':')[1]}" data-nw-go>
    <span class="nw-w">${what(x.it)}</span>
    <b class="nw-t">${x.m.t || x.it.title}</b>
    <span class="nw-text">${x.it.note}</span>
  </a>`;
}

function show(list) {
  open = true;
  const many = list.length > 1;
  const root = document.getElementById('sheet-root');
  const wrap = document.createElement('div');
  wrap.className = 'ns-wrap nw-wrap';
  wrap.innerHTML = String(html`<div class="ns-bg"></div>
    <div class="ns nw${many ? ' many' : ''}" role="dialog" aria-modal="true" aria-labelledby="nw-k">
      <p class="ns-k" id="nw-k">Post-it</p>
      <div class="ns-list">${list.map(card)}</div>
      <div class="ns-actions">
        <button class="btn note-btn" data-nw-ok>Ok</button>
        ${many ? '' : html`<a class="btn note-btn solid" href="#/t/tv/${list[0].key.split(':')[1]}" data-nw-go>Apri</a>`}
      </div>
    </div>`);
  root.appendChild(wrap);
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    // `v` = la condizione mostrata: un avviso arrivato tardi non spegne una condizione cambiata nel frattempo
    dispatch(...list.map((x) => ({ op: 'nseen', key: x.key, v: { ...x.it.noteWhen }, msg: `${x.it.title}: post-it mostrato` })));
    wrap.classList.remove('in');
    setTimeout(() => { wrap.remove(); open = false; }, 240);
  };
  wrap.addEventListener('click', (e) => {
    if (e.target.closest('[data-nw-go]')) { close(); return; }
    if (e.target.closest('[data-nw-ok]') || e.target.classList.contains('ns-bg')) { e.preventDefault(); close(); }
  });
  requestAnimationFrame(() => requestAnimationFrame(() => wrap.classList.add('in')));
}

// Con un foglio o un'altra finestra aperta, o l'app in background, aspetta; durante la prima costruzione
// dei dati TMDB non fa niente.
export function checkNoteWhen() {
  clearTimeout(retry);
  if (open || !S.loaded || !S.lib || S.metaJob?.firstBuild) return;
  const list = dueNotes();
  if (!list.length) return;
  if (document.visibilityState === 'hidden' || document.querySelector('#sheet-root .sheet-wrap, #sheet-root .ns-wrap')) {
    retry = setTimeout(checkNoteWhen, 1500);
    return;
  }
  show(list);
}

// Ogni modifica alla libreria (un episodio segnato, lo stato che cambia, dati TMDB nuovi) può avverare una
// condizione: si ricontrolla poco dopo, senza saltare sopra al gesto appena fatto.
export function watchNoteWhen() {
  subscribe(() => {
    clearTimeout(tick);
    tick = setTimeout(checkNoteWhen, 900);
  });
}
