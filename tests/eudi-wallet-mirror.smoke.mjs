// Smoke test: the app half of the EUDI sandbox round trip (3304,
// src/app/lib/eudi-sandbox.ts + `applyWalletProvenFsk` in auth/fsk.ts).
//
//   1. `start` signs exactly `<id>eudi_sandbox_start<ts>` and accepts only an
//      openid4vp:// link back.
//   2. A raised round trip is mirrored from `/whoami` (owner proof), not from
//      the status number — and labelled `method: "eudi"`, the one origin that
//      earns the check mark.
//   3. A guardian loss afterwards (the release at 18) does not relock it.
//   4. A proven level never lowers a higher one already held.
//   5. 3304i: the proven AGE (14, 21 …) comes from /whoami too, on a key of
//      its own; a missing field changes nothing, 0 clears it.
//
// Runs as:  npx tsx tests/eudi-wallet-mirror.smoke.mjs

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
globalThis.window = globalThis.window ?? { addEventListener() {}, removeEventListener() {}, dispatchEvent() { return true; } };
globalThis.CustomEvent = globalThis.CustomEvent ?? class extends Event { constructor(t, i) { super(t); this.detail = i?.detail; } };

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, verifyData } = await import("../src/app/auth/crypto.ts");
const { loadFsk, saveFsk, relockAfterGuardianLoss, applyWalletProvenFsk, loadProvenAge, mirrorProvenAge, applyGuardianFsk } = await import("../src/app/auth/fsk.ts");
const { startEudiSandbox, readEudiSandboxStatus, mirrorWalletProvenFsk } = await import("../src/app/lib/eudi-sandbox.ts");

let failed = 0;
const check = (label, cond) => { if (cond) console.log(`  ok  ${label}`); else { failed++; console.error(`  FAIL ${label}`); } };

const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(await generateIdentityKeyPair());
const identity = { deviceId: await deriveDeviceIdFromJwk(publicKeyJwk), publicKeyJwk, privateKeyJwk, keyType: "jwk", displayName: "", createdAt: "" };

// ── 1) start ───────────────────────────────────────────────────────────────
let sent = null;
globalThis.fetch = async (url, init) => {
  sent = { url: String(url), body: JSON.parse(init.body) };
  return new Response(JSON.stringify({ transaction_id: "t".repeat(24), wallet_url: "openid4vp://?client_id=x&request_uri=y", expires_at: new Date(Date.now() + 600e3).toISOString() }), { status: 200 });
};
const started = await startEudiSandbox(identity);
check("start goes to /eudi/sandbox/start", sent?.url === "/eudi/sandbox/start");
check("start succeeded", started.ok === true);
check("the signature covers <id>eudi_sandbox_start<ts>",
  await verifyData(publicKeyJwk, sent.body.signature, identity.deviceId + "eudi_sandbox_start" + sent.body.timestamp) === true);
check("… and nothing else", await verifyData(publicKeyJwk, sent.body.signature, identity.deviceId + "fsk_self_set18" + sent.body.timestamp) === false);
globalThis.fetch = async () => new Response(JSON.stringify({ transaction_id: "t".repeat(24), wallet_url: "https://evil.example/", expires_at: new Date().toISOString() }), { status: 200 });
check("a non-openid4vp link is refused", (await startEudiSandbox(identity)).ok === false);
globalThis.fetch = async () => new Response(JSON.stringify({ error: "no_access_certificate" }), { status: 503 });
const noCert = await startEudiSandbox(identity);
check("the server's reason comes through", noCert.ok === false && noCert.errorCode === "no_access_certificate");

// ── status ─────────────────────────────────────────────────────────────────
globalThis.fetch = async () => new Response(JSON.stringify({ state: "done", proven_age: 21, proven_fsk: 18, raised: true }), { status: 200 });
const st = await readEudiSandboxStatus("t".repeat(24));
check("status done is read", st.state === "done" && st.provenFsk === 18 && st.provenAge === 21 && st.raised === true);
globalThis.fetch = async () => new Response("{}", { status: 404 });
check("an unknown round trip reads as expired", (await readEudiSandboxStatus("x".repeat(24))).state === "failed");

// ── 2) mirror from /whoami ─────────────────────────────────────────────────
store.set("aregoland_eudi_hash", "a".repeat(64));
saveFsk({ level: 6, verified: true, verifiedAt: null, method: "parent" });
// /whoami says 16 (the status claimed 18: the server's word wins).
globalThis.fetch = async (url) => {
  if (String(url).includes("/whoami")) return new Response(JSON.stringify({ fsk_stufe: 16, age_proven: 16 }), { status: 200 });
  return new Response("{}", { status: 500 });
};
const held = await mirrorWalletProvenFsk(identity);
check("the level comes from /whoami", held === 16 && loadFsk()?.level === 16);
check("labelled eudi", loadFsk()?.method === "eudi");
check("the age comes from /whoami as well", loadProvenAge() === 16);

// ── 3) the release at 18 does not relock ───────────────────────────────────
check("guardian loss keeps the proven level", relockAfterGuardianLoss() === false && loadFsk()?.level === 16);

// ── 4) never lower ─────────────────────────────────────────────────────────
saveFsk({ level: 18, verified: true, verifiedAt: null, method: "self" });
check("a proven 12 does not lower a held 18", applyWalletProvenFsk(12) === false && loadFsk()?.level === 18 && loadFsk()?.method === "self");
check("0 and 6 are no wallet levels", applyWalletProvenFsk(0) === false && applyWalletProvenFsk(6) === false);

// ── 5) the age key ─────────────────────────────────────────────────────────
check("a missing field changes nothing", mirrorProvenAge(undefined) === false && loadProvenAge() === 16);
check("14 is stored", mirrorProvenAge(14) === true && loadProvenAge() === 14);
check("a guardian order leaves the age alone", (applyGuardianFsk(6), loadProvenAge() === 14));
check("an odd value is refused", mirrorProvenAge(15) === false && loadProvenAge() === 14);
check("0 clears it", mirrorProvenAge(0) === true && loadProvenAge() === 0);

if (failed) { console.error(`eudi-wallet-mirror: ${failed} failed`); process.exit(1); }
console.log("eudi-wallet-mirror: all ok");
