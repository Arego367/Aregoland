// Konto-Schlüssel-Beglaubigung (Aufgabe 834, Weg a) — das Fundament für die
// Verwalter-Identitäts-Bindung (Geräte-Liste 834o + Bridge 834p).
//
// Sichert die dreigliedrige Kette ab (Geräte-ID → Geräte-Schlüssel → Konto-Schlüssel
// → Nutzlast), die verifyAccountKeyChain prüft:
//   • Software-Konto erstellt das Zertifikat touch-frei; getAccountKeyCertSig liest es.
//   • Gültige Kette geht auf.
//   • Verändertes Payload / gefälschtes Zertifikat / fehlende Felder → abgelehnt.
//   • FALSCHE Geräte-ID (self-cert scheitert) → abgelehnt.
//   • FREMDER Konto-Schlüssel (server-untergeschoben) → abgelehnt — DAS Kernziel:
//     der Server kann keinen eigenen Konto-Schlüssel unter fremder Geräte-ID binden,
//     weil er die Geräte-Beglaubigung dafür nicht fälschen kann.
//   • Fingerabdruck-Konto ohne Touch-Erlaubnis (Hintergrund) → kein Zertifikat.
//
// Läuft als:  npx tsx tests/account-key-cert.smoke.mjs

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

const { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk, signData } =
  await import("../src/app/auth/crypto.ts");
const { ensureAccountKeyCert, getAccountKeyCertSig, verifyAccountKeyChain } =
  await import("../src/app/lib/account-key-cert.ts");
const { signWithAccountKey } = await import("../src/app/lib/account-key.ts");

let failed = 0;
function ok(cond, msg) { if (!cond) { console.error("FAIL:", msg); failed++; } else console.log("ok:", msg); }

// ── Aufbau: Software-Identität (Geräte-ID = Fingerabdruck) + Konto-Schlüssel ──
const idPair = await generateIdentityKeyPair();
const { publicKeyJwk: idPub, privateKeyJwk: idPriv } = await exportKeyPairAsJWK(idPair);
const deviceId = await deriveDeviceIdFromJwk(idPub); // 24-hex, 96-bit → self-zertifizierend
store.set("aregoland_identity", JSON.stringify({
  deviceId, publicKeyJwk: idPub, privateKeyJwk: idPriv, keyType: "jwk",
  displayName: "Test", createdAt: "2026-01-01T00:00:00.000Z",
}));

const acctPair = await generateIdentityKeyPair();
const { publicKeyJwk: acctPub, privateKeyJwk: acctPriv } = await exportKeyPairAsJWK(acctPair);
store.set("aregoland_account_key", JSON.stringify({
  publicKeyJwk: acctPub, privateKeyJwk: acctPriv, createdAt: "2026-01-01T00:00:00.000Z",
}));

// ── 1. Zertifikat erstellen (Software → touch-frei) ──
const cert = await ensureAccountKeyCert({ allowTouch: false });
ok(!!cert, "Software-Konto: Zertifikat touch-frei erstellt");
ok(getAccountKeyCertSig() === cert, "getAccountKeyCertSig liefert das gespeicherte Zertifikat");
ok((await ensureAccountKeyCert({ allowTouch: false })) === cert, "ensureAccountKeyCert idempotent (kein Neu-Signieren)");

// ── 2. Gültige Kette ──
const payload = JSON.stringify({ devices: ["a", "b"], updatedAt: "2026-01-02T00:00:00.000Z" });
const accountSignature = await signWithAccountKey(payload);
const good = { senderDeviceId: deviceId, identityPublicKeyJwk: idPub, accountKeyJwk: acctPub, accountKeyCert: cert, payload, accountSignature };
ok(await verifyAccountKeyChain(good), "gültige Kette geht auf");

// ── 3. Manipulationen → abgelehnt ──
ok(!(await verifyAccountKeyChain({ ...good, payload: payload + "x" })), "verändertes Payload → abgelehnt");
ok(!(await verifyAccountKeyChain({ ...good, accountKeyCert: btoa("nonsense") })), "gefälschtes Zertifikat → abgelehnt");
ok(!(await verifyAccountKeyChain({ ...good, senderDeviceId: "0".repeat(24) })), "falsche Geräte-ID (self-cert scheitert) → abgelehnt");
ok(!(await verifyAccountKeyChain({ ...good, accountKeyCert: null })), "fehlende Beglaubigung → abgelehnt");
ok(!(await verifyAccountKeyChain({ ...good, accountSignature: null })), "fehlende Konto-Signatur → abgelehnt");

// ── 4. KERNZIEL: fremder Konto-Schlüssel (server-untergeschoben) → abgelehnt ──
// Der Server baut einen eigenen Konto-Schlüssel, signiert das Payload damit gültig,
// hat aber KEINE Geräte-Beglaubigung dafür (kann sie nicht fälschen).
const foreignPair = await generateIdentityKeyPair();
const { publicKeyJwk: foreignPub, privateKeyJwk: foreignPriv } = await exportKeyPairAsJWK(foreignPair);
const foreignSig = await signData({ keyType: "jwk", privateKeyJwk: foreignPriv }, payload);
ok(!(await verifyAccountKeyChain({
  senderDeviceId: deviceId, identityPublicKeyJwk: idPub,
  accountKeyJwk: foreignPub, accountKeyCert: cert, payload, accountSignature: foreignSig,
})), "fremder Konto-Schlüssel ohne gültige Beglaubigung → abgelehnt (Server kann nicht binden)");

// ── 5. Fingerabdruck-Konto ohne Touch-Erlaubnis → kein Zertifikat aus dem Hintergrund ──
store.delete("aregoland_account_key_cert");
store.set("aregoland_identity", JSON.stringify({
  deviceId, publicKeyJwk: idPub, keyType: "android-keystore", keystoreAlias: "test-alias",
  displayName: "Test", createdAt: "2026-01-01T00:00:00.000Z",
}));
ok((await ensureAccountKeyCert({ allowTouch: false })) === null, "Fingerabdruck-Konto, Hintergrund (allowTouch:false) → kein Zertifikat, kein Touch-Versuch");

if (failed) { console.error(`\n${failed} FAIL`); process.exit(1); }
console.log("\nAlle Beglaubigungs-Prüfungen grün.");
