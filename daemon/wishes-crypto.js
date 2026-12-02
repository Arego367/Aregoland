// 2702x — the node's side of the sealed Wünsche way (card 6.135 „Ein Knoten
// moderiert“, 6.73). WebCrypto only, no third-party library.
//
// SEALING is the app's one door `encryptForRecipient`
// (src/app/lib/cross-owner-crypto.ts), byte for byte: magic "PWv1" | ephemeral
// P-256 public key (65 bytes, uncompressed) | IV (12) | AES-GCM-256 ciphertext
// + tag; the AES key is HKDF-SHA-256 over the ECDH secret with an empty salt
// and info `aregoland/cross-owner/pwcv1|<recipient id>`. The node opens with its
// node key re-imported as ECDH (the same curve — what the app does with a
// software identity key) and seals to the member's key from the founder's
// member list. tests/space-wishes-node.smoke.mjs holds both directions against
// the app's own code.
//
// SIGNING: the node signs the SAME canonical string as a member
// (`wishWriteCanonical` in src/app/lib/space-wishes-signature.ts) with its node
// key — ECDSA-SHA256, raw r‖s, base64 — and hangs it on the record as
// `writeProof: { v:1, signer_kind:'node', … }`.

const { subtle } = globalThis.crypto;

const MAGIC = new Uint8Array([0x50, 0x57, 0x76, 0x31]); // "PWv1"
const IV_BYTES = 12;
const EPHEMERAL_PK_BYTES = 65;
const HEADER_LEN = MAGIC.length + EPHEMERAL_PK_BYTES + IV_BYTES;
const HKDF_INFO_PREFIX = 'aregoland/cross-owner/pwcv1';

function ecdhJwk(jwk, withPrivate) {
  const { kty, crv, x, y, d } = jwk ?? {};
  if (kty !== 'EC' || crv !== 'P-256' || !x || !y) throw new Error('key_not_p256');
  if (withPrivate && !d) throw new Error('no_private_d');
  return withPrivate ? { kty, crv, x, y, d, ext: true } : { kty, crv, x, y, ext: true };
}

async function aesKeyFor(sharedBits, recipientId) {
  const ikm = await subtle.importKey('raw', sharedBits, { name: 'HKDF' }, false, ['deriveKey']);
  return subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array(0), info: new TextEncoder().encode(`${HKDF_INFO_PREFIX}|${recipientId}`) },
    ikm, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt'],
  );
}

/** Seal a JSON payload to `recipientId`'s key — base64 of the PWv1 blob. */
export async function sealFor(recipientId, recipientPublicJwk, payload) {
  return sealTextFor(recipientId, recipientPublicJwk, JSON.stringify(payload));
}

/** Bytes a PWv1 blob adds to its plain text: magic, ephemeral key, IV, GCM tag. */
export const PWV1_OVERHEAD = HEADER_LEN + 16;

/**
 * 5672: seal a ready text (UTF-8) — `sealFor` without the stringify, so a
 * caller can pad the JSON (trailing spaces, which JSON.parse skips).
 */
export async function sealTextFor(recipientId, recipientPublicJwk, text) {
  const pub = await subtle.importKey('jwk', ecdhJwk(recipientPublicJwk, false), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  const eph = await subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const shared = await subtle.deriveBits({ name: 'ECDH', public: pub }, eph.privateKey, 256);
  const key = await aesKeyFor(shared, recipientId);
  const iv = globalThis.crypto.getRandomValues(new Uint8Array(IV_BYTES));
  const ct = new Uint8Array(await subtle.encrypt({ name: 'AES-GCM', iv }, key, new TextEncoder().encode(text)));
  const ephRaw = new Uint8Array(await subtle.exportKey('raw', eph.publicKey));
  if (ephRaw.length !== EPHEMERAL_PK_BYTES) throw new Error('unexpected_pub_size');
  const out = new Uint8Array(HEADER_LEN + ct.length);
  out.set(MAGIC, 0);
  out.set(ephRaw, MAGIC.length);
  out.set(iv, MAGIC.length + EPHEMERAL_PK_BYTES);
  out.set(ct, HEADER_LEN);
  return Buffer.from(out).toString('base64');
}

/** Open a packet sealed to this node — the parsed payload, or null. */
export async function openSealed(nodePrivateJwk, nodeId, b64) {
  try {
    if (typeof b64 !== 'string' || !b64) return null;
    const buf = new Uint8Array(Buffer.from(b64, 'base64'));
    if (buf.length < HEADER_LEN + 16) return null;
    for (let i = 0; i < MAGIC.length; i++) if (buf[i] !== MAGIC[i]) return null;
    const ephPub = await subtle.importKey('raw', buf.slice(MAGIC.length, MAGIC.length + EPHEMERAL_PK_BYTES), { name: 'ECDH', namedCurve: 'P-256' }, false, []);
    const iv = buf.slice(MAGIC.length + EPHEMERAL_PK_BYTES, HEADER_LEN);
    const priv = await subtle.importKey('jwk', ecdhJwk(nodePrivateJwk, true), { name: 'ECDH', namedCurve: 'P-256' }, false, ['deriveBits']);
    const shared = await subtle.deriveBits({ name: 'ECDH', public: ephPub }, priv, 256);
    const key = await aesKeyFor(shared, nodeId);
    const plain = await subtle.decrypt({ name: 'AES-GCM', iv }, key, buf.slice(HEADER_LEN));
    return JSON.parse(new TextDecoder().decode(plain));
  } catch {
    return null;
  }
}

/** `canonicalValue` of src/app/lib/space-cloud-index-write-signature.ts — keys sorted, `writeProof` left out. */
export function canonicalValue(value) {
  if (value === null || value === undefined) return 'null';
  if (typeof value !== 'object') return JSON.stringify(value) ?? 'null';
  if (Array.isArray(value)) return `[${value.map(canonicalValue).join(',')}]`;
  const parts = Object.keys(value)
    .filter((k) => k !== 'writeProof' && value[k] !== undefined)
    .sort()
    .map((k) => `${JSON.stringify(k)}:${canonicalValue(value[k])}`);
  return `{${parts.join(',')}}`;
}

/** `wishWriteCanonical` of src/app/lib/space-wishes-signature.ts. */
export function wishWriteCanonical(p, record) {
  return `space-wishes-write|${p.space_id}|${p.record_kind}|${p.record_id}|${p.signer_id}|${canonicalValue(record)}`;
}

/** The node's proof for its own record. `privateKey` is the node's ECDSA CryptoKey. */
export async function nodeProof(privateKey, nodeId, kind, record) {
  const base = { space_id: record.spaceId, record_kind: kind, record_id: record.id, signer_id: nodeId };
  const sig = await subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, privateKey, new TextEncoder().encode(wishWriteCanonical(base, record)));
  return { v: 1, signer_kind: 'node', ...base, node_signature: Buffer.from(sig).toString('base64') };
}
