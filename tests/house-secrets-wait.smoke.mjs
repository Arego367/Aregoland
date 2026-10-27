// 3835cs — the house cloud's provider secrets and its bridges are the core's
// (cards module). Before the module stands, the readers give the closed
// answer (no bridge, no founder device, no secret — nothing is handed on and
// no right follows from them), and a secret message that arrives at start
// waits for the module instead of failing.
//
//   1 the cards module is not loaded
//   2 listBridgeDeviceIds gives no bridge while it loads
//   3 isSpaceFounderDevice says no while it loads
//   4 getSpaceFolderProviderSecret gives nothing while it loads (one lies in the store)
//   5 a secret message from a stranger, asked before the module, resolves (dropped)
//   6 once the module stands, the bridge, the founder device and the secret read as stored
//
// MUTANT (tests/mutants/tests/house-secrets-wait.smoke.mjs.patch):
// applyIncomingSpaceFolderProviderSecret asks the core without waiting → ✗ 5.
//
// Lauf: npx tsx tests/house-secrets-wait.smoke.mjs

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
const X = 'c'.repeat(24);
store.set('aregoland_identity', JSON.stringify({ deviceId: ME }));
store.set('aregoland_spaces', JSON.stringify([{ id: SPACE, name: 'Haus', founderId: F, members: [{ deviceId: F, role: 'founder' }, { deviceId: ME, role: 'member' }] }]));
store.set('aregoland_space_cloud_folder_secrets', JSON.stringify([{ id: `${SPACE}:fo-1:0`, spaceId: SPACE, folderId: 'fo-1', position: 0, provider: 'custom-s3', secrets: { secretKey: 'SK' }, updatedAt: '2026-10-20T10:00:00.000Z' }]));

const core = await import('../src/app/lib/core/app-core.ts');
const sec = await import('../src/app/lib/space-cloud-folder-secret-sync.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

ok('1 the cards module is not loaded', !core.cardsReady());
ok('2 listBridgeDeviceIds gives no bridge while it loads', JSON.stringify(sec.listBridgeDeviceIds(SPACE)) === '[]');
ok('3 isSpaceFounderDevice says no while it loads', sec.isSpaceFounderDevice(SPACE, F) === false);
ok('4 getSpaceFolderProviderSecret gives nothing while it loads', sec.getSpaceFolderProviderSecret(SPACE, 'fo-1', 0) === null);
const msg = { kind: 'space-folder-secret', op: 'upsert', space_id: SPACE, folder_id: 'fo-1', position: 1, recipient_device_id: ME, wrapped_blob: 'QUJD', set_by: X, set_at: '2026-10-21T11:00:00.000Z' };
let error = null;
let value;
try { value = await sec.applyIncomingSpaceFolderProviderSecret(msg, ME, {}, { spaceId: SPACE, senderDeviceId: X }); } catch (e) { error = String(e?.message ?? e); }
ok(`5 a stranger's secret message resolves, dropped${error ? ` (threw ${error})` : ''}`, error === null && value === false);
ok('6 the module stands afterwards', core.cardsReady());
ok('6 the founder is a bridge', JSON.stringify(sec.listBridgeDeviceIds(SPACE)) === JSON.stringify([F]));
ok('6 the founder device reads as such', sec.isSpaceFounderDevice(SPACE, F) === true);
ok('6 the secret reads as stored', sec.getSpaceFolderProviderSecret(SPACE, 'fo-1', 0)?.secretKey === 'SK');

console.log(failed ? `\n${failed} failed` : '\nhouse-secrets-wait: all green');
process.exit(failed ? 1 : 0);
