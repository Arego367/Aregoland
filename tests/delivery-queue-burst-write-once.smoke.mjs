// Smoke 4301 — a burst of arrivals, receipts and deadlines writes the delivery
// queue once, not once each.
//
// The page-load measuring named it on kind2 (Linux): in the first minute after
// every start the queue (~200 000 characters) was written ~245 times, blocks of
// 3.5–4.8 s. Once the app's start switched it on (`holdDeliveryWrites`), an
// order arriving from an own device, a receipt clearing orders and a deadline
// pass wait with the attempt counter (3672) and are written once; every read
// sees them at once, the touched deadlines still travel, a new order is still
// written at once (P16), and a queue first stored by the wait is not handed to
// an account that came in meanwhile.
//
// Runs as:  npx tsx tests/delivery-queue-burst-write-once.smoke.mjs
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const store = new Map();
const writes = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { writes.set(k, (writes.get(k) ?? 0) + 1); store.set(k, String(v)); },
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

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("✗", m); failed++; } else console.log("✓", m); };

const ME = "a1a1a1a1a1a1a1a1a1a1a1a1";
const SISTER = "a2a2a2a2a2a2a2a2a2a2a2a2";
const T = ["b1b1b1b1b1b1b1b1b1b1b1b1", "b2b2b2b2b2b2b2b2b2b2b2b2", "b3b3b3b3b3b3b3b3b3b3b3b3"];
const IDENTITY = "aregoland_identity";
localStorage.setItem(IDENTITY, JSON.stringify({ deviceId: ME, keyType: "jwk" }));
const q = await import("../src/app/lib/delivery-queue.ts");
q.initDeliveryQueueSync();
const history = await import("../src/app/lib/sync-engine.ts");

const KEY = "aregoland_delivery_queue";
const now = new Date().toISOString();
const entry = (i, by = ME) => ({ id: `${T[i % 3]}|r${i}`, family: "text", kind: "message", target: T[i % 3], receipt: `r${i}`, order: { pad: "x".repeat(200) }, queuedAt: now, updatedAt: now, createdBy: by, attemptsBy: {} });
const stored = () => JSON.parse(store.get(KEY) ?? "[]");

// Without the switch (a smoke, a vector) a removal writes at once, as before.
localStorage.setItem(KEY, JSON.stringify([entry(0), entry(1)]));
writes.clear();
ok(q.removeOrders(T[0], ["r0"]).length === 1 && writes.get(KEY) === 1, "without the switch a removal writes at once");

// The app's start.
q.holdDeliveryWrites();
const list = [];
for (let i = 0; i < 2000; i++) list.push(entry(i));
localStorage.setItem(KEY, JSON.stringify(list));
writes.clear();

// A sync burst from an own device: 300 arrivals, half new, half known.
let accepted = 0;
for (let i = 0; i < 300; i++) {
  const inc = i % 2 ? entry(i, SISTER) : entry(5000 + i, SISTER);
  if (q.deliveryOrderPot.applyUpsert({ ...inc, attemptsBy: { [SISTER]: 1 }, updatedAt: new Date(Date.now() + 1000).toISOString() })) accepted++;
}
// A receipt burst: 200 removals, one receipt each.
let removed = 0;
for (let i = 600; i < 800; i++) removed += q.removeOrders(T[i % 3], [`r${i}`]).length;
// A deadline pass for one target and arrivals removed by an own device.
q.setOrderDeadlines(T[1], Date.now() + 60_000);
for (let i = 900; i < 950; i++) q.deliveryOrderPot.applyRemove(`${T[i % 3]}|r${i}`);

ok(accepted === 300 && removed === 200, `the burst is taken (${accepted} arrivals, ${removed} removals)`);
ok((writes.get(KEY) ?? 0) === 0, `and writes nothing yet (${writes.get(KEY) ?? 0} writes) [core]`);
const seen = q.loadOrders(T[1]);
ok(!seen.some((o) => o.receipt === "r601") && seen.some((o) => o.receipt === "r5002"), "every read sees removals and arrivals at once");
ok(seen.every((o) => typeof o.triesUntil === "number"), "and the deadline pass");

const seqBefore = history.exportChangesSince(Number.MAX_SAFE_INTEGER).maxSeq;
q.flushDeliveryAttempts();
ok(writes.get(KEY) === 1, `then ONE write takes all of them (${writes.get(KEY)})`);
const after = stored();
ok(after.length === 2000 + 150 - 200 - 50, `the store holds the burst (${after.length} orders)`);
ok(!after.some((o) => o.receipt === "r700") && after.some((o) => o.receipt === "r5000"), "removed gone, arrived there");
const travelled = history.exportChangesSince(seqBefore).changes.filter((c) => c.pot === "delivery_order").length;
ok(travelled > 0, `the touched deadlines travel when written (${travelled} changes)`);

// A new order is still written at once (P16).
writes.clear();
ok(q.enqueueOrder("text", "message", T[0], "neu-1", { msgId: "neu-1" }) === true && writes.get(KEY) === 1, "a new order is written at once");
q.flushDeliveryAttempts();

// A device without any queue yet: an arrival is stored by the wait.
store.delete(KEY);
q.deliveryOrderPot.applyUpsert({ ...entry(7000, SISTER) });
q.flushDeliveryAttempts();
ok(stored().length === 1, "a first arrival on an empty device is stored");

// The account wiped inside the wait (queue and identity gone): nothing written back.
store.delete(KEY);
q.deliveryOrderPot.applyUpsert({ ...entry(7001, SISTER) });
store.delete(IDENTITY);
localStorage.setItem(IDENTITY, JSON.stringify({ deviceId: "c1c1c1c1c1c1c1c1c1c1c1c1", keyType: "jwk" }));
writes.clear();
q.flushDeliveryAttempts();
ok(!store.has(KEY) && !(writes.get(KEY) > 0), "an arrival of the old account is not written into the new one");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all green");
process.exit(0);
