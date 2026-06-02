/**
 * Geteilter Sende-Transport für Kontakt-Lebenszyklus-Envelopes (Aufgabe 343a).
 *
 * Beide Wege liefern denselben signierten ContactSharePayload an den Inbox-Raum
 * eines Ziels — sie unterscheiden sich nur in der Semantik beim Empfänger:
 *
 *  - `sendSymPairing`     → Envelope `sym_pairing` (4.17): der eingelesene
 *    QR-/Kurzcode ist die beidseitige Einwilligung, der Empfänger speichert den
 *    Absender SOFORT als gegenseitigen Kontakt. Auch genutzt, wenn ein
 *    Empfänger eine Kontakt-Anfrage annimmt (zurück an den Anfragenden, damit
 *    auch dessen Liste die Verbindung bekommt — wie nach einem Scan).
 *  - `sendContactRequest` → Envelope `contact_request` (343a): KEINE
 *    automatische Verbindung. Der Empfänger sieht eine Anfrage und entscheidet
 *    Ja / Nein / Blockieren.
 *  - `sendContactShare`   → Envelope `contact_share` (343b „Teilen"): empfiehlt
 *    die Karte eines DRITTEN an das Ziel. Keine Verbindung — der Empfänger kann
 *    daraus selbst eine Anfrage starten.
 *
 * Eigentümer-Nachweis (Aufgabe 306): vor dem Senden signieren wir
 * `<kind>|<eigeneId>|<zielId>|<timestamp>` mit dem Identitäts-Schlüssel; der
 * Server prüft die Signatur gegen Verzeichnis- ODER selbst-zertifizierenden
 * Public-Key, sodass niemand sich mit fremder Arego-ID einschleusen kann.
 *
 * Lieferung über HTTP mit 3× Retry und exponentiellem Backoff; klare 202 vom
 * Server (delivered live / buffered offline / via Multi-Device-Fallback).
 * 4xx werden ohne Retry verworfen (eigener Fehler, Retry zwecklos).
 */

import { UserIdentity, getSigningKey } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { createSharePayload, encodePayload } from "@/app/auth/share";

type PairingKind = "sym-pairing" | "contact-request" | "contact-share";

const BACKOFF_MS = [500, 1500, 4500];

/** POST mit 3× Retry + exponentiellem Backoff. 4xx ohne Retry (eigener Fehler). */
async function postWithRetry(url: string, body: string): Promise<boolean> {
  for (let attempt = 0; attempt < BACKOFF_MS.length; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (res.ok) return true;
      if (res.status >= 400 && res.status < 500) return false; // Eigener Fehler, Retry zwecklos.
    } catch {
      /* Netz-Fehler — retry */
    }
    if (attempt < BACKOFF_MS.length - 1) {
      await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt]));
    }
  }
  return false;
}

/** Signiert den Eigentümer-Nachweis (306) für einen Lieferweg. null bei Fehler. */
async function signOwnership(
  kind: PairingKind,
  identity: UserIdentity,
  targetAregolandId: string,
  timestamp: number,
): Promise<string | null> {
  const canonical = `${kind}|${identity.aregolandId}|${targetAregolandId}|${timestamp}`;
  try {
    return await signData(getSigningKey(identity), canonical);
  } catch {
    return null;
  }
}

async function deliverShare(
  kind: "sym-pairing" | "contact-request",
  identity: UserIdentity | null,
  targetAregolandId: string,
): Promise<boolean> {
  if (!identity) return false;
  const myPayload = createSharePayload(identity, 24 * 60 * 60 * 1000);
  const timestamp = Date.now();
  const signature = await signOwnership(kind, identity, targetAregolandId, timestamp);
  if (!signature) return false;
  const body = JSON.stringify({ payload: encodePayload(myPayload), signature, timestamp });
  const url = `${location.protocol}//${location.host}/${kind}/${encodeURIComponent(targetAregolandId)}`;
  return postWithRetry(url, body);
}

/** Sym-Pairing-Handshake (4.17) — Empfänger wird sofort gegenseitiger Kontakt. */
export function sendSymPairing(
  identity: UserIdentity | null,
  targetAregolandId: string,
): Promise<boolean> {
  return deliverShare("sym-pairing", identity, targetAregolandId);
}

/** Kontakt-Anfrage (343a) — Empfänger entscheidet Ja / Nein / Blockieren. */
export function sendContactRequest(
  identity: UserIdentity | null,
  targetAregolandId: string,
): Promise<boolean> {
  return deliverShare("contact-request", identity, targetAregolandId);
}

/**
 * Kontakt-Empfehlung (343b „Teilen" — Weg A): Der Empfehlende (`identity`)
 * tippt dem Ziel `targetAregolandId` die Kontaktkarte `recommended` an. Anders
 * als bei Anfrage/Pairing reist hier NICHT die eigene Karte als Verbindungs-
 * Material, sondern die der empfohlenen Person — die eigene Karte (Payload)
 * dient nur dem Eigentümer-Nachweis (306) und dem „von X"-Label beim Empfänger.
 * Der Empfänger wird nie automatisch verbunden; er kann aus der Empfehlung
 * selbst eine Anfrage starten.
 */
export async function sendContactShare(
  identity: UserIdentity | null,
  targetAregolandId: string,
  recommended: { aregolandId: string; displayName: string },
): Promise<boolean> {
  if (!identity) return false;
  const myPayload = createSharePayload(identity, 24 * 60 * 60 * 1000);
  const timestamp = Date.now();
  const signature = await signOwnership("contact-share", identity, targetAregolandId, timestamp);
  if (!signature) return false;
  const body = JSON.stringify({
    payload: encodePayload(myPayload),
    recommended: { aregolandId: recommended.aregolandId, displayName: recommended.displayName },
    signature,
    timestamp,
  });
  const url = `${location.protocol}//${location.host}/contact-share/${encodeURIComponent(targetAregolandId)}`;
  return postWithRetry(url, body);
}
