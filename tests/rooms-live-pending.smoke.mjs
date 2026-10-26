// 3886b — the return wave joins only rooms with something still being tried.
//
//   1. An entry whose trying is over (deadline, cap, a No) stays in the queue
//      as „nicht zugestellt", and the full room list still names its room —
//      the stall question (deleted account) needs exactly those rooms.
//   2. The live list leaves that room out: it sends nothing more, and the wave
//      joined it on every start for good (#142/#143).
//   3. A room with one ended and one live entry stays in the live list.
//   4. The house placeholder member „aregoland" is never in the live list.
//
// Runs as:  npx tsx tests/rooms-live-pending.smoke.mjs

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const ME = "aaaa11112222333344445555";
const ENDED = "bbbb11112222333344446666";
const MIXED = "cccc11112222333344447777";
const pair = (a, b) => [a, b].sort().join(":");

ls.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: { kty: "EC" } }));
const chats = await import("../src/app/lib/chats.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const roomEnded = pair(ME, ENDED);
const roomMixed = pair(ME, MIXED);
const roomHouse = pair(ME, "aregoland");
chats.savePendingMessage(roomEnded, "m-ended", "alt");
chats.endPendingMessageTrying(roomEnded, "m-ended", Date.now() - 1000);
chats.savePendingMessage(roomMixed, "m-mixed-ended", "alt");
chats.endPendingMessageTrying(roomMixed, "m-mixed-ended", Date.now() - 1000);
chats.savePendingMessage(roomMixed, "m-mixed-live", "neu");
ls.set(`aregoland_calendar_pending_${roomHouse}`, JSON.stringify([{ kind: "invite", eventId: "e1" }]));

const all = await chats.getRoomsWithPending();
const live = await chats.getRoomsWithPending({ live: true });

// 1.
ok(chats.loadPendingMessages(roomEnded).some((m) => m.msgId === "m-ended"), "1: the ended entry stays in its queue");
ok(all.includes(roomEnded), "1: the full list still names its room");
// 2.
ok(!live.includes(roomEnded), "2: the live list leaves it out");
// 3.
ok(live.includes(roomMixed), "3: a room with a live entry beside an ended one stays");
// 4.
ok(all.includes(roomHouse) && !live.includes(roomHouse), "4: the placeholder member never stands in the live list");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("rooms-live-pending: all green");
