// 5145 — contact mail sealed at rest on the Nest (Aras 5120 Q984; card 10
// 10.64 „The mail"). A Nest may run on a server the owner rents; whoever hosts
// it, or takes its disk, must read no message. The Nest reads a mail while it
// takes it (it checks the sender's signature, Aras 4220ap A), but it KEEPS it
// only sealed, to a key it cannot open:
//
//   mail key   = a P-256 key pair of the account. A device lays the public half
//                here (`POST /nest/mail/key {jwk, wrapped}`, set once); the
//                private half lies here only as `wrapped` — sealed by the device
//                under the meta key of the Nest's rest secret R (10.64), which
//                the Nest never holds.
//   kept row   = base64 PWv1 (`../wishes-crypto.js` `sealFor`, byte for byte the
//                app's `encryptForRecipient`) to the mail key's public half, with
//                recipient id MAIL_SEAL_ID, of the item JSON; a body's key rides
//                inside: `body: {size, sha, rest: {key, size}}`.
//   body       = the nest-rest object format (`core/src/formats/nest_rest.rs`):
//                1 MiB plain pieces, each AES-256-GCM under a RANDOM 32-byte key
//                of this one mail, nonce 0⁴ ‖ u64 BE i, AAD "nest-rest\nv1\n" ‖
//                u64 BE i ‖ last-mark; the owner's device opens it with
//                `nestRestOpenBlob` (`nest-rest-crypto.ts`). Sealed while it
//                comes in over the line: no plain byte of a body reaches the disk.
//
// The sender of a sealed row is kept only as `senderTag` (the id-collision
// check of 5125 needs it): SHA-256 over the mail id and the sender's id.

import { createCipheriv, createHash, randomBytes } from 'node:crypto';
import { open } from 'node:fs/promises';
import { existsSync, rmSync, statSync } from 'node:fs';
import { sealFor } from '../wishes-crypto.js';

/** The recipient id the PWv1 seal of a kept mail is bound to (HKDF info). */
export const MAIL_SEAL_ID = 'aregoland/nest-mail-rest/v1';
/** Plain bytes per body piece — the nest-rest piece (`REST_PIECE`). */
export const BODY_PIECE = 1024 * 1024;
const TAG = 16;
const AAD = Buffer.from('nest-rest\nv1\n', 'utf8');
const B64URL_32 = /^[A-Za-z0-9_-]{43}$/;
/** The wrapped private half is a sealed meta (≤ a few hundred characters); this is room. */
export const MAIL_KEY_WRAPPED_MAX = 4096;

const idHex = (id) => (typeof id === 'string' ? id.replace(/^AC-/i, '').replace(/-/g, '').toUpperCase() : '');

/** How the kept row names its sender: no device id in clear. */
export function senderTag(id, from) {
  return createHash('sha256').update(`nest-mail-sender\n${id}\n${idHex(from)}`, 'utf8').digest('hex');
}

/**
 * A mail key as a device lays it — `{ jwk: {kty, crv, x, y}, wrapped }` or
 * null. The point must be on the curve (WebCrypto imports it).
 */
export async function checkMailKey(v) {
  const jwk = v?.jwk;
  if (!jwk || jwk.kty !== 'EC' || jwk.crv !== 'P-256' || !B64URL_32.test(String(jwk.x)) || !B64URL_32.test(String(jwk.y))) return null;
  if (typeof v.wrapped !== 'string' || !v.wrapped || v.wrapped.length > MAIL_KEY_WRAPPED_MAX || !/^[A-Za-z0-9+/=]+$/.test(v.wrapped)) return null;
  const pub = { kty: 'EC', crv: 'P-256', x: jwk.x, y: jwk.y };
  try {
    await globalThis.crypto.subtle.importKey('jwk', pub, { name: 'ECDH', namedCurve: 'P-256' }, false, []);
  } catch {
    return null;
  }
  return { jwk: pub, wrapped: v.wrapped };
}

/** One kept item sealed to the mail key — base64 PWv1. */
export function sealRow(mailJwk, item) {
  return sealFor(MAIL_SEAL_ID, mailJwk, item);
}

/** The sealed size of a body of `n` plain bytes (n > 0). */
export function sealedLen(n) {
  return n + Math.ceil(n / BODY_PIECE) * TAG;
}

function sealPiece(key, index, last, plain) {
  const iv = Buffer.alloc(12);
  iv.writeBigUInt64BE(BigInt(index), 4);
  const aad = Buffer.alloc(AAD.length + 9);
  AAD.copy(aad, 0);
  aad.writeBigUInt64BE(BigInt(index), AAD.length);
  aad[AAD.length + 8] = last ? 1 : 0;
  const c = createCipheriv('aes-256-gcm', key, iv);
  c.setAAD(aad);
  return Buffer.concat([c.update(plain), c.final(), c.getAuthTag()]);
}

/**
 * Seals a body of `size` plain bytes as it comes, piece by piece. `push(bytes)`
 * gives the sealed bytes that are whole now (the rest of a piece waits in
 * memory); after the last plain byte the final piece comes out. `sha()` = the
 * plain SHA-256 hex (what the sender signed), `key` = the body's key (only in
 * the sealed row), `sealedSize`.
 */
export function createBodySealer(size) {
  if (!Number.isSafeInteger(size) || size <= 0) throw new Error('body size');
  const key = randomBytes(32);
  const hash = createHash('sha256');
  const pieces = Math.ceil(size / BODY_PIECE);
  let index = 0;
  let got = 0;
  let wait = [];
  let waitLen = 0;
  return {
    key,
    sealedSize: sealedLen(size),
    got: () => got,
    push(bytes) {
      if (got + bytes.length > size) throw new Error('body longer than said');
      hash.update(bytes);
      got += bytes.length;
      wait.push(bytes);
      waitLen += bytes.length;
      const out = [];
      while (index < pieces && (waitLen >= BODY_PIECE || (got === size && waitLen > 0))) {
        const all = wait.length === 1 ? wait[0] : Buffer.concat(wait);
        const take = Math.min(BODY_PIECE, all.length);
        out.push(sealPiece(key, index, index === pieces - 1, all.subarray(0, take)));
        index++;
        const rest = all.subarray(take);
        wait = rest.length ? [Buffer.from(rest)] : [];
        waitLen = rest.length;
      }
      return out.length === 1 ? out[0] : Buffer.concat(out);
    },
    done: () => got === size && index === pieces,
    sha: () => hash.digest('hex'),
  };
}

/** Overwrites a file with zeros (1 MiB at a time, flushed), then unlinks it — `fs-storage.js` `wipeBytes`. */
export async function wipeFile(path) {
  if (!existsSync(path)) return;
  try {
    const size = statSync(path).size;
    const fh = await open(path, 'r+');
    try {
      const zero = Buffer.alloc(Math.max(1, Math.min(size, BODY_PIECE)));
      for (let at = 0; at < size; at += zero.length) await fh.write(zero, 0, Math.min(zero.length, size - at), at);
      await fh.sync();
    } finally {
      await fh.close();
    }
  } catch { /* the unlink below still runs */ }
  try { rmSync(path, { force: true }); } catch { /* gone */ }
}

/**
 * Seals a plain body file that lies here from before (`plainPath`, `size`
 * bytes) into `outPath`, then wipes the plain one. `{ key, sealedSize, sha }`.
 */
export async function sealFile(plainPath, outPath, size) {
  const s = createBodySealer(size);
  const src = await open(plainPath, 'r');
  const dst = await open(outPath, 'w', 0o600);
  try {
    const buf = Buffer.alloc(BODY_PIECE);
    for (let at = 0; at < size;) {
      const { bytesRead } = await src.read(buf, 0, Math.min(buf.length, size - at), at);
      if (!bytesRead) throw new Error('short body');
      const sealed = s.push(Buffer.from(buf.subarray(0, bytesRead)));
      if (sealed.length) await dst.write(sealed);
      at += bytesRead;
    }
    await dst.sync();
  } finally {
    await src.close();
    await dst.close();
  }
  if (!s.done()) throw new Error('short body');
  const sha = s.sha();
  await wipeFile(plainPath);
  return { key: s.key, sealedSize: s.sealedSize, sha };
}
