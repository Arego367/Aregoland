/** Schutzschalter „Kontakt-Anfragen von Unbekannten" (Aufgabe 343c).
 *
 * Pro Nutzer eine Einstellung, ob eingehende Kontakt-Anfragen (343a) von Leuten
 * ohne vorherigen QR-/Kurzcode-Scan angenommen werden:
 *   - `allow` (Default, offene Kommunikations-Vision) → Anfragen kommen durch.
 *   - `block`  → /contact-request weist die Anfrage server-seitig mit 403
 *     `requests_disabled` ab. Der Absender erfährt davon NICHTS mehr: seit der
 *     Stealth-Linie (454cz) wird der 403 im UI nicht ausgewertet, der Absender
 *     sieht nur die neutrale Eigen-Aktions-Bestätigung „Kontaktanfrage gesendet"
 *     (kein „nimmt keine Anfragen an"-Leak — die Einstellung des Empfängers
 *     bleibt verborgen).
 *
 * Anders als das clientseitige „Nachrichten von Unbekannten"-Setting (4.12)
 * lebt dieses Flag server-seitig — die Durchsetzung passiert beim SENDEN (der
 * Empfänger ist evtl. offline). localStorage spiegelt nur den zuletzt bekannten
 * Wert für die sofortige Toggle-Anzeige; Quelle der Wahrheit ist der Server.
 *
 * Auf Kind-Konten greift der 4.9-Hardlock / die FSK-Treppe (343d) — das Setting
 * wird dort nicht angezeigt und spielt keine Rolle.
 */

import { loadIdentity, getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { writeLocal } from "@/app/lib/local-store";

const KEY = "aregoland_contact_request_policy";

export type ContactRequestPolicy = "allow" | "block";

export function loadContactRequestPolicy(): ContactRequestPolicy {
  try {
    return localStorage.getItem(KEY) === "block" ? "block" : "allow";
  } catch {
    return "allow";
  }
}

function setLocal(p: ContactRequestPolicy): void {
  try {
    writeLocal(KEY, p);
    window.dispatchEvent(new Event("aregoland-contact-request-policy-changed"));
  } catch {
    /* SSR / privater Modus */
  }
}

/** Setzt das Setting lokal sofort (für die UI) und schiebt es signiert an den
 *  Server (Quelle der Wahrheit für die Durchsetzung beim Senden). Liefert
 *  `false`, wenn der Server-Push fehlschlug — der lokale Wert ist trotzdem
 *  gesetzt, der Aufrufer kann einen Hinweis zeigen. */
export async function setContactRequestPolicy(
  p: ContactRequestPolicy,
  identity?: UserIdentity | null,
): Promise<boolean> {
  setLocal(p);
  const id = identity ?? loadIdentity();
  if (!id) return false;
  try {
    const accept = p === "allow";
    const timestamp = Date.now();
    const canonical = `contact-request-policy|${id.deviceId}|${accept ? 1 : 0}|${timestamp}`;
    const signature = await signData(getSigningKey(id), canonical);
    const res = await fetch("/contact-request-policy", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        deviceId: id.deviceId,
        accept,
        signature,
        timestamp,
        publicKeyJwk: id.publicKeyJwk ?? null,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

/** Holt das server-seitige Setting (Quelle der Wahrheit) und spiegelt es lokal.
 *  Null bei Fehler — die UI behält dann den lokalen Wert. */
export async function fetchContactRequestPolicy(
  identity?: UserIdentity | null,
): Promise<ContactRequestPolicy | null> {
  const id = identity ?? loadIdentity();
  if (!id) return null;
  try {
    const timestamp = Date.now();
    const canonical = `contact-request-policy|${id.deviceId}|${timestamp}`;
    const signature = await signData(getSigningKey(id), canonical);
    const params = new URLSearchParams({ sig: signature, ts: String(timestamp) });
    if (id.publicKeyJwk) params.set("pubkey", JSON.stringify(id.publicKeyJwk));
    const res = await fetch(
      `/contact-request-policy/${encodeURIComponent(id.deviceId)}?${params.toString()}`,
    );
    if (!res.ok) return null;
    const data = await res.json();
    const p: ContactRequestPolicy = data.accept === false ? "block" : "allow";
    setLocal(p);
    return p;
  } catch {
    return null;
  }
}
