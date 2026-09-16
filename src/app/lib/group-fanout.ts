/**
 * Gruppen-Lifecycle-Events an die Mitglieder verteilen (1188) — WER es bekommt,
 * und was nach dem Sende-Versuch mit jedem Empfänger passiert.
 *
 * Zwei Stücke, und der Schnitt dazwischen ist der Punkt:
 *
 *  * {@link sendGroupEventToMembers} hält **synchron** fest, wer das Ereignis
 *    bekommt, und übergibt erst danach an den asynchronen Rest.
 *  * {@link settleGroupFanout} entscheidet je Empfänger, was aus dem Versuch
 *    wird — zugestellt, in der Outbox geparkt oder verloren.
 *
 * **Warum das hier liegt und nicht mehr in `App.tsx`** (1484): Ein Austritt
 * verließ das Gerät gar nicht. `removeGroupForMe` (`group-teardown.ts`) ruft den
 * Versand auf und räumt die Mitglieder-Liste in der nächsten Zeile ab — der
 * Versand las seine Empfänger aber erst NACH seinem ersten `await`, also aus der
 * schon geleerten Liste. Keine Empfänger, keine Sendung, nichts in der Outbox:
 * niemand in der Gruppe erfuhr, dass jemand gegangen ist, und der Ausgetretene
 * hielt es für erledigt (**P16**, **P14**). Dieselbe Wurzel traf den Rauswurf:
 * `handleRemoveMember` verschickt „du bist raus", solange der Betroffene noch in
 * der Liste steht — nach dem `await` stand er nicht mehr drin, und genau er ging
 * leer aus.
 *
 * **Der Riegel dagegen ist die Bauform, nicht ein Kommentar** (**S12**):
 * `sendGroupEventToMembers` ist bewusst **nicht** `async`. In einer Funktion
 * ohne `async` kann kein `await` über die Lese-Zeilen rutschen — die Sprache
 * verbietet es, statt dass eine Regel darum bittet. Der asynchrone Teil steht
 * darunter als eigene Funktion und bekommt die Empfänger gereicht; er liest sie
 * nie selbst.
 *
 * Und weil es hier liegt statt in einer React-Komponente, misst der Prüflauf
 * (`tests/group-leave-fanout.smoke.mjs`) den ECHTEN Weg statt eines Nachbaus.
 */
import type { ShareableName } from "@/app/lib/shareable-name";
import type { P2PGroupEvent } from "@/app/lib/p2p-manager";
import { buildGroupRecipients } from "@/app/lib/app-helpers";
import {
  addGroupEventPending,
  clearSupersededGroupEventPending,
} from "@/app/lib/group-event-pending";
import {
  groupWireMeta,
  loadGroupMembers,
  refreshOwnFounderProof,
} from "@/app/lib/menschen-group-members";

/** Ein Empfänger des Fanouts: sein Gerät und der Paar-Room dorthin. */
export interface GroupFanoutTarget {
  deviceId: string;
  roomId: string;
}

/** Was der Absender beisteuert — mehr braucht der Fanout nicht. */
export interface GroupFanoutSender {
  deviceId: string;
  displayName: ShareableName;
}

/** Der Ereignis-Teil, den der Aufrufer mitbringt; den Rahmen baut der Fanout. */
export type GroupEventPartial = Omit<
  P2PGroupEvent,
  '_t' | 'senderDeviceId' | 'senderName' | 'ts' | 'groupId'
>;

/**
 * Der Transport. Bewusst hereingereicht statt importiert: er hängt an der
 * laufenden P2P-Verbindung (`App.tsx`), und nur so lässt sich der Weg oben
 * ohne Leitung messen.
 */
export type GroupEventDispatch = (
  evt: P2PGroupEvent,
  recipients: GroupFanoutTarget[],
) => Promise<boolean>;

/**
 * Ein Gruppen-Lifecycle-Event an alle aktuellen Mitglieder schicken.
 *
 * ⚠️ **Diese Funktion wird nie `async`.** Sie hält die Empfänger fest, solange
 * die Mitglieder-Liste sicher noch steht — der Aufrufer darf sie unmittelbar
 * danach abräumen (genau das tut `removeGroupForMe`). Ein `await` oberhalb der
 * Lese-Zeile gäbe den Zwischenraum zurück, in dem der Austritt 1484 verloren
 * ging; ohne `async` gibt es diesen Zwischenraum nicht.
 *
 * Sonderfall `member_added`: das frisch hinzugefügte Mitglied selbst kann mit
 * `member_added` nichts anfangen (leerer Gruppen-Spiegel, kein bekannter Owner
 * → Empfänger verwirft) — es bekommt stattdessen die volle Einladung
 * (`group_announce` mit Meta + Mitgliederliste), live wie gequeut; die übrigen
 * Mitglieder das `member_added`.
 */
export function sendGroupEventToMembers(
  me: GroupFanoutSender,
  groupId: string,
  partial: GroupEventPartial,
  dispatch: GroupEventDispatch,
): Promise<void> {
  const recipients = buildGroupRecipients(me.deviceId, loadGroupMembers(groupId));
  return deliverGroupEvent(me, groupId, partial, recipients, dispatch);
}

/**
 * Der asynchrone Rest — er bekommt die Empfänger gereicht und liest sie nie
 * selbst. Was hier noch aus dem Speicher kommt, darf nachlaufen: der
 * Gründer-Nachweis und die Mitglieder-Liste IM PAKET müssen zueinander passen
 * (siehe unten), nicht zum Stand von vorhin.
 */
async function deliverGroupEvent(
  me: GroupFanoutSender,
  groupId: string,
  partial: GroupEventPartial,
  recipients: GroupFanoutTarget[],
  dispatch: GroupEventDispatch,
): Promise<void> {
  // 1380: Ist das meine gebundene Gruppe, den Gründer-Nachweis VOR dem Bauen
  // des Ereignisses auf den jetzigen Mitgliedsstand bringen. Sonst reiste die
  // neue Liste mit dem Fingerabdruck der alten, und der Empfänger nähme sie
  // nur als Hörensagen (er könnte damit keinen gefälschten Spiegel heilen).
  // Nachziehen tut das ohnehin `saveGroupMembers` — aber nebenher, also ohne
  // Zusage, dass es vor dem Senden fertig ist.
  //
  // Ist die Gruppe inzwischen weg (Austritt), fällt das von selbst aus: ohne
  // Meta stellt der Nachweis nichts aus und weckt nichts wieder auf.
  //
  // Und er darf die Sendung nicht mit sich reißen: der Nachweis ist eine
  // Zugabe zur MITGLIEDERLISTE im Paket, das `left` trägt gar keine. Stolpert
  // er (kein `crypto.subtle`, Speicher weg), reist der ältere Nachweis mit —
  // der Empfänger nimmt die Liste dann als Hörensagen, was schlechter ist als
  // ein frischer und viel besser als gar kein Ereignis. Für den Austritt ist
  // genau das die Zusage aus `removeGroupForMe`: er scheitert nie am Versand.
  try { await refreshOwnFounderProof(groupId); } catch { /* siehe oben */ }
  if (recipients.length === 0) return;
  const base = {
    _t: 'group_event' as const,
    groupId,
    senderDeviceId: me.deviceId,
    senderName: me.displayName,
    ts: new Date().toISOString(),
  };
  if (partial.action === 'member_added' && partial.member) {
    const addedId = partial.member.deviceId;
    const toAdded = recipients.filter((r) => r.deviceId === addedId);
    const toRest = recipients.filter((r) => r.deviceId !== addedId);
    if (toAdded.length > 0) {
      // FRISCH gelesen, nicht aus den Empfängern zusammengesetzt: diese Liste
      // reist im Paket und muss zu dem Nachweis passen, den `groupWireMeta`
      // gleich daneben legt — und der deckt den Stand, den `refreshOwnFounderProof`
      // eben gesehen hat (1380).
      const members = loadGroupMembers(groupId);
      void dispatch({
        ...base,
        action: 'group_announce',
        groupMeta: groupWireMeta(groupId),
        members: members.map((m) => ({
          deviceId: m.deviceId,
          displayName: m.displayName,
          avatar: m.avatar,
          role: m.role,
        })),
      }, toAdded);
    }
    if (toRest.length > 0) await dispatch({ ...base, ...partial }, toRest);
    return;
  }
  await dispatch({ ...base, ...partial }, recipients);
}

/**
 * Was nach dem Sende-Versuch mit jedem Empfänger passiert. Nicht erreichte
 * (offline ODER fail-closed auf der noch ungeprüften Leitung) bekommen das
 * Ereignis pro Ziel-Room in die Event-Outbox + einen inhaltsfreien Weck-Ruf —
 * der Reconnect-Flush reicht nach. Bei ERFOLGREICHER Zustellung werden
 * überholte Queue-Einträge desselben Rooms geräumt (das frische Event ist neuer
 * als alles Wartende), sonst spielte der nächste Flush einen veralteten Stand
 * nach.
 *
 * **Seit 1758/1846 ist das hier nicht mehr das ERSTE Parken.** Der Aufrufer
 * merkt jeden Empfänger schon vor dem Auffächern vor (`dispatchGroupEvent`,
 * `App.tsx`) — sonst verlöre ein Abbruch mitten im Fanout alle Mitglieder, die
 * noch gar nicht an der Reihe waren, weil diese Abrechnung dann nie läuft. Beide
 * Zeilen unten bleiben trotzdem stehen und sind dadurch nicht überflüssig: sie
 * sind der Fall „gesendet, aber nicht angekommen", und `addGroupEventPending`
 * legt für dasselbe Ereignis kein Doppel an (gleicher Schlüssel = überholt).
 * Was sie zusätzlich leisten, ist die Zusage unten — ob das Parken WIRKLICH
 * geklappt hat, weiß nur der Rückgabewert.
 *
 * **Das Parken läuft absichtlich NACH dem Austritts-Aufräumen.** `leaveGroup`
 * räumt die wartenden Ereignisse dieser Gruppe aus allen Outboxen — liefe der
 * Fanout davor zu Ende, nähme es das eigene `left` gleich mit. Weil
 * `removeGroupForMe` synchron durchläuft und hier alles hinter einem `await`
 * hängt, kommt diese Zeile immer danach. Wer den Austritt „sauberer" abwarten
 * lässt, dreht genau das um.
 *
 * Der Rückgabewert sagt, ob JEDER Empfänger versorgt ist (1414s): zugestellt
 * oder verlässlich geparkt. Offline zählt also als versorgt — die Outbox ist
 * das Netz. Was NICHT zählt: ein Parken, das am vollen Speicher gescheitert
 * ist, und ein Empfänger, für den gar kein Ergebnis kam. In beiden Fällen ist
 * das Ereignis nirgends, und wer eine Zusage daran hängt, muss es wissen
 * (**P16**). Der Best-effort-Versand darf den Wert weiter ignorieren.
 */
export function settleGroupFanout(
  evt: P2PGroupEvent,
  recipients: readonly GroupFanoutTarget[],
  results: ReadonlyArray<{ deviceId: string; delivered: boolean }>,
  wake: (deviceId: string) => void,
): boolean {
  let versorgt = 0;
  for (const r of results) {
    const target = recipients.find((x) => x.deviceId === r.deviceId);
    if (!target) continue;
    if (r.delivered) {
      clearSupersededGroupEventPending(target.roomId, evt);
      versorgt++;
      continue;
    }
    if (addGroupEventPending(target.roomId, target.deviceId, evt)) versorgt++;
    wake(r.deviceId);
  }
  return versorgt === recipients.length;
}
