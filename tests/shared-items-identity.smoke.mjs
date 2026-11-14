// 3301 (H5c3, rule A — CEO 3301bh) — what a profile shared with contacts
// (appointments, tasks, lists) keeps working AS the profile.
//
//   1. `itemSpeaker`: an item naming one of the profile's devices is spoken
//      for as the profile on this device; the page's items as the page; a
//      profile's item whose keys are not here by nobody.
//   2. The person's profiles are „me" for tasks (`ownDeviceIds`).
//   3. The outbox: an invitation to the profile's appointment leaves from the
//      profile (door, room, organizer, name); the page's from the page; an
//      RSVP to an invitation that came to the profile goes back as the
//      profile; a task status update of the profile goes as the profile;
//      nothing goes for a profile without its keys here.
//   4. The real DayView builder of a status update speaks as the profile for
//      a profile's task.
//   5. The resend rebuilders and the held-invite apply answer as the identity
//      of the room / the identity the invite came to.
//
// Runs as:  npx tsx tests/shared-items-identity.smoke.mjs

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
const tasks = await import("../src/app/lib/tasks.ts");
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const inv = await import("../src/app/lib/calendar-invitations.ts");
const taskInv = await import("../src/app/lib/task-invitations.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const K = await makeKeys(), P = await makeKeys(), P2 = await makeKeys(), X = await makeKeys();
const Q = "AC-QQQQ-1111-2222-3333-4444-0000";
const PAGE = { deviceId: K.deviceId, displayName: "Anna", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, keyType: "jwk", createdAt: "2026-10-15T00:00:00Z" };
ls.set("aregoland_identity", JSON.stringify(PAGE));
keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: "h", profileRoot: P.deviceId, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId, P2.deviceId], alId: null, nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
registry.putIdentity({ id: "profile-Q", deviceIds: [Q], alId: null, nickname: "Quinn", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });

// ── 1. ───────────────────────────────────────────────────────────────────────
ok(items.itemSpeaker([X.deviceId, P2.deviceId], K.deviceId) === P.deviceId, "1: an item naming the profile's other device is spoken for as the profile here");
ok(items.itemSpeaker([X.deviceId, K.deviceId], K.deviceId) === K.deviceId, "1: the page's item as the page");
ok(items.itemSpeaker([X.deviceId, Q], K.deviceId) === "", "1: a profile's item without its keys here: nobody");

// ── 2. ───────────────────────────────────────────────────────────────────────
const own = tasks.ownDeviceIds();
ok(own.has(K.deviceId) && own.has(P.deviceId) && own.has(P2.deviceId) && !own.has(X.deviceId), "2: the profiles are „me\" for tasks");

// ── 3. ───────────────────────────────────────────────────────────────────────
const HOOK = "src/app/hooks/use-calendar-sync-outbox.ts";
const byName = (name) => (n) => ts.isArrowFunction(n) && ts.isVariableDeclaration(n.parent) && n.parent.name.getText() === name;
const wakes = [];
const sideOf = drive(cut(HOOK, byName("sideOf")).text, {
  getSigningKey, sendWakeup: (from) => wakes.push(from), identity: PAGE, myName: "Anna", ownShareableNameAs: helpers.ownShareableNameAs,
}).value;
const selfSide = drive(cut(HOOK, byName("selfSide")).text, {
  sideOf, identity: PAGE, ownIdentityForDevice: haus.ownIdentityForDevice, itemSpeaker: items.itemSpeaker,
}).value;
const actorOf = drive(cut(HOOK, byName("actorOf")).text, {}).value;
const { jeZielText } = { jeZielText: cut(HOOK, "jeZiel").text };
const jeZiel = drive(jeZielText, {}).value;
const gate = await import("../src/app/lib/own-name-gate.ts");
function handler(name) {
  const sent = [];
  const doors = [];
  const scope = {
    selfSide, actorOf, jeZiel, invitationReceiverOf: inv.invitationReceiverOf, deriveRoomId,
    ...gate, // 3005e: my name gated per recipient (a profile's nickname passes)
    // 4115s: the outbox asks first whether an own answer is silenced (a viewer's
    // task) — the real rule; the made-up task here is no viewer's, so it goes.
    ownAnswerSilenced: taskInv.ownAnswerSilenced,
    buildCalendarInviteMessage: (ev, to, name, from) => ({ _t: "calendar_invite", eventId: ev.id, organizerDeviceId: ev.organizerDeviceId ?? from, organizerName: name, to }),
    deliver: async (kind, req, how) => {
      doors.push({ kind, req });
      for (const deviceId of req.anchors) { const room = deriveRoomId(req.fromDeviceId, deviceId); await how.send({ deviceId, room, roomId: room }, null); }
      return { delivered: true };
    },
    manager: new Proxy({}, { get: (_t, k) => (k === "connect" || String(k).startsWith("peerSupports") ? () => true : async (room, msg) => { sent.push({ fn: String(k), room, msg }); return true; }) }),
    addCalendarPending: () => {}, removeCalendarPending: () => {}, addTaskPending: () => {}, removeTaskPending: () => {},
    recordContactSend: () => {}, markPacketSent: () => {}, packetKey: () => "k", makeAckId: () => "ack",
    wartetAufQuittung: () => true, sendDeliveryWake: () => {},
    sendFirst: (_kind, _room, _ack, send) => send(), // 4023 (3642au item 2): the first send, noted at the door
    console: { log() {}, warn() {}, error() {} },
  };
  return { fn: drive(cut(HOOK, byName(name)).text, scope).value, sent, doors };
}
const ev = (detail) => ({ detail });
const i1 = handler("onSendInvite");
await i1.fn(ev({ event: { id: "ev-p", title: "Turnier", organizerDeviceId: P.deviceId }, inviteeDeviceIds: [X.deviceId] }));
ok(i1.doors[0]?.req.fromDeviceId === P.deviceId && i1.sent[0]?.room === deriveRoomId(P.deviceId, X.deviceId)
  && i1.sent[0]?.msg.organizerName === "Pia", "3: an invitation to the profile's appointment leaves as the profile, with its name");
const i2 = handler("onSendInvite");
await i2.fn(ev({ event: { id: "ev-k", title: "Zahnarzt", organizerDeviceId: K.deviceId }, inviteeDeviceIds: [X.deviceId] }));
ok(i2.doors[0]?.req.fromDeviceId === K.deviceId && i2.sent[0]?.msg.organizerName === "Anna", "3: the page's appointment as the page");
inv.addInvitation({ eventId: "ev-x", title: "Xavers Fest", date: "2026-10-20", startTime: "18:00", duration: "1h", organizerDeviceId: X.deviceId, organizerName: "Xaver", toDeviceId: P.deviceId });
const r1 = handler("onSendRsvp");
await r1.fn(ev({ eventId: "ev-x", organizerDeviceId: X.deviceId, status: "accepted" }));
ok(r1.sent[0]?.room === deriveRoomId(P.deviceId, X.deviceId) && r1.sent[0]?.msg.responderDeviceId === P.deviceId && r1.sent[0]?.msg.responderName === "Pia",
  "3: the answer to an invitation that came to the profile goes back as the profile");
const t1 = handler("onSendTaskStatusUpdate");
await t1.fn(ev({ msg: { _t: "task_status_update", taskId: "t-p", deviceId: P.deviceId, name: "Pia", status: "done", updatedAt: "2026-10-15T00:00:00Z" }, recipientDeviceIds: [X.deviceId] }));
ok(t1.sent.length > 0 && t1.sent.every((x) => x.room === deriveRoomId(P.deviceId, X.deviceId)), "3: the profile's task status goes over the profile's room");
const t2 = handler("onSendTaskStatusUpdate");
await t2.fn(ev({ msg: { _t: "task_status_update", taskId: "t-q", deviceId: Q, name: "Quinn", status: "done", updatedAt: "2026-10-15T00:00:00Z" }, recipientDeviceIds: [X.deviceId] }));
const i3 = handler("onSendInvite");
await i3.fn(ev({ event: { id: "ev-q", title: "Q", organizerDeviceId: Q }, inviteeDeviceIds: [X.deviceId] }));
ok(t2.sent.length === 0 && i3.doors.length === 0, "3: nothing for a profile whose keys are not here");
ok(!JSON.stringify([i1, r1, t1].map((h) => [h.sent, h.doors])).includes(K.deviceId), "3: nothing of the page in the profile's packets");

// ── 4. ───────────────────────────────────────────────────────────────────────
const DV = "src/app/components/DayView.tsx";
const builder = cut(DV, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent) && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.name.getText() === "dispatchTaskStatusUpdate");
const isMineId = drive(cut(DV, "isMineId").text, {}).value;
const ownEntryOf = drive(cut(DV, "ownEntryOf").text, { ownMemberIndex: tasks.ownMemberIndex }).value;
const dispatchStatus = drive(builder.text, {
  myDeviceId: K.deviceId, myName: "Anna", ownIds: tasks.ownDeviceIds(), isMineId, ownEntryOf,
  itemSpeakerOf: items.itemSpeakerOf, ownShareableNameAs: helpers.ownShareableNameAs,
}).value;
dispatched.length = 0;
dispatchStatus({ id: "t-p", invitedBy: X.deviceId, invitedMembers: [{ deviceId: X.deviceId, name: "Xaver", status: "open", updatedAt: "2026-10-15T00:00:00Z" }, { deviceId: P.deviceId, name: "Pia", status: "open", updatedAt: "2026-10-15T00:00:00Z" }] }, "done");
const sm = dispatched.find((e) => e.type === "aregoland-send-task-status-update")?.detail;
ok(sm?.msg.deviceId === P.deviceId && sm?.msg.name === "Pia" && !sm.recipientDeviceIds.includes(P.deviceId) && sm.recipientDeviceIds.includes(X.deviceId),
  "4: DayView's status update of a profile's task speaks as the profile, to the others only");

// ── 5. ───────────────────────────────────────────────────────────────────────
const ti = readFileSync("src/app/lib/task-invitations.ts", "utf8");
const reb = ti.slice(ti.indexOf("export function registerTaskContactRebuilders"), ti.indexOf("\n}\n", ti.indexOf("export function registerTaskContactRebuilders")));
ok(!reb.includes("loadIdentity()") && (reb.match(/const me = ownIdentityForRoom\(roomId\);/g) ?? []).length === 4, "5: the task rebuilders answer as the room's identity");
const ci = readFileSync("src/app/lib/calendar-invitations.ts", "utf8");
ok(/registerContactRebuilder\("calendar_invite"[\s\S]{0,200}const me = ownIdentityForRoom\(roomId\);/.test(ci), "5: so does the invitation rebuilder");
const h = readFileSync("src/app/hooks/use-p2p-handlers.ts", "utf8");
ok((h.match(/payload: \{ msg, peerId, asDeviceId: me\.deviceId \}/g) ?? []).length === 2
  && (h.match(/const me = d\.asDeviceId \? ownIdentityForDevice\(d\.asDeviceId\) : loadIdentity\(\);/g) ?? []).length === 2
  && /toDeviceId: me\.deviceId/.test(h), "5: held invites and received invitations remember the identity they came to");

await settle();
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
