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
import { getContactDevices } from "@/app/lib/contact-device-rosters";
import { getOpeningKey } from "@/app/lib/device-seal-key";
import {
  encryptForRecipient,
  decryptFromSender,
  isPwcv1Blob,
} from "@/app/lib/cross-owner-crypto";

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
const OUTBOX_FIELDS_RESERVE = ',"child_id":"","relay_id":""'.length + 64 + 24;

/**
 * Does this payload fit into an envelope — including what the outbox still adds?
 * The one place the question is answered; everything else asks here instead of
 * counting for itself.
 */
export function guardianRelayPayloadFits(payload: unknown): boolean {
  try {
    const body = new TextEncoder().encode(JSON.stringify(payload)).length;
    return body + OUTBOX_FIELDS_RESERVE <= GUARDIAN_RELAY_PAYLOAD_LIMIT;
  } catch {
    // Not serialisable at all — it will never fit, and saying so here keeps the
    // throw out of the send path.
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

function base64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

/** JSON → fester Block: 4 Byte Länge (big endian), Nutzdaten, Rest Nullen. */
function padPlaintext(json: string): Uint8Array {
  const body = new TextEncoder().encode(json);
  if (body.length > GUARDIAN_RELAY_PAYLOAD_LIMIT) throw new Error("guardian_relay_payload_too_large");
  const out = new Uint8Array(PADDED_LEN);
  new DataView(out.buffer).setUint32(0, body.length, false);
  out.set(body, 4);
  return out;
}

/** Fester Block → JSON. Null, wenn der Block nicht unser Format hat. */
function unpadPlaintext(buf: ArrayBuffer): string | null {
  const bytes = new Uint8Array(buf);
  if (bytes.length !== PADDED_LEN) return null;
  const len = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength).getUint32(0, false);
  if (len + 4 > PADDED_LEN) return null;
  return new TextDecoder().decode(bytes.subarray(4, 4 + len));
}

export interface Recipient {
  deviceId: string;
  jwk: JsonWebKey;
}

/**
 * Alle Verwalter-Geräte, für die wir einen lokal geprüften Schlüssel haben — das
 * Verwalter-Gerät selbst plus seine Zweitgeräte aus der geteilten Geräte-Liste.
 * Doppelte (zwei Verwalter-Slots desselben Menschen) fallen über die Map weg.
 */
export function guardianRecipients(): Recipient[] {
  const found = new Map<string, JsonWebKey>();
  const contacts = loadContacts();
  for (const guardianId of getVerwalter()) {
    if (!guardianId) continue;
    const direct =
      contacts.find((c) => c.deviceId === guardianId)?.publicKeyJwk ??
      getLearnedIdentityKey(guardianId);
    if (direct) found.set(guardianId, direct);
    for (const device of getContactDevices(guardianId)) {
      if (device?.deviceId && device.publicKeyJwk) found.set(device.deviceId, device.publicKeyJwk);
    }
  }
  return [...found].map(([deviceId, jwk]) => ({ deviceId, jwk }));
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
  // 2952: auf einem Keystore-Gerät öffnet der Siegel-Schlüssel.
  const openingKey = getOpeningKey(identity);
  if (!openingKey || !identity?.deviceId) return null;
  for (const item of sealed) {
    if (typeof item !== "string" || !item) continue;
    try {
      const bytes = base64ToBytes(item);
      if (!isPwcv1Blob(bytes)) continue;
      const plain = await decryptFromSender(
        openingKey,
        identity.deviceId,
        new Blob([bytes]),
      );
      const json = unpadPlaintext(plain);
      if (!json) continue;
      const parsed = JSON.parse(json);
      if (parsed && typeof parsed === "object") return parsed as Record<string, unknown>;
    } catch {
      /* Nicht unser Umschlag (oder kaputt) — nächsten versuchen */
    }
  }
  return null;
}
