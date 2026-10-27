// Smoke 3948 — a fold over many sendings reads the sending ledger once.
//
// The page-load measuring named it on kind (Android) after a start with a full
// queue: the ledger (~225k characters) was read 24 119 times in one minute
// (5.4 G characters), blocks of up to 19.6 s. Every `readSending` takes the
// stored text again to see whether it changed from outside, and the Menschen
// list folds every ended chat sending — one full read per sending, on every
// change event. Now the fold takes the ledger once; the states stay the same.
//
// Runs as:  npx tsx tests/sending-read-one-pass.smoke.mjs
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const KEY = "aregoland_sending_ledger";
const store = new Map();
let ledgerReads = 0;
globalThis.localStorage = {
  getItem: (k) => { if (k === KEY) ledgerReads++; return store.has(k) ? store.get(k) : null; },
  setItem: (k, v) => store.set(k, String(v)),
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
if (typeof globalThis.Event !== "function") globalThis.Event = class Event { constructor(type) { this.type = type; } };
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
// No file waits: an IndexedDB that opens and holds nothing.
const emptyStore = {
  get: () => { const r = {}; queueMicrotask(() => { r.result = undefined; r.onsuccess?.(); }); return r; },
  getAll: () => { const r = {}; queueMicrotask(() => { r.result = []; r.onsuccess?.(); }); return r; },
  getAllKeys: () => { const r = {}; queueMicrotask(() => { r.result = []; r.onsuccess?.(); }); return r; },
  put: () => ({}), delete: () => ({}),
  indexNames: { contains: () => true }, createIndex: () => {},
  index: () => ({ openKeyCursor: () => ({}), openCursor: () => ({}) }),
};
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => emptyStore,
        transaction: () => { const tx = { objectStore: () => emptyStore }; queueMicrotask(() => tx.oncomplete?.()); return tx; },
        onversionchange: null,
      };
      req.onupgradeneeded?.();
      req.onsuccess?.();
    });
    return req;
  },
};
globalThis.IDBKeyRange = { bound: (lower, upper) => ({ lower, upper }) };

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("✗", m); failed++; } else console.log("✓", m); };

const ME = "a1a1a1a1a1a1a1a1a1a1a1a1";
const ANNA = "b1b1b1b1b1b1b1b1b1b1b1b1";
store.set("aregoland_identity", JSON.stringify({ deviceId: ME, keyType: "jwk" }));

// 400 chat sendings to Anna: 200 whose order ended and left (mark in the
// ledger), 200 reached. Written straight into the store — a stand from before.
const N = 400;
const records = [];
for (let i = 0; i < N; i++) {
  const id = `m${i}`;
  const ended = i % 2 === 0;
  records.push({
    id: `chat:${id}`,
    parked: { [ANNA]: id },
    reached: ended ? {} : { [ANNA]: id },
    ...(ended ? { ended: { [ANNA]: id } } : {}),
    updatedAt: "2026-10-27T10:00:00.000Z",
  });
}
store.set(KEY, JSON.stringify(records));

const read = await import("../src/app/lib/sending-read.ts");
const ids = records.map((r) => r.id.slice("chat:".length));

ledgerReads = 0;
const { states } = await read.readChatSendingStates(ids);
ok(ledgerReads <= 2, `the states of ${N} sendings read the ledger ${ledgerReads}× [core]`);
ok(states.get("m0") === "not-delivered" && states.get("m1") === "delivered"
   && [...states.values()].filter((s) => s === "not-delivered").length === N / 2,
   "and every state is the same as read one by one");

ledgerReads = 0;
await read.readUndeliveredChats();
ok(ledgerReads <= 4, `the Menschen list's undelivered chats read it ${ledgerReads}× [core]`);

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all green");
process.exit(0);
