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

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
