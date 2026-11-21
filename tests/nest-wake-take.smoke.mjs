// 4892d — a wake-up takes the Nest's mail at once, not at the next round.
// A contact handed a message to my Nest while my phone slept; the wake-up
// keeps the app running only a short while (Android thaw 45 s, iPhone
// background fetch 25 s). The Nest mail used to be taken only at start,
// foreground, online and the heal tick — so the message waited for the app to
// be opened, and so did the sender's check.
//
// Real `src/app/lib/nest/nest-sync-bridge.ts` with the real `nestFetch`; only
// localStorage, a little window/document and `fetch` (the Nest) are faked
// (the harness of nest-sync-refused-pause.smoke.mjs).
//
//   1) the start round asks the mail list once.
//   2) takeNestMailOnWake → the mail list is asked again at once, no pull.
//   3) a wake-up while a round runs is not lost: it is taken after the round.
//   4) the second ask comes NEST_WAKE_RETAKE_MS later (the hand-over can trail the wake-up).
//
// Run:  npx tsx tests/nest-wake-take.smoke.mjs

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
let refuse = false;
const mailAsks = [];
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
  if (u.pathname === '/nest/mail') { mailAsks.push(Date.now()); return resp(200, null, await seal({ ok: true, nest: null, items: [], more: false })); }
  if (u.pathname === '/nest/rotate') { rotates.push(init.method ?? 'GET'); return resp(200, {}); }
  if (u.pathname === '/nest/rest-wraps') return resp(200, null, await seal({ ok: true, wraps: [] }));
  if (u.pathname === '/nest/rest-wrap') return resp(200, { ok: true, result: 'added' });
  if (u.pathname === '/nest/sync/plain-done') return resp(200, { ok: true, gone: 0, left: 0 });
  if (u.pathname === '/nest/sync/pull' && u.searchParams.get('v') !== '2') return resp(200, null, await seal({ maxSeq: 0, changes: [] }));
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
const timers = [];
const realSetTimeout = globalThis.setTimeout;
const { setNestMailSink } = await import('../src/app/lib/nest/nest-mail-sink.ts');
setNestMailSink(async () => true); // the P2P manager's ingest, here: nothing comes
const bridgeMod = await import('../src/app/lib/nest/nest-sync-bridge.ts');
const { startNestSyncBridge, takeNestMailOnWake, NEST_WAKE_RETAKE_MS } = bridgeMod;

// ── 1) start ──────────────────────────────────────────────────────────────────
await startNestSyncBridge();
await settle();
ok(mailAsks.length === 1, '1: the start round asks the mail list once', `asks=${mailAsks.length}`);
const pullsAfterStart = pulls.length;

// ── 2) a wake-up ──────────────────────────────────────────────────────────────
globalThis.setTimeout = (fn, ms, ...rest) => { if (ms === NEST_WAKE_RETAKE_MS) { timers.push(fn); return 0; } return realSetTimeout(fn, ms, ...rest); };
takeNestMailOnWake();
await settle();
ok(mailAsks.length === 2, '2: the wake-up asks the mail list at once', `asks=${mailAsks.length}`);
ok(pulls.length === pullsAfterStart, '2: and only the mail — no pull of the pots', `pulls=${pullsAfterStart}→${pulls.length}`);
ok(timers.length === 1, '2: a second ask is armed', `timers=${timers.length}`);

// ── 3) a wake-up during a running round ───────────────────────────────────────
for (const fn of listeners.get('focus') ?? []) fn(); // a round starts …
takeNestMailOnWake();                                // … and the wake-up comes while it runs
await settle();
ok(mailAsks.length === 4, '3: the round takes mail, and the wake-up\'s take follows it', `asks=${mailAsks.length}`);

// ── 4) the second ask ─────────────────────────────────────────────────────────
globalThis.setTimeout = realSetTimeout;
const before = mailAsks.length;
timers[0]();
await settle();
ok(mailAsks.length === before + 1, '4: NEST_WAKE_RETAKE_MS later the mail list is asked again', `asks=${before}→${mailAsks.length}`);

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
