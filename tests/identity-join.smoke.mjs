// 3301 (F3) — an own identity comes onto a second own device: the REAL client
// code (registry pot, join request/grant/complete) against the REAL server.
//
// Two devices of one person (A, B) each get their own localStorage; the device
// sync between them is replaced by handing the events over directly.
//
// WHAT IS MEASURED:
//   1. A makes a separated profile P (server create at FSK 12); P's keys stand
//      in A's identity key store, and the list entry A sends carries no key,
//      no secret, no device id.
//   2. B takes the entry over and asks with a key pair of its OWN (a new id).
//   3. A grants it: the profile's account secret reaches B sealed to B's new
//      key; the server takes B into P's cluster with A's proof (one AL-ID,
//      one root), B lays P down as a switchable profile with the same secret.
//   4. Nothing is asked twice within ten minutes; a carried identity is not
//      asked for at all.
//   5. A hidden identity is neither sent nor granted.
//   6. A grant that names another anchor is refused on B.
//
// Runs as:  npx tsx tests/identity-join.smoke.mjs

import { spawn } from "node:child_process";
import { unlinkSync, existsSync } from "node:fs";
import { webcrypto } from "node:crypto";
import { createRequire } from "node:module";
import { smokePort } from "../signaling-server/test-port.mjs";
import { smokeDbPath } from "../signaling-server/test-db.mjs";

// One localStorage per device; `on(dev)` switches which one the app code sees.
const stores = { A: new Map(), B: new Map() };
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

const TEST_DB = smokeDbPath("identity-join-smoke.db");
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
const listSync = await import("../src/app/lib/identities/identity-list-sync.ts");
const join = await import("../src/app/lib/identities/identity-join.ts");
const recovery = await import("../src/app/lib/identities/identity-recovery.ts");
const { getDeviceSync } = await import("../src/app/lib/device-sync.ts");

// The device sync between A and B: events are caught and handed over by hand.
const sent = [];
const sync = getDeviceSync();
sync.broadcast = async (event) => { sent.push({ to: "*", event }); };
sync.sendEventTo = (to, event) => { sent.push({ to, event }); };
const take = (type, kind) => {
  const i = sent.findIndex((s) => s.event.type === type && s.event.payload?.kind === kind);
  return i < 0 ? null : sent.splice(i, 1)[0];
};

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

try {
  await waitForReady();
  const HASH = "eudi-hash-3301-join";
  const KA = await makeIdentity();
  const KB = await makeIdentity();
  ok((await post("/eudi/register", await signEudiRegister(KA, HASH))).status === 200, "setup: A registers the anchor");
  ok((await post("/fsk/self-set", await signFskSelfSet(KA, 12))).status === 200, "setup: the account is at 12");

  on("A");
  const mainA = await appIdentity(KA, "Anna");
  localStorage.setItem("aregoland_identity", JSON.stringify(mainA));
  localStorage.setItem("aregoland_eudi_hash", HASH);
  profiles.ensureProfilesInitialized(KA.id);
  on("B");
  localStorage.setItem("aregoland_identity", JSON.stringify(await appIdentity(KB, "Anna")));
  localStorage.setItem("aregoland_eudi_hash", HASH);
  profiles.ensureProfilesInitialized(KB.id);

  // 1.
  on("A");
  const p = await profiles.createSeparatedProfile("Lena B.", HASH, mainA);
  profiles.switchProfile(KA.id);
  const aKeys = keysStore.readIdentityKeys(p.id);
  ok(!!aKeys && aKeys.deviceId === p.deviceId && aKeys.profileRoot === p.id && aKeys.eudiHash === HASH,
    "1: P's keys stand in A's identity key store (own id, root, anchor)");
  const items = listSync.readOwnIdentityItems();
  ok(items.length === 1 && items[0].id === p.id && items[0].nickname === "Lena B.", "1: A sends P's list entry");
  const wire = JSON.stringify(items);
  ok(!wire.includes("privateKeyJwk") && !wire.includes("publicKeyJwk") && !wire.includes("deviceIds")
    && !wire.includes("accountSecret") && !wire.includes(aKeys.accountSecret ?? "__none__"),
    "1: the entry carries no key, no secret, no device id");

  // 2.
  on("B");
  ok(listSync.applyOwnIdentityItem(items[0]), "2: B takes the entry over");
  ok(registry.getIdentity(p.id)?.nickname === "Lena B.", "2: B's registry knows P");
  const asked = await join.askForMissingIdentities(1_000_000);
  const request = take("identity_join", "request");
  ok(asked === 1 && !!request && request.to === "*", "2: B asks its own devices");
  ok(request.event.payload.deviceId !== p.deviceId && request.event.payload.deviceId !== KB.id,
    "2: with an id of its OWN for P (not A's, not B's main)");

  // 4.
  ok(await join.askForMissingIdentities(1_000_000 + 60_000) === 0 && !take("identity_join", "request"),
    "4: not asked again within ten minutes");

  // 3.
  on("A");
  // 3301 (F4): P has a recovery key on A — the grant carries it to B.
  localStorage.setItem(`__p_${p.id}__aregoland_account_secret`, "secret-P");
  profiles.syncIdentityRegistry();
  ok(await recovery.ensureRecoveryKeys() === 1, "3: setup: P's recovery key set on A");
  const aRecoveryD = keysStore.readIdentityKeys(p.id)?.recoveryPrivateJwk?.d;
  const grant = await join.grantJoin(request.event.payload, "device-B");
  const grantEv = take("identity_join", "grant");
  ok(!!grant && grantEv?.to === "device-B", "3: A grants it, live to B only");
  ok(!JSON.stringify(grant).includes(keysStore.readIdentityKeys(p.id).accountSecret), "3: the secret travels sealed");
  const secretA = keysStore.readIdentityKeys(p.id).accountSecret;
  ok(typeof secretA === "string" && localStorage.getItem(`__p_${p.id}__aregoland_account_secret`) === secretA,
    "3: P got its account secret, in its own stand too");
  on("B");
  ok(await join.completeJoin(grantEv.event.payload), "3: B links itself into P's cluster");
  const bKeys = keysStore.readIdentityKeys(p.id);
  ok(!!bKeys && bKeys.deviceId === request.event.payload.deviceId && bKeys.accountSecret === secretA && bKeys.profileRoot === p.id,
    "3: B keeps its own key, the same secret and root");
  ok(!!bKeys.recoveryPrivateJwk?.d && bKeys.recoveryPrivateJwk.d === aRecoveryD,
    "3: and the profile's recovery key, sealed in the grant");
  const bMeta = profiles.listProfiles().find((x) => x.id === p.id);
  ok(!!bMeta && bMeta.isSeparated && bMeta.deviceId === bKeys.deviceId, "3: P is a switchable profile on B");
  ok(localStorage.getItem(`__p_${p.id}__aregoland_account_secret`) === secretA
    && localStorage.getItem(`__p_${p.id}__aregoland_eudi_hash`) === HASH, "3: P's stand on B carries secret and anchor");
  const rows = (() => {
    const db = new Database(TEST_DB, { readonly: true });
    try {
      return db.prepare(`SELECT device_id, profile_root, is_separated FROM eudi_identity_link WHERE profile_root = ?`).all(p.id);
    } finally { db.close(); }
  })();
  ok(rows.length === 2 && rows.every((r) => r.is_separated === 1) && rows.some((r) => r.device_id === bKeys.deviceId),
    "3: the server holds P's cluster with both devices");
  ok(await join.askForMissingIdentities(5_000_000) === 0, "4: a carried identity is not asked for");

  // 6.
  on("B");
  ok(!(await join.completeJoin({ ...grantEv.event.payload, eudiHash: "other-anchor" })), "6: a grant naming another anchor is refused");

  // 5.
  on("A");
  const h = await profiles.createSeparatedProfile("Versteckt", HASH, mainA);
  profiles.switchProfile(KA.id);
  profiles.setProfileHidden(h.id, true);
  ok(!listSync.readOwnIdentityItems().some((i) => i.id === h.id), "5: a hidden identity is not sent");
  const g = await join.grantJoin({ kind: "request", identityId: h.id, deviceId: "AC-0000", publicKeyJwk: aKeys.publicKeyJwk }, "device-B");
  ok(g === null, "5: nor granted on request");

  // 7. 3301 (F5): the app's own proofs put A's profiles on A's push channel.
  on("A");
  const { pushIdentityProofs } = await import("../src/app/lib/identities/push-identities.ts");
  const { pushSignedStringV2 } = await import("../src/app/lib/signal/push-wakeup.ts");
  const TOKEN = "fcm-token-3301-join";
  const ts = new Date().toISOString();
  const proofs = await pushIdentityProofs(KA.id, "fcm", ts, TOKEN);
  ok(proofs.length === 2 && proofs.some((x) => x.device_id === p.deviceId) && proofs.some((x) => x.device_id === h.deviceId),
    "7: proofs for both profiles on A");
  const callerSig = Buffer.from(await webcrypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, KA.priv,
    new TextEncoder().encode(pushSignedStringV2("push-register", [KA.id, "fcm", ts, TOKEN])))).toString("base64");
  const reg = await post("/push/register", { device_id: KA.id, token: TOKEN, provider: "fcm", timestamp: ts, public_key_jwk: KA.jwk, sig_v: 2, signature: callerSig, identities: proofs });
  const holders = (() => {
    const db = new Database(TEST_DB, { readonly: true });
    try { return db.prepare(`SELECT device_id FROM push_tokens WHERE token = ?`).all(TOKEN).map((r) => r.device_id).sort().join(","); }
    finally { db.close(); }
  })();
  ok(reg.status === 200 && holders === [KA.id, p.deviceId, h.deviceId].sort().join(","), "7: the server takes the app's proofs — one channel, three identities");

  // 8. 3301 (F7): A deletes P — the server ends P on BOTH devices, B drops its half.
  on("A");
  await profiles.deleteProfile(p.id, HASH, mainA);
  const rowsLeft = (() => {
    const db = new Database(TEST_DB, { readonly: true });
    try { return db.prepare(`SELECT COUNT(*) AS n FROM eudi_identity_link WHERE profile_root = ?`).get(p.id).n; }
    finally { db.close(); }
  })();
  ok(rowsLeft === 0, "8: deleting P on A ends P's rows on both devices");
  ok(!keysStore.readIdentityKeys(p.id) && !registry.getIdentity(p.id), "8: A dropped P locally");
  on("B");
  ok(listSync.applyOwnIdentityRemoved(p.id), "8: B takes the removal from the identity list");
  await new Promise((r) => setTimeout(r, 50));
  ok(!keysStore.readIdentityKeys(p.id) && !registry.getIdentity(p.id) && !profiles.listProfiles().some((x) => x.id === p.id)
    && localStorage.getItem(`__p_${p.id}__aregoland_identity`) === null, "8: B dropped keys, record, list entry and stand");

  // 9. 3505: a Haus profile as the join dialog makes it has NO put-away stand
  // (nobody ever switched to it) — its sibling's request must still be granted.
  on("A");
  const q = await profiles.createSeparatedProfile("Haus Q", HASH, mainA);
  profiles.switchProfile(KA.id);
  for (let i = localStorage.length - 1; i >= 0; i--) {
    const k = localStorage.key(i);
    if (k && k.startsWith(`__p_${q.id}__`)) localStorage.removeItem(k);
  }
  const qKeysBefore = keysStore.readIdentityKeys(q.id);
  if (qKeysBefore?.accountSecret) keysStore.writeIdentityKeys({ ...qKeysBefore, accountSecret: undefined });
  ok(localStorage.getItem(`__p_${q.id}__aregoland_identity`) === null && !keysStore.readIdentityKeys(q.id)?.accountSecret,
    "9: setup: Q has no stand and no secret on A");
  const qItem = listSync.readOwnIdentityItems().find((i) => i.id === q.id);
  on("B");
  ok(!!qItem && listSync.applyOwnIdentityItem(qItem), "9: B takes Q's entry over");
  await join.askForMissingIdentities(10_000_000);
  const qRequest = take("identity_join", "request");
  on("A");
  const qGrant = qRequest ? await join.grantJoin(qRequest.event.payload, "device-B") : null;
  const qGrantEv = take("identity_join", "grant");
  ok(!!qGrant && !!qGrantEv, "9: A grants Q although Q has no stand");
  ok(!!keysStore.readIdentityKeys(q.id)?.accountSecret, "9: Q's secret is kept with its keys on A");
  on("B");
  ok(!!qGrantEv && await join.completeJoin(qGrantEv.event.payload), "9: B links itself into Q's cluster");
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
