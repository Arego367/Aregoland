// Check run: a red call scenario names how far the call got (3483).
// `callDiagnosticsTrail(since)` gives the caller's own call steps since it
// dialled in one line — older lines and the local ICE candidates stay out.
//
// Runs as:  npx tsx tests/call-diag-trail.smoke.mjs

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

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

D.setCallDiagnosticsEnabled(true);
D.logCallDiag('Hangup von Gegenseite empfangen');
await new Promise((r) => setTimeout(r, 5));
const since = Date.now();
ok(D.callDiagnosticsTrail(since) === '', 'nothing since the dial → empty');
D.logCallDiag('startCall (Anrufer)', 'type=audio');
D.logCallDiag('ICE-Kandidat (lokal)', 'host udp');
D.logCallDiag('Klingeln bestätigt', 'keine Meldung — Rückfall');
const trail = D.callDiagnosticsTrail(since);
ok(trail === 'startCall (Anrufer): type=audio › Klingeln bestätigt: keine Meldung — Rückfall', 'the steps since the dial, in order, with their detail [core]');
ok(!trail.includes('Hangup'), 'an earlier call\'s line stays out');
ok(!trail.includes('ICE-Kandidat'), 'the local ICE candidates stay out');

// 3483: cut to the room the error has left, the END stays — where the call went wrong.
const long = `startCall › ${'x'.repeat(600)} › Signal empfangen: accepted › Verbindungsaufbau-Timeout`;
const cut = D.trailTail(long, 120);
ok(cut.length === 120 && cut.startsWith('…') && cut.endsWith('Verbindungsaufbau-Timeout'), 'a long trail keeps its end, within the room [core]');
ok(D.trailTail('kurz', 120) === 'kurz', 'a short trail stays whole');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
