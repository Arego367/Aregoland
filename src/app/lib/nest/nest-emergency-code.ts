/**
 * 6116i (card 10 10.95): the Nest's one-time emergency code, made on this
 * device. 8 signs from an alphabet without look-alikes (no 0/O, 1/I/L),
 * shown as two groups of four. The code itself never leaves the device: the
 * Nest gets only a salted PBKDF2-SHA256 hash of it (`emergencyHashBody`,
 * daemon nest-emergency.js `codeHash` — the same normalisation: upper case,
 * spaces and dashes out). The Nest keeps the hash one hour and its console
 * takes the code once.
 */

/** Same as the Nest's EMERGENCY_ALPHABET. */
export const EMERGENCY_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";
export const EMERGENCY_LENGTH = 8;
/** PBKDF2 rounds; the Nest takes no fewer than 100 000. */
export const EMERGENCY_ITERATIONS = 100_000;

/** A fresh code, uniform over the alphabet (rejection sampling). */
export function newEmergencyCode(): string {
  const n = EMERGENCY_ALPHABET.length;
  const limit = 256 - (256 % n);
  let out = "";
  while (out.length < EMERGENCY_LENGTH) {
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b >= limit) continue;
      out += EMERGENCY_ALPHABET[b % n];
      if (out.length === EMERGENCY_LENGTH) break;
    }
  }
  return out;
}

/** „ABCDEFGH" → „ABCD EFGH" (how the card shows it). */
export function emergencyCodeGroups(code: string): string {
  return `${code.slice(0, 4)} ${code.slice(4)}`;
}

function base64url(bytes: Uint8Array): string {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

/** What the Nest gets: `{ salt, hash, iterations }` — never the code. */
export async function emergencyHashBody(code: string): Promise<{ salt: string; hash: string; iterations: number }> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const normal = code.toUpperCase().replace(/[\s-]/g, "");
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(normal) as BufferSource, "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: EMERGENCY_ITERATIONS }, key, 256);
  const hash = Array.from(new Uint8Array(bits), (x) => x.toString(16).padStart(2, "0")).join("");
  return { salt: base64url(salt), hash, iterations: EMERGENCY_ITERATIONS };
}
