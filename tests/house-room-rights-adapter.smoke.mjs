// 4010d — card 6's room rights run on the core (card 6 6.141 part 3d):
// `space-room-rights-sync.ts` keeps the network and card 2's deletion notes,
// `space-member-gate.ts` is the door of the core; the core decides and keeps
// the records (`houseRolesAsync(…, write)` / `houseGate` in `house-core.ts`).
// This drives the real adapters over the real core with real account keys.
//
//   1 the founder gives a member rights: stored with its signed grant, the change event fires
//   2 that member's own device takes the signed record, refuses it with a flag added
//   3 the founder withdraws: the record goes, the signed withdrawal is archived, a replay stays out
//   4 the member door reads the stored house at once (no cache to clear)
//
// MUTANT (tests/mutants/tests/house-room-rights-adapter.smoke.mjs.patch): the
// writing ops never run their last round as an action → ✗ 1, ✗ 2, ✗ 3 (nothing kept).
//
// Lauf: npx tsx tests/house-room-rights-adapter.smoke.mjs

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
let events = 0;
globalThis.dispatchEvent = (e) => { if (e?.type === 'aregoland-space-room-rights-changed') events++; return true; };
globalThis.fetch = async () => { throw new TypeError('Failed to fetch'); };
const realTimeout = globalThis.setTimeout;
globalThis.setTimeout = (fn, ms) => ((ms ?? 0) >= 30_000 ? 0 : realTimeout(fn, ms));

const core = await import('../src/app/lib/core/app-core.ts');
await core.whenCards?.();
const sync = await import('../src/app/lib/space-room-rights-sync.ts');
const gate = await import('../src/app/lib/space-member-gate.ts');
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
const { ensureAccountKeyCert } = await import('../src/app/lib/account-key-cert.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

async function person() {
  const id = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const acct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId: await deriveDeviceIdFromJwk(id.publicKeyJwk), id, acct };
}
async function actAs(p) {
  store.set('aregoland_identity', JSON.stringify({ deviceId: p.deviceId, publicKeyJwk: p.id.publicKeyJwk, privateKeyJwk: p.id.privateKeyJwk, keyType: 'jwk', displayName: 'T', createdAt: '2026-01-01T00:00:00.000Z' }));
  store.set('aregoland_account_key', JSON.stringify({ publicKeyJwk: p.acct.publicKeyJwk, privateKeyJwk: p.acct.privateKeyJwk, createdAt: '2026-01-01T00:00:00.000Z' }));
  store.delete('aregoland_account_key_cert');
  await ensureAccountKeyCert({ allowTouch: false });
}

const S = 'space-4010d-smoke';
const ROOM = 'room-4010d';
const F = await person();
const M = await person();
store.set('aregoland_spaces', JSON.stringify([{ id: S, name: 'Haus', founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: 'founder' }, { deviceId: M.deviceId, role: 'member' }], rooms: [{ id: ROOM, channels: [{ id: 'ch-r' }] }] }]));
const records = () => JSON.parse(store.get('aregoland_space_room_rights') ?? '[]');
const revoked = () => JSON.parse(store.get('aregoland_space_room_rights_revoked') ?? '[]');

// 1
await actAs(F);
const rec = await sync.setMemberRoomRights(S, ROOM, M.deviceId, { canSee: true, canUpload: false, canDelete: false });
ok(`1 stored with its grant, the event fired (${records().length}, ${events})`, !!rec?.grant && records().length === 1 && records()[0].grant?.account_signature === rec.grant.account_signature && events >= 1);

// 2
const asMember = records();
store.delete('aregoland_space_room_rights');
await actAs(M);
await sync.applyIncomingRoomRights({ kind: 'space-room-rights', op: 'add', space_id: S, record: { ...asMember[0], canDelete: true }, ts: '' }, { spaceId: S, senderDeviceId: F.deviceId });
const refused = records().length;
await sync.applyIncomingRoomRights({ kind: 'space-room-rights', op: 'add', space_id: S, record: asMember[0], ts: '' }, { spaceId: S, senderDeviceId: F.deviceId });
ok(`2 the forged one refused, the signed one taken (${refused}, ${records().length})`, refused === 0 && records().length === 1);

// 3
await actAs(F);
const gone = await sync.removeMemberRoomRights(S, ROOM, M.deviceId);
const after = records().length;
await sync.applyIncomingRoomRights({ kind: 'space-room-rights', op: 'add', space_id: S, record: asMember[0], ts: '' }, { spaceId: S, senderDeviceId: M.deviceId });
ok(`3 withdrawn and archived, the replay stays out (${gone}, ${after}, ${revoked().length}, ${records().length})`, gone === true && after === 0 && revoked().length === 1 && records().length === 0);

// 4
const before = gate.isSpaceMemberDevice(S, M.deviceId);
store.set('aregoland_spaces', JSON.stringify([{ id: S, founderId: F.deviceId, members: [{ deviceId: F.deviceId }], removedMembers: [{ deviceId: M.deviceId }] }]));
ok(`4 the door reads the new state at once (${before} → ${gate.isSpaceMemberDevice(S, M.deviceId)}, ${gate.judgeChannelSender('ch-r', M.deviceId)})`, before === true && gate.isSpaceMemberDevice(S, M.deviceId) === false && gate.isRemovedFromSpace(S, M.deviceId) === true);

console.log(failed ? `\n${failed} failed` : '\nhouse-room-rights-adapter: all green');
process.exit(failed ? 1 : 0);
