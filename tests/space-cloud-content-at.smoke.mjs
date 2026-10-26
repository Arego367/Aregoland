// 3041m (Tages-Review 3040, T6; commit ad4ffc45, 2996p) — the house cloud
// keeps WHEN the current content of a file was uploaded (`contentAt`), apart
// from when the file was first made (`createdAt`). The user cloud has its test
// (cloud-tree-versions-2949); the house cloud had none.
// Real `src/app/lib/space-cloud-api.ts` + `space-cloud-index-sync.ts`; only
// localStorage, a little DOM and `fetch` are faked (harness of
// space-cloud-delete-bytes-2912w).
//
//   C1) a new version stamps the file's contentAt now; the content it
//       replaced is archived with the file's first time (no contentAt yet).
//   C2) the next version archives the content it replaces with ITS upload
//       time (C1's contentAt), not the file's first time.
//   C3) restoring a version gives the file that version's upload time; the
//       content it replaces is archived with its own upload time.
//   C4) the API object carries `content_at` (null while never replaced).
//   C5) 3642af — the content hash travels with the content: an old body gets
//       it recorded once (`recordSpaceFileContentHash`: only while the record
//       has none, only for the body that was read, only a SHA-256 hex); a new
//       version sets its own; archiving and restoring carry it with the body,
//       and a version from before it restores without one.
//
// Run:  npx tsx tests/space-cloud-content-at.smoke.mjs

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
globalThis.fetch = async () => ({ ok: true, status: 204, headers: new Headers(), json: async () => ({}), text: async () => '', arrayBuffer: async () => new ArrayBuffer(0) });

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) { console.error(`X ${label}\n  expected: ${e}\n  got:      ${a}`); failed = true; }
  else console.log(`OK ${label}`);
};

const ME = 'devMember';
const SPACE = 'space-3041m';
const FIRST = '2026-01-01T00:00:00.000Z';
store.set('aregoland_identity', JSON.stringify({ deviceId: ME, keyType: 'jwk', displayName: 'Ich', createdAt: FIRST }));

const api = await import('../src/app/lib/space-cloud-api.ts');
// 3835cq: the house index is the core's (cards module); in the app the house
// cloud screen opens only once it stands.
await (await import('../src/app/lib/core/app-core.ts')).whenCards();
const SK = null;

const FILES = 'aregoland_space_index_files';
const VERSIONS = 'aregoland_space_index_versions';
const read = (key) => JSON.parse(store.get(key) ?? '[]');
const fileNow = () => read(FILES).find((f) => f.id === 'f1');
const versionsBy = (key) => read(VERSIONS).filter((v) => v.fileId === 'f1' && v.storageKey === key);
const recent = (iso) => Math.abs(Date.parse(iso) - Date.now()) < 60_000;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

store.set(FILES, JSON.stringify([{
  spaceId: SPACE, id: 'f1', updatedAt: FIRST, folderId: 'F', name: 'f1.txt', storageProvider: 'custom-s3',
  storageKey: 'k1', mimeType: 'text/plain', sizeBytes: 1, createdByDeviceId: ME, createdAt: FIRST, deletedAt: null,
}]));
store.set(VERSIONS, '[]');
const commit = (key) => api.commitSpaceFileVersion(SK, ME, SPACE, {
  file_id: 'f1', version_id: `v-${key}`, storage_key: key, mime_type: 'text/plain', size_bytes: 2, storage_provider: 'custom-s3',
});

// C1
const c1 = await commit('k2');
const at1 = fileNow().contentAt;
expect('C1: a new version stamps contentAt now', !!at1 && recent(at1), true);
expect('C1: the file keeps its first time', fileNow().createdAt, FIRST);
expect('C1: the replaced content (never replaced before) is archived with the file\'s first time', versionsBy('k1').map((v) => v.createdAt), [FIRST]);
expect('C4: the API object carries content_at', c1.content_at, at1);

// C2
await sleep(20);
await commit('k3');
const at2 = fileNow().contentAt;
expect('C2: the next version stamps a newer contentAt', Date.parse(at2) > Date.parse(at1), true);
expect('C2: the content it replaced is archived with ITS upload time, not the file\'s first', versionsBy('k2').map((v) => v.createdAt), [at1]);

// C3
const v1 = versionsBy('k1')[0];
await sleep(20);
const r = await api.restoreSpaceFileVersion(SK, ME, SPACE, 'f1', v1.id);
expect('C3: restore gives the file the restored version\'s upload time', fileNow().contentAt, FIRST);
expect('C3: … and its content', fileNow().storageKey, 'k1');
expect('C3: the content it replaced is archived with its own upload time', versionsBy('k3').map((v) => v.createdAt), [at2]);
expect('C3: the restored version leaves the version list', versionsBy('k1').length, 0);
expect('C4: the restored file reports its content_at', r.content_at, FIRST);

// C5 (3642af)
const H1 = '1'.repeat(64), H4 = '4'.repeat(64);
expect('C5: no hash is recorded for a body the record no longer points at', api.recordSpaceFileContentHash('f1', 'k3', H1), false);
expect('C5: a malformed hash is not recorded', api.recordSpaceFileContentHash('f1', 'k1', 'XYZ'), false);
expect('C5: the hash of the current old body is recorded', api.recordSpaceFileContentHash('f1', 'k1', H1), true);
expect('C5: … on the record', fileNow().contentHash, H1);
expect('C5: a second hash does not overwrite the first', api.recordSpaceFileContentHash('f1', 'k1', H4), false);
const c5 = await api.commitSpaceFileVersion(SK, ME, SPACE, {
  file_id: 'f1', version_id: 'v-k4', storage_key: 'k4', mime_type: 'text/plain', size_bytes: 2, storage_provider: 'custom-s3', content_hash: H4,
});
expect('C5: a new version sets its own hash', fileNow().contentHash, H4);
expect('C5: the API object carries content_hash', c5.content_hash, H4);
expect('C5: the archived body keeps its hash', versionsBy('k1').map((v) => v.contentHash), [H1]);
await api.restoreSpaceFileVersion(SK, ME, SPACE, 'f1', versionsBy('k1')[0].id);
expect('C5: restoring brings the version\'s hash back', fileNow().contentHash, H1);
expect('C5: the body it replaced is archived with its hash', versionsBy('k4').map((v) => v.contentHash), [H4]);
await api.restoreSpaceFileVersion(SK, ME, SPACE, 'f1', versionsBy('k3')[0].id);
expect('C5: a version from before 3642af restores without a hash (bound again on its next read)', fileNow().contentHash ?? null, null);

console.log(failed ? '\nFAILED' : '\nall space cloud contentAt checks passed');
process.exit(failed ? 1 : 0);
