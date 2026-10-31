// 4009c — the house's own traffic runs on the core (card 6 6.141 part 2d-3):
// `spaces-api.ts` keeps the 1:1 seal, the house's identity and token, the
// memory of the last open ask and the network; the core decides around each
// send. This drives the real adapters over the real core with a scripted
// server.
//
//   1 no session to the target: nothing goes out, the payload never in the clear
//   2 a dead house sends nothing
//   3 the ask for the founder's state: one request with the token, none without
//   4 opening a house asks once, not again within five minutes, again after
//   5 the reader lists: one signed request with the token, true
//   6 the three answers to „Wer sieht den Termin?" round trip
//
// MUTANT (tests/mutants/tests/house-traffic-adapter.smoke.mjs.patch):
// askHouseStateOnOpen never keeps its memory → ✗ 4.
//
// Lauf: npx tsx tests/house-traffic-adapter.smoke.mjs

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
console.warn = () => {};

const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const privateKeyJwk = await crypto.subtle.exportKey('jwk', pair.privateKey);
const publicKeyJwk = await crypto.subtle.exportKey('jwk', pair.publicKey);
const auth = { signingKey: { keyType: 'jwk', privateKeyJwk }, publicKeyJwk };

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards?.();
const api = await import('../src/app/lib/spaces-api.ts');
const vis = await import('../src/app/lib/event-visibility.ts');
const { setSessionToken } = await import('../src/app/auth/session-token.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const ME = await deriveDeviceIdFromJwk(publicKeyJwk);
store.set('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Mia', privateKeyJwk, publicKeyJwk, createdAt: '2026-10-21T12:00:00.000Z' }));

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

let sent = [];
globalThis.fetch = async (url, init = {}) => {
  sent.push({ url: String(url), headers: init.headers ?? {}, body: init.body });
  return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const S = 'sp-4009c';
const FOUNDER = 'founder-4009c';

sent = [];
const secret = { space_id: S, roster: 'geheim' };
const r1 = await api.sendSpaceSync(FOUNDER, secret);
ok(`1 no session: nothing sent (${JSON.stringify(r1)}, ${sent.length})`, r1.ok === false && r1.reason === 'no_session' && sent.length === 0);

store.set('aregoland_space_deaths', JSON.stringify({ [S]: { at: '2026-10-01T00:00:00.000Z' } }));
sent = [];
const r2 = await api.sendSpaceSync(FOUNDER, secret);
ok(`2 a dead house sends nothing (${JSON.stringify(r2)})`, r2.ok === false && r2.reason === 'rejected' && sent.length === 0);
store.delete('aregoland_space_deaths');

setSessionToken('tok-4009c');
sent = [];
const r3 = await api.requestSpaceSyncFromFounder(S, FOUNDER);
const body3 = sent[0]?.body ? JSON.parse(sent[0].body) : {};
ok(`3 one ask with the token (${r3}, ${sent.length})`, r3 === true && sent.length === 1 && sent[0].headers['x-session-token'] === 'tok-4009c' && body3.founder_id === FOUNDER && body3.requester_id === ME && body3.space_id === S);
setSessionToken(null);
sent = [];
const r3b = await api.requestSpaceSyncFromFounder(S, FOUNDER);
ok(`3 none without a token (${r3b}, ${sent.length})`, r3b === false && sent.length === 0);

const asks = [];
const T = 1_793_000_000_000;
const E = api.OPEN_ASK_EVERY_MS;
const got = [T, T + 1, T + E - 1, T + E].map((now) => api.askHouseStateOnOpen('open-4009c', FOUNDER, now, async (s, f) => { asks.push([s, f]); return true; }));
ok(`4 once, not again within five minutes, again after (${got})`, JSON.stringify(got) === '[true,false,false,true]' && asks.length === 2);

setSessionToken('tok-4009c');
sent = [];
const r5 = await api.publishSpaceChannelAcl(S, ME, [{ channel_id: 'c', reader_ids: ['b', 'a'] }], 7, auth);
const body5 = sent[0]?.body ? JSON.parse(sent[0].body) : {};
ok(`5 one signed request with the token (${r5}, ${sent.length})`, r5 === true && sent.length === 1 && sent[0].headers['x-session-token'] === 'tok-4009c' && typeof body5.signature === 'string' && body5.version === 7 && !!body5.gruender_public_key_jwk);

const round = ['members', 'guests', 'web'].map((v) => vis.eventVisibilityOf(vis.eventVisibilityFlags(v)));
ok(`6 the three answers round trip (${round})`, JSON.stringify(round) === '["members","guests","web"]');

console.log(failed ? `\n${failed} failed` : '\nhouse-traffic-adapter: all green');
process.exit(failed ? 1 : 0);
