/**
 * Verwalter → Kind: eine Einstellung an ALLE Geräte des Kindes zustellen.
 *
 * Reine Extraktion aus `FamilyTab.handleVerwalterSettingUpdate` (876p) — das
 * Verhalten ist unverändert, der Weg liegt nur nicht mehr hinter dem
 * `if (activeChild)`-Early-Return der Komponente. Damit können ihn auch Pfade
 * außerhalb der Kind-Detailseite benutzen, allen voran das Nachliefern nach einem
 * Geräte-Ersatz (`child-settings-resend.ts`, 2.5.20).
 *
 * Ende-zu-Ende, fail-closed (154f/417e/503d): Der Klartext-`payload` wird je
 * Ziel-Gerät gegen dessen Identitäts-Schlüssel verschlüsselt (PWCv1,
 * `getChildPublicKey` — live gelernt oder beim Verknüpfen als Kontakt abgelegt,
 * beide fingerabdruck-geprüft). Fehlt der Schlüssel eines Geräts, wird dieses
 * Gerät ÜBERSPRUNGEN — es gibt keinen Klartext-Versand. Der Server sieht nur
 * Ciphertext; er ist Relay und FSK-Anker, kein Mitleser.
 *
 * Zustellung ist zweigleisig: der Server-POST erreicht ein gerade online Kind
 * sofort, und dieselbe Nachricht wandert in die lokale Hold-und-Pull-Outbox
 * (`guardian-delivery-outbox`, 483h — kein Server-Puffer), die sie bis zur
 * signierten Quittung des Kindes weiter zustellt.
 */

import { signData } from "@/app/auth/crypto";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { encryptGuardianSettingPayload } from "@/app/lib/guardian-settings-crypto";
import { getChildPublicKey } from "@/app/lib/guardian-children";
import { sendGuardianDelivery, settingDeliveryKey } from "@/app/lib/guardian-delivery-outbox";

export interface GuardianSettingSendResult {
  /** Anzahl Kind-Geräte, an die die Einstellung tatsächlich rausging. */
  delivered: number;
  /**
   * true = es gab Ziel-Geräte, aber von KEINEM lag ein Schlüssel vor, obwohl ein
   * `payload` verschlüsselt werden musste. Der Aufrufer meldet das dem Nutzer
   * (die Einstellung ist NICHT angekommen) bzw. versucht es später erneut.
   */
  missingKey: boolean;
}

/**
 * Stellt `kategorie`/`aktion` (+ optionalen Klartext-`payload`) an alle
 * `childDeviceIds` zu. Wirft nicht — Netz-/Server-Fehler landen im Log, das
 * Ergebnis sagt, was ankam.
 */
export async function sendGuardianSettingToChildDevices(
  identity: UserIdentity,
  childDeviceIds: string[],
  kategorie: string,
  aktion: string,
  payload?: string,
): Promise<GuardianSettingSendResult> {
  let delivered = 0;
  let anyKey = false;
  for (const childId of childDeviceIds) {
    try {
      let payloadEncrypted = '';
      if (payload) {
        const childKey = getChildPublicKey(childId);
        if (!childKey) continue; // kein Schlüssel → kein Klartext-Versand
        anyKey = true;
        payloadEncrypted = await encryptGuardianSettingPayload(childId, childKey, payload);
      } else {
        anyKey = true;
      }
      const ts = new Date().toISOString();
      const sig = await signData(getSigningKey(identity), childId + kategorie + ts);
      const resp = await fetch('/child-settings/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          guardian_id: identity.deviceId,
          child_id: childId,
          kategorie,
          aktion,
          payload_encrypted: payloadEncrypted,
          signature: sig,
          timestamp: ts,
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        console.error('child-settings/update Fehler:', err);
        continue;
      }
      delivered++;
      // 483h: Kein Server-Offline-Puffer mehr. Die Zustellung wird lokal gehalten
      // und über den Inbox-Relay (Hold-und-Pull, Weck-Ruf + Backoff) ans Kind
      // geschickt, bis es quittiert — auch wenn es gerade offline ist.
      sendGuardianDelivery(childId, settingDeliveryKey(kategorie), {
        type: 'child_settings_update',
        guardian_id: identity.deviceId,
        child_id: childId,
        kategorie,
        aktion,
        payload_encrypted: payloadEncrypted,
      });
    } catch (err) {
      console.error('child-settings/update Netzwerkfehler:', err);
    }
  }
  return { delivered, missingKey: !!payload && !anyKey };
}
