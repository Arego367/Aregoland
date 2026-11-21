// 4564c — a Nest without a mailbox is not asked every minute.
// Diagnose report #210 (Windows, AL-Arego) showed four `GET 404 host=lan` a
// minute for days: the heal tick of the Nest sync bridge asked a Nest from
// before its mailbox (4220ba) for `GET /nest/mail`, every round.
//
// Real `src/app/lib/nest/nest-mail-take.ts` with the real `nestFetch`; only
// localStorage, a little window/document and `fetch` (the Nest) are faked.
//
//   1) the Nest answers 404 → one ask, nothing taken, no line.
//   2) the next rounds within the hour → no ask.
//   3) an hour later → asked again (the owner may have updated the Nest).
//   4) the Nest now has a mailbox (200) → every round asks again.
//
// Mutant (tests/mutants/tests/nest-mail-no-mailbox.smoke.mjs.patch): the
// early return on a remembered 404 is gone — 2 goes red.
//
// Run:  npx tsx tests/nest-mail-no-mailbox.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
// 5136: an http page — the Nest at http://nest.test is reached by address here
// (4354e: an https browser page reaches a plain-http Nest only over its line).
globalThis.location = { protocol: 'http:', host: 'localhost', hostname: 'localhost', href: 'http://localhost/', origin: 'http://localhost' };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }

let failed = 0;
const ok = (cond, label, extra = '') => {
  console.log((cond ? 'OK ' : 'X  ') + label + (extra ? `  (${extra})` : ''));
  if (!cond) failed++;
};

const EUDI = 'e'.repeat(64);
const SECRET = 'secret-4564';
const NEST = 'http://nest.test:7777';
store.set('aregoland_identity', JSON.stringify({ deviceId: 'devA', displayName: 'Ich', createdAt: '2026-01-01T00:00:00.000Z' }));
store.set('aregoland_eudi_hash', EUDI);
store.set('aregoland_account_secret', SECRET);

const { deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const material = await deriveNestByteMaterial(EUDI, SECRET);
const nestKey = await crypto.subtle.importKey('raw', material.key, 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, nestKey, new TextEncoder().encode(JSON.stringify(obj)));
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0); out.set(new Uint8Array(ct), 12);
  return out;
}

const asks = [];
let hasMailbox = false;
const resp = (status, body, bytes) => ({
  ok: status >= 200 && status < 300, status, headers: new Headers(),
  json: async () => body, text: async () => JSON.stringify(body ?? null),
  arrayBuffer: async () => (bytes ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : new ArrayBuffer(0)),
  clone() { return this; },
});
// 5130: every Nest request goes sealed — the stand-in sits behind the Nest's door.
const { sealedDoor } = await import('../scripts/native-shared/vectors/nest-sealed-door.ts');
globalThis.fetch = sealedDoor(() => material.authToken, async (url) => {
  const u = new URL(String(url));
  if (u.pathname === '/nest/health') return resp(200, { ok: true });
  if (u.pathname === '/nest/mail') {
    asks.push(u.pathname);
    if (!hasMailbox) return resp(404, { ok: false, error: 'not_found' });
    return resp(200, null, await seal({ ok: true, nest: { id: 'nestA' }, items: [], more: false }));
  }
  return resp(404, { ok: false, error: 'not_found' });
});

const { setNestMailSink } = await import('../src/app/lib/nest/nest-mail-sink.ts');
setNestMailSink(async () => true);
const { takeNestMail, NO_MAILBOX_RECHECK_MS } = await import('../src/app/lib/nest/nest-mail-take.ts');
const ep = { url: NEST, deviceId: 'nestA' };
const round = () => takeNestMail(ep, material, ['nestA']);

// 1) no mailbox
const r1 = await round();
ok(asks.length === 1 && r1.taken === 0 && r1.left === 0, '1: one ask, nothing taken', `asks=${asks.length}`);

// 2) within the hour
for (let i = 0; i < 5; i++) await round();
ok(asks.length === 1, '2: the next rounds within the hour do not ask', `asks=${asks.length}`);

// 3) an hour later
const realNow = Date.now;
Date.now = () => realNow() + NO_MAILBOX_RECHECK_MS + 1000;
await round();
ok(asks.length === 2, '3: an hour later the Nest is asked again', `asks=${asks.length}`);

// 4) mailbox now there
hasMailbox = true;
Date.now = () => realNow() + 2 * NO_MAILBOX_RECHECK_MS + 2000;
await round();
await round();
await round();
ok(asks.length === 5, '4: a Nest with a mailbox is asked every round', `asks=${asks.length}`);
Date.now = realNow;

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
