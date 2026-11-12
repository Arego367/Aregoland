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
 * Lieferung über HTTP mit 3× Retry und exponentiellem Backoff; 202 vom Server.
 * 4xx werden ohne Retry verworfen (eigener Fehler, Retry zwecklos) — außer 429:
 * the server's rate (10 per minute and sender, per endpoint) was full; the job
 * stays queued and the next drain/resend tries again.
 *
 * 1377f: `delivered` im 202 ist nur noch dann eine Auskunft, wenn der Server
 * für dieses Paar einen Grund kennt (Verzeichnis, gemeinsames Haus, Kontakt im
 * Paar-Raum, Familie, eigenes Konto) — sonst `null`, dieselbe Antwort für
 * online, offline und unbekannt. Ein Auftrag ohne Auskunft bleibt liegen, bis
 * das ZIEL ihn abschließt (`onPairingAnswered`, `onPairPeerPresent`), und
 * endet sonst nach 7 Tagen mit Hinweis (`noteEndedContactOutbox`).
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import { UserIdentity, getSigningKey, requiresTouchToSign } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { createSharePayload, encodePayload, ContactSharePayload } from "@/app/auth/share";
import { loadContacts } from "@/app/auth/contacts";
import { profileFieldsVisibleTo } from "@/app/lib/shared-contact-profiles";
import { encryptStringForRecipient } from "@/app/lib/cross-owner-crypto";
import { getLearnedIdentityKey, isKeySelfCertifying } from "@/app/lib/learned-identity-keys";
import { sendWakeup } from "@/app/lib/signal/push-wakeup";
import {
  type ContactOutboxItem,
  addContactOutbox,
  removeContactOutbox,
  getContactOutboxForTarget,
  claimContactOutboxWake,
  noteEndedContactOutbox,
  setContactOutboxDeadlines,
  laufendeContactOutbox,
  restartContactOutboxTries,
  CONTACT_OUTBOX_EXPIRED,
  CONTACT_OUTBOX_CHANGED,
  contactOutboxJobKey,
  outboxEvents,
  jobKeys,
  type OutboxWritten,
} from "@/app/lib/contact-outbox";
import { peopleAct, peopleAsk } from "@/app/lib/core/people-core";
import {
  type ResendTrack,
  planContactRequestResends,
  postBudget,
  postSlotFreesAt,
} from "@/app/lib/contact-request-resend";
import { isAccountUnverified, isChildLocked, isContactVerwalterApproved } from "@/app/lib/child-lock";
import type { LocalSignalBundle } from "@/app/lib/signal/key-manager";
import { noteAskedContact, pairingProof, redeemedPairingKeyFor } from "@/app/lib/pairing-offers";
import { furtherIdentityOfDevice, readIdentityKeys } from "@/app/lib/identities/keys";
import { ownIdentityForDevice } from "@/app/lib/identities/haus-identity";
import { findIdentityContact } from "@/app/lib/identities/identity-contacts";

/** 3301 (H4d): the further own identity a sender is (its identity id), or undefined for the page. */
function fromOf(identity: UserIdentity): string | undefined {
  return furtherIdentityOfDevice(identity.deviceId) ?? undefined;
}

/** 3301 (H4d): who sends a job — the page's identity given, or the job's own further identity (null when gone). */
function senderOf(item: ContactOutboxItem, page: UserIdentity): UserIdentity | null {
  if (!item.fromIdentityId) return page;
  const keys = readIdentityKeys(item.fromIdentityId);
  return keys ? ownIdentityForDevice(keys.deviceId) : null;
}

type PairingKind = "sym-pairing" | "contact-request" | "contact-share";

/**
 * 454k — Die geprüfte Signal-Linie schon beim Kontakt-Herstellen aufbauen.
 *
 * Prüft das im Pairing-Payload mitgereiste signierte Signal-Bundle der Gegenseite
 * (QR / Kurzcode / Sym-Pairing / angenommene Kontakt-Anfrage / Familien-Verknüpfung)
 * gegen ihre Arego-ID — `verifyPeerBundle` rechnet Fingerabdruck(publicKeyJwk) ===
 * deviceId UND prüft die Konto-Signatur über das Bundle — und legt es im
 * `peer-bundle-store` ab. Danach baut der WebRTC-Initiator die X3DH-Session aus
 * genau diesem gelernten Bundle (`startWebRTC` → `establishSession`), sodass der
 * erste Chat UND Anruf ab Sekunde 1 über die geprüfte, ID-gebundene Signal-Linie
 * laufen; der schwache ECDH-Pfad wird nie gebraucht.
 *
 * Rein lokale Rechnung: das Bundle ist self-zertifizierend, der Server reicht es
 * nur durch und kann es nicht fälschen — die Gegenseite muss NICHT online sein.
 * Fehlt das Bundle (Alt-Client / Konto konnte nicht signieren) oder scheitert die
 * Prüfung, wird NICHTS gespeichert: dann bleibt die Linie die SICHTBARE Ausnahme
 * (454g zeigt den Verschlüsselungs-Status beim Chat/Anruf, Kind-Konten fail-closed)
 * — kein stiller Rückfall auf eine ungeprüfte Linie.
 *
 * Liefert true nur, wenn ein Bundle geprüft UND gespeichert wurde. Der schwere
 * libsignal-Chunk wird bewusst erst hier (dynamischer Import) gezogen, damit die
 * leichten Aufruf-Pfade (Inbox-Listener, AddContact) ihn nicht ins Haupt-Bundle
 * holen.
 */
export async function learnPairedSignalBundle(source: {
  deviceId: string;
  publicKeyJwk: JsonWebKey;
  signalBundle?: LocalSignalBundle;
}): Promise<boolean> {
  const bundle = source.signalBundle;
  if (!bundle || !source.deviceId || !source.publicKeyJwk) return false;
  try {
    const { verifyAndStoreLearnedBundle } = await import("@/app/lib/signal/peer-bundle-store");
    const verified = await verifyAndStoreLearnedBundle(source.deviceId, source.publicKeyJwk, bundle);
    return !!verified;
  } catch {
    return false;
  }
}

const BACKOFF_MS = [500, 1500, 4500];

/** 448bw — Lücken (ms) zwischen den Hintergrund-Wiederholungen der Reverse-
 *  Pairing-Zustellung (`sym_pairing`), analog zum 448az-contact_reverse-Retry.
 *  Summe ~22 s; absolute Zeitpunkte ab dem ersten (sofortigen) Versand: 1.5/4/
 *  9/16/22 s. Greift, wenn der erste Versand nicht live zugestellt wurde
 *  (`delivered:false`), OHNE auf einen Presence-Weckruf oder Reconnect zu warten.
 *  Das ist das Offline-/Reconnect-Fenster: der Inbox-Socket des Ziels ist im
 *  Einlöse-Moment kurz weg (Tab im Hintergrund, direkt nach Konto-Reset +
 *  Verknüpfen, WS-Reconnect-Lücke). Ein bloß online-verstecktes Ziel ist NICHT
 *  betroffen — seit 1332 steht es trotzdem in `onlineUsers`, `deliverLiveOnly`
 *  liefert dann `delivered:true` (siehe 4.20). */
const SYM_PAIRING_RETRY_GAPS_MS = [1500, 2500, 5000, 7000, 6000];

interface PostResult {
  ok: boolean;
  /** HTTP-Status der letzten Antwort (0 = nie geantwortet / Netz-Fehler). */
  status: number;
  /** Server-`error`-Feld bei 4xx (z.B. `requests_disabled`), sonst null. */
  error: string | null;
  /** 202-Body-Feld `delivered`: true = live an mindestens einen Socket der
   *  Gegenseite zugestellt, false = Ziel offline (nach 371d kein Server-Puffer
   *  mehr → Sender-Outbox + Presence-Wiederholung). null = keine Auskunft:
   *  seit 1377f antwortet der Server so, wenn er für dieses Paar keinen Grund
   *  kennt (dieselbe Antwort für online, offline und unbekannt) — oder es kam
   *  gar kein Body. In beiden Fällen ist NICHTS bestätigt. */
  delivered: boolean | null;
}

/** POST mit 3× Retry + exponentiellem Backoff. 4xx ohne Retry (eigener Fehler).
 *  Liefert Status + Server-`error` mit, damit der Aufrufer einen 403
 *  `requests_disabled` (343c-Schutzschalter) von einem echten Fehler trennen
 *  kann. 371c: liest zusätzlich `delivered` aus dem 202-Body — der Sender weiß
 *  damit, ob live zugestellt wurde oder die Outbox greifen muss. */
async function postWithRetry(url: string, body: string): Promise<PostResult> {
  let lastStatus = 0;
  for (let attempt = 0; attempt < BACKOFF_MS.length; attempt++) {
    try {
      const res = await fetch(url, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body,
      });
      if (res.ok) {
        let delivered: boolean | null = null;
        try {
          const j = await res.json();
          if (j && typeof j.delivered === "boolean") delivered = j.delivered;
        } catch {
          /* kein/leerer JSON-Body — delivered bleibt unbekannt */
        }
        return { ok: true, status: res.status, error: null, delivered };
      }
      if (res.status >= 400 && res.status < 500) {
        // Eigener Fehler, Retry zwecklos — Server-`error` für den Aufrufer lesen.
        let error: string | null = null;
        try {
          const j = await res.json();
          if (j && typeof j.error === "string") error = j.error;
        } catch {
          /* kein JSON-Body */
        }
        return { ok: false, status: res.status, error, delivered: null };
      }
      lastStatus = res.status;
    } catch {
      /* Netz-Fehler — retry */
    }
    if (attempt < BACKOFF_MS.length - 1) {
      await new Promise((r) => setTimeout(r, BACKOFF_MS[attempt]));
    }
  }
  return { ok: false, status: lastStatus, error: null, delivered: null };
}

/** Signiert den Eigentümer-Nachweis (306) für einen Lieferweg. null bei Fehler. */
async function signOwnership(
  kind: PairingKind,
  identity: UserIdentity,
  targetDeviceId: string,
  timestamp: number,
): Promise<string | null> {
  const canonical = `${kind}|${identity.deviceId}|${targetDeviceId}|${timestamp}`;
  try {
    return await signData(getSigningKey(identity), canonical);
  } catch {
    return null;
  }
}

/**
 * 366x — den EIGENEN Namen für das Ziel verschlüsseln (`sealed`-Blob, PWCv1/
 * ECIES auf den Empfänger-Pubkey, derselbe Pfad wie die Cross-Owner-Namen aus
 * 366e). Die kurze AL-ID wandert immer mit — sie ist öffentlich (eine
 * Empfehlung trägt sie ebenso); die frühere Feld-Freigabe ging mit dem
 * öffentlichen Verzeichnis. Der Anzeige-Name reist immer mit (er ist das, als
 * was der Kontakt erscheint), nur eben verschlüsselt statt im Server-Klartext.
 */
async function sealOwnName(
  full: ContactSharePayload,
  targetDeviceId: string,
  recipientPublicKeyJwk: JsonWebKey,
  /** 1859: only for a pairing — the proof that I redeemed a code of the target. */
  proof?: string | null,
): Promise<string> {
  const content = {
    displayName: full.displayName,
    ...(full.al_id ? { al_id: full.al_id } : {}),
    ...(proof ? { pairing_proof: proof } : {}),
  };
  return encryptStringForRecipient(targetDeviceId, recipientPublicKeyJwk, JSON.stringify(content));
}

/** Server-sichtbarer Payload OHNE Namen: nur Arego-ID + Pubkey (Signatur-/
 *  Eigentümer-Prüfung). displayName geleert, AL-ID entfernt. */
function strippedPayload(full: ContactSharePayload): ContactSharePayload {
  const p: ContactSharePayload = { ...full, displayName: "" };
  delete p.al_id;
  return p;
}

async function deliverShare(
  kind: "sym-pairing" | "contact-request",
  identity: UserIdentity | null,
  targetDeviceId: string,
  recipientPublicKeyJwk?: JsonWebKey | null,
  /** 374: Ist das Sealen Pflicht (Kontakt-Anfrage), wird bei fehlendem/
   *  unbrauchbarem Schlüssel NICHT im Klartext gesendet — der Auftrag bleibt
   *  offen (re-queue) und wird später mit dem live gelernten Schlüssel sealbar.
   *  2943: seit dem Wegfall des Klartext-Rückfalls gilt das für BEIDE Arten —
   *  der Parameter bleibt nur für die Aufrufer stehen. */
  _sealRequired = false,
  /** 1377f: das Haus, aus dem die Anfrage kommt — der Grund, den der Server
   *  prüft (beide sind darin). Nur bei der Kontakt-Anfrage. */
  spaceId?: string,
): Promise<PostResult> {
  if (!identity) return { ok: false, status: 0, error: null, delivered: null };
  const full = createSharePayload(identity, 24 * 60 * 60 * 1000);
  const timestamp = Date.now();
  const signature = await signOwnership(kind, identity, targetDeviceId, timestamp);
  if (!signature) return { ok: false, status: 0, error: null, delivered: null };
  const url = `${location.protocol}//${location.host}/${kind}/${encodeURIComponent(targetDeviceId)}`;

  // 366x/374: Ist der Empfänger-Pubkey bekannt (Sym-Pairing: aus dem gescannten/
  // eingelösten Code in der Hand; Kontakt-Anfrage: live aus dem Anwesenheits-
  // Signal gelernt, self-zertifizierend), sealen wir den eigenen Namen für das
  // Ziel — der Server sieht nur Ciphertext.
  // 2943 (H LOW 10): a pairing whose outbox item predates the stored key
  // still finds it — the contact was saved with the key from the code.
  if (!recipientPublicKeyJwk && kind === "sym-pairing") {
    // 3301 (H4d): a profile's pairing reads the profile's contact, never the page's.
    const from = fromOf(identity);
    recipientPublicKeyJwk = from
      ? findIdentityContact(from, targetDeviceId)?.publicKeyJwk ?? null
      : loadContacts().find((c) => c.deviceId === targetDeviceId)?.publicKeyJwk ?? null;
  }
  if (recipientPublicKeyJwk) {
    try {
      // 1859: a pairing proves the secret of the target's code, if I redeemed
      // one — read at every send, so a retry from the outbox proves it too.
      // Without one (the answer to a request) the target connects because it
      // asked me; see `pairing-offers.ts`.
      const pairingKey = kind === "sym-pairing" ? redeemedPairingKeyFor(targetDeviceId) : null;
      const proof = pairingKey ? await pairingProof(pairingKey, identity.deviceId, targetDeviceId) : null;
      const sealed = await sealOwnName(full, targetDeviceId, recipientPublicKeyJwk, proof);
      const body = JSON.stringify({
        payload: encodePayload(strippedPayload(full)),
        sealed,
        signature,
        timestamp,
        ...(spaceId ? { space_id: spaceId } : {}),
      });
      return await postCounted(kind, url, body);
    } catch {
      // Verschlüsselung fehlgeschlagen → NICHT im Klartext senden, Auftrag offen
      // lassen, später erneut versuchen.
    }
  }
  // 2943 (H LOW 10): the plaintext fallback is gone for the pairing too — it
  // put my display name (and AL-ID) in clear on the server, although the
  // sealed path exists and the pairing always has the target's key in hand
  // (from the scanned/redeemed code, or from the saved contact above). No key /
  // seal failed → status 0: the job stays open in the outbox and is retried.
  return { ok: false, status: 0, error: null, delivered: null };
}

/** Anzeigename eines Ziels aus den lokalen Kontakten (nur für die Hinweis-Karte
 *  bei Touch-Konten — bei Anfragen an Nicht-Kontakte (Empfehlung) bleibt er leer
 *  und die Karte zeigt einen neutralen Platzhalter). */
function resolveTargetName(targetDeviceId: string, fromIdentityId?: string): string | undefined {
  // 3301 (H4d): a profile's job names the profile's contact.
  if (fromIdentityId) return findIdentityContact(fromIdentityId, targetDeviceId)?.displayName;
  return loadContacts().find((c) => c.deviceId === targetDeviceId)?.displayName;
}

/**
 * 371c — Outbox nach einem Sende-Versuch abgleichen:
 *  - `delivered: true`  → live zugestellt, Auftrag erledigt → entfernen.
 *  - `delivered: false` → Ziel offline (kein Server-Puffer mehr) → einreihen,
 *    damit der Presence-Weckruf die Wiederholung auslöst.
 *  - `delivered: null` bei 2xx → einreihen. Seit 1377f heißt das „keine
 *    Auskunft": der Server kennt für dieses Paar keinen Grund und sagt darum
 *    nicht, ob es ankam. Bis dahin stand hier „unverändert lassen" — ein
 *    Auftrag, der noch nicht in der Warteschlange stand, wäre damit still
 *    verloren gewesen, sobald das Ziel offline war (P16). Abgeschlossen wird er
 *    jetzt vom Ziel selbst (`onPairingAnswered`, `onPairPeerPresent`).
 *  - 4xx (z.B. `requests_disabled`) → Anfrage abgelehnt → keinen Auftrag halten.
 *  - 429 (`rate_limit`) is no refusal: the server's minute was full. A queued
 *    job stays exactly as it is (deadline, marks); a new one is queued, so the
 *    next drain/resend sends it.
 *  - Netz-Fehler (status 0) → einreihen, damit der nächste Versuch (Presence)
 *    den Auftrag wieder rausschickt.
 *  Ohne Identität wird nicht eingereiht (der Aufrufer guardet das ohnehin). */
/**
 * 2943: 429 (zu viele Anfragen — der Server zählt 10/min je Absender) und 408
 * (Zeitüberschreitung) sind KEINE Ablehnung, sondern ein „später". Als endgültig
 * gelesen, verwarf das schnelle Einlösen mehrerer Codes die Rück-Kopplung still.
 */
function isFinalRejection(status: number): boolean {
  return peopleAsk<boolean>("outbox", { q: "final", status });
}

/**
 * 4351k: what the core's `reconcile` does with an attempt's result (the same
 * rule as `people/outbox.rs`): `end` — a final refusal or a live hand-off;
 * `keep` — queued (rate full, the target away, no information, no network);
 * `none` — neither (a server error the job was never kept for).
 */
export function reconcileOutcome(result: Pick<PostResult, "ok" | "status" | "delivered">): "end" | "keep" | "none" {
  if (result.status === 429) return "keep";
  if (isFinalRejection(result.status) || result.delivered === true) return "end";
  if (result.delivered === false || (result.ok && (result.delivered === null || result.delivered === undefined))
    || (!result.ok && (result.status === 0 || result.status === 408))) return "keep";
  return "none";
}

/**
 * 4351k — PARKED BEFORE EVERY ATTEMPT (the send box rule, Aras 4220cr). Until
 * 4351k a contact request whose target's key was known was written to the
 * outbox only AFTER the server answered (`reconcile`): a device that went off
 * between the POST and the answer left nothing behind, and no sister device
 * had anything to deliver. Now the job is written first, and travels (pot
 * `contact_outbox`) before anything goes out. `true` = written by this call.
 */
function parkBeforeSend(item: ContactOutboxItem): boolean {
  if (getContactOutboxForTarget(item.targetDeviceId, item.fromIdentityId).some((i) => i.kind === item.kind)) return false;
  addContactOutbox(item);
  return true;
}

/**
 * 4351k: the answer after a parked attempt. Where the old order kept nothing
 * (`none` — a server error that is not a refusal), the job parked a moment ago
 * goes again: the person was told „failed", and a job that went on trying
 * behind that answer would be the opposite of what the screen says (**P16**).
 */
function settleAfterSend(result: PostResult, item: ContactOutboxItem, parkedNow: boolean): void {
  reconcileOutbox(result, item);
  if (parkedNow && reconcileOutcome(result) === "none") removeContactOutbox(item.kind, item.targetDeviceId, item.fromIdentityId);
}

function reconcileOutbox(result: PostResult, item: ContactOutboxItem): void {
  // 3882b: the rule runs in the core (`people/outbox.rs`): 429 queues once,
  // a final 4xx and `delivered: true` end the job, `false` and `null` queue it
  // (`null` stamped `ohneAuskunftAt`).
  outboxEvents(peopleAct<OutboxWritten>("outbox", {
    op: "reconcile",
    ok: result.ok,
    status: result.status,
    delivered: result.delivered,
    item: JSON.stringify(item),
    keys: jobKeys(item),
    now: Date.now(),
  }));
}

/**
 * 448bw — Reverse-Pairing zuverlässig nachzustellen. Ein einzelner `sym_pairing`-
 * POST verfehlt die Gegenseite, wenn deren Inbox-Socket im Einlöse-Moment kurz
 * weg ist — das Offline-/Reconnect-Fenster (Tab im Hintergrund, direkt nach
 * Konto-Reset + Verknüpfen, WS-Reconnect-Lücke): `deliverLiveOnly` findet keinen
 * Socket → `delivered:false`. (Ein bloß online-verstecktes Ziel ist NICHT die
 * Ursache — seit 1332 steht ein online Ziel auch bei verstecktem Status in
 * `onlineUsers` → `delivered:true`; siehe 4.20.) In diesem Fenster greifen die
 * zwei Auffangnetze oft nicht: der Presence-Weckruf braucht einen SICHTBAREN
 * Online-Übergang des Ziels (ein per Default verstecktes Ziel erzeugt für den
 * Sender keinen Watcher/Übergang), und der Drain läuft nur beim nächsten (Re-)Auth
 * des Senders (kein Reconnect im Fenster). Der erste Versand bliebe dann
 * „angenommen (202), aber nicht live zugestellt (delivered:false)". Wie der
 * 448az-contact_reverse-Retry stellen wir hier über ~22 s best-effort nach, bis
 * der Server `delivered:true` meldet. Idempotent — der Empfänger dedupliziert/
 * überschreibt (saveContact). Läuft im Hintergrund (blockiert die Erfolgs-Ansicht
 * des Einlösers nicht); die Sender-Outbox bleibt das Netz für den ganz-offline-
 * Fall (Drain beim nächsten (Re-)Auth). Wird NUR bei `delivered:false` gestartet
 * (Server erreicht, Ziel nicht): 4xx (Ablehnung) und delivered:true lösen keinen
 * Retry aus.
 */
async function retrySymPairingDelivery(
  identity: UserIdentity,
  targetDeviceId: string,
  recipientPublicKeyJwk: JsonWebKey | null,
): Promise<void> {
  for (const gap of SYM_PAIRING_RETRY_GAPS_MS) {
    await new Promise((r) => setTimeout(r, gap));
    // Hat ein anderer Pfad (früherer Versuch / Presence-Weckruf / Drain)
    // inzwischen zugestellt, ist der Outbox-Auftrag bei `delivered:true` entfernt
    // → nichts mehr offen → fertig. (Der Auftrag IST eingereiht: ein Retry läuft
    // nur nach `delivered:false`, und genau dieser Zweig reiht ihn ein.)
    const stillPending = getContactOutboxForTarget(targetDeviceId, fromOf(identity)).some(
      (i) => i.kind === "sym-pairing",
    );
    if (!stillPending) return;
    // 2955bw: no post past the minute's budget — the server answers the 11th
    // with 429 and this loop would stop; two quick pairings by one adder used
    // to run into that. The job stays queued for the timed resend.
    if (postBudget(pairingPosts["sym-pairing"], Date.now()) <= 0) return;
    const result = await deliverShare("sym-pairing", identity, targetDeviceId, recipientPublicKeyJwk);
    if (result.delivered === true) {
      removeContactOutbox("sym-pairing", targetDeviceId, fromOf(identity));
      return;
    }
    if (result.status === 429) return; // rate full: the job stays for the drain
    if (isFinalRejection(result.status)) {
      // Server lehnt ab (z.B. invalid) — Wiederholen zwecklos. 2943: 429/408
      // sind ein „später", kein Nein — der Auftrag bleibt für den Drain liegen.
      removeContactOutbox("sym-pairing", targetDeviceId, fromOf(identity));
      return;
    }
    if (result.status === 429 || result.status === 408) return;
    // sonst (delivered:false / Netz-Fehler): im Fenster weiter wiederholen.
  }
}

/** Sym-Pairing-Handshake (4.17) — Empfänger wird sofort gegenseitiger Kontakt.
 *  `recipientPublicKeyJwk`: der Pubkey des Ziels, der beim Sym-Pairing immer in
 *  der Hand ist (gescannter QR / eingelöster Kurzcode / angenommene Anfrage) —
 *  366x sealt den eigenen Namen damit für das Ziel.
 *  `activeRetry` (448bw): beim ersten Versand (QR/Kurzcode/Anfrage-Annahme)
 *  `true` → bei `delivered:false` läuft die zeitlich gestaffelte Nachzustellung
 *  (~22 s) im Hintergrund. Aus dem Outbox-Drain heraus `false` — der Drain ist
 *  selbst der Wiederholungs-Kontext, kein geschachtelter Loop. */
export async function sendSymPairing(
  identity: UserIdentity | null,
  targetDeviceId: string,
  recipientPublicKeyJwk?: JsonWebKey | null,
  activeRetry = true,
): Promise<boolean> {
  // 2943: ein ausdrückliches Senden (nicht der Drain) beginnt eine neue Frist.
  const from = identity ? fromOf(identity) : undefined;
  if (activeRetry) restartContactOutboxTries("sym-pairing", targetDeviceId, Date.now(), from);
  const result = await deliverShare("sym-pairing", identity, targetDeviceId, recipientPublicKeyJwk);
  if (identity) {
    reconcileOutbox(result, {
      kind: "sym-pairing",
      targetDeviceId,
      targetDisplayName: resolveTargetName(targetDeviceId, from),
      recipientPublicKeyJwk: recipientPublicKeyJwk ?? null,
      queuedAt: Date.now(),
      ...(from ? { fromIdentityId: from } : {}),
    });
    // 448bw: Server hat angenommen, aber das Ziel nicht (bestätigt) live erreicht
    // → über ~22 s nachzustellen, ohne auf Presence/Reconnect zu warten.
    // reconcileOutbox hat den Auftrag bereits eingereiht.
    // 1377f: auch bei `null` — ohne Auskunft ist nichts bestätigt, und das
    // Fenster nach einem Weckruf ist genau das, in dem das Ziel gerade kommt.
    // NICHT aber für ein Konto, das jede Signatur mit dem Finger bestätigt
    // (456): ohne Grund ist `null` nach JEDEM Code-Einlösen die Antwort, und
    // die Nachzustellung hieße fünf Abfragen in 22 Sekunden. Für so ein Konto
    // bleibt es beim alten Auslöser `false`; sonst übernimmt der Drain beim
    // nächsten eigenen Verbinden, wie bei den übrigen Touch-Wegen.
    const nachzustellen = result.delivered === false
      || (result.delivered === null && !requiresTouchToSign(identity));
    if (activeRetry && result.ok && nachzustellen) {
      void retrySymPairingDelivery(identity, targetDeviceId, recipientPublicKeyJwk ?? null).catch(
        () => { /* best-effort — Outbox-Drain bleibt das Netz */ },
      );
    }
  }
  return result.ok;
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
  targetDeviceId: string,
  /** 1377f: `spaceId` — die Anfrage kommt aus der Mitglieder-Liste dieses
   *  Hauses; das Haus ist der Grund, den der Server prüfen kann. */
  opts: {
    spaceId?: string;
    fromOutbox?: boolean;
    /**
     * 3301 (H4d): the target's device key as the caller already holds it
     * (a Haus member's self-certifying key from the roster) — used when no key
     * was learned live. Checked here against the target id before it seals.
     */
    recipientPublicKeyJwk?: JsonWebKey | null;
  } = {},
): Promise<ContactRequestResult> {
  if (!identity) return { ok: false, reason: "failed" };
  // 3301 (H4d): a profile asks AS itself — its own job, its own key.
  const from = fromOf(identity);
  // 2943: ein ausdrückliches Senden (nicht der Drain) beginnt eine neue Frist.
  if (!opts.fromOutbox) restartContactOutboxTries("contact-request", targetDeviceId, Date.now(), from);
  // Harte Mauer (441i): ein unbestätigtes Konto darf keine Kontakt-Anfragen
  // senden — keine soziale Aktion vor dem Onboarding-Durchgang.
  //
  // 478: AUSNAHME für vom Verwalter freigegebene Kontakte. Gibt der Verwalter
  // einem (noch unbestätigten, z.B. FSK-0-)Kind einen Kontakt frei, schickt das
  // Kind-Gerät eine Rück-Anfrage an die Gegenseite, damit auch sie das Kind in
  // ihrer Liste bekommt (applyApprovedContact → sendContactRequest). Diese
  // Rück-Anfrage darf NICHT an der Mauer scheitern: die kryptografisch geprüfte
  // Verwalter-Freigabe IST die Berechtigung (das Ziel steht durch
  // markVerwalterApproved in `aregoland_guardian_approved`). Die Mauer bleibt für
  // jede ANDERE — nicht freigegebene — Anfrage eines unbestätigten Kontos dicht.
  // Persistent statt Aufruf-Flag: greift auch bei jeder Outbox-Wiederholung
  // (redeliverOutboxItem ruft ohne Flag erneut), solange die Freigabe gilt.
  if (isAccountUnverified() && !isContactVerwalterApproved(targetDeviceId)) {
    return { ok: false, reason: "failed" };
  }
  // 1859: noted before anything goes out — the target's answer (a pairing)
  // connects on this device only because this device asked (`pairing-offers.ts`).
  // 3301 (H4d): noted for the id that asks — a profile's answer is the profile's.
  noteAskedContact(targetDeviceId, Date.now(), from ? identity.deviceId : undefined);
  // 374 (Punkt 2): Empfänger-Schlüssel kommt jetzt aus dem live gelernten
  // Identitäts-Schlüssel-Speicher (Anwesenheits-Signal, self-zertifizierend) —
  // NICHT mehr aus dem Server-Verzeichnis (`/directory/public-key` entfällt).
  // Ist er noch nicht gelernt (Ziel war nie gleichzeitig online), reihen wir den
  // Auftrag ein und beobachten das Ziel ab sofort (CONTACT_OUTBOX_CHANGED →
  // update_presence). Sobald es online geht, liefert das Anwesenheits-Signal
  // seinen Schlüssel; die Outbox-Wiederholung sealt dann den Namen. KEIN
  // Klartext-Name über den Server (374-Vorgabe).
  const handedKey = opts.recipientPublicKeyJwk && await isKeySelfCertifying(targetDeviceId, opts.recipientPublicKeyJwk)
    ? opts.recipientPublicKeyJwk : null;
  // 3322b: a target already saved as a contact (the share link, 4.33, saves the
  // owner before asking) brings its key along — checked against its id when it
  // was saved. Without this the request waited in the outbox for a presence key
  // that a page with no reason to watch the owner never learns.
  // 3347j: checked again HERE, like the handed key — a stored entry is not
  // proof (an old or broken one, e.g. `{}`, is truthy and would seal the
  // request with garbage: „failed" instead of the outbox wait).
  const storedKey = (from
    ? findIdentityContact(from, targetDeviceId)?.publicKeyJwk
    : loadContacts().find((c) => c.deviceId === targetDeviceId)?.publicKeyJwk) ?? null;
  const savedKey = storedKey && await isKeySelfCertifying(targetDeviceId, storedKey) ? storedKey : null;
  const recipientPublicKeyJwk = getLearnedIdentityKey(targetDeviceId) ?? handedKey ?? savedKey;
  const spaceId = opts.spaceId || getContactOutboxForTarget(targetDeviceId, from)
    .find((i) => i.kind === "contact-request")?.spaceId;
  if (!recipientPublicKeyJwk) {
    // 3711: the outbox change below asks the server for this key — its answer
    // still belongs to this send (`onContactTargetOnline`).
    if (!opts.fromOutbox && !from && requiresTouchToSign(identity)) askedForKeyAt.set(targetDeviceId, Date.now());
    addContactOutbox({
      kind: "contact-request",
      targetDeviceId,
      targetDisplayName: resolveTargetName(targetDeviceId, from),
      ...(spaceId ? { spaceId } : {}),
      queuedAt: Date.now(),
      ...(from ? { fromIdentityId: from } : {}),
    });
    // Auftrag angenommen + eingereiht (Zustellung folgt, sobald das Ziel online
    // ist und sein Schlüssel gelernt wurde) — für den Nutzer „Anfrage gesendet".
    return { ok: true };
  }
  // 371c: KEIN Pubkey in der Outbox speichern — beim Wiederholen wird der live
  // gelernte Schlüssel frisch gelesen (er kann inzwischen da sein).
  const job: ContactOutboxItem = {
    kind: "contact-request",
    targetDeviceId,
    targetDisplayName: resolveTargetName(targetDeviceId, from),
    ...(spaceId ? { spaceId } : {}),
    queuedAt: Date.now(),
    // 3301 (H4d): a profile's job keeps the key it was handed — its line has no
    // presence reason for the target, so nothing would teach it the key later.
    ...(from ? { fromIdentityId: from, ...(handedKey ? { recipientPublicKeyJwk: handedKey } : {}) } : {}),
  };
  // 4351k: the job stands before the request goes out (see `parkBeforeSend`).
  const parkedNow = parkBeforeSend(job);
  const r = await deliverShare("contact-request", identity, targetDeviceId, recipientPublicKeyJwk, true, spaceId);
  settleAfterSend(r, job, parkedNow);
  // 746 (B2): Wurde die Anfrage angenommen, aber der Empfänger war nicht live
  // erreichbar (`delivered:false` — App geschlossen), einen INHALTSFREIEN
  // Weckruf `kind:'contact'` schicken, damit seine Hülle „Neue Kontakt-Anfrage"
  // zeigt und die App online kommt (die Anfrage selbst reist P2P über die
  // Server-Live-only-Zustellung bzw. beim Reconnect nach).
  // 1377f: auch ohne Auskunft (`null`) — dann weiß der Absender nicht, ob das
  // Ziel da ist. Damit ein Ziel, das nicht antwortet, nicht bei jedem eigenen
  // Verbinden angeklingelt wird, höchstens einmal am Tag je Auftrag.
  if (r.ok && r.delivered !== true && claimContactOutboxWake("contact-request", targetDeviceId, Date.now(), from)) {
    void sendWakeup(identity.deviceId, getSigningKey(identity), targetDeviceId, identity.publicKeyJwk, 'contact');
  }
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
  recName: ShareableName;
  /** 1377f: öffentlicher Identitäts-Schlüssel der empfohlenen Person. Der
   *  Empfänger kann seine Anfrage nur damit versiegeln — der Server gibt ihn
   *  ohne Grund (Verzeichnis, Haus, …) nicht mehr aus der Momentaufnahme her.
   *  Selbst-zertifizierend: der Empfänger rechnet nach, dass er zu `recId`
   *  passt. Ältere Empfehlungen haben ihn nicht. */
  recKey?: JsonWebKey;
  /** Public AL-ID of the recommended person, if the recommender has it —
   *  shown under the name in the receiver's dialog. Display only. */
  recAlId?: string;
}

/** 1377f: Der Schlüssel der empfohlenen Person, wie der Empfehlende ihn hat. */
function recommendedKey(recommended: { deviceId: string; publicKeyJwk?: JsonWebKey | null }): JsonWebKey | null {
  return recommended.publicKeyJwk
    ?? loadContacts().find((c) => c.deviceId === recommended.deviceId)?.publicKeyJwk
    ?? getLearnedIdentityKey(recommended.deviceId)
    ?? null;
}

/**
 * Kontakt-Empfehlung (343b „Teilen" — Weg A): Der Empfehlende (`identity`)
 * tippt dem Ziel `targetDeviceId` die Kontaktkarte `recommended` an. Anders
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
 * 2943 (H LOW 10): Steht der Ziel-Kontakt (sehr selten) lokal nicht mit
 * Public-Key bereit, gibt es KEINEN Klartext-Weg mehr — die Empfehlung bleibt
 * im Auftrag (Outbox) liegen und wird später versiegelt zugestellt.
 */
export async function sendContactShare(
  identity: UserIdentity | null,
  targetDeviceId: string,
  recommended: { deviceId: string; displayName: ShareableName; publicKeyJwk?: JsonWebKey | null },
  fromOutbox = false,
): Promise<boolean> {
  if (!identity) return false;
  // 2943: ein ausdrückliches Senden (nicht der Drain) beginnt eine neue Frist.
  if (!fromOutbox) restartContactOutboxTries("contact-share", targetDeviceId);
  // 2943 C6: a locked child recommends nobody (same rule as the hidden button).
  if (isChildLocked()) return false;
  const timestamp = Date.now();
  const signature = await signOwnership("contact-share", identity, targetDeviceId, timestamp);
  if (!signature) return false;
  const url = `${location.protocol}//${location.host}/contact-share/${encodeURIComponent(targetDeviceId)}`;

  const recKey = recommendedKey(recommended);
  // 371c: Auftrag für die Outbox-Abrechnung (delivered:false → Wiederholung).
  const outboxItem: ContactOutboxItem = {
    kind: "contact-share",
    targetDeviceId,
    targetDisplayName: resolveTargetName(targetDeviceId),
    recommended: { deviceId: recommended.deviceId, displayName: recommended.displayName, publicKeyJwk: recKey },
    queuedAt: Date.now(),
  };

  // Empfänger-Pubkey aus dem lokalen Kontaktspeicher (Ziel ist ein eigener Kontakt).
  // 4351k: the job stands before anything goes out (see `parkBeforeSend`).
  const parkedNow = parkBeforeSend(outboxItem);
  const target = loadContacts().find((c) => c.deviceId === targetDeviceId);
  if (target?.publicKeyJwk) {
    try {
      // Server-sichtbarer Payload OHNE Namen: nur Arego-ID + Pubkey (für die
      // Eigentümer-/Signaturprüfung), displayName geleert, AL-ID entfernt.
      const full = createSharePayload(identity, 24 * 60 * 60 * 1000);
      const publicPayload = { ...full, displayName: "" };
      delete publicPayload.al_id;
      const recAlId = loadContacts().find((c) => c.deviceId === recommended.deviceId)?.alId?.trim();
      const sealedContent: ContactShareSealed = {
        // 2943 (Audit K MED 2): mein Name nur, wenn das Ziel ihn sehen darf.
        fromDisplayName: profileFieldsVisibleTo({ kind: "contact", deviceId: targetDeviceId }).has("personal") ? identity.displayName : "",
        recId: recommended.deviceId,
        recName: recommended.displayName,
        ...(recKey ? { recKey } : {}),
        ...(recAlId ? { recAlId } : {}),
      };
      const sealed = await encryptStringForRecipient(
        targetDeviceId,
        target.publicKeyJwk,
        JSON.stringify(sealedContent),
      );
      const body = JSON.stringify({
        payload: encodePayload(publicPayload),
        sealed,
        signature,
        timestamp,
      });
      const result = await postCounted("contact-share", url, body);
      settleAfterSend(result, outboxItem, parkedNow);
      return result.ok;
    } catch {
      /* Verschlüsselung fehlgeschlagen → unten: Auftrag bleibt offen. */
    }
  }

  // 2943 (H LOW 10): no plaintext fallback any more. It sent MY name and the
  // recommended person's name and key in clear to the server, although the
  // sealed path above exists. Without the target's key (or on a crypto error)
  // the recommendation stays queued in the outbox (status 0 → retried) instead.
  const result: PostResult = { ok: false, status: 0, error: null, delivered: null };
  reconcileOutbox(result, outboxItem);
  return false;
}

/**
 * 371c — Einen einzelnen Outbox-Auftrag erneut zustellen, über die öffentliche
 * Sende-Funktion (damit Neu-Signatur (306) UND der Outbox-Abgleich automatisch
 * laufen: live zugestellt → Eintrag entfernt, weiter offline → bleibt drin).
 */
async function redeliverOutboxItem(page: UserIdentity, item: ContactOutboxItem): Promise<void> {
  // 3301 (H4d): a profile's job goes out as that profile, or not at all.
  const identity = senderOf(item, page);
  if (!identity) return;
  try {
    if (item.kind === "sym-pairing") {
      // 448bw: activeRetry=false — der Drain iteriert selbst über die Aufträge
      // und läuft erneut beim nächsten (Re-)Auth/Presence; kein geschachtelter
      // 22-s-Hintergrund-Loop pro Drain-Durchlauf.
      await sendSymPairing(identity, item.targetDeviceId, item.recipientPublicKeyJwk ?? null, false);
    } else if (item.kind === "contact-request") {
      await sendContactRequest(identity, item.targetDeviceId, {
        fromOutbox: true,
        ...(item.fromIdentityId && item.recipientPublicKeyJwk ? { recipientPublicKeyJwk: item.recipientPublicKeyJwk } : {}),
      });
    } else if (item.kind === "contact-share" && item.recommended) {
      await sendContactShare(identity, item.targetDeviceId, item.recommended, true);
    }
  } catch {
    /* nächster Versuch via Presence-Weckruf oder Mount-Drain */
  }
}

/**
 * 3711: a contact request the person JUST sent that only waited for the
 * target's key. Queuing it asks the server for that key (outbox change →
 * `update_presence`), and the answer comes within a second — it still belongs
 * to the person's own send, so a touch account delivers it then too. The 456
 * leak is not opened: since 2943 the key comes whether the target is online or
 * not, and a target that only turns up after this window waits for the next
 * own connect as before. Without this every first request from a passkey
 * account to someone new lay until the next app start (found on the Android
 * test devices kind ↔ elternteil2, 3711; the Keystore signs silently since 3712
 * and takes the software path below).
 */
export const ASKED_FOR_KEY_MS = 60_000;
const askedForKeyAt = new Map<string, number>();

function takeAskedForKey(targetDeviceId: string, now: number): boolean {
  const at = askedForKeyAt.get(targetDeviceId);
  if (at === undefined) return false;
  if (now - at >= ASKED_FOR_KEY_MS) { askedForKeyAt.delete(targetDeviceId); return false; }
  // An answer without the key leaves the mark for the next one.
  if (!getLearnedIdentityKey(targetDeviceId)) return false;
  askedForKeyAt.delete(targetDeviceId);
  return true;
}

/**
 * 371c / 456 — Ein Outbox-Ziel ist online geworden (Presence-Weckruf).
 * Wiederholung auslösen, abhängig von der Schlüssel-Art:
 *  - Software-Schlüssel (jwk): signieren touch-frei → automatische Zustellung
 *    still im Hintergrund.
 *    3712: the Android Keystore too — its key signs without a prompt.
 *  - Passkey/WebAuthn (Touch-Konten): NICHTS tun. Jede
 *    Signatur kostet einen Fingerabdruck-/Gesichts-Touch; würden wir den durch
 *    das Online-Gehen des Ziels auslösen (egal ob direkt oder über eine
 *    Hinweis-Karte), verriete schon das Erscheinen der Biometrie-Abfrage dem
 *    Absender, dass die Gegenseite gerade da ist — der Präsenz-Leak, den die
 *    Stealth-Linie (454cv) ausschließt. Der Auftrag bleibt darum liegen und
 *    wird beim nächsten App-Start/Wieder-Anmelden mit-zugestellt
 *    (`flushContactOutbox`) — in einem vom Nutzer SELBST ausgelösten Moment.
 *    3711: except the request just sent, whose key this is the answer to
 *    (`ASKED_FOR_KEY_MS`).
 */
export function onContactTargetOnline(identity: UserIdentity | null, targetDeviceId: string, now = Date.now()): void {
  if (!identity) return;
  const touch = requiresTouchToSign(identity);
  if (touch && !takeAskedForKey(targetDeviceId, now)) return;
  // 1874: nur was noch versucht wird. Ein abgelaufener Auftrag liegt da und
  // geht nicht mehr hinaus, auch wenn das Ziel gerade online geht.
  // 3301 (H4d): the page's line saw the page's target — its jobs, not a profile's.
  const items = JSON.parse(peopleAsk<string>("outbox", { q: "online", target: targetDeviceId, now, touch })) as ContactOutboxItem[];
  if (items.length === 0) return;
  void (async () => {
    for (const item of items) await redeliverOutboxItem(identity, item);
  })();
}

/**
 * 371c / 456 — Beim App-Start / Inbox-Reconnect alle eingereihten Aufträge
 * einmal best-effort abarbeiten (Drain). Gilt für ALLE Konten:
 *  - Software-Schlüssel-Konten signieren dabei touch-frei.
 *  - Touch-Konten (Passkey) lösen hier den einen Fingerabdruck-/
 *    Gesichts-Touch aus — bewusst in dem vom Nutzer selbst angestoßenen Moment
 *    (App öffnen / Wieder-Anmelden), NICHT durch das Online-Gehen des Ziels
 *    (kein Präsenz-Leak, 456). Aufträge an offline Ziele bleiben eingereiht und
 *    werden beim nächsten App-Start erneut versucht.
 */
export function flushContactOutbox(identity: UserIdentity | null, now = Date.now()): void {
  if (!identity) return;
  // 1874: zuerst bekommen Bestands-Aufträge ihre Frist (**S15**) — vor 1874
  // trug keiner eine, und ohne diesen Nachtrag liefe ihre nie ab.
  setContactOutboxDeadlines(undefined, undefined, now);
  // 1377f/1874: dann die abgelaufenen einmal melden. Sie gehen nicht mehr raus
  // und bleiben trotzdem liegen.
  expireContactOutbox(now);
  // 1377f: Ein Auftrag, auf den der Server zuletzt KEINE Auskunft gab, geht
  // höchstens einmal am Tag wieder hinaus. Bei jedem Verbinden hieße: eine
  // abgelehnte Anfrage käme beim Empfänger immer wieder an (Befund des
  // Prüf-Helfers zu 1377f), und ein Touch-Konto müsste jedes Mal den Finger
  // auflegen. Mit Grund (`false`) bleibt es beim alten Takt.
  // 1874: `laufendeContactOutbox` statt `loadContactOutbox` — was abgelaufen
  // ist, geht nicht mehr hinaus. Es liegt weiter da und kann erneut gesendet
  // werden; ein erneutes Senden beginnt eine neue Frist (**S2**).
  //
  // A contact request from a software-key account is exempt and goes out at
  // every own connect. Without a reason for the pair (a request from a
  // recommendation, or from a house list while the target does not have the
  // house open) the server gives no presence either, so this drain is the ONLY
  // retry such a request has; with the daily gate a target that came back an
  // hour later got nothing until the next day (checklist 4:P18). Both grounds
  // of the gate no longer hold for it: the receiver passes a declined request
  // over silently and a request that already waits without a second notice
  // (`showContactRequest` in `use-inbox-listener.ts`), and re-signing costs a
  // software key no touch. A touch account keeps the daily gate (456).
  const touch = requiresTouchToSign(identity);
  // 2955bw: the reverse leg of a pairing (`sym-pairing`) likewise. Right
  // after a short code is redeemed the server knows no reason for the pair and
  // answers `null`; parked for a day, a leg that missed the code owner's line
  // in its ~22 s burst never arrived (one pairing in four or five). The owner
  // overwrites a repeated pairing (`saveContact`), and the job ends as soon as
  // the owner answers or turns up in the pair room (`onPairingAnswered`,
  // `onPairPeerPresent`).
  // 3882b: which jobs go is the core's rule (`people/outbox.rs`, query `drain`).
  const items = JSON.parse(peopleAsk<string>("outbox", { q: "drain", now, touch })) as ContactOutboxItem[];
  clearHeldDrain();
  if (items.length === 0) return;
  void drainCapped(identity, items);
}

/**
 * The drain sends at most as many posts per endpoint as the rolling minute
 * allows (`postBudget`, the count the timed resend uses) — the server answers
 * more than 10 per minute and sender with 429. What does not fit is held: a
 * contact request of a software-key account goes with the timed resend; the
 * rest goes again here once the minute has room. A touch account keeps its rest
 * for its next own connect — a timer must never ask for a fingerprint (456).
 * The held rest ends with the session (`stopContactRequestResends`) and is
 * replaced by the next drain.
 */
async function drainCapped(identity: UserIdentity, items: readonly ContactOutboxItem[]): Promise<void> {
  const held: ContactOutboxItem[] = [];
  for (const item of items) {
    if (postBudget(pairingPosts[item.kind], Date.now()) <= 0) {
      held.push(item);
      continue;
    }
    await redeliverOutboxItem(identity, item);
  }
  if (requiresTouchToSign(identity)) return;
  const rest = held.filter((i) => i.kind !== "contact-request");
  if (rest.length === 0) return;
  const now = Date.now();
  const at = Math.min(...rest.map((i) => postSlotFreesAt(pairingPosts[i.kind], now)));
  clearHeldDrain();
  heldDrainTimer = setTimeout(() => {
    heldDrainTimer = null;
    // Signed out or another identity since: the session whose timed resend
    // runs for this identity is the one this belongs to.
    if (resendIdentity !== identity) return;
    // Only what is still being tried.
    const still = laufendeContactOutbox().filter((i) => rest.some((h) => h.kind === i.kind && contactOutboxJobKey(h) === contactOutboxJobKey(i)));
    if (still.length) void drainCapped(identity, still);
  }, Math.max(1000, at - now));
}

let heldDrainTimer: ReturnType<typeof setTimeout> | null = null;

function clearHeldDrain(): void {
  if (heldDrainTimer !== null) clearTimeout(heldDrainTimer);
  heldDrainTimer = null;
}

/** Times of this device's posts per endpoint in the last minute — the drain and
 *  the timed resend count them against the server's rate
 *  (`contact-request-resend.ts`). Each endpoint has its own limiter there. */
const pairingPosts: Record<PairingKind, number[]> = {
  "sym-pairing": [],
  "contact-request": [],
  "contact-share": [],
};

/** Every post to a rate-limited pairing endpoint goes through here, so it is counted. */
function postCounted(kind: PairingKind, url: string, body: string): Promise<PostResult> {
  const now = Date.now();
  const posts = pairingPosts[kind];
  while (posts.length && posts[0] <= now - 60_000) posts.shift();
  posts.push(now);
  return postWithRetry(url, body);
}

/** Tests only: forget the counted posts. */
export function resetPairingPostsForTests(): void {
  for (const k of Object.keys(pairingPosts) as PairingKind[]) pairingPosts[k].length = 0;
}

/** 2955bw: the kinds the timed resend carries — a contact request and the
 *  reverse leg of a pairing. Each keeps its own schedule and post budget. */
const RESENT_KINDS = ["contact-request", "sym-pairing"] as const;
type ResentKind = typeof RESENT_KINDS[number];

let resendIdentity: UserIdentity | null = null;
let resendTrack: Record<ResentKind, Map<string, ResendTrack>> = { "contact-request": new Map(), "sym-pairing": new Map() };
let resendTimer: ReturnType<typeof setTimeout> | null = null;
let resendBusy = false;
/** A tick asked for while another one was posting — run it once that ends. */
let resendRerun = false;

function armContactRequestResends(delayMs: number): void {
  if (resendTimer !== null) clearTimeout(resendTimer);
  resendTimer = setTimeout(() => { resendTimer = null; void tickContactRequestResends(); }, Math.max(1000, delayMs));
}

async function tickContactRequestResends(): Promise<void> {
  const identity = resendIdentity;
  if (!identity) return;
  if (resendBusy) {
    // A restart (new identity object) or an outbox change while a slow post is
    // under way: the running tick may bail out on the identity check and arm
    // nothing, so the asked-for tick runs right after it instead of never.
    resendRerun = true;
    return;
  }
  // Offline: nothing would arrive, and a failed post only costs. Look again
  // later without moving the schedule on.
  if (typeof navigator !== "undefined" && navigator.onLine === false) {
    armContactRequestResends(30_000);
    return;
  }
  const now = Date.now();
  let wakeAt: number | null = null;
  resendBusy = true;
  try {
    for (const kind of RESENT_KINDS) {
      const pending = laufendeContactOutbox(now).filter((i) => i.kind === kind);
      // 3301 (H4d): planned per job — a profile's job to the same target is its own.
      const plan = planContactRequestResends(pending.map(contactOutboxJobKey), resendTrack[kind], now, pairingPosts[kind]);
      resendTrack[kind] = plan.track;
      for (const target of plan.due) {
        if (resendIdentity !== identity) return;
        const item = laufendeContactOutbox().find((i) => i.kind === kind && contactOutboxJobKey(i) === target);
        if (item) await redeliverOutboxItem(identity, item);
      }
      if (plan.wakeAt !== null) wakeAt = wakeAt === null ? plan.wakeAt : Math.min(wakeAt, plan.wakeAt);
    }
  } finally {
    resendBusy = false;
    if (resendRerun) {
      resendRerun = false;
      setTimeout(() => { void tickContactRequestResends(); }, 0);
    }
  }
  if (resendIdentity !== identity) return;
  if (wakeAt !== null) armContactRequestResends(wakeAt - Date.now());
}

function onResendOutboxChanged(): void {
  // A new request joins the schedule at its first step; a removed one leaves it.
  void tickContactRequestResends();
}

/**
 * Timed resend of unanswered contact requests — and, since 2955bw, of the
 * reverse leg of a pairing — while the app is open; the schedule is in
 * `contact-request-resend.ts`. Started at every own connect,
 * right after the drain (`flushContactOutbox`), which counts as the first try;
 * a restart begins the backoff anew. Software-key accounts only: a touch
 * account signs with a fingerprint, and a timer must never ask for one (456) —
 * it keeps the drain at its own connect.
 */
export function startContactRequestResends(identity: UserIdentity | null): void {
  stopContactRequestResends();
  if (!identity || requiresTouchToSign(identity)) return;
  resendIdentity = identity;
  try {
    window.addEventListener(CONTACT_OUTBOX_CHANGED, onResendOutboxChanged);
  } catch {
    /* kein window (Test) */
  }
  void tickContactRequestResends();
}

/** Ends the timed resend (sign-out, identity change). */
export function stopContactRequestResends(): void {
  resendIdentity = null;
  resendRerun = false;
  resendTrack = { "contact-request": new Map(), "sym-pairing": new Map() };
  if (resendTimer !== null) clearTimeout(resendTimer);
  resendTimer = null;
  try {
    window.removeEventListener(CONTACT_OUTBOX_CHANGED, onResendOutboxChanged);
  } catch {
    /* kein window (Test) */
  }
}

/**
 * 1377f — Das Ziel hat geantwortet: ein `sym_pairing` von ihm ist angekommen.
 * Er trägt es als Kontakt, also sind meine Kopplung an ihn und meine
 * Kontakt-Anfrage an ihn erledigt — ohne dass der Server je gesagt hätte, ob
 * sie ankamen. Das ist der eine Abschluss, den das Ziel selbst liefert.
 */
export function onPairingAnswered(peerDeviceId: string, fromIdentityId?: string): void {
  if (!peerDeviceId) return;
  // 3301 (H4d): the answer to a profile's job ends that job, not the page's.
  removeContactOutbox("sym-pairing", peerDeviceId, fromIdentityId);
  removeContactOutbox("contact-request", peerDeviceId, fromIdentityId);
}

/**
 * 1377f — Das Ziel sitzt im Paar-Raum mit mir. Dort sitzt es nur, wenn SEINE
 * App mich als Chat hat (der Server lässt nur die zwei im Namen genannten und
 * nachgewiesenen Geräte hinein): Kopplung und Anfrage an ihn sind damit
 * erledigt. Eine Empfehlung dagegen NICHT — dass es mich als Kontakt hat, sagt
 * nichts darüber, ob meine Empfehlung ankam. Sie geht darum jetzt neu hinaus:
 * mit dem Paar-Raum hat der Server einen Grund und sagt die Zustellung ehrlich.
 */
export function onPairPeerPresent(identity: UserIdentity | null, peerDeviceId: string): void {
  if (!identity || !peerDeviceId) return;
  const items = getContactOutboxForTarget(peerDeviceId);
  if (items.length === 0) return;
  removeContactOutbox("sym-pairing", peerDeviceId);
  removeContactOutbox("contact-request", peerDeviceId);
  if (requiresTouchToSign(identity)) return; // 456: kein Antippen, das die Gegenseite auslöst
  const shares = items.filter((i) => i.kind === "contact-share");
  if (shares.length === 0) return;
  void (async () => {
    for (const item of shares) await redeliverOutboxItem(identity, item);
  })();
}

/**
 * 1377f/1874 — Aufträge, deren Frist abgelaufen ist, EINMAL melden
 * (`CONTACT_OUTBOX_EXPIRED`). Der Eintrag bleibt liegen: es endet das
 * Versuchen, nicht der Auftrag (**P16**). Still weiterprobieren wäre ein leises
 * Ja, stilles Verschwinden wäre ein leises „zugestellt" — die App sagt dem
 * Menschen, was nicht angekommen ist (**P14**).
 */
export function expireContactOutbox(now = Date.now()): ContactOutboxItem[] { // test seam (2943l)
  const expired = noteEndedContactOutbox(now);
  if (expired.length) {
    try {
      window.dispatchEvent(new CustomEvent(CONTACT_OUTBOX_EXPIRED, { detail: expired }));
    } catch {
      /* kein window (Test) */
    }
  }
  return expired;
}
