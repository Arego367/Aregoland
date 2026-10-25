// 2949 (tile 10 cloud audit) — smoke for the user-cloud index paths in the REAL
// `src/app/lib/cloud-api.ts` + `cloud-index-sync.ts`:
//
//   G)  a NEW version is a SIBLING object (`<fileId>.v-<id>`), never a child
//       of the file's own key (WebDAV/Nextcloud/own PC cannot hold a file and a
//       folder under one name); an EXISTING version record keeps resolving via
//       the key it stores (delete + restore use it unchanged).
//   I6) depth limit 32 on create and move (`max_depth_exceeded`), cycle refusal
//       on move (`move_cycle`), and a cycle that two devices create by moving
//       concurrently stays reachable and terminates every walk.
//   I1) a bookmark in the trash can be purged (no provider, no bytes).
//   I4) purge deletes the companion mirror image together with the content.
//   I7) folder delete drops the folder's provider chain + secrets.
//   I5) a folder without storage reports `adapter_unavailable`.
//   F6) the index reports "not applied" when the store refused the write.
//   restore of a trashed file whose folder is gone → `folder_gone`.
//
// Only the environment is faked: localStorage, a little DOM, and `fetch` as the
// storage counterpart (every request is recorded).
//
// Run:  npx tsx tests/cloud-tree-versions-2949.smoke.mjs

const store = new Map();
let refuseKey = null; // F6: setItem for this key throws (quota)
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => {
    if (k === refuseKey) { const e = new Error('quota'); e.name = 'QuotaExceededError'; throw e; }
    store.set(k, String(v));
  },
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
const net = [];
globalThis.fetch = async (url, init) => {
  net.push(`${init?.method ?? 'GET'} ${decodeURIComponent(String(url))}`);
  return { ok: true, status: 204, headers: new Headers(), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) };
};

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  expected: ${e}\n  got:      ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};
const errorOf = async (fn) => { try { await fn(); return null; } catch (err) { return err instanceof Error ? err.message : String(err); } };

const ME = 'devMe';
const ts = '2026-01-01T00:00:00.000Z';
store.set('aregoland_identity', JSON.stringify({ deviceId: ME, keyType: 'jwk', displayName: 'Ich', createdAt: ts }));

const api = await import('../src/app/lib/cloud-api.ts');
const idx = await import('../src/app/lib/cloud-index-sync.ts');
// 3642 (card 10): the cloud index and the folder view mode run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const SK = null; // signingKey: kept for call-site stability only
// Register the index pots as the app does at start — deletion notes are only
// written for registered pots.
idx.initCloudIndexSync();

const read = (key) => JSON.parse(store.get(key) ?? '[]');
const FOLDERS = 'aregoland_cloud_index_folders';
const FILES = 'aregoland_cloud_index_files';
const VERSIONS = 'aregoland_cloud_index_versions';
const PROVIDERS = 'aregoland_cloud_index_providers';
const SECRETS = 'aregoland_cloud_folder_secrets';

/** A top folder with a direct-capable S3 position 0 + its secret. */
function topWithS3(id) {
  store.set(FOLDERS, JSON.stringify([...read(FOLDERS),
    { id, name: id, parentFolderId: null, storageProvider: '', storageConfig: null, createdAt: 1, updatedAt: ts }]));
  store.set(PROVIDERS, JSON.stringify([...read(PROVIDERS),
    { id: `${id}:0`, provider: 'custom-s3', config: { endpoint: 'https://s3.example', bucket: 'eimer', region: 'eu' }, updatedAt: ts }]));
  store.set(SECRETS, JSON.stringify([...read(SECRETS),
    { id: `${id}:0`, folderId: id, position: 0, secrets: { accessKey: 'AK', secretKey: 'SK' }, updatedAt: ts }]));
}
function addFile(rec) {
  store.set(FILES, JSON.stringify([...read(FILES), {
    mimeType: 'image/jpeg', sizeBytes: 100, storageProvider: 'custom-s3', createdAt: 1700000000000, updatedAt: ts, ...rec,
  }]));
}

// ── G) version keys ──────────────────────────────────────────────────────────
topWithS3('top');
addFile({ id: 'f1', folderId: 'top', name: 'a.jpg', storageKey: `user-cloud/${ME}/f1` });
const seeded = api.seedFileVersionUploadLocally(ME, 'f1');
expect('G: new version key is a sibling <fileId>.v-<id>',
  seeded?.storage_key, `user-cloud/${ME}/f1.v-${seeded?.version_id}`);
expect('G: new version key is NOT below the file key', seeded?.storage_key.startsWith(`user-cloud/${ME}/f1/`), false);
expect('G: candidate carries the same key', seeded?.candidates[0]?.storage_key, seeded?.storage_key);

// An old record (pre-2949 child key) keeps resolving via the stored key.
store.set(VERSIONS, JSON.stringify([{
  id: 'vOld', fileId: 'f1', storageProvider: 'custom-s3', storageKey: `user-cloud/${ME}/f1/v-vOld`,
  mimeType: 'image/jpeg', sizeBytes: 90, createdAt: ts, archivedAt: ts, updatedAt: ts,
}]));
await api.restoreFileVersion(SK, ME, 'f1', 'vOld');
const f1 = read(FILES).find((f) => f.id === 'f1');
expect('G: restore points the file at the OLD stored key', f1.storageKey, `user-cloud/${ME}/f1/v-vOld`);
const archived = read(VERSIONS).filter((v) => v.fileId === 'f1');
expect('G: former current content archived under its own key', archived.map((v) => v.storageKey), [`user-cloud/${ME}/f1`]);
// 2996p: the restored content carries ITS upload time; the archived one its own.
expect('P: restore sets contentAt to the restored version\'s time', f1.contentAt, Date.parse(ts));
expect('P: archived former content keeps the file\'s first time', archived[0].createdAt, new Date(1700000000000).toISOString());
net.length = 0;
await api.deleteFileVersion(SK, ME, 'f1', archived[0].id);
expect('G: deleting the archived version deletes exactly its stored key',
  net.filter((l) => l.startsWith('DELETE')).map((l) => l.includes(`user-cloud/${ME}/f1?`) || l.endsWith(`user-cloud/${ME}/f1`)), [true]);

// commitFileVersion takes the new sibling key + the new companion.
await api.commitFileVersion(SK, ME, {
  file_id: 'f1', version_id: seeded.version_id, storage_key: seeded.storage_key,
  mime_type: 'image/jpeg', size_bytes: 120, storage_provider: 'custom-s3',
  preview_storage_key: `user-cloud/${ME}/pv1`, preview_provider: 'custom-s3',
});
const f1b = read(FILES).find((f) => f.id === 'f1');
expect('G: commit moves the file onto the sibling key', f1b.storageKey, seeded.storage_key);
expect('I3: commit replaces the companion of the file', f1b.previewStorageKey, `user-cloud/${ME}/pv1`);
expect('P: a new version stamps contentAt now', Math.abs(f1b.contentAt - Date.now()) < 60_000, true);
expect('P: the content it replaced is archived with ITS upload time (the restore), not the file\'s first',
  read(VERSIONS).filter((v) => v.fileId === 'f1').some((v) => v.createdAt === new Date(Date.parse(ts)).toISOString()), true);

// ── I4) purge deletes content + versions + companions ───────────────────────
await api.deleteFile(SK, ME, 'f1');
net.length = 0;
await api.purgeFile(SK, ME, 'f1');
const deleted = net.filter((l) => l.startsWith('DELETE')).join('\n');
expect('I4: purge deletes the current content', deleted.includes(seeded.storage_key), true);
expect('I4: purge deletes the companion', deleted.includes(`user-cloud/${ME}/pv1`), true);
expect('I4: purge deletes the archived version (old child key)', deleted.includes(`user-cloud/${ME}/f1/v-vOld`), true);
expect('I4: file record gone', read(FILES).some((f) => f.id === 'f1'), false);

// ── I1) bookmark purge ──────────────────────────────────────────────────────
addFile({ id: 'bm', folderId: 'top', name: 'link', storageProvider: '', storageKey: '', externalUrl: 'https://x.example', deletedAt: ts });
const trash = await api.emptyTrash(SK, ME);
expect('I1: bookmark in the trash is purged', { purged: trash.purged, failed: trash.failed, ids: trash.purgedIds }, { purged: 1, failed: 0, ids: ['bm'] });

// ── I6) depth limit, cycles ─────────────────────────────────────────────────
let parent = 'top';
for (let depth = 2; depth <= 32; depth++) {
  const f = await api.createFolder(SK, ME, `d${depth}`, parent);
  parent = f.id;
}
expect('I6: creating level 33 is refused', await errorOf(() => api.createFolder(SK, ME, 'd33', parent)), 'max_depth_exceeded');
const second = await api.createFolder(SK, ME, 'zweiter', null);
const child = await api.createFolder(SK, ME, 'kind', second.id);
expect('I6: moving a 2-level subtree under level 31 is refused',
  await errorOf(() => api.moveFolder(SK, ME, second.id, read(FOLDERS).find((f) => f.name === 'd31').id)), 'max_depth_exceeded');
expect('I6: moving a folder under level 30 works (30 + 2 = 32)',
  await errorOf(() => api.moveFolder(SK, ME, second.id, read(FOLDERS).find((f) => f.name === 'd30').id)), null);
expect('I6: moving a folder into its own child is refused', await errorOf(() => api.moveFolder(SK, ME, second.id, child.id)), 'move_cycle');
expect('I6: moving a folder into itself is refused', await errorOf(() => api.moveFolder(SK, ME, second.id, second.id)), 'move_cycle');

// A cycle as two devices would leave it after a concurrent move (A↔B).
store.set(FOLDERS, JSON.stringify([...read(FOLDERS),
  { id: 'cA', name: 'A', parentFolderId: 'cB', storageProvider: '', storageConfig: null, createdAt: 1, updatedAt: ts },
  { id: 'cB', name: 'B', parentFolderId: 'cA', storageProvider: '', storageConfig: null, createdAt: 1, updatedAt: ts },
]));
const tops = (await api.listFolders(ME, null)).map((f) => f.id);
expect('I6: cycle member with the smallest id becomes a top folder', tops.includes('cA') && !tops.includes('cB'), true);
expect('I6: the other member hangs below it', (await api.listFolders(ME, 'cA')).map((f) => f.id), ['cB']);
expect('I6: top-folder walk terminates in a cycle', api.topFolderIdLocal('cB'), 'cA');
expect('I6: a move inside the healed cycle is still checked', await errorOf(() => api.moveFolder(SK, ME, 'cA', 'cB')), 'move_cycle');

// ── I5) no storage → adapter_unavailable ────────────────────────────────────
const bare = await api.createFolder(SK, ME, 'ohne Speicher', null);
expect('I5: upload into a folder without storage', await errorOf(() => api.getUploadUrl(SK, ME, bare.id)), 'adapter_unavailable');
// A chain exists, but this device holds no secret for it.
store.set(PROVIDERS, JSON.stringify([...read(PROVIDERS),
  { id: `${bare.id}:0`, provider: 'custom-s3', config: { endpoint: 'https://s3.example', bucket: 'eimer', region: 'eu' }, updatedAt: ts }]));
expect('I5: chain without a secret here → upload_secret_missing', await errorOf(() => api.getUploadUrl(SK, ME, bare.id)), 'upload_secret_missing');

// ── I7) folder delete drops chain + secrets ─────────────────────────────────
topWithS3('weg');
addFile({ id: 'fw', folderId: 'weg', name: 'w.jpg', storageKey: `user-cloud/${ME}/fw`, previewStorageKey: `user-cloud/${ME}/pw`, previewProvider: 'custom-s3' });
net.length = 0;
await api.deleteFolder(SK, ME, 'weg');
expect('I7: folder gone', read(FOLDERS).some((f) => f.id === 'weg'), false);
expect('I7: provider chain gone', read(PROVIDERS).some((r) => r.id.startsWith('weg:')), false);
expect('I7: secrets gone', read(SECRETS).some((r) => r.id.startsWith('weg:')), false);
expect('I4: folder delete deletes the file AND its companion',
  ['fw', 'pw'].map((k) => net.some((l) => l.startsWith('DELETE') && l.includes(`user-cloud/${ME}/${k}`))), [true, true]);

// A folder whose bytes cannot be deleted (no secret on this device) stays.
store.set(FOLDERS, JSON.stringify([...read(FOLDERS),
  { id: 'ohne', name: 'ohne', parentFolderId: null, storageProvider: '', storageConfig: null, createdAt: 1, updatedAt: ts }]));
store.set(PROVIDERS, JSON.stringify([...read(PROVIDERS),
  { id: 'ohne:0', provider: 'custom-s3', config: { endpoint: 'https://s3.example', bucket: 'eimer', region: 'eu' }, updatedAt: ts }]));
addFile({ id: 'fo', folderId: 'ohne', name: 'o.jpg', storageKey: `user-cloud/${ME}/fo` });
let incomplete = null;
try { await api.deleteFolder(SK, ME, 'ohne'); } catch (err) { incomplete = err; }
expect('I7: without a secret the delete reports CloudFolderDeleteIncompleteError',
  incomplete instanceof api.CloudFolderDeleteIncompleteError && { remaining: incomplete.remaining, secretMissing: incomplete.secretMissing },
  { remaining: 1, secretMissing: true });
expect('I7: …and folder + file stay', [read(FOLDERS).some((f) => f.id === 'ohne'), read(FILES).some((f) => f.id === 'fo')], [true, true]);

// 2949aa: a former top folder moved under another top keeps its chain; a
// file two levels below it still finds the chain and its bytes go.
topWithS3('alt');
store.set(FOLDERS, JSON.stringify([
  ...read(FOLDERS).map((f) => (f.id === 'alt' ? { ...f, parentFolderId: 'neu' } : f)),
  { id: 'neu', name: 'neu', parentFolderId: null, storageProvider: '', storageConfig: null, createdAt: 1, updatedAt: ts },
  { id: 'alt-k', name: 'k', parentFolderId: 'alt', storageProvider: '', storageConfig: null, createdAt: 1, updatedAt: ts },
  { id: 'alt-kk', name: 'kk', parentFolderId: 'alt-k', storageProvider: '', storageConfig: null, createdAt: 1, updatedAt: ts },
]));
addFile({ id: 'fdeep', folderId: 'alt-kk', name: 'd.jpg', storageKey: `user-cloud/${ME}/fdeep` });
net.length = 0;
expect('2949aa: deep file under a moved former top folder is deleted', await errorOf(() => api.deleteFolder(SK, ME, 'neu')), null);
expect('2949aa: …its bytes went to the old chain', net.some((l) => l.startsWith('DELETE') && l.includes(`user-cloud/${ME}/fdeep`)), true);
expect('2949aa: …and the tree is gone', read(FOLDERS).some((f) => ['neu', 'alt', 'alt-k', 'alt-kk'].includes(f.id)), false);

// 2949aa: the provider left the chain after the upload — nobody can reach the
// bytes any more; the delete must not dead-end on "secret missing".
topWithS3('gewechselt');
addFile({ id: 'fgone', folderId: 'gewechselt', name: 'g.jpg', storageKey: `user-cloud/${ME}/fgone`, storageProvider: 'webdav' });
expect('2949aa: file of a provider no longer in the chain does not block the delete',
  await errorOf(() => api.deleteFolder(SK, ME, 'gewechselt')), null);
expect('2949aa: …folder and file are gone',
  [read(FOLDERS).some((f) => f.id === 'gewechselt'), read(FILES).some((f) => f.id === 'fgone')], [false, false]);

// ── restore into a deleted folder ───────────────────────────────────────────
addFile({ id: 'fx', folderId: 'gibtsnicht', name: 'x.jpg', storageKey: `user-cloud/${ME}/fx`, deletedAt: ts });
expect('restore: folder_gone is produced', await errorOf(() => api.restoreFile(SK, ME, 'fx')), 'folder_gone');

// ── F6) honest "applied" ────────────────────────────────────────────────────
const rec = { id: 'f6', updatedAt: new Date().toISOString(), folderId: 'top', name: 'f6', mimeType: 'x', sizeBytes: 1, storageProvider: 'custom-s3', storageKey: 'k', createdAt: 1 };
expect('F6: a stored write reports applied', idx.internalSaveRecord('file', rec), true);
refuseKey = FILES;
expect('F6: a refused write reports NOT applied',
  idx.internalSaveRecord('file', { ...rec, name: 'f6b', updatedAt: new Date(Date.now() + 1000).toISOString() }), false);
expect('F6: a refused remove reports NOT removed', idx.internalRemoveRecord('file', 'f6'), false);
refuseKey = null;

// ── offline device must not resurrect a purged file ─────────────────────────
idx.removeAndBroadcastRecord('file', 'f6');
const late = { ...rec, name: 'late edit', updatedAt: new Date(Date.now() + 60_000).toISOString() };
expect('LOW: a later edit of a purged file is not taken back in', idx.internalSaveRecord('file', late), false);

if (failed) { console.error('\nFAILED'); process.exit(1); }
console.log('\nall green');
process.exit(0);
