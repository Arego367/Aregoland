// 3041k (daily review 3040, T5; 2949f M6, commit cd53b5cf / task 2949t) —
// the Nest sync bridge binds its markers to the Nest's sync STORE. Every pull
// answer names the store (`storeId`). When that name changes (the Nest was set
// up anew at the same address), the markers this device holds for that Nest
// claim a history the new store never got — so both start over.
//
// Real `src/app/lib/nest/nest-sync-bridge.ts` (started through
// `startNestSyncBridge`, with the real sync engine, crypto and `nestFetch`);
// only localStorage, a little window/document and `fetch` (the Nest) are faked.
// The Nest's pull answers are encrypted with the same account material the
// bridge derives, so they go through the real `decryptBytes`.
//
//   1) a storeId seen for the FIRST time is only recorded: pushed and pulled
//      markers stay, the pull goes on from the old marker.
//   2) the same storeId again: nothing reset, the pull marker advances.
//   3) a DIFFERENT storeId: the stored storeId is updated, the pushed marker
//      for that key is cleared, the answer's maxSeq is NOT taken, the pull
//      asks again from the beginning (since=0) in the same run, and the next
//      push sends the full state.
//
// Mutant (tests/mutants/tests/nest-sync-store-reset.smoke.mjs.patch): the
// `if (known) {...}` reset block is gone — 3 goes red.
//
// Run:  npx tsx tests/nest-sync-store-reset.smoke.mjs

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
const SECRET = 'secret-3041k';
const NEST = 'http://nest.test:7777';
const KEY = `${NEST}#nestA`; // markerKey(ep) with a bound device id
store.set('aregoland_identity', JSON.stringify({ deviceId: 'devA', keyType: 'jwk', displayName: 'Ich', createdAt: '2026-01-01T00:00:00.000Z' }));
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
/** `since` of every pull, in order. */
const pulls = [];
/** Decrypted body of every push, in order. */
const pushes = [];
/** Scripted pull answers: since → payload (or a function of since). */
let answer = () => ({ maxSeq: 0, changes: [] });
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
  if (u.pathname === '/nest/sync/push') {
    pushes.push(await open(new Uint8Array(init.body)));
    return resp(200, { ok: true });
  }
  // 4307j: the Nest's rest secret (a fresh Nest: no wrap yet, the first device lays one).
  if (u.pathname === '/nest/rest-wraps') return resp(200, null, await seal({ ok: true, wraps: [] }));
  if (u.pathname === '/nest/rest-wrap') return resp(200, { ok: true, result: 'added' });
  if (u.pathname === '/nest/sync/plain-done') return resp(200, { ok: true, gone: 0, left: 0 });
  // 4307j: the one-time pass over plain rows from before (a pull without v=2) — none here.
  if (u.pathname === '/nest/sync/pull' && u.searchParams.get('v') !== '2') return resp(200, null, await seal({ maxSeq: 0, changes: [] }));
  // 5128b: the rebind pass (once per Nest) — not a round's pull.
  if (u.pathname === '/nest/sync/pull' && u.searchParams.get('rebind') === '1') return resp(200, null, await seal({ maxSeq: 0, changes: [] }));
  if (u.pathname === '/nest/sync/pull') {
    const since = Number(u.searchParams.get('since'));
    pulls.push(since);
    if (pulls.length > 10) return resp(500, {}); // runaway guard
    return resp(200, null, await seal(answer(since)));
  }
  return resp(404, {});
});

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function settle() { for (let i = 0; i < 40; i++) await sleep(5); }
async function syncAgain() {
  for (const fn of listeners.get('focus') ?? []) fn();
  await settle();
}

const { startNestSyncBridge } = await import('../src/app/lib/nest/nest-sync-bridge.ts');

// ── 1) first storeId → recorded, markers kept ─────────────────────────────────
answer = () => ({ storeId: 'S1', maxSeq: 60, changes: [] });
await startNestSyncBridge();
await settle();
ok(JSON.stringify(pulls) === '[50]', '1: the pull asks from the old marker, once', JSON.stringify(pulls));
ok(readMap(STORE_IDS)[KEY] === 'S1', '1: the first storeId is recorded', JSON.stringify(readMap(STORE_IDS)));
ok(readMap(PUSHED)[KEY] === 1000, '1: the pushed marker is kept', JSON.stringify(readMap(PUSHED)));
ok(readMap(PULLED)[KEY] === 60, '1: the pulled marker advances to the answer (not reset)', JSON.stringify(readMap(PULLED)));
ok(pushes.length === 0, '1: no push (nothing new since the pushed marker)', `pushes=${pushes.length}`);

// ── 2) same storeId → nothing reset ───────────────────────────────────────────
pulls.length = 0;
answer = () => ({ storeId: 'S1', maxSeq: 70, changes: [] });
await syncAgain();
ok(JSON.stringify(pulls) === '[60]', '2: the pull asks from the kept marker, once', JSON.stringify(pulls));
ok(readMap(STORE_IDS)[KEY] === 'S1', '2: the storeId stays', JSON.stringify(readMap(STORE_IDS)));
ok(readMap(PUSHED)[KEY] === 1000, '2: the pushed marker is kept', JSON.stringify(readMap(PUSHED)));
ok(readMap(PULLED)[KEY] === 70, '2: the pulled marker advances', JSON.stringify(readMap(PULLED)));
await sleep(2_300); // past the push debounce: no flush may come
ok(pushes.length === 0, '2: no push was scheduled', `pushes=${pushes.length}`);

// ── 3) a different storeId → both markers start over ──────────────────────────
pulls.length = 0;
// The new store's sequence is time-based: its answer to the old marker looks
// like a harmless delta (high maxSeq). From the beginning it answers 80.
answer = (since) => (since === 0
  ? { storeId: 'S2', maxSeq: 80, changes: [] }
  : { storeId: 'S2', maxSeq: 999_999, changes: [] });
await syncAgain();
ok(readMap(STORE_IDS)[KEY] === 'S2', '3: the stored storeId is updated', JSON.stringify(readMap(STORE_IDS)));
ok(!(KEY in readMap(PUSHED)), '3: the pushed marker for that key is cleared', JSON.stringify(readMap(PUSHED)));
ok(JSON.stringify(pulls) === '[70,0]', '3: the pull asks again from the beginning in the same run', JSON.stringify(pulls));
ok(readMap(PULLED)[KEY] === 80, '3: the pulled marker comes from the fresh pull, not the stale answer', JSON.stringify(readMap(PULLED)));
await sleep(2_300); // the reset schedules a flush (2 s debounce)
// 4307j: the entries go sealed (pot and id as tags) — opened here as a device would.
const { nestRestKeys } = await import('../src/app/lib/nest/nest-rest-crypto.ts');
const { openSyncChange } = await import('../src/app/lib/nest/nest-sync-seal.ts');
const restSecret = Object.values(JSON.parse(store.get('aregoland_nest_rest_secrets') ?? '{}'))[0];
const restKeys = restSecret ? await nestRestKeys(restSecret) : null;
const pushed = [];
for (const c of pushes[0]?.changes ?? []) {
  ok(c.pot !== 'note3041k' && c.id !== 'n1', '3: the pot and id leave this device as tags only', `${c.pot}:${c.id}`);
  const o = restKeys ? await openSyncChange(restKeys, c) : null;
  if (o) pushed.push(o);
}
ok(pushes.length === 1 && pushed.some((c) => c.pot === 'note3041k' && c.id === 'n1' && c.op === 'upsert'),
  '3: the next push sends the full state', `pushes=${pushes.length} changes=${JSON.stringify(pushed.map((c) => `${c.pot}:${c.id}`))}`);
ok(readMap(PUSHED)[KEY] === 1000, '3: after the full push the pushed marker is set again', JSON.stringify(readMap(PUSHED)));

console.log(failed ? `\n${failed} check(s) FAILED` : '\nall checks passed');
process.exit(failed ? 1 : 0);
