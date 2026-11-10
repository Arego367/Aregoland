// Smoke 3644 — reading the delivery queue does not parse all of it each time.
//
// The test devices' page-load measuring named the queue key: read ~290 times
// a minute, 1.6 million characters each on the freund device, blocks of 9 s;
// the iPhone's page was ended by iOS every few minutes. A read now parses only
// when the stored text changed; a change is seen at once.
//
// Runs as:  npx tsx tests/delivery-queue-parse-once.smoke.mjs
import { webcrypto } from "node:crypto";
if (!globalThis.crypto) globalThis.crypto = webcrypto;

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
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

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("✗", m); failed++; } else console.log("✓", m); };

const ME = "a1a1a1a1a1a1a1a1a1a1a1a1";
const T = ["b1b1b1b1b1b1b1b1b1b1b1b1", "b2b2b2b2b2b2b2b2b2b2b2b2", "b3b3b3b3b3b3b3b3b3b3b3b3"];
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, keyType: "jwk" }));
const q = await import("../src/app/lib/delivery-queue.ts");

const now = new Date().toISOString();
const list = [];
for (let i = 0; i < 3000; i++) list.push({ id: `${T[i % 3]}|r${i}`, family: i % 2 ? "text" : "calendar", kind: null, target: T[i % 3], receipt: `r${i}`, order: { pad: "x".repeat(200) }, queuedAt: now, updatedAt: now, createdBy: ME, attemptsBy: {} });
localStorage.setItem("aregoland_delivery_queue", JSON.stringify(list));

const realParse = JSON.parse;
let bigParses = 0;
JSON.parse = function (text, ...rest) { if (typeof text === "string" && text.length > 100_000) bigParses++; return realParse.call(this, text, ...rest); };

let seen = 0;
for (let i = 0; i < 200; i++) { seen += q.loadOrdersOf(T[i % 3], "text").length; q.targetsWithOrders(); q.loadOrdersOfFamily("calendar"); }
ok(seen === 200 * 500, "every read finds its orders");
// 4454u: the rules (filter, order) are the core's, so each kind of read has
// its own answer — the three targets' text orders and the calendar family are
// four large answers. Each is parsed once (the read cache in
// delivery-queue.ts, keyed by the core's answer text); an unchanged queue is
// never parsed again, however often it is read. The core keeps its own parse
// of the stored text (`OrderQueue::read`).
ok(bigParses <= 4, `600 reads of an unchanged queue parse each kind of read once (${bigParses} of 4) [core]`);

const a = q.loadOrders(T[0]);
a.push({ fake: true });
ok(q.loadOrders(T[0]).length === 1000, "a caller changing its array does not change the next read");

ok(q.removeOrders(T[0], ["r0", "r3"]).length === 2, "a removal goes through");
ok(q.loadOrders(T[0]).length === 998 && !q.loadOrders(T[0]).some((o) => o.receipt === "r0"), "and the next read sees it at once");

JSON.parse = realParse;
if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all green");
process.exit(0);
