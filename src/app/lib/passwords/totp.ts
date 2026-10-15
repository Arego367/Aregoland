/**
 * One-time codes — HOTP (RFC 4226) and TOTP (RFC 6238), built on WebCrypto.
 *
 * The vault's 2FA codes and, from 597h on, the check of Aregoland's own
 * second factor. No third-party code: the whole algorithm is an HMAC over an
 * 8-byte counter and a dynamic truncation, and the RFC test vectors guard it
 * (`tests/passwords-totp.smoke.mjs`).
 */

export type OtpAlgorithm = "SHA1" | "SHA256" | "SHA512";
export type OtpDigits = 6 | 8;
export type OtpPeriod = 30 | 60;

/** What one TOTP key needs besides its secret. Defaults are what nearly every service uses. */
export interface TotpParams {
  algorithm: OtpAlgorithm;
  digits: OtpDigits;
  period: OtpPeriod;
}

export const TOTP_DEFAULTS: TotpParams = { algorithm: "SHA1", digits: 6, period: 30 };

const HASH: Record<OtpAlgorithm, string> = { SHA1: "SHA-1", SHA256: "SHA-256", SHA512: "SHA-512" };

function counterBytes(counter: number): Uint8Array {
  const out = new Uint8Array(8);
  // Counters stay far below 2^53; split into two 32-bit halves.
  const high = Math.floor(counter / 0x1_0000_0000);
  const low = counter >>> 0;
  new DataView(out.buffer).setUint32(0, high);
  new DataView(out.buffer).setUint32(4, low);
  return out;
}

/** RFC 4226 HOTP: the code for one counter value, zero-padded. */
export async function hotp(
  secret: Uint8Array,
  counter: number,
  digits: OtpDigits = 6,
  algorithm: OtpAlgorithm = "SHA1",
): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    secret as BufferSource,
    { name: "HMAC", hash: HASH[algorithm] },
    false,
    ["sign"],
  );
  const mac = new Uint8Array(await crypto.subtle.sign("HMAC", key, counterBytes(counter) as BufferSource));
  const offset = mac[mac.length - 1] & 0x0f;
  const binary =
    ((mac[offset] & 0x7f) << 24) | (mac[offset + 1] << 16) | (mac[offset + 2] << 8) | mac[offset + 3];
  return String(binary % 10 ** digits).padStart(digits, "0");
}

/** The time step a moment falls into. */
export function totpCounter(timeMs: number, period: OtpPeriod): number {
  return Math.floor(timeMs / 1000 / period);
}

/** Seconds until the code shown at `timeMs` changes (1…period). */
export function totpSecondsLeft(timeMs: number, period: OtpPeriod): number {
  return period - (Math.floor(timeMs / 1000) % period);
}

/** RFC 6238 TOTP: the code valid at `timeMs`. */
export function totp(secret: Uint8Array, timeMs: number, params: TotpParams = TOTP_DEFAULTS): Promise<string> {
  return hotp(secret, totpCounter(timeMs, params.period), params.digits, params.algorithm);
}

/** `482913` → `482 913`, `48291371` → `4829 1371` (0.1.99: read and typed in halves). */
export function splitCode(code: string): string {
  const half = Math.ceil(code.length / 2);
  return `${code.slice(0, half)} ${code.slice(half)}`;
}
