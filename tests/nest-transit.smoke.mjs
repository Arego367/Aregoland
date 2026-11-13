// 4352d — the own Nest as byte source of waiting files.
//
// Phone A parks a file for C (the order names its medium, 4352b). A puts the
// bytes on its own Nest into the hidden folder of waiting files
// (`nest-transit.ts`), one entry per order. A goes off and NO own device is
// reachable: sister B takes the bytes from the Nest, checked against the
// ORDER. C's receipt removes the order — the next round takes the entry out,
// and the Nest frees bytes no entry names.
//
// The Nest is a stand-in with the transport's folder calls (their sealing at
// rest is proven by the Nest's own smokes); the pot, the media stores and the
// rounds are the real ones.
//
// Run:  npx tsx tests/nest-transit.smoke.mjs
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
const fetcher = await import("../src/app/lib/file-order-fetch.ts");
const transit = await import("../src/app/lib/nest/nest-transit.ts");
q.initDeliveryQueueSync();

// ── The own Nest: folders of entries, objects by content, freed when unnamed ─
const nest = { folders: new Map(), objects: new Map(), uploads: 0 };
const entriesOf = (id) => { if (!nest.folders.has(id)) nest.folders.set(id, new Map()); return nest.folders.get(id); };
const named = (hash) => [...nest.folders.values()].some((f) => [...f.values()].some((e) => e.hash === hash));
const T = {
  getEndpoints: () => [{ url: "http://nest.test" }],
  async folderEntries(_u, id) { return [...entriesOf(id).values()].map((e) => ({ ...e })); },
  async folderUpload(_u, job) { nest.uploads++; nest.objects.set(job.hash, job.blob); return true; },
  async folderChange(_u, id, patch) {
    const f = entriesOf(id);
    let put = 0, removed = 0;
    for (const e of patch.put ?? []) { if (nest.objects.has(e.hash)) { f.set(e.path, { ...e }); put++; } }
    for (const p of patch.remove ?? []) { if (f.delete(p)) removed++; }
    for (const h of [...nest.objects.keys()]) if (!named(h)) nest.objects.delete(h); // unpinned, unnamed → freed
    return { put, removed, missing: [], refused: [] };
  },
  async folderDownload(_u, hash) {
    const b = nest.objects.get(hash);
    if (!b) return null;
    return sha(new Uint8Array(await b.arrayBuffer())) === hash ? b : null; // downloadFromNest checks the fingerprint
  },
};

const raumA = [A_ID, C_ID].sort().join(":");
const raumB = [B_ID, C_ID].sort().join(":");
const file = new Uint8Array(300_000).map((_, i) => (i * 17 + 3) % 253);
const fileSha = sha(file);
const MID = "cm-4352d000000000a1";

// ── A parks the file, its round puts the bytes on the Nest ──────────────────
await on(A_ID, async () => {
  await media.storeRetrievedChatMediaBlob({ id: MID, type: "file", mime: "application/pdf", origin: "direct", blob: new Blob([file]) });
  ok(await chats.savePendingFile(raumA, { msgId: "f-nest", mediaId: MID, fileName: "brief.pdf", fileMime: "application/pdf" }), "A parks a file for C");
});
for (let i = 0; i < 200 && !q.loadOrders(C_ID).find((o) => o.receipt === "f-nest")?.order.hash; i++) await settle(20);
const order = q.loadOrders(C_ID).find((o) => o.receipt === "f-nest");
ok(order?.order.hash === fileSha, "precondition: the order names the hash");
const r1 = await on(A_ID, () => transit.reconcileTransit(T, fetcher.TRANSIT_POT));
ok(r1.put === 1 && nest.objects.has(fileSha), `1a: A's round puts the bytes on its Nest (${JSON.stringify(r1)})`);
const entry = entriesOf(transit.TRANSIT_FOLDER_ID).get(order.id);
ok(!!entry && entry.hash === fileSha && entry.size === file.length, "1b: one entry in the hidden folder, under the ORDER's id");
const r2 = await on(A_ID, () => transit.reconcileTransit(T, fetcher.TRANSIT_POT));
ok(r2.put === 0 && nest.uploads === 1, "1c: a second round puts nothing up again");
ok(await on(B_ID, () => transit.reconcileTransit(T, fetcher.TRANSIT_POT)).then((r) => r.put === 0 && r.removed === 0), "1d: the sister's round neither puts up A's file nor takes the entry");
// The media store keeps opened big media in this process's memory — filed once more on A (see file-sister-delivery).
await on(A_ID, () => media.storeRetrievedChatMediaBlob({ id: MID, type: "file", mime: "application/pdf", origin: "direct", blob: new Blob([file]) }));

// ── 2) A is off, no own device reachable: B takes the bytes from the Nest ───
q.noteIntroduced(C_ID, true);
const offline = {
  isRunning: () => true,
  hasReachableOwnDevice: () => false,
  fetchHeldMediaBlob: async () => null,
  nestBytes: (h) => transit.fetchTransitBytes(T, h),
};
ok(await on(B_ID, () => media.getChatMediaBlob(MID)) === null, "2a: precondition: B lacks the bytes");
const n = await on(B_ID, () => fetcher.fetchMissingFileBytes(offline));
ok(n === 1, `2b: with no own device reachable, B fetched the bytes from the Nest (${n})`);
const atB = await on(B_ID, () => media.getChatMediaBlob(MID));
ok(atB && sha(new Uint8Array(await atB.arrayBuffer())) === fileSha, "2c: B holds them under the same mediaId, byte for byte");

// ── 3) Bytes on the Nest that do not match the order are refused ───────────
const MID2 = "cm-4352d000000000a2";
const lie = new Uint8Array(5000).fill(4);
await on(A_ID, async () => {
  await media.storeRetrievedChatMediaBlob({ id: MID2, type: "file", mime: "text/plain", origin: "direct", blob: new Blob([lie]) });
  await chats.savePendingFile(raumA, { msgId: "f-lie", mediaId: MID2, fileName: "x.txt", fileMime: "text/plain", size: 5000, hash: "1".repeat(64) });
});
nest.objects.set("1".repeat(64), new Blob([lie])); // a Nest that answers the hash with other bytes
const forged = { ...offline, nestBytes: async (h) => nest.objects.get(h) ?? null }; // without the download's own check
ok(await on(B_ID, () => fetcher.fetchMissingFileBytes(forged)) === 0 && await on(B_ID, () => media.getChatMediaBlob(MID2)) === null,
   "3: bytes that do not match the order's hash are not filed, from the Nest either");
nest.objects.delete("1".repeat(64));
await on(B_ID, () => chats.removePendingFiles(raumB, ["f-lie"]));

// ── 4) The receipt removes the order — the round takes the entry, the Nest the bytes
ok((await on(B_ID, () => chats.removePendingFiles(raumB, ["f-nest"]))).length === 1, "4a: C's receipt on B's line clears the order");
const r3 = await on(B_ID, () => transit.reconcileTransit(T, fetcher.TRANSIT_POT));
ok(r3.removed === 1 && !entriesOf(transit.TRANSIT_FOLDER_ID).has(order.id), `4b: the next round (on any own device) takes the entry out (${JSON.stringify(r3)})`);
ok(!nest.objects.has(fileSha), "4c: … and the Nest frees the bytes no entry names");

// ── 5) An entry whose order this device has not seen ────────────────────────
const fresh = entriesOf(transit.TRANSIT_FOLDER_ID);
nest.objects.set("2".repeat(64), new Blob([new Uint8Array(3)]));
nest.objects.set("3".repeat(64), new Blob([new Uint8Array(3)]));
fresh.set(`${C_ID}|f-sister-new`, { path: `${C_ID}|f-sister-new`, hash: "2".repeat(64), size: 3, mtime: Date.now() });
fresh.set(`${C_ID}|f-ancient`, { path: `${C_ID}|f-ancient`, hash: "3".repeat(64), size: 3, mtime: Date.now() - transit.TRANSIT_ORPHAN_MS - 1000 });
await on(A_ID, () => transit.reconcileTransit(T, fetcher.TRANSIT_POT));
ok(fresh.has(`${C_ID}|f-sister-new`), "5a: a fresh entry whose order has not reached this device yet stays");
ok(!fresh.has(`${C_ID}|f-ancient`), "5b: an entry older than the orphan time without its order goes");

// ── 6) The hidden folder is no folder of the person's ───────────────────────
const { deliveryAsk } = await import("../src/app/lib/core/delivery-core.ts");
ok(deliveryAsk({ q: "transitOrphanMs" }) === transit.TRANSIT_ORPHAN_MS, "6a: the orphan time named on the web is the core's");
ok(transit.isTransitFolder(transit.TRANSIT_FOLDER_ID) && !transit.isTransitFolder("photos-folder"), "6: the hidden folder is recognised, nothing else is");

console.log(failed ? `\n${failed} FAILED` : "\nALL GREEN");
process.exit(failed ? 1 : 0);
