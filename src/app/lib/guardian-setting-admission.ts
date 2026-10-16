/**
 * 1301i — DIE EINE STELLE, an der entschieden wird, ob eine Kind-EINSTELLUNG
 * übernommen wird. Dasselbe Bauprinzip wie `space-sync-admission.ts` (1536), nur
 * für die Verwalter-Schalter auf dem Kind-Gerät.
 *
 * DER BEFUND (gemessen, 1301h, eigener Server auf Scratch-Port). Der Zweig
 * `child_settings_update` HATTE eine Prüfung — sie fragte nur das Falsche:
 * übernommen wurde, was sich ENTSCHLÜSSELN ließ. Der PWCv1/ECIES-Umschlag hängt
 * aber allein am ÖFFENTLICHEN Schlüssel des Kindes, und der ist halb-öffentlich
 * (er trägt die Kennung; ein früherer Kontakt, ein Verwalter-Zweitgerät, jeder je
 * gekoppelte kennt ihn). Wer ihn kennt, baut den Umschlag selbst.
 *
 * Gemessen: eine ROHE Verbindung ohne jede Anmeldung, mit frei erfundenem
 * `guardian_id`, legte den Schutzschalter „Links öffnen" von Default-AUS auf
 * `true` — und die App sagte dem Kind dazu „Dein Verwalter hat …". Wirksam UND
 * glaubhaft. Gleich umlegbar waren `world`, `calls`, `space_search`,
 * `room_likes`, `quiet_hours`, `visible_spaces` und die übrigen; über
 * `kategorie:'fsk'` sind 0 und 6 setzbar, ein FSK-0-Kind also auf 6 zu heben.
 *
 * ENTSCHLÜSSELN-KÖNNEN IST NICHT „DARF SETZEN" (**S13**, **S17**).
 *
 * GEBAUT WERDEN MUSSTE DAFÜR NICHTS NEUES. Die Unterschrift des Verwalters lag
 * schon da: seit 1375h reist sie mit (der Server verlangt sie ohnehin), und das
 * Kind prüfte sie auch — aber nur, um über einen VERLAUFS-EINTRAG zu
 * entscheiden. Der Kommentar von damals sagte es selbst: „Er hängt BEWUSST NICHT
 * an der Übernahme darüber: die läuft über den verschlossenen Wert und ist eine
 * andere Frage." Genau das war der Irrtum — es ist dieselbe Frage. Die Prüfung
 * ist nur VOR die Übernahme gewandert und steht jetzt hier, wo man sie prüfen
 * kann.
 *
 * DIE UNTERSCHRIFT BINDET DEN WERT (1855). Bis dahin deckte sie nur
 * `childId + kategorie + timestamp` — wer ein echtes Tripel aus
 * Verwalter-Kennung, Unterschrift und Zeitstempel in die Hand bekam, tauschte
 * den verschlossenen Wert derselben Kategorie gegen einen selbst gebauten
 * Umschlag, und am Server die Stufe (eine Unterschrift für 6 setzte 12,
 * gemessen). Jetzt stehen der Umschlag und die blanke Stufe mit im String
 * (`guardianSettingSignedData`), auf beiden Seiten gleich. Geprüft wird darum
 * genau der Umschlag, der danach übernommen wird — der Aufrufer reicht ihn
 * hier herein und nimmt denselben zum Entschlüsseln.
 *
 * DER ÜBERGANG. Ein Paket mit der alten Unterschrift geht hier nicht mehr durch
 * (`bad-signature`) — es hielte das Loch offen, gleich ob es von einem alten
 * Verwalter-Gerät kommt. Liegen bleibt es trotzdem nicht: der Verwalter prüft
 * seine gehaltenen Einstellungen selbst gegen das heutige Format
 * (`isDeliveryStale` in `guardian-delivery-outbox.ts`), räumt eine veraltete und
 * merkt das Gerät zum Nachliefern vor — dann geht der gehaltene Stand frisch
 * unterschrieben neu raus. Ein Verwalter auf altem Stand kommt gar nicht erst so
 * weit: der Server weist seine Unterschrift als `client_outdated` ab, bevor
 * etwas eingereiht wird.
 *
 * KEINE FRIST, SONDERN EIN HIGH-WATER-MERKER. Der Server verlangt einen
 * Zeitstempel jünger als 5 Minuten; das Kind darf das NICHT verlangen. Eine
 * gehaltene Zustellung (483h, Hold-und-Pull) erreicht ein offline Kind
 * absichtlich viel später — eine Frist hier risse genau den Weg ab, für den das
 * Halten gebaut wurde. Gegen Replay steht darum derselbe Merker wie bei der
 * Kontakt-Freigabe, je Kategorie (`settingGrantSubject`).
 *
 * WAS ES KOSTET: Ein Paket aus der Zeit VOR 1375h bringt keine Unterschrift mit
 * und wird jetzt nicht mehr übernommen (vorher wurde es angewendet und nur der
 * Verlaufs-Eintrag fiel aus). Es bleibt dann in der Outbox des Verwalters
 * liegen, weil das Kind nicht quittiert — ein „Ja" wäre unwahr (**P16**).
 * Begrenzt ist das durch die Outbox selbst: sie hält je Kind und Kategorie nur
 * EINEN Stand (Dedupe pro child+key), der nächste echte Schalter ersetzt ihn
 * also samt Unterschrift. Der Rückstand heilt sich mit der nächsten Einstellung.
 */

import { isVerwalterConfirmedByServer } from "@/app/auth/identity";
import { isMyGuardianDevice } from "@/app/lib/share-consent";
import { verifyAnyIdentitySignature } from "@/app/auth/crypto";
import {
  guardianSettingSignedData,
  guardianSettingFskField,
  guardianSettingHeadSignedData,
  GUARDIAN_SETTING_FORMAT,
} from "@/app/lib/guardian-grant-signing";
import { admitGuardianGrant, settingGrantSubject } from "@/app/lib/guardian-grant-ledger";

/** Warum eine Einstellung übernommen bzw. verworfen wurde — für Prüfläufe und Diagnose. */
export type GuardianSettingAdmissionReason =
  /** Verwalter nachgewiesen, Stand frisch — übernehmen. */
  | "ok"
  /** Es fehlt etwas, ohne das gar nicht geprüft werden kann (auch: Paket vor 1375h). */
  | "no-signature"
  /** Die genannte Kennung steht nicht in den eigenen Verwaltern. */
  | "not-a-guardian"
  /** Zu der Kennung ist kein Schlüssel aufzulösen — auch der mitgeschickte zertifiziert sich nicht selbst. */
  | "no-key"
  /** Die Unterschrift geht nicht auf. */
  | "bad-signature"
  /** Älter als der zuletzt verarbeitete Stand dieser Kategorie. */
  | "replay"
  /**
   * 1979f: A genuine package in a format newer than this app knows. Only its
   * frozen head was checked (guardian, category, time, this device) — its value
   * cannot be, so it is never applied. Not `ok`, but not forged either: the
   * caller keeps it and tells its person that an update resolves it (**P18**).
   */
  | "newer-format"
  /** 1979f: The format field is not a whole number ≥ 1 — nothing to check against. */
  | "bad-format"
  /**
   * 2943 D4: The server has not confirmed a guardianship for this account
   * (`guardian_confirmed`, 1346) — an unconfirmed guardian decides nothing,
   * signed or not, the same bolt as at the group approvals.
   */
  | "guardian-not-confirmed";

export interface GuardianSettingAdmission {
  ok: boolean;
  reason: GuardianSettingAdmissionReason;
}

export interface GuardianSettingAdmissionInput {
  /** Das eigene Gerät — die Kennung, über die der Verwalter unterschrieben hat. */
  childDeviceId: string;
  kategorie: string;
  /** Die im Rahmen BEHAUPTETE Verwalter-Kennung. Sie gilt nichts, bis die Unterschrift aufgeht. */
  guardianId: string;
  signature: string;
  timestamp: string;
  /** Der verschlossene Wert, GENAU der, der nach dem Ja übernommen wird. */
  payloadEncrypted: string;
  /** Die mitunterschriebene blanke Stufe aus dem Rahmen (`fsk_level`), sonst `undefined`. */
  fskLevel: unknown;
  /** Der im Rahmen mitgeschickte Verwalter-Schlüssel — nur brauchbar, wenn er sich selbst zertifiziert. */
  guardianKeyFallback: JsonWebKey | null;
  /** 1979f: `format` from the frame; missing = format 1 (everything sent before 1979f). */
  format?: unknown;
  /** 1979f: the frozen head signature and the devices it covers. */
  headSignature?: unknown;
  headDevices?: unknown;
}

/**
 * Der Resolver kommt als Parameter, wie bei `acceptGuardianAuditNote`: er lebt
 * beim Aufrufer (Kontaktliste, gelernte Schlüssel, Selbst-Zertifizierung), und
 * ein Prüfstand kann ihn hinhalten, statt eine halbe App aufzubauen.
 */
export type GuardianKeyResolver = (
  guardianId: string,
  fallbackJwk?: JsonWebKey | null,
) => Promise<JsonWebKey | null>;

export async function admitGuardianSetting(
  input: GuardianSettingAdmissionInput,
  resolveGuardianKey: GuardianKeyResolver,
): Promise<GuardianSettingAdmission> {
  const { childDeviceId, kategorie, guardianId, signature, timestamp } = input;
  if (!childDeviceId || !kategorie || !guardianId || !signature || !timestamp) {
    return { ok: false, reason: "no-signature" };
  }
  // Die Kennung muss in MEINEN Verwaltern stehen — einer Liste, die lokal liegt
  // und nicht aus dem Rahmen kommt. 3329: oder ein Gerät, das nachweislich zum
  // Konto eines verankerten Verwalters gehört (sein PC); die Unterschrift unten
  // bindet die Kennung an ihren selbst-zertifizierenden Schlüssel.
  if (!isMyGuardianDevice(guardianId)) return { ok: false, reason: "not-a-guardian" };
  if (!isVerwalterConfirmedByServer()) return { ok: false, reason: "guardian-not-confirmed" };

  // 1979f: which format? Missing is 1; anything that is not a whole number ≥ 1
  // cannot be checked against anything.
  const format = input.format === undefined || input.format === null ? 1 : input.format;
  if (typeof format !== "number" || !Number.isInteger(format) || format < 1) {
    return { ok: false, reason: "bad-format" };
  }

  const key = await resolveGuardianKey(guardianId, input.guardianKeyFallback);
  if (!key) return { ok: false, reason: "no-key" };

  if (format > GUARDIAN_SETTING_FORMAT) {
    // Newer than this app: only the frozen head can be checked. It has to name
    // THIS device, or it was carried here from another child's package.
    const devices = Array.isArray(input.headDevices)
      ? input.headDevices.filter((x): x is string => typeof x === "string")
      : [];
    const headSig = typeof input.headSignature === "string" ? input.headSignature : "";
    if (!headSig || !devices.includes(childDeviceId)) return { ok: false, reason: "bad-signature" };
    const kopfEcht = await verifyAnyIdentitySignature(
      key, headSig, guardianSettingHeadSignedData(devices, format, kategorie, timestamp),
    ).catch(() => false);
    if (!kopfEcht) return { ok: false, reason: "bad-signature" };
    // The same replay ledger: a newer setting of this category wins over an
    // older one, whichever of them this app can read.
    if (!admitGuardianGrant(settingGrantSubject(kategorie), timestamp)) {
      return { ok: false, reason: "replay" };
    }
    return { ok: false, reason: "newer-format" };
  }

  const echt = await verifyAnyIdentitySignature(
    key, signature, guardianSettingSignedData(
      childDeviceId, kategorie, timestamp, guardianSettingFskField(input.fskLevel), input.payloadEncrypted,
    ),
  ).catch(() => false);
  if (!echt) return { ok: false, reason: "bad-signature" };

  // ERST JETZT den Merker fortschreiben: ein unsignierter Fake darf ihn nicht mit
  // einem Riesen-Zeitstempel vergiften und echte Einstellungen aussperren.
  if (!admitGuardianGrant(settingGrantSubject(kategorie), timestamp)) {
    return { ok: false, reason: "replay" };
  }
  return { ok: true, reason: "ok" };
}
