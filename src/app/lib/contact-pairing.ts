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
import { createSharePayload, encodePayload, ContactSharePayload } from "@/app/auth/share";
import { loadContacts } from "@/app/auth/contacts";
import { encryptStringForRecipient } from "@/app/lib/cross-owner-crypto";
import { loadDiscoverableFields } from "@/app/lib/directory";

type PairingKind = "sym-pairing" | "contact-request" | "contact-share";

const BACKOFF_MS = [500, 1500, 4500];

interface PostResult {
  ok: boolean;
  /** HTTP-Status der letzten Antwort (0 = nie geantwortet / Netz-Fehler). */
  status: number;
  /** Server-`error`-Feld bei 4xx (z.B. `requests_disabled`), sonst null. */
  error: string | null;
}

/** POST mit 3× Retry + exponentiellem Backoff. 4xx ohne Retry (eigener Fehler).
 *  Liefert Status + Server-`error` mit, damit der Aufrufer einen 403
 *  `requests_disabled` (343c-Schutzschalter) von einem echten Fehler trennen
 *  kann. */
async function postWithRetry(url: string, body: string): Promise<PostResult> {
  let lastStatus = 0;
  for (let attempt = 0; attempt < BACKOFF_MS.length; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (res.ok) return { ok: true, status: res.status, error: null };
      if (res.status >= 400 && res.status < 500) {
        // Eigener Fehler, Retry zwecklos — Server-`error` für den Aufrufer lesen.
        let error: string | null = null;
        try {
          const j = await res.json();
          if (j && typeof j.error === "string") error = j.error;
        } catch {
          /* kein JSON-Body */
        }
        return { ok: false, status: res.status, error };
      }
      lastStatus = res.status;
    } catch {
      /* Netz-Fehler — retry */
    }
    if (attempt < BACKOFF_MS.length - 1) {
      await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt]));
    }
  }
  return { ok: false, status: lastStatus, error: null };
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

/**
 * 366x — den EIGENEN Namen für das Ziel verschlüsseln (`sealed`-Blob, PWCv1/
 * ECIES auf den Empfänger-Pubkey, derselbe Pfad wie die Cross-Owner-Namen aus
 * 366e). Feld-Freigabe (367b/367e): die kurze AL-ID wandert nur mit, wenn der
 * Nutzer sie in der Auffindbarkeit freigegeben hat — wie im Verzeichnis. Der
 * Anzeige-Name reist immer mit (er ist das, als was der Kontakt erscheint), nur
 * eben verschlüsselt statt im Server-Klartext.
 */
async function sealOwnName(
  full: ContactSharePayload,
  targetAregolandId: string,
  recipientPublicKeyJwk: JsonWebKey,
): Promise<string> {
  const fields = loadDiscoverableFields();
  const content = {
    displayName: full.displayName,
    ...(fields.alId && full.al_id ? { al_id: full.al_id } : {}),
  };
  return encryptStringForRecipient(targetAregolandId, recipientPublicKeyJwk, JSON.stringify(content));
}

/** Server-sichtbarer Payload OHNE Namen: nur Arego-ID + Pubkey (Signatur-/
 *  Eigentümer-Prüfung). displayName geleert, AL-ID entfernt. */
function strippedPayload(full: ContactSharePayload): ContactSharePayload {
  const p: ContactSharePayload = { ...full, displayName: "" };
  delete p.al_id;
  return p;
}

/** Holt den Public-Key des Ziels aus dem Verzeichnis (für das Sealen des
 *  eigenen Namens bei der Kontakt-Anfrage). null, wenn das Ziel nicht im
 *  Verzeichnis steht (z.B. Kind/privates Konto) — dann Klartext-Fallback. */
async function fetchDirectoryPublicKey(aregolandId: string): Promise<JsonWebKey | null> {
  try {
    const res = await fetch(`/directory/public-key?aregoland_id=${encodeURIComponent(aregolandId)}`);
    if (!res.ok) return null;
    const j = await res.json();
    return j && typeof j === "object" && j.public_key_jwk ? (j.public_key_jwk as JsonWebKey) : null;
  } catch {
    return null;
  }
}

async function deliverShare(
  kind: "sym-pairing" | "contact-request",
  identity: UserIdentity | null,
  targetAregolandId: string,
  recipientPublicKeyJwk?: JsonWebKey | null,
): Promise<PostResult> {
  if (!identity) return { ok: false, status: 0, error: null };
  const full = createSharePayload(identity, 24 * 60 * 60 * 1000);
  const timestamp = Date.now();
  const signature = await signOwnership(kind, identity, targetAregolandId, timestamp);
  if (!signature) return { ok: false, status: 0, error: null };
  const url = `${location.protocol}//${location.host}/${kind}/${encodeURIComponent(targetAregolandId)}`;

  // 366x: Ist der Empfänger-Pubkey bekannt (Sym-Pairing: aus dem gescannten/
  // eingelösten Code in der Hand; Kontakt-Anfrage: aus dem Verzeichnis-Lookup),
  // sealen wir den eigenen Namen für das Ziel — der Server sieht nur Ciphertext.
  if (recipientPublicKeyJwk) {
    try {
      const sealed = await sealOwnName(full, targetAregolandId, recipientPublicKeyJwk);
      const body = JSON.stringify({
        payload: encodePayload(strippedPayload(full)),
        sealed,
        signature,
        timestamp,
      });
      return await postWithRetry(url, body);
    } catch {
      /* Verschlüsselung fehlgeschlagen → Klartext-Fallback unten. */
    }
  }

  // Fallback: kein Empfänger-Pubkey (z.B. Kontakt-Anfrage an jemanden, der nicht
  // im Verzeichnis steht) → alter Klartext-Weg, damit die Zustellung nicht still
  // scheitert. Der Anzeige-Name reist dann (wie bisher) im Payload-Klartext.
  const body = JSON.stringify({ payload: encodePayload(full), signature, timestamp });
  return postWithRetry(url, body);
}

/** Sym-Pairing-Handshake (4.17) — Empfänger wird sofort gegenseitiger Kontakt.
 *  `recipientPublicKeyJwk`: der Pubkey des Ziels, der beim Sym-Pairing immer in
 *  der Hand ist (gescannter QR / eingelöster Kurzcode / angenommene Anfrage) —
 *  366x sealt den eigenen Namen damit für das Ziel. */
export async function sendSymPairing(
  identity: UserIdentity | null,
  targetAregolandId: string,
  recipientPublicKeyJwk?: JsonWebKey | null,
): Promise<boolean> {
  return (await deliverShare("sym-pairing", identity, targetAregolandId, recipientPublicKeyJwk)).ok;
}

/** Ergebnis einer Kontakt-Anfrage (343a/343c). `reason: "requests_disabled"`
 *  bedeutet: der Empfänger nimmt keine Anfragen von Unbekannten an (343c). */
export interface ContactRequestResult {
  ok: boolean;
  reason?: "requests_disabled" | "failed";
}

/** Kontakt-Anfrage (343a) — Empfänger entscheidet Ja / Nein / Blockieren.
 *  Bei aktivem 343c-Schutzschalter des Ziels weist der Server mit 403
 *  `requests_disabled` ab; das wird als `reason` zurückgegeben, damit der
 *  Absender offen „nimmt keine Anfragen an" angezeigt bekommt. */
export async function sendContactRequest(
  identity: UserIdentity | null,
  targetAregolandId: string,
): Promise<ContactRequestResult> {
  // 366x: Empfänger-Pubkey aus dem Verzeichnis holen, um den eigenen Namen für
  // das Ziel zu sealen. Steht das Ziel nicht im Verzeichnis (Kind/privates
  // Konto), gibt es keinen Pubkey → deliverShare fällt auf den Klartext-Weg
  // zurück (eine Anfrage darf nicht still scheitern).
  const recipientPublicKeyJwk = await fetchDirectoryPublicKey(targetAregolandId);
  const r = await deliverShare("contact-request", identity, targetAregolandId, recipientPublicKeyJwk);
  if (r.ok) return { ok: true };
  if (r.status === 403 && r.error === "requests_disabled") {
    return { ok: false, reason: "requests_disabled" };
  }
  return { ok: false, reason: "failed" };
}

/**
 * Inhalt des für den Empfänger verschlüsselten `sealed`-Blobs einer Kontakt-
 * Empfehlung (366d/M). Der Server sieht davon nichts — nur Ciphertext.
 */
interface ContactShareSealed {
  /** Anzeigename des Empfehlenden (das „von X"-Label). */
  fromDisplayName: string;
  /** Arego-ID der empfohlenen DRITTEN Person. */
  recId: string;
  /** Anzeigename der empfohlenen DRITTEN Person. */
  recName: string;
}

/**
 * Kontakt-Empfehlung (343b „Teilen" — Weg A): Der Empfehlende (`identity`)
 * tippt dem Ziel `targetAregolandId` die Kontaktkarte `recommended` an. Anders
 * als bei Anfrage/Pairing reist hier NICHT die eigene Karte als Verbindungs-
 * Material, sondern die der empfohlenen Person — die eigene Karte (Payload)
 * dient nur dem Eigentümer-Nachweis (306).
 *
 * 366d/M (Grundsatz „Server nur Ciphertext"): Früher reisten der eigene
 * Anzeigename UND die ganze empfohlene Karte (Name + Arego-ID der DRITTEN
 * Person) als glatter Klartext durch den Server — eine Beziehungs-Landkarte
 * über drei Leute (X empfiehlt T die Person A). Jetzt wandern diese Felder in
 * einen für das Ziel verschlüsselten `sealed`-Blob (PWCv1/ECIES auf den
 * Empfänger-Pubkey, derselbe Pfad wie die Cross-Owner-Namen aus 366e). Der
 * Server-sichtbare `payload` trägt nur noch Arego-ID + Public-Key (Signatur-
 * prüfung) und KEINEN Namen mehr. Den Empfänger-Pubkey haben wir lokal, weil
 * das Ziel ein eigener Kontakt ist (man empfiehlt nur an bekannte Kontakte).
 *
 * Rückwärts-Kompatibilität: Steht der Ziel-Kontakt (sehr selten) lokal nicht
 * mit Public-Key bereit, fällt der Versand auf den alten Klartext-Weg zurück,
 * damit die Empfehlung nicht stillschweigend scheitert.
 */
export async function sendContactShare(
  identity: UserIdentity | null,
  targetAregolandId: string,
  recommended: { aregolandId: string; displayName: string },
): Promise<boolean> {
  if (!identity) return false;
  const timestamp = Date.now();
  const signature = await signOwnership("contact-share", identity, targetAregolandId, timestamp);
  if (!signature) return false;
  const url = `${location.protocol}//${location.host}/contact-share/${encodeURIComponent(targetAregolandId)}`;

  // Empfänger-Pubkey aus dem lokalen Kontaktspeicher (Ziel ist ein eigener Kontakt).
  const target = loadContacts().find((c) => c.aregolandId === targetAregolandId);
  if (target?.publicKeyJwk) {
    try {
      // Server-sichtbarer Payload OHNE Namen: nur Arego-ID + Pubkey (für die
      // Eigentümer-/Signaturprüfung), displayName geleert, AL-ID entfernt.
      const full = createSharePayload(identity, 24 * 60 * 60 * 1000);
      const publicPayload = { ...full, displayName: "" };
      delete publicPayload.al_id;
      const sealedContent: ContactShareSealed = {
        fromDisplayName: identity.displayName,
        recId: recommended.aregolandId,
        recName: recommended.displayName,
      };
      const sealed = await encryptStringForRecipient(
        targetAregolandId,
        target.publicKeyJwk,
        JSON.stringify(sealedContent),
      );
      const body = JSON.stringify({
        payload: encodePayload(publicPayload),
        sealed,
        signature,
        timestamp,
      });
      return (await postWithRetry(url, body)).ok;
    } catch {
      /* Verschlüsselung fehlgeschlagen → Klartext-Fallback unten. */
    }
  }

  // Fallback (Ziel-Pubkey lokal nicht verfügbar / Krypto-Fehler): alter
  // Klartext-Weg, damit die Empfehlung nicht stillschweigend scheitert.
  const myPayload = createSharePayload(identity, 24 * 60 * 60 * 1000);
  const body = JSON.stringify({
    payload: encodePayload(myPayload),
    recommended: { aregolandId: recommended.aregolandId, displayName: recommended.displayName },
    signature,
    timestamp,
  });
  return (await postWithRetry(url, body)).ok;
}
