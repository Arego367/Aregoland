// 3301 (H5b) — a HIDDEN identity in the one view (CEO 3301ag/3301t):
//
//   A. ITS TAGGED DATA NEVER TRAVEL BY THEMSELVES.
//      A1  the full state for the person's other devices leaves out every
//          entry naming it (its Haus's event, its conversation id); the
//          page's entries travel
//      A2  a live change of such an entry is not sent; the page's is
//      A3  the delta and the Nest hub's export leave it out
//      A4  a removal of such an entry is not sent and its deletion note does
//          not travel (the id alone would tell)
//      A5  shown again (unlock secret → setProfileHidden false), its entries
//          are announced afresh and travel
//   B. ITS CONVERSATIONS STAY OUT OF THE POST until it is shown again.
//      B1  no row for its conversation, its call, its contact request; the
//          page's conversation with the same person stays
//      B2  its unread messages are not counted on the tile
//      B3  search finds neither its messages nor its calls
//      B4  a new message is stored, and its notice shows no name, no
//          preview, leads nowhere (no toast tap, no target)
//      B5  shown again: the row and the count are back
//
// Runs as:  npx tsx tests/hidden-identity-home.smoke.mjs

import { cut, drive, settle } from "./harness/source-reader.mjs";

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

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const ME = "AC-AAAA-1111-2222-3333-4444-5555";
const P = "AC-BBBB-1111-2222-3333-4444-6666";
const X = "AC-CCCC-1111-2222-3333-4444-7777";
const SPACE_H = "space-hidden-schachclub-0001";
const pair = (a, b) => [a, b].sort().join(":");
const ROW_P = `${X}@${P}`;
const T0 = "2026-10-01T00:00:00.000Z";

ls.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
ls.set("aregoland_contacts", JSON.stringify([{ deviceId: X, displayName: "Xaver", publicKeyJwk: { kty: "EC" }, addedAt: T0 }]));
ls.set("aregoland_chats", JSON.stringify([
  { id: X, name: "Xaver", avatarUrl: "", isGroup: false, lastMessage: "hi Anna", time: "", sortKey: 1, unreadCount: 1, roomId: pair(ME, X) },
  { id: ROW_P, peerId: X, identityId: P, name: "Xaver (Schach)", avatarUrl: "", isGroup: false, lastMessage: "Zug e4", time: "", sortKey: 2, unreadCount: 3, roomId: pair(P, X) },
]));
ls.set(`aregoland_msg_${pair(P, X)}`, JSON.stringify([{ id: "m1", text: "geheimer Zug e4", sender: "them", timestamp: "10:00" }]));
ls.set(`aregoland_msg_${pair(ME, X)}`, JSON.stringify([{ id: "m0", text: "hallo Anna", sender: "them", timestamp: "09:00" }]));
ls.set("aregoland_call_log", JSON.stringify([{ id: "c1", contactId: ROW_P, contactName: "Xaver (Schach)", callType: "audio", direction: "missed", timestamp: Date.now(), durationSeconds: null }]));
ls.set("aregoland_contact_requests", JSON.stringify([{ deviceId: "AC-EEEE-1111-2222-3333-4444-9999", displayName: "Ella", identityId: P, receivedAt: Date.now(), publicKeyJwk: { kty: "EC" } }]));
ls.set("aregoland_calendar_events", JSON.stringify([
  { id: "ev-page", title: "Zahnarzt", updatedAt: T0 },
  { id: "ev-h", title: "Turnier", spaceId: SPACE_H, updatedAt: T0 },
]));
ls.set("aregoland_profiles", JSON.stringify([{ id: P, name: "Pia", deviceId: P, isSeparated: true, isHidden: true, createdAt: T0 }]));

const registry = await import("../src/app/lib/identities/registry.ts");
registry.putIdentity({ id: P, deviceIds: [P], alId: "AL-PIA-0001", nickname: "Pia", avatar: null, createdAt: T0, hidden: true });
registry.bindIdentity(P, "haus", SPACE_H);

// ── A. Sync ──────────────────────────────────────────────────────────────────
const sent = [];
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
const ds = getDeviceSync();
ds.broadcast = async (e) => { sent.push(e); };
const engine = await import("../src/app/lib/sync-engine.ts");
const { localKey } = await import("../src/app/lib/local-store.ts");
(await import("../src/app/lib/calendar-sync.ts")).initCalendarSync();
const POT_T = engine.definePot("h5b_test");
const TEST_KEY = localKey("aregoland_h5b_test", { stays: "device", why: "Prüf-Topf des Rauchtests 3301 H5b." });
ls.set("aregoland_h5b_test", JSON.stringify([{ id: ROW_P, note: "x", updatedAt: T0 }, { id: X, note: "y", updatedAt: T0 }]));
engine.registerJsonArrayPot({ pot: POT_T, storageKey: TEST_KEY });
engine.initSyncEngine();

const ids = (changes) => changes.map((c) => c.id);
const full = engine.exportChangesSince(null);
ok(!ids(full.changes).includes("ev-h") && ids(full.changes).includes("ev-page"), "A1: its Haus's event stays home, the page's travels");
ok(!ids(full.changes).includes(ROW_P) && ids(full.changes).includes(X), "A1: an entry under its conversation id stays home");
const seq0 = full.maxSeq;

sent.length = 0;
const calSync = await import("../src/app/lib/calendar-sync.ts");
const evH = { id: "ev-h", title: "Turnier (verlegt)", spaceId: SPACE_H, updatedAt: new Date().toISOString() };
const evP = { id: "ev-page", title: "Zahnarzt (verlegt)", updatedAt: new Date().toISOString() };
ls.set("aregoland_calendar_events", JSON.stringify([evP, evH]));
engine.syncUpsert(calSync.POT_EVENT ?? "cal_event", evH);
engine.syncUpsert(calSync.POT_EVENT ?? "cal_event", evP);
await settle();
ok(!sent.some((e) => e.id === "ev-h") && sent.some((e) => e.id === "ev-page"), "A2: its live change is not sent, the page's is");

const delta = engine.exportChangesSince(seq0);
ok(!ids(delta.changes).includes("ev-h") && ids(delta.changes).includes("ev-page") && !delta.full, "A3: the Nest hub's export leaves it out");
// The answer another own device gets when it asks (delta and full).
const answers = [];
ds.sendEventTo = (_peer, e) => answers.push(e);
ds.injectEvent({ type: "sync_state_request", since: seq0 }, "AC-SIBL-1111-2222-3333-4444-0000");
ds.injectEvent({ type: "sync_state_request", since: null }, "AC-SIBL-1111-2222-3333-4444-0000");
await settle();
const answerIds = (a) => Object.values(a?.pots ?? {}).flat().map((i) => i?.id ?? i);
ok(answers.length === 2 && !answers[0].full && answers[1].full, "A3: a sibling's delta and full requests are answered");
ok(answers.every((a) => !answerIds(a).includes("ev-h") && !JSON.stringify(a).includes(SPACE_H)) && answerIds(answers[0]).includes("ev-page"),
  "A3: neither answer carries its entries, the page's travel");

sent.length = 0;
ls.set("aregoland_h5b_test", JSON.stringify([{ id: X, note: "y", updatedAt: T0 }]));
engine.syncRemove(POT_T, ROW_P);
await settle();
ok(!sent.some((e) => e.id === ROW_P), "A4: its removal is not sent");
const fullAfter = engine.exportChangesSince(null);
ok(!fullAfter.changes.some((c) => c.id === ROW_P), "A4: its deletion note does not travel");
answers.length = 0;
ds.injectEvent({ type: "sync_state_request", since: null }, "AC-SIBL-1111-2222-3333-4444-0000");
await settle();
ok(answers.length === 1 && !JSON.stringify(answers[0]).includes(ROW_P), "A4: nor in the full answer's deletion notes");

// ── B. Post ──────────────────────────────────────────────────────────────────
const menschen = await import("../src/app/lib/menschen.ts");
const chats = await import("../src/app/lib/chats.ts");
const search = await import("../src/app/lib/menschen-search.ts");
const rowIds = () => menschen.buildMenschenEntries().map((e) => e.id);
let rows = rowIds();
ok(!rows.some((id) => id.endsWith(`@${P}`)), "B1: no row for its conversation, call or request");
ok(rows.includes(X), "B1: the page's conversation with the same person stays");
ok(chats.getTotalUnread() === 1, `B2: only the page's unread count on the tile (${chats.getTotalUnread()})`);
const entries = menschen.buildMenschenEntries();
const hit = search.searchMenschen("geheimer", entries);
const callHit = search.searchMenschen("Schach", entries);
ok(hit.messages.length === 0 && callHit.calls.length === 0 && search.searchMenschen("hallo", entries).messages.length === 1,
  "B3: search finds neither its messages nor its calls, the page's still");

// B4: the real onMessage handler, from the room of the hidden identity.
const handler = cut("src/app/hooks/use-p2p-handlers.ts", { callArg: "manager.onMessage" });
const toasts = [];
const notes = [];
const enriched = [];
const hidden = await import("../src/app/lib/identities/hidden-identities.ts");
let history = [];
const scope = {
  ownIdentityForRoom: () => ({ deviceId: P }),
  resolveCanonicalRoomId: (r) => r,
  loadPersistedChats: chats.loadPersistedChats,
  loadHistory: () => history,
  saveHistory: (_r, h) => { history = h; return true; },
  receiptFromWrite: () => ({ filed: "yes" }),
  receiptFromHistory: () => ({ filed: "yes" }),
  externalizeMedia: async (m) => m,
  clampSentAt: () => Date.now(),
  lastShownAt: () => 0,
  clockStamp: () => "12:00",
  currentScreenRef: { current: "dashboard" },
  activeChatDataRef: { current: null },
  activeChatHandlerRef: { current: null },
  updateChatLastMessage: () => {},
  setChatListVersion: () => {},
  incrementChatUnread: () => {},
  setTotalUnread: () => {},
  getTotalUnread: () => 0,
  resolveSenderDisplayName: () => "Xaver",
  decideNotif: () => ({ show: true, sound: true, vibrate: false }),
  effectiveChatPreviewLevel: () => "full",
  isHiddenConversation: hidden.isHiddenConversation,
  i18n: { t: (k) => k },
  setToast: (t) => toasts.push(t),
  claimNotificationTapFor: () => false,
  appIsVisible: () => false,
  appIsInForeground: () => false,
  nativeEnrichWakeup: (...a) => enriched.push(a),
  postAppNotification: (...a) => notes.push(a),
  encodeNotificationTarget: (t) => JSON.stringify(t),
  targetForChat: (id) => ({ kind: "chat", id }),
  openChatRef: { current: () => {} },
  console: { log() {}, warn() {}, error() {} },
};
const onMessage = drive(handler.text, scope).value;
await onMessage(pair(P, X), { text: "geheimer Zug d5", senderMsgId: "m2", timestamp: "12:00", type: "text" });
await settle();
ok(history.some((m) => m.id === "m2"), "B4: the new message is stored");
const flat = JSON.stringify([toasts.map((t) => t.text), notes, enriched]);
ok(toasts.length === 1 && notes.length === 1 && enriched.length === 1, "B4: a notice still comes (toast, system, native)");
ok(!flat.includes("Xaver") && !flat.includes("geheimer") && !flat.includes("Schach"),
  "B4: its notice shows no name, no preview, no tag");
ok(toasts[0]?.onClick === undefined && notes.every((n) => n[2] === null) && enriched.every((e) => e[3] === undefined),
  "B4: and leads nowhere (no tap, no target)");

// ── A5 / B5: shown again ─────────────────────────────────────────────────────
const profiles = await import("../src/app/lib/profiles.ts");
const seq1 = engine.exportChangesSince(null).maxSeq;
sent.length = 0;
profiles.setProfileHidden(P, false);
await settle(40);
const d2 = engine.exportChangesSince(seq1);
ok(ids(d2.changes).includes("ev-h") && sent.some((e) => e.id === "ev-h"), "A5: shown again, its entries are announced and travel");
rows = rowIds();
ok(rows.includes(ROW_P) && chats.getTotalUnread() === 4, "B5: shown again, its row and its count are back");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
