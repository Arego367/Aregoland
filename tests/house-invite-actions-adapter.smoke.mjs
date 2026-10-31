// 4009v — the house's invite actions run on the core (card 6 6.141 part 2d-2c):
// `house-actions.ts` keeps the key, the code's seal, the random bytes and the
// network; the core draws the codes, runs the issue loop, reads the lookup and
// keeps the own mark around a join request. This drives the real adapters over
// the real core with a scripted server.
//
//   1 a code and an on-site token from the charset
//   2 a code issued: one request, its blob opens with its code to the house, the own name and the key
//   3 a code redeemed: the names opened with the code, the founder's key learned
//   4 a join request that did not go out puts the mark back that stood before
//   5 the in-person payload is base64 of its JSON
//
// MUTANT (tests/mutants/tests/house-invite-actions-adapter.smoke.mjs.patch):
// sendHouseJoin never undoes its mark → ✗ 4.
//
// Lauf: npx tsx tests/house-invite-actions-adapter.smoke.mjs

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
const actions = await import('../src/app/lib/house-actions.ts');
const domain = await import('../src/app/lib/spaces-domain.ts');
const api = await import('../src/app/lib/spaces-api.ts');
const sc = await import('../src/app/lib/short-code-crypto.ts');
const learned = await import('../src/app/lib/learned-identity-keys.ts');
const { setSessionToken } = await import('../src/app/auth/session-token.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const ME = await deriveDeviceIdFromJwk(me.publicKeyJwk);
const FOUNDER = await deriveDeviceIdFromJwk(founder.publicKeyJwk);
const identity = { deviceId: ME, displayName: 'Mia', privateKeyJwk: me.privateKeyJwk, publicKeyJwk: me.publicKeyJwk, createdAt: '2026-10-21T12:00:00.000Z' };
store.set('aregoland_identity', JSON.stringify(identity));
setSessionToken('tok-4009v');
const CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

let sent = [];
let answers = [];
globalThis.fetch = async (url, init = {}) => {
  const u = String(url);
  // The founder's wake and the house's node list are not this smoke's.
  if (u.includes('/push/') || u.includes('/space-nodes')) return new Response(JSON.stringify({ ok: true, nodes: [] }), { status: 200 });
  sent.push({ url: u, method: init.method ?? 'GET', body: init.body });
  const a = answers.shift();
  if (!a) throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'Content-Type': 'application/json' } });
};
const round = (a) => { sent = []; answers = a; };

const code = actions.generateInviteCode();
const token = actions.generateQrInviteToken();
ok(`1 code and token from the charset (${code}, ${token})`, code.length === 6 && [...code].every((c) => CHARSET.includes(c)) && token.length === 28 && token.startsWith('QR') && [...token.slice(2)].every((c) => CHARSET.includes(c)));

const S = 'sp-4009v';
const house = { id: S, name: 'Haus', description: '', template: 'verein', founderId: ME, fsk: 18, members: [{ deviceId: ME, role: 'founder', displayName: 'Mia' }] };
round([{ status: 200, body: { code: 'IGNORED' } }]);
const issued = await actions.issueHouseInvite(identity, house, 'guest', null);
const body = sent[0]?.body ? JSON.parse(sent[0].body) : {};
let opened = null;
try { opened = JSON.parse(await sc.decryptStringWithCode(body.code, body.sealed)); } catch { /* did not open */ }
ok(`2 one request, ok (${sent.length}, ${JSON.stringify(issued)})`, sent.length === 1 && issued.ok === true && issued.code === 'IGNORED');
ok('2 the blob opens with its code to the house and the key', opened?.spaceName === 'Haus' && typeof opened?.founderName === 'string' && opened?.founderKey?.x === me.publicKeyJwk.x && body.spaceName === '');

const sealed = await sc.encryptStringWithCode('ABCD23', JSON.stringify({ spaceName: 'Geheimhaus', founderName: 'Gründerin', founderKey: founder.publicKeyJwk }));
round([{ status: 200, body: { spaceId: S, founderId: FOUNDER, sealed, joinIdentity: 'fullName' } }]);
const found = await actions.lookupHouseInvite(' abcd23 ');
ok(`3 the names opened, the key learned (${found.ok && found.invite.spaceName}, ${!!learned.getLearnedIdentityKey(FOUNDER)})`, found.ok && found.invite.spaceName === 'Geheimhaus' && found.invite.founderName === 'Gründerin' && found.invite.inviteCode === 'ABCD23' && !!learned.getLearnedIdentityKey(FOUNDER));

const before = { space_id: S, space_name: 'Alt', gruender_id: FOUNDER, sent_at: '2026-10-01T00:00:00.000Z' };
api.savePendingRequest(before);
round([{ status: 403, body: { error: 'join_needs_guardian' } }]);
const auth = { signingKey: { keyType: 'jwk', privateKeyJwk: me.privateKeyJwk }, publicKeyJwk: me.publicKeyJwk };
const joined = await actions.sendHouseJoin(identity, auth, { spaceId: S, spaceName: 'Neu', founderId: FOUNDER, user_name: 'Mia', name_kind: 'displayName' });
const marks = api.loadPendingRequests();
ok(`4 not sent: the old mark is back (${JSON.stringify(joined)}, ${marks.map((m) => m.space_name)})`, joined.ok === false && marks.length === 1 && marks[0].space_name === 'Alt');

const payload = JSON.parse(Buffer.from(domain.createInvitePayload(house, 'guest', 60000), 'base64').toString('utf8'));
ok(`5 the payload (${payload.type}, ${payload.spaceId}, ${payload.founderName})`, payload.type === 'space-invite' && payload.spaceId === S && payload.founderName === 'Mia' && /^[0-9a-f]{16}$/.test(payload.n) && payload.spaceDesc === undefined);

console.log(failed ? `\n${failed} failed` : '\nhouse-invite-actions-adapter: all green');
process.exit(failed ? 1 : 0);
