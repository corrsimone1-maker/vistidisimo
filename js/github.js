// Lettura e scrittura dei file nella repo privata dei dati, tramite l'API di GitHub.

export const OWNER = 'corrsimone1-maker';
export const DATA_REPO = 'vistidisimo-dati';
// Repo del backup notturno: l'app non la legge né la scrive (il suo token non ci arriva), la linka soltanto.
export const BACKUP_REPO = 'vistidisimo-backup';
const API = 'https://api.github.com';
const BRANCH = 'main';

export class GhError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
    this.conflict = status === 409 || status === 422;
    this.auth = status === 401 || status === 403;
  }
}

function token() {
  try { return localStorage.getItem('vds.ghToken') || ''; } catch { return ''; }
}

function headers(accept = 'application/vnd.github+json') {
  return {
    Authorization: `Bearer ${token()}`,
    Accept: accept,
    'X-GitHub-Api-Version': '2022-11-28',
  };
}

export function b64encode(str) {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  const CH = 0x8000;
  for (let i = 0; i < bytes.length; i += CH) bin += String.fromCharCode.apply(null, bytes.subarray(i, i + CH));
  return btoa(bin);
}
export function b64decode(b64) {
  const bin = atob(b64.replace(/\s/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

const url = (path) => `${API}/repos/${OWNER}/${DATA_REPO}/contents/${path}`;

// Tempo massimo per una richiesta (22/11/2026: «Load failed» per più di un minuto con la rete di casa buona).
// Senza, una connessione rimasta morta (cambio di rete, telefono appena sbloccato) lascia la richiesta appesa
// finché Safari non la chiude, e i tentativi automatici aspettano proprio quella: l'app sembra bloccata.
// Con il limite la richiesta fallisce presto e la successiva parte su una connessione nuova. Il tempo vale
// fino alla fine della risposta, non solo per le intestazioni.
const TIMEOUT_GET = 15000;
const TIMEOUT_PUT = 25000;

async function request(u, opts, ms) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    const r = await fetch(u, { ...opts, signal: ctl.signal });
    const text = await r.text();
    return { r, text };
  } catch (e) {
    if (e && e.name === 'AbortError') throw new GhError(0, 'GitHub non risponde');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

function failure(r, text) {
  let msg = `GitHub ha risposto ${r.status}`;
  try { const j = JSON.parse(text); if (j.message) msg += `: ${j.message}`; } catch { /* niente */ }
  return new GhError(r.status, msg);
}

// Restituisce { sha, data } oppure { sha: null, data: null } se il file non esiste.
export async function ghGet(path) {
  const { r, text: body } = await request(`${url(path)}?ref=${BRANCH}&t=${Date.now()}`, { headers: headers(), cache: 'no-store' }, TIMEOUT_GET);
  if (r.status === 404) return { sha: null, data: null };
  if (!r.ok) throw failure(r, body);
  const j = JSON.parse(body);
  let text;
  if (j.encoding === 'base64' && j.content) {
    text = b64decode(j.content);
  } else {
    // File oltre 1 MB: l'API non include il contenuto, va chiesto in formato grezzo.
    const { r: r2, text: t2 } = await request(`${url(path)}?ref=${BRANCH}&t=${Date.now()}`, { headers: headers('application/vnd.github.raw+json'), cache: 'no-store' }, TIMEOUT_GET);
    if (!r2.ok) throw failure(r2, t2);
    text = t2;
  }
  return { sha: j.sha, data: text.trim() ? JSON.parse(text) : null };
}

// Scrive il file (testo già serializzato). Restituisce il nuovo sha.
export async function ghPut(path, text, sha, message) {
  const body = { message, content: b64encode(text), branch: BRANCH };
  if (sha) body.sha = sha;
  const { r, text: res } = await request(url(path), {
    method: 'PUT',
    headers: { ...headers(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    cache: 'no-store',
  }, TIMEOUT_PUT);
  if (!r.ok) throw failure(r, res);
  const j = JSON.parse(res);
  return j.content.sha;
}

// Serializza un oggetto { chiave: valore } con una voce per riga: i diff dei commit restano leggibili.
export function serialize(doc) {
  const parts = [];
  for (const [k, v] of Object.entries(doc)) {
    if (v && typeof v === 'object' && !Array.isArray(v) && (k === 'items' || k === 'arrivi')) {
      const rows = Object.entries(v).map(([ik, iv]) => `${JSON.stringify(ik)}:${JSON.stringify(iv)}`);
      parts.push(`${JSON.stringify(k)}:{\n${rows.join(',\n')}\n}`);
    } else if (Array.isArray(v) && k === 'lists') {
      parts.push(`${JSON.stringify(k)}:[\n${v.map((x) => JSON.stringify(x)).join(',\n')}\n]`);
    } else {
      parts.push(`${JSON.stringify(k)}:${JSON.stringify(v)}`);
    }
  }
  return `{${parts.join(',\n')}}\n`;
}
