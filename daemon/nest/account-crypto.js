// Konto-Krypto des persönlichen Nest-Geräts (Aufgabe 577c).
//
// Anders als der Haus-Knoten (pairing.js: Bindung an einen Space) tritt das
// Nest-Gerät einem PERSÖNLICHEN Konto bei — es ist „ein weiteres EUDI-Gerät im
// Speicher-Modus" (Variante A). Dieses Modul liefert die Krypto-Bausteine, die
// dafür der App-Seite (src/app/lib/device-pairing.ts + cross-owner-crypto.ts)
// EXAKT entsprechen müssen, damit Kopplung und Geräte-Verknüpfung über die
// vorhandenen Server-Endpoints (/identity/link) funktionieren:
//
//  1. deriveDeviceIdFromJwk — die selbst-zertifizierende Aregoland-ID („AC-…")
//     als 96-Bit-Fingerabdruck des Public-Keys. Spiegelt server.js
//     (deriveDeviceIdFromJwk) und src/app/auth/crypto.ts.
//  2. decryptAccountAnchor — entschlüsselt den per Inbox-Relay zugestellten
//     Account-Anker (eudi_hash), den das koppelnde App-Gerät Ende-zu-Ende gegen
//     unseren Public-Key verschlüsselt hat (PWCv1 / cross-owner-crypto.ts).
//
// Reine Node-WebCrypto (globalThis.crypto.subtle, P-256 / ECDH / HKDF / AES-GCM)
// — keine Fremd-Lib. Damit ist die Schicht eigenständig (Node) testbar
// (tests/nest-account-crypto.smoke.mjs).

const subtle = globalThis.crypto.subtle;

// ── 1. Selbst-zertifizierende Aregoland-ID (AC-…) ─────────────────────────────

const DEVICE_ID_BYTES = 12; // 96 Bit (Aufgabe 329a/374)

/**
 * Leitet die volle 96-Bit-Aregoland-ID aus dem (ECDSA-P-256-)Public-Key-JWK ab:
 * SHA-256 über den rohen, unkomprimierten EC-Punkt, erste 12 Byte, als
 * `AC-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX` (Großbuchstaben, 2-Byte-Gruppen). Identisch
 * zur Server-/Client-Formel — sonst scheitert die Selbst-Zertifizierung.
 */
export async function deriveDeviceIdFromJwk(publicKeyJwk) {
  const key = await subtle.importKey(
    'jwk', publicKeyJwk, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']
  );
  const raw = new Uint8Array(await subtle.exportKey('raw', key));
  const hash = new Uint8Array(await subtle.digest('SHA-256', raw));
  const toHex = (bytes) => Array.from(bytes).map((b) => b.toString(16).padStart(2, '0').toUpperCase()).join('');
  const groups = [];
  for (let i = 0; i < DEVICE_ID_BYTES; i += 2) groups.push(toHex(hash.slice(i, i + 2)));
  return `AC-${groups.join('-')}`;
}

// ── 2. PWCv1-Anker-Entschlüsselung (ECIES-ähnlich, ECDH-P-256 + HKDF + AES-GCM) ─
// Blob-Layout exakt wie cross-owner-crypto.ts:
//   0..3   "PWv1"            Magic (4 Byte)
//   4..68  ephemeral pub     P-256 uncompressed (65 Byte: 0x04 | X | Y)
//   69..80 IV                AES-GCM-IV (12 Byte)
//   81..   ciphertext+Tag    AES-GCM (Inhalt + 16-Byte-Tag)
// HKDF-Domäne: `aregoland/cross-owner/pwcv1|<recipientDeviceId>`.

const PWC_MAGIC = new Uint8Array([0x50, 0x57, 0x76, 0x31]); // "PWv1"
const PWC_IV_BYTES = 12;
const PWC_EPHEMERAL_PK_BYTES = 65;
const PWC_HEADER_LEN = PWC_MAGIC.length + PWC_EPHEMERAL_PK_BYTES + PWC_IV_BYTES;
const PWC_HKDF_INFO_PREFIX = 'aregoland/cross-owner/pwcv1';
const NAME_PREFIX_PW1 = 'enc:pw1:';
const ANCHOR_VERSION = 1;

function importOwnEcdhPrivateKey(jwk) {
  const { kty, crv, x, y, d } = jwk ?? {};
  if (kty !== 'EC' || crv !== 'P-256' || !x || !y) {
    throw new Error('account_crypto_own_key_not_p256');
  }
  if (!d) throw new Error('account_crypto_no_private_d');
  return subtle.importKey(
    'jwk', { kty, crv, x, y, d, ext: true },
    { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']
  );
}

async function deriveAesKey(sharedBits, recipientDeviceId) {
  const sharedKey = await subtle.importKey('raw', sharedBits, { name: 'HKDF' }, false, ['deriveKey']);
  const info = new TextEncoder().encode(`${PWC_HKDF_INFO_PREFIX}|${recipientDeviceId}`);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info },
    sharedKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

function b64ToBytes(s) {
  return new Uint8Array(Buffer.from(s, 'base64'));
}

/**
 * Entschlüsselt einen PWCv1-Blob (rohe Bytes) mit dem eigenen ECDH-Private-Key.
 * `myDeviceId` muss die ID sein, gegen die der Sender verschlüsselt hat (unsere
 * AC-…-ID) — sie geht in die HKDF-Domäne ein.
 */
async function decryptPwcv1(myPrivateKeyJwk, myDeviceId, buf) {
  if (buf.length < PWC_HEADER_LEN + 16) throw new Error('account_crypto_blob_too_small');
  for (let i = 0; i < PWC_MAGIC.length; i++) {
    if (buf[i] !== PWC_MAGIC[i]) throw new Error('account_crypto_bad_magic');
  }
  let offset = PWC_MAGIC.length;
  const ephemeralPubRaw = buf.slice(offset, offset + PWC_EPHEMERAL_PK_BYTES);
  offset += PWC_EPHEMERAL_PK_BYTES;
  const iv = buf.slice(offset, offset + PWC_IV_BYTES);
  offset += PWC_IV_BYTES;
  const ciphertext = buf.slice(offset);
  const ephemeralPub = await subtle.importKey(
    'raw', ephemeralPubRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []
  );
  const myPriv = await importOwnEcdhPrivateKey(myPrivateKeyJwk);
  const sharedBits = await subtle.deriveBits({ name: 'ECDH', public: ephemeralPub }, myPriv, 256);
  const aesKey = await deriveAesKey(sharedBits, myDeviceId);
  const plain = await subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ciphertext);
  return new Uint8Array(plain);
}

/**
 * Entschlüsselt den vom koppelnden App-Gerät zugestellten Account-Anker und gibt
 * den `eudi_hash` zurück. `sealed` ist der `enc:pw1:`-präfixierte String aus der
 * Inbox-Nachricht (device_add_anchor). Wirft bei kaputtem/fremdem Anker.
 */
export async function decryptAccountAnchor(myPrivateKeyJwk, myDeviceId, sealed) {
  if (typeof sealed !== 'string' || !sealed.startsWith(NAME_PREFIX_PW1)) {
    throw new Error('account_crypto_bad_anchor');
  }
  const buf = b64ToBytes(sealed.slice(NAME_PREFIX_PW1.length));
  const plainBytes = await decryptPwcv1(myPrivateKeyJwk, myDeviceId, buf);
  let obj;
  try {
    obj = JSON.parse(new TextDecoder().decode(plainBytes));
  } catch {
    throw new Error('account_crypto_bad_anchor');
  }
  if (!obj || obj.v !== ANCHOR_VERSION || typeof obj.eudi_hash !== 'string' || !obj.eudi_hash) {
    throw new Error('account_crypto_bad_anchor');
  }
  return obj.eudi_hash;
}

// ── Test-Helfer: Sender-Pfad (spiegelt encryptStringForRecipient) ─────────────
// NUR für den Round-Trip-Test (Node), nie im Produktiv-Pfad des Geräts — das
// Gerät entschlüsselt nur. Lebt hier, damit der Test ohne den Browser-Code der
// App auskommt.

export async function encryptAccountAnchorForTest(recipientDeviceId, recipientPublicKeyJwk, eudiHash) {
  const { kty, crv, x, y } = recipientPublicKeyJwk ?? {};
  if (kty !== 'EC' || crv !== 'P-256' || !x || !y) throw new Error('account_crypto_recipient_key_not_p256');
  const recipientPub = await subtle.importKey('jwk', { kty, crv, x, y, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ephemeral = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sharedBits = await subtle.deriveBits({ name: 'ECDH', public: recipientPub }, ephemeral.privateKey, 256);
  const aesKey = await deriveAesKey(sharedBits, recipientDeviceId);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(PWC_IV_BYTES));
  const plaintext = new TextEncoder().encode(JSON.stringify({ v: ANCHOR_VERSION, eudi_hash: eudiHash }));
  const ciphertext = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext));
  const ephemeralPubRaw = new Uint8Array(await subtle.exportKey('raw', ephemeral.publicKey));
  const out = new Uint8Array(PWC_HEADER_LEN + ciphertext.length);
  let offset = 0;
  out.set(PWC_MAGIC, offset); offset += PWC_MAGIC.length;
  out.set(ephemeralPubRaw, offset); offset += PWC_EPHEMERAL_PK_BYTES;
  out.set(iv, offset); offset += PWC_IV_BYTES;
  out.set(ciphertext, offset);
  return NAME_PREFIX_PW1 + Buffer.from(out).toString('base64');
}

export const DEVICE_ADD_ANCHOR_TYPE = 'device_add_anchor';
// 582i: Empfangs-Bestätigung des neuen Geräts an das scannende Gerät — spiegelt
// DEVICE_ADD_ACK_TYPE in src/app/lib/device-pairing.ts.
export const DEVICE_ADD_ACK_TYPE = 'device_add_anchor_ack';

// ── Kompakter Geräte-Koppel-Code (Aufgabe 580 / einheitliches Kennzeichen 582c) ─
// Spiegelt src/app/lib/device-pairing.ts: statt des verbose JWK-JSON steht im
// Code nur `<scheme>:<deviceId>:<rohPunkt-base64url>` — der öffentliche EC-Punkt
// als 65 rohe Bytes (0x04|X|Y). 582c: das Schema ist jetzt das einheitliche
// Typ-Kennzeichen `AG1d` (Gerät) statt des früheren Insel-Präfixes `ADP1` —
// derselbe Rumpf, nur das Präfix vereinheitlicht (arego-code.ts, AG1<t>:<body>).
// Die App parst beide (`AG1d` und Legacy `ADP1`) plus das alte JSON; das
// Nest-Gerät BAUT nur noch das kompakte. Die `deviceId` (hier AC-Format) reist
// mit, weil sie zugleich Inbox-Routing-Schlüssel und HKDF-Domäne der
// Anker-Verschlüsselung ist.
export const DEVICE_ADD_CODE_SCHEME = 'AG1d';

/** ECDSA-P-256-Public-JWK → roher unkomprimierter EC-Punkt (65 Byte: 0x04|X|Y). */
function rawPointFromJwk(jwk) {
  const x = b64ToBytes32(jwk?.x);
  const y = b64ToBytes32(jwk?.y);
  const raw = new Uint8Array(65);
  raw[0] = 0x04;
  raw.set(x, 1);
  raw.set(y, 33);
  return raw;
}

/** base64url/base64-Koordinate → genau 32 Byte (P-256-Koordinate ist fest 32 Byte). */
function b64ToBytes32(s) {
  const buf = Buffer.from(String(s ?? ''), 'base64url'); // base64url toleriert auch base64
  if (buf.length === 32) return new Uint8Array(buf);
  const out = new Uint8Array(32);
  if (buf.length > 32) out.set(buf.subarray(buf.length - 32));
  else out.set(buf, 32 - buf.length);
  return out;
}

/** Baut den kompakten Geräte-Koppel-Code `AG1d:<deviceId>:<rohPunkt-base64url>`
 *  (582c — einheitliches Typ-Kennzeichen; vorher `ADP1:`). */
export function buildDeviceAddCode(deviceId, publicKeyJwk) {
  const raw = rawPointFromJwk(publicKeyJwk);
  return `${DEVICE_ADD_CODE_SCHEME}:${deviceId}:${Buffer.from(raw).toString('base64url')}`;
}

// ── Gegenseitige Nest-Kopplung (Aufgabe 598b) ────────────────────────────────
// Der Knoten-Installer koppelt mit GEGENSEITIGEM Beweis: ein Code in jede
// Richtung, damit kein Mitleser sich dazwischenschiebt.
//  - Code S (Server→App): `AG1n:<deviceId>:<rohPunkt-b64url>:<info-b64url>` — wie
//    der Geräte-Code, ABER mit angehängtem Info-Block (Name/Host/OS/Zeit), damit
//    die App im „Ein Nest will sich verbinden"-Dialog wer/was/wo/wann zeigen kann.
//    Eigenes Typ-Zeichen `n`, damit der Geräte-Pfad (`AG1d`) nicht angetriggert
//    wird — der Nest-Code wird nie als QR gescannt, nur im Terminal angezeigt und
//    in die App eingefügt.
//  - Code A (App→Server): ein kurzer Bestätigungs-Code, den die App nach dem
//    Annehmen erzeugt, anzeigt UND verschlüsselt im Anker mitschickt. Der Knoten
//    verlangt ihn am Terminal und verknüpft nur bei Übereinstimmung.
export const NEST_PAIR_CODE_SCHEME = 'AG1n';
// Inbox-Relay-Nachrichtentyp für den verschlüsselten Nest-Kopplungs-Anker
// (eudi_hash + code_a) — getrennt vom Geräte-Anker (device_add_anchor), weil hier
// der gegenseitige Code dranhängt (Anker-Version 2).
export const NEST_PAIR_ANCHOR_TYPE = 'nest_pair_anchor';
// Empfangs-/Erfolgs-Bestätigung des Knotens an das koppelnde App-Gerät.
export const NEST_PAIR_ACK_TYPE = 'nest_pair_anchor_ack';
const NEST_ANCHOR_VERSION = 2;

/** Baut Code S inkl. Info-Block für den Annehmen-Dialog der App.
 *  `info` ist ein schlankes Objekt `{ name, host, os, ts }` (alles öffentlich,
 *  kein Geheimnis) — base64url-kodiert, damit es eine Doppelpunkt-freie Zeile bleibt. */
export function buildNestPairCode(deviceId, publicKeyJwk, info) {
  const raw = rawPointFromJwk(publicKeyJwk);
  const body = `${deviceId}:${Buffer.from(raw).toString('base64url')}`;
  const infoB64 = Buffer.from(JSON.stringify(info ?? {}), 'utf8').toString('base64url');
  return `${NEST_PAIR_CODE_SCHEME}:${body}:${infoB64}`;
}

/**
 * Entschlüsselt den Nest-Kopplungs-Anker (Version 2): gibt eudi_hash UND den
 * erwarteten Bestätigungs-Code (code_a) zurück, plus optional den Namen des
 * koppelnden Geräts. Wirft bei kaputtem/fremdem Anker.
 */
export async function decryptNestPairAnchor(myPrivateKeyJwk, myDeviceId, sealed) {
  if (typeof sealed !== 'string' || !sealed.startsWith(NAME_PREFIX_PW1)) {
    throw new Error('account_crypto_bad_anchor');
  }
  const buf = b64ToBytes(sealed.slice(NAME_PREFIX_PW1.length));
  const plainBytes = await decryptPwcv1(myPrivateKeyJwk, myDeviceId, buf);
  let obj;
  try {
    obj = JSON.parse(new TextDecoder().decode(plainBytes));
  } catch {
    throw new Error('account_crypto_bad_anchor');
  }
  if (
    !obj || obj.v !== NEST_ANCHOR_VERSION ||
    typeof obj.eudi_hash !== 'string' || !obj.eudi_hash ||
    typeof obj.code_a !== 'string' || !obj.code_a
  ) {
    throw new Error('account_crypto_bad_anchor');
  }
  return {
    eudiHash: obj.eudi_hash,
    codeA: String(obj.code_a),
    scannerName: typeof obj.name === 'string' ? obj.name : null,
  };
}

// ── Test-Helfer: Nest-Anker-Sender (spiegelt sendNestPairAnchor der App) ───────
// NUR für den Round-Trip-Test (Node). Der Knoten entschlüsselt nur.
export async function encryptNestPairAnchorForTest(recipientDeviceId, recipientPublicKeyJwk, eudiHash, codeA, name) {
  const { kty, crv, x, y } = recipientPublicKeyJwk ?? {};
  if (kty !== 'EC' || crv !== 'P-256' || !x || !y) throw new Error('account_crypto_recipient_key_not_p256');
  const recipientPub = await subtle.importKey('jwk', { kty, crv, x, y, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ephemeral = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sharedBits = await subtle.deriveBits({ name: 'ECDH', public: recipientPub }, ephemeral.privateKey, 256);
  const aesKey = await deriveAesKey(sharedBits, recipientDeviceId);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(PWC_IV_BYTES));
  const plaintext = new TextEncoder().encode(JSON.stringify({ v: NEST_ANCHOR_VERSION, eudi_hash: eudiHash, code_a: codeA, name: name ?? null }));
  const ciphertext = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext));
  const ephemeralPubRaw = new Uint8Array(await subtle.exportKey('raw', ephemeral.publicKey));
  const out = new Uint8Array(PWC_HEADER_LEN + ciphertext.length);
  let offset = 0;
  out.set(PWC_MAGIC, offset); offset += PWC_MAGIC.length;
  out.set(ephemeralPubRaw, offset); offset += PWC_EPHEMERAL_PK_BYTES;
  out.set(iv, offset); offset += PWC_IV_BYTES;
  out.set(ciphertext, offset);
  return NAME_PREFIX_PW1 + Buffer.from(out).toString('base64');
}
