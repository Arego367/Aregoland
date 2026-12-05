// 3301 (H5c4) — a Haus's booking, absence and room tasks go as the identity the
// Haus knows (a gap of H1, found while mapping H5c).
//
//   1. Booking, absence and room-task packets of a PROFILE-bound Haus leave
//      from the profile's device over the profile's room; the page's Haus as
//      the page.
//   2. The receivers answer as the Haus identity (booking, absence, room-task
//      acceptance, attachment storage gate and relay) — never `loadIdentity()`.
//   3. Alltag lists the room tasks assigned to the profile in its Haus.
//
// Runs as:  npx tsx tests/haus-relay-identity.smoke.mjs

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

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const helpers = await import("../src/app/lib/app-helpers.ts");
const { deriveRoomId } = await import("../src/app/auth/share.ts");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const K = await makeKeys(), P = await makeKeys(), X = await makeKeys();
const PAGE = { deviceId: K.deviceId, displayName: "Anna", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, keyType: "jwk", createdAt: "2026-10-15T00:00:00Z" };
ls.set("aregoland_identity", JSON.stringify(PAGE));
keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: "h", profileRoot: P.deviceId, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId], alId: null, nickname: "Pia", avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
registry.bindIdentity("profile-P", "haus", "space-P");

// ── 1. ───────────────────────────────────────────────────────────────────────
const HOOK = "src/app/hooks/use-calendar-sync-outbox.ts";
const byName = (name) => (n) => ts.isArrowFunction(n) && ts.isVariableDeclaration(n.parent) && n.parent.name.getText() === name;
const wakes = [];
const sideOf = drive(cut(HOOK, byName("sideOf")).text, {
  getSigningKey, sendWakeup: (from) => wakes.push(from), identity: PAGE, myName: "Anna", ownShareableNameAs: helpers.ownShareableNameAs,
}).value;
const hausSide = drive(cut(HOOK, byName("hausSide")).text, { sideOf, hausIdentity: haus.hausIdentity }).value;
function handler(name) {
  const sent = [];
  const scope = {
    hausSide, deriveRoomId,
    manager: new Proxy({}, { get: (_t, k) => (k === "connect" || String(k).startsWith("peerSupports") ? () => true : async (room, msg) => { sent.push({ fn: String(k), room, msg }); return true; }) }),
    // 4350a: booking and absence go through the delivery door — its stand-in
    // builds each target's room from the request's sender, as the door does,
    // so the room the send gets names the sending identity.
    deliver: async (_kind, req, wire) => {
      for (const a of req.anchors) {
        const roomId = deriveRoomId(req.fromDeviceId, a);
        const t = { deviceId: a, roomId, room: roomId };
        await wire.park?.(t, null);
        await wire.send(t, null);
      }
      return { delivered: true, parkedDeviceIds: [] };
    },
    sendDeliveryWake: () => {},
    bookingPendingKey: () => "k", absencePendingKey: () => "k",
    addBookingPending: () => true, removeBookingPending: () => {},
    addAbsencePending: () => true, removeAbsencePending: () => {},
    // 4350b: the room tasks go through the door too; the send is the real one's shape.
    addRoomTaskPending: () => true, removeRoomTaskPending: () => {}, roomTaskPendingKey: () => "k",
    sendRoomTaskItem: (mgr, room, item, ob) => (item.kind === "room_task_upsert" ? mgr.sendRoomTaskUpsert(room, item.msg)
      : item.kind === "room_task_remove" ? mgr.sendRoomTaskRemove(room, item.msg) : mgr.sendRoomTaskComment(room, item.msg)),
    handRoomTaskToNodes: async () => {},
    console: { log() {}, warn() {}, error() {} },
  };
  return { fn: drive(cut(HOOK, byName(name)).text, scope).value, sent };
}
const ev = (detail) => ({ detail });
for (const [label, space, me] of [["profile-bound", "space-P", P.deviceId], ["page's", "space-M", K.deviceId]]) {
  const b = handler("onSendBookingRelay");
  await b.fn(ev({ targetUserId: X.deviceId, message: { kind: "request_sync", spaceId: space, requesterId: me } }));
  const a = handler("onSendAbsenceRelay");
  await a.fn(ev({ targetUserId: X.deviceId, message: { kind: "request_sync", spaceId: space, requesterId: me } }));
  const r = handler("onSendRoomTaskUpsert");
  await r.fn(ev({ msg: { _t: "room_task_upsert", spaceId: space, task: { id: "rt-1" } }, recipientDeviceIds: [X.deviceId] }));
  const room = deriveRoomId(me, X.deviceId);
  ok([b, a, r].every((h) => h.sent.length > 0 && h.sent.every((x) => x.room === room)), `1: booking, absence and room task of the ${label} Haus go over its identity's room`);
}

// ── 2. ───────────────────────────────────────────────────────────────────────
const src = (f) => readFileSync(`src/app/lib/${f}`, "utf8");
ok(/handleBookingRelay\(msg: BookingRelayMessage[^)]*\): Promise<ReceiptVerdict> \{\n\s*const identity = hausIdentity\(msg\.spaceId\);/.test(src("booking-sync.ts")), "2: booking answers as the Haus identity");
ok(/handleAbsenceRelay\(msg: AbsenceRelayMessage[^)]*\): Promise<ReceiptVerdict> \{\n\s*const identity = hausIdentity\(msg\.spaceId\);/.test(src("absence-sync.ts")) && !src("absence-sync.ts").includes("loadIdentity()"), "2: absence too, everywhere");
// 3475a: the signed platform route of attachments is gone — nothing in
// room-task-attachments signs any more; attachments go client-direct, where the
// Haus identity is "self" at the storage gate and the relay's own id.
const rc = await import("../src/app/lib/space-room-cloud.ts");
const att = src("room-task-attachments.ts");
// 4013e: the acceptance runs in the core; my device in the house is the web's answer, as the Haus identity.
ok(/hausDevice: \(spaceId: string\) => hausIdentity\(spaceId\)\?\.deviceId/.test(src("room-task-pending.ts"))
  && !/loadIdentity\(|signData\(|getSigningKey\(/.test(att)
  && /function myDeviceId\(spaceId: string\): string \{\n\s*return hausDeviceId\(spaceId\) \?\? '';/.test(src("space-cloud-relay.ts"))
  && rc.evaluateRoomCloudAccess("space-P", null, "upload", P.deviceId).reason === "self"
  && rc.evaluateRoomCloudAccess("space-P", null, "upload", K.deviceId).reason !== "self"
  && rc.evaluateRoomCloudAccess("space-M", null, "upload", K.deviceId).reason === "self",
  "2: room-task acceptance and attachments as the Haus identity");

// ── 3. ───────────────────────────────────────────────────────────────────────
const { SPACES_KEY } = await import("../src/app/lib/spaces-domain.ts");
ls.set("aregoland_spaces", JSON.stringify([{ id: "space-P", name: "Schach", founderId: X.deviceId, members: [{ deviceId: X.deviceId, role: "founder" }, { deviceId: P.deviceId, role: "member" }] }]));
void SPACES_KEY;
ls.set("aregoland_room_tasks_space-P", JSON.stringify([{ id: "rt-p", spaceId: "space-P", title: "Brett holen", status: "open", assignedTo: [P.deviceId], createdBy: X.deviceId, createdAt: "2026-10-15T00:00:00Z", updatedAt: "2026-10-15T00:00:00Z" }]));
const { loadMyAssignedRoomTasks } = await import("../src/app/lib/room-tasks-aggregator.ts");
ok(loadMyAssignedRoomTasks(K.deviceId).some((x) => x.task.id === "rt-p"), "3: Alltag lists the task assigned to the profile in its Haus");

await settle();
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
