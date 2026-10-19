/**
 * „Gruppe entfernen" — der EINE Weg (11.26).
 *
 * Eine Gruppe zu entfernen heißt: sie geht bei MIR weg, auf allen meinen
 * Geräten. Die anderen Mitglieder behalten sie; sie erfahren nur, dass ich raus
 * bin (`left`-Event). Ein „für alle auflösen" gibt es NICHT — das würde fremde
 * Inhalte löschen, die uns nicht gehören.
 *
 * Warum diese Datei: es gibt zwei Einstiege (Kreis → Bereiche-Blatt, 11.26; und
 * Gruppen-Profil → „Gruppe verlassen", 4.15), und beide müssen dasselbe tun.
 * Stünde die Aufräum-Arbeit zweimal im Code, liefe sie unweigerlich auseinander
 * — der eine Weg räumte die Pinnwand mit, der andere nicht.
 *
 * Was geräumt wird (R6 — Daten nur so lange wie nötig): nicht nur die
 * Stammdaten (Meta + Mitglieder), sondern JEDER Topf, der an der Gruppen-
 * Kennung hängt — Momente, Pinnwand, Abstimmungen, Kosten, Wer-bringt-was,
 * Budget, Stundenpläne, Bereichs-Schalter, Anhang-Blobs, Chat-Verlauf samt Medien, wartende
 * Pakete in den Outboxen und die angefangenen Entwürfe. Sonst bliebe genau das
 * liegen, was am meisten über die Gruppe erzählt — unsichtbar, aber da.
 *
 * Rein lokal: keine dieser Räumungen schickt eine Lösch-Notiz an die anderen
 * Mitglieder. Die Lösch-Notizen, die entstehen (Gruppe, Momente,
 * Bereichs-Schalter), gehen ausschließlich über den Daten-Verteiler an MEINE
 * eigenen Geräte — dort steht derselbe Stand, und ohne sie käme die Gruppe beim
 * nächsten Abgleich zurück.
 */
import { dropGroupInviteResult } from "@/app/lib/group-invite-status";
import { clearRefusedGroupMove, clearRefusedGroupMoveByAnnounced } from "@/app/lib/group-move-refused";
import { leaveGroup, setGroupTeardownHook } from "@/app/lib/menschen-group-members";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { clearChatLocal, removePersistedChat, removeGroupPendingLocal } from "@/app/lib/chats";
import { setChatMuted } from "@/app/lib/chat-mute";
import { removeCallLogEntriesFor, clearCallsSeenFor } from "@/app/lib/calls";
import { clearDraft } from "@/app/lib/drafts";
import { removeGroupMomentsLocal, removeGroupMomentPendingLocal } from "@/app/lib/moments";
import { removeGroupPinboardLocal } from "@/app/lib/pinboard";
import { removeGroupPollsLocal } from "@/app/lib/poll";
import { removeGroupBringListsLocal } from "@/app/lib/bring-list";
import { removeGroupFoodOffersLocal } from "@/app/lib/food-offers";
import { removeGroupTimetableLocal } from "@/app/lib/group-timetable";
import { removeGroupCostsLocal } from "@/app/lib/cost-split";
import { removeGroupBudgetLocal } from "@/app/lib/group-budget";
import { removeGroupAreaState } from "@/app/lib/group-areas";
import { removeGroupSettings } from "@/app/lib/menschen-groups";
import { deleteAttachmentsForGroup } from "@/app/lib/group-attachments";
import { removeGroupEventPendingForGroup } from "@/app/lib/group-event-pending";
import { clearGroupAdmission } from "@/app/lib/group-guardian-admission";

/**
 * Alles an einer Gruppen-Kennung LÖSEN, außer den Stammdaten (Meta +
 * Mitglieder). Getrennt von {@link removeGroupForMe}, weil der Weg auch dann
 * gebraucht wird, wenn die Stammdaten schon weg sind: hat ein ANDERES meiner
 * Geräte die Gruppe entfernt, kommt hier nur die Lösch-Notiz an — die räumt
 * Meta, Mitglieder und Chat-Eintrag, und ohne diesen Aufruf bliebe der ganze
 * Rest auf dem Zweitgerät als unsichtbare Waise liegen.
 *
 * Der Chat-Eintrag wird bewusst MIT geräumt: ohne ihn steht die Gruppe in
 * keiner Liste mehr, und genau das ist gemeint.
 */
export function purgeGroupContentLocal(groupId: string): void {
  if (!groupId) return;

  // Inhalts-Töpfe. Jeder räumt zusätzlich, was von ihm noch in den
  // Leitungs-Outboxen wartet — sonst schickte der nächste Reconnect Inhalte
  // einer Gruppe nach, die es hier gar nicht mehr gibt.
  removeGroupMomentsLocal(groupId);
  removeGroupPinboardLocal(groupId);
  removeGroupPollsLocal(groupId);
  removeGroupBringListsLocal(groupId);
  removeGroupFoodOffersLocal(groupId);
  removeGroupTimetableLocal(groupId);
  removeGroupCostsLocal(groupId);
  removeGroupBudgetLocal(groupId);

  // Einstellungen der Gruppe: Bereichs-Schalter (geteilt + persönlich
  // ausgeblendet) und die Anruf-Knopf-Einstellung.
  removeGroupAreaState(groupId);
  removeGroupSettings(groupId);

  // Die Bytes hinter Pinnwand-Fotos und Kosten-Belegen liegen in IndexedDB,
  // nicht am Eintrag — sie fallen mit dem Eintrag NICHT von selbst weg.
  // Bewusst nicht abgewartet: der Rest der Räumung darf nicht daran hängen, ob
  // IndexedDB gerade antwortet.
  void deleteAttachmentsForGroup(groupId);

  // Chat: Verlauf + Medien + alle wartenden Nachrichten dieses Raums, dann der
  // Eintrag aus der Liste. Bei einer Gruppe ist die Raum-Kennung die
  // Gruppen-Kennung.
  clearChatLocal(groupId);
  removePersistedChat(groupId);
  setChatMuted(groupId, false);
  removeCallLogEntriesFor(groupId);
  clearCallsSeenFor(groupId);

  // Das Ergebnis des eigenen Einladungs-Versands (1950) — es gehört zu einer
  // Gruppe, die es hier nicht mehr gibt, und hat danach nichts mehr zu sagen
  // (**R6**).
  dropGroupInviteResult(groupId);

  // 1705j: Und die Absage über eine nicht bestätigte Umzugs-Ankündigung — in
  // BEIDEN Richtungen, denn sie hängt an zwei Kennungen.
  //
  //  * `clearRefusedGroupMove` — die Gruppe, die dieses Gerät HÄLT, geht weg.
  //  * `clearRefusedGroupMoveByAnnounced` — die ANGEKÜNDIGTE Gruppe geht weg.
  //
  // Die zweite fehlte, und das war ein Fehler mit einer eigenen Pointe (Befund
  // des Testers): In der Gestalt „daneben steht jetzt eine zweite Gruppe" sagt
  // der Satz dem Menschen, er solle entscheiden, welche er benutzt — der Weg
  // dahin ist, die zweite zu entfernen (11.26). Tat er genau das, blieb die
  // Zeile stehen und fiel still auf den dritten Satz zurück, der gar keinen
  // Ausweg nennt. Die Zeile überlebte also ausgerechnet den Ausweg, auf den
  // sie selbst zeigt. 0.1.80 verbietet diesen Rückfall ausdrücklich: wer
  // wegräumt, hat entschieden — dann geht die Zeile MIT.
  //
  // WARUM BEIDE HIER STEHEN UND NICHT AN DEN AUFRUFERN (**S12**). Vier Wege
  // münden in diese Funktion, und an jedem wird eine Gruppen-Kennung
  // ausgemustert: „Gruppe entfernen", die Lösch-Notiz eines anderen eigenen
  // Geräts, der eigene Umzug und das Folgen. Jeder einzelne müsste sonst daran
  // denken — und genau daran ist es gescheitert, denn der eine, der es tat,
  // dachte nur an die eine Richtung. Die beiden Keyings können einander dabei
  // nicht in die Quere kommen: eine GEHALTENE Kennung ist immer eine alte, eine
  // ANGEKÜNDIGTE immer eine gebundene (der Empfangs-Weg merkt nichts anderes).
  clearRefusedGroupMove(groupId);
  clearRefusedGroupMoveByAnnounced(groupId);

  // Angefangene, nie abgeschickte Texte an dieser Gruppe (Kladde, rein lokal).
  clearDraft(`chat:${groupId}`);
  clearDraft(`chat-editing:${groupId}`);
  clearDraft(`kreis-pinboard:${groupId}`);
  clearDraft(`kreis-pinboard-link:${groupId}`);
  clearDraft(`kreis-moment:${groupId}`);
}

/**
 * Eine Gruppe bei mir entfernen — der Weg, den BEIDE Einstiege nehmen.
 *
 * `announceLeft` verschickt das `left`-Event an die verbleibenden Mitglieder.
 * Es läuft ZUERST, denn es baut seine Empfänger aus der Mitglieder-Liste, die
 * der nächste Schritt wegräumt. Wer keinen Fanout hat (oder ihn nicht braucht),
 * lässt es weg — die Räumung läuft trotzdem.
 *
 * **Was der Rückruf leisten muss** (1484): seine Empfänger SYNCHRON festhalten.
 * Hier wird nicht gewartet — die Räumung steht in der nächsten Zeile, und ein
 * Rückruf, der die Mitglieder-Liste erst nach seinem ersten `await` liest, liest
 * eine leere. Genau daran ging der Austritt still verloren: kein Empfänger,
 * keine Sendung, nichts in der Outbox, und für alle anderen war der
 * Ausgetretene weiter dabei (**P16**). Der Riegel dafür sitzt beim Rückruf
 * selbst — `sendGroupEventToMembers` (`group-fanout.ts`) ist bewusst nicht
 * `async`, damit dort gar kein `await` davor rutschen kann (**S12**).
 *
 * **Gewartet wird trotzdem nicht, und das ist Absicht.** Der Austritt darf nie
 * daran scheitern, dass der Versand stolpert. Der Versand läuft nach dem
 * Festhalten der Empfänger nebenher weiter und parkt sein `left` erst danach in
 * der Outbox — also NACH `leaveGroup`, das die wartenden Ereignisse dieser
 * Gruppe räumt. Läuft die Räumung erst, wenn der Versand durch ist, dreht sich
 * genau diese Reihenfolge um: das `left` liegt dann schon in der Outbox, wenn
 * `leaveGroup` sie leerräumt, und ist wieder weg.
 *
 * **Ein `await` an dieser Stelle bewirkt heute aber NICHTS — es fühlt sich nur
 * so an.** Der Rückruf ist `() => void`, und beide Einstiege reichen ihn als
 * `void sendGroupEventToMembers(…)` herein; er gibt gar kein Versprechen zurück.
 * `await announceLeft?.()` wartet also einen Mikrotask auf `undefined`, und das
 * `left` überlebt (gemessen vom Tester, der genau diesen Mutanten zuerst
 * versuchte und einen Blindgänger bekam). Wer den Absatz oben „befolgt" und hier
 * ein `await` setzt, ändert nichts und glaubt, er hätte etwas gedreht.
 *
 * Gefährlich wird es erst, wenn jemand die **Bauform** ändert: den Rückruf ein
 * Versprechen zurückgeben lässt, oder die Räumung hinter einen Zeitgeber legt.
 * Genau so steht der Fall im Prüflauf (`group-leave-fanout-ui.spec.ts`,
 * GEGENPROBE B) — die Semantik nachgestellt, nicht das `await`.
 */
export function removeGroupForMe(groupId: string, announceLeft?: () => void): void {
  if (!groupId) return;
  // Der Austritt darf nicht daran scheitern, dass der Fanout stolpert: sonst
  // stünde die Gruppe weiter da, obwohl der Mensch sie weghaben wollte.
  // 0.1.78: whoever was already taken out has nobody left to tell — the others
  // accept nothing from a non-member, and in this state what leaves the device
  // is gone. Asked BEFORE `leaveGroup`, which takes the list and the mark.
  if (!groupMembershipEnded(groupId)) {
    try { announceLeft?.(); } catch { /* best-effort, wie jeder P2P-Versand */ }
  }
  // Stammdaten: Mitglieder + Meta (die Lösch-Notiz der Meta nimmt die Gruppe
  // auf allen meinen Geräten weg) + noch wartende Gruppen-Events.
  leaveGroup(groupId);
  // 2950e: a guardian's yes covered this membership, not every later one.
  clearGroupAdmission(groupId);
  purgeGroupContentLocal(groupId);
  forgetGroupQueuesLocal(groupId);
}

/**
 * 1875f: what of this circle still waits in the PAIR rooms with its members —
 * circle text in the pot, circle files, moment packets that name the circle.
 * A queue ends with the relation it serves; my membership has ended.
 *
 * Deliberately NOT part of {@link purgeGroupContentLocal}: that one also runs
 * after a circle MOVE (`group-move.ts`), where these entries are rewritten to
 * the new id — the file rewrite runs asynchronously, and a clearing next to it
 * could take files that were about to move.
 */
function forgetGroupQueuesLocal(groupId: string): void {
  void removeGroupPendingLocal(groupId);
  removeGroupMomentPendingLocal(groupId);
}

/**
 * The deletion note of another of my devices: the whole exit, as far as it is
 * local. `leaveGroup` does not run here (the note already took meta and
 * members), so the waiting circle events go here — this device parks no `left`
 * of its own.
 */
function applyGroupExitFromSisterDevice(groupId: string): void {
  // 2950e: the sibling's own removal of the yes travels in its pot; this is
  // the same end for the case the group note arrives first.
  clearGroupAdmission(groupId, { travel: false });
  purgeGroupContentLocal(groupId);
  removeGroupEventPendingForGroup(groupId);
  forgetGroupQueuesLocal(groupId);
}

/**
 * Den Aufräum-Haken für die Lösch-Notiz eines anderen eigenen Geräts setzen.
 * Gehört in die Sync-Init-Kette (App-Start), VOR `initGroupSync()` — sonst
 * könnte eine früh eintreffende Notiz nur die halbe Räumung auslösen.
 *
 * Warum ein Haken und kein direkter Aufruf: `menschen-group-members.ts` ist die
 * unterste Schicht und wird von den Inhalts-Töpfen selbst importiert. Riefe sie
 * hier hinauf, entstünde ein Import-Ring — und der schlägt nicht als Fehler auf,
 * sondern als leerer Wert zur Ladezeit.
 */
export function initGroupTeardown(): void {
  setGroupTeardownHook(applyGroupExitFromSisterDevice);
}
