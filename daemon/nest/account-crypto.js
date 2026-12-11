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

import { deriveNestByteMaterial, materialFromWire, materialToWire, verifierOk } from './nest-byte-crypto.js';

/** 6116bm: the account devices' signing verifier `{ x, y }` as it came, or null. */
export function verifierFromWire(v) {
  return verifierOk(v) ? { x: v.x, y: v.y } : null;
}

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

// ── Gegenseitige Nest-Kopplung (Aufgabe 598b, Kurzcodes 598h) ─────────────────
// Der Knoten-Installer koppelt mit GEGENSEITIGEM Beweis: ein KURZER (6-Zeichen)
// Code in jede Richtung, damit kein Mitleser sich dazwischenschiebt UND beide
// Codes am Terminal/Handy tippbar bleiben (kein Copy-Paste, keine Aregoland-
// Installation auf dem Server-PC).
//
//  - Code S (Server→App): 6 tippbare Zeichen. Der Knoten hinterlegt seine
//    öffentliche Identität (deviceId + Public-Key) UND einen mit Code S
//    verschlüsselten Info-Block (Name/Host/OS/Zeit) als EINMAL-Rendezvous auf dem
//    Signaling-Server (`/code`, 5 Min, single-use) — exakt wie der Kontakt-
//    Kurzcode (share.ts), nur für den Nest-Typ. Der Server sieht nur Public-Key +
//    Ciphertext, speichert nichts dauerhaft. Der Nutzer tippt Code S in der App
//    ein → die App löst ihn ein, holt Public-Key + Infos.
//  - Code A (App→Server): ein 6-Zeichen-Bestätigungs-Code, den die App nach dem
//    Annehmen erzeugt, anzeigt UND verschlüsselt im Anker mitschickt. Der Knoten
//    verlangt ihn am Terminal und verknüpft nur bei Übereinstimmung.
//
// Sicherheit = gegenseitiger Kurzcode + enges Zeitfenster (SAS-Prinzip): wer nur
// Code S sieht, kann nicht koppeln — ihm fehlt der Terminal-Zugang für Code A.
// KEINE sichtbare Aregoland-ID mehr: die deviceId ist rein interne Geräte-
// Identität (Inbox-Routing + Selbst-Zertifizierung), wird im Terminal/Dialog NICHT
// gezeigt.

// Inbox-Relay-Nachrichtentyp für den verschlüsselten Nest-Kopplungs-Anker
// (eudi_hash + code_a) — getrennt vom Geräte-Anker (device_add_anchor), weil hier
// der gegenseitige Code dranhängt (Anker-Version 2).
export const NEST_PAIR_ANCHOR_TYPE = 'nest_pair_anchor';
// Empfangs-/Erfolgs-Bestätigung des Knotens an das koppelnde App-Gerät.
export const NEST_PAIR_ACK_TYPE = 'nest_pair_anchor_ack';

/**
 * 1301u — der Beweis in der Nest-Bestätigung. SPIEGELT `ackProof` aus
 * `src/app/lib/pairing-ack-proof.ts` (Domäne `NEST_PAIR_ACK_DOMAIN`): gleiche
 * Domäne, gleiche Kennungs-Normalisierung, gleiche base64url-Kodierung. Weicht
 * eine Seite ab, verwirft die App jede Bestätigung mit Beweis — der Prüflauf
 * `tests/pairing-ack-proof.smoke.mjs` rechnet beide Seiten gegeneinander.
 */
export const NEST_PAIR_ACK_DOMAIN = 'aregoland/nest-pair-ack/v1';
function ackIdNorm(id) { return String(id).replace(/^AC-/i, '').replace(/-/g, '').toLowerCase(); }
export async function nestAckProof(nonce, scannerId, targetId) {
  const pad = nonce.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((nonce.length + 3) % 4);
  const keyBytes = Uint8Array.from(Buffer.from(pad, 'base64'));
  const key = await subtle.importKey('raw', keyBytes, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const msg = new TextEncoder().encode(`${NEST_PAIR_ACK_DOMAIN}|${ackIdNorm(scannerId)}|${ackIdNorm(targetId)}`);
  const sig = new Uint8Array(await subtle.sign('HMAC', key, msg));
  return Buffer.from(sig).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/**
 * 6264: the Nest's home-network address in its pairing ack, sealed with a key
 * from the anchor's ack number (`ack_nonce`) — a secret only the app and this
 * Nest hold (it travelled inside the anchor sealed to this Nest's key). The
 * server relays the ack and cannot open it. HKDF-SHA-256 (no salt, info
 * `aregoland/nest-pair-addr/v1`) → AES-GCM-256; `base64url(iv ‖ ciphertext)`.
 * Mirrored by the app (`openPairAddr`, nest-pairing.ts).
 */
export async function sealPairAddr(nonce, addr) {
  const pad = String(nonce).replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((String(nonce).length + 3) % 4);
  const ikm = await subtle.importKey('raw', Uint8Array.from(Buffer.from(pad, 'base64')), 'HKDF', false, ['deriveKey']);
  const key = await subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(PAIR_ADDR_INFO) },
    ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt'],
  );
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(JSON.stringify(addr))));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv, 0);
  out.set(ct, iv.length);
  return Buffer.from(out).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
const PAIR_ADDR_INFO = 'aregoland/nest-pair-addr/v1';

const NEST_ANCHOR_VERSION = 2;

// Versions-Kennung des Rendezvous-Payloads (server-sichtbar, base64-JSON). Eigener
// Wert, damit er nicht mit dem Kontakt-Payload (`v:1`) kollidiert, obwohl beide den
// /code-Namensraum teilen.
export const NEST_RENDEZVOUS_VERSION = 'nest1';

// 6-Zeichen-Alphabet ohne verwechselbare 0/O/1/I — identisch zu Kontakt-Code
// (share.ts) und Code A (nest-pairing.ts), damit am Terminal/Handy nichts vertippt.
const NEST_SHORT_CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

/** Erzeugt einen zufälligen, gut tippbaren 6-Zeichen-Kurzcode (Code S). */
export function generateNestShortCode(len = 6) {
  const buf = globalThis.crypto.getRandomValues(new Uint8Array(len));
  let out = '';
  for (let i = 0; i < len; i++) out += NEST_SHORT_CODE_ALPHABET[buf[i] % NEST_SHORT_CODE_ALPHABET.length];
  return out;
}

/** Server-sichtbarer Rendezvous-Payload (base64-JSON): nur die öffentliche
 *  Identität (deviceId + Public-Key, beides nicht geheim). Der Info-Block reist
 *  daneben verschlüsselt (sealInfoWithCode). */
export function buildNestRendezvousPayload(deviceId, publicKeyJwk) {
  const { kty, crv, x, y } = publicKeyJwk ?? {};
  const obj = { v: NEST_RENDEZVOUS_VERSION, deviceId, publicKeyJwk: { kty, crv, x, y } };
  return Buffer.from(JSON.stringify(obj), 'utf8').toString('base64');
}

// ── Info-Block-Verschlüsselung mit Code S (spiegelt short-code-crypto.ts) ──────
// Der Info-Block (Name/Host/OS/Zeit) soll der Server NICHT im Klartext sehen. Wie
// beim Kontakt-Namen leiten wir aus Code S einen AES-GCM-256-Schlüssel ab
// (PBKDF2-SHA-256) und sealen damit. Die App tippt denselben Code, leitet denselben
// Schlüssel ab, entschlüsselt. Format `enc:sc1:` MUSS exakt short-code-crypto.ts
// entsprechen (salt, Iterationen, IV, base64), sonst kann die App nicht öffnen.
const SHORT_CODE_SALT = new TextEncoder().encode('aregoland/short-code/sc1');
const SHORT_CODE_ITERATIONS = 200_000;
const SHORT_CODE_PREFIX = 'enc:sc1:';
const SHORT_CODE_IV_BYTES = 12;

async function deriveCodeKey(code) {
  const norm = String(code ?? '').toUpperCase().replace(/\s/g, '');
  const baseKey = await subtle.importKey('raw', new TextEncoder().encode(norm), { name: 'PBKDF2' }, false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'PBKDF2', hash: 'SHA-256', salt: SHORT_CODE_SALT, iterations: SHORT_CODE_ITERATIONS },
    baseKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt']
  );
}

/** Sealed einen String mit dem aus Code S abgeleiteten Schlüssel (`enc:sc1:`-Blob). */
export async function sealInfoWithCode(code, text) {
  const key = await deriveCodeKey(code);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(SHORT_CODE_IV_BYTES));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
  const out = new Uint8Array(iv.length + ct.length);
  out.set(iv, 0);
  out.set(ct, iv.length);
  return SHORT_CODE_PREFIX + Buffer.from(out).toString('base64');
}

/**
 * Entschlüsselt den Nest-Kopplungs-Anker (Version 2): gibt eudi_hash UND den
 * erwarteten Bestätigungs-Code (code_a) zurück, plus optional den Namen des
 * koppelnden Geräts und das Konto-Geheimnis (662, additives Feld — ältere Apps
 * schicken es noch nicht, dann null; ohne Geheimnis bleibt der Byte-Empfang aus,
 * bis einmal neu gekoppelt wurde). Wirft bei kaputtem/fremdem Anker.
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
    // 5927k: one code — Code A is gone. An older app still sends it (ignored by
    // the Nest pairing; the house node's pairing still checks it).
    (obj.code_a != null && typeof obj.code_a !== 'string')
  ) {
    throw new Error('account_crypto_bad_anchor');
  }
  return {
    eudiHash: obj.eudi_hash,
    codeA: typeof obj.code_a === 'string' ? obj.code_a : '',
    // 1301u: additiv — nur dieser Knoten kann die Zahl lesen; seine Bestätigung
    // beweist damit ihren Absender (`nestAckProof`). Ältere App: `null`.
    ackNonce: typeof obj.ack_nonce === 'string' && obj.ack_nonce ? obj.ack_nonce : null,
    scannerName: typeof obj.name === 'string' ? obj.name : null,
    // 5927k: the AL-ID of the person who linked — shown in the terminal at the
    // end („✓ Verbunden mit {Name} ({AL-ID})“). Older app: null.
    alId: typeof obj.al_id === 'string' && obj.al_id.length <= 64 ? obj.al_id : null,
    // 4307g: the byte key + token (`nest_key`/`nest_auth`). An app from before
    // 4307g sends the account secret instead — turned into the same two values
    // here and dropped; this Nest never keeps it.
    material: anchorMaterial(obj),
    // 6116bm: the verifier of the devices' request signature v2 (10.90). An
    // anchor that carries it and no material links the Nest without any key
    // of the account (rule draft 831); the app sends that from the drop on.
    verifier: verifierFromWire(obj.verifier),
    // 5670b: the scanning device's voucher for this Nest's storage link
    // (`<its id>identity_link_storage<nest id><hash><ts>`) — passed on to the
    // server as it came; an app from before sends none (the server refuses).
    storageProof: storageProofOf(obj.storage_proof),
  };
}

/** 5670b: the voucher's shape only — the server checks the signature. */
export function storageProofOf(p) {
  if (!p || typeof p !== 'object') return null;
  const { device_id, public_key_jwk, signature, timestamp } = p;
  if (typeof device_id !== 'string' || device_id.length > 128) return null;
  if (typeof signature !== 'string' || signature.length > 4096) return null;
  if (typeof timestamp !== 'string' || timestamp.length > 64) return null;
  if (public_key_jwk != null && typeof public_key_jwk !== 'object') return null;
  return { device_id, signature, timestamp, ...(public_key_jwk ? { public_key_jwk } : {}) };
}

function anchorMaterial(obj) {
  const m = materialFromWire(obj.nest_key, obj.nest_auth);
  if (m) return m;
  if (typeof obj.account_secret === 'string' && obj.account_secret.trim() && obj.account_secret.length <= 256) {
    return deriveNestByteMaterial(obj.account_secret);
  }
  return null;
}

// ── Test-Helfer: Nest-Anker-Sender (spiegelt sendNestPairAnchor der App) ───────
// NUR für den Round-Trip-Test (Node). Der Knoten entschlüsselt nur.
export async function encryptNestPairAnchorForTest(recipientDeviceId, recipientPublicKeyJwk, eudiHash, codeA, name, accountSecret, material = null, extra = {}) {
  const { kty, crv, x, y } = recipientPublicKeyJwk ?? {};
  if (kty !== 'EC' || crv !== 'P-256' || !x || !y) throw new Error('account_crypto_recipient_key_not_p256');
  const recipientPub = await subtle.importKey('jwk', { kty, crv, x, y, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ephemeral = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sharedBits = await subtle.deriveBits({ name: 'ECDH', public: recipientPub }, ephemeral.privateKey, 256);
  const aesKey = await deriveAesKey(sharedBits, recipientDeviceId);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(PWC_IV_BYTES));
  const plaintext = new TextEncoder().encode(JSON.stringify({
    v: NEST_ANCHOR_VERSION, eudi_hash: eudiHash, code_a: codeA,
    ...(material ? materialToWire(material) : { account_secret: accountSecret ?? null }), name: name ?? null, ...extra,
  }));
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

// ── Any sealed JSON for this device (3510al) ──────────────────────────────────
// The house node's pairing anchor rides in the same PWCv1 envelope as the
// Nest's; its content is checked by its reader (`daemon/pairing.js`).
export async function openSealedJson(myPrivateKeyJwk, myDeviceId, sealed) {
  if (typeof sealed !== 'string' || !sealed.startsWith(NAME_PREFIX_PW1) || sealed.length > 8192) {
    throw new Error('account_crypto_bad_envelope');
  }
  const plainBytes = await decryptPwcv1(myPrivateKeyJwk, myDeviceId, b64ToBytes(sealed.slice(NAME_PREFIX_PW1.length)));
  try { return JSON.parse(new TextDecoder().decode(plainBytes)); } catch { throw new Error('account_crypto_bad_envelope'); }
}

// ── Secret hand-over after a rotation (2949f, nest-rotation.js) ───────────────
// Same PWCv1 envelope as the pairing anchor, its own content form: the app
// (`nest-secret-handover.ts`) seals `{ v: 2, nest, nest_key, nest_auth, rotated_at }` (4307g;
// v1 carried `account_secret`) against this Nest's identity key. Throws on a broken/foreign envelope.
export async function decryptNestHandover(myPrivateKeyJwk, myDeviceId, sealed) {
  if (typeof sealed !== 'string' || !sealed.startsWith(NAME_PREFIX_PW1) || sealed.length > 8192) {
    throw new Error('account_crypto_bad_handover');
  }
  const plainBytes = await decryptPwcv1(myPrivateKeyJwk, myDeviceId, b64ToBytes(sealed.slice(NAME_PREFIX_PW1.length)));
  let obj;
  try { obj = JSON.parse(new TextDecoder().decode(plainBytes)); } catch { obj = null; }
  if (!obj || typeof obj.nest !== 'string' || typeof obj.rotated_at !== 'string') {
    throw new Error('account_crypto_bad_handover');
  }
  // 4307g: v2 carries the byte key + token; v1 (an app from before 4307g) the
  // account secret, turned into them here and dropped.
  let material = null;
  // 6116bm: v3 carries only the new verifier — no key of the account.
  if (obj.v === 3) {
    const verifier = verifierFromWire(obj.verifier);
    if (!verifier) throw new Error('account_crypto_bad_handover');
    return { nest: obj.nest, material: null, verifier, rotatedAt: obj.rotated_at };
  }
  if (obj.v === 2) {
    material = materialFromWire(obj.nest_key, obj.nest_auth);
  } else if (obj.v === 1 && typeof obj.account_secret === 'string' && obj.account_secret.trim() && obj.account_secret.length <= 256) {
    material = deriveNestByteMaterial(obj.account_secret);
  }
  if (!material) throw new Error('account_crypto_bad_handover');
  return { nest: obj.nest, material, verifier: null, rotatedAt: obj.rotated_at };
}

/** Test helper: the app's sealing side of {@link decryptNestHandover} (Node round trip only). */
export async function encryptNestHandoverForTest(recipientDeviceId, recipientPublicKeyJwk, inner) {
  const { kty, crv, x, y } = recipientPublicKeyJwk ?? {};
  const recipientPub = await subtle.importKey('jwk', { kty, crv, x, y, ext: true }, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const ephemeral = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sharedBits = await subtle.deriveBits({ name: 'ECDH', public: recipientPub }, ephemeral.privateKey, 256);
  const aesKey = await deriveAesKey(sharedBits, recipientDeviceId);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(PWC_IV_BYTES));
  const ciphertext = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, new TextEncoder().encode(JSON.stringify(inner))));
  const ephemeralPubRaw = new Uint8Array(await subtle.exportKey('raw', ephemeral.publicKey));
  const out = new Uint8Array(PWC_HEADER_LEN + ciphertext.length);
  out.set(PWC_MAGIC, 0);
  out.set(ephemeralPubRaw, PWC_MAGIC.length);
  out.set(iv, PWC_MAGIC.length + PWC_EPHEMERAL_PK_BYTES);
  out.set(ciphertext, PWC_HEADER_LEN);
  return NAME_PREFIX_PW1 + Buffer.from(out).toString('base64');
}

// ── Code S bound to the Nest's key (2949al, M1) ────────────────────────────────
// Code S is 12 characters: the first 6 are the one-time code the server knows
// (`/code`), the last 6 come from THIS Nest's public key. The app derives the
// same 6 from the key that answered the redeem and refuses when they differ —
// whoever reads Code S off the terminal and registers the first half again with
// a key of their own gets nothing (`src/app/lib/nest-pairing.ts`, same formula).
//
// Six characters are 30 bits. To fake them, a key has to be found whose
// derivation hits those 30 bits — after Code S was printed and before the owner
// types it. The derivation is slow on purpose (PBKDF2-SHA-256, 200 000 rounds,
// salted with the one-time half, so nothing can be computed ahead): about 2^30 ×
// 200 000 rounds, hours on a large GPU, not minutes. The app pays it once.
export const NEST_KEY_HALF_ITERATIONS = 200_000;
export const NEST_KEY_HALF_LEN = 6;

export async function nestKeyHalf(publicKeyJwk, codeS1) {
  const { kty, crv, x, y } = publicKeyJwk ?? {};
  const key = await subtle.importKey('jwk', { kty, crv, x, y, ext: true }, { name: 'ECDSA', namedCurve: 'P-256' }, true, ['verify']);
  const raw = new Uint8Array(await subtle.exportKey('raw', key));
  const base = await subtle.importKey('raw', raw, { name: 'PBKDF2' }, false, ['deriveBits']);
  const salt = new TextEncoder().encode(`aregoland/nest-code-s/v1|${String(codeS1).toUpperCase()}`);
  const bits = new Uint8Array(await subtle.deriveBits(
    { name: 'PBKDF2', hash: 'SHA-256', salt, iterations: NEST_KEY_HALF_ITERATIONS }, base, 32,
  ));
  let acc = ((bits[0] << 24) | (bits[1] << 16) | (bits[2] << 8) | bits[3]) >>> 0;
  let out = '';
  for (let i = 0; i < NEST_KEY_HALF_LEN; i++) {
    out += NEST_SHORT_CODE_ALPHABET[(acc >>> 27) & 31];
    acc = (acc << 5) >>> 0;
  }
  return out;
}
