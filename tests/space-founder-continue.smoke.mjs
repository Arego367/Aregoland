// 3301 (U1b part b, rule A — CEO 3301cl: „founder applies it to himself") —
// a Haus founder continues under another of his own identities.
//
//   1. The founder's device: a server refusal (not the same person) or no
//      network changes nothing. With our approval: the Haus is bound to the new identity,
//      its founder id is the new one, the hand-over carries the approval and
//      sits in the chain, the own entry keeps the founder role and joinedAt
//      under the new id, the old id is tombstoned, the role grants are signed
//      anew by the new founder, the reader lists go out as the new founder.
//      Both identities signed the server request. Another Haus is untouched.
//      An MLS Haus moves its group first; when it cannot be reached nothing
//      changes (the group hand-over itself: mls-founder-handover.smoke.mjs).
//      After the server said yes (3347e): an approval that does not verify,
//      or a Haus that cannot be written, swings the anchor BACK (the same
//      continuation reversed) and leaves the device as it was.
//   2. A member's device: a sync from the new id is admitted only by a
//      hand-over from ITS founder with our approval (not without one, not
//      from another founder, not without the approval); then the founder
//      change is taken and the old id leaves the roster.
//
// Runs as:  npx tsx tests/space-founder-continue.smoke.mjs

const ls = new Map();
let failWrite = null;
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => { if (k === failWrite) throw new Error("QuotaExceededError"); ls.set(k, String(v)); },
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

const { FOUNDER_TRANSFER_APPROVAL_KEYS, approvalCanonical } = await import("../src/app/lib/founder-transfer-approval.ts");
// Our test pair stands in for the server's key (the real private one is not here).
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const pub = await crypto.subtle.exportKey("jwk", pair.publicKey);
FOUNDER_TRANSFER_APPROVAL_KEYS.push({ kty: "EC", crv: "P-256", x: pub.x, y: pub.y });
async function approve(a) {
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, new TextEncoder().encode(approvalCanonical(a)));
  return { ...a, signature: Buffer.from(sig).toString("base64") };
}

// The server: the continuation answer is set per case; ACL and the rest say ok.
const calls = [];
let continueAnswer = "approve";
globalThis.fetch = async (url, init) => {
  const u = String(url);
  const body = init?.body ? String(init.body) : "";
  calls.push({ url: u, body });
  if (u.endsWith("/space-founder-continue")) {
    if (continueAnswer === "network") throw new Error("offline");
    const b = JSON.parse(body);
    if (continueAnswer === "refuse") return { ok: false, status: 403, json: async () => ({ error: "not_same_person" }) };
    if (continueAnswer === "badapproval") {
      continueAnswer = "approve"; // the way back gets a good one
      return { ok: true, status: 200, json: async () => ({ ok: true, anchor: b.new_id, approval: { v: 1, request_id: "x", space_id: b.space_id, old_founder_id: b.old_id, new_founder_id: b.new_id, approved_at: new Date().toISOString(), signature: "AAAA" } }) };
    }
    const approval = await approve({ v: 1, request_id: `continue-${b.timestamp}`, space_id: b.space_id, old_founder_id: b.old_id, new_founder_id: b.new_id, approved_at: new Date().toISOString() });
    return { ok: true, status: 200, json: async () => ({ ok: true, anchor: b.new_id, approval }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};

const { deriveDeviceIdFromJwk, exportKeyPairAsJWK } = await import("../src/app/auth/crypto.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const haus = await import("../src/app/lib/identities/haus-identity.ts");
const accountKey = await import("../src/app/lib/account-key.ts");
const cert = await import("../src/app/lib/account-key-cert.ts");
const cont = await import("../src/app/lib/space-member-continue.ts");
const { verifyFounderTransfer, createRoleGrant, resolveIncomingFounderId } = await import("../src/app/lib/space-role-signature.ts");
const { admitSpaceSync } = await import("../src/app/lib/space-sync-admission.ts");
const { readLocal, LOCAL_SHELF_MAX_CHARS } = await import("../src/app/lib/local-store.ts");
const { mergeSpaceRoster } = await import("../src/app/lib/spaces-domain.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const T0 = "2026-01-01T00:00:00.000Z";
async function makeKeys() {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(kp);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk };
}
const asPage = (k, name) => JSON.stringify({ deviceId: k.deviceId, displayName: name, publicKeyJwk: k.publicKeyJwk, privateKeyJwk: k.privateKeyJwk, createdAt: T0, keyType: "jwk", isMainDevice: true });
const spaceNow = (id) => JSON.parse(ls.get("aregoland_spaces") ?? "[]").find((s) => s.id === id);

const F = await makeKeys(); // the founder's main profile
const P = await makeKeys(); // the founder's profile
const A = await makeKeys(); // an admin
const B = await makeKeys(); // a guest

// ── Founder device ──────────────────────────────────────────────────────────
ls.set("aregoland_identity", asPage(F, "Fritz Gründer"));
ls.set("aregoland_eudi_hash", "hash-fritz");
await accountKey.ensureAccountKey();
await cert.ensureAccountKeyCert({ allowTouch: true });
keysStore.writeIdentityKeys({ identityId: "profile-P", deviceId: P.deviceId, publicKeyJwk: P.publicKeyJwk, privateKeyJwk: P.privateKeyJwk, eudiHash: "hash-fritz", profileRoot: P.deviceId, accountSecret: null });
registry.putIdentity({ id: "profile-P", deviceIds: [P.deviceId], alId: "AL-FRIEDA-0003", nickname: "Frieda", avatar: null, createdAt: T0, hidden: false });
const oldGrantA = await createRoleGrant({ spaceId: "space-S", targetDeviceId: A.deviceId, roles: ["admin"], allowTouch: true });
const houses = (extra = {}) => [
  { id: "space-S", name: "Sonnenweg", founderId: F.deviceId, createdAt: T0, channels: [], rooms: [], removedMembers: [],
    members: [
      { deviceId: F.deviceId, displayName: "Fritz Gründer", role: "founder", roles: ["founder"], joinedAt: T0, updatedAt: T0, points: 7 },
      { deviceId: A.deviceId, displayName: "Anna", role: "admin", roles: ["admin"], joinedAt: T0, updatedAt: T0, roleGrant: oldGrantA },
      { deviceId: B.deviceId, displayName: "Ben", role: "guest", roles: ["guest"], joinedAt: T0, updatedAt: T0 },
    ], ...extra },
  { id: "space-O", name: "Lauftreff", founderId: F.deviceId, createdAt: T0, channels: [], rooms: [], removedMembers: [],
    members: [{ deviceId: F.deviceId, displayName: "Fritz Gründer", role: "founder", roles: ["founder"], joinedAt: T0, updatedAt: T0 }] },
];
ls.set("aregoland_spaces", JSON.stringify(houses()));
const untouched = ls.get("aregoland_spaces");

// 1. refusals
continueAnswer = "refuse";
ok(await cont.startFounderContinuation("space-S", "profile-P") === "refused" && ls.get("aregoland_spaces") === untouched && !registry.bindingFor("haus", "space-S"),
  "1: a server refusal (not the same person) changes nothing");
continueAnswer = "network";
ok(await cont.startFounderContinuation("space-S", "profile-P") === "unreachable" && ls.get("aregoland_spaces") === untouched, "1: without the server nothing changes");
ls.set("aregoland_spaces", JSON.stringify(houses({ encryptionProtocol: "mls" })));
const callsBeforeMls = calls.length;
const mlsHouse = ls.get("aregoland_spaces");
ok(await cont.startFounderContinuation("space-S", "profile-P") === "unreachable" && ls.get("aregoland_spaces") === mlsHouse && !registry.bindingFor("haus", "space-S")
  && !calls.some((c) => c.url.endsWith("/space-founder-continue") && c.body.includes('"new_id"') && calls.indexOf(c) >= callsBeforeMls),
  "1: in an MLS Haus whose group cannot be reached nothing changes, and the server is not asked (the group goes first — tests/mls-founder-handover.smoke.mjs)");
ls.set("aregoland_spaces", untouched);

// 1. after the server said yes (3347e)
const continueCalls = () => calls.filter((c) => c.url.endsWith("/space-founder-continue")).map((c) => JSON.parse(c.body));
const swungBack = (n) => { const back = continueCalls().slice(n); return back.length === 2 && back[1].old_id === P.deviceId && back[1].new_id === F.deviceId; };
{
  const n = continueCalls().length;
  continueAnswer = "badapproval";
  ok(await cont.startFounderContinuation("space-S", "profile-P") === "refused", "1: an approval that does not verify: refused");
  ok(swungBack(n), "1: and the anchor is swung back (the same continuation reversed)");
  ok(ls.get("aregoland_spaces") === untouched && !registry.bindingFor("haus", "space-S"), "1: the device is as it was (Haus, binding)");
}
{
  // „Cannot be written" means NOWHERE: the store refuses and the house list is
  // too big for the catch-up shelf too (6024 — a shelved write is written).
  const big = JSON.stringify([...houses(), { id: "space-X", name: "x".repeat(LOCAL_SHELF_MAX_CHARS), founderId: A.deviceId, members: [] }]);
  ls.set("aregoland_spaces", big);
  const n = continueCalls().length;
  continueAnswer = "approve";
  failWrite = "aregoland_spaces";
  const r = await cont.startFounderContinuation("space-S", "profile-P");
  failWrite = null;
  ok(r === "refused", "1: a Haus that cannot be written after the server's yes: refused");
  ok(swungBack(n), "1: and the anchor is swung back");
  ok(ls.get("aregoland_spaces") === big && readLocal("aregoland_spaces") === big && !registry.bindingFor("haus", "space-S"), "1: the binding is put back, the Haus untouched");
  ls.set("aregoland_spaces", untouched);
}

// 1. done
continueAnswer = "approve";
const aclBefore = calls.filter((c) => c.url.endsWith("/space-channel-acl")).length;
ok(await cont.startFounderContinuation("space-S", "profile-P") === "done", "1: with our approval the founder continues");
const req = JSON.parse(calls.filter((c) => c.url.endsWith("/space-founder-continue")).at(-1).body);
ok(req.old_id === F.deviceId && req.new_id === P.deviceId && !!req.old_signature && !!req.new_signature && req.old_signature !== req.new_signature,
  "1: both identities signed the server request");
ok(registry.bindingFor("haus", "space-S")?.identityId === "profile-P" && haus.hausIdentity("space-S")?.deviceId === P.deviceId, "1: the Haus knows the founder as the profile");
const S = spaceNow("space-S");
ok(S.founderId === P.deviceId, "1: the Haus's founder id is the new one");
ok(S.founderTransfer?.approval && await verifyFounderTransfer(S.founderTransfer, { spaceId: "space-S", currentFounderId: F.deviceId, newFounderId: P.deviceId }),
  "1: the hand-over carries our approval and verifies");
ok((S.founderTransferChain ?? []).some((t) => t.new_founder_id === P.deviceId), "1: and sits in the chain");
const fRow = S.members.find((m) => m.deviceId === P.deviceId);
ok(fRow?.role === "founder" && fRow.joinedAt === T0 && fRow.points === 7 && fRow.displayName === "Frieda", "1: the own entry keeps the founder role, joinedAt and points under the new id");
ok(!S.members.some((m) => m.deviceId === F.deviceId) && S.removedMembers.some((t) => t.deviceId === F.deviceId), "1: the old id is gone and tombstoned");
const aRow = S.members.find((m) => m.deviceId === A.deviceId);
ok(aRow?.roleGrant?.founder_id === P.deviceId && aRow.roleGrant.target_device_id === A.deviceId, "1: the admin's role grant is signed anew by the new founder");
const acl = calls.filter((c) => c.url.endsWith("/space-channel-acl"));
ok(acl.length > aclBefore && JSON.parse(acl.at(-1).body).gruender_id === P.deviceId && !acl.at(-1).body.includes(F.deviceId),
  "1: the reader lists go out as the new founder, without the old id");
ok(spaceNow("space-O").founderId === F.deviceId && !registry.bindingFor("haus", "space-O") && !JSON.stringify(spaceNow("space-O")).includes(P.deviceId),
  "1: another Haus of the same founder is untouched");
const handOver = S.founderTransfer;
const chain = S.founderTransferChain;

// 1. a write the store refuses but the catch-up shelf takes IS written (6024):
// the device reads that Haus from now on, so the server must keep it too.
{
  const n = continueCalls().length;
  failWrite = "aregoland_spaces";
  const r = await cont.startFounderContinuation("space-O", "profile-P");
  failWrite = null;
  const O = JSON.parse(readLocal("aregoland_spaces") ?? "[]").find((s) => s.id === "space-O");
  ok(r === "done" && O?.founderId === P.deviceId && continueCalls().length === n + 1,
    "1: a Haus write the shelf caught counts as written — no swing back, the device reads the new founder");
}

// ── A member's device ───────────────────────────────────────────────────────
ls.clear();
ls.set("aregoland_identity", asPage(A, "Anna"));
const local = houses()[0];
const base = { spaceId: "space-S", senderDeviceId: P.deviceId, myDeviceId: A.deviceId, myAccountKeyJwk: null,
  localSpace: { members: local.members, founderId: F.deviceId }, incomingMembers: S.members, hasOwnJoinIntent: false };
ok(!(await admitSpaceSync(base)).ok, "2: the new id alone is no member and no founder here");
const admitted = await admitSpaceSync({ ...base, incomingTransfer: handOver, incomingChain: chain });
ok(admitted.ok && admitted.reason === "founder-transfer", "2: with the hand-over from this Haus's founder it is admitted");
ok(!(await admitSpaceSync({ ...base, localSpace: { members: local.members, founderId: B.deviceId }, incomingTransfer: handOver })).ok,
  "2: a hand-over from another founder admits nothing");
const { approval: _drop, ...noApproval } = handOver;
ok(!(await admitSpaceSync({ ...base, incomingTransfer: noApproval })).ok, "2: a hand-over without our approval admits nothing");
const res = await resolveIncomingFounderId({ spaceId: "space-S", localFounderId: F.deviceId, incomingFounderId: P.deviceId, incomingTransfer: handOver, incomingChain: chain, now: Date.now() });
ok(res.changed && res.founderId === P.deviceId, "2: the founder change is taken");
const roster = mergeSpaceRoster({ members: local.members, removedMembers: [] }, { members: S.members, removedMembers: S.removedMembers }, res.founderId, A.deviceId,
  { wakeSenderDeviceId: P.deviceId, releasedFounderIds: res.formerFounderIds });
const shielded = mergeSpaceRoster({ members: local.members, removedMembers: [] }, { members: S.members, removedMembers: S.removedMembers }, res.founderId, A.deviceId);
ok(shielded.members.some((m) => m.deviceId === F.deviceId), "2: (without the verified change the old founder's role still shields him)");
ok(!roster.members.some((m) => m.deviceId === F.deviceId) && roster.members.some((m) => m.deviceId === P.deviceId), "2: the old id leaves the roster, the new founder is in it");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
