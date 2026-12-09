// Copertina in grande (chiesto da Simo il 9/12/2026): nella pagina di una serie o di un film, tenendo
// premuto su una copertina (quella in cima o una della Collezione) si apre al centro dello schermo, non a
// tutto schermo, con la pagina sfocata dietro. Cresce dal posto in cui è; un tocco ovunque la richiude lì.

const HOLD_MS = 350;
const MOVE_PX = 10;
const SEL = '.detail .d-poster, .detail .pc-img';
const OPEN = { duration: 440, easing: 'cubic-bezier(.22, 1, .36, 1)' };
const CLOSE = { duration: 300, easing: 'cubic-bezier(.4, 0, .2, 1)' };

let press = null; // pressione in corso, non ancora diventata ingrandimento
let zoom = null; // copertina aperta
let swallow = null; // dopo la pressione lunga, il clic del dito che si alza non deve aprire il link

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const timing = (t) => (still() ? { duration: 1 } : t);

function cancelPress() {
  if (!press) return;
  clearTimeout(press.timer);
  press.el.classList.remove('zoom-press');
  press = null;
}

// trasformazione che porta la copertina grande esattamente sopra il rettangolo r
const onto = (r, box) => `translate(${r.left - box.left}px, ${r.top - box.top}px) scale(${r.width / box.w}, ${r.height / box.h})`;

function open(el, im) {
  const from = el.getBoundingClientRect(); // ancora un filo rimpicciolita: si parte da lì
  el.classList.remove('zoom-press');
  swallow = el.closest('a') || el;

  const w = Math.round(Math.min(innerWidth * 0.76, (innerHeight * 0.68 * 2) / 3, 420));
  const h = Math.round(w * 1.5);
  const box = { left: Math.round((innerWidth - w) / 2), top: Math.round((innerHeight - h) / 2), w, h };
  const radius = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 10;
  const src = im.currentSrc || im.src;

  const wrap = document.createElement('div');
  wrap.className = 'zm';
  wrap.setAttribute('role', 'dialog');
  wrap.setAttribute('aria-modal', 'true');
  const bg = document.createElement('div');
  bg.className = 'zm-bg';
  const card = document.createElement('div');
  card.className = 'zm-card';
  Object.assign(card.style, { left: `${box.left}px`, top: `${box.top}px`, width: `${w}px`, height: `${h}px` });
  // subito l'immagine già scaricata; sopra, appena arriva, la stessa più grande
  const low = new Image();
  low.src = src;
  low.alt = '';
  card.appendChild(low);
  const big = src.replace(/\/t\/p\/w\d+\//, '/t/p/w780/');
  if (big !== src) {
    const hi = new Image();
    hi.className = 'zm-hi';
    hi.alt = '';
    hi.onload = () => hi.classList.add('ok');
    hi.onerror = () => hi.remove();
    hi.src = big;
    card.appendChild(hi);
  }
  wrap.append(bg, card);
  document.body.appendChild(wrap);

  im.style.visibility = 'hidden';
  const anim = card.animate(
    [{ transform: onto(from, box), borderRadius: `${(radius * w) / from.width}px` }, { transform: 'none', borderRadius: '18px' }],
    timing(OPEN),
  );
  requestAnimationFrame(() => wrap.classList.add('in'));

  zoom = { wrap, card, box, im, src, radius, anim, closing: false };
  // si chiude solo con un tocco cominciato sull'ingrandimento: non con il dito che l'ha aperto
  let armed = false;
  wrap.addEventListener('pointerdown', () => { armed = true; });
  wrap.addEventListener('click', () => { if (armed) close(); });
  wrap.addEventListener('wheel', (e) => e.preventDefault(), { passive: false });
  document.addEventListener('touchmove', noScroll, { passive: false });
  document.addEventListener('keydown', onKey);
}

const noScroll = (e) => e.preventDefault();
const onKey = (e) => { if (e.key === 'Escape') close(); };

function destroy() {
  if (!zoom) return;
  zoom.im.style.visibility = '';
  zoom.wrap.remove();
  zoom = null;
  document.removeEventListener('touchmove', noScroll);
  document.removeEventListener('keydown', onKey);
}

export function close() {
  if (!zoom || zoom.closing) return;
  zoom.closing = true;
  const z = zoom;
  // la pagina può essersi ridisegnata nel frattempo: si cerca di nuovo la stessa copertina
  const im = z.im.isConnected ? z.im : [...document.querySelectorAll('.detail .d-poster img, .detail .pc-img img')].find((x) => x.src === z.src);
  if (im && im !== z.im) { z.im.style.visibility = ''; z.im = im; im.style.visibility = 'hidden'; }
  const r = im?.parentElement.getBoundingClientRect();
  const visible = r && r.width && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;

  const now = getComputedStyle(z.card);
  const start = { transform: now.transform, borderRadius: now.borderTopLeftRadius, opacity: 1 };
  z.anim.cancel();
  z.wrap.classList.remove('in');
  z.wrap.style.pointerEvents = 'none';
  const end = visible
    ? { transform: onto(r, z.box), borderRadius: `${(z.radius * z.box.w) / r.width}px`, opacity: 1 }
    : { transform: 'scale(.9)', borderRadius: '18px', opacity: 0 };
  const a = z.card.animate([start, end], { ...timing(CLOSE), fill: 'forwards' });
  const done = () => { if (zoom === z) destroy(); };
  a.onfinish = done;
  setTimeout(done, CLOSE.duration + 150); // se l'app va in background l'animazione può non finire
}

export function initPosterZoom() {
  document.addEventListener('pointerdown', (ev) => {
    swallow = null;
    cancelPress();
    if (zoom || !ev.isPrimary || ev.button !== 0) return;
    const el = ev.target.closest?.(SEL);
    const im = el?.querySelector('img');
    if (!im || !im.complete || !im.naturalWidth) return;
    el.classList.add('zoom-press');
    press = {
      el, x: ev.clientX, y: ev.clientY,
      timer: setTimeout(() => { press = null; if (el.isConnected) open(el, im); }, HOLD_MS),
    };
  });
  document.addEventListener('pointermove', (ev) => {
    if (press && Math.hypot(ev.clientX - press.x, ev.clientY - press.y) > MOVE_PX) cancelPress();
  }, { passive: true });
  document.addEventListener('pointerup', cancelPress);
  document.addEventListener('pointercancel', cancelPress);
  document.addEventListener('scroll', cancelPress, { capture: true, passive: true });
  document.addEventListener('click', (ev) => {
    if (swallow && swallow.contains(ev.target)) { ev.preventDefault(); ev.stopPropagation(); }
    swallow = null;
  }, true);
  // niente menu né trascinamento di Safari sopra le copertine di questa pagina
  document.addEventListener('contextmenu', (ev) => { if (ev.target.closest?.(SEL)) ev.preventDefault(); });
  document.addEventListener('dragstart', (ev) => { if (ev.target.closest?.('.detail .pc, .detail .d-poster')) ev.preventDefault(); });
  window.addEventListener('hashchange', () => { cancelPress(); destroy(); });
  window.addEventListener('resize', close);
}
