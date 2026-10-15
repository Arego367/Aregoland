// 3301 (H4e) — a 1:1 call in a profile's conversation runs as the profile.
//
//   1. The ring gate of the locked device (and the wake candidates) knows the
//      profile's rooms: a contact of the profile rings in the profile's room;
//      a blocked one never.
//   2. A wake for the profile's room resolves to it.
//   3. The chat's call picks its target room from the profile's id — the
//      profile's room with the peer, never the page's room with him.
//   4. An answered call names its caller from the profile's side of the room.
//
// Runs as:  npx tsx tests/identity-calls.smoke.mjs

import ts from "typescript";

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
const Y = "AC-DDDD-1111-2222-3333-4444-8888";
const B = "AC-EEEE-1111-2222-3333-4444-9999";
const pair = (a, b) => [a, b].sort().join(":");

ls.set("aregoland_identity", JSON.stringify({ deviceId: ME, displayName: "Aras", publicKeyJwk: { kty: "EC" } }));
ls.set("aregoland_contacts", JSON.stringify([{ deviceId: Y, displayName: "Yara", publicKeyJwk: { kty: "EC" }, addedAt: "2026-10-15T00:00:00Z" }]));
const { writeIdentityKeys } = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
writeIdentityKeys({ identityId: "profile-P", deviceId: P, publicKeyJwk: { kty: "EC", x: "p" }, privateKeyJwk: { kty: "EC", d: "p" },
  eudiHash: "h", profileRoot: P, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P], alId: null, nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
const contacts = await import("../src/app/lib/identities/identity-contacts.ts");
contacts.saveIdentityContact({ identityId: "profile-P", deviceId: X, displayName: "Xaver", publicKeyJwk: { kty: "EC" }, addedAt: "2026-10-15T00:00:00Z" });
contacts.saveIdentityContact({ identityId: "profile-P", deviceId: B, displayName: "Blocked", publicKeyJwk: { kty: "EC" }, addedAt: "2026-10-15T00:00:00Z" });
const { blockContact } = await import("../src/app/auth/contacts.ts");
blockContact(B, { displayName: "Blocked" });

const { allowedCallRooms } = await import("../src/app/lib/native-call-gate.ts");
const { resolveWakeupRoom } = await import("../src/app/lib/delivery-wake.ts");
const { cut, drive } = await import("./harness/source-reader.mjs");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// 1.
const rooms = allowedCallRooms();
ok(rooms.includes(pair(P, X)), "1: the profile's contact rings in the profile's room");
ok(rooms.includes(pair(ME, Y)), "1: the page's contact rings in the page's room, as before");
ok(!rooms.includes(pair(ME, X)), "1: the profile's contact never rings in a room of the page");
ok(!rooms.includes(pair(P, B)), "1: a blocked contact of the profile never rings");

// 2.
ok(await resolveWakeupRoom({ room: pair(P, X) }) === pair(P, X), "2: a wake for the profile's room resolves to it");
ok(await resolveWakeupRoom({ room: pair(ME, X) }) === "", "2: the page's room with the profile's contact is no room it knows");

// 3. ChatScreen's call target, driven on its real code.
{
  const CHAT = "src/app/components/ChatScreen.tsx";
  const isPick = (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent) && ts.isVariableDeclaration(n.parent.parent)
    && n.parent.parent.name.getText() === "pickReadyTargetRoom";
  const pick = cut(CHAT, isPick);
  ok(!!pick.node, "3 stage: pickReadyTargetRoom is cut out of the chat");
  const { deliveryTargetsFor } = await import("../src/app/lib/delivery-pipeline.ts");
  const { ownIdentityForRoom } = await import("../src/app/lib/identities/haus-identity.ts");
  const target = drive(pick.text, {
    isGroup: false, roomId: pair(P, X), chatId: X,
    ownIdentityForRoom, deliveryTargetsFor, isCallPathReady: () => true,
  }, { name: CHAT }).value();
  ok(target === pair(P, X), "3: the call goes to the profile's room with the peer");
  const pageTarget = drive(pick.text, {
    isGroup: false, roomId: pair(ME, Y), chatId: Y,
    ownIdentityForRoom, deliveryTargetsFor, isCallPathReady: () => true,
  }, { name: CHAT }).value();
  ok(pageTarget === pair(ME, Y), "3: counter-probe: a page conversation calls from the page's room");
}

// 4. The answered call's caller, from App's real `buildConnectingCall`.
{
  const APP = "src/app/App.tsx";
  const build = cut(APP, "buildConnectingCall");
  ok(!!build.node, "4 stage: buildConnectingCall is cut out of the app");
  const { ownIdentityForRoom } = await import("../src/app/lib/identities/haus-identity.ts");
  const { getPeerIdFromRoomId } = await import("../src/app/lib/app-helpers.ts");
  const info = drive(build.text, {
    ownIdentityForRoom, getPeerIdFromRoomId,
    loadPersistedChats: () => [{ id: `${X}@profile-P`, peerId: X, identityId: "profile-P", name: "Xaver", roomId: pair(P, X), avatarUrl: "" }],
    resolveSenderDisplayName: (id) => id,
  }, { name: APP }).value(pair(P, X), "audio");
  ok(info?.chatId === X && info?.roomId === pair(P, X), "4: the caller is the peer on the profile's side of the room");
  ok(info?.chatName === "Xaver", "4: named by the profile's conversation");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
