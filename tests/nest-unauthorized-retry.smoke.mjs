// Smoke: the Nest says `401 unauthorized` → hand over the secret, ask once more (3041k).
//
// Review 3040 T5 found no test for commit 2e01b9bf (task 2949az, from 2949al):
// `fetchNestSettingsState` in `nest-byte-transport.ts` (~line 1270) tells a Nest
// that answers but does not let this device in (`401 {error:"unauthorized"}` —
// it still holds the account secret from before a rotation) apart from a Nest
// that does not answer. Below it, `nestFetch` (`nest-auth.ts`, 2949f) answers
// that same 401 with ONE quiet hand-over (`handOverAfterUnauthorized` in
// `nest-secret-handover.ts`: GET /nest/rotate, registry check, sealed + signed
// POST /nest/rotate) and, if the Nest took the secret, sends the request once
// more. This test drives the REAL transport + hand-over; only `fetch` (the Nest
// and the registry) and the browser globals are stand-ins. Checked:
//
//   1. 401 unauthorized → state check + hand-over → the request goes again →
//      `ok` with the settings (two settings calls, one hand-over).
//   2. Still 401 after the hand-over → `unauthorized` (not `unreachable`), no
//      third attempt; asked again at once → one call, NO second hand-over
//      (one per Nest per 10 min) — no endless loop.
//   3. Hand-over refused (403) → no retry, `unauthorized`.
//   4. Anchors: 500, and a 401 with another error → no hand-over, no retry,
//      `unreachable`.
//
// Run:  npx tsx tests/nest-unauthorized-retry.smoke.mjs

let failed = 0;
const ok = (cond, label, extra = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (extra ? `  (${extra})` : ""));
  if (!cond) failed++;
};

// ── Browser globals ──────────────────────────────────────────────────────────
const store = {};
globalThis.localStorage = {
  getItem: (k) => (k in store ? store[k] : null),
  setItem: (k, v) => { store[k] = String(v); },
  removeItem: (k) => { delete store[k]; },
  key: (i) => Object.keys(store)[i] ?? null,
  get length() { return Object.keys(store).length; },
};
globalThis.indexedDB = {
  open() { const r = {}; queueMicrotask(() => { r.error = new Error("no idb in this smoke"); r.onerror?.(); }); return r; },
};
// 5130: crypto — the core draws the envelope nonce through window.crypto.
globalThis.window = { crypto: globalThis.crypto, addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "en", onLine: true }, configurable: true });

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");

// This device: a software key (signs without a touch → the quiet hand-over may run).
const own = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const ownId = await deriveDeviceIdFromJwk(own.publicKeyJwk);
// The Nest: its own key, its id self-certifies.
const nestKeys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const nestId = await deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);

store.aregoland_identity = JSON.stringify({
  deviceId: ownId, keyType: "jwk", publicKeyJwk: own.publicKeyJwk, privateKeyJwk: own.privateKeyJwk, displayName: "Test",
});
store.aregoland_eudi_hash = "e".repeat(64);
store.aregoland_account_secret = "secret-after-rotation-3041k";
store.aregoland_account_secret_rotated_at = new Date(Date.now() - 60_000).toISOString();
// The registry check (`readOwnClusterDevices`) asks only with a session token,
// and that lives in memory only (session-token.ts) — without one it never asks.
(await import("../src/app/auth/session-token.ts")).setSessionToken("session-3041k");

// ── The Nest(s) and the registry, behind `fetch` ─────────────────────────────
/** origin → { settings: [answers in order, last one repeats], rotatePost: status } */
const nests = new Map();
/** Every call, as "METHOD origin path". */
const calls = [];
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

// 5130: every Nest request goes sealed — the stand-in sits behind the Nest's door,
// sealed with the token of the secret this device holds now.
const { sealedDoor } = await import("../scripts/native-shared/vectors/nest-sealed-door.ts");
const { deriveNestByteMaterial: daemonMaterial } = await import("../daemon/nest/nest-byte-crypto.js");
globalThis.fetch = sealedDoor(() => daemonMaterial(store.aregoland_account_secret).authToken, async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url, "https://app.test");
  const method = (init.method ?? "GET").toUpperCase();
  calls.push(`${method} ${url.origin} ${url.pathname}`);
  if (url.pathname === "/identity/list") {
    return json(200, { linked_identities: [
      { device_id: ownId, created_at: "2026-01-01T00:00:00Z", last_seen_at: "2026-10-08T00:00:00Z" },
      { device_id: nestId, is_storage_device: true, created_at: "2026-01-01T00:00:00Z", last_seen_at: "2026-10-08T00:00:00Z" },
    ] });
  }
  const nest = nests.get(url.origin);
  if (!nest) throw new TypeError("fetch failed (no such host)");
  if (url.pathname === "/nest/health") return json(200, { ok: true, sig: 1 });
  if (url.pathname === "/nest/rotate" && method === "GET") {
    return json(200, { deviceId: nestId, publicKeyJwk: nestKeys.publicKeyJwk, rotatedAt: null, mat: 1 });
  }
  if (url.pathname === "/nest/rotate" && method === "POST") {
    nest.posted = JSON.parse(init.body);
    return json(nest.rotatePost ?? 200, nest.rotatePost && nest.rotatePost !== 200 ? { error: "x" } : { ok: true });
  }
  if (url.pathname === "/nest/settings") {
    const a = nest.settings.length > 1 ? nest.settings.shift() : nest.settings[0];
    return json(a.status, a.body);
  }
  return json(404, { error: "not_found" });
});

const { getNestByteTransport } = await import("../src/app/lib/nest/nest-byte-transport.ts");
const transport = getNestByteTransport();

const SETTINGS = { deviceId: nestId, deviceName: "Nest", storageLimitBytes: null, usedBytes: 0 };
const UNAUTH = { status: 401, body: { error: "unauthorized" } };
const count = (origin, what) => calls.filter((c) => c === `${what.split(" ")[0]} ${origin} ${what.split(" ")[1]}`).length;

// ── 1. 401 → hand-over → again → ok ──────────────────────────────────────────
{
  const o = "http://nest-one.test:9555";
  nests.set(o, { settings: [UNAUTH, { status: 200, body: SETTINGS }] });
  const r = await transport.fetchNestSettingsState(o);
  ok(r.kind === "ok", "1 401 unauthorized → hand-over → retried → ok", JSON.stringify(r).slice(0, 80));
  ok(r.kind === "ok" && r.settings.deviceId === nestId, "1 the settings of the second answer come back");
  ok(count(o, "GET /nest/rotate") === 1, "1 the Nest's secret state was asked (GET /nest/rotate)", `${count(o, "GET /nest/rotate")}`);
  ok(count(o, "POST /nest/rotate") === 1, "1 the secret was handed over once (POST /nest/rotate)");
  ok(nests.get(o).posted?.issuer === ownId && typeof nests.get(o).posted?.sealed === "string"
    && typeof nests.get(o).posted?.sig === "string", "1 hand-over is sealed + signed by this device");
  ok(count(o, "GET /nest/settings") === 2, "1 exactly two settings calls (original + one retry)", `${count(o, "GET /nest/settings")}`);
  const order = calls.filter((c) => c.includes(o) && !c.includes("/nest/health"));
  ok(order.join("|") === [`GET ${o} /nest/settings`, `GET ${o} /nest/rotate`, `POST ${o} /nest/rotate`, `GET ${o} /nest/settings`].join("|"),
    "1 order: settings → state → hand-over → settings", order.join(" , "));
}

// ── 2. still 401 after the hand-over → give up, no loop ──────────────────────
{
  const o = "http://nest-two.test:9555";
  nests.set(o, { settings: [UNAUTH] });
  const r = await transport.fetchNestSettingsState(o);
  ok(r.kind === "unauthorized", "2 second 401 after the hand-over → unauthorized (own state, not unreachable)", r.kind);
  ok(count(o, "GET /nest/settings") === 2, "2 exactly two settings calls — no third", `${count(o, "GET /nest/settings")}`);
  ok(count(o, "POST /nest/rotate") === 1, "2 one hand-over only");
  const r2 = await transport.fetchNestSettingsState(o);
  ok(r2.kind === "unauthorized", "2 asked again at once → unauthorized", r2.kind);
  ok(count(o, "GET /nest/settings") === 3, "2 … with ONE more call", `${count(o, "GET /nest/settings")}`);
  ok(count(o, "POST /nest/rotate") === 1 && count(o, "GET /nest/rotate") === 1, "2 … and no second hand-over inside the 10-min window");
  ok(await transport.fetchNestSettings(o) === null, "2 fetchNestSettings (old face) → null");
}

// ── 3. hand-over refused → no retry ──────────────────────────────────────────
{
  const o = "http://nest-three.test:9555";
  nests.set(o, { settings: [UNAUTH, { status: 200, body: SETTINGS }], rotatePost: 403 });
  const r = await transport.fetchNestSettingsState(o);
  ok(r.kind === "unauthorized", "3 hand-over refused (403) → unauthorized", r.kind);
  ok(count(o, "POST /nest/rotate") === 1, "3 the hand-over was tried");
  ok(count(o, "GET /nest/settings") === 1, "3 no retry after a refused hand-over", `${count(o, "GET /nest/settings")}`);
}

// ── 4. anchors: not an auth failure → no hand-over, no retry ─────────────────
for (const [name, answer] of [
  ["500", { status: 500, body: { error: "internal" } }],
  ["401 with another error", { status: 401, body: { error: "bad_signature" } }],
]) {
  const o = `http://nest-four-${name.replace(/\W+/g, "-")}.test:9555`;
  nests.set(o, { settings: [answer, { status: 200, body: SETTINGS }] });
  const r = await transport.fetchNestSettingsState(o);
  ok(r.kind === "unreachable", `4 ${name} → unreachable`, r.kind);
  ok(count(o, "GET /nest/rotate") === 0 && count(o, "POST /nest/rotate") === 0, `4 ${name} → no state check, no hand-over`);
  ok(count(o, "GET /nest/settings") === 1, `4 ${name} → no retry`, `${count(o, "GET /nest/settings")}`);
}

console.log(failed ? `\nnest-unauthorized-retry.smoke: ${failed} FAILED` : "\nnest-unauthorized-retry.smoke: all green");
process.exit(failed ? 1 : 0);
