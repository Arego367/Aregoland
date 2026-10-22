// 3510ct — the node's verification core gives the app's verdict on every
// house record (daemon/house-keys.js, daemon/house-records.js against
// src/app/lib/account-key-cert.ts, account-key-lineage.ts, space-member-devices.ts,
// space-role-signature.ts, founder-transfer-approval.ts,
// space-role-matrix-signature.ts, space-al-id-grant.ts, space-fsk-grant.ts,
// space-cloud-folder-share-policy.ts, node-grant.ts).
//
// Real devices with real account keys sign every kind through the app's own
// `create*` functions: a founder (F), a delegate (D, holding F's delegation),
// a member (M) with a second device (S). Each case goes through the app
// function and its node copy; both must answer the same — and the answer
// must be the expected one, so a copy that refuses everything cannot pass.
// Cases: valid; signature tampered; another founder; future-dated; a delegate
// without a delegation / with a withdrawn one / reaching for a founder-only
// role; a hand-over with and without the server's approval and its chain; a
// member's device list valid / a device not certifying / the member listing
// itself / on a retired key. Then F's account key turns over (a real signed
// succession, absorbed by both): a NEW record on the old key is refused, a
// KEPT one stays, a withdrawal still counts — on both sides alike.
//
// Run: `npx tsx tests/house-verify-parity.smoke.mjs`.

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const store = new Map();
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
if (typeof globalThis.addEventListener !== "function") globalThis.addEventListener = () => {};
if (typeof globalThis.removeEventListener !== "function") globalThis.removeEventListener = () => {};
if (typeof globalThis.dispatchEvent !== "function") globalThis.dispatchEvent = () => true;
if (typeof globalThis.CustomEvent !== "function") globalThis.CustomEvent = class { constructor(t, o) { this.type = t; this.detail = o?.detail; } };
if (typeof globalThis.Event !== "function") globalThis.Event = class { constructor(t) { this.type = t; } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert, getAccountKeyCertSig, verifyStoredAccountKeyChain: appChain } = await import("../src/app/lib/account-key-cert.ts");
const appLineage = await import("../src/app/lib/account-key-lineage.ts");
const appDevices = await import("../src/app/lib/space-member-devices.ts");
const appRoles = await import("../src/app/lib/space-role-signature.ts");
const appApproval = await import("../src/app/lib/founder-transfer-approval.ts");
const appMatrix = await import("../src/app/lib/space-role-matrix-signature.ts");
const appAlId = await import("../src/app/lib/space-al-id-grant.ts");
const appFsk = await import("../src/app/lib/space-fsk-grant.ts");
const appFolder = await import("../src/app/lib/space-cloud-folder-share-policy.ts");
const appNode = await import("../src/app/lib/node-grant.ts");
const nodeKeys = await import("../daemon/house-keys.js");
const nodeRec = await import("../daemon/house-records.js");
const { openDaemonStore } = await import("../daemon/store.js");

let ok = 0, fail = 0;
const expect = (c, label) => { if (c) { ok++; console.log(`✓ ${label}`); } else { fail++; console.error(`✗ ${label}`); } };
/** The same answer from both, and the expected one. */
const both = (label, appV, nodeV, want) => {
  const a = JSON.stringify(appV); const n = JSON.stringify(nodeV);
  expect(a === n && (want === undefined || a === JSON.stringify(want)), `${label}: app ${a} · node ${n}${want === undefined ? "" : ` (want ${JSON.stringify(want)})`}`);
};
const grantsOf = (m) => [...m.entries()].map(([k, g]) => [k, g.granted_at]).sort();
const pick = (r, key) => ({ via: r.via, at: r[key] ? (r[key].issued_at ?? r[key].updated_at) : null });

const dir = mkdtempSync(join(tmpdir(), "house-verify-"));
const db = openDaemonStore(dir).db;
const lineage = nodeKeys.createLineage(db);

// ── devices ──────────────────────────────────────────────────────────────────
async function device() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { id: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk, account: await exportKeyPairAsJWK(await generateIdentityKeyPair()) };
}
async function become(dev, account = dev.account) {
  store.set("aregoland_identity", JSON.stringify({ deviceId: dev.id, publicKeyJwk: dev.publicKeyJwk, privateKeyJwk: dev.privateKeyJwk, keyType: "jwk", displayName: "x", createdAt: "2026-01-01T00:00:00.000Z" }));
  store.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: account.publicKeyJwk, privateKeyJwk: account.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  store.delete("aregoland_account_key_cert");
  await ensureAccountKeyCert({ allowTouch: false });
  return getAccountKeyCertSig();
}
const F = await device(); const D = await device(); const M = await device(); const S = await device(); const N = await device();
const SPACE = "space-3510ct";
store.set("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.id, name: "Haus", members: [{ deviceId: F.id, role: "founder" }] }]));
const now = Date.now();

// ── records F signs ─────────────────────────────────────────────────────────
await become(F);
const dlg = await appRoles.createRoleDelegation({ spaceId: SPACE, delegateDeviceId: D.id, now: now - 60_000 });
const withdrawal = await appRoles.createRoleDelegation({ spaceId: SPACE, delegateDeviceId: D.id, capabilities: [], now: now - 10_000 });
const grantF = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: M.id, roles: ["admin"], now: now - 50_000 });
const roles = [{ id: "r1", name: "Kasse", color: "#f00", permissions: { postNews: true, visibleSettingsSections: ["b", "a"] } }];
const matrixF = await appMatrix.createRoleMatrixGrant({ spaceId: SPACE, customRoles: roles, founderId: F.id, updatedAt: now - 40_000 });
const alId = await appAlId.createSpaceAlIdGrant({ spaceId: SPACE, alId: "Haus-Sonne", founderId: F.id, issuedAt: now - 40_000 });
const fsk = await appFsk.createSpaceFskGrant({ spaceId: SPACE, levels: [12, 16, 18], founderId: F.id, issuedAt: now - 40_000 });
const policy = await appFolder.createSignedFolderSharePolicy({ spaceId: SPACE, folderId: "f1", founderId: F.id, mode: "restricted", roles: ["admin"], memberDeviceIds: [M.id], issuedAt: now - 40_000 });
const nodeGrant = await appNode.createNodeGrant({ spaceId: SPACE, founderId: F.id, nodeId: "node-EEEEEEEEEEEEEEEEEEEEEE", nodeKeyJwk: { kty: "EC", crv: "P-256", x: N.publicKeyJwk.x, y: N.publicKeyJwk.y }, active: true });
const transfer = await appRoles.createFounderTransfer({ spaceId: SPACE, newFounderId: N.id, now: now - 20_000 });
expect([dlg, withdrawal, grantF, matrixF, alId, fsk, policy, nodeGrant, transfer].every(Boolean), "setup: F signs every kind through the app");

// The server's approval of the hand-over (a key of this run, handed to both sides).
const approvalPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const approvalPub = await crypto.subtle.exportKey("jwk", approvalPair.publicKey);
const APPROVAL_KEYS = [{ kty: "EC", crv: "P-256", x: approvalPub.x, y: approvalPub.y }];
const approvalBase = { v: 1, request_id: 7, space_id: SPACE, old_founder_id: F.id, new_founder_id: N.id, approved_at: new Date(now - 10_000).toISOString() };
const approvalSig = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, approvalPair.privateKey, new TextEncoder().encode(appApproval.approvalCanonical(approvalBase)))).toString("base64");
const approved = { ...transfer, approval: { ...approvalBase, signature: approvalSig } };

// ── records D signs as F's delegate ─────────────────────────────────────────
await become(D);
const grantD = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: S.id, roles: ["Kasse"], delegation: dlg, now: now - 20_000 });
const grantDFounderOnly = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: S.id, roles: ["Moderation"], delegation: dlg, now: now - 20_000 });
const matrixD = await appMatrix.createRoleMatrixGrant({ spaceId: SPACE, customRoles: [...roles, { id: "r2", name: "Neu", permissions: {} }], founderId: F.id, delegation: dlg, updatedAt: now - 20_000 });
const matrixDFounderOnly = await appMatrix.createRoleMatrixGrant({ spaceId: SPACE, customRoles: [{ id: "r3", name: "Wache", permissions: { moderateWishes: true } }], founderId: F.id, delegation: dlg, updatedAt: now - 20_000 });
expect([grantD, grantDFounderOnly, matrixD, matrixDFounderOnly].every(Boolean), "setup: D signs as F's delegate through the app");

// ── M's device list (M and its second device S under M's account) ───────────
const mCert = await become(M);
const sCert = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" },
  await crypto.subtle.importKey("jwk", S.privateKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]),
  new TextEncoder().encode("aregoland-account-key-cert:v1:" + JSON.stringify({ kty: M.account.publicKeyJwk.kty, crv: M.account.publicKeyJwk.crv, x: M.account.publicKeyJwk.x, y: M.account.publicKeyJwk.y })))).toString("base64");
const devicesCanonical = (devices, issuedAt) => "aregoland-space-member-devices:v2:" + JSON.stringify({
  spaceId: SPACE, memberId: M.id,
  devices: devices.map((d) => ({ id: d.deviceId, key: JSON.stringify({ kty: d.publicKeyJwk.kty, crv: d.publicKeyJwk.crv, x: d.publicKeyJwk.x, y: d.publicKeyJwk.y }), cert: d.accountKeyCert })).sort((a, b) => (a.id < b.id ? -1 : 1)),
  issuedAt,
});
async function deviceProof(devices, issuedAt = new Date(now - 5_000).toISOString()) {
  return { devices, issuedAt, identityPublicKeyJwk: M.publicKeyJwk, accountKeyJwk: M.account.publicKeyJwk, accountKeyCert: mCert,
    sig: await signData({ keyType: "jwk", privateKeyJwk: M.account.privateKeyJwk }, devicesCanonical(devices, issuedAt)) };
}
const sEntry = { deviceId: S.id, publicKeyJwk: S.publicKeyJwk, accountKeyCert: sCert };
const proofOk = await deviceProof([sEntry]);
const proofBadCert = await deviceProof([{ ...sEntry, accountKeyCert: mCert }]);
const proofSelf = await deviceProof([sEntry, { deviceId: M.id, publicKeyJwk: M.publicKeyJwk, accountKeyCert: mCert }]);
const proofFuture = await deviceProof([sEntry], new Date(now + 3_600_000).toISOString());

const tamper = (r) => ({ ...r, account_signature: r.account_signature.slice(0, -4) + (r.account_signature.endsWith("AAA=") ? "BBB=" : "AAA=") });
const ex = { spaceId: SPACE, founderId: F.id };

console.log("1. the account-key chain");
const chainArgs = (g) => ({ senderDeviceId: g.founder_id, identityPublicKeyJwk: g.founder_identity_public_key_jwk, accountKeyJwk: g.founder_account_key_jwk, accountKeyCert: g.founder_account_key_cert, payload: appFsk.spaceFskCanonical(g), accountSignature: g.account_signature });
both("a valid FSK grant's chain", await appChain(chainArgs(fsk)), await nodeKeys.verifyStoredAccountKeyChain(chainArgs(fsk)), true);
both("its signature tampered", await appChain(chainArgs(tamper(fsk))), await nodeKeys.verifyStoredAccountKeyChain(chainArgs(tamper(fsk))), false);
both("another device named as signer", await appChain({ ...chainArgs(fsk), senderDeviceId: M.id }), await nodeKeys.verifyStoredAccountKeyChain({ ...chainArgs(fsk), senderDeviceId: M.id }), false);

console.log("2. member device proofs");
const devCase = async (label, proof, want, extra) => both(label,
  await appDevices.verifyMemberDevices(SPACE, M.id, proof, now, extra),
  await nodeKeys.verifyMemberDevices(lineage, SPACE, M.id, proof, now, extra), want);
await devCase("a valid list", proofOk, true);
await devCase("a device that does not certify the account key", proofBadCert, false);
await devCase("the member listing itself", proofSelf, false);
await devCase("dated an hour ahead", proofFuture, false);
const best = async (local, incoming) => [
  [...(await appDevices.computeBestMemberDevices(SPACE, local, incoming, now)).keys()],
  [...(await nodeKeys.computeBestMemberDevices(lineage, SPACE, local, incoming, now)).keys()],
];
const [ba, bn] = await best([], [{ deviceId: M.id, memberDevices: proofOk }, { deviceId: D.id, memberDevices: proofOk }]);
both("best lists: M's own taken, the same list under another member refused", ba, bn, [M.id]);

console.log("3. founder hand-over");
const tx = { spaceId: SPACE, currentFounderId: F.id, newFounderId: N.id };
both("with the server's approval", await appRoles.verifyFounderTransfer(approved, tx, APPROVAL_KEYS), await nodeRec.verifyFounderTransfer(approved, tx, APPROVAL_KEYS), true);
both("without it", await appRoles.verifyFounderTransfer(transfer, tx, APPROVAL_KEYS), await nodeRec.verifyFounderTransfer(transfer, tx, APPROVAL_KEYS), false);
both("approved by another key (the pinned one)", await appRoles.verifyFounderTransfer(approved, tx), await nodeRec.verifyFounderTransfer(approved, tx), false);
both("the pinned approval keys", appApproval.FOUNDER_TRANSFER_APPROVAL_KEYS, nodeRec.FOUNDER_TRANSFER_APPROVAL_KEYS);
const resolveArgs = (over) => ({ spaceId: SPACE, localFounderId: F.id, incomingFounderId: N.id, incomingTransfer: approved, now, approvalKeys: APPROVAL_KEYS, ...over });
const pr = (r) => ({ founderId: r.founderId, changed: r.changed, via: r.via, n: r.transfers?.length ?? 0, former: r.formerFounderIds ?? [] });
both("resolve: a verified hand-over is followed", pr(await appRoles.resolveIncomingFounderId(resolveArgs({}))), pr(await nodeRec.resolveIncomingFounderId(resolveArgs({}))));
both("resolve: an unapproved one is not", pr(await appRoles.resolveIncomingFounderId(resolveArgs({ incomingTransfer: transfer }))), pr(await nodeRec.resolveIncomingFounderId(resolveArgs({ incomingTransfer: transfer }))));
both("resolve: through the chain", pr(await appRoles.resolveIncomingFounderId(resolveArgs({ incomingTransfer: null, incomingChain: [approved] }))), pr(await nodeRec.resolveIncomingFounderId(resolveArgs({ incomingTransfer: null, incomingChain: [approved] }))));
both("resolve: an older hand-over than the kept one", pr(await appRoles.resolveIncomingFounderId(resolveArgs({ localTransfer: { ...approved, transferred_at: now } }))), pr(await nodeRec.resolveIncomingFounderId(resolveArgs({ localTransfer: { ...approved, transferred_at: now } }))));

console.log("4. delegations and role grants");
both("delegation valid", await appRoles.verifyRoleDelegation(dlg, ex), await nodeRec.verifyRoleDelegation(dlg, ex), true);
both("delegation for another founder", await appRoles.verifyRoleDelegation(dlg, { ...ex, founderId: M.id }), await nodeRec.verifyRoleDelegation(dlg, { ...ex, founderId: M.id }), false);
const md = async (local, incoming) => [
  (await appRoles.mergeRoleDelegations(SPACE, F.id, local, incoming)).map((d) => [d.delegate_device_id, d.issued_at, d.capabilities.length]),
  (await nodeRec.mergeRoleDelegations(lineage, SPACE, F.id, local, incoming)).map((d) => [d.delegate_device_id, d.issued_at, d.capabilities.length]),
];
both("merge: the newest per delegate (the withdrawal)", ...(await md([dlg], [withdrawal])));
both("merge: a forged one dropped", ...(await md([], [tamper(dlg)])), []);
const cbg = async (local, incoming, delegations, founderOnly) => [
  grantsOf(await appRoles.computeBestGrants(SPACE, F.id, local, incoming, delegations, now, founderOnly)),
  grantsOf(await nodeRec.computeBestGrants(lineage, SPACE, F.id, local, incoming, delegations, now, founderOnly)),
];
both("grant by the founder", ...(await cbg([], [{ deviceId: M.id, roleGrant: grantF }], [])), [[M.id, grantF.granted_at]]);
both("grant forged", ...(await cbg([], [{ deviceId: M.id, roleGrant: tamper(grantF) }], [])), []);
both("grant for another target", ...(await cbg([], [{ deviceId: S.id, roleGrant: grantF }], [])), []);
both("grant by the delegate, delegation in force", ...(await cbg([], [{ deviceId: S.id, roleGrant: grantD }], [dlg])), [[S.id, grantD.granted_at]]);
both("… after the withdrawal: refused anew", ...(await cbg([], [{ deviceId: S.id, roleGrant: grantD }], [dlg, withdrawal])), []);
both("… but kept where it is stored", ...(await cbg([{ deviceId: S.id, roleGrant: grantD }], [], [dlg, withdrawal])), [[S.id, grantD.granted_at]]);
both("a delegate reaching for a founder-only role", ...(await cbg([], [{ deviceId: S.id, roleGrant: grantDFounderOnly }], [dlg], ["Moderation"])), []);

console.log("5. the role matrix");
const rm = async (over) => {
  const args = { spaceId: SPACE, founderId: F.id, localCustomRoles: [], localGrant: undefined, incomingCustomRoles: roles, incomingGrant: matrixF, knownDelegations: [dlg], now, ...over };
  return [pick(await appMatrix.resolveIncomingRoleMatrix(args), "roleMatrix"), pick(await nodeRec.resolveIncomingRoleMatrix(lineage, args), "roleMatrix")];
};
both("by the founder", ...(await rm({})), { via: "incoming", at: matrixF.updated_at });
both("its roles changed under the signature", ...(await rm({ incomingCustomRoles: [{ ...roles[0], name: "Andere" }] })), { via: "local", at: null });
both("by the delegate", ...(await rm({ incomingCustomRoles: [...roles, { id: "r2", name: "Neu", permissions: {} }], incomingGrant: matrixD })), { via: "incoming", at: matrixD.updated_at });
both("a delegate adding a founder-only right", ...(await rm({ incomingCustomRoles: [{ id: "r3", name: "Wache", permissions: { moderateWishes: true } }], incomingGrant: matrixDFounderOnly })), { via: "local", at: null });
both("not newer than the kept one", ...(await rm({ localCustomRoles: roles, localGrant: matrixF })), { via: "local", at: matrixF.updated_at });
both("canonical form of a role list", appMatrix.canonicalRoleMatrix(roles, { admin: ["moderateBlocks", "x"] }), nodeRec.canonicalRoleMatrix(roles, { admin: ["moderateBlocks", "x"] }));
both("founder-only role names", appMatrix.founderOnlyRoleNames({ founderId: F.id, customRoles: [{ name: "Wache", permissions: { moderateWishes: true } }, { name: "admin" }], roleMatrix: matrixF }),
  nodeRec.founderOnlyRoleNames({ founderId: F.id, customRoles: [{ name: "Wache", permissions: { moderateWishes: true } }, { name: "admin" }], roleMatrix: matrixF }), ["Wache"]);

console.log("6. AL-ID, FSK, folder policies, node grants");
const res = async (appFn, nodeFn, args, key) => [pick(await appFn(args), key), pick(await nodeFn(lineage, args), key)];
const alArgs = { spaceId: SPACE, founderId: F.id, localGrant: undefined, incomingGrant: alId, now };
both("AL-ID grant", ...(await res(appAlId.resolveIncomingSpaceAlIdGrant, nodeRec.resolveIncomingSpaceAlIdGrant, alArgs, "alIdGrant")), { via: "incoming", at: alId.issued_at });
both("AL-ID grant forged", ...(await res(appAlId.resolveIncomingSpaceAlIdGrant, nodeRec.resolveIncomingSpaceAlIdGrant, { ...alArgs, incomingGrant: tamper(alId) }, "alIdGrant")), { via: "local", at: null });
both("AL-ID grant older than 180 days", ...(await res(appAlId.resolveIncomingSpaceAlIdGrant, nodeRec.resolveIncomingSpaceAlIdGrant, { ...alArgs, now: now + 181 * 86_400_000 }, "alIdGrant")), { via: "local", at: null });
const fskArgs = { spaceId: SPACE, founderId: F.id, localGrant: undefined, incomingGrant: fsk, now };
both("FSK grant", ...(await res(appFsk.resolveIncomingSpaceFskGrant, nodeRec.resolveIncomingSpaceFskGrant, fskArgs, "fskGrant")), { via: "incoming", at: fsk.issued_at });
both("FSK grant for another founder", ...(await res(appFsk.resolveIncomingSpaceFskGrant, nodeRec.resolveIncomingSpaceFskGrant, { ...fskArgs, founderId: M.id }, "fskGrant")), { via: "local", at: null });
both("FSK grant with its levels out of order", ...(await res(appFsk.resolveIncomingSpaceFskGrant, nodeRec.resolveIncomingSpaceFskGrant, { ...fskArgs, incomingGrant: { ...fsk, levels: [18, 12, 16] } }, "fskGrant")), { via: "local", at: null });
const fp = async (args) => [
  (await appFolder.verifyIncomingFolderSharePolicies(args)).map((p) => p.issued_at),
  (await nodeRec.verifyIncomingFolderSharePolicies(lineage, args)).map((p) => p.issued_at),
];
both("folder policy", ...(await fp({ spaceId: SPACE, founderId: F.id, local: [], incoming: [policy], now })), [policy.issued_at]);
both("folder policy forged", ...(await fp({ spaceId: SPACE, founderId: F.id, local: [], incoming: [tamper(policy)], now })), []);
both("folder policy not newer than the kept one", ...(await fp({ spaceId: SPACE, founderId: F.id, local: [policy], incoming: [policy], now })), []);
const ng = async (args) => [
  (await appNode.verifyIncomingNodeGrants(args)).map((g) => g.issued_at),
  (await nodeRec.verifyIncomingNodeGrants(lineage, args)).map((g) => g.issued_at),
];
both("node grant", ...(await ng({ spaceId: SPACE, founderId: F.id, local: [], incoming: [nodeGrant], now })), [nodeGrant.issued_at]);
both("node grant forged", ...(await ng({ spaceId: SPACE, founderId: F.id, local: [], incoming: [tamper(nodeGrant)], now })), []);

console.log("7. F's account key turns over");
const F2 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const succession = await appLineage.createAccountKeySuccession("rotate", F.account, F2, new Date(now).toISOString());
expect(!!succession, "setup: a real signed succession F → F2");
both("not retired before", await appLineage.isAccountKeyRetired(F.account.publicKeyJwk), await lineage.isRetired(F.account.publicKeyJwk), false);
both("retired with the carried succession only", await appLineage.isAccountKeyRetired(F.account.publicKeyJwk, [succession]), await lineage.isRetired(F.account.publicKeyJwk, [succession]), true);
both("a forged succession is no proof", await appLineage.isAccountKeyRetired(F.account.publicKeyJwk, [{ ...succession, nextSig: succession.prevSig }]),
  await lineage.isRetired(F.account.publicKeyJwk, [{ ...succession, nextSig: succession.prevSig }]), false);
const learnedApp = await appLineage.absorbAccountKeySuccessions([succession], M.id);
const learnedNode = await lineage.absorb([succession], M.id);
both("absorbed by both", learnedApp, learnedNode, 1);
both("now retired", await appLineage.isAccountKeyRetired(F.account.publicKeyJwk), await lineage.isRetired(F.account.publicKeyJwk), true);
both("the new key is not", await appLineage.isAccountKeyRetired(F2.publicKeyJwk), await lineage.isRetired(F2.publicKeyJwk), false);
both("a NEW founder grant on the old key", ...(await cbg([], [{ deviceId: M.id, roleGrant: grantF }], [])), []);
both("a KEPT one stays", ...(await cbg([{ deviceId: M.id, roleGrant: grantF }], [], [])), [[M.id, grantF.granted_at]]);
both("a new delegation on the old key", ...(await md([], [dlg])), []);
both("a withdrawal on it still counts", ...(await md([], [withdrawal])));
both("the matrix anew", ...(await rm({})), { via: "local", at: null });
both("the AL-ID grant anew", ...(await res(appAlId.resolveIncomingSpaceAlIdGrant, nodeRec.resolveIncomingSpaceAlIdGrant, alArgs, "alIdGrant")), { via: "local", at: null });
both("the FSK grant anew", ...(await res(appFsk.resolveIncomingSpaceFskGrant, nodeRec.resolveIncomingSpaceFskGrant, fskArgs, "fskGrant")), { via: "local", at: null });
both("a folder policy anew", ...(await fp({ spaceId: SPACE, founderId: F.id, local: [], incoming: [policy], now })), []);
both("a node grant anew", ...(await ng({ spaceId: SPACE, founderId: F.id, local: [], incoming: [nodeGrant], now })), []);
both("the hand-over (a record of history) still verifies", await appRoles.verifyFounderTransfer(approved, tx, APPROVAL_KEYS), await nodeRec.verifyFounderTransfer(approved, tx, APPROVAL_KEYS), true);
// M's own key turns over too: its device list on the old key is no proof any more.
const M2 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const mSucc = await appLineage.createAccountKeySuccession("rotate", M.account, M2, new Date(now).toISOString());
await appLineage.absorbAccountKeySuccessions([mSucc], S.id);
await lineage.absorb([mSucc], S.id);
await devCase("M's device list on its retired key", proofOk, false);

console.log("8. the lineage survives a restart of the node");
const again = nodeKeys.createLineage(db);
both("still retired after reopening", true, await again.isRetired(F.account.publicKeyJwk), true);
again.wipe();
expect(!(await again.isRetired(F.account.publicKeyJwk)) && db.prepare("SELECT COUNT(*) AS n FROM node_account_lineage").get().n === 0, "removal wipes it");

rmSync(dir, { recursive: true, force: true });
console.log(`\n${ok} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
