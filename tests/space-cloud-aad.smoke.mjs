// 2957 D2 — house cloud ciphertexts are bound to their place (AES-GCM AAD).
//
// Until 2957 the house cloud bodies (SCv1 / SFv1) and names (enc:sn1 / enc:fn1)
// carried no additional data: a ciphertext copied under another file, folder or
// house opened there just as well. New ciphertexts are written in marked forms
// (SCv2 / SFv2 / enc:sn2 / enc:fn2) whose AAD binds space, folder and record id.
//
//  1. Folder-key path: a new upload is SFv2, round-trips with the right ids,
//     and fails under another file id, folder or house.
//  2. MLS path: a new upload is SCv2, round-trips, and fails under other ids.
//  3. Old SFv1 / SCv1 bodies (no AAD) still decrypt.
//  4. Names: enc:sn2 round-trips and fails on another record; old enc:sn1 and
//     enc:fn1 names still decrypt; a bound enc:fn2 name fails on another record.
//  5. A blob with a v2 magic but no markers on the record is not handed out as
//     legacy plaintext.
//
// Run: npx tsx tests/space-cloud-aad.smoke.mjs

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
const { resolveUploadEncryption, decryptSpaceFileBlob, encryptSpaceCloudName, decryptSpaceCloudName } = crypt;
const { generateFolderKey, encryptFileWithFolderKey, encryptNameWithFolderKey, SPACE_NAME_FOLDER_ID } =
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
const magicOf = async (blob) => new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 4));

const PLAIN = new TextEncoder().encode('Hausordnung, Fassung 3').buffer;
const SMALL = 'space-small-2957';
const BIG = 'space-big-2957';
const FOLDER = 'folder-a';
const OTHER_FOLDER = 'folder-b';

// ── 1. folder-key path (small house) ────────────────────────────────────────
const fk = generateFolderKey();
await cacheFolderKey({ spaceId: SMALL, folderId: FOLDER, folderKey: fk, setBy: 'AC-0000', setAt: '2026-10-05T10:00:00.000Z' });
await cacheFolderKey({ spaceId: SMALL, folderId: OTHER_FOLDER, folderKey: fk, setBy: 'AC-0000', setAt: '2026-10-05T10:00:00.000Z' });
const encSmall = await resolveUploadEncryption({
  spaceId: SMALL, folderId: FOLDER, fileId: 'file-1', plaintext: PLAIN,
  founderDeviceId: 'AC-0000', recipientDeviceIds: [], canDistribute: false,
});
ok(enc0k(encSmall) && await magicOf(encSmall.body) === 'SFv2', 'a new folder-key upload is written as SFv2');
function enc0k(e) { return e.folderKeyId === fk.keyId && e.mlsEpoch === null; }
const dl = (over) => decryptSpaceFileBlob({
  spaceId: SMALL, folderId: FOLDER, fileId: 'file-1', folderKeyId: fk.keyId, mlsEpoch: null,
  mimeType: 'text/plain', raw: encSmall.body, ...over,
});
ok(await text(await dl({})) === 'Hausordnung, Fassung 3', 'SFv2 round-trips with the right ids');
ok(await fails(dl({ fileId: 'file-2' })), 'SFv2 under another file id does not open');
ok(await fails(dl({ folderId: OTHER_FOLDER })), 'SFv2 under another folder does not open (same key cached there)');
await cacheFolderKey({ spaceId: 'space-other-2957', folderId: FOLDER, folderKey: fk, setBy: 'AC-0000', setAt: '2026-10-05T10:00:00.000Z' });
ok(await fails(dl({ spaceId: 'space-other-2957' })), 'SFv2 under another house does not open (same key cached there)');

// ── 3a. old SFv1 body still decrypts ────────────────────────────────────────
const oldSf = await encryptFileWithFolderKey(fk, PLAIN);
ok(await magicOf(oldSf) === 'SFv1', 'the old form is SFv1');
ok(await text(await dl({ raw: oldSf, fileId: 'anything' })) === 'Hausordnung, Fassung 3', 'an old SFv1 body still decrypts');

// ── 2. MLS path (big house) ─────────────────────────────────────────────────
const registrationId = await getMlsRegistrationId(BIG);
await saveMlsGroupRecord({ spaceId: BIG, registrationId, epoch: 7, encodedState: '', encodedKeyPackage: '', memberCount: 40 });
const exporterSecret = crypto.getRandomValues(new Uint8Array(32));
await cacheEpochSecret({ spaceId: BIG, epoch: 7, exporterSecret, ciphersuiteName: DEFAULT_MLS_CIPHERSUITE_NAME });
const encBig = await resolveUploadEncryption({
  spaceId: BIG, folderId: FOLDER, fileId: 'file-9', plaintext: PLAIN,
  founderDeviceId: 'AC-0000', recipientDeviceIds: [], canDistribute: false,
});
ok(encBig.mlsEpoch === 7 && encBig.folderKeyId === null && await magicOf(encBig.body) === 'SCv2',
  'a new MLS upload is written as SCv2');
const dlBig = (over) => decryptSpaceFileBlob({
  spaceId: BIG, folderId: FOLDER, fileId: 'file-9', folderKeyId: null, mlsEpoch: 7,
  mimeType: 'text/plain', raw: encBig.body, ...over,
});
ok(await text(await dlBig({})) === 'Hausordnung, Fassung 3', 'SCv2 round-trips with the right ids');
ok(await fails(dlBig({ fileId: 'file-10' })), 'SCv2 under another file id does not open');
ok(await fails(dlBig({ folderId: OTHER_FOLDER })), 'SCv2 under another folder does not open');

// ── 3b. old SCv1 body (built as before 2957: no AAD) still decrypts ────────
// 3901s: MLS-Exporter on the core's MLS module (equal to ts-mls' — vector mls-legacy.json `cloud`).
const rawKey = (await mlsCore()).mls_exporter(exporterSecret, 'aregoland/space-cloud/file-key/v1',
  new TextEncoder().encode(`space=${BIG}|epoch=7`), 32);
const aesKey = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const iv = crypto.getRandomValues(new Uint8Array(12));
const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, PLAIN));
const oldSc = new Blob([new Uint8Array([0x53, 0x43, 0x76, 0x31]), iv, ct]);
ok(await text(await dlBig({ raw: oldSc, fileId: 'anything' })) === 'Hausordnung, Fassung 3', 'an old SCv1 body still decrypts');

// ── 4. names ────────────────────────────────────────────────────────────────
const nameBind = { kind: 'file-name', folderId: FOLDER, recordId: 'file-9' };
const sn2 = await encryptSpaceCloudName(BIG, 'Protokoll.pdf', nameBind);
ok(sn2.startsWith('enc:sn2:7:'), 'a new MLS name is written as enc:sn2');
ok(await decryptSpaceCloudName(BIG, sn2, nameBind) === 'Protokoll.pdf', 'enc:sn2 round-trips');
ok(await fails(decryptSpaceCloudName(BIG, sn2, { ...nameBind, recordId: 'file-10' })), 'enc:sn2 on another record does not open');
ok(await fails(decryptSpaceCloudName(BIG, sn2, { ...nameBind, kind: 'folder-name' })), 'enc:sn2 as another kind does not open');
// old sn1 name, built as before (no AAD)
const nIv = crypto.getRandomValues(new Uint8Array(12));
const nAes = await crypto.subtle.importKey('raw', rawKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
const nCt = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nIv }, nAes, new TextEncoder().encode('Alt.txt')));
const sn1 = `enc:sn1:7:${Buffer.from(new Uint8Array([...nIv, ...nCt])).toString('base64')}`;
ok(await decryptSpaceCloudName(BIG, sn1, nameBind) === 'Alt.txt', 'an old enc:sn1 name still decrypts');
// small house: name key
const nameKey = generateFolderKey();
await cacheFolderKey({ spaceId: SMALL, folderId: SPACE_NAME_FOLDER_ID, folderKey: nameKey, setBy: 'AC-0000', setAt: '2026-10-05T10:00:00.000Z' });
const smallBind = { kind: 'file-name', folderId: FOLDER, recordId: 'file-1' };
const fn2 = await encryptSpaceCloudName(SMALL, 'Liste.xlsx', smallBind);
ok(fn2.startsWith(`enc:fn2:${nameKey.keyId}:`), 'a new small-house name is written as enc:fn2');
ok(await decryptSpaceCloudName(SMALL, fn2, smallBind) === 'Liste.xlsx', 'enc:fn2 round-trips');
ok(await fails(decryptSpaceCloudName(SMALL, fn2, { ...smallBind, recordId: 'file-2' })), 'enc:fn2 on another record does not open');
const fn1 = await encryptNameWithFolderKey(nameKey, 'Alt-klein.txt');
ok(await decryptSpaceCloudName(SMALL, fn1, smallBind) === 'Alt-klein.txt', 'an old enc:fn1 name still decrypts');
ok(await decryptSpaceCloudName(SMALL, 'Klartext.txt', smallBind) === 'Klartext.txt', 'a legacy plaintext name stays as it is');

// ── 5. v2 blob without record markers is not legacy plaintext ───────────────
ok(await fails(dl({ folderKeyId: null, mlsEpoch: null })), 'an SFv2 blob without markers is refused, not handed out');
ok(await fails(dlBig({ folderKeyId: null, mlsEpoch: null })), 'an SCv2 blob without markers is refused, not handed out');

if (failures) { console.error(`\n${failures} check(s) failed`); process.exit(1); }
console.log('\nAll checks passed.');
