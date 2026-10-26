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
//   6. Account form (passkey): with an account-key certificate the device gets a
//      seal cert signed by the account key, without any WebAuthn prompt; the
//      receiver accepts it only if the whole chain holds (forged account-key
//      cert, swapped seal key, foreign account key, identity-domain payload →
//      rejected); a rotated account key makes the own cert count as missing;
//      without an account-key certificate nothing is issued.
//   7. Presence answer (2952c): a `keys`/`sealCerts` pair learned through
//      `learnPresenceKeyAndSealCert` makes `getSealingKey` return the seal key;
//      a cert filed under the id but issued for another id, a cert only under
//      another id, or a key that is not the id's own → nothing changes.
//   8. Held openers: a guardian setting, a sealed name and a wrapped house
//      folder key sealed to a keystore device open with `getOpeningKey`; and no
//      opener in the app hands the identity's `privateKeyJwk` to a decrypt any
//      more (source guard over the switched paths).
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

const stores = { sender: new Map(), keystore: new Map(), passkey: new Map(), receiver: new Map(), presence: new Map() };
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
// Passkey stub: any WebAuthn prompt during this run is a failure (counted below).
let webauthnPrompts = 0;
globalThis.PublicKeyCredential = function PublicKeyCredential() {};
Object.defineProperty(globalThis, "navigator", {
  configurable: true,
  value: { credentials: {
    create: async () => { webauthnPrompts++; throw new Error("no prompt allowed"); },
    get: async () => { webauthnPrompts++; throw new Error("no prompt allowed"); },
  } },
});

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceId, signData } = await import("../src/app/auth/crypto.ts");
const { ensureDeviceSealKey, ensureSealCert, getOpeningKey, canonicalSealJwk, verifySealCert, getOwnSealCert, getOwnSealingKey } = await import("../src/app/lib/device-seal-key.ts");
const { learnSealCert, getSealingKey, storeLearnedIdentityKey, learnPresenceKeyAndSealCert } = await import("../src/app/lib/learned-identity-keys.ts");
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

// 6. Account form on a passkey device.
// Same payloads as `accountSealCertPayload` / `certPayload` (account-key-cert.ts), written out.
const accountSealPayload = (deviceId, sealJwk, at) => `aregoland-seal-key:v1:account|${deviceId}|${canonicalSealJwk(sealJwk)}|${at}`;
const accountCertPayload = (accountJwk) => `aregoland-account-key-cert:v1:${canonicalSealJwk(accountJwk)}`;
const pk = await makeIdentity();        // passkey device (private part only to build the test's account-key cert)
const acct = await makeIdentity();      // its account key
const acct2 = await makeIdentity();     // a later (rotated) account key
const jwkSigner = (priv) => ({ keyType: "jwk", privateKeyJwk: priv });
const acctCert = await signData(jwkSigner(pk.privateKeyJwk), accountCertPayload(acct.publicKeyJwk));
useDevice("passkey");
active.set("aregoland_identity", JSON.stringify({ deviceId: pk.deviceId, displayName: "P", publicKeyJwk: pk.publicKeyJwk, credentialId: "AAAA", createdAt: new Date().toISOString(), keyType: "webauthn" }));
active.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct.publicKeyJwk, privateKeyJwk: acct.privateKeyJwk, createdAt: new Date().toISOString() }));
ok((await ensureSealCert()) === null && !active.has("aregoland_device_seal_key"), "passkey without account-key cert: no seal cert, no seal key");
active.set("aregoland_account_key_cert", JSON.stringify({ pub: canonicalSealJwk(acct.publicKeyJwk), sig: acctCert }));
const pkCert = await ensureSealCert();
ok(pkCert?.by === "account" && canonicalSealJwk(pkCert.accountKeyJwk) === canonicalSealJwk(acct.publicKeyJwk) && pkCert.accountKeyCert === acctCert, "passkey with account-key cert: account-form seal cert issued");
ok(webauthnPrompts === 0, "no WebAuthn prompt while issuing");
const pkSeal = getOpeningKey({ deviceId: pk.deviceId, publicKeyJwk: pk.publicKeyJwk });
ok(!!pkSeal?.d && canonicalSealJwk(pkCert?.jwk) === canonicalSealJwk({ ...pkSeal, d: undefined }), "account-form cert names the device's own seal key");
ok(JSON.stringify(await ensureSealCert()) === JSON.stringify(pkCert), "second call keeps the cert");

useDevice("receiver");
ok(!!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, pkCert)), "receiver: account-form chain verifies");
// Forged chain: the account-key cert comes from ANOTHER identity.
const foreignCert = await signData(jwkSigner(other.privateKeyJwk), accountCertPayload(acct.publicKeyJwk));
ok(!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, { ...pkCert, accountKeyCert: foreignCert })), "forged chain (account-key cert by another identity) → rejected");
ok(!(await verifySealCert(other.deviceId, other.publicKeyJwk, { ...pkCert, accountKeyCert: foreignCert })), "account-form cert moved to the other identity → rejected");
// An attacker's own account key, never certified by the passkey identity.
const evilAcct = await makeIdentity();
const at6 = pkCert.at + 1;
const evilSig = await signData(jwkSigner(evilAcct.privateKeyJwk), accountSealPayload(pk.deviceId, evilJwk, at6));
ok(!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, { jwk: JSON.parse(canonicalSealJwk(evilJwk)), at: at6, sig: evilSig, by: "account", accountKeyJwk: JSON.parse(canonicalSealJwk(evilAcct.publicKeyJwk)), accountKeyCert: acctCert })), "uncertified account key → rejected");
ok(!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, { ...pkCert, jwk: JSON.parse(canonicalSealJwk(evilJwk)) })), "tampered seal jwk → rejected");
ok(!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, { ...pkCert, at: pkCert.at + 1 })), "tampered at → rejected");
ok(!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, { ...pkCert, by: "something" })), "unknown form → rejected");
// The account key signing the IDENTITY-domain payload must not pass as either form.
const crossSig = await signData(jwkSigner(acct.privateKeyJwk), `aregoland-seal-key:v1|${pk.deviceId}|${canonicalSealJwk(pkCert.jwk)}|${pkCert.at}`);
ok(!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, { ...pkCert, sig: crossSig })), "account key over the identity-form payload → rejected");
// An old receiver (identity form only) sees the account form without `by`: the signature check fails → ignored.
const { by: _by, accountKeyJwk: _a, accountKeyCert: _c, ...asOldReceiverSees } = pkCert;
ok(!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, asOldReceiverSees)), "account form read as identity form → rejected (old receivers ignore it)");
ok(!!(await verifySealCert(hw.deviceId, hw.publicKeyJwk, cert)), "identity-form cert still verifies");
ok(await learnSealCert(pk.deviceId, pk.publicKeyJwk, pkCert), "receiver learns the account-form cert");
const pkSealed = await encryptForRecipient(pk.deviceId, pk.publicKeyJwk, new TextEncoder().encode("hallo").buffer);
useDevice("passkey");
let pkOpened = "";
try { pkOpened = new TextDecoder().decode(await decryptFromSender(pkSeal, pk.deviceId, pkSealed)); } catch { /* bleibt leer */ }
ok(pkOpened === "hallo", "passkey device opens the envelope with its seal key");

// Account key rotated: the stored account-form cert counts as missing until the new key is certified.
active.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: acct2.publicKeyJwk, privateKeyJwk: acct2.privateKeyJwk, createdAt: new Date().toISOString() }));
ok(getOwnSealCert() === null, "rotated account key: own account-form cert no longer counts");
ok((await ensureSealCert()) === null, "rotated account key without new account-key cert: nothing issued");
active.set("aregoland_account_key_cert", JSON.stringify({ pub: canonicalSealJwk(acct2.publicKeyJwk), sig: await signData(jwkSigner(pk.privateKeyJwk), accountCertPayload(acct2.publicKeyJwk)) }));
const pkCert2 = await ensureSealCert();
ok(canonicalSealJwk(pkCert2?.accountKeyJwk) === canonicalSealJwk(acct2.publicKeyJwk) && canonicalSealJwk(pkCert2?.jwk) === canonicalSealJwk(pkCert.jwk), "reissued for the new account key, same seal key");
ok(webauthnPrompts === 0, "still no WebAuthn prompt");

// Account key CONVERGED (review 2952jb, 2): the stored account-key cert still
// names the predecessor, and a passkey cannot certify the winner without a
// touch. The merge record signed by the winner carries the old cert over.
const { createAccountKeySuccession } = await import("../src/app/lib/account-key-lineage.ts");
const winner = await makeIdentity();
const merge = await createAccountKeySuccession("merge", acct2, winner);
useDevice("passkey");
active.set("aregoland_account_key", JSON.stringify({ publicKeyJwk: winner.publicKeyJwk, privateKeyJwk: winner.privateKeyJwk, createdAt: new Date(Date.now() - 86_400_000).toISOString(), lineage: [merge] }));
ok(getOwnSealCert() === null, "converged account key: the cert over the predecessor no longer counts as own");
const pkCert3 = await ensureSealCert();
ok(pkCert3?.by === "account" && canonicalSealJwk(pkCert3.accountKeyJwk) === canonicalSealJwk(winner.publicKeyJwk)
  && Array.isArray(pkCert3.lineage) && pkCert3.lineage.length === 1, "converged: reissued for the winner, carrying the merge record");
ok(webauthnPrompts === 0, "converged: still no WebAuthn prompt");
useDevice("receiver");
ok(!!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, pkCert3)), "receiver: converged chain verifies over the merge record");
const { lineage: _l, ...noLineage } = pkCert3 ?? {};
ok(!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, noLineage)), "converged cert without its merge record → rejected");
const rotate = await createAccountKeySuccession("rotate", acct2, winner);
ok(!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, { ...pkCert3, lineage: [rotate] })), "a rotate (device removal) instead of a merge → rejected");
const strangerMerge = await createAccountKeySuccession("merge", evilAcct, winner);
ok(!(await verifySealCert(pk.deviceId, pk.publicKeyJwk, { ...pkCert3, lineage: [strangerMerge] })), "a merge from a key the device never certified → rejected");

// 7. Presence answer: key + seal cert from the maps the server sends (2952c).
{
  const hw7 = await makeIdentity();
  const seal7 = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const seal7Pub = await crypto.subtle.exportKey("jwk", seal7.publicKey);
  const seal7Priv = await crypto.subtle.exportKey("jwk", seal7.privateKey);
  const cert7 = await signCert(hw7.privateKeyJwk, hw7.deviceId, seal7Pub, t0);
  const otherSeal = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const otherCert = await signCert(other.privateKeyJwk, other.deviceId, await crypto.subtle.exportKey("jwk", otherSeal.publicKey), t0);
  useDevice("presence");
  ok(!(await learnPresenceKeyAndSealCert(hw7.deviceId, other.publicKeyJwk, { [hw7.deviceId]: cert7 })), "presence: a key that is not the id's own → nothing learned");
  ok(await learnPresenceKeyAndSealCert(hw7.deviceId, hw7.publicKeyJwk, { [other.deviceId]: otherCert }), "presence: key learned beside a cert for another id");
  ok(getSealingKey(hw7.deviceId, hw7.publicKeyJwk) === hw7.publicKeyJwk, "presence: a cert for another id is ignored");
  ok(await learnPresenceKeyAndSealCert(hw7.deviceId, hw7.publicKeyJwk, { [hw7.deviceId]: otherCert }), "presence: key learned beside a cert filed under it but issued for another id");
  ok(getSealingKey(hw7.deviceId, hw7.publicKeyJwk) === hw7.publicKeyJwk, "presence: a cert issued for another id is ignored even under this id");
  ok(await learnPresenceKeyAndSealCert(hw7.deviceId, hw7.publicKeyJwk, { [hw7.deviceId]: cert7, [other.deviceId]: otherCert }), "presence: key + own cert learned");
  ok(canonicalSealJwk(getSealingKey(hw7.deviceId, hw7.publicKeyJwk)) === canonicalSealJwk(seal7Pub), "presence: sealing key = seal key");
  ok(getSealingKey(other.deviceId, other.publicKeyJwk) === other.publicKeyJwk, "presence: the other id's cert was not learned on the way");
  const env7 = await encryptForRecipient(hw7.deviceId, hw7.publicKeyJwk, new TextEncoder().encode("hallo").buffer);
  let open7 = "";
  try { open7 = new TextDecoder().decode(await decryptFromSender(seal7Priv, hw7.deviceId, env7)); } catch { /* stays empty */ }
  ok(open7 === "hallo", "presence: the keystore device opens with its seal key");
}

// 8. Held openers (2952b): every path seals through `encryptForRecipient`, so
//    the keystore device opens each with its seal key.
{
  const { encryptGuardianSettingPayload, decryptGuardianSettingPayload } = await import("../src/app/lib/guardian-settings-crypto.ts");
  const { encryptStringForRecipient, decryptStringFromSender } = await import("../src/app/lib/cross-owner-crypto.ts");
  const { wrapFolderKeyForRecipient, unwrapFolderKey } = await import("../src/app/lib/space-cloud-folder-key.ts");
  useDevice("sender");
  // Part 4 left the sender on a test seal key; the device's own one again, newer.
  ok(await learnSealCert(hw.deviceId, hw.publicKeyJwk, await signCert(hw.privateKeyJwk, hw.deviceId, seal.publicKeyJwk, t0 + 2)), "held opener: the device's seal key learned again");
  const setting = await encryptGuardianSettingPayload(hw.deviceId, hw.publicKeyJwk, '{"fsk":12}');
  const name = await encryptStringForRecipient(hw.deviceId, hw.publicKeyJwk, "Mia");
  const folderKey = { keyId: "k8", keyBytes: crypto.getRandomValues(new Uint8Array(32)) };
  const wrapped = await wrapFolderKeyForRecipient(folderKey, hw.deviceId, hw.publicKeyJwk);
  useDevice("keystore");
  const key8 = getOpeningKey(hwIdentity);
  ok(await decryptGuardianSettingPayload(key8, hw.deviceId, setting).then((t) => t === '{"fsk":12}', () => false), "held opener: guardian setting opens on the keystore device");
  ok(await decryptStringFromSender(key8, hw.deviceId, name).then((t) => t === "Mia", () => false), "held opener: sealed name opens on the keystore device");
  ok(await unwrapFolderKey(wrapped, key8, hw.deviceId).then((k) => k.keyBytes.every((b, i) => b === folderKey.keyBytes[i]), () => false), "held opener: house folder key opens on the keystore device");
  // 3764p: what the device seals for itself (a received house copy, resealed for
  // its own cloud) opens with its own opener — the seal key, not a software key.
  const ownSeal = await getOwnSealingKey(hwIdentity);
  const selfSealed = ownSeal ? await encryptForRecipient(hw.deviceId, ownSeal, new TextEncoder().encode("Kopie").buffer) : null;
  ok(!!selfSealed && await decryptFromSender(key8, hw.deviceId, selfSealed).then((b) => new TextDecoder().decode(b) === "Kopie", () => false), "held opener: a copy sealed for the keystore device itself opens there");

  const { readFileSync } = await import("node:fs");
  const files = [
    "src/app/hooks/use-inbox-listener.ts", "src/app/hooks/use-child-actions.ts",
    "src/app/lib/cross-owner-delivery.ts", "src/app/components/SpacesScreen.tsx",
    "src/app/components/SpaceCloudTab.tsx",
  ];
  const leftovers = [];
  for (const f of files) {
    readFileSync(new URL(`../${f}`, import.meta.url), "utf8").split("\n").forEach((line, i) => {
      if (/\b(identity|id)\??\.privateKeyJwk\b/.test(line)) leftovers.push(`${f}:${i + 1}`);
    });
  }
  ok(leftovers.length === 0, `held opener: no identity privateKeyJwk left in the switched paths${leftovers.length ? " — " + leftovers.join(", ") : ""}`);
}

if (failed) { console.error(`${failed} FAIL`); process.exit(1); }
console.log("device-seal-cert: alles grün");
