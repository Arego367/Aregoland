// Smoke: the quiet hand-over after a Nest 401 says WHY it stopped (4465c).
//
// Diagnose #198 (Android emulator, 06.11): `nest handover after 401
// result=unreachable` twenty times in three hours while the Nest answered the
// same device's mailbox calls with 401/429 — the line could not tell a dead
// address from a Nest that refused, braked (429) or could not ask the
// registry (503). Five different stops in `handOverSecretToNest`
// (`src/app/lib/nest/nest-secret-handover.ts`) gave the same word. Now each
// carries a reason in the line (card 10, „Silently on a 401"):
//
//   1. GET /nest/rotate not ok (500)            → unreachable get=500
//   2. GET /nest/rotate throws                  → unreachable get=net
//   3. GET answers 200 with no JSON             → not_own no_nest_key unreadable
//   4. POST answers 503 registry_unreachable    → unreachable post=503 registry_unreachable
//   5. POST answers 429 too_many_auth_failures  → unreachable post=429 too_many_auth_failures
//   6. POST throws                              → unreachable post=net
//   7. POST answers 403 refused                 → refused post=403 refused
//   8. an error word that is no plain word is left out (the Nest's text never enters the line)
//   9. POST 200 → handed, no reason
//  11. 5123: a GET without `mat: 1` → unsupported no_mat, and NO POST (no v1
//      with the account secret to a host-shaped answer)
//  10. 5102f (#268, 18.11.): a second 401 within the 10 min says it skipped
//      the quiet hand-over — before, that early return wrote no line at all
//
// Run:  npx tsx tests/nest-handover-why.smoke.mjs

let failed = 0;
const ok = (cond, label, extra = "") => {
  console.log((cond ? "✓ " : "✗ ") + label + (extra ? `  (${extra})` : ""));
  if (!cond) failed++;
};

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
globalThis.window = { addEventListener() {}, removeEventListener() {}, dispatchEvent: () => true };
globalThis.CustomEvent ??= class CustomEvent { constructor(type, init) { this.type = type; this.detail = init?.detail; } };
Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "en", onLine: true }, configurable: true });

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } = await import("../src/app/auth/crypto.ts");
const own = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const ownId = await deriveDeviceIdFromJwk(own.publicKeyJwk);
const nestKeys = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const nestId = await deriveDeviceIdFromJwk(nestKeys.publicKeyJwk);

store.aregoland_identity = JSON.stringify({
  deviceId: ownId, keyType: "jwk", publicKeyJwk: own.publicKeyJwk, privateKeyJwk: own.privateKeyJwk, displayName: "Test",
});
store.aregoland_eudi_hash = "e".repeat(64);
store.aregoland_account_secret = "secret-after-rotation-4465c";
store.aregoland_account_secret_rotated_at = new Date(Date.now() - 60_000).toISOString();
(await import("../src/app/auth/session-token.ts")).setSessionToken("session-4465c");

const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
/** origin → { get: () => Response, post: () => Response } */
const nests = new Map();
globalThis.fetch = async (input, init = {}) => {
  const url = new URL(typeof input === "string" ? input : input.url, "https://app.test");
  const method = (init.method ?? "GET").toUpperCase();
  if (url.pathname === "/identity/list") {
    return json(200, { linked_identities: [
      { device_id: ownId, created_at: "2026-01-01T00:00:00Z", last_seen_at: "2026-11-06T00:00:00Z" },
      { device_id: nestId, is_storage_device: true, created_at: "2026-01-01T00:00:00Z", last_seen_at: "2026-11-06T00:00:00Z" },
    ] });
  }
  const nest = nests.get(url.origin);
  if (!nest) throw new TypeError("fetch failed (no such host)");
  if (url.pathname === "/nest/rotate" && method === "GET") return nest.get();
  if (url.pathname === "/nest/rotate" && method === "POST") return nest.post();
  return json(404, { error: "not_found" });
};

const { handOverAfterUnauthorized } = await import("../src/app/lib/nest/nest-secret-handover.ts");
const diag = await import("../src/app/lib/diagnostics.ts");
diag.setProbeEnabled("sync", true);

const goodGet = () => json(200, { deviceId: nestId, publicKeyJwk: nestKeys.publicKeyJwk, rotatedAt: null, mat: 1 });
const fail = () => { throw new TypeError("fetch failed"); };
let n = 0;
async function lineFor(nest) {
  const o = `http://nest-${++n}.test:9555`;
  nests.set(o, nest);
  diag.clearProbe("sync");
  const handed = await handOverAfterUnauthorized(o);
  const text = diag.getProbeText("sync", "sync");
  const line = text.split("\n").find((l) => l.includes("nest handover after 401")) ?? "";
  return { handed, line };
}

{
  const { line } = await lineFor({ get: () => json(500, { error: "boom" }), post: fail });
  ok(/result=unreachable get=500\b/.test(line), "1 GET 500 → unreachable get=500", line);
}
{
  const { line } = await lineFor({ get: fail, post: fail });
  ok(/result=unreachable get=net\b/.test(line), "2 GET throws → unreachable get=net", line);
}
{
  const { line } = await lineFor({ get: () => new Response("<html>", { status: 200 }), post: fail });
  ok(/result=not_own no_nest_key unreadable\b/.test(line), "3 GET 200 without JSON → not_own no_nest_key unreadable", line);
}
{
  const { line } = await lineFor({ get: goodGet, post: () => json(503, { ok: false, error: "registry_unreachable" }) });
  ok(/result=unreachable post=503 registry_unreachable\b/.test(line), "4 POST 503 → unreachable post=503 registry_unreachable", line);
}
{
  const { line } = await lineFor({ get: goodGet, post: () => json(429, { ok: false, error: "too_many_auth_failures" }) });
  ok(/result=unreachable post=429 too_many_auth_failures\b/.test(line), "5 POST 429 → unreachable post=429 too_many_auth_failures", line);
}
{
  const { line } = await lineFor({ get: goodGet, post: fail });
  ok(/result=unreachable post=net\b/.test(line), "6 POST throws → unreachable post=net", line);
}
{
  const { line } = await lineFor({ get: goodGet, post: () => json(403, { ok: false, error: "refused" }) });
  ok(/result=refused post=403 refused\b/.test(line), "7 POST 403 → refused post=403 refused", line);
}
{
  const { line } = await lineFor({ get: goodGet, post: () => json(502, { error: "Hallo <script> du" }) });
  ok(/result=unreachable post=502$/.test(line.trim()) && !line.includes("Hallo"), "8 a foreign error text stays out of the line", line);
}
{
  const { handed, line } = await lineFor({ get: goodGet, post: () => json(200, { ok: true }) });
  ok(handed === true && /result=handed$/.test(line.trim()), "9 POST 200 → handed, no reason", line);
}
{
  // 10: the same Nest again at once — no second try, but a line that says so.
  const o = `http://nest-${n}.test:9555`;
  diag.clearProbe("sync");
  const handed = await handOverAfterUnauthorized(o);
  const line = diag.getProbeText("sync", "sync").split("\n").find((l) => l.includes("nest handover after 401")) ?? "";
  ok(handed === false && /result=skipped \(quiet hand-over tried within 10 min\)/.test(line), "10 a second 401 within 10 min says it skipped", line);
}

{
  let posted = 0;
  const { handed, line } = await lineFor({
    get: () => json(200, { deviceId: nestId, publicKeyJwk: nestKeys.publicKeyJwk, rotatedAt: null }),
    post: () => { posted++; return json(200, { ok: true }); },
  });
  ok(handed === false && posted === 0 && /result=unsupported no_mat\b/.test(line), "11 GET without mat → unsupported no_mat, nothing posted", line);
}

console.log(failed === 0 ? "\nALL PASS" : `\n${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
