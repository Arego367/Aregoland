// Check run: „Anhalten" ends by itself (5236). Three times a test device stood
// „Angehalten" for hours (5118, 5179, 5232): a hand session or a step file
// paused it and nobody pressed „Weiter" afterwards, and the pause outlives
// restarts (3576aa). After PAUSE_LIMIT_MS the run goes on by itself, on the
// page that paused it and on a page that finds an old pause.
//
// Runs as:  npx tsx tests/testmode-pause-limit.smoke.mjs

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
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

// Page 1: paused just under the limit ago, it goes on by itself on this page.
const page1 = await import('../src/app/lib/testmode/test-run.ts?page=1');
await page1.startTestRun('kind');
ok(page1.getRunState().running === true, 'page 1: the run is up');
page1.pauseTestRun(Date.now() - page1.PAUSE_LIMIT_MS + 200);
ok(page1.getRunState().running === false, 'page 1: „Anhalten" stops it');
await wait(600);
ok(page1.getRunState().running === true, 'page 1: at the limit the run goes on by itself [core]');
ok(![...store.keys()].some((k) => k.includes('angehalten')), 'page 1: the stored pause is gone with it');
page1.stopTestRun();

// Page 2: a reload finds a pause older than the limit — it runs, not paused.
const page2 = await import('../src/app/lib/testmode/test-run.ts?page=2');
await page2.startTestRun('kind');
page2.pauseTestRun(Date.now() - page2.PAUSE_LIMIT_MS - 60_000);
page2.stopTestRun();
const page3 = await import('../src/app/lib/testmode/test-run.ts?page=3');
await page3.startTestRun('kind');
ok(page3.getRunState().running === true, 'page 3: a pause older than the limit is over at the start [core]');
page3.stopTestRun();

// Page 4: a fresh pause still holds over a reload (3576aa stays).
const page4 = await import('../src/app/lib/testmode/test-run.ts?page=4');
await page4.startTestRun('kind');
page4.pauseTestRun(Date.now());
page4.stopTestRun();
const page5 = await import('../src/app/lib/testmode/test-run.ts?page=5');
await page5.startTestRun('kind');
await wait(300);
ok(page5.getRunState().running === false, 'page 5: a fresh pause still comes up paused');
page5.stopTestRun();

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('all green');
process.exit(0);
