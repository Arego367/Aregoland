// 3301 (H5c, rule A — CEO 3301bh) — a separated profile's SHARED items merge
// into the one view and keep working as the profile.
//
// The CEO's smoke: a shared item of a profile changes after the merge and the
// sharee sees it from the profile identity, never the main one.
//
//   1. Its Kreis group: the row comes in tagged with the profile; a message
//      into it after the merge goes from the profile's device over the
//      profile's room (the real outbox side, `kreisIdentity`).
//   2. Its group content (a pinboard entry) changed after the merge goes from
//      the profile (the outbox's own `groupSide`).
//   3. Its shared task: a status change after the merge speaks as the profile
//      (`itemSpeaker`).
//   4. An invitation it received: the answer after the merge goes back as the
//      profile (`toDeviceId`).
//   5. Its household shopping list is ITS list: a change after the merge is
//      announced from the profile to its roster; the page's list and roster
//      are untouched.
//   6. Nothing lost, nothing doubled: every shared key left the stand, the
//      page's own items stand as before, a second run changes nothing.
//
// Runs as:  npx tsx tests/profile-merge-shared.smoke.mjs

import ts from "typescript";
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
const dispatched = [];
globalThis.dispatchEvent = (e) => { dispatched.push(e); return true; };
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.Event = class { constructor(type) { this.type = type; } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// 3897b: card 5's task store runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const kreis = await import("../src/app/lib/identities/kreis-identity.ts");
const items = await import("../src/app/lib/identities/item-identity.ts");
const helpers = await import("../src/app/lib/app-helpers.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const K = await makeKeys(), P = await makeKeys(), X = await makeKeys(), Y = await makeKeys();
const PAGE = { deviceId: K.deviceId, displayName: "Anna", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, keyType: "jwk", createdAt: "2026-10-15T00:00:00Z" };
const T0 = "2026-10-01T00:00:00.000Z";
ls.set("aregoland_identity", JSON.stringify(PAGE));
keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: "h", profileRoot: P.deviceId, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId], alId: null, nickname: "Pia", avatar: null, createdAt: T0, hidden: false });

// The page's own shared things.
ls.set("aregoland_group_members", JSON.stringify({ "group-page": [{ deviceId: K.deviceId, displayName: "Anna", role: "owner" }, { deviceId: Y.deviceId, displayName: "Yara", role: "member" }] }));
ls.set("aregoland_tasks", JSON.stringify([{ id: "t-page", title: "Müll", invitedBy: K.deviceId, invitedMembers: [{ deviceId: K.deviceId, name: "Anna", status: "open", updatedAt: T0 }, { deviceId: Y.deviceId, name: "Yara", status: "open", updatedAt: T0 }], updatedAt: T0 }]));
ls.set("aregoland_shopping_items", JSON.stringify([{ id: "m:1", key: "milch", name: "Milch", origin: "manual", boughtBy: [], updatedAt: T0 }]));

// The profile's put-away stand.
const S = (k, v) => ls.set(`__p_profile-P__${k}`, JSON.stringify(v));
S("aregoland_identity", { deviceId: P.deviceId, displayName: "Pia", publicKeyJwk: P.publicKeyJwk });
S("aregoland_chats", [{ id: "group-schach", name: "Schach", avatarUrl: "", isGroup: true, lastMessage: "", time: "", sortKey: 2, unreadCount: 1, roomId: "group-schach" }]);
S("aregoland_group_members", { "group-schach": [{ deviceId: P.deviceId, displayName: "Pia", role: "owner" }, { deviceId: X.deviceId, displayName: "Xaver", role: "member" }] });
S("aregoland_group_meta", { "group-schach": { id: "group-schach", name: "Schach", createdAt: T0 } });
S("aregoland_pinboard", [{ id: "pin-1", groupId: "group-schach", text: "Turnier am Samstag", authorDeviceId: P.deviceId, updatedAt: T0 }]);
S("aregoland_tasks", [{ id: "t-prof", title: "Bretter holen", invitedBy: P.deviceId, invitedMembers: [{ deviceId: P.deviceId, name: "Pia", status: "open", updatedAt: T0 }, { deviceId: X.deviceId, name: "Xaver", status: "open", updatedAt: T0 }], updatedAt: T0 }]);
S("aregoland_calendar_invitations", [{ eventId: "ev-x", title: "Vereinsfest", date: "2026-10-20", startTime: "18:00", duration: "1h", organizerDeviceId: X.deviceId, organizerName: "Xaver", myStatus: "pending", receivedAt: T0 }]);
S("aregoland_shopping_items", [{ id: "m:1", key: "kreide", name: "Kreide", origin: "manual", boughtBy: [], updatedAt: T0 }]);
S("aregoland_shopping_members", [{ deviceId: P.deviceId, name: "Pia", updatedAt: T0 }, { deviceId: X.deviceId, name: "Xaver", updatedAt: T0 }]);

const merge = await import("../src/app/lib/identities/profile-merge.ts");
const ALL = new Set(["relation", "union", "identity", "setting", "shared", "own"]);
await merge.mergeStand("profile-P", { separated: true, classes: ALL });

const chats = await import("../src/app/lib/chats.ts");
const groups = await import("../src/app/lib/menschen-group-members.ts");
const tasks = await import("../src/app/lib/tasks.ts");
const inv = await import("../src/app/lib/calendar-invitations.ts");
const shop = await import("../src/app/lib/shopping-list.ts");

// ── 1. ───────────────────────────────────────────────────────────────────────
const row = chats.loadPersistedChats().find((c) => c.id === "group-schach");
ok(row?.isGroup && row.identityId === "profile-P", "1: the profile's Kreis row comes in, tagged with the profile");
ok(kreis.kreisDeviceId("group-schach") === P.deviceId && kreis.kreisDeviceId("group-page") === K.deviceId, "1: the group speaks as the profile; the page's group as the page");
const appCut = cut("src/app/App.tsx", (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent) && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.name.getText() === "sendP2PMessage");
const packets = [];
const sendP2PMessage = drive(appCut.text, {
  activeChatDataRef: { current: { id: "group-schach", isGroup: true, roomId: "group-schach", name: "Schach" } },
  identity: PAGE, loadIdentity: () => PAGE, isGroupId: () => true,
  kreisIdentity: kreis.kreisIdentity, groupMembershipEnded: () => false, loadGroupMembers: groups.loadGroupMembers,
  buildGroupRecipients: helpers.buildGroupRecipients, buildGroupContentRecipients: helpers.buildGroupContentRecipients, ownShareableNameAs: helpers.ownShareableNameAs, groupWireMeta: () => ({}),
  ownNameTo: (await import("../src/app/lib/own-name-gate.ts")).ownNameTo, // 3005e: senderName per member
  deliver: async (_k, req, how) => { for (const d of req.anchors) await how.send({ deviceId: d, room: deriveRoomId(req.fromDeviceId, d), roomId: deriveRoomId(req.fromDeviceId, d) }); return { delivered: true }; },
  manager: { sendGroupText: async (g) => { packets.push(g); return [{ delivered: true }]; }, peerSupportsGroupAck: () => true },
  markCircleSendAwayIfNothingLies: () => {}, console: { log() {}, warn() {}, error() {} },
}).value;
await sendP2PMessage("nach dem Umzug", "m-after");
ok(packets[0]?.senderDeviceId === P.deviceId && packets[0]?.senderName === "Pia" && packets[0]?.perMemberRoomIds?.[0]?.room === deriveRoomId(P.deviceId, X.deviceId),
  "1: a message into it after the merge reaches Xaver from the profile, over the profile's room");

// ── 2. ───────────────────────────────────────────────────────────────────────
const HOOK = "src/app/hooks/use-calendar-sync-outbox.ts";
const byName = (name) => (n) => ts.isArrowFunction(n) && ts.isVariableDeclaration(n.parent) && n.parent.name.getText() === name;
const sideOf = drive(cut(HOOK, byName("sideOf")).text, { getSigningKey, sendWakeup: () => {}, identity: PAGE, myName: "Anna", ownShareableNameAs: helpers.ownShareableNameAs }).value;
const groupSide = drive(cut(HOOK, byName("groupSide")).text, { sideOf, identity: PAGE, kreisIdentity: kreis.kreisIdentity }).value;
const pin = JSON.parse(ls.get("aregoland_pinboard") ?? "[]").find((e) => e.id === "pin-1");
ok(!!pin && groupSide(pin.groupId)?.myDeviceId === P.deviceId, "2: its pinboard entry, changed after the merge, goes out from the profile");

// ── 3. ───────────────────────────────────────────────────────────────────────
const t = tasks.loadTasks().find((x) => x.id === "t-prof");
ok(!!t && items.itemSpeakerOf(t, K.deviceId) === P.deviceId, "3: its shared task speaks as the profile after the merge");
ok(items.itemSpeakerOf(tasks.loadTasks().find((x) => x.id === "t-page"), K.deviceId) === K.deviceId, "3: the page's task as the page");

// ── 4. ───────────────────────────────────────────────────────────────────────
ok(inv.invitationReceiverOf("ev-x") === P.deviceId, "4: the invitation it received answers as the profile");

// ── 5. ───────────────────────────────────────────────────────────────────────
dispatched.length = 0;
shop.addManualItem({ name: "Uhr" }, "profile-P");
const sent = dispatched.filter((e) => e.type === shop.SHOPPING_SEND_EVENT).at(-1)?.detail;
ok(sent?.fromDeviceId === P.deviceId && sent.recipientDeviceIds.join() === X.deviceId
  && sent.payload.items.some((i) => i.name === "Kreide") && sent.payload.items.some((i) => i.name === "Uhr"),
  "5: its shopping list changed after the merge goes from the profile to Xaver");
ok(shop.loadShoppingItems().map((i) => i.name).join() === "Milch" && shop.loadShoppingMembers().length === 0, "5: the page's list and roster are untouched");

// ── 6. ───────────────────────────────────────────────────────────────────────
const left = merge.standKeyNames("profile-P").filter((k) => k !== "aregoland_identity");
ok(left.length === 0, `6: every shared key left the stand (${left.join(",")})`);
ok(groups.loadGroupMembers("group-page").length === 2 && tasks.loadTasks().length === 2, "6: the page's group and task stand as before, the profile's beside them");
const before = JSON.stringify([...ls.entries()].filter(([k]) => !k.startsWith("aregoland_sync")).sort());
await merge.mergeStand("profile-P", { separated: true, classes: ALL });
ok(JSON.stringify([...ls.entries()].filter(([k]) => !k.startsWith("aregoland_sync")).sort()) === before, "6: a second run changes nothing");

await settle();
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
