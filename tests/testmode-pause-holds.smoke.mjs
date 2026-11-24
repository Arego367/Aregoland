// Check run: „Anhalten" outlives the page (3576aa). The test run reloads for
// every new dev build and the app for its own updates; a pause held only in
// memory came back as „Läuft jetzt" a few minutes later, in the middle of the
// device job it was paused for. Paused → reload → the run comes up paused (and
// counts as started for the start watch); „Weiter" → the next page runs again.
//
// Runs as:  npx tsx tests/testmode-pause-holds.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, documentElement: { style: {} }, createElement() { return { style: {}, setAttribute() {}, appendChild() {} }; }, body: {}, visibilityState: 'visible' };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.location = { href: 'https://dev.aregoland.eu/', origin: 'https://dev.aregoland.eu', hostname: 'dev.aregoland.eu', host: 'dev.aregoland.eu', protocol: 'https:' };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
// No network: every request hangs, so a running loop never gets through a scenario.
const sent = [];
// The test core's own .wasm (loadTestCore) comes from its file.
const { readFileSync } = await import('node:fs');
globalThis.fetch = (url, init) => {
  if (String(url).startsWith('file:')) return Promise.resolve(new Response(readFileSync(new URL(String(url))), { headers: { 'Content-Type': 'application/wasm' } }));
  sent.push({ url: String(url), body: init?.body });
  return new Promise(() => {});
};

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const tick = () => new Promise((r) => setTimeout(r, 50));

// Page 1: the run starts, a person (or a device job) taps „Anhalten".
const page1 = await import('../src/app/lib/testmode/test-run.ts?page=1');
await page1.startTestRun('kind');
ok(page1.getRunState().running === true, 'page 1: the run is up');
page1.pauseTestRun(1_800_000_000_000);
ok(page1.getRunState().running === false, 'page 1: „Anhalten" stops it');
page1.stopTestRun();

// Page 2: the reload for a new build. The pause is still there.
const page2 = await import('../src/app/lib/testmode/test-run.ts?page=2');
await page2.startTestRun('kind');
await tick();
const s2 = page2.getRunState();
ok(s2.running === false && s2.role === 'kind', 'page 2: the run comes up paused, with its role [core]');
ok(s2.pausedAt === 1_800_000_000_000, 'page 2: „Seit …" keeps the time it was paused');
ok(page2.getStartStage() === 'started', 'page 2: the start watch counts it as started (no red run-start)');

// „Weiter" on page 2, then the next reload runs.
page2.resumeTestRun();
ok(page2.getRunState().running === true, 'page 2: „Weiter" runs it again');
page2.stopTestRun();
const page3 = await import('../src/app/lib/testmode/test-run.ts?page=3');
await page3.startTestRun('kind');
ok(page3.getRunState().running === true, 'page 3: after „Weiter" a reload runs, not paused [core]');
page3.stopTestRun();

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('all green');
process.exit(0);
