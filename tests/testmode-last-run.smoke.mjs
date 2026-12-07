// Check run: a scenario's minimum gap (`everyMs`) holds across a reload of
// the test page (3483). The test run reloads for every new dev build; with the
// last run only in memory, every device ran the support form again after each
// deploy and the shared address got HTTP 429.
//
// Runs as:  npx tsx tests/testmode-last-run.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {}, setAttribute() {}, appendChild() {} }; }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.location = { href: 'https://dev.aregoland.eu/', origin: 'https://dev.aregoland.eu', hostname: 'dev.aregoland.eu', host: 'dev.aregoland.eu', protocol: 'https:' };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { lastRunAt } = await import('../src/app/lib/testmode/test-run.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

ok(lastRunAt('connection.support-outside') === undefined, 'never ran here → no time');
// What `record` keeps for a scenario with everyMs, as a page before the reload left it.
store.set('aregoland_testlauf_zuletzt_connection.support-outside', '1792520000000');
ok(lastRunAt('connection.support-outside') === 1792520000000, 'after a reload the kept time counts [core]');
store.set('aregoland_testlauf_zuletzt_connection.support-outside', 'kaputt');
ok(lastRunAt('connection.support-outside') === undefined, 'a broken value counts as never');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
