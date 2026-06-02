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

type PairingKind = "sym-pairing" | "contact-request";

const BACKOFF_MS = [500, 1500, 4500];

async function deliverShare(
  kind: PairingKind,
  identity: UserIdentity | null,
  targetAregolandId: string,
): Promise<boolean> {
  if (!identity) return false;
  const myPayload = createSharePayload(identity, 24 * 60 * 60 * 1000);
  const timestamp = Date.now();
  const canonical = `${kind}|${identity.aregolandId}|${targetAregolandId}|${timestamp}`;
  let signature: string;
  try {
    signature = await signData(getSigningKey(identity), canonical);
  } catch {
    return false;
  }
  const body = JSON.stringify({ payload: encodePayload(myPayload), signature, timestamp });
  const url = `${location.protocol}//${location.host}/${kind}/${encodeURIComponent(targetAregolandId)}`;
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
