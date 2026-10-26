/**
 * Stand-in for `src/app/lib/cross-owner-crypto.ts` in the extension (3835an,
 * see README.md). Since 3835an the app's module asks the app core for the
 * `PWv1` key part — and the extension carries no core. It needs only to open
 * the names its own devices seal for it (`engine.ts`), so this holds exactly
 * that, in WebCrypto, as the app did before. `tests/extension-cross-owner.smoke.mjs`
 * holds it against the core's vectors (cross-owner-crypto.json): it opens
 * every name the core sealed and refuses what the core refuses.
 */

const MAGIC = new Uint8Array([0x50, 0x57, 0x76, 0x31]); // "PWv1"
const IV_BYTES = 12;
const EPHEMERAL_PK_BYTES = 65; // P-256 uncompressed: 0x04 | X(32) | Y(32)
const HEADER_LEN = MAGIC.length + EPHEMERAL_PK_BYTES + IV_BYTES;
const HKDF_INFO_PREFIX = 'aregoland/cross-owner/pwcv1';

async function importRecipientPrivateKey(jwk: JsonWebKey): Promise<CryptoKey> {
  if (!jwk.d) throw new Error('cross_owner_crypto_no_private_d');
  // Privatschlüssel-JWK enthält zusätzlich `d`. Wir kopieren x/y/d/kty/crv
  // und lassen Web-Crypto den ECDH-Key bauen.
  const { kty, crv, x, y, d } = jwk as { kty?: string; crv?: string; x?: string; y?: string; d?: string };
  if (kty !== 'EC' || crv !== 'P-256' || !x || !y) {
    throw new Error('cross_owner_crypto_own_key_not_p256');
  }
  return crypto.subtle.importKey(
    'jwk', { kty, crv, x, y, d, ext: true },
    { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits'],
  );
}

async function deriveAesKey(
  shared: ArrayBuffer, recipientDeviceId: string,
): Promise<CryptoKey> {
  const sharedKey = await crypto.subtle.importKey(
    'raw', shared, { name: 'HKDF' }, false, ['deriveKey'],
  );
  const info = new TextEncoder().encode(`${HKDF_INFO_PREFIX}|${recipientDeviceId}`);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info },
    sharedKey,
    { name: 'AES-GCM', length: 256 },
    false,
    ['encrypt', 'decrypt'],
  );
}

/**
 * Empfänger-Pfad. Patient nimmt den eigenen Private-Key + den PWCv1-Blob
 * und bekommt den Klartext zurück.
 */
async function decryptFromSender(
  myPrivateKeyJwk: JsonWebKey,
  myDeviceId: string,
  blob: Blob,
): Promise<ArrayBuffer> {
  if (!crypto?.subtle) throw new Error('cross_owner_crypto_subtle_unavailable');
  const buf = new Uint8Array(await blob.arrayBuffer());
  if (buf.length < HEADER_LEN + 16) throw new Error('cross_owner_crypto_blob_too_small');
  for (let i = 0; i < MAGIC.length; i++) {
    if (buf[i] !== MAGIC[i]) throw new Error('cross_owner_crypto_bad_magic');
  }
  let offset = MAGIC.length;
  const ephemeralPubRaw = buf.slice(offset, offset + EPHEMERAL_PK_BYTES);
  offset += EPHEMERAL_PK_BYTES;
  const iv = buf.slice(offset, offset + IV_BYTES);
  offset += IV_BYTES;
  const ciphertext = buf.slice(offset);
  const ephemeralPub = await crypto.subtle.importKey(
    'raw', ephemeralPubRaw, { name: 'ECDH', namedCurve: 'P-256' }, false, [],
  );
  const myPriv = await importRecipientPrivateKey(myPrivateKeyJwk);
  const sharedBits = await crypto.subtle.deriveBits(
    { name: 'ECDH', public: ephemeralPub }, myPriv, 256,
  );
  const aesKey = await deriveAesKey(sharedBits, myDeviceId);
  return crypto.subtle.decrypt({ name: 'AES-GCM', iv }, aesKey, ciphertext);
}

const NAME_PREFIX_PW1 = 'enc:pw1:';

function b64Decode(s: string): Uint8Array {
  const bin = atob(s);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function isEncryptedRecipientName(stored: string): boolean {
  return typeof stored === 'string' && stored.startsWith(NAME_PREFIX_PW1);
}

export async function decryptStringFromSender(
  myPrivateKeyJwk: JsonWebKey,
  myDeviceId: string,
  stored: string,
): Promise<string> {
  if (!isEncryptedRecipientName(stored)) return stored; // Alt-Klartext ohne Präfix
  const buf = b64Decode(stored.slice(NAME_PREFIX_PW1.length));
  const ptBuf = await decryptFromSender(
    myPrivateKeyJwk, myDeviceId, new Blob([buf as BlobPart]),
  );
  return new TextDecoder().decode(ptBuf);
}
