// Smoke test for the 2949h provider fixes (tile 10 Cloud audit).
//
// Covered (pure logic, no browser):
//   • URL rules: ensureUrlScheme, normalizeNextcloudUrl, providerUrlProblem
//     (other schemes refused, password over plain http to the internet refused,
//     home network allowed, S3 unaffected)
//   • native HTTP door refuses Basic auth over plain http to the internet
//   • Google login return: TTL on the pending verifier, wrong state left alone,
//     `error` parameter → cancelled, verifier always cleared once it is ours
//   • transfer engine: a resumed multipart session the provider no longer knows
//     (404) is replaced, and a session whose parts no longer match the source
//     is dropped and started fresh (never mixed)
//
// Runs as:  npx tsx tests/cloud-provider-2949h.smoke.mjs

import assert from "node:assert";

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
globalThis.addEventListener ??= () => {};
globalThis.removeEventListener ??= () => {};
const events = [];
globalThis.dispatchEvent = (e) => { events.push(e); return true; };
globalThis.CustomEvent ??= class extends Event { constructor(n, o) { super(n); this.detail = o?.detail; } };
let currentUrl = new URL("https://app.example/");
Object.defineProperty(globalThis, "location", {
  configurable: true,
  get: () => ({ search: currentUrl.search, pathname: currentUrl.pathname, hash: currentUrl.hash, origin: currentUrl.origin }),
});
globalThis.history = { replaceState: (_s, _t, url) => { currentUrl = new URL(url, currentUrl.origin); } };

let failures = 0;
async function test(name, fn) {
  try { await fn(); console.log("ok  ", name); }
  catch (err) { failures++; console.error("FAIL", name, "\n   ", err?.stack || err); }
}

// ── URL rules ─────────────────────────────────────────────────────────────────
// 3835h (card 10): the provider rules run in the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const url = await import("../src/app/lib/cloud-provider-url.ts");

await test("ensureUrlScheme adds https only to a bare host", () => {
  assert.equal(url.ensureUrlScheme(" s3.example.org "), "https://s3.example.org");
  assert.equal(url.ensureUrlScheme("http://nas:8080"), "http://nas:8080");
  assert.equal(url.ensureUrlScheme("ftp://x.org"), "ftp://x.org");
});

await test("normalizeNextcloudUrl cuts to the server root", () => {
  assert.equal(url.normalizeNextcloudUrl("cloud.example.de/index.php/apps/files/?dir=/"), "https://cloud.example.de");
  assert.equal(url.normalizeNextcloudUrl("https://x.de/nextcloud/remote.php/dav/files/me/"), "https://x.de/nextcloud");
  assert.equal(url.normalizeNextcloudUrl("https://x.de/nextcloud///"), "https://x.de/nextcloud");
});

await test("providerUrlProblem: schemes and cleartext passwords", () => {
  assert.equal(url.providerUrlProblem("webdav", "ftp://x.org"), url.URL_BAD_SCHEME);
  assert.equal(url.providerUrlProblem("custom-s3", "file:///etc"), url.URL_BAD_SCHEME);
  assert.equal(url.providerUrlProblem("webdav", "http://dav.example.org"), url.URL_INSECURE_HTTP);
  assert.equal(url.providerUrlProblem("nextcloud", "http://cloud.example.org"), url.URL_INSECURE_HTTP);
  assert.equal(url.providerUrlProblem("webdav", "http://192.168.1.10/dav"), null);
  assert.equal(url.providerUrlProblem("nextcloud", "http://nas.local"), null);
  assert.equal(url.providerUrlProblem("nextcloud", "http://raspberrypi"), null);
  // 2949aa: CGNAT/Tailscale and private-only names count as home network.
  // 3005g: carrier-grade NAT / Tailscale IPs are not home network any more.
  assert.equal(url.providerUrlProblem("webdav", "http://100.101.102.103/dav"), url.URL_INSECURE_HTTP);
  assert.equal(url.providerUrlProblem("webdav", "http://100.64.0.1/dav"), url.URL_INSECURE_HTTP);
  assert.equal(url.isLocalNetworkHost("100.101.102.103"), false);
  assert.equal(url.providerUrlProblem("webdav", "https://100.101.102.103/dav"), null);
  assert.equal(url.providerUrlProblem("webdav", "http://100.128.0.1/dav"), url.URL_INSECURE_HTTP);
  assert.equal(url.providerUrlProblem("webdav", "http://nas.tail1234.ts.net/dav"), null);
  assert.equal(url.providerUrlProblem("nextcloud", "http://nas.home"), null);
  assert.equal(url.providerUrlProblem("nextcloud", "http://cloud.internal"), null);
  assert.equal(url.providerUrlProblem("custom-s3", "http://s3.example.org"), null); // SigV4, no password on the wire
  assert.equal(url.providerUrlProblem("webdav", "dav.example.org"), null); // becomes https
  assert.equal(url.providerUrlProblem("webdav", ""), null);
});

// ── native HTTP door ──────────────────────────────────────────────────────────
const http = await import("../src/app/lib/native/http.ts");

await test("native HTTP refuses Basic auth over plain http to the internet", async () => {
  await assert.rejects(
    http.nativeHttpRequest({ method: "GET", url: "http://dav.example.org/x", headers: { Authorization: "Basic abc" } }),
    (e) => e.message === url.URL_INSECURE_HTTP,
  );
  // Home network passes the check (then fails only because there is no Tauri here).
  await assert.rejects(
    http.nativeHttpRequest({ method: "GET", url: "http://192.168.0.2/x", headers: { authorization: "Basic abc" } }),
    (e) => e.message === "native_http_unavailable",
  );
});

// ── Google login return ───────────────────────────────────────────────────────
const pkce = await import("../src/app/lib/cloud-oauth-pkce.ts");
const pendingKey = () => [...store.keys()].find((k) => /pkce/i.test(k));

function remember(state, createdAt) {
  pkce.rememberPendingPkce({
    state, provider: "google-drive", label: "Google Drive", owner: "dev-1",
    redirectUri: "https://app.example/", clientId: "cid", codeVerifier: "v".repeat(64), createdAt,
  });
}

await test("consumePendingPkce: wrong state stays, expired is removed", () => {
  remember("s1", Date.now());
  assert.equal(pkce.consumePendingPkce("other"), null);
  assert.ok(pendingKey(), "another tab's return must not remove our login");
  assert.ok(pkce.consumePendingPkce("s1"));
  assert.equal(pendingKey(), undefined, "single use");

  remember("s2", Date.now() - pkce.PENDING_PKCE_TTL_MS - 1000);
  assert.equal(pkce.consumePendingPkce("s2"), null);
  assert.equal(pendingKey(), undefined, "expired verifier is removed");
});

await test("return with error=access_denied → cancelled, verifier and URL cleared", async () => {
  remember("s3", Date.now());
  currentUrl = new URL("https://app.example/?state=s3&error=access_denied#/start");
  const res = await pkce.handleGoogleOAuthReturn("dev-1");
  assert.deepEqual(res, { kind: "failed", reason: "cancelled" });
  assert.equal(pendingKey(), undefined);
  assert.equal(currentUrl.search, "");
  assert.equal(currentUrl.hash, "#/start");
  assert.deepEqual(pkce.takeGoogleOAuthReturn(), res);
  assert.equal(pkce.takeGoogleOAuthReturn(), null, "taken once");
});

await test("return after the TTL → expired; foreign state untouched", async () => {
  remember("s4", Date.now() - pkce.PENDING_PKCE_TTL_MS - 1);
  currentUrl = new URL("https://app.example/?state=s4&code=abc");
  assert.deepEqual(await pkce.handleGoogleOAuthReturn("dev-1"), { kind: "failed", reason: "expired" });
  assert.equal(pendingKey(), undefined);

  remember("s5", Date.now());
  currentUrl = new URL("https://app.example/?state=foreign&code=abc");
  assert.deepEqual(await pkce.handleGoogleOAuthReturn("dev-1"), { kind: "none" });
  assert.ok(pendingKey(), "a return that is not ours leaves the login");
  assert.equal(currentUrl.search, "?state=foreign&code=abc", "and the URL");
  pkce.clearPendingPkce();
});

await test("return for another owner → owner_mismatch", async () => {
  remember("s6", Date.now());
  currentUrl = new URL("https://app.example/?state=s6&code=abc");
  assert.deepEqual(await pkce.handleGoogleOAuthReturn("dev-2"), { kind: "failed", reason: "owner_mismatch" });
  assert.equal(pendingKey(), undefined);
});

// ── transfer engine: multipart resume ─────────────────────────────────────────
const engine = await import("../src/app/lib/cloud-transfer-engine.ts");

function fakeS3({ deadUploadIds = new Set() } = {}) {
  const log = [];
  let next = 0;
  const sessions = new Map();
  const err = (status) => Object.assign(new Error(`s3_${status}`), { status });
  return {
    log,
    sessions,
    capabilities: { resumableUpload: true, rangeDownload: false },
    async putWhole() { log.push("putWhole"); },
    async createMultipart() { const id = `u${++next}`; sessions.set(id, new Map()); log.push(`create:${id}`); return { uploadId: id, parts: [] }; },
    async uploadPart(_k, s, n, body) {
      if (deadUploadIds.has(s.uploadId)) throw err(404);
      sessions.get(s.uploadId).set(n, body[0]);
      log.push(`part:${s.uploadId}:${n}`);
      return { etag: `e${n}-${body[0]}` };
    },
    async completeMultipart(_k, s) {
      if (deadUploadIds.has(s.uploadId)) throw err(404);
      log.push(`complete:${s.uploadId}`);
    },
    async abortMultipart(_k, s) { log.push(`abort:${s.uploadId}`); },
    async delete() {},
  };
}

const CHUNK = 4;
function bytes(fill, n = 12) { return new Uint8Array(n).fill(fill); }

await test("resume on a dead session (404) starts a fresh session once", async () => {
  store.clear();
  const dead = new Set();
  const ad = fakeS3({ deadUploadIds: dead });
  // First try: abort after part 1.
  const ac = new AbortController();
  await assert.rejects(engine.uploadFile(ad, "k1", bytes(7), {
    chunkSize: CHUNK, signal: ac.signal,
    onProgress: (u) => { if (u >= CHUNK) ac.abort(); },
  }));
  assert.deepEqual(ad.log, ["create:u1", "part:u1:1"]);
  // Provider ended the session meanwhile.
  dead.add("u1");
  await engine.uploadFile(ad, "k1", bytes(7), { chunkSize: CHUNK });
  assert.deepEqual(ad.log.slice(2), ["create:u2", "part:u2:1", "part:u2:2", "part:u2:3", "complete:u2"]);
  // Progress cleared after success: a third run starts fresh.
  await engine.uploadFile(ad, "k1", bytes(7), { chunkSize: CHUNK });
  assert.equal(ad.log.filter((l) => l.startsWith("create:")).length, 3);
});

await test("resume with changed source drops the old session (no mixed parts)", async () => {
  store.clear();
  const ad = fakeS3();
  const ac = new AbortController();
  await assert.rejects(engine.uploadFile(ad, "k2", bytes(1), {
    chunkSize: CHUNK, signal: ac.signal,
    onProgress: (u) => { if (u >= CHUNK) ac.abort(); },
  }));
  // Same size, different bytes (e.g. encrypted again with a new file key).
  await engine.uploadFile(ad, "k2", bytes(2), { chunkSize: CHUNK });
  assert.deepEqual(ad.log, [
    "create:u1", "part:u1:1",
    "abort:u1", "create:u2", "part:u2:1", "part:u2:2", "part:u2:3", "complete:u2",
  ]);
});

await test("resume with unchanged source skips the confirmed part", async () => {
  store.clear();
  const ad = fakeS3();
  const ac = new AbortController();
  await assert.rejects(engine.uploadFile(ad, "k3", bytes(5), {
    chunkSize: CHUNK, signal: ac.signal,
    onProgress: (u) => { if (u >= CHUNK) ac.abort(); },
  }));
  await engine.uploadFile(ad, "k3", bytes(5), { chunkSize: CHUNK });
  assert.deepEqual(ad.log, ["create:u1", "part:u1:1", "part:u1:2", "part:u1:3", "complete:u1"]);
});

await test("Google login only offered where Google can redirect back", () => {
  assert.equal(pkce.isGoogleRedirectOriginUsable("https://aregoland.de"), true);
  assert.equal(pkce.isGoogleRedirectOriginUsable("http://localhost:5173"), true);
  assert.equal(pkce.isGoogleRedirectOriginUsable("tauri://localhost"), false);
  assert.equal(pkce.isGoogleRedirectOriginUsable("http://tauri.localhost"), false);
  assert.equal(pkce.isGoogleRedirectOriginUsable("http://example.org"), false);
});

await test("the app start takes the Google return (after the cloud-index pot), not only the provider list", async () => {
  const { readFileSync } = await import("node:fs");
  const bg = readFileSync(new URL("../src/app/components/BackgroundPiece.tsx", import.meta.url), "utf8");
  const call = bg.indexOf("handleGoogleOAuthReturn()");
  assert.ok(call > 0, "BackgroundPiece calls handleGoogleOAuthReturn");
  assert.ok(bg.indexOf("initCloudIndexSync()") < call, "… after initCloudIndexSync");
});

if (failures) { console.error(`\n${failures} failure(s)`); process.exit(1); }
console.log("\nall ok");
