// Check run: a test text the device sends stands in its own conversation
// (3796h). The partner half knows what it already answered only by its own
// texts there (`mine` in partner-half.ts, 3678, 3775) — but `sendText` sent
// without keeping them, so every page start (a new build reloads all test
// devices) answered every test text of the last 30 per partner again: kind
// parked ~290 sends in its start minute, safari-mac took ~150 new messages.
//
// Runs as:  npx tsx tests/testmode-send-own.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: 'visible' };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* set */ }
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}

const { sendText, historyWith } = await import('../src/app/lib/testmode/peer.ts');
const { setTestBridge } = await import('../src/app/lib/testmode/app-bridge.ts');
const { receiptText, newNonce } = await import('../src/app/lib/testmode/test-text.ts');

const me = 'a'.repeat(24), peer = 'b'.repeat(24);
// The line itself is not under test: a manager whose every call fails.
const manager = new Proxy({}, { get: () => () => { throw new Error('no line here'); } });
setTestBridge({ manager, identity: { deviceId: me, publicKeyJwk: {} }, calls: {} });

const nonce = newNonce();
const before = Date.now();
await sendText(peer, receiptText(nonce)).catch(() => {});
const own = historyWith(peer).filter((m) => m.sender === 'me');
ok(own.length === 1 && own[0].text === receiptText(nonce), `the sent text stands in the own conversation, as the device's own [core] (${own.length})`);
ok(own[0]?.id.startsWith('testlauf-') && own[0]?.type === 'text' && own[0]?.at >= before, 'with its send id, as a text, with its send time');
// What the partner half asks after a page start (partner-half.ts answerTexts).
const mine = new Set(historyWith(peer).filter((m) => m.sender === 'me').map((m) => m.text.trim()));
ok(mine.has(receiptText(nonce)), 'a restarted partner half sees the answer it gave — it does not answer again [core]');

await sendText(peer, receiptText(newNonce())).catch(() => {});
ok(historyWith(peer).filter((m) => m.sender === 'me').length === 2, 'a second text comes after the first, the first stays');

console.log(failed ? `\n${failed} failed` : '\nall green');
process.exit(failed ? 1 : 0);
