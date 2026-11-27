// Check run: a test device loads dev's newer build between two rounds (3483) —
// once per build, never for the build it runs, never without a newer one,
// and never while its partner half serves a partner's call (3489). A red that
// only says the page's build is gone from dev is held back while that reload
// is still due (3755).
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
const session = new Map();
globalThis.sessionStorage = {
  getItem: (k) => (session.has(k) ? session.get(k) : null),
  setItem: (k, v) => session.set(k, String(v)),
  removeItem: (k) => session.delete(k),
};
globalThis.__BUILD_COMMIT__ = 'aaa';
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {} }; }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.location = { href: 'https://dev.aregoland.eu/', origin: 'https://dev.aregoland.eu', hostname: 'dev.aregoland.eu', host: 'dev.aregoland.eu', protocol: 'https:' };

const { buildToLoad, heldForNewCode, isMissingChunkError, reloadForNewCode } = await import('../src/app/lib/testmode/new-code.ts');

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

// 5372: a partner's call announced while dev was asked hung up when the reload came.
globalThis.fetch = async () => ({ ok: true, json: async () => ({ buildCommit: 'bbb' }) });
session.clear();
let late = 0;
ok(await reloadForNewCode(() => late++ > 0) === false && session.size === 0, 'a partner call announced while dev was asked → no reload, still due next round [core]');
// 5372: kind2's PC shell downloaded the bundle for seconds, took a call meanwhile, restarted.
let reloaded = 0;
globalThis.location.reload = () => { reloaded++; };
late = 0;
ok(await reloadForNewCode(() => late++ > 1) === false && reloaded === 0 && session.size === 0, 'a partner call taken during the update itself → the page stays, still due next round [core]');
ok(await reloadForNewCode(() => false) === true && reloaded === 1 && session.get('aregoland_testrun_reload') === 'bbb', 'nothing served the whole time → the page reloads for the new build');
session.clear();
reloaded = 0;
const reg = { update: () => new Promise(() => {}) };
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true, serviceWorker: { getRegistration: async () => reg } }, configurable: true });
ok(await reloadForNewCode(() => false, 15_000, 50) === false && reloaded === 0 && session.size === 0, 'the update never ends → the round goes on, no late reload, still due next round [core]');
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true });

// 3755: kind2 (WebKit) reached for the old `de` piece after dev moved on.
ok(isMissingChunkError('TypeError: Importing a module script failed.'), 'WebKit\'s missing piece is known');
ok(isMissingChunkError('TypeError: Failed to fetch dynamically imported module: https://dev.aregoland.eu/assets/de-x.js'), 'Chromium\'s missing piece is known');
ok(isMissingChunkError('TypeError: error loading dynamically imported module: https://dev.aregoland.eu/assets/de-x.js'), 'Firefox\'s missing piece is known');
ok(!isMissingChunkError('de lacks officialPrivacyS11P4') && !isMissingChunkError(null), 'any other error is no missing piece');

const missing = { ok: false, error: 'TypeError: Importing a module script failed.' };
globalThis.fetch = async () => ({ ok: true, json: async () => ({ buildCommit: 'bbb' }) });
session.clear();
ok(await heldForNewCode(missing) === true, 'missing piece and dev has a newer build not yet reloaded for → held back [core]');
ok(await heldForNewCode({ ok: false, error: 'HTTP 404' }) === false, 'another red on the same old build → reported [core]');
ok(await heldForNewCode({ ok: true, error: null }) === false, 'a green → reported');
session.set('aregoland_testrun_reload', 'bbb');
ok(await heldForNewCode(missing) === false, 'the reload for dev\'s build was already tried → the red counts [core]');
session.clear();
globalThis.fetch = async () => ({ ok: true, json: async () => ({ buildCommit: 'aaa' }) });
ok(await heldForNewCode(missing) === false, 'dev serves the page\'s own build → the red counts [core]');
globalThis.fetch = async () => { throw new Error('offline'); };
ok(await heldForNewCode(missing) === false, 'dev not reachable → the red counts');

// 3797: a /version that never answers held the elternteil iPhone's whole run.
globalThis.fetch = () => new Promise(() => {});
session.clear();
ok(await reloadForNewCode(() => false, 50) === false, 'dev does not answer → the round goes on without a reload [core]');
ok(await heldForNewCode(missing, 50) === false, 'dev does not answer → the red counts, the report is not held');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
