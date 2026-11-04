// Smoke 4340 — a burst of receipts writes a chat's ticks once, not the whole
// history once per receipt.
//
// The page-load measuring named it on kind (Android): in the first minute after
// a start one conversation (~90 000 characters) was written ~260 times, mostly
// by receipts (`onDeliveryAck` → `updateMessagesStatus`), each one rewriting
// the whole history for one tick. Once the app's start switched it on
// (`holdStatusWrites`), status changes wait and are written once per room;
// every read sees them at once, the newest status of a message wins, a save of
// the room is the newest word on its messages, a cleared history drops what
// waits, and the page going away writes them.
//
// Run:  npx tsx tests/chat-status-write-once.smoke.mjs

let failed = 0;
const ok = (label, cond) => {
  console.log((cond ? "✓ " : "✗ ") + label);
  if (!cond) failed++;
};

const store = {};
const sets = new Map();
globalThis.localStorage = new Proxy({}, {
  get(_t, k) {
    if (k === "getItem") return (key) => (key in store ? store[key] : null);
    if (k === "setItem") return (key, v) => { sets.set(key, (sets.get(key) ?? 0) + 1); store[key] = String(v); };
    if (k === "removeItem") return (key) => { delete store[key]; };
    if (k === "length") return Object.keys(store).length;
    if (k === "key") return (i) => Object.keys(store)[i] ?? null;
    throw new Error(`localStorage stand-in has no ${String(k)}`);
  },
});
const listeners = {};
globalThis.window = {
  dispatchEvent: () => true,
  addEventListener: (type, fn) => { (listeners[type] ??= []).push(fn); },
  removeEventListener: () => {},
  location: { protocol: "https:", host: "localhost", origin: "https://localhost" },
};
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const chats = await import("../src/app/lib/chats.ts");
const { saveHistory, loadHistory, updateMessagesStatus, holdStatusWrites, flushMessageStatuses, clearHistory } = chats;

const ROOM = "a:b";
const KEY = "aregoland_msg_" + ROOM;
const msg = (id, status = "pending") => ({ id, text: "hallo " + id, sender: "me", timestamp: "12:00", status, type: "text" });
const storedStatus = (id) => JSON.parse(store[KEY]).find((m) => m.id === id)?.status;
const writes = () => sets.get(KEY) ?? 0;

const list = [];
for (let i = 0; i < 300; i++) list.push(msg("m" + i));
saveHistory(ROOM, list, { mirror: false });

// Without the switch (a smoke, a vector) a status change writes at once, as before.
sets.clear();
updateMessagesStatus(ROOM, ["m0"], "delivered");
ok("without the switch a status change writes at once", writes() === 1 && storedStatus("m0") === "delivered");

// The app's start.
holdStatusWrites();
sets.clear();
for (let i = 1; i < 200; i++) updateMessagesStatus(ROOM, ["m" + i], "delivered");
// A receipt timeout in between and its later receipt: the newest status wins.
updateMessagesStatus(ROOM, ["m5"], "pending");
updateMessagesStatus(ROOM, ["m6"], "pending");
updateMessagesStatus(ROOM, ["m6"], "delivered");
ok(`200 receipts write nothing yet (${writes()} writes) [core]`, writes() === 0);
const seen = loadHistory(ROOM);
ok("every read sees the waiting ticks at once", seen.find((m) => m.id === "m150").status === "delivered" && seen.find((m) => m.id === "m250").status === "pending");
ok("the newest status of a message wins", seen.find((m) => m.id === "m5").status === "pending" && seen.find((m) => m.id === "m6").status === "delivered");

await new Promise((r) => setTimeout(r, chats.STATUS_SAVE_DELAY_MS + 200));
ok(`after the wait the ticks are written in one go (${writes()} writes) [core]`, writes() === 1);
ok("and stand as they were read", storedStatus("m150") === "delivered" && storedStatus("m5") === "pending" && storedStatus("m6") === "delivered" && storedStatus("m250") === "pending");

// A save of the room is the newest word on its messages: the open chat set
// m7 back to „pending" after its receipt was taken — the waiting tick must
// not turn it back.
sets.clear();
updateMessagesStatus(ROOM, ["m7"], "delivered");
const mine = loadHistory(ROOM).map((m) => (m.id === "m7" ? { ...m, status: "pending" } : m));
saveHistory(ROOM, mine, { mirror: false });
flushMessageStatuses();
ok("a saved list is not turned back by a waiting tick", storedStatus("m7") === "pending");

// A cleared history drops what waits — nothing is written into it afterwards.
updateMessagesStatus(ROOM, ["m8"], "delivered");
clearHistory(ROOM);
sets.clear();
flushMessageStatuses();
ok("a cleared history drops the waiting ticks", writes() === 0 && store[KEY] === undefined);

// The page going away writes what waits.
saveHistory(ROOM, list.slice(0, 20), { mirror: false });
sets.clear();
updateMessagesStatus(ROOM, ["m9", "m10"], "delivered");
for (const fn of listeners.pagehide ?? []) fn();
ok("the page going away writes the waiting ticks", writes() === 1 && storedStatus("m9") === "delivered" && storedStatus("m10") === "delivered");

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
process.exit(0);
