// Check run: a getUserMedia that hangs (Safari's unanswered microphone prompt,
// 3572) leaves one call-trail line naming the permission state; one that
// settles in time leaves none.
//
// Runs as:  npx tsx tests/media-pending-note.smoke.mjs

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
globalThis.location = { href: 'https://localhost/', origin: 'https://localhost', hostname: 'localhost', host: 'localhost', protocol: 'https:' };

const D = await import('../src/app/lib/call-diagnostics.ts');
const M = await import('../src/app/lib/media-stream-manager.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

D.setCallDiagnosticsEnabled(true);
await wait(5);

let since = Date.now();
M.notePendingMedia(new Promise(() => {}), 20, async () => 'prompt');
await wait(60);
ok(
  D.callDiagnosticsTrail(since) === 'getUserMedia wartet: seit 0 s, Mikrofon-Freigabe=prompt (Browser-Abfrage offen)',
  'a hanging request names the open prompt [core]',
);

await wait(5);
since = Date.now();
M.notePendingMedia(Promise.resolve('stream'), 20, async () => 'prompt');
await wait(60);
ok(D.callDiagnosticsTrail(since) === '', 'a request that settled in time leaves no line');

await wait(5);
since = Date.now();
M.notePendingMedia(Promise.reject(new Error('NotAllowedError')).catch(() => { throw 1; }), 20, async () => 'denied');
await wait(60);
ok(D.callDiagnosticsTrail(since) === '', 'a refused request leaves no line either');

await wait(5);
since = Date.now();
M.notePendingMedia(new Promise(() => {}), 20, async () => { throw new Error('no permissions api'); });
await wait(60);
ok(D.callDiagnosticsTrail(since) === 'getUserMedia wartet: seit 0 s, Mikrofon-Freigabe=unbekannt', 'no permission answer → „unbekannt"');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('media-pending-note: all green');
process.exit(0);
