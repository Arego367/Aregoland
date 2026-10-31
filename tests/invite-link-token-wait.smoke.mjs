// 2957dk — an invitation link opened on a device that already has an account.
//
// WHAT WAS BROKEN (check 6:P46, dev 12b162f1). Since 3359 there is no session
// token until this run's `auth_ok`. On a device with an account the `?invite=`
// effect runs at once on start, before the handshake; the lookup
// `GET /invite/<code>` went out without a token, the server answers a caller it
// cannot prove with the same 404 as an unknown code (2945t), and the person read
// „Dieser Einladungscode ist ungültig oder abgelaufen.“ A brand-new device was
// fine only because its onboarding took longer than the handshake.
//
// WHAT IS MEASURED HERE:
//   1. `waitForSessionToken` returns a token that is already there at once.
//   2. Without one it waits for `auth_ok` (the token event) and returns it.
//   3. Without a handshake it gives up after its time with `null`.
//   4. Wiring: the invite lookup (house-actions.ts) waits for the token.
//
// Runs as:  npx tsx tests/invite-link-token-wait.smoke.mjs

import { readFileSync } from "node:fs";

const listeners = new Map();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {}, key: () => null, length: 0 };
globalThis.addEventListener = (t, f) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(f); };
globalThis.removeEventListener = (t, f) => { listeners.get(t)?.delete(f); };
globalThis.dispatchEvent = (ev) => { for (const f of [...(listeners.get(ev.type) ?? [])]) f(ev); return true; };
if (!globalThis.CustomEvent) globalThis.CustomEvent = class { constructor(type, init) { this.type = type; this.detail = init?.detail; } };

const { setSessionToken, clearSessionToken, waitForSessionToken } = await import("../src/app/auth/session-token.ts");

let failed = 0;
const ok = (c, m) => { if (c) console.log(`✓ ${m}`); else { failed++; console.error(`✗ ${m}`); } };

// 1) already there
setSessionToken("tok-1");
ok(await waitForSessionToken(50) === "tok-1", "1 a token of this run comes back at once");

// 2) comes with the handshake
clearSessionToken();
{
  const started = Date.now();
  const p = waitForSessionToken(5000);
  setTimeout(() => setSessionToken("tok-2"), 30);
  const got = await p;
  ok(got === "tok-2" && Date.now() - started < 2000, "2 without a token it waits for auth_ok and returns the new one");
}

// 3) no handshake
clearSessionToken();
{
  const started = Date.now();
  const got = await waitForSessionToken(60);
  ok(got === null && Date.now() - started >= 50, "3 without a handshake it ends after its time with null");
  ok((listeners.get("aregoland-session-token-changed")?.size ?? 0) === 0, "3 no listener is left behind");
}

// 4) wiring
{
  // 3511b: the lookup lives in house-actions.ts (`lookupHouseInvite`), the screen calls it.
  const S = readFileSync(new URL("../src/app/lib/house-actions.ts", import.meta.url), "utf8");
  const at = S.indexOf("export async function lookupHouseInvite(");
  const body = S.slice(at, S.indexOf("\n}\n", at));
  const screen = readFileSync(new URL("../src/app/components/SpacesScreen.tsx", import.meta.url), "utf8");
  // 4009v: the core asks the token only after the code's shape check (`invite_actions.rs`).
  const core = readFileSync(new URL("../core/src/cards/house/server/invite_actions.rs", import.meta.url), "utf8");
  ok(at > 0 && body.includes("sessionToken: async () => getSessionToken() ?? await waitForSessionToken(INVITE_TOKEN_WAIT_MS)")
    && core.indexOf('r.web("sessionToken"') > core.indexOf('return refused("malformed")')
    && screen.includes("await lookupHouseInvite(code)"), "4 the invite lookup waits for this run's token");
}

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
