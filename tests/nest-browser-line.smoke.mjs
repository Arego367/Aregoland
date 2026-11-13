// Smoke: a browser hands the pot to its Nest over the direct line (4354e; card
// 10 „Nest — online as a device", „A browser reaches its Nest over the line").
//
// A person whose only devices are browsers: the page is served over https and
// cannot call the Nest's plain address at home (mixed content). Before 4354e the
// byte transport and the sync bridge did not start in a browser at all, so the
// Nest never got the pot — and never the waiting orders it carries.
//
// Driven: the REAL sync bridge (`nest-sync-bridge.ts`: start, push, pull) and the
// REAL `nestFetch` (`nest-auth.ts`) in a browser (no Tauri), against the REAL
// byte server with its sync store and its carrier (`nest-carrier.js`) on a temp
// folder. Only the werift channel is a function call (the line route the byte
// transport registers): it runs the request on the Nest exactly as signed.
//
//   1. nothing is ever fetched at the Nest's home address — every request
//      takes the line;
//   2. the bridge starts in the browser, pushes its waiting order, and the
//      Nest's carrier carries it;
//   3. a sister's order on the Nest comes back to the browser with the pull;
//   4. without an open line `nestFetch` fails at once (no address call);
//   5. an https Nest (a rented server, 10.25) is still fetched by address, and
//      the native app keeps its own fetch;
//   6. a browser without a Nest starts nothing — it starts once an entered
//      list names one.
//
// Mutant (tests/mutants/tests/nest-browser-line.smoke.mjs.patch): `nestFetch`
// tries the address first again — 1 goes red.
//
// Run:  npx tsx tests/nest-browser-line.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

let failed = 0;
async function check(name, fn) {
  try { await fn(); console.log(`  ok  ${name}`); }
  catch (err) { failed++; console.log(`  RED ${name}: ${err?.stack ?? err}`); }
}

// ── A browser page on https ──────────────────────────────────────────────────
const mem = {};
globalThis.localStorage = {
  getItem: (k) => (k in mem ? mem[k] : null),
  setItem: (k, v) => { mem[k] = String(v); },
  removeItem: (k) => { delete mem[k]; },
  key: (i) => Object.keys(mem)[i] ?? null,
  get length() { return Object.keys(mem).length; },
};
globalThis.indexedDB = { open() { const r = {}; queueMicrotask(() => { r.error = new Error('no idb'); r.onerror?.(); }); return r; } };
const listeners = new Map();
globalThis.window = globalThis;
globalThis.addEventListener = (type, fn) => { if (!listeners.has(type)) listeners.set(type, new Set()); listeners.get(type).add(fn); };
globalThis.removeEventListener = (type, fn) => { listeners.get(type)?.delete(fn); };
globalThis.dispatchEvent = (e) => { for (const fn of [...(listeners.get(e.type) ?? [])]) fn(e); return true; };
globalThis.Event ??= class Event { constructor(type) { this.type = type; } };
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.location = { protocol: 'https:', host: 'app.aregoland.eu', hostname: 'app.aregoland.eu', href: 'https://app.aregoland.eu/', origin: 'https://app.aregoland.eu' };
globalThis.document = { visibilityState: 'visible', addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
Object.defineProperty(globalThis, 'navigator', { value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true });
const SECRET = 'secret-nest-browser-line-4354e';
const EUDI = 'b'.repeat(64);
mem.aregoland_eudi_hash = EUDI;
mem.aregoland_account_secret = SECRET;
mem.aregoland_identity = JSON.stringify({ deviceId: 'AC-4354-E000-B001', keyType: 'software', displayName: 'Browser', createdAt: '2026-11-01T00:00:00.000Z' });

// ── The Nest ─────────────────────────────────────────────────────────────────
const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { openSyncStore } = await import('../daemon/nest/sync-store.js');
const { createNestCarrier } = await import('../daemon/nest/nest-carrier.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { smokePort } = await import('../signaling-server/test-port.mjs');
const dir = mkdtempSync(join(tmpdir(), 'nest-browser-line-'));
const store = openNestStore(dir);
const nestStorage = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
const syncStore = openSyncStore(store.db);
const NEST_ID = 'AC-4354-E000-0000';
const sent = [];
const carrier = createNestCarrier({ line: { send: (f) => sent.push(f), isOnline: () => true }, nestId: NEST_ID, syncStore });
const cfg = { bytePort: await smokePort(), byteHost: '127.0.0.1', byteMaxBytes: 1 << 20, allowedOrigins: '', dataDir: join(dir, 'data') };
const handle = startByteServer({ cfg, nestStorage, accountSecret: SECRET, store, syncStore, account: { deviceId: NEST_ID, deviceName: 'Nest' } });
await once(handle.server, 'listening');
const LOCAL = `http://127.0.0.1:${cfg.bytePort}`;

// The Nest's address at home — the browser page may not call it.
const HOME = 'http://nest.home.lan:7777';
const ep = { url: HOME, deviceId: NEST_ID };
mem.aregoland_nest_endpoints = JSON.stringify([ep]);

const realFetch = globalThis.fetch;
/** Every call the page made itself, by address. */
const addressCalls = [];
globalThis.fetch = async (url, init) => {
  const u = String(url);
  addressCalls.push(u);
  if (u.startsWith(HOME)) throw new TypeError('Mixed Content: blocked');
  if (u.startsWith('https://nest.rented.example')) return new Response('{"ok":true}', { status: 200 });
  return realFetch(url, init);
};

// The line (the byte transport's `httpOverLine`): the request runs on the Nest
// exactly as signed — a function call instead of the werift channel.
const { setNestLineRoute, nestFetch, addressBlockedHere, NestUnreachableError } = await import('../src/app/lib/nest/nest-auth.ts');
let lineOpen = true;
const lineCalls = [];
setNestLineRoute(async (url, init, authorization) => {
  if (!lineOpen) return null;
  lineCalls.push(new URL(url).pathname);
  const headers = { ...(init.headers ?? {}), authorization };
  return realFetch(LOCAL + new URL(url).pathname + new URL(url).search, { ...init, headers });
});

const { whenCards } = await import('../src/app/lib/core/app-core.ts');
await whenCards();
const engine = await import('../src/app/lib/sync-engine.ts');
const { getDeviceSync } = await import('../src/app/lib/device-sync.ts');
const { startNestSyncBridge, NestSyncBridge } = await import('../src/app/lib/nest/nest-sync-bridge.ts');
const { waitForNestInBrowser, NEST_ENDPOINTS_SYNCED_EVENT } = await import('../src/app/lib/nest/nest-byte-transport.ts');
const { sealSyncChange } = await import('../src/app/lib/nest/nest-sync-seal.ts');
const { nestRestKeysFor } = await import('../src/app/lib/nest/nest-rest-secret.ts');
const { deriveNestByteMaterial } = await import('../src/app/lib/nest/nest-byte-crypto.ts');

// The browser's waiting order (the pot as the engine reads it).
const TARGET = 'AC-4354-E000-C001';
const ORDER = {
  id: `${TARGET}|r-4354e-1`, target: TARGET, triesUntil: Date.now() + 3_600_000, attemptsBy: {},
  updatedAt: new Date(Date.now() - 1000).toISOString(),
  carry: { v: 1, id: 'carry-4354e-0001', from: 'AC-4354-E000-B001', jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' }, sealed: 'PWv1.fuer-das-Ziel' },
  text: 'aus-dem-Browser-4354e',
};
engine.registerSyncPot({
  pot: engine.definePot('delivery_order'),
  idOf: (i) => i.id,
  updatedAtOf: (i) => i.updatedAt,
  applyUpsert: () => true,
  applyRemove: () => true,
  readState: () => [ORDER],
});
const events = [];
getDeviceSync().injectEvent = (e) => { events.push(e); };
const wait = async (cond, ms = 5000) => { for (let t = 0; t < ms && !cond(); t += 20) await new Promise((r) => setTimeout(r, 20)); return cond(); };

try {
  await check('1 the home address is blocked for the page and never called — nestFetch takes the line', async () => {
    assert.strictEqual(addressBlockedHere(`${HOME}/nest/sync/pull`), true);
    const mat = await deriveNestByteMaterial(EUDI, SECRET);
    const res = await nestFetch(`${HOME}/nest/rest-wraps`, {}, mat.authToken);
    assert.strictEqual(res.status, 200, 'the Nest answered over the line');
    assert.ok(lineCalls.includes('/nest/rest-wraps'));
    assert.deepStrictEqual(addressCalls.filter((u) => u.startsWith(HOME)), [], 'no call at the home address');
  });

  await check('2 the bridge starts in the browser, pushes the waiting order, and the Nest carries it', async () => {
    await startNestSyncBridge();
    const pushed = await wait(() => syncStore.itemsOfPot('delivery_order').length === 1);
    assert.ok(pushed, 'the order lies in the Nest\'s sync store');
    const n = await carrier.tick();
    assert.strictEqual(n, 1, 'the carrier sent it');
    const f = sent.find((x) => x.type === 'nest_carry');
    assert.ok(f && f.room === `inbox:${TARGET}` && f.sealed === 'PWv1.fuer-das-Ziel', 'the sealed packet as the browser hung it on');
    assert.deepStrictEqual(addressCalls.filter((u) => u.startsWith(HOME)), [], 'still no call at the home address');
  });

  await check('3 a sister\'s order on the Nest comes back to the browser with the pull', async () => {
    const mat = await deriveNestByteMaterial(EUDI, SECRET);
    const keys = await nestRestKeysFor(HOME, mat, SECRET);
    assert.ok(keys, 'the Nest\'s rest keys, over the line');
    const sis = { ...ORDER, id: `${TARGET}|r-4354e-2`, text: 'von-der-Schwester-4354e', carry: { ...ORDER.carry, id: 'carry-4354e-0002' } };
    const change = await sealSyncChange(keys, { pot: 'delivery_order', id: sis.id, op: 'upsert', updatedAt: new Date().toISOString(), origin: 'Schwester', item: sis });
    syncStore.applyChanges([change]);
    events.length = 0;
    const bridge = new NestSyncBridge();
    bridge.material = mat;
    bridge.materialSecret = SECRET;
    bridge.stopped = false;
    await bridge.pullPage(ep);
    const texts = events.flatMap((e) => (e.pots?.delivery_order ?? []).map((i) => i.text));
    assert.ok(texts.includes('von-der-Schwester-4354e'), `the sister's order arrived (${texts.join(',')})`);
  });

  await check('4 without an open line nestFetch fails at once, no address call', async () => {
    lineOpen = false;
    const before = addressCalls.length;
    const mat = await deriveNestByteMaterial(EUDI, SECRET);
    await assert.rejects(nestFetch(`${HOME}/nest/sync/pull?since=0`, {}, mat.authToken), (e) => e instanceof NestUnreachableError);
    assert.strictEqual(addressCalls.length, before);
    lineOpen = true;
  });

  await check('5 an https Nest is fetched by address; the native app keeps its own fetch', async () => {
    assert.strictEqual(addressBlockedHere('https://nest.rented.example/nest/health'), false);
    assert.strictEqual(addressBlockedHere('http://localhost:7777/nest/health'), false, 'a Nest on this very machine');
    globalThis.__TAURI_INTERNALS__ = {};
    try { assert.strictEqual(addressBlockedHere(`${HOME}/nest/health`), false, 'native: not a browser page'); }
    finally { delete globalThis.__TAURI_INTERNALS__; }
    globalThis.location = { ...globalThis.location, protocol: 'http:' };
    try { assert.strictEqual(addressBlockedHere(`${HOME}/nest/health`), false, 'a plain page may call a plain address'); }
    finally { globalThis.location = { ...globalThis.location, protocol: 'https:' }; }
  });

  await check('6 a browser without a Nest starts nothing — it starts once a list names one', async () => {
    delete mem.aregoland_nest_endpoints;
    let started = 0;
    assert.strictEqual(waitForNestInBrowser(() => { started++; }), true, 'it waits');
    dispatchEvent(new Event(NEST_ENDPOINTS_SYNCED_EVENT));
    assert.strictEqual(started, 0, 'an empty list starts nothing');
    mem.aregoland_nest_endpoints = JSON.stringify([ep]);
    dispatchEvent(new Event(NEST_ENDPOINTS_SYNCED_EVENT));
    dispatchEvent(new Event(NEST_ENDPOINTS_SYNCED_EVENT));
    assert.strictEqual(started, 1, 'started once with the synced list');
    assert.strictEqual(waitForNestInBrowser(() => { started++; }), false, 'with a Nest entered: at once');
    globalThis.__TAURI_INTERNALS__ = {};
    delete mem.aregoland_nest_endpoints;
    try { assert.strictEqual(waitForNestInBrowser(() => {}), false, 'native starts at once, as ever'); }
    finally { delete globalThis.__TAURI_INTERNALS__; }
  });
} finally {
  handle.server.close();
  store.db.close();
  rmSync(dir, { recursive: true, force: true });
}

console.log(failed ? `\n${failed} RED` : '\nall green');
process.exit(failed ? 1 : 0);
