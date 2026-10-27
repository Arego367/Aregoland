// 3005x — the device answers only as the identity a thing came to (cover 3301:
// a profile stays unlinkable to the main account).
//
//   1. Tasks and lists: the own identity that speaks for a shared item is the
//      one it ARRIVED under (recorded on first receipt, never from the wire) —
//      not a profile the sender listed. Before 3005x a contact of the main
//      account sent a task naming the main account and a profile, and the
//      first tick went out as the profile. Without a record the page wins
//      whenever it is named; several profiles named → nobody.
//   2. Booking and absence relays answer only when the line they came in on
//      is the Haus identity's; a booking `request_sync` only to a member.
//
// Runs as:  npx tsx tests/item-speaker-arrival.smoke.mjs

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
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

// 3897b: card 5's task store runs in the core's cards module.
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const items = await import("../src/app/lib/identities/item-identity.ts");
const helpers = await import("../src/app/lib/app-helpers.ts");
const tasks = await import("../src/app/lib/tasks.ts");
const booking = await import("../src/app/lib/booking-sync.ts");
const absence = await import("../src/app/lib/absence-sync.ts");

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
// K = the main account (the page), P/R = its profiles, M = Mallory (a contact of K), X = a Haus member.
const K = await makeKeys(), P = await makeKeys(), R = await makeKeys(), M = await makeKeys(), X = await makeKeys();
const PAGE = { deviceId: K.deviceId, displayName: "Anna", publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, keyType: "jwk", createdAt: "2026-10-15T00:00:00Z" };
ls.set("aregoland_identity", JSON.stringify(PAGE));
for (const [id, k, nick] of [["profile-P", P, "Pia"], ["profile-R", R, "Rea"]]) {
  keysStore.writeIdentityKeys({ identityId: id, deviceId: k.deviceId, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, eudiHash: "h", profileRoot: k.deviceId, accountSecret: null });
  registry.putIdentity({ id, deviceIds: [k.deviceId], alId: null, nickname: nick, avatar: null, createdAt: "2026-10-15T00:00:00Z", hidden: false });
}
registry.bindIdentity("profile-P", "haus", "space-P");

const T0 = "2026-10-16T10:00:00.000Z";
const member = (d, name) => ({ deviceId: d, name, status: "open", updatedAt: T0 });
const task = (id, members, extra = {}) => ({ id, title: id, status: "open", createdAt: T0, updatedAt: T0, invitedBy: M.deviceId, invitedMembers: members, ...extra });
const stored = (id) => tasks.loadTasks().find((t) => t.id === id);

// ── 1. ───────────────────────────────────────────────────────────────────────
// Mallory → my main account: a task naming me AND my profile.
tasks.applyReceivedInvite(task("t-trap", [member(M.deviceId, "Mal"), member(K.deviceId, "Anna"), member(P.deviceId, "Pia")]), K.deviceId, "Anna", M.deviceId, true);
ok(stored("t-trap")?.arrivedAs === K.deviceId, "1: the receipt records the identity it came to");
ok(items.itemSpeakerOf(stored("t-trap"), K.deviceId) === K.deviceId, "1: a task to the main account naming a profile speaks as the main account [core]");
// …or naming only my profile, not me.
tasks.applyReceivedInvite(task("t-trap2", [member(M.deviceId, "Mal"), member(P.deviceId, "Pia")]), K.deviceId, "Anna", M.deviceId, true);
ok(items.itemSpeakerOf(stored("t-trap2"), K.deviceId) === K.deviceId, "1: a task to the main account naming only the profile speaks as the main account [core]");
// The wire cannot set the record.
tasks.applyReceivedInvite(task("t-wire", [member(M.deviceId, "Mal"), member(P.deviceId, "Pia")], { arrivedAs: P.deviceId }), K.deviceId, "Anna", M.deviceId, true);
ok(stored("t-wire")?.arrivedAs === K.deviceId, "1: an `arrivedAs` in the packet is not taken [core]");
// The real profile task: it came to P, and stays P's when a line of K re-sends it.
tasks.applyReceivedInvite(task("t-p", [member(M.deviceId, "Mal"), member(P.deviceId, "Pia")]), P.deviceId, "Pia", M.deviceId, true);
tasks.applyReceivedInvite(task("t-p", [member(M.deviceId, "Mal"), member(K.deviceId, "Anna"), member(P.deviceId, "Pia")], { updatedAt: "2026-10-16T11:00:00.000Z" }), K.deviceId, "Anna", M.deviceId, true);
ok(items.itemSpeakerOf(stored("t-p"), K.deviceId) === P.deviceId, "1: a task that came to the profile speaks as the profile, also after a later receipt on another line");
// Lists the same way.
tasks.applyReceivedListInvite({ id: "l-trap", title: "L", createdAt: T0, updatedAt: T0, items: [], invitedBy: M.deviceId,
  invitedMembers: [{ deviceId: M.deviceId, name: "Mal", role: "editor" }, { deviceId: P.deviceId, name: "Pia", role: "editor" }] }, K.deviceId, "Anna", M.deviceId);
ok(items.itemSpeakerOf(tasks.loadTaskLists().find((l) => l.id === "l-trap"), K.deviceId) === K.deviceId, "1: a list to the main account naming the profile speaks as the main account [core]");
// No record (made here / stored before 3005x): never a profile against the page.
ok(items.itemSpeaker([M.deviceId, K.deviceId, P.deviceId], K.deviceId) === K.deviceId, "1: no record, page and profile named → the page [core]");
ok(items.itemSpeaker([M.deviceId, P.deviceId], K.deviceId) === P.deviceId, "1: no record, only the profile named → the profile");
ok(items.itemSpeaker([M.deviceId, P.deviceId, R.deviceId], K.deviceId) === "", "1: no record, two profiles named → nobody [core]");
// The real DayView builder sends the tick as the main account.
const DV = "src/app/components/DayView.tsx";
const builder = cut(DV, (n) => ts.isArrowFunction(n) && ts.isCallExpression(n.parent) && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.name.getText() === "dispatchTaskStatusUpdate");
const isMineId = drive(cut(DV, "isMineId").text, {}).value;
const ownEntryOf = drive(cut(DV, "ownEntryOf").text, { ownMemberIndex: tasks.ownMemberIndex }).value;
const dispatchStatus = drive(builder.text, {
  myDeviceId: K.deviceId, myName: "Anna", ownIds: tasks.ownDeviceIds(), isMineId, ownEntryOf,
  itemSpeakerOf: items.itemSpeakerOf, itemSpeaker: items.itemSpeaker, idsOfItem: items.idsOfItem, ownShareableNameAs: helpers.ownShareableNameAs,
}).value;
dispatched.length = 0;
dispatchStatus(stored("t-trap"), "done");
const sm = dispatched.find((e) => e.type === "aregoland-send-task-status-update")?.detail;
ok(sm?.msg.deviceId === K.deviceId && !JSON.stringify(sm).includes("Pia"), "1: DayView ticks Mallory's task as the main account, nothing of the profile [core]");

// ── 2. ───────────────────────────────────────────────────────────────────────
ls.set("aregoland_spaces", JSON.stringify([{ id: "space-P", name: "Schach", founderId: P.deviceId,
  members: [{ deviceId: P.deviceId, role: "founder" }, { deviceId: X.deviceId, role: "member" }] }]));
ls.set("aregoland_booking_templates", JSON.stringify([{ id: "tp-1", spaceId: "space-P", createdBy: P.deviceId, title: "Sprechstunde", slots: [] }]));
const relays = (type) => dispatched.filter((e) => e.type === type);
const ask = async (fn, type, msg, line) => { dispatched.length = 0; await fn(msg, line); return relays(type); };
const B = "aregoland-send-booking-relay", A = "aregoland-send-absence-relay";
const bReq = (who) => ({ kind: "request_sync", spaceId: "space-P", requesterId: who });
ok((await ask(booking.handleBookingRelay, B, bReq(M.deviceId), K.deviceId)).length === 0, "2: booking request_sync on the main account's line for the profile's Haus: no answer [core]");
ok((await ask(booking.handleBookingRelay, B, bReq(X.deviceId), K.deviceId)).length === 0, "2: …not even for a member's id on the wrong line [core]");
ok((await ask(booking.handleBookingRelay, B, bReq(X.deviceId), null)).length === 0, "2: a line nobody of mine is on: no answer");
const okB = await ask(booking.handleBookingRelay, B, bReq(X.deviceId), P.deviceId);
ok(okB.length === 1 && okB[0].detail.message.senderId === P.deviceId && okB[0].detail.targetUserId === X.deviceId, "2: on the profile's line to a member: answered as the profile");
ok((await ask(booking.handleBookingRelay, B, bReq(M.deviceId), P.deviceId)).length === 0, "2: booking request_sync from a non-member: no templates [core]");
const aReq = (who) => ({ kind: "request_sync", spaceId: "space-P", requesterId: who });
ok((await ask(absence.handleAbsenceRelay, A, aReq(X.deviceId), K.deviceId)).length === 0, "2: absence request_sync on the main account's line for the profile's Haus: no answer [core]");
const okA = await ask(absence.handleAbsenceRelay, A, aReq(X.deviceId), P.deviceId);
ok(okA.length === 1 && okA[0].detail.message.senderId === P.deviceId, "2: on the profile's line: answered as the profile");

await settle();
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
