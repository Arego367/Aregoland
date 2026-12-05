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
import { type ShareableName } from "@/app/lib/shareable-name";
import { houseRoles, houseText } from "@/app/lib/core/house-core";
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
import { diagErrorText } from "@/app/lib/diag-error";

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
    logDiag('delivery', 'Kreis-Ereignis nicht verschickt', `${partial.action} · ${diagErrorText(err)}`);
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
  // The plan reads the group's members and meta now, after the proof above
  // (1380): the list in a `group_announce` must fit the proof beside it.
  const sends = groupEventSends(me, groupId, partial, recipients, new Date().toISOString(), loadGroupMembers(groupId), groupWireMeta(groupId), MAY_CARRY);
  for (const s of sends) {
    const sent = dispatchParts(s.parts, dispatch);
    if (s.wait) { await sent; continue; }
    // 2943: not awaited (the others must not wait for the new member), but a
    // failure is written down instead of becoming an unhandled rejection.
    sent.catch((err) => {
      logDiag('delivery', 'Kreis-Einladung nicht verschickt', diagErrorText(err));
    });
  }
}

// 4014e (N2, 3642s): the plan — the frame, the invitation to a new member,
// the name rule per recipient — and whether every recipient is served run in
// the core (`core/src/cards/house/group_fanout.rs`, part `roles`); the
// recipients (read before any await, 1484), the founder proof and the sending
// stay here.
function ask<R>(op: string, args: Record<string, unknown>, mayCarry?: (d: string) => boolean): R {
  return houseRoles<R>(op, Object.fromEntries(Object.entries(args).map(([k, v]) => [k, houseText(v)])), mayCarry ? { mayCarry: (d: string) => mayCarry(d) } : {});
}

/** Whether a recipient may see my name — the profile rule, per recipient (3005). */
const MAY_CARRY = (deviceId: string) => memberListMayCarryMyName([deviceId]);

/** One dispatch of the plan: an event and to whom. */
export interface GroupEventPart {
  evt: P2PGroupEvent;
  to: GroupFanoutTarget[];
}

/**
 * What an event to the members sends, in order (the vectors' seam): the frame
 * around the caller's part; for `member_added` the full invitation to the new
 * member (not waited for) and the event to the rest; each split by whether
 * its recipient may see my name.
 */
export function groupEventSends(
  me: GroupFanoutSender,
  groupId: string,
  partial: GroupEventPartial,
  recipients: GroupFanoutTarget[],
  ts: string,
  members: ReturnType<typeof loadGroupMembers>,
  groupMeta: ReturnType<typeof groupWireMeta>,
  mayCarry: (deviceId: string) => boolean,
): { wait: boolean; parts: GroupEventPart[] }[] {
  return ask("groupEventSends", { me, groupId, partial, recipients, ts, members, groupMeta }, mayCarry);
}

/** The parts of one event by the name rule (the vectors' seam). */
export function nameGateParts(evt: P2PGroupEvent, recipients: GroupFanoutTarget[], mayCarry: (deviceId: string) => boolean): GroupEventPart[] {
  return ask("nameGateParts", { evt, recipients }, mayCarry);
}

async function dispatchParts(parts: GroupEventPart[], dispatch: GroupEventDispatch): Promise<boolean> {
  const results = await Promise.all(parts.map((p) => dispatch(p.evt, p.to)));
  return results.every(Boolean);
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
  return dispatchParts(nameGateParts(evt, recipients, MAY_CARRY), dispatch);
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
  return ask("groupFanoutServed", { recipients, outcome });
}
