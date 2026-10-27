// 3359 — a session token counts only once this run's `auth_ok` confirmed it.
//
// Measured in the diagnoses of 17.10 (#15/#20/#21, 3354b): at a cold start the
// device list, revocation and suspension check, TURN and guardian targets went
// out with the token stored by the LAST run and came back 401 for 1–2 s — the
// server keeps its tokens in memory only (12 h). Checked here on the real
// modules:
//   1. a token stored by an older version does not count, and goes;
//   2. a token set this run counts and wakes the waiting callers;
//   3. a 401 on a token-only call drops it — only the current one — and asks
//      the line to log in again; the same token handed back counts again;
//   4. the token-only callers send nothing without a token, and drop it on 401;
//   5. guardian targets without a token sign at once on a key that signs for
//      free (no unsigned probe that can only be refused) — 3536j: the Android
//      hardware key is one of them (no prompt); only a passkey keeps the probe.
//   6. 3961c (#147): a token past the lifetime the server sent with it is not
//      sent — the first caller finds none, the line is asked to log in again,
//      and the flag check goes signed at once instead of via a 401.
//
// Runs as:  npx tsx tests/session-token-start.smoke.mjs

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
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {}, visibilityState: "visible" };
const events = [];
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = (e) => { events.push(e.type); return true; };
globalThis.CustomEvent = class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
globalThis.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });

let failed = 0;
let passed = 0;
const ok = (cond, label) => {
  if (cond) { passed++; console.log(`  ok  ${label}`); }
  else { failed++; console.error(`  XX  ${label}`); }
};

// The server: every call is recorded; `refuse` says which paths answer 401.
const calls = [];
let refuse = new Set();
const fakeFetch = async (url, init = {}) => {
  const path = new URL(String(url), "https://localhost").pathname;
  const body = init.body ? JSON.parse(init.body) : null;
  calls.push({ path, headers: init.headers ?? {}, body });
  if (refuse.has(path)) return { ok: false, status: 401, json: async () => ({ error: "auth_required" }) };
  if (path === "/identity/list") return { ok: true, status: 200, json: async () => ({ linked_identities: [] }) };
  if (path === "/call/guardian-targets") return { ok: true, status: 200, json: async () => ({ targets: [] }) };
  if (path === "/identity/revocation-check") return { ok: true, status: 200, json: async () => ({ revocation: null }) };
  return { ok: false, status: 404, json: async () => ({}) };
};
globalThis.fetch = fakeFetch;

const { subtle } = globalThis.crypto;
const kp = await subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
const publicKeyJwk = await subtle.exportKey("jwk", kp.publicKey);
const privateKeyJwk = await subtle.exportKey("jwk", kp.privateKey);
const { deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const ME = await deriveDeviceIdFromJwk(publicKeyJwk);
store.set("aregoland_identity", JSON.stringify({
  deviceId: ME, displayName: "Anna", publicKeyJwk, privateKeyJwk,
  createdAt: new Date().toISOString(), keyType: "jwk", keyMaterial: "software",
}));
store.set("aregoland_eudi_hash", "hash-3359");

// 1. What an older version stored.
store.set("aregoland_session_token", "stale-from-last-run");
const st = await import("../src/app/auth/session-token.ts");
ok(st.getSessionToken() === null, "1 a token stored by the last run does not count");
ok(!store.has("aregoland_session_token"), "1 … and the stored copy is gone");

// 4a. Nothing goes out without a token.
const { readOwnClusterDevices } = await import("../src/app/auth/identity.ts");
const { postFlagCheck } = await import("../src/app/auth/device-revocation.ts");
let before = calls.length;
ok((await readOwnClusterDevices()).self === "unanswered" && calls.length === before,
  "4a device list without a token: unanswered, no call");

// 2. Set this run.
events.length = 0;
st.setSessionToken("tok-1");
ok(st.getSessionToken() === "tok-1", "2 the token from this run's auth_ok counts");
ok(events.includes(st.SESSION_TOKEN_CHANGED_EVENT), "2 … and wakes the waiting callers");
ok(!store.has("aregoland_session_token"), "2 … and is not stored for the next run");

// 3. Dropping.
events.length = 0;
st.dropRefusedSessionToken("tok-other");
ok(st.getSessionToken() === "tok-1" && events.length === 0, "3 a refused OLD token leaves the current one alone");
st.dropRefusedSessionToken("tok-1");
ok(st.getSessionToken() === null, "3 the refused current token no longer counts");
ok(events.includes(st.SESSION_TOKEN_REFUSED_EVENT), "3 … and the line is asked to log in again");
events.length = 0;
st.setSessionToken("tok-1");
ok(st.getSessionToken() === "tok-1" && events.includes(st.SESSION_TOKEN_CHANGED_EVENT),
  "3 the same token handed back by the new login counts and wakes the callers again");

// 4b. The token-only callers drop it on 401.
refuse = new Set(["/identity/list"]);
ok((await readOwnClusterDevices()).self === "unanswered", "4b device list 401 → unanswered");
ok(calls.at(-1)?.headers?.["x-session-token"] === "tok-1", "4b … asked with the token");
ok(st.getSessionToken() === null, "4b … and the token is dropped");

st.setSessionToken("tok-2");
refuse = new Set(["/identity/revocation-check"]);
before = calls.length;
const identity = JSON.parse(store.get("aregoland_identity"));
const resp = await postFlagCheck("/identity/revocation-check", identity, "device-revocation-check");
ok(st.getSessionToken() === null, "4c flag check 401 on the token → the token is dropped");
ok(calls.length === before + 2 && calls.at(-1)?.body?.signature && !calls.at(-1)?.headers?.["x-session-token"],
  "4c … and asks once more, signed");
ok(resp === null, "4c (the stand-in refuses the signed ask too: no answer, never a lock)");

// 5. Guardian targets.
refuse = new Set();
const { resolveGuardianTargets } = await import("../src/app/lib/signal/guardian-targets.ts");
before = calls.length;
await resolveGuardianTargets(ME, { keyType: "jwk", privateKeyJwk }, "peer-1", publicKeyJwk);
const gt = calls.slice(before).filter((c) => c.path === "/call/guardian-targets");
ok(gt.length === 1 && !!gt[0].body?.signature, "5 no token, free-signing key → one call, signed at once");
before = calls.length;
await resolveGuardianTargets(ME, { keyType: "webauthn", credentialId: "c" }, "peer-2", publicKeyJwk);
const gtTouch = calls.slice(before).filter((c) => c.path === "/call/guardian-targets");
ok(gtTouch.length === 1 && !gtTouch[0].body?.signature, "5 no token, touch key → the unsigned probe stays (no touch on no network)");
// 3536j (#100, #105, #107, #108): the Android hardware key signs silently. No
// native bridge here, so its signing fails — what matters is that no unsigned
// probe went out first (it could only come back 401 `caller_unproven`).
before = calls.length;
await resolveGuardianTargets(ME, { keyType: "android-keystore", keystoreAlias: "a" }, "peer-4", publicKeyJwk);
const gtKs = calls.slice(before).filter((c) => c.path === "/call/guardian-targets");
ok(gtKs.every((c) => !!c.body?.signature), `5 no token, Android hardware key → no unsigned probe (${gtKs.length} calls, all signed)`);
st.setSessionToken("tok-3");
refuse = new Set(["/call/guardian-targets"]);
await resolveGuardianTargets(ME, { keyType: "jwk", privateKeyJwk }, "peer-3", publicKeyJwk);
ok(st.getSessionToken() === null, "5 a 401 on the token-only ask drops the token");

// 6. A token at its end (3961c).
refuse = new Set();
const realNow = Date.now;
st.setSessionToken("tok-4", 12 * 60 * 60 * 1000);
ok(st.getSessionToken() === "tok-4", "6 a token with hours left counts");
st.setSessionToken("tok-4", 30_000);
events.length = 0;
ok(st.getSessionToken() === null, "6 the same token handed back with less than the margin left does not");
ok(events.includes(st.SESSION_TOKEN_REFUSED_EVENT), "6 … and the line is asked to log in again");
st.setSessionToken("tok-5", 12 * 60 * 60 * 1000);
Date.now = () => realNow() + 13 * 60 * 60 * 1000; // 13 h in the background
before = calls.length;
await postFlagCheck("/identity/revocation-check", identity, "device-revocation-check");
const asked = calls.slice(before);
ok(asked.length === 1 && !!asked[0].body?.signature && !asked[0].headers?.["x-session-token"],
  "6 back after 13 h: the flag check goes signed at once, no 401 with the spent token");
before = calls.length;
ok((await readOwnClusterDevices()).self === "unanswered" && calls.length === before,
  "6 … and the device list waits for the new token instead of asking with the spent one");
Date.now = realNow;
st.setSessionToken("tok-6");
ok(st.getSessionToken() === "tok-6", "6 a token without a named lifetime (older server) counts as before");

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
