/**
 * Base32 (RFC 4648) for 2FA keys — the alphabet every authenticator app shows
 * and every `otpauth://` link carries (`0 App Module.md` 0.1.98, card of the
 * password vault).
 *
 * Decoding is lenient where people are: spaces, hyphens, lower case and the
 * `=` padding are ignored, because a key typed off a screen arrives in groups
 * of four. Anything else outside the alphabet is refused (`null`), never
 * skipped — a skipped character would give a different, silently wrong key.
 */

const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

/** The key as a person may have typed it → the canonical form, or `null`. */
export function normalizeBase32(text: string): string | null {
  const clean = text.replace(/[\s-]/g, "").replace(/=+$/, "").toUpperCase();
  if (!clean) return null;
  for (const ch of clean) if (!ALPHABET.includes(ch)) return null;
  return clean;
}

export function base32Decode(text: string): Uint8Array | null {
  const clean = normalizeBase32(text);
  if (!clean) return null;
  const out = new Uint8Array(Math.floor((clean.length * 5) / 8));
  let acc = 0;
  let bits = 0;
  let o = 0;
  for (const ch of clean) {
    acc = (acc << 5) | ALPHABET.indexOf(ch);
    bits += 5;
    if (bits >= 8) {
      bits -= 8;
      out[o++] = (acc >>> bits) & 0xff;
      acc &= (1 << bits) - 1;
    }
  }
  return out;
}

/** Bytes → base32 without padding (the form `otpauth://` links use). */
export function base32Encode(bytes: Uint8Array): string {
  let out = "";
  let acc = 0;
  let bits = 0;
  for (const b of bytes) {
    acc = (acc << 8) | b;
    bits += 8;
    while (bits >= 5) {
      bits -= 5;
      out += ALPHABET[(acc >>> bits) & 31];
    }
    acc &= (1 << bits) - 1;
  }
  if (bits > 0) out += ALPHABET[(acc << (5 - bits)) & 31];
  return out;
}
