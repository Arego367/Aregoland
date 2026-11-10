// 3301 (H5c5, rule A — CEO 3301bh) — a profile keeps its own household
// shopping list beside the page's, and it works as the profile.
//
//   1. Two lists: an entry, a pantry name and a roster member of the profile's
//      list never stand in the page's, even with the same id.
//   2. A change to the profile's list is announced from the profile's device
//      to the profile's roster; the payload carries no identity tag.
//   3. The outbox sends it over the profile's room; the page's list over the
//      page's; nothing for a profile whose keys are not here.
//   4. A list that came to the profile lands in the profile's list.
//   5. To the person's other devices the profile's list travels in its own
//      tagged pot — and not while the profile is hidden.
//   6. [core] 3005x: a list coming to the profile seats a further device only
//      through a contact of the PROFILE — a page contact's second device stays
//      out of the profile's household; the page's list still takes it.
//
// Runs as:  npx tsx tests/shopping-identity.smoke.mjs

import ts from "typescript";
import { readFileSync } from "node:fs";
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

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const items = await import("../src/app/lib/identities/item-identity.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const helpers = await import("../src/app/lib/app-helpers.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const K = await makeKeys(), P = await makeKeys(), X = await makeKeys(), Y = await makeKeys();
const Q = "AC-QQQQ-1111-2222-3333-4444-0000";
const PAGE = { deviceId: K.deviceId, displayName: "Anna", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, keyType: "jwk", createdAt: "2026-10-15T00:00:00Z" };
ls.set("aregoland_identity", JSON.stringify(PAGE));
keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: "h", profileRoot: P.deviceId, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId], alId: null, nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
registry.putIdentity({ id: "profile-Q", deviceIds: [Q], alId: null, nickname: "Quinn", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });

const engine = await import("../src/app/lib/sync-engine.ts");
const shop = await import("../src/app/lib/shopping-list.ts");
// 3897c: the list's own store is card 5's, in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
shop.initShoppingListSync();
engine.initSyncEngine();

// ── 1. ───────────────────────────────────────────────────────────────────────
shop.addManualItem({ name: "Milch" });
shop.addManualItem({ name: "Schachuhr" }, "profile-P");
shop.addToPantry("Salz", "profile-P");
// the same fixed id in both lists
ls.set("aregoland_shopping_items", JSON.stringify([...JSON.parse(ls.get("aregoland_shopping_items")), { id: "r:salz", key: "salz", name: "Salz (Anna)", origin: "recipe", boughtBy: [], updatedAt: "2026-10-15T00:00:00Z" }]));
shop.applyReceivedShoppingList({ items: [{ id: "r:salz", key: "salz", name: "Salz (Pia)", origin: "recipe", boughtBy: [], updatedAt: "2026-10-15T00:00:00Z" }], members: [] }, X.deviceId, "profile-P");
const pageNames = shop.loadShoppingItems().map((i) => i.name).sort().join(",");
const profNames = shop.loadShoppingItems("profile-P").map((i) => i.name).sort().join(",");
ok(pageNames === "Milch,Salz (Anna)" && profNames === "Salz (Pia),Schachuhr", `1: two lists, the same id in both (${pageNames} | ${profNames})`);
ok(shop.loadPantry().length === 0 && shop.loadPantry("profile-P").length === 1, "1: the pantry is per list");

// ── 2. ───────────────────────────────────────────────────────────────────────
dispatched.length = 0;
shop.addShoppingMember(X.deviceId, "Xaver", "profile-P");
const send = dispatched.filter((e) => e.type === shop.SHOPPING_SEND_EVENT).at(-1)?.detail;
ok(send?.fromDeviceId === P.deviceId && send.recipientDeviceIds.join() === X.deviceId, "2: the profile's list is announced from the profile to its roster");
ok(send?.payload.items.every((i) => !("identityId" in i)) && send.payload.members.some((m) => m.deviceId === P.deviceId && m.name === "Pia")
  && !JSON.stringify(send.payload).includes(K.deviceId) && !JSON.stringify(send.payload).includes("Anna"), "2: its payload carries the profile, nothing of the page, no tag");
ok(shop.loadShoppingMembers().length === 0, "2: the page's roster stays empty");

// ── 3. ───────────────────────────────────────────────────────────────────────
const HOOK = "src/app/hooks/use-calendar-sync-outbox.ts";
const byName = (name) => (n) => ts.isArrowFunction(n) && ts.isVariableDeclaration(n.parent) && n.parent.name.getText() === name;
const sideOf = drive(cut(HOOK, byName("sideOf")).text, { getSigningKey, sendWakeup: () => {}, identity: PAGE, myName: "Anna", ownShareableNameAs: helpers.ownShareableNameAs }).value;
const selfSide = drive(cut(HOOK, byName("selfSide")).text, { sideOf, identity: PAGE, ownIdentityForDevice: haus.ownIdentityForDevice, itemSpeaker: items.itemSpeaker }).value;
async function out(detail) {
  const sent = [];
  const fn = drive(cut(HOOK, byName("onSendShoppingList")).text, {
    selfSide, deriveRoomId, addShoppingPending: () => true, removeShoppingPending: () => {},
    cardsReady: () => true, whenCards: async () => {}, sendDeliveryWake: () => {},
    // 4350c: the list goes through the delivery door — its stand-in builds each target's room from the sender, as the door does.
    deliver: async (_kind, req, wire) => {
      for (const a of req.anchors) { const roomId = deriveRoomId(req.fromDeviceId, a); const t = { deviceId: a, roomId, room: roomId }; await wire.park?.(t, null); await wire.send(t, null); }
      return { delivered: true, parkedDeviceIds: [] };
    },
    manager: { connect: () => {}, peerSupportsShoppingAck: () => false, sendShoppingList: async (room, msg) => { sent.push({ room, msg }); return true; } },
    console: { log() {}, warn() {}, error() {} },
  }).value;
  await fn({ detail });
  return sent;
}
const s1 = await out(send);
ok(s1[0]?.room === deriveRoomId(P.deviceId, X.deviceId) && s1[0]?.msg.senderDeviceId === P.deviceId, "3: the outbox sends it over the profile's room, as the profile");
const s2 = await out({ payload: { items: [], members: [] }, recipientDeviceIds: [Y.deviceId], fromDeviceId: K.deviceId });
ok(s2[0]?.room === deriveRoomId(K.deviceId, Y.deviceId), "3: the page's list over the page's room");
const s3 = await out({ payload: { items: [], members: [] }, recipientDeviceIds: [Y.deviceId], fromDeviceId: Q });
ok(s3.length === 0, "3: nothing for a profile whose keys are not here");

// ── 4. ───────────────────────────────────────────────────────────────────────
const h = readFileSync("src/app/hooks/use-p2p-handlers.ts", "utf8");
ok(/const scope = furtherIdentityOfDevice\(me\.deviceId\);/.test(h) && /applyReceivedShoppingList\(payload, msg\.senderDeviceId, scope\);/.test(h)
  && /isShoppingSenderMember\(msg\.senderDeviceId, members, scope\)/.test(h), "4: a list over the profile's room is taken into the profile's list");
ok(shop.isShoppingSenderMember(X.deviceId, [], "profile-P") && !shop.isShoppingSenderMember(X.deviceId, [], null), "4: X is the profile's household, not the page's");

// ── 5. ───────────────────────────────────────────────────────────────────────
const full = engine.exportChangesSince(null).changes;
ok(full.some((c) => c.pot === "shopping_item_identity" && c.id.startsWith("profile-P|") && c.item?.entry?.name === "Schachuhr")
  && full.some((c) => c.pot === "shopping_member_identity" && c.id === `profile-P|${X.deviceId}`), "5: the profile's list travels in its own tagged pot");
ok(!full.some((c) => c.pot === "shopping_item" && JSON.stringify(c.item).includes("Schachuhr")), "5: never in the page's pot");
registry.updateIdentity("profile-P", { hidden: true });
const hiddenFull = engine.exportChangesSince(null).changes;
ok(!hiddenFull.some((c) => c.pot.endsWith("_identity")), "5: hidden, it stays home");

// ── 6. [core] ───────────────────────────────────────────────────────────────
{
  const onShopping = cut("src/app/hooks/use-p2p-handlers.ts", { callArg: "manager.onShoppingList" });
  ok(!!onShopping.node, "6: stage — the shopping handler is cut out of the hook");
  const PAGE_CONTACT = "AC-PAGE-CONTACT", PAGE_CONTACT_2ND = "AC-PAGE-CONTACT-2ND";
  const PROF_CONTACT = "AC-PROF-CONTACT", PROF_CONTACT_2ND = "AC-PROF-CONTACT-2ND";
  const owners = { [PAGE_CONTACT_2ND]: PAGE_CONTACT, [PROF_CONTACT_2ND]: PROF_CONTACT };
  async function receive(scope) {
    let applied = null;
    const me = { deviceId: scope ? P.deviceId : K.deviceId };
    const handler = drive(onShopping.text, {
      ownIdentityForRoom: () => me, getPeerIdFromRoomId: () => PROF_CONTACT,
      isSenderAccountProven: (a, b) => a === b,
      furtherIdentityOfDevice: () => scope,
      listIdentityContacts: () => [{ deviceId: PROF_CONTACT }],
      loadContacts: () => [{ deviceId: PROF_CONTACT }, { deviceId: PAGE_CONTACT }],
      loadShoppingMembers: () => [],
      findContactByDevice: (id) => owners[id] ?? null,
      isShoppingSenderMember: () => true,
      gateIncomingShare: () => "apply",
      afterCards: (fn) => fn(),
      applyReceivedShoppingList: (payload) => { applied = payload; },
    }).value;
    await handler("room", { senderDeviceId: PROF_CONTACT, payload: { items: [], members: [
      { deviceId: PROF_CONTACT }, { deviceId: PROF_CONTACT_2ND }, { deviceId: PAGE_CONTACT_2ND },
    ] } });
    return (applied?.members ?? []).map((m) => m.deviceId);
  }
  const prof = await receive("profile-P");
  ok(prof.includes(PROF_CONTACT_2ND), "6: profile — a second device of the profile's contact is seated");
  ok(!prof.includes(PAGE_CONTACT_2ND), "6 [core]: profile — a page contact's second device is NOT seated in the profile's household");
  const page = await receive(null);
  ok(page.includes(PAGE_CONTACT_2ND) && page.includes(PROF_CONTACT_2ND), "6: the page's list takes both (its own contacts)");
}

await settle();
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
