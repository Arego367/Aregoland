/**
 * Aregoland — Session-Token (Aufgabe 240e, Audit 6.65 Befund B4)
 *
 * Träger-Nachweis der beim WS-Auth-Handshake bereits kryptografisch belegten
 * Identität. HTTP-Endpoints, die eine Sicherheits-Entscheidung am Aufrufer
 * festmachen (z.B. `/space-sync` — Soft-Block-/Permanent-Bann-Durchsetzung),
 * können so die echte Identität verlangen, OHNE pro Aufruf eine frische
 * Signatur (= bei WebAuthn ein Nutzer-Touch pro Mitglied) zu erzwingen.
 *
 * Der Server stellt den Token im `auth_ok` aus (nur bei nachgewiesenem
 * Eigentum, authOwner) und akzeptiert ihn danach als `x-session-token`-Header.
 * Hier wird er zwischengespeichert (Modul-Variable), damit der zustandslose
 * API-Layer (`spaces-api.ts`) ihn ohne Zugriff auf die WS-Schleife lesen kann.
 *
 * 3359: A TOKEN COUNTS ONLY ONCE THIS RUN'S `auth_ok` HAS CONFIRMED IT. Until
 * 3359 it was also kept in localStorage and read back on a cold start. The
 * server holds its tokens in memory only (12 h, `SESSION_TOKEN_TTL_MS`), so after
 * a server restart or 12 h that stored one was refused: every call at the start
 * — device list, revocation and suspension check, TURN, guardian targets — went
 * out with it and came back 401 until the new `auth_ok` (diagnoses #15/#20/#21,
 * 3354b). Now there is no token until the handshake; a caller without one waits
 * for {@link SESSION_TOKEN_CHANGED_EVENT} or takes its signed way. The left-over
 * stored copy of an older version is dropped at the first touch.
 */

import { dropLocal } from "@/app/lib/local-store";

/** 3359: where versions before 3359 kept the token — only ever dropped now. */
const RETIRED_STORAGE_KEY = "aregoland_session_token";
let cached: string | null = null;
let retiredDropped = false;

function dropRetiredCopy(): void {
  if (retiredDropped) return;
  retiredDropped = true;
  dropLocal(RETIRED_STORAGE_KEY);
}

/**
 * 1171: Feuert, wenn ein NEUER Token vorliegt. Seit 1171 hängt die Geräte-Liste
 * am Token — der Server gibt sie nur noch einem ausgewiesenen Aufrufer heraus
 * (`/identity/list`). Beim kalten Start ist der Token erst nach dem WS-Handshake
 * da; ohne dieses Signal stünde ein Bildschirm, der vorher gefragt hat, bis zum
 * nächsten Abruf leer da.
 */
export const SESSION_TOKEN_CHANGED_EVENT = 'aregoland-session-token-changed';

/**
 * 3359: The server refused a token this run had (401 on a token-only call):
 * it expired (12 h, absolute) or was revoked while the line stayed open. The
 * inbox line logs in again on this (`use-inbox-listener.ts`) — only a new
 * `auth_ok` brings a token back.
 */
export const SESSION_TOKEN_REFUSED_EVENT = 'aregoland-session-token-refused';

/** Speichert den vom Server (auth_ok) ausgestellten Token. */
export function setSessionToken(token: string): void {
  dropRetiredCopy();
  const changed = cached !== token;
  cached = token;
  if (!changed) return;
  try { window.dispatchEvent(new CustomEvent(SESSION_TOKEN_CHANGED_EVENT)); } catch { /* SSR/Tests */ }
}

/** Liefert den in diesem Lauf bestätigten Token oder null (noch kein `auth_ok`). */
export function getSessionToken(): string | null {
  dropRetiredCopy();
  return cached;
}

/** Verwirft den Token (Konto-Reset/Abmeldung). */
export function clearSessionToken(): void {
  cached = null;
  dropRetiredCopy();
}

/**
 * 3359: A call that carried `token` and nothing else came back 401 — the server
 * no longer knows it. It stops counting (only if it is still the current one: a
 * fresh `auth_ok` may have replaced it while the call was out), and the line is
 * asked to log in again ({@link SESSION_TOKEN_REFUSED_EVENT}).
 *
 * Only for calls whose 401 can mean nothing but the token: a route that also
 * answers 401 for a missing or bad signature must not land here.
 */
export function dropRefusedSessionToken(token: string | null | undefined): void {
  if (!token || cached !== token) return;
  cached = null;
  try { window.dispatchEvent(new CustomEvent(SESSION_TOKEN_REFUSED_EVENT)); } catch { /* SSR/Tests */ }
}

/**
 * 2957dk: The token of this run, waiting for the handshake if it has not come
 * yet — at most `timeoutMs`, then `null`. For a token-only call made right at
 * the start: an invitation link opened on a device that already has an account
 * ran its lookup before `auth_ok`, went out without a token and read the
 * server's 404 as „Einladungscode ungültig".
 */
export function waitForSessionToken(timeoutMs: number): Promise<string | null> {
  const now = getSessionToken();
  if (now || typeof window === 'undefined') return Promise.resolve(now);
  return new Promise((resolve) => {
    const done = () => {
      clearTimeout(timer);
      window.removeEventListener(SESSION_TOKEN_CHANGED_EVENT, done);
      resolve(getSessionToken());
    };
    const timer = setTimeout(done, timeoutMs);
    window.addEventListener(SESSION_TOKEN_CHANGED_EVENT, done);
  });
}
