// 2957cl — a member whose house is still the stump of the join answer asks the
// founder for the house state.
//
// WHAT WAS BROKEN. After an approval the founder sends the house state once,
// live (the server buffers no house frame). When that one frame missed — it can
// arrive before the joiner has learned the founder's bundle, or while the
// joiner's inbox line is down — the member stayed on „Dieses Haus ist noch nicht
// vollständig" for good: the only other way was the meta-line probe, and that
// answers only while the founder has this same house open at the same moment.
// The founder's inbox has answered `space_sync_request` all along, but no client
// sent one (the old `requestSpaceSync` had no caller and was removed in 2912).
//
// WHAT IS MEASURED HERE:
//   1. `requestSpaceSyncFromFounder` posts founder, requester and house to
//      `/space-sync-request`, proven by the session token alone (no signature —
//      a repeated ask must never cost a passkey touch).
//   2. Nothing goes out without a session token, without a house or to oneself.
//   3. The wiring: the open house asks while it awaits its founder (now and on a
//      timer), and the join answer asks once after the house was stored.
//
// Runs as:  npx tsx tests/space-awaiting-founder-ask.smoke.mjs

import { readFileSync } from "node:fs";

const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => store.set(k, String(v)),
  removeItem: (k) => store.delete(k),
  clear: () => store.clear(),
  key: (i) => Array.from(store.keys())[i] ?? null,
  get length() { return store.size; },
};
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window = globalThis;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
if (!globalThis.CustomEvent) globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url: String(url), init });
  return { ok: true, status: 200, json: async () => ({ ok: true }) };
};

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

const { IDENTITY_STORAGE_KEY } = await import("../src/app/auth/identity.ts");
const { setSessionToken, clearSessionToken } = await import("../src/app/auth/session-token.ts");
const { requestSpaceSyncFromFounder } = await import("../src/app/lib/spaces-api.ts");

const ME = "member-device-b";
const FOUNDER = "founder-device-a";
const SPACE = "space-p11";
localStorage.setItem(IDENTITY_STORAGE_KEY, JSON.stringify({ deviceId: ME, displayName: "Prüf-B" }));

// ── 1) the ask, with the session token ───────────────────────────────────────
setSessionToken("tok-b");
{
  calls.length = 0;
  const res = await requestSpaceSyncFromFounder(SPACE, FOUNDER);
  const call = calls.find((c) => c.url.endsWith("/space-sync-request"));
  const body = call ? JSON.parse(call.init.body) : {};
  ok(res === true && !!call, "1 the ask goes to /space-sync-request");
  ok(call?.init?.method === "POST" && call?.init?.headers?.["x-session-token"] === "tok-b", "1 POST with the session token");
  ok(body.founder_id === FOUNDER && body.requester_id === ME && body.space_id === SPACE, "1 body names founder, requester and house");
  ok(!("signature" in body), "1 no fresh signature (no passkey touch on a repeated ask)");
}

// ── 2) nothing goes out without a token, without a house or to oneself ───────
{
  calls.length = 0;
  ok(await requestSpaceSyncFromFounder(SPACE, ME) === false, "2 no ask to oneself");
  ok(await requestSpaceSyncFromFounder("", FOUNDER) === false, "2 no ask without a house");
  clearSessionToken();
  ok(await requestSpaceSyncFromFounder(SPACE, FOUNDER) === false, "2 no ask without a session token");
  setSessionToken("tok-b");
  ok(calls.length === 0, "2 none of these reached the network");
}

// ── 3) the wiring ────────────────────────────────────────────────────────────
{
  const screen = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
  const listener = readFileSync(new URL("../src/app/hooks/use-inbox-listener.ts", import.meta.url), "utf8");
  ok(/awaitsFounderNow\s*=\s*view === "detail" && spaceAwaitsFounder\(selectedSpace/.test(screen), "3 the open house knows when it awaits its founder");
  ok(/void requestSpaceSyncFromFounder\(spaceId, awaitedFounderId\);\s*\n\s*const timer = setInterval\(/.test(screen), "3 it asks at once and then on a timer");
  ok(/return \(\) => clearInterval\(timer\)/.test(screen), "3 the timer ends when the house is complete or closed");
  ok(/spaceAwaitsFounder\(stored, identity\.deviceId\)\)\s*\{\s*\n\s*void requestSpaceSyncFromFounder\(approvedSpaceId/.test(listener), "3 the join answer asks once if the house is still the stump");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
