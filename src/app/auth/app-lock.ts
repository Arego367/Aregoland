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
// 2941: A NEW PIN has at least 6 digits (CEO, step T item 6) — 10^4 possibilities
// were too few even behind the brake. A PIN that already lies on the device with
// 4 or 5 digits keeps working: the lock screen still accepts them
// ({@link PIN_LEGACY_MIN_DIGITS}), throttled as before, and the person is
// pointed once to change it ({@link shortPinHintDue}). No forced reset.
const PIN_MIN_LENGTH = 6;
const PIN_LEGACY_MIN_LENGTH = 4;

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
  return /^\d{6,}$/.test(pin);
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

// ── 2941j: Bremse gegen Durchprobieren ──────────────────────────────────────
//
// Eine PIN hat ab 4 Ziffern 10 000 Möglichkeiten; ohne Bremse waren sie am
// Sperr-Schirm in einer guten halben Stunde durchgetippt (ein Versuch kostet nur
// die PBKDF2-Runde). Jetzt: die ersten {@link FREE_UNLOCK_ATTEMPTS} Fehlversuche
// sind frei, danach wartet jeder weitere doppelt so lange wie der vorige
// (30 s, 1 min, 2 min … höchstens 15 min). Gilt für PIN UND Entsperr-Wert
// (`app-lock-recovery.ts`) — EIN Zähler, sonst wiche man auf den anderen Weg aus.
//
// Der Stand liegt im Gerät (überlebt einen Neustart der App). Wer die Uhr des
// Geräts vorstellt, kürzt die Wartezeit nur bis zum Ende der laufenden Sitzung:
// innerhalb einer Sitzung zählt die monotone Uhr (`performance.now`). Das ist eine
// Hürde am Bildschirm, keine gegen jemanden, der den Speicher selbst ausliest —
// der hätte den Hash ohnehin.

const UNLOCK_FAILURES_KEY = localKey("aregoland_app_lock_failures", {
  stays: "device",
  why: "Fehlversuche an der Sperre DIESES Geräts — die Bremse gehört zur Sperre des Geräts.",
});
export const FREE_UNLOCK_ATTEMPTS = 5;
const UNLOCK_BASE_WAIT_MS = 30_000;
const UNLOCK_MAX_WAIT_MS = 15 * 60_000;

/** Monotone Frist der laufenden Sitzung (gegen eine vorgestellte Uhr). */
let sessionWaitUntil = 0;
const monoNow = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : 0;

function readFailures(): { count: number; until: number } {
  try {
    const raw = localStorage.getItem(UNLOCK_FAILURES_KEY);
    if (!raw) return { count: 0, until: 0 };
    const p = JSON.parse(raw) as { count?: unknown; until?: unknown };
    const count = typeof p.count === "number" && p.count > 0 ? Math.floor(p.count) : 0;
    const until = typeof p.until === "number" && Number.isFinite(p.until) ? p.until : 0;
    return { count, until };
  } catch {
    return { count: 0, until: 0 };
  }
}

/** Wie lange (ms) muss vor dem nächsten Versuch noch gewartet werden? 0 = sofort. */
export function unlockWaitMs(now: number = Date.now()): number {
  // 2941bj: capped — a clock set back after a failed PIN would otherwise lock
  // a PIN-only person out for as long as the jump.
  const persisted = Math.min(UNLOCK_MAX_WAIT_MS, Math.max(0, readFailures().until - now));
  const session = Math.max(0, sessionWaitUntil - monoNow());
  return Math.max(persisted, session);
}

/** Einen Fehlversuch verbuchen; gibt die nun fällige Wartezeit (ms) zurück. */
export function recordUnlockFailure(now: number = Date.now()): number {
  const count = readFailures().count + 1;
  const over = count - FREE_UNLOCK_ATTEMPTS;
  const wait = over > 0 ? Math.min(UNLOCK_MAX_WAIT_MS, UNLOCK_BASE_WAIT_MS * 2 ** (over - 1)) : 0;
  // Geht der Zähler nicht in den Speicher, hält wenigstens die Sitzung die Frist.
  writeLocal(UNLOCK_FAILURES_KEY, JSON.stringify({ count, until: wait ? now + wait : 0 }));
  if (wait) sessionWaitUntil = monoNow() + wait;
  return wait;
}

/** Nach einem gelungenen Entsperren: Zähler und Frist weg. */
export function clearUnlockFailures(): void {
  sessionWaitUntil = 0;
  try { localStorage.removeItem(UNLOCK_FAILURES_KEY); } catch { /* ignore */ }
}

/**
 * PIN prüfen. Steht noch eine Wartezeit ({@link unlockWaitMs}), wird gar nicht
 * erst geprüft (`false`) — und das zählt nicht als weiterer Fehlversuch.
 */
export async function verifyPin(pin: string): Promise<boolean> {
  const s = readState();
  if (!s?.pin) return false;
  if (unlockWaitMs() > 0) return false;
  const salt = base64ToBytes(s.pin.saltB64);
  const expected = base64ToBytes(s.pin.hashB64);
  const candidate = await derivePinHash(pin, salt, s.pin.iters);
  const ok = timingSafeEqual(candidate, expected);
  if (ok) clearUnlockFailures();
  else recordUnlockFailure();
  return ok;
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
  clearUnlockFailures();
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
    if (!biometricAssertionFits(assertion, s.biometric.credentialIdB64, challenge)) return false;
    clearUnlockFailures();
    return true;
  } catch {
    return false;
  }
}

/**
 * 2941j: Passt die Antwort zu DIESER Frage? Vorher genügte irgendein Objekt.
 * Geprüft wird, was ohne gespeicherten öffentlichen Schlüssel prüfbar ist: das
 * eingerichtete Merkmal, die eben gewürfelte Herausforderung, die Art der
 * Abfrage, und dass der Authenticator den Menschen wirklich geprüft hat
 * (Flags UP + UV in `authenticatorData`). Die Unterschrift selbst bleibt
 * ungeprüft — dafür fehlt der Schlüssel im Speicher (nur die Merkmal-ID liegt
 * dort); die Sperre ist eine Geräte-Hürde, kein Identitäts-Faktor.
 */
export function biometricAssertionFits(
  assertion: Pick<PublicKeyCredential, "type" | "rawId" | "response">,
  credentialIdB64: string,
  challenge: Uint8Array,
): boolean {
  try {
    if (assertion.type !== "public-key") return false;
    if (bufferToBase64Url(assertion.rawId) !== credentialIdB64.replace(/=+$/g, "")) return false;
    const response = assertion.response as AuthenticatorAssertionResponse;
    const clientData = JSON.parse(new TextDecoder().decode(response.clientDataJSON)) as {
      type?: unknown;
      challenge?: unknown;
    };
    if (clientData.type !== "webauthn.get") return false;
    if (clientData.challenge !== bufferToBase64Url(challenge.buffer as ArrayBuffer)) return false;
    const authData = new Uint8Array(response.authenticatorData);
    if (authData.length < 37) return false;
    const flags = authData[32];
    return (flags & 0x01) !== 0 && (flags & 0x04) !== 0;
  } catch {
    return false;
  }
}

export const PIN_MIN_DIGITS = PIN_MIN_LENGTH;
/** What the lock screen still accepts as an entry: PINs set before 2941 may have 4 or 5 digits. */
export const PIN_LEGACY_MIN_DIGITS = PIN_LEGACY_MIN_LENGTH;

const SHORT_PIN_HINT_KEY = localKey("aregoland_app_lock_short_pin_hint", {
  stays: "device",
  why: "Ob der Hinweis auf eine kurze PIN schon gezeigt wurde, gehört zur Sperre DIESES Geräts (die PIN selbst liegt nur hier).",
});

/**
 * 2941: Is the one-time hint due after a successful unlock with `pin`? True only
 * if the PIN just typed is shorter than a new one may be AND the hint was not
 * shown before. Asking marks it shown — the hint comes exactly once, whatever
 * the person does with it (no forced reset, no nagging).
 */
export function shortPinHintDue(pin: string): boolean {
  if (pin.length >= PIN_MIN_LENGTH) return false;
  if (localStorage.getItem(SHORT_PIN_HINT_KEY) === "shown") return false;
  writeLocal(SHORT_PIN_HINT_KEY, "shown");
  return true;
}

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

/** `false` = nicht abgelegt (Speicher voll/gesperrt) — der Aufrufer lässt den Schalter stehen (2941j). */
export function setAutoLockSettings(next: AutoLockSettings): boolean {
  return writeLocal(AUTO_LOCK_KEY, JSON.stringify(next));
}
