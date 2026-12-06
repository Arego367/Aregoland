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
//   3. 5922 (6:P10): an ask that did not go out does not hold the gate; coming
//      back (`askHouseStateOnReturn`) asks past the open gate, at most once per
//      RETURN_ASK_GAP_MS; back online every house's next opening asks again
//      (`forgetHouseOpenAsks`) — a chat deleted while away went only on reload
//
// Run: `npx tsx tests/node-member-asks.smoke.mjs`.

const env = await import("./olm-test-env.mjs");
const { ok, finish } = env;

const { exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const { getSigningKey } = await import("../src/app/auth/identity.ts");
const { sendHouseJoin } = await import("../src/app/lib/house-actions.ts");
const { loadPendingRequests, savePendingRequest, askHouseStateOnOpen, OPEN_ASK_EVERY_MS, askHouseStateOnReturn, RETURN_ASK_GAP_MS, RETURN_ASK_RETRY_MS, forgetHouseOpenAsks, RETURN_ANSWER_WAIT_MS, noteHouseStateArrived, returnAskAnswered } = await import("../src/app/lib/spaces-api.ts");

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

console.log("3. coming back (5922)");
const tick = () => new Promise((r) => setTimeout(r, 0));
const lost = [];
const askLost = async (spaceId, founderId) => { lost.push([spaceId, founderId]); return false; };
ok(askHouseStateOnOpen("house-d", FOUNDER, T, askLost) && lost.length === 1, "opened while offline: the ask is tried");
await tick();
ok(askHouseStateOnOpen("house-d", FOUNDER, T + 10_000, ask) && asked.length === 4, "an ask that did not go out does not hold the gate");
const thrown = async () => { throw new Error("net"); };
ok(askHouseStateOnOpen("house-e", FOUNDER, T, thrown), "a throwing ask is tried");
await tick();
ok(askHouseStateOnOpen("house-e", FOUNDER, T + 10_000, ask) && asked.length === 5, "and a throwing ask does not hold the gate either");
await tick();
ok(!askHouseStateOnOpen("house-d", FOUNDER, T + 20_000, ask) && asked.length === 5, "a taken ask holds the open gate");
ok(askHouseStateOnReturn("house-d", FOUNDER, T + 20_000, ask) && asked.length === 6, "back online: the open house asks at once, past the open gate");
noteHouseStateArrived("house-d", T + 21_000); // answered (5976: an unanswered ask holds no gap)
ok(!askHouseStateOnReturn("house-d", FOUNDER, T + 20_000 + RETURN_ASK_GAP_MS - 1, ask) && asked.length === 6, "a flapping line does not ask again within the return gap");
ok(askHouseStateOnReturn("house-d", FOUNDER, T + 20_000 + RETURN_ASK_GAP_MS, ask) && asked.length === 7, "after the return gap it asks again");
ok(!askHouseStateOnReturn("house-x", undefined, T, ask) && asked.length === 7, "coming back without a founder asks nothing");
ok(!askHouseStateOnOpen("house-b", FOUNDER, T + 120_000, ask) && asked.length === 7, "house-b's open gate still holds");
forgetHouseOpenAsks();
ok(askHouseStateOnOpen("house-b", FOUNDER, T + 120_000, ask) && asked.length === 8, "back online, the next opening of any house asks again");
const before = asked.length;
ok(askHouseStateOnReturn("house-f", FOUNDER, T, askLost), "back online before the session: the return ask is tried");
await tick();
ok(askHouseStateOnReturn("house-f", FOUNDER, T + RETURN_ASK_RETRY_MS[0], ask) && asked.length === before + 1, "a return ask that did not go out frees the gap — the retry goes out");
await tick();
ok(!askHouseStateOnReturn("house-f", FOUNDER, T + RETURN_ASK_RETRY_MS[0] + RETURN_ANSWER_WAIT_MS - 1, ask) && asked.length === before + 1, "a taken return ask holds the gap while its answer may still come");
// 5976 (6:P10 third return): taken is not answered — the answer went to an inbox line still down.
ok(askHouseStateOnReturn("house-f", FOUNDER, T + RETURN_ASK_RETRY_MS[1], ask) && asked.length === before + 2, "a taken ask whose answer never came does not hold the gap — the retry goes out");
await tick();
noteHouseStateArrived("house-f", T + RETURN_ASK_RETRY_MS[1] + 1_000);
ok(!askHouseStateOnReturn("house-f", FOUNDER, T + RETURN_ASK_RETRY_MS[1] + RETURN_ANSWER_WAIT_MS + 1, ask) && asked.length === before + 2, "an answered return ask holds the gap");
ok(returnAskAnswered("house-f", T) && !returnAskAnswered("house-f", T + RETURN_ASK_RETRY_MS[1] + 2_000) && !returnAskAnswered("house-g", T), "the return is answered only by a state that arrived after it began");
ok(RETURN_ASK_RETRY_MS[RETURN_ASK_RETRY_MS.length - 1] >= 60_000, "the retries reach past the inbox line's longest backoff (60 s)");
const { readFileSync } = await import("node:fs");
const screen = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
ok(/for \(const ms of RETURN_ASK_RETRY_MS\) timers\.push\(setTimeout\(retry, ms\)\)/.test(screen) && /!returnAskAnswered\(h\.id, since\)/.test(screen), "the house screen retries the return ask until it is answered");
ok(/addEventListener\(INBOX_LINE_OPEN_EVENT, askNow\)/.test(screen), "the house screen asks again when the inbox line is open again");
const inbox = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
ok(/window\.addEventListener\('online', onOnline\)/.test(inbox) && /const onOnline = \(\) => \{[\s\S]{0,400}reconnectAttempt = 0;\s*connect\(\);/.test(inbox), "the inbox line comes up at once when the device is back online (5976)");
ok(/dispatchEvent\(new Event\(INBOX_LINE_OPEN_EVENT\)\)/.test(inbox), "the inbox line says when it is open");
ok(/noteHouseStateArrived\(msg\.space_id\)/.test(inbox), "an arriving house state is noted for the return ask");
ok(/addEventListener\("online", onOnline\)/.test(screen) && /const onOnline = \(\) => \{\s*forgetHouseOpenAsks\(\);\s*askNow\(\);/.test(screen),
  "the house screen asks again when the device comes back online");
ok(/if \(metaLineDown\) \{ metaWasDownRef\.current = true; return; \}[\s\S]{0,200}askHouseStateOnReturn\(/.test(screen),
  "and when the open house's meta line is up again after it was down");

finish();
