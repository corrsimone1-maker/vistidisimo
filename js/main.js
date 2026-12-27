import { closeAllSheets } from './ui.js';
import { S, subscribe, loadCache, pull, flush, refreshMeta, hasGhToken, saveMeta, tickClock } from './store.js';
import { renderHome, renderCollection } from './views/home.js';
import { renderLibrary, libraryActions, libraryInputs } from './views/library.js';
import { renderSearch, searchInputs, searchActions } from './views/search.js';
import { renderUpcoming, upcomingActions, resetUpcomingOrder } from './views/upcoming.js';
import { renderDetail, detailActions } from './views/detail.js';
import { renderEpisode, renderRipasso, episodeActions } from './views/episode.js';
import { renderPerson } from './views/person.js';
import { renderLists, renderList, listActions, listInputs, initReorder } from './views/lists.js';
import { renderSettings, settingsActions } from './views/settings.js';
import { checkNewSeasons } from './views/newseason.js';
import { checkNoteWhen, watchNoteWhen } from './views/notewhen.js';
import { renderSaga, renderSagas } from './views/saga.js';
import { renderCollezione, collezioneActions } from './views/collezione.js';
import { renderNews, newsActions, scanNews, scanProviders } from './novita.js';
import { initPosterZoom } from './views/zoom.js';
import { doveActions } from './views/dove.js';

const view = document.getElementById('view');
const scrollMem = new Map();
const TAB_OF = { home: 'home', novita: 'home', raccolta: 'home', liste: 'home', lista: 'home', impostazioni: 'home', libreria: 'libreria', saghe: 'libreria', cerca: 'cerca', prossimi: 'prossimi' };
// schede di dettaglio: restano sulla scheda della barra da cui le hai aperte
const DETAIL = new Set(['t', 'ep', 'ripasso', 'persona', 'saga', 'extra', 'collezione']);
const KEEP_SCROLL = new Set(['home', 'novita', 'raccolta', 'liste', 'lista', 'libreria', 'saghe', 'cerca', 'prossimi']);
let lastTab = 'home';
let currentHash = location.hash;

function parse(hash) {
  const h = (hash || '').replace(/^#\/?/, '') || 'home';
  const [path] = h.split('?');
  const parts = path.split('/').filter(Boolean);
  return { parts, name: parts[0] || 'home' };
}

function renderRoute() {
  const r = parse(location.hash);
  if (!hasGhToken() && r.name !== 'impostazioni') {
    try { history.replaceState(history.state, '', '#/impostazioni'); } catch { /* niente */ }
    currentHash = location.hash;
    renderRoute();
    return;
  }
  let out;
  switch (r.name) {
    case 'raccolta': out = renderCollection(r.parts[1]); break;
    case 'novita': out = renderNews(); break;
    case 'libreria': out = renderLibrary(); break;
    case 'cerca': out = renderSearch(); break;
    case 'prossimi': out = renderUpcoming(rerender); break;
    case 't': out = renderDetail(r.parts[1] === 'movie' ? 'movie' : 'tv', Number(r.parts[2]), rerender); break;
    case 'ep': out = renderEpisode(Number(r.parts[1]), Number(r.parts[2]), Number(r.parts[3]), rerender); break;
    case 'persona': out = renderPerson(Number(r.parts[1]), rerender); break;
    case 'saga': out = renderSaga(Number(r.parts[1]), rerender); break;
    case 'saghe': out = renderSagas(rerender); break;
    case 'collezione': out = renderCollezione(r.parts[1] === 'movie' ? 'movie' : 'tv', Number(r.parts[2]), rerender); break;
    // vecchio indirizzo di «Film e OVA» degli anime
    case 'extra': out = renderCollezione('tv', Number(r.parts[1]), rerender); break;
    case 'ripasso': out = renderRipasso(Number(r.parts[1]), r.parts[2] == null ? null : Number(r.parts[2]), rerender); break;
    case 'liste': out = renderLists(); break;
    case 'lista': out = renderList(decodeURIComponent(r.parts[1] || '')); break;
    case 'impostazioni': out = renderSettings(); break;
    default: out = renderHome();
  }
  view.innerHTML = String(out);
  view.dataset.route = r.name;
  const tab = DETAIL.has(r.name) ? lastTab : (TAB_OF[r.name] || 'home');
  lastTab = tab;
  document.querySelectorAll('#tabs a').forEach((a) => {
    const on = a.dataset.tab === tab;
    a.classList.toggle('on', on);
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  document.body.classList.toggle('no-tabs', !hasGhToken());
}

// Ridisegna la schermata corrente senza perdere scroll e campo attivo.
function rerender() {
  const y = window.scrollY;
  const hs = {};
  view.querySelectorAll('[data-scroll]').forEach((el) => { hs[el.dataset.scroll] = el.scrollLeft; });
  const active = document.activeElement;
  const activeInput = active && view.contains(active) ? active.dataset?.input : null;
  const sel = activeInput && active.selectionStart != null ? [active.selectionStart, active.selectionEnd] : null;
  renderRoute();
  view.querySelectorAll('[data-scroll]').forEach((el) => { if (hs[el.dataset.scroll] != null) el.scrollLeft = hs[el.dataset.scroll]; });
  window.scrollTo(0, y);
  if (activeInput) {
    const el = view.querySelector(`[data-input="${activeInput}"]`);
    if (el) { el.focus({ preventScroll: true }); if (sel) { try { el.setSelectionRange(sel[0], sel[1]); } catch { /* niente */ } } }
  }
}

let rerenderTimer = null;
let lastRerender = 0;
function scheduleRerender() {
  if (document.body.classList.contains('hold-render')) { clearTimeout(rerenderTimer); rerenderTimer = setTimeout(scheduleRerender, 300); return; }
  const gap = S.metaJob ? 900 : 0;
  const wait = Math.max(0, lastRerender + gap - Date.now());
  clearTimeout(rerenderTimer);
  rerenderTimer = setTimeout(() => { lastRerender = Date.now(); rerender(); }, wait);
}

// Navigazione (27/12/2026): «indietro» (tasto e scorrimento da sinistra, che segue la cronologia del browser)
// porta alla schermata di un livello sopra, non all'ultima guardata. Per questo:
// - gli spostamenti di lato (episodio prima e dopo, stagioni del Ripasso, scheda della barra) **sostituiscono**
//   la voce della cronologia (`swap`) invece di aggiungerne una;
// - toccare un'altra scheda della barra torna prima alla radice (`toTab`);
// - un link verso una schermata che è già sopra di te (`data-up`) ci torna, invece di aprirne una copia.
// Ogni voce ha in history.state: `vds` (numero proprio), `d` (profondità), `trail` (gli indirizzi sopra).
//
// Le schede (titolo, episodio, ripasso, regista) ritrovano lo scroll solo quando ci torni con «indietro» (o
// «avanti»), non quando le riapri da un link: se arrivando la voce ha già il suo numero, è un ritorno.
// Lo scroll lo gestisce l'app: se lo ripristinasse anche il browser, quando arriva «hashchange»
// la pagina che si lascia risulterebbe già spostata
try { history.scrollRestoration = 'manual'; } catch { /* niente */ }
let navCount = Date.now();
let pos = { vds: 0, d: 0, trail: [] }; // la voce in cui siamo
function mark(d, trail, hash) {
  pos = { vds: ++navCount, d, trail };
  try { history.replaceState(pos, '', hash); } catch { /* niente */ }
}
// dopo un ricaricamento la voce tiene la sua profondità
if (history.state?.d != null) pos = history.state; else mark(0, []);

// tornando su Prossimi da un'altra scheda della barra l'ordine si rifà da capo
const OTHER_TABS = new Set(['home', 'novita', 'raccolta', 'liste', 'lista', 'impostazioni', 'libreria', 'saghe', 'cerca']);

// Passa alla schermata di location.hash; `returning` = ci si sta tornando, quindi si ritrova lo scroll.
function show(returning) {
  if (OTHER_TABS.has(parse(location.hash).name)) resetUpcomingOrder();
  scrollMem.set(currentHash, window.scrollY);
  const hs = {};
  view.querySelectorAll('[data-scroll]').forEach((el) => { hs[el.dataset.scroll] = el.scrollLeft; });
  scrollMem.set(currentHash + '|h', hs);
  currentHash = location.hash;
  closeAllSheets();
  renderRoute();
  const r = parse(location.hash);
  const keep = KEEP_SCROLL.has(r.name) || returning;
  const y = keep ? scrollMem.get(currentHash) || 0 : 0;
  const savedH = scrollMem.get(currentHash + '|h') || {};
  view.querySelectorAll('[data-scroll]').forEach((el) => { if (savedH[el.dataset.scroll] != null) el.scrollLeft = savedH[el.dataset.scroll]; });
  window.scrollTo(0, y);
}

function onHash() {
  const st = history.state;
  if (st?.vds != null) {
    if (st.vds === pos.vds && location.hash === currentHash) return; // già mostrata (da swap)
    pos = st;
    show(true);
  } else { // voce nuova: un livello più giù
    mark(pos.d + 1, [...pos.trail, currentHash]);
    show(false);
  }
}

// Spostamento di lato: stessa profondità, nessuna voce in più.
function swap(hash) {
  mark(pos.d, pos.trail, hash);
  show(false);
}

// Un'altra scheda della barra: si risale fino alla radice e la si sostituisce.
let pendingTab = null;
function landTab() {
  if (pendingTab == null) return;
  const hash = pendingTab;
  pendingTab = null;
  if (history.state?.vds != null) pos = history.state;
  swap(hash);
}
function toTab(hash) {
  const going = pendingTab != null;
  if (!going && pos.d <= 0) { swap(hash); return; }
  pendingTab = hash;
  if (going) return;
  history.go(-pos.d);
  setTimeout(landTab, 500); // se il browser non risale, si cambia scheda lo stesso
}
window.addEventListener('popstate', landTab);

const go = (hash) => { location.hash = hash; };
const back = () => { if (pos.d > 0) history.back(); else swap('#/home'); };

const ACTIONS = {
  ...libraryActions, ...searchActions, ...upcomingActions, ...detailActions, ...episodeActions, ...listActions, ...settingsActions, ...collezioneActions, ...newsActions, ...doveActions,
  back: () => back(),
};
const INPUTS = { ...libraryInputs, ...searchInputs, ...listInputs };

function ctx(ev) { return { rerender, go, back, ev }; }

document.addEventListener('click', (ev) => {
  const side = ev.target.closest('a[data-swap]'); // di lato: non allunga la cronologia
  if (side) { ev.preventDefault(); swap(side.getAttribute('href')); return; }
  const up = ev.target.closest('a[data-up]'); // verso una schermata già sopra: ci si torna
  if (up) {
    const i = pos.trail.lastIndexOf(up.getAttribute('href'));
    if (i >= 0) { ev.preventDefault(); history.go(i - pos.d); }
    return;
  }
  const el = ev.target.closest('[data-act]');
  if (!el || el.disabled) return;
  const fn = ACTIONS[el.dataset.act];
  if (!fn) return;
  ev.preventDefault();
  fn(el, ctx(ev));
});
// Tasto della barra toccato di nuovo quando sei già nella sua schermata (scelta di Simo, 3/11/2026): si torna
// in cima; su Cerca in più la casella si svuota (se c'era scritto qualcosa) e si apre la tastiera. Il focus
// va dato subito, dentro il tocco, se no Safari su iPhone non apre la tastiera.
document.getElementById('tabs')?.addEventListener('click', (ev) => {
  const a = ev.target.closest('a[data-tab]');
  if (!a) return;
  ev.preventDefault();
  if (pendingTab != null || parse(location.hash).name !== a.dataset.tab) { toTab(a.getAttribute('href')); return; }
  const smooth = !matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (a.dataset.tab === 'cerca') {
    const box = view.querySelector('[data-input=search-q]');
    window.scrollTo(0, 0);
    if (box) {
      if (box.value) { box.value = ''; box.dispatchEvent(new Event('input', { bubbles: true })); }
      box.focus();
    }
    return;
  }
  window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'auto' });
});
document.addEventListener('input', (ev) => {
  const el = ev.target.closest('[data-input]');
  if (!el || el.tagName === 'SELECT') return;
  INPUTS[el.dataset.input]?.(el, ctx(ev));
});
document.addEventListener('change', (ev) => {
  const el = ev.target.closest('select[data-input]');
  if (el) INPUTS[el.dataset.input]?.(el, ctx(ev));
});
// I moduli (per ora quello dei token) non ricaricano mai la pagina: l'invio fa l'azione di data-submit.
document.addEventListener('submit', (ev) => {
  ev.preventDefault();
  const f = ev.target.closest('form[data-submit]');
  if (f) ACTIONS[f.dataset.submit]?.(f, ctx(ev));
});
// Immagini con un ripiego (data-fallback, per esempio i fotogrammi in w780 → original): se la prima non
// carica si prova l'altra, una volta sola. Così niente codice scritto dentro l'HTML con indirizzi da TMDB.
document.addEventListener('error', (ev) => {
  const t = ev.target;
  if (!(t instanceof HTMLImageElement)) return;
  if (t.dataset.fallback) {
    const f = t.dataset.fallback;
    delete t.dataset.fallback;
    t.src = f;
    return;
  }
  // immagine non arrivata (rete assente o lenta): niente icona rotta di Safari, resta lo sfondo; si riprova
  // quando la rete torna (retryImages)
  t.classList.add('img-off');
}, true);

// Le immagini non arrivate si richiedono di nuovo.
function retryImages() {
  for (const img of document.querySelectorAll('img.img-off')) {
    const s = img.getAttribute('src');
    img.classList.remove('img-off');
    img.removeAttribute('src');
    if (s) img.setAttribute('src', s);
  }
}

// Niente zoom: iOS ignora in parte user-scalable=no, quindi si bloccano anche i gesti di pizzico.
['gesturestart', 'gesturechange', 'gestureend'].forEach((t) => document.addEventListener(t, (e) => e.preventDefault(), { passive: false }));
document.addEventListener('touchmove', (e) => { if (e.touches.length > 1) e.preventDefault(); }, { passive: false });

window.addEventListener('hashchange', onHash);
initReorder();
initPosterZoom();
subscribe(scheduleRerender);
watchNoteWhen();
setInterval(tickClock, 30000);
// Rete che non risponde (4/11/2026: all'apertura «Load failed» su GitHub e tutte le locandine rotte, e restava
// così finché non riaprivi l'app; di solito il Wi-Fi si sta ancora collegando o il telefono ha cambiato rete):
// si riprova da soli, prima presto e poi più di rado finché l'app è aperta, subito quando il telefono dice che
// la rete è tornata e a ogni ritorno nell'app. Riuscito il caricamento, si richiedono anche le immagini.
// Dal 22/11/2026 si riprova al massimo ogni 30 s (prima 90) e ogni richiesta a GitHub ha un tempo massimo
// (js/github.js): una richiesta appesa non blocca più i tentativi.
const RETRY_S = [3, 8, 15, 30];
let retryTimer = null;
let retryN = 0;
let pulling = null;
function pullNow() {
  if (!pulling) pulling = pull().finally(() => { pulling = null; });
  return pulling;
}
async function retryNow() {
  clearTimeout(retryTimer);
  if (!hasGhToken()) return;
  const ok = await pullNow();
  if (ok) { retryN = 0; rerender(); retryImages(); afterPull(); } else scheduleRetry();
}
function scheduleRetry() {
  clearTimeout(retryTimer);
  if (!S.sync.net || document.visibilityState === 'hidden') return;
  retryTimer = setTimeout(retryNow, RETRY_S[Math.min(retryN, RETRY_S.length - 1)] * 1000);
  retryN += 1;
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') { clearTimeout(retryTimer); flush(); saveMeta(); return; }
  tickClock();
  retryImages();
  if (hasGhToken() && (S.sync.net || Date.now() - S.lastFetch > 60000)) { retryN = 0; retryNow(); }
});
window.addEventListener('online', () => {
  retryImages();
  if (S.sync.net) { retryN = 0; retryNow(); } else flush();
});

window.__vdsBooted = true;

// Libreria appena scaricata: avviso delle stagioni nuove con i dati TMDB che ci sono già, poi di nuovo
// quando sono aggiornati (una stagione uscita oggi arriva di solito da lì). Poi, in sottofondo, le Novità
// delle Collezioni (js/novita.js) e gli arrivi sulle piattaforme (js/arrivi.js).
function afterPull() {
  checkNewSeasons();
  checkNoteWhen();
  const then = () => {
    checkNewSeasons();
    checkNoteWhen();
    // i «Da guardare» subito; i titoli delle Novità dopo il giro, quando la Collezione li ha trovati
    scanProviders().catch(() => {});
    scanNews().catch(() => {}).then(() => scanProviders()).catch(() => {});
  };
  refreshMeta().then(then, then);
}

async function boot() {
  loadCache();
  renderRoute();
  if (!hasGhToken()) return;
  const ok = await pullNow();
  rerender();
  if (ok) afterPull(); else scheduleRetry();
}
boot();

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
