// 3835ct — the house cloud API's rules are the core's (cards module). Before
// the module stands, the synchronous readers give the closed answer (no delete
// request listed, no content hash bound), and a list asked at start waits for
// the module instead of failing on it.
//
//   1 the cards module is not loaded
//   2 listSpaceCloudFileDeleteRequests lists nothing while it loads (one lies in the store)
//   3 recordSpaceFileContentHash binds nothing while it loads
//   4 listSpaceFolders, asked before the module, waits and gives the folder
//   5 once the module stands, the request is listed
//
// MUTANT (tests/mutants/tests/house-api-wait.smoke.mjs.patch):
// listSpaceFolders asks the core without waiting → ✗ 4.
//
// Lauf: npx tsx tests/house-api-wait.smoke.mjs

// Lauf: npx tsx tests/house-api-wait.smoke.mjs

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

const SPACE = 'sp-haus-1';
const ME = 'a'.repeat(24);
const ts = '2026-10-20T10:00:00.000Z';
store.set('aregoland_identity', JSON.stringify({ deviceId: ME }));
store.set('aregoland_spaces', JSON.stringify([{ id: SPACE, name: 'Haus', founderId: ME, members: [{ deviceId: ME, role: 'founder' }] }]));
store.set('aregoland_space_index_folders', JSON.stringify([{ spaceId: SPACE, id: 'fo-1', parentFolderId: null, name: 'Oben', createdByDeviceId: ME, createdAt: ts, updatedAt: ts }]));
store.set('aregoland_space_index_files', JSON.stringify([{ spaceId: SPACE, id: 'fi-1', folderId: 'fo-1', name: 'a', storageKey: `space-cloud/${SPACE}/fi-1`, createdAt: ts, updatedAt: ts }]));
store.set('aregoland_space_index_delete_requests', JSON.stringify([{ spaceId: SPACE, id: 'req-1', updatedAt: ts, spaceFileId: 'fi-1', requestedByDeviceId: 'm', reason: 'bitte', status: 'pending', decidedByDeviceId: '', decidedAt: '', decidedReason: '', createdAt: ts }]));

const core = await import('../src/app/lib/core/app-core.ts');
const api = await import('../src/app/lib/space-cloud-api.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

ok('1 the cards module is not loaded', !core.cardsReady());
ok('2 no delete request is listed while it loads', JSON.stringify(api.listSpaceCloudFileDeleteRequests(SPACE)) === '[]');
ok('3 no content hash is bound while it loads', api.recordSpaceFileContentHash('fi-1', `space-cloud/${SPACE}/fi-1`, 'a'.repeat(64)) === false);
let error = null;
let folders = [];
try { folders = await api.listSpaceFolders(ME, SPACE, null); } catch (e) { error = String(e?.message ?? e); }
ok(`4 listSpaceFolders waits and gives the folder${error ? ` (threw ${error})` : ''}`, error === null && folders.length === 1 && folders[0].id === 'fo-1');
ok('5 the module stands afterwards', core.cardsReady());
ok('5 the request is listed', api.listSpaceCloudFileDeleteRequests(SPACE).map((r) => r.id).join() === 'req-1');

console.log(failed ? `\n${failed} failed` : '\nhouse-api-wait: all green');
process.exit(failed ? 1 : 0);
