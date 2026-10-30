// 3386 (step a) — a member leaves a Haus: the signed leave request.
//
//   1. The member: the request is signed as its identity in that Haus and
//      parked for the founder and the admins of its own roster (not for a
//      plain member, not for itself). The founder gets no request („founder").
//   2. Sending: every parked request goes to its targets as the device that
//      signed it — also after the house is cleared here (binding gone). The
//      day counts as a run. After the delivery row's seven days it is dropped.
//   3. The founder's device ignores: a sender that is not the signing device,
//      a request a co-member signed for someone else (the sender must be a
//      device of the leaving row), a changed date, a request for the founder.
//      A device without the right to remove members ignores a genuine one.
//   4. Applied on the founder's device: the member is gone, tombstoned, the
//      version bumped, a signed removal notice in the book (the member's
//      other devices clear the house), and the member is answered.
//      A repeat is only answered (throttled); another Haus is untouched.
//   5. A request signed before the membership began (invited again since) is
//      answered and changes nothing.
//   6. An admin's device applies it the same way.
//   7. The member: the answer counts only from a target, only for the parked
//      request; then the request is gone.
//
// Runs as:  npx tsx tests/space-leave.smoke.mjs

const ls = new Map();
const writes = [];
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { writes.push(k); ls.set(k, String(v)); },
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
globalThis.indexedDB = undefined;
globalThis.fetch = async () => ({ ok: true, status: 200, json: async () => ({}) });

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const cert = await import("../src/app/lib/account-key-cert.ts");
const { SpaceVersionStore } = await import("../src/app/lib/gossip.ts");
const { getSpaceRemoval } = await import("../src/app/lib/space-removal-sync.ts");
const { purgeSpaceData } = await import("../src/app/lib/space-purge.ts");
const { spaceLeaveCanonical, createSpaceLeave } = await import("../src/app/lib/space-leave.ts");
const sync = await import("../src/app/lib/space-leave-sync.ts");
const { DELIVERY_RULES } = await import("../src/app/lib/delivery-pipeline.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const T0 = "2026-01-01T00:00:00.000Z";
const NOW = Date.parse("2026-10-18T10:00:00.000Z");
const DAY = 24 * 60 * 60 * 1000;

// The wire: posts and answers are recorded instead of sealed with libsignal.
const posts = [];
const answers = [];
sync.leaveTransport.post = async (from, target, payload) => { posts.push({ from, target, payload }); return true; };
sync.leaveTransport.answer = async (to, done) => { answers.push({ to, done }); };

async function makeKeys() {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const asPage = (k, name) => JSON.stringify({ deviceId: k.deviceId, displayName: name, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: T0, keyType: "jwk", isMainDevice: true });
const snapshot = () => new Map(ls);
const restore = (m) => { ls.clear(); for (const [k, v] of m) ls.set(k, v); };
const spacesNow = () => JSON.parse(ls.get("aregoland_spaces") ?? "[]");
const spaceNow = (id) => spacesNow().find((s) => s.id === id);

const F = await makeKeys(); // founder
const A = await makeKeys(); // admin
const G = await makeKeys(); // the guest who leaves
const O = await makeKeys(); // a plain member

function houses(opts = {}) {
  const row = (k, name, role) => ({ deviceId: k.deviceId, displayName: name, role, roles: [role], joinedAt: T0, updatedAt: T0 });
  const members = [
    row(F, "Fritz", "founder"),
    { ...row(A, "Anna", "admin"), roleGrant: { fake: true } },
    { ...row(G, "Gerd", "guest"), ...(opts.gJoinedAt ? { joinedAt: opts.gJoinedAt } : {}) },
    row(O, "Olga", "member"),
  ];
  return [
    { id: "space-S", name: "Sonnenweg", founderId: F.deviceId, members, removedMembers: [], channels: [{ id: "ch-1", name: "Allgemein", isGlobal: true }], rooms: [], createdAt: T0 },
    { id: "space-O", name: "Lauftreff", founderId: F.deviceId, members, removedMembers: [], channels: [], rooms: [], createdAt: T0 },
  ];
}

async function becomeDevice(k, name) {
  ls.clear();
  ls.set("aregoland_identity", asPage(k, name));
  await accountKey.ensureAccountKey();
  await cert.ensureAccountKeyCert({ allowTouch: true });
}

// ── Member device (G) ───────────────────────────────────────────────────────
await becomeDevice(G, "Gerd");
ls.set("aregoland_spaces", JSON.stringify(houses()));

// 1.
ok(await sync.startSpaceLeave("space-X", { now: NOW }) === "not-member", "1: a Haus this device does not know is no leave");
ok(await sync.startSpaceLeave("space-S", { now: NOW }) === "parked", "1: the leave is signed and parked");
const pend = sync.pendingLeaveOf("space-S");
ok(pend?.leave.member_id === G.deviceId && pend.leave.device_id === G.deviceId && pend.leave.founder_id === F.deviceId && pend.leave.left_at === NOW,
  "1: the request names the member, the signing device, the founder and the time");
ok(spaceLeaveCanonical(pend.leave).startsWith("space-leave|"), "1: own prefix — no other statement of the chain reads as a leave");
ok(pend.targets.includes(F.deviceId) && pend.targets.includes(A.deviceId), "1: it goes to the founder and the admin");
ok(!pend.targets.includes(O.deviceId) && !pend.targets.includes(G.deviceId), "1: not to a plain member, not to itself");
ok(pend.triesUntil === NOW + 7 * DAY && DELIVERY_RULES["space-leave"].durability.parkAt === "before-send",
  "1: it waits the delivery row's seven days (`space-leave`)");
await new Promise((r) => setTimeout(r, 0));
ok(posts.some((p) => p.target === F.deviceId && p.from === G.deviceId && p.payload.kind === "space-leave"), "1: the first send goes out at once, as the member's device");
const leaveMsg = posts.find((p) => p.target === F.deviceId).payload;

// 2.
posts.length = 0;
await purgeSpaceData("space-S");
ok(!spaceNow("space-S"), "2: the house is cleared on this device");
ok(await sync.sendPendingLeaves(NOW + 60_000) === 1 && posts.length === pend.targets.length && posts.every((p) => p.from === G.deviceId),
  "2: the parked request still goes to every target as the device that signed it");
ok(JSON.stringify(sync.pendingLeaveOf("space-S").runDays) === JSON.stringify(["2026-10-18"]), "2: the day counts as one run (not each post)");
// 4086: a second send the same day changes nothing, so the list is not rewritten.
writes.length = 0;
ok(await sync.sendPendingLeaves(NOW + 120_000) === 1 && !writes.includes("aregoland_space_leave_pending"),
  "2: a send on a day already counted leaves the parked list unwritten");
const memberDevice = snapshot();
posts.length = 0;
ok(await sync.sendPendingLeaves(NOW + 8 * DAY) === 0 && posts.length === 0 && !sync.pendingLeaveOf("space-S"),
  "2: after seven days without an answer the request is dropped");
restore(memberDevice);

// ── Founder device (F) ──────────────────────────────────────────────────────
await becomeDevice(F, "Fritz");
ok(await (async () => { ls.set("aregoland_spaces", JSON.stringify(houses())); return sync.startSpaceLeave("space-S", { now: NOW }); })() === "founder",
  "1: the founder gets no leave request (transfer first)");
const before = JSON.stringify(spacesNow());

// 3.
ok(await sync.applyIncomingSpaceLeave(leaveMsg, "space-S", O.deviceId, NOW + 1000) === "ignored" && JSON.stringify(spacesNow()) === before,
  "3: from anyone but the signing device it is ignored");
ok(await sync.applyIncomingSpaceLeave(leaveMsg, "space-O", G.deviceId, NOW + 1000) === "ignored" && JSON.stringify(spacesNow()) === before,
  "3: in another Haus's envelope it is ignored");
ok(await sync.applyIncomingSpaceLeave({ ...leaveMsg, leave: { ...leaveMsg.leave, left_at: NOW + 1 } }, "space-S", G.deviceId, NOW + 1000) === "ignored" && JSON.stringify(spacesNow()) === before,
  "3: a changed date breaks the signature");
const founderDevice = snapshot();
await becomeDevice(O, "Olga");
ls.set("aregoland_spaces", JSON.stringify(houses()));
const forged = await createSpaceLeave({ spaceId: "space-S", memberId: G.deviceId, founderId: F.deviceId, allowTouch: true, now: NOW });
const forFounder = await createSpaceLeave({ spaceId: "space-S", memberId: F.deviceId, founderId: F.deviceId, allowTouch: true, now: NOW });
ok(!!forged && forFounder === null, "3: (rig) a co-member can sign a leave naming someone else; nobody can sign one for the founder");
ok(await sync.applyIncomingSpaceLeave(leaveMsg, "space-S", G.deviceId, NOW + 1000) === "ignored" && spaceNow("space-S").members.some((m) => m.deviceId === G.deviceId),
  "3: a device without the right to remove members does not apply a genuine leave");
restore(founderDevice);
ok(await sync.applyIncomingSpaceLeave({ kind: "space-leave", space_id: "space-S", leave: forged }, "space-S", O.deviceId, NOW + 1000) === "ignored"
  && spaceNow("space-S").members.some((m) => m.deviceId === G.deviceId),
  "3: a leave a co-member signed for someone else is ignored — the sender must be a device of the leaving row");
ok(answers.length === 0, "3: none of these is answered");

// 4.
const versionBefore = SpaceVersionStore.get("space-S")?.version ?? 0;
ok(await sync.applyIncomingSpaceLeave(leaveMsg, "space-S", G.deviceId, NOW + 2000) === "applied", "4: a genuine leave is applied on the founder's device");
const s = spaceNow("space-S");
ok(!s.members.some((m) => m.deviceId === G.deviceId) && s.members.length === 3, "4: the member is gone from the roster, the others stay");
ok((s.removedMembers ?? []).some((t) => t.deviceId === G.deviceId), "4: a tombstone on the member keeps an old peer state from bringing it back");
ok((SpaceVersionStore.get("space-S")?.version ?? 0) > versionBefore, "4: the Haus version is bumped (a real roster change)");
const removal = getSpaceRemoval("space-S", G.deviceId);
ok(removal?.remover_id === F.deviceId && removal.removed_device_id === G.deviceId, "4: the signed removal notice is in the book (it went to the member's devices)");
ok(answers.length === 1 && answers[0].to === G.deviceId && answers[0].done.kind === "space-leave-done" && answers[0].done.left_at === NOW,
  "4: the member is answered");
ok(spaceNow("space-O").members.some((m) => m.deviceId === G.deviceId), "4: another Haus of the same founder is untouched");
ok(await sync.applyIncomingSpaceLeave(leaveMsg, "space-S", G.deviceId, NOW + 3000) === "confirmed-again" && answers.length === 1,
  "4: a repeat within the minute changes nothing and is not answered twice");
ok(await sync.applyIncomingSpaceLeave(leaveMsg, "space-S", G.deviceId, NOW + 2000 + 61_000) === "confirmed-again" && answers.length === 2,
  "4: a later repeat is answered again (the member stops)");

// 5.
answers.length = 0;
ls.set("aregoland_spaces", JSON.stringify(houses({ gJoinedAt: new Date(NOW + 10 * 60_000).toISOString() })));
ok(await sync.applyIncomingSpaceLeave(leaveMsg, "space-S", G.deviceId, NOW + 11 * 60_000) === "confirmed-again"
  && spaceNow("space-S").members.some((m) => m.deviceId === G.deviceId) && answers.length === 1,
  "5: a leave from before the current membership is answered and changes nothing");
// 3773: the approver's clock ran ahead of the leaver's — the join stamp lies
// seconds after `left_at` though the leave came after the join.
ls.set("aregoland_spaces", JSON.stringify(houses({ gJoinedAt: new Date(NOW + 30_000).toISOString() })));
ok(await sync.applyIncomingSpaceLeave(leaveMsg, "space-S", G.deviceId, NOW + 40_000) === "applied"
  && !spaceNow("space-S").members.some((m) => m.deviceId === G.deviceId),
  "5: a join stamp inside the clock slack after the leave does not make it stale (two devices' clocks)");

// 6.
answers.length = 0;
await becomeDevice(A, "Anna");
ls.set("aregoland_spaces", JSON.stringify(houses()));
// (the answer throttle lives in memory and saw the founder's answers above)
ok(await sync.applyIncomingSpaceLeave(leaveMsg, "space-S", G.deviceId, NOW + 20 * 60_000) === "applied"
  && !spaceNow("space-S").members.some((m) => m.deviceId === G.deviceId) && answers[0]?.to === G.deviceId,
  "6: an admin's device applies it the same way");

// ── Member device again (G): the answer ─────────────────────────────────────
restore(memberDevice);
const done = { kind: "space-leave-done", space_id: "space-S", member_id: G.deviceId, left_at: NOW };
ok(!sync.applyIncomingSpaceLeaveDone(done, "space-S", O.deviceId) && !!sync.pendingLeaveOf("space-S"), "7: an answer from a device the request did not go to does not count");
ok(!sync.applyIncomingSpaceLeaveDone({ ...done, left_at: NOW - 1 }, "space-S", F.deviceId) && !!sync.pendingLeaveOf("space-S"), "7: an answer to another request does not count");
ok(!sync.applyIncomingSpaceLeaveDone(done, "space-O", F.deviceId) && !!sync.pendingLeaveOf("space-S"), "7: an answer in another Haus's envelope does not count");
ok(sync.applyIncomingSpaceLeaveDone(done, "space-S", A.deviceId) && !sync.pendingLeaveOf("space-S"), "7: the admin's answer ends the request");

// 8. (4007u) A post that never settles holds no later run; after a start the
//    request goes again within seconds, not only in five minutes.
sync.stopSpaceLeaveResends();
restore(memberDevice);
const realPost = sync.leaveTransport.post;
sync.leaveTiming.postTimeoutMs = 50;
sync.leaveTransport.post = () => new Promise(() => {});
const hung = await sync.sendPendingLeaves(NOW + 60_000);
ok(hung === 0 && !!sync.pendingLeaveOf("space-S"), "8: a post that never settles counts as not sent, the request stays");
posts.length = 0;
sync.leaveTransport.post = realPost;
ok(await sync.sendPendingLeaves(NOW + 60_000) === 1 && posts.length > 0, "8: the next run is not held by the one that hung");
posts.length = 0;
// The timers run on the real clock: the parked request's seven days count from now.
const parkedKey = "aregoland_space_leave_pending";
ls.set(parkedKey, JSON.stringify(JSON.parse(ls.get(parkedKey)).map((p) => ({ ...p, triesUntil: Date.now() + DAY, runDays: [] }))));
sync.leaveTiming.earlyRetriesMs = [40, 80];
sync.startSpaceLeaveResends();
await new Promise((r) => setTimeout(r, 200));
const runs = posts.filter((p) => p.target === F.deviceId).length;
ok(runs >= 3, `8: after a start it goes at once and again shortly after (${runs} sends to the founder in 0.2 s)`);
sync.stopSpaceLeaveResends();
posts.length = 0;
await new Promise((r) => setTimeout(r, 150));
ok(posts.length === 0, "8: stopped, no early try is left behind");

sync.stopSpaceLeaveResends();
if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\nall green");
