// 2942c/2942d — device add / recover flow, client side.
//
// Checks with the real functions (no copies):
//  - addThisDeviceToEudi replaces the stored identity only after /identity/link
//    answered 2xx; without an answer the fresh identity stays staged and the
//    next attempt for the same anchor reuses it; a server "no" drops it; one
//    staged for ANOTHER anchor is dropped only once the server said it does
//    not hold that device (2942aj).
//  - the recovered FSK level carries method "account", not "eudi".
//  - recoverByEudiHash throws on a non-2xx answer instead of "not found".
//  - registerEudiHash does not lose the buffered attestation chain on failure.
//
// Runs as:  npx tsx tests/device-add-staging.smoke.mjs

import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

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
const listeners = new Map();
globalThis.addEventListener = (t, fn) => { if (!listeners.has(t)) listeners.set(t, new Set()); listeners.get(t).add(fn); };
globalThis.removeEventListener = (t, fn) => { listeners.get(t)?.delete(fn); };
globalThis.dispatchEvent = (ev) => { for (const fn of listeners.get(ev.type) ?? []) fn(ev); return true; };

// Per-test server behaviour.
let linkMode = "ok";       // "ok" | "offline" | "reject"
let recoverMode = "found"; // "found" | "missing" | "429" | "offline"
let whoamiMode = "offline"; // "offline" | 404 | 200 — the server's word on a staged device (2942aj)
const linkCalls = [];
globalThis.fetch = async (url, init) => {
  // 2955 (E): `/whoami` goes as a POST `Request` with an absolute URL.
  const u = url instanceof Request ? new URL(url.url).pathname : String(url);
  if (u.includes("/identity/link")) {
    linkCalls.push(JSON.parse(init.body));
    if (linkMode === "offline") throw new Error("offline");
    if (linkMode === "reject") {
      return { ok: false, status: 500, clone: () => ({ json: async () => ({ error: "boom" }) }) };
    }
    return { ok: true, status: 200, clone: () => ({ json: async () => ({ linked_identities: [] }) }) };
  }
  if (u.startsWith("/whoami/")) {
    if (whoamiMode === "offline") throw new Error("offline");
    return { ok: whoamiMode === 200, status: whoamiMode, json: async () => ({}) };
  }
  if (u.includes("/eudi/recover")) {
    if (recoverMode === "offline") throw new Error("offline");
    if (recoverMode === "429") return { ok: false, status: 429, json: async () => ({ found: false }) };
    if (recoverMode === "missing") return { ok: true, status: 200, json: async () => ({ found: false }) };
    return { ok: true, status: 200, json: async () => ({ found: true, device_id: "aa".repeat(12), fsk_level: 18 }) };
  }
  throw new Error("offline");
};

const IDENTITY_KEY = "aregoland_identity";
const STAGED_KEY = "aregoland_identity_link_staged";
const ATTEST_KEY = "aregoland_pending_attestation";

const { addThisDeviceToEudi, recoverByEudiHash, registerEudiHash, loadIdentity } = await import("../src/app/auth/identity.ts");
const { loadFsk } = await import("../src/app/auth/fsk.ts");

let pass = 0, fail = 0;
function ok(cond, msg) {
  if (cond) { pass++; console.log(`✓ ${msg}`); }
  else { fail++; console.error(`✗ ${msg}`); }
}

const HASH = "c0ffee".padEnd(64, "0");
const OTHER_HASH = "beef".padEnd(64, "1");
const existing = {
  deviceId: "", alId: null, fskLevel: 18, profile: { displayName: "Lena" },
  isChild: false, guardianIds: [], callsEnabled: true, maxCallParticipants: 2,
};
const PREVIOUS = JSON.stringify({ deviceId: "11".repeat(12), displayName: "", publicKeyJwk: { kty: "EC" }, keyType: "jwk" });

// 1) No answer: previous identity stays, fresh one is staged.
store.clear();
store.set(IDENTITY_KEY, PREVIOUS);
linkMode = "offline"; linkCalls.length = 0;
let threw = false;
try { await addThisDeviceToEudi(HASH, existing, "Handy"); } catch { threw = true; }
ok(threw, "1: link without answer throws");
ok(store.get(IDENTITY_KEY) === PREVIOUS, "1: stored identity is untouched");
const staged = JSON.parse(store.get(STAGED_KEY) ?? "null");
ok(staged?.hash === HASH && typeof staged?.identity?.deviceId === "string", "1: fresh identity waits staged under the anchor");
const stagedId = staged?.identity?.deviceId;
ok(linkCalls[0]?.device_id === stagedId, "1: the staged identity is the one that was sent");

// 2) Retry for the same anchor: reuses the staged identity, then swaps.
linkMode = "ok"; linkCalls.length = 0;
const linked = await addThisDeviceToEudi(HASH, existing, "Handy");
ok(linked.deviceId === stagedId, "2: retry reuses the staged identity (no second key)");
ok(linkCalls[0]?.device_id === stagedId, "2: … and links that one");
ok(loadIdentity()?.deviceId === stagedId, "2: stored identity replaced after 2xx");
ok(!store.has(STAGED_KEY), "2: staging dropped after success");
const fsk = loadFsk();
ok(fsk?.level === 18 && fsk?.method === "account", `2: recovered level carries method "account" (got ${fsk?.method})`);

// 3) Server says no: staging dropped, previous untouched.
store.clear();
store.set(IDENTITY_KEY, PREVIOUS);
linkMode = "reject";
threw = false;
try { await addThisDeviceToEudi(HASH, existing, "Handy"); } catch { threw = true; }
ok(threw, "3: rejected link throws");
ok(store.get(IDENTITY_KEY) === PREVIOUS, "3: stored identity is untouched");
ok(!store.has(STAGED_KEY), "3: rejected identity is not kept staged");

// 4) Staged identity of another anchor is not reused — and not thrown away
//    before the server said it never took it (2942aj).
store.clear();
linkMode = "offline";
try { await addThisDeviceToEudi(OTHER_HASH, existing, "Handy"); } catch { /* staged */ }
const otherStagedId = JSON.parse(store.get(STAGED_KEY)).identity.deviceId;
linkMode = "ok";
whoamiMode = "offline";
let pendingErr = "";
try { await addThisDeviceToEudi(HASH, existing, "Handy"); } catch (e) { pendingErr = e?.message ?? ""; }
ok(pendingErr === "identity_link_pending" && JSON.parse(store.get(STAGED_KEY)).identity.deviceId === otherStagedId,
  "4: no word from the server on the other staging → stop, the other staging stays");
whoamiMode = 404;
const fresh = await addThisDeviceToEudi(HASH, existing, "Handy");
ok(fresh.deviceId !== otherStagedId, "4: server never took the other staging → it is not reused");
ok(!store.has(STAGED_KEY), "4: … and gone afterwards");
whoamiMode = "offline";

// 5) recoverByEudiHash: non-2xx is an error, not "not found".
store.clear();
recoverMode = "429";
threw = false;
try { await recoverByEudiHash(HASH); } catch { threw = true; }
ok(threw, "5: HTTP 429 throws instead of found:false");
recoverMode = "missing";
const missing = await recoverByEudiHash(HASH);
ok(missing.found === false && missing.source === "server", "5: a real found:false stays found:false");
recoverMode = "found";
const found = await recoverByEudiHash(HASH);
ok(found.found === true && found.source === "server" && found.existing.fskLevel === 18, "5: found stays found");
recoverMode = "offline";
const offline = await recoverByEudiHash(HASH);
ok(offline.found === false && offline.source === "device", "5: unreachable keeps the local fallback");

// 6) registerEudiHash keeps the attestation chain when nothing reached the server.
store.clear();
store.set(IDENTITY_KEY, JSON.stringify({ deviceId: "22".repeat(12), displayName: "", publicKeyJwk: { kty: "EC" }, keyType: "android-keystore", keystoreAlias: "x", keyMaterial: "hardware-android" }));
store.set(ATTEST_KEY, JSON.stringify(["leaf", "root"]));
await registerEudiHash(HASH); // signing has no native shell here → fails before any request
ok(store.get(ATTEST_KEY) === JSON.stringify(["leaf", "root"]), "6: failed registration keeps the chain");

console.log(`\n${pass} ok, ${fail} fehlgeschlagen`);
process.exit(fail === 0 ? 0 : 1);
