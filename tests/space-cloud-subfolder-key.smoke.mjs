// 2949ae / 2949r (test written in 3006a) — a subfolder of a restricted house
// cloud folder is sealed with the restricted folder's key, not the house-wide
// one; and the download finds that ancestor key again.
//
// Before: `resolveUploadEncryption` (space-cloud-crypto.ts) only looked for a
// folder key on the folder itself. An upload into „Vorstand/Protokolle" (the
// restriction sits on „Vorstand") found no key there and fell to the house-wide
// MLS / fresh-key path — readable for every member.
//
// Driven against the real module, with an in-memory localStorage/IndexedDB:
//   1  upload two levels below a restricted folder → its key (SFv2)
//   2  that body opens again from the subfolder (decryptSpaceFileBlob walks up)
//   3  a subfolder with its OWN cached key below a restricted folder still
//      takes the restricted folder's key (the nearest restriction wins)
//   4  a restricted ancestor whose key is not here → `space_cloud_folder_key_missing`,
//      never a fall-through to another path
//   5  no restriction anywhere: the nearest ancestor key is used (no fresh key)
//   6  the folder's own key wins over an ancestor's when nothing is restricted
//   7  a parent cycle in the index does not hang the walk
//   8  the file id stays bound: the ancestor-sealed body does not open as another file
//
// Run: npx tsx tests/space-cloud-subfolder-key.smoke.mjs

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
  location: { protocol: 'https:', host: 'localhost', origin: 'https://localhost' },
  addEventListener: () => {},
  removeEventListener: () => {},
  dispatchEvent: () => true,
};

// Minimal in-memory IndexedDB (same shape as space-cloud-aad.smoke.mjs uses
// for the folder-key cache and the MLS group store).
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

const { resolveUploadEncryption, decryptSpaceFileBlob } = await import('../src/app/lib/space-cloud-crypto.ts');
const { generateFolderKey } = await import('../src/app/lib/space-cloud-folder-key.ts');
const { cacheFolderKey } = await import('../src/app/lib/space-cloud-folder-key-cache.ts');
const { internalSaveSpaceRecord } = await import('../src/app/lib/space-cloud-index-sync.ts');
const { saveFolderSharePolicy } = await import('../src/app/lib/space-cloud-folder-share-policy.ts');
// 3835cp: the folder marker is the core's (cards module); in the app the
// house cloud screen opens only once it stands.
await (await import('../src/app/lib/core/app-core.ts')).whenCards();

let passed = 0;
let failed = 0;
let n = 0;
function ok(cond, label) {
  n++;
  if (cond) { passed++; console.log(`  ok ${n}  ${label}`); }
  else { failed++; console.error(`  XX ${n}  ${label}`); }
}
const text = async (blob) => new TextDecoder().decode(await blob.arrayBuffer());
const magicOf = async (blob) => new TextDecoder().decode(new Uint8Array(await blob.arrayBuffer()).slice(0, 4));
async function errorOf(p) {
  try { await p; return null; } catch (e) { return e?.message ?? String(e); }
}

const H = 'space-3006a-subkey';
const PLAIN = new TextEncoder().encode('Protokoll Vorstand, 3. Sitzung').buffer;
const AT = '2026-10-07T10:00:00.000Z';

function folder(id, parentFolderId) {
  internalSaveSpaceRecord('folder', {
    spaceId: H, id, updatedAt: AT, parentFolderId, name: id, createdByDeviceId: 'AC-F', createdAt: AT,
  });
}
const cache = (folderId, folderKey) => cacheFolderKey({ spaceId: H, folderId, folderKey, setBy: 'AC-F', setAt: AT });
const upload = (folderId, fileId) => resolveUploadEncryption({
  spaceId: H, folderId, fileId, plaintext: PLAIN,
  founderDeviceId: 'AC-F', recipientDeviceIds: [], canDistribute: false,
});
// A throw is a measured outcome, not a crash: it shows up in the check label.
const tryUpload = async (folderId, fileId) => {
  try { return await upload(folderId, fileId); }
  catch (e) { return { body: null, mlsEpoch: null, folderKeyId: `throws ${e?.message}` }; }
};
const download = (folderId, fileId, enc) => decryptSpaceFileBlob({
  spaceId: H, folderId, fileId, folderKeyId: enc.folderKeyId, mlsEpoch: enc.mlsEpoch, mimeType: 'text/plain', raw: enc.body,
});

// Tree:  vorstand (restricted, key KV) / protokolle (own key KP) / 2026
//        offen (no restriction, key KO) / fotos / sommer
//        geheim (restricted, NO key here) / unter
//        loopA <-> loopB (cycle), key on loopB
folder('vorstand', null); folder('protokolle', 'vorstand'); folder('2026', 'protokolle');
folder('offen', null); folder('fotos', 'offen'); folder('sommer', 'fotos');
folder('geheim', null); folder('unter', 'geheim');
folder('loopA', 'loopB'); folder('loopB', 'loopA');
saveFolderSharePolicy(H, 'vorstand', { mode: 'restricted', roles: ['admin'], memberDeviceIds: [] });
saveFolderSharePolicy(H, 'geheim', { mode: 'restricted', roles: ['admin'], memberDeviceIds: [] });
const KV = generateFolderKey();
const KP = generateFolderKey();
const KO = generateFolderKey();
const KF = generateFolderKey();
const KL = generateFolderKey();
await cache('vorstand', KV);
await cache('protokolle', KP);
await cache('offen', KO);
await cache('loopB', KL);

// 1–2
const e1 = await tryUpload('2026', 'file-a');
ok(e1.folderKeyId === KV.keyId && e1.mlsEpoch === null && !!e1.body && await magicOf(e1.body) === 'SFv2',
  `two levels below the restricted folder: sealed with its key (got ${e1.folderKeyId === KV.keyId ? 'KV' : e1.folderKeyId === KP.keyId ? 'KP' : e1.folderKeyId})`);
let back = null;
try { back = await text(await download('2026', 'file-a', e1)); } catch (e) { back = `throws ${e?.message}`; }
ok(back === 'Protokoll Vorstand, 3. Sitzung', `the body opens again from the subfolder (got ${JSON.stringify(back)})`);

// 3
const e3 = await tryUpload('protokolle', 'file-b');
ok(e3.folderKeyId === KV.keyId, 'a subfolder with its own key below a restriction still takes the restricted key');

// 4
const err4 = await errorOf(upload('unter', 'file-c'));
ok(err4 === 'space_cloud_folder_key_missing', `restricted ancestor without key here → refused, no other path (got ${JSON.stringify(err4)})`);

// 5
const e5 = await tryUpload('sommer', 'file-d');
ok(e5.folderKeyId === KO.keyId, 'no restriction: the nearest ancestor key is used');

// 6
await cache('fotos', KF);
const e6 = await tryUpload('sommer', 'file-e');
ok(e6.folderKeyId === KF.keyId, 'the nearest key in the chain wins over a farther one');

// 7
const e7 = await Promise.race([
  upload('loopA', 'file-f').then((e) => e.folderKeyId, (e) => `throws ${e?.message}`),
  new Promise((r) => setTimeout(() => r('hang'), 3000)),
]);
ok(e7 === KL.keyId, `a parent cycle ends the walk (got ${e7 === KL.keyId ? 'KL' : e7})`);

// 8
const err8 = await errorOf(download('2026', 'file-other', e1));
ok(err8 !== null, 'the ancestor-sealed body does not open as another file');

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
