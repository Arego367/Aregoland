/**
 * 860: Absender-Mitgliedschafts-Prüfung für eingehende Gruppen-Nachrichten
 * (`group_msg` / `group_file`, normale `group-` wie Familien-`fg-`).
 *
 * Hintergrund: Der Gruppen-Empfang legte eingehende Pakete UNGEPRÜFT im lokalen
 * Gruppen-Verlauf ab — er sah nur die mitgeführte `groupId`. Ein aus der
 * Gruppe/Familie entferntes Mitglied konnte darum weiter in den Verlauf aller
 * anderen schreiben, solange seine 1:1-Pair-Leitungen standen. Diese reine
 * Funktion schließt das, analog zur Rechte-Prüfung im `group_event`-Pfad.
 *
 * Bewusst OHNE React/localStorage/i18n-Import gehalten, damit sie ohne
 * Browser-Umgebung pur testbar ist. Die geräte-übergreifende Zuordnung (welche
 * Geräte-ID spricht für welchen Mitglieder-Eintrag) wird als Vergleichs-Funktion
 * hereingereicht (`matches`), statt hier die Konto-Roster-Schicht zu ziehen.
 */

/** Nur die Geräte-ID zählt für die Prüfung — passt auf `GroupMember` wie `FamilyGroupMember`. */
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
 *         Ein Entferntes steht nicht mehr drin → abgewiesen. Der Aufrufer wählt
 *         die richtige Quelle je Gruppen-Sorte (normale Gruppe:
 *         `loadGroupMembers`, live über `onGroupEvent`; Familien-Gruppe:
 *         `getFamilyGroup().members`, live über `onFamilyGroup` — NICHT der nur
 *         beim Kreis-Screen materialisierte Spiegel).
 *       - Unbekannte Gruppe (leere Autorität) = Bootstrap: NUR wenn der Aufrufer
 *         den Bootstrap erlaubt (`allowBootstrap`, Default an). Dann bringt die
 *         erste Nachricht Meta + Mitgliederliste selbst mit (`broughtMembers`);
 *         der Absender muss darin stehen, sonst könnte ein Fremder eine beliebige
 *         Gruppe frei erfinden. Familien-`fg-` verbieten den Bootstrap
 *         (`allowBootstrap:false`, 860b): ihre Mitgliedschaft kommt einzig aus der
 *         autoritativen `getFamilyGroup`-Liste, nie aus einer Chat-Nachricht →
 *         leere fg-Autorität wird fail-closed verworfen (Details am Feld unten).
 *
 * `matches(memberDeviceId, senderDeviceId)` entscheidet, ob ein Absender-Gerät
 * für einen Mitglieder-Eintrag steht. Default: exakte Geräte-Gleichheit (normale
 * Gruppen — Mitgliedschaft ist dort pro Gerät, wie im `group_event`-Pfad).
 * Familien-Gruppen reichen `isSenderAccountBound` herein, damit ein Zweitgerät
 * legitim für den kanonischen Mitglieder-Eintrag desselben Kontos sprechen kann
 * (wie der `onFamilyGroup`-Handler selbst). WICHTIG: `matches` gilt NUR für die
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
   * Sender mitgelieferte Mitgliederliste bootstrappen? Default `true` (normale
   * `group-`: die erste Nachricht lehrt die Gruppe legitim). Für Familien-`fg-`
   * gibt der Aufrufer `false` (860b): fg-Mitgliedschaft wird AUSSCHLIESSLICH über
   * die autoritative `getFamilyGroup`-Liste (Pfad `onFamilyGroup`) gelernt, NIE
   * aus einer Chat-Nachricht. Sonst schriebe ein entferntes Ex-Mitglied bei einem
   * Empfänger, dessen fg-Autorität (noch) leer ist, DAUERHAFT weiter — die
   * mitgelieferte Liste ist absender-kontrolliert. Leere fg-Autorität → fail-
   * closed verwerfen; heilt sich, sobald die Familien-Gruppe über `onFamilyGroup`
   * ankommt (dann trägt die Autorität, und der reguläre Chat-Bootstrap im Handler
   * legt die Karte an). Ein per Chat gebootstrappter fg-Eintrag wäre ohnehin eine
   * hohle Hülle (kein Momente-Publikum, keine Verwalter-Auflösung).
   */
  allowBootstrap?: boolean;
}): boolean {
  const sender = args.senderDeviceId;
  // (1) Spoofing abwehren: verifizierter Transport-Peer == behaupteter Absender (exakt).
  if (!sender) return false;
  if (!args.transportPeer || args.transportPeer !== sender) return false;

  // (2) Mitgliedschaft — bekannte Gruppe über die Autorität; unbekannte Gruppe
  // (leere Autorität = Bootstrap) über die mitgelieferte Liste, aber NUR wenn der
  // Aufrufer den Bootstrap erlaubt (fg- verbietet ihn, s. `allowBootstrap`).
  const matches = args.matches ?? ((memberDeviceId, senderDeviceId) => memberDeviceId === senderDeviceId);
  if (args.priorMembers.length > 0) {
    return args.priorMembers.some((m) => matches(m.deviceId, sender));
  }
  if (args.allowBootstrap === false) return false;
  const brought = Array.isArray(args.broughtMembers) ? args.broughtMembers : [];
  return brought.some((m) => matches(m.deviceId, sender));
}
