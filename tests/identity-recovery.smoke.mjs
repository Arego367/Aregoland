// 3301 (F4) — a lost phone takes none of the person's identities with it: the
// REAL client code against the REAL server.
//
// WHAT IS MEASURED:
//   1. Every identity on a device gets a recovery key; the server holds its
//      public half at the profile anchor, first wins ("taken" for a second key).
//   2. The Nest vault built on the main identity carries each identity (root,
//      secret, recovery key, hidden flag); sealed and opened again it is the
//      same; with a profile active no vault is built at all.
//   3. A fresh device (all others lost) restores the identities from the vault:
//      own key, linked into each cluster with the recovery key, the profile's
//      AL-ID inherited, the hidden one back hidden, the main profile listed first.
//   4. A recovery proof with any other key is refused by the server.
//
// Runs as:  npx tsx tests/identity-recovery.smoke.mjs


import { spawn } from "node:child_process";
import { unlinkSync, existsSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { createRequire } from "node:module";
import { smokePort } from "../signaling-server/test-port.mjs";
import { smokeDbPath } from "../signaling-server/test-db.mjs";

// One localStorage per device; `on(dev)` switches which one the app code sees.
const stores = { A: new Map(), C: new Map() };
let current = stores.A;
globalThis.localStorage = {
  getItem: (k) => (current.has(k) ? current.get(k) : null),
  setItem: (k, v) => current.set(k, String(v)),
  removeItem: (k) => current.delete(k),
  clear: () => current.clear(),
  key: (i) => Array.from(current.keys())[i] ?? null,
  get length() { return current.size; },
};
const on = (dev) => { current = stores[dev]; };
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };
globalThis.document = { addEventListener() {}, removeEventListener() {}, createElement() { return { style: {} }; }, documentElement: { style: {} }, body: {} };
try { Object.defineProperty(globalThis, "navigator", { value: { userAgent: "node", language: "de", onLine: true }, configurable: true }); } catch { /* set */ }

const TEST_DB = smokeDbPath("identity-recovery-smoke.db");
const TEST_PORT = await smokePort();
const BASE = `http://127.0.0.1:${TEST_PORT}`;
const realFetch = globalThis.fetch;
globalThis.fetch = (input, init) =>
  realFetch(typeof input === "string" && input.startsWith("/") ? BASE + input : input, init);

for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) {
  try { if (existsSync(p)) unlinkSync(p); } catch {}
}
// The server's own database driver (it lives in signaling-server/node_modules).
const Database = createRequire(new URL("../signaling-server/package.json", import.meta.url))("better-sqlite3");
const SERVER_JS = new URL("../signaling-server/server.js", import.meta.url).pathname;
const server = spawn(process.execPath, [SERVER_JS], {
  env: { ...process.env, DB_PATH: TEST_DB, PORT: TEST_PORT, NODE_ENV: "test", S3_BUCKET: "" },
  stdio: ["ignore", "pipe", "pipe"],
});
const serverOutput = [];
server.stdout.on("data", (b) => serverOutput.push(b.toString()));
server.stderr.on("data", (b) => serverOutput.push(b.toString()));
let serverExit = null;
server.on("exit", (code, signal) => { serverExit = { code, signal }; });
async function waitForReady(timeoutMs = 8000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (serverExit) throw new Error(`server ended at start (code=${serverExit.code})`);
    try { const r = await realFetch(`${BASE}/api/health`, { signal: AbortSignal.timeout(1000) }); if (r.ok) return; } catch {}
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error("server not ready");
}

const { makeIdentity, signEudiRegister, signFskSelfSet } = await import("../signaling-server/test-child-identity.mjs");
const profiles = await import("../src/app/lib/profiles.ts");
const registry = await import("../src/app/lib/identities/registry.ts");
const keysStore = await import("../src/app/lib/identities/keys.ts");
const recovery = await import("../src/app/lib/identities/identity-recovery.ts");
const { buildRecoveryVault } = await import("../src/app/lib/nest/nest-recovery.ts");
// 3835l (card 10): the vault is built by the core's cards module (card 0.134.5).
await (await import("../src/app/lib/core/app-core.ts")).whenCards();
const eudi = await import("../src/app/auth/eudi-recovery.ts");
const { registerProfileRecoveryKey, linkDeviceIntoProfile } = await import("../src/app/auth/identity.ts");
const { generateIdentityKeyPair, deriveDeviceId, exportKeyPairAsJWK, signData } = await import("../src/app/auth/crypto.ts");

let failed = 0;
const ok = (cond, msg) => { if (cond) console.log(`✓ ${msg}`); else { failed++; console.error(`✗ ${msg}`); } };
const post = async (path, body) => {
  const r = await realFetch(BASE + path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  return { status: r.status, json: await r.json().catch(() => null) };
};
async function appIdentity(ident, name) {
  return {
    deviceId: ident.id, displayName: name, publicKeyJwk: ident.jwk,
    privateKeyJwk: await webcrypto.subtle.exportKey("jwk", ident.priv),
    createdAt: "2026-10-15T00:00:00Z", keyType: "jwk", keyMaterial: "software",
  };
}
const dbGet = (sql, ...args) => {
  const db = new Database(TEST_DB, { readonly: true });
  try { return db.prepare(sql).all(...args); } finally { db.close(); }
};

try {
  await waitForReady();
  const HASH = "eudi-hash-3301-recover";
  const KA = await makeIdentity();
  const KC = await makeIdentity();
  ok((await post("/eudi/register", await signEudiRegister(KA, HASH))).status === 200, "setup: A registers the anchor");
  ok((await post("/fsk/self-set", await signFskSelfSet(KA, 12))).status === 200, "setup: the account is at 12");

  on("A");
  const mainA = await appIdentity(KA, "Anna");
  localStorage.setItem("aregoland_identity", JSON.stringify(mainA));
  localStorage.setItem("aregoland_eudi_hash", HASH);
  localStorage.setItem("aregoland_account_secret", "main-secret-A");
  profiles.ensureProfilesInitialized(KA.id);
  const p = await profiles.createSeparatedProfile("Lena B.", HASH, mainA);
  profiles.switchProfile(KA.id);
  const h = await profiles.createSeparatedProfile("Versteckt", HASH, mainA);
  profiles.switchProfile(KA.id);
  profiles.setProfileHidden(h.id, true);
  // Both profiles have their own secret (as after their first sync).
  for (const id of [p.id, h.id]) {
    localStorage.setItem(`__p_${id}__aregoland_account_secret`, `secret-${id}`);
  }
  profiles.syncIdentityRegistry();

  // 1.
  ok(await recovery.ensureRecoveryKeys() === 2, "1: both identities get a recovery key");
  const pKeys = keysStore.readIdentityKeys(p.id);
  ok(!!pKeys.recoveryPrivateJwk?.d && pKeys.recoveryPublicJwk?.d === undefined, "1: private half on the device, public half without d");
  const held = dbGet(`SELECT recovery_jwk FROM al_id_profile_anchor WHERE profile_root = ?`, p.id)[0]?.recovery_jwk;
  ok(!!held && JSON.parse(held).x === pKeys.recoveryPrivateJwk.x && !held.includes('"d"'), "1: the server holds only the public half");
  ok(await recovery.ensureRecoveryKeys() === 0, "1: nothing set twice");
  const other = await webcrypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const otherJwk = await webcrypto.subtle.exportKey("jwk", other.privateKey);
  ok(await registerProfileRecoveryKey({
    deviceId: pKeys.deviceId, publicKeyJwk: pKeys.publicKeyJwk, privateKeyJwk: pKeys.privateKeyJwk,
    profileRoot: pKeys.profileRoot, recoveryPublicJwk: recovery.recoveryPublicOf(otherJwk),
  }) === "taken", "1: a second key is refused (first wins)");

  // 2.
  const vault = buildRecoveryVault();
  ok(vault?.account_secret === "main-secret-A", "2: the vault carries the account's own secret");
  const vp = vault?.identities?.find((i) => i.id === p.id);
  const vh = vault?.identities?.find((i) => i.id === h.id);
  ok(vault?.identities?.length === 2 && vp?.account_secret === `secret-${p.id}` && vp?.profile_root === p.id
    && vp?.recovery_jwk?.d === pKeys.recoveryPrivateJwk.d, "2: each identity with root, secret and recovery key");
  ok(vh?.hidden === true && vp?.hidden === false, "2: the hidden flag travels in the vault");
  const proof = { source: "self", value: eudi.generateSelfEudiProofValue() };
  const mat = await eudi.deriveEudiRecoveryMaterial(proof);
  const opened = await eudi.openSealedRecoveryVault(mat, await eudi.sealRecoveryVault(mat, vault));
  ok(JSON.stringify(opened?.identities) === JSON.stringify(vault.identities), "2: sealed and opened, the identities are the same");
  ok(await eudi.recoveryVaultFingerprint(opened) === await eudi.recoveryVaultFingerprint(vault), "2: same fingerprint after the round trip");
  profiles.switchProfile(p.id);
  ok(buildRecoveryVault() === null, "2: with a profile active no vault is built");
  profiles.switchProfile(KA.id);

  // 3. Every device of A is lost; C comes back from the Nest.
  on("C");
  localStorage.setItem("aregoland_identity", JSON.stringify(await appIdentity(KC, "Anna")));
  localStorage.setItem("aregoland_eudi_hash", HASH);
  const restored = await recovery.restoreIdentitiesFromVault(opened.identities, HASH);
  ok(restored.length === 2, "3: both identities come back");
  const cP = keysStore.readIdentityKeys(p.id);
  ok(!!cP && cP.deviceId !== pKeys.deviceId && cP.accountSecret === `secret-${p.id}` && cP.recoveryPrivateJwk?.d === pKeys.recoveryPrivateJwk.d,
    "3: own key, the profile's secret and recovery key");
  const list = profiles.listProfiles();
  ok(list[0]?.id === KC.id && list.some((x) => x.id === p.id && !x.isHidden) && list.some((x) => x.id === h.id && x.isHidden),
    "3: main profile first, P listed, the hidden one hidden");
  ok(registry.getIdentity(h.id)?.hidden === true, "3: the registry keeps it hidden");
  const alA = dbGet(`SELECT al_id FROM al_id_registry WHERE device_id = ?`, pKeys.deviceId)[0]?.al_id;
  const alC = dbGet(`SELECT al_id FROM al_id_registry WHERE device_id = ?`, cP.deviceId)[0]?.al_id;
  ok(!!alC && alC === alA, "3: the restored device inherits the profile's AL-ID");
  ok(dbGet(`SELECT device_id FROM eudi_identity_link WHERE profile_root = ?`, p.id).some((r) => r.device_id === cP.deviceId),
    "3: the restored device stands in P's cluster");

  // 4.
  const pair = await generateIdentityKeyPair();
  const devId = await deriveDeviceId(pair.publicKey);
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const ts = new Date().toISOString();
  const wrongSig = await signData({ keyType: "jwk", privateKeyJwk: otherJwk }, "identity_link_profile_recover" + devId + HASH + p.id + ts);
  let refused = false;
  try {
    await linkDeviceIntoProfile({ deviceId: devId, publicKeyJwk, privateKeyJwk, eudiHash: HASH, profileRoot: p.id, timestamp: ts, recoveryProof: { signature: wrongSig } });
  } catch { refused = true; }
  ok(refused, "4: a recovery proof with another key is refused");
} catch (e) {
  failed++;
  console.error(e?.stack || e);
  console.error(serverOutput.slice(-20).join(""));
} finally {
  server.kill("SIGTERM");
  await new Promise((r) => setTimeout(r, 200));
  for (const p of [TEST_DB, TEST_DB + "-wal", TEST_DB + "-shm"]) {
    try { if (existsSync(p)) unlinkSync(p); } catch {}
  }
}
if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall checks passed");
process.exit(0);
