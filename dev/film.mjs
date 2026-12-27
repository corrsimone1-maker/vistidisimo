// Scrive in library.json (repo dati) i film da vedere in mezzo a una serie. Vedi «Film in mezzo a una serie» in CLAUDE.md.
// Uso: node dev/film.mjs tv:37854 --dopo "429=41498=One Piece Film: Strong World" --dopo "578=176983=One Piece Film: Z" [--dati ../vistidisimo-dati]
// Ogni --dopo è «episodio=idTMDB del film=titolo»; l'episodio è il numero dal primo della serie (come nelle guide),
// oppure «S:E» nella numerazione di TMDB. L'elenco sostituisce quello che c'era; --niente lo toglie.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2);
const key = args[0];
const all = (n) => args.flatMap((a, i) => (a === `--${n}` ? [args[i + 1]] : []));
const dir = all('dati')[0] || fileURLToPath(new URL('../../vistidisimo-dati', import.meta.url));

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

// numero dal primo episodio → [stagione, episodio] di TMDB
function place(text) {
  if (text.includes(':')) return text.split(':').map(Number);
  const n = Number(text);
  let before = 0;
  const s = seasons.find((x) => { if (n <= before + x[1]) return true; before += x[1]; return false; });
  if (!s) throw new Error(`episodio ${text}: TMDB non ce l'ha`);
  return [s[0], absolute ? n : n - before];
}

const films = all('dopo').map((t) => {
  const x = t.match(/^([\d:]+)=(\d+)=(.+)$/);
  if (!x) throw new Error(`«${t}»: serve episodio=idTMDB=titolo`);
  const [s, e] = place(x[1]);
  return { s, e, id: Number(x[2]), t: x[3].trim() };
}).sort((x, y) => x.s - y.s || x.e - y.e);

if (films.length) it.films = films;
else if (args.includes('--niente')) delete it.films;
else throw new Error('manca --dopo (o --niente)');
lib.updated = new Date().toISOString();
fs.writeFileSync(`${dir}/library.json`, serialize(lib));
console.log(key, it.title, JSON.stringify(it.films || null));
