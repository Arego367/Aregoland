// 3510gg — what a member's app does so the house's node can serve it
// (tester's check 3299aa, P179/P182). Measured:
//   1. joining: the own join mark lies there BEFORE the request leaves — the
//      house's node answers an invite within the very call, and its yes is
//      only taken against that mark (node-join.ts); a request that does not
//      go out takes the mark back, and an older mark of the same house comes
//      back as it was
//   2. opening a house this device holds asks once for its current state
//      (`askHouseStateOnOpen` → `/space-sync-request`, which the server hands
//      to a founder device online, else to the node); again only after
//      OPEN_ASK_EVERY_MS; never without a founder to ask
//
// Run: `npx tsx tests/node-member-asks.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
const { sendHouseJoin } = await import("../src/app/lib/house-actions.ts");
const { loadPendingRequests, savePendingRequest, askHouseStateOnOpen, OPEN_ASK_EVERY_MS } = await import("../src/app/lib/spaces-api.ts");

const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]));
const me = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), displayName: "Erna", publicKeyJwk, privateKeyJwk, createdAt: "2026-10-23T00:00:00Z", keyType: "jwk" };
localStorage.setItem("aregoland_identity", JSON.stringify(me));
const auth = { signingKey: getSigningKey(me), publicKeyJwk };
const SPACE = "space-3510gg";
const FOUNDER = "AC-FFFF-FFFF-FFFF-FFFF-FFFF-FFFF";

let markAtRequest = null;
let answer = { ok: true, status: 200, body: {} };
globalThis.fetch = async (url) => {
  if (String(url).endsWith("/join-request")) {
    markAtRequest = loadPendingRequests().find((r) => r.space_id === SPACE) ?? null;
    return { ok: answer.ok, status: answer.status, json: async () => answer.body };
  }
  return { ok: true, status: 200, json: async () => ({}) };
};
const join = () => sendHouseJoin(me, auth, { spaceId: SPACE, spaceName: "Knoten2", founderId: FOUNDER, user_name: "Erna", name_kind: "displayName", inviteCode: "ABCD-EFGH" });

console.log("1. joining");
const r1 = await join();
ok(r1.ok && markAtRequest?.gruender_id === FOUNDER && markAtRequest.join_name === "Erna", "the mark lies there when the request leaves (founder and name in it)");
ok(loadPendingRequests().some((r) => r.space_id === SPACE), "and stays after a request that went out");
localStorage.removeItem("aregoland_pending_join_requests");
answer = { ok: false, status: 500, body: {} };
const r2 = await join();
ok(!r2.ok && markAtRequest?.space_id === SPACE && !loadPendingRequests().some((r) => r.space_id === SPACE), "a request that does not go out takes the mark back");
savePendingRequest({ space_id: SPACE, space_name: "Knoten2", gruender_id: FOUNDER, sent_at: "2026-10-20T10:00:00.000Z" });
await join();
ok(loadPendingRequests().find((r) => r.space_id === SPACE)?.sent_at === "2026-10-20T10:00:00.000Z", "an older mark of the same house comes back as it was");

console.log("2. opening a house");
const asked = [];
const ask = async (spaceId, founderId) => { asked.push([spaceId, founderId]); return true; };
const T = 1_000_000_000;
ok(askHouseStateOnOpen("house-a", FOUNDER, T, ask) && asked.length === 1 && asked[0][1] === FOUNDER, "the first opening asks the founder side");
ok(!askHouseStateOnOpen("house-a", FOUNDER, T + 60_000, ask) && asked.length === 1, "opened again a minute later → not again");
ok(askHouseStateOnOpen("house-b", FOUNDER, T + 60_000, ask) && asked.length === 2, "another house asks for itself");
ok(askHouseStateOnOpen("house-a", FOUNDER, T + OPEN_ASK_EVERY_MS, ask) && asked.length === 3, `after ${OPEN_ASK_EVERY_MS / 60000} min → asks again`);
ok(!askHouseStateOnOpen("house-c", undefined, T, ask) && asked.length === 3, "no founder known → nothing asked");

finish();
