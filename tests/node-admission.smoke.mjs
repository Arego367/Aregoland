// 3510do — the house's node carries out a founder's invite while no founder
// device is on (daemon/node-admission.js, house-state.js `admit`; the app's
// side src/app/lib/node-join.ts; the server's in signaling-server/
// node-olm-relay.smoke.mjs 3g).
//
// Real app devices — the founder (its signed grant and house state) and the
// newcomer (its own keys and signed bundle, its first sync) — and the real
// daemon pieces (house state, view, member line, house sync, admission).
// Between them only the server is played. Measured:
//   1. a request to the founder with a checked bundle → the node answers it
//      for the founder; only on the server's yes the newcomer is on the
//      node's roster (a guest, no name) and every device gets its view
//   2. what the node does not carry out: a request to someone other than the
//      founder, a bundle that does not hold, a member already in, the
//      server's no, a result nobody asked for
//   3. the newcomer's app takes the node's grant only signed by the founder it
//      asked and active; with it the node's first house state opens and goes to
//      the house-sync receive path with the node as sender
//   4. the newcomer's own name and AL-ID reach the node over its Olm line and
//      stand in the house for every member, the name with its stamp
//      (displayNameAt, 3510gy); once, only from that device
//
// Run: `npx tsx tests/node-admission.smoke.mjs`.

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
const { registerOwnHouseApplier } = await import("../src/app/lib/own-house-mirror.ts");
const { nodeGrantsForJoinAnswer, sendJoinNameToNode } = await import("../src/app/lib/node-join.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createNodeOlm } = await import("../daemon/node-olm.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createMemberLine } = await import("../daemon/node-member-line.js");
const { createHouseSync } = await import("../daemon/house-sync.js");
const { memberViewOf } = await import("../daemon/house-view.js");
const { createNodeAdmission } = await import("../daemon/node-admission.js");
const { createHandlers } = await import("../daemon/handlers.js");

const device = async (name) => {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]));
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: name, publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
};
const asDevice = (d) => localStorage.setItem("aregoland_identity", JSON.stringify(d));

// ── the founder device and the newcomer ──────────────────────────────────────
const F = await device("Fritz");
const N = await device("Nora");
const G = await device("Gerda"); // another member
const Ad = await device("Adam"); // an admin
asDevice(N);
saveLocalSignalBundle((await initializeKeyManager(N.deviceId, { privateKeyJwk: N.privateKeyJwk }, null)).bundle);
const offerN = ownBundleOffer({ deviceId: N.deviceId, publicKeyJwk: N.publicKeyJwk }, loadLocalSignalBundle(N.deviceId));
asDevice(F);
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
saveLocalSignalBundle((await initializeKeyManager(F.deviceId, { privateKeyJwk: F.privateKeyJwk }, null)).bundle);
const offerF = ownBundleOffer({ deviceId: F.deviceId, publicKeyJwk: F.publicKeyJwk }, loadLocalSignalBundle(F.deviceId));
ok(!!offerN && !!offerF, "setup: newcomer and founder have signed bundles");

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-admission-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510do";
const NODE = "node-AAAAAAAAAAAAAAAAAAAAAA";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const nodeOlm = await createNodeOlm({ db: store.db, identity: nodeIdentity, nodeId: NODE });
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db), anchor: () => F.deviceId });
const onLine = [];
const memberLine = createMemberLine({ nodeOlm, houseState: house, spaceId: SPACE, send: (f) => { onLine.push(f); return true; } });
const houseSync = createHouseSync({ houseState: house, memberLine });
const admission = createNodeAdmission({ houseState: house, houseSync, send: (f) => { onLine.push(f); return true; } });
const handlers = createHandlers({ store, storage: null, log: () => {}, spaceId: SPACE, nodeOlm, houseSync, admission,
  olmKinds: { join_name: (x) => admission.receiveName(x) } });
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.includes("/space-nodes")) {
    return { ok: true, status: 200, json: async () => ({ nodes: [{ id: NODE, space_id: SPACE, status: "active", kind: "main", scoped_rooms: [], olm_bundle: await nodeOlm.bundle() }] }) };
  }
  if (u.endsWith("/space-node/olm")) {
    const b = JSON.parse(init.body);
    await handlers.dispatch({ type: "node_olm", space_id: b.space_id, sender_device_id: b.sender_device_id, olm_message: b.olm_message, sender_public_key_jwk: b.sender_public_key_jwk, sender_bundle: b.sender_bundle });
    return { ok: true, status: 200, json: async () => ({ ok: true, delivered: true }) };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
const relay = (f) => ({ type: "node_olm_from", space_id: f.space_id, node_id: NODE, target_device_id: f.target_device_id, olm_message: f.olm_message });
const sent = (from) => onLine.slice(from);

// ── the house ────────────────────────────────────────────────────────────────
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const entry = (d, r, extra = {}) => ({ deviceId: d.deviceId, displayName: d.displayName, role: r, roles: [r], joinedAt: new Date(Date.now() - 60_000).toISOString(), ...extra });
const gAd = await createRoleGrant({ spaceId: SPACE, targetDeviceId: Ad.deviceId, roles: ["admin"], now: Date.now() - 30_000 });
const space = { id: SPACE, founderId: F.deviceId, name: "Haus Sonne", channels: [{ id: "ch-1", name: "Allgemein", isGlobal: true }], rooms: [], removedMembers: [], nodeGrants: [grant],
  joinIdentityRequirement: "displayName",
  members: [entry(F, "founder", { signalBundle: offerF }), entry(G, "guest"), entry(Ad, "admin", { roleGrant: gAd })] };
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
ok((await house.receive({ sender: F.deviceId, message: houseStateForNode(space) })).ok, "setup: the node holds the house");
const appliedF = [];
registerOwnHouseApplier(F.deviceId, (payload, spaceId, sender) => appliedF.push({ payload, sender }));

console.log("1. the node carries out the founder's invite");
const ask = { type: "node_join_request", space_id: SPACE, user_id: N.deviceId, gruender_id: F.deviceId, user_bundle: offerN };
let mark = onLine.length;
await handlers.dispatch(ask);
ok(sent(mark).length === 1 && sent(mark)[0].type === "node_join_respond" && sent(mark)[0].user_id === N.deviceId, "the node answers the request for the founder");
ok(!(await house.current()).members.some((m) => m.deviceId === N.deviceId), "before the server's yes the newcomer is not in");
mark = onLine.length;
await handlers.dispatch({ type: "node_join_respond_result", user_id: N.deviceId, ok: true });
const st = await house.current();
const n = st.members.find((m) => m.deviceId === N.deviceId);
ok(n && n.roles.join() === "guest" && n.displayName === "", "on the yes: on the roster as a guest, without a name");
ok(memberViewOf(st, G.deviceId).members.some((m) => m.deviceId === N.deviceId), "and in what members are sent (the view)");
const toF = sent(mark).find((f) => f.type === "node_olm_send" && f.target_device_id === F.deviceId);
const toN = sent(mark).find((f) => f.type === "node_olm_send" && f.target_device_id === N.deviceId);
ok(!!toF && !!toN, "every device it can reach gets its view — the founder's and the newcomer's");
ok((await applyIncomingNodeOlm(relay(toF))) === "taken" && appliedF.at(-1)?.sender === NODE && appliedF.at(-1).payload.members.some((m) => m.deviceId === N.deviceId),
  "the founder's app takes it from the node: the newcomer is in");
ok((await house.receive({ sender: F.deviceId, message: houseStateForNode(space) })).ok && (await house.current()).members.some((m) => m.deviceId === N.deviceId)
  && memberViewOf(await house.current(), G.deviceId).members.some((m) => m.deviceId === N.deviceId),
  "a founder state that does not know the newcomer yet does not drop it");

console.log("2. what the node does not carry out");
mark = onLine.length;
const S = await device("Sam");
asDevice(S);
saveLocalSignalBundle((await initializeKeyManager(S.deviceId, { privateKeyJwk: S.privateKeyJwk }, null)).bundle);
const offerS = ownBundleOffer({ deviceId: S.deviceId, publicKeyJwk: S.publicKeyJwk }, loadLocalSignalBundle(S.deviceId));
asDevice(F);
ok((await admission.receive({ ...ask, user_id: S.deviceId, user_bundle: offerS, gruender_id: G.deviceId })) === "not_to_founder", "a request to someone other than the founder");
ok((await admission.receive({ ...ask, user_id: S.deviceId, user_bundle: offerN })) === "no_bundle", "a bundle that is not the asker's");
ok((await admission.receive({ ...ask, user_id: S.deviceId, user_bundle: null })) === "no_bundle", "no bundle");
ok((await admission.receive(ask)) === "already_member", "a device already in");
ok((await admission.receive({ ...ask, space_id: "another-house", user_id: S.deviceId, user_bundle: offerS })) === "wrong_house", "another house");
ok((await admission.receive({ ...ask, user_id: S.deviceId, user_bundle: offerS, issuer_id: G.deviceId })) === "issuer_not_admin", "3510en: a code a plain member laid (the founder as addressee)");
ok(sent(mark).length === 0, "no answer went out for any of them");
ok((await admission.receive({ ...ask, user_id: S.deviceId, user_bundle: offerS, issuer_id: Ad.deviceId })) === "answered", "3510en: a code an admin laid for the founder is carried out");
await admission.onResult({ user_id: S.deviceId, ok: false, error: "test" });
ok((await admission.receive({ ...ask, user_id: S.deviceId, user_bundle: offerS })) === "answered", "setup: a valid one is answered");
ok(!(await admission.onResult({ user_id: S.deviceId, ok: false, error: "space_banned" })) && !(await house.current()).members.some((m) => m.deviceId === S.deviceId), "the server's no → not in");
ok(!(await admission.onResult({ user_id: S.deviceId, ok: true })) && !(await house.current()).members.some((m) => m.deviceId === S.deviceId), "a yes nobody asked for → not in");

console.log("3. the newcomer's app");
const answer = { space_id: SPACE, action: "approve", gruender_id: F.deviceId, node_id: NODE, node_grant: grant };
const other = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: "node-BBBBBBBBBBBBBBBBBBBBBB", nodeKeyJwk: nodeKey, active: true });
ok((await nodeGrantsForJoinAnswer(answer, { gruender_id: G.deviceId })).length === 0, "a grant not signed by the founder it asked → none");
ok((await nodeGrantsForJoinAnswer(answer, undefined)).length === 0, "no own request → none");
ok((await nodeGrantsForJoinAnswer({ ...answer, node_grant: other }, { gruender_id: F.deviceId })).length === 0, "a grant for another node → none");
const off = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: false, previousIssuedAt: grant.issued_at });
ok((await nodeGrantsForJoinAnswer({ ...answer, node_grant: off }, { gruender_id: F.deviceId })).length === 0, "a withdrawn grant → none");
const grantsN = await nodeGrantsForJoinAnswer(answer, { gruender_id: F.deviceId });
ok(grantsN.length === 1, "the founder's grant for that node → taken");
// the newcomer's device: the house as it lays it down on the yes (use-inbox-listener.ts)
asDevice(N);
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, name: "Haus Sonne", founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }, { deviceId: N.deviceId, role: "guest" }], nodeGrants: grantsN }]));
const appliedN = [];
registerOwnHouseApplier(N.deviceId, (payload, spaceId, sender) => appliedN.push({ payload, sender }));
ok((await applyIncomingNodeOlm(relay(toN))) === "taken" && appliedN.at(-1)?.sender === NODE && appliedN.at(-1).payload.name === "Haus Sonne",
  "the node's first house state opens and goes to the receive path, the node as sender");

console.log("4. the newcomer's name");
mark = onLine.length;
ok(await sendJoinNameToNode({ spaceId: SPACE, nodeId: NODE, myDeviceId: N.deviceId, joinName: "Nora Neu", alId: "AL-NORA-0001" }), "the newcomer sends its name to the node");
const named = (await house.current()).members.find((m) => m.deviceId === N.deviceId);
ok(named?.displayName === "Nora Neu" && named.alId === "AL-NORA-0001", "it stands in the house, AL-ID too");
ok(!!named?.displayNameAt && memberViewOf(await house.current(), G.deviceId).members.find((m) => m.deviceId === N.deviceId)?.displayNameAt === named.displayNameAt,
  "3510gy: with its stamp (displayNameAt), in what members get too — a stamped name wins on every app");
ok(memberViewOf(await house.current(), G.deviceId).members.find((m) => m.deviceId === N.deviceId)?.displayName === "Nora Neu"
  && sent(mark).some((f) => f.type === "node_olm_send" && f.target_device_id === F.deviceId), "members get it");
ok(!(await house.nameAdmitted(N.deviceId, { displayName: "Anders" })) && (await house.current()).members.find((m) => m.deviceId === N.deviceId).displayName === "Nora Neu", "once — a second name is not taken");
ok(!(await house.nameAdmitted(G.deviceId, { displayName: "Gerda X" })), "a member the node did not take in sets nothing");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
