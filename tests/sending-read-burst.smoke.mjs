// Smoke 3948 — a burst of changes re-reads a sending state once, not once per change.
//
// The page-load measuring named it on kind (Android) after a start with a full
// queue: every queue or ledger write fired a change event, and every surface
// with a sending line started a full read for EACH of them — 388 queue writes
// in the minute, the ledger read 24 119 times, blocks of up to 19.6 s. Now at
// most one read runs at a time, and the changes that came meanwhile are read
// once after it — so the last state is still the one shown.
//
// Runs as:  npx tsx tests/sending-read-burst.smoke.mjs
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const listeners = new Map();
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = (type, fn) => { (listeners.get(type) ?? listeners.set(type, new Set()).get(type)).add(fn); };
globalThis.removeEventListener = (type, fn) => { listeners.get(type)?.delete(fn); };
globalThis.dispatchEvent = (e) => { for (const fn of [...(listeners.get(e.type) ?? [])]) fn(e); return true; };
if (typeof globalThis.Event !== "function") globalThis.Event = class Event { constructor(type) { this.type = type; } };
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("✗", m); failed++; } else console.log("✓", m); };
const settle = (ms) => new Promise((r) => setTimeout(r, ms));

const { startSendingReads, SENDING_REREAD_GAP_MS } = await import("../src/app/hooks/use-sending-state.ts");
const { SENDING_LEDGER_CHANGED } = await import("../src/app/lib/sending-ledger.ts");
const { DELIVERY_QUEUE_CHANGED } = await import("../src/app/lib/delivery-queue.ts");

let changes = 0;
let reads = 0;
let shown = null;
const stop = startSendingReads(async () => {
  reads++;
  const seen = changes;
  await settle(20); // a read that takes a while (IndexedDB, the file queue)
  return { seen, nextChangeAt: null };
}, (v) => { shown = v; });
await settle(50);
ok(reads === 1 && shown?.seen === 0, "the first read runs at once");

// ── a burst in one go: 300 writes, each with its event ──────────────────────
reads = 0;
for (let i = 0; i < 300; i++) {
  changes++;
  dispatchEvent(new Event(i % 2 ? SENDING_LEDGER_CHANGED : DELIVERY_QUEUE_CHANGED));
}
await settle(SENDING_REREAD_GAP_MS + 200);
ok(reads <= 2, `300 changes in one go cost ${reads} reads [core]`);
ok(shown?.seen === 300, `and the state shown is the last one (${shown?.seen})`);

// ── changes spread over a running read: read once after it ──────────────────
reads = 0;
changes++;
dispatchEvent(new Event(SENDING_LEDGER_CHANGED));
for (let i = 0; i < 10; i++) {
  await settle(3);
  changes++;
  dispatchEvent(new Event(DELIVERY_QUEUE_CHANGED));
}
await settle(SENDING_REREAD_GAP_MS + 200);
ok(reads === 2, `changes during a read cost one read more (${reads}) [core]`);
ok(shown?.seen === changes, "and that read sees the last change");

// ── stopped: no read any more ───────────────────────────────────────────────
stop();
reads = 0;
dispatchEvent(new Event(SENDING_LEDGER_CHANGED));
await settle(SENDING_REREAD_GAP_MS + 100);
ok(reads === 0, "after the stop no change starts a read");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all green");
process.exit(0);
