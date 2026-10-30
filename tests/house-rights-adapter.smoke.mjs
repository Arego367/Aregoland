// 4010a — card 6's small rights of members run on the core (card 6 6.141
// part 3a): the web files keep the key, the network, the memory of a ticket
// and what other files know; the core decides (`houseRights` /
// `houseServer` in `house-core.ts`). This drives the real adapters over the
// real core.
//
//   1 founderAclsOf asks the role matrix once; its admin switch lets the admin into `__moderate__`
//   2 a caller's own `matches` is asked member by member and no further than the first yes
//   3 the watch list leaves out a source that throws and never grows past fifty
//   4 setSpaceBan signs once and sends one request; a founder refusal comes back by name
//   5 the admission ticket is kept in memory: a second call asks nobody
//   6 a device that knows no link to a child vouches for no guardian
//
// MUTANT (tests/mutants/tests/house-rights-adapter.smoke.mjs.patch):
// houseRights drops the caller's answers → ✗ 1, ✗ 2, ✗ 6 (the core asks and nobody answers).
//
// Lauf: npx tsx tests/house-rights-adapter.smoke.mjs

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

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards?.();
const { founderAclsOf } = await import('../src/app/lib/space-acl.ts');
const { isGroupMessageSenderAuthorized } = await import('../src/app/lib/group-message-guard.ts');
const watch = await import('../src/app/lib/house-member-watch.ts');
const bans = await import('../src/app/lib/space-bans.ts');
const { spaceAdmissionTicket, forgetSpaceAdmissionTickets } = await import('../src/app/lib/space-admission.ts');
const { localGuardiansOfChild } = await import('../src/app/lib/space-child-guardians.ts');
const { setSessionToken } = await import('../src/app/auth/session-token.ts');
const { deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const ME = await deriveDeviceIdFromJwk(publicKeyJwk);
const auth = { callerId: ME, signingKey: { keyType: 'jwk', privateKeyJwk }, publicKeyJwk };

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };
const tryIt = (f) => { try { return f(); } catch (e) { return `throws ${e?.message}`; } };

// 1 — the reader lists with the founder's admin switch.
const space = {
  id: 'sp-4010', founderId: 'f1', channels: [{ id: 'c', readRoles: ['Lehrer'] }],
  members: [{ deviceId: 'f1', role: 'founder' }, { deviceId: 'a1', role: 'admin' }, { deviceId: 'l1', role: 'Lehrer' }],
  roleMatrix: { founder_id: 'f1', matrix: JSON.stringify({ admin: ['moderateBlocks'], roles: [] }) },
};
const lists = tryIt(() => founderAclsOf(space));
const moderate = Array.isArray(lists) ? lists.find((l) => l.channel_id === '__moderate__')?.reader_ids : null;
ok(`1 the admin switch lets the admin moderate (${JSON.stringify(moderate)})`, JSON.stringify(moderate) === '["f1","a1"]' && lists.find((l) => l.channel_id === 'c')?.reader_ids?.[0] === 'l1');

// 2 — a caller's own mapping.
const asked = [];
const yes = tryIt(() => isGroupMessageSenderAuthorized({
  transportPeer: 's2', senderDeviceId: 's2',
  priorMembers: [{ deviceId: 'x' }, { deviceId: 's1' }, { deviceId: 'y' }],
  matches: (m, s) => { asked.push(m); return m === 's1' && s === 's2'; },
}));
ok(`2 asked member by member up to the first yes (${yes}, ${asked.join(',')})`, yes === true && asked.join(',') === 'x,s1');

// 3 — the watch list.
watch.setHouseMemberWatch('broken', () => { throw new Error('gone'); });
watch.setHouseMemberWatch('big', () => Object.fromEntries(Array.from({ length: 80 }, (_, i) => [`m${i}`, 'sp'])));
const named = tryIt(() => watch.houseMemberWatch());
ok(`3 a broken source is left out, fifty at most (${typeof named === 'object' ? Object.keys(named).length : named})`, typeof named === 'object' && Object.keys(named).length === 50 && named.m0 === 'sp');
watch.setHouseMemberWatch('broken', null);
watch.setHouseMemberWatch('big', null);

// 4 — a ban.
let sent = [];
let answers = [];
globalThis.fetch = async (url, init = {}) => {
  sent.push({ url: String(url), method: init.method ?? 'GET', body: init.body, headers: init.headers });
  const a = answers.shift();
  if (!a) throw new TypeError('Failed to fetch');
  return new Response(JSON.stringify(a.body), { status: a.status, headers: { 'Content-Type': 'application/json' } });
};
const realSign = crypto.subtle.sign.bind(crypto.subtle);
let signs = 0;
Object.defineProperty(crypto.subtle, 'sign', { configurable: true, writable: true, value: (...a) => { signs++; return realSign(...a); } });
const round = (a) => { sent = []; answers = a; signs = 0; };
const input = { space_id: 'sp-4010', device_id: 'd-b', until: null, objection_contact: 'post@haus.de', set_by: ME };
round([{ status: 200, body: { ban: { id: 'b1', space_id: 'sp-4010', banned_since: 'x', banned_until: null, objection_contact: '' } } }]);
const set = await bans.setSpaceBan(input, auth);
const body = sent[0]?.body ? JSON.parse(sent[0].body) : {};
ok(`4 one signature, one request, the ban back (${signs}/${sent.length}, ${set?.ban?.id})`, signs === 1 && sent.length === 1 && sent[0].url.endsWith('/space-ban') && set?.ban?.id === 'b1' && body.until === '' && typeof body.signature === 'string');
round([{ status: 403, body: { error: 'not_space_founder' } }]);
const refused = await bans.setSpaceBan(input, auth);
ok(`4 a founder refusal comes back by name (${JSON.stringify(refused)})`, refused?.error === 'not_space_founder');

// 5 — the admission ticket.
forgetSpaceAdmissionTickets();
setSessionToken('t'.repeat(64));
const exp = Date.now() + 3600_000;
round([{ status: 200, body: { ticket: { v: 1, space_id: 'sp-4010', device_id: ME, exp, signature: 'c2ln' } } }]);
const first = await spaceAdmissionTicket('sp-4010');
const second = await spaceAdmissionTicket('sp-4010');
ok(`5 asked once, then held (${sent.length}, ${first?.exp === exp}, ${second === first})`, sent.length === 1 && first?.exp === exp && second === first);

// 6 — no link, no guardian.
store.set('aregoland_identity', JSON.stringify({ deviceId: 'lehrer', displayName: 'L', createdAt: '2026-10-01T00:00:00.000Z' }));
const gs = tryIt(() => localGuardiansOfChild('kind-1'));
ok(`6 a teacher vouches for no guardian (${gs instanceof Set ? gs.size : gs})`, gs instanceof Set && gs.size === 0);

console.log(failed ? `\n${failed} failed` : '\nhouse-rights-adapter: all green');
process.exit(failed ? 1 : 0);
