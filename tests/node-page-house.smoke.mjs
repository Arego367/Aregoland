// 3510da — the house's node keeps the house-derived fields of the public page
// current from the house state it holds (daemon/public-page.js
// `setHouseState`): name, description, member count — so a renamed house or a
// new member shows without a founder device. The page's blocks stay the
// founder's (`node_site` publish), and the page the node serves stays signed
// by the node key (`node_proof`).
//
// The house state is real (the founder's app signs the node's grant, the node
// takes the state through daemon/house-state.js). Measured:
//   1. the served page carries name, description and member count of the
//      house state, not the older ones of the founder's last publish
//   2. a new house state (renamed, one member more) shows at the next request,
//      re-signed by the node key
//   3. a house state not from the founder side changes nothing
//   4. without the head block the member count stays off the page; the
//      founder's blocks stay as published
//
// Run: `npx tsx tests/node-page-house.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair } = await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const { houseStateForNode } = await import("../src/app/lib/node-house-state.ts");
const { loadOrCreateIdentity, importPrivateKey } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { createPublicPage, pageProofCanonical } = await import("../daemon/public-page.js");
const { sealFor } = await import("../daemon/wishes-crypto.js");

// ── the founder's device ─────────────────────────────────────────────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
const id = async () => (await deriveDeviceIdFromJwk((await exportKeyPairAsJWK(await generateIdentityKeyPair())).publicKeyJwk));
const M = await id(); const Q = await id();

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-page-house-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510da";
const NODE = "node-PPPPPPPPPPPPPPPPPPPPPP";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const signKey = await importPrivateKey(nodeIdentity.privateKeyJwk);
const page = createPublicPage({ db: store.db, nodeId: NODE, spaceId: SPACE, privateKeyJwk: nodeIdentity.privateKeyJwk, publicKeyJwk: nodeIdentity.publicKeyJwk, signKey, send: () => true });
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db),
  anchor: () => F.deviceId, onTaken: async (st) => { page.setHouseState(st); } });

const publish = async (ts, blocks) => page.handleFrame({ type: "node_site", space_id: SPACE, from: F.deviceId, from_founder: true,
  enc: await sealFor(NODE, nodeIdentity.publicKeyJwk, { kind: "public-site", op: "publish", space_id: SPACE, ts, report_to: [],
    page: { slug: "sonne", space: { name: "Haus Alt", description: "alt", language: "de", tags: [], member_count: 1 },
      blocks: { impressum: { name: "Max Muster", address: "Weg 1, 12345 Ort", contact: "max@example.org" }, willkommen: { heading: "Hallo", text: "Willkommen" }, ...blocks } } }) });
const served = async () => JSON.parse((await page.servedPage()).body);
const proofHolds = async (data) => {
  const key = await crypto.subtle.importKey("jwk", data.node_proof.key_jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
  return crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(data.node_proof.signature, "base64"), new TextEncoder().encode(pageProofCanonical(NODE, data)));
};

// ── the house ────────────────────────────────────────────────────────────────
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const grant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });
const entry = (deviceId, name, r) => ({ deviceId, displayName: name, role: r, roles: [r], joinedAt: new Date(Date.now() - 60_000).toISOString() });
let space = { id: SPACE, founderId: F.deviceId, name: "Haus Sonne", description: "Unser Verein", channels: [], rooms: [], removedMembers: [], nodeGrants: [grant],
  members: [entry(F.deviceId, "Fritz", "founder"), entry(M, "Mia", "member")] };
const save = () => localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
save();

console.log("1. the page carries the house state's fields");
await publish("2026-10-22T08:00:00Z", { kopf: {} });
let d = await served();
ok(d.space.name === "Haus Alt" && d.space.member_count === 1, "setup: before a house state the page shows the founder's publish");
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
d = await served();
ok(d.space.name === "Haus Sonne" && d.space.description === "Unser Verein" && d.space.member_count === 2,
  `name, description and member count from the house state (${d.space.name}, ${d.space.member_count})`);
ok(await proofHolds(d), "the page stays signed by the node key");

console.log("2. a new house state shows at the next request");
space = { ...space, name: "Haus Sonnenschein", members: [...space.members, entry(Q, "Quinn", "member")] };
save();
const etagBefore = (await page.servedPage()).etag;
await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
const after = await page.servedPage();
d = JSON.parse(after.body);
ok(d.space.name === "Haus Sonnenschein" && d.space.member_count === 3 && after.etag !== etagBefore, "renamed, one member more — without a founder publish");
ok(await proofHolds(d), "re-signed by the node key");

console.log("3. not from the founder's side");
const r = await house.receive({ sender: M, message: houseStateForNode({ ...space, name: "Übernommen", members: space.members.slice(0, 1) }) });
d = await served();
ok(r.reason === "not_from_founder" && d.space.name === "Haus Sonnenschein" && d.space.member_count === 3, "a member's state changes nothing on the page");

console.log("4. the founder's blocks and the head block");
ok(d.site.blocks.willkommen?.heading === "Hallo" && d.impressum.name === "Max Muster", "the founder's blocks and Impressum stay as published");
await publish("2026-10-22T09:00:00Z", {});
d = await served();
ok(d.space.member_count === undefined && d.space.name === "Haus Sonnenschein", "without the head block no member count goes out — the name still from the house state");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
