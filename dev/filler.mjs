// Segna i filler di un anime in library.json (repo dati). Vedi «Filler segnati a mano» in CLAUDE.md.
// Uso: node dev/filler.mjs tv:37854 --salta "54-60,98-99" --vedi "196-206" [--dati ../vistidisimo-dati]
// I numeri sono quelli assoluti di animefillerlist (dal primo episodio della serie).
// --salta e --vedi sostituiscono quello che c'era; un elenco vuoto ("") lo toglie.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const key = args[0];
const opt = (n, d) => { const i = args.indexOf(`--${n}`); return i < 0 ? d : args[i + 1]; };
const dir = opt('dati', fileURLToPath(new URL('../../vistidisimo-dati', import.meta.url)));

const src = fs.readFileSync(new URL('../js/github.js', import.meta.url), 'utf8');
const a = src.indexOf('export function serialize');
const { serialize } = await import(`data:text/javascript,${encodeURIComponent(src.slice(a, src.indexOf('\n}\n', a) + 3))}`);

const lib = JSON.parse(fs.readFileSync(`${dir}/library.json`, 'utf8'));
const m = JSON.parse(fs.readFileSync(`${dir}/meta.json`, 'utf8')).items[key];
const it = lib.items[key];
if (!it) throw new Error(`${key} non è in libreria`);
if (!m?.ss || !m.le) throw new Error(`${key}: meta.json non ha le stagioni`);

const seasons = m.ss.filter((s) => s[0] > 0).sort((x, y) => x[0] - y[0]);
const cur = seasons.find((s) => s[0] === m.le[0]);
const absolute = m.le[1] > cur[1]; // come isAbsolute in js/derive.js

const parse = (t) => (t ? t.split(',').flatMap((p) => {
  const [x, y = x] = p.trim().split('-').map(Number);
  return Array.from({ length: y - x + 1 }, (_, i) => x + i);
}) : []);
const ranges = (l) => l.reduce((o, n) => {
  const last = o.at(-1);
  if (last && n === last[1] + 1) last[1] = n; else o.push([n, n]);
  return o;
}, []).map(([x, y]) => (x === y ? `${x}` : `${x}-${y}`)).join(',');

function bySeason(text) {
  const out = {};
  for (const n of [...new Set(parse(text))].sort((x, y) => x - y)) {
    let before = 0;
    const s = seasons.find((x) => { if (n <= before + x[1]) return true; before += x[1]; return false; });
    if (!s) { console.warn(`episodio ${n}: TMDB non ce l'ha, saltato`); continue; }
    (out[s[0]] ||= []).push(absolute ? n : n - before);
  }
  for (const s of Object.keys(out)) out[s] = ranges(out[s]);
  return out;
}

const filler = { ...(it.filler || {}) };
for (const k of ['salta', 'vedi']) {
  const t = opt(k);
  if (t === undefined) continue;
  const v = bySeason(t);
  if (Object.keys(v).length) filler[k] = v; else delete filler[k];
}
if (Object.keys(filler).length) it.filler = filler; else delete it.filler;
lib.updated = new Date().toISOString();
fs.writeFileSync(`${dir}/library.json`, serialize(lib));
console.log(key, it.title, JSON.stringify(it.filler || null));
