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
import {
  guardianSettingSignedData,
  guardianSettingFskField,
  guardianSettingHeadSignedData,
  GUARDIAN_SETTING_FORMAT,
} from "@/app/lib/guardian-grant-signing";
import { getChildPublicKey } from "@/app/lib/guardian-children";
import { sendGuardianDelivery, settingDeliveryKey } from "@/app/lib/guardian-delivery-outbox";
import { noteGuardianAction } from "@/app/lib/guardian-audit-notify";
import { markChildDeviceForResend } from "@/app/lib/child-settings-resend";

/**
 * 1979c: The server refusals that cannot heal by trying again — the delivery
 * ends there and is not held. Every other failure (no key, network, `5xx`,
 * `429`, `timestamp_expired`, `client_outdated`, an error code this app does
 * not know) is held for the device: in doubt it waits instead of disappearing
 * (**P16**).
 *
 * 2943 D5: `guardian_not_confirmed` and `device_not_verified` are final too.
 * They do not heal by sending the same package again — the guardian's own
 * standing has to change first, and the held package would sit there as
 * „in delivery" forever (no mirror for FSK, nothing retried). The caller
 * names the reason instead.
 */
const FINAL_REFUSALS: ReadonlySet<string> = new Set([
  "child_not_found",
  "not_guardian",
  "child_self_verified",
  "fsk_level_invalid",
  "invalid_signature",
  "guardian_not_confirmed",
  "device_not_verified",
]);

export interface GuardianSettingSendResult {
  /** Anzahl Kind-Geräte, an die die Einstellung tatsächlich rausging. */
  delivered: number;
  /**
   * Anzahl der Ziel-Geräte, die der Aufrufer übergeben hat. `delivered < targets`
   * heißt: mindestens ein Gerät des Kindes hat die Einstellung NICHT bekommen.
   * Ohne diese Zahl kann der Aufrufer den Teil-Fall gar nicht bemerken — genau
   * daran war die Zustellung bisher still (**P16**).
   */
  targets: number;
  /**
   * Geräte, die übersprungen wurden, weil ihr Identitäts-Schlüssel noch fehlt.
   * Genau diese gehören in die Nachlieferung (`child-settings-resend.ts`) — sie
   * bekommen die Einstellung, sobald Verwalter und Gerät einmal gleichzeitig
   * online waren. Ein Netz-/Server-Fehler steht NICHT hier drin: der ist eine
   * andere Frage und heilt anders.
   */
  keylessDevices: string[];
  /**
   * true = es gab Ziel-Geräte, aber von KEINEM lag ein Schlüssel vor, obwohl ein
   * `payload` verschlüsselt werden musste. Der Aufrufer meldet das dem Nutzer
   * (die Einstellung ist NICHT angekommen) bzw. versucht es später erneut.
   */
  missingKey: boolean;
  /**
   * 1979c: Every device that did NOT get the package and can still get it
   * later — `keylessDevices` plus network and healable server failures. Unless
   * the caller passed `hold: false`, each of them is already marked for
   * re-delivery (`markChildDeviceForResend`) when this returns.
   */
  undeliveredDevices: string[];
  /** 1979c: Devices the server refused for good ({@link FINAL_REFUSALS}) — not held. */
  refusedDevices: string[];
  /** 1979c: The server's code of the first final refusal, so the caller can name the reason (**P14**). */
  refusalCode: string | null;
}

export interface GuardianSettingSendOptions {
  /**
   * 1979c: `false` only for the re-delivery flush, which rewrites the whole
   * marker list at its end and would overwrite a marker written in between.
   * Everybody else leaves it on: the marking lives HERE so that no caller can
   * forget it — the calendar list did (1979b section 3).
   */
  hold?: boolean;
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
  /**
   * Zusätzliche Klartext-Felder für den Server-POST — heute genau eins:
   * `fsk_level` bei der Kategorie `fsk`. Die Stufe ist der eine server-
   * autoritative Anker (Verzeichnis-Band + Inbox-Routing), der Wert selbst reist
   * trotzdem verschlossen im `payload`. Was das Kind übernimmt, kommt weiter aus
   * dem verschlossenen Wert; `fsk_level` reist seit 1855 trotzdem auch im
   * Outbox-Paket mit, weil es mitunterschrieben ist und das Kind die Unterschrift
   * sonst nicht nachrechnen kann.
   */
  extra?: Record<string, unknown>,
  /**
   * 1707: Der Setz-Zeitpunkt, wenn der Aufrufer ihn schon festgelegt hat — er
   * stempelt damit denselben Moment in seinen Spiegel, den das Kind
   * unterschrieben bekommt und später zurückmeldet.
   */
  at?: string,
  options: GuardianSettingSendOptions = {},
): Promise<GuardianSettingSendResult> {
  let delivered = 0;
  let anyKey = false;
  const keylessDevices: string[] = [];
  const failedDevices: string[] = [];
  const refusedDevices: string[] = [];
  let refusalCode: string | null = null;
  // 1375h: EIN Zeitpunkt für den ganzen Vorgang, nicht einer je Gerät. Er geht
  // in den signierten String und damit in die Verlaufs-Kennung, die das Kind
  // daraus rechnet — mit einem eigenen Zeitpunkt je Gerät stünde dieselbe
  // Einstellung nach dem Geräte-Abgleich mehrfach in seinem Verlauf. Die
  // Unterschrift bleibt je Gerät eigen (die Kind-Kennung steckt mit drin).
  const ts = at && Number.isFinite(Date.parse(at)) ? at : new Date().toISOString();
  // 1979f: the frozen head, signed once for all target devices and only when a
  // package really goes out (see `guardianSettingHeadSignedData`).
  let headSignature: string | null = null;
  const headFor = async (): Promise<string> => {
    headSignature ??= await signData(
      getSigningKey(identity),
      guardianSettingHeadSignedData(childDeviceIds, GUARDIAN_SETTING_FORMAT, kategorie, ts),
    );
    return headSignature;
  };
  for (const childId of childDeviceIds) {
    try {
      let payloadEncrypted = '';
      if (payload) {
        const childKey = getChildPublicKey(childId);
        if (!childKey) { keylessDevices.push(childId); continue; } // kein Schlüssel → kein Klartext-Versand
        anyKey = true;
        payloadEncrypted = await encryptGuardianSettingPayload(childId, childKey, payload);
      } else {
        anyKey = true;
      }
      // 1855: Der Wert steht mit in der Unterschrift — der verschlossene und die
      // blanke Stufe. Warum: `guardianSettingSignedData`.
      const fskLevel = guardianSettingFskField(extra?.fsk_level);
      const sig = await signData(
        getSigningKey(identity),
        guardianSettingSignedData(childId, kategorie, ts, fskLevel, payloadEncrypted),
      );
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
          ...(extra ?? {}),
        }),
      });
      if (!resp.ok) {
        const err = await resp.json().catch(() => ({}));
        console.error('child-settings/update Fehler:', err);
        const code = err && typeof (err as { error?: unknown }).error === 'string' ? (err as { error: string }).error : '';
        if (FINAL_REFUSALS.has(code)) { refusedDevices.push(childId); refusalCode ??= code; }
        else failedDevices.push(childId);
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
        ...(fskLevel ? { fsk_level: extra?.fsk_level } : {}),
        // 1979f: which format this package is in, and the head an app too old
        // for it can still check — so it can tell „too old" from „forged".
        format: GUARDIAN_SETTING_FORMAT,
        head_signature: await headFor(),
        head_devices: [...childDeviceIds],
      });
    } catch (err) {
      console.error('child-settings/update Netzwerkfehler:', err);
      failedDevices.push(childId);
    }
  }
  const undeliveredDevices = [...keylessDevices, ...failedDevices];
  if (options.hold !== false) {
    for (const id of undeliveredDevices) markChildDeviceForResend(id);
  }
  // 1375h/i: Einmal je Vorgang, nicht je Gerät — der Verwalter hat EINE
  // Einstellung gesetzt. Beim Kind entsteht der Eintrag aus dem Paket oben.
  if (delivered > 0) {
    noteGuardianAction(identity, childDeviceIds[0] ?? '', kategorie, aktion, { signedTimestamp: ts });
  }
  return {
    delivered,
    targets: childDeviceIds.length,
    keylessDevices,
    missingKey: !!payload && !anyKey,
    undeliveredDevices,
    refusedDevices,
    refusalCode,
  };
}
