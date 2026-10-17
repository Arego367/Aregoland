// A short code of a keystore device carries its seal-key certificate (3202ab,
// `src/app/auth/share.ts`).
//
// Found on two Android emulators (Kotlin test shell, live accounts, 3202aa): B
// redeemed A's short code and kept A as a contact, A never got B. A fresh Android
// install keeps its identity key in the keystore: no `privateKeyJwk`, no ECDH with
// it. A opens a sealed blob only with its seal key (2952). B sealed the pairing
// (name + the proof of A's code) to A's IDENTITY key — the seal key was not known
// to B yet, it travels in the device list and presence. A could not open the
// proof, judged the pairing „without evidence" and dropped it (1859). On dev all
// accounts are browser accounts with software keys, so the People card's P1
// stayed green.
//
// SICHERT AB:
//   1. A keystore device's code carries its seal cert inside the code-sealed
//      part — not in the server-visible payload.
//   2. Redeeming the code learns it: B now seals to A's seal key, and A opens
//      B's sealed pairing with its opening key (the whole way, both sides).
//   3. A cert that does not belong to the code's device is not learned (B keeps
//      sealing to the identity key).
//   4. A software device's code carries no cert, and its pairing opens as before.
//
// Gegenprobe (measured 17.10.2026, then back): the learnSealCert call in
// redeemShortCode removed → red at 2 („A opens B's pairing") and at the learned
// seal key; the seal_cert line in registerShortCode removed → red at 1 and 2.
//
// Proof: tests/mutants/tests/short-code-seal-cert.smoke.mjs.patch drops the
// learnSealCert call → red at „B learned A's seal key" and „A opens B's pairing".
//
// Runs as:  npx tsx tests/short-code-seal-cert.smoke.mjs

import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const stores = { A: new Map(), B: new Map() };
let active = stores.A;
const useDevice = (name) => { active = stores[name]; };
globalThis.localStorage = {
  getItem: (k) => (active.has(k) ? active.get(k) : null),
  setItem: (k, v) => active.set(k, String(v)),
  removeItem: (k) => active.delete(k),
  clear: () => active.clear(),
  key: (i) => Array.from(active.keys())[i] ?? null,
  get length() { return active.size; },
};
globalThis.sessionStorage = { getItem: () => null, setItem: () => {}, removeItem: () => {} };
globalThis.window = globalThis;
globalThis.addEventListener = () => {};
globalThis.removeEventListener = () => {};
globalThis.dispatchEvent = () => true;
globalThis.location = { protocol: "https:", host: "localhost", hostname: "localhost", href: "https://localhost/", origin: "https://localhost" };

// The server: POST /code keeps the row, GET /code/<c> hands it out once.
const rows = new Map();
globalThis.fetch = async (url, init = {}) => {
  const path = String(url).replace(/^https?:\/\/[^/]+/, "");
  if (path === "/code" && init.method === "POST") {
    const body = JSON.parse(init.body);
    rows.set(body.code, { payload: body.payload, sealed: body.sealed });
    return new Response(JSON.stringify({ code: body.code }), { status: 200 });
  }
  const m = path.match(/^\/code\/([A-Z2-9]{6})$/);
  if (m && rows.has(m[1])) {
    const row = rows.get(m[1]);
    rows.delete(m[1]);
    return new Response(JSON.stringify(row), { status: 200 });
  }
  return new Response("{}", { status: 404 });
};

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceId, signData } = await import("../src/app/auth/crypto.ts");
const { registerShortCode, redeemShortCode, createSharePayload } = await import("../src/app/auth/share.ts");
const { decryptStringWithCode } = await import("../src/app/lib/short-code-crypto.ts");
const { ensureDeviceSealKey, canonicalSealJwk, getOpeningKey } = await import("../src/app/lib/device-seal-key.ts");
const { getSealingKey } = await import("../src/app/lib/learned-identity-keys.ts");
const { encryptStringForRecipient, decryptStringFromSender } = await import("../src/app/lib/cross-owner-crypto.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

async function makeIdentity() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  return { deviceId: await deriveDeviceId(pair.publicKey), publicKeyJwk, privateKeyJwk };
}

// A keystore device as the app stores it: no privateKeyJwk. The cert is signed
// here with the software twin of the key (the keystore computes the same ECDSA).
async function keystoreDevice(name, keys, certFor = keys) {
  useDevice(name);
  localStorage.setItem("aregoland_identity", JSON.stringify({
    deviceId: keys.deviceId, displayName: name, publicKeyJwk: keys.publicKeyJwk,
    keyType: "android-keystore", keystoreAlias: `alias-${name}`,
  }));
  const seal = await ensureDeviceSealKey();
  const at = Date.now();
  const payload = `aregoland-seal-key:v1|${certFor.deviceId}|${canonicalSealJwk(seal.publicKeyJwk)}|${at}`;
  const cert = { jwk: JSON.parse(canonicalSealJwk(seal.publicKeyJwk)), at, sig: await signData({ keyType: "jwk", privateKeyJwk: certFor.privateKeyJwk }, payload) };
  const raw = JSON.parse(localStorage.getItem("aregoland_device_seal_key"));
  localStorage.setItem("aregoland_device_seal_key", JSON.stringify({ ...raw, cert }));
  return seal;
}

function softwareDevice(name, keys) {
  useDevice(name);
  localStorage.setItem("aregoland_identity", JSON.stringify({
    deviceId: keys.deviceId, displayName: name, publicKeyJwk: keys.publicKeyJwk, privateKeyJwk: keys.privateKeyJwk, keyType: "jwk",
  }));
}

const identityOf = () => JSON.parse(localStorage.getItem("aregoland_identity"));

// B redeems A's code and seals its pairing to A; A tries to open it.
async function pairing(aKeys, code) {
  useDevice("B");
  const res = await redeemShortCode(code);
  if (!res.ok) return { redeemed: false };
  const sealed = await encryptStringForRecipient(aKeys.deviceId, res.payload.publicKeyJwk, JSON.stringify({ pairing_proof: "x".repeat(64) }));
  const sealingKey = getSealingKey(aKeys.deviceId, aKeys.publicKeyJwk);
  useDevice("A");
  let opened = false;
  try {
    const json = await decryptStringFromSender(getOpeningKey(identityOf()), aKeys.deviceId, sealed);
    opened = JSON.parse(json).pairing_proof === "x".repeat(64);
  } catch { opened = false; }
  return { redeemed: true, opened, sealingKey };
}

// ── 1 + 2: keystore A, software B ───────────────────────────────────────────
{
  const aKeys = await makeIdentity();
  const bKeys = await makeIdentity();
  const seal = await keystoreDevice("A", aKeys);
  softwareDevice("B", bKeys);
  useDevice("A");
  const { code } = await registerShortCode(createSharePayload(identityOf()));
  const row = rows.get(code);
  ok(!row.payload.includes("aregoland-seal") && !JSON.stringify(row.payload).includes(canonicalSealJwk(seal.publicKeyJwk).slice(10, 40)),
    "1: the seal cert is not in the server-visible payload");
  const inner = JSON.parse(await decryptStringWithCode(code, row.sealed));
  ok(!!inner.seal_cert && canonicalSealJwk(inner.seal_cert.jwk) === canonicalSealJwk(seal.publicKeyJwk),
    "1: the keystore device's code carries its seal cert in the code-sealed part");
  const r = await pairing(aKeys, code);
  ok(r.redeemed, "2: B redeems A's code");
  ok(canonicalSealJwk(r.sealingKey) === canonicalSealJwk(seal.publicKeyJwk), "2: B learned A's seal key from the code");
  ok(r.opened, "2: A opens B's pairing (the proof is readable on the keystore device)");
}

// ── 3: a cert signed for another device is not learned ──────────────────────
{
  stores.A.clear(); stores.B.clear();
  const aKeys = await makeIdentity();
  const stranger = await makeIdentity();
  await keystoreDevice("A", aKeys, stranger);
  softwareDevice("B", await makeIdentity());
  useDevice("A");
  const { code } = await registerShortCode(createSharePayload(identityOf()));
  const r = await pairing(aKeys, code);
  ok(r.redeemed && canonicalSealJwk(r.sealingKey) === canonicalSealJwk(aKeys.publicKeyJwk),
    "3: a cert for another device is not learned — B keeps the identity key");
}

// ── 4: a software device's code carries no cert, its pairing opens ──────────
{
  stores.A.clear(); stores.B.clear();
  const aKeys = await makeIdentity();
  softwareDevice("A", aKeys);
  softwareDevice("B", await makeIdentity());
  useDevice("A");
  const { code } = await registerShortCode(createSharePayload(identityOf()));
  const inner = JSON.parse(await decryptStringWithCode(code, rows.get(code).sealed));
  ok(!("seal_cert" in inner), "4: a software device's code carries no seal cert");
  const r = await pairing(aKeys, code);
  ok(r.opened, "4: A (software) opens B's pairing as before");
}

if (failed) {
  console.error(`short-code-seal-cert: ${failed} failed`);
  process.exit(1);
}
console.log("short-code-seal-cert: all passed");
process.exit(0);
