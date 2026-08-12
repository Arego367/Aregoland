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
