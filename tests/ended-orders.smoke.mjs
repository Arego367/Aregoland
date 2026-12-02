// Smoke 3644 (ceo 3644t) — an ended order leaves the queue, the „nicht zugestellt“ stays.
//
// The delivery queue kept every ended order for good (P16): 2.2 million
// characters on the elternteil test iPhone, written ~800 times a minute after a
// start. Now an order leaves its keep time after its end (7 days, 24 h in the
// test world) — the ledger keeps the mark for exactly that target and receipt,
// and „Erneut senden“ parks the text anew from the message.
//
// Checked:
//   1. the keep time is one parameter: 7 days, 24 h in the test world
//   2. inside the keep time nothing leaves
//   3. after it the order leaves, and the message still reads „nicht zugestellt“ [core]
//   4. the chat stays in the list of undelivered chats — only while the failed
//      message is its newest (4112: anything since, either direction, goes first)
//   5. „Erneut senden“ parks it anew from the message: in delivery again, the mark gone
//   6. the mark travels: a sister copy merges it; a newer re-park without it wins
//   7. 5743: an ended FILE order leaves the same way (it stayed for good: 433 of
//      783 orders on kind2); „Erneut senden“ parks the file anew from the
//      message's medium; with its bytes gone the menu names that instead
//      (needs the core with `file` in `endedFamilies` — the wasm of 5743)
//
// Runs as:  npx tsx tests/ended-orders.smoke.mjs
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
if (typeof globalThis.CustomEvent === "undefined") globalThis.CustomEvent = class extends Event { constructor(t, o) { super(t); this.detail = o?.detail; } };

let failed = 0;
const ok = (c, m) => { if (!c) { console.error("✗", m); failed++; } else console.log("✓", m); };

const ME = "a1a1a1a1a1a1a1a1a1a1a1a1";
const PEER = "bbbbbbbbbbbbbbbbbbbbbbbb";
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ME, keyType: "jwk" }));
const room = [ME, PEER].sort().join(":");

const eo = await import("../src/app/lib/ended-orders.ts");
const q = await import("../src/app/lib/delivery-queue.ts");
const chats = await import("../src/app/lib/chats.ts");
const read = await import("../src/app/lib/sending-read.ts");
const resend = await import("../src/app/lib/sending-resend.ts");
const ledger = await import("../src/app/lib/sending-ledger.ts");
q.initDeliveryQueueSync();
ledger.initSendingLedgerSync();

// 1
ok(eo.endedOrderKeepMs(false) === 7 * 86_400_000 && eo.endedOrderKeepMs(true) === 86_400_000, "1: 7 days for people, 24 h in the test world — one parameter");

// A text to PEER whose trying ended a moment ago.
const now = Date.now();
chats.savePersistedChat({ id: PEER, name: "Peer", avatarUrl: "", isGroup: false, lastMessage: "", time: "", sortKey: now - 10_000, unreadCount: 0, roomId: room });
chats.saveHistory(room, [{ id: "m-1", text: "Hallo", sender: "me", timestamp: "", at: now - 10_000, status: "pending", type: "text" }]);
ok(chats.savePendingMessage(room, "m-1", "Hallo") === true, "a text is parked");
const endedAt = now - 1000;
chats.endPendingMessageTrying(room, "m-1", endedAt);
const stateOf = async (at) => (await read.readChatSendingStates(["m-1"], at)).states.get("m-1");
ok(await stateOf(now) === "not-delivered", "its trying ended: „nicht zugestellt“");

// 2
const KEEP = eo.ENDED_ORDER_KEEP_MS;
ok(eo.sweepEndedOrders(endedAt + KEEP - 1, KEEP) === 0 && q.loadOrders(PEER).length === 1, "2: inside the keep time nothing leaves");

// 3
const later = endedAt + KEEP + 1;
ok(eo.sweepEndedOrders(later, KEEP) === 1 && q.loadOrders(PEER).length === 0, "3a: after it the order leaves the queue");
ok(await stateOf(later) === "not-delivered", "3b: the message still reads „nicht zugestellt“ — the mark stands in the ledger [core]");
ok(ledger.endedTargetsOf(ledger.readSending(ledger.chatSending("m-1"))).join() === PEER, "3c: the mark names exactly that target");

// 4
ok((await read.readUndeliveredChats(later)).chatIds.has(PEER), "4: the chat stays among the undelivered chats");
// 4112: the mark stands only while the failed message is the chat's newest.
const failedOnly = [{ id: "m-1", text: "Hallo", sender: "me", timestamp: "", at: now - 10_000, status: "pending", type: "text" }];
chats.saveHistory(room, [...failedOnly, { id: "m-2", text: "Und?", sender: "me", timestamp: "", at: now - 5000, status: "delivered", type: "text" }]);
ok(!(await read.readUndeliveredChats(later)).chatIds.has(PEER), "4b: a later message of mine that arrived goes first in the row");
chats.saveHistory(room, [...failedOnly, { id: "t-1", text: "Ja", sender: "them", timestamp: "", at: now - 4000, status: "delivered", type: "text" }]);
ok(!(await read.readUndeliveredChats(later)).chatIds.has(PEER), "4c: a later message of theirs goes first in the row");
chats.saveHistory(room, [{ id: "t-0", text: "Hi", sender: "them", timestamp: "", at: now - 20_000, status: "delivered", type: "text" }]);
ok(!(await read.readUndeliveredChats(later)).chatIds.has(PEER), "4d: the failed message is gone from the chat — no mark for ever");
chats.saveHistory(room, failedOnly);
ok((await read.readUndeliveredChats(later)).chatIds.has(PEER), "4e: newest again — the mark is back");

// 5
const rooms = await resend.resendChatSending("m-1", later);
ok(rooms.includes(room) && q.loadOrders(PEER).length === 1 && q.loadOrders(PEER)[0].order.text === "Hallo", "5a: „Erneut senden“ parks the text anew from the message");
ok(await stateOf(later) === "in-delivery", "5b: in delivery again");
ok(ledger.endedTargetsOf(ledger.readSending(ledger.chatSending("m-1"))).length === 0, "5c: the mark is gone with the new park");

// 6
const base = { id: "invite:e1", parked: { [PEER]: "r1" }, reached: {}, updatedAt: "2026-10-23T10:00:00.000Z" };
const marked = { ...base, ended: { [PEER]: "r1" }, updatedAt: "2026-10-23T11:00:00.000Z" };
ok(ledger.endedTargetsOf(ledger.mergeSendingRecords(base, marked)).join() === PEER, "6a: a sister's mark merges in");
const reparked = { id: "invite:e1", parked: { [PEER]: "r2" }, reached: {}, updatedAt: "2026-10-23T12:00:00.000Z" };
ok(ledger.endedTargetsOf(ledger.mergeSendingRecords(marked, reparked)).length === 0, "6b: a newer re-park with another receipt wins over the mark");

// 7 — a file of mine to PEER whose trying ended
const P3 = "cccccccccccccccccccccccc";
const room3 = [ME, P3].sort().join(":");
chats.savePersistedChat({ id: P3, name: "P3", avatarUrl: "", isGroup: false, lastMessage: "", time: "", sortKey: now - 10_000, unreadCount: 0, roomId: room3 });
const fileMsg = (id) => ({ id, text: "", sender: "me", timestamp: "", at: now - 10_000, status: "pending", type: "file", mediaId: `med-${id}`, fileName: "a.pdf", fileMime: "application/pdf" });
chats.saveHistory(room3, [fileMsg("f-1"), fileMsg("f-2")]);
for (const id of ["f-1", "f-2"]) {
  ok(await chats.savePendingFile(room3, { msgId: id, mediaId: `med-${id}`, fileName: "a.pdf", fileMime: "application/pdf", size: 3 }) === true, `7: the file ${id} is parked`);
  await chats.endPendingFileTrying(room3, id, endedAt);
}
ok(q.loadOrdersOfFamily("file").length === 2, "7a: two ended file orders wait");
ok(eo.sweepEndedOrders(endedAt + KEEP - 1, KEEP) === 0 && q.loadOrdersOfFamily("file").length === 2, "7b: inside the keep time no file order leaves");
ok(eo.sweepEndedOrders(later, KEEP) === 2 && q.loadOrdersOfFamily("file").length === 0, "7c: after it the ended file orders leave the queue [core endedFamilies]");
const fileStates = await read.readChatSendingStates(["f-1", "f-2"], later);
ok(fileStates.states.get("f-1") === "not-delivered" && fileStates.states.get("f-2") === "not-delivered", "7d: the files still read „nicht zugestellt“");
// No IndexedDB here: an unreadable media store answers „still there“ (a reason shown in doubt would be a false one).
const fileRooms = await resend.resendChatSending("f-1", later);
const again = q.loadOrdersOfFamily("file");
ok(fileRooms.includes(room3) && again.length === 1 && again[0].receipt === "f-1" && again[0].order.mediaId === "med-f-1", "7e: „Erneut senden“ parks the file anew from the message's medium");
ok((await read.readChatSendingStates(["f-1"], later)).states.get("f-1") === "in-delivery", "7f: the file is in delivery again");
// Now a media store that holds nothing: f-2's bytes are gone on this device.
globalThis.indexedDB = { open: () => {
  const req = {};
  const db = { objectStoreNames: { contains: () => true }, close() {}, transaction: () => {
    const tx = { objectStore: () => ({ get: () => { const r = {}; queueMicrotask(() => { r.result = undefined; r.onsuccess?.(); }); return r; } }) };
    return tx;
  } };
  queueMicrotask(() => { req.result = db; req.onsuccess?.(); });
  return req;
} };
const mediumOf = (id) => chats.loadHistory(room3).find((m) => m.id === id);
ok((await read.readChatSendingStates(["f-2"], later, mediumOf)).bytesGone.has("f-2"), "7g: its bytes gone, the menu names that instead of „Erneut senden“");
ok(!(await read.readChatSendingStates(["f-2"], later)).bytesGone.has("f-2"), "7h: without the chat's media nothing is claimed");
ok((await resend.resendChatSending("f-2", later)).length === 0 && !q.loadOrdersOfFamily("file").some((o) => o.receipt === "f-2"), "7i: with its bytes gone nothing is parked anew");

if (failed) { console.error(`${failed} failed`); process.exit(1); }
console.log("all green");
process.exit(0);
