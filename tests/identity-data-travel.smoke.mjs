// 3301 (H5g) — identity data travel on the main channel to the person's own
// devices; a hidden identity's stay home; a device without the identity's
// keys reads but never speaks.
//
//   1. On device A (the profile's keys here): the profile's contact and its
//      conversation are in what the other own devices fetch — tagged with
//      the identity.
//   2. On device B (the page's other device; the profile's record arrived,
//      its keys did not): the contact lands in the identity's contacts; the
//      conversation lands under the profile's own row (`<peer>@<identity>`),
//      never the page's with the same peer.
//   3. B never speaks in it: `ownIdentityForRoom` says nobody, the manager
//      does not connect, the mux does not join.
//   4. Device C has the identity with its own key: the conversation lands in
//      C's own room of the identity.
//   5. Hidden: A's export carries neither.
//
// Runs as:  npx tsx tests/identity-data-travel.smoke.mjs

import { readFileSync } from "node:fs";

let store = new Map();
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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const K = "AC-KKKK-1111-2222-3333-4444-0001", K2 = "AC-KKKK-1111-2222-3333-4444-0002";
const P = "AC-PPPP-1111-2222-3333-4444-0001", P3 = "AC-PPPP-1111-2222-3333-4444-0003";
const X = "AC-XXXX-1111-2222-3333-4444-0001";
const pair = (a, b) => [a, b].sort().join(":");
const T0 = "2026-10-15T00:00:00.000Z";
const record = (deviceIds) => ({ id: "profile-P", deviceIds, alId: null, nickname: "Pia", avatar: null, createdAt: T0, hidden: false });

const registry = await import("../src/app/lib/identities/registry.ts");
const keys = await import("../src/app/lib/identities/keys.ts");
const contacts = await import("../src/app/lib/identities/identity-contacts.ts");
const chats = await import("../src/app/lib/chats.ts");
const mirror = await import("../src/app/lib/chat-mirror-sync.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const engine = await import("../src/app/lib/sync-engine.ts");
contacts.initIdentityContactsSync();
engine.initSyncEngine();

// ── 1. Device A ─────────────────────────────────────────────────────────────
store.set("aregoland_identity", JSON.stringify({ deviceId: K, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
keys.writeIdentityKeys({ identityId: "profile-P", deviceId: P, publicKeyJwk: { kty: "EC", x: "p" }, privateKeyJwk: { kty: "EC", d: "p" }, eudiHash: "h", profileRoot: P, accountSecret: null });
registry.putIdentity(record([P]));
contacts.saveIdentityContact({ identityId: "profile-P", deviceId: X, displayName: "Xaver", publicKeyJwk: { kty: "EC", x: "x" }, addedAt: T0 }, [P]);
chats.saveHistory(pair(P, X), [{ id: "msg-p1", text: "Zug e4", sender: "me", timestamp: "10:00", at: Date.parse(T0) }]);
const contactOut = engine.exportChangesSince(null).changes.find((c) => c.pot === "identity_contact");
const msgOut = mirror.chatMirrorPot.readState().find((i) => i.message.id === "msg-p1");
ok(contactOut?.id === `profile-P|${X}` && contactOut.item.identityId === "profile-P", "1: the profile's contact travels, tagged with its identity");
ok(msgOut?.identityId === "profile-P" && msgOut.roomId === pair(P, X), "1: its conversation travels, tagged with its identity");
const deviceA = new Map(store);

// ── 2. Device B (no keys of the profile) ────────────────────────────────────
store = new Map();
store.set("aregoland_identity", JSON.stringify({ deviceId: K2, displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
store.set("aregoland_chats", JSON.stringify([{ id: X, name: "Xaver (Anna)", avatarUrl: "", isGroup: false, lastMessage: "hallo Anna", time: "", sortKey: 1, unreadCount: 0, roomId: pair(K2, X) }]));
registry.putIdentity(record([P]));   // the record came with the identity list (F3)
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");
getDeviceSync().injectEvent({ type: "sync_change", pot: "identity_contact", op: "upsert", id: contactOut.id, item: contactOut.item, updatedAt: contactOut.updatedAt, origin: "A", ts: T0 }, K);
await new Promise((r) => setTimeout(r, 50));
const onB = await mirror.chatMirrorPot.applyUpsert(msgOut, { live: true });
ok(contacts.findIdentityContact("profile-P", X)?.displayName === "Xaver", "2: the contact lands in the identity's contacts on B");
const rowB = chats.loadPersistedChats().find((c) => c.identityId === "profile-P");
ok(onB && rowB?.id === `${X}@profile-P` && rowB.roomId === pair(P, X) && chats.loadHistory(pair(P, X)).some((m) => m.id === "msg-p1"),
  "2: the conversation lands under the profile's own row");
ok(chats.loadPersistedChats().find((c) => c.id === X)?.lastMessage === "hallo Anna" && !chats.loadHistory(pair(K2, X)).some((m) => m.id === "msg-p1"),
  "2: never under the page's conversation with the same peer");

// ── 3. B never speaks there ─────────────────────────────────────────────────
ok(haus.ownIdentityForRoom(pair(P, X)) === null && haus.ownIdentityForRoom(pair(K2, X))?.deviceId === K2, "3: nobody of B speaks in the profile's room; the page's room as before");
const pm = readFileSync("src/app/lib/p2p-manager.ts", "utf8");
const mux = readFileSync("src/app/lib/signaling-mux.ts", "utf8");
ok(/if \(roomId\.includes\(':'\) && !ownIdentityForRoom\(roomId\)\) return;/.test(pm) && /const joinAs = ownIdentityForRoom\(roomId\);\n\s*if \(!joinAs\) return;/.test(mux),
  "3: the manager does not connect such a room, the mux does not join it");

// ── 4. Device C (the identity with its own key) ─────────────────────────────
store = new Map();
store.set("aregoland_identity", JSON.stringify({ deviceId: "AC-KKKK-1111-2222-3333-4444-0003", displayName: "Anna", publicKeyJwk: { kty: "EC" } }));
keys.writeIdentityKeys({ identityId: "profile-P", deviceId: P3, publicKeyJwk: { kty: "EC", x: "p3" }, privateKeyJwk: { kty: "EC", d: "p3" }, eudiHash: "h", profileRoot: P, accountSecret: null });
registry.putIdentity(record([P, P3]));
contacts.saveIdentityContact({ identityId: "profile-P", deviceId: X, displayName: "Xaver", publicKeyJwk: { kty: "EC", x: "x" }, addedAt: T0 }, [P3]);
await mirror.chatMirrorPot.applyUpsert(msgOut, { live: true });
ok(chats.loadHistory(pair(P3, X)).some((m) => m.id === "msg-p1") && chats.loadPersistedChats().some((c) => c.id === `${X}@profile-P` && c.roomId === pair(P3, X)),
  "4: on a device with its own key for the identity, it lands in that device's room of the identity");

// ── 5. Hidden ───────────────────────────────────────────────────────────────
store = new Map(deviceA);
registry.updateIdentity("profile-P", { hidden: true });
const hiddenOut = engine.exportChangesSince(null).changes;
ok(!hiddenOut.some((c) => c.pot === "identity_contact") && !hiddenOut.some((c) => c.pot === "chat_message" && c.item?.identityId === "profile-P"),
  "5: hidden, neither the contact nor the conversation leaves A");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
