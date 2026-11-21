// 4386 — a Nest that refuses this device (401) is left alone for ten minutes.
// Diagnose reports #180, #187 and #196 (Windows, AL-Arego) showed a push and a
// pull refused every minute for days; the quiet hand-over in `nestFetch`
// cannot heal it (it already ran, or the key needs a touch) — asking again
// each minute only fills the log.
//
// Real `src/app/lib/nest/nest-sync-bridge.ts` with the real `nestFetch` and
// hand-over (a webauthn identity: the quiet hand-over says `needs_touch` and
// sends nothing); only localStorage, a little window/document and `fetch`
// (the Nest) are faked.
//
//   1) the pull answers 401 → one pull, no hand-over call to the Nest.
//   2) the next sync round (focus) → the Nest is in its pause: no pull.
//   3) ten minutes later → the pause ends, the pull goes (a new account
//      secret on this device ends it at once).
//   4) the Nest answers 200 → the pause is gone: the next round pulls again.
//
// Mutant (tests/mutants/tests/nest-sync-refused-pause.smoke.mjs.patch): the
// pause check in `pullAll` is gone — 2 goes red.
//
// Run:  npx tsx tests/nest-sync-refused-pause.smoke.mjs

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const listeners = new Map();
globalThis.window = globalThis;
globalThis.__TAURI_INTERNALS__ = {}; // isTauri() → the bridge runs
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); };
globalThis.removeEventListener = (type, fn) => { listeners.get(type)?.delete(fn); };
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = 0;
const ok = (cond, label, extra = '') => {
  console.log((cond ? 'OK ' : 'X  ') + label + (extra ? `  (${extra})` : ''));
  if (!cond) failed++;
};

// ── Account + one Nest endpoint ───────────────────────────────────────────────
const EUDI = 'e'.repeat(64);
const SECRET = 'secret-4386';
const NEST = 'http://nest.test:7777';
const KEY = `${NEST}#nestA`; // markerKey(ep) with a bound device id
store.set('aregoland_identity', JSON.stringify({ deviceId: 'devA', keyType: 'webauthn', displayName: 'Ich', createdAt: '2026-01-01T00:00:00.000Z' }));
store.set('aregoland_eudi_hash', EUDI);
store.set('aregoland_account_secret', SECRET);
store.set('aregoland_nest_endpoints', JSON.stringify([{ url: NEST, deviceId: 'nestA' }]));

const PUSHED = 'aregoland_nest_sync_pushed';
const PULLED = 'aregoland_nest_sync_pulled';
const STORE_IDS = 'aregoland_nest_sync_store_ids';
const readMap = (k) => JSON.parse(store.get(k) ?? '{}');

// Engine history: seq 1000, horizon 500 → a push from marker 1000 has nothing,
// a push without a marker (null) is the full state.
store.set('aregoland_sync_history_v1', JSON.stringify({ seq: 1000, start: 500, base: 500, entries: {} }));
store.set(PUSHED, JSON.stringify({ [KEY]: 1000 }));
store.set(PULLED, JSON.stringify({ [KEY]: 50 }));

const engine = await import('../src/app/lib/sync-engine.ts');
const ITEM = { id: 'n1', updatedAt: '2026-10-01T00:00:00.000Z', text: 'hello' };
engine.registerSyncPot({
  pot: engine.definePot('note3041k'),
  idOf: (i) => i.id,
  updatedAtOf: (i) => i.updatedAt,
  applyUpsert: () => true,
  applyRemove: () => true,
  readState: () => [ITEM],
});

const { deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');
const material = await deriveNestByteMaterial(EUDI, SECRET);
// 3835k: the app holds the key as raw bytes; the fake Nest seals with its own WebCrypto copy.
const nestKey = await crypto.subtle.importKey('raw', material.key, 'AES-GCM', false, ['encrypt', 'decrypt']);
async function seal(obj) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, nestKey, new TextEncoder().encode(JSON.stringify(obj)));
  const out = new Uint8Array(12 + ct.byteLength);
  out.set(iv, 0); out.set(new Uint8Array(ct), 12);
  return out;
}
async function open(bytes) {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12) }, nestKey, bytes.subarray(12));
  return JSON.parse(new TextDecoder().decode(plain));
}

// ── The fake Nest ─────────────────────────────────────────────────────────────
const pulls = [];
const rotates = [];
let refuse = true;
const resp = (status, body, bytes) => ({
  ok: status >= 200 && status < 300, status, headers: new Headers(),
  json: async () => body, text: async () => JSON.stringify(body ?? null),
  arrayBuffer: async () => (bytes ? bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) : new ArrayBuffer(0)),
  clone() { return this; },
});
// 5130: every Nest request goes sealed — the stand-in sits behind the Nest's door.
const { sealedDoor } = await import('../scripts/native-shared/vectors/nest-sealed-door.ts');
globalThis.fetch = sealedDoor(() => material.authToken, async (url, init = {}) => {
  const u = new URL(String(url));
  if (u.pathname === '/nest/health') return resp(200, { sig: 1 });
  if (u.pathname === '/nest/rotate') { rotates.push(init.method ?? 'GET'); return resp(200, {}); }
  if (u.pathname === '/nest/rest-wraps') return resp(200, null, await seal({ ok: true, wraps: [] }));
  if (u.pathname === '/nest/rest-wrap') return resp(200, { ok: true, result: 'added' });
  if (u.pathname === '/nest/sync/plain-done') return resp(200, { ok: true, gone: 0, left: 0 });
  if (u.pathname === '/nest/sync/pull' && u.searchParams.get('v') !== '2') return resp(200, null, await seal({ maxSeq: 0, changes: [] }));
  // 5128b: the rebind pass (once per Nest) — not a round's pull.
  if (u.pathname === '/nest/sync/pull' && u.searchParams.get('rebind') === '1') return resp(200, null, await seal({ maxSeq: 0, changes: [] }));
  if (u.pathname === '/nest/sync/pull') {
    pulls.push(Number(u.searchParams.get('since')));
    if (pulls.length > 10) return resp(500, {}); // runaway guard
    if (refuse) return resp(401, { error: 'unauthorized' });
    return resp(200, null, await seal({ storeId: 'S1', maxSeq: 60, changes: [] }));
  }
  if (u.pathname === '/nest/sync/push') return resp(refuse ? 401 : 200, refuse ? { error: 'unauthorized' } : { ok: true });
  return resp(404, {});
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle() { for (let i = 0; i < 40; i++) await sleep(5); }
async function syncAgain() {
  for (const fn of listeners.get('focus') ?? []) fn();
  await settle();
}
const { startNestSyncBridge } = await import('../src/app/lib/nest/nest-sync-bridge.ts');

// ── 1) refused ─────────────────────────────────────────────────────────────────
await startNestSyncBridge();
await settle();
ok(pulls.length === 1, '1: one pull, refused', `pulls=${pulls.length}`);
ok(rotates.length === 0, '1: a key that needs a touch hands nothing over quietly', JSON.stringify(rotates));

// ── 2) the pause ───────────────────────────────────────────────────────────────
await syncAgain();
await syncAgain();
ok(pulls.length === 1, '2: the next rounds leave the refusing Nest alone', `pulls=${pulls.length}`);

// ── 3) the pause runs out ──────────────────────────────────────────────────────
// (A new account secret ends it too — not driven here: with a new secret the
// fake Nest's rest wraps no longer open and the pull waits for those first.)
const realNow = Date.now;
Date.now = () => realNow() + 11 * 60_000;
await syncAgain();
ok(pulls.length === 2, '3: ten minutes later the Nest is asked again', `pulls=${pulls.length}`);

// ── 4) an ok answer clears the pause ───────────────────────────────────────────
refuse = false;
Date.now = () => realNow() + 22 * 60_000;
await syncAgain(); // pause over again → the pull is answered 200
const after = pulls.length;
await syncAgain();
ok(after === 3 && pulls.length === 4, '4: once the Nest answers, every round pulls again', `pulls=${after}→${pulls.length}`);
Date.now = realNow;

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
