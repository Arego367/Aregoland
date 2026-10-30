/**
 * Aregoland — Verwalter→Kind-Einstellungs-Krypto (Aufgabe 154f, Card 5.30 / 2.5.8)
 *
 * Die Einstellungen, die ein Verwalter ans Kind-Gerät schickt (sichtbare Räume,
 * Sprache, Start-Bildschirm, Benachrichtigungen, Sichtbarkeit), laufen über das
 * Feld `payload_encrypted` (`/child-settings/update` → Server-Relay und 483h:
 * lokal gehaltene Verwalter→Kind-Outbox per Inbox-Relay, kein Server-Puffer mehr).
 * Bis 154f war das Feld trotz Namen Klartext — der Server konnte mitlesen, welche
 * Raum-IDs ein Verwalter freigibt.
 *
 * Jetzt echt Ende-zu-Ende: Der Verwalter verschlüsselt mit dem ECDH-fähigen
 * P-256-Identitäts-Public-Key des Kindes (verankert in `identity_key_anchors`,
 * Aufgabe 283). Der Server liefert diesen Schlüssel seit 374 NICHT mehr — der
 * Verwalter bezieht ihn über `getChildPublicKey` (`guardian-children.ts`) aus
 * fingerabdruck-geprüften Quellen. Schema ist PWCv1 aus `cross-owner-crypto.ts`
 * (Aufgabe 1226b): ephemerales ECDH → HKDF → AES-GCM-256, empfänger-gebunden.
 * Der Server speichert/leitet nur noch den Ciphertext (Base64), das Kind
 * entschlüsselt lokal mit seinem eigenen Private-Key — kein Verwalter-Key nötig.
 *
 * Übergang: ältere Klartext-Payloads (vor 154f, in-flight in der Queue) werden
 * beim Empfang erkannt (kein PWCv1-Magic) und unverändert durchgereicht.
 */

import { encryptForRecipient } from "@/app/lib/cross-owner-crypto";
import { actCard, CoreCard } from "@/app/lib/core/app-core";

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

/**
 * Verwalter-Pfad: Klartext-Payload mit dem Public-Key des Kindes zu einem
 * PWCv1-Ciphertext (Base64) verschlüsseln, der in `payload_encrypted` läuft.
 *
 * 3900f: sealing stays with card 10's sealing (`encryptForRecipient`, on the
 * core's `cross_owner` part since 3835): it picks the device's certified seal
 * key (2952), checks the recipient and draws the ephemeral key and IV on the
 * web — the same PWv1 bytes `formats::guardian` reads.
 */
export async function encryptGuardianSettingPayload(
  childDeviceId: string,
  childPublicKeyJwk: JsonWebKey,
  plaintext: string,
): Promise<string> {
  const encoded = new TextEncoder().encode(plaintext);
  const buf = encoded.buffer.slice(
    encoded.byteOffset,
    encoded.byteOffset + encoded.byteLength,
  );
  const blob = await encryptForRecipient(childDeviceId, childPublicKeyJwk, buf);
  const bytes = new Uint8Array(await blob.arrayBuffer());
  return bytesToBase64(bytes);
}

/**
 * Kind-Pfad: `payload_encrypted` zurück in den Klartext bringen. Erkennt am
 * PWCv1-Magic, ob echt verschlüsselt; ältere Klartext-Payloads (Übergang)
 * werden unverändert zurückgegeben. Ein Umschlag, der mit diesem Schlüssel
 * nicht aufgeht, wirft.
 *
 * 3900f: opened by the core's account card (card 2, part `guardianApply`,
 * start module, over `formats::guardian`) — no wait for the cards module.
 */
export async function decryptGuardianSettingPayload(
  myPrivateKeyJwk: JsonWebKey,
  myDeviceId: string,
  payloadEncrypted: string,
): Promise<string> {
  return actCard<string>(CoreCard.Account, {
    guardianApply: { op: "open", deviceId: String(myDeviceId), jwk: JSON.stringify(myPrivateKeyJwk ?? {}), payload: String(payloadEncrypted) },
  });
}
