// Checklist 4:P30 / 4:P58 — a name the contact took back must not return after
// a reload.
//
// Found on dev: B deleted the profile (4.24); A saw B's AL-ID live, but after
// A's reload the row read B's old name again and the „vom Kontakt" card lost
// its AL-ID line. Cause: at every (re)connect the id handshake reaches
// `onContactDiscovered`, and that saved the contact anew from the frame — a
// fresh `addedAt`, the frame's name, NO AL-ID — replacing the stored entry.
// The frame carried the name the peer's app had at ITS start, so the deleted
// (or hidden) name came back with every reload.
//
// HOLDS:
//   K1  a known contact is not rewritten by the handshake: name stays emptied,
//       AL-ID and `addedAt` stay
//   K2  a missing chat row of a known contact is added with the STORED name,
//       not the frame's
//   K3  3328: a new peer (adult, unknown policy not „allow") is neither saved
//       nor 'pending' nor announced — the handshake is a connection, no add
//   K7  3328: my own device / own identity is no contact attempt at all
//   K4  the sending side builds its id payload from the stored identity and
//       refreshes it on `aregoland-profile-updated` (BackgroundPiece)
//   K6  2956an: a peer met only over a house call's key line (guest ⇄
//       members) is no contact attempt either — no row, no guardian request
//   K5  2943bx: a co-member of one of my groups is no contact attempt — his
//       handshake (the group opens our pair room on every start) neither goes
//       to the guardian bridge nor leaves an „Unbekannt" row or a contact
//
// DRIVEN, not read: the real handler is cut out of use-p2p-handlers.ts and run
// against the real contact store (in-memory localStorage).
//
// Runs as:  npx tsx tests/id-handshake-known-contact.smoke.mjs

import { cut, drive, code } from "./harness/source-reader.mjs";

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

const ME = "aa11bb22cc33";
const B = "dd44ee55ff66";
const STRANGER = "112233445566";
const ROOM_B = [ME, B].sort().join(":");
const ROOM_S = [ME, STRANGER].sort().join(":");
const SIBLING = "778899aabbcc";
const ROOM_SIB = [ME, SIBLING].sort().join(":");
const groupMembers = new Set([SIBLING]);
const coMemberHandshakeNames = new Map();
const CALL_PEER = "ccddeeff0011";
const ROOM_CALL = [ME, CALL_PEER].sort().join(":");
const callLinePeers = new Set([CALL_PEER]);
const OWN_DEVICE = "0a0b0c0d0e0f";
const ROOM_OWN = [ME, OWN_DEVICE].sort().join(":");
const ownPeers = new Set([OWN_DEVICE]);
let notices = 0;

store.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Prüf-A", publicKeyJwk: {} }));

const { saveContact, loadContacts, clearContactDisplayName } = await import("../src/app/auth/contacts.ts");

const handler = cut("src/app/hooks/use-p2p-handlers.ts", { callArg: "manager.onContactDiscovered" });
ok(!!handler.node, "stage: onContactDiscovered handler is cut out");

let chats = [];
const routed = [];
let childScreened = false;
const statuses = {};
const scope = {
  getContactStatus: (id) => statuses[id] ?? null,
  updateContactStatus: (id, s) => { statuses[id] = s; },
  loadContacts,
  saveContact,
  loadIdentity: () => ({ deviceId: ME }),
  isOwnContactPeer: (id) => ownPeers.has(id),
  routeStrangerForChildLock: (a) => { routed.push(a.senderId); return childScreened; },
  isMemberOfAnyGroup: (id) => groupMembers.has(id),
  coMemberHandshakeNames,
  isHouseCallLinePeer: (id) => callLinePeers.has(id),
  loadUnknownPolicy: () => "ask",
  manager: { getRoomIds: () => [ROOM_B, ROOM_S, ROOM_SIB, ROOM_CALL, ROOM_OWN] },
  loadPersistedChats: () => chats,
  savePersistedChat: (c) => { chats = [...chats.filter((x) => x.id !== c.id), c]; return true; },
  clockStamp: () => "12:00",
  setContactsVersion: () => {},
  setChatListVersion: () => {},
  decideNotif: () => ({ show: true, sound: false }),
  setToast: () => { notices++; },
  postAppNotification: () => { notices++; },
  deliverNotificationTarget: () => {},
  targetForChat: () => null,
  console: { log() {}, warn() {} },
};
const onContactDiscovered = drive(handler.text, scope, { strict: true }).value;

// ── K1: B deleted the profile — A's stored entry is emptied, AL-ID stays ─────
const ADDED = "2026-01-01T00:00:00.000Z";
saveContact({ deviceId: B, displayName: "Prüf-B", publicKeyJwk: {}, addedAt: ADDED, alId: "AL-PRUEFB" });
statuses[B] = "mutual";
clearContactDisplayName(B); // what the profile_share deletion does (4.24)
chats = [{ id: B, name: "", avatarUrl: "", isGroup: false, lastMessage: "", roomId: ROOM_B, time: "", sortKey: 1, unreadCount: 0 }];

// The reconnect after A's reload: B's handshake still names „Prüf-B".
onContactDiscovered({ deviceId: B, displayName: "Prüf-B", publicKeyJwk: {} });
{
  const b = loadContacts().find((c) => c.deviceId === B);
  ok(b?.displayName === "", "K1 handshake does not bring the taken-back name back");
  ok(b?.alId === "AL-PRUEFB", "K1 … the AL-ID stays (the card's AL-ID line)");
  ok(b?.addedAt === ADDED, "K1 … the stored entry is not replaced (addedAt unchanged)");
  ok(chats.find((c) => c.id === B)?.name === "", "K1 … the chat row's name stays empty");
  ok(statuses[B] === "mutual", "K1 … the status stays");
}

// ── K2: chat row missing — added with the stored name ───────────────────────
chats = [];
onContactDiscovered({ deviceId: B, displayName: "Prüf-B", publicKeyJwk: {} });
ok(chats.find((c) => c.id === B)?.name === "", "K2 missing chat row: stored (emptied) name, not the frame's");
ok(loadContacts().find((c) => c.deviceId === B)?.displayName === "", "K2 … the contact still has no name");

// ── K3: a new peer under „blockieren" is neither saved nor announced (3328) ──
onContactDiscovered({ deviceId: STRANGER, displayName: "Neu-Z", publicKeyJwk: {} });
onContactDiscovered({ deviceId: STRANGER, displayName: "Neu-Z", publicKeyJwk: {} });
{
  ok(!loadContacts().some((c) => c.deviceId === STRANGER), "K3 new peer is not saved as a contact");
  ok(statuses[STRANGER] === undefined, "K3 … and not marked pending");
  ok(!chats.some((c) => c.id === STRANGER), "K3 … no chat row");
  ok(notices === 0, "K3 … and no „hat dich als Kontakt hinzugefügt\" at any reconnect");
}

// ── K7: my own device is no contact attempt (3328) ──────────────────────────
onContactDiscovered({ deviceId: OWN_DEVICE, displayName: "Prüf-A", publicKeyJwk: {} });
ok(!loadContacts().some((c) => c.deviceId === OWN_DEVICE), "K7 own device not saved");
ok(!chats.some((c) => c.id === OWN_DEVICE) && statuses[OWN_DEVICE] === undefined, "K7 … no row, no status");
ok(notices === 0, "K7 … and no notice naming myself");

// ── K5: a group co-member's handshake is no contact attempt (2943bx) ─────────
onContactDiscovered({ deviceId: SIBLING, displayName: "Prüf-D", publicKeyJwk: {} });
ok(!routed.includes(SIBLING), "K5 adult: the co-member is not routed anywhere");
ok(!chats.some((c) => c.id === SIBLING), "K5 … no „Unbekannt\" row from the handshake alone");
ok(!loadContacts().some((c) => c.deviceId === SIBLING), "K5 … and not saved as a contact");
ok(coMemberHandshakeNames.get(SIBLING) === "Prüf-D", "K5 … his handshake name is kept for the row his first message makes (2943cc)");
chats = [...chats, { id: SIBLING, name: "", avatarUrl: "", isGroup: false, lastMessage: "Hallo", roomId: ROOM_SIB, time: "", sortKey: 2, unreadCount: 1 }];
onContactDiscovered({ deviceId: SIBLING, displayName: "Prüf-D", publicKeyJwk: {} });
ok(chats.find((c) => c.id === SIBLING)?.name === "Prüf-D", "K5 … and a row standing without a name gets it (2943cc)");
chats = chats.filter((c) => c.id !== SIBLING);
childScreened = true;
onContactDiscovered({ deviceId: SIBLING, displayName: "Prüf-D", publicKeyJwk: {} });
ok(!routed.includes(SIBLING), "K5 child under 12: no „will … per Nachricht erreichen\" request to the guardian");
childScreened = false;

// ── K6: a house call's key line is no contact attempt (2956an) ──────────────
onContactDiscovered({ deviceId: CALL_PEER, displayName: "Prüf-B", publicKeyJwk: {} });
ok(!routed.includes(CALL_PEER), "K6 adult: the call peer is not routed anywhere");
ok(!chats.some((c) => c.id === CALL_PEER), "K6 … no „Unbekannt\" row from the call's key line");
ok(!loadContacts().some((c) => c.deviceId === CALL_PEER), "K6 … and not saved as a contact");
childScreened = true;
onContactDiscovered({ deviceId: CALL_PEER, displayName: "Prüf-B", publicKeyJwk: {} });
ok(!routed.includes(CALL_PEER), "K6 child guest: no request to the guardian for the members");
childScreened = false;

// ── K4: the sender's id payload follows the stored identity ─────────────────
{
  const bg = code("src/app/components/BackgroundPiece.tsx");
  const payloadFn = bg.slice(bg.indexOf("const setIdPayload"), bg.indexOf("setIdPayload();"));
  ok(/loadIdentity\(\)/.test(payloadFn), "K4 payload name read from the stored identity");
  ok(/addEventListener\(['"]aregoland-profile-updated['"],\s*setIdPayload\)/.test(bg), "K4 … refreshed on aregoland-profile-updated");
  ok(/removeEventListener\(['"]aregoland-profile-updated['"],\s*setIdPayload\)/.test(bg), "K4 … and the listener is taken off");
}

console.log(`\n${passed} passed, ${failed} failed`);
if (failed) process.exit(1);
