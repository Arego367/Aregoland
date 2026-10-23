// Smoke 3672 — counting a send attempt does not write the whole delivery queue.
//
// The page-load measuring named it on the elternteil iPhone: after a start the
// send runs counted hundreds of attempts a minute, each wrote the whole queue
// anew (2.4 million characters, 740 times a minute, blocks of up to 52 s) and
// sent the order to the own devices; iOS ended the page and the next start
// began the next send run. The counter now waits a moment and is written once
// for all attempts that came meanwhile; every read sees it at once, every
// other write takes it along, and the orders still travel.
//
// Runs as:  npx tsx tests/delivery-queue-attempts-write-once.smoke.mjs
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
const T = ["b1b1b1b1b1b1b1b1b1b1b1b1", "b2b2b2b2b2b2b2b2b2b2b2b2", "b3b3b3b3b3b3b3b3b3b3b3b3"];
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, keyType: "jwk" }));
const q = await import("../src/app/lib/delivery-queue.ts");
q.initDeliveryQueueSync();
const history = await import("../src/app/lib/sync-engine.ts");

const KEY = "aregoland_delivery_queue";
const now = new Date().toISOString();
const list = [];
for (let i = 0; i < 3000; i++) list.push({ id: `${T[i % 3]}|r${i}`, family: "text", kind: "message", target: T[i % 3], receipt: `r${i}`, order: { pad: "x".repeat(200) }, queuedAt: now, updatedAt: now, createdBy: ME, attemptsBy: {} });
localStorage.setItem(KEY, JSON.stringify(list));
const stored = () => JSON.parse(store.get(KEY));
const storedAttempts = (i) => q.attemptsOf(stored().find((o) => o.receipt === `r${i}`));
// Travelling = a row in the sync history, from which every own device is served.
q.noteAttempt(T[0], "r2999"); q.flushDeliveryAttempts();
const seqBefore = history.exportChangesSince(Number.MAX_SAFE_INTEGER).maxSeq;
const changed = () => history.exportChangesSince(seqBefore).changes.filter((c) => c.pot === "delivery_order").length;

const realParse = JSON.parse;
let bigParses = 0;
JSON.parse = function (text, ...rest) { if (typeof text === "string" && text.length > 100_000) bigParses++; return realParse.call(this, text, ...rest); };

writes.clear();
let last = 0;
for (let i = 0; i < 300; i++) last = q.noteAttempt(T[i % 3], `r${i % 30}`);
ok(last === 10, `the counter counts at once (r29 has ${last} of 10)`);
ok(q.attemptsOf(q.loadOrders(T[2]).find((o) => o.receipt === "r29")) === 10, "and every read sees it at once");
ok((writes.get(KEY) ?? 0) === 0, `300 attempts write nothing yet (${writes.get(KEY) ?? 0} writes) [core]`);
ok(bigParses <= 1, `nor parse the queue again and again (${bigParses})`);

q.flushDeliveryAttempts();
ok(writes.get(KEY) === 1, `then ONE write takes all of them (${writes.get(KEY)})`);
ok(storedAttempts(0) === 10 && storedAttempts(29) === 10 && storedAttempts(30) === 0, "and the store holds every counted attempt");
JSON.parse = realParse;
ok(changed() === 30, `the 30 counted orders travel to the own devices (${changed()} changes)`);

// Another write in between takes the waiting attempts along.
writes.clear();
q.noteAttempt(T[0], "r0");
ok(q.removeOrders(T[1], ["r1"]).length === 1, "a removal while an attempt waits goes through");
ok(writes.get(KEY) === 1 && storedAttempts(0) === 11, "and its one write carries the waiting attempt along");
q.flushDeliveryAttempts();
ok(writes.get(KEY) === 1, "nothing left to write afterwards");

// The key wiped under the page: the waiting attempts are not written back.
q.noteAttempt(T[0], "r0");
store.delete(KEY);
q.flushDeliveryAttempts();
ok(!store.has(KEY), "a wiped queue is not written back by a waiting attempt");

// 3642at: the queue changed from outside while an attempt waits (a pot
// arrival, a restore, another tab): the flush does not put the old queue back.
store.set(KEY, JSON.stringify(list.slice(0, 2)));
q.noteAttempt(T[0], "r0");
const newer = JSON.stringify([list[0]]);
store.set(KEY, newer);
writes.clear();
q.flushDeliveryAttempts();
ok(store.get(KEY) === newer && !(writes.get(KEY) > 0), "a queue changed under the waiting attempt is not overwritten by it");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all green");
process.exit(0);
