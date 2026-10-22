// Check run (3564): the test mode's arrival mark `#testwelt=1` counts at start
// AND when it is typed into a tab that already shows dev's page (a hashchange,
// no reload) — real Safari on the test Mac came that way and never got the
// role pick. A plain visit stays the playground.
//
// Runs as:  npx tsx tests/testmode-arrival.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
  clear: () => store.clear(),
};
const listeners = new Map();
let replaced = null;
globalThis.location = { hostname: 'dev.aregoland.eu', hash: '', pathname: '/', search: '' };
globalThis.history = { state: null, replaceState: (_s, _t, url) => { replaced = url; globalThis.location.hash = ''; } };
globalThis.window = globalThis;
globalThis.addEventListener = (type, fn) => { (listeners.get(type) ?? listeners.set(type, []).get(type)).push(fn); };
globalThis.removeEventListener = () => {};
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };

const { isTestMode } = await import('../src/app/lib/testmode/test-mode-state.ts');
const { takeArrivingCopy } = await import('../src/app/lib/testmode/world-switch.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

await takeArrivingCopy().catch(() => false);
ok(!isTestMode(), 'a plain visit to dev is the playground');
ok((listeners.get('hashchange') ?? []).length === 1, 'the start listens for a typed fragment');

location.hash = '#andere=1';
for (const fn of listeners.get('hashchange') ?? []) fn();
ok(!isTestMode(), 'another fragment marks nothing');

location.hash = '#testwelt=1';
for (const fn of listeners.get('hashchange') ?? []) fn();
ok(isTestMode(), 'the fragment typed into the open tab marks the test mode [core]');
ok(events.includes('aregoland-testmode-changed'), 'the host hears of it (role pick comes without a reload)');
ok(replaced === '/' && location.hash === '', 'the fragment leaves the address');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
