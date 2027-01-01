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
import { forgetClearedHere } from "@/app/lib/chat-removals";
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
import { removeGroupPointsLocal } from "@/app/lib/group-points";
import { removeGroupAreaState } from "@/app/lib/group-areas";
import { removeGroupSettings } from "@/app/lib/menschen-groups";
import { deleteAttachmentsForGroup } from "@/app/lib/group-attachments";
import { removeGroupEventPendingForGroup } from "@/app/lib/group-event-pending";
import { clearGroupAdmission } from "@/app/lib/group-guardian-admission";
import { houseRoles, houseText } from "@/app/lib/core/house-core";

// 4011h: WHAT a group's end clears and in WHICH order — the `left`
// announcement only while I am a member and before the master data go, the
// guardian's yes, the content stores, the drafts, the pair-room queues — is the
// core's plan (`core/src/cards/house/group_end.rs`); each store is cleared here
// by its own function.

/**
 * The stores' own functions by the plan's step names. Built at the call, not
 * at load: these modules sit in the lib import cycle (3421).
 */
function storeSteps(): Record<string, (groupId: string) => unknown> {
  return {
    moments: removeGroupMomentsLocal,
    pinboard: removeGroupPinboardLocal,
    polls: removeGroupPollsLocal,
    bringLists: removeGroupBringListsLocal,
    foodOffers: removeGroupFoodOffersLocal,
    timetable: removeGroupTimetableLocal,
    costs: removeGroupCostsLocal,
    budget: removeGroupBudgetLocal,
    points: removeGroupPointsLocal,
    areaState: removeGroupAreaState,
    settings: removeGroupSettings,
    // The bytes behind pinboard photos and cost receipts live in IndexedDB —
    // deliberately not awaited: the rest must not hang on IndexedDB.
    attachments: (id) => { void deleteAttachmentsForGroup(id, "group"); },
    clearChat: (id) => { clearChatLocal(id); forgetClearedHere(id); },
    removeChat: removePersistedChat,
    unmute: (id) => setChatMuted(id, false),
    callLog: removeCallLogEntriesFor,
    callsSeen: clearCallsSeenFor,
    inviteResult: dropGroupInviteResult,
    refusedMove: clearRefusedGroupMove,
    refusedMoveByAnnounced: clearRefusedGroupMoveByAnnounced,
    leaveGroup,
    clearAdmission: (id) => clearGroupAdmission(id),
    clearAdmissionHere: (id) => clearGroupAdmission(id, { travel: false }),
    eventPending: removeGroupEventPendingForGroup,
    // 1875f: what of this circle still waits in the PAIR rooms with its members.
    pendingLocal: (id) => { void removeGroupPendingLocal(id); },
    momentPendingLocal: removeGroupMomentPendingLocal,
  };
}

/** Carries the core's plan out, step by step, in its order. */
function carryOut(groupId: string, way: "remove" | "content" | "sister", ended = false, announceLeft?: () => void): void {
  const steps = houseRoles<string[]>("groupTeardownPlan", { groupId: houseText(groupId), way: houseText(way), ended: houseText(ended) });
  const table = storeSteps();
  for (const step of steps) {
    if (step === "announce") {
      // Best-effort, like every P2P send: the exit must not fail on the fanout.
      try { announceLeft?.(); } catch { /* best-effort, wie jeder P2P-Versand */ }
    } else if (step.startsWith("draft:")) {
      clearDraft(step.slice("draft:".length));
    } else {
      table[step]?.(groupId);
    }
  }
}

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
  // The content stores (each also clears what of it still waits in the line
  // outboxes), the group's settings, the attachment bytes (IndexedDB), the chat
  // with its history and its list entry (for a group the room id is the group
  // id), the mute, the call log, the own invitation result (1950, R6), the
  // refusal of an unconfirmed move in BOTH directions (1705j: the held id and
  // the announced id — both here, not at the four callers, S12), and the
  // started, never sent texts.
  carryOut(groupId, "content");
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
  // Then the master data (members + meta — the meta's deletion note takes the
  // group off all my devices — + waiting group events), the guardian's yes
  // (2950e: it covered this membership, not every later one), the content and
  // the pair-room queues: the core's plan, carried out in its order.
  carryOut(groupId, "remove", groupMembershipEnded(groupId), announceLeft);
}

// 1875f: the pair-room queues (circle text in the pot, circle files, moment
// packets that name the circle) end with the relation they serve. Deliberately
// NOT part of the content plan: that one also runs after a circle MOVE
// (`group-move.ts`), where these entries are rewritten to the new id.

/**
 * The deletion note of another of my devices: the whole exit, as far as it is
 * local. `leaveGroup` does not run here (the note already took meta and
 * members), so the waiting circle events go here — this device parks no `left`
 * of its own.
 */
function applyGroupExitFromSisterDevice(groupId: string): void {
  // 2950e: the sibling's own removal of the yes travels in its pot; this is
  // the same end for the case the group note arrives first (`travel: false`).
  carryOut(groupId, "sister");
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
