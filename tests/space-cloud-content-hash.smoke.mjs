// 3642af — the storage provider cannot swap house cloud bodies any more.
//
// Bodies from before 2957 (SFv1 / SCv1) carry no AAD: the storage provider
// could move one onto another record under the same key, and it opened there.
// And any form could be served as an OLDER version of the same file. Since
// 3642af the house file record carries `contentHash` (SHA-256 of the plain
// content), signed with the record; `decryptSpaceFileBlob` refuses a body
// whose content does not hash to it.
//
//  1. Folder-key path: an old SFv1 body moved onto another record is refused;
//     its own record's body opens.
//  2. MLS path: the same for an old SCv1 body.
//  3. An older version (any form) served as the current body is refused.
//  4. A record from before 3642af (no hash) still reads its old body — the
//     first device with write rights records the hash then (space-cloud-content-at
//     smoke, C5).
//
// Measured mutant (space-cloud-crypto.ts): the hash comparison in
// decryptSpaceFileBlob removed -> red (1, 2, 3).
//
// Run: npx tsx tests/space-cloud-content-hash.smoke.mjs


// ── Browser shims before the module import ──────────────────────────────────
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = {
  // 3901s: a real window has `crypto` — the core's MLS module draws its
  // randomness through it once a `window` exists (openmls' `js` feature).
  crypto: globalThis.crypto,
  location: { protocol: 'https:', host: 'localhost', origin: 'https://localhost' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

// Minimal in-memory IndexedDB: what the MLS group store, the exporter cache and
// the folder-key cache use (keyPath stores, get/put/delete/getAll/getAllKeys,
// indexes with getAll/getAllKeys). Each request answers in a microtask, the
// transaction completes after its requests.
function fakeIndexedDb() {
  const dbs = new Map();
  const req = (fn, tx) => {
    const r = { onsuccess: null, onerror: null, result: undefined, error: null };
    tx.pending++;
    queueMicrotask(() => {
      try { r.result = fn(); r.onsuccess?.({ target: r }); }
      catch (e) { r.error = e; r.onerror?.({ target: r }); }
      tx.pending--;
      tx.maybeDone();
    });
    return r;
  };
  const makeStore = (def, tx) => {
    const keyOf = (v, k) => (def.keyPath ? v[def.keyPath] : k);
    const api = {
      get: (k) => req(() => structuredClone(def.rows.get(k)), tx),
      put: (v, k) => req(() => { def.rows.set(keyOf(v, k), structuredClone(v)); return keyOf(v, k); }, tx),
      add: (v, k) => api.put(v, k),
      delete: (k) => req(() => { def.rows.delete(k); }, tx),
      clear: () => req(() => { def.rows.clear(); }, tx),
      getAll: () => req(() => [...def.rows.values()].map((v) => structuredClone(v)), tx),
      getAllKeys: () => req(() => [...def.rows.keys()], tx),
      count: () => req(() => def.rows.size, tx),
      createIndex: (name, keyPath) => { def.indexes.set(name, keyPath); return {}; },
      index: (name) => {
        const path = def.indexes.get(name);
        const match = () => [...def.rows.entries()];
        return {
          getAll: (v) => req(() => match().filter(([, row]) => v === undefined || row[path] === v).map(([, row]) => structuredClone(row)), tx),
          getAllKeys: (v) => req(() => match().filter(([, row]) => v === undefined || row[path] === v).map(([k]) => k), tx),
        };
      },
      get keyPath() { return def.keyPath ?? null; },
      get indexNames() { return { contains: (n) => def.indexes.has(n) }; },
    };
    return api;
  };
  const makeDb = (state) => ({
    objectStoreNames: { contains: (n) => state.stores.has(n) },
    createObjectStore: (name, opts = {}) => {
      const def = { keyPath: opts.keyPath, rows: new Map(), indexes: new Map() };
      state.stores.set(name, def);
      return makeStore(def, { pending: 0, maybeDone: () => {} });
    },
    transaction: () => {
      const tx = {
        pending: 0, done: false, oncomplete: null, onerror: null, onabort: null,
        maybeDone() {
          queueMicrotask(() => {
            if (tx.pending === 0 && !tx.done) { tx.done = true; tx.oncomplete?.(); }
          });
        },
        objectStore: (n) => makeStore(state.stores.get(n), tx),
      };
      tx.maybeDone();
      return tx;
    },
    close: () => {},
    onversionchange: null,
  });
  return {
    open: (name, version = 1) => {
      const r = { onsuccess: null, onerror: null, onupgradeneeded: null, onblocked: null, result: null };
      queueMicrotask(() => {
        let state = dbs.get(name);
        const upgrade = !state || version > state.version;
        if (!state) { state = { version, stores: new Map() }; dbs.set(name, state); }
        r.result = makeDb(state);
        if (upgrade) {
          state.version = version;
          r.transaction = { objectStore: (n) => makeStore(state.stores.get(n), { pending: 0, maybeDone: () => {} }) };
          r.onupgradeneeded?.({ target: r, oldVersion: 0, newVersion: version });
        }
        r.onsuccess?.({ target: r });
      });
      return r;
    },
  };
}
globalThis.indexedDB = fakeIndexedDb();

const crypt = await import('../src/app/lib/space-cloud-crypto.ts');
const { resolveUploadEncryption, decryptSpaceFileBlob, spaceContentHash } = crypt;
const { generateFolderKey, encryptFileWithFolderKey } =
  await import('../src/app/lib/space-cloud-folder-key.ts');
const { cacheFolderKey } = await import('../src/app/lib/space-cloud-folder-key-cache.ts');
const { saveMlsGroupRecord } = await import('../src/app/lib/mls/group-store.ts');
const { cacheEpochSecret } = await import('../src/app/lib/mls/cloud-exporter-cache.ts');
const { getMlsRegistrationId } = await import('../src/app/lib/mls/index.ts');
const { mlsCore } = await import('../src/app/lib/mls/group-manager.ts');
const { DEFAULT_MLS_CIPHERSUITE_NAME } = await import('../src/app/lib/mls/ciphersuite.ts');

let failures = 0;
function ok(cond, label) {
  if (cond) console.log(`✓ ${label}`);
  else { failures++; console.error(`✗ ${label}`); }
}

async function fails(p) {
  try { await p; return false; } catch { return true; }
}
const text = async (blob) => new TextDecoder().decode(await blob.arrayBuffer());
const enc = (s) => new TextEncoder().encode(s).buffer;
const A = enc('Protokoll der Sitzung vom Mai');
const B = enc('Kassenbericht 2026');
const A_NEW = enc('Protokoll der Sitzung vom Mai, korrigiert');
const hA = await spaceContentHash(A);
const hB = await spaceContentHash(B);
const hAnew = await spaceContentHash(A_NEW);
ok(/^[0-9a-f]{64}$/.test(hA) && hA !== hB, 'the content hash is SHA-256 hex and tells contents apart');

// ── 1. folder-key path ──────────────────────────────────────────────────────
const SMALL = 'space-small-3642af';
const FOLDER = 'folder-a';
const fk = generateFolderKey();
await cacheFolderKey({ spaceId: SMALL, folderId: FOLDER, folderKey: fk, setBy: 'AC-0000', setAt: '2026-10-05T10:00:00.000Z' });
const oldA = await encryptFileWithFolderKey(fk, A);
const oldB = await encryptFileWithFolderKey(fk, B);
const dl = (raw, fileId, contentHash) => decryptSpaceFileBlob({
  spaceId: SMALL, folderId: FOLDER, fileId, folderKeyId: fk.keyId, mlsEpoch: null, contentHash,
  mimeType: 'text/plain', raw,
});
ok(await text(await dl(oldB, 'file-b', hB)) === 'Kassenbericht 2026', 'an old SFv1 body opens under its own record');
ok(await fails(dl(oldA, 'file-b', hB)), 'an old SFv1 body moved onto another record is refused');

// ── 2. MLS path ─────────────────────────────────────────────────────────────
const BIG = 'space-big-3642af';
const registrationId = await getMlsRegistrationId(BIG);
await saveMlsGroupRecord({ spaceId: BIG, registrationId, epoch: 3, encodedState: '', encodedKeyPackage: '', memberCount: 40 });
const exporterSecret = crypto.getRandomValues(new Uint8Array(32));
await cacheEpochSecret({ spaceId: BIG, epoch: 3, exporterSecret, ciphersuiteName: DEFAULT_MLS_CIPHERSUITE_NAME });
// 3901s: MLS-Exporter on the core's MLS module (equal to ts-mls' — vector mls-legacy.json `cloud`).
const rawKey = (await mlsCore()).mls_exporter(exporterSecret, 'aregoland/space-cloud/file-key/v1',
  new TextEncoder().encode(`space=${BIG}|epoch=3`), 32);
const aesKey = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const scv1 = async (plain) => {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plain));
  return new Blob([new Uint8Array([0x53, 0x43, 0x76, 0x31]), iv, ct]);
};
const scA = await scv1(A);
const scB = await scv1(B);
const dlBig = (raw, fileId, contentHash) => decryptSpaceFileBlob({
  spaceId: BIG, folderId: FOLDER, fileId, folderKeyId: null, mlsEpoch: 3, contentHash,
  mimeType: 'text/plain', raw,
});
ok(await text(await dlBig(scB, 'file-b', hB)) === 'Kassenbericht 2026', 'an old SCv1 body opens under its own record');
ok(await fails(dlBig(scA, 'file-b', hB)), 'an old SCv1 body moved onto another record is refused');

// ── 3. an older version served as the current body ──────────────────────────
const encNew = await resolveUploadEncryption({
  spaceId: SMALL, folderId: FOLDER, fileId: 'file-a', plaintext: A_NEW,
  founderDeviceId: 'AC-0000', recipientDeviceIds: [], canDistribute: false,
});
ok(await text(await dl(encNew.body, 'file-a', hAnew)) === 'Protokoll der Sitzung vom Mai, korrigiert', 'the current bound body opens under its hash');
ok(await fails(dl(oldA, 'file-a', hAnew)), 'the old version of the same file served as current is refused');
const encOldBound = await resolveUploadEncryption({
  spaceId: SMALL, folderId: FOLDER, fileId: 'file-a', plaintext: A,
  founderDeviceId: 'AC-0000', recipientDeviceIds: [], canDistribute: false,
});
ok(await fails(dl(encOldBound.body, 'file-a', hAnew)), 'an older BOUND version of the same file served as current is refused');

// ── 4. a record from before 3642af ──────────────────────────────────────────
ok(await text(await dl(oldA, 'file-a', null)) === 'Protokoll der Sitzung vom Mai', 'a record without a hash still reads its old body');

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nAll checks passed.');
