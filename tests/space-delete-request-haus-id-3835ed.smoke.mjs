// 3835ed — a delete request names the device AS IT IS IN THAT HOUSE (card 10.7, P5).
// A house joined with its own profile knows this device under the profile's id;
// the write proof is signed with that id. A request naming the page's id was
// dropped by every member's write gate (requester ≠ signer) — it lay on the
// asking device only, the storage device never saw it.
//
//   1) a new request in a house bound to a profile names the profile's id.
//   2) a request in an unbound house names the page's id, as before.
//   3) an own open request stuck under the page's id is healed when the house
//      opens (backfill): same id, the profile's id, a newer stamp.
//   4) a decided request is left as it is.
//
// Run:  npx tsx tests/space-delete-request-haus-id-3835ed.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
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
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.fetch = async () => ({ ok: false, status: 503, headers: new Headers(), json: async () => ({}), text: async () => '' });

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.error(`X ${label}\n  expected: ${e}\n  got:      ${a}`); failed = true; }
  else console.log(`OK ${label}`);
};

const PAGE = 'devPage';
const PROFILE = 'devProfile';
const BOUND = 'space-bound';
const FREE = 'space-free';
const ts = '2026-01-01T00:00:00.000Z';
store.set('aregoland_identity', JSON.stringify({ deviceId: PAGE, keyType: 'jwk', displayName: 'Ich', createdAt: ts }));

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const keysStore = await import('../src/app/lib/identities/keys.ts');
const registry = await import('../src/app/lib/identities/registry.ts');
keysStore.writeIdentityKeys({
  identityId: 'profile-P', deviceId: PROFILE, publicKeyJwk: { kty: 'EC' },
  privateKeyJwk: { kty: 'EC' }, eudiHash: 'eudi-3835ed', profileRoot: PROFILE, accountSecret: null,
});
registry.putIdentity({ id: 'profile-P', deviceIds: [PROFILE], alId: null, nickname: 'P', avatar: null, createdAt: ts, hidden: false });
registry.bindIdentity('profile-P', 'haus', BOUND);

const api = await import('../src/app/lib/space-cloud-api.ts');
const sync = await import('../src/app/lib/space-cloud-index-sync.ts');
const requests = (space) => sync.readSpaceRecords('fileDeleteRequest', space);

// 1 + 2
const { request_id: inBound } = api.createSpaceCloudFileDeleteRequest(BOUND, 'f-1', 'DSGVO');
expect('1: the bound house names the profile', requests(BOUND).find((r) => r.id === inBound)?.requestedByDeviceId, PROFILE);
const { request_id: inFree } = api.createSpaceCloudFileDeleteRequest(FREE, 'f-2', '');
expect('2: an unbound house names the page', requests(FREE).find((r) => r.id === inFree)?.requestedByDeviceId, PAGE);

// 3 + 4 — requests made before the fix
const old = (id, status) => ({ spaceId: BOUND, id, updatedAt: ts, spaceFileId: 'f-9', requestedByDeviceId: PAGE, reason: '', status,
  decidedByDeviceId: null, decidedAt: null, decidedReason: null, createdAt: ts });
sync.internalSaveSpaceRecord('fileDeleteRequest', old('stuck', 'pending'));
sync.internalSaveSpaceRecord('fileDeleteRequest', old('decided', 'rejected'));
await sync.backfillOwnWriteProofs(BOUND);
const stuck = requests(BOUND).find((r) => r.id === 'stuck');
expect('3: the stuck request now names the profile', stuck?.requestedByDeviceId, PROFILE);
expect('3: with a newer stamp', Date.parse(stuck?.updatedAt ?? '') > Date.parse(ts), true);
expect('4: a decided request is left as it is', requests(BOUND).find((r) => r.id === 'decided')?.requestedByDeviceId, PAGE);

process.exit(failed ? 1 : 0);
