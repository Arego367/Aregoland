// 3347h — a contact's profile card over one of MY profile's rooms.
//
// THE FINDING (review 3345, item 6). `onProfileShare` wrote every card into
// the page's shared profile (`saveSharedContactProfile`) and the page
// contact's AL-ID (`updateContactAlId`) BEFORE it took the profile's branch
// (3301 U1c). A card the peer shows the PROFILE overwrote what the PAGE knows
// of that person — the very thing the branch's comment says must not happen.
// The large-avatar chunk path and the deletion path did the same.
//
// WHAT IS MEASURED, on the real callback cut out of use-p2p-handlers.ts and
// the real stores:
//   1. A card over the profile's room: the profile's contact and conversation
//      take name, AL-ID and picture; the page's shared profile, contact name,
//      AL-ID and conversation of the same peer stay as they were.
//   2. An older card does not turn the profile's name back (its own stamp).
//   3. A large avatar in chunks over the profile's room goes to the profile's
//      conversation only.
//   4. A deletion over the profile's room clears the profile's side only.
//   5. Over the page's room the page still takes the card (no regression).
//
// Runs as:  npx tsx tests/identity-card-share.smoke.mjs

import { cut, drive, ts } from "./harness/source-reader.mjs";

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
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, isDeviceId } = await import("../src/app/auth/crypto.ts");
const contacts = await import("../src/app/auth/contacts.ts");
const shared = await import("../src/app/lib/shared-contact-profiles.ts");
const chats = await import("../src/app/lib/chats.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const idContacts = await import("../src/app/lib/identities/identity-contacts.ts");
const cardShare = await import("../src/app/lib/identities/identity-card-share.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const helpers = await import("../src/app/lib/app-helpers.ts");
const guard = await import("../src/app/lib/profile-share-guard.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const K = await makeKeys(); // the page
const P = await makeKeys(); // my profile
const X = await makeKeys(); // the peer, a contact of both
const T0 = "2026-10-01T00:00:00.000Z";
ls.set("aregoland_identity", JSON.stringify({ deviceId: K.deviceId, displayName: "Anna", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, keyType: "jwk", createdAt: T0 }));
keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: "h", profileRoot: P.deviceId, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId], alId: null, nickname: "Pia", avatar: null, createdAt: T0, hidden: false });

// The page knows X as „Xaver Seite", AL-ID A; the profile knows X as „X Chor".
ls.set("aregoland_contacts", JSON.stringify([{ deviceId: X.deviceId, displayName: "Xaver Seite", publicKeyJwk: X.publicKeyJwk, addedAt: T0, alId: "AL-XAVR-0001" }]));
shared.saveSharedContactProfile(X.deviceId, { displayName: "Xaver Seite", alId: "AL-XAVR-0001" }, T0);
idContacts.saveIdentityContact({ identityId: "profile-P", deviceId: X.deviceId, displayName: "X Chor", publicKeyJwk: X.publicKeyJwk, addedAt: T0 }, [P.deviceId]);
const PAGE_ROOM = deriveRoomId(K.deviceId, X.deviceId);
const PROF_ROOM = deriveRoomId(P.deviceId, X.deviceId);
chats.savePersistedChat({ id: X.deviceId, roomId: PAGE_ROOM, name: "Xaver Seite", avatarUrl: "page-pic", lastMessage: "", time: T0, unread: 0, type: "direct" });
const profChatId = chats.identityChatRowFor(PROF_ROOM, "X Chor")?.id ?? `id-chat-${X.deviceId}`;
chats.savePersistedChat({ id: profChatId, roomId: PROF_ROOM, identityId: "profile-P", peerId: X.deviceId, name: "X Chor", avatarUrl: "", lastMessage: "", time: T0, unread: 0, type: "direct" });

const pageSide = () => JSON.stringify({
  shared: shared.getSharedContactProfile(X.deviceId),
  contact: contacts.loadContacts().find((c) => c.deviceId === X.deviceId),
  chat: chats.loadPersistedChats().find((c) => c.id === X.deviceId),
});
const profContact = () => idContacts.findIdentityContact("profile-P", X.deviceId);
const profRow = () => chats.loadPersistedChats().find((c) => c.identityId === "profile-P" && c.peerId === X.deviceId);

// The real callback, cut out of the hook.
let registered = null;
const scope = {
  manager: { onProfileShare: (fn) => { registered = fn; } },
  ownIdentityForRoom: haus.ownIdentityForRoom,
  getPeerIdFromRoomId: helpers.getPeerIdFromRoomId,
  isProfileShareSenderAuthorized: guard.isProfileShareSenderAuthorized,
  acceptSharedAlId: guard.acceptSharedAlId,
  furtherIdentityOfDevice: keysStore.furtherIdentityOfDevice,
  applyCardToIdentity: cardShare.applyCardToIdentity,
  applyCardAvatarToIdentity: cardShare.applyCardAvatarToIdentity,
  saveSharedContactProfile: shared.saveSharedContactProfile,
  saveSharedContactAvatar: shared.saveSharedContactAvatar,
  removeSharedContactProfile: shared.removeSharedContactProfile,
  markContactAccountDeleted: shared.markContactAccountDeleted,
  loadContacts: contacts.loadContacts,
  updateContactAlId: contacts.updateContactAlId,
  updateContactDisplayName: contacts.updateContactDisplayName,
  clearContactDisplayName: contacts.clearContactDisplayName,
  loadPersistedChats: chats.loadPersistedChats,
  savePersistedChat: chats.savePersistedChat,
  isDeviceId,
  avatarChunkBuffers: new Map(),
  setContactsVersion: () => {},
  setChatListVersion: () => {},
};
const call = cut("src/app/hooks/use-p2p-handlers.ts", (n) => ts.isExpressionStatement(n) && ts.isCallExpression(n.expression)
  && n.expression.expression.getText() === "manager.onProfileShare");
ok(!!call.text, "stage: the onProfileShare registration is cut out of use-p2p-handlers.ts");
drive(call.text, scope);
ok(typeof registered === "function", "stage: and registers its callback");
const card = (room, profile, updatedAt, extra = {}) => registered(room, { _t: "profile_share", senderDeviceId: X.deviceId, profile, updatedAt, ...extra });

// ── 1. ───────────────────────────────────────────────────────────────────────
const pageBefore = pageSide();
card(PROF_ROOM, { displayName: "Xavi Chor", alId: "AL-XAVR-0001", avatarBase64: "chor-pic" }, "2026-10-02T00:00:00.000Z");
ok(profContact()?.displayName === "Xavi Chor" && profContact()?.alId === "AL-XAVR-0001", "1: the profile's contact takes the card's name and AL-ID");
ok(profRow()?.name === "Xavi Chor" && profRow()?.avatarUrl === "chor-pic", "1: the profile's conversation takes name and picture");
ok(pageSide() === pageBefore, "1: the page's shared profile, contact and conversation of that peer are untouched");

// ── 2. ───────────────────────────────────────────────────────────────────────
card(PROF_ROOM, { displayName: "Alter Name" }, "2026-10-01T12:00:00.000Z");
ok(profContact()?.displayName === "Xavi Chor" && profRow()?.name === "Xavi Chor", "2: an older card does not turn the profile's name back");

// ── 3. ───────────────────────────────────────────────────────────────────────
const big = "data:image/png;base64," + "B".repeat(40);
const half = Math.ceil(big.length / 2);
registered(PROF_ROOM, { _t: "profile_share", senderDeviceId: X.deviceId, updatedAt: "2026-10-03T00:00:00.000Z", avatarChunk: { id: "av1", index: 0, total: 2, totalBytes: big.length, data: big.slice(0, half) } });
registered(PROF_ROOM, { _t: "profile_share", senderDeviceId: X.deviceId, updatedAt: "2026-10-03T00:00:00.000Z", avatarChunk: { id: "av1", index: 1, total: 2, totalBytes: big.length, data: big.slice(half) } });
ok(profRow()?.avatarUrl === big, "3: a chunked avatar over the profile's room reaches the profile's conversation");
ok(pageSide() === pageBefore, "3: and not the page's shared profile or conversation");

// ── 4. ───────────────────────────────────────────────────────────────────────
registered(PROF_ROOM, { _t: "profile_share", senderDeviceId: X.deviceId, deleted: true, updatedAt: "2026-10-04T00:00:00.000Z" });
ok(profRow()?.name === "" && profRow()?.avatarUrl === "" && profContact()?.displayName === "", "4: a deletion over the profile's room clears the profile's side");
ok(pageSide() === pageBefore, "4: and leaves the page's side");

// ── 5. ───────────────────────────────────────────────────────────────────────
card(PAGE_ROOM, { displayName: "Xaver Neu", alId: "AL-XAVR-0001" }, "2026-10-05T00:00:00.000Z");
ok(contacts.loadContacts().find((c) => c.deviceId === X.deviceId)?.displayName === "Xaver Neu"
  && shared.getSharedContactProfile(X.deviceId)?.displayName === "Xaver Neu", "5: over the page's room the page takes the card as before");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
