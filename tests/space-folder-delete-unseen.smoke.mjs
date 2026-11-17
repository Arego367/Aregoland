// 4896k — a house folder deleted on a device that has not seen its files yet
// (`space-cloud-index-sync.ts` keepFolderHoldingFiles, card 10 10.16).
//
// Prüf-B (admin, no house storage) deleted the house folder „Top3“ while
// Prüf-A had just uploaded a file into it that B had not synced: B's own
// subtree was empty, so B removed the folder record alone. Held here, on A's
// receive path with B's real signed deletion proof:
//   [core] a folder deletion is not taken while the folder holds a file record
//          here — folder and file stay
//   [core] A (may write there) signs the folder anew, newer than B's deletion,
//          and tells the house — so B gets it back by last write wins
//   [core] the same old deletion again (in a later snapshot) changes nothing
//          and signs nothing anew
//   [core] an empty folder's deletion is taken as before
//   [core] B, holding its own deletion note, takes A's renewed folder — both
//          see the folder again
//   [core] 3764v: a deletion B sends without a line is held and goes to A
//          again when the line is back (before, A heard of it minutes late)
//
// Mutant (tests/mutants/tests/space-folder-delete-unseen.smoke.mjs.patch):
// the keep rule is not asked — A loses the folder and its file hangs below
// nothing.
//
// Runs as:  npx tsx tests/space-folder-delete-unseen.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null), setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k), clear: () => ls.clear(), key: (i) => [...ls.keys()][i] ?? null, get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: 'visible' };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.fetch = async () => ({ ok: false, status: 503, headers: { get: () => null }, json: async () => ({}), text: async () => '' });

const { installIndexedDbShim } = await import('./indexeddb-shim.mjs');
installIndexedDbShim();

// Every house-sync send fails here (no line) and says so with its target — the count is the broadcast.
const sentTo = new Map();
{
  const warn = console.warn;
  console.warn = (...args) => {
    if (String(args[0]).includes('[space-sync]')) { const t = String(args[1]); sentTo.set(t, (sentTo.get(t) ?? 0) + 1); return; }
    warn(...args);
  };
}

await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import('../src/app/auth/crypto.ts');
const accountKey = await import('../src/app/lib/account-key.ts');
const cert = await import('../src/app/lib/account-key-cert.ts');
const idx = await import('../src/app/lib/space-cloud-index-sync.ts');
const { createSpaceIndexDeleteProof } = await import('../src/app/lib/space-cloud-index-delete-signature.ts');

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const T0 = '2026-01-01T00:00:00.000Z';
const SPACE = 'space-top3';

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const A = await makeKeys(); // founder, the house storage on this device
const B = await makeKeys(); // admin, no house storage, behind
const houses = () => [{ id: SPACE, name: 'Prüfhaus', founderId: A.deviceId, removedMembers: [], channels: [], rooms: [], createdAt: T0,
  members: [
    { deviceId: A.deviceId, displayName: 'Prüf-A', role: 'founder', roles: ['founder'], joinedAt: T0, updatedAt: T0, signalBundle: { publicKeyJwk: A.publicKeyJwk, bundle: {} } },
    { deviceId: B.deviceId, displayName: 'Prüf-B', role: 'admin', roles: ['admin'], joinedAt: T0, updatedAt: T0, signalBundle: { publicKeyJwk: B.publicKeyJwk, bundle: {} } },
  ] }];
async function become(k, name) {
  ls.clear();
  ls.set('aregoland_identity', JSON.stringify({ deviceId: k.deviceId, displayName: name, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: T0, keyType: 'jwk', isMainDevice: true }));
  await accountKey.ensureAccountKey();
  await cert.ensureAccountKeyCert({ allowTouch: true });
  ls.set('aregoland_spaces', JSON.stringify(houses()));
}
const folder = (id, at) => ({ spaceId: SPACE, id, parentFolderId: null, name: id, createdByDeviceId: A.deviceId, createdAt: T0, updatedAt: at });
const file = (id, folderId, at) => ({ spaceId: SPACE, id, folderId, name: `${id}.pdf`, mimeType: 'application/pdf', sizeBytes: 10, storageProvider: 'custom-s3', storageKey: `space-cloud/${SPACE}/${id}`, createdByDeviceId: A.deviceId, createdAt: at, updatedAt: at });

// ── B, behind: deletes „Top3“ (sees no file in it) and the empty „Leer“ ─────
await become(B, 'Prüf-B');
const before = new Date(Date.now() - 60_000).toISOString();
const deletedAt = new Date(Date.now() - 1_000).toISOString();
const proofTop3 = await createSpaceIndexDeleteProof({ spaceId: SPACE, kind: 'folder', recordId: 'fo-top3', roomId: null, deletedAt, allowTouch: true });
const proofEmpty = await createSpaceIndexDeleteProof({ spaceId: SPACE, kind: 'folder', recordId: 'fo-leer', roomId: null, deletedAt, allowTouch: true });
const bAccount = JSON.parse(JSON.stringify(accountKey.getAccountPublicKeyJwk()));
ok(!!proofTop3 && !!proofEmpty && !!bAccount, 'setup: B signs the two folder deletions');

// ── A: holds „Top3“ with the file B never saw, and the empty „Leer“ ────────
await become(A, 'Prüf-A');
idx.internalSaveSpaceRecord('folder', folder('fo-top3', before));
idx.internalSaveSpaceRecord('file', file('sf-new', 'fo-top3', before));
idx.internalSaveSpaceRecord('folder', folder('fo-leer', before));
const env = { spaceId: SPACE, senderDeviceId: B.deviceId };
const removeMsg = (deletion) => ({ kind: 'space-cloud-index', op: 'remove', space_id: SPACE, record_kind: 'folder', record_id: deletion.record_id, deletion, ts: deletion.deleted_at });

sentTo.clear();
await idx.applyIncomingSpaceCloudIndex(removeMsg(proofTop3), env);
await wait(3000); // the renewed record is signed and sent, then B's snapshot (2 s later)
const top3 = idx.readSpaceRecord('folder', 'fo-top3');
ok(!!top3 && !!idx.readSpaceRecord('file', 'sf-new'), '[core] the deletion of a folder that holds a file here is not taken — folder and file stay');
ok(!!top3 && Date.parse(top3.updatedAt) > Date.parse(deletedAt) && (sentTo.get(B.deviceId) ?? 0) >= 2,
  '[core] A signs the folder anew, newer than B\'s deletion, tells the house and hands B its snapshot (B gets folder and file back)');

const stampAfter = top3?.updatedAt;
sentTo.clear();
await idx.applyIncomingSpaceCloudIndex(removeMsg(proofTop3), env);
await wait(500);
ok(idx.readSpaceRecord('folder', 'fo-top3')?.updatedAt === stampAfter && (sentTo.get(B.deviceId) ?? 0) === 0,
  '[core] the same old deletion again changes nothing and signs nothing anew');

await idx.applyIncomingSpaceCloudIndex(removeMsg(proofEmpty), env);
ok(!idx.readSpaceRecord('folder', 'fo-leer'), '[core] an empty folder\'s deletion is taken as before');

// ── B again: its own note stands, A's renewed folder arrives ────────────────
const renewed = idx.readSpaceRecord('folder', 'fo-top3');
await become(B, 'Prüf-B');
idx.internalSaveSpaceRecord('folder', folder('fo-top3', before));
idx.internalRemoveSpaceRecord('folder', SPACE, 'fo-top3', Date.parse(deletedAt));
ok(!idx.readSpaceRecord('folder', 'fo-top3'), 'setup: on B the folder is gone with B\'s deletion note');
await idx.applyIncomingSpaceCloudIndex({ kind: 'space-cloud-index', op: 'update', space_id: SPACE, record_kind: 'folder', record: renewed, ts: renewed.updatedAt }, { spaceId: SPACE, senderDeviceId: A.deviceId });
ok(idx.readSpaceRecord('folder', 'fo-top3')?.updatedAt === renewed.updatedAt, '[core] B takes A\'s renewed folder over its own older deletion — both see the folder again');

// ── 3764v: B deletes while it has no line — the delete waits and goes again ─
sentTo.clear();
await idx.removeAndBroadcastSpaceRecord('folder', SPACE, 'fo-top3');
await wait(300);
const firstTries = sentTo.get(A.deviceId) ?? 0;
ok(idx.heldSendCount(A.deviceId) === 1, '[core] a deletion sent without a line is held for A, not dropped');
await idx.flushHeldSends();
ok((sentTo.get(A.deviceId) ?? 0) > firstTries && idx.heldSendCount(A.deviceId) === 1,
  '[core] the held deletion goes to A again once the line is back (and stays held while it still fails)');

console.log(failed ? `\n${failed} checks failed.` : '\nall checks passed.');
process.exit(failed ? 1 : 0);
