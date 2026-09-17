// Guard: the vault's synchronous primitives are the standards, not look-alikes
// (1841a, `0 App Module.md` 0.88).
//
// Three kinds of evidence, because each alone misses something:
//   1. RFC test vectors (8439, 4231, 5869, FIPS 180-4 examples) — the fixed
//      points the standards publish.
//   2. Differential runs against Node's OpenSSL (`chacha20-poly1305`, sha256,
//      HMAC, HKDF) over random keys and every length around block borders.
//   3. Poly1305 against a BigInt reference with adversarial inputs (all-ones
//      blocks, maximal r) — the limb arithmetic's carries are exactly where a
//      hand-written MAC goes wrong, and random data rarely reaches them.
//
// Runs as:  npx tsx tests/vault-crypto.smoke.mjs

import { createCipheriv, createHash, createHmac, hkdfSync, randomBytes } from 'node:crypto';
import {
  sha256, hmacSha256, hkdfSha256, chacha20Block, chacha20, poly1305,
  chacha20Poly1305Seal, chacha20Poly1305Open, constantTimeEqual,
} from '../src/app/lib/vault/sync-crypto.ts';
import { bytesToDense, denseToBytes, denseLength } from '../src/app/lib/vault/dense.ts';

let pass = 0, fail = 0;
const ok = (c, m) => { if (c) { pass++; } else { fail++; console.error('FAIL:', m); } };
const hex = (s) => Uint8Array.from(Buffer.from(s.replace(/[\s:]/g, ''), 'hex'));
const toHex = (b) => Buffer.from(b).toString('hex');
const utf8 = (s) => new TextEncoder().encode(s);
const eq = (a, b) => toHex(a) === toHex(b);
const range = (n, start = 0) => Uint8Array.from({ length: n }, (_, i) => start + i);

// ── 1. Published vectors ─────────────────────────────────────────────────────
ok(toHex(sha256(utf8('abc'))) === 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad', 'SHA-256 "abc"');
ok(toHex(sha256(new Uint8Array(0))) === 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855', 'SHA-256 empty');
ok(toHex(sha256(utf8('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))) === '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1', 'SHA-256 two-block');

// RFC 4231 test cases 1, 2 and 6 (key longer than a block).
ok(toHex(hmacSha256(new Uint8Array(20).fill(0x0b), utf8('Hi There'))) === 'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7', 'HMAC RFC 4231 #1');
ok(toHex(hmacSha256(utf8('Jefe'), utf8('what do ya want for nothing?'))) === '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843', 'HMAC RFC 4231 #2');
ok(toHex(hmacSha256(new Uint8Array(131).fill(0xaa), utf8('Test Using Larger Than Block-Size Key - Hash Key First'))) === '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54', 'HMAC RFC 4231 #6');

// RFC 5869 test case 1.
ok(toHex(hkdfSha256(hex('0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b0b'), hex('000102030405060708090a0b0c'), hex('f0f1f2f3f4f5f6f7f8f9'), 42))
  === '3cb25f25faacd57a90434f64d0362f2a2d2d0a90cf1a5a4c5db02d56ecc4c5bf34007208d5b887185865', 'HKDF RFC 5869 #1');

// RFC 8439 §2.3.2 block, §2.4.2 encryption, §2.5.2 Poly1305, §2.8.2 AEAD.
ok(toHex(chacha20Block(range(32), 1, hex('000000090000004a00000000'))) ===
  '10f1e7e4d13b5915500fdd1fa32071c4c7d1f4c733c068030422aa9ac3d46c4ed2826446079faa0914c2d705d98b02a2b5129cd1de164eb9cbd083e8a2503c4e',
  'ChaCha20 block RFC 8439 §2.3.2');
const SUNSCREEN = utf8("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.");
ok(toHex(chacha20(range(32), 1, hex('000000000000004a00000000'), SUNSCREEN)) ===
  '6e2e359a2568f98041ba0728dd0d6981e97e7aec1d4360c20a27afccfd9fae0bf91b65c5524733ab8f593dabcd62b3571639d624e65152ab8f530c359f0861d807ca0dbf500d6a6156a38e088a22b65e52bc514d16ccf806818ce91ab77937365af90bbf74a35be6b40b8eedf2785e42874d',
  'ChaCha20 encryption RFC 8439 §2.4.2');
ok(toHex(poly1305(hex('85d6be7857556d337f4452fe42d506a80103808afb0db2fd4abff6af4149f51b'), utf8('Cryptographic Forum Research Group'))) === 'a8061dc1305136c6c22b8baf0c0127a9', 'Poly1305 RFC 8439 §2.5.2');
{
  const key = range(32, 0x80);
  const nonce = hex('070000004041424344454647');
  const aad = hex('50515253c0c1c2c3c4c5c6c7');
  const sealed = chacha20Poly1305Seal(key, nonce, SUNSCREEN, aad);
  ok(toHex(sealed) ===
    'd31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d63dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b3692ddbd7f2d778b8c9803aee328091b58fab324e4fad675945585808b4831d7bc3ff4def08e4b7a9de576d26586cec64b6116' +
    '1ae10b594f09e26a7e902ecbd0600691',
    'AEAD RFC 8439 §2.8.2');
  ok(eq(chacha20Poly1305Open(key, nonce, sealed, aad), SUNSCREEN), 'AEAD opens its own output');
  const flipped = sealed.slice(); flipped[3] ^= 1;
  ok(chacha20Poly1305Open(key, nonce, flipped, aad) === null, 'AEAD rejects a flipped ciphertext bit');
  const tagFlipped = sealed.slice(); tagFlipped[tagFlipped.length - 1] ^= 0x80;
  ok(chacha20Poly1305Open(key, nonce, tagFlipped, aad) === null, 'AEAD rejects a flipped tag bit');
  ok(chacha20Poly1305Open(key, nonce, sealed, hex('50515253c0c1c2c3c4c5c6c6')) === null, 'AEAD rejects different associated data');
  ok(chacha20Poly1305Open(key, hex('070000004041424344454648'), sealed, aad) === null, 'AEAD rejects a different nonce');
}

// RFC 8439 Appendix A.3 — the Poly1305 vectors built to hit carry edge cases.
{
  const R = (first, s = '00'.repeat(16)) => hex(first.padEnd(32, '0') + s);
  const vectors = [
    ['#5', R('02'), 'ff'.repeat(16), '03' + '00'.repeat(15)],
    ['#6', R('02', 'ff'.repeat(16)), '02' + '00'.repeat(15), '03' + '00'.repeat(15)],
    ['#7', R('01'), 'ff'.repeat(16) + 'f0' + 'ff'.repeat(15) + '11' + '00'.repeat(15), '05' + '00'.repeat(15)],
    ['#8', R('01'), 'ff'.repeat(16) + 'fb' + 'fe'.repeat(15) + '01'.repeat(16), '00'.repeat(16)],
    ['#9', R('02'), 'fd' + 'ff'.repeat(15), 'fa' + 'ff'.repeat(15)],
  ];
  for (const [name, key, msg, tag] of vectors) {
    ok(toHex(poly1305(key, hex(msg))) === tag, `Poly1305 RFC 8439 A.3 ${name}`);
  }
}

// ── 2. Differential against OpenSSL ──────────────────────────────────────────
{
  let mismatches = 0;
  const lengths = [0, 1, 15, 16, 17, 31, 32, 33, 63, 64, 65, 127, 128, 129, 255, 256, 1000, 4095, 4096, 65537];
  for (const n of lengths) {
    for (let round = 0; round < 3; round++) {
      const key = randomBytes(32), nonce = randomBytes(12), aad = randomBytes(round * 7), pt = randomBytes(n);
      const c = createCipheriv('chacha20-poly1305', key, nonce, { authTagLength: 16 });
      if (aad.length) c.setAAD(aad, { plaintextLength: n });
      const ref = Buffer.concat([c.update(pt), c.final(), c.getAuthTag()]);
      const mine = chacha20Poly1305Seal(key, nonce, pt, aad);
      if (!eq(ref, mine)) { mismatches++; console.error(`  AEAD mismatch at length ${n}`); }
      if (!eq(chacha20Poly1305Open(key, nonce, mine, aad) ?? new Uint8Array([1]), pt) && n >= 0) {
        if (!(n === 0 && chacha20Poly1305Open(key, nonce, mine, aad)?.length === 0)) mismatches++;
      }
      if (toHex(sha256(pt)) !== createHash('sha256').update(pt).digest('hex')) mismatches++;
      if (toHex(hmacSha256(key, pt)) !== createHmac('sha256', key).update(pt).digest('hex')) mismatches++;
    }
  }
  ok(mismatches === 0, `AEAD, SHA-256 and HMAC equal OpenSSL over ${lengths.length * 3} random inputs`);
  // Split input: the streaming paths must not depend on how the data arrives.
  const whole = randomBytes(300);
  ok(eq(sha256(whole.subarray(0, 1), whole.subarray(1, 64), whole.subarray(64, 65), whole.subarray(65)), sha256(whole)), 'SHA-256 over split parts');
  const ikm = randomBytes(32), salt = randomBytes(16), info = utf8('aregoland/vault/v1/local-value');
  ok(eq(hkdfSha256(ikm, salt, info, 64), new Uint8Array(hkdfSync('sha256', ikm, salt, info, 64))), 'HKDF equals OpenSSL (64 bytes, two rounds)');
}

// ── 3. Poly1305 against a BigInt reference, adversarial inputs ───────────────
{
  const P = (1n << 130n) - 5n;
  const leNum = (b) => { let v = 0n; for (let i = b.length - 1; i >= 0; i--) v = (v << 8n) + BigInt(b[i]); return v; };
  const ref = (key, msg) => {
    const r = key.slice(0, 16);
    r[3] &= 15; r[7] &= 15; r[11] &= 15; r[15] &= 15; r[4] &= 252; r[8] &= 252; r[12] &= 252;
    const rn = leNum(r), sn = leNum(key.slice(16));
    let acc = 0n;
    for (let i = 0; i < msg.length; i += 16) {
      const block = msg.slice(i, i + 16);
      acc = ((acc + leNum(block) + (1n << BigInt(8 * block.length))) * rn) % P;
    }
    let tag = (acc + sn) & ((1n << 128n) - 1n);
    const out = new Uint8Array(16);
    for (let i = 0; i < 16; i++) { out[i] = Number(tag & 0xffn); tag >>= 8n; }
    return out;
  };
  let mismatches = 0, runs = 0;
  const maxKey = new Uint8Array(32).fill(0xff);
  const inputs = [
    new Uint8Array(160).fill(0xff), new Uint8Array(161).fill(0xff), new Uint8Array(1).fill(0xff),
    new Uint8Array(0), new Uint8Array(1024).fill(0xff),
  ];
  for (const key of [maxKey, randomBytes(32), randomBytes(32)]) {
    for (const msg of [...inputs, randomBytes(333), randomBytes(16 * 50)]) {
      runs++;
      if (!eq(poly1305(key, msg), ref(key, msg))) { mismatches++; console.error(`  Poly1305 mismatch, len ${msg.length}`); }
    }
  }
  ok(mismatches === 0, `Poly1305 equals the BigInt reference on ${runs} adversarial/random inputs`);
}

// ── Dense encoding ───────────────────────────────────────────────────────────
{
  let bad = 0;
  for (let n = 0; n < 70; n++) {
    const b = randomBytes(n);
    const s = bytesToDense(b);
    if (s.length !== denseLength(n)) bad++;
    if (!eq(denseToBytes(s) ?? new Uint8Array([9, 9, 9]), b) && !(n === 0 && denseToBytes(s)?.length === 0)) bad++;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); if (c < 0x0800 || c > 0x87ff) bad++; }
  }
  ok(bad === 0, 'dense: every length 0..69 round-trips, stays in U+0800–U+87FF, length as computed');
  const big = randomBytes(1 << 20);
  ok(eq(denseToBytes(bytesToDense(big)), big), 'dense: 1 MiB round-trips');
  ok(denseToBytes('abc') === null, 'dense: foreign text is rejected, not misread');
  ok(denseToBytes(bytesToDense(randomBytes(5)).slice(0, -1)) === null, 'dense: a truncated value is rejected');
  const every = new Uint8Array(0x8000 * 15 / 8);
  // All 32768 group values appear when the bit stream counts upwards.
  { let acc = 0, bits = 0, o = 0; for (let v = 0; v < 0x8000; v++) { acc = (acc << 15) | v; bits += 15; while (bits >= 8) { bits -= 8; every[o++] = (acc >>> bits) & 0xff; } acc &= (1 << bits) - 1; } }
  ok(eq(denseToBytes(bytesToDense(every)), every), 'dense: all 32768 characters round-trip');
}
ok(constantTimeEqual(hex('0102'), hex('0102')) && !constantTimeEqual(hex('0102'), hex('0103')) && !constantTimeEqual(hex('01'), hex('0102')), 'constantTimeEqual');

console.log(`vault-crypto: ${pass} ok, ${fail} failed`);
process.exit(fail ? 1 : 0);
