/**
 * Anruf-Sicherheitsstufe (454g) — fasst die Transport-Tatsache (geprüfte
 * Signal-Sitzung vs. server-vermittelter ECDH-Schlüssel) mit der manuellen
 * Sicherheitsnummer-Bestätigung (382) zu EINER Stufe zusammen, die der
 * Anruf-Bildschirm sichtbar macht.
 *
 * Hintergrund: Ein 1:1-Anruf kann technisch über zwei Schichten laufen
 * (p2p-manager.ts encryptForConn):
 *  - Signal-Sitzung: ID-gebunden (das Schlüssel-Bündel ist gegen die Arego-ID
 *    geprüft, peer-bundle-store verifyPeerBundle) — der Server kann nicht
 *    mithören. Der Normalweg.
 *  - ECDH-Schlüssel: aus einem über den Signaling-Server vermittelten Ephemeral-
 *    Tausch abgeleitet, OHNE ID-Prüfung — ein gekaperter Server könnte sich beim
 *    allerersten Kontakt (vor der Signal-Konvergenz) theoretisch dazwischen-
 *    schalten. Das ist das schwache Fenster, das 454g sichtbar macht und für
 *    Kind-Konten ganz sperrt (fail-closed, im p2p-manager).
 */

import { computeSafetyNumber } from "@/app/lib/safety-number";
import { getContactVerification } from "@/app/lib/contact-verification";
import { loadIdentity } from "@/app/auth/identity";
import { loadContacts } from "@/app/auth/contacts";

/** Transport-Schicht, auf der die Anruf-Signale tatsächlich laufen. */
export type CallTransport = "signal" | "ecdh" | null;

/**
 * Für den Anruf-Bildschirm sichtbare Sicherheitsstufe:
 * - 'unknown'     — Leitung noch nicht ausgehandelt (kein Schlüssel) → neutral.
 * - 'unprotected' — nur ECDH (server-vermittelt, ungeprüft) → WARNUNG.
 * - 'encrypted'   — geprüfte Signal-Sitzung (ID-gebunden), Sicherheitsnummer (noch) nicht bestätigt.
 * - 'verified'    — Signal-Sitzung UND Sicherheitsnummer bestätigt, Schlüssel unverändert.
 * - 'changed'     — Signal-Sitzung, aber die bestätigte Sicherheitsnummer passt
 *                   nicht mehr (Schlüsselwechsel der Gegenseite) → WARNUNG.
 */
export type CallSecurityLevel =
  | "unknown"
  | "unprotected"
  | "encrypted"
  | "verified"
  | "changed";

/** True bei Stufen, die der Nutzer als Warnung sehen muss. */
export function isInsecureCallLevel(level: CallSecurityLevel): boolean {
  return level === "unprotected" || level === "changed";
}

/**
 * Leitet die sichtbare Anruf-Sicherheitsstufe ab.
 * @param transport  Transport-Tatsache aus `P2PManager.getCallChannelSecurity(roomId)`.
 * @param peerId     Geräte-ID der Gegenseite (für die Sicherheitsnummer-Prüfung);
 *                   null bei Gruppen / unbekannter Gegenseite.
 */
export async function resolveCallSecurity(
  transport: CallTransport,
  peerId: string | null,
): Promise<CallSecurityLevel> {
  if (transport === null) return "unknown";
  if (transport === "ecdh") return "unprotected";
  // transport === 'signal' → die ID-gebundene Sitzung steht. Jetzt die manuelle
  // Sicherheitsnummer drauflegen: bestätigt + unverändert = 'verified',
  // bestätigt aber Schlüssel geändert = 'changed', sonst 'encrypted'.
  if (!peerId) return "encrypted";
  try {
    const record = getContactVerification(peerId);
    if (!record) return "encrypted";
    const me = loadIdentity();
    const peerKey = loadContacts().find((c) => c.deviceId === peerId)?.publicKeyJwk;
    if (!me?.publicKeyJwk || !peerKey) return "encrypted";
    const sn = await computeSafetyNumber(me.publicKeyJwk, peerKey);
    return record.sn === sn ? "verified" : "changed";
  } catch {
    return "encrypted";
  }
}
