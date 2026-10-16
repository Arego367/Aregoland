// 3301 (U1b part a, rule A — CEO 3301cl) — a Haus member continues under
// another of its own identities.
//
//   1. The statement is signed by BOTH identities' account keys and verifies;
//      a changed date or a foreign key in either half does not.
//   2. The member: a soft block of its own in this Haus stops it before
//      anything is signed; otherwise the statement is kept pending (the
//      founder is not reachable in this rig) and nothing local moves yet.
//   3. The founder: refuses a sender that is not the old id, a statement with
//      a broken signature, a new id that was removed there, an old id under
//      an active soft block — and answers nothing while it cannot ask about
//      blocks. Otherwise it applies: the entry keeps role, roles, points,
//      joinedAt and rewards under the new id with its name and AL-ID; the
//      old id is gone from the roster and tombstoned; rooms and channels name
//      the new id; a role grant for the new id; the reader list published
//      with the new id and without the old. A repeat is only confirmed.
//      Another Haus of the same founder with the same member is untouched.
//   3b. 3005x: the founder applies nothing the server does not confirm as
//      one person (and past the house's age door): a server no is refused,
//      no answer is retry-later; the moved entry does not carry the old id's
//      `is_child` (the founder asks for the new id anew). [core]
//   3c. (3347n) While the founder applies it, the Haus changes (a sync, a
//      post) and a second copy of the statement arrives: the change stays
//      (the Haus is not written back from the copy read at the start) and
//      the second copy is left to the first (applied once). The member side
//      likewise keeps a change made while it applies the answer.
//   4. The member on the confirmation: the Haus is bound to the new identity,
//      its own copy re-keyed, the pending statement gone — and only from the
//      Haus's founder; another Haus keeps the main profile. A refusal is kept
//      with its reason.
//
// Runs as:  npx tsx tests/space-member-continue.smoke.mjs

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

// The server: soft-block lists and the reader-list publication are recorded.
const calls = [];
let blocksAnswer = { ok: true, blocks: [] };
let verifyAnswer = { status: 200, json: { ok: true } };
/** 3347n: runs once while the server's „one person" check is in flight. */
let duringVerify = null;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  calls.push({ url: u, body: init?.body ? String(init.body) : "" });
  if (u.includes("/soft-blocks")) {
    if (!blocksAnswer.ok) return { ok: false, status: 503, json: async () => ({}) };
    return { ok: true, status: 200, json: async () => ({ blocks: blocksAnswer.blocks, suggestion: {} }) };
  }
  if (u.endsWith("/space-member-continue/verify")) {
    if (!verifyAnswer) throw new Error("offline");
    const a = verifyAnswer;
    if (duringVerify) { const hook = duringVerify; duringVerify = null; await hook(); }
    return { ok: a.status === 200, status: a.status, json: async () => a.json };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const cert = await import("../src/app/lib/account-key-cert.ts");
const { loadIdentity } = await import("../src/app/auth/identity.ts");
const cont = await import("../src/app/lib/space-member-continue.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const T0 = "2026-01-01T00:00:00.000Z";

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

const M = await makeKeys(); // the member's main profile
const P = await makeKeys(); // the member's profile
const F = await makeKeys(); // the founder
const X = await makeKeys(); // a stranger

function houses(memberId) {
  const founderRow = { deviceId: F.deviceId, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: T0, updatedAt: T0 };
  const memberRow = {
    deviceId: memberId, displayName: "Anna Muster", role: "admin", roles: ["admin", "Kassenwart"], joinedAt: T0, updatedAt: T0,
    points: 42, rewardAwards: [{ id: "aw-1", points: 42, at: T0 }], alId: "AL-ANNA-0001", alIdAt: T0, roleGrant: { fake: true }, is_child: false,
  };
  const room = { id: "room-1", spaceId: "space-S", name: "Garten", creatorId: memberId, moderatorId: memberId, memberIds: [F.deviceId, memberId], channels: [{ id: "rc-1", name: "x", excludedMemberIds: [memberId] }], createdAt: T0 };
  return [
    { id: "space-S", name: "Sonnenweg", founderId: F.deviceId, members: [founderRow, memberRow], removedMembers: [], channels: [{ id: "ch-1", name: "Allgemein", isGlobal: true, excludedMemberIds: [memberId] }], rooms: [room], createdAt: T0 },
    { id: "space-O", name: "Lauftreff", founderId: F.deviceId, members: [founderRow, { ...memberRow, rewardAwards: [] }], removedMembers: [], channels: [], rooms: [], createdAt: T0 },
  ];
}

// ── Member device ───────────────────────────────────────────────────────────
ls.set("aregoland_identity", asPage(M, "Anna Muster"));
ls.set("aregoland_eudi_hash", "hash-anna");
ls.set("aregoland_al_id", "AL-ANNA-0001");
await accountKey.ensureAccountKey();
await cert.ensureAccountKeyCert({ allowTouch: true });
keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: "hash-anna", profileRoot: P.deviceId, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId], alId: "AL-PIA-0007", nickname: "Pia", avatar: null, createdAt: T0, hidden: false });
ls.set("aregoland_spaces", JSON.stringify(houses(M.deviceId)));

// 1.
const toP = haus.ownIdentityForDevice(P.deviceId);
const stmt = await cont.buildContinueStatement({ spaceId: "space-S", from: loadIdentity(), to: toP });
ok(!!stmt && stmt.old.device_id === M.deviceId && stmt.next.device_id === P.deviceId, "1: the statement names the old and the new id");
ok(stmt.next_name === "Pia" && stmt.next_al_id === "AL-PIA-0007", "1: it carries the new identity's name and AL-ID");
ok(JSON.stringify(stmt.old.account_key_jwk) !== JSON.stringify(stmt.next.account_key_jwk), "1: each half carries its own account key");
ok(await cont.verifyContinueStatement(stmt), "1: both halves verify");
ok(!(await cont.verifyContinueStatement({ ...stmt, at: stmt.at + 1 })), "1: a changed date does not");
ok(!(await cont.verifyContinueStatement({ ...stmt, next: { ...stmt.next, account_signature: stmt.old.account_signature } })), "1: the old half's signature in the new half does not");
const otherStmt = await cont.buildContinueStatement({ spaceId: "space-O", from: loadIdentity(), to: toP });
ok(!(await cont.verifyContinueStatement({ ...stmt, next: otherStmt.next })), "1: a half from another Haus's statement does not");

// 2.
blocksAnswer = { ok: true, blocks: [{ scope: "space-post", scope_target: "space-S", status: "active", expires_at: "2099-01-01T00:00:00Z" }] };
ok(await cont.startSpaceContinuation("space-S", "profile-P") === "blocked" && !cont.pendingContinuationOf("space-S"), "2: an own soft block in this Haus stops it before anything is kept");
blocksAnswer = { ok: true, blocks: [] };
const started = await cont.startSpaceContinuation("space-S", "profile-P");
const pend = cont.pendingContinuationOf("space-S");
ok(started === "waiting" && pend?.message.next.device_id === P.deviceId && pend.toIdentityId === "profile-P", "2: signed and kept pending while the founder is not reachable");
ok(!registry.bindingFor("haus", "space-S") && spaceNow("space-S").members.some((m) => m.deviceId === M.deviceId), "2: nothing local moves before the founder confirms");
ok(await cont.startSpaceContinuation("space-S", "profile-P") === "waiting" && cont.pendingContinuationOf("space-S").message.at === pend.message.at, "2: asked again, the same statement stays (no second one)");
const memberDevice = snapshot();
const message = pend.message;

// ── Founder device ──────────────────────────────────────────────────────────
ls.clear();
ls.set("aregoland_identity", asPage(F, "Fritz"));
ls.set("aregoland_eudi_hash", "hash-fritz");
await accountKey.ensureAccountKey();
await cert.ensureAccountKeyCert({ allowTouch: true });
ls.set("aregoland_spaces", JSON.stringify(houses(M.deviceId)));
const before = JSON.stringify(spacesNow());

// 3. refusals
ok(await cont.applyIncomingSpaceContinuation(message, X.deviceId) === "ignored" && JSON.stringify(spacesNow()) === before, "3: from anyone but the old id it is ignored");
ok(await cont.applyIncomingSpaceContinuation({ ...message, at: message.at + 1 }, M.deviceId) === "refused" && JSON.stringify(spacesNow()) === before, "3: a broken signature is refused");
blocksAnswer = { ok: false };
ok(await cont.applyIncomingSpaceContinuation(message, M.deviceId) === "retry-later" && JSON.stringify(spacesNow()) === before, "3: without an answer about blocks nothing happens (the member sends again)");
const blockAsk = calls.filter((c) => c.url.includes("/soft-blocks")).at(-1)?.url ?? "";
ok(blockAsk.includes(`device_id=${M.deviceId}`) && blockAsk.includes("space_id=space-S"), "3: the founder asks for the old id's blocks in THIS Haus");
blocksAnswer = { ok: true, blocks: [{ id: "b1", scope: "space-post", scope_target: "space-S", status: "active", expires_at: "2099-01-01T00:00:00Z" }] };
ok(await cont.applyIncomingSpaceContinuation(message, M.deviceId) === "refused" && JSON.stringify(spacesNow()) === before, "3: an active soft block refuses it — the block is not left behind");
blocksAnswer = { ok: true, blocks: [] };
const removedBefore = houses(M.deviceId).map((s) => (s.id === "space-S" ? { ...s, removedMembers: [{ deviceId: P.deviceId, removedAt: T0 }] } : s));
ls.set("aregoland_spaces", JSON.stringify(removedBefore));
ok(await cont.applyIncomingSpaceContinuation(message, M.deviceId) === "refused" && spaceNow("space-S").members.some((m) => m.deviceId === M.deviceId), "3: an id removed from the Haus does not come back through a swap");
ls.set("aregoland_spaces", before);

// 3b. [core] the server's word on "one person"
const verifyCalls = () => calls.filter((c) => c.url.endsWith("/space-member-continue/verify"));
for (const [label, ans] of [["not_same_person", { status: 403, json: { error: "not_same_person" } }], ["not_allowed", { status: 403, json: { error: "not_allowed" } }]]) {
  verifyAnswer = ans;
  ok(await cont.applyIncomingSpaceContinuation(message, M.deviceId) === "refused" && JSON.stringify(spacesNow()) === before, `3b: the server says ${label} — refused, nothing moves [core]`);
}
const lastReq = JSON.parse(verifyCalls().at(-1)?.body ?? "{}");
ok(lastReq.caller_id === F.deviceId && lastReq.statement?.old?.device_id === M.deviceId && lastReq.statement?.next?.device_id === P.deviceId && typeof lastReq.signature === "string" && !lastReq.statement.next_bundle,
  "3b: the founder asks with the statement (without the bundle), signed as himself");
verifyAnswer = null;
ok(await cont.applyIncomingSpaceContinuation(message, M.deviceId) === "retry-later" && JSON.stringify(spacesNow()) === before, "3b: the server unreachable — nothing happens (the member sends again) [core]");
verifyAnswer = { status: 503, json: {} };
ok(await cont.applyIncomingSpaceContinuation(message, M.deviceId) === "retry-later" && JSON.stringify(spacesNow()) === before, "3b: a server error is no confirmation [core]");
verifyAnswer = { status: 200, json: { ok: true } };

// 3. applied
const aclCallsBefore = calls.filter((c) => c.url.endsWith("/space-channel-acl")).length;
let secondCopy = null;
duringVerify = async () => {
  const all = JSON.parse(localStorage.getItem("aregoland_spaces"));
  const i = all.findIndex((x) => x.id === "space-S");
  all[i] = { ...all[i], description: "geändert während des Anwendens" };
  localStorage.setItem("aregoland_spaces", JSON.stringify(all));
  secondCopy = cont.applyIncomingSpaceContinuation(message, M.deviceId);
};
ok(await cont.applyIncomingSpaceContinuation(message, M.deviceId) === "applied", "3: a valid statement is applied without asking");
ok(await secondCopy === "ignored", "3c: a second copy that arrives meanwhile is left to the first (applied once) [3347n]");
ok(spaceNow("space-S").description === "geändert während des Anwendens", "3c: a change made meanwhile stays — the Haus is not written back from the start's copy [3347n]");
const S = spaceNow("space-S");
const row = S.members.find((m) => m.deviceId === P.deviceId);
ok(!!row && row.role === "admin" && JSON.stringify(row.roles) === JSON.stringify(["admin", "Kassenwart"]), "3: the entry keeps its role and roles");
ok(row?.points === 42 && row.joinedAt === T0 && row.rewardAwards?.length === 1, "3: and its points, joinedAt and rewards");
ok(row?.displayName === "Pia" && row.alId === "AL-PIA-0007", "3: under the new identity's name and AL-ID");
ok(row && !("is_child" in row), "3b: the old id's child status is not carried — the new id is asked anew [core]");
ok(row?.roleGrant?.target_device_id === P.deviceId && !row.roleGrant.fake, "3: with a fresh role grant for the new id (the old one is not carried over)");
ok(!S.members.some((m) => m.deviceId === M.deviceId) && S.removedMembers.some((t) => t.deviceId === M.deviceId), "3: the old id is gone from the roster and tombstoned");
const room = S.rooms[0];
ok(room.creatorId === P.deviceId && room.moderatorId === P.deviceId && room.memberIds.includes(P.deviceId) && !room.memberIds.includes(M.deviceId), "3: rooms name the new id");
ok(!S.channels[0].excludedMemberIds.includes(M.deviceId) && S.channels[0].excludedMemberIds.includes(P.deviceId) && room.channels[0].excludedMemberIds.includes(P.deviceId), "3: channel exclusions follow");
const aclCalls = calls.filter((c) => c.url.endsWith("/space-channel-acl"));
const acl = aclCalls.at(-1)?.body ?? "";
ok(aclCalls.length > aclCallsBefore && acl.includes(P.deviceId) && !acl.includes(M.deviceId), "3: the reader list is published with the new id and without the old");
const O = spaceNow("space-O");
ok(O.members.some((m) => m.deviceId === M.deviceId) && !O.members.some((m) => m.deviceId === P.deviceId) && !JSON.stringify(O).includes(P.deviceId), "3: another Haus of the same founder learns nothing");
ok(!calls.some((c) => c.body.includes("space-O") && c.body.includes(P.deviceId)), "3: nothing about the new id goes out for another Haus");
const afterApply = JSON.stringify(spacesNow());
ok(await cont.applyIncomingSpaceContinuation(message, M.deviceId) === "confirmed-again" && JSON.stringify(spacesNow()) === afterApply, "3: sent again, it is only confirmed");

// ── Member device: the founder's answer ─────────────────────────────────────
restore(memberDevice);
const reply = { kind: "space-member-continued", space_id: "space-S", old_id: M.deviceId, new_id: P.deviceId, at: message.at, status: "done" };
ok(!(await cont.applyIncomingSpaceContinued(reply, X.deviceId)) && !registry.bindingFor("haus", "space-S"), "4: an answer not from the founder moves nothing");
ok(!(await cont.applyIncomingSpaceContinued({ ...reply, at: reply.at + 1 }, F.deviceId)), "4: an answer to another statement moves nothing");
const firstAnswer = cont.applyIncomingSpaceContinued(reply, F.deviceId);
const secondAnswer = cont.applyIncomingSpaceContinued(reply, F.deviceId); // a copy in flight at the same time
{
  // Changed while the answer is applied (the function is parked in its first await now).
  const all = JSON.parse(localStorage.getItem("aregoland_spaces"));
  const i = all.findIndex((x) => x.id === "space-S");
  all[i] = { ...all[i], description: "Mitglied: geändert während des Anwendens" };
  localStorage.setItem("aregoland_spaces", JSON.stringify(all));
}
ok(await firstAnswer, "4: the founder's confirmation is taken");
ok(await secondAnswer === false, "3c: a second copy of the answer in flight is not applied again [3347n]");
ok(spaceNow("space-S").description === "Mitglied: geändert während des Anwendens", "3c: the member side keeps a change made meanwhile [3347n]");
ok(registry.bindingFor("haus", "space-S")?.identityId === "profile-P" && haus.hausIdentity("space-S")?.deviceId === P.deviceId, "4: the Haus knows the person as the profile from now on");
const own = spaceNow("space-S");
ok(own.members.some((m) => m.deviceId === P.deviceId && m.role === "admin") && !own.members.some((m) => m.deviceId === M.deviceId), "4: the own copy is re-keyed the same way");
ok(!cont.pendingContinuationOf("space-S"), "4: nothing pending any more");
ok(!registry.bindingFor("haus", "space-O") && haus.hausIdentity("space-O")?.deviceId === M.deviceId, "4: another Haus keeps the main profile");

// The way back: profile → main, refused by the founder.
const back = await cont.startSpaceContinuation("space-S", null);
const backPend = cont.pendingContinuationOf("space-S");
ok(back === "waiting" && backPend?.message.old.device_id === P.deviceId && backPend.message.next.device_id === M.deviceId, "4: the way back is the same statement, from the profile to the main profile");
ok(await cont.applyIncomingSpaceContinued({ kind: "space-member-continued", space_id: "space-S", old_id: P.deviceId, new_id: M.deviceId, at: backPend.message.at, status: "refused", reason: "blocked" }, F.deviceId)
  && cont.pendingContinuationOf("space-S")?.refused === "blocked" && registry.bindingFor("haus", "space-S")?.identityId === "profile-P",
  "4: a refusal is kept with its reason and nothing moves");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
