/**
 * 860: Absender-Mitgliedschafts-Prüfung für eingehende Gruppen-Nachrichten
 * (`group_msg` / `group_file`).
 *
 * Hintergrund: Der Gruppen-Empfang legte eingehende Pakete UNGEPRÜFT im lokalen
 * Gruppen-Verlauf ab — er sah nur die mitgeführte `groupId`. Ein aus der Gruppe
 * entferntes Mitglied konnte darum weiter in den Verlauf aller anderen
 * schreiben, solange seine 1:1-Pair-Leitungen standen. Diese reine Funktion
 * schließt das, analog zur Rechte-Prüfung im `group_event`-Pfad.
 *
 * Bewusst OHNE React/localStorage/i18n-Import gehalten, damit sie ohne
 * Browser-Umgebung pur testbar ist. Die geräte-übergreifende Zuordnung (welche
 * Geräte-ID spricht für welchen Mitglieder-Eintrag) wird als Vergleichs-Funktion
 * hereingereicht (`matches`), statt hier die Konto-Roster-Schicht zu ziehen.
 */

/** Nur die Geräte-ID zählt für die Prüfung. */
type MemberRef = { deviceId: string };

/**
 * Entscheidet, ob der Absender einer Gruppen-Nachricht sie in den lokalen
 * Gruppen-Verlauf schreiben darf. Zwei Riegel:
 *
 *   (1) Transport-Bindung: `senderDeviceId` ist ein SELBST-ANSPRUCH im Paket-
 *       Body. `transportPeer` ist der aus der verschlüsselten Pair-Room
 *       aufgelöste, verifizierte Peer (E2E-Session) — der Aufrufer holt ihn per
 *       `getPeerIdFromRoomId(connRoomId, myDeviceId)`. Absender-Geräte senden
 *       stets über ihre EIGENE Pair-Room, also muss der behauptete Absender exakt
 *       der Transport-Peer sein; sonst gibt sich ein noch verbundenes
 *       Ex-Mitglied als ein aktuelles aus (Spoofing).
 *   (2) Mitgliedschaft gegen die AUTORITATIVE, lokal geführte Mitgliederliste:
 *       - Bekannte Gruppe (nicht-leere Autorität): die Autorität ist maßgeblich.
 *         Ein Entferntes steht nicht mehr drin → abgewiesen. Quelle ist
 *         `loadGroupMembers` (live über `onGroupEvent`).
 *       - Unbekannte Gruppe (leere Autorität) = Bootstrap: NUR wenn der Aufrufer
 *         den Bootstrap erlaubt (`allowBootstrap`, Default an). Dann bringt die
 *         erste Nachricht Meta + Mitgliederliste selbst mit (`broughtMembers`);
 *         der Absender muss darin stehen, sonst könnte ein Fremder eine beliebige
 *         Gruppe frei erfinden.
 *
 * `matches(memberDeviceId, senderDeviceId)` entscheidet, ob ein Absender-Gerät
 * für einen Mitglieder-Eintrag steht. Default: exakte Geräte-Gleichheit —
 * Mitgliedschaft ist pro Gerät geführt, wie im `group_event`-Pfad. Ein Aufrufer,
 * dessen Mitglieder-Liste kanonisch je KONTO geführt ist, reicht stattdessen
 * eine konto-gebundene Zuordnung herein. WICHTIG: `matches` gilt NUR für die
 * Mitglieds-Zuordnung, nicht für die Transport-Bindung — die bleibt exakt.
 *
 * Fail-Verhalten (bewusst gewählt, s. Card 4.80): ein nicht autorisiertes Paket
 * wird SOFORT verworfen, NICHT zwischengepuffert. Der enge Rennfall — die erste
 * Nachricht eines frisch Hinzugefügten überholt beim Empfänger sein noch nicht
 * eingetroffenes `member_added` — heilt sich selbst: sobald das Ereignis
 * ankommt, laufen alle weiteren Nachrichten durch (bei unbekannter Gruppe greift
 * ohnehin der Bootstrap oben). Kein Quarantäne-Puffer, weil ein noch
 * verbundenes Ex-Mitglied ihn sonst mit (großen `group_file`-)Nutzlasten fluten
 * könnte; die Autorität bleibt die einzige Rechte-Basis — genau wie im
 * `group_event`-Pfad.
 */
export function isGroupMessageSenderAuthorized(args: {
  /** Aus der Pair-Room aufgelöster, verifizierter Peer (oder null bei Nicht-Pair-Room). */
  transportPeer: string | null;
  /** Der im Paket-Body behauptete Absender. */
  senderDeviceId: string | undefined;
  /** Autoritative Mitgliederliste der Gruppe VOR dem Bootstrap dieser Nachricht. */
  priorMembers: ReadonlyArray<MemberRef>;
  /** Vom Sender mitgelieferte Mitgliederliste (nur beim Bootstrap maßgeblich). */
  broughtMembers?: ReadonlyArray<MemberRef>;
  /** Geräte↔Mitglied-Zuordnung; Default exakte Gleichheit. */
  matches?: (memberDeviceId: string, senderDeviceId: string) => boolean;
  /**
   * Darf eine Nachricht eine UNBEKANNTE Gruppe (leere Autorität) über die vom
   * Sender mitgelieferte Mitgliederliste bootstrappen? Default `true`: die erste
   * Nachricht lehrt die Gruppe legitim. Ein Aufrufer, dessen Mitgliedschaft NUR
   * aus einer eigenen autoritativen Quelle kommen darf, gibt `false` — dann wird
   * eine leere Autorität fail-closed verworfen, statt der absender-kontrollierten
   * Liste zu glauben (sonst schriebe ein entferntes Ex-Mitglied bei einem
   * Empfänger mit noch leerer Autorität dauerhaft weiter).
   */
  allowBootstrap?: boolean;
}): boolean {
  const sender = args.senderDeviceId;
  // (1) Spoofing abwehren: verifizierter Transport-Peer == behaupteter Absender (exakt).
  if (!sender) return false;
  if (!args.transportPeer || args.transportPeer !== sender) return false;

  // (2) Mitgliedschaft — bekannte Gruppe über die Autorität; unbekannte Gruppe
  // (leere Autorität = Bootstrap) über die mitgelieferte Liste, aber NUR wenn der
  // Aufrufer den Bootstrap erlaubt (s. `allowBootstrap`).
  const matches = args.matches ?? ((memberDeviceId, senderDeviceId) => memberDeviceId === senderDeviceId);
  if (args.priorMembers.length > 0) {
    return args.priorMembers.some((m) => matches(m.deviceId, sender));
  }
  if (args.allowBootstrap === false) return false;
  const brought = Array.isArray(args.broughtMembers) ? args.broughtMembers : [];
  return brought.some((m) => matches(m.deviceId, sender));
}

/*
 * 2042: why a circle packet the guard refused gets no receipt — one sentence
 * per cause. The receiver writes it into its own delivery probe
 * (`noteReceiptWithheld`), never onto the wire (**P9**). All four are
 * `not-yet`: each can change without the same bytes changing, so the packet is
 * meant to come back.
 */

/** Riegel (1): the claimed sender is not the device at the other end of this line. */
export const GROUP_SENDER_NOT_LINE_WHY =
  "Der im Paket behauptete Absender ist nicht das Gerät am anderen Ende dieser Leitung (Riegel 1 der Absender-Prüfung). Keine Quittung: das Paket soll wiederkommen.";

/** Unknown circle, and this account may not enter one without its guardian's yes. */
export const GROUP_WAITS_FOR_GUARDIAN_WHY =
  "Dieser Kreis ist hier noch unbekannt, und dieses Konto kommt erst mit dem Ja seines Verwalters hinein (`mayJoinGroup`). Die Frage liegt beim Verwalter; bis er zustimmt, keine Quittung — das Paket soll danach wiederkommen.";

/** Known circle, but the sender is not (yet) provably one of its members. */
export const GROUP_SENDER_NOT_MEMBER_WHY =
  "Der Kreis ist hier bekannt, aber der Absender steht nicht in seiner Mitglieder-Liste — oder sein Gerät ist hier (noch) keinem Mitglieds-Konto zuzuordnen (`isSenderAccountProven`). Beides kann sich ändern (Mitglieder-Ereignis, beglaubigte Geräte-Liste), darum keine Quittung: das Paket soll wiederkommen.";

/** Unknown circle, and the member list the packet brought does not contain its sender. */
export const GROUP_SENDER_NOT_BROUGHT_WHY =
  "Der Kreis ist hier noch unbekannt, und in der mitgebrachten Mitglieder-Liste ist der Absender nicht zuzuordnen (`isSenderAccountProven`). Keine Quittung: das Paket soll wiederkommen.";
