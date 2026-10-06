/**
 * „Diese Gruppe habe ich entfernt" — das Gedächtnis dazu (1599).
 *
 * ANLASS. Aras, 1599: „Auf Handy habe ich Gruppe gelöscht aber am Windows PC
 * ist es nicht angekommen." `group-teardown.ts` sagt zu: entfernen heißt, sie
 * geht bei MIR weg, auf allen meinen Geräten. Die Kette dorthin ist heil —
 * gemessen an zwei echten Geräten über alle drei Zustell-Formen (Live-Ereignis,
 * Delta nach dem Wiedersehen, Voll-Stand). Was fehlte, war die DAUER: eine
 * einzige Gruppen-Nachricht oder ein `meta_updated` eines verbliebenen
 * Mitglieds legte Meta, Mitglieder und Karte wieder an — und `syncUpsert`
 * räumte dabei die Lösch-Notiz gleich mit weg, sodass die Gruppe von diesem
 * Gerät aus auch noch an meine übrigen zurückfloss.
 *
 * WARUM DAS GENAU EIN GERÄT TRIFFT, und darum aussieht wie „nicht angekommen":
 * der Mitglieder-Fanout wählt je PERSON ein Gerät (`buildGroupRecipients` nimmt
 * die kanonische Kennung, nicht jedes Gerät). Wer mir in der Gruppe schreibt,
 * erreicht also EINES meiner Geräte — und nur dort stand sie wieder da.
 *
 * KEIN ZWEITES GEDÄCHTNIS. Gemessen wird an der Lösch-Notiz, die der
 * Daten-Verteiler ohnehin führt (`device-sync-tombstones.ts`): sie entsteht auf
 * dem löschenden Gerät (`syncRemove`) wie auf dem empfangenden
 * (`applyIncomingRemove`), sie verfällt nach 180 Tagen wie jede andere, und ein
 * legitimes Wieder-Anlegen hebt sie ohnehin auf. Ein eigener Merker daneben
 * liefe irgendwann auseinander.
 *
 * EIGENE DATEI, weil drei Schichten sie brauchen und die unterste die oberen
 * nicht importieren darf: `menschen-group-members.ts` (Meta + Mitglieder),
 * `chats.ts` (die Karte) und der Empfangs-Weg. Dieselbe Bauform und dieselbe
 * Begründung wie `group-move-log.ts`, das direkt daneben genau dasselbe für die
 * umgezogene Kennung tut.
 */
import { tombstonedAt, clearTombstone } from "@/app/lib/device-sync-tombstones";
import { clearDoneGroupInvitation } from "@/app/lib/group-invitation-done";

/**
 * Der Topf-Name des Gruppen-Abgleichs. Steht HIER und nicht bei
 * `definePot<SyncedGroup>(…)`, damit es genau eine Quelle gibt: eine zweite
 * Schreibweise des Namens fiele nirgends auf, sie fragte nur für immer einen
 * Topf ab, den es nicht gibt — und die Antwort wäre „nichts gelöscht".
 */
export const GROUP_POT = "group";

/**
 * Habe ich diese Gruppe entfernt? Steht ihre Lösch-Notiz noch, ja.
 *
 * Für eine Gruppe, in der ich bin, ist das nie wahr: jede eigene Änderung
 * (`syncUpsert`) und jeder übernommene fremde Stand räumen die Notiz weg.
 */
export function groupRemovedByMe(groupId: string): boolean {
  return !!groupId && tombstonedAt(GROUP_POT, groupId) > 0;
}

/**
 * 2943: WHEN did I remove it (epoch ms, 0 = not removed)? An invitation back
 * into a group I removed counts only with a founder proof issued AFTER this
 * moment — an older proof (one a removed member kept) says nothing about a
 * wish to have me back.
 */
export function groupRemovedAt(groupId: string): number {
  return groupId ? tombstonedAt(GROUP_POT, groupId) : 0;
}

/**
 * Echte Wieder-Aufnahme: die Notiz fällt, die Gruppe darf hier neu entstehen.
 *
 * DER EINZIGE WEG ZURÜCK, und er ist bewusst schmal: aufgenommen wird man mit
 * einer EINLADUNG (`group_announce`) — nicht dadurch, dass jemand in der Gruppe
 * redet. `member_added` taugt dafür nicht und braucht darum keinen eigenen Weg:
 * es verlangt einen Absender, der in MEINEM Spiegel `owner` ist, und mein
 * Spiegel ist nach dem Entfernen leer.
 *
 * Aufgerufen wird das erst, NACHDEM der Empfangs-Weg seine Rechte- und
 * Stufen-Schranken durchlaufen hat. Vorher hübe eine blosse Behauptung vom
 * Draht die Notiz auf (**S17**), und der nächste Streuner legte die Gruppe
 * wieder an.
 */
export function readmitGroup(groupId: string): void {
  if (!groupId) return;
  clearTombstone(GROUP_POT, groupId);
  // 2170p (card 0.1.87): the row about an invitation that went through and
  // produced no group reads its branch off this very note. The note falls only
  // where an invitation or the group came through — so the row is over, and it
  // goes instead of flipping to a sentence whose claim nobody compared.
  clearDoneGroupInvitation(groupId);
}
