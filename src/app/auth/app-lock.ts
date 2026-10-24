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
 *
 * 3642bj: the rules run in the core (`core/src/cards/app/app_lock.rs`): the
 * factor record and its writers, the PIN check (PBKDF2), the brake, the hint,
 * the auto-lock settings and the „locked right now" flag. This file keeps the
 * key declarations, the WebAuthn prompt and the check of its answer, and the
 * DOM event the core asks for.
 */

import { isWebAuthnAvailable } from "./crypto";
import { localKey } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard, CoreRefused } from "@/app/lib/core/app-core";

export const STORAGE_KEY = localKey("aregoland_app_lock", {
  stays: "device",
  why: "PIN-Hash und Biometrie-Merkmal sind eine Hürde dieses Geräts, nicht des Kontos.",
});
// 2941: A NEW PIN has at least 6 digits (CEO, step T item 6); a PIN that
// already lies on the device with 4 or 5 digits keeps working
// ({@link PIN_LEGACY_MIN_DIGITS}), and the person is pointed once to change it
// ({@link shortPinHintDue}). No forced reset. (Rule: `app_lock.rs`.)
/** PBKDF2 rounds of a new PIN record — mirrored by the core (`APP_LOCK_PIN_ITERATIONS`, compared by the pins vectors). */
export const PIN_ITERATIONS = 200_000;
const PIN_MIN_LENGTH = 6;
const PIN_LEGACY_MIN_LENGTH = 4;

export interface AppLockState {
  pin?: { saltB64: string; hashB64: string; iters: number };
  biometric?: { credentialIdB64: string };
}

/** What an app-lock action of the core answers (card 0.134). */
interface AppLockDone {
  ret: unknown;
  /** The events to fire, in order. */
  events: Array<"lockState" | "securityChanged" | "securityContact">;
}

/** The web's names of the events the core asks for. */
const EVENT_NAMES = {
  lockState: "aregoland-app-lock-state",
  securityChanged: "aregoland-security-lock-changed",
  securityContact: "aregoland-security-contact",
} as const;

/**
 * One app-lock action in the core; the events it asks for are fired here, in
 * order. Shared with `security-lock.ts` (one part in the core).
 */
export function appLockAct<T>(action: Record<string, unknown>): T {
  const done = actCard<AppLockDone>(CoreCard.App, { appLock: action });
  for (const e of done.events) {
    if (typeof window === "undefined") break;
    try {
      // The lock state was a plain Event, the security events CustomEvents.
      window.dispatchEvent(e === "lockState" ? new Event(EVENT_NAMES[e]) : new CustomEvent(EVENT_NAMES[e]));
    } catch { /* SSR/Tests */ }
  }
  return done.ret as T;
}

/** One question to the core's app-lock rules. */
export function appLockAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.App, { appLock: question });
}

/** The monotonic clock of this run (the brake's session deadline counts on it). */
const monoNow = (): number =>
  typeof performance !== "undefined" && typeof performance.now === "function" ? performance.now() : 0;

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

// ── Status-Abfragen ─────────────────────────────────────────────────────────

export function isAppLockActive(): boolean {
  return appLockAsk<boolean>({ q: "active" });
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

/** Steht der Sperr-Schirm gerade davor? */
export function isAppLockedNow(): boolean {
  return appLockAsk<boolean>({ q: "lockedNow" });
}

/** Nur `App.tsx` ruft das — es spiegelt seinen Sperr-Zustand hierher. */
export function setAppLockedNow(locked: boolean): void {
  appLockAct({ op: "setLocked", locked });
}

export function isPinEnabled(): boolean {
  return appLockAsk<boolean>({ q: "pinEnabled" });
}

export function isBiometricEnabled(): boolean {
  return appLockAsk<boolean>({ q: "biometricEnabled" });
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
  return appLockAsk<boolean>({ q: "pinFormat", pin });
}

export async function enablePin(pin: string): Promise<void> {
  if (!isValidPinFormat(pin)) {
    throw new Error("pin_format");
  }
  // The salt is this platform's draw. PBKDF2 (200 000 rounds) runs in
  // WebCrypto, off the main thread: in WebAssembly it froze the screen for
  // ~0.65 s (3642bj). The core builds and stores the record.
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derivePinHash(pin, salt, PIN_ITERATIONS);
  let stored: boolean;
  try {
    stored = appLockAct<boolean>({ op: "enablePin", pin, salt: bytesToBase64(salt), derived: bytesToBase64(hash) });
  } catch (err) {
    throw err instanceof CoreRefused ? new Error(err.rule) : err;
  }
  // 1445: Nicht abgelegt = keine Sperre. Die Oberfläche fängt den Fehler und
  // zeigt „PIN konnte nicht gespeichert werden" (`AppLockTab.tsx`).
  if (!stored) throw new Error("app_lock_storage_full");
}

/** `false` = die Sperre steht noch (Speicher voll/gesperrt) — 1445. */
export function disablePin(): boolean {
  return appLockAct<boolean>({ op: "disablePin" });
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

export const UNLOCK_FAILURES_KEY = localKey("aregoland_app_lock_failures", {
  stays: "device",
  why: "Fehlversuche an der Sperre DIESES Geräts — die Bremse gehört zur Sperre des Geräts.",
});
export const FREE_UNLOCK_ATTEMPTS = 5;

/** Wie lange (ms) muss vor dem nächsten Versuch noch gewartet werden? 0 = sofort. */
export function unlockWaitMs(now: number = Date.now()): number {
  // 2941bj: the stored deadline is capped (rule in the core).
  return appLockAsk<number>({ q: "waitMs", at: now, mono: monoNow() });
}

/** Einen Fehlversuch verbuchen; gibt die nun fällige Wartezeit (ms) zurück. */
export function recordUnlockFailure(now: number = Date.now()): number {
  // Geht der Zähler nicht in den Speicher, hält wenigstens die Sitzung die Frist.
  return appLockAct<number>({ op: "recordFailure", at: now, mono: monoNow() });
}

/** Nach einem gelungenen Entsperren: Zähler und Frist weg. */
export function clearUnlockFailures(): void {
  appLockAct({ op: "clearFailures" });
}

/**
 * PIN prüfen. Steht noch eine Wartezeit ({@link unlockWaitMs}), wird gar nicht
 * erst geprüft (`false`) — und das zählt nicht als weiterer Fehlversuch. Ein
 * Eintrag, den WebCrypto nicht lesen konnte (kaputtes Base64, unbrauchbare
 * Rundenzahl), lehnt ab wie zuvor und zählt ebenfalls nicht.
 */
export async function verifyPin(pin: string): Promise<boolean> {
  // No record, or a wait stands: nothing is checked and nothing counted.
  const params = appLockAsk<{ saltB64: unknown; iters: unknown } | null>({ q: "pinParams", mono: monoNow() });
  if (!params) return false;
  // Derived in WebCrypto as before (a record it cannot read rejects here,
  // counting nothing); the core compares and keeps the brake.
  const candidate = await derivePinHash(pin, base64ToBytes(params.saltB64 as string), params.iters as number);
  return appLockAct<boolean>({ op: "verifyPin", pin, mono: monoNow(), derived: bytesToBase64(candidate) });
}

async function derivePinHash(pin: string, salt: Uint8Array, iters: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey("raw", new TextEncoder().encode(pin), { name: "PBKDF2" }, false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits(
    { name: "PBKDF2", salt: salt as BufferSource, iterations: iters, hash: "SHA-256" },
    key,
    256,
  );
  return new Uint8Array(bits);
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
  appLockAct({ op: "reset" });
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

  const stored = appLockAct<boolean>({ op: "setBiometric", credentialIdB64: bufferToBase64Url(cred.rawId) });
  if (!stored) throw new Error("app_lock_storage_full");
}

/** `false` = die Sperre steht noch (Speicher voll/gesperrt) — 1445. */
export function disableBiometric(): boolean {
  return appLockAct<boolean>({ op: "disableBiometric" });
}

export async function verifyBiometric(): Promise<boolean> {
  // The stored member as it stands — a tampered one fails below as before.
  const s = { biometric: appLockAsk<{ enabled: boolean; credentialIdB64: string }>({ q: "biometric" }) };
  if (!s.biometric.enabled) return false;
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

export const SHORT_PIN_HINT_KEY = localKey("aregoland_app_lock_short_pin_hint", {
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
  return appLockAct<boolean>({ op: "hint", pin });
}

// ── Auto-Sperre (Aufgabe 574d, Schalter 3) ──────────────────────────────────
//
// Die Cold-Start-Sperre oben ist nur eine Hürde beim App-Start. Die Auto-Sperre
// fragt zusätzlich wieder nach — nach einer Zeit ohne Nutzung und/oder beim
// Wechsel in den Hintergrund. Wirkt nur, wenn überhaupt eine App-Sperre
// (PIN/Biometrie) aktiv ist (das prüft `useAutoLock` zur Laufzeit). Rein lokal,
// eigener Speicher-Schlüssel, damit das Sperr-Schema (oben) unberührt bleibt.

export const AUTO_LOCK_KEY = localKey("aregoland_app_lock_auto", {
  stays: "device",
  why: "Wann die App-Sperre dieses Geräts von selbst greift, gehört zur Sperre dieses Geräts.",
});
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

export function getAutoLockSettings(): AutoLockSettings {
  // Broken or out-of-range values fall back to the defaults (5 min idle).
  return appLockAsk<AutoLockSettings>({ q: "autoLock" });
}

/** `false` = nicht abgelegt (Speicher voll/gesperrt) — der Aufrufer lässt den Schalter stehen (2941j). */
export function setAutoLockSettings(next: AutoLockSettings): boolean {
  return appLockAct<boolean>({ op: "setAuto", record: JSON.stringify(next) });
}
