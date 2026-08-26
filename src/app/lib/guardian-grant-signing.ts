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
