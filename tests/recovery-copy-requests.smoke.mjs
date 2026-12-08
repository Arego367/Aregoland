// Asking for the sealed recovery copy and the own devices' „Nein" (5356bf).
//
// Driven through the REAL app modules (`recovery-copy-deposit.ts`,
// `recovery-copy-requests.ts`) with real keys and the real core; the server is
// a stub that checks every signed string as `signaling-server/server.js` does
// (its own behaviour is `signaling-server/recovery-copy.smoke.mjs`).
//   1. the own device deposits the copy with its Argon2id record
//   2. a fresh device asks (signed over id, hash, time) → its request is kept
//      on the device with the time it comes
//   3. before then a fetch says waiting
//   4. the own device reads the request as open; „Nein" is signed by it over
//      the request; after it the request is no longer open
//   5. the asking device then hears „cancelled" and forgets its request
//   6. a second request, released: the copies come, the 7 words open the main
//      copy to the account secret and the Nest address; another key's words
//      open nothing
//
// Runs as:  npx tsx tests/recovery-copy-requests.smoke.mjs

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

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, verifyAnyIdentitySignature } =
  await import("../src/app/auth/crypto.ts");
const { EUDI_HASH_KEY } = await import("../src/app/auth/identity.ts");
const { setAccountSecret } = await import("../src/app/auth/account-secret.ts");
const { ACCOUNT_PROOF_FP_KEY } = await import("../src/app/auth/account-proof-fp.ts");
const { newRecoveryKey } = await import("../src/app/lib/crypto/recovery-key.ts");
const { depositRecoveryCopyIfStale } = await import("../src/app/auth/recovery-copy-deposit.ts");
const req = await import("../src/app/auth/recovery-copy-requests.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

async function device() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk, keyType: "jwk", displayName: "x", createdAt: "2026-01-01T00:00:00.000Z" };
}
const own = await device();
const fresh = await device();
const asDevice = (d) => store.set("aregoland_identity", JSON.stringify(d));

// ── the stub server ──
const HASH = "f".repeat(64);
const server = { copies: new Map(), requests: [] };
let clock = Date.now();
const verify = (jwk, sig, data) => verifyAnyIdentitySignature(jwk, sig, data);
globalThis.fetch = async (url, init) => {
  const b = JSON.parse(init.body);
  const reply = (status, body) => ({ ok: status === 200, status, json: async () => body });
  const sha = async (b64) => Buffer.from(await crypto.subtle.digest("SHA-256", Buffer.from(b64, "base64url"))).toString("hex");
  if (url === "/identity/recovery-copy") {
    if (!await verify(own.publicKeyJwk, b.signature, b.device_id + "recovery_copy" + HASH + b.tag + await sha(b.blob) + b.timestamp)) return reply(403, {});
    if (!b.kdf || b.kdf.alg !== "argon2id") return reply(400, {});
    server.copies.set(b.tag, { tag: b.tag, blob: b.blob, kdf: b.kdf });
    return reply(200, { ok: true });
  }
  if (url === "/recovery-copy/request") {
    if (!await verify(b.public_key_jwk, b.signature, b.device_id + "recovery_copy_request" + b.eudi_hash + b.timestamp)) return reply(403, {});
    if (b.eudi_hash !== HASH || !server.copies.size) return reply(200, { found: false });
    const r = { request_id: String(server.requests.length).padStart(32, "0"), requester: b.device_id, jwk: b.public_key_jwk,
      requested_at: new Date(clock).toISOString(), release_at: new Date(clock + 24 * 3600_000 * 2 ** server.requests.length).toISOString(), cancelled_at: null };
    server.requests.push(r);
    return reply(200, { found: true, request_id: r.request_id, release_at: r.release_at });
  }
  if (url === "/recovery-copy/fetch") {
    const r = server.requests.find((x) => x.request_id === b.request_id);
    if (!r || !await verify(r.jwk, b.signature, b.device_id + "recovery_copy_fetch" + b.request_id + b.timestamp)) return reply(403, {});
    if (r.cancelled_at) return reply(200, { cancelled: true });
    if (Date.parse(r.release_at) > clock) return reply(200, { waiting: true, release_at: r.release_at });
    return reply(200, { copies: [...server.copies.values()] });
  }
  if (url === "/recovery-copy/requests") {
    if (!await verify(own.publicKeyJwk, b.signature, b.device_id + "recovery_copy_requests" + b.timestamp)) return reply(403, {});
    return reply(200, { requests: server.requests.map(({ request_id, requested_at, release_at, cancelled_at }) => ({ request_id, requested_at, release_at, cancelled_at })).reverse() });
  }
  if (url === "/recovery-copy/cancel") {
    if (b.device_id !== own.deviceId || !await verify(own.publicKeyJwk, b.signature, b.device_id + "recovery_copy_cancel" + b.request_id + b.timestamp)) return reply(403, {});
    const r = server.requests.find((x) => x.request_id === b.request_id);
    if (!r) return reply(404, {});
    r.cancelled_at = new Date(clock).toISOString();
    return reply(200, { ok: true });
  }
  return reply(404, {});
};

// ── 1 ──
asDevice(own);
store.set(EUDI_HASH_KEY, HASH);
setAccountSecret("secret-main-" + "c".repeat(32));
store.set("aregoland_nest_endpoints", JSON.stringify([{ url: "https://nest.home:8765", deviceId: "n1" }]));
const key = await newRecoveryKey();
store.set(ACCOUNT_PROOF_FP_KEY, JSON.stringify({ v: 2, fp: key.fingerprint, pub: key.publicKey, kdf: key.record, links: [] }));
ok(await depositRecoveryCopyIfStale() === "deposited" && server.copies.size === 1, "1. the own device deposits the copy");
ok([...server.copies.values()][0].kdf?.salt === key.record.salt, "1. with its Argon2id record");

// ── 2 ── the fresh device (its own storage)
const ownStore = new Map(store);
store.clear();
asDevice(fresh);
const asked = await req.requestRecoveryCopy(HASH);
ok(asked.status === "requested" && req.getPendingCopyRequest()?.releaseAt === asked.releaseAt, "2. a fresh device asks; its request is kept with the time it comes");
ok(Math.abs(Date.parse(asked.releaseAt) - clock - 24 * 3600_000) < 1000, "2. 24 h later");
ok((await req.requestRecoveryCopy("0".repeat(64))).status === "no_copy", "2. another anchor: no copy");

// ── 3 ──
const w = await req.fetchRecoveryCopy();
ok(w.status === "waiting" && w.releaseAt === asked.releaseAt, "3. before then: waiting");

// ── 4 ── back on the own device
const freshStore = new Map(store);
store.clear(); for (const [k, v] of ownStore) store.set(k, v);
let heard = 0;
addEventListener(req.RECOVERY_COPY_REQUESTS_EVENT, () => { heard++; });
ok(await req.checkRecoveryCopyRequests() === true && req.getOpenRecoveryCopyRequests(clock).length === 1 && heard === 1, "4. the own device reads the request as open (and says so)");
ok(await req.cancelRecoveryCopyRequest(req.getOpenRecoveryCopyRequests(clock)[0].request_id) === true, "4. „Nein\", signed by this device");
ok(req.getOpenRecoveryCopyRequests(clock).length === 0 && req.getRecoveryCopyRequests()[0].cancelled_at, "4. no longer open");

// ── 5 ──
store.clear(); for (const [k, v] of freshStore) store.set(k, v);
ok((await req.fetchRecoveryCopy()).status === "cancelled" && req.getPendingCopyRequest() === null, "5. the asking device hears „cancelled\" and forgets its request");

// ── 6 ──
const again = await req.requestRecoveryCopy(HASH);
ok(again.status === "requested" && Math.abs(Date.parse(again.releaseAt) - clock - 48 * 3600_000) < 1000, "6. a second request waits 48 h");
clock += 49 * 3600_000;
const got = await req.fetchRecoveryCopy();
ok(got.status === "ready" && got.copies.length === 1, "6. released: the copies come");
const opened = await req.openFetchedRecoveryCopy(key.words.join(" "), got.copies);
ok(opened?.account_secret === "secret-main-" + "c".repeat(32) && opened?.nest?.[0] === "https://nest.home:8765", "6. the words open it to the secret and the Nest address");
ok(opened?.v === 2 && Array.isArray(opened?.guardian_ids), "6. read as content 2, the one reader for every version (5931q)");
ok((await req.openFetchedRecoveryCopy(key.qr, got.copies))?.profile === "main", "6. the QR text too");
const other = await newRecoveryKey();
ok(await req.openFetchedRecoveryCopy(other.words.join(" "), got.copies) === null, "6. another key's words open nothing");
req.clearPendingCopyRequest();
ok(req.getPendingCopyRequest() === null, "6. done: the request is cleared");

if (failed) { console.error(`\n${failed} check(s) FAILED`); process.exit(1); }
console.log("\nAll checks passed.");
