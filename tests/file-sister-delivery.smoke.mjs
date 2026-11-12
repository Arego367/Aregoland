// 4352c — a sister device fetches the bytes of a waiting file and delivers it.
//
// Phone A sends a 20 MiB file to C while C is off: it waits as an order in the
// travelling pot (4352b), naming its medium. A's laptop B sees the order and
// FETCHES THE BYTES from A over the own byte mesh while A is still on — the
// real byte transport (`nest-byte-transport.ts`) twice, over a line in memory.
// Then A goes off, and B has everything it needs to deliver to C.
//
// Proven, with a counter-check each:
//   1. B fetches only what it may deliver (rule 3: C holds our attested list).
//   2. The bytes arrive in windows on B's disk (never whole in memory) and lie
//      in B's media store under the SAME mediaId, byte for byte; the windows go.
//   3. A goes off: B's resend source resolves the whole file, read piecewise
//      as the chunked file path reads it — C gets every byte.
//   4. The receipt on B's line clears the order for A and B.
//   5. Bytes that do not match the ORDER's hash are refused, not filed.
//   6. A second round fetches nothing; the sending device never fetches.
//
// Each device has its own IndexedDB (chosen per transaction — the stores keep
// one connection per module) and its own identity; the pot is shared, which is
// what the device sync makes of it.
//
// Run:  npx tsx tests/file-sister-delivery.smoke.mjs
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash, webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };
const settle = (ms = 30) => new Promise((r) => setTimeout(r, ms));
const sha = (b) => createHash("sha256").update(b).digest("hex");

const A_ID = "a1a1a1a1a1a1a1a1a1a1a1a1";
const B_ID = "a2a2a2a2a2a2a2a2a2a2a2a2";
const C_ID = "cccccccccccccccccccccccc";

// ── Who is speaking: the device of the running call chain ───────────────────
const als = new AsyncLocalStorage();
const dev = () => als.getStore() ?? A_ID;
const on = (d, fn) => als.run(d, fn);

// localStorage: shared (the synced pot), but the identity is each device's own.
const store = new Map();
const ident = { [A_ID]: JSON.stringify({ deviceId: A_ID, keyType: "jwk" }), [B_ID]: JSON.stringify({ deviceId: B_ID, keyType: "jwk" }) };
globalThis.localStorage = {
  getItem: (k) => (k === "aregoland_identity" ? ident[dev()] ?? null : store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { if (k === "aregoland_identity") ident[dev()] = String(v); else store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.__TAURI_INTERNALS__ = {};

// ── IndexedDB per device, the device read at every transaction ──────────────
const schema = new Map(); // db name -> Map(store -> { keyPath, indexes:Set })
const data = new Map();   // device -> db name -> store -> Map(key -> value)
const puts = new Map();   // `${device}|${db}` -> count of puts
function rowsOf(d, db, st) {
  if (!data.has(d)) data.set(d, new Map());
  const dbs = data.get(d);
  if (!dbs.has(db)) dbs.set(db, new Map());
  const stores = dbs.get(db);
  if (!stores.has(st)) stores.set(st, new Map());
  return stores.get(st);
}
function storeApi(db, st, tx) {
  const def = schema.get(db).get(st);
  const d = dev();
  const rows = rowsOf(d, db, st);
  const req = (fn) => {
    const r = {};
    tx._pending++;
    queueMicrotask(() => {
      try { r.result = fn(); r.onsuccess?.({ target: r }); } catch (e) { r.error = e; r.onerror?.(); }
      tx._pending--;
    });
    return r;
  };
  const keyOf = (v, k) => (k !== undefined ? k : v[def.keyPath]);
  const cursor = (hits, mk) => {
    const r = {}; let i = 0; tx._pending++;
    const step = () => queueMicrotask(() => {
      if (i >= hits.length) { r.result = null; r.onsuccess?.(); tx._pending--; return; }
      r.result = { ...mk(hits[i++]), continue: step }; r.onsuccess?.();
    });
    step(); return r;
  };
  return {
    put: (v, k) => req(() => { const key = keyOf(v, k); rows.set(key, structuredClone(v)); const pk = `${d}|${db}`; puts.set(pk, (puts.get(pk) ?? 0) + 1); return key; }),
    add: (v, k) => req(() => { rows.set(keyOf(v, k), structuredClone(v)); return keyOf(v, k); }),
    get: (k) => req(() => (rows.has(k) ? structuredClone(rows.get(k)) : undefined)),
    getKey: (k) => req(() => (rows.has(k) ? k : undefined)),
    getAll: () => req(() => [...rows.values()].map((v) => structuredClone(v))),
    getAllKeys: () => req(() => [...rows.keys()]),
    count: () => req(() => rows.size),
    delete: (k) => req(() => { rows.delete(k); }),
    clear: () => req(() => { rows.clear(); }),
    indexNames: { contains: (n) => def.indexes.has(n) },
    createIndex: (n) => { def.indexes.add(n); },
    index: (field) => ({
      getAll: (val) => req(() => [...rows.values()].filter((v) => v[field] === val).map((v) => structuredClone(v))),
      openKeyCursor: (range) => cursor([...rows.values()].filter((v) => !range || v.origin === range.lower?.[0]), (v) => ({ key: [v.origin, v.kind, v.storedAt], primaryKey: v.id })),
      openCursor: (range) => cursor([...rows.values()].filter((v) => !range || v.origin === range.lower?.[0]), (v) => ({ value: structuredClone(v) })),
    }),
    openCursor: () => cursor([...rows.entries()], ([k, v]) => ({ key: k, primaryKey: k, value: structuredClone(v) })),
  };
}
globalThis.indexedDB = {
  open(name) {
    const req = {};
    queueMicrotask(() => {
      const fresh = !schema.has(name);
      if (fresh) schema.set(name, new Map());
      const defs = schema.get(name);
      const db = {
        objectStoreNames: { contains: (s) => defs.has(s) },
        createObjectStore: (s, opts) => { defs.set(s, { keyPath: opts?.keyPath, indexes: new Set() }); return storeApi(name, s, { _pending: 0 }); },
        transaction: () => {
          const tx = { _pending: 0, error: null };
          tx.objectStore = (s) => storeApi(name, s, tx);
          const check = () => (tx._pending === 0 ? tx.oncomplete?.() : setTimeout(check, 0));
          setTimeout(check, 0);
          return tx;
        },
        close() {},
      };
      req.result = db;
      req.transaction = { objectStore: (s) => storeApi(name, s, { _pending: 0 }) };
      if (fresh) req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }), only: (v) => ({ lower: [v] }) };

await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const q = await import("../src/app/lib/delivery-queue.ts");
const chats = await import("../src/app/lib/chats.ts");
const media = await import("../src/app/lib/chat-media.ts");
const partials = await import("../src/app/lib/nest/nest-partial-store.ts");
const fetcher = await import("../src/app/lib/file-order-fetch.ts");
const { getNestByteTransport, MEDIA_WINDOWED_MIN_BYTES } = await import("../src/app/lib/nest/nest-byte-transport.ts");
const { deriveNestByteMaterial } = await import("../src/app/lib/nest/nest-byte-crypto.ts");
const { chunkCountForSize, readChunkBase64, base64ToBytes } = await import("../src/app/lib/file-chunk-store.ts");
q.initDeliveryQueueSync();

// ── Two byte transports over a line in memory ───────────────────────────────
const material = await deriveNestByteMaterial("e".repeat(64), "secret-4352c");
const reach = { [A_ID]: new Set(), [B_ID]: new Set() };
const devs = {};
const TA = getNestByteTransport();
const Ctor = Object.getPrototypeOf(TA).constructor;
function wire(t, me) {
  t.ownDeviceId = me; t.material = material; t.stopped = false;
  t.ensureMaterial = async () => t.material;
  t.getEndpoints = () => [];
  t.mesh = {
    reachablePeerIds: () => [...reach[me]],
    isReachable: (p) => reach[me].has(p),
    hasDirectChannel: () => false,
    channelBufferedAmount: () => 0,
    sendTo: (p, raw) => { if (reach[me].has(p)) setTimeout(() => on(p, () => devs[p].onFrame(raw, me)), 0); },
    stop() {}, nudgeAll() {}, setPeers: async () => {},
  };
  devs[me] = t;
  return t;
}
wire(TA, A_ID);
const TB = wire(new Ctor(), B_ID);
const link = (up) => { for (const [x, y] of [[A_ID, B_ID], [B_ID, A_ID]]) up ? reach[x].add(y) : reach[x].delete(y); };
link(true);

const raumA = [A_ID, C_ID].sort().join(":");
const raumB = [B_ID, C_ID].sort().join(":");
const SIZE = 20 * 1024 * 1024;
const file = new Uint8Array(SIZE).map((_, i) => (i * 131 + 7) % 251);
const fileSha = sha(file);
ok(SIZE >= MEDIA_WINDOWED_MIN_BYTES, "precondition: 20 MiB lies above the windowed-receive size");

// ── A parks the 20 MiB file for C, who is off ───────────────────────────────
const MID = "cm-4352c000000000a1";
const MID2 = "cm-4352c000000000a2";
await on(A_ID, async () => {
  await media.storeRetrievedChatMediaBlob({ id: MID, type: "file", mime: "application/zip", origin: "direct", blob: new Blob([file]) });
  ok(await chats.savePendingFile(raumA, { msgId: "f-big", mediaId: MID, fileName: "gross.zip", fileMime: "application/zip" }), "A parks the 20 MiB file for C");
});
for (let i = 0; i < 400 && !q.loadOrders(C_ID).find((o) => o.receipt === "f-big")?.order.hash; i++) await settle(25);
const order = q.loadOrders(C_ID).find((o) => o.receipt === "f-big");
ok(order?.order.hash === fileSha && order.order.size === SIZE, "the order names size and hash of the bytes (written a moment after parking)");
// The store keeps opened big media in this process's memory (one tab, one
// device) — two devices share a process here, so A's read is cleared by
// filing the same bytes on A once more (every put of an id clears it).
await on(A_ID, () => media.storeRetrievedChatMediaBlob({ id: MID, type: "file", mime: "application/zip", origin: "direct", blob: new Blob([file]) }));

// ── 1) Rule 3 first: without C holding our list, B fetches nothing ──────────
ok(await on(B_ID, () => fetcher.fetchMissingFileBytes(TB)) === 0, "1a: B may not deliver to C yet (no attested introduction) — it fetches nothing");
q.noteIntroduced(C_ID, true);
ok(await on(B_ID, () => media.getChatMediaBlob(MID)) === null, "1b: precondition: B does not hold the bytes");

// ── 2) B fetches them from A ────────────────────────────────────────────────
const PARTIALS_DB = "aregoland-nest-partials";
const putsBefore = puts.get(`${B_ID}|${PARTIALS_DB}`) ?? 0;
const n = await on(B_ID, () => fetcher.fetchMissingFileBytes(TB));
ok(n === 1, `2a: B fetched the medium of the waiting file (${n})`);
const atB = await on(B_ID, () => media.getChatMediaBlob(MID));
const bBytes = atB ? new Uint8Array(await atB.arrayBuffer()) : null;
ok(!!bBytes && bBytes.length === SIZE && sha(bBytes) === fileSha, "2b: B holds it under the SAME mediaId, byte for byte");
const windowsPut = (puts.get(`${B_ID}|${PARTIALS_DB}`) ?? 0) - putsBefore;
ok(windowsPut >= 20, `2c: it came in windows on B's disk, not whole in memory (${windowsPut} windows)`);
ok((await on(B_ID, () => partials.getNestWindows(fileSha))).size === 0, "2d: the windows are gone once it is filed");

// ── 3) A goes off; B's resend source is complete ────────────────────────────
link(false);
const pendB = await on(B_ID, () => chats.loadPendingFiles(raumB));
const fB = pendB.find((f) => f.msgId === "f-big");
ok(fB && fB.parkedHere === false && fB.mediaId === MID, "3a: B finds the order under its own room, parked elsewhere");
const src = await on(B_ID, () => media.getChatMediaBlob(fB.mediaId));
let atC = [];
const total = chunkCountForSize(src.size);
for (let i = 0; i < total; i++) atC.push(base64ToBytes(await readChunkBase64(src, i)));
const cBytes = new Uint8Array(atC.reduce((s, b) => s + b.length, 0));
let off = 0; for (const b of atC) { cBytes.set(b, off); off += b.length; }
ok(cBytes.length === SIZE && sha(cBytes) === fileSha, `3b: with A off, B's chunked read hands C every byte (${total} chunks)`);

// ── 4) The receipt on B's line clears it for A and B ────────────────────────
const weg = await on(B_ID, () => chats.removePendingFiles(raumB, ["f-big"]));
ok(weg.length === 1, "4a: C's receipt on B's line clears the order");
ok((await on(A_ID, () => chats.loadPendingFiles(raumA))).length === 0, "4b: … and A finds nothing waiting any more");

// ── 5) Bytes that do not match the order are refused ────────────────────────
link(true);
await on(A_ID, async () => {
  await media.storeRetrievedChatMediaBlob({ id: MID2, type: "file", mime: "text/plain", origin: "direct", blob: new Blob([new Uint8Array(4000).fill(9)]) });
  await chats.savePendingFile(raumA, { msgId: "f-lie", mediaId: MID2, fileName: "x.txt", fileMime: "text/plain", size: 4000, hash: "0".repeat(64) });
});
ok(await on(B_ID, () => fetcher.fetchMissingFileBytes(TB)) === 0, "5a: bytes whose hash is not the order's are not filed");
ok(await on(B_ID, () => media.getChatMediaBlob(MID2)) === null, "5b: … B's store has nothing under that id");

// ── 6) Nothing twice, and the sender never fetches ──────────────────────────
ok(await on(A_ID, () => fetcher.fetchMissingFileBytes(TA)) === 0, "6a: the sending device fetches nothing of its own orders");
ok(await fetcher.matchesOrder({ size: 3 }, new Blob([new Uint8Array(4)])) === false && await fetcher.matchesOrder({}, new Blob([new Uint8Array(4)])) === false,
   "6b: a wrong size, or an order naming neither size nor hash, is no match");

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
