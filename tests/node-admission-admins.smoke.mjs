// 3510eo (CEO 3510ei A) — the house's admins decide a join request through
// the house's node while no founder device is on (daemon/node-admission.js,
// src/app/lib/node-join.ts; the server's half in
// signaling-server/node-olm-relay.smoke.mjs 3h).
//
// Real app devices — founder (grants), admin (its own keys, a founder-signed
// admin grant), a plain member, two askers — and the real daemon pieces.
// Between them only the server is played. Measured:
//   1. the asker seals its name and AL-ID for the node, with the key of the
//      grant the founder it asks signed — none for another founder's grant
//   2. the node opens it and shows the request to the admin only (not to the
//      plain member, not to the founder's side); the admin's app lists it with
//      name and AL-ID
//   3. a plain member's decision is refused; the admin's „Annehmen" reaches
//      the node over its line, the node answers for the founder naming the
//      admin; on the server's yes the asker is in with its own name and AL-ID,
//      every device gets the house, the admin's list is empty again
//   4. „Ablehnen" the same way: not in, the list empty
//   2b. (3510gg) an admin who asks the node for the house later (it was away
//      when the request came) gets the open list then; a plain member or the
//      founder's side does not
//
// Run: `npx tsx tests/node-admission-admins.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const { createRoleGrant } = await import("../src/app/lib/space-role-signature.ts");
const { houseStateForNode } = await import("../src/app/lib/node-house-state.ts");
const { saveLocalSignalBundle, loadLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { ownBundleOffer } = await import("../src/app/lib/space-bundle-exchange.ts");
const { applyIncomingNodeOlm } = await import("../src/app/lib/node-member-line.ts");
const { forgetNodeLists } = await import("../src/app/lib/node-sender-keys.ts");
const { sealJoinForHouseNodes, nodeJoinRequestsFor, decideJoinViaNode } = await import("../src/app/lib/node-join.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createMemberLine } = await import("../daemon/node-member-line.js");
const { createHouseSync } = await import("../daemon/house-sync.js");
const { createNodeAdmission } = await import("../daemon/node-admission.js");
const { createHandlers } = await import("../daemon/handlers.js");

const device = async (name) => {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]));
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: name, publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
};
const asDevice = (d) => { localStorage.setItem("aregoland_identity", JSON.stringify(d)); forgetNodeLists(); };
const withBundle = async (d) => {
  asDevice(d);
  saveLocalSignalBundle((await initializeKeyManager(d.deviceId, { privateKeyJwk: d.privateKeyJwk }, null)).bundle);
  return ownBundleOffer({ deviceId: d.deviceId, publicKeyJwk: d.publicKeyJwk }, loadLocalSignalBundle(d.deviceId));
};

const F = await device("Fritz");
const Ad = await device("Adam");
const G = await device("Gerda");
const R = await device("Rita");
const S = await device("Sven");
const offerAd = await withBundle(Ad);
const offerG = await withBundle(G);
const offerR = await withBundle(R);
const offerS = await withBundle(S);
asDevice(F);
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
await withBundle(F);

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-admission-admins-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510eo";
const NODE = "node-EEEEEEEEEEEEEEEEEEEEEE";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const houseLog = [];
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db), anchor: () => F.deviceId, log: (l) => houseLog.push(l) });
const onLine = [];
const memberLine = createMemberLine({ nodeOlm, houseState: house, spaceId: SPACE, send: (f) => { onLine.push(f); return true; } });
const houseSync = createHouseSync({ houseState: house, memberLine });
const admission = createNodeAdmission({ houseState: house, houseSync, send: (f) => { onLine.push(f); return true; }, identity: nodeIdentity, nodeId: NODE, memberLine });
const handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: SPACE, nodeOlm, houseSync, admission,
  olmKinds: { join_decision: (x) => admission.receiveDecision(x) } });

localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const gAd = await createRoleGrant({ spaceId: SPACE, targetDeviceId: Ad.deviceId, roles: ["admin"], now: Date.now() - 30_000 });
let listGrant = grant;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [], olm_bundle: await nodeOlm.bundle(), grant: listGrant }] }) };
  }
  if (u.endsWith("/space-node/olm")) {
    const b = JSON.parse(init.body);
    await handlers.dispatch({ type: "node_olm", space_id: b.space_id, sender_device_id: b.sender_device_id, olm_message: b.olm_message, sender_public_key_jwk: b.sender_public_key_jwk, sender_bundle: b.sender_bundle });
    return { ok: true, status: 200, json: async () => ({ ok: true, delivered: true }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
const relay = (f) => ({ type: "node_olm_from", space_id: f.space_id, node_id: NODE, target_device_id: f.target_device_id, olm_message: f.olm_message });
const entry = (d, r, extra = {}) => ({ deviceId: d.deviceId, displayName: d.displayName, role: r, roles: [r], joinedAt: new Date(Date.now() - 60_000).toISOString(), ...extra });
const space = { id: SPACE, founderId: F.deviceId, name: "Haus Sonne", channels: [], rooms: [], removedMembers: [], nodeGrants: [grant], joinIdentityRequirement: "displayName",
  members: [entry(F, "founder"), entry(Ad, "admin", { roleGrant: gAd, signalBundle: offerAd }), entry(G, "guest", { signalBundle: offerG })] };
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
ok((await house.receive({ sender: F.deviceId, message: houseStateForNode(space) })).ok, "setup: the node holds the house with its admin");
const sent = (from) => onLine.slice(from);

console.log("1. the asker seals for the node");
asDevice(R);
localStorage.setItem("aregoland_spaces", "[]");
const content = { displayName: "Rita Rot", name_kind: "displayName", name_verification: "self", al_id: "AL-RITA-0001" };
const sealedR = await sealJoinForHouseNodes({ spaceId: SPACE, founderId: F.deviceId, myDeviceId: R.deviceId, content });
ok(sealedR.length === 1 && sealedR[0].node_id === NODE && !JSON.stringify(sealedR).includes("Rita"), "one copy, for the house's node, nothing readable");
ok((await sealJoinForHouseNodes({ spaceId: SPACE, founderId: G.deviceId, myDeviceId: R.deviceId, content })).length === 0, "a grant the founder it asks did not sign → no copy");
const sealedS = await sealJoinForHouseNodes({ spaceId: SPACE, founderId: F.deviceId, myDeviceId: S.deviceId, content: { displayName: "Sven", name_kind: "displayName" } });

console.log("2. the node shows it to the admin");
let mark = onLine.length;
const askR = { type: "node_join_request", space_id: SPACE, user_id: R.deviceId, gruender_id: F.deviceId, invite: false, user_bundle: offerR, node_sealed: sealedR[0].sealed };
await handlers.dispatch(askR);
ok(admission.openRequests().join() === R.deviceId && !sent(mark).some((f) => f.type === "node_join_respond"), "the node keeps it open — no answer without a decision");
const toAd = sent(mark).filter((f) => f.type === "node_olm_send" && f.target_device_id === Ad.deviceId);
ok(toAd.length === 1 && !sent(mark).some((f) => f.target_device_id === G.deviceId || f.target_device_id === F.deviceId), "only the admin gets it — not the plain member, not the founder's side");
asDevice(Ad);
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
ok((await applyIncomingNodeOlm(relay(toAd[0]))) === "taken", "the admin's app takes the list from the node");
const row = nodeJoinRequestsFor(SPACE)[0];
ok(row?.user_id === R.deviceId && row.user_name === "Rita Rot" && row.al_id === "AL-RITA-0001" && row.via_node === NODE, "it lists the request with the asker's name and AL-ID");

console.log("2b. an admin who asks later");
mark = onLine.length;
ok(await admission.showOpenTo(Ad.deviceId) && sent(mark).filter((f) => f.type === "node_olm_send" && f.target_device_id === Ad.deviceId).length === 1, "the admin asking for the house gets the open requests along");
mark = onLine.length;
ok(!(await admission.showOpenTo(G.deviceId)) && !(await admission.showOpenTo(F.deviceId)) && sent(mark).length === 0, "a plain member or the founder's side gets none");

console.log("3. the decision");
ok((await admission.receiveDecision({ sender: G.deviceId, message: { user_id: R.deviceId, action: "approve" } })) === "not_allowed", "a plain member's „Annehmen“ is refused");
mark = onLine.length;
ok(await decideJoinViaNode(row, "approve", Ad.deviceId), "the admin's „Annehmen“ goes to the node over its line");
const resp = sent(mark).find((f) => f.type === "node_join_respond");
ok(resp?.user_id === R.deviceId && resp.action === "approve" && resp.decided_by === Ad.deviceId, "the node answers for the founder, naming the admin");
mark = onLine.length;
await handlers.dispatch({ type: "node_join_respond_result", user_id: R.deviceId, action: "approve", ok: true });
const inR = (await house.current()).members.find((m) => m.deviceId === R.deviceId);
ok(inR?.displayName === "Rita Rot" && inR.alId === "AL-RITA-0001" && inR.roles.join() === "guest", "on the server's yes: in, a guest, with its own name and AL-ID");
ok(houseLog.some((l) => l.includes(`${R.deviceId.slice(0, 8)}… aufgenommen (von einem Admin angenommen, mit Namen)`)), "3510hb: the node's log says an admin let it in, not the founder's invite");
ok(sent(mark).some((f) => f.type === "node_olm_send" && f.target_device_id === G.deviceId), "every device gets the house");
const clear = sent(mark).filter((f) => f.type === "node_olm_send" && f.target_device_id === Ad.deviceId).at(-1);
for (const f of sent(mark).filter((x) => x.type === "node_olm_send" && x.target_device_id === Ad.deviceId)) await applyIncomingNodeOlm(relay(f));
ok(!!clear && nodeJoinRequestsFor(SPACE).length === 0, "the admin's list is empty again");

console.log("4. „Ablehnen“");
await admission.receive({ ...askR, user_id: S.deviceId, user_bundle: offerS, node_sealed: sealedS[0]?.sealed });
mark = onLine.length;
const rowS = { space_id: SPACE, user_id: S.deviceId, via_node: NODE };
ok(await decideJoinViaNode(rowS, "reject", Ad.deviceId) && sent(mark).find((f) => f.type === "node_join_respond")?.action === "reject", "the rejection goes the same way");
await handlers.dispatch({ type: "node_join_respond_result", user_id: S.deviceId, action: "reject", ok: true });
ok(!(await house.current()).members.some((m) => m.deviceId === S.deviceId) && admission.openRequests().length === 0, "not in, nothing open");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
