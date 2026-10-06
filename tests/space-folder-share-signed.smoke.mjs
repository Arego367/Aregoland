// 2957 — the folder restriction of the house cloud as a FOUNDER-SIGNED policy.
//
// THE FINDING. Whether a folder is restricted was only a per-device marker
// (`space-cloud-folder-share-policy.ts`). It was also the GATE of key
// forwarding: a device without the marker — or the setting device after
// losing it — treated the restricted folder as open and forwarded its key on
// catch-up / join redistribution.
//
// WHAT IS MEASURED:
//   S. Signing: the founder signs; tampering, another founder, a non-founder
//      and a forged founder id all fail the check.
//   M. Merge: only signed by the resolved founder AND newer per folder.
//   G. Gate: with the signed restriction and NO local marker, the key is not
//      forwarded to members outside the policy; role/person in the policy
//      pass; the marker can only restrict further (fail-closed); a newer signed
//      lift opens again.
//   P. Publication: the founder's marker becomes the signed policy, clearing
//      the marker publishes the lift, a non-founder publishes nothing, the
//      sweep signs markers from before; a lost marker lifts nothing.
//
// Runs as:  npx tsx tests/space-folder-share-signed.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* already set */ }
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
if (!globalThis.atob) globalThis.atob = (b) => Buffer.from(b, "base64").toString("binary");
if (!globalThis.btoa) globalThis.btoa = (b) => Buffer.from(b, "binary").toString("base64");

const P = await import("../src/app/lib/space-cloud-folder-share-policy.ts");
const { loadSpaces } = await import("../src/app/lib/spaces-domain.ts");
const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert } = await import("../src/app/lib/account-key-cert.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

async function newIdentity() {
  const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const deviceId = await deriveDeviceIdFromJwk(idPub);
  const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  return { deviceId, idPub, idPriv, acctPub, acctPriv };
}
async function actAs(id) {
  store.set("aregoland_identity", JSON.stringify({
    deviceId: id.deviceId, publicKeyJwk: id.idPub, privateKeyJwk: id.idPriv, keyType: "jwk",
    displayName: "T", createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.set("aregoland_account_key", JSON.stringify({
    publicKeyJwk: id.acctPub, privateKeyJwk: id.acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
  }));
  store.delete("aregoland_account_key_cert");
  if (!(await ensureAccountKeyCert({ allowTouch: false }))) throw new Error("cert-setup-failed");
}

const SPACE = "space-2957-folder";
const FOLDER = "folder-1";
const F = await newIdentity();
const M = await newIdentity();
const ALLOWED = "AC-ALLOWED";
const OUTSIDER = "AC-OUTSIDER";
const ADMIN = "AC-ADMIN";

function setSpace(patch = {}) {
  const space = {
    id: SPACE, name: "H", description: "", template: "community", color: "x",
    founderId: F.deviceId, createdAt: "2026-01-01T00:00:00.000Z",
    members: [
      { deviceId: F.deviceId, displayName: "F", role: "founder", roles: ["founder"] },
      { deviceId: M.deviceId, displayName: "M", role: "guest", roles: ["guest"] },
      { deviceId: ALLOWED, displayName: "A", role: "guest", roles: ["guest"] },
      { deviceId: OUTSIDER, displayName: "O", role: "guest", roles: ["guest"] },
      { deviceId: ADMIN, displayName: "Ad", role: "admin", roles: ["admin"] },
    ],
    posts: [], channels: [], rooms: [], reports: [], customRoles: [],
    ...patch,
  };
  store.set("aregoland_spaces", JSON.stringify([space]));
}
const stored = () => loadSpaces().find((s) => s.id === SPACE)?.folderSharePolicies ?? [];
const NOW = Date.now();

// ── S. Signing ──────────────────────────────────────────────────────────────
console.log("── signing ──");
await actAs(F);
const restricted = await P.createSignedFolderSharePolicy({
  spaceId: SPACE, folderId: FOLDER, founderId: F.deviceId, mode: "restricted",
  roles: ["admin", "admin"], memberDeviceIds: [ALLOWED], issuedAt: NOW - 5000,
});
ok(!!restricted && restricted.roles.length === 1, "S0 the founder's policy exists (roles deduplicated)");
const expect = { spaceId: SPACE, founderId: F.deviceId };
ok(await P.verifySignedFolderSharePolicy(restricted, expect) === true, "S1 founder-signed policy verifies");
ok(await P.verifySignedFolderSharePolicy({ ...restricted, member_device_ids: [ALLOWED, OUTSIDER].sort() }, expect) === false,
  "S2 widened person list → signature fails");
ok(await P.verifySignedFolderSharePolicy({ ...restricted, mode: "all", roles: [], member_device_ids: [] }, expect) === false,
  "S3 flipped to 'all' → signature fails");
ok(await P.verifySignedFolderSharePolicy(restricted, { spaceId: SPACE, founderId: M.deviceId }) === false,
  "S4 checked against another founder → fails");
ok(await P.verifySignedFolderSharePolicy({ ...restricted, folder_id: "folder-2" }, expect) === false,
  "S5 moved to another folder → fails");
await actAs(M);
ok(await P.createSignedFolderSharePolicy({ spaceId: SPACE, folderId: FOLDER, founderId: F.deviceId, mode: "all" }) === null,
  "S6 a non-founder cannot create a policy for the founder");
const forgedByM = await P.createSignedFolderSharePolicy({ spaceId: SPACE, folderId: FOLDER, founderId: M.deviceId, mode: "all", issuedAt: NOW - 1000 });
ok(await P.verifySignedFolderSharePolicy({ ...forgedByM, founder_id: F.deviceId }, expect) === false,
  "S7 M's own signature with F's founder id → fails");
ok(await P.verifySignedFolderSharePolicy({ ...restricted, issued_at: NOW + 60 * 60 * 1000 }, expect) === false,
  "S8 far-future stamp → fails");

// ── M. Merge ────────────────────────────────────────────────────────────────
console.log("\n── merge ──");
await actAs(F);
const lift = await P.createSignedFolderSharePolicy({
  spaceId: SPACE, folderId: FOLDER, founderId: F.deviceId, mode: "all", previousIssuedAt: restricted.issued_at, issuedAt: NOW - 4000,
});
{
  const acc = await P.verifyIncomingFolderSharePolicies({ spaceId: SPACE, founderId: F.deviceId, local: [], incoming: [restricted] });
  ok(acc.length === 1 && acc[0] === restricted, "M1 signed policy accepted into an empty house");
  const replay = await P.verifyIncomingFolderSharePolicies({ spaceId: SPACE, founderId: F.deviceId, local: [lift], incoming: [restricted] });
  ok(replay.length === 0, "M2 an older policy (replay) does not replace a newer local one");
  const same = await P.verifyIncomingFolderSharePolicies({ spaceId: SPACE, founderId: F.deviceId, local: [restricted], incoming: [restricted] });
  ok(same.length === 0, "M3 the same stamp is not newer");
  const newer = await P.verifyIncomingFolderSharePolicies({ spaceId: SPACE, founderId: F.deviceId, local: [restricted], incoming: [lift] });
  ok(newer.length === 1 && newer[0] === lift, "M4 a newer signed lift is accepted");
  const forged = await P.verifyIncomingFolderSharePolicies({
    spaceId: SPACE, founderId: F.deviceId, local: [restricted],
    incoming: [{ ...forgedByM, founder_id: F.deviceId }],
  });
  ok(forged.length === 0, "M5 a member's forged lift is rejected");
  const wrongFounder = await P.verifyIncomingFolderSharePolicies({ spaceId: SPACE, founderId: M.deviceId, local: [], incoming: [restricted] });
  ok(wrongFounder.length === 0, "M6 not signed by the resolved founder → rejected");
  const combined = P.combineFolderSharePolicies([restricted], [lift], SPACE);
  ok(combined.length === 1 && combined[0] === lift, "M7 combine keeps the newest per folder");
  ok((await P.verifyIncomingFolderSharePolicies({ spaceId: SPACE, founderId: F.deviceId, local: [], incoming: "junk" })).length === 0,
    "M8 malformed field → nothing");
}

// ── G. Gate ─────────────────────────────────────────────────────────────────
console.log("\n── gate ──");
{
  setSpace({ folderSharePolicies: [restricted] });
  ok(P.loadFolderSharePolicy(SPACE, FOLDER) === null, "G0 no local marker on this device");
  ok(P.folderRestrictedForForwarding(SPACE, FOLDER) === true, "G1 restricted by the signed policy alone (join redistribution skips it)");
  ok(P.folderKeyForwardAllowed(SPACE, FOLDER, OUTSIDER, ["guest"]) === false, "G2 outsider gets no key — the finding");
  ok(P.folderKeyForwardAllowed(SPACE, FOLDER, ALLOWED, ["guest"]) === true, "G3 person in the policy gets it");
  ok(P.folderKeyForwardAllowed(SPACE, FOLDER, ADMIN, ["admin"]) === true, "G4 role in the policy gets it");
  ok(P.folderKeyForwardAllowed(SPACE, "other-folder", OUTSIDER, ["guest"]) === true, "G5 another folder is not affected");
  // Marker admits the outsider, the signed policy does not → still refused.
  store.set(`aregoland_space_folder_share:${SPACE}:${FOLDER}`, JSON.stringify({
    mode: "restricted", roles: [], memberDeviceIds: [OUTSIDER], keyId: "k", setAt: new Date().toISOString(),
  }));
  ok(P.folderKeyForwardAllowed(SPACE, FOLDER, OUTSIDER, ["guest"]) === false, "G6 a marker cannot widen the signed restriction");
  ok(P.folderKeyForwardAllowed(SPACE, FOLDER, ALLOWED, ["guest"]) === false, "G7 and it can restrict further (fail-closed)");
  store.delete(`aregoland_space_folder_share:${SPACE}:${FOLDER}`);
  setSpace({ folderSharePolicies: [restricted, lift] });
  ok(P.folderKeyForwardAllowed(SPACE, FOLDER, OUTSIDER, ["guest"]) === true && !P.folderRestrictedForForwarding(SPACE, FOLDER),
    "G8 a newer signed lift opens the folder again");
}

// ── P. Publication ──────────────────────────────────────────────────────────
console.log("\n── publication ──");
{
  setSpace();
  await actAs(F);
  P.saveFolderSharePolicy(SPACE, FOLDER, {
    mode: "restricted", roles: ["admin"], memberDeviceIds: [ALLOWED], keyId: "k1", setAt: new Date().toISOString(),
  });
  const pub = await P.publishFolderSharePolicy(SPACE, FOLDER);
  const s1 = stored();
  ok(!!pub && s1.length === 1 && s1[0].mode === "restricted" && s1[0].member_device_ids[0] === ALLOWED,
    "P1 the founder's marker became the signed house policy");
  ok(await P.verifySignedFolderSharePolicy(s1[0], { spaceId: SPACE, founderId: F.deviceId }), "P2 and it verifies");
  const again = await P.publishFolderSharePolicy(SPACE, FOLDER);
  ok(again?.issued_at === s1[0].issued_at && stored().length === 1, "P3 publishing again is idempotent");
  // Marker lost (storage gone) — the signed restriction must stay.
  store.delete(`aregoland_space_folder_share:${SPACE}:${FOLDER}`);
  await P.publishFolderSharePoliciesForSpace(SPACE);
  ok(stored()[0].mode === "restricted", "P4 the sweep never lifts a restriction whose marker is gone");
  ok(P.folderKeyForwardAllowed(SPACE, FOLDER, OUTSIDER, ["guest"]) === false, "P5 setting device without marker still refuses the outsider");
  // Deliberate lift via the dialog path (clear) → signed 'all'.
  P.clearFolderSharePolicy(SPACE, FOLDER);
  const lifted = await P.publishFolderSharePolicy(SPACE, FOLDER);
  ok(lifted?.mode === "all" && stored()[0].mode === "all" && stored()[0].issued_at > s1[0].issued_at,
    "P6 clearing the marker publishes a newer signed lift");
  // Non-founder publishes nothing.
  setSpace();
  await actAs(M);
  P.saveFolderSharePolicy(SPACE, "folder-m", {
    mode: "restricted", roles: [], memberDeviceIds: [ALLOWED], keyId: "k", setAt: new Date().toISOString(),
  });
  ok(await P.publishFolderSharePolicy(SPACE, "folder-m") === null && stored().length === 0,
    "P7 a non-founder device signs nothing (its marker stays its local gate)");
  ok(P.folderKeyForwardAllowed(SPACE, "folder-m", OUTSIDER, ["guest"]) === false, "P8 … and that marker still gates");
  // Sweep: a marker from before 2957 on the founder's device gets signed.
  store.delete("aregoland_space_folder_share:" + SPACE + ":folder-m");
  setSpace();
  store.set(`aregoland_space_folder_share:${SPACE}:folder-old`, JSON.stringify({
    mode: "restricted", roles: ["admin"], memberDeviceIds: [], keyId: "k0", setAt: "2026-01-01T00:00:00.000Z",
  }));
  await actAs(F);
  await P.publishFolderSharePoliciesForSpace(SPACE);
  const s2 = stored();
  ok(s2.length === 1 && s2[0].folder_id === "folder-old" && s2[0].mode === "restricted", "P9 the sweep signs an old marker");
}

console.log(failed === 0 ? "\nAll checks passed." : `\n${failed} check(s) failed.`);
process.exit(failed === 0 ? 0 : 1);
