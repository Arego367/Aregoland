/**
 * The PIN in front of „Weitere Anliegen" when this device has no app lock
 * (3375bj, card 0.1.104). With an app lock the place asks that lock (PIN or
 * fingerprint); without one it asks a PIN of its own only when the person
 * switched one on under „Einstellungen fürs Melden" (3384, Aras Q280: no PIN
 * is ever pressed on anyone) — only for this place, the app keeps opening as
 * before. Stored like the app-lock PIN:
 * PBKDF2-SHA-256 over the digits, never the digits.
 */
import { dropLocal, localKey, readLocal, writeLocal } from "@/app/lib/local-store";

const PIN_KEY = localKey("aregoland_reports_pin", {
  stays: "secret",
  why: "Prüfwert der PIN vor den gespeicherten Meldungen dieses Geräts — sie liegen nur hier, also gehört auch ihr Schloss nur hierher.",
});
const ITERATIONS = 200_000;

interface Stored { saltB64: string; hashB64: string; iters: number }

const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));

async function derive(pin: string, salt: Uint8Array, iters: number): Promise<Uint8Array> {
  const base = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt: salt as BufferSource, iterations: iters }, base, 256);
  return new Uint8Array(bits);
}

function read(): Stored | null {
  try {
    const v = JSON.parse(readLocal(PIN_KEY) ?? "null") as Stored | null;
    return v && typeof v.saltB64 === "string" && typeof v.hashB64 === "string" && Number.isInteger(v.iters) ? v : null;
  } catch {
    return null;
  }
}

export function hasReportsPin(): boolean {
  return read() !== null;
}

/** At least 6 digits, like the app lock. */
export function isValidReportsPin(pin: string): boolean {
  return /^\d{6,}$/.test(pin);
}

export async function setReportsPin(pin: string): Promise<void> {
  if (!isValidReportsPin(pin)) throw new Error("pin_format");
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(pin, salt, ITERATIONS);
  writeLocal(PIN_KEY, JSON.stringify({ saltB64: b64(salt), hashB64: b64(hash), iters: ITERATIONS }));
}

export async function verifyReportsPin(pin: string): Promise<boolean> {
  const s = read();
  if (!s) return false;
  const got = await derive(pin, unb64(s.saltB64), s.iters);
  const want = unb64(s.hashB64);
  if (got.length !== want.length) return false;
  let diff = 0;
  for (let i = 0; i < got.length; i++) diff |= got[i] ^ want[i];
  return diff === 0;
}

/** „PIN für „Weitere Anliegen"" switched off: the PIN goes, the place opens without one. */
export function clearReportsPin(): void {
  dropLocal(PIN_KEY);
}
