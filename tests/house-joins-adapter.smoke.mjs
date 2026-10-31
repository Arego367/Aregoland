// 4009b — the house's join calls run on the core (card 6 6.141 part 2d-2):
// `spaces-api.ts` keeps the keys, the seals, the network and the stores'
// door; the core builds each request, reads each answer and keeps the own
// join marks and a child's held answers (`houseServer` / `houseServerSync`
// in `house-core.ts`). This drives the real adapters over the real core
// with a scripted server.
//
//   1 a request to a founder whose key is known: one signature, one request, the name only sealed
//   2 a mark saved is there on the next load, a removed one is gone
//   3 the reconcile stamps a mark the server no longer holds open, and keeps it
//   4 a held answer is peeked and taken once, then it is gone
//   5 the founder's list opens a name sealed for the founder
//
// MUTANT (tests/mutants/tests/house-joins-adapter.smoke.mjs.patch):
// houseServerSync never runs its last round as an action → ✗ 2, ✗ 3, ✗ 4.
//
// Lauf: npx tsx tests/house-joins-adapter.smoke.mjs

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

const keyPair = async () => {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return { privateKeyJwk: await crypto.subtle.exportKey('jwk', pair.privateKey), publicKeyJwk: await crypto.subtle.exportKey('jwk', pair.publicKey) };
};
const me = await keyPair();
const founder = await keyPair();

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards?.();
const api = await import('../src/app/lib/spaces-api.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const learned = await import('../src/app/lib/learned-identity-keys.ts');
const xo = await import('../src/app/lib/cross-owner-crypto.ts');
const ME = await deriveDeviceIdFromJwk(me.publicKeyJwk);
const FOUNDER = await deriveDeviceIdFromJwk(founder.publicKeyJwk);
store.set('aregoland_identity', JSON.stringify({ deviceId: ME, displayName: 'Mia', privateKeyJwk: me.privateKeyJwk, publicKeyJwk: me.publicKeyJwk, createdAt: '2026-10-21T12:00:00.000Z' }));
const auth = { signingKey: { keyType: 'jwk', privateKeyJwk: me.privateKeyJwk }, publicKeyJwk: me.publicKeyJwk };

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

let sent = [];
let answers = [];
globalThis.fetch = async (url, init = {}) => {
  // The house's node list (3510eo) is not this smoke's: no node.
  if (String(url).includes('/space-nodes')) return new Response(JSON.stringify({ nodes: [] }), { status: 200 });
  sent.push({ url: String(url), method: init.method ?? 'GET', body: init.body });
  const a = answers.shift();
  if (!a) throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(a), { status: 200, headers: { 'Content-Type': 'application/json' } });
};
const round = (a) => { sent = []; answers = a; };

const S = 'sp-4009b-smoke';
await learned.learnIdentityKeyFromPresence(FOUNDER, founder.publicKeyJwk);
round([{ ok: true }]);
const res = await api.sendJoinRequest({ user_id: ME, user_name: 'Mia Muster', space_id: S, gruender_id: FOUNDER, name_kind: 'fullName' }, auth);
const body = sent[0]?.body ? JSON.parse(sent[0].body) : {};
let opened = null;
try { opened = JSON.parse(await xo.decryptStringFromSender(founder.privateKeyJwk, FOUNDER, body.sealed)); } catch { /* not sealed for the founder */ }
ok(`1 one request, answered ok (${sent.length}, ${JSON.stringify(res)})`, sent.length === 1 && res?.ok === true);
ok('1 the name only sealed, for the founder', body.user_name === '' && !String(sent[0]?.body).includes('Mia') && opened?.displayName === 'Mia Muster' && opened?.name_kind === 'fullName');
ok('1 signed by this device', typeof body.signature === 'string' && body.user_id === ME && !!body.user_public_key_jwk);

const mark = (id) => ({ space_id: id, space_name: `Haus ${id}`, gruender_id: FOUNDER, sent_at: '2026-10-21T12:00:00.000Z' });
api.savePendingRequest(mark('a'));
api.savePendingRequest(mark('b'));
api.removePendingRequest('b');
const marks = api.loadPendingRequests();
ok(`2 saved marks load, the removed one is gone (${marks.map((x) => x.space_id).join(',')})`, marks.length === 1 && marks[0].space_id === 'a');

round([{ space_ids: [], responses: [] }]);
const after = await api.reconcilePendingRequests(ME, auth.signingKey, me.publicKeyJwk);
const kept = api.loadPendingRequests();
ok(`3 the reconcile stamps and keeps the mark (${JSON.stringify(after)})`, after?.length === 1 && !!after[0].closed_at && kept.length === 1 && !!kept[0].closed_at);

api.holdJoinResponse('h1', { type: 'space_join_response', space_id: 'h1', gruender_id: FOUNDER, action: 'approve' });
const peek = api.peekHeldJoinResponseFounder('h1');
const took = api.takeHeldJoinResponse('h1');
const again = api.takeHeldJoinResponse('h1');
ok(`4 held, peeked, taken once (${peek}, ${!!took}, ${again})`, peek === FOUNDER && took?.space_id === 'h1' && again === null);

const sealed = await xo.encryptStringForRecipient(FOUNDER, founder.publicKeyJwk, JSON.stringify({ displayName: 'Ben', al_id: ' AL-P-7 ' }));
round([{ requests: [{ id: 1, user_id: ME, user_name: '', space_id: S, gruender_id: FOUNDER, status: 'pending', erstellt_am: 'x', sealed }] }]);
const fAuth = { keyType: 'jwk', privateKeyJwk: founder.privateKeyJwk };
const rows = await api.fetchJoinRequests(FOUNDER, fAuth, founder.publicKeyJwk, founder.privateKeyJwk);
ok(`5 the founder's list opens the name (${rows?.[0]?.user_name}, ${rows?.[0]?.al_id})`, rows?.[0]?.user_name === 'Ben' && rows?.[0]?.al_id === 'AL-P-7');

console.log(failed ? `\n${failed} failed` : '\nhouse-joins-adapter: all green');
process.exit(failed ? 1 : 0);
