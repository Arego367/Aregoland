// Smoke 3858 — a burst of parks writes the sending ledger once, and parses it never.
//
// The page-load measuring named it on kind (Android) in the start minute: 575
// ledger writes a minute, each the whole ledger (~120k characters) anew, and
// each parsed again by the next read (cache dropped on every write) — the page
// blocked a fifth of the time. Now the ledger is written a moment later, once
// for the burst; every read sees it at once; a write keeps the parse cache;
// the page going away writes at once; a store emptied or changed under the
// wait is never written over.
//
// Runs as:  npx tsx tests/sending-ledger-write-once.smoke.mjs
const store = new Map();
const sets = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { sets.set(k, (sets.get(k) ?? 0) + 1); store.set(k, String(v)); },
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
const listeners = new Map();
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { visibilityState: "visible", documentElement: {} };
globalThis.addEventListener = (type, fn) => { (listeners.get(type) ?? listeners.set(type, []).get(type)).push(fn); };
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("✗", m); failed++; } else console.log("✓", m); };

const KEY = "aregoland_sending_ledger";
const l = await import("../src/app/lib/sending-ledger.ts");
l.initSendingLedgerSync();
const writes = () => sets.get(KEY) ?? 0;
const stored = () => JSON.parse(store.get(KEY) ?? "[]");
const realParse = JSON.parse;
let ledgerParses = 0;
JSON.parse = function (text, ...rest) {
  // 4454p: the stored ledger's form (a list of records) and the core's answer
  // with the whole ledger (`{"ret":[…]}`) — a single record's answer is no
  // parse of the ledger. The core keeps its own parse cache, keyed by the
  // stored text, as the web's was.
  if (typeof text === "string" && (text.startsWith('[{"id":"chat:m') || text.startsWith('{"ret":[{"id":"chat:m'))) ledgerParses++;
  return realParse.call(this, text, ...rest);
};

// ── an empty ledger takes its first note at once ────────────────────────────
l.noteSendingParked(l.chatSending("m0"), "dev-a", "m0");
ok(writes() === 1 && stored().length === 1, "the first note into an empty ledger is stored at once");

// ── a burst: no write yet, no parse, every read sees it ─────────────────────
sets.clear();
ledgerParses = 0;
for (let i = 1; i <= 300; i++) l.noteSendingParked(l.chatSending(`m${i}`), "dev-a", `m${i}`);
for (let i = 1; i <= 50; i++) l.noteSendingReached(l.chatSending(`m${i}`), "dev-a", `m${i}`);
ok(writes() === 0, `300 parks and 50 receipts write the ledger ${writes()}× before the wait [core]`);
ok(ledgerParses === 0, `and parse it ${ledgerParses}× [core]`);
ok(l.readSending(l.chatSending("m300"))?.parked["dev-a"] === "m300"
   && l.readSending(l.chatSending("m7"))?.reached["dev-a"] === "m7", "every read sees the burst at once");

// ── the wait ends: one write with everything, the cache stays ───────────────
await new Promise((r) => setTimeout(r, l.LEDGER_SAVE_DELAY_MS + 300));
ok(writes() === 1, `after the wait the ledger is written once (${writes()}×)`);
ok(stored().length === 301 && stored().some((r) => r.id === "chat:m300"), "and the store holds the burst");
ledgerParses = 0;
l.readSending(l.chatSending("m1"));
ok(ledgerParses === 0, `a read after the write parses nothing (${ledgerParses}×)`);

// ── the page going away writes at once ──────────────────────────────────────
l.noteSendingParked(l.chatSending("late"), "dev-a", "late");
ok(!store.get(KEY).includes("chat:late"), "a new note waits");
for (const fn of listeners.get("pagehide") ?? []) fn();
ok(store.get(KEY).includes("chat:late"), "pagehide writes the waiting ledger at once");
l.noteSendingParked(l.chatSending("hidden"), "dev-a", "hidden");
document.visibilityState = "hidden";
for (const fn of listeners.get("visibilitychange") ?? []) fn();
document.visibilityState = "visible";
ok(store.get(KEY).includes("chat:hidden"), "going to the background writes it at once");

// ── an emptied store (account wiped) is not written back ────────────────────
l.noteSendingParked(l.chatSending("beforeWipe"), "dev-a", "beforeWipe");
localStorage.clear();
ok(l.readSending(l.chatSending("m1")) === null, "after the store was emptied the ledger reads empty");
l.flushSendingLedger();
ok(!store.has(KEY), "and the old ledger is not written back");
l.noteSendingParked(l.chatSending("afterWipe"), "dev-a", "afterWipe");
ok(stored().length === 1 && stored()[0].id === "chat:afterWipe", "the next note starts a fresh ledger");

// ── a stand changed from outside inside the wait wins ───────────────────────
l.noteSendingParked(l.chatSending("waits"), "dev-a", "waits");
const newer = JSON.stringify([{ id: "chat:mx", parked: { "dev-b": "mx" }, reached: {}, updatedAt: "2026-10-25T00:00:00.000Z" }]);
store.set(KEY, newer);
ok(l.readSending(l.chatSending("waits")) === null && !!l.readSending("chat:mx"), "a read sees the stand changed from outside");
l.flushSendingLedger();
ok(store.get(KEY) === newer, "a ledger changed under the wait is not overwritten by it");

JSON.parse = realParse;
if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all green");
process.exit(0);
