// 5925 — an open join dialog keeps the „Beitritts-Angaben" it opened with.
//
// WHAT WAS BROKEN (tester at 4011av, card 6 P197 neighbourhood, dev e6de86db).
// The dialog snapshots the house's requirement when it opens. The founder
// switched to „Nichts" while it stood open; the dialog still said „Dieses Haus
// möchte deinen Anzeigenamen sehen." — and `submitPendingJoin` sealed the
// display name for the founder (and the house's node) from that snapshot. The
// request handed over more than the house asked.
//
// WHAT IS MEASURED HERE (the function itself, cut out of SpacesScreen.tsx and
// driven — not its wording):
//   A. shown „Anzeigename", house now „Nichts" → nothing is bound, sealed or
//      sent; the dialog takes the new requirement and says why.
//   B. shown „Nichts", house „Nichts" → the request goes with no name.
//   C. no fresh answer (offline, house unknown to the server) → the dialog's
//      requirement holds, the send goes on as before (the request fails on
//      its own when offline).
//   D. shown „Anzeigename", house „Anzeigename" → the name goes.
//   E. the read itself: session token in the header, only the three values,
//      no token → no request, a refusal or a throw → null.
//   F. 6007: the read teaches the listed founder's key — a joiner from
//      „Häuser entdecken" never met the founder live, `sealFor` had no key and
//      the request went out nameless („Unbekannt" at the founder). Learned only
//      when the key's fingerprint is the named founder id; the read happens
//      before anything is sealed.
//
// Runs as:  npx tsx tests/join-identity-fresh.smoke.mjs

import { cut, drive, settle } from "./harness/source-reader.mjs";

// The read goes through `apiUrl` — the page's own origin in a browser.
globalThis.window ??= { location: { origin: "https://app.test", protocol: "https:", host: "app.test" }, dispatchEvent: () => true, addEventListener() {}, removeEventListener() {} };
// 6007: the learned key store keeps its rows in localStorage.
if (!globalThis.localStorage) {
  const m = new Map();
  globalThis.localStorage = { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, clear: () => m.clear(), key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } };
}
import ts from "typescript";

let failed = 0;
const ok = (c, m) => { if (c) console.log(`  ok  ${m}`); else { failed++; console.error(`  XX  ${m}`); } };

const SCREEN = "src/app/components/SpacesScreen.tsx";
const { text } = cut(SCREEN, (n) =>
  ts.isArrowFunction(n)
  && ts.isCallExpression(n.parent) && n.parent.expression.getText() === "useCallback"
  && ts.isVariableDeclaration(n.parent.parent) && n.parent.parent.name.getText() === "submitPendingJoin");
ok(text.length > 0, "submitPendingJoin is found in SpacesScreen.tsx");

const ha = await import("../src/app/lib/house-actions.ts");

/** One drive of submitPendingJoin: `shown` = the dialog's requirement, `fresh` = what the server says now. */
async function run(shown, fresh) {
  const calls = [];
  const rec = (name, ret) => (...args) => { calls.push({ name, args }); return typeof ret === "function" ? ret(...args) : ret; };
  let pending = { spaceId: "space-1", spaceName: "Haus", founderId: "founder-1", requirement: shown };
  const scope = {
    pendingJoin: pending,
    readHouseJoinIdentity: rec("readHouseJoinIdentity", async () => fresh),
    joinIdentityStillHolds: ha.joinIdentityStillHolds,
    setPendingJoin: rec("setPendingJoin", (u) => { pending = typeof u === "function" ? u(pending) : u; }),
    setJoinSubmitting: rec("setJoinSubmitting"),
    setJoinError: rec("setJoinError"),
    setJoinSent: rec("setJoinSent"),
    setJoinFullNameInput: rec("setJoinFullNameInput"),
    setJoinChoice: rec("setJoinChoice"),
    setPendingRequests: rec("setPendingRequests"),
    setJoinRequestSent: rec("setJoinRequestSent"),
    t: (k) => k,
    joinChoiceShown: () => false,
    loadJoinAlwaysMain: () => true,
    bindJoinProfile: rec("bindJoinProfile", async () => ({ status: "none" })),
    meIn: rec("meIn", () => ({ deviceId: "me-1", displayName: "Mia" })),
    joinFullNameInput: "",
    ownShareableNameAs: () => "Mia",
    joinGate: "free",
    joinGoesStraightToGuardian: () => false,
    buildJoinSealed: rec("buildJoinSealed", async () => "sealed"),
    tryOwnerAuth: () => ({ signingKey: {}, publicKeyJwk: {} }),
    sendHouseJoin: rec("sendHouseJoin", async () => ({ ok: true })),
    loadPendingRequests: () => [],
  };
  const { value } = drive(text, scope);
  await value();
  await settle();
  return { calls, pending, named: (n) => calls.filter((c) => c.name === n) };
}

// A
{
  const r = await run("displayName", "none");
  ok(r.named("readHouseJoinIdentity").length === 1 && r.named("readHouseJoinIdentity")[0].args[0] === "space-1", "A the house's current requirement is read before the send");
  ok(r.named("sendHouseJoin").length === 0, "A a stale „Anzeigename“ dialog sends nothing when the house now asks „Nichts“");
  ok(r.named("buildJoinSealed").length === 0 && r.named("bindJoinProfile").length === 0 && r.named("meIn").length === 0, "A nothing is sealed or bound");
  ok(r.pending.requirement === "none", "A the open dialog now shows the house's current requirement");
  ok(r.named("setJoinError").some((c) => c.args[0] === "spaces.joinRequirementChanged"), "A the dialog says the house changed what it asks");
  const busy = r.named("setJoinSubmitting").map((c) => c.args[0]);
  ok(busy[0] === true && busy[busy.length - 1] === false, "A the button is busy during the read and free again after");
}

// B
{
  const r = await run("none", "none");
  const sent = r.named("sendHouseJoin")[0]?.args[2];
  ok(!!sent && sent.name_kind === "none" && sent.user_name === "", "B „Nichts“ shown and asked → the request carries no name");
}

// C
{
  const r = await run("displayName", null);
  const sent = r.named("sendHouseJoin")[0]?.args[2];
  ok(!!sent && sent.name_kind === "displayName" && sent.user_name === "Mia", "C no fresh answer → the dialog's requirement holds");
}

// D
{
  const r = await run("displayName", "displayName");
  const sent = r.named("sendHouseJoin")[0]?.args[2];
  ok(!!sent && sent.name_kind === "displayName" && sent.user_name === "Mia", "D unchanged requirement → the display name goes as agreed");
}

// A2: the switch the other way — a stale „Nichts" dialog does not silently send a name either.
{
  const r = await run("none", "fullName");
  ok(r.named("sendHouseJoin").length === 0 && r.pending.requirement === "fullName", "A2 a stale „Nichts“ dialog stops and shows „voller Name“ for the person to fill in");
}

// E — the read
{
  ok(ha.pickJoinIdentity("none") === "none" && ha.pickJoinIdentity("fullName") === "fullName" && ha.pickJoinIdentity("displayName") === "displayName", "E the three requirements are taken");
  ok(ha.pickJoinIdentity("everything") === null && ha.pickJoinIdentity(null) === null && ha.pickJoinIdentity(1) === null, "E anything else is unknown");

  const { setSessionToken, clearSessionToken } = await import("../src/app/auth/session-token.ts");
  const seen = [];
  const realFetch = globalThis.fetch;
  let answer = () => ({ ok: true, json: async () => ({ joinIdentity: "none" }) });
  globalThis.fetch = async (url, init) => { seen.push({ url: String(url), init }); return answer(); };
  try {
    clearSessionToken();
    ok(await ha.readHouseJoinIdentity("space 1") === null && seen.length === 0, "E without a session token nothing is asked");
    setSessionToken("tok-5925");
    ok(await ha.readHouseJoinIdentity("space 1") === "none", "E the server's answer comes back");
    const last = seen[seen.length - 1];
    ok(last.url.endsWith("/spaces/join-identity/space%201"), "E the house id travels encoded in the path");
    ok(last.init?.headers?.["x-session-token"] === "tok-5925", "E the session token goes in the header");
    answer = () => ({ ok: false, status: 404, json: async () => ({}) });
    ok(await ha.readHouseJoinIdentity("space-1") === null, "E a refusal is no answer");
    answer = () => { throw new Error("offline"); };
    ok(await ha.readHouseJoinIdentity("space-1") === null, "E a throw is no answer");
    answer = () => ({ ok: true, json: async () => ({ joinIdentity: "all" }) });
    ok(await ha.readHouseJoinIdentity("space-1") === null, "E an unknown value is no answer");
  } finally {
    globalThis.fetch = realFetch;
    clearSessionToken();
  }
}

// D2 — the read (which teaches the founder key, F) comes before the request is sealed and sent.
{
  const r = await run("displayName", "displayName");
  const order = r.calls.map((c) => c.name);
  ok(order.indexOf("readHouseJoinIdentity") >= 0 && order.indexOf("readHouseJoinIdentity") < order.indexOf("sendHouseJoin"), "D2 the fresh read (founder key) runs before the request is sealed and sent");
}

// F — 6007: the listed founder's key
{
  const { setSessionToken, clearSessionToken } = await import("../src/app/auth/session-token.ts");
  const { deriveDeviceIdFromJwk } = await import("../src/app/auth/device-id.ts");
  const { getLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");
  const fresh = async () => {
    const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
    const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", pair.publicKey);
    const jwk = { kty, crv, x, y };
    return { jwk, id: await deriveDeviceIdFromJwk(jwk) };
  };
  const founder = await fresh();
  const other = await fresh();
  const realFetch = globalThis.fetch;
  let answer = () => ({ ok: true, json: async () => ({ joinIdentity: "displayName" }) });
  globalThis.fetch = async () => answer();
  try {
    setSessionToken("tok-6007");
    ok(getLearnedIdentityKey(founder.id) === null, "F before the read the founder's key is unknown");
    answer = () => ({ ok: true, json: async () => ({ joinIdentity: "displayName", founderId: founder.id, founderKey: founder.jwk }) });
    ok(await ha.readHouseJoinIdentity("space-1") === "displayName", "F the requirement still comes back beside the key");
    const learned = getLearnedIdentityKey(founder.id);
    ok(!!learned && learned.x === founder.jwk.x && learned.y === founder.jwk.y, "F the listed founder's key is learned — sealFor can seal name and AL-ID for him");
    const victim = await fresh();
    answer = () => ({ ok: true, json: async () => ({ joinIdentity: "displayName", founderId: victim.id, founderKey: other.jwk }) });
    await ha.readHouseJoinIdentity("space-1");
    ok(getLearnedIdentityKey(victim.id) === null, "F a key whose fingerprint is not the named founder is dropped");
    answer = () => ({ ok: true, json: async () => ({ joinIdentity: "none", founderId: other.id, founderKey: "junk" }) });
    ok(await ha.readHouseJoinIdentity("space-1") === "none" && getLearnedIdentityKey(other.id) === null, "F a malformed key is ignored and the read still answers");
  } finally {
    globalThis.fetch = realFetch;
    clearSessionToken();
  }
}

if (failed) { console.error(`\n${failed} failed`); process.exit(1); }
console.log("\njoin-identity-fresh: all green");
