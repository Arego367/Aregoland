/**
 * App-Sperre (Aufgabe 1258 Sub c).
 *
 * Rein lokaler Opt-in. Wer einschaltet, muss beim Cold-Start bestätigen — eine
 * reine Geräte-Hürde, kein Hintergrund-Relock. Zwei Faktoren stehen einzeln
 * zur Verfügung:
 *
 *  • PIN — vom Nutzer gewählt (mindestens 4 Ziffern). Wird mit PBKDF2-SHA-256
 *    (200 000 Iterationen) gegen ein 16-Byte-Zufalls-Salt gehasht. Klartext
 *    verlässt nie die Funktion.
 *  • Biometrie — `navigator.credentials.create({ userVerification: "required" })`
 *    auf einem Platform-Authenticator (Touch ID / Face ID / Windows Hello /
 *    Android-Biometrics). Die Credential-Id wird lokal abgelegt; jede
 *    spätere Entsperrung läuft über `navigator.credentials.get()` mit
 *    `userVerification: "required"`.
 *
 * Speicher-Layout (localStorage):
 *   aregoland_app_lock = {
 *     pin?: { saltB64, hashB64, iters },
 *     biometric?: { credentialIdB64 },
 *   }
 *
 * Server-Beteiligung gibt es nicht — die Sperre ist eine reine Geräte-Hürde
 * und kein Identitäts-Faktor.
 */

import { isWebAuthnAvailable } from "./crypto";
import { writeLocal, localKey } from "@/app/lib/local-store";

const STORAGE_KEY = localKey("aregoland_app_lock", {
  stays: "device",
  why: "PIN-Hash und Biometrie-Merkmal sind eine Hürde dieses Geräts, nicht des Kontos.",
});
const PIN_ITERATIONS = 200_000;
const PIN_MIN_LENGTH = 4;

export interface AppLockState {
  pin?: { saltB64: string; hashB64: string; iters: number };
  biometric?: { credentialIdB64: string };
}

function readState(): AppLockState | null {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as AppLockState;
    if (typeof parsed !== "object" || parsed === null) return null;
    return parsed;
  } catch {
    return null;
  }
}

/**
 * Den Sperr-Zustand ablegen. `false` = der Speicher hat es nicht angenommen
 * (1445).
 *
 * Der Rückgabewert darf hier nirgends unter den Tisch fallen. Ein grünes „PIN
 * gesetzt" für eine Sperre, die nirgends liegt, hieße: beim nächsten Start
 * steht die App offen (**P16**, **S16**). Umgekehrt gilt beim ABSCHALTEN die
 * sichere Richtung — ging es nicht, bleibt die Sperre, und der Schalter bleibt
 * stehen, statt eine Freiheit anzuzeigen, die es nicht gibt.
 */
function writeState(state: AppLockState): boolean {
  return writeLocal(STORAGE_KEY, JSON.stringify(state));
}

function clearState(): void {
  localStorage.removeItem(STORAGE_KEY);
}

function bytesToBase64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s);
}

function base64ToBytes(b64: string): Uint8Array {
  const s = atob(b64);
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}

function bufferToBase64Url(buf: ArrayBuffer): string {
  return bytesToBase64(new Uint8Array(buf))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/g, "");
}

function base64UrlToBuffer(b64url: string): ArrayBuffer {
  let s = b64url.replace(/-/g, "+").replace(/_/g, "/");
  while (s.length % 4) s += "=";
  return base64ToBytes(s).buffer as ArrayBuffer;
}

async function derivePinHash(pin: string, salt: Uint8Array, iters: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pin),
    { name: "PBKDF2" },
    false,
    ["deriveBits"],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: iters, hash: "SHA-256" },
    key,
    256,
  );
  return new Uint8Array(bits);
}

function timingSafeEqual(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
  return diff === 0;
}

// ── Status-Abfragen ─────────────────────────────────────────────────────────

export function isAppLockActive(): boolean {
  const s = readState();
  if (!s) return false;
  return !!s.pin || !!s.biometric;
}

// ── Ist die App GERADE zu? (Laufzeit-Stand, nicht Einrichtung) ──────────────
//
// `isAppLockActive()` sagt nur, ob überhaupt eine Sperre eingerichtet ist. Ob
// der Sperr-Schirm in diesem Moment davor steht, weiß bisher allein `App.tsx`
// in seinem React-Zustand — und damit kein Modul, das keine Komponente ist.
// Genau das brauchen aber die Stellen, an denen **S16** hängt: „ohne Entsperren
// sieht niemand etwas" muss auch dort greifen, wo gerade kein Bildschirm gemalt
// wird (geöffnete gebundene Inhalte, `space-download-open.ts`). Darum spiegelt
// `App.tsx` seinen Zustand hierher; wer ihn braucht, fragt oder hört zu.

/** Der Stand hat sich geändert (auf oder zu). */
export const APP_LOCK_STATE_EVENT = "aregoland-app-lock-state";

let lockedNow = false;

/** Steht der Sperr-Schirm gerade davor? */
export function isAppLockedNow(): boolean {
  return lockedNow;
}

/** Nur `App.tsx` ruft das — es spiegelt seinen Sperr-Zustand hierher. */
export function setAppLockedNow(locked: boolean): void {
  if (lockedNow === locked) return;
  lockedNow = locked;
  if (typeof window === "undefined") return;
  try { window.dispatchEvent(new Event(APP_LOCK_STATE_EVENT)); } catch { /* SSR/Tests */ }
}

export function isPinEnabled(): boolean {
  return !!readState()?.pin;
}

export function isBiometricEnabled(): boolean {
  return !!readState()?.biometric;
}

export function canUseBiometric(): boolean {
  return isWebAuthnAvailable();
}

export async function isPlatformAuthenticatorAvailable(): Promise<boolean> {
  if (!isWebAuthnAvailable()) return false;
  try {
    return await (window.PublicKeyCredential as any).isUserVerifyingPlatformAuthenticatorAvailable();
  } catch {
    return false;
  }
}

// ── PIN-Setup / -Prüfung ────────────────────────────────────────────────────

export function isValidPinFormat(pin: string): boolean {
  return /^\d{4,}$/.test(pin);
}

export async function enablePin(pin: string): Promise<void> {
  if (!isValidPinFormat(pin)) {
    throw new Error("pin_format");
  }
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePinHash(pin, salt, PIN_ITERATIONS);
  const current = readState() ?? {};
  current.pin = {
    saltB64: bytesToBase64(salt),
    hashB64: bytesToBase64(hash),
    iters: PIN_ITERATIONS,
  };
  // 1445: Nicht abgelegt = keine Sperre. Die Oberfläche fängt den Fehler und
  // zeigt „PIN konnte nicht gespeichert werden" (`AppLockTab.tsx`).
  if (!writeState(current)) throw new Error("app_lock_storage_full");
}

/** `false` = die Sperre steht noch (Speicher voll/gesperrt) — 1445. */
export function disablePin(): boolean {
  const s = readState();
  if (!s) return true;
  delete s.pin;
  if (!s.pin && !s.biometric) {
    clearState();
    return true;
  }
  return writeState(s);
}

export async function verifyPin(pin: string): Promise<boolean> {
  const s = readState();
  if (!s?.pin) return false;
  const salt = base64ToBytes(s.pin.saltB64);
  const expected = base64ToBytes(s.pin.hashB64);
  const candidate = await derivePinHash(pin, salt, s.pin.iters);
  return timingSafeEqual(candidate, expected);
}

/**
 * Hebt die App-Sperre vollständig auf (Aufgabe 316b: Wiederherstellungs-Pfad).
 *
 * Entfernt PIN und Biometrie gleichzeitig — der Nutzer kann danach in den
 * Einstellungen neu einrichten. Wird vom Recovery-Flow aufgerufen, sobald der
 * Eigentümer-Nachweis erbracht ist (`app-lock-recovery.ts`). Die App-Sperre ist
 * eine reine Geräte-Hürde, kein Identitäts-Faktor — das Zurücksetzen verändert
 * weder Konto noch Schlüssel.
 */
export function resetAppLock(): void {
  clearState();
}

// ── Biometrie-Setup / -Prüfung ──────────────────────────────────────────────

function getRpId(): string {
  if (typeof window === "undefined") return "localhost";
  return window.location.hostname || "localhost";
}

export async function enableBiometric(opts: {
  userName: string;
  displayName: string;
}): Promise<void> {
  if (!isWebAuthnAvailable()) throw new Error("biometric_unavailable");
  const available = await isPlatformAuthenticatorAvailable();
  if (!available) throw new Error("biometric_unavailable");

  const challenge = crypto.getRandomValues(new Uint8Array(32));
  const userId = crypto.getRandomValues(new Uint8Array(16));
  const publicKey: PublicKeyCredentialCreationOptions = {
    challenge,
    rp: { name: "Aregoland", id: getRpId() },
    user: {
      id: userId,
      name: opts.userName || "aregoland-user",
      displayName: opts.displayName || "Aregoland",
    },
    pubKeyCredParams: [{ type: "public-key", alg: -7 }],
    authenticatorSelection: {
      authenticatorAttachment: "platform",
      userVerification: "required",
      residentKey: "preferred",
    },
    attestation: "none",
    timeout: 60_000,
  };

  const cred = (await navigator.credentials.create({ publicKey })) as PublicKeyCredential | null;
  if (!cred) throw new Error("biometric_cancelled");

  const current = readState() ?? {};
  current.biometric = { credentialIdB64: bufferToBase64Url(cred.rawId) };
  if (!writeState(current)) throw new Error("app_lock_storage_full");
}

/** `false` = die Sperre steht noch (Speicher voll/gesperrt) — 1445. */
export function disableBiometric(): boolean {
  const s = readState();
  if (!s) return true;
  delete s.biometric;
  if (!s.pin && !s.biometric) {
    clearState();
    return true;
  }
  return writeState(s);
}

export async function verifyBiometric(): Promise<boolean> {
  const s = readState();
  if (!s?.biometric) return false;
  if (!isWebAuthnAvailable()) return false;
  try {
    const challenge = crypto.getRandomValues(new Uint8Array(32));
    const publicKey: PublicKeyCredentialRequestOptions = {
      challenge,
      rpId: getRpId(),
      allowCredentials: [
        { type: "public-key", id: base64UrlToBuffer(s.biometric.credentialIdB64) },
      ],
      userVerification: "required",
      timeout: 60_000,
    };
    const assertion = (await navigator.credentials.get({ publicKey })) as PublicKeyCredential | null;
    if (!assertion) return false;
    return true;
  } catch {
    return false;
  }
}

export const PIN_MIN_DIGITS = PIN_MIN_LENGTH;

// ── Auto-Sperre (Aufgabe 574d, Schalter 3) ──────────────────────────────────
//
// Die Cold-Start-Sperre oben ist nur eine Hürde beim App-Start. Die Auto-Sperre
// fragt zusätzlich wieder nach — nach einer Zeit ohne Nutzung und/oder beim
// Wechsel in den Hintergrund. Wirkt nur, wenn überhaupt eine App-Sperre
// (PIN/Biometrie) aktiv ist (das prüft `useAutoLock` zur Laufzeit). Rein lokal,
// eigener Speicher-Schlüssel, damit das Sperr-Schema (oben) unberührt bleibt.

const AUTO_LOCK_KEY = localKey("aregoland_app_lock_auto", {
  stays: "device",
  why: "Wann die App-Sperre dieses Geräts von selbst greift, gehört zur Sperre dieses Geräts.",
});
const DEFAULT_IDLE_MS = 5 * 60_000;

/** Kleinstes erlaubtes Inaktivitäts-Fenster (1 Minute). */
export const AUTO_LOCK_MIN_IDLE_MS = 60_000;
/** Größtes sinnvolles Inaktivitäts-Fenster (30 Tage) — begrenzt auch korrupte Werte. */
export const AUTO_LOCK_MAX_IDLE_MS = 30 * 86_400_000;

export interface AutoLockSettings {
  /** Nach Inaktivität automatisch sperren. */
  idleEnabled: boolean;
  /** Inaktivitäts-Fenster in Millisekunden. */
  idleMs: number;
  /** Beim Wechsel in den Hintergrund sofort sperren. */
  lockOnBackground: boolean;
}

const AUTO_LOCK_DEFAULTS: AutoLockSettings = {
  idleEnabled: false,
  idleMs: DEFAULT_IDLE_MS,
  lockOnBackground: false,
};

export function getAutoLockSettings(): AutoLockSettings {
  try {
    const raw = localStorage.getItem(AUTO_LOCK_KEY);
    if (!raw) return { ...AUTO_LOCK_DEFAULTS };
    const parsed = JSON.parse(raw) as Partial<AutoLockSettings>;
    return {
      idleEnabled: !!parsed.idleEnabled,
      idleMs:
        typeof parsed.idleMs === "number" &&
        parsed.idleMs >= AUTO_LOCK_MIN_IDLE_MS &&
        parsed.idleMs <= AUTO_LOCK_MAX_IDLE_MS
          ? parsed.idleMs
          : DEFAULT_IDLE_MS,
      lockOnBackground: !!parsed.lockOnBackground,
    };
  } catch {
    return { ...AUTO_LOCK_DEFAULTS };
  }
}

export function setAutoLockSettings(next: AutoLockSettings): void {
  writeLocal(AUTO_LOCK_KEY, JSON.stringify(next));
}
