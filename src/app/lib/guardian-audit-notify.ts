/**
 * DIE eine Stelle, an der eine Verwalter-Handlung im Verlauf landet (1375h/i).
 *
 * Sie tut beides in einem Zug:
 *  1. **Eigener Verlauf** — Art, Kategorie, Zeit, Kind und (wo es einen gibt)
 *     der Klartext-Name in `guardian-audit-local.ts`.
 *  2. **Verlauf des Kindes** — für die drei Handlungen, die bis 1375h gar kein
 *     Paket ans Kind schickten, eine Notiz über die Hold-und-Pull-Outbox
 *     (`guardian-delivery-outbox.ts`).
 *
 * WARUM EINE STELLE UND NICHT ZWEI AUFRUFE JE HANDLUNG: Zwei Verläufe, die von
 * zwei Aufrufen leben, laufen auseinander, sobald jemand einen davon vergisst —
 * und das fiele niemandem auf, weil beide für sich plausibel aussehen. Wer eine
 * neue Verwalter-Handlung baut, ruft hier einmal auf und ist fertig
 * (**S12**: unmöglich machen statt verlangen).
 *
 * ── Hier wird NICHT unterschrieben ──────────────────────────────────────────
 *
 * Die Notiz reist mit der Unterschrift, die die HANDLUNG ohnehin trägt — der
 * Aufrufer reicht sie herein (`signature` + `timestamp`, genau die Werte, die er
 * an den Server geschickt hat). Zwei Gründe:
 *
 *  - Bei einem schlüssel-gebundenen Konto (Passkey / Android-Keystore) ist jedes
 *    `signData` ein Fingerabdruck-Dialog. Eine eigene Notiz-Unterschrift hieße
 *    ein zweiter Dialog je Verwalter-Handlung.
 *  - Sie wäre schwächer. Eine Notiz-Unterschrift belegte nur, dass jemand eine
 *    Notiz geschrieben hat; die Handlungs-Unterschrift belegt, dass er die
 *    Handlung autorisiert hat — dieselbe, die der Server annehmen musste.
 *
 * Deshalb steht der `timestamp` NICHT frei: Er muss der sein, über den
 * unterschrieben wurde, sonst prüft die Notiz beim Kind nicht. Wer hier einen
 * frischen Zeitpunkt einsetzt, baut eine Notiz, die immer verworfen wird.
 *
 * ── Wo KEINE Notiz nötig ist ────────────────────────────────────────────────
 *
 * Die drei Freigaben (Kontakt, Kalender-Abo, Haus-Beitritt) und die
 * Einstellungen haben längst ein eigenes, unterschriebenes Paket ans Kind. Dort
 * schreibt die EMPFANGSSEITE ihren Verlaufs-Eintrag, direkt nach der
 * bestandenen Prüfung (`recordVerifiedGuardianAction`) — ein zweites Paket
 * daneben wäre doppelte Zustellung für dieselbe Sache. Diese Aufrufe lassen
 * `signature` weg und schreiben nur den eigenen Verlauf.
 *
 * ── Fehler werden nicht verschluckt, aber sie halten nichts auf ─────────────
 *
 * Die Handlung selbst ist schon geschehen, wenn hier aufgerufen wird. Ein
 * misslungener Verlaufs-Eintrag darf sie nicht nachträglich scheitern lassen —
 * gemeldet wird er trotzdem, still Verlorenes ist das Gegenteil eines Verlaufs.
 */

import { recordGuardianAudit } from "@/app/lib/guardian-audit-local";
import { sendGuardianDelivery } from "@/app/lib/guardian-delivery-outbox";
import { loadLinkedChildPersons } from "@/app/lib/guardian-children";

/**
 * Dedupe-Schlüssel der Zustellung in der Outbox.
 *
 * Anders als bei Einstellungen (`setting:<kategorie>`, wo ein neuer Stand den
 * alten ERSETZT) trägt er Art und Zeitpunkt: Jede Verwalter-Handlung ist ein
 * eigenes Ereignis, keine neue Fassung des vorigen. Zwei Anker-Abrufe
 * hintereinander dürfen sich nicht gegenseitig aus der Outbox werfen. Es ist
 * derselbe Schlüssel, den das Kind für seinen Verlaufs-Eintrag rechnet — eine
 * Wiederholung derselben Handlung bleibt damit auf beiden Seiten EIN Vorgang.
 */
export function auditNoteDeliveryKey(aktion: string, timestamp: string): string {
  return `audit:${aktion}:${timestamp}`;
}

/**
 * Wer gehandelt hat. Absichtlich nur die zwei Felder, die hier gebraucht werden,
 * statt der ganzen `UserIdentity`: Nicht jeder Aufrufer hat sie zur Hand (die
 * Freigabe-Pfade arbeiten mit `signingKey` + `guardianId`), und der eigene
 * Verlaufs-Eintrag braucht ohnehin nur die Kennung. Der Schlüssel reist nur bei
 * den Arten mit eigener Notiz mit.
 */
export interface GuardianActor {
  deviceId: string;
  publicKeyJwk?: JsonWebKey;
}

export interface GuardianActionNoteOptions {
  /** Klartext-Name zur Handlung („Lena", „Fußball-AG"). Bleibt beim Verwalter. */
  detail?: string;
  /**
   * Die Unterschrift der Handlung und der Zeitpunkt, über den sie geht — genau
   * die Werte aus dem Server-Aufruf. Fehlen sie, wird nur der eigene Verlauf
   * geschrieben und nichts zugestellt (die Wege mit eigenem Paket).
   */
  signature?: string;
  signedTimestamp?: string;
  /**
   * Geräte des Kindes, die die Notiz bekommen sollen. **Ohne Angabe werden sie
   * aufgelöst** — alle Geräte desselben Kind-Menschen. Angeben muss man sie nur,
   * wenn es aus gutem Grund WENIGER sein sollen.
   */
  childDeviceIds?: string[];
}

/**
 * Alle Geräte des Kind-MENSCHEN, zu dem `childAccountId` gehört — dieselbe
 * Auflösung, die auch eine Einstellung nimmt (`loadLinkedChildPersons`, ein
 * Eintrag je Kind statt je Gerät).
 *
 * WARUM DAS HIER PASSIERT UND NICHT AN JEDER AUFRUF-STELLE (1375o): Bis dahin
 * ging die Notiz an genau EINE Kennung — die, mit der die Handlung aufgerufen
 * wurde. Meistens fiel das nicht auf, weil das angesprochene Gerät den Eintrag
 * schreibt und der Topf-Abgleich ihn zu den Geschwistern trägt. Einmal fällt es
 * sehr wohl auf, und ausgerechnet beim wichtigsten Eintrag: Der Konto-Anker wird
 * über „Gerät meines Kindes ersetzen" mit der Kennung des VERLORENEN Handys
 * geholt (`ReplaceChildDeviceCard`). Die Notiz ging damit an ein Gerät, das nie
 * wieder online geht — und die Outbox filtert hart auf die Ziel-Kennung, ein
 * Ersatzgerät holt daraus nichts nach.
 *
 * Die Auflösung steht darum an der EINEN Stelle, durch die alles muss, statt als
 * Pflicht an jeder Aufruf-Stelle. Drei von drei Aufrufern hatten sie vergessen;
 * eine Regel, die dreimal von drei Malen gerissen wird, ist keine (**S12**).
 *
 * Findet sich das Kind nicht in der Liste (kein Verwalter-Gerät, frischer
 * Speicher), bleibt die übergebene Kennung — lieber ein Ziel als keines.
 */
function kindGeraete(childAccountId: string): string[] {
  try {
    const person = loadLinkedChildPersons().find((k) => k.deviceIds.includes(childAccountId));
    if (person?.deviceIds.length) return person.deviceIds;
  } catch {
    /* Speicher nicht lesbar — Rückfall unten */
  }
  return [childAccountId];
}

/**
 * Hält eine Verwalter-Handlung in beiden Verläufen fest.
 *
 * `childAccountId` ist das Kind, um das es geht (für den eigenen Verlauf);
 * `childDeviceIds` sind die Geräte, an die die Notiz geht.
 */
export function noteGuardianAction(
  identity: GuardianActor,
  childAccountId: string,
  kategorie: string,
  aktion: string,
  opts: GuardianActionNoteOptions = {},
): void {
  if (!identity || !childAccountId || !kategorie || !aktion) return;
  // Der Zeitpunkt der Handlung ist der, über den unterschrieben wurde — sonst
  // stünden im eigenen Verlauf und im Verlauf des Kindes zwei verschiedene
  // Uhrzeiten für denselben Vorgang.
  const zeitstempel = opts.signedTimestamp ?? new Date().toISOString();

  // 1. Eigener Verlauf — zuerst, weil er ohne Netz auskommt. Klappt die
  //    Zustellung nicht, steht wenigstens beim Verwalter, was er getan hat.
  try {
    recordGuardianAudit({
      id: `${identity.deviceId}|${childAccountId}|${kategorie}|${aktion}|${zeitstempel}`,
      childId: childAccountId,
      guardianId: identity.deviceId,
      kategorie,
      aktion,
      detail: opts.detail ?? "",
      zeitstempel,
    });
  } catch (err) {
    console.error("[1375i] Eigener Verlaufs-Eintrag fehlgeschlagen:", err);
  }

  // 2. Verlauf des Kindes — nur für die Arten ohne eigenes Paket.
  if (!opts.signature || !opts.signedTimestamp) return;
  const ziele = (opts.childDeviceIds ?? kindGeraete(childAccountId)).filter(Boolean);
  for (const childId of ziele) {
    try {
      sendGuardianDelivery(childId, auditNoteDeliveryKey(aktion, zeitstempel), {
        type: "guardian_audit_note",
        child_id: childId,
        guardian_id: identity.deviceId,
        kategorie,
        aktion,
        timestamp: zeitstempel,
        signature: opts.signature,
        // Damit ein Kind die Notiz auch dann prüfen kann, wenn der Verwalter bei
        // ihm kein Kontakt ist. Ungeprüft geglaubt wird der Schlüssel nie — die
        // Empfangsseite nimmt ihn nur, wenn er sich selbst zertifiziert.
        guardian_public_key_jwk: identity.publicKeyJwk,
      });
    } catch (err) {
      console.error("[1375h] Verlaufs-Notiz ans Kind fehlgeschlagen:", err);
    }
  }
}
