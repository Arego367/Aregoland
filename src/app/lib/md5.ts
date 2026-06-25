/**
 * md5.ts — Eigenbau-MD5 (RFC 1321) für die Wolke-Fingerabdruck-Prüfung (577e).
 *
 * WARUM MD5 (nicht SHA-256): Der Object-Storage gibt den Fingerabdruck einer
 * abgelegten Datei OHNE Voll-Download nur als ETag/Prüfsumme zurück — und das ist
 * bei S3/Ceph der MD5 (bzw. der MD5-zusammengesetzte Multipart-ETag), bei Google
 * Drive `md5Checksum`, bei Nextcloud `OC-Checksum: MD5:…`. Um „Hash der
 * Cloud-Datei gegen den erwarteten Hash" BILLIG zu prüfen (nur HEAD, KEINE Bytes
 * aus der Cloud ziehen — das wäre bei Foto-/Video-Auslagern Terabyte-Egress und
 * widerspräche der Kosten-Philosophie), rechnen wir denselben MD5 lokal nach.
 *
 * MD5 ist hier reine TRANSPORT-Integrität (die Bytes sind ohnehin E2E-verschlüsselt
 * — siehe cloud-crypto) — KEINE Sicherheits-Grenze, also kein Kollisions-Risiko für
 * uns. crypto.subtle kennt kein MD5 → Eigenbau des Standard-Algorithmus (erlaubt:
 * etabliertes Verfahren selbst implementieren, KEINE Fremd-Lib).
 */

const K = new Uint32Array([
  0xd76aa478, 0xe8c7b756, 0x242070db, 0xc1bdceee, 0xf57c0faf, 0x4787c62a, 0xa8304613, 0xfd469501,
  0x698098d8, 0x8b44f7af, 0xffff5bb1, 0x895cd7be, 0x6b901122, 0xfd987193, 0xa679438e, 0x49b40821,
  0xf61e2562, 0xc040b340, 0x265e5a51, 0xe9b6c7aa, 0xd62f105d, 0x02441453, 0xd8a1e681, 0xe7d3fbc8,
  0x21e1cde6, 0xc33707d6, 0xf4d50d87, 0x455a14ed, 0xa9e3e905, 0xfcefa3f8, 0x676f02d9, 0x8d2a4c8a,
  0xfffa3942, 0x8771f681, 0x6d9d6122, 0xfde5380c, 0xa4beea44, 0x4bdecfa9, 0xf6bb4b60, 0xbebfbc70,
  0x289b7ec6, 0xeaa127fa, 0xd4ef3085, 0x04881d05, 0xd9d4d039, 0xe6db99e5, 0x1fa27cf8, 0xc4ac5665,
  0xf4292244, 0x432aff97, 0xab9423a7, 0xfc93a039, 0x655b59c3, 0x8f0ccc92, 0xffeff47d, 0x85845dd1,
  0x6fa87e4f, 0xfe2ce6e0, 0xa3014314, 0x4e0811a1, 0xf7537e82, 0xbd3af235, 0x2ad7d2bb, 0xeb86d391,
]);

const SHIFTS = [
  7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
  5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
  4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
  6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
];

/** Roher 16-Byte-MD5-Digest. */
export function md5Raw(msg: Uint8Array): Uint8Array {
  const origLen = msg.length;
  const bitLen = origLen * 8;
  // Auf ein 64-Byte-Vielfaches auffüllen: 0x80, dann Nullen, dann 8 Byte Länge.
  const padLen = (Math.ceil((origLen + 9) / 64)) * 64;
  const buf = new Uint8Array(padLen);
  buf.set(msg);
  buf[origLen] = 0x80;
  const dv = new DataView(buf.buffer);
  // Länge in Bits, little-endian, 64-bit (zwei 32-Bit-Worte; trägt bis 2^53 Bytes).
  dv.setUint32(padLen - 8, bitLen >>> 0, true);
  dv.setUint32(padLen - 4, Math.floor(bitLen / 0x100000000) >>> 0, true);

  let a0 = 0x67452301, b0 = 0xefcdab89, c0 = 0x98badcfe, d0 = 0x10325476;
  const M = new Uint32Array(16);

  for (let off = 0; off < padLen; off += 64) {
    for (let i = 0; i < 16; i++) M[i] = dv.getUint32(off + i * 4, true);
    let A = a0, B = b0, C = c0, D = d0;
    for (let i = 0; i < 64; i++) {
      let F: number, g: number;
      if (i < 16) { F = (B & C) | (~B & D); g = i; }
      else if (i < 32) { F = (D & B) | (~D & C); g = (5 * i + 1) & 15; }
      else if (i < 48) { F = B ^ C ^ D; g = (3 * i + 5) & 15; }
      else { F = C ^ (B | ~D); g = (7 * i) & 15; }
      F = (F + A + K[i] + M[g]) | 0;
      A = D; D = C; C = B;
      const s = SHIFTS[i];
      B = (B + ((F << s) | (F >>> (32 - s)))) | 0;
    }
    a0 = (a0 + A) | 0; b0 = (b0 + B) | 0; c0 = (c0 + C) | 0; d0 = (d0 + D) | 0;
  }

  const out = new Uint8Array(16);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, a0 >>> 0, true);
  odv.setUint32(4, b0 >>> 0, true);
  odv.setUint32(8, c0 >>> 0, true);
  odv.setUint32(12, d0 >>> 0, true);
  return out;
}

function toHex(bytes: Uint8Array): string {
  let out = '';
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, '0');
  return out;
}

/** MD5 als Hex-String (32 Zeichen). */
export function md5Hex(msg: Uint8Array): string {
  return toHex(md5Raw(msg));
}

/**
 * Erwarteter S3-ETag für `bytes`, exakt wie der Object-Storage ihn bildet:
 *  - Ein-Teil-Upload (size ≤ chunkSize): ETag = hex(MD5(bytes)).
 *  - Multipart (size > chunkSize): ETag = hex(MD5(MD5(teil₁)‖…‖MD5(teilₙ)))-n.
 * Damit lässt sich der Cloud-ETag (aus HEAD) ohne Voll-Download nachrechnen. Die
 * `chunkSize` MUSS der beim Upload genutzten entsprechen (DEFAULT_CHUNK_SIZE).
 */
export function expectedS3ETag(bytes: Uint8Array, chunkSize: number): string {
  if (bytes.length <= chunkSize) return md5Hex(bytes);
  const cs = Math.max(1, chunkSize);
  const partCount = Math.ceil(bytes.length / cs);
  const concat = new Uint8Array(partCount * 16);
  for (let i = 0; i < partCount; i++) {
    const slice = bytes.subarray(i * cs, Math.min((i + 1) * cs, bytes.length));
    concat.set(md5Raw(slice), i * 16);
  }
  return `${md5Hex(concat)}-${partCount}`;
}
