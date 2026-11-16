// 3510dl — the node composes one member's view of the house exactly as the
// founder's device does (daemon/house-view.js `memberViewOf` against
// src/app/lib/spaces-domain.ts `buildSyncPayload(space, recipientId)`).
//
// A real house in the founder's app — founder-signed role grants, a custom
// role, restricted channels, a nested room tree with visibility and privacy
// masks, posts for some roles, a report — goes to the node through the real
// path (houseStateForNode → daemon/house-state.js). Then for every recipient
// the app's payload and the node's view are compared field by field:
//   1. founder, admin, a custom-role member, a guest, a member's second device,
//      a stranger of an unlisted house (nothing) and of a listed one (the guest
//      fields only) — the same, every field
//   2. a child's reward ledger goes to the child and the founder's devices
//      only (the founder's device also gives it to guardians it knows; the
//      node knows none — it gives less, never more)
//
// Run: `npx tsx tests/node-house-view.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk, generateIdentityKeyPair, signData } = await import("../src/app/auth/crypto.ts");
const { initializeKeyManager } = await import("../src/app/lib/signal/key-manager.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");
const { createNodeGrant } = await import("../src/app/lib/node-grant.ts");
const appRoles = await import("../src/app/lib/space-role-signature.ts");
const appMatrix = await import("../src/app/lib/space-role-matrix-signature.ts");
const { buildSyncPayload } = await import("../src/app/lib/spaces-domain.ts");
const { houseStateForNode } = await import("../src/app/lib/node-house-state.ts");
const { saveLocalSignalBundle } = await import("../src/app/lib/signal/local-bundle-mirror.ts");
const { loadOrCreateIdentity } = await import("../daemon/identity.js");
const { openDaemonStore } = await import("../daemon/store.js");
const { createLineage } = await import("../daemon/house-keys.js");
const { createHouseState } = await import("../daemon/house-state.js");
const { memberViewOf } = await import("../daemon/house-view.js");

/** JSON with sorted keys, `undefined` dropped — the wire form compared. */
const canon = (v) => JSON.stringify(v, (_k, x) => (x && typeof x === "object" && !Array.isArray(x)
  ? Object.fromEntries(Object.keys(x).sort().filter((k) => x[k] !== undefined).map((k) => [k, x[k]])) : x));
const fieldDiff = (a, b) => {
  const keys = new Set([...Object.keys(a ?? {}), ...Object.keys(b ?? {})]);
  return [...keys].filter((k) => canon(a?.[k]) !== canon(b?.[k]));
};

// ── the founder's device ─────────────────────────────────────────────────────
const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
const F = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Fritz", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(F));
const K = await exportKeyPairAsJWK(await generateIdentityKeyPair());
localStorage.setItem("aregoland_account_key", JSON.stringify({ publicKeyJwk: K.publicKeyJwk, privateKeyJwk: K.privateKeyJwk, createdAt: "2026-01-01T00:00:00.000Z" }));
await ensureAccountKeyCert({ allowTouch: false });
saveLocalSignalBundle((await initializeKeyManager(F.deviceId, { privateKeyJwk }, null)).bundle);
const devKeys = async () => { const k = await exportKeyPairAsJWK(await generateIdentityKeyPair()); return { ...k, id: await deriveDeviceIdFromJwk(k.publicKeyJwk) }; };
const A = (await devKeys()).id; const W = await devKeys(); const G = (await devKeys()).id; const C = (await devKeys()).id; const X = (await devKeys()).id;
const W2 = await devKeys();

// ── the node ─────────────────────────────────────────────────────────────────
const dir = mkdtempSync(join(tmpdir(), "node-house-view-"));
const nodeIdentity = await loadOrCreateIdentity(dir);
const store = openDaemonStore(dir);
const SPACE = "space-3510dl";
const NODE = "node-VVVVVVVVVVVVVVVVVVVVVV";
const nodeKey = { kty: "EC", crv: "P-256", x: nodeIdentity.publicKeyJwk.x, y: nodeIdentity.publicKeyJwk.y };
const house = await createHouseState({ db: store.db, identity: nodeIdentity, nodeId: NODE, spaceId: SPACE, lineage: createLineage(store.db), anchor: () => F.deviceId });

// ── the house ────────────────────────────────────────────────────────────────
const t0 = Date.now();
localStorage.setItem("aregoland_spaces", JSON.stringify([{ id: SPACE, founderId: F.deviceId, members: [{ deviceId: F.deviceId, role: "founder" }] }]));
const roles = [{ id: "r1", name: "Wache", color: "#0a0", permissions: { postNews: true } }];
const matrix = await appMatrix.createRoleMatrixGrant({ spaceId: SPACE, customRoles: roles, founderId: F.deviceId, updatedAt: t0 - 40_000 });
const gA = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: A, roles: ["admin"], now: t0 - 30_000 });
const gW = await appRoles.createRoleGrant({ spaceId: SPACE, targetDeviceId: W.id, roles: ["Wache"], now: t0 - 30_000 });
const nodeGrant = await createNodeGrant({ spaceId: SPACE, founderId: F.deviceId, nodeId: NODE, nodeKeyJwk: nodeKey, active: true });

// W's account-signed list of its second device W2 (as space-member-devices.ts signs it).
const wAcct = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const certOf = async (dev) => Buffer.from(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" },
  await crypto.subtle.importKey("jwk", dev.privateKeyJwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]),
  new TextEncoder().encode("aregoland-account-key-cert:v1:" + JSON.stringify({ kty: wAcct.publicKeyJwk.kty, crv: wAcct.publicKeyJwk.crv, x: wAcct.publicKeyJwk.x, y: wAcct.publicKeyJwk.y })))).toString("base64");
const devices = [{ deviceId: W2.id, publicKeyJwk: W2.publicKeyJwk, accountKeyCert: await certOf(W2) }];
const issuedAt = new Date(t0 - 20_000).toISOString();
const canonicalDevices = "aregoland-space-member-devices:v2:" + JSON.stringify({ spaceId: SPACE, memberId: W.id,
  devices: devices.map((d) => ({ id: d.deviceId, key: JSON.stringify({ kty: d.publicKeyJwk.kty, crv: d.publicKeyJwk.crv, x: d.publicKeyJwk.x, y: d.publicKeyJwk.y }), cert: d.accountKeyCert })), issuedAt });
const wProof = { devices, issuedAt, identityPublicKeyJwk: W.publicKeyJwk, accountKeyJwk: wAcct.publicKeyJwk, accountKeyCert: await certOf(W),
  sig: await signData({ keyType: "jwk", privateKeyJwk: wAcct.privateKeyJwk }, canonicalDevices) };

const entry = (deviceId, name, r, extra = {}) => ({ deviceId, displayName: name, role: r, roles: [r], joinedAt: new Date(t0 - 60_000).toISOString(), updatedAt: new Date(t0 - 50_000).toISOString(), ...extra });
const ch = (id, extra) => ({ id, spaceId: SPACE, name: id, isGlobal: false, readRoles: [], writeRoles: [], createdAt: "2026-10-01T00:00:00.000Z", ...extra });
const room = (id, extra) => ({ id, spaceId: SPACE, name: id, creatorId: F.deviceId, memberIds: [], channels: [], createdAt: "2026-10-01T00:00:00.000Z", ...extra });
const space = {
  id: SPACE, founderId: F.deviceId, name: "Haus", description: "Ein Haus", template: "verein", color: "#123", visibility: "private",
  customRoles: roles, roleMatrix: matrix, nodeGrants: [nodeGrant], removedMembers: [],
  members: [entry(F.deviceId, "Fritz", "founder"), entry(A, "Anton", "admin", { roleGrant: gA }), entry(W.id, "Wanda", "Wache", { roleGrant: gW, memberDevices: wProof }),
    entry(G, "Gerda", "guest"), entry(C, "Kind", "guest", { rewardAwards: [{ id: "aw-1", points: 3, taskId: "t", day: "2026-10-21" }] })],
  channels: [ch("ch-all", { isGlobal: true }), ch("ch-pub", { public: true }), ch("ch-wache", { readRoles: ["Wache"] }), ch("ch-admin", { readRoles: ["admin"] })],
  rooms: [
    room("r-open", { orgVisibility: "house_members", channels: [ch("rc-1", { readRoles: ["Wache"] })] }),
    room("r-members", { orgVisibility: "room_members", memberIds: [W.id], channels: [ch("rc-2", { isGlobal: true })] }),
    room("r-roles", { orgVisibility: "room_members", visibleRoles: ["admin"] }),
    room("r-hidden", { orgVisibility: "none" }),
    room("r-child", { parentRoomId: "r-members", orgVisibility: "room_members", memberIds: [W.id, G] }),
    // Visible parent, its mask empty: the guest named only below it stays out (the ancestor intersection).
    room("r-sub", { parentRoomId: "r-open", orgVisibility: "room_members", memberIds: [G] }),
  ],
  posts: [
    { id: "p-pub", authorId: F.deviceId, text: "Für alle", public: true, createdAt: "2026-10-20T10:00:00.000Z" },
    { id: "p-wache", authorId: F.deviceId, text: "Nur Wache", readRoles: ["Wache"], createdAt: "2026-10-20T11:00:00.000Z" },
    { id: "p-members", authorId: F.deviceId, text: "Mitglieder", createdAt: "2026-10-20T12:00:00.000Z" },
    // 4699x: a house appointment only for Wanda — the others get its stub.
    { id: "p-termin", authorId: F.deviceId, badge: "event", title: "Nur Wanda", text: "", eventDate: "2026-11-20", eventTime: "10:00",
      visibleToAll: false, people: [W.id], createdAt: "2026-10-20T13:00:00.000Z" },
  ],
  reports: [{ id: "rep-1", targetRoleId: "founder", reporterId: G, createdAt: "2026-10-21T10:00:00.000Z" }],
};
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));
ok([matrix, gA, gW, nodeGrant].every(Boolean), "setup: the founder signs matrix, role grants and the node's grant");
const taken = await house.receive({ sender: F.deviceId, message: houseStateForNode(space) });
const st = await house.current();
ok(taken.ok && !!st?.view, "setup: the node holds the founder's view of the house");

console.log("1. the same view, field by field");
for (const [who, id] of [["founder", F.deviceId], ["admin", A], ["custom-role member", W.id], ["guest", G], ["second device of a member", W2.id]]) {
  const app = buildSyncPayload(space, id);
  const node = memberViewOf(st, id);
  const diff = fieldDiff(app, node).filter((k) => k !== "childScheduleConfigs" || canon(app?.[k] ?? []) !== canon(node?.[k] ?? []));
  ok(diff.length === 0, `${who}: node and founder give the same view${diff.length ? ` (differs: ${diff.join(", ")})` : ""}`);
}
ok(memberViewOf(st, W2.id).channels.some((c) => c.id === "ch-wache") && !memberViewOf(st, G).channels.some((c) => c.id === "ch-wache"),
  "a member's second device reads its member's channels; a guest does not");
const roomsOf = (id) => memberViewOf(st, id).rooms.map((r) => r.id).sort().join();
ok(roomsOf(W.id) === "r-child,r-members,r-open" && roomsOf(G) === "r-open" && roomsOf(A) === "r-child,r-hidden,r-members,r-open,r-roles,r-sub",
  `the room views differ as they must (member ${roomsOf(W.id)} · guest ${roomsOf(G)} · admin ${roomsOf(A)})`);
ok(buildSyncPayload(space, X) === null && memberViewOf(st, X) === null, "a stranger of an unlisted house: nothing from either");
const listed = { ...space, visibility: "public" };
localStorage.setItem("aregoland_spaces", JSON.stringify([listed]));
await house.receive({ sender: F.deviceId, message: houseStateForNode({ ...listed, name: "Haus" }) });
const stListed = await house.current();
const appGuest = buildSyncPayload(listed, X);
const nodeGuest = memberViewOf(stListed, X);
ok(appGuest && nodeGuest && fieldDiff(appGuest, nodeGuest).length === 0 && nodeGuest.members.length === 0 && !("roleDelegations" in nodeGuest),
  `a stranger of a listed house: the guest fields only, the same (${fieldDiff(appGuest, nodeGuest).join(", ") || "equal"})`);

const terminIn = (id) => memberViewOf(st, id).posts.find((p) => p.id === "p-termin");
ok(terminIn(W.id)?.title === "Nur Wanda" && terminIn(W2.id)?.title === "Nur Wanda" && terminIn(F.deviceId)?.title === "Nur Wanda",
  "4699x: a hidden house appointment goes whole to its person (both devices) and its author");
ok(terminIn(A)?.hide === true && !terminIn(A)?.title && terminIn(G)?.hide === true && !("people" in (terminIn(G) ?? {})),
  "4699x: the admin and a guest get only its stub — no title, no people");

console.log("2. a child's data: the child and the founder's devices only");
const view = (id) => memberViewOf(st, id);
const ledgerIn = (v) => !!v?.members.find((m) => m.deviceId === C)?.rewardAwards;
ok(ledgerIn(view(C)) && ledgerIn(view(F.deviceId)), "the child's reward ledger goes to the child itself and to the founder's devices (its copy)");
ok(!ledgerIn(view(A)) && !ledgerIn(view(W.id)) && !ledgerIn(view(W2.id)) && !ledgerIn(view(G)), "not to the admin, a member, a member's second device, a guest");

store.close();
rmSync(dir, { recursive: true, force: true });
finish();
