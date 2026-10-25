// 2912w — the retention rule of the user cloud (card 10.17) is enforced on the
// device: the server did it until A6b, after that old versions piled up at the
// provider forever. Real `src/app/lib/cloud-api.ts` + `cloud-index-sync.ts`;
// only localStorage, a little DOM and `fetch` (the S3 counterpart, every
// request recorded) are faked — harness as in cloud-tree-versions-2949.
//
//   R1) per-file rule `count` 1: setting it deletes all but the newest old
//       version — bytes at the provider first, then the record.
//   R2) a key the current content still points at is not deleted (the record
//       goes, the object stays).
//   R3) a version whose bytes cannot be deleted (no secret on this device)
//       keeps its record — no orphaned bytes, tried again at the next write.
//   R4) `days`: only versions archived longer ago than X days go.
//   R5) the cloud default applies on save to every file without its own rule.
//   R6) `all` deletes nothing.
//
// Run:  npx tsx tests/cloud-retention-2912w.smoke.mjs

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

const ME = 'devMe';
const ts = '2026-01-01T00:00:00.000Z';
store.set('aregoland_identity', JSON.stringify({ deviceId: ME, keyType: 'jwk', displayName: 'Ich', createdAt: ts }));

const api = await import('../src/app/lib/cloud-api.ts');
const idx = await import('../src/app/lib/cloud-index-sync.ts');
// 3642 (card 10): the cloud index and the folder view mode run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const SK = null;
idx.initCloudIndexSync();

const read = (key) => JSON.parse(store.get(key) ?? '[]');
const FOLDERS = 'aregoland_cloud_index_folders';
const FILES = 'aregoland_cloud_index_files';
const VERSIONS = 'aregoland_cloud_index_versions';
const PROVIDERS = 'aregoland_cloud_index_providers';
const SECRETS = 'aregoland_cloud_folder_secrets';

function top(id, withSecret) {
  store.set(FOLDERS, JSON.stringify([...read(FOLDERS),
    { id, name: id, parentFolderId: null, storageProvider: '', storageConfig: null, createdAt: 1, updatedAt: ts }]));
  store.set(PROVIDERS, JSON.stringify([...read(PROVIDERS),
    { id: `${id}:0`, provider: 'custom-s3', config: { endpoint: 'https://s3.example', bucket: 'eimer', region: 'eu' }, updatedAt: ts }]));
  if (withSecret) {
    store.set(SECRETS, JSON.stringify([...read(SECRETS),
      { id: `${id}:0`, folderId: id, position: 0, secrets: { accessKey: 'AK', secretKey: 'SK' }, updatedAt: ts }]));
  }
}
function addFile(id, folderId) {
  store.set(FILES, JSON.stringify([...read(FILES), {
    id, folderId, name: `${id}.jpg`, storageKey: `user-cloud/${ME}/${id}`, mimeType: 'image/jpeg', sizeBytes: 100,
    storageProvider: 'custom-s3', createdAt: 1700000000000, updatedAt: ts,
  }]));
}
const DAY = 24 * 60 * 60 * 1000;
function addVersion(fileId, vid, ageDays, key = `user-cloud/${ME}/${fileId}.v-${vid}`) {
  store.set(VERSIONS, JSON.stringify([...read(VERSIONS), {
    id: vid, fileId, storageProvider: 'custom-s3', storageKey: key, mimeType: 'image/jpeg', sizeBytes: 90,
    createdAt: ts, archivedAt: new Date(Date.now() - ageDays * DAY).toISOString(), updatedAt: ts,
  }]));
}
const versionsOf = (fileId) => read(VERSIONS).filter((v) => v.fileId === fileId).map((v) => v.id).sort();
const deleted = () => net.filter((l) => l.startsWith('DELETE')).map((l) => l.split('?')[0].split('/').pop());

// R1 + R2
top('top', true);
addFile('f1', 'top');
addVersion('f1', 'v1', 1);
addVersion('f1', 'v2', 2);
addVersion('f1', 'v3', 3);
addVersion('f1', 'v4', 4, `user-cloud/${ME}/f1`); // same object as the current content
net.length = 0;
await api.setFileRetention(SK, ME, 'f1', 'count', 1);
expect('R1: count 1 keeps the newest old version only', versionsOf('f1'), ['v1']);
expect('R1/R2: bytes of v2, v3 deleted — not the key the current content uses', deleted().sort(), ['f1.v-v2', 'f1.v-v3']);

// R3
top('nosecret', false);
addFile('f2', 'nosecret');
addVersion('f2', 'w1', 1);
addVersion('f2', 'w2', 2);
net.length = 0;
await api.setFileRetention(SK, ME, 'f2', 'count', 1);
expect('R3: without the storage secret the record stays (no orphaned bytes)', versionsOf('f2'), ['w1', 'w2']);

// R4
addFile('f3', 'top');
addVersion('f3', 'd1', 1);
addVersion('f3', 'd10', 10);
addVersion('f3', 'd40', 40);
net.length = 0;
await api.setFileRetention(SK, ME, 'f3', 'days', 7);
expect('R4: days 7 drops what was archived 10 and 40 days ago', versionsOf('f3'), ['d1']);
expect('R4: …with its bytes', deleted().sort(), ['f3.v-d10', 'f3.v-d40']);

// R6
addFile('f5', 'top');
addVersion('f5', 'a1', 1);
addVersion('f5', 'a2', 300);
await api.setFileRetention(SK, ME, 'f5', 'all', null);
expect('R6: all keeps every version', versionsOf('f5'), ['a1', 'a2']);
await api.setFileRetention(SK, ME, 'f5', null, null);

// R5
addFile('f4', 'top');
addVersion('f4', 'x1', 1);
addVersion('f4', 'x2', 2);
addVersion('f4', 'x3', 3);
await api.setCloudSettings(SK, ME, 'count', 2);
expect('R5: the default applies on save to a file without its own rule', versionsOf('f4'), ['x1', 'x2']);
expect('R5: …and to the other one without a rule', versionsOf('f5'), ['a1', 'a2']);
expect('R5: a file with its own rule keeps it (count 1)', versionsOf('f1'), ['v1']);

if (failed) { console.error('\nRED'); process.exit(1); }
console.log('\nall green');
