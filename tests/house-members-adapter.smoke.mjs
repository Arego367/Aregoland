// 4010e — card 6's member records run on the core (card 6 6.141 part 3e):
// the eight web files keep this device's facts, the send, the change event
// and the contacts' adoption; the core decides and writes the house store
// (`houseRolesAct` / `houseRolesAsync` in `house-core.ts`). This drives the
// real adapters over the real core.
//
//   1 a member opens a house: its AL-ID is stamped in the store, the change event fires, the founder is told
//   2 the send fails: the stamp is rolled back, the event fires again
//   3 the founder takes a member's AL-ID: stored, and the contact learns it first hand
//   4 a learned bundle is written into the roster entry
//   5 the receive gate of the AL-H-ID hands back the caller's own record
//
// MUTANT (tests/mutants/tests/house-members-adapter.smoke.mjs.patch): the
// writing ops ask instead of act → ✗ 1 to ✗ 4 (nothing kept, so nothing to roll back).
//
// Lauf: npx tsx tests/house-members-adapter.smoke.mjs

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
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e?.type); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards?.();
const alId = await import('../src/app/lib/space-member-al-id.ts');
const bundles = await import('../src/app/lib/space-member-bundles.ts');
const grant = await import('../src/app/lib/space-al-id-grant.ts');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const F = 'AC-FFFF-4010-0000-0000-0000-0001', M = 'AC-MMMM-4010-0000-0000-0000-0001';
const S = 'space-4010e';
const T0 = '2026-10-01T00:00:00.000Z';
const house = () => [{ id: S, name: 'Haus', founderId: F, members: [{ deviceId: F, role: 'founder', roles: ['founder'], joinedAt: T0 }, { deviceId: M, displayName: 'Mia', role: 'member', joinedAt: T0 }] }];
const entry = (id) => JSON.parse(localStorage.getItem('aregoland_spaces')).find((s) => s.id === S).members.find((m) => m.deviceId === id);
const changes = () => events.filter((t) => t === 'aregoland:spaces-changed').length;

// ── 1 + 2 ───────────────────────────────────────────────────────────────────
localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: M, displayName: 'Mia', publicKeyJwk: { kty: 'EC' } }));
localStorage.setItem('aregoland_al_id', 'AL-MIA-0001');
localStorage.setItem('aregoland_spaces', JSON.stringify(house()));
const r = alId.publishSpaceAlId(S);
ok(r.stamped && r.announcedTo === F && entry(M)?.alId === 'AL-MIA-0001' && !!entry(M)?.alIdAt && changes() === 1,
  '1: the member\'s AL-ID is stamped in the store, the change event fires, the founder is told');
const sent = await r.sent;
ok(sent === false && entry(M)?.alId === undefined && entry(M)?.alIdAt === undefined && changes() === 2,
  '2: the send failed — the stamp is rolled back and the event fires again');

// ── 3 ───────────────────────────────────────────────────────────────────────
events.length = 0;
localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: F, displayName: 'Fritz', publicKeyJwk: { kty: 'EC' } }));
localStorage.setItem('aregoland_contacts', JSON.stringify([{ deviceId: M, displayName: 'Mia', publicKeyJwk: {}, addedAt: T0 }]));
alId.applyIncomingMemberAlId({ kind: 'space-member-al-id', space_id: S, device_id: M, al_id: 'AL-MIA-0001', al_id_at: new Date(Date.now() - 1000).toISOString() }, M);
const contact = JSON.parse(localStorage.getItem('aregoland_contacts')).find((c) => c.deviceId === M);
ok(entry(M)?.alId === 'AL-MIA-0001' && contact?.alId === 'AL-MIA-0001' && events.includes('aregoland-shared-profile-updated') && changes() === 1,
  '3: the founder stores the member\'s AL-ID, and the contact learns it first hand');

// ── 4 ───────────────────────────────────────────────────────────────────────
const offer = { publicKeyJwk: { kty: 'EC', x: 'x', y: 'y', crv: 'P-256' }, bundle: { v: 1, deviceId: M, accountSig: 'sig-1' } };
ok(bundles.rememberMemberBundle(S, M, offer) === true && entry(M)?.signalBundle?.bundle?.accountSig === 'sig-1', '4: a learned bundle is written into the roster entry');
ok(bundles.rememberMemberBundle(S, M, offer) === false, '4: the same bundle again writes nothing');

// ── 5 ───────────────────────────────────────────────────────────────────────
const local = { v: 1, space_id: S, al_id: 'AL-H-4010-0001', issued_at: Date.now() - 1000, founder_id: F, founder_identity_public_key_jwk: {}, founder_account_key_jwk: {}, founder_account_key_cert: 'c', account_signature: 's' };
const kept = await grant.resolveIncomingSpaceAlIdGrant({ spaceId: S, founderId: F, localGrant: local, incomingGrant: { ...local } });
ok(kept.via === 'local' && kept.alIdGrant === local, '5: an incoming record no newer than ours keeps the caller\'s own object');

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log('\nall green');
