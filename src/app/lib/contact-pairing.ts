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

import { logDiag, shortId } from "@/app/lib/diagnostics";
import type { ShareableName } from "@/app/lib/shareable-name";
import { noteReleaseAnswer, releaseAnswerHere } from "@/app/lib/release-answer";
import { UserIdentity, getSigningKey, requiresTouchToSign } from "@/app/auth/identity";
import { signData } from "@/app/auth/crypto";
import { createSharePayload, encodePayload, serverVisiblePayload, sentPayloadTtl, ContactSharePayload } from "@/app/auth/share";
import { contactRemovedAt, loadContacts } from "@/app/auth/contacts";
import { profileFieldsVisibleTo } from "@/app/lib/shared-contact-profiles";
import { encryptStringForRecipient } from "@/app/lib/cross-owner-crypto";
import { getLearnedIdentityKey, getLearnedSealCert, getSealingKey, isKeySelfCertifying, learnSealCert } from "@/app/lib/learned-identity-keys";
import { getOwnSealCert, type SealCert } from "@/app/lib/device-seal-key";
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
import { isMyGuardianDevice } from "@/app/lib/share-consent";
import type { LocalSignalBundle } from "@/app/lib/signal/key-manager";
import { type PairingEvidence, hasAskedContact, noteAskedContact, noteAskRefused, pairingProof, redeemedPairingKeyFor } from "@/app/lib/pairing-offers";
import { furtherIdentityOfDevice, readIdentityKeys } from "@/app/lib/identities/keys";
import { ownIdentityForDevice } from "@/app/lib/identities/haus-identity";
import { findIdentityContact, identityContactRemovedAt } from "@/app/lib/identities/identity-contacts";
import { loadSpaces, type SpaceMember } from "@/app/lib/spaces-domain";
import { isMemberOfAnyGroup } from "@/app/lib/menschen-group-members";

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

/** 4458y: the send rules are the core's (people part `pairing`, `core/src/cards/people/pairing.rs`). */
function pairingAsk<T>(question: Record<string, unknown>): T {
  return peopleAsk<T>("pairing", question);
}

/** The payload's lifetime, the asked-for-key window (3711), the waits and the resent kinds — the core's. */
function pairingTables(): {
  payloadTtl: number; askedForKeyMs: number; backoffMs: number[]; symGapsMs: number[];
  resentKinds: ResentKind[]; offlineLookMs: number; timerFloorMs: number; answerEnds: ContactOutboxItem["kind"][];
} {
  return pairingAsk({ q: "tables" });
}

/**
 * 454k — Die geprüfte Linie schon beim Kontakt-Herstellen aufbauen.
 *
 * Prüft das im Pairing-Payload mitgereiste signierte Bundle der Gegenseite
 * (QR / Kurzcode / Sym-Pairing / angenommene Kontakt-Anfrage / Familien-Verknüpfung)
 * gegen ihre Arego-ID — `verifyPeerBundle` rechnet Fingerabdruck(publicKeyJwk) ===
 * deviceId UND prüft die Konto-Signatur über das Bundle — und legt es im
 * `peer-bundle-store` ab. Danach öffnen beide Seiten ihre Olm-Sitzung aus genau
 * diesem gelernten Bundle (`startWebRTC` → `chooseOlm`, 3534g), sodass der
 * erste Chat UND Anruf ab Sekunde 1 über die geprüfte, ID-gebundene Linie
 * laufen; der schwache ECDH-Pfad wird nie gebraucht.
 *
 * Rein lokale Rechnung: das Bundle ist self-zertifizierend, der Server reicht es
 * nur durch und kann es nicht fälschen — die Gegenseite muss NICHT online sein.
 * Fehlt das Bundle (Alt-Client / Konto konnte nicht signieren) oder scheitert die
 * Prüfung, wird NICHTS gespeichert: dann bleibt die Linie die SICHTBARE Ausnahme
 * (454g zeigt den Verschlüsselungs-Status beim Chat/Anruf, Kind-Konten fail-closed)
 * — kein stiller Rückfall auf eine ungeprüfte Linie.
 *
 * Liefert true nur, wenn ein Bundle geprüft UND gespeichert wurde. Der
 * Bundle-Code wird bewusst erst hier (dynamischer Import) gezogen, damit die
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
// 4458y/z: the gaps (1.5/2.5/5/7/6 s) and the post backoff are the core's (`pairing.rs`, `tables`).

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
async function postWithRetry(url: string, body: string, onSealCert?: (cert: unknown) => void): Promise<PostResult> {
  // 4458z: what an answer means and how long to wait before the next try is
  // the core's (`postAnswer`): a 2xx ends it, a 4xx ends it without retry, a
  // 5xx or no answer tries again, three times.
  let last = 0;
  for (let attempt = 0; ; attempt++) {
    let status: number | null = null;
    let delivered: unknown = null;
    let error: unknown = null;
    try {
      const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body });
      status = res.status;
      if (res.ok || (res.status >= 400 && res.status < 500)) {
        try {
          const j = await res.json();
          if (j && typeof j === "object") { delivered = (j as { delivered?: unknown }).delivered ?? null; error = (j as { error?: unknown }).error ?? null; }
          if (res.status === 409 && error === "seal_key") onSealCert?.((j as { sealCert?: unknown }).sealCert);
        } catch {
          /* kein/leerer JSON-Body — nichts zu lesen */
        }
      }
    } catch {
      /* Netz-Fehler — retry */
    }
    const step = pairingAsk<{ result?: PostResult; wait?: number; last?: number }>({ q: "postAnswer", attempt, status, delivered, error, last });
    if (step.result) return step.result;
    last = step.last ?? last;
    await new Promise((r) => setTimeout(r, step.wait));
  }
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
  /** 4936ax: the heal mark (see {@link sendHealAsk}) — sealed, the server never sees it. */
  healAsk = false,
  /** 6805: my seal certificate — what the answer to me is sealed to (`seal_cert`). */
  sealCert: SealCert | null = null,
): Promise<string> {
  let content = pairingAsk<string>({ q: "sealName", payload: JSON.stringify(full), proof: proof ?? null });
  if (healAsk || sealCert) {
    content = JSON.stringify({
      ...(JSON.parse(content) as Record<string, unknown>),
      ...(healAsk ? { heal_ask: true } : {}),
      ...(sealCert ? { seal_cert: sealCert } : {}),
    });
  }
  return encryptStringForRecipient(targetDeviceId, recipientPublicKeyJwk, content);
}

/** Server-sichtbarer Payload OHNE Namen: nur Arego-ID + Pubkey (Signatur-/
 *  Eigentümer-Prüfung). displayName geleert, AL-ID entfernt. */
function strippedPayload(full: ContactSharePayload): ContactSharePayload {
  return serverVisiblePayload(full);
}

/** What the server takes of a pairing or request: the sealed part (a longer one is dropped) and the whole body. */
const SEALED_MAX = 4096;
const BODY_MAX = 8192;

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
  /** 4936ax: a pairing that only asks a contact who still holds me to answer (`sendHealAsk`). */
  healAsk = false,
): Promise<PostResult> {
  if (!identity) return { ok: false, status: 0, error: null, delivered: null };
  const full = createSharePayload(identity, sentPayloadTtl());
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
  const plan = pairingAsk<{ lookContact: boolean; proof: boolean }>({ q: "deliver", kind, hasKey: !!recipientPublicKeyJwk });
  if (plan.lookContact) {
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
      const pairingKey = plan.proof ? redeemedPairingKeyFor(targetDeviceId) : null;
      const proof = pairingKey ? await pairingProof(pairingKey, identity.deviceId, targetDeviceId) : null;
      const recipientKey = recipientPublicKeyJwk;
      // 6805: where my identity key opens no seal (hardware, passkey), the
      // certificate of the key that does travels sealed beside my name: the
      // answer comes back at once, before any presence, and its name would be
      // unreadable here. Only the page's own identity has one.
      const ownCert = fromOf(identity) ? null : getOwnSealCert();
      const bodyWith = async (cert: SealCert | null, sealKey?: string) => {
        const sealed = await sealOwnName(full, targetDeviceId, recipientKey, proof, healAsk && kind === "sym-pairing", cert);
        const body = JSON.stringify({
          payload: encodePayload(strippedPayload(full)),
          sealed,
          signature,
          timestamp,
          ...(spaceId ? { space_id: spaceId } : {}),
          ...(sealKey ? { seal_key: sealKey } : {}),
        });
        return { body, fits: sealed.length <= SEALED_MAX && body.length <= BODY_MAX };
      };
      const bodyFor = async (sealKey?: string) => {
        // An account-form certificate can be long; my name must arrive either way.
        const whole = await bodyWith(ownCert, sealKey);
        return whole.fits || !ownCert ? whole.body : (await bodyWith(null, sealKey)).body;
      };
      // 6660bn: a request out of a house names the key it is sealed to. If the
      // target opens with another one (its seal key), the server delivers
      // nothing and hands me the target's certificate: checked and learned
      // here, sealed anew, posted once more. The second post names no key, so
      // a certificate that does not hold cannot keep the request back.
      let cert: unknown = null;
      const named = kind === "contact-request" && spaceId ? getSealingKey(targetDeviceId, recipientKey).x : undefined;
      const first = await postCounted(kind, targetDeviceId, url, await bodyFor(named), (c) => { cert = c; });
      if (first.status !== 409 || first.error !== "seal_key") return first;
      const learned = await learnSealCert(targetDeviceId, recipientKey, cert).catch(() => false);
      logDiag("delivery", "request sealed anew", `to=${shortId(targetDeviceId)} cert=${learned ? 1 : 0}`);
      return await postCounted(kind, targetDeviceId, url, await bodyFor());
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
// 4458z: the final-refusal rule is used inside the core (`outbox.rs`
// `final_rejection`, through `symRetry` and `settle`).

/**
 * 4351k: what the core's `reconcile` does with an attempt's result (the same
 * rule as `people/outbox.rs`): `end` — a final refusal or a live hand-off;
 * `keep` — queued (rate full, the target away, no information, no network);
 * `none` — neither (a server error the job was never kept for).
 */
export function reconcileOutcome(result: Pick<PostResult, "ok" | "status" | "delivered">): "end" | "keep" | "none" {
  return settleOf(result, false).outcome;
}

/** 4458z: the outcome (`people/outbox.rs`, one rule with `reconcile`) and whether a job parked for this post goes again. */
function settleOf(result: Pick<PostResult, "ok" | "status" | "delivered">, parked: boolean): { outcome: "end" | "keep" | "none"; remove: boolean } {
  return pairingAsk({ q: "settle", ok: result.ok, status: result.status, delivered: result.delivered ?? null, parked });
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
  if (settleOf(result, parkedNow).remove) removeContactOutbox(item.kind, item.targetDeviceId, item.fromIdentityId);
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
  for (const gap of pairingTables().symGapsMs) {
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
    // 4458z (core `symRetry`): handed live or finally refused → the job ends;
    // 429/408 are a „later" (2943) — it stays for the drain; else on in the window.
    const next = pairingAsk<"remove" | "stop" | "again">({ q: "symRetry", delivered: result.delivered, status: result.status });
    if (next === "remove") removeContactOutbox("sym-pairing", targetDeviceId, fromOf(identity));
    if (next !== "again") return;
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
  if (pairingAsk<{ restart: boolean }>({ q: "sym", active: activeRetry }).restart) restartContactOutboxTries("sym-pairing", targetDeviceId, Date.now(), from);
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
    const { retry } = pairingAsk<{ retry: boolean }>({
      q: "symAfter", active: activeRetry, ok: result.ok, delivered: result.delivered, touch: requiresTouchToSign(identity),
    });
    if (retry) {
      void retrySymPairingDelivery(identity, targetDeviceId, recipientPublicKeyJwk ?? null).catch(
        () => { /* best-effort — Outbox-Drain bleibt das Netz */ },
      );
    }
  }
  return result.ok;
}

/**
 * 4936ax (P244) — the heal ask beside a contact request. 5734 heals a
 * one-sided pair on the side that still holds me: it answers my request with
 * a pairing. But a request reaches it only through the server's switch
 * „Kontakt-Anfragen von Unbekannten" (4.30), off by default from 12 — and the
 * server cannot know that the target still holds me, so between two ordinary
 * adults the request was dropped and the pair never healed. A pairing is
 * always delivered (the server only flags whether a request would have passed,
 * 1859); this one carries a sealed mark `heal_ask`. The target acts on it only
 * if it still holds me with the same key — then it answers as 5734 does, with
 * its pairing, which connects here because I asked (`noteAskedContact`).
 * Anyone else drops it unseen: it is never shown as a request, so the switch
 * still keeps strangers out. Plain pairings carry no mark, so two sides that
 * hold each other never answer each other back and forth. Best-effort, no
 * outbox of its own: the request's outbox resends the request, and this with it.
 *
 * 6660 (rule 277): a target that stands in a group with me shows it as the
 * contact request it rides beside — its device answers that from its own
 * member lists (`sharesGroupWith`). The ask claims no group, so the server
 * learns none. `true` = handed over live.
 */
export async function sendHealAsk(
  identity: UserIdentity | null,
  targetDeviceId: string,
  recipientPublicKeyJwk: JsonWebKey,
): Promise<boolean> {
  try {
    const r = await deliverShare("sym-pairing", identity, targetDeviceId, recipientPublicKeyJwk, true, undefined, true);
    logDiag("delivery", "pairing heal ask sent", `to=${shortId(targetDeviceId)} ok=${r.ok ? 1 : 0} status=${r.status}`);
    return r.ok && r.delivered === true;
  } catch {
    logDiag("delivery", "pairing heal ask sent", `to=${shortId(targetDeviceId)} ok=0 threw`);
    return false;
  }
}

/**
 * 6660: a person released to this child who had asked it before gets the
 * pairing alone, no request. Whether it connected there tells the heal ask
 * behind it: they answer it only when they hold the child, which makes the
 * release „accepted". A running request carries its own. `true` = sent.
 */
export async function askWhetherReleasedHolds(identity: UserIdentity, targetDeviceId: string, key: JsonWebKey | null): Promise<boolean> {
  if (!key || releaseAnswerHere(targetDeviceId) !== "waiting") return false;
  if (laufendeContactOutbox().some((i) => i.kind === "contact-request" && i.targetDeviceId === targetDeviceId && !i.fromIdentityId)) return false;
  await sendHealAsk(identity, targetDeviceId, key);
  return true;
}

/**
 * What a heal ask that arrived does here (the core's `healAsk`): `answer` — I
 * still hold the sender; `connect` — it proves one of my codes; `request` —
 * the sender stands in a group with me (`group`, 6660); `drop` — else.
 * 6853: that I asked the sender myself is no reason to connect. The ask only
 * says „I have no contact with you"; taken as a yes, this side stored a
 * contact the other side never got.
 */
export function healAskOutcome(held: boolean, evidence: PairingEvidence, group = false): "answer" | "connect" | "request" | "drop" {
  return pairingAsk({ q: "healAsk", held, evidence, group });
}

/** Ergebnis einer Kontakt-Anfrage (343a/343c). `reason: "requests_disabled"`:
 *  the receiver switched requests on this way off (6660w) — nothing waits and
 *  nothing says „sent"; the caller shows `requestRefusalText` (contact-refusal.ts). */
export interface ContactRequestResult {
  ok: boolean;
  reason?: "requests_disabled" | "failed";
  /** The server's brake (429) held this one back; the outbox sends it again (`ok` while the job stands, 7008). */
  braked?: boolean;
}

/**
 * 6795: a house member's identity key as the house's member list carries it —
 * in the account's device proof (`memberDevices`), else beside the member's
 * pre-key bundle (`signalBundle`, 1291). The proof alone is not enough: many
 * members have none. Without this the request had to wait for the server to
 * hand the key over, which it does only while the target has the house open —
 * the request lay in the outbox while the row said „sent". The caller checks
 * the key against the target id before it seals.
 */
export function memberIdentityKey(member: Pick<SpaceMember, "memberDevices" | "signalBundle"> | null | undefined): JsonWebKey | null {
  return member?.memberDevices?.identityPublicKeyJwk ?? member?.signalBundle?.publicKeyJwk ?? null;
}

/** 6795: {@link memberIdentityKey} of `targetDeviceId` in the stored house `spaceId`. */
function houseMemberKey(spaceId: string | null | undefined, targetDeviceId: string): JsonWebKey | null {
  if (!spaceId) return null;
  return memberIdentityKey(loadSpaces().find((s) => s.id === spaceId)?.members?.find((m) => m.deviceId === targetDeviceId));
}

/** Kontakt-Anfrage (343a) — Empfänger entscheidet Ja / Nein / Blockieren.
 *  Has the receiver switched this way off (343c, 6660w), the server refuses
 *  with 403 `requests_disabled`, given back as `reason`: the asked note stops
 *  saying „sent" and no job stays. */
export function sendContactRequest(
  identity: UserIdentity | null,
  targetDeviceId: string,
  opts: ContactRequestOptions = {},
): Promise<ContactRequestResult> {
  // 6660: parking the job wakes every resend (timer, presence answer, pair
  // room) while the first post is still on its way — they are that same
  // request, not another one each.
  const key = `${identity?.deviceId ?? ""}|${targetDeviceId}`;
  const underWay = opts.fromOutbox ? requestsUnderWay.get(key) : undefined;
  if (underWay) return underWay;
  const run = postContactRequest(identity, targetDeviceId, opts).finally(() => {
    if (requestsUnderWay.get(key) === run) requestsUnderWay.delete(key);
  });
  requestsUnderWay.set(key, run);
  return run;
}
const requestsUnderWay = new Map<string, Promise<ContactRequestResult>>();

interface ContactRequestOptions {
  /** 1377f: `spaceId` — die Anfrage kommt aus der Mitglieder-Liste dieses
   *  Hauses; das Haus ist der Grund, den der Server prüfen kann. */
  spaceId?: string;
  fromOutbox?: boolean;
  /**
   * 3301 (H4d): the target's device key as the caller already holds it
   * (a Haus member's self-certifying key from the roster) — used when no key
   * was learned live. Checked here against the target id before it seals.
   */
  recipientPublicKeyJwk?: JsonWebKey | null;
}

async function postContactRequest(
  identity: UserIdentity | null,
  targetDeviceId: string,
  opts: ContactRequestOptions,
): Promise<ContactRequestResult> {
  if (!identity) return { ok: false, reason: "failed" };
  // 3301 (H4d): a profile asks AS itself — its own job, its own key.
  const from = fromOf(identity);
  // 374 (Punkt 2) / 3301 (H4d) / 3322b / 3347j: the keys that could seal it —
  // the one learned live (presence signal, self-certifying), the one the
  // caller handed, the saved contact's — the handed and the saved one each
  // checked against the target id here; which one seals is the core's.
  // 6795: a request out of a house takes the key from that house's member list
  // when the caller hands none — also when the outbox sends it again.
  const queuedSpace = getContactOutboxForTarget(targetDeviceId, from).find((i) => i.kind === "contact-request")?.spaceId ?? null;
  const offeredKey = opts.recipientPublicKeyJwk ?? houseMemberKey(opts.spaceId || queuedSpace, targetDeviceId);
  const handedKey = offeredKey && await isKeySelfCertifying(targetDeviceId, offeredKey) ? offeredKey : null;
  const storedKey = (from
    ? findIdentityContact(from, targetDeviceId)?.publicKeyJwk
    : loadContacts().find((c) => c.deviceId === targetDeviceId)?.publicKeyJwk) ?? null;
  const savedKey = storedKey && await isKeySelfCertifying(targetDeviceId, storedKey) ? storedKey : null;
  const learnedKey = getLearnedIdentityKey(targetDeviceId);
  // 4458y: the plan is the core's (`pairing.rs`, `request`): a deadline anew
  // unless the outbox sends it (2943); the unverified-account wall with the
  // guardian's exception (441i/478); the key; the house, else the queued
  // job's (1377f); queued without a key (374), a touch account's own send
  // marking that it asked for the key (3711).
  const plan = pairingAsk<{
    restart: boolean; refuse: boolean; ret?: ContactRequestResult; key?: "learned" | "handed" | "saved" | null;
    space?: string | null; queue?: boolean; askMark?: boolean; keepHanded?: boolean;
  }>({
    q: "request",
    fromOutbox: !!opts.fromOutbox,
    profile: !!from,
    unverified: isAccountUnverified(),
    approved: isContactVerwalterApproved(targetDeviceId),
    touch: requiresTouchToSign(identity),
    learned: !!learnedKey,
    handed: !!handedKey,
    saved: !!savedKey,
    space: opts.spaceId ?? null,
    queuedSpace,
  });
  if (plan.restart) restartContactOutboxTries("contact-request", targetDeviceId, Date.now(), from);
  if (plan.refuse) return plan.ret!;
  // 1859: noted before anything goes out — the target's answer (a pairing)
  // connects on this device only because this device asked (`pairing-offers.ts`).
  // 3301 (H4d): noted for the id that asks — a profile's answer is the profile's.
  noteAskedContact(targetDeviceId, Date.now(), from ? identity.deviceId : undefined);
  const recipientPublicKeyJwk = plan.key === "learned" ? learnedKey : plan.key === "handed" ? handedKey : plan.key === "saved" ? savedKey : null;
  const spaceId = plan.space ?? undefined;
  if (plan.queue || !recipientPublicKeyJwk) {
    // 3711: the outbox change below asks the server for this key — its answer
    // still belongs to this send (`onContactTargetOnline`).
    if (plan.askMark) askedForKeyAt.set(targetDeviceId, Date.now());
    addContactOutbox({
      kind: "contact-request",
      targetDeviceId,
      targetDisplayName: resolveTargetName(targetDeviceId, from),
      ...(spaceId ? { spaceId } : {}),
      queuedAt: Date.now(),
      ...(from ? { fromIdentityId: from } : {}),
    });
    // Queued (delivery follows once the target is there and its key learned) — „Anfrage gesendet".
    return plan.ret ?? { ok: true };
  }
  // 371c: no key in the outbox — a retry reads the learned key afresh. 3301
  // (H4d): a profile's job keeps the key it was handed (`keepHanded`).
  const job: ContactOutboxItem = {
    kind: "contact-request",
    targetDeviceId,
    targetDisplayName: resolveTargetName(targetDeviceId, from),
    ...(spaceId ? { spaceId } : {}),
    queuedAt: Date.now(),
    ...(from ? { fromIdentityId: from, ...(plan.keepHanded && handedKey ? { recipientPublicKeyJwk: handedKey } : {}) } : {}),
  };
  // 4351k: the job stands before the request goes out (see `parkBeforeSend`).
  const parkedNow = parkBeforeSend(job);
  const answer = await deliverShare("contact-request", identity, targetDeviceId, recipientPublicKeyJwk, true, spaceId);
  // 4936ax: the request may be dropped at the target's switch although the
  // target still holds me (a one-sided pair) — the heal ask reaches it anyway.
  // 6660: so does the request of a co-member; there the ask is the one that
  // surely arrives, and the job ends only once it was handed over too.
  const asked = sendHealAsk(identity, targetDeviceId, recipientPublicKeyJwk);
  const coMember = isMemberOfAnyGroup(targetDeviceId);
  let r = answer;
  if (answer.status === 403 && answer.error === "requests_disabled") {
    // 6660w: refused. A co-member's request arrives all the same, as the heal
    // ask — then it was sent, and the job stays until that one was handed over.
    if (coMember) r = { ok: true, status: 202, error: null, delivered: await asked };
    else noteAskRefused(targetDeviceId, Date.now(), from ? identity.deviceId : undefined);
  }
  // 6682: asked for a person a guardian released to this child — the guardian reads what came back.
  if (!from && (r.ok || r.status === 403)) noteReleaseAnswer(targetDeviceId, r.ok ? "waiting" : "off");
  const handed = r.delivered !== true || !coMember || await asked;
  settleAfterSend(handed ? r : { ...r, delivered: false }, job, parkedNow);
  // 746 (B2) / 1377f: taken but not handed live → a content-free wake, at most
  // once a day per job (the outbox's claim); the answer — sent, „takes no
  // requests" (343c) or failed — is the core's (`requestAfter`).
  const after = pairingAsk<{ wake: boolean; ret: ContactRequestResult }>({
    q: "requestAfter", ok: r.ok, status: r.status, error: r.error, delivered: r.delivered,
  });
  if (after.wake && claimContactOutboxWake("contact-request", targetDeviceId, Date.now(), from)) {
    void sendWakeup(identity.deviceId, getSigningKey(identity), targetDeviceId, identity.publicKeyJwk, 'contact');
  }
  if (r.status !== 429) return after.ret;
  // 7008: held back, not failed — the queued job sends it by itself. Told as
  // „failed", the person read „try again" about a request that was on its way.
  const queued = getContactOutboxForTarget(targetDeviceId, from).some((i) => i.kind === "contact-request");
  return queued ? { ok: true, braked: true } : { ...after.ret, braked: true };
}

/**
 * 6513 (card 4 4.29): did I ask `targetDeviceId` for contact, as `identity`?
 * True while this device still holds its asked note (the same note and
 * lifetime an answer from the target is judged by, `pairing-offers.ts`) or a
 * running contact-request job to the target stands in the outbox (also one
 * that travelled from a sibling device). The house member row reads it, so
 * „Kontaktanfrage gesendet" survives a reload. A request refused at the
 * switch is none (6660w); whether the person declined it is told nowhere (4.30).
 * 7075: what was asked before the contact was removed is over — it had been
 * answered. The removal's deletion note says when, and it travels, so a
 * removal on another own device counts here too.
 */
export function isContactRequestPending(identity: UserIdentity | null, targetDeviceId: string, now = Date.now()): boolean {
  if (!identity || !targetDeviceId) return false;
  const from = fromOf(identity);
  const removedAt = from ? identityContactRemovedAt(from, targetDeviceId) : contactRemovedAt(targetDeviceId);
  if (hasAskedContact(targetDeviceId, now, from ? identity.deviceId : undefined, removedAt)) return true;
  return laufendeContactOutbox(now).some((i) => i.kind === "contact-request" && i.targetDeviceId === targetDeviceId && (i.fromIdentityId ?? undefined) === from && i.queuedAt > removedAt);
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
  /** 6473n: the recommended person's seal cert as the recommender keeps it
   *  (beside `recKey` only). A device whose identity key cannot open a seal
   *  (the native app's hardware key) opens only with its seal key, and the
   *  server gives a stranger no cert — without it the receiver's request to
   *  that person cannot be read there („Unbekannt"). Verified again by the
   *  receiver against `recKey` before it is learned. */
  recSealCert?: unknown;
}

/** 1377f: Der Schlüssel der empfohlenen Person, wie der Empfehlende ihn hat. */
function recommendedKey(recommended: { deviceId: string; publicKeyJwk?: JsonWebKey | null }): JsonWebKey | null {
  const contact = loadContacts().find((c) => c.deviceId === recommended.deviceId)?.publicKeyJwk ?? null;
  const learned = getLearnedIdentityKey(recommended.deviceId);
  // 4458y: the order (handed, my contact's, learned) is the core's (`recKey`).
  const which = pairingAsk<"passed" | "contact" | "learned" | null>({
    q: "recKey", passed: recommended.publicKeyJwk != null, contact: contact != null, learned: learned != null,
  });
  return which === "passed" ? recommended.publicKeyJwk! : which === "contact" ? contact : which === "learned" ? learned : null;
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
  // 4458y (core `share`): a deadline anew unless the outbox sends it (2943);
  // a locked child recommends nobody (2943 C6, same rule as the hidden button).
  const plan = pairingAsk<{ restart: boolean; refuse: boolean }>({ q: "share", fromOutbox, locked: isChildLocked() });
  if (plan.restart) restartContactOutboxTries("contact-share", targetDeviceId);
  if (plan.refuse) return false;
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
      const full = createSharePayload(identity, sentPayloadTtl());
      const publicPayload = serverVisiblePayload(full);
      // 4458y (core `shareSealed`, a ContactShareSealed): my name only when
      // the target may see it (2943 K2), the AL-ID trimmed and only when there.
      const sealedContent = pairingAsk<string>({
        q: "shareSealed",
        personal: profileFieldsVisibleTo({ kind: "contact", deviceId: targetDeviceId }).has("personal"),
        name: JSON.stringify(identity.displayName),
        recId: recommended.deviceId,
        recName: JSON.stringify(recommended.displayName),
        recKey: JSON.stringify(recKey ?? null),
        recAlId: loadContacts().find((c) => c.deviceId === recommended.deviceId)?.alId ?? null,
        recSealCert: recKey ? JSON.stringify(getLearnedSealCert(recommended.deviceId, recKey)) : null,
      });
      const sealed = await encryptStringForRecipient(targetDeviceId, target.publicKeyJwk, sealedContent);
      const body = JSON.stringify({
        payload: encodePayload(publicPayload),
        sealed,
        signature,
        timestamp,
      });
      const result = await postCounted("contact-share", targetDeviceId, url, body);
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
  // 6660: the list was read before the jobs ahead of this one went out — ended meanwhile, it does not go again.
  if (!getContactOutboxForTarget(item.targetDeviceId, item.fromIdentityId).some((i) => i.kind === item.kind)) return;
  // 4458y: which path a job takes again is the core's (`redeliver`).
  const way = pairingAsk<{ path: "sym" | "request" | "share" | null; passKey: boolean }>({
    q: "redeliver", kind: item.kind, profile: !!item.fromIdentityId, hasKey: !!item.recipientPublicKeyJwk, hasRecommended: !!item.recommended,
  });
  try {
    if (way.path === "sym") {
      // 448bw: activeRetry=false — der Drain iteriert selbst über die Aufträge
      // und läuft erneut beim nächsten (Re-)Auth/Presence; kein geschachtelter
      // 22-s-Hintergrund-Loop pro Drain-Durchlauf.
      await sendSymPairing(identity, item.targetDeviceId, item.recipientPublicKeyJwk ?? null, false);
      if (!item.fromIdentityId) await askWhetherReleasedHolds(identity, item.targetDeviceId, item.recipientPublicKeyJwk ?? null);
    } else if (way.path === "request") {
      await sendContactRequest(identity, item.targetDeviceId, {
        fromOutbox: true,
        ...(way.passKey ? { recipientPublicKeyJwk: item.recipientPublicKeyJwk } : {}),
      });
    } else if (way.path === "share") {
      await sendContactShare(identity, item.targetDeviceId, item.recommended!, true);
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
export function askedForKeyMs(): number {
  return pairingTables().askedForKeyMs;
}
const askedForKeyAt = new Map<string, number>();

/** 4458y: whether the answer still belongs to the send (the window, a key in it) is the core's (`askedForKey`). */
function takeAskedForKey(targetDeviceId: string, now: number): boolean {
  const at = askedForKeyAt.get(targetDeviceId);
  const r = pairingAsk<{ take: boolean; drop: boolean }>({
    q: "askedForKey", at: at ?? null, now, learned: at !== undefined && !!getLearnedIdentityKey(targetDeviceId),
  });
  if (r.drop) askedForKeyAt.delete(targetDeviceId);
  return r.take;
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
  // 4458z (core `online`): a touch account only for the request just sent (3711, 456).
  if (!pairingAsk<boolean>({ q: "online", touch, taken: touch && takeAskedForKey(targetDeviceId, now) })) return;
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
  // 4458z (core `drainHeld`): a touch account keeps its rest (456); a held
  // contact request goes with the timed resend; the rest when the minute frees a slot.
  const now = Date.now();
  const plan = pairingAsk<{ rest: number[]; delayMs: number | null }>({
    q: "drainHeld", touch: requiresTouchToSign(identity), held: held.map((i) => i.kind),
    frees: held.map((i) => postSlotFreesAt(pairingPosts[i.kind], now)), now,
  });
  const rest = plan.rest.map((i) => held[i]);
  if (rest.length === 0 || plan.delayMs === null) return;
  clearHeldDrain();
  heldDrainTimer = setTimeout(() => {
    heldDrainTimer = null;
    // Signed out or another identity since: the session whose timed resend
    // runs for this identity is the one this belongs to.
    if (resendIdentity !== identity) return;
    // Only what is still being tried.
    const still = laufendeContactOutbox().filter((i) => rest.some((h) => h.kind === i.kind && contactOutboxJobKey(h) === contactOutboxJobKey(i)));
    if (still.length) void drainCapped(identity, still);
  }, plan.delayMs);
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
async function postCounted(kind: PairingKind, targetDeviceId: string, url: string, body: string, onSealCert?: (cert: unknown) => void): Promise<PostResult> {
  // 4458z (core `count`): the minute's posts after this one.
  pairingPosts[kind] = pairingAsk<number[]>({ q: "count", posts: pairingPosts[kind], now: Date.now() });
  const answer = await postWithRetry(url, body, onSealCert);
  for (const told of pairingPostObservers) told({ kind, targetDeviceId, status: answer.status });
  return answer;
}

/** 7008: one answered post to a pairing endpoint (`status` 0 = no answer at all). */
export interface PairingPostAnswer { kind: PairingKind; targetDeviceId: string; status: number }
const pairingPostObservers = new Set<(answer: PairingPostAnswer) => void>();

/** 7008: hears what the server answered to this device's own pairing posts; returns the remover. For the test devices. */
export function observePairingPosts(told: (answer: PairingPostAnswer) => void): () => void {
  pairingPostObservers.add(told);
  return () => { pairingPostObservers.delete(told); };
}

/** Tests only: forget the counted posts. */
export function resetPairingPostsForTests(): void {
  for (const k of Object.keys(pairingPosts) as PairingKind[]) pairingPosts[k].length = 0;
}

/** 2955bw: the kinds the timed resend carries — a contact request and the
 *  reverse leg of a pairing. Each keeps its own schedule and post budget. */
type ResentKind = "contact-request" | "sym-pairing";

let resendIdentity: UserIdentity | null = null;
let resendTrack: Record<ResentKind, Map<string, ResendTrack>> = { "contact-request": new Map(), "sym-pairing": new Map() };
let resendTimer: ReturnType<typeof setTimeout> | null = null;
let resendBusy = false;
/** A tick asked for while another one was posting — run it once that ends. */
let resendRerun = false;

function armContactRequestResends(delayMs: number): void {
  if (resendTimer !== null) clearTimeout(resendTimer);
  resendTimer = setTimeout(() => { resendTimer = null; void tickContactRequestResends(); }, Math.max(pairingTables().timerFloorMs, delayMs));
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
    armContactRequestResends(pairingTables().offlineLookMs);
    return;
  }
  const now = Date.now();
  let wakeAt: number | null = null;
  resendBusy = true;
  try {
    for (const kind of pairingTables().resentKinds) {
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
  // 4458z (core `resends`): a touch account has none — a timer never asks for a fingerprint (456).
  if (!identity || !pairingAsk<boolean>({ q: "resends", touch: requiresTouchToSign(identity) })) return;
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
  // 4458z: which jobs it ends is the core's (`answerEnds`).
  for (const kind of pairingTables().answerEnds) removeContactOutbox(kind, peerDeviceId, fromIdentityId);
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
  // 4458z (core `present`): the pairing and the request end; the
  // recommendations go again — not for a touch account (456).
  // 6660: a co-member sits there for the group's messages, contact or not — then
  // nothing ends, everything goes again. 6682: likewise a person released to this
  // child who has not said yes — their app keeps the room for a stranger's row too.
  const plan = pairingAsk<{ end: ContactOutboxItem["kind"][]; resend: number[] }>({
    q: "present", touch: requiresTouchToSign(identity), kinds: items.map((i) => i.kind), group: isMemberOfAnyGroup(peerDeviceId) || (releaseAnswerHere(peerDeviceId) ?? "accepted") !== "accepted",
  });
  for (const kind of plan.end) removeContactOutbox(kind, peerDeviceId);
  const again = plan.resend.map((i) => items[i]);
  if (again.length === 0) return;
  void (async () => {
    for (const item of again) await redeliverOutboxItem(identity, item);
  })();
}

/**
 * 5734 (card 4.9): may this device take a pairing (4.17) from `senderId`?
 * Everyone may, unless the account is a locked child (under 12): then only a
 * person the guardian approved, or a guardian itself — the approval stands
 * when only the contact entry went. `judgePairing` still decides after this.
 */
export function lockedChildTakesPairingFrom(senderId: string): boolean {
  if (!isChildLocked()) return true;
  if (!senderId) return false;
  return isContactVerwalterApproved(senderId) || isMyGuardianDevice(senderId);
}

/**
 * 5734 — the gap between two answers to requests from one known contact.
 * His app resends an unanswered request (once a day, and a test device every
 * ten minutes); one pairing an hour is enough to heal, and bounds what a
 * sender that keeps asking can make this device send.
 */
export const KNOWN_REQUEST_ANSWER_GAP_MS = 60 * 60_000;
const knownRequestAnsweredAt = new Map<string, number>();

/** 5734: two device keys are the same key (the public parts; order and extra members do not count). */
export function sameDeviceKey(a: JsonWebKey | null | undefined, b: JsonWebKey | null | undefined): boolean {
  if (!a || !b) return false;
  const pub = (k: JsonWebKey) => JSON.stringify([k.kty ?? null, k.crv ?? null, k.x ?? null, k.y ?? null, k.n ?? null, k.e ?? null]);
  return pub(a) === pub(b);
}

/**
 * 5734: may this device answer a request from a known contact now? `true`
 * claims the answer (the next one only after {@link KNOWN_REQUEST_ANSWER_GAP_MS});
 * per peer and per answering id (a profile answers as itself).
 */
export function claimKnownRequestAnswer(peerDeviceId: string, fromIdentityId?: string, now = Date.now()): boolean {
  if (!peerDeviceId) return false;
  const key = `${fromIdentityId ?? ""}|${peerDeviceId}`;
  const last = knownRequestAnsweredAt.get(key);
  if (last !== undefined && now - last < KNOWN_REQUEST_ANSWER_GAP_MS) return false;
  knownRequestAnsweredAt.set(key, now);
  return true;
}

/** Test seam: forget the claimed answers. */
export function resetKnownRequestAnswersForTests(): void {
  knownRequestAnsweredAt.clear();
}

/**
 * 5734 — A contact request from someone I already hold as a contact, with
 * the key I hold for him: the pair is one-sided. His app does not list me
 * any more (it asks), mine still lists him. Until 5734 the request was
 * dropped (437, meant for the echo after a fresh pairing) and the pair never
 * healed: he asked again every day, I never answered, nobody was told.
 *
 * Answered as an acceptance answers — a pairing back (4.17) — instead of
 * showing a request for someone who is already a contact. No loop: on his
 * side a pairing only stores me and ends his request (`onPairingAnswered`);
 * it sends nothing back. The 437 echo gets the same one pairing, which
 * changes nothing on the side that already holds me.
 */
export async function answerKnownContactRequest(
  identity: UserIdentity | null,
  peerDeviceId: string,
  peerKey: JsonWebKey,
  fromIdentityId?: string,
  now = Date.now(),
): Promise<boolean> {
  if (!identity || !claimKnownRequestAnswer(peerDeviceId, fromIdentityId, now)) return false;
  const sent = await sendSymPairing(identity, peerDeviceId, peerKey);
  if (sent && !fromIdentityId) noteReleaseAnswer(peerDeviceId, "accepted");
  return sent;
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
