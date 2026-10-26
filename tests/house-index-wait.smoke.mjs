// 3835cq — the house cloud index is the core's (cards module). Before the
// module stands, the synchronous readers give the closed answer (condition 1
// of the cards module: nothing, no record, the folder itself), and an index
// message that arrives at start waits for the module instead of failing.
//
//   1 the cards module is not loaded
//   2 readSpaceRecords gives nothing while it loads (a record lies in the store)
//   3 readSpaceRecord gives no record while it loads
//   4 spaceChainFolderId gives the folder itself while it loads
//   5 an index message from a member, asked before the module, resolves
//   6 once the module stands, the readers give the stored record and its chain
//
// MUTANT (tests/mutants/tests/house-index-wait.smoke.mjs.patch):
// applyIncomingSpaceCloudIndex asks the core without waiting → ✗ 5.
//
// Lauf: npx tsx tests/house-index-wait.smoke.mjs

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
const F = 'b'.repeat(24);
store.set('aregoland_identity', JSON.stringify({ deviceId: ME }));
store.set('aregoland_spaces', JSON.stringify([{ id: SPACE, name: 'Haus', founderId: F, members: [{ deviceId: F, role: 'founder' }, { deviceId: ME, role: 'member' }] }]));
const parent = { spaceId: SPACE, id: 'fo-1', parentFolderId: null, name: 'Oben', createdByDeviceId: F, createdAt: '2026-10-20T10:00:00.000Z', updatedAt: '2026-10-20T10:00:00.000Z' };
const child = { ...parent, id: 'fo-2', parentFolderId: 'fo-1', name: 'Unten' };
store.set('aregoland_space_index_folders', JSON.stringify([parent, child]));

const core = await import('../src/app/lib/core/app-core.ts');
const idx = await import('../src/app/lib/space-cloud-index-sync.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

ok('1 the cards module is not loaded', !core.cardsReady());
ok('2 readSpaceRecords gives nothing while it loads', JSON.stringify(idx.readSpaceRecords('folder', SPACE)) === '[]');
ok('3 readSpaceRecord gives no record while it loads', idx.readSpaceRecord('folder', 'fo-2') === undefined);
ok('4 spaceChainFolderId gives the folder itself while it loads', idx.spaceChainFolderId(SPACE, 'fo-2') === 'fo-2');
// An unsigned update from the founder: nothing is taken, but the call must resolve.
const msg = { kind: 'space-cloud-index', op: 'update', space_id: SPACE, record_kind: 'folder', record: { ...child, name: 'ohne Nachweis', updatedAt: '2026-10-21T10:00:00.000Z' }, ts: '2026-10-21T10:00:00.000Z' };
let error = null;
try { await idx.applyIncomingSpaceCloudIndex(msg, { spaceId: SPACE, senderDeviceId: F }); } catch (e) { error = String(e?.message ?? e); }
ok(`5 an index message from a member resolves${error ? ` (threw ${error})` : ''}`, error === null);
ok('6 the module stands afterwards', core.cardsReady());
const held = idx.readSpaceRecords('folder', SPACE);
ok('6 readSpaceRecords gives the stored records', held.length === 2 && held[1].name === 'Unten');
ok('6 spaceChainFolderId walks to the top', idx.spaceChainFolderId(SPACE, 'fo-2') === 'fo-1');

console.log(failed ? `\n${failed} failed` : '\nhouse-index-wait: all green');
process.exit(failed ? 1 : 0);
