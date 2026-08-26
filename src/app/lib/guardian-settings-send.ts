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
import { guardianSettingSignedData } from "@/app/lib/guardian-grant-signing";
import { getChildPublicKey } from "@/app/lib/guardian-children";
import { sendGuardianDelivery, settingDeliveryKey } from "@/app/lib/guardian-delivery-outbox";
import { noteGuardianAction } from "@/app/lib/guardian-audit-notify";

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
  // 1375h: EIN Zeitpunkt für den ganzen Vorgang, nicht einer je Gerät. Er geht
  // in den signierten String und damit in die Verlaufs-Kennung, die das Kind
  // daraus rechnet — mit einem eigenen Zeitpunkt je Gerät stünde dieselbe
  // Einstellung nach dem Geräte-Abgleich mehrfach in seinem Verlauf. Die
  // Unterschrift bleibt je Gerät eigen (die Kind-Kennung steckt mit drin).
  const ts = new Date().toISOString();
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
      const sig = await signData(getSigningKey(identity), guardianSettingSignedData(childId, kategorie, ts));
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
        // 1375h: Unterschrift und Zeitpunkt reisen jetzt MIT. Sie waren immer
        // schon da (der Server verlangt sie), nur die Zustellung ans Kind trug
        // sie nicht — das Kind konnte also nicht prüfen, ob eine Einstellung
        // wirklich von seinem Verwalter kommt, und schrieb darum auch keinen
        // Verlaufs-Eintrag. Die ÜBERNAHME der Einstellung hängt weiterhin nicht
        // daran (sie kommt aus dem verschlossenen Wert); geprüft wird für den
        // Verlauf, und ein Paket aus der Zeit davor bringt eben keinen Eintrag.
        signature: sig,
        timestamp: ts,
      });
    } catch (err) {
      console.error('child-settings/update Netzwerkfehler:', err);
    }
  }
  // 1375h/i: Einmal je Vorgang, nicht je Gerät — der Verwalter hat EINE
  // Einstellung gesetzt. Beim Kind entsteht der Eintrag aus dem Paket oben.
  if (delivered > 0) {
    noteGuardianAction(identity, childDeviceIds[0] ?? '', kategorie, aktion, { signedTimestamp: ts });
  }
  return { delivered, missingKey: !!payload && !anyKey };
}
