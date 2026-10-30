// 4009a — the house's own server calls run on the core (card 6 6.141 part
// 2d-1): `spaces-api.ts` keeps the key, the network and the notices; the core
// builds each request and reads each answer, asking the web one thing at a
// time (`houseServer` in `house-core.ts`). This drives the real adapters over
// the real core with a scripted server.
//
//   1 registerPublicSpace signs once and sends one signed request, the answer's AL-H id comes back
//   2 a dead house signs nothing and sends nothing
//   3 maybeHeartbeat sends and keeps the moment it sent (the last round writes)
//   4 a second heartbeat right after sends nothing (the kept moment holds)
//   5 offline: the call fails closed, nothing is kept
//
// MUTANT (tests/mutants/tests/house-server-adapter.smoke.mjs.patch):
// houseServer never runs its last round as an action → ✗ 3, ✗ 4.
//
// Lauf: npx tsx tests/house-server-adapter.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
const auth = { signingKey: { keyType: 'jwk', privateKeyJwk }, publicKeyJwk };

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards?.();
const api = await import('../src/app/lib/spaces-api.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const ME = await deriveDeviceIdFromJwk(publicKeyJwk);

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

let sent = [];
let answers = [];
globalThis.fetch = async (url, init = {}) => {
  sent.push({ url: String(url), method: init.method ?? 'GET', body: init.body });
  const a = answers.shift();
  if (!a) throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(a), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const realSign = crypto.subtle.sign.bind(crypto.subtle);
let signs = 0;
Object.defineProperty(crypto.subtle, 'sign', { configurable: true, writable: true, value: (...a) => { signs++; return realSign(...a); } });
const round = (a) => { sent = []; answers = a; signs = 0; };

const S = 'sp-4009-smoke';
const listing = { space_id: S, name: 'Haus', beschreibung: '', sprache: 'de', tags: [], mitgliederzahl: 1, gruender_id: ME, fsk: 12 };

round([{ ok: true, al_id: 'AL-H-1001D', fsk_levels: [12] }]);
const reg = await api.registerPublicSpace(listing, auth);
const body = sent[0]?.body ? JSON.parse(sent[0].body) : {};
ok(`1 one signature, one request, the AL-H id back (${signs}/${sent.length}, ${reg?.al_id})`, signs === 1 && sent.length === 1 && reg?.al_id === 'AL-H-1001D');
ok('1 the request carries the founder, a signature and the key', body.gruender_id === ME && typeof body.signature === 'string' && !!body.gruender_public_key_jwk);

store.set('aregoland_space_deaths', JSON.stringify({ [S]: { at: '2026-10-01T00:00:00.000Z' } }));
round([{ ok: true }]);
const deadReg = await api.registerPublicSpace(listing, auth);
ok(`2 a dead house signs and sends nothing (${signs}/${sent.length})`, signs === 0 && sent.length === 0 && deadReg?.ok === false);
store.delete('aregoland_space_deaths');

round([{ ok: true, al_id: 'AL-H-1001D', fsk_levels: [12] }]);
await api.maybeHeartbeat(listing, auth);
const kept = store.get('aregoland_space_heartbeats');
ok(`3 the heartbeat went out and its moment is kept (${sent.length}, ${kept ?? 'nothing kept'})`, sent.length === 1 && !!kept && kept.includes(S));

round([{ ok: true }]);
await api.maybeHeartbeat(listing, auth);
ok(`4 a second heartbeat right after sends nothing (${sent.length})`, sent.length === 0);

store.delete('aregoland_space_heartbeats');
round([]);
const off = await api.maybeHeartbeat({ ...listing, space_id: 'sp-4009-off' }, auth);
const keptOff = store.get('aregoland_space_heartbeats');
ok(`5 offline: fails closed, nothing kept (${JSON.stringify(off)})`, off?.alId === null && !(keptOff ?? '').includes('sp-4009-off'));

console.log(failed ? `\n${failed} failed` : '\nhouse-server-adapter: all green');
process.exit(failed ? 1 : 0);
