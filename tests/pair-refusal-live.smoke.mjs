// 2958il (P64) — a blocked contact gets nowhere, and hears it at once.
//
// THE FINDING (tester 2958il on dev): B blocks A while both apps are open. A
// writes B: the bubble stays „in Zustellung" and only turns „nicht zugestellt"
// after A reloads. A calls B: „Es klingelt …" (the ring-confirm fallback) for
// 30 s, then „Keine Antwort" — instead of „Wir haben das Gerät der Gegenseite
// nicht erreicht …" (de.json chat.call.errUnreachable).
//
// THREE CAUSES, three holds (the server half — the live no for lines already in
// the room — is `signaling-server/paar-raum-abweisung.smoke.mjs`, check 7):
//
//   1. The manager's no reaches the waiting queues (`onRefused` → the event →
//      `endTryingForRoom`): the real handler, the real queue.
//   2. A message parked AFTER the no ends at once too. The event fired only
//      once, at join; a later send to the refused room stood „in Zustellung"
//      for seven days. It now passes the one door every send with a row takes
//      (`ausweis`) and hears the no there.
//   3. A refused room is no call path: `isCallPathReady` said ready (the room
//      is joined), the call started and rang into the split room. Now `false`,
//      and `isPairRefused` tells ChatScreen to end the call with the plain words.
//
// Runs as:  npx tsx tests/pair-refusal-live.smoke.mjs

import { webcrypto } from "node:crypto";
import { readFileSync } from "node:fs";
import { warnPoint } from "./gate-warn-point.mjs";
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
// A real event bus — the no travels as a window event, and that hop is part
// of what is measured.
const hoerer = new Map();
globalThis.addEventListener = (typ, fn) => { (hoerer.get(typ) ?? hoerer.set(typ, new Set()).get(typ)).add(fn); };
globalThis.removeEventListener = (typ, fn) => { hoerer.get(typ)?.delete(fn); };
globalThis.dispatchEvent = (e) => { for (const fn of hoerer.get(e.type) ?? []) fn(e); return true; };
if (typeof globalThis.CustomEvent !== "function") {
  globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
}
if (typeof globalThis.Event !== "function") {
  globalThis.Event = class Event { constructor(type) { this.type = type; } };
}
// IndexedDB stand-in (pattern of `delivery-frist.smoke.mjs`) — the file queue
// is written by `endTryingForRoom` too.
const rows = new Map();
const idbStore = {
  put: (v, k) => { rows.set(k ?? v?.id, v); return {}; },
  get: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.get(k); r.onsuccess?.(); }); return r; },
  getKey: (k) => { const r = {}; queueMicrotask(() => { r.result = rows.has(k) ? k : undefined; r.onsuccess?.(); }); return r; },
  delete: (k) => { rows.delete(k); return {}; },
  getAll: () => { const r = {}; queueMicrotask(() => { r.result = [...rows.values()]; r.onsuccess?.(); }); return r; },
  getAllKeys: () => { const r = {}; queueMicrotask(() => { r.result = [...rows.keys()]; r.onsuccess?.(); }); return r; },
  indexNames: { contains: () => true },
  createIndex: () => {},
  index: () => ({ openKeyCursor: () => ({}), openCursor: () => ({}) }),
};
globalThis.indexedDB = {
  open: () => {
    const req = {};
    queueMicrotask(() => {
      req.result = {
        objectStoreNames: { contains: () => false },
        createObjectStore: () => idbStore,
        transaction: () => { const tx = { objectStore: () => idbStore }; queueMicrotask(() => tx.oncomplete?.()); return tx; },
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
const ok = (c, m) => { if (!c) { console.error("FAIL:", m); failed++; } else console.log("ok:", m); };

const ICH = "a1a1a1a1a1a1a1a1a1a1a1a1";
const DU = "bbbbbbbbbbbbbbbbbbbbbbbb";
const RAUM = [ICH, DU].sort().join(":");
localStorage.setItem("aregoland_identity", JSON.stringify({ deviceId: ICH, keyType: "jwk" }));

const { P2PManager, PAIR_REFUSED_EVENT } = await import("../src/app/lib/p2p-manager.ts");
const { resendFromQueue } = await import("../src/app/lib/delivery-resend.ts");
const { tryingEnded } = await import("../src/app/lib/delivery-pipeline.ts");
const chats = await import("../src/app/lib/chats.ts");
const { endTryingForRoom } = await import("../src/app/lib/delivery-refusal.ts");

// The app's listener (use-inbox-listener.ts `onPairRefused`), same body.
const neinFuer = [];
const warten = [];
addEventListener(PAIR_REFUSED_EVENT, (e) => {
  const roomId = e.detail?.roomId;
  if (typeof roomId !== "string") return;
  neinFuer.push(roomId);
  warten.push(endTryingForRoom(roomId));
});
const settle = async () => { await Promise.all(warten.splice(0)); };

const manager = new P2PManager();
const rahmen = [];
const conn = {
  roomId: RAUM, pc: null, sessionKey: null, signalSession: { geprueft: true }, status: "connected",
  channel: { readyState: "open", bufferedAmount: 0, send: (x) => rahmen.push(x), addEventListener() {}, removeEventListener() {}, close() {} },
};
manager.conns.set(RAUM, conn);
manager.encryptForConn = async (_c, klartext) => klartext;
manager.mux = { ...manager.mux, isRoomJoined: (r) => r === RAUM, sendToRoom: () => true };
const handlers = manager.roomHandlers(conn);

const sendeText = (msgId) => resendFromQueue(
  { kind: "message", roomId: RAUM, receipt: null, unackedBefore: 0, via: "queue" },
  (raum) => manager.send(raum, "P64 Test", msgId),
);

// ── Precondition: no block — nothing ends, the call path is ready ──────────
handlers.onJoined(2, true);
ok(manager.isPairRefused(RAUM) === false, "precondition: a plain join refuses nothing");
ok(manager.isCallPathReady(RAUM) === true, "precondition: joined room + Signal session = call path ready");
chats.savePendingMessage(RAUM, "m-vor", "vorher");
await sendeText("m-vor");
await settle();
ok(neinFuer.length === 0, "precondition: an ordinary send announces no no");
ok(tryingEnded(chats.loadPendingMessages(RAUM).find((m) => m.msgId === "m-vor")?.triesUntil) === false,
  "precondition: the waiting message keeps its deadline");

// ── 1. The no (at join, or live at the block) ends what waits ──────────────
handlers.onJoined(1, false);
handlers.onRefused();
await settle();
ok(manager.isPairRefused(RAUM) === true, "1 the manager knows the room is refused");
ok(neinFuer.includes(RAUM), "1 the no is announced for this room");
ok(tryingEnded(chats.loadPendingMessages(RAUM).find((m) => m.msgId === "m-vor")?.triesUntil) === true,
  "1 what waited turns „nicht zugestellt\" at once");

// ── 2. A message written AFTER the no ends at once too ─────────────────────
neinFuer.length = 0;
chats.savePendingMessage(RAUM, "m-nach", "P64 Test"); // the door parks before it sends
const ging = await sendeText("m-nach");
await settle();
const nach = chats.loadPendingMessages(RAUM).find((m) => m.msgId === "m-nach");
ok(!!nach, "2 the message stays with the sender (resend possible, P16)");
ok(neinFuer.includes(RAUM), "2 the send to a refused room announces the no again");
ok(tryingEnded(nach?.triesUntil) === true,
  `2 the message written after the block is „nicht zugestellt" at once, not in seven days (sent=${ging})`);

// ── 3. A refused room is no call path ──────────────────────────────────────
ok(manager.isCallPathReady(RAUM) === false, "3 the call does not start into a refused room");

// ── 4. A join without the no lifts it (the block was revoked) ──────────────
// 2958is: this is the frame /contact-ban/revoke now sends LIVE to both lines of
// the room (the blocker's too) — no reload needed; the server half is
// paar-raum-abweisung.smoke.mjs point 7.
handlers.onJoined(2, true);
ok(manager.isPairRefused(RAUM) === false && manager.isCallPathReady(RAUM) === true,
  "4 the live lift (joined without the no) makes the room usable again, without a reload");
neinFuer.length = 0;
chats.savePendingMessage(RAUM, "m-wieder", "wieder");
await sendeText("m-wieder");
await settle();
ok(neinFuer.length === 0 && tryingEnded(chats.loadPendingMessages(RAUM).find((m) => m.msgId === "m-wieder")?.triesUntil) === false,
  "4 …and a new message waits normally again");

// ── 5. ChatScreen ends the call with the plain words (source) ──────────────
// The screen is not loadable here; the hold is that both call entries ask the
// refusal and answer with `chat.call.errUnreachable`, nothing naming a block.
const chat = readFileSync("src/app/components/ChatScreen.tsx", "utf8");
const block = (name) => {
  const i = chat.indexOf(`const ${name} = useCallback(`);
  return i < 0 ? "" : chat.slice(i, chat.indexOf("\n  }, [", i));
};
for (const name of ["initiateCall", "tryFlushPendingCall"]) {
  const b = block(name);
  warnPoint(/if \(allCallTargetsRefused\(\)\) \{\s*setCallError\(t\('chat\.call\.errUnreachable'\)\)/.test(b),
    `5 ${name} ends a call to refused targets with chat.call.errUnreachable`);
}
const app = readFileSync("src/app/App.tsx", "utf8");
warnPoint(/isPairRefused=\{\(roomId\) => manager\.isPairRefused\(roomId\)\}/.test(app), "5 App hands the refusal to ChatScreen");

console.log(failed ? `\n${failed} FAIL` : "\nall green");
process.exit(failed ? 1 : 0);
