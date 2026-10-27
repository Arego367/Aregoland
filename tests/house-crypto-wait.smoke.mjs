// 3835dp — the house cloud crypto's decisions are the core's (cards module).
// Before the module stands, the synchronous readers give the closed answer (a
// size shows as stored, a name counts as sealed — no ciphertext is shown as a
// name), and a name read at start waits for the module instead of failing.
//
//   1 the cards module is not loaded
//   2 plaintextSizeFromEncrypted shows the stored size while it loads
//   3 isEncryptedSpaceCloudName counts a name as sealed while it loads
//   4 decryptSpaceCloudName of a plain name, asked before the module, waits and gives it back
//   5 once the module stands, the size and the name check read as they are
//
// MUTANT (tests/mutants/tests/house-crypto-wait.smoke.mjs.patch):
// decryptSpaceCloudName asks the core without waiting → ✗ 4.
//
// Lauf: npx tsx tests/house-crypto-wait.smoke.mjs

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
store.set('aregoland_identity', JSON.stringify({ deviceId: 'a'.repeat(24) }));

const core = await import('../src/app/lib/core/app-core.ts');
const crypto = await import('../src/app/lib/space-cloud-crypto.ts');

let failed = 0;
const ok = (label, cond) => { console.log(`${cond ? 'ok  ' : 'FAIL'} ${label}`); if (!cond) failed++; };

ok('1 the cards module is not loaded', !core.cardsReady());
ok('2 the stored size shows while it loads', crypto.plaintextSizeFromEncrypted(1000) === 1000);
ok('3 a plain name counts as sealed while it loads', crypto.isEncryptedSpaceCloudName('Plan.pdf') === true);
let error = null;
let name = null;
try { name = await crypto.decryptSpaceCloudName(SPACE, 'Plan.pdf', { kind: 'file-name', folderId: 'fo-1', recordId: 'fi-1' }); } catch (e) { error = String(e?.message ?? e); }
ok(`4 a plain name read at start waits and comes back${error ? ` (threw ${error})` : ''}`, error === null && name === 'Plan.pdf');
ok('5 the module stands afterwards', core.cardsReady());
ok('5 the size reads without the overhead', crypto.plaintextSizeFromEncrypted(1000) === 968);
ok('5 a plain name reads as plain', crypto.isEncryptedSpaceCloudName('Plan.pdf') === false);

console.log(failed ? `\n${failed} failed` : '\nhouse-crypto-wait: all green');
process.exit(failed ? 1 : 0);
