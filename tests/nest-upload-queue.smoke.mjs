// Smoke: die Nest-Warteschlange des Byte-Transports (2916c) — „beim nächsten
// Treffen erneut anbieten", seit 577h versprochen, jetzt gebaut.
//
// Gefahren wird der ECHTE Transport (`nest-byte-transport.ts`) gegen den ECHTEN
// Daemon (`daemon/nest/byte-server.js`) über HTTP:
//
//   1. Nest aus: „In mein Nest legen" → nichts bestätigt, die Datei liegt lokal,
//      der Eintrag steht in der Warteschlange.
//   2. Nest wieder an, Anstoß (wie App-Start / Netz zurück) → der Eintrag geht
//      raus, das Nest hält den Inhalt, die Warteschlange ist leer.
//   3. `not-this` mit Erlaubnis: kommt es erst über die Warteschlange aufs
//      Nest, weicht die lokale Kopie danach — vorher nie.
//   4. Nest voll → der Eintrag bleibt, mit den Zahlen des Nests; Platz wieder
//      da → er geht raus.
//   5. Ein Eintrag, dessen Bytes lokal fehlen, fällt still weg.
//
// Lauf:  npx tsx tests/nest-upload-queue.smoke.mjs

import assert from 'node:assert';
import { once } from 'node:events';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

// ── Browser-Globals (vor dem Import setzen) ──────────────────────────────────
const lsStore = new Map();
globalThis.localStorage = {
  getItem: (k) => (lsStore.has(k) ? lsStore.get(k) : null),
  setItem: (k, v) => lsStore.set(k, String(v)),
  removeItem: (k) => lsStore.delete(k),
  clear: () => lsStore.clear(),
  key: (i) => Array.from(lsStore.keys())[i] ?? null,
  get length() { return lsStore.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: 'https:', host: 'localhost', hostname: 'localhost', href: 'https://localhost/', origin: 'https://localhost' };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.Event = class { constructor(type) { this.type = type; } };
Object.defineProperty(globalThis, 'navigator', {
  value: { userAgent: 'node', language: 'de', onLine: true }, configurable: true,
});

/** Minimales IndexedDB für den Nest-Byte-Speicher (wie in auto-upload-cellular). */
function installFakeIndexedDb() {
  const stores = new Map();
  const later = (fn) => queueMicrotask(fn);
  const makeRequest = (compute) => {
    const req = {};
    later(() => { req.result = compute(); req.onsuccess?.(); });
    return req;
  };
  const objectStore = (name) => {
    const rows = stores.get(name);
    return {
      put: (obj) => makeRequest(() => { rows.set(obj.hash, obj); return undefined; }),
      get: (key) => makeRequest(() => rows.get(key) ?? undefined),
      getKey: (key) => makeRequest(() => (rows.has(key) ? key : undefined)),
      delete: (key) => makeRequest(() => { rows.delete(key); return undefined; }),
      createIndex: () => {},
      index: () => ({ getAll: (area) => makeRequest(() => [...rows.values()].filter((r) => r.area === area)) }),
    };
  };
  const db = {
    objectStoreNames: { contains: (n) => stores.has(n) },
    createObjectStore: (n) => { stores.set(n, new Map()); return objectStore(n); },
    transaction: (name) => {
      const tx = { objectStore: () => objectStore(name) };
      later(() => later(() => tx.oncomplete?.()));
      return tx;
    },
  };
  globalThis.indexedDB = {
    open: () => {
      const req = { result: db };
      later(() => { req.onupgradeneeded?.(); req.onsuccess?.(); });
      return req;
    },
  };
}
installFakeIndexedDb();

const { createFsStorage } = await import('../daemon/nest/fs-storage.js');
const { openNestStore } = await import('../daemon/nest/account-store.js');
const { createNestStorage } = await import('../daemon/nest/nest-storage.js');
const { startByteServer } = await import('../daemon/nest/byte-server.js');
const { deriveNestByteMaterial } = await import('../daemon/nest/nest-byte-crypto.js');
const { smokePort } = await import('../signaling-server/test-port.mjs');
const { getNestByteTransport } = await import('../src/app/lib/nest/nest-byte-transport.ts');
const { loadNestQueue, nestFullReports, nestWaitingCount } = await import('../src/app/lib/nest/nest-upload-queue.ts');
const { hasNestByteObject } = await import('../src/app/lib/nest/nest-byte-store.ts');
const { resetNestReachability } = await import('../src/app/lib/nest/nest-auth.ts');
const { nestRestKeys, nestRestAddress } = await import('../src/app/lib/nest/nest-rest-crypto.ts');

const dir = mkdtempSync(join(tmpdir(), 'nest-upload-queue-'));
const SECRET = 'account-secret-test-2916c-queue';
const NEST_ID = 'AC-2916-C0NE-ST00-0000-0000-0000';
const { key: rawKey, authToken } = deriveNestByteMaterial(SECRET);
const mat = {
  // 3835k: the app holds the Nest key as its raw bytes (the core seals).
  key: new Uint8Array(rawKey),
  authToken,
  channelId: 'test',
  // 4307h: the at-rest keys — the queue's uploads go sealed.
  rest: await nestRestKeys('4307abababababababababababababababababababababababababababababab'),
};
/** 4307h: does the Nest hold this content (sealed, under its address)? */
const holdsSealed = async (bytes) => !!nest.restObject(await nestRestAddress(mat.rest, sha(bytes)));

let handle = null;
let store = null;
let nest = null;
const cfg = { bytePort: 0, byteHost: '127.0.0.1', byteMaxBytes: 1024 * 1024, allowedOrigins: '', dataDir: dir };
async function startNest() {
  store = openNestStore(dir);
  nest = createNestStorage({ backend: createFsStorage(dir), store, limitBytes: null });
  handle = startByteServer({ cfg, nestStorage: nest, accountSecret: SECRET, store, account: { deviceId: NEST_ID } });
  await once(handle.server, 'listening');
}
function stopNest() {
  handle?.close(); handle = null;
  store?.close(); store = null;
}

const sha = (b) => createHash('sha256').update(b).digest('hex');

function setPlacements(own) {
  localStorage.setItem('aregoland_nest_placements', JSON.stringify({
    me: { deviceId: 'me', placements: own, updatedAt: '2026-10-04T00:00:00Z' },
    [NEST_ID]: { deviceId: NEST_ID, placements: {}, updatedAt: '2026-10-04T00:00:00Z' },
  }));
}

const transport = getNestByteTransport();

/** Die Warteschlange einmal ganz abarbeiten lassen (wie ein Anstoß der App).
 *  App-Start und „Netz zurück" (online) beginnen ohne die Wartezeit, die das
 *  ausgeschaltete Nest bekommen hat (3361, nest-auth.ts) — so auch hier. */
async function drain() {
  resetNestReachability();
  transport.kickQueue();
  while (transport.draining) await transport.draining;
}

async function main() {
  cfg.bytePort = await smokePort();
  const url = `http://127.0.0.1:${cfg.bytePort}`;
  // Der Transport ohne Mesh und ohne Konto-Anmeldung: nur der Nest-Weg zählt.
  transport.ownDeviceId = 'me';
  transport.stopped = false;
  transport.ensureMaterial = async () => mat;
  transport.matFor = async () => mat; // 4307p: this Nest's keys, fixed for the test
  transport.setEndpoints([{ url, deviceId: NEST_ID }]);
  setPlacements({ documents: 'all' });

  // ── 1. Nest aus ────────────────────────────────────────────────────────────
  const fileA = randomBytes(300 * 1024);
  const a = await transport.offerObject({ name: 'a.pdf', mime: 'application/pdf', blob: new Blob([fileA]), area: 'documents' });
  assert.strictEqual(a.confirmed, 0, 'Nest aus → niemand bestätigt');
  assert.ok(await hasNestByteObject(sha(fileA)), 'die Datei liegt lokal');
  let q = loadNestQueue();
  assert.strictEqual(q.length, 1, 'ein Eintrag in der Warteschlange');
  assert.deepStrictEqual(Object.keys(q[0].targets), [url], '… für genau dieses Nest');
  assert.ok(q[0].targets[url].tries >= 1, 'ein Fehlversuch vermerkt');
  console.log('  ok  1. Nest aus: lokal behalten, in der Warteschlange');

  // ── 2. Nest wieder an ──────────────────────────────────────────────────────
  await startNest();
  await drain();
  assert.ok((await holdsSealed(fileA)), 'das Nest hält den Inhalt jetzt');
  assert.strictEqual(loadNestQueue().length, 0, 'Warteschlange leer');
  console.log('  ok  2. Nest wieder an: der Eintrag ging von selbst raus');

  // ── 3. not-this: erst nach Bestätigung lokal weg ───────────────────────────
  // Erlaubnis dieses Geräts (940), Originale durch Vorschauen zu ersetzen.
  localStorage.setItem('aregoland_identity', JSON.stringify({ deviceId: 'me' }));
  localStorage.setItem('aregoland.media.reduce.consent.v1.me', '1');
  setPlacements({ documents: 'not-this' });
  stopNest();
  const fileB = randomBytes(200 * 1024);
  const b = await transport.offerObject({ name: 'b.pdf', mime: 'application/pdf', blob: new Blob([fileB]), area: 'documents' });
  assert.strictEqual(b.droppedLocal, false, 'ohne Bestätigung nichts weg');
  assert.ok(await hasNestByteObject(sha(fileB)), 'lokal behalten, solange das Nest aus ist');
  await startNest();
  await drain();
  assert.ok((await holdsSealed(fileB)), 'jetzt auf dem Nest');
  assert.strictEqual(await hasNestByteObject(sha(fileB)), false, 'mit Erlaubnis: lokal gewichen, nachdem das Nest bestätigt hat');
  // Gegenprobe: ohne Erlaubnis bleibt das Original liegen, auch nach der Bestätigung.
  localStorage.removeItem('aregoland.media.reduce.consent.v1.me');
  stopNest();
  const fileB2 = randomBytes(200 * 1024);
  await transport.offerObject({ name: 'b2.pdf', mime: 'application/pdf', blob: new Blob([fileB2]), area: 'documents' });
  await startNest();
  await drain();
  assert.ok((await holdsSealed(fileB2)), 'auf dem Nest');
  assert.strictEqual(await hasNestByteObject(sha(fileB2)), true, 'ohne Erlaubnis: bleibt lokal');
  console.log('  ok  3. not-this über die Warteschlange: weicht erst nach Bestätigung, nur mit Erlaubnis');
  setPlacements({ documents: 'all' });

  // ── 4. Nest voll ───────────────────────────────────────────────────────────
  nest.setLimit(nest.usage() + 1000);
  const fileC = randomBytes(100 * 1024);
  const c = await transport.offerObject({ name: 'c.pdf', mime: 'application/pdf', blob: new Blob([fileC]), area: 'documents' });
  assert.strictEqual(c.confirmed, 0, 'volles Nest bestätigt nicht');
  q = loadNestQueue();
  const full = q.find((i) => i.hash === sha(fileC))?.targets[url]?.full;
  assert.ok(full, 'der Eintrag trägt die Voll-Meldung');
  assert.strictEqual(full.reason, 'quota_exceeded');
  assert.strictEqual(full.neededBytes, fileC.length + 16 * Math.ceil(fileC.length / (1024 * 1024)), 'gebraucht = die versiegelte Größe (4307h)');
  assert.strictEqual(full.limitBytes, nest.usage() + 1000);
  assert.ok(nestFullReports().has(url), 'die Nest-Karte sieht „Nest ist voll" (2916d)');
  assert.strictEqual(nestWaitingCount(url), 1, '… und dass eine Datei wartet');
  // Der Mensch erhöht das Limit in der App → sofort weiter, ohne auf den Takt zu warten.
  await transport.pushNestSettings(url, { storageLimitRaw: '' });
  while (transport.draining) await transport.draining;
  assert.ok((await holdsSealed(fileC)), 'Limit erhöht → geht sofort raus');
  assert.strictEqual(loadNestQueue().length, 0);
  assert.ok(!nestFullReports().has(url), 'die Voll-Meldung ist weg');
  console.log('  ok  4. Nest voll: Eintrag bleibt mit Zahlen, Limit erhöht → geht sofort raus');

  // ── 5. Bytes lokal weg → Eintrag fällt weg ─────────────────────────────────
  stopNest();
  const fileD = randomBytes(1000);
  await transport.offerObject({ name: 'd.pdf', mime: 'application/pdf', blob: new Blob([fileD]), area: 'documents' });
  assert.strictEqual(loadNestQueue().length, 1);
  const { deleteNestByteObject } = await import('../src/app/lib/nest/nest-byte-store.ts');
  await deleteNestByteObject(sha(fileD));
  await startNest();
  await drain();
  assert.strictEqual(loadNestQueue().length, 0, 'ohne Bytes nichts mehr zu tun');
  console.log('  ok  5. Bytes lokal weg: Eintrag fällt still weg');
}

main()
  .then(() => { console.log('nest-upload-queue: ALL PASS'); })
  .catch((err) => { console.error('nest-upload-queue: FAIL', err); process.exitCode = 1; })
  .finally(() => {
    transport.stopped = true;
    stopNest();
    rmSync(dir, { recursive: true, force: true });
    setTimeout(() => process.exit(process.exitCode ?? 0), 50);
  });
