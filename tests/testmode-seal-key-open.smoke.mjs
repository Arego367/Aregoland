// Check run: the scenario connection.seal-key-open (2952ni, the 2952mc checks
// as a test-device scenario; src/app/lib/testmode/seal-key-open.ts).
//
// SICHERT AB:
//   1. A hardware-keyed device (no privateKeyJwk) with its checked seal cert:
//      the guardian setting, the join name and the foreign-owner file with its
//      name all open through `getOpeningKey`.
//   2. A software device: senders seal to its identity key, all three open.
//   3. A forged cert (another signer) or none: the target step refuses with a
//      sentence, nothing is sealed to a key no sender would accept.
//
// Mutant (tests/mutants/tests/testmode-seal-key-open.smoke.mjs.patch):
// `getOpeningKey` back to the software-only key → the hardware device opens
// nothing (red at 1).
//
// Runs as:  npx tsx tests/testmode-seal-key-open.smoke.mjs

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
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceId, signData } = await import("../src/app/auth/crypto.ts");
const { ensureDeviceSealKey, canonicalSealJwk } = await import("../src/app/lib/device-seal-key.ts");
const { SEAL_PATHS, sealAndOpen, sealTarget } = await import("../src/app/lib/testmode/seal-key-open.ts");

let failed = 0;
function ok(cond, msg) {
  if (cond) console.log(`✓ ${msg}`);
  else { failed++; console.error(`✗ ${msg}`); }
}
async function makeIdentity() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceId(pair.publicKey), publicKeyJwk, privateKeyJwk };
}
// the same payload as `sealCertPayload`, signed as the Keystore would (ECDSA P-256)
async function signCert(signerPrivate, deviceId, sealJwk, at) {
  const payload = `aregoland-seal-key:v1|${deviceId}|${canonicalSealJwk(sealJwk)}|${at}`;
  return { jwk: JSON.parse(canonicalSealJwk(sealJwk)), at, sig: await signData({ keyType: "jwk", privateKeyJwk: signerPrivate }, payload) };
}
async function runAll(identity, target) {
  const out = {};
  for (const p of SEAL_PATHS) out[p] = await sealAndOpen(p, identity, target, "n1").then(() => "ok", (e) => e.message);
  return out;
}

// 1. hardware-keyed device
const hw = await makeIdentity();
const seal = await ensureDeviceSealKey();
const cert = await signCert(hw.privateKeyJwk, hw.deviceId, seal.publicKeyJwk, Date.now());
const hwIdentity = { deviceId: hw.deviceId, publicKeyJwk: hw.publicKeyJwk };
const hwTarget = await sealTarget(hwIdentity, cert);
ok(canonicalSealJwk(hwTarget) === canonicalSealJwk(seal.publicKeyJwk), "hardware device: senders seal to its seal key");
const hwRes = await runAll(hwIdentity, hwTarget);
for (const p of SEAL_PATHS) ok(hwRes[p] === "ok", `hardware device opens ${p} (${hwRes[p]})`);

// 2. software device
const sw = await makeIdentity();
const swTarget = await sealTarget(sw, null);
ok(swTarget === sw.publicKeyJwk, "software device: senders seal to its identity key");
const swRes = await runAll(sw, swTarget);
for (const p of SEAL_PATHS) ok(swRes[p] === "ok", `software device opens ${p} (${swRes[p]})`);

// 3. forged or missing cert
const other = await makeIdentity();
const forged = await signCert(other.privateKeyJwk, hw.deviceId, seal.publicKeyJwk, Date.now());
ok(await sealTarget(hwIdentity, forged).then(() => false, (e) => /Prüfung/.test(e.message)), "a foreign-signed cert is refused at the target step");
ok(await sealTarget(hwIdentity, null).then(() => false, (e) => /kein Siegel-Zertifikat/.test(e.message)), "no cert on a hardware device is refused at the target step");

if (failed) { console.error(`\n${failed} check(s) failed`); process.exit(1); }
console.log("\nall green");
