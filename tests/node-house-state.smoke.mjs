// 3510cu — the house state reaches the house's node and is taken there as a
// member device takes it (src/app/lib/node-house-state.ts → POST
// /space-node/olm kind `house_state` → daemon/house-state.js on the core of
// 3510ct). The app side is the real one (the founder's own records signed by
// the app, `buildSyncPayload`, Olm sealing), the node side the real daemon
// pieces (createNodeOlm, createHandlers, createHouseState, wipeNodeKeys).
// Between them only the server's relay is played, as in node-sender-keys.smoke.
// Measured:
//   1. the founder's device sends the house to the node over Olm; the node
//      takes it — roster with roles from verified grants, FSK, node grant —
//      and keeps it sealed (no name, no id in clear)
//   2. admission: no anchor / another founder anchored / no own grant → nothing
//      taken; a state from a member (not the founder's side) → refused
//   3. forged records: a tampered role grant → that member stays guest; a
//      tampered FSK grant → the kept one stays
//   4. the founder's account key turns over: a NEW record on the old key is
//      refused, the kept one stays, one on the new key is taken
//   5. a hand-over with the server's approval is followed (old founder → admin,
//      the new one sends); one without approval is refused
//   6. removal: the lineage goes, the state row stays, and without the node
//      key nothing of it can be read
//
// Run: `npx tsx tests/node-house-state.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;
// sendHouseStateToNodes also hands the folder keys (3510de): the real key cache needs the full IndexedDB stand-in.
const { installIndexedDbShim } = await import("./indexeddb-shim.mjs");
installIndexedDbShim();

import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const appRoles = await import("../src/app/lib/space-role-signature.ts");
const appApproval = await import("../src/app/lib/founder-transfer-approval.ts");
const appFsk = await import("../src/app/lib/space-fsk-grant.ts");
const appLineage = await import("../src/app/lib/account-key-lineage.ts");
const { sendHouseStateToNodes, houseStateForNode, scheduleHouseStateToNodes, houseStateToNodesOnStart, houseStateOwed, nodeStateTiming } = await import("../src/app/lib/node-house-state.ts");
const { saveLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createHandlers } = await import("../daemon/handlers.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { wipeNodeKeys } = await import("../daemon/revocation.js");

// ── devices: the founder F (page identity), a member M, a later founder G ───
async function device() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "x", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk",
    account: await exportKeyPairAsJWK(await generateIdentityKeyPair()) };
}
async function become(dev, account = dev.account) {
  localStorage.setItem("aregoland_identity", JSON.stringify({ ...dev, account: undefined }));
  localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: account.publicKeyJwk, privateKeyJwk: account.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
  localStorage.removeItem("aregoland_account_key_cert");
  await ensureAccountKeyCert({ allowTouch: false });
}
const F = await device(); const M = await device(); const G = await device();
await become(F);
const fKm = await initializeKeyManager(F.deviceId, { privateKeyJwk: F.privateKeyJwk }, null);
saveLocalSignalBundle(fKm.bundle);
ok(!!fKm.bundle?.olm, "setup: the founder's device publishes Olm keys");

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-house-state-"));
let nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510cu";
const NODE = "node-HHHHHHHHHHHHHHHHHHHHHH";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const lineage = createLineage(store.db);

// The server's approval of a hand-over (a key of this run).
const approvalPair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const approvalPub = await crypto.subtle.exportKey("jwk", approvalPair.publicKey);
const APPROVAL_KEYS = [{ kty: "EC", crv: "P-256", x: approvalPub.x, y: approvalPub.y }];

let anchor = null;
const reasons = [];
const makeState = (identity) => createHouseState({
  db: store.db, identity, nodeId: NODE, spaceId: SPACE, lineage, anchor: () => anchor, approvalKeys: APPROVAL_KEYS,
  log: (line) => { const m = /nicht übernommen: (\S+)/.exec(line); if (m) reasons.push(m[1]); },
});
const house = await makeState(nodeIdentity);
const handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: SPACE, nodeOlm, olmKinds: { house_state: (x) => house.receive(x) } });

let toNode = 0;
let nodeOnline = true;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [], olm_bundle: await nodeOlm.bundle() }] }) };
  }
  if (u.endsWith("/space-node/olm")) {
    // 3400fp: an offline node — the server has nobody to hand it to.
    if (!nodeOnline) return { ok: true, status: 200, json: async () => ({ ok: true, delivered: false }) };
    const b = JSON.parse(init.body);
    toNode++;
    await handlers.dispatch({ type: "node_olm", space_id: b.space_id, sender_device_id: b.sender_device_id, olm_message: b.olm_message,
      sender_public_key_jwk: b.sender_public_key_jwk, sender_bundle: b.sender_bundle });
    return { ok: true, status: 200, json: async () => ({ ok: true, delivered: true }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};

// ── the house, signed by F through the app ──────────────────────────────────
const t0 = Date.now();
let space = { id: SPACE, founderId: F.deviceId, name: "Haus Sonne", description: "", template: "verein", color: "#123",
  members: [{ deviceId: F.deviceId, displayName: "Fritz", role: "founder", roles: ["founder"], joinedAt: new Date(t0 - 90_000).toISOString() }],
  channels: [{ id: "ch-1", name: "Allgemein", isGlobal: true }], rooms: [], removedMembers: [] };
const save = () => localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
save();
const grantM = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: M.deviceId, roles: ["admin"], now: t0 - 60_000 });
const fsk = await appFsk.createSpaceFskGrant({ spaceId: SPACE, levels: [12, 16, 18], founderId: F.deviceId, issuedAt: t0 - 50_000 });
const nodeGrant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
ok([grantM, fsk, nodeGrant].every(Boolean), "setup: F signs a role grant, an FSK grant and the node's grant through the app");
space = { ...space, fskGrant: fsk, fskLevels: fsk.levels, nodeGrants: [nodeGrant],
  members: [...space.members, { deviceId: M.deviceId, displayName: "Mia", role: "admin", roles: ["admin"], joinedAt: new Date(t0 - 70_000).toISOString(), updatedAt: new Date(t0 - 60_000).toISOString(), roleGrant: grantM }] };
save();
const tamper = (r) => ({ ...r, account_signature: r.account_signature.slice(0, -4) + (r.account_signature.endsWith("AAA=") ? "BBB=" : "AAA=") });
const roleOf = async (id) => (await house.current())?.members.find((m) => m.deviceId === id)?.roles?.join(",") ?? null;

console.log("2a. admission before the first state");
anchor = null;
await sendHouseStateToNodes(SPACE);
ok(toNode === 1 && (await house.current()) === null && reasons.at(-1) === "no_founder_anchor", `without the server's founder anchor nothing is taken (${reasons.at(-1)})`);
anchor = G.deviceId;
await sendHouseStateToNodes(SPACE);
ok((await house.current()) === null && reasons.at(-1) === "founder_unknown", `another founder anchored → refused (${reasons.at(-1)})`);
anchor = F.deviceId;
const noGrant = houseStateForNode({ ...space, nodeGrants: [] });
ok((await house.receive({ sender: F.deviceId, message: noGrant })).reason === "no_own_grant", "a state without this node's own grant → refused");
const otherKey = houseStateForNode(space);
otherKey.state.nodeGrants = [{ ...nodeGrant, node_key_jwk: { ...nodeKey, x: G.publicKeyJwk.x } }];
ok((await house.receive({ sender: F.deviceId, message: otherKey })).reason === "no_own_grant", "… nor one whose grant names another key (its signature no longer holds)");

console.log("1. the founder sends the house");
const before = toNode;
const took = await sendHouseStateToNodes(SPACE);
const s1 = await house.current();
ok(took.join() === NODE && toNode === before + 1, "the founder's device sent the house over the node's Olm line");
ok(s1?.founderId === F.deviceId && s1.members.length === 2, "the node holds the house: founder and both members");
ok((await roleOf(F.deviceId)) === "founder" && (await roleOf(M.deviceId)) === "admin", "roles from the founder and the verified grant");
ok(s1.fskGrant?.issued_at === fsk.issued_at && s1.nodeGrants.length === 1 && s1.content.name === "Haus Sonne", "FSK grant, node grant and the house's content");
const raw = store.db.prepare("SELECT sealed FROM node_house_state").all().map((r) => r.sealed).join("");
ok(raw.length > 0 && !raw.includes("Haus Sonne") && !raw.includes(M.deviceId) && !raw.includes("Mia"), "kept sealed: no name, no member id in clear");

console.log("1b. a send the node missed is made up (3400fp)");
nodeStateTiming.coalesceMs = 10; nodeStateTiming.retryMs = 200; nodeStateTiming.retryMaxMs = 400;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 5000) => { const end = Date.now() + ms; while (Date.now() < end) { if (await f()) return true; await sleep(25); } return false; };
const hasWache = async () => ((await house.current())?.content?.channels ?? []).some((c) => c.id === "ch-wache");
const beforeStart = toNode;
houseStateToNodesOnStart(SPACE);
ok(await until(() => toNode === beforeStart + 1), "the app start sends the house once");
houseStateToNodesOnStart(SPACE);
await sleep(100);
ok(toNode === beforeStart + 1, "… and only once");
nodeOnline = false;
space = { ...space, channels: [...space.channels, { id: "ch-wache", name: "Wache-Chat", isGlobal: false, public: false, readRoles: ["Wache"], writeRoles: ["Wache"], createdAt: new Date().toISOString() }] };
save();
scheduleHouseStateToNodes(SPACE);
ok(await until(() => houseStateOwed(SPACE)), "the node was offline: the house stays owed");
ok(!(await hasWache()), "… and the node has not got the new chat");
nodeOnline = true;
ok(await until(hasWache), "the node is back: the new chat reaches it without another change");
ok(await until(() => !houseStateOwed(SPACE)), "… and nothing is owed any more");

console.log("2b. not from the founder's side");
const fromMember = houseStateForNode({ ...space, name: "Übernommen" });
ok((await house.receive({ sender: M.deviceId, message: fromMember })).reason === "not_from_founder" && (await house.current()).content.name === "Haus Sonne",
  "a member's own state (even an admin's) is refused");

console.log("3. forged records");
const P = await device();
const grantP = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: P.deviceId, roles: ["admin"], now: t0 - 30_000 });
const forged = houseStateForNode({ ...space, members: [...space.members, { deviceId: P.deviceId, displayName: "Paul", role: "admin", roles: ["admin"], joinedAt: new Date(t0 - 20_000).toISOString(), roleGrant: tamper(grantP) }] });
ok((await house.receive({ sender: F.deviceId, message: forged })).ok && (await roleOf(P.deviceId)) === "guest", "a tampered role grant → the member is taken as guest, not admin");
const fskNew = await appFsk.createSpaceFskGrant({ spaceId: SPACE, levels: [18], founderId: F.deviceId, issuedAt: t0 - 10_000 });
const forgedFsk = houseStateForNode({ ...space, fskGrant: tamper(fskNew) });
await house.receive({ sender: F.deviceId, message: forgedFsk });
ok((await house.current()).fskGrant.issued_at === fsk.issued_at, "a tampered FSK grant → the kept one stays");

console.log("4. the founder's account key turns over");
const F2 = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const succession = await appLineage.createAccountKeySuccession("rotate", F.account, F2, new Date().toISOString());
ok((await lineage.absorb([succession], F.deviceId)) === 1, "setup: the node learns the real signed succession F → F2");
const fskOld = await appFsk.createSpaceFskGrant({ spaceId: SPACE, levels: [16, 18], founderId: F.deviceId, issuedAt: Date.now() - 5_000 });
await house.receive({ sender: F.deviceId, message: houseStateForNode({ ...space, fskGrant: fskOld }) });
ok((await house.current()).fskGrant.issued_at === fsk.issued_at, "a NEW FSK grant on the retired key is refused; the kept one stays");
await become(F, F2);
const fskF2 = await appFsk.createSpaceFskGrant({ spaceId: SPACE, levels: [16, 18], founderId: F.deviceId, issuedAt: Date.now() - 1_000 });
await house.receive({ sender: F.deviceId, message: houseStateForNode({ ...space, fskGrant: fskF2 }) });
ok((await house.current()).fskGrant.issued_at === fskF2.issued_at, "one on the new key is taken");

console.log("5. the founder hands the house over");
const transfer = await appRoles.createFounderTransfer({ spaceId: SPACE, newFounderId: G.deviceId, now: Date.now() - 500 });
const approvalBase = { v: 1, request_id: 9, space_id: SPACE, old_founder_id: F.deviceId, new_founder_id: G.deviceId, approved_at: new Date().toISOString() };
const approvalSig = Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, approvalPair.privateKey,
  new TextEncoder().encode(appApproval.approvalCanonical(approvalBase)))).toString("base64");
const approved = { ...transfer, approval: { ...approvalBase, signature: approvalSig } };
const handedSpace = { ...space, founderId: G.deviceId, founderTransfer: approved,
  members: [...space.members, { deviceId: G.deviceId, displayName: "Gerd", role: "founder", roles: ["founder"], joinedAt: new Date(Date.now() - 1_000).toISOString() }] };
const unapproved = houseStateForNode({ ...handedSpace, founderTransfer: transfer });
ok((await house.receive({ sender: G.deviceId, message: unapproved })).reason === "founder_unknown" && (await house.current()).founderId === F.deviceId,
  "a hand-over without the server's approval is not followed");
const handed = await house.receive({ sender: G.deviceId, message: houseStateForNode(handedSpace) });
ok(handed.ok && (await house.current()).founderId === G.deviceId, "the approved hand-over is followed; the new founder's state is taken");
ok((await roleOf(G.deviceId)) === "founder" && (await roleOf(F.deviceId)) === "admin", "the new founder is founder, the old one admin");
ok((await house.receive({ sender: F.deviceId, message: houseStateForNode(space) })).reason === "founder_unknown", "a state of the old founder naming itself is refused now");

console.log("6. removal");
const idPath = nodeIdentity.path;
wipeNodeKeys({ db: store.db, dataDir: dir, identity: nodeIdentity, nodeId: NODE, nodeOlm });
ok(store.db.prepare("SELECT COUNT(*) AS n FROM node_account_lineage").get().n === 0, "the lineage is gone with the keys");
ok(store.db.prepare("SELECT COUNT(*) AS n FROM node_house_state").get().n === 1, "the state row stays (content is never deleted)");
ok(!existsSync(idPath), "the node key is gone");
rmSync(join(dir, "revoked"), { force: true });
nodeIdentity = await loadOrCreateIdentity(dir);
const after = await makeState(nodeIdentity);
ok((await after.current()) === null, "without that key the state cannot be read");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
