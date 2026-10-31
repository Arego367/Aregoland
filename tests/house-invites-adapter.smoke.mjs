// 4009r — the house's invite calls run on the core (card 6 6.141 part 2d-2b):
// `spaces-api.ts` keeps the key, the network and learning a key; the core
// builds each request and reads each answer (`houseServer` /
// `houseServerSync` in `house-core.ts`). This drives the real adapters over
// the real core with a scripted server.
//
//   1 a code registered: one request with the loop's signature, the clear names empty, the server's code back
//   2 a code looked up with this run's session token: its status and answer
//   3 the heartbeat says „below the level" only when the server does
//   4 the inviter's key is learned only for its own id
//   5 a code withdrawn signs exactly that code
//
// MUTANT (tests/mutants/tests/house-invites-adapter.smoke.mjs.patch):
// fetchInviteByCode no longer hands the session token over → ✗ 2.
//
// Lauf: npx tsx tests/house-invites-adapter.smoke.mjs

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
const other = await keyPair();

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards?.();
const api = await import('../src/app/lib/spaces-api.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const ME = await deriveDeviceIdFromJwk(me.publicKeyJwk);
const auth = { signingKey: { keyType: 'jwk', privateKeyJwk: me.privateKeyJwk }, publicKeyJwk: me.publicKeyJwk };

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

let sent = [];
let answers = [];
globalThis.fetch = async (url, init = {}) => {
  sent.push({ url: String(url), method: init.method ?? 'GET', headers: init.headers ?? {}, body: init.body });
  const a = answers.shift();
  if (!a) throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'Content-Type': 'application/json' } });
};
const round = (a) => { sent = []; answers = a; };
const realSign = crypto.subtle.sign.bind(crypto.subtle);
let signedTexts = [];
Object.defineProperty(crypto.subtle, 'sign', { configurable: true, writable: true, value: (alg, key, data) => { signedTexts.push(new TextDecoder().decode(data)); return realSign(alg, key, data); } });

round([{ status: 200, body: { code: 'EFGH45' } }]);
signedTexts = [];
const res = await api.postInviteCode({ spaceId: 's1', founderId: ME, role: 'guest', expiresAt: null, singleUse: false, code: 'ABCD23', sealed: 'enc:sc1:x', joinIdentity: 'displayName' }, auth, { signature: 'c2ln', timestamp: 1 });
const body = sent[0]?.body ? JSON.parse(sent[0].body) : {};
ok(`1 one request, the server's code back (${sent.length}, ${JSON.stringify(res)})`, sent.length === 1 && res.ok === true && res.code === 'EFGH45');
ok('1 the loop\'s signature, nothing signed here, the clear names empty', body.signature === 'c2ln' && body.timestamp === 1 && signedTexts.length === 0 && body.spaceName === '' && body.founderName === '');

round([{ status: 200, body: { spaceId: 's1', sealed: 'enc:sc1:x' } }]);
const look = await api.fetchInviteByCode('ABCD23', 'tok-4009r');
const headers = sent[0]?.headers ?? {};
ok(`2 looked up with the session token (${JSON.stringify(headers)}, ${look.status})`, headers['x-session-token'] === 'tok-4009r' && look.status === 200 && look.json?.spaceId === 's1' && sent[0]?.url.endsWith('/invite/ABCD23'));

round([{ status: 403, body: { error: 'fsk_zu_niedrig' } }]);
const below = await api.sendInviteHeartbeat(ME, auth);
round([{ status: 403, body: { error: 'anders' } }]);
const other403 = await api.sendInviteHeartbeat(ME, auth);
ok(`3 below the level only on the server's word (${below}, ${other403})`, below === 'below-level' && other403 === 'failed');

const OTHER = await deriveDeviceIdFromJwk(other.publicKeyJwk);
const own = await api.learnFounderKeyFromInvite(OTHER, other.publicKeyJwk);
const foreign = await api.learnFounderKeyFromInvite(OTHER, me.publicKeyJwk);
ok(`4 a key only for its own id (${own}, ${foreign})`, own === true && foreign === false);

round([{ status: 200, body: {} }]);
signedTexts = [];
const gone = await api.revokeInviteCode('ABCD23', ME, auth);
ok(`5 withdrawn by its own string (${signedTexts[0]})`, gone === true && /^invite-delete\|ABCD23\|/.test(signedTexts[0] ?? '') && sent[0]?.method === 'DELETE');

console.log(failed ? `\n${failed} failed` : '\nhouse-invites-adapter: all green');
process.exit(failed ? 1 : 0);
