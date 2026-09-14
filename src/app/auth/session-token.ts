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
 * Hier wird er zwischengespeichert (Modul-Variable + localStorage), damit der
 * zustandslose API-Layer (`spaces-api.ts`) ihn ohne Zugriff auf die WS-Schleife
 * lesen kann.
 */

import { writeLocal, localKey } from "@/app/lib/local-store";
const STORAGE_KEY = localKey("aregoland_session_token", {
  stays: "device",
  why: "Sitzungs-Token, das der Server für genau diese Verbindung dieses Geräts ausstellt.",
});
let cached: string | null = null;

/**
 * 1171: Feuert, wenn ein NEUER Token vorliegt. Seit 1171 hängt die Geräte-Liste
 * am Token — der Server gibt sie nur noch einem ausgewiesenen Aufrufer heraus
 * (`/identity/list`). Beim kalten Start ist der Token erst nach dem WS-Handshake
 * da; ohne dieses Signal stünde ein Bildschirm, der vorher gefragt hat, bis zum
 * nächsten Abruf leer da.
 */
export const SESSION_TOKEN_CHANGED_EVENT = 'aregoland-session-token-changed';

/** Speichert den vom Server (auth_ok) ausgestellten Token. */
export function setSessionToken(token: string): void {
  const changed = cached !== token;
  cached = token;
  writeLocal(STORAGE_KEY, token);
  if (!changed) return;
  try { window.dispatchEvent(new CustomEvent(SESSION_TOKEN_CHANGED_EVENT)); } catch { /* SSR/Tests */ }
}

/** Liefert den aktuellen Token oder null (noch nicht authentifiziert). */
export function getSessionToken(): string | null {
  if (cached) return cached;
  try { cached = localStorage.getItem(STORAGE_KEY); } catch { cached = null; }
  return cached;
}

/** Verwirft den Token (Konto-Reset/Abmeldung). */
export function clearSessionToken(): void {
  cached = null;
  try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
}
