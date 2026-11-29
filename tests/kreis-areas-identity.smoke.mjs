// 3301 (H5c2, rule A — CEO 3301bh) — the content of a Kreis group goes out as
// the identity the group knows.
//
//   1. A pinboard entry, a poll and a cost item of the PROFILE's group leave
//      from the profile's device over the profile's rooms (`senderDeviceId`,
//      `fromDeviceId`, the room, the wake signer) — nothing of the page.
//   2. The same items of the PAGE's group leave as the page.
//   3. A moment of the profile's group goes as the profile; into a group of a
//      profile whose keys are not here, nothing goes.
//   4. A moment that reaches the profile (it is addressed to the profile's
//      device) is taken in — it is the person's own.
//   5. The Kreis window speaks as the group's identity: the compose sheets
//      bind `identity` to `kreisIdentity(group.id)`, and a group nobody here
//      may speak in is read-only.
//   6. (3347g) `meInGroup` gives NO id for a profile's group whose keys are
//      not here — before it fell back to the page, and heart, comment and
//      moment were stored as page-authored. A task's proof photo goes as the
//      identity its report goes as, not from the page.
//
// Runs as:  npx tsx tests/kreis-areas-identity.smoke.mjs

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
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK, getSigningKey } = await import("../src/app/auth/crypto.ts").then(async (c) => ({ ...c, getSigningKey: (await import("../src/app/auth/identity.ts")).getSigningKey }));
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const kreis = await import("../src/app/lib/identities/kreis-identity.ts");
const groups = await import("../src/app/lib/menschen-group-members.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const K = await makeKeys();
const P = await makeKeys();
const X = await makeKeys();
const PAGE = { deviceId: K.deviceId, displayName: "Anna", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, keyType: "jwk", createdAt: "2026-10-15T00:00:00Z" };
ls.set("aregoland_identity", JSON.stringify(PAGE));
keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: "h", profileRoot: P.deviceId, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId], alId: null, nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
registry.putIdentity({ id: "profile-Q", deviceIds: ["AC-QQQQ-1111-2222-3333-4444-0000"], alId: null, nickname: "Quinn", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
const G_PAGE = "group-page-0001", G_PROF = "group-prof-0001", G_NOKEY = "group-nokey-0001";
groups.saveGroupMembers(G_PAGE, [{ deviceId: K.deviceId, displayName: "Anna", role: "owner" }, { deviceId: X.deviceId, displayName: "Xaver", role: "member" }]);
groups.saveGroupMembers(G_PROF, [{ deviceId: P.deviceId, displayName: "Pia", role: "owner" }, { deviceId: X.deviceId, displayName: "Xaver", role: "member" }]);
groups.saveGroupMembers(G_NOKEY, [{ deviceId: "AC-QQQQ-1111-2222-3333-4444-0000", displayName: "Q", role: "member" }, { deviceId: X.deviceId, displayName: "Xaver", role: "owner" }]);

// The hook's own pieces, cut out of it.
const HOOK = "src/app/hooks/use-calendar-sync-outbox.ts";
const byName = (name) => (n) => ts.isArrowFunction(n) && ts.isVariableDeclaration(n.parent) && n.parent.name.getText() === name;
const wakes = [];
const sideOf = drive(cut(HOOK, byName("sideOf")).text, {
  getSigningKey, sendWakeup: (from) => wakes.push(from),
}).value;
const groupSide = drive(cut(HOOK, byName("groupSide")).text, { sideOf, identity: PAGE, kreisIdentity: kreis.kreisIdentity }).value;
ok(typeof groupSide === "function", "stage: sideOf and groupSide are cut out of the outbox");

function handler(name) {
  const sent = [];
  const doors = [];
  const scope = {
    groupSide,
    deliver: async (kind, req, how) => {
      doors.push({ kind, req });
      for (const deviceId of req.anchors) {
        const room = deriveRoomId(req.fromDeviceId, deviceId);
        await how.send({ deviceId, room, roomId: room }, null);
        how.wake?.({ deviceId, roomId: room }, "x");
      }
      return { delivered: true };
    },
    sendDeliveryWake: (waker) => wakes.push(waker.deviceId),
    manager: new Proxy({}, { get: (_t, k) => (k === "connect" || String(k).startsWith("peerSupports") ? () => true : async (room, msg) => { sent.push({ fn: String(k), room, msg }); return true; }) }),
    inlineMomentMedia: async (m) => m,
    sendingGroupIdOfMoment: (id) => (id === "mo-prof" ? G_PROF : id === "mo-nokey" ? G_NOKEY : G_PAGE),
    console: { log() {}, warn() {}, error() {} },
  };
  const fn = drive(cut(HOOK, byName(name)).text, scope).value;
  return { fn, sent, doors };
}
const ev = (detail) => ({ detail });

// ── 1 / 2. ───────────────────────────────────────────────────────────────────
for (const [label, gid, me] of [["profile's", G_PROF, P.deviceId], ["page's", G_PAGE, K.deviceId]]) {
  wakes.length = 0;
  const pin = handler("onSendPinboard");
  await pin.fn(ev({ entry: { id: "pin-1", groupId: gid, text: "Brett", updatedAt: "2026-10-15T00:00:00Z" }, recipientDeviceIds: [X.deviceId] }));
  const poll = handler("onSendPoll");
  await poll.fn(ev({ poll: { id: "poll-1", groupId: gid }, recipientDeviceIds: [X.deviceId] }));
  const cost = handler("onSendCostItem");
  await cost.fn(ev({ kind: "expense", item: { id: "c-1", groupId: gid }, recipientDeviceIds: [X.deviceId] }));
  const all = [pin, poll, cost];
  ok(all.every((h) => h.doors[0]?.req.fromDeviceId === me && h.sent[0]?.msg.senderDeviceId === me && h.sent[0]?.room === deriveRoomId(me, X.deviceId)),
    `${label === "profile's" ? "1" : "2"}: pinboard, poll and cost of the ${label} group leave from its device over its room`);
  ok(wakes.length > 0 && wakes.every((w) => w === me), `${label === "profile's" ? "1" : "2"}: and wake with its key`);
  if (label === "profile's") ok(!JSON.stringify(all.map((h) => [h.sent, h.doors])).includes(K.deviceId), "1: nothing of the page in it");
}

// ── 3. ───────────────────────────────────────────────────────────────────────
const mo = handler("onSendMoment");
await mo.fn(ev({ moment: { id: "mo-prof", text: "Hallo" }, recipientDeviceIds: [X.deviceId] }));
ok(mo.doors[0]?.req.fromDeviceId === P.deviceId && mo.sent[0]?.room === deriveRoomId(P.deviceId, X.deviceId), "3: a moment of the profile's group goes as the profile");
const mo2 = handler("onSendMoment");
await mo2.fn(ev({ moment: { id: "mo-nokey", text: "Hallo" }, recipientDeviceIds: [X.deviceId] }));
const pin2 = handler("onSendPinboard");
await pin2.fn(ev({ entry: { id: "pin-2", groupId: G_NOKEY, text: "x" }, recipientDeviceIds: [X.deviceId] }));
ok(mo2.doors.length === 0 && pin2.doors.length === 0, "3: into a group of a profile without its keys here, nothing goes");

// ── 4. ───────────────────────────────────────────────────────────────────────
const own = cut("src/app/lib/moments.ts", "isOwnAccountDevice");
const isOwn = drive(own.text, {
  loadIdentity: () => PAGE,
  ownIdentityForDevice: (await import("../src/app/lib/identities/haus-identity.ts")).ownIdentityForDevice,
  listIdentities: registry.listIdentities,
  isSenderAccountProven: () => false,
}).value;
ok(isOwn(P.deviceId) && isOwn("AC-QQQQ-1111-2222-3333-4444-0000") && isOwn(K.deviceId) && !isOwn(X.deviceId),
  "4: a moment addressed to the profile (or another of its devices) is the person's own; a stranger's is not");

// ── 5. ───────────────────────────────────────────────────────────────────────
const ks = readFileSync("src/app/components/KreisScreen.tsx", "utf8");
const sheets = ["PinboardComposeSheet", "BringComposeSheet", "PollComposeSheet", "ExpenseComposeSheet", "GroupAreaManagerSheet"];
ok(sheets.every((nm) => {
  const i = ks.indexOf(`function ${nm}({ group, identity: pageIdentity,`);
  return i >= 0 && ks.slice(i, i + 2500).includes("const identity = kreisIdentity(group.id) ?? pageIdentity;");
}), "5: every compose sheet of a group speaks as the identity the group knows");
ok(/const ended = endedGroupIds\.has\(chat\.id\) \|\| !gMyId;/.test(ks) && /const gMyId = kreisDeviceId\(chat\.id\) \?\? "";/.test(ks),
  "5: a group nobody here may speak in is read-only in the Kreis window");

// ── 6. (3347g) ─────────────────────────────────────────────────────────────
{
  const inUseCallbackOf = (name) => (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent)
    && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.name.getText() === name;
  const meInGroup = drive(cut("src/app/components/KreisScreen.tsx", inUseCallbackOf("meInGroup")).text,
    { kreisDeviceId: kreis.kreisDeviceId, identity: PAGE }).value;
  ok(meInGroup(G_NOKEY) === "", "6: in a profile's group without its keys here I have no id (not the page's)");
  ok(meInGroup(G_PROF) === P.deviceId && meInGroup(G_PAGE) === K.deviceId && meInGroup(null) === K.deviceId,
    "6: the profile's group gives the profile, the page's group and no group give the page");
  const ks6 = readFileSync("src/app/components/KreisScreen.tsx", "utf8");
  ok(/const me = meInGroup\(moment\.groupId\);[^\n]*\n\s*if \(!me\) return;/.test(ks6)
    && /const me = meInGroup\(moment\.groupId\);[^\n]*\n\s*if \(!me\) return false;/.test(ks6)
    // 5358/5467: the new moment is the moment page now (`openGroup`,
    // `setMomentPageGroupId`), no longer the compose sheet.
    && /const failed = await postMomentIn\(openGroup, [^)]*\);\s*if \(failed\) return failed;\s*setMomentPageGroupId\(null\);/.test(ks6),
    "6: heart, comment and a new moment stop there instead of storing a page-authored entry");
  // 3428v: the new moment moved into `postMomentIn` (composer and Kochen) —
  // driven: no id in the group → `""` and nothing stored; the profile's group
  // stores as the profile.
  const stored = [];
  const postMomentIn = drive(cut("src/app/components/KreisScreen.tsx", byName("postMomentIn")).text, {
    meInGroup, groupMemberPersonsById: {}, resolveKnownShareableName: () => null, NO_NAME: "",
    ownShareableNameAs: () => "Pia", loadGroupMembers: () => [], momentBlockedText: () => "blocked",
    addOwnMoment: async (m) => { stored.push(m); return { blocked: "test" }; },
    console: { log() {}, warn() {}, error() {} },
  }).value;
  const refused = await postMomentIn({ id: G_NOKEY }, "Hallo");
  ok(refused === "" && stored.length === 0, "6: a new moment in a profile's group without its keys stores nothing");
  await postMomentIn({ id: G_PROF }, "Hallo");
  ok(stored.at(-1)?.authorDeviceId === P.deviceId, "6: and in the profile's group it is stored as the profile");

  const selfSide = drive(cut(HOOK, byName("selfSide")).text, {
    sideOf, identity: PAGE,
    ownIdentityForDevice: (await import("../src/app/lib/identities/haus-identity.ts")).ownIdentityForDevice,
    itemSpeaker: (await import("../src/app/lib/identities/item-identity.ts")).itemSpeaker,
  }).value;
  const attach = (detail) => {
    const sent = [];
    const fn = drive(cut(HOOK, byName("onSendAttachment")).text, {
      groupSide, selfSide, deriveRoomId,
      manager: { connect() {}, peerSupportsAttachmentAck: () => false, sendAttachment: async (room, msg) => { sent.push({ room, msg }); return true; } },
      makeAckId: () => "ob-1", addAttachmentPending: () => true, removeAttachmentPending: () => true,
      beforeDoorIssuer: { issue: (room) => room }, noteDoorSend() {},
      console: { log() {}, warn() {}, error() {} },
    }).value;
    return fn(ev(detail)).then(() => sent);
  };
  const base = { attachmentId: "att-1", dataUrl: "data:image/png;base64,AA", mime: "image/png", recipientDeviceIds: [X.deviceId] };
  const taskSent = await attach({ ...base, groupId: "task-1", scope: "task", speakerDeviceId: P.deviceId });
  ok(taskSent.length === 1 && taskSent[0].msg.senderDeviceId === P.deviceId && taskSent[0].room === deriveRoomId(P.deviceId, X.deviceId),
    "6: a task's proof goes as the identity its report speaks as (the profile), over its room");
  const groupSent = await attach({ ...base, groupId: G_PROF, scope: "group" });
  ok(groupSent[0]?.msg.senderDeviceId === P.deviceId, "6: a group's attachment still goes as the identity the group knows");
  const dv = readFileSync("src/app/components/DayView.tsx", "utf8");
  ok(/if \(me\) \{\s*announceAttachment\(report\.attachmentId, \{[\s\S]*?\}, recipients, me\);/.test(dv),
    "6: DayView hands the report's speaker to the proof, and sends none where the report does not go");
}

await settle();
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
