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
import { queryCard, CoreCard } from "@/app/lib/core/app-core";

// 3900l: the refusals that end a delivery (1979c, 2943 D5), the one time of
// a sending and the two forms each device gets — the server request and the
// package held for it — are the core's (card 2, part `guardianDelivery`,
// start module). Sealing (card 10), signing, the request, the outbox (part 2)
// and the audit note stay here.
function deliveryAsk<T>(question: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Account, { guardianDelivery: question });
}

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
  /**
   * 4306c: this is a RE-delivery of a value the server already took when it
   * was set (`child-settings-resend.ts`), signed with that moment (`at`,
   * 2950e) so the child's stale protection orders it right. The server
   * refuses a stamp older than five minutes (`timestamp_expired`) — and the
   * package went out only after its yes, so since 2950e every held value
   * older than five minutes was never re-delivered and its mark never cleared:
   * #169 showed bursts of eight refusals after every wake. Past that window
   * the request is left out and the package goes straight into the outbox:
   * the server keeps nothing of it (2955ez), and the child checks the
   * guardian's signature itself.
   */
  redelivery?: boolean;
}

/** 4306c: the server's freshness window (five minutes), with a margin for clock and travel. */

/** 4306c: a re-delivery whose stamp is older than the server's window goes past the server, straight into the outbox. */
export function pastServerWindow(redelivery: boolean, ts: string, now: number): boolean {
  // 4456aq: the window is the core's; the web reads the stamp (`Date.parse`).
  const stamp = Date.parse(ts);
  return deliveryAsk<boolean>({ q: "pastServer", redelivery: redelivery === true, now, ...(Number.isNaN(stamp) ? {} : { stamp }) });
}

/**
 * 1979c: what one sending comes to — the result, the devices to mark for
 * re-delivery (every one that can still get it, unless `hold` is off) and
 * whether the audit note is written (once, when anything went out).
 */
export function settingSendOutcome(o: {
  targets: number; delivered: number; keyless: string[]; failed: string[]; refused: string[];
  refusalCode: string | null; payload: boolean; anyKey: boolean; hold: boolean;
}): { result: GuardianSettingSendResult; mark: string[]; audit: boolean } {
  // 4456aq: the core's (`guardianDelivery`, q `outcome`); the answer rebuilt in its order.
  const out = deliveryAsk<{ result: GuardianSettingSendResult; mark: string[]; audit: boolean }>({ q: "outcome", o });
  const r = out.result;
  return {
    result: {
      delivered: r.delivered, targets: r.targets, keylessDevices: r.keylessDevices, missingKey: r.missingKey,
      undeliveredDevices: r.undeliveredDevices, refusedDevices: r.refusedDevices, refusalCode: r.refusalCode,
    },
    mark: out.mark,
    audit: out.audit,
  };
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
  const ts = deliveryAsk<string>({ q: "stamp", ...(at ? { at: String(at) } : {}) });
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
  const pastServer = pastServerWindow(options.redelivery === true, ts, Date.now());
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
      const forms = (headSignature: string) => deliveryAsk<{ body: string; frame: string }>({
        q: "forms", guardianId: identity.deviceId, childId, kategorie, aktion: String(aktion), payloadEncrypted,
        signature: sig, timestamp: ts, ...(extra ? { extra } : {}), format: GUARDIAN_SETTING_FORMAT,
        headSignature, devices: [...childDeviceIds],
      });
      const resp = pastServer ? null : await fetch('/child-settings/update', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: forms('').body,
      });
      if (resp && !resp.ok) {
        const err = await resp.json().catch(() => ({}));
        console.error('child-settings/update Fehler:', err);
        const code = err && typeof (err as { error?: unknown }).error === 'string' ? (err as { error: string }).error : '';
        if (deliveryAsk<boolean>({ q: "finalRefusal", code })) { refusedDevices.push(childId); refusalCode ??= code; }
        else failedDevices.push(childId);
        continue;
      }
      delivered++;
      // 483h: Kein Server-Offline-Puffer mehr. Die Zustellung wird lokal gehalten
      // und über den Inbox-Relay (Hold-und-Pull, Weck-Ruf + Backoff) ans Kind
      // geschickt, bis es quittiert — auch wenn es gerade offline ist.
      // 1375h/1855/1979f: signature, time, level, format and head travel with it.
      // The head is signed only once a package really goes out (P13).
      sendGuardianDelivery(childId, settingDeliveryKey(kategorie), JSON.parse(forms(await headFor()).frame) as Record<string, unknown>);
    } catch (err) {
      console.error('child-settings/update Netzwerkfehler:', err);
      failedDevices.push(childId);
    }
  }
  const out = settingSendOutcome({
    targets: childDeviceIds.length, delivered, keyless: keylessDevices, failed: failedDevices, refused: refusedDevices,
    refusalCode, payload: !!payload, anyKey, hold: options.hold !== false,
  });
  for (const id of out.mark) markChildDeviceForResend(id);
  // 1375h/i: Einmal je Vorgang, nicht je Gerät — der Verwalter hat EINE
  // Einstellung gesetzt. Beim Kind entsteht der Eintrag aus dem Paket oben.
  if (out.audit) {
    noteGuardianAction(identity, childDeviceIds[0] ?? '', kategorie, aktion, { signedTimestamp: ts });
  }
  return out.result;
}
