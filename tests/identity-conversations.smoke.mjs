// 3301 (H4c) — a profile's 1:1 conversation stands beside the page's with the
// same person, and never mixes with it.
//
//   1. Queue address: the page's room → the peer; the profile's room →
//      `<peer>@<profile device>`, and back to the profile's room.
//   2. A message waiting in the profile's room is not one of the page's room
//      (and the other way round); both rooms are reconnected for it.
//   3. Only this device sends a profile's order; it never travels to the
//      person's other devices (orders pot, sending ledger).
//   4. Chat rows: the profile's conversation has its own row (`<peer>@<identity>`),
//      beside the page's row with the same peer; preview and unread hit only it.
//   5. The chat mirror never carries the profile's conversation.
//   6. The identity's contacts and conversations go with the identity.
//
// Runs as:  npx tsx tests/identity-conversations.smoke.mjs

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

const ME = "AC-AAAA-1111-2222-3333-4444-5555";
const P = "AC-BBBB-1111-2222-3333-4444-6666";
const X = "AC-CCCC-1111-2222-3333-4444-7777";
const pair = (a, b) => [a, b].sort().join(":");
const roomMain = pair(ME, X);
const roomP = pair(P, X);

ls.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: { kty: "EC" } }));
const { writeIdentityKeys } = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
writeIdentityKeys({ identityId: "profile-P", deviceId: P, publicKeyJwk: { kty: "EC", x: "p" }, privateKeyJwk: { kty: "EC", d: "p" },
  eudiHash: "h", profileRoot: P, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P], alId: null, nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });

const queue = await import("../src/app/lib/delivery-queue.ts");
const chats = await import("../src/app/lib/chats.ts");
const ledger = await import("../src/app/lib/sending-ledger.ts");
const mirror = await import("../src/app/lib/chat-mirror-sync.ts");
const contacts = await import("../src/app/lib/identities/identity-contacts.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// 1.
ok(queue.targetOfRoom(roomMain) === X, "1: the page's room addresses the peer, as always");
const tP = queue.targetOfRoom(roomP);
ok(tP === `${X}@${P}`, "1: the profile's room has its own address");
ok(queue.roomOfTarget(tP) === roomP && queue.roomOfTarget(X) === roomMain, "1: and each address leads back to its own room");
ok(queue.targetDevice(tP) === X && queue.targetSender(tP) === P && queue.targetSender(X) === null, "1: device and sender read from the address");

// 2.
ok(chats.savePendingMessage(roomP, "m-profile", "hallo als Pia") !== false, "2: a message waits in the profile's room");
ok(chats.savePendingMessage(roomMain, "m-main", "hallo als Aras") !== false, "2: another waits in the page's room");
const inP = chats.loadPendingMessages(roomP).map((m) => m.msgId);
const inMain = chats.loadPendingMessages(roomMain).map((m) => m.msgId);
ok(inP.length === 1 && inP[0] === "m-profile", "2: the profile's room holds only its own");
ok(inMain.length === 1 && inMain[0] === "m-main", "2: the page's room holds only its own");
const rooms = await chats.getRoomsWithPending().catch((e) => { console.error("getRoomsWithPending", e); return []; });
ok(rooms.includes(roomP) && rooms.includes(roomMain), "2: both rooms are reconnected for what waits");

// 3.
const orderP = queue.loadOrders(tP)[0];
ok(!!orderP && queue.mayIDeliver(orderP), "3: this device sends the profile's order");
ok(!queue.mayIDeliver({ ...orderP, target: `${X}@AC-DDDD-0000-0000-0000-0000-0000` }), "3: an order of an identity this device does not carry is never sent here");
const travelling = queue.deliveryOrderPot.readState().map((o) => o.target);
ok(travelling.includes(X) && !travelling.includes(tP), "3: the profile's order never travels to the other devices");
ok(!queue.deliveryOrderPot.applyUpsert({ ...orderP }), "3: nor is one taken from them");
ledger.noteSendingParked(ledger.chatSending("m-profile"), tP, "m-profile");
ledger.noteSendingParked(ledger.chatSending("m-main"), X, "m-main");
const ledgerIds = ledger.sendingLedgerPot.readState().map((r) => r.id);
ok(ledgerIds.includes("chat:m-main") && !ledgerIds.includes("chat:m-profile"), "3: the profile's sending stays out of the travelling ledger");

// 4.
chats.savePersistedChat({ id: X, name: "Xaver", avatarUrl: "", isGroup: false, lastMessage: "", time: "", sortKey: 1, unreadCount: 0, roomId: roomMain });
const rowP = chats.identityChatRowFor(roomP, "Xaver (Haus)");
ok(rowP?.id === chats.identityChatId("profile-P", X) && rowP?.peerId === X && rowP?.identityId === "profile-P", "4: the profile's room gets its own row id");
ok(chats.identityChatRowFor(roomMain) === null, "4: the page's room gets none");
chats.savePersistedChat(rowP);
const both = chats.loadPersistedChats();
ok(both.length === 2 && both.find((c) => c.id === X)?.roomId === roomMain, "4: both rows stand; the page's row keeps its room");
chats.updateChatLastMessage(rowP.id, "nur für Pia");
chats.incrementChatUnread(rowP.id);
const after = chats.loadPersistedChats();
ok(after.find((c) => c.id === rowP.id)?.lastMessage === "nur für Pia" && after.find((c) => c.id === rowP.id)?.unreadCount === 1,
  "4: preview and unread land on the profile's row");
ok(after.find((c) => c.id === X)?.lastMessage === "" && after.find((c) => c.id === X)?.unreadCount === 0, "4: the page's row is untouched");
ok(chats.chatPeerId(rowP) === X && chats.chatPeerId({ id: X }) === X, "4: the peer reads from either row");

// 5.
chats.saveHistory(roomP, [{ id: "h1", text: "geheim", sender: "me", timestamp: "10:00", at: Date.now() }]);
chats.saveHistory(roomMain, [{ id: "h2", text: "offen", sender: "me", timestamp: "10:00", at: Date.now() }]);
const mirroredItems = mirror.chatMirrorPot.readState();
// 3301 (H5g): identity data travel — the profile's conversation too, tagged
// with its identity (the other device files it under the profile's row).
ok(mirroredItems.some((i) => i.roomId === roomMain && !i.identityId) && mirroredItems.some((i) => i.roomId === roomP && i.identityId === "profile-P"),
  "5: the mirror carries the page's conversation untagged and the profile's tagged with its identity");

// 6.
ok(contacts.saveIdentityContact({ identityId: "profile-P", deviceId: X, displayName: "Xaver", publicKeyJwk: { kty: "EC" }, addedAt: "2026-10-15T00:00:00Z" }),
  "6: setup: X is the profile's contact");
ok(contacts.findIdentityContact("profile-P", X)?.displayName === "Xaver" && contacts.findIdentityContact("profile-Q", X) === null,
  "6: found under the profile only");
ok(!contacts.saveIdentityContact({ identityId: "profile-P", deviceId: P, displayName: "ich", publicKeyJwk: { kty: "EC" }, addedAt: "" }, [ME, P]),
  "6: an own identity is never a contact");
contacts.forgetIdentityContacts("profile-P");
chats.forgetIdentityChats("profile-P");
ok(contacts.listIdentityContacts("profile-P").length === 0, "6: the identity's contacts go with it");
ok(!chats.loadPersistedChats().some((c) => c.identityId === "profile-P") && chats.loadHistory(roomP).length === 0,
  "6: its conversation goes with it");
ok(chats.loadPersistedChats().some((c) => c.id === X) && chats.loadHistory(roomMain).length === 1, "6: the page's stays");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
