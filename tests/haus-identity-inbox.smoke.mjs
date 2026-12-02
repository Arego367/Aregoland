// 3301 (H3) — one inbox, several identities: the inbox handler runs as the
// identity a frame is for.
//
// `handleMessage` is cut out of the listener (`use-inbox-listener.ts`) and
// DRIVEN twice: as the line's own instance and as a further identity's
// instance (profile P, fed by `registerIdentityInbox`).
//
//   1. The line's instance hands a frame tagged for another identity to the
//      router — with the attested sender — and touches nothing else.
//   2. P's instance never runs a page-only branch (login, contact share and
//      reverse, child, guardian, device): nothing is touched.
//   3. P's instance runs the Haus branches as P: a join wake pulls P's
//      waiting answers; the router is never asked again.
//   4. P's AL-ID change is asked of the server AS P and lands on P's record —
//      the page's AL-ID is not touched; P's end never wipes the account.
//   5. The P2P handlers answer a pair room as the own identity on its side.
//
// Runs as:  npx tsx tests/haus-identity-inbox.smoke.mjs

import { cut, drive, spy, settle } from "./harness/source-reader.mjs";

const ls = new Map();
globalThis.localStorage = {
  getItem: (k) => (ls.has(k) ? ls.get(k) : null),
  setItem: (k, v) => ls.set(k, String(v)),
  removeItem: (k) => ls.delete(k),
  clear: () => ls.clear(),
  key: (i) => Array.from(ls.keys())[i] ?? null,
  get length() { return ls.size; },
};
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const LISTENER = "src/app/hooks/use-inbox-listener.ts";
const { IDENTITY_INBOX_TYPES } = await import("../src/app/lib/identities/inbox-identities.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };

const handler = cut(LISTENER, "handleMessage");
ok(!!handler.node, "stage: handleMessage is cut out of the listener");

const P = { deviceId: "AC-PROFILE-P", publicKeyJwk: { kty: "EC" }, privateKeyJwk: { kty: "EC", d: "x" }, displayName: "Pia" };
const PAGE = { deviceId: "AC-PAGE", publicKeyJwk: { kty: "EC" }, privateKeyJwk: { kty: "EC", d: "y" }, displayName: "Anna" };
const ws = { send() {}, close() {} };

function instance({ lineOwner, identity, furtherId, truth = { status: "ok", fsk: 18, alId: "AL-P-NEW" }, routed = false }) {
  const log = [];
  const scope = {
    lineOwner, furtherId, identity,
    IDENTITY_INBOX_TYPES,
    admitInboxMessage: () => ({ pass: true }),
    routeIdentityFrame: spy("routeIdentityFrame", () => routed, log),
    askAccountTruth: spy("askAccountTruth", async () => truth, log),
    updateIdentity: spy("updateIdentity", () => true, log),
    saveAlId: spy("saveAlId", () => {}, log),
    bestaetigeKontoEnde: spy("bestaetigeKontoEnde", async () => {}, log),
    pullJoinResponses: spy("pullJoinResponses", () => {}, log),
    loadPendingRequests: () => [{ space_id: "space-P", gruender_id: "AC-F" }],
    hasSpaceJoinWish: () => false,
  };
  const run = drive(handler.text, scope, { log, name: LISTENER });
  return {
    log,
    async feed(frame, auth) {
      log.length = 0;
      run.value(ws, { data: JSON.stringify(frame) }, auth);
      await settle();
      return log;
    },
  };
}
const calls = (log) => log.filter((e) => e.call).map((e) => e.name.split(/[.(]/)[0]);
const IGNORE = new Set(["lineOwner", "furtherId", "identity", "IDENTITY_INBOX_TYPES", "admitInboxMessage", "JSON", "msg"]);
const moved = (log) => [...new Set(log.map((e) => e.name.split(/[.(]/)[0]).filter((n) => !IGNORE.has(n)))];

// 1.
{
  const line = instance({ lineOwner: true, identity: PAGE, furtherId: null, routed: true });
  const auth = { senderDeviceId: "AC-SENDER" };
  const log = await line.feed({ type: "space_sync_enc", space_id: "space-P", for_identity: P.deviceId }, auth);
  const r = log.find((e) => e.name === "routeIdentityFrame" && e.call);
  ok(!!r && r.args[2] === PAGE.deviceId && r.args[3] === auth, "1: the line hands it to the router, with the attested sender");
  ok(moved(log).every((n) => n === "routeIdentityFrame"), `1: and touches nothing else (touched: ${moved(log).join(", ") || "nothing"})`);
}

const p = instance({ lineOwner: false, identity: P, furtherId: "profile-P" });

// 2.
for (const type of ["auth_ok", "contact_share", "contact_reverse", "child_linked", "guardian_relay_ack", "device_revoked", "presence_update", "support_reply"]) {
  const log = await p.feed({ type, session_token: "t", space_id: "space-P" });
  ok(calls(log).length === 0 && moved(log).length === 0, `2: P's instance runs no ${type} branch (touched: ${moved(log).join(", ") || "nothing"})`);
}

// 3.
{
  const log = await p.feed({ type: "join_response", space_id: "space-P" });
  ok(calls(log).includes("pullJoinResponses"), "3: a join wake for P pulls P's waiting answers");
  ok(!calls(log).includes("routeIdentityFrame"), "3: P's instance does not route again");
  // 3301 (H4d): plus the 1:1 start under the identity — a request to it, a pairing answering it.
  // 2826m: and the knock on its pair room with someone it has not opened.
  // 5725: and a house's time block on it, set or lifted (a wake-up).
  ok(Array.from(IDENTITY_INBOX_TYPES).every((t) => typeof t === "string" && (/^(space_|node_wishes|node_report|node_olm_from|join_|soft_block_(set|revoked)$)/.test(t) || t === "contact_request" || t === "sym_pairing" || t === "pair_knock")),
    "3: the identity runs Haus frame types and its own 1:1 start only");
}

// 4.
{
  const log = await p.feed({ type: "al_id_changed", al_id: "AL-SOMETHING" });
  const ask = log.find((e) => e.name === "askAccountTruth" && e.call);
  ok(ask?.args[0] === P, "4: the AL-ID is asked of the server as P");
  const up = log.find((e) => e.name === "updateIdentity" && e.call);
  ok(up?.args[0] === "profile-P" && up?.args[1]?.alId === "AL-P-NEW", "4: it lands on P's record");
  ok(!calls(log).includes("saveAlId"), "4: the page's AL-ID is not touched");
  localStorage.setItem("aregoland_identity_keys_profile-P", "{}");
  localStorage.setItem("aregoland_identity", JSON.stringify(PAGE));
  const gone = instance({ lineOwner: false, identity: P, furtherId: "profile-P", truth: { status: "deleted" } });
  const log2 = await gone.feed({ type: "account_deleted" });
  await new Promise((r) => setTimeout(r, 200));
  ok(calls(log2).includes("askAccountTruth") && !calls(log2).includes("bestaetigeKontoEnde"),
    "4: P's end is asked as P and never ends the account");
  ok(localStorage.getItem("aregoland_identity_keys_profile-P") === null && localStorage.getItem("aregoland_identity") !== null,
    "4: P's local half goes, the page's identity stays");
}

// 5. The P2P side: a frame that came over a pair room is answered as the own
//    identity on this side of the room (`ownIdentityForRoom`).
{
  const { ownIdentityForRoom } = await import("../src/app/lib/identities/haus-identity.ts");
  const { writeIdentityKeys } = await import("../src/app/lib/identities/keys.ts");
  localStorage.setItem("aregoland_identity", JSON.stringify(PAGE));
  writeIdentityKeys({ identityId: "profile-Q", deviceId: "AC-PROFILE-Q", publicKeyJwk: { kty: "EC" }, privateKeyJwk: { kty: "EC", d: "z" },
    eudiHash: "h", profileRoot: "AC-PROFILE-Q", accountSecret: null });
  ok(ownIdentityForRoom(`${PAGE.deviceId}:AC-PEER`)?.deviceId === PAGE.deviceId, "5: a room of the page is answered as the page");
  ok(ownIdentityForRoom("AC-PEER:AC-PROFILE-Q")?.deviceId === "AC-PROFILE-Q", "5: a room of the profile is answered as the profile");
  ok(ownIdentityForRoom("AC-PEER:AC-OTHER")?.deviceId === PAGE.deviceId && ownIdentityForRoom("group-x")?.deviceId === PAGE.deviceId,
    "5: a room that names no own identity stays the page's, as before");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
