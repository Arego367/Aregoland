/**
 * Bytes ↔ string at 15 bits per character, for values the vault stores in
 * `localStorage` (`0 App Module.md` 0.88).
 *
 * The key store only holds strings, and its quota counts characters. Base64
 * would store 6 bits per character — a sealed value would take a third more
 * room than its plaintext and push full devices over the edge (0.48). At 15
 * bits per character, ASCII JSON as UTF-8 takes about half the characters it
 * took in the clear.
 *
 * Alphabet: U+0800 + a 15-bit group, i.e. U+0800–U+87FF. The range holds no
 * surrogate (U+D800–U+DFFF), so every encoded string is well-formed UTF-16 and
 * survives any storage that round-trips text. The first character carries the
 * number of padding bits in the last group (0–14).
 */

const BASE = 0x0800;
const UTF16 = new TextDecoder('utf-16le');

export function bytesToDense(bytes: Uint8Array): string {
  const groups = Math.ceil((bytes.length * 8) / 15);
  const pad = groups * 15 - bytes.length * 8;
  const codes = new Uint16Array(groups + 1);
  codes[0] = BASE + pad;
  let acc = 0;
  let bits = 0;
  let o = 1;
  for (let i = 0; i < bytes.length; i++) {
    acc = (acc << 8) | bytes[i];
    bits += 8;
    if (bits >= 15) {
      bits -= 15;
      codes[o++] = BASE + ((acc >>> bits) & 0x7fff);
      acc &= (1 << bits) - 1;
    }
  }
  if (bits > 0) codes[o++] = BASE + ((acc << (15 - bits)) & 0x7fff);
  // Every code unit is below U+D800, so decoding them as UTF-16 is exact.
  return UTF16.decode(codes);
}

/** Inverse of {@link bytesToDense}; `null` for anything it did not produce. */
export function denseToBytes(text: string): Uint8Array | null {
  if (text.length === 0) return null;
  const pad = text.charCodeAt(0) - BASE;
  if (pad < 0 || pad > 14) return null;
  const groups = text.length - 1;
  const totalBits = groups * 15 - pad;
  if (totalBits < 0 || totalBits % 8 !== 0) return null;
  const out = new Uint8Array(totalBits / 8);
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (let i = 1; i < text.length; i++) {
    const v = text.charCodeAt(i) - BASE;
    if (v < 0 || v > 0x7fff) return null;
    acc = (acc << 15) | v;
    bits += 15;
    while (bits >= 8 && o < out.length) {
      bits -= 8;
      out[o++] = (acc >>> bits) & 0xff;
    }
    acc &= (1 << bits) - 1;
  }
  if (o !== out.length || acc !== 0) return null;
  return out;
}

/** Characters {@link bytesToDense} produces for `byteLength` bytes. */
export function denseLength(byteLength: number): number {
  return Math.ceil((byteLength * 8) / 15) + 1;
}
