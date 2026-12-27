import { html, raw, icon, img, fmtRating, fmtDay, today, statusLabel, openSheet, confirmSheet, promptSheet, toast, kindBadge, tube, esc, fmtClock } from '../ui.js';
import { item, metaOf, lib, putMeta, scheduleMetaSave } from '../store.js';
import { fetchDetails, fetchImages, metaFromDetails, tmdbToken, movieDirectors, castOf, fetchTrailer, nonLatin, romajiFromTitles, italianDates } from '../tmdb.js';
import { isAnime, isAnimeResult, spanishBy, progress, isWatched, isAired, epRange, watchedCount, airedCount, rewatchOf, furthest, unwatchedAired, seasonTimes, seriesTimes, waitSeason, seasons, epAfter, noteHidden, fillerOf, airedOn, filmsAt } from '../derive.js';
import * as A from '../actions.js';
import { getSeason } from './upcoming.js';
import { titleOf, seenTitles } from './common.js';
import { watchedEpisodeSheet, openViewer } from './episode.js';
import { openPauseEditor, pauseText } from './menu.js';
import { collectionSection, collectionEditSheet } from './collezione.js';
import { doveSheet } from './dove.js';
import { fillerInfo } from '../filler.js';
import { romajiOf, ensureRomaji, rememberRomaji, norm } from '../mal.js';

let cur = { key: null, d: null, err: '', open: new Set() };
// dettagli già scaricati in questa sessione: tornando su un titolo la pagina è subito completa
// (e alla stessa altezza, così lo scroll si può ripristinare); intanto si riscaricano
const seenDetails = new Map(); // key -> { d, open }
let repaint = () => {};

const TV_STATUS = { 'Returning Series': 'In corso', Ended: 'Conclusa', Canceled: 'Cancellata', 'In Production': 'In produzione', Planned: 'Annunciata', Pilot: 'Pilot' };
const MOVIE_STATUS = { Released: 'Uscito', 'Post Production': 'In post-produzione', 'In Production': 'In produzione', Planned: 'Annunciato', Rumored: 'Voci di corridoio', Canceled: 'Cancellato' };

async function load(type, id) {
  const key = `${type}:${id}`;
  if (!tmdbToken()) return;
  try {
    const d = await fetchDetails(type, id, { overview: true, credits: true, titles: true });
    if (cur.key !== key) return;
    if (!d) { cur.err = 'TMDB non conosce questo titolo.'; repaint(); return; }
    cur.d = d;
    // titolo originale in una scrittura che Simo non legge: il romaji dai titoli alternativi di TMDB
    // (subito, senza aspettare MyAnimeList; se poi MyAnimeList ne ha uno, vale quello)
    if (nonLatin(d.original_title || d.original_name)) {
      const anime = isAnimeResult({ genre_ids: (d.genres || []).map((g) => g.id), original_language: d.original_language, origin_country: d.origin_country }) || isAnime(item(key) || {}, metaOf(key));
      rememberRomaji(key, romajiFromTitles(d, { loose: anime }));
    }
    seenDetails.set(key, { d, open: cur.open });
    seenTitles.set(key, { title: d.title || d.name || '', year: Number((d.release_date || d.first_air_date || '').slice(0, 4)) || null });
    if (item(key) || metaOf(key)) { putMeta(key, metaFromDetails(type, d)); scheduleMetaSave(); }
    repaint();
  } catch (e) {
    if (cur.key === key) { cur.err = e.message; repaint(); }
  }
}

const info = () => {
  const [type, id] = cur.key.split(':');
  const d = cur.d; const m = metaOf(cur.key); const it = item(cur.key);
  return { type, id: Number(id), title: d?.title || d?.name || m?.t || it?.title || '', year: Number((d?.release_date || d?.first_air_date || '').slice(0, 4)) || m?.y || it?.year || null };
};

// ---------- trailer ----------
// Un trailer per titolo, chiesto a TMDB una volta per sessione: { key, name } oppure null (nessuno).
const trailers = new Map(); // key -> trailer | null | 'loading'
function trailerOf(type, id) {
  const key = `${type}:${id}`;
  if (!trailers.has(key) && tmdbToken()) {
    trailers.set(key, 'loading');
    fetchTrailer(type, id)
      .then((t) => { trailers.set(key, t); if (t && cur.key === key) repaint(); })
      .catch(() => trailers.set(key, null));
  }
  const t = trailers.get(key);
  return t && t !== 'loading' ? t : null;
}

function trailerSheet(t) {
  const src = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(t.key)}?playsinline=1&rel=0&autoplay=1`;
  openSheet(String(html`
    <div class="tr-frame"><iframe src="${src}" title="${t.name || 'Trailer'}" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe></div>
    <div class="sheet-actions">
      <a class="btn ghost" href="https://www.youtube.com/watch?v=${encodeURIComponent(t.key)}" target="_blank" rel="noopener">Apri su YouTube</a>
      <button class="btn primary" data-close>Chiudi</button>
    </div>`), { className: 'tr-sheet' });
}

// ---------- immagini del film ----------
// Come nella scheda di un episodio: foto del film per riconoscerlo quando il titolo non dice niente. Sono i banner
// di TMDB, prima quelli senza scritte (scene vere), poi, se sono poche, gli altri. Una richiesta per film a
// sessione (condivisa col foglio «Cambia banner», `imagesCache`).
const FILM_SHOTS = 12;
const filmShots = new Map(); // key -> [percorsi] | 'loading' | null (nessuna o errore)

function pickShots(backdrops) {
  const clean = backdrops.filter((x) => x.l == null);
  const text = backdrops.filter((x) => x.l != null);
  const list = clean.length >= 6 ? clean : [...clean, ...text];
  return [...new Set(list.map((x) => x.p))].slice(0, FILM_SHOTS);
}

function filmShotsOf(key) {
  if (!key.startsWith('movie:') || !tmdbToken()) return null;
  if (!filmShots.has(key)) {
    filmShots.set(key, 'loading');
    const cached = imagesCache.get(key);
    (cached ? Promise.resolve(cached) : fetchImages('movie', Number(key.split(':')[1])).then((data) => { imagesCache.set(key, data); return data; }))
      .then((data) => { filmShots.set(key, pickShots(data.backdrops)); if (cur.key === key) repaint(); })
      .catch(() => filmShots.set(key, null));
  }
  return filmShots.get(key);
}

// Personaggi in fondo alla scheda: carta con la foto (dell'attore) e il nome del personaggio; l'attore non è
// scritto, si vede solo toccando: apre fuori dall'app la ricerca col suo nome.
function castSection(type, d) {
  const cast = castOf(type, d);
  if (!cast.length) return '';
  return html`<section class="row d-cast">
    <div class="row-head"><h2>Personaggi</h2></div>
    <div class="scroller cast" data-scroll="cast-${cur.key.replace(':', '-')}">${cast.map((c) => html`<a class="cast-card" href="https://www.google.com/search?q=${encodeURIComponent(c.name)}" target="_blank" rel="noopener noreferrer">
      <div class="cast-img">${c.photo ? html`<img loading="lazy" src="${img(c.photo, 'w185')}" alt="">` : html`<span>${[...c.role][0]}</span>`}</div>
      <span class="cast-name">${c.role}</span>
    </a>`)}</div>
  </section>`;
}

function shotsSection(key) {
  const v = filmShotsOf(key);
  if (v === 'loading') return html`<p class="muted pad epd-loading">Carico le immagini…</p>`;
  if (!v?.length) return '';
  return html`<section class="d-sec">
    <h2>Immagini <span class="count">${v.length}</span></h2>
    <div class="stills">${v.map((p, i) => html`<button class="still" data-act="mv-view" data-i="${i}" aria-label="Apri l’immagine ${i + 1}"><img loading="lazy" src="${img(p, 'w300')}" alt=""></button>`)}</div>
  </section>`;
}

// ---------- quanto manca ----------
// Episodi usciti e non visti di una serie, e il tempo per vederli (durata media degli episodi).
function leftText(it, m, d, anime) {
  const n = unwatchedAired(it, m).length;
  if (!n) return '';
  const rt = d?.episode_run_time?.[0] || m?.rt || (anime ? 24 : 42);
  let min = n * rt;
  if (min > 180) min = Math.round(min / 10) * 10;
  return `${n} ${n === 1 ? 'episodio' : 'episodi'} · ${runtimeText(min)}`;
}

function runtimeText(min) {
  if (!min) return '';
  const h = Math.floor(min / 60); const mm = min % 60;
  return h ? `${h} h${mm ? ` ${mm} min` : ''}` : `${mm} min`;
}

// ---------- stagioni ----------
function seasonList(m) {
  const d = cur.d;
  if (d?.seasons) return d.seasons.map((s) => ({ n: s.season_number, name: s.name, count: s.episode_count || 0, air: s.air_date }));
  return (m?.ss || []).map(([n, count, air]) => ({ n, name: n === 0 ? 'Speciali' : `Stagione ${n}`, count, air }));
}

function seasonEpisodes(id, s, count) {
  const data = getSeason(id, s.n, () => repaint());
  if (data?.eps?.length) return { eps: data.eps, loaded: true };
  const first = s.n > 0 ? epRange(metaOf(cur.key), s.n)[0] : 1;
  return { eps: Array.from({ length: count }, (_, i) => ({ n: first + i, name: '', air: null })), loaded: false };
}

// «Guarda il film» tra un episodio e l'altro (campo `films`); quando il film è visto si spegne.
function filmLine(f) {
  const seen = item(`movie:${f.id}`)?.status === 'completed';
  return html`<li class="ep-film ${seen ? 'seen' : ''}"><a href="#/t/movie/${f.id}">
    ${icon.film}<span><small>${seen ? 'Film visto' : 'Guarda il film'}</small>«${f.t}»</span>${seen ? icon.check : ''}
  </a></li>`;
}

function seasonBlock(key, it, m, s) {
  const id = Number(key.split(':')[1]);
  const watched = Object.keys(it?.eps?.[String(s.n)] || {}).length;
  const open = cur.open.has(s.n);
  const p = s.count ? Math.min(1, watched / s.count) : 0;
  const allDone = s.count > 0 && watched >= s.count;
  // stagione vista tutta più volte: «×N» al posto della spunta
  const times = allDone ? seasonTimes(it, s.n, s.count) : 0;
  let body = '';
  if (open) {
    const { eps, loaded } = seasonEpisodes(id, s, s.count);
    body = html`<ul class="eps">
      ${eps.map((e) => {
        const on = isWatched(it, s.n, e.n);
        const aired = loaded ? (e.air ? airedOn(e.air, it?.airTime) : false) : isAired(m, s.n, e.n);
        const when = e.air ? (e.air <= today() ? fmtDay(e.air) : `Esce il ${fmtDay(e.air, { year: false })}`) : '';
        const seenOn = on ? it.eps[String(s.n)][String(e.n)] : '';
        const rw = on ? rewatchOf(it, s.n, e.n) : 0;
        const paused = it?.pause && it.pause.s === s.n && it.pause.e === e.n;
        const fill = fillerOf(it, s.n, e.n);
        return html`<li class="ep ${on ? 'on' : ''} ${aired || on ? '' : 'future'} ${paused ? 'paused' : ''} ${fill ? `fill fill-${fill}` : ''}">
          <span class="ep-n">${e.n}</span>
          <a class="ep-t" href="#/ep/${id}/${s.n}/${e.n}">${e.name || `Episodio ${e.n}`}<small>${fill ? html`<b class="fill-tag">${fill === 'vedi' ? 'filler da vedere' : 'filler'}</b> ` : ''}${when}${seenOn ? html` <span class="seen">visto il ${fmtDay(seenOn)}</span>` : (on ? html` <span class="seen">visto</span>` : '')}${rw ? html` · <span class="rw-tag">${rw + 1} volte</span>` : ''}${paused ? html` · <span class="pz-tag">fermo a ${fmtClock(it.pause.t)}</span>` : ''}</small></a>
          <button class="check-btn small ${on ? 'on' : ''}" data-act="d-ep" data-s="${s.n}" data-e="${e.n}" ${aired || on ? '' : 'disabled'} aria-label="${on ? 'Rivisto o non visto' : 'Segna come visto'}">${icon.check}</button>
        </li>${filmsAt(it, s.n, e.n).map(filmLine)}`;
      })}
      ${!loaded && tmdbToken() ? html`<li class="ep muted">Carico gli episodi…</li>` : ''}
    </ul>
    ${watched ? html`<a class="btn ghost small season-rp" href="#/ripasso/${id}/${s.n}">${icon.list}Ripassa</a>` : ''}`;
  }
  return html`<div class="season ${open ? 'open' : ''} ${allDone ? 'done' : ''}">
    <div class="season-row">
      <button class="season-head" data-act="d-season" data-s="${s.n}" aria-expanded="${open}">
        <span class="s-name">${s.n === 0 ? 'Speciali' : (s.name || `Stagione ${s.n}`)}</span>
        <span class="s-count">${watched}/${s.count}</span>
        <span class="chev">${icon.chevron}</span>
      </button>
      <button class="check-btn small ${allDone ? 'on' : ''}" data-act="d-season-all" data-s="${s.n}" aria-label="${allDone ? `Vista ${times} ${times === 1 ? 'volta' : 'volte'}: rivista o non vista` : 'Segna tutta la stagione'}">${times > 1 ? html`<span class="x-n">×${times}</span>` : icon.check}</button>
    </div>
    ${it ? tube(it.status, p) : ''}
    ${body}
  </div>`;
}

// Pulsante per il ripasso degli episodi visti, dalla stagione dell'ultimo visto. (Il riquadro in evidenza
// «Dove eravamo rimasti» dopo una pausa lunga è stato tolto il 3/11/2026: portava allo stesso ripasso.)
function resumeHtml(key, it) {
  if (!it || it.type !== 'tv' || !watchedCount(it)) return '';
  const id = key.split(':')[1];
  const [fs] = furthest(it);
  return html`<a class="btn ghost wide d-rp" href="#/ripasso/${id}/${fs}">${icon.list}Ripassa gli episodi visti</a>`;
}

// Quante volte hai visto tutto il titolo: un piccolo bottone accanto allo stato, con «×N» come i cerchi
// delle stagioni. Per una serie c'è solo quando l'hai vista tutta, e il numero viene dalle stagioni (tutte
// «×3» → «×3»).
const canRewatch = (it) => !!it && (it.type === 'tv' ? seriesTimes(it, metaOf(`tv:${it.id}`)) > 0 : it.status === 'completed');
function rewatchChip(it) {
  if (!canRewatch(it)) return '';
  const times = A.titleRewatch(it) + 1;
  return html`<button class="rw-chip ${times > 1 ? 'has' : ''}" data-act="d-rw" aria-label="${it.type === 'tv' ? 'Vista' : 'Visto'} ${times} ${times === 1 ? 'volta' : 'volte'}">${icon.replay}${times > 1 ? html`<b>×${times}</b>` : ''}</button>`;
}

function rewatchSheet() {
  const key = cur.key; const it = item(key);
  if (!canRewatch(it)) return;
  const tv = it.type === 'tv';
  const paint = (el) => {
    const times = A.titleRewatch(item(key)) + 1;
    el.querySelector('.rw-step-n').textContent = times;
    el.querySelector('.rw-step-sub').textContent = times === 1 ? 'volta' : 'volte';
    el.querySelector('[data-rw="-1"]').disabled = times < 2;
  };
  openSheet(String(html`
    <h3 class="sheet-title">${tv ? 'Vista tutta' : 'Visto'}</h3>
    <div class="rw-step">
      <button class="icon-btn round" data-rw="-1" aria-label="Una volta in meno">${icon.minus}</button>
      <div><span class="rw-step-n">0</span><span class="rw-step-sub"></span></div>
      <button class="icon-btn round" data-rw="1" aria-label="Una volta in più">${icon.plus}</button>
    </div>
    <button class="btn primary wide" data-close>Fatto</button>`), {
    className: 'rw-sheet',
    onMount: (el) => {
      paint(el);
      el.querySelectorAll('[data-rw]').forEach((b) => { b.onclick = () => { A.setRewatch(key, A.titleRewatch(item(key)) + Number(b.dataset.rw)); paint(el); }; });
    },
  });
}

// Post-it (chiesto da Simo il 15/11/2026): la nota si scrive dal menu ⋯ del titolo; se c'è, accanto al ↻
// compare un cerchietto giallo con (!) che la apre. Niente riquadri nella pagina.
function noteChip(it) {
  // con una condizione ancora da raggiungere il (!) non c'è (js/views/notewhen.js lo fa comparire)
  if (!it?.note || noteHidden(it)) return '';
  return html`<button class="note-chip" data-act="d-note" aria-label="Post-it">!</button>`;
}

// «Aspetto che finisca» (chiesto da Simo il 18/12/2026): etichetta che si imposta dal menu ⋯ del titolo; se
// c'è, accanto al ↻ e al post-it compare una clessidra che apre il foglio per toglierla. Quando la stagione
// aspettata è completa compare una volta sola la finestra «Stagione completa» (js/views/newseason.js).
function waitChip(it) {
  if (!(it?.wait > 0)) return '';
  return html`<button class="wait-chip" data-act="d-wait" aria-label="Aspetto che finisca la stagione ${it.wait}">${icon.hourglass}</button>`;
}

function waitSheet() {
  const key = cur.key; const it = item(key);
  if (!(it?.wait > 0)) return;
  openSheet(String(html`
    <h3 class="sheet-title">Aspetto che finisca</h3>
    <p class="sheet-label">Stagione ${it.wait}</p>
    <div class="sheet-actions">
      <button class="btn danger-ghost" data-clear>Non aspetto più</button>
      <button class="btn primary" data-close>Fatto</button>
    </div>`), {
    className: 'wait-sheet',
    onMount: (el, close) => { el.querySelector('[data-clear]').onclick = () => { A.setWait(key, false); close(); }; },
  });
}

function noteViewSheet() {
  const key = cur.key; const it = item(key);
  if (!it?.note) return;
  openSheet(String(html`
    <div class="note-text">${it.note}</div>
    <div class="sheet-actions">
      <button class="btn note-btn" data-edit>Modifica</button>
      <button class="btn note-btn solid" data-close>Fatto</button>
    </div>`), {
    className: 'note-sheet',
    onMount: (el, close) => { el.querySelector('[data-edit]').onclick = () => { close(); setTimeout(() => noteEditSheet(), 230); }; },
  });
}

function noteEditSheet() {
  const key = cur.key; const it = item(key);
  if (!it) return;
  // «Mostralo quando…» (18/12/2026): solo per le serie. Subito = il (!) c'è da subito, come sempre.
  const tv = it.type === 'tv';
  const m = tv ? metaOf(key) : null;
  const saved = it.noteWhen || null;
  // primo episodio non ancora raggiunto (il successivo al prossimo da guardare): da lì si può puntare
  const minEp = epAfter(m, ...epAfter(m, ...furthest(it)));
  const known = seasons(m).map((x) => x[0]);
  const maxS = Math.max(known.length ? Math.max(...known) : 99, minEp[0], saved?.s || 0);
  const lo = (s) => (s === minEp[0] ? minEp[1] : epRange(m, s)[0]);
  const hi = (s) => Math.max(lo(s), known.includes(s) ? epRange(m, s)[1] : 99);
  const canNew = !!(m?.le && m.le[0] > 0);
  const canEnd = it.status !== 'completed';
  openSheet(String(html`
    <h3 class="sheet-title">Post-it</h3>
    <textarea class="note-field" rows="6" maxlength="${A.NOTE_MAX}" placeholder="Scrivi una nota" autocomplete="off" autocorrect="on"></textarea>
    ${tv ? html`<p class="sheet-label">Mostralo quando…</p>
    <div class="seg small nw-seg">
      <button data-w="">Subito</button>
      <button data-w="s">Arrivo a…</button>
      <button data-w="new" ${canNew ? '' : 'disabled'}>Nuova stagione</button>
      <button data-w="end" ${canEnd ? '' : 'disabled'}>Fine serie</button>
    </div>
    <div class="nw-pick" hidden>
      <div class="nw-st"><button class="icon-btn round" data-st="s" data-d="-1" aria-label="Stagione precedente">${icon.minus}</button><span><small>Stagione</small><b data-v="s"></b></span><button class="icon-btn round" data-st="s" data-d="1" aria-label="Stagione successiva">${icon.plus}</button></div>
      <div class="nw-st"><button class="icon-btn round" data-st="e" data-d="-1" aria-label="Episodio precedente">${icon.minus}</button><span><small>Episodio</small><b data-v="e"></b></span><button class="icon-btn round" data-st="e" data-d="1" aria-label="Episodio successivo">${icon.plus}</button></div>
    </div>` : ''}
    <div class="sheet-actions">
      ${it.note ? html`<button class="btn danger-ghost" data-clear>Togli</button>` : html`<button class="btn ghost" data-close>Annulla</button>`}
      <button class="btn primary" data-ok>Salva</button>
    </div>`), {
    className: 'note-edit-sheet',
    onMount: (el, close) => {
      const ta = el.querySelector('textarea');
      ta.value = it.note || '';
      let kind = saved?.k || '';
      let ps = saved?.k === 's' ? saved.s : minEp[0];
      let pe = saved?.k === 's' ? saved.e : minEp[1];
      const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
      const paint = () => {
        el.querySelectorAll('[data-w]').forEach((b) => b.classList.toggle('on', b.dataset.w === kind));
        const pick = el.querySelector('.nw-pick');
        if (!pick) return;
        pick.hidden = kind !== 's';
        el.querySelector('[data-v=s]').textContent = ps;
        el.querySelector('[data-v=e]').textContent = pe;
        const off = { 's-1': ps <= minEp[0], 's1': ps >= maxS, 'e-1': pe <= lo(ps), 'e1': pe >= hi(ps) };
        el.querySelectorAll('[data-st]').forEach((b) => { b.disabled = off[b.dataset.st + b.dataset.d]; });
      };
      el.querySelectorAll('[data-w]').forEach((b) => { b.onclick = () => { if (b.disabled) return; kind = b.dataset.w; paint(); }; });
      el.querySelectorAll('[data-st]').forEach((b) => {
        b.onclick = () => {
          const d = Number(b.dataset.d);
          if (b.dataset.st === 's') { ps = clamp(ps + d, minEp[0], maxS); pe = lo(ps); } else pe = clamp(pe + d, lo(ps), hi(ps));
          paint();
        };
      });
      paint();
      el.querySelector('[data-ok]').onclick = () => {
        let when; // undefined = non toccare (film)
        if (tv) {
          if (!kind) when = null;
          else if (saved?.k === kind && (kind !== 's' || (saved.s === ps && saved.e === pe))) when = saved; // com'era: non si riarma
          else when = kind === 's' ? { k: 's', s: ps, e: pe } : kind === 'new' ? { k: 'new', n: m.le[0] } : { k: 'end' };
        }
        A.setNote(key, ta.value, when);
        close();
      };
      el.querySelector('[data-clear]')?.addEventListener('click', () => { A.setNote(key, ''); close(); });
      setTimeout(() => ta.focus(), 250);
    },
  });
}

// Episodio (o film) lasciato a metà: nella tabella dei dati, toccandolo si cambia o si toglie.
function pauseFact(it) {
  return html`<button class="pz-fact" data-act="d-pause"><i></i>${pauseText(it)}</button>`;
}

// ---------- pagina ----------
export function renderDetail(type, id, rerender) {
  repaint = rerender;
  const key = `${type}:${id}`;
  if (cur.key !== key) {
    const was = seenDetails.get(key);
    cur = { key, d: was?.d || null, err: '', open: was?.open || new Set() };
    load(type, id);
  }
  const it = item(key); const m = metaOf(key); const d = cur.d;
  const title = d?.title || d?.name || titleOf(key, it, m);
  const poster = it?.poster || d?.poster_path || m?.p;
  const backdrop = it?.backdrop || d?.backdrop_path || m?.b;
  const yr = (d?.release_date || d?.first_air_date || '').slice(0, 4) || m?.y || it?.year || '';
  const anime = it ? isAnime(it, m) : (d ? isAnimeResult({ genre_ids: (d.genres || []).map((g) => g.id), original_language: d.original_language, origin_country: d.origin_country }) : isAnime({}, m));
  // titolo originale: per gli anime in giapponese il romaji di MyAnimeList (es. «Shingeki no Kyojin»);
  // mai in una scrittura che Simo non legge (giapponese, coreano…)
  let orig = d?.original_title || d?.original_name || m?.ot || '';
  if (orig && nonLatin(orig)) {
    const ro = romajiOf(key);
    if (!ro && anime) ensureRomaji(key, { ot: orig, t: title, y: yr }, rerender);
    orig = ro;
  }
  if (nonLatin(orig)) orig = '';
  const genres = (d?.genres || []).slice(0, 3).map((g) => g.name);
  const L = lib();
  const inLists = (L?.lists || []).filter((l) => l.items.some((e) => e.key === key));
  const p = it ? progress(it, m) : 0;
  const trailer = trailerOf(type, id);
  const countries = countryCodes(type, d, m);

  const chips = [
    html`<span class="chip-s">${kindBadge({ type, anime, es: spanishBy(countries, d?.original_language || m?.l) })}${anime ? 'Anime' : ''}${anime ? ' ' : ''}${type === 'tv' ? (anime ? 'serie' : 'Serie') : (anime ? 'film' : 'Film')}</span>`,
    yr ? html`<span class="chip-s">${yr}</span>` : '',
    ...genres.map((g) => html`<span class="chip-s">${g}</span>`),
  ];

  let statusArea;
  if (it) {
    statusArea = html`<button class="status-pill st-${it.status}" data-act="d-status"><i></i>${statusLabel(type, it.status)}${icon.chevron}</button>`;
  } else if (type === 'movie') {
    statusArea = html`<div class="add-row"><button class="btn primary" data-act="d-add" data-st="completed">${icon.check}Visto</button><button class="btn ghost" data-act="d-add" data-st="planned">Da guardare</button></div>`;
  } else {
    statusArea = html`<div class="add-row"><button class="btn primary" data-act="d-add" data-st="planned">${icon.plus}Da guardare</button></div>`;
  }

  // info
  const facts = [];
  if (type === 'movie') {
    // regia: ogni nome porta a tutti i suoi film
    const dirs = movieDirectors(d).slice(0, 3);
    if (dirs.length) facts.push(['Regia', dirs.map((x, i) => html`${i ? ', ' : ''}<a class="person" href="#/persona/${x.id}">${x.name}</a>`)]);
    const out = d ? (italianDates(d).date || d.release_date) : (m?.ri || m?.rd); // italiana, se c'è
    if (out) facts.push(['Uscita', fmtDay(out)]);
    if (d?.runtime || m?.rt) facts.push(['Durata', runtimeText(d?.runtime || m.rt)]);
    if (it?.pause) facts.push(['Fermo a', pauseFact(it)]);
    if (it?.status === 'completed' && it.seen) facts.push(['Visto il', fmtDay(it.seen)]);
    if (d?.status && d.status !== 'Released') facts.push(['Stato', MOVIE_STATUS[d.status] || d.status]);
  } else {
    const st = d?.status || m?.st;
    if (st) facts.push(['Serie', TV_STATUS[st] || st]);
    const ne = d?.next_episode_to_air ? [d.next_episode_to_air.season_number, d.next_episode_to_air.episode_number, d.next_episode_to_air.air_date] : m?.ne;
    if (ne && ne[2]) facts.push(['Prossimo episodio', `S${ne[0]} · E${ne[1]}, ${fmtDay(ne[2])}`]);
    if (it) {
      const a = airedCount(m); const w = watchedCount(it);
      facts.push(['Visti', a ? `${w} di ${a} usciti` : `${w}`]);
      if (it.status === 'watching' || it.status === 'planned') { const lt = leftText(it, m, d, anime); if (lt) facts.push(['Mancano', lt]); }
      if (it.pause) facts.push(['Fermo a', pauseFact(it)]);
    }
    if (d?.episode_run_time?.length || m?.rt) facts.push(['Durata episodi', runtimeText(d?.episode_run_time?.[0] || m.rt)]);
    // filler: solo se ce ne sono (secondo MyAnimeList); quali sono, li guarda Simo dal link
    const fl = anime ? fillerInfo(key) : null;
    if (fl?.f) facts.push(['Filler', html`<a class="person" href="${fl.u}" target="_blank" rel="noopener">Sì</a>`]);
  }
  // saga (collezione TMDB) del film, per la Collezione: [id, nome], 0 = nessuna, undefined = non si sa ancora
  const co = type === 'movie' ? (d ? (d.belongs_to_collection ? [d.belongs_to_collection.id, d.belongs_to_collection.name] : 0) : m?.co) : 0;
  const colX = (d || m || it) ? { t: title, ot: d?.original_title || d?.original_name || m?.ot || '', l: d?.original_language || m?.l, y: Number(yr) || null, d: d?.release_date || d?.first_air_date || '', co, anime } : null;

  const seasonsHtml = type === 'tv' ? (() => {
    const list = seasonList(m);
    if (!list.length) return cur.d || !tmdbToken() ? '' : html`<p class="muted pad">Carico le stagioni…</p>`;
    const regular = list.filter((s) => s.n > 0).sort((a, b) => a.n - b.n);
    const specials = list.filter((s) => s.n === 0 && s.count > 0);
    return html`<section class="d-sec"><h2>Stagioni</h2>${regular.map((s) => seasonBlock(key, it, m, s))}${specials.map((s) => seasonBlock(key, it, m, s))}</section>`;
  })() : '';

  return html`
  <div class="detail">
    <div class="hero">${backdrop ? html`<img src="${img(backdrop, 'w780')}" alt="">` : ''}</div>
    <div class="hero-bar">
      <button class="icon-btn glass" data-act="back" aria-label="Indietro">${icon.back}</button>
      <span></span>
      <button class="icon-btn glass heart ${it?.fav ? 'on' : ''}" data-act="d-fav" aria-label="${it?.fav ? 'Togli dai preferiti' : 'Aggiungi ai preferiti'}">${icon.heart}</button>
      <button class="icon-btn glass" data-act="d-more" aria-label="Altre opzioni">${icon.more}</button>
    </div>
    <div class="d-head">
      <div class="d-poster">${poster ? html`<img src="${img(poster)}" alt="">` : html`<div class="pc-ph"><span>${title}</span></div>`}</div>
      <div class="d-titles">
        <h1>${title}</h1>
        ${orig && norm(orig) !== norm(title) ? html`<p class="d-orig">${orig}</p>` : ''}
        <div class="d-chips">${chips}</div>
        ${countries.length || trailer ? html`<div class="d-line">${countryChip(countries)}${trailer ? html`<button class="trailer-btn" data-act="d-trailer">${icon.play}Trailer</button>` : ''}</div>` : ''}
      </div>
    </div>
    <div class="d-status"><div class="d-status-row">${statusArea}${rewatchChip(it)}${noteChip(it)}${waitChip(it)}${tmdbToken() ? html`<button class="dove-chip" data-act="d-dove">Dove</button>` : ''}</div>${it ? tube(it.status, p) : ''}</div>
    ${it ? html`<button class="rating-box ${it.rating != null ? 'has' : ''}" data-act="d-rate">
        ${it.rating != null ? html`<span class="rate-num">${fmtRating(it.rating)}</span><span class="rate-l">Il tuo voto<small>tocca per cambiarlo</small></span>` : html`<span class="rate-l">Dai un voto<small>da 0.1 a 10.0</small></span>`}
      </button>` : ''}
    ${d?.overview ? html`<p class="overview">${d.overview}</p>` : (cur.err ? html`<p class="muted pad">${cur.err}</p>` : '')}
    ${facts.length ? html`<dl class="facts">${facts.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>` : ''}
    ${resumeHtml(key, it)}
    ${seasonsHtml}
    ${type === 'movie' ? shotsSection(key) : ''}
    ${colX ? collectionSection(key, colX, rerender) : ''}
    <section class="d-sec">
      <h2>Liste</h2>
      ${inLists.length ? html`<div class="d-lists">${inLists.map((l) => html`<a class="chip-s link" href="#/lista/${encodeURIComponent(l.id)}">${l.title}</a>`)}</div>` : html`<p class="muted">Non è in nessuna lista.</p>`}
      <button class="btn ghost wide" data-act="d-lists">${icon.list}Gestisci liste</button>
    </section>
    ${castSection(type, d)}
  </div>`;
}

// ---------- fogli ----------
function statusSheet() {
  const key = cur.key; const it = item(key);
  const opts = it.type === 'movie' ? ['completed', 'planned'] : ['watching', 'planned', 'uptodate', 'completed', 'dropped'];
  openSheet(String(html`
    <h3 class="sheet-title">Stato</h3>
    <div class="opt-list">
      ${opts.map((o) => html`<button class="opt st-${o} ${it.status === o ? 'on' : ''}" data-v="${o}"><i></i>${statusLabel(it.type, o)}${it.status === o ? icon.check : ''}</button>`)}
    </div>
    <button class="btn danger-ghost wide" data-remove>Rimuovi dalla libreria</button>`), {
    onMount: (el, close) => {
      el.querySelectorAll('.opt').forEach((b) => { b.onclick = () => { close(); if (b.dataset.v !== it.status) A.setStatus(key, b.dataset.v); }; });
      el.querySelector('[data-remove]').onclick = async () => { close(); await askRemove(key); };
    },
  });
}

async function askRemove(key) {
  const it = item(key);
  if (!it) return;
  const n = it.type === 'tv' ? watchedCount(it, { specials: true }) : 0;
  const ok = await confirmSheet(`Rimuovere ${it.title}?`, n ? `Perdi anche i ${n} episodi segnati come visti. La versione precedente resta comunque nella storia della repo su GitHub.` : 'Lo togli dalla libreria; le liste lo mantengono.', 'Rimuovi', { danger: true });
  if (ok) { A.removeItem(key); toast('Rimosso dalla libreria'); }
}

function ratingSheet() {
  const key = cur.key; const it = item(key);
  let v = it.rating != null ? Math.round(it.rating * 10) : 70;
  openSheet(String(html`
    <h3 class="sheet-title">Il tuo voto</h3>
    <div class="rate-big" aria-live="polite">${(v / 10).toFixed(1)}</div>
    <div class="rate-ctl">
      <button class="icon-btn round" data-d="-1" aria-label="Meno 0.1">−</button>
      <input type="range" min="1" max="100" step="1" value="${v}" aria-label="Voto">
      <button class="icon-btn round" data-d="1" aria-label="Più 0.1">+</button>
    </div>
    <div class="sheet-actions">
      ${it.rating != null ? html`<button class="btn ghost" data-clear>Togli voto</button>` : html`<button class="btn ghost" data-close>Annulla</button>`}
      <button class="btn primary" data-ok>Salva ${raw('<span data-ok-v>' + esc((v / 10).toFixed(1)) + '</span>')}</button>
    </div>`), {
    className: 'rate-sheet',
    onMount: (el, close) => {
      const big = el.querySelector('.rate-big'); const range = el.querySelector('input'); const okv = el.querySelector('[data-ok-v]');
      const set = (nv) => { v = Math.max(1, Math.min(100, nv)); range.value = v; big.textContent = (v / 10).toFixed(1); okv.textContent = (v / 10).toFixed(1); big.style.setProperty('--glow', (v / 100).toFixed(2)); };
      set(v);
      range.addEventListener('input', () => set(Number(range.value)));
      el.querySelectorAll('[data-d]').forEach((b) => { b.onclick = () => set(v + Number(b.dataset.d)); });
      el.querySelector('[data-ok]').onclick = () => { A.setRating(key, v / 10); close(); };
      el.querySelector('[data-clear]')?.addEventListener('click', () => { A.setRating(key, null); close(); });
    },
  });
}

function moreSheet() {
  const key = cur.key; const it = item(key); const m = metaOf(key);
  const [type, id] = key.split(':');
  const auto = isAnime({}, m);
  const mode = typeof it?.anime === 'boolean' ? (it.anime ? 'yes' : 'no') : 'auto';
  openSheet(String(html`
    <h3 class="sheet-title">${it?.title || info().title}</h3>
    ${it ? html`<p class="sheet-label">Categoria</p>
    <div class="seg small">
      <button class="${mode === 'auto' ? 'on' : ''}" data-anime="auto">Automatica (${auto ? 'anime' : 'non anime'})</button>
      <button class="${mode === 'yes' ? 'on' : ''}" data-anime="yes">Anime</button>
      <button class="${mode === 'no' ? 'on' : ''}" data-anime="no">Non anime</button>
    </div>` : ''}
    ${it ? html`<div class="art-btns">
      <button class="btn ghost" data-art="poster">${icon.image}Cambia copertina</button>
      <button class="btn ghost" data-art="backdrop">${icon.image}Cambia banner</button>
    </div>
    <button class="btn ghost wide" data-pause>${icon.bookmark}${it.pause ? 'Cambia dove mi sono fermato' : 'Segna dove mi sono fermato'}</button>
    ${it.type === 'tv' && (it.wait > 0 || waitSeason(m)) ? html`<button class="btn ghost wide" data-wait>${icon.hourglass}${it.wait > 0 ? 'Non aspetto più che finisca' : 'Aspetto che finisca'}</button>` : ''}
    <button class="btn ghost wide" data-note>${icon.note}${it.note ? 'Modifica il post-it' : 'Lascia un post-it'}</button>
    <button class="btn ghost wide" data-col>${icon.saga}Modifica la collezione</button>` : ''}
    <a class="btn ghost wide" href="https://www.themoviedb.org/${type}/${id}" target="_blank" rel="noopener">Apri su TMDB</a>
    ${it ? html`<button class="btn danger-ghost wide" data-remove>Rimuovi dalla libreria</button>` : ''}`), {
    onMount: (el, close) => {
      el.querySelectorAll('[data-art]').forEach((b) => { b.onclick = () => { close(); setTimeout(() => artworkSheet(key, b.dataset.art), 230); }; });
      el.querySelector('[data-pause]')?.addEventListener('click', () => { close(); setTimeout(() => openPauseEditor(key), 230); });
      el.querySelector('[data-note]')?.addEventListener('click', () => { close(); setTimeout(() => noteEditSheet(), 230); });
      el.querySelector('[data-wait]')?.addEventListener('click', () => { A.setWait(key, !(item(key)?.wait > 0)); close(); });
      el.querySelector('[data-col]')?.addEventListener('click', () => { close(); setTimeout(() => collectionEditSheet(key), 230); });
      el.querySelectorAll('[data-anime]').forEach((b) => {
        b.onclick = () => { const v = b.dataset.anime; A.setAnime(key, v === 'auto' ? undefined : v === 'yes'); close(); };
      });
      el.querySelector('[data-remove]')?.addEventListener('click', async () => { close(); await askRemove(key); });
    },
  });
}

// ---------- copertina e banner ----------
// ---------- paese ----------
// Paese di produzione dai dati di TMDB (chiesto da Simo il 15/11/2026): un film in spagnolo ma argentino
// dice «Argentina», non «Spagna». Si usa il paese d'origine di TMDB, o in mancanza quelli di produzione, o
// quello già salvato in meta.json; più di due si accorciano in «+N».
function countryCodes(type, d, m) {
  const fromD = d?.origin_country?.length ? d.origin_country : (d?.production_countries || []).map((c) => c.iso_3166_1);
  return [...new Set((fromD.length ? fromD : (m?.c || [])).filter((c) => /^[A-Z]{2}$/.test(c || '')).map((c) => LEGACY[c] || c))];
}
// TMDB usa ancora i codici di paesi che non esistono più (Stalker è «SU»: l'emoji 🇸🇺 non è una bandiera e
// non si vedeva niente): si usa lo stato che è venuto dopo, bandiera e nome compresi (Simo, 16/11/2026: «la Russia»).
const LEGACY = { SU: 'RU', DD: 'DE', YU: 'RS', CS: 'RS', XC: 'CZ' };
// Nomi corti (chiesto da Simo: «più riassuntivo possibile», USA e non Stati Uniti, Cina e non Cina continentale):
// una tabella nostra, perché i nomi di `Intl.DisplayNames` cambiano da un telefono all'altro. Per i paesi che
// non ci sono si usa il nome del sistema, tolto «continentale».
const SHORT = {
  US: 'USA', GB: 'UK', CN: 'Cina', HK: 'Hong Kong', TW: 'Taiwan', JP: 'Giappone', KR: 'Corea', KP: 'Corea del Nord',
  ES: 'Spagna', FR: 'Francia', DE: 'Germania', IT: 'Italia', CA: 'Canada', AU: 'Australia', NZ: 'Nuova Zelanda',
  IE: 'Irlanda', AT: 'Austria', CH: 'Svizzera', BE: 'Belgio', NL: 'Olanda', SE: 'Svezia', NO: 'Norvegia', DK: 'Danimarca',
  FI: 'Finlandia', IS: 'Islanda', PL: 'Polonia', CZ: 'Cechia', SK: 'Slovacchia', HU: 'Ungheria', RO: 'Romania',
  BG: 'Bulgaria', GR: 'Grecia', PT: 'Portogallo', RU: 'Russia', UA: 'Ucraina', TR: 'Turchia', IL: 'Israele',
  IN: 'India', TH: 'Thailandia', ID: 'Indonesia', PH: 'Filippine', VN: 'Vietnam', MY: 'Malesia', SG: 'Singapore',
  MX: 'Messico', AR: 'Argentina', BR: 'Brasile', CL: 'Cile', CO: 'Colombia', PE: 'Perù', VE: 'Venezuela', UY: 'Uruguay',
  CU: 'Cuba', ZA: 'Sudafrica', EG: 'Egitto', MA: 'Marocco', NG: 'Nigeria', AE: 'Emirati', SA: 'Arabia Saudita',
  IR: 'Iran', LU: 'Lussemburgo', MT: 'Malta', HR: 'Croazia', RS: 'Serbia', SI: 'Slovenia', BA: 'Bosnia', MK: 'Macedonia',
  EE: 'Estonia', LV: 'Lettonia', LT: 'Lituania', BY: 'Bielorussia', GE: 'Georgia', AM: 'Armenia', QA: 'Qatar', LB: 'Libano',
};
function countryName(code) {
  if (SHORT[code]) return SHORT[code];
  try { const n = new Intl.DisplayNames(['it'], { type: 'region' }).of(code); if (n && n !== code) return (n[0].toUpperCase() + n.slice(1)).replace(/\s+continentale$/i, ''); } catch { /* si usa il codice */ }
  return code;
}
const flagOf = (code) => String.fromCodePoint(...[...code].map((ch) => 0x1f1e6 + ch.charCodeAt(0) - 65));
// Sul rettangolino c'è solo il primo paese, con «+N» se ce ne sono altri (chiesto da Simo: senza, non si capisce
// che si può tenere premuto); gli altri (dal secondo in poi) escono tenendo premuto (`data-more`).
function countryChip(codes) {
  if (!codes.length) return '';
  const more = codes.slice(1).map(countryName).join(' · ');
  return html`<span class="country-chip" ${more ? raw(`data-more="${esc(more)}"`) : ''}><span class="flags" aria-hidden="true">${flagOf(codes[0])}</span>${countryName(codes[0])}${codes.length > 1 ? html`<b class="more">+${codes.length - 1}</b>` : ''}</span>`;
}
// Pressione lunga sul rettangolino: un fumetto sotto con gli altri paesi finché tieni premuto (e un attimo dopo).
let peek = null; let peekTimer = null; let peekHide = null;
function hidePeek() { clearTimeout(peekTimer); clearTimeout(peekHide); peek?.remove(); peek = null; }
document.addEventListener('pointerdown', (ev) => {
  const chip = ev.target.closest?.('.country-chip[data-more]');
  if (!chip) { if (peek) hidePeek(); return; }
  hidePeek();
  const x0 = ev.clientX; const y0 = ev.clientY;
  const end = (e) => {
    document.removeEventListener('pointerup', end); document.removeEventListener('pointercancel', end); document.removeEventListener('pointermove', move);
    clearTimeout(peekTimer);
    if (peek && e.type === 'pointerup') peekHide = setTimeout(hidePeek, 1800); else hidePeek();
  };
  const move = (e) => { if (Math.hypot(e.clientX - x0, e.clientY - y0) > 12) end(e); };
  document.addEventListener('pointerup', end); document.addEventListener('pointercancel', end); document.addEventListener('pointermove', move);
  peekTimer = setTimeout(() => {
    const r = chip.getBoundingClientRect();
    peek = document.createElement('div');
    peek.className = 'country-peek';
    peek.textContent = chip.dataset.more;
    document.body.appendChild(peek);
    peek.style.left = `${Math.max(12, Math.min(r.left, innerWidth - peek.offsetWidth - 12))}px`;
    peek.style.top = `${r.bottom + 8}px`;
    requestAnimationFrame(() => peek?.classList.add('in'));
  }, 350);
});
document.addEventListener('contextmenu', (ev) => { if (ev.target.closest?.('.country-chip')) ev.preventDefault(); });
window.addEventListener('scroll', () => { if (peek) hidePeek(); }, { passive: true });

const imagesCache = new Map(); // key -> { posters, backdrops }
const LANG_ORDER = ['it', 'en', null, 'ja'];
function langName(l) {
  if (l == null) return 'Senza testo';
  const fixed = { it: 'Italiano', en: 'Inglese', ja: 'Giapponese', es: 'Spagnolo', fr: 'Francese', de: 'Tedesco', pt: 'Portoghese', ko: 'Coreano', zh: 'Cinese', ru: 'Russo' };
  if (fixed[l]) return fixed[l];
  try { const n = new Intl.DisplayNames(['it'], { type: 'language' }).of(l); return n ? n[0].toUpperCase() + n.slice(1) : l; } catch { return l; }
}

function artworkSheet(key, kind) {
  const it = item(key);
  if (!it) return;
  const [type, id] = key.split(':');
  const m = metaOf(key);
  const isPoster = kind === 'poster';
  const field = isPoster ? 'poster' : 'backdrop';
  const custom = it[field];
  const defPath = isPoster ? (cur.d?.poster_path || m?.p) : (cur.d?.backdrop_path || m?.b);
  // Il foglio resta aperto (scelta di Simo, 2/11/2026): toccando un'immagine si salva subito e la spunta
  // si sposta lì, così se ne può provare un'altra; si chiude con «Fatto».
  let current = custom || defPath;
  let lang; // lingua selezionata
  openSheet(String(html`
    <h3 class="sheet-title">${isPoster ? 'Copertina' : 'Banner'}</h3>
    <div class="art-body"><p class="muted">Carico le immagini da TMDB…</p></div>
    <button class="btn ghost wide" data-reset ${custom ? '' : 'hidden'}>Torna a quella predefinita</button>
    <button class="btn primary wide" data-close>Fatto</button>`), {
    className: 'art-sheet',
    onMount: async (el) => {
      const body = el.querySelector('.art-body');
      const resetBtn = el.querySelector('[data-reset]');
      // sposta la spunta sull'immagine scelta, senza ridisegnare (la griglia resta dov'era)
      const mark = () => {
        body.querySelectorAll('.art-cell').forEach((c) => {
          const on = c.dataset.path === current;
          c.classList.toggle('on', on);
          const chk = c.querySelector('.art-check');
          if (on && !chk) c.insertAdjacentHTML('beforeend', String(html`<span class="art-check pop">${icon.check}</span>`));
          if (!on && chk) chk.remove();
        });
        resetBtn.hidden = !item(key)?.[field];
      };
      resetBtn.addEventListener('click', () => { A.setArtwork(key, kind, null); current = defPath; mark(); });
      let data = imagesCache.get(key);
      if (!data) {
        try { data = await fetchImages(type, Number(id)); imagesCache.set(key, data); } catch (e) { body.innerHTML = String(html`<p class="muted">Non riesco a caricare le immagini (${e.message}).</p>`); return; }
      }
      const list = isPoster ? data.posters : data.backdrops;
      if (!list.length) { body.innerHTML = String(html`<p class="muted">TMDB non ha altre immagini per questo titolo.</p>`); return; }
      const groups = new Map();
      for (const x of list) { if (!groups.has(x.l)) groups.set(x.l, []); groups.get(x.l).push(x); }
      const langs = [...groups.keys()].sort((a, b) => {
        const ia = LANG_ORDER.indexOf(a); const ib = LANG_ORDER.indexOf(b);
        if (ia !== -1 || ib !== -1) return (ia === -1 ? 99 : ia) - (ib === -1 ? 99 : ib);
        return groups.get(b).length - groups.get(a).length;
      });
      lang = list.find((x) => x.p === current)?.l;
      if (lang === undefined || !groups.has(lang)) lang = langs[0];
      const paint = () => {
        body.innerHTML = String(html`
          <div class="chips scroll-x art-langs">
            ${langs.map((l) => html`<button class="chip ${l === lang ? 'on' : ''}" data-lang="${l ?? ''}">${langName(l)} <span>${groups.get(l).length}</span></button>`)}
          </div>
          <div class="art-grid ${isPoster ? 'posters' : 'backdrops'}">
            ${groups.get(lang).map((x) => html`<button class="art-cell ${x.p === current ? 'on' : ''}" data-path="${x.p}" aria-label="Scegli questa immagine">
              <img loading="lazy" src="${img(x.p, isPoster ? 'w185' : 'w300')}" alt="">
              ${x.p === current ? html`<span class="art-check">${icon.check}</span>` : ''}
            </button>`)}
          </div>`);
        body.querySelectorAll('[data-lang]').forEach((b) => { b.onclick = () => { lang = b.dataset.lang || null; paint(); }; });
        body.querySelectorAll('[data-path]').forEach((b) => {
          b.onclick = () => {
            if (b.dataset.path === current && item(key)?.[field]) return;
            A.setArtwork(key, kind, b.dataset.path);
            current = b.dataset.path;
            mark();
          };
        });
      };
      paint();
    },
  });
}

export function listsSheet(key, entryInfo) {
  const L = lib();
  const render = () => String(html`
    <h3 class="sheet-title">Liste</h3>
    <div class="opt-list">
      ${(L.lists || []).map((l) => {
        const on = l.items.some((e) => e.key === key);
        return html`<button class="opt list-opt ${on ? 'on' : ''}" data-id="${l.id}"><span class="box">${on ? icon.check : ''}</span>${l.title}<small>${l.items.length}</small></button>`;
      })}
    </div>
    <button class="btn ghost wide" data-new>${icon.plus}Nuova lista</button>
    <button class="btn primary wide" data-close>Fatto</button>`);
  openSheet(render(), {
    onMount: (el, close) => {
      const bind = () => {
        el.querySelectorAll('.list-opt').forEach((b) => {
          b.onclick = () => {
            const l = lib().lists.find((x) => x.id === b.dataset.id);
            if (l.items.some((e) => e.key === key)) A.removeFromList(l.id, key); else A.addToList(l.id, { key, title: entryInfo.title, year: entryInfo.year });
            b.classList.toggle('on');
            b.querySelector('.box').innerHTML = b.classList.contains('on') ? String(icon.check) : '';
          };
        });
        el.querySelector('[data-new]').onclick = async () => {
          close();
          const name = await promptSheet('Nuova lista', '', 'Crea');
          if (!name) return;
          const id = A.createList(name);
          A.addToList(id, { key, title: entryInfo.title, year: entryInfo.year });
          toast(`Aggiunto a ${name}`);
        };
      };
      bind();
    },
  });
}

// ---------- azioni ----------
function toggleEpisode(s, e) {
  const key = cur.key; const it = item(key);
  if (isWatched(it, s, e)) watchedEpisodeSheet(key, s, e);
  else A.markEpisodes(key, [[s, e]], info(), { offerPrevious: true });
}

// Cerchio di spunta su una stagione già vista tutta: rivista, togli una rivisione, oppure togli.
function watchedSeasonSheet(s) {
  const key = cur.key; const it = item(key);
  const eps = Object.keys(it?.eps?.[String(s)] || {}).map(Number);
  if (!eps.length) return;
  const name = s === 0 ? 'Speciali' : `Stagione ${s}`;
  const rws = eps.map((e) => rewatchOf(it, s, e));
  const min = Math.min(...rws); const max = Math.max(...rws);
  const times = min === max ? (min ? ` · vista ${min + 1} volte` : '') : ` · episodi visti da ${min + 1} a ${max + 1} volte`;
  openSheet(String(html`
    <h3 class="sheet-title">${name}</h3>
    <p class="sheet-text">${eps.length} episodi visti${times}</p>
    <div class="opt-list">
      <button class="opt act-opt" data-o="rw">${icon.replay}L’ho rivista</button>
      ${max ? html`<button class="opt act-opt" data-o="rw-1">${icon.minus}Togli una rivisione</button>` : ''}
      <button class="opt act-opt bad" data-o="off">${icon.x}${s === 0 ? 'Togli gli speciali' : 'Togli la stagione'}</button>
    </div>`), {
    onMount: (el, close) => {
      el.querySelectorAll('[data-o]').forEach((b) => {
        b.onclick = () => {
          close();
          const o = b.dataset.o;
          if (o === 'rw') A.rewatchSeason(key, s, 1);
          if (o === 'rw-1') A.rewatchSeason(key, s, -1);
          if (o === 'off') A.unmarkEpisodes(key, eps.map((e) => [s, e]));
        };
      });
    },
  });
}

function toggleSeason(s) {
  const key = cur.key; const it = item(key); const m = metaOf(key);
  const id = Number(key.split(':')[1]);
  const sl = seasonList(m).find((x) => x.n === s);
  if (!sl) return;
  const watched = Object.keys(it?.eps?.[String(s)] || {}).length;
  if (sl.count > 0 && watched >= sl.count) { watchedSeasonSheet(s); return; }
  const data = getSeason(id, s);
  const first = s > 0 ? epRange(m, s)[0] : 1;
  const eps = data?.eps?.length ? data.eps : Array.from({ length: sl.count }, (_, i) => ({ n: first + i, air: null }));
  const todo = eps.filter((e) => !isWatched(it, s, e.n) && (data?.eps?.length ? (e.air && airedOn(e.air, it?.airTime)) : isAired(m, s, e.n))).map((e) => [s, e.n]);
  if (!todo.length) { toast('Nessun episodio uscito da segnare'); return; }
  A.markEpisodes(key, todo, info());
}

export const detailActions = {
  'd-trailer': () => { const t = trailers.get(cur.key); if (t && t !== 'loading') trailerSheet(t); },
  'mv-view': (el) => {
    const paths = filmShots.get(cur.key);
    if (Array.isArray(paths) && paths.length) openViewer(paths, Math.min(paths.length - 1, Number(el.dataset.i) || 0));
  },
  'd-ep': (el) => toggleEpisode(Number(el.dataset.s), Number(el.dataset.e)),
  // una stagione aperta per volta; quella toccata resta dov'era sullo schermo anche se se ne chiude una sopra
  'd-season': (el, { rerender }) => {
    const s = Number(el.dataset.s);
    const top = el.getBoundingClientRect().top;
    const opening = !cur.open.has(s);
    cur.open.clear();
    if (opening) cur.open.add(s);
    rerender();
    const head = document.querySelector(`[data-act="d-season"][data-s="${s}"]`);
    if (head) window.scrollBy(0, head.getBoundingClientRect().top - top);
  },
  'd-season-all': (el) => toggleSeason(Number(el.dataset.s)),
  'd-status': () => statusSheet(),
  'd-rate': () => ratingSheet(),
  'd-more': () => moreSheet(),
  'd-fav': () => { A.toggleFav(cur.key, info()); },
  'd-add': (el) => { A.setStatus(cur.key, el.dataset.st, info()); toast(el.dataset.st === 'completed' ? 'Segnato come visto' : 'Aggiunto a da guardare'); },
  'd-rw': () => rewatchSheet(),
  'd-note': () => noteViewSheet(),
  'd-wait': () => waitSheet(),
  'd-dove': () => doveSheet(cur.key),
  'd-pause': () => openPauseEditor(cur.key),
  'd-lists': () => listsSheet(cur.key, info()),
};
