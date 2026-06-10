// Aufgabe 418e — Smoke-Test für den Ordner-Schlüssel-Pfad der Haus-Wolke.
//
// Verifiziert die Krypto-Primitive aus `src/app/lib/space-cloud-folder-key.ts`
// (additiver Pfad neben dem MLS-Exporter-Pfad). Wie der 1224a-Smoke
// reimplementiert dieser Test die Algorithmen direkt auf WebCrypto (kein
// Bundler / kein `@/`-Alias), prüft aber dasselbe Verhalten:
//
//   1) Roundtrip Wrap/Unwrap: Gründer wrappt den Ordner-Schlüssel per ECIES
//      (PWv1) für den Leser; der Leser entpackt mit seinem Private-Key und
//      bekommt keyId + keyBytes byte-identisch zurück.
//   2) Fremder (anderes Keypair) kann den Wrap-Blob NICHT entpacken.
//   3) Datei-Roundtrip SFv1: mit dem Ordner-Schlüssel verschlüsselt → mit dem
//      entpackten Schlüssel entschlüsselt → byte-identischer Klartext.
//   4) Recht entziehen: neuer Ordner-Schlüssel hat eine andere keyId + andere
//      Bytes; alte Datei bleibt mit dem alten Schlüssel lesbar.
//
// Lauf:  node tests/space-cloud-folder-key.smoke.mjs

let failed = false;
const expect = (label, actual, expected) => {
  const a = JSON.stringify(actual);
  const e = JSON.stringify(expected);
  if (a !== e) {
    console.error(`X ${label}\n  erwartet: ${e}\n  bekommen: ${a}`);
    failed = true;
  } else {
    console.log(`OK ${label}`);
  }
};

const enc = new TextEncoder();
const dec = new TextDecoder();

// ── PWv1 (cross-owner-crypto.ts) — Wrap-Hülle ───────────────────────────────
const PW_MAGIC = new Uint8Array([0x50, 0x57, 0x76, 0x31]); // "PWv1"
const PW_EPHEMERAL_PK_BYTES = 65;
const PW_IV_BYTES = 12;
const PW_HEADER_LEN = PW_MAGIC.length + PW_EPHEMERAL_PK_BYTES + PW_IV_BYTES;
const HKDF_INFO_PREFIX = 'aregoland/cross-owner/pwcv1';

async function deriveWrapKey(shared, recipientDeviceId) {
  const sharedKey = await crypto.subtle.importKey('raw', shared, { name: 'HKDF' }, false, ['deriveKey']);
  const info = enc.encode(`${HKDF_INFO_PREFIX}|${recipientDeviceId}`);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info },
    sharedKey, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

async function encryptForRecipient(recipientDeviceId, recipientPub, plaintext) {
  const ephemeral = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const sharedBits = await crypto.subtle.deriveBits({ name: 'ECDH', public: recipientPub }, ephemeral.privateKey, 256);
  const aesKey = await deriveWrapKey(sharedBits, recipientDeviceId);
  const iv = crypto.getRandomValues(new Uint8Array(PW_IV_BYTES));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, aesKey, plaintext));
  const ephPubRaw = new Uint8Array(await crypto.subtle.exportKey('raw', ephemeral.publicKey));
  const out = new Uint8Array(PW_HEADER_LEN + ct.length);
  let off = 0;
  out.set(PW_MAGIC, off); off += PW_MAGIC.length;
  out.set(ephPubRaw, off); off += PW_EPHEMERAL_PK_BYTES;
  out.set(iv, off); off += PW_IV_BYTES;
  out.set(ct, off);
  return out;
}

async function decryptFromSender(myPriv, myDeviceId, blob) {
  let off = PW_MAGIC.length;
  const ephPubRaw = blob.slice(off, off + PW_EPHEMERAL_PK_BYTES); off += PW_EPHEMERAL_PK_BYTES;
  const iv = blob.slice(off, off + PW_IV_BYTES); off += PW_IV_BYTES;
  const ct = blob.slice(off);
  const ephPub = await crypto.subtle.importKey('raw', ephPubRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const sharedBits = await crypto.subtle.deriveBits({ name: 'ECDH', public: ephPub }, myPriv, 256);
  const aesKey = await deriveWrapKey(sharedBits, myDeviceId);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ct));
}

// ── space-cloud-folder-key.ts — Primitive ───────────────────────────────────
const FOLDER_KEY_BYTES = 32;
const SF_MAGIC = new Uint8Array([0x53, 0x46, 0x76, 0x31]); // "SFv1"
const SF_IV_BYTES = 12;
const SF_HEADER_LEN = SF_MAGIC.length + SF_IV_BYTES;

function generateFolderKey() {
  const keyBytes = crypto.getRandomValues(new Uint8Array(FOLDER_KEY_BYTES));
  const idBytes = crypto.getRandomValues(new Uint8Array(12));
  const keyId = `fk-${Buffer.from(idBytes).toString('base64url')}`;
  return { keyId, keyBytes };
}

function packPayload(fk) {
  const idBytes = enc.encode(fk.keyId);
  const out = new Uint8Array(1 + idBytes.length + FOLDER_KEY_BYTES);
  out[0] = idBytes.length;
  out.set(idBytes, 1);
  out.set(fk.keyBytes, 1 + idBytes.length);
  return out.buffer;
}

function unpackPayload(buf) {
  const bytes = new Uint8Array(buf);
  const idLen = bytes[0];
  const keyId = dec.decode(bytes.slice(1, 1 + idLen));
  const keyBytes = bytes.slice(1 + idLen);
  return { keyId, keyBytes };
}

async function wrapFolderKeyForRecipient(fk, recipientDeviceId, recipientPub) {
  return encryptForRecipient(recipientDeviceId, recipientPub, packPayload(fk));
}

async function unwrapFolderKey(blob, myPriv, myDeviceId) {
  const plain = await decryptFromSender(myPriv, myDeviceId, blob);
  return unpackPayload(plain.buffer.slice(plain.byteOffset, plain.byteOffset + plain.byteLength));
}

async function encryptFileWithFolderKey(fk, plaintext) {
  const key = await crypto.subtle.importKey('raw', fk.keyBytes, { name: 'AES-GCM', length: 256 }, false, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(SF_IV_BYTES));
  const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plaintext));
  const out = new Uint8Array(SF_HEADER_LEN + ct.length);
  let off = 0;
  out.set(SF_MAGIC, off); off += SF_MAGIC.length;
  out.set(iv, off); off += SF_IV_BYTES;
  out.set(ct, off);
  return out;
}

async function decryptFileWithFolderKey(fk, blob) {
  for (let i = 0; i < SF_MAGIC.length; i++) if (blob[i] !== SF_MAGIC[i]) throw new Error('bad_magic');
  const iv = blob.slice(SF_MAGIC.length, SF_MAGIC.length + SF_IV_BYTES);
  const ct = blob.slice(SF_HEADER_LEN);
  const key = await crypto.subtle.importKey('raw', fk.keyBytes, { name: 'AES-GCM', length: 256 }, false, ['decrypt']);
  return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ct));
}

function bytesEqual(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// Test-Identitäten: ECDSA-P-256-Keypairs, als ECDH re-importiert (wie die echte
// Aregoland-Identität, die für ECDH umgeschlüsselt wird).
async function makeIdentity() {
  const kp = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const pub = kp.publicKey; // für encryptForRecipient
  const priv = kp.privateKey; // für decryptFromSender
  return { pub, priv };
}

// ── 1) Wrap/Unwrap-Roundtrip ────────────────────────────────────────────────
const reader = await makeIdentity();
const readerDeviceId = 'reader@aregoland';
const folderKey = generateFolderKey();
const wrapped = await wrapFolderKeyForRecipient(folderKey, readerDeviceId, reader.pub);
expect('Wrap-Blob beginnt mit PWv1-Magic', Array.from(wrapped.slice(0, 4)), Array.from(PW_MAGIC));

const unwrapped = await unwrapFolderKey(wrapped, reader.priv, readerDeviceId);
expect('keyId überlebt das Wrappen', unwrapped.keyId, folderKey.keyId);
expect('keyBytes byte-identisch nach Unwrap', bytesEqual(unwrapped.keyBytes, folderKey.keyBytes), true);

// ── 2) Fremder kann nicht entpacken ─────────────────────────────────────────
const stranger = await makeIdentity();
let strangerFailed = false;
try {
  await unwrapFolderKey(wrapped, stranger.priv, readerDeviceId);
} catch {
  strangerFailed = true;
}
expect('Fremdes Keypair kann den Wrap-Blob nicht öffnen', strangerFailed, true);

// ── 3) Datei-Roundtrip mit dem Ordner-Schlüssel (SFv1) ──────────────────────
const plaintext = enc.encode(
  'Eingeschränkter Ordner: nur die freigegebene Rolle liest diese Datei. ' +
  'Der Server hält nur SFv1-Ciphertext.',
);
const fileBlob = await encryptFileWithFolderKey(folderKey, plaintext);
expect('Datei-Blob beginnt mit SFv1-Magic', Array.from(fileBlob.slice(0, 4)), Array.from(SF_MAGIC));
const decoded = await decryptFileWithFolderKey(unwrapped, fileBlob);
expect('Leser entschlüsselt die Datei byte-identisch', bytesEqual(decoded, plaintext), true);

// ── 4) Recht entziehen → neuer Ordner-Schlüssel, alte Datei bleibt lesbar ────
const rotated = generateFolderKey();
expect('Rotation: neue keyId', rotated.keyId !== folderKey.keyId, true);
expect('Rotation: andere keyBytes', bytesEqual(rotated.keyBytes, folderKey.keyBytes), false);
const stillReadable = await decryptFileWithFolderKey(folderKey, fileBlob);
expect('Alte Datei bleibt mit dem alten Schlüssel lesbar', bytesEqual(stillReadable, plaintext), true);
let newKeyFails = false;
try {
  await decryptFileWithFolderKey(rotated, fileBlob);
} catch {
  newKeyFails = true;
}
expect('Neuer Schlüssel öffnet die alte Datei NICHT', newKeyFails, true);

if (failed) {
  console.log('\n— space-cloud-folder-key-Smoke (418e) fehlgeschlagen —');
  process.exit(1);
} else {
  console.log('\n— space-cloud-folder-key-Smoke (418e) OK —');
}
