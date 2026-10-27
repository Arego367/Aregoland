// Check run: a test run that does not come up says where it stands (3621).
// The iPhone's page reloaded for a new dev build stood at „Angehalten“ without
// a role for hours and sent nothing. `watchStart` reports a red
// `connection.run-start` naming the stage when the run is not up after
// START_WATCH_MS, nothing when it came up. A script role's page measures no
// page load (3950; counter-checked by hand: the script-role check dropped in
// watchStart turns its check red — the mutant file holds the stage mutant).
//
// Runs as:  npx tsx tests/testmode-start-watch.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {}, setAttribute() {} }; }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.location = { href: 'https://dev.aregoland.eu/', origin: 'https://dev.aregoland.eu', hostname: 'dev.aregoland.eu', host: 'dev.aregoland.eu', protocol: 'https:' };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

const { watchStart, setStartStage, getStartStage, START_WATCH_MS } = await import('../src/app/lib/testmode/test-run.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

// The watch's timer, caught instead of waited for.
const realSetTimeout = globalThis.setTimeout;
function armed(send) {
  let fire = null;
  let ms = null;
  globalThis.setTimeout = (fn, t) => { fire = fn; ms = t; return 0; };
  try { watchStart(send); } finally { globalThis.setTimeout = realSetTimeout; }
  return { fire, ms };
}

ok(getStartStage() === 'account', 'a fresh page stands at the account');
const sent = [];
setStartStage('probe');
const w = armed(async (r) => { sent.push(r); });
ok(w.ms === START_WATCH_MS && START_WATCH_MS > 0, 'the watch waits START_WATCH_MS');
w.fire();
ok(sent.length === 1 && sent[0].scenario === 'connection.run-start' && sent[0].ok === false, 'a run not up after the wait reports red connection.run-start [core]');
ok(sent[0]?.failedStep === 'probe' && /misst das Gerät/.test(sent[0]?.error ?? ''), 'the red names the stage it hangs at [core]');
ok(/^[a-z]+\.[a-z0-9-]{1,60}$/.test(sent[0]?.scenario ?? '') && sent[0]?.sections?.[0] === '0.130', 'the server takes the id and section');

// Once started, the watch stays quiet.
setStartStage('started');
setStartStage('probe');
ok(getStartStage() === 'started', 'a started run does not fall back to an earlier stage');
const quiet = [];
armed(async (r) => { quiet.push(r); }).fire();
ok(quiet.length === 0, 'a run that came up sends no red [core]');

// 3950: a script role's page is driven by server-sender.mjs from its first
// second — its page load is not measured; a device role's is.
const loads = [];
const load = (role) => { globalThis.setTimeout = () => 0; try { watchStart(async () => {}, role, () => { loads.push(role); return () => {}; }); } finally { globalThis.setTimeout = realSetTimeout; } };
load('skript-sender');
load('kind');
ok(loads.length === 1 && loads[0] === 'kind', 'a script role\'s page load is not measured, a device role\'s is [core]');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('all green');
process.exit(0);
