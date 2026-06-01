// Aufgabe 154f — Smoke-Test für die Verwalter→Kind-Einstellungs-E2E-Krypto.
//
// Verifiziert den Krypto-Pfad, den `src/app/lib/guardian-settings-crypto.ts`
// (über `cross-owner-crypto.ts`, PWCv1) im Browser fährt — direkt auf
// WebCrypto, ohne App-Module/Alias (analog `space-cloud-crypto.smoke.mjs`).
//
// Hintergrund: Die Einstellungen, die ein Verwalter ans Kind-Gerät schickt
// (sichtbare Räume, Sprache, Start-Bildschirm, Benachrichtigungen,
// Sichtbarkeit), laufen über das Server-Feld `payload_encrypted`. Bis 154f war
// das Feld trotz Namen Klartext — der Server konnte mitlesen, welche Raum-IDs
// ein Verwalter freigibt. Jetzt echt Ende-zu-Ende.
//
//   1) Das Kind hat eine ECDSA-P-256-Identität (wie `createChildIdentity`).
//      Der Verwalter verschlüsselt mit dem Public-Key des Kindes, das Kind
//      entschlüsselt mit seinem eigenen Private-Key (Re-Import ECDSA→ECDH,
//      gleiche Kurve — der Trick aus Aufgabe 1226b/283).
//   2) Round-Trip für alle Payload-Formen (bare String, JSON-Array, JSON-Objekt)
//      ist byte-identisch.
//   3) Der Ciphertext enthält keinen Klartext (Server sieht nur Daten-Brei).
//   4) Ein fremder Schlüssel kann NICHT entschlüsseln (OperationError).
//   5) Übergang: ältere Klartext-Payloads (vor 154f) werden am fehlenden
//      PWCv1-Magic erkannt und unverändert durchgereicht.
//
// Lauf:  node tests/guardian-settings-crypto.smoke.mjs

const subtle = globalThis.crypto.subtle;
const MAGIC = new Uint8Array([0x50, 0x57, 0x76, 0x31]); // "PWv1"
const IV_BYTES = 12;
const EPK = 65; // P-256 uncompressed: 0x04 | X(32) | Y(32)
const HEADER = 4 + EPK + IV_BYTES;
const HKDF_INFO = 'aregoland/cross-owner/pwcv1';

let failed = false;
const ok = (cond, label) => {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${label}`);
  if (!cond) failed = true;
};

// ── PWCv1, exakt wie cross-owner-crypto.ts ──────────────────────────────────
function toEcdhJwk(j) { const { kty, crv, x, y } = j; return { kty, crv, x, y, ext: true }; }
function toEcdhPriv(j) { const { kty, crv, x, y, d } = j; return { kty, crv, x, y, d, ext: true }; }
async function deriveAes(shared, id) {
  const k = await subtle.importKey('raw', shared, { name: 'HKDF' }, false, ['deriveKey']);
  const info = new TextEncoder().encode(`${HKDF_INFO}|${id}`);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info },
    k, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}
async function encryptForRecipient(id, pubJwk, buf) {
  const pub = await subtle.importKey('jwk', toEcdhJwk(pubJwk), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const eph = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: pub }, eph.privateKey, 256);
  const aes = await deriveAes(shared, id);
  const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, aes, buf));
  const epk = new Uint8Array(await subtle.exportKey('raw', eph.publicKey));
  const out = new Uint8Array(HEADER + ct.length);
  let o = 0; out.set(MAGIC, o); o += 4; out.set(epk, o); o += EPK; out.set(iv, o); o += IV_BYTES; out.set(ct, o);
  return out;
}
async function decryptFromSender(privJwk, id, buf) {
  const epk = await subtle.importKey('raw', buf.slice(4, 4 + EPK), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const iv = buf.slice(4 + EPK, HEADER);
  const ct = buf.slice(HEADER);
  const priv = await subtle.importKey('jwk', toEcdhPriv(privJwk), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: epk }, priv, 256);
  const aes = await deriveAes(shared, id);
  return new Uint8Array(await subtle.decrypt({ name: 'AES-GCM', iv }, aes, ct));
}

// ── base64 + Legacy-Erkennung, wie guardian-settings-crypto.ts ──────────────
function b64(b) { let s = ''; for (const x of b) s += String.fromCharCode(x); return btoa(s); }
function unb64(s) { const bin = atob(s); const a = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) a[i] = bin.charCodeAt(i); return a; }
function isPwcv1(b) { if (b.length < 4) return false; for (let i = 0; i < 4; i++) if (b[i] !== MAGIC[i]) return false; return true; }
function decryptPayloadOrLegacy(privJwk, id, payload) {
  let bytes;
  try { bytes = unb64(payload); } catch { return Promise.resolve(payload); }
  if (!isPwcv1(bytes)) return Promise.resolve(payload);
  return decryptFromSender(privJwk, id, bytes).then((p) => new TextDecoder().decode(p));
}

// ── Test ────────────────────────────────────────────────────────────────────
const kp = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const pub = await subtle.exportKey('jwk', kp.publicKey);   // trägt key_ops/alg — wird beim Re-Import gestrippt
const priv = await subtle.exportKey('jwk', kp.privateKey);
const childId = 'AC-AB-12345678';

const payloads = [
  'de',
  'dashboard',
  JSON.stringify(['AC-X-1', 'AC-Y-2']),
  JSON.stringify({ push: true, messages: false, calls: true, sounds: true }),
  JSON.stringify({ hideOnline: true }),
];
for (const payload of payloads) {
  const ct = b64(await encryptForRecipient(childId, pub, new TextEncoder().encode(payload)));
  ok(!ct.includes('push') && !ct.includes('AC-X') && !ct.includes('hideOnline') && ct !== payload,
    `Ciphertext leakt keinen Klartext (${payload.slice(0, 24)})`);
  const round = await decryptPayloadOrLegacy(priv, childId, ct);
  ok(round === payload, `Round-Trip identisch (${payload.slice(0, 24)})`);
}

// Fremder Schlüssel kann nicht entschlüsseln
const kp2 = await subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const priv2 = await subtle.exportKey('jwk', kp2.privateKey);
const ct = unb64(b64(await encryptForRecipient(childId, pub, new TextEncoder().encode('geheim'))));
let rejected = false;
try { await decryptFromSender(priv2, childId, ct); } catch { rejected = true; }
ok(rejected, 'Fremder Schlüssel wird abgewiesen');

// Legacy-Klartext-Payloads werden unverändert durchgereicht
for (const legacy of ['de', '["AC-X-1"]', 'dashboard', '{"push":true}']) {
  const out = await decryptPayloadOrLegacy(priv, childId, legacy);
  ok(out === legacy, `Legacy-Klartext durchgereicht (${legacy.slice(0, 24)})`);
}

console.log(failed ? '\nSMOKE FAILED' : '\nSMOKE PASSED');
process.exit(failed ? 1 : 0);
