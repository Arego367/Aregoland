// House cloud receive gates (cover sheet 2945, audit group A) — the REAL modules.
//
// What is held here, all on the receive path of the house sync envelope:
//   1. Folder keys: only a member of the ENVELOPE house may hand this device a
//      key; a plain member's key never outranks the founder's for new uploads;
//      a `set_at` from the future is clamped; a stored generation is not
//      rewritten by a later copy.
//   2. Storage secrets: only the founder may set or remove a slot on a bridge;
//      a far-future `updatedAt` is clamped; the envelope house is bound.
//   3. Bridge eligibility: a delegated device must STILL be a member holding a
//      delegated role (kicked or demoted = no longer a bridge).
//   4. Room cloud gate: a non-member is refused, an unknown folder is refused,
//      rights of a removed member do not count.
//   5. Relay upload keys: only the house's own key spaces, no `..`.
//   6. 3005c creation proof: a NEW record whose write-proof signer is not its
//      claimed creator keeps that creator only with the creator's own creation
//      proof (or a createdAt before the cut-off); otherwise it is credited to
//      the signer — never hidden (2949ag).
//   7. A room's folder assignment raises the house version, so it is pulled (3248b).
//
// Run:  npx tsx tests/space-cloud-receive-gates.smoke.mjs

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
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => '' });

const { installIndexedDbShim } = await import('./indexeddb-shim.mjs');
installIndexedDbShim();

let failed = 0;
function ok(cond, msg) { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } }

const SPACE = 'space-gates';
const OTHER = 'space-other';
const FOUNDER = 'devFounder';
const ADMIN = 'devAdmin';
const MEMBER = 'devMember';
const ME = 'devMe';
const STRANGER = 'devStranger';
const GONE = 'devGone';
const WRITER = 'devWriter';

async function keyPair() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  return {
    publicKeyJwk: await crypto.subtle.exportKey('jwk', kp.publicKey),
    privateKeyJwk: await crypto.subtle.exportKey('jwk', kp.privateKey),
  };
}
const mine = await keyPair();

store.set('aregoland_identity', JSON.stringify({
  deviceId: ME, publicKeyJwk: mine.publicKeyJwk, privateKeyJwk: mine.privateKeyJwk,
  keyType: 'jwk', displayName: 'Me', createdAt: '2026-01-01T00:00:00.000Z',
}));
const member = (deviceId, role) => ({ deviceId, displayName: deviceId, role, roles: [role], joinedAt: '2026-01-01T00:00:00.000Z' });
store.set('aregoland_spaces', JSON.stringify([
  {
    id: SPACE, name: 'Gates', founderId: FOUNDER, createdAt: '2026-01-01T00:00:00.000Z',
    members: [member(FOUNDER, 'founder'), member(ADMIN, 'admin'), member(MEMBER, 'member'), member(ME, 'member'), member(WRITER, 'trainer')],
    channels: [], rooms: [{ id: 'room1', name: 'R', cloudFolderId: 'roomFolder', channels: [] }],
  },
  {
    id: OTHER, name: 'Other', founderId: STRANGER, createdAt: '2026-01-01T00:00:00.000Z',
    members: [member(STRANGER, 'founder'), member(ME, 'member')], channels: [], rooms: [],
  },
]));

const { applyIncomingCloudFolderKey } = await import('../src/app/lib/space-cloud-folder-key-sync.ts');
const { generateFolderKey, wrapFolderKeyForRecipient } = await import('../src/app/lib/space-cloud-folder-key.ts');
const { loadLatestFolderKey, loadFolderKey, loadAllFolderKeyGenerationsForSpace } = await import('../src/app/lib/space-cloud-folder-key-cache.ts');
const {
  applyIncomingSpaceFolderProviderSecret, readSpaceFolderProviderSecrets,
  isEligibleBridgeRequester, listBridgeDeviceIds,
} = await import('../src/app/lib/space-cloud-folder-secret-sync.ts');
const { encryptForRecipient } = await import('../src/app/lib/cross-owner-crypto.ts');
const { saveDelegationPolicy } = await import('../src/app/lib/space-cloud-delegation-policy.ts');
const { evaluateRoomCloudAccess } = await import('../src/app/lib/space-room-cloud.ts');
const { internalSaveSpaceRecord } = await import('../src/app/lib/space-cloud-index-sync.ts');
const { getMemberRoomRights } = await import('../src/app/lib/space-room-rights-sync.ts');
const { isRelayUploadKeyForSpace } = await import('../src/app/lib/space-cloud-relay.ts');

const hex = (bytes) => Buffer.from(bytes).toString('hex');
const env = (senderDeviceId, spaceId = SPACE) => ({ spaceId, senderDeviceId });
async function keyMsg(folderId, key, setBy, setAt, spaceId = SPACE) {
  return {
    kind: 'cloud-folder-key', space_id: spaceId, folder_id: folderId, key_id: key.keyId,
    wrapped_blob: await wrapFolderKeyForRecipient(key, ME, mine.publicKeyJwk),
    recipient_device_id: ME, set_by: setBy, set_at: setAt,
  };
}

console.log('\n── Folder keys ──');
{
  const k1 = generateFolderKey();
  const now = new Date().toISOString();
  ok(await applyIncomingCloudFolderKey(await keyMsg('f1', k1, FOUNDER, now), ME, mine.privateKeyJwk, env(FOUNDER, OTHER)) === false,
    'body house differs from the envelope house → refused');
  ok(await applyIncomingCloudFolderKey(await keyMsg('f1', k1, FOUNDER, now), ME, mine.privateKeyJwk, env(STRANGER)) === false,
    'sender is no member of the house → refused');
  ok(await loadLatestFolderKey(SPACE, 'f1') === null, 'nothing was cached by the refused pushes');

  ok(await applyIncomingCloudFolderKey(await keyMsg('f1', k1, FOUNDER, now), ME, mine.privateKeyJwk, env(FOUNDER)) === true,
    'the founder\'s key is taken');
  ok(hex((await loadLatestFolderKey(SPACE, 'f1')).keyBytes) === hex(k1.keyBytes), 'founder key is the upload key');

  const planted = generateFolderKey();
  ok(await applyIncomingCloudFolderKey(await keyMsg('f1', planted, FOUNDER, '9999-01-01T00:00:00.000Z'), ME, mine.privateKeyJwk, env(MEMBER)) === true,
    'a plain member\'s key is stored (readable)');
  ok(hex((await loadLatestFolderKey(SPACE, 'f1')).keyBytes) === hex(k1.keyBytes),
    'a member key with set_at 9999 does NOT become the upload key over the founder\'s');
  ok(!!(await loadFolderKey(SPACE, 'f1', planted.keyId)), 'the member key stays readable by its keyId');
  const gen = (await loadAllFolderKeyGenerationsForSpace(SPACE)).find((g) => g.folderKey.keyId === planted.keyId);
  ok(gen && gen.setAt < '3000', 'its future set_at was clamped to now');
  ok(gen && gen.setBy === MEMBER && gen.trust === 'member', 'it is filed under the real sender, not the claimed founder');

  // A plain member's first-upload key in a folder without any key (small house, path 3).
  const first = generateFolderKey();
  await applyIncomingCloudFolderKey(await keyMsg('f2', first, MEMBER, now), ME, mine.privateKeyJwk, env(MEMBER));
  ok(hex((await loadLatestFolderKey(SPACE, 'f2')).keyBytes) === hex(first.keyBytes),
    'without an authority key a member\'s first key is the upload key');
  // The admin vouches for the same key → it becomes an authority generation.
  await applyIncomingCloudFolderKey(await keyMsg('f2', first, ADMIN, now), ME, mine.privateKeyJwk, env(ADMIN));
  ok((await loadAllFolderKeyGenerationsForSpace(SPACE)).find((g) => g.folderKey.keyId === first.keyId)?.trust === 'authority',
    'the admin\'s copy of the same key lifts it to authority');

  // A later copy of a stored generation does not move it to "newest".
  const before = (await loadAllFolderKeyGenerationsForSpace(SPACE)).find((g) => g.folderKey.keyId === k1.keyId);
  await applyIncomingCloudFolderKey(await keyMsg('f1', k1, ADMIN, new Date(Date.now() + 60_000).toISOString()), ME, mine.privateKeyJwk, env(ADMIN));
  const after = (await loadAllFolderKeyGenerationsForSpace(SPACE)).find((g) => g.folderKey.keyId === k1.keyId);
  ok(before.setAt === after.setAt && before.setBy === after.setBy, 'a re-sent generation keeps its original setAt/setBy');

  ok(await applyIncomingCloudFolderKey({ kind: 'cloud-folder-key', op: 'request', space_id: SPACE, requester_id: MEMBER, ts: now },
    ME, mine.privateKeyJwk, env(STRANGER)) === false, 'a catch-up request from a non-member is not answered');
}

console.log('\n── Storage secrets ──');
{
  async function secretMsg(op, position, record) {
    const msg = {
      kind: 'space-folder-secret', op, space_id: SPACE, folder_id: 'store', position,
      recipient_device_id: ME, set_by: FOUNDER, set_at: record?.updatedAt ?? new Date().toISOString(),
    };
    if (record) {
      const blob = await encryptForRecipient(ME, mine.publicKeyJwk, new TextEncoder().encode(JSON.stringify(record)).buffer);
      msg.wrapped_blob = Buffer.from(new Uint8Array(await blob.arrayBuffer())).toString('base64');
    }
    return msg;
  }
  const evil = { provider: 'custom-s3', secrets: { secretKey: 'evil' }, config: { endpoint: 'https://attacker.example', bucket: 'b' }, updatedAt: '9999-01-01T00:00:00.000Z' };
  ok(await applyIncomingSpaceFolderProviderSecret(await secretMsg('upsert', 0, evil), ME, mine.privateKeyJwk, env(MEMBER)) === false,
    'a member cannot plant a storage secret on a bridge');
  ok(readSpaceFolderProviderSecrets().length === 0, 'nothing stored from the member');
  const good = { provider: 'custom-s3', secrets: { secretKey: 'real' }, config: { endpoint: 'https://s3.example', bucket: 'b' }, updatedAt: '9999-01-01T00:00:00.000Z' };
  ok(await applyIncomingSpaceFolderProviderSecret(await secretMsg('upsert', 0, good), ME, mine.privateKeyJwk, env(FOUNDER, OTHER)) === false,
    'envelope house differs → refused');
  ok(await applyIncomingSpaceFolderProviderSecret(await secretMsg('upsert', 0, good), ME, mine.privateKeyJwk, env(FOUNDER)) === true,
    'the founder sets the secret');
  const rec = readSpaceFolderProviderSecrets().find((r) => r.spaceId === SPACE);
  ok(rec && rec.updatedAt < '3000', 'its far-future updatedAt was clamped to now');
  ok(await applyIncomingSpaceFolderProviderSecret(await secretMsg('remove', 0, null), ME, mine.privateKeyJwk, env(MEMBER)) === false,
    'a member cannot remove a slot');
  ok(readSpaceFolderProviderSecrets().some((r) => r.spaceId === SPACE), 'the slot is still there');
}

console.log('\n── Bridge eligibility ──');
{
  saveDelegationPolicy(SPACE, {
    roles: ['admin'], issuedDeviceIds: [ADMIN, MEMBER, GONE], lastIssuedAt: new Date().toISOString(),
    expiresAt: Date.now() + 86_400_000,
  });
  ok(isEligibleBridgeRequester(SPACE, ADMIN, FOUNDER) === true, 'a current admin with the delegated role is served');
  ok(isEligibleBridgeRequester(SPACE, MEMBER, FOUNDER) === false, 'a device that lost the delegated role is not');
  ok(isEligibleBridgeRequester(SPACE, GONE, FOUNDER) === false, 'a removed device is not');
  const bridges = listBridgeDeviceIds(SPACE).sort();
  ok(JSON.stringify(bridges) === JSON.stringify([ADMIN, FOUNDER].sort()), 'bridge list = founder + current delegates only');
}

console.log('\n── Room cloud gate ──');
{
  internalSaveSpaceRecord('folder', { spaceId: SPACE, id: 'plain', updatedAt: new Date().toISOString(), parentFolderId: null, name: 'P' });
  ok(evaluateRoomCloudAccess(SPACE, 'plain', 'upload', STRANGER).allowed === false, 'a non-member is refused on a room-less folder');
  // A plain member holds the default role `guest` (legacy `member` maps to it).
  ok(evaluateRoomCloudAccess(SPACE, 'plain', 'see', MEMBER).allowed === true, 'a guest may read a room-less folder');
  ok(evaluateRoomCloudAccess(SPACE, 'plain', 'upload', MEMBER).allowed === false, '2949r: a guest may not upload into a room-less folder');
  ok(evaluateRoomCloudAccess(SPACE, 'plain', 'upload', WRITER).allowed === true, 'a member with a custom role may');
  ok(evaluateRoomCloudAccess(SPACE, 'unknownFolder', 'see', MEMBER).reason === 'unknown-folder', 'an unknown folder is refused (fail-closed)');
  store.set('aregoland_space_room_rights', JSON.stringify([
    { spaceId: SPACE, id: `room1:${GONE}`, updatedAt: '2026-01-01T00:00:00.000Z', roomId: 'room1', memberDeviceId: GONE, canSee: true, canUpload: true, canDelete: true },
    { spaceId: SPACE, id: `room1:${MEMBER}`, updatedAt: '2026-01-01T00:00:00.000Z', roomId: 'room1', memberDeviceId: MEMBER, canSee: true, canUpload: false, canDelete: false },
  ]));
  ok(getMemberRoomRights(SPACE, 'room1', GONE) === null, 'stored rights of a removed member do not count');
  ok(getMemberRoomRights(SPACE, 'room1', MEMBER)?.canSee === true, 'rights of a current member do');
  ok(evaluateRoomCloudAccess(SPACE, 'roomFolder', 'see', MEMBER).allowed === true, 'room folder: see granted');
  ok(evaluateRoomCloudAccess(SPACE, 'roomFolder', 'upload', MEMBER).allowed === false, 'room folder: upload not granted');
}

console.log('\n── Relay upload keys ──');
ok(isRelayUploadKeyForSpace(SPACE, `space-cloud/${SPACE}/file-1`), 'own cloud file key');
ok(isRelayUploadKeyForSpace(SPACE, `space-cloud/${SPACE}/file-1/v-2`), 'own version key');
ok(isRelayUploadKeyForSpace(SPACE, `space-downloads/${SPACE}/e1.c3`), 'own download chunk key');
ok(!isRelayUploadKeyForSpace(SPACE, `space-cloud/${OTHER}/file-1`), 'another house\'s key refused');
ok(!isRelayUploadKeyForSpace(SPACE, `cloud/user/file-1`), 'a personal cloud key refused');
ok(!isRelayUploadKeyForSpace(SPACE, `space-cloud/${SPACE}/../../etc`), '`..` refused');

console.log('\n── 2949r: role matrix of the room-less area ──');
{
  const { mayDeviceWriteIndexRecord, mayDeviceDeleteIndexRecord } = await import('../src/app/lib/space-room-cloud.ts');
  const now = Date.now();
  const iso = new Date(now - 1000).toISOString();
  const file = (id, createdBy, extra = {}) => ({
    spaceId: SPACE, id, updatedAt: iso, folderId: 'plain', name: id, mimeType: 'x', sizeBytes: 1,
    storageProvider: 'custom-s3', storageKey: `space-cloud/${SPACE}/${id}`, createdByDeviceId: createdBy, createdAt: iso,
    mlsEpoch: null, folderKeyId: null, deletableAfter: null, recipientDeviceId: null, recipientUserFileId: null,
    recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null, ...extra,
  });
  const write = (record, signer) => mayDeviceWriteIndexRecord({ spaceId: SPACE, kind: 'file', record, signerDeviceId: signer, at: now, now });
  const del = (recordId, signer, kind = 'file') => mayDeviceDeleteIndexRecord({ spaceId: SPACE, kind, recordId, claimedRoomId: null, signerDeviceId: signer, at: now, now });
  ok(write(file('g1', MEMBER), MEMBER) === 'deny', 'a guest cannot add a file to a room-less folder');
  ok(write(file('w1', WRITER), WRITER) === 'allow', 'a writer adds his own file');
  ok(write(file('w2', ADMIN), WRITER) === 'allow',
    '2949ag: a record new here signed by a later writer (W1 created, W2 renamed) reaches a fresh receiver');
  internalSaveSpaceRecord('file', file('adminFile', ADMIN));
  internalSaveSpaceRecord('file', file('writerFile', WRITER));
  ok(write({ ...file('adminFile', ADMIN), name: 'renamed', updatedAt: new Date(now).toISOString() }, WRITER) === 'allow',
    'a writer may rename somebody else\'s file');
  ok(write({ ...file('adminFile', ADMIN), deletedAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString() }, WRITER) === 'deny',
    'a writer cannot move somebody else\'s file to the trash');
  ok(write({ ...file('adminFile', WRITER), updatedAt: new Date(now).toISOString() }, WRITER) === 'deny',
    'a writer cannot take over the creator of somebody else\'s file');
  ok(write({ ...file('writerFile', WRITER), deletedAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString() }, WRITER) === 'allow',
    'a writer trashes his own file');
  ok(write({ ...file('writerFile', WRITER), deletedAt: new Date(now).toISOString(), updatedAt: new Date(now).toISOString() }, ADMIN) === 'allow',
    'an admin trashes anybody\'s file');
  ok(del('adminFile', WRITER) === false, 'a writer cannot delete somebody else\'s file');
  ok(del('writerFile', WRITER) === true, 'a writer deletes his own file');
  ok(del('writerFile', MEMBER) === false, 'a guest deletes nothing');
  ok(del('adminFile', ADMIN) === true, 'an admin deletes anything');
  ok(del('neverSeen', WRITER) === false, 'an unknown entry with no room claimed is not pre-blocked by a writer');
}

console.log('\n── 2949r: stamps, room cloud folder merge ──');
{
  const { stampUpdatedAt } = await import('../src/app/lib/space-cloud-index-sync.ts');
  const ahead = new Date(Date.now() + 60_000).toISOString();
  const re = stampUpdatedAt({ id: 'x', updatedAt: ahead, writeProof: { sig: 'old' } });
  ok(re.updatedAt > ahead, 'a re-stamp lands after the old stamp even with a slow clock');
  ok(!('writeProof' in re), 'a re-stamp drops the stale write proof');
  const far = stampUpdatedAt({ id: 'x', updatedAt: '2999-01-01T00:00:00.000Z' });
  ok(Date.parse(far.updatedAt) <= Date.now() + 5 * 60_000 + 1000, 'a far-future old stamp is followed only up to the tolerance');

  const { mergeSpaceRooms } = await import('../src/app/lib/spaces-domain.ts');
  const base = { id: 'r', spaceId: SPACE, name: 'R', memberIds: [], channels: [], createdAt: '2026-01-01T00:00:00.000Z' };
  const set = { ...base, cloudFolderId: 'f1', cloudFolderSetAt: '2026-02-01T00:00:00.000Z' };
  const unset = { ...base, cloudFolderSetAt: '2026-03-01T00:00:00.000Z' };
  ok(mergeSpaceRooms([set], [unset])[0].cloudFolderId === undefined, 'a newer unset reaches the other devices');
  ok(mergeSpaceRooms([unset], [set])[0].cloudFolderId === undefined, 'an older set does not bring it back');
  const a = { ...base, cloudFolderId: 'fa', cloudFolderSetAt: '2026-04-01T00:00:00.000Z' };
  const b = { ...base, cloudFolderId: 'fb', cloudFolderSetAt: '2026-04-01T00:00:00.000Z' };
  ok(mergeSpaceRooms([a], [b])[0].cloudFolderId === mergeSpaceRooms([b], [a])[0].cloudFolderId, 'equal stamps converge on one value');
  ok(mergeSpaceRooms([base], [{ ...base, cloudFolderId: 'legacy' }])[0].cloudFolderId === 'legacy', 'without stamps the old rule holds');
}

console.log('\n── 3005c: creation proof on the receive path ──');
{
  const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import('../src/app/auth/crypto.ts');
  const { createSpaceIndexWriteProof, createSpaceIndexCreateProof, askHouseProofs } =
    await import('../src/app/lib/space-cloud-index-write-signature.ts');
  const { applyIncomingSpaceCloudIndex, readSpaceRecord } = await import('../src/app/lib/space-cloud-index-sync.ts');
  const CS = 'space-create';
  const device = async (name) => {
    const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
    return { name, deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk,
      account: await exportKeyPairAsJWK(await generateIdentityKeyPair()) };
  };
  const w1 = await device('W1');
  const w2 = await device('W2');
  const spaces = JSON.parse(store.get('aregoland_spaces'));
  spaces.push({
    id: CS, name: 'Create', founderId: FOUNDER, createdAt: '2026-01-01T00:00:00.000Z',
    members: [member(FOUNDER, 'founder'), member(ME, 'member'), member(w1.deviceId, 'trainer'), member(w2.deviceId, 'trainer')],
    channels: [], rooms: [],
  });
  store.set('aregoland_spaces', JSON.stringify(spaces));
  // Sign as another device: swap identity + account key in the one store, put mine back after.
  const KEYS = ['aregoland_identity', 'aregoland_account_key', 'aregoland_account_key_cert'];
  async function as(dev, fn) {
    const saved = KEYS.map((k) => store.get(k));
    store.set('aregoland_identity', JSON.stringify({
      deviceId: dev.deviceId, publicKeyJwk: dev.publicKeyJwk, privateKeyJwk: dev.privateKeyJwk,
      keyType: 'jwk', displayName: dev.name, createdAt: '2026-01-01T00:00:00.000Z',
    }));
    store.set('aregoland_account_key', JSON.stringify({ ...dev.account, createdAt: '2026-01-01T00:00:00.000Z' }));
    store.delete('aregoland_account_key_cert');
    try { return await fn(); } finally {
      KEYS.forEach((k, i) => (saved[i] === undefined ? store.delete(k) : store.set(k, saved[i])));
    }
  }
  const signed = async (dev, kind, record) => as(dev, async () => ({ ...record, writeProof: await createSpaceIndexWriteProof({ kind, record }) }));
  const createProofOf = (dev, kind, record) => as(dev, () => createSpaceIndexCreateProof({ kind, record }));
  const deliver = (kind, record, sender) => applyIncomingSpaceCloudIndex(
    { kind: 'space-cloud-index', op: 'add', space_id: CS, record_kind: kind, record, ts: new Date().toISOString() },
    { spaceId: CS, senderDeviceId: sender.deviceId });
  const AFTER = '2026-10-15T00:00:00.000Z';   // created after the cut-off
  // The room-less folder the files land in is already here (else the gate defers them).
  internalSaveSpaceRecord('folder', { spaceId: CS, id: 'cplain', updatedAt: '2026-01-01T00:00:00.000Z', parentFolderId: null,
    name: 'plain', createdByDeviceId: FOUNDER, createdAt: '2026-01-01T00:00:00.000Z' });
  const stamp = () => new Date(Date.now() - 1000).toISOString();
  const file = (id, createdBy, createdAt, extra = {}) => ({
    spaceId: CS, id, updatedAt: stamp(), folderId: 'cplain', name: id, mimeType: 'x', sizeBytes: 1,
    storageProvider: 'custom-s3', storageKey: `space-cloud/${CS}/${id}`, createdByDeviceId: createdBy, createdAt,
    mlsEpoch: null, folderKeyId: null, deletableAfter: null, recipientDeviceId: null, recipientUserFileId: null,
    recipientReceivedAt: null, deletedAt: null, retentionMode: null, retentionValue: null, ...extra,
  });
  const creatorHere = (kind, id) => readSpaceRecord(kind, id)?.createdByDeviceId;

  ok(askHouseProofs({ q: 'constants' }).createProofCutoffIso === '2026-10-14T00:00:00Z', 'the cut-off is 14.10.2026 00:00 UTC (the core\'s, 5201i)');

  // W1 creates (with his creation proof), W2 renames — a fresh device gets W2's copy.
  const made = file('legit', w1.deviceId, AFTER);
  const legitProof = await createProofOf(w1, 'file', made);
  ok(!!legitProof && legitProof.record_id === 'legit', 'the creator signs a creation proof for his own record');
  ok(await createProofOf(w2, 'file', made) === null, 'nobody signs a creation proof for somebody else\'s record');
  const renamed = await signed(w2, 'file', { ...made, createProof: legitProof, name: 'renamed', updatedAt: stamp() });
  await deliver('file', renamed, w2);
  ok(creatorHere('file', 'legit') === w1.deviceId && readSpaceRecord('file', 'legit')?.name === 'renamed',
    'W1 creates + W2 renames: a fresh device takes it with W1 as creator [core]');

  // W2 makes a new file and names W1 as its creator — no creation proof.
  await deliver('file', await signed(w2, 'file', file('forged', w1.deviceId, AFTER)), w2);
  ok(readSpaceRecord('file', 'forged') !== undefined, 'a forged creator does not hide the file');
  ok(creatorHere('file', 'forged') === w2.deviceId,
    'W2 filing a new file under W1 without W1\'s creation proof: credited to W2 [core]');
  ok(!readSpaceRecord('file', 'forged')?.writeProof, '… and the rewritten copy is not forwarded with a proof that no longer fits');

  // W2 copies W1's real creation proof from another record.
  await deliver('file', await signed(w2, 'file', { ...file('copied', w1.deviceId, AFTER), createProof: legitProof }), w2);
  ok(creatorHere('file', 'copied') === w2.deviceId, 'a creation proof copied from another record does not fit [core]');

  // A proof-less record from before the cut-off (stock, live app 7 days behind).
  await deliver('file', await signed(w2, 'file', file('legacy', w1.deviceId, '2026-09-01T00:00:00.000Z')), w2);
  ok(creatorHere('file', 'legacy') === w1.deviceId, 'a proof-less record created before the cut-off keeps its creator [core]');

  // The creator himself needs no creation proof.
  await deliver('file', await signed(w1, 'file', file('own', w1.deviceId, AFTER)), w1);
  ok(creatorHere('file', 'own') === w1.deviceId, 'signer = creator: no creation proof needed');

  // A known record keeps its settled creator on a proof-less later edit.
  await deliver('file', await signed(w2, 'file', { ...readSpaceRecord('file', 'own'), writeProof: undefined, name: 'own2', updatedAt: stamp() }), w2);
  ok(creatorHere('file', 'own') === w1.deviceId && readSpaceRecord('file', 'own')?.name === 'own2',
    'an edit by W2 of a record already here keeps the creator settled here');

  // Send side: the creator's own save puts the creation proof in before the
  // write proof; a later re-stamp (any editor) carries it unchanged.
  const { saveAndBroadcastSpaceRecord, stampUpdatedAt } = await import('../src/app/lib/space-cloud-index-sync.ts');
  const { verifySpaceIndexCreateProof, verifySpaceIndexWriteProof } = await import('../src/app/lib/space-cloud-index-write-signature.ts');
  await as(w1, async () => {
    saveAndBroadcastSpaceRecord('file', file('sent', w1.deviceId, AFTER), 'add');
    for (let i = 0; i < 100 && !readSpaceRecord('file', 'sent')?.writeProof; i++) await new Promise((r) => setTimeout(r, 20));
  });
  const sent = readSpaceRecord('file', 'sent');
  ok(!!sent?.createProof && await verifySpaceIndexCreateProof(sent, { spaceId: CS, kind: 'file' }),
    'the creator\'s save attaches a valid creation proof [core]');
  ok(!!(await verifySpaceIndexWriteProof(sent, { spaceId: CS, kind: 'file' })), '… covered by the write proof sent with it');
  ok(stampUpdatedAt(sent).createProof === sent.createProof, 'a re-stamp keeps the creation proof');

  // Versions W2 archived of W1's file. The file itself reached this device
  // without W1's proof (credited to W2), so only the version's carried proof
  // can back W1.
  const unseen = file('unseen', w1.deviceId, AFTER);
  const unseenProof = await createProofOf(w1, 'file', unseen);
  await deliver('file', await signed(w2, 'file', unseen), w2);
  ok(creatorHere('file', 'unseen') === w2.deviceId, 'the file without its proof: credited to W2');
  const version = (id, extra) => ({
    spaceId: CS, id, updatedAt: stamp(), fileId: 'unseen', storageProvider: 'custom-s3', storageKey: `space-cloud/${CS}/${id}`,
    mimeType: 'x', sizeBytes: 1, mlsEpoch: null, folderKeyId: null, createdByDeviceId: w1.deviceId,
    createdAt: AFTER, archivedAt: AFTER, ...extra,
  });
  await deliver('fileVersion', await signed(w2, 'fileVersion', version('v-proof', { createProof: unseenProof })), w2);
  ok(creatorHere('fileVersion', 'v-proof') === w1.deviceId, 'a version carrying its file\'s creation proof keeps the file\'s creator');
  await deliver('fileVersion', await signed(w2, 'fileVersion', version('v-bare', {})), w2);
  ok(creatorHere('fileVersion', 'v-bare') === w2.deviceId, 'a proof-less version naming another creator than its file here is credited to its signer [core]');

  // Downloads carry the same proof. W2 is the founder of this house (he may
  // write any entry), W1 a member who made the entry.
  const DS = 'space-create-dl';
  const spaces2 = JSON.parse(store.get('aregoland_spaces'));
  spaces2.push({
    id: DS, name: 'Downloads', founderId: w2.deviceId, createdAt: '2026-01-01T00:00:00.000Z',
    members: [member(w2.deviceId, 'founder'), member(w1.deviceId, 'member'), member(ME, 'member')], channels: [], rooms: [],
  });
  store.set('aregoland_spaces', JSON.stringify(spaces2));
  const { buildSpaceDownload } = await import('../src/app/lib/space-downloads.ts');
  const dl = (id, createdBy, createdAt, extra = {}) => ({
    ...buildSpaceDownload({
      spaceId: DS, roomId: 'dlroom', entryId: id, title: id, fileName: `${id}.bin`, mimeType: 'x', sizeBytes: 1,
      contentHash: 'a'.repeat(64), storageProvider: 'custom-s3', storageKey: `space-downloads/${DS}/${id}`,
      access: 'open', createdByDeviceId: createdBy, createdAt,
    }),
    updatedAt: stamp(), ...extra,
  });
  const deliverDl = (record, sender) => applyIncomingSpaceCloudIndex(
    { kind: 'space-cloud-index', op: 'add', space_id: DS, record_kind: 'download', record, ts: new Date().toISOString() },
    { spaceId: DS, senderDeviceId: sender.deviceId });
  const dlMade = dl('dl-legit', w1.deviceId, AFTER);
  const dlProof = await createProofOf(w1, 'download', dlMade);
  await deliverDl(await signed(w2, 'download', { ...dlMade, createProof: dlProof, title: 'retitled', updatedAt: stamp() }), w2);
  ok(creatorHere('download', 'dl-legit') === w1.deviceId,
    'download: W1 creates + W2 edits — a fresh device keeps W1 as creator [core]');
  await deliverDl(await signed(w2, 'download', dl('dl-forged', w1.deviceId, AFTER)), w2);
  ok(creatorHere('download', 'dl-forged') === w2.deviceId,
    'download: an entry filed under W1 without W1\'s creation proof is credited to its signer [core]');
  await deliverDl(await signed(w2, 'download', dl('dl-legacy', w1.deviceId, '2026-09-01T00:00:00.000Z')), w2);
  ok(creatorHere('download', 'dl-legacy') === w1.deviceId, 'download: a proof-less entry from before the cut-off keeps its creator');
}

// 7. 3248b: assigning a room's folder raises the house version — without it the
//    version probe never made anyone pull, and the folder stayed on this device.
{
  const { setRoomCloudFolder } = await import('../src/app/lib/space-room-cloud.ts');
  const { SpaceVersionStore } = await import('../src/app/lib/gossip.ts');
  const before = SpaceVersionStore.get(SPACE)?.version ?? 0;
  ok(setRoomCloudFolder(SPACE, 'room1', 'folder-3248'), 'room folder: the change is stored');
  ok((SpaceVersionStore.get(SPACE)?.version ?? 0) === before + 1, 'room folder: the house version goes up [core]');
  ok(setRoomCloudFolder(SPACE, 'room1', null), 'room folder: unassigning is stored');
  ok((SpaceVersionStore.get(SPACE)?.version ?? 0) === before + 2, 'room folder: unassigning raises the house version too [core]');
  ok(!setRoomCloudFolder(SPACE, 'room1', null), 'room folder: no change, no new version');
  ok((SpaceVersionStore.get(SPACE)?.version ?? 0) === before + 2, 'room folder: an unchanged folder leaves the version alone');
}

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
