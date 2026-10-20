// Check run: a test device loads dev's newer build between two rounds (3483) —
// once per build, never for the build it runs, never without a newer one,
// and never while its partner half serves a partner's call (3489).
//
// Runs as:  npx tsx tests/testmode-new-code.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {} }; }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.location = { href: 'https://dev.aregoland.eu/', origin: 'https://dev.aregoland.eu', hostname: 'dev.aregoland.eu', host: 'dev.aregoland.eu', protocol: 'https:' };

const { buildToLoad, reloadForNewCode } = await import('../src/app/lib/testmode/new-code.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const drift = { state: 'soft', localCommit: 'aaa', serverCommit: 'bbb' };
ok(buildToLoad(drift, null) === 'bbb', 'dev has another build, none tried → load it [core]');
ok(buildToLoad(drift, 'bbb') === null, 'already reloaded for that build → no second time (no loop) [core]');
ok(buildToLoad(drift, 'old') === 'bbb', 'a reload for an older build does not hold back the newer one');
ok(buildToLoad({ state: 'ok', localCommit: 'bbb', serverCommit: 'bbb' }, null) === null, 'same build → nothing');
ok(buildToLoad({ state: 'ok', localCommit: 'aaa', serverCommit: null }, null) === null, 'no answer from dev → nothing');
ok(buildToLoad({ state: 'soft', localCommit: 'unknown', serverCommit: 'bbb' }, null) === null, 'own build unknown → nothing');

// 3489: a reload in the middle of a partner's call hung that call up.
let asked = 0;
globalThis.fetch = async () => { asked++; return { ok: false, json: async () => ({}) }; };
ok(await reloadForNewCode(() => true) === false && asked === 0, 'a partner call is due or runs here → no reload, dev is not even asked [core]');
ok(await reloadForNewCode(() => false) === false && asked === 1, 'nothing served → dev is asked as before');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
