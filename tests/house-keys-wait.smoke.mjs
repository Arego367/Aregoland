// 3835cr — the house cloud's folder-key and delegation rules are the core's
// (cards module). Before the module stands, the founder's delegation choice
// reads as none (no grant goes out on a guess), and a key or grant message
// that arrives at start waits for the module instead of failing.
//
//   1 the cards module is not loaded
//   2 loadDelegationPolicy gives no choice while it loads (one lies in the store)
//   3 a folder-key message from a stranger, asked before the module, resolves (dropped)
//   4 a delegation message for another device resolves (dropped)
//   5 once the module stands, the choice reads as stored
//
// MUTANT (tests/mutants/tests/house-keys-wait.smoke.mjs.patch):
// applyIncomingCloudFolderKey asks the core without waiting → ✗ 3.
//
// Lauf: npx tsx tests/house-keys-wait.smoke.mjs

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
store.set(`aregoland_space_delegation:${SPACE}`, JSON.stringify({ roles: ['admin'], issuedDeviceIds: [], lastIssuedAt: '', expiresAt: 0 }));

const core = await import('../src/app/lib/core/app-core.ts');
const policy = await import('../src/app/lib/space-cloud-delegation-policy.ts');
const keys = await import('../src/app/lib/space-cloud-folder-key-sync.ts');
const deleg = await import('../src/app/lib/space-cloud-delegation-sync.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };
const settle = (p) => p.then((value) => ({ value }), (e) => ({ error: String(e?.message ?? e) }));

ok('1 the cards module is not loaded', !core.cardsReady());
ok('2 loadDelegationPolicy gives no choice while it loads', policy.loadDelegationPolicy(SPACE) === null);
const keyMsg = { kind: 'cloud-folder-key', space_id: SPACE, folder_id: 'fo-1', key_id: 'fk-1', wrapped_blob: 'QUJD', recipient_device_id: ME, set_by: X, set_at: '2026-10-21T11:00:00.000Z' };
const delegMsg = { kind: 'cloud-delegation', space_id: SPACE, grantee_device_id: X, wrapped_blob: 'QUJD', set_by: F, set_at: '2026-10-21T11:00:00.000Z' };
// Both start before the module stands.
const [k, d] = await Promise.all([
  settle(keys.applyIncomingCloudFolderKey(keyMsg, ME, {}, { spaceId: SPACE, senderDeviceId: X })),
  settle(deleg.applyIncomingCloudDelegation(delegMsg, ME, {}, { spaceId: SPACE, senderDeviceId: F })),
]);
ok(`3 a stranger's folder-key message resolves, dropped${k.error ? ` (threw ${k.error})` : ''}`, !k.error && k.value === false);
ok(`4 a delegation message for another device resolves, dropped${d.error ? ` (threw ${d.error})` : ''}`, !d.error && d.value === false);
ok('5 the module stands afterwards', core.cardsReady());
ok('5 the choice reads as stored', JSON.stringify(policy.loadDelegationPolicy(SPACE)?.roles) === '["admin"]');

console.log(failed ? `\n${failed} failed` : '\nhouse-keys-wait: all green');
process.exit(failed ? 1 : 0);
