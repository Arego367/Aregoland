// Check run: a test-mode result without a session waits, it is not dropped (3644).
// The iPhone's page had no session for 10–25 min after a start; every result of
// that time, the start watch's red among them, was thrown away as `no-session`
// and the role only looked silent. Now `reportResult` holds it and sends it,
// oldest first, as soon as a session token exists; a send the network lost
// stays held too.
//
// Runs as:  npx tsx tests/testmode-report-hold.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => [...store.keys()][i] ?? null,
  get length() { return store.size; },
};
const listeners = new Map();
globalThis.window = globalThis;
globalThis.addEventListener = (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); };
globalThis.removeEventListener = (type, fn) => { listeners.get(type)?.delete(fn); };
globalThis.dispatchEvent = (e) => { for (const fn of listeners.get(e.type) ?? []) fn(e); return true; };
if (typeof globalThis.CustomEvent === 'undefined') globalThis.CustomEvent = class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };
globalThis.location = { href: 'https://dev.aregoland.eu/', origin: 'https://dev.aregoland.eu', hostname: 'dev.aregoland.eu', host: 'dev.aregoland.eu', protocol: 'https:' };

const posted = [];
let network = true;
globalThis.fetch = async (url, init) => {
  if (!network) throw new TypeError('Load failed');
  posted.push({ url: String(url), token: init.headers['x-session-token'], body: JSON.parse(init.body) });
  return { ok: true, status: 200 };
};

const { reportResult, heldCount, flushHeld } = await import('../src/app/lib/testmode/report.ts');
const { setSessionToken } = await import('../src/app/auth/session-token.ts');

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
const result = (scenario, at) => ({ scenario, category: 'connection', sections: ['0.130'], ok: at % 2 === 0, failedStep: null, error: null, durationMs: 5, at });
const settle = () => new Promise((r) => setTimeout(r, 20));

ok((await reportResult(result('connection.run-start', 1))) === 'held', 'without a session the result is held, not dropped [core]');
await reportResult(result('connection.account', 2));
ok(heldCount() === 2 && posted.length === 0, 'two held, nothing sent yet');

setSessionToken('tok-1');
await settle();
ok(posted.length === 2 && heldCount() === 0, 'the session comes: the held results go out by themselves [core]');
ok(posted[0]?.body.scenario === 'connection.run-start' && posted[1]?.body.scenario === 'connection.account', 'oldest first');
ok(posted.every((p) => p.token === 'tok-1' && p.url.endsWith('/testgeraete/ergebnis')), 'with the new token, to the results door');

network = false;
ok((await reportResult(result('chat.text', 3))) === 'held' && heldCount() === 1, 'a send the network lost stays held');
network = true;
ok((await reportResult(result('chat.read-mark', 4))) === 'sent', 'the next one goes out');
ok(posted.length === 4 && posted[2]?.body.scenario === 'chat.text' && posted[3]?.body.scenario === 'chat.read-mark', 'the held one went ahead of it');
await flushHeld();
ok(heldCount() === 0, 'nothing left waiting');

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log('all green');
process.exit(0);
