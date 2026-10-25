// 2912w — the house cloud deletes BYTES before records (card 10.16/10.7, P5).
// Real `src/app/lib/space-cloud-api.ts` + `space-cloud-index-sync.ts`; only
// localStorage, a little DOM and `fetch` (the house's S3, every request
// recorded) are faked — harness like cloud-tree-versions-2949.
//
//   D1) a member device WITHOUT the house storage deletes a folder: nothing is
//       deleted, every record stays, the reason is `purge_secret_missing`.
//   D2) the bridge device (storage secret here) deletes the same folder: the
//       bytes of every file in the subtree (trashed ones and versions too) go to
//       the provider as DELETE, then folders and files leave the index.
//   D3) a key another file still points at is not deleted.
//   D4) a provider without a byte path: the folder stays (`unsupported_provider`).
//   R1) accepting a delete request on a member device: refused before anything
//       is written — the request stays pending, the file stays.
//   R2) the same accept on the bridge: the bytes go first, then the decision
//       and the record.
//   R3) reject needs no bytes and works anywhere.
//
// Run:  npx tsx tests/space-cloud-delete-bytes-2912w.smoke.mjs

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
  if (a !== e) { console.error(`X ${label}\n  expected: ${e}\n  got:      ${a}`); failed = true; }
  else console.log(`OK ${label}`);
};
const errorOf = async (fn) => { try { await fn(); return null; } catch (err) { return err instanceof Error ? err.message : String(err); } };

const ME = 'devBridge';
const SPACE = 'space-2912w';
const ts = '2026-01-01T00:00:00.000Z';
store.set('aregoland_identity', JSON.stringify({ deviceId: ME, keyType: 'jwk', displayName: 'Ich', createdAt: ts }));

// 3835j (card 10): the storage rules run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const api = await import('../src/app/lib/space-cloud-api.ts');
const SK = null;

const FOLDERS = 'aregoland_space_index_folders';
const FILES = 'aregoland_space_index_files';
const VERSIONS = 'aregoland_space_index_versions';
const REQUESTS = 'aregoland_space_index_delete_requests';
const SECRETS = 'aregoland_space_cloud_folder_secrets';
const read = (key) => JSON.parse(store.get(key) ?? '[]');
const ids = (key) => read(key).map((r) => r.id).sort();
const deleted = () => net.filter((l) => l.startsWith('DELETE')).map((l) => l.split('?')[0].replace(/^DELETE https:\/\/[^/]+\/[^/]+\//, '')).sort();

function folder(id, parent) {
  return { spaceId: SPACE, id, updatedAt: ts, parentFolderId: parent, name: id, createdByDeviceId: ME, createdAt: ts };
}
function file(id, folderId, extra = {}) {
  return { spaceId: SPACE, id, updatedAt: ts, folderId, name: `${id}.txt`, storageProvider: 'custom-s3', storageKey: `space-cloud/${SPACE}/${id}`,
    mimeType: 'text/plain', sizeBytes: 1, createdByDeviceId: ME, createdAt: ts, deletedAt: null, ...extra };
}
function version(id, fileId, key) {
  return { spaceId: SPACE, id, updatedAt: ts, fileId, storageProvider: 'custom-s3', storageKey: key, mimeType: 'text/plain', sizeBytes: 1,
    mlsEpoch: null, folderKeyId: null, createdByDeviceId: ME, createdAt: ts, archivedAt: ts };
}
function secret(folderId) {
  return { id: `${SPACE}:${folderId}:0`, spaceId: SPACE, folderId, position: 0, provider: 'custom-s3',
    secrets: { secretKey: 'SK' }, config: { endpoint: 'https://s3.example', bucket: 'eimer', region: 'eu', accessKey: 'AK' }, updatedAt: ts };
}
function seedTree() {
  store.set(FOLDERS, JSON.stringify([folder('F', null), folder('G', 'F')]));
  store.set(FILES, JSON.stringify([
    file('f1', 'F'),
    file('f2', 'G', { deletedAt: ts }), // in the trash — goes too
    file('other', 'OUT'),               // outside the subtree
  ]));
  store.set(VERSIONS, JSON.stringify([
    version('v1', 'f1', `space-cloud/${SPACE}/f1/v-v1`),
    version('vShared', 'other', `space-cloud/${SPACE}/f2`), // D3: another file still uses f2's key
  ]));
}

// D1 — member without the storage
seedTree();
store.set(SECRETS, '[]');
net.length = 0;
let err = null;
try { await api.deleteSpaceFolder(SK, ME, SPACE, 'F'); } catch (e) { err = e; }
expect('D1: refused with the reason', err?.message, 'purge_secret_missing');
expect('D1: …and counts the files left', err?.remaining, 2);
expect('D1: no byte request went out', deleted(), []);
expect('D1: folders stay', ids(FOLDERS), ['F', 'G']);
expect('D1: files stay', ids(FILES), ['f1', 'f2', 'other']);

// D2 + D3 — the bridge
seedTree();
store.set(SECRETS, JSON.stringify([secret('F'), secret('G')]));
net.length = 0;
expect('D2: the bridge deletes the folder', await errorOf(() => api.deleteSpaceFolder(SK, ME, SPACE, 'F')), null);
expect('D2/D3: bytes of content, version and trashed file — not the shared key', deleted(),
  [`space-cloud/${SPACE}/f1`, `space-cloud/${SPACE}/f1/v-v1`].sort());
expect('D2: folders gone', ids(FOLDERS), []);
expect('D2: files of the subtree gone, the outside file stays', ids(FILES), ['other']);
expect('D2: the version of f1 gone, the shared one stays', ids(VERSIONS), ['vShared']);

// D4 — provider without a byte path
store.set(FOLDERS, JSON.stringify([folder('H', null)]));
store.set(FILES, JSON.stringify([file('od', 'H', { storageProvider: 'onedrive' })]));
store.set(VERSIONS, '[]');
expect('D4: refused for the provider', await errorOf(() => api.deleteSpaceFolder(SK, ME, SPACE, 'H')), 'unsupported_provider:onedrive');
expect('D4: folder and file stay', [ids(FOLDERS), ids(FILES)], [['H'], ['od']]);

// R1–R3 — delete requests
function seedRequest(id) {
  store.set(FOLDERS, JSON.stringify([folder('F', null)]));
  store.set(FILES, JSON.stringify([file('rf', 'F')]));
  store.set(VERSIONS, '[]');
  store.set(REQUESTS, JSON.stringify([{ spaceId: SPACE, id, updatedAt: ts, spaceFileId: 'rf', requestedByDeviceId: 'devM',
    reason: 'bitte', status: 'pending', decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: ts }]));
}
const requestStatus = (id) => read(REQUESTS).find((r) => r.id === id)?.status;

seedRequest('req1');
store.set(SECRETS, '[]');
net.length = 0;
expect('R1: accept on a member device is refused', await errorOf(() => api.decideSpaceCloudFileDeleteRequest(ME, SPACE, 'req1', 'accept', '')), 'purge_secret_missing');
expect('R1: the request stays open', requestStatus('req1'), 'pending');
expect('R1: the file stays, nothing deleted', [ids(FILES), deleted()], [['rf'], []]);

store.set(SECRETS, JSON.stringify([secret('F')]));
net.length = 0;
expect('R2: accept on the bridge', await errorOf(() => api.decideSpaceCloudFileDeleteRequest(ME, SPACE, 'req1', 'accept', '')), null);
expect('R2: bytes first, then the record', [deleted(), ids(FILES)], [[`space-cloud/${SPACE}/rf`], []]);
expect('R2: the request is accepted', requestStatus('req1'), 'accepted');

seedRequest('req2');
store.set(SECRETS, '[]');
net.length = 0;
expect('R3: reject works without the storage', await errorOf(() => api.decideSpaceCloudFileDeleteRequest(ME, SPACE, 'req2', 'reject', 'nein')), null);
expect('R3: rejected, file stays, nothing deleted', [requestStatus('req2'), ids(FILES), deleted()], ['rejected', ['rf'], []]);

if (failed) { console.error('\nRED'); process.exit(1); }
console.log('\nall green');
