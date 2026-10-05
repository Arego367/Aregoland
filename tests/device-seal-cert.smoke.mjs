// Siegel-Beglaubigung eines Hardware-Geräts (Deckblatt 2952,
// `src/app/lib/device-seal-key.ts`, `learned-identity-keys.ts`,
// `cross-owner-crypto.ts`).
//
// Ein Keystore-Gerät hat kein `privateKeyJwk` und kann mit dem
// Identitäts-Schlüssel kein ECDH rechnen. Es öffnet mit seinem Siegel-Schlüssel,
// den der Identitäts-Schlüssel beglaubigt. Die Beglaubigung baut der Lauf hier
// mit einem Software-Schlüssel nach (die Keystore-Signatur ist dieselbe
// ECDSA-P-256-Signatur, nur in der Hardware gerechnet).
//
// SICHERT AB:
//   1. Ohne gelernte Beglaubigung siegelt `encryptForRecipient` wie bisher auf
//      den Identitäts-Schlüssel — ein Software-Empfänger öffnet unverändert.
//   2. Eine echte Beglaubigung wird gelernt; danach geht der Umschlag an den
//      Siegel-Schlüssel, und das Keystore-Gerät öffnet ihn über `getOpeningKey`.
//   3. Fremd unterschrieben, auf eine andere Kennung umgehängt oder der
//      Siegel-Schlüssel ausgetauscht → nicht gelernt.
//   4. Eine ältere Beglaubigung ersetzt keine neuere; neues Lernen des
//      Identitäts-Schlüssels (Anwesenheit) löscht den Siegel-Schlüssel nicht.
//   5. Ein Software-Gerät legt keine Beglaubigung an.
//
// Gegenproben (2952b, gemessen 05.10.2026), je danach zurück:
//   `verifyAnyIdentitySignature`-Prüfung in `verifySealCert` raus → rot an
//   „fremd unterschrieben", „umgehängt", „echte Beglaubigung gelernt" (4 FAIL);
//   `getSealingKey` in `encryptForRecipient` raus → rot an „Keystore-Gerät
//   öffnet den Umschlag".
//
// Läuft als:  npx tsx tests/device-seal-cert.smoke.mjs

import { webcrypto } from "node:crypto";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const stores = { sender: new Map(), keystore: new Map() };
let active = stores.sender;
function useDevice(name) { active = stores[name]; }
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

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceId, signData } = await import("../src/app/auth/crypto.ts");
const { ensureDeviceSealKey, ensureSealCert, getOpeningKey, canonicalSealJwk } = await import("../src/app/lib/device-seal-key.ts");
const { learnSealCert, getSealingKey, storeLearnedIdentityKey } = await import("../src/app/lib/learned-identity-keys.ts");
const { encryptForRecipient, decryptFromSender } = await import("../src/app/lib/cross-owner-crypto.ts");

let failed = 0;
function ok(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg);
}

async function makeIdentity() {
  const pair = await generateIdentityKeyPair();
  const { publicKeyJwk, privateKeyJwk } = await exportKeyPairAsJWK(pair);
  const deviceId = await deriveDeviceId(pair.publicKey);
  return { deviceId, publicKeyJwk, privateKeyJwk };
}

// Dieselbe Nutzlast wie `sealCertPayload` — hier ausgeschrieben, damit ein
// stiller Format-Wechsel diesen Lauf rot macht.
async function signCert(signerPrivate, deviceId, sealJwk, at) {
  const payload = `aregoland-seal-key:v1|${deviceId}|${canonicalSealJwk(sealJwk)}|${at}`;
  return { jwk: JSON.parse(canonicalSealJwk(sealJwk)), at, sig: await signData({ keyType: "jwk", privateKeyJwk: signerPrivate }, payload) };
}

async function roundTrip(recipientId, recipientJwk, openingKey) {
  const blob = await encryptForRecipient(recipientId, recipientJwk, new TextEncoder().encode("hallo").buffer);
  try {
    const plain = await decryptFromSender(openingKey, recipientId, blob);
    return new TextDecoder().decode(plain) === "hallo";
  } catch {
    return false;
  }
}

const hw = await makeIdentity();      // das Keystore-Gerät (privat nur für den Testbau der Signatur)
const other = await makeIdentity();   // ein fremdes Gerät

// Keystore-Gerät: Siegel-Schlüssel anlegen.
useDevice("keystore");
const seal = await ensureDeviceSealKey();
const hwIdentity = { deviceId: hw.deviceId, publicKeyJwk: hw.publicKeyJwk };   // kein privateKeyJwk
const opening = getOpeningKey(hwIdentity);
ok(canonicalSealJwk(opening) === canonicalSealJwk(seal.privateKeyJwk) && !!opening.d, "Keystore-Gerät öffnet mit dem Siegel-Schlüssel");
ok(getOpeningKey({ privateKeyJwk: hw.privateKeyJwk }) === hw.privateKeyJwk, "Software-Gerät öffnet mit dem Identitäts-Schlüssel");

const t0 = 1_800_000_000_000;
const cert = await signCert(hw.privateKeyJwk, hw.deviceId, seal.publicKeyJwk, t0);

// 1. Absender ohne Beglaubigung.
useDevice("sender");
ok(getSealingKey(hw.deviceId, hw.publicKeyJwk) === hw.publicKeyJwk, "ohne Beglaubigung: Siegel-Ziel = Identitäts-Schlüssel");
ok(await roundTrip(other.deviceId, other.publicKeyJwk, other.privateKeyJwk), "Software-Empfänger öffnet unverändert");
useDevice("sender");
const before = await encryptForRecipient(hw.deviceId, hw.publicKeyJwk, new TextEncoder().encode("x").buffer);
useDevice("keystore");
ok(await decryptFromSender(opening, hw.deviceId, before).then(() => false, () => true), "ohne Beglaubigung bleibt der Umschlag dem Keystore-Gerät zu (der alte Befund)");

// 3. Fälschungen.
useDevice("sender");
ok(!(await learnSealCert(hw.deviceId, hw.publicKeyJwk, await signCert(other.privateKeyJwk, hw.deviceId, seal.publicKeyJwk, t0))), "fremd unterschrieben → nicht gelernt");
ok(!(await learnSealCert(other.deviceId, other.publicKeyJwk, cert)), "auf andere Kennung umgehängt → nicht gelernt");
const evil = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const evilJwk = await crypto.subtle.exportKey("jwk", evil.publicKey);
ok(!(await learnSealCert(hw.deviceId, hw.publicKeyJwk, { ...cert, jwk: JSON.parse(canonicalSealJwk(evilJwk)) })), "ausgetauschter Siegel-Schlüssel → nicht gelernt");
ok(!(await learnSealCert(hw.deviceId, other.publicKeyJwk, cert)), "Identitäts-Schlüssel passt nicht zur Kennung → nicht gelernt");
ok(getSealingKey(hw.deviceId, hw.publicKeyJwk) === hw.publicKeyJwk, "nach den Fälschungen weiter der Identitäts-Schlüssel");

// 2. Echte Beglaubigung.
ok(await learnSealCert(hw.deviceId, hw.publicKeyJwk, cert), "echte Beglaubigung gelernt");
ok(canonicalSealJwk(getSealingKey(hw.deviceId, hw.publicKeyJwk)) === canonicalSealJwk(seal.publicKeyJwk), "Siegel-Ziel = Siegel-Schlüssel");
ok(getSealingKey(hw.deviceId, other.publicKeyJwk) === other.publicKeyJwk, "anderer Identitäts-Schlüssel unter der Kennung → kein Tausch");
const sealed = await encryptForRecipient(hw.deviceId, hw.publicKeyJwk, new TextEncoder().encode("hallo").buffer);
useDevice("keystore");
let opened = "";
try { opened = new TextDecoder().decode(await decryptFromSender(getOpeningKey(hwIdentity), hw.deviceId, sealed)); } catch { /* bleibt leer */ }
ok(opened === "hallo", "Keystore-Gerät öffnet den Umschlag");

// 4. Reihenfolge und Erhalt.
useDevice("sender");
const seal2 = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
const seal2Jwk = await crypto.subtle.exportKey("jwk", seal2.publicKey);
ok(!(await learnSealCert(hw.deviceId, hw.publicKeyJwk, await signCert(hw.privateKeyJwk, hw.deviceId, seal2Jwk, t0 - 1))), "ältere Beglaubigung ersetzt keine neuere");
storeLearnedIdentityKey(hw.deviceId, hw.publicKeyJwk, "Kim");
ok(canonicalSealJwk(getSealingKey(hw.deviceId, hw.publicKeyJwk)) === canonicalSealJwk(seal.publicKeyJwk), "neu gelernter Identitäts-Schlüssel behält den Siegel-Schlüssel");
ok(await learnSealCert(hw.deviceId, hw.publicKeyJwk, await signCert(hw.privateKeyJwk, hw.deviceId, seal2Jwk, t0 + 1)), "neuere Beglaubigung ersetzt die ältere");
ok(canonicalSealJwk(getSealingKey(hw.deviceId, hw.publicKeyJwk)) === canonicalSealJwk(seal2Jwk), "Siegel-Ziel folgt der neueren");

// 5. Software-Gerät legt keine Beglaubigung an.
useDevice("sender");
active.set("aregoland_identity", JSON.stringify({ deviceId: other.deviceId, displayName: "S", publicKeyJwk: other.publicKeyJwk, privateKeyJwk: other.privateKeyJwk, createdAt: new Date().toISOString(), keyType: "jwk" }));
ok((await ensureSealCert()) === null, "Software-Gerät: keine Beglaubigung");

if (failed) { console.error(`${failed} FAIL`); process.exit(1); }
console.log("device-seal-cert: alles grün");
