/**
 * Gruppen-Lifecycle-Events an die Mitglieder verteilen (1188) — WER es bekommt,
 * und was nach dem Sende-Versuch mit jedem Empfänger passiert.
 *
 * Zwei Stücke, und der Schnitt dazwischen ist der Punkt:
 *
 *  * {@link sendGroupEventToMembers} hält **synchron** fest, wer das Ereignis
 *    bekommt, und übergibt erst danach an den asynchronen Rest.
 *  * {@link groupFanoutServed} liest am Ergebnis der Zustell-Tür ab, ob jeder
 *    Empfänger versorgt ist — zugestellt oder verlässlich vorgemerkt (1758m).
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
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import type { P2PGroupEvent } from "@/app/lib/p2p-manager";
import { buildGroupRecipients } from "@/app/lib/app-helpers";
import { logDiag } from "@/app/lib/diagnostics";
import { groupMembershipEnded } from "@/app/lib/group-membership-ended";
import { memberListMayCarryMyName } from "@/app/lib/shared-contact-profiles";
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
  // 2786e: taken out of this group (0.1.78) — no event of mine goes into it.
  // The screens hide every way there; this is the layer below them.
  if (groupMembershipEnded(groupId, me.deviceId)) return Promise.resolve();
  const recipients = buildGroupRecipients(me.deviceId, loadGroupMembers(groupId));
  // 2943 (Tile 4 audit K8): every caller fires this with `void` — a throw in
  // the delivery must end in the diagnosis, not as an unhandled rejection.
  return deliverGroupEvent(me, groupId, partial, recipients, dispatch).catch((err) => {
    logDiag('delivery', 'Kreis-Ereignis nicht verschickt', `${partial.action} · ${String((err as Error)?.message ?? err)}`);
  });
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
  // 3005 (security review, 87104f61): `senderName` is MY name, and it goes to
  // each recipient over his own sealed line — so the same rule as for my
  // profile applies per recipient ({@link memberListMayCarryMyName} on him
  // alone): who may not see „Persönliche Daten" gets the event without a name
  // and resolves me himself (contact, shared profile, id).
  const send = (evt: P2PGroupEvent, to: GroupFanoutTarget[]) => dispatchNameGated(evt, to, dispatch);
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
      send({
        ...base,
        action: 'group_announce',
        groupMeta: groupWireMeta(groupId),
        members: members.map((m) => ({
          deviceId: m.deviceId,
          displayName: m.displayName,
          avatar: m.avatar,
          role: m.role,
        })),
      }, toAdded).catch((err) => {
        // 2943: not awaited (the others must not wait for the new member), but
        // a failure is written down instead of becoming an unhandled rejection.
        logDiag('delivery', 'Kreis-Einladung nicht verschickt', String((err as Error)?.message ?? err));
      });
    }
    if (toRest.length > 0) await send({ ...base, ...partial }, toRest);
    return;
  }
  await send({ ...base, ...partial }, recipients);
}

/**
 * 3005: one event, split by whether the recipient may see my name — those who
 * may get it as built, the others the same event with `senderName` empty.
 * Usually there is one part and it is a single dispatch, as before.
 * 3005e: also the door for the group announce and the move notice in
 * `App.tsx`, which dispatch past {@link sendGroupEventToMembers}.
 */
export async function dispatchNameGated(
  evt: P2PGroupEvent,
  recipients: GroupFanoutTarget[],
  dispatch: GroupEventDispatch,
): Promise<boolean> {
  if (!evt.senderName) return dispatch(evt, recipients);
  const named = recipients.filter((r) => memberListMayCarryMyName([r.deviceId]));
  const unnamed = recipients.filter((r) => !named.includes(r));
  const parts: Array<Promise<boolean>> = [];
  if (named.length > 0) parts.push(dispatch(evt, named));
  if (unnamed.length > 0) parts.push(dispatch({ ...evt, senderName: NO_NAME }, unnamed));
  const results = await Promise.all(parts);
  return results.every(Boolean);
}

/**
 * IST JEDER EMPFÄNGER VERSORGT? — die P16-Auskunft aus 1414s, abgelesen am
 * Ergebnis der Zustell-Tür.
 *
 * Versorgt heißt: zugestellt ODER verlässlich vorgemerkt. Offline zählt also als
 * versorgt — die Warteschlange ist das Netz. Was NICHT zählt: ein Empfänger, für
 * den die Tür gar kein Ziel hatte, und ein nicht erreichter, dessen Vormerken
 * am vollen Speicher gescheitert ist (`park` sagte `false`). In beiden Fällen ist
 * das Ereignis nirgends, und wer eine Zusage daran hängt, muss es wissen.
 *
 * **Bis 1758m stand hier die Abrechnung selbst** (`settleGroupFanout`): Parken
 * der Nicht-Erreichten, Räumen überholter Einträge, Wecken — neben der Tür, mit
 * einer Haltbarkeits-Zeile, die nur beschrieb, was hier geschah. Seitdem fährt
 * die Tür die Zeile `group-timeline` selbst (`dispatchGroupEvent`, `App.tsx`):
 * sie merkt jeden Empfänger vorab vor (`addGroupEventPending` räumt dabei die
 * überholten Einträge desselben Raums), räumt je Ziel über die Quittung oder den
 * Sende-Erfolg und weckt die nicht Erreichten. Übrig bleibt die Auskunft.
 */
export function groupFanoutServed(
  recipients: readonly GroupFanoutTarget[],
  outcome: {
    targets: ReadonlyArray<{ deviceId: string }>;
    pendingDeviceIds: readonly string[];
    parkedDeviceIds: readonly string[];
  },
): boolean {
  return recipients.every((r) =>
    outcome.targets.some((t) => t.deviceId === r.deviceId)
    && (!outcome.pendingDeviceIds.includes(r.deviceId) || outcome.parkedDeviceIds.includes(r.deviceId)));
}
