/**
 * Aregoland — Kind→Verwalter-Bridge: Umschlag bauen und öffnen (Aufgabe 812)
 *
 * Gegenstück zu `guardian-settings-crypto.ts` (Rückweg Verwalter→Kind). Der
 * Hinweg reichte bisher Klartext durch den Server: Anzeigename des Fremden,
 * Nachrichten-Vorschau, Raum-Name, Cloud-Anbieter. Der Server las und kürzte sie
 * sogar selbst. EISERNE REGEL: er darf vermitteln, aber der Inhalt bleibt
 * verschlossen — hier ist er jetzt ein blinder Bote.
 *
 * Schema ist PWCv1 aus `cross-owner-crypto.ts`: ephemerales ECDH-P-256 → HKDF →
 * AES-GCM-256, an die Empfänger-Geräte-ID gebunden.
 *
 * Mehrere Empfänger: Der Server fächert die Bridge an ALLE interaktiven Geräte
 * des Verwalter-Menschen auf (`getLinkedDeviceIds`, gleicher EUDI-Anker), und ein
 * Kind kann zwei Verwalter haben. Jedes Gerät hat einen EIGENEN Geräteschlüssel,
 * darum wird pro Empfänger-Gerät ein eigener Umschlag gebaut. Der Empfänger
 * probiert die Umschläge durch — nur seiner geht auf.
 *
 * Woher die Schlüssel kommen: aus lokalen, fingerabdruck-geprüften Quellen —
 * Kontakt-Store, gelernte Identitäts-Schlüssel und die P2P-geteilte Geräte-Liste
 * des Verwalters (`contact-device-rosters`, für die Verwalter↔Kind-Linie
 * ausdrücklich freigeschaltet). Zu jeder Empfänger-ID gehört damit zwingend der
 * Schlüssel, dessen Fingerabdruck diese ID IST — der Server kann für ein bekanntes
 * Verwalter-Gerät keinen eigenen Schlüssel unterschieben.
 *
 * Was das NICHT leistet — ehrlich, damit sich niemand darauf verlässt: Wer als
 * Verwalter GILT, hängt letztlich an der Verwalter-Liste, und die spiegelt das
 * Kind aus jedem `auth_ok` des Servers (`use-inbox-listener.ts`, bewusst so gegen
 * ein Reconnect-Loch). Auch eine geteilte Geräte-Liste belegt nur, dass der
 * Absender die beanspruchten Schlüssel hält, nicht die Echtheit der Gruppierung
 * (siehe `verifyIncoming` in `device-roster-share.ts`) — und sie wird, anders als
 * Chat und Anruf (454g/454cn), auch über die ungeprüfte ECDH-Leitung angenommen.
 * Ein AKTIVER, bösartiger Server könnte sich also als Verwalter-Gerät einschleusen
 * und bekäme einen Umschlag gebaut. Das ist eine vorbestehende Schwäche des
 * Verwalter-Ankers (die dann ohnehin auch die signierte Kontakt-Freigabe trifft),
 * keine Eigenschaft dieses Umschlags. Was der Umschlag sicher beendet, ist das
 * PASSIVE Mitlesen: bis 812 bekam der Server Namen und Nachrichten-Text
 * geschenkt, ohne irgendetwas tun zu müssen.
 *
 * Fail-closed: ohne Schlüssel kein Umschlag, niemals Klartext.
 *
 * Feste Umschlag-Größe: Der Klartext wird auf {@link PADDED_LEN} aufgefüllt, bevor
 * er verschlüsselt wird. AES-GCM verändert die Länge nicht — ohne Auffüllen
 * verriete die Umschlag-Größe, wie lang die Vorschau war und welche Felder gesetzt
 * sind. Damit sind alle Bridge-Nachrichten für den Server bis aufs Byte gleich.
 */

import { loadIdentity, getVerwalter } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";
import { getLearnedIdentityKey } from "@/app/lib/learned-identity-keys";
import { getAttestedContactDevices, getContactDevices } from "@/app/lib/contact-device-rosters";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import { encryptForRecipient } from "@/app/lib/cross-owner-crypto";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3900r: what fits, the padding and opening are the core's (card 2, part
// `guardianRelay`, start module, on `formats::guardian`); sealing stays with
// card 10's (`encryptForRecipient`, which picks the certified seal key).
function relayAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianRelay: question });
}

/**
 * Feste Klartext-Größe jedes Umschlags in Byte (4 Byte Längen-Präfix + JSON +
 * Nullen). Großzügig über dem größten Nutzinhalt (Anzeigename 80 Zeichen +
 * Vorschau 80 Zeichen + Public-Key-JWK + IDs ≈ 1,1 kB im Worst Case), damit kein
 * Feld je über die Grenze läuft.
 */
const PADDED_LEN = 2048;

/**
 * How many bytes of JSON an envelope can carry — the only true limit of this
 * bridge, and the one every caller has to measure against BEFORE it queues
 * anything (**A22**).
 *
 * It exists because the envelope is refused by THROWING ({@link padPlaintext}),
 * and a throw here does not end one message: it ends the run that was sending
 * the queue. Measured at 2025, with a group invitation that carried sixteen
 * members: nothing at all went out from the child any more — not this request
 * and not the level request queued behind it. The child said „waiting for the
 * guardian", the guardian was never asked, and nobody could see it (**P16**).
 *
 * Two callers wrote their own guess instead of this number — „the server
 * refuses above 8192 characters" — and measured a payload against a limit four
 * times the real one. That is what a second place for the same statement costs.
 */
export const GUARDIAN_RELAY_PAYLOAD_LIMIT = PADDED_LEN - 4;

/**
 * Two fields the SENDER does not carry and the outbox adds on the way out
 * (`child_id` from the identity, `relay_id` per state). Whoever measures a
 * payload before queuing it has to leave room for them, otherwise the check
 * passes and the send throws anyway.
 *
 * Worst case, not the case at hand: the identifier is capped at 64 characters
 * (`MAX_ID_LEN` in `parent-inbox.ts`), the relay identifier is 24 hex digits.
 */

/**
 * Does this payload fit into an envelope — including what the outbox still adds?
 * The one place the question is answered; everything else asks here instead of
 * counting for itself.
 */
export function guardianRelayPayloadFits(payload: unknown): boolean {
  try {
    const json = JSON.stringify(payload);
    return relayAsk<boolean>({ q: "fits", ...(json === undefined ? {} : { json }) });
  } catch {
    return false;
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const CHUNK = 8192;
  for (let i = 0; i < bytes.length; i += CHUNK) {
    binary += String.fromCharCode.apply(
      null,
      bytes.subarray(i, i + CHUNK) as unknown as number[],
    );
  }
  return btoa(binary);
}


/** JSON → fester Block: 4 Byte Länge (big endian), Nutzdaten, Rest Nullen. */
function padPlaintext(json: string): Uint8Array {
  const b64 = relayAsk<string>({ q: "pad", json });
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

/** Fester Block → JSON. Null, wenn der Block nicht unser Format hat. */

export interface Recipient {
  deviceId: string;
  /** 4456ap: `null` = a key that is not this device's own — never sealed for, named as failed (3642af). */
  jwk: JsonWebKey | null;
}

/**
 * Alle Verwalter-Geräte, für die wir einen lokal geprüften Schlüssel haben — das
 * Verwalter-Gerät selbst plus seine Zweitgeräte aus der geteilten Geräte-Liste.
 * Doppelte (zwei Verwalter-Slots desselben Menschen) fallen über die Map weg.
 */
export function guardianRecipients(): Recipient[] {
  return guardianDevicesFor<Recipient[]>("reports");
}

/**
 * 4456ap — which devices are this child's guardian devices: ONE answer, the
 * core's (`guardianRelay`, q `devices`), for the four places that ask. The web
 * reads the facts — the anchored guardians, the key each is known by (contact
 * or learned), the devices of his shared list and the attested ones — and the
 * core chooses: `attested` = only devices whose list is proven in this
 * session (the child's state, the house scope), else every listed device (the
 * reports, the pulls, the end of a guardianship); with keys, only a key that
 * certifies itself for its id.
 */
function guardianDeviceFacts(): string {
  const contacts = loadContacts();
  const wire = (d: { deviceId?: unknown; publicKeyJwk?: unknown } | null | undefined) => ({ deviceId: d?.deviceId ?? null, key: d?.publicKeyJwk ?? null });
  return JSON.stringify(getVerwalter().map((g) => {
    const id = String(g ?? "");
    return {
      id,
      key: (id && (contacts.find((c) => c.deviceId === id)?.publicKeyJwk ?? getLearnedIdentityKey(id))) || null,
      devices: id ? getContactDevices(id).map(wire) : [],
      attested: id ? getAttestedContactDevices(id).map(wire) : [],
    };
  }));
}

/**
 * The guardian devices for one purpose — which proof and whether keys, the
 * core's: `state` (the child's state, its name goes out) and `reports` (the
 * sealed reports, 4456bc) take only proven devices with their own key —
 * `reports` names a device without one instead of skipping it —; `scope`
 * (the house view) the proven ids; `pulls` (the pulls, the end of a
 * guardianship) every listed id.
 */
export function guardianDevicesFor<T>(purpose: "state" | "reports" | "scope" | "pulls"): T {
  const out = relayAsk<string | string[]>({ q: "devices", guardians: guardianDeviceFacts(), purpose });
  return (typeof out === "string" ? JSON.parse(out) : new Set(out)) as T;
}

/**
 * What {@link sealForRecipients} made: the envelopes in recipient order, and
 * the guardian devices it could NOT seal for (unusable key, ECDH refused).
 * 3642af: a failed device is named, never skipped silently — the caller sends
 * nothing while `failed` is not empty (half a set never goes out, see the
 * outbox) and records whom it could not reach, so the child's place can show
 * it instead of waiting for ever.
 */
export interface SealOutcome {
  sealed: string[];
  failed: string[];
}

/**
 * Seals the bridge payload for a GIVEN recipient set (drawn from
 * {@link guardianRecipients}) as Base64 envelopes — none when no recipient key
 * is known (then nothing goes out; never plaintext as a fallback). The outbox
 * (`guardian-relay-outbox.ts`) uses it to serve only the devices that are
 * reachable right now and not yet served, instead of sealing everything again
 * on every occasion.
 */
export async function sealForRecipients(
  recipients: Recipient[],
  payload: unknown,
): Promise<SealOutcome> {
  if (!recipients.length) return { sealed: [], failed: [] };
  const padded = padPlaintext(JSON.stringify(payload));
  const sealed: string[] = [];
  const failed: string[] = [];
  for (const recipient of recipients) {
    if (!recipient.jwk) {
      failed.push(recipient.deviceId);
      continue;
    }
    try {
      const blob = await encryptForRecipient(
        recipient.deviceId,
        recipient.jwk,
        padded.buffer as ArrayBuffer,
      );
      sealed.push(bytesToBase64(new Uint8Array(await blob.arrayBuffer())));
    } catch {
      failed.push(recipient.deviceId);
    }
  }
  return { sealed, failed };
}

/**
 * Verwalter-Seite: den eigenen Umschlag aus der Liste heraussuchen und öffnen.
 * Die Umschläge tragen bewusst KEINE Empfänger-Kennung — wir probieren sie durch,
 * nur der für uns gebaute geht auf (der Schlüssel ist an unsere Geräte-ID
 * gebunden). Null, wenn keiner für uns ist.
 */
export async function openGuardianRelay(sealed: unknown): Promise<Record<string, unknown> | null> {
  if (!Array.isArray(sealed)) return null;
  const identity = loadIdentity();
  const openingKey = getOpeningKey(identity);
  if (!openingKey || !identity?.deviceId) return null;
  const opened = actCard<string | null>(CoreCard.Account, {
    guardianRelay: { op: "open", jwk: JSON.stringify(openingKey), deviceId: identity.deviceId, sealed },
  });
  return opened === null ? null : JSON.parse(opened) as Record<string, unknown>;
}
