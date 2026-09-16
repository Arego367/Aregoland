/**
 * EINE Quelle für die signierten Strings der Verwalter→Kind-Freigaben (836).
 *
 * Drei Stellen bilden exakt dieselbe Zeichenkette und MÜSSEN sie darum aus
 * genau einem Helfer beziehen — sonst driftet die Signatur bei der nächsten
 * Format-Änderung auseinander (genau der 811-Rattenschwanz, den diese Aufgabe
 * beendet):
 *  1. Verwalter signiert   — `contact-grants.ts` / `calendar-subscriptions.ts`
 *  2. Kind prüft           — `use-child-actions.ts` (`applyApprovedContact`,
 *                            `handleChildCalendarSubApproved`)
 *  3. Outbox-Selbst-Check  — `guardian-delivery-outbox.ts` `isDeliveryStale`
 *     prüft die EIGENE Unterschrift des gehaltenen Pakets gegen das HEUTIGE
 *     Format; passt sie nicht mehr, ist das Paket veraltet und fliegt raus.
 *
 * Weil (1)–(3) denselben Helfer nutzen, gilt exakt: der Selbst-Check verwirft
 * genau das, was ein heutiges Kind wegen Signatur ablehnen würde — ohne dass
 * das Kind es melden muss (eine Kind-Ablehnung ist nie Entscheider, 836b/c).
 *
 * Der verschlüsselte Anzeige-/Raum-Name gehört mit IN die Signatur (811e): ohne
 * ihn könnte der Server einen echten, für dieses Kind gültigen Namens-Blob aus
 * einer anderen Freigabe umhängen, ohne die Signatur zu brechen. Der leere
 * Ciphertext ('') wird mitsigniert.
 *
 * Reines Blatt-Modul (keine App-Importe) → zyklusfrei nutzbar von allen dreien.
 */

/** Signierter String einer Kontakt-Freigabe (`child_contact_approved`). */
export function contactApprovalSignedData(
  childId: string,
  contactDeviceId: string,
  timestamp: string,
  displayNameEncrypted: string,
): string {
  return childId + "approve_contact" + contactDeviceId + timestamp + displayNameEncrypted;
}

/** Signierter String einer Kalender-Freigabe (`child_calendar_sub_approved`). */
export function calendarApprovalSignedData(
  childId: string,
  spaceId: string,
  timestamp: string,
  spaceNameEncrypted: string,
): string {
  return childId + "approve_calendar_sub" + spaceId + timestamp + spaceNameEncrypted;
}

/**
 * Signierter String einer Haus-Beitritts-Zustimmung (`child_space_join_approved`,
 * 1129a).
 *
 * Trägt zwei Felder mehr als die anderen beiden, weil hier nicht nur eine
 * Freigabe zugestellt, sondern eine Beitrittsanfrage ERZEUGT wird:
 *  - `gruenderId` — sonst könnte der Server dieselbe Zustimmung gegen ein
 *    anderes Gegenüber laufen lassen.
 *  - `sealed` — der für den Gründer verschlossene Namens-/Kennungs-Blob des
 *    Kindes. Er reist nur durch (weder Verwalter noch Server können ihn lesen),
 *    ist aber mitsigniert: sonst könnte der Server dem Gründer einen fremden,
 *    echten Blob unterschieben, ohne die Signatur zu brechen (811e).
 * Leere Ciphertexte ('') zählen mit.
 */
export function spaceJoinApprovalSignedData(
  childId: string,
  spaceId: string,
  gruenderId: string,
  timestamp: string,
  sealed: string,
  spaceNameEncrypted: string,
): string {
  return (
    childId + "approve_space_join" + spaceId + gruenderId + timestamp + sealed + spaceNameEncrypted
  );
}

/**
 * Signed string of a guardian's yes to a group invitation
 * (`child_group_join_approved`, 1730).
 *
 * Child, group and time — nothing else, and that is enough: no server is in
 * between that could create or redirect anything (**S2**). The child device
 * holds the invitation itself and only needs to know that ITS guardian said yes
 * to THIS group. No name travels: the child already has it from the invitation.
 */
export function groupJoinApprovalSignedData(
  childId: string,
  groupId: string,
  timestamp: string,
): string {
  return childId + "approve_group_join" + groupId + timestamp;
}

/**
 * Signed string of a guardian's yes to a group a child wants to CREATE
 * (`child_group_create_approved`, 1730o).
 *
 * `contentDigest` binds the yes to the name and exactly the members the guardian
 * was shown (`groupCreationDigest`) — the request reached him through a relay
 * that does not prove its sender, so the child device compares it with what it
 * holds before anything is created.
 */
export function groupCreateApprovalSignedData(
  childId: string,
  requestId: string,
  contentDigest: string,
  timestamp: string,
): string {
  return childId + "approve_group_create" + requestId + contentDigest + timestamp;
}

/**
 * 1375h — Die drei Verwalter-Handlungen, die dem Kind bis dahin GAR NICHT
 * zugestellt wurden, und ihre bereits vorhandenen signierten Strings.
 *
 * Der Verwalter-Verlauf zieht vom Server auf die Geräte (Aras 1375g). Damit muss
 * jede Handlung beim Kind ankommen — auch die drei, die es bisher nur aus der
 * Server-Zeile erfahren hätte und die ausgerechnet gegen das Kind gehen können:
 * jemand liest seinen Konto-Anker, ein Verwalter löst die Verknüpfung, ein
 * Verwalter lädt seine Daten herunter.
 *
 * WARUM KEIN EIGENER „NOTIZ"-STRING: Ein zweiter Aufruf von `signData` ist bei
 * einem schlüssel-gebundenen Konto (Passkey / Android-Keystore) ein zweiter
 * Fingerabdruck-Dialog — pro Handlung. Diese Strings sind längst unterschrieben,
 * weil der Server sie so verlangt; die Notiz reist mit genau dieser Unterschrift.
 *
 * Das ist obendrein der STRENGERE Nachweis: Eine eigene Notiz-Unterschrift
 * belegte nur, dass jemand eine Notiz geschrieben hat. Diese hier belegt, dass
 * er die HANDLUNG autorisiert hat — dieselbe Unterschrift, die der Server
 * annehmen musste, damit sie überhaupt geschah.
 *
 * Reines Blatt-Modul: Server (`server.js`), Verwalter-Gerät und Kind-Gerät
 * bilden dieselbe Zeichenkette und müssen sie aus einer Quelle beziehen.
 */

/** `POST /child-unlink` — der Verwalter löst die Verknüpfung (`removed_by_guardian`). */
export function childUnlinkSignedData(childId: string, timestamp: string): string {
  return childId + "child_unlink" + timestamp;
}

/**
 * 1586 — Womit ein Verwalter den PLATZ DES ANDEREN räumt
 * (`POST /child-remove-co-guardian`).
 *
 * Der Geräumte steht IM String: sonst ließe sich ein abgefangener Aufruf im
 * 5-Minuten-Fenster auf den anderen Platz ummünzen (gleiche Härtung wie
 * `/child-settings/remove-guardian`, 986). Eigenes Verb, nicht `child_unlink` —
 * die beiden Handlungen tragen verschiedene Riegel: den eigenen Platz löst jeder
 * (**R12**), einen fremden nur ein bestätigtes Konto.
 */
export function childRemoveCoGuardianSignedData(
  childId: string,
  targetGuardianId: string,
  timestamp: string,
): string {
  return childId + "child_remove_co_guardian" + targetGuardianId + timestamp;
}

/**
 * `POST /child-settings/account-anchor` — der Verwalter holt den Konto-Anker
 * seines Kindes (`account_anchor_read` / `account_anchor_created`).
 *
 * EHRLICHE GRENZE: Ob der Anker beim Abruf ANGELEGT oder nur GELESEN wurde,
 * entscheidet der Server (`minted`) und steht darum nicht in dieser
 * Unterschrift. Ein bösartiges Relay könnte die beiden Arten also vertauschen.
 * Beide sagen dem Kind dasselbe Wesentliche — „jemand hat meinen Anker geholt,
 * und zwar dann" —, und das ist gedeckt. Es zu decken hieße ein zweites Mal zu
 * unterschreiben, also einen zweiten Fingerabdruck-Dialog pro Notfall-Abruf.
 */
export function childAccountAnchorSignedData(childId: string, timestamp: string): string {
  return childId + "child_account_anchor" + timestamp;
}

/** `GET /child-settings/export/:child_id` — der Verwalter lädt die Daten (`art20_export`). */
export function childExportSignedData(childId: string, timestamp: string): string {
  return childId + "export" + timestamp;
}

/**
 * `POST /child-settings/update` — eine Verwalter-Einstellung (`update`).
 *
 * Der String steht schon so im Server-Aufruf; die Zustellung ans Kind trug ihn
 * bis 1375h nur nicht mit. Er deckt Kind, Kategorie und Zeit ab — nicht den
 * verschlossenen Wert. Für den Verlauf reicht das genau: dort steht „dein
 * Verwalter hat die Sprache gesetzt", nie welche.
 */
export function guardianSettingSignedData(
  childId: string,
  kategorie: string,
  timestamp: string,
): string {
  return childId + kategorie + timestamp;
}

/**
 * 1375r — Signierter String, um eine Verlaufs-Notiz an ein ERSATZGERÄT des
 * Kindes neu zu binden.
 *
 * ── Warum das eine eigene Domäne braucht und nicht die Handlungs-Unterschrift ──
 *
 * Eine Notiz erreicht nur das Gerät, für das sie unterschrieben wurde: Die
 * Kennung steckt im signierten String der HANDLUNG, und das Kind nimmt nur an,
 * was auf seine eigene Kennung lautet. Hat ein Kind nur ein Gerät und geht genau
 * das verloren, kommt die Notiz nirgends an — beim Konto-Anker ist das der
 * Regelfall, weil „Gerät meines Kindes ersetzen" ihn mit der Kennung des
 * verlorenen Handys holt (1375o/1375q).
 *
 * Der naheliegende Weg wäre, die Handlungs-Unterschrift einfach für die NEUE
 * Kennung noch einmal zu erzeugen. **Das darf nicht passieren.** Ein solcher
 * String ist kein Beiwerk, sondern genau das, was der Server als Berechtigung
 * annimmt: `childId + 'child_account_anchor' + timestamp` unterschrieben zu
 * haben HEISST, einen Anker-Abruf für dieses Gerät autorisiert zu haben. Wer ihn
 * fürs Umhängen erzeugt, prägt eine echte, einlösbare Vollmacht für ein Gerät,
 * an dem nie jemand gehandelt hat — und legt sie auch noch in ein Paket, das
 * über einen offenen Relay reist.
 *
 * Darum diese eigene Domäne (`guardian_audit_rebind`), die KEIN Endpunkt kennt.
 *
 * ── Was der Nachweis dadurch schwächer macht, offen gesagt ──
 *
 * Eine frische Notiz belegt, dass die Handlung wirklich geschah: sie trägt die
 * Unterschrift, die der Server annehmen musste. Eine neu gebundene belegt nur,
 * dass der Verwalter es SAGT. Das ist hinnehmbar, aber es soll dastehen:
 *
 *  - Eine Notiz beschreibt immer die Handlung des Unterzeichners selbst. Wer
 *    hier etwas erfindet, erfindet es über sich — er könnte die Handlung ebenso
 *    gut wirklich tun.
 *  - Einem ANDEREN Verwalter etwas anzuhängen geht nicht: `guardianId` steckt im
 *    String, und die Empfangsseite prüft die Unterschrift gegen genau diese
 *    Kennung (**S17**).
 *  - Die Gegenrichtung — das Kind erfährt gar nichts — ist der schlechtere
 *    Fehler (**G1**: Kinderschutz vor Beweiskraft).
 *
 * Der ursprüngliche Zeitpunkt steckt mit im String: Der Eintrag soll die Zeit
 * des echten Vorgangs tragen, nicht die des Umhängens, und beide Seiten rechnen
 * daraus dieselbe Kennung — eine neu gebundene Notiz steht damit neben einer
 * frisch zugestellten NICHT doppelt.
 *
 * `eintraege` ist die kanonische Form der ganzen Liste (siehe
 * {@link guardianAuditRebindListe}): EINE Unterschrift für alle offenen Notizen
 * eines Kindes, damit ein schlüssel-gebundenes Konto nicht je Notiz einen
 * Fingerabdruck-Dialog bekommt.
 */
export function guardianAuditRebindSignedData(
  childId: string,
  guardianId: string,
  eintraege: string,
): string {
  return childId + "guardian_audit_rebind" + guardianId + eintraege;
}

/**
 * Die kanonische Form der Notiz-Liste für {@link guardianAuditRebindSignedData}.
 *
 * Sortiert, damit Sender und Empfänger unabhängig voneinander dieselbe
 * Zeichenkette bilden — sonst hinge die Unterschrift an der Reihenfolge, in der
 * die Pakete zufällig im Speicher lagen.
 */
export function guardianAuditRebindListe(
  eintraege: { kategorie: string; aktion: string; timestamp: string }[],
): string {
  return eintraege
    .map((e) => `${e.kategorie}.${e.aktion}@${e.timestamp}`)
    .sort()
    .join("|");
}
