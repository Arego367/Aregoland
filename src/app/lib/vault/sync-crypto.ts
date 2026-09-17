/**
 * Synchronous primitives for the device vault (`0 App Module.md` 0.88).
 *
 * WebCrypto is asynchronous, and the key store (`localStorage`) is read and
 * written synchronously in several hundred places — a rejected write has to
 * throw at the call site, and a value has to be on disk when `setItem`
 * returns (0.48). So the vault needs an AEAD it can run inside `setItem`.
 *
 * Own implementations of the standards (P2, A13), checked against the RFC test
 * vectors in `tests/vault-crypto.smoke.mjs`:
 *   * SHA-256 (FIPS 180-4), HMAC (RFC 2104), HKDF (RFC 5869)
 *   * ChaCha20, Poly1305 and the AEAD built from them (RFC 8439)
 *
 * Nothing here touches storage or the DOM; the module is loaded by the boot
 * loader before any app code.
 */

const LITTLE_ENDIAN_HOST = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;

// ── SHA-256 ─────────────────────────────────────────────────────────────────

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function sha256Blocks(h: Uint32Array, w: Uint32Array, data: Uint8Array, pos: number, end: number): void {
  while (pos + 64 <= end) {
    for (let i = 0; i < 16; i++) {
      const j = pos + i * 4;
      w[i] = (data[j] << 24) | (data[j + 1] << 16) | (data[j + 2] << 8) | data[j + 3];
    }
    for (let i = 16; i < 64; i++) {
      let t = w[i - 15];
      const s0 = ((t >>> 7) | (t << 25)) ^ ((t >>> 18) | (t << 14)) ^ (t >>> 3);
      t = w[i - 2];
      const s1 = ((t >>> 17) | (t << 15)) ^ ((t >>> 19) | (t << 13)) ^ (t >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
    }
    let a = h[0], b = h[1], c = h[2], d = h[3], e = h[4], f = h[5], g = h[6], hh = h[7];
    for (let i = 0; i < 64; i++) {
      const t1 = (hh
        + (((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7)))
        + ((e & f) ^ (~e & g))
        + SHA256_K[i] + w[i]) | 0;
      const t2 = ((((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10)))
        + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      hh = g; g = f; f = e; e = (d + t1) | 0;
      d = c; c = b; b = a; a = (t1 + t2) | 0;
    }
    h[0] = (h[0] + a) | 0; h[1] = (h[1] + b) | 0; h[2] = (h[2] + c) | 0; h[3] = (h[3] + d) | 0;
    h[4] = (h[4] + e) | 0; h[5] = (h[5] + f) | 0; h[6] = (h[6] + g) | 0; h[7] = (h[7] + hh) | 0;
    pos += 64;
  }
}

/** SHA-256 over the concatenation of `parts`. */
export function sha256(...parts: Uint8Array[]): Uint8Array {
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const w = new Uint32Array(64);
  const block = new Uint8Array(64);
  let fill = 0;
  let total = 0;
  for (const part of parts) {
    total += part.length;
    let pos = 0;
    if (fill > 0) {
      const take = Math.min(64 - fill, part.length);
      block.set(part.subarray(0, take), fill);
      fill += take;
      pos = take;
      if (fill < 64) continue;
      sha256Blocks(h, w, block, 0, 64);
      fill = 0;
    }
    const full = pos + Math.floor((part.length - pos) / 64) * 64;
    sha256Blocks(h, w, part, pos, full);
    if (full < part.length) {
      block.set(part.subarray(full), 0);
      fill = part.length - full;
    }
  }
  block[fill++] = 0x80;
  if (fill > 56) {
    block.fill(0, fill, 64);
    sha256Blocks(h, w, block, 0, 64);
    fill = 0;
  }
  block.fill(0, fill, 56);
  const bits = total * 8;
  const hi = Math.floor(bits / 0x100000000);
  block[56] = hi >>> 24; block[57] = hi >>> 16; block[58] = hi >>> 8; block[59] = hi;
  block[60] = bits >>> 24; block[61] = bits >>> 16; block[62] = bits >>> 8; block[63] = bits;
  sha256Blocks(h, w, block, 0, 64);
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    out[i * 4] = h[i] >>> 24; out[i * 4 + 1] = h[i] >>> 16; out[i * 4 + 2] = h[i] >>> 8; out[i * 4 + 3] = h[i];
  }
  return out;
}

// ── HMAC-SHA-256 and HKDF ───────────────────────────────────────────────────

/** HMAC-SHA-256 (RFC 2104) over the concatenation of `parts`. */
export function hmacSha256(key: Uint8Array, ...parts: Uint8Array[]): Uint8Array {
  const k = new Uint8Array(64);
  k.set(key.length > 64 ? sha256(key) : key);
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    ipad[i] = k[i] ^ 0x36;
    opad[i] = k[i] ^ 0x5c;
  }
  return sha256(opad, sha256(ipad, ...parts));
}

/** HKDF-SHA-256 (RFC 5869): extract with `salt`, expand to `length` bytes. */
export function hkdfSha256(ikm: Uint8Array, salt: Uint8Array, info: Uint8Array, length: number): Uint8Array {
  if (length > 255 * 32) throw new Error('hkdf_length');
  const prk = hmacSha256(salt.length ? salt : new Uint8Array(32), ikm);
  const out = new Uint8Array(length);
  let prev: Uint8Array = new Uint8Array(0);
  for (let i = 0, filled = 0; filled < length; i++) {
    prev = hmacSha256(prk, prev, info, new Uint8Array([i + 1]));
    out.set(prev.subarray(0, Math.min(32, length - filled)), filled);
    filled += 32;
  }
  return out;
}

// ── ChaCha20 ────────────────────────────────────────────────────────────────

function readU32(b: Uint8Array, i: number): number {
  return (b[i] | (b[i + 1] << 8) | (b[i + 2] << 16) | (b[i + 3] << 24)) >>> 0;
}

function chachaState(key: Uint8Array, counter: number, nonce: Uint8Array): Uint32Array {
  if (key.length !== 32) throw new Error('chacha20_key_length');
  if (nonce.length !== 12) throw new Error('chacha20_nonce_length');
  const s = new Uint32Array(16);
  s[0] = 0x61707865; s[1] = 0x3320646e; s[2] = 0x79622d32; s[3] = 0x6b206574;
  for (let i = 0; i < 8; i++) s[4 + i] = readU32(key, i * 4);
  s[12] = counter >>> 0;
  s[13] = readU32(nonce, 0); s[14] = readU32(nonce, 4); s[15] = readU32(nonce, 8);
  return s;
}

/** One ChaCha20 block: `out[0..15]` = state after 20 rounds plus the input state. */
function chachaBlock(s: Uint32Array, out: Uint32Array): void {
  let x0 = s[0], x1 = s[1], x2 = s[2], x3 = s[3], x4 = s[4], x5 = s[5], x6 = s[6], x7 = s[7];
  let x8 = s[8], x9 = s[9], x10 = s[10], x11 = s[11], x12 = s[12], x13 = s[13], x14 = s[14], x15 = s[15];
  for (let r = 0; r < 10; r++) {
    x0 = (x0 + x4) | 0; x12 ^= x0; x12 = (x12 << 16) | (x12 >>> 16);
    x8 = (x8 + x12) | 0; x4 ^= x8; x4 = (x4 << 12) | (x4 >>> 20);
    x0 = (x0 + x4) | 0; x12 ^= x0; x12 = (x12 << 8) | (x12 >>> 24);
    x8 = (x8 + x12) | 0; x4 ^= x8; x4 = (x4 << 7) | (x4 >>> 25);

    x1 = (x1 + x5) | 0; x13 ^= x1; x13 = (x13 << 16) | (x13 >>> 16);
    x9 = (x9 + x13) | 0; x5 ^= x9; x5 = (x5 << 12) | (x5 >>> 20);
    x1 = (x1 + x5) | 0; x13 ^= x1; x13 = (x13 << 8) | (x13 >>> 24);
    x9 = (x9 + x13) | 0; x5 ^= x9; x5 = (x5 << 7) | (x5 >>> 25);

    x2 = (x2 + x6) | 0; x14 ^= x2; x14 = (x14 << 16) | (x14 >>> 16);
    x10 = (x10 + x14) | 0; x6 ^= x10; x6 = (x6 << 12) | (x6 >>> 20);
    x2 = (x2 + x6) | 0; x14 ^= x2; x14 = (x14 << 8) | (x14 >>> 24);
    x10 = (x10 + x14) | 0; x6 ^= x10; x6 = (x6 << 7) | (x6 >>> 25);

    x3 = (x3 + x7) | 0; x15 ^= x3; x15 = (x15 << 16) | (x15 >>> 16);
    x11 = (x11 + x15) | 0; x7 ^= x11; x7 = (x7 << 12) | (x7 >>> 20);
    x3 = (x3 + x7) | 0; x15 ^= x3; x15 = (x15 << 8) | (x15 >>> 24);
    x11 = (x11 + x15) | 0; x7 ^= x11; x7 = (x7 << 7) | (x7 >>> 25);

    x0 = (x0 + x5) | 0; x15 ^= x0; x15 = (x15 << 16) | (x15 >>> 16);
    x10 = (x10 + x15) | 0; x5 ^= x10; x5 = (x5 << 12) | (x5 >>> 20);
    x0 = (x0 + x5) | 0; x15 ^= x0; x15 = (x15 << 8) | (x15 >>> 24);
    x10 = (x10 + x15) | 0; x5 ^= x10; x5 = (x5 << 7) | (x5 >>> 25);

    x1 = (x1 + x6) | 0; x12 ^= x1; x12 = (x12 << 16) | (x12 >>> 16);
    x11 = (x11 + x12) | 0; x6 ^= x11; x6 = (x6 << 12) | (x6 >>> 20);
    x1 = (x1 + x6) | 0; x12 ^= x1; x12 = (x12 << 8) | (x12 >>> 24);
    x11 = (x11 + x12) | 0; x6 ^= x11; x6 = (x6 << 7) | (x6 >>> 25);

    x2 = (x2 + x7) | 0; x13 ^= x2; x13 = (x13 << 16) | (x13 >>> 16);
    x8 = (x8 + x13) | 0; x7 ^= x8; x7 = (x7 << 12) | (x7 >>> 20);
    x2 = (x2 + x7) | 0; x13 ^= x2; x13 = (x13 << 8) | (x13 >>> 24);
    x8 = (x8 + x13) | 0; x7 ^= x8; x7 = (x7 << 7) | (x7 >>> 25);

    x3 = (x3 + x4) | 0; x14 ^= x3; x14 = (x14 << 16) | (x14 >>> 16);
    x9 = (x9 + x14) | 0; x4 ^= x9; x4 = (x4 << 12) | (x4 >>> 20);
    x3 = (x3 + x4) | 0; x14 ^= x3; x14 = (x14 << 8) | (x14 >>> 24);
    x9 = (x9 + x14) | 0; x4 ^= x9; x4 = (x4 << 7) | (x4 >>> 25);
  }
  out[0] = x0 + s[0]; out[1] = x1 + s[1]; out[2] = x2 + s[2]; out[3] = x3 + s[3];
  out[4] = x4 + s[4]; out[5] = x5 + s[5]; out[6] = x6 + s[6]; out[7] = x7 + s[7];
  out[8] = x8 + s[8]; out[9] = x9 + s[9]; out[10] = x10 + s[10]; out[11] = x11 + s[11];
  out[12] = x12 + s[12]; out[13] = x13 + s[13]; out[14] = x14 + s[14]; out[15] = x15 + s[15];
}

/** The 64 serialized bytes of block `counter` (RFC 8439 §2.3). */
export function chacha20Block(key: Uint8Array, counter: number, nonce: Uint8Array): Uint8Array {
  const words = new Uint32Array(16);
  chachaBlock(chachaState(key, counter, nonce), words);
  const out = new Uint8Array(64);
  for (let i = 0; i < 16; i++) {
    const v = words[i];
    out[i * 4] = v; out[i * 4 + 1] = v >>> 8; out[i * 4 + 2] = v >>> 16; out[i * 4 + 3] = v >>> 24;
  }
  return out;
}

/** ChaCha20 encryption/decryption starting at block `counter` (RFC 8439 §2.4). */
export function chacha20(key: Uint8Array, counter: number, nonce: Uint8Array, input: Uint8Array): Uint8Array {
  const s = chachaState(key, counter, nonce);
  const blocks = Math.ceil(input.length / 64);
  if (counter + blocks > 0x100000000) throw new Error('chacha20_counter_overflow');
  // Work in a buffer rounded up to whole blocks so whole words can be XORed.
  const buf = new Uint8Array(blocks * 64);
  buf.set(input);
  const ks = new Uint32Array(16);
  if (LITTLE_ENDIAN_HOST) {
    const words = new Uint32Array(buf.buffer, 0, blocks * 16);
    for (let b = 0; b < blocks; b++) {
      chachaBlock(s, ks);
      const o = b * 16;
      for (let i = 0; i < 16; i++) words[o + i] ^= ks[i];
      s[12] = (s[12] + 1) >>> 0;
    }
  } else {
    for (let b = 0; b < blocks; b++) {
      chachaBlock(s, ks);
      const o = b * 64;
      for (let i = 0; i < 16; i++) {
        const v = ks[i];
        buf[o + i * 4] ^= v; buf[o + i * 4 + 1] ^= v >>> 8; buf[o + i * 4 + 2] ^= v >>> 16; buf[o + i * 4 + 3] ^= v >>> 24;
      }
      s[12] = (s[12] + 1) >>> 0;
    }
  }
  return buf.subarray(0, input.length);
}

// ── Poly1305 ────────────────────────────────────────────────────────────────
//
// 130-bit arithmetic in ten 13-bit limbs. A limb product is below 2^30 and a
// sum of ten of them plus the carry below 2^34, so every intermediate is an
// exact integer in a double; carries are taken by division, never by `>>>`
// (which would silently wrap above 2^32). The final reduction mod 2^130-5 runs
// once per message and uses BigInt for plain correctness.

const LIMB = 8192; // 2^13

function limbsFrom16(b: Uint8Array, p: number, out: Float64Array, hibit: number): void {
  const t0 = b[p] | (b[p + 1] << 8), t1 = b[p + 2] | (b[p + 3] << 8);
  const t2 = b[p + 4] | (b[p + 5] << 8), t3 = b[p + 6] | (b[p + 7] << 8);
  const t4 = b[p + 8] | (b[p + 9] << 8), t5 = b[p + 10] | (b[p + 11] << 8);
  const t6 = b[p + 12] | (b[p + 13] << 8), t7 = b[p + 14] | (b[p + 15] << 8);
  out[0] = t0 & 0x1fff;
  out[1] = ((t0 >>> 13) | (t1 << 3)) & 0x1fff;
  out[2] = ((t1 >>> 10) | (t2 << 6)) & 0x1fff;
  out[3] = ((t2 >>> 7) | (t3 << 9)) & 0x1fff;
  out[4] = ((t3 >>> 4) | (t4 << 12)) & 0x1fff;
  out[5] = (t4 >>> 1) & 0x1fff;
  out[6] = ((t4 >>> 14) | (t5 << 2)) & 0x1fff;
  out[7] = ((t5 >>> 11) | (t6 << 5)) & 0x1fff;
  out[8] = ((t6 >>> 8) | (t7 << 8)) & 0x1fff;
  out[9] = (t7 >>> 5) | hibit;
}

class Poly1305 {
  private readonly r = new Float64Array(10);
  private readonly r5 = new Float64Array(10);
  private readonly h = new Float64Array(10);
  private readonly s: Uint8Array;
  private readonly pending = new Uint8Array(16);
  private pendingLen = 0;

  constructor(key: Uint8Array) {
    if (key.length !== 32) throw new Error('poly1305_key_length');
    const rBytes = key.slice(0, 16);
    rBytes[3] &= 15; rBytes[7] &= 15; rBytes[11] &= 15; rBytes[15] &= 15;
    rBytes[4] &= 252; rBytes[8] &= 252; rBytes[12] &= 252;
    limbsFrom16(rBytes, 0, this.r, 0);
    for (let i = 0; i < 10; i++) this.r5[i] = this.r[i] * 5;
    this.s = key.slice(16, 32);
  }

  /** Process `count` 16-byte blocks of `bytes` from `p`. */
  private blocks(bytes: Uint8Array, p: number, count: number, hibit: number): void {
    const rl = this.r, rl5 = this.r5, h = this.h;
    const r0 = rl[0], r1 = rl[1], r2 = rl[2], r3 = rl[3], r4 = rl[4], r5 = rl[5], r6 = rl[6], r7 = rl[7], r8 = rl[8], r9 = rl[9];
    const s1 = rl5[1], s2 = rl5[2], s3 = rl5[3], s4 = rl5[4], s5 = rl5[5], s6 = rl5[6], s7 = rl5[7], s8 = rl5[8], s9 = rl5[9];
    let h0 = h[0], h1 = h[1], h2 = h[2], h3 = h[3], h4 = h[4], h5 = h[5], h6 = h[6], h7 = h[7], h8 = h[8], h9 = h[9];
    for (let b = 0; b < count; b++, p += 16) {
      const t0 = bytes[p] | (bytes[p + 1] << 8), t1 = bytes[p + 2] | (bytes[p + 3] << 8);
      const t2 = bytes[p + 4] | (bytes[p + 5] << 8), t3 = bytes[p + 6] | (bytes[p + 7] << 8);
      const t4 = bytes[p + 8] | (bytes[p + 9] << 8), t5 = bytes[p + 10] | (bytes[p + 11] << 8);
      const t6 = bytes[p + 12] | (bytes[p + 13] << 8), t7 = bytes[p + 14] | (bytes[p + 15] << 8);
      // Same split as limbsFrom16, inlined: this loop is the MAC's whole cost.
      h0 += t0 & 0x1fff;
      h1 += ((t0 >>> 13) | (t1 << 3)) & 0x1fff;
      h2 += ((t1 >>> 10) | (t2 << 6)) & 0x1fff;
      h3 += ((t2 >>> 7) | (t3 << 9)) & 0x1fff;
      h4 += ((t3 >>> 4) | (t4 << 12)) & 0x1fff;
      h5 += (t4 >>> 1) & 0x1fff;
      h6 += ((t4 >>> 14) | (t5 << 2)) & 0x1fff;
      h7 += ((t5 >>> 11) | (t6 << 5)) & 0x1fff;
      h8 += ((t6 >>> 8) | (t7 << 8)) & 0x1fff;
      h9 += (t7 >>> 5) | hibit;
      const d0 = h0 * r0 + h1 * s9 + h2 * s8 + h3 * s7 + h4 * s6 + h5 * s5 + h6 * s4 + h7 * s3 + h8 * s2 + h9 * s1;
      const d1 = h0 * r1 + h1 * r0 + h2 * s9 + h3 * s8 + h4 * s7 + h5 * s6 + h6 * s5 + h7 * s4 + h8 * s3 + h9 * s2;
      const d2 = h0 * r2 + h1 * r1 + h2 * r0 + h3 * s9 + h4 * s8 + h5 * s7 + h6 * s6 + h7 * s5 + h8 * s4 + h9 * s3;
      const d3 = h0 * r3 + h1 * r2 + h2 * r1 + h3 * r0 + h4 * s9 + h5 * s8 + h6 * s7 + h7 * s6 + h8 * s5 + h9 * s4;
      const d4 = h0 * r4 + h1 * r3 + h2 * r2 + h3 * r1 + h4 * r0 + h5 * s9 + h6 * s8 + h7 * s7 + h8 * s6 + h9 * s5;
      const d5 = h0 * r5 + h1 * r4 + h2 * r3 + h3 * r2 + h4 * r1 + h5 * r0 + h6 * s9 + h7 * s8 + h8 * s7 + h9 * s6;
      const d6 = h0 * r6 + h1 * r5 + h2 * r4 + h3 * r3 + h4 * r2 + h5 * r1 + h6 * r0 + h7 * s9 + h8 * s8 + h9 * s7;
      const d7 = h0 * r7 + h1 * r6 + h2 * r5 + h3 * r4 + h4 * r3 + h5 * r2 + h6 * r1 + h7 * r0 + h8 * s9 + h9 * s8;
      const d8 = h0 * r8 + h1 * r7 + h2 * r6 + h3 * r5 + h4 * r4 + h5 * r3 + h6 * r2 + h7 * r1 + h8 * r0 + h9 * s9;
      const d9 = h0 * r9 + h1 * r8 + h2 * r7 + h3 * r6 + h4 * r5 + h5 * r4 + h6 * r3 + h7 * r2 + h8 * r1 + h9 * r0;
      let c = Math.floor(d0 / LIMB); h0 = d0 - c * LIMB;
      const v1 = d1 + c; c = Math.floor(v1 / LIMB); h1 = v1 - c * LIMB;
      const v2 = d2 + c; c = Math.floor(v2 / LIMB); h2 = v2 - c * LIMB;
      const v3 = d3 + c; c = Math.floor(v3 / LIMB); h3 = v3 - c * LIMB;
      const v4 = d4 + c; c = Math.floor(v4 / LIMB); h4 = v4 - c * LIMB;
      const v5 = d5 + c; c = Math.floor(v5 / LIMB); h5 = v5 - c * LIMB;
      const v6 = d6 + c; c = Math.floor(v6 / LIMB); h6 = v6 - c * LIMB;
      const v7 = d7 + c; c = Math.floor(v7 / LIMB); h7 = v7 - c * LIMB;
      const v8 = d8 + c; c = Math.floor(v8 / LIMB); h8 = v8 - c * LIMB;
      const v9 = d9 + c; c = Math.floor(v9 / LIMB); h9 = v9 - c * LIMB;
      // Carry out of limb 9 has weight 2^130 ≡ 5.
      h0 += c * 5;
      c = Math.floor(h0 / LIMB); h0 -= c * LIMB; h1 += c;
    }
    h[0] = h0; h[1] = h1; h[2] = h2; h[3] = h3; h[4] = h4; h[5] = h5; h[6] = h6; h[7] = h7; h[8] = h8; h[9] = h9;
  }

  update(data: Uint8Array): void {
    let pos = 0;
    if (this.pendingLen > 0) {
      const take = Math.min(16 - this.pendingLen, data.length);
      this.pending.set(data.subarray(0, take), this.pendingLen);
      this.pendingLen += take;
      pos = take;
      if (this.pendingLen < 16) return;
      this.blocks(this.pending, 0, 1, 1 << 11);
      this.pendingLen = 0;
    }
    const full = Math.floor((data.length - pos) / 16);
    if (full > 0) {
      this.blocks(data, pos, full, 1 << 11);
      pos += full * 16;
    }
    if (pos < data.length) {
      this.pending.set(data.subarray(pos), 0);
      this.pendingLen = data.length - pos;
    }
  }

  finish(): Uint8Array {
    if (this.pendingLen > 0) {
      const last = new Uint8Array(16);
      last.set(this.pending.subarray(0, this.pendingLen));
      last[this.pendingLen] = 1;
      this.blocks(last, 0, 1, 0);
    }
    let acc = 0n;
    for (let i = 9; i >= 0; i--) acc = (acc << 13n) + BigInt(this.h[i]);
    const p = (1n << 130n) - 5n;
    acc %= p;
    let s = 0n;
    for (let i = 15; i >= 0; i--) s = (s << 8n) + BigInt(this.s[i]);
    let tag = (acc + s) & ((1n << 128n) - 1n);
    const out = new Uint8Array(16);
    for (let i = 0; i < 16; i++) {
      out[i] = Number(tag & 0xffn);
      tag >>= 8n;
    }
    return out;
  }
}

/** Poly1305 one-time authenticator (RFC 8439 §2.5). */
export function poly1305(key: Uint8Array, message: Uint8Array): Uint8Array {
  const mac = new Poly1305(key);
  mac.update(message);
  return mac.finish();
}

// ── AEAD_CHACHA20_POLY1305 (RFC 8439 §2.8) ──────────────────────────────────

const ZERO_PAD = new Uint8Array(16);

function le64(n: number): Uint8Array {
  const out = new Uint8Array(8);
  const lo = n >>> 0;
  const hi = Math.floor(n / 0x100000000) >>> 0;
  out[0] = lo; out[1] = lo >>> 8; out[2] = lo >>> 16; out[3] = lo >>> 24;
  out[4] = hi; out[5] = hi >>> 8; out[6] = hi >>> 16; out[7] = hi >>> 24;
  return out;
}

function aeadTag(key: Uint8Array, nonce: Uint8Array, aad: Uint8Array, ciphertext: Uint8Array): Uint8Array {
  const otk = chacha20Block(key, 0, nonce).subarray(0, 32);
  const mac = new Poly1305(otk);
  mac.update(aad);
  if (aad.length % 16) mac.update(ZERO_PAD.subarray(0, 16 - (aad.length % 16)));
  mac.update(ciphertext);
  if (ciphertext.length % 16) mac.update(ZERO_PAD.subarray(0, 16 - (ciphertext.length % 16)));
  mac.update(le64(aad.length));
  mac.update(le64(ciphertext.length));
  return mac.finish();
}

/** Encrypt: returns ciphertext followed by the 16-byte tag. */
export function chacha20Poly1305Seal(key: Uint8Array, nonce: Uint8Array, plaintext: Uint8Array, aad: Uint8Array): Uint8Array {
  const ct = chacha20(key, 1, nonce, plaintext);
  const out = new Uint8Array(ct.length + 16);
  out.set(ct);
  out.set(aeadTag(key, nonce, aad, ct), ct.length);
  return out;
}

/** Decrypt `ciphertext‖tag`; `null` when authentication fails. */
export function chacha20Poly1305Open(key: Uint8Array, nonce: Uint8Array, sealed: Uint8Array, aad: Uint8Array): Uint8Array | null {
  if (sealed.length < 16) return null;
  const ct = sealed.subarray(0, sealed.length - 16);
  const expected = aeadTag(key, nonce, aad, ct);
  if (!constantTimeEqual(expected, sealed.subarray(sealed.length - 16))) return null;
  return chacha20(key, 1, nonce, ct);
}

/** Equal length and bytes, without an early exit on the first difference. */
export function constantTimeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}
