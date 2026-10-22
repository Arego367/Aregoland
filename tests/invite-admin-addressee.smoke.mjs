// 3510en (CEO 3510em) — an admin's invite code names the house's founder as
// its addressee (src/app/lib/house-actions.ts `issueHouseInvite`; the
// server's half in signaling-server/invite-admin-addressee.smoke.mjs).
//
// Measured with the app's own functions:
//   1. an admin's code: signed by the admin, addressed to the founder, sealing
//      the founder's own key and no founder name; a founder's code unchanged
//   2. the joiner redeeming it learns the founder's key and asks the founder
//   3. THE WRONG ANCHOR: the joiner's first house sync is taken from the
//      founder and anchors him — one from the admin is refused (before, the
//      admin was the device asked and so the copy's founder)
//
// Run: `npx tsx tests/invite-admin-addressee.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { issueHouseInvite, lookupHouseInvite } = await import("../src/app/lib/house-actions.ts");
const { decryptStringWithCode } = await import("../src/app/lib/short-code-crypto.ts");
const { getLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");
const { setSessionToken } = await import("../src/app/auth/session-token.ts");
const { admitSpaceSync } = await import("../src/app/lib/space-sync-admission.ts");

const device = async (name) => {
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]));
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: name, publicKeyJwk, privateKeyJwk, createdAt: "2026-10-22T00:00:00Z", keyType: "jwk" };
};
const F = await device("Fritz");
const A = await device("Anna");
const J = await device("Jule");
const SPACE = "space-3510en";
const space = { id: SPACE, name: "Haus Sonne", founderId: F.deviceId, joinIdentityRequirement: "displayName",
  members: [
    { deviceId: F.deviceId, displayName: "Fritz", role: "founder", signalBundle: { publicKeyJwk: F.publicKeyJwk, bundle: { v: 1, deviceId: F.deviceId } } },
    { deviceId: A.deviceId, displayName: "Anna", role: "admin" },
  ], channels: [], rooms: [] };
localStorage.setItem("aregoland_spaces", JSON.stringify([space]));

const posted = [];
let lookupAnswer = null;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (u.endsWith("/invite") && init?.method === "POST") {
    const b = JSON.parse(init.body);
    posted.push(b);
    return { ok: true, status: 200, json: async () => ({ ok: true, code: b.code }) };
  }
  if (u.includes("/invite/")) return { ok: true, status: 200, json: async () => lookupAnswer };
  return { ok: true, status: 200, json: async () => ({}) };
};
const opened = async (b) => JSON.parse(await decryptStringWithCode(b.code, b.sealed));

console.log("1. the admin's code");
localStorage.setItem("aregoland_identity", JSON.stringify(A));
const r = await issueHouseInvite(A, space, "guest", null);
const bA = posted.at(-1);
ok(r.ok && bA.founderId === A.deviceId && bA.addresseeId === F.deviceId, "signed by the admin, addressed to the founder");
const sA = await opened(bA);
ok(sA.founderKey?.x === F.publicKeyJwk.x && sA.founderName === "", "it seals the founder's own key and no founder name");
localStorage.setItem("aregoland_identity", JSON.stringify(F));
await issueHouseInvite(F, space, "guest", null);
const bF = posted.at(-1);
ok(bF.founderId === F.deviceId && !("addresseeId" in bF) && (await opened(bF)).founderKey?.x === F.publicKeyJwk.x, "the founder's own code is as before");

console.log("2. the joiner");
localStorage.setItem("aregoland_identity", JSON.stringify(J));
localStorage.setItem("aregoland_spaces", "[]");
setSessionToken("t".repeat(32));
lookupAnswer = { spaceId: SPACE, founderId: F.deviceId, joinIdentity: "displayName", sealed: bA.sealed };
const inv = await lookupHouseInvite(bA.code);
ok(inv.ok && inv.invite.founderId === F.deviceId && inv.invite.spaceName === "Haus Sonne", "the code opens the house and names the founder");
ok(getLearnedIdentityKey(F.deviceId)?.x === F.publicKeyJwk.x, "the joiner learns the founder's key (its name is sealed for him)");

console.log("3. the anchor");
const first = (sender) => admitSpaceSync({ spaceId: SPACE, senderDeviceId: sender, myDeviceId: J.deviceId, myAccountKeyJwk: null,
  localSpace: undefined, incomingMembers: space.members, hasOwnJoinIntent: true, ownJoinFounderId: inv.invite.founderId });
const fromAdmin = await first(A.deviceId);
ok(!fromAdmin.ok, `a first sync from the admin is refused (${fromAdmin.reason})`);
const fromFounder = await first(F.deviceId);
ok(fromFounder.ok && fromFounder.anchoredFounderId === F.deviceId, "one from the founder is taken and anchors him");

finish();
