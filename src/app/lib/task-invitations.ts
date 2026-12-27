/**
 * Task Invitations — Outbox + Apply-Helper für eingeladene Aufgaben und Listen
 * (Tag-Modul Sub d, 1108d).
 *
 * Pattern wie `calendar-invitations.ts`: pro Peer-Room eine Pending-Queue,
 * damit Pakete bei offline-Peer aufgehoben und beim Reconnect nachgereicht
 * werden. Die Apply-Funktionen delegieren an `tasks.ts` — diese Schicht ist
 * nur das App-Glue zwischen P2P-Manager und Storage.
 *
 * Verteilungs-Logik (im App-Layer):
 *   - Sender → für jeden eingeladenen Peer pro `roomId = deriveRoomId(my, peer)`
 *     ein `task_invite`-Paket; Status-Updates broadcastet jedes Mitglied an
 *     die anderen Eingeladenen + den ursprünglichen Sender.
 *
 * 4099 (N2, card 5 5.82): THE RULES RUN IN THE CORE, part `taskinvites`
 * (`core/src/cards/day/task_invitations.rs`): the queue's keys, rows, ledger
 * records, what parking drops and stores, what a receipt clears, the old queue
 * lifted, the flush's step per entry, whether a peer still belongs to a task,
 * the rebuilt packets and the receivers' checks. This file is the adapter: it
 * keeps the delivery queue's store, the sending ledger, the send ways and the
 * resend door, answers what only the web knows (the person index's proof,
 * `Date.parse`, the delivery index, a ledger record) and runs the store write a
 * receiver names through `tasks.ts`. The three sender checks stay here — they
 * are card 4's person index and the own registry, asked by cards 4, 6 and 11
 * before the cards module stands.
 */

import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { askDay } from "@/app/lib/day-core";
import { toDateStr } from "@/app/lib/calendar-grid";
import { NO_NAME, type ShareableName } from "@/app/lib/shareable-name";
import type { TaskCancelMark, TaskInvitedMember, TaskApprovalReport, RevokeOrigin } from "@/app/types";
import { resendFromQueue } from "@/app/lib/delivery-resend";
import type {
  P2PManager,
  TaskInviteMessage,
  TaskStatusUpdateMessage,
  TaskListInviteMessage,
  TaskListItemStatusMessage,
  TaskListInviteRevokeMessage,
  TaskInviteRevokeMessage,
  TaskInviteDeclineMessage,
  TaskApprovalReportMessage,
  TaskApprovalDecisionMessage,
  FamilyRewardMessage,
} from "@/app/lib/p2p-manager";
import {
  applyReceivedInvite,
  applyReceivedListInvite,
  applyRemoteMemberStatus,
  applyRemoteInviteRevoke,
  applyRemoteListInviteRevoke,
  applyRemoteInviteDecline,
  type DeclineApplied,
  applyRemoteApprovalReport,
  applyRemoteApprovalDecision,
  applyTaskCancelMark,
  ownDeviceIds,
  loadTasks,
  loadTaskLists,
} from "@/app/lib/tasks";
import type { Task, TaskList } from "@/app/types";
import { loadIdentity } from "@/app/auth/identity";
import { ownShareableNameAs } from "@/app/lib/app-helpers";
import { ownNameTo, taskInviteWithOwnNameGated, taskListInviteWithOwnNameGated } from "@/app/lib/own-name-gate";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { isProvenKinship } from "@/app/lib/group-actor-proof";
import { buildPersonIndex } from "@/app/lib/person-identity";
import {
  registerContactRebuilder,
  forgetContactSend,
  markPacketSent,
  wasRecentlySent,
  packetKey,
  type RebuildResult,
} from "@/app/lib/contact-delivery";
import {
  enqueueOrder, loadOrdersOf, mayIDeliver, noteAttempt, removeOrders, roomsWithOrdersOf,
  setOrderDeadlines, takeBrakeTurn, targetOfRoom, type DeliveryOrder,
} from "@/app/lib/delivery-queue";
import { askBeforeResend, registerAskSource } from "@/app/lib/delivery-ask";
import type { DeliveryKind } from "@/app/lib/delivery-pipeline";
import { noteSendingParked, readSending } from "@/app/lib/sending-ledger";
import { withdrawHeldShare } from "@/app/lib/share-consent";

// ── Pending-Outbox pro Room ─────────────────────────────────────────────────

// ── Pending-Outbox pro Room ─────────────────────────────────────────────────

// 1817ag: SIE LIEGT NICHT MEHR HIER. Die wartenden Aufgaben-Pakete stehen im
// Topf `delivery_order` und reisen damit auf die eigenen anderen Geräte. Der
// alte Schlüssel `aregoland_tasks_pending_<Raum>` wird beim Start einmal
// geleert und in den Topf gehoben ({@link migrateLegacyTaskQueue}) — ein Umbau
// bringt den Weg für die alten Daten mit (**S15**).
const PENDING_PREFIX = "aregoland_tasks_pending_";

export interface PendingTaskInvite {
  kind: "task_invite";
  taskId: string;
  msg: TaskInviteMessage;
}

export interface PendingTaskStatus {
  kind: "task_status_update";
  taskId: string;
  msg: TaskStatusUpdateMessage;
}

export interface PendingTaskListInvite {
  kind: "task_list_invite";
  listId: string;
  msg: TaskListInviteMessage;
}

export interface PendingTaskListItemStatus {
  kind: "task_list_item_status";
  // Schlüssel pro listId+taskId, sodass mehrere Items derselben Liste
  // koexistieren können.
  listId: string;
  taskId: string;
  msg: TaskListItemStatusMessage;
}

export interface PendingTaskListInviteRevoke {
  kind: "task_list_invite_revoke";
  listId: string;
  msg: TaskListInviteRevokeMessage;
}

export interface PendingTaskInviteRevoke {
  kind: "task_invite_revoke";
  taskId: string;
  msg: TaskInviteRevokeMessage;
}

export interface PendingTaskInviteDecline {
  kind: "task_invite_decline";
  taskId: string;
  msg: TaskInviteDeclineMessage;
}

export interface PendingTaskApprovalReport {
  kind: "task_approval_report";
  taskId: string;
  msg: TaskApprovalReportMessage;
}

export interface PendingTaskApprovalDecision {
  kind: "task_approval_decision";
  // Schlüssel pro taskId+memberDeviceId — der Urheber kann Meldungen mehrerer
  // Mitglieder derselben Aufgabe entscheiden, ohne dass sie sich verdrängen.
  taskId: string;
  memberDeviceId: string;
  msg: TaskApprovalDecisionMessage;
}

/** Familien-Belohnung (11.24) — ein geprägter Punkt reist über die geteilte
 *  Task-Outbox mit (kein eigener Room-Pending-Topf; Schlüssel = Award-/Aufgaben-Id). */
export interface PendingFamilyReward {
  kind: "family_reward";
  msg: FamilyRewardMessage;
}

/**
 * 802 (4.77): Quittungs-Buchhaltung, die JEDER Warteschlangen-Eintrag zusätzlich
 * tragen kann. `ackId` ist die Sende-Ack-ID (`_ob`), die der Empfänger im `pkt_ack`
 * zurückechot — nur Einträge MIT `ackId` sind Outbox-first (bleiben bis zur Quittung
 * bzw. bis zum Deckel); Einträge ohne `ackId` gelten wie bisher „gesendet = raus".
 */
interface PendingTaskMeta {
  ackId?: string;
  attempts?: number;
  /**
   * 1831: Bis wann dieser Eintrag versucht wird — die Frist-Spalte der
   * Zustell-Tür. Nur Einträge MIT Zeile tragen sie
   * ({@link deliveryKindOfPendingTask}); die übrigen gehen nicht durch die Tür
   * und bekommen keine geratene Frist (**A17**).
   */
  triesUntil?: number;
}

export type PendingTaskItem = (
  | PendingFamilyReward
  | PendingTaskInvite
  | PendingTaskStatus
  | PendingTaskListInvite
  | PendingTaskListItemStatus
  | PendingTaskListInviteRevoke
  | PendingTaskInviteRevoke
  | PendingTaskInviteDecline
  | PendingTaskApprovalReport
  | PendingTaskApprovalDecision
) & PendingTaskMeta;

/** What the core answers for parking an entry (`park`). */
interface ParkPlan {
  drops: string[];
  order: Record<string, unknown>;
  attempts: number;
  row: DeliveryKind | null;
  receipt: string | null;
  sending: string | null;
  first: string | null;
}

/** What the flush does with one entry (the core's `step`). */
type FlushStep =
  | { do: "ended"; key: string }
  | { do: "stop" }
  | {
      do: "send";
      way:
        | "sendTaskInvite" | "sendTaskStatusUpdate" | "sendTaskListInvite" | "sendTaskListItemStatus"
        | "sendTaskListInviteRevoke" | "sendTaskInviteRevoke" | "sendTaskInviteDecline"
        | "sendTaskApprovalReport" | "sendTaskApprovalDecision" | "sendFamilyReward";
      row: DeliveryKind;
      key: string;
      msg: unknown;
      receipt: string | null;
    };

/** A question to part `taskinvites`. */
function askTasks<T>(q: string, args: Record<string, unknown>): T {
  return askDay<T>("taskinvites", q, args);
}

// ── Viewers of a group task or list (4115t) ─────────────────────────────────
// The appointment's group visibility (4115r) for tasks and lists: group members
// ticked under „Wer darf die Aufgabe/Liste außerdem sehen?" get the whole item,
// only to look at. The rules are the core's (part `taskinvites`).

/**
 * Who gets the item only to look at: its `viewers` that are not invited and
 * not its owner, without my own devices — the senders add them to the
 * recipients of the invite.
 */
export function taskViewerTargets(
  item: { viewers?: string[]; invitedMembers?: ReadonlyArray<{ deviceId: string }>; invitedBy?: string },
  myDeviceId: string,
): string[] {
  return askTasks<string[]>("viewers", { item, me: myDeviceId, own: [...ownDeviceIds()] });
}

/**
 * The invite as it goes to ONE recipient: to a viewer marked `viewer`, to an
 * invitee without; the list of viewers never travels.
 */
export function taskInviteFor<M extends TaskInviteMessage | TaskListInviteMessage>(msg: M, to: string): M {
  return askTasks<M>("wire", { msg, to });
}

/**
 * The recipients of one invite in their two groups — the invitees and the
 * viewers — each with the packet as it goes to them (`taskInviteFor`). The
 * outbox delivers each group on its own; an empty group is left out.
 */
export function taskInviteGroups<M extends TaskInviteMessage | TaskListInviteMessage>(msg: M, recipientDeviceIds: string[]): Array<{ msg: M; recipientDeviceIds: string[] }> {
  // 4460au: the grouping is the core's (`task_messages.rs`).
  return askTasks<Array<{ msg: M; recipientDeviceIds: string[] }>>("groups", { msg, recipients: recipientDeviceIds });
}

/**
 * {@link taskAnswerSilenced} for a packet about the stored task `taskId` (in
 * the list `listId`) — what the outbox asks before an own answer goes out.
 */
export function ownAnswerSilenced(
  kind: "task_status_update" | "task_list_item_status" | "task_approval_report" | "task_invite_decline",
  taskId: string,
  listId?: string,
): boolean {
  const task = loadTasks().find((t) => t.id === taskId);
  const list = listId ? loadTaskLists().find((l) => l.id === listId) : undefined;
  return taskAnswerSilenced(kind, task, list);
}

/** A task or list I may only look at (it came to me as a viewer). */
export function taskViewOnly(item: { viewer?: boolean } | null | undefined): boolean {
  return askTasks<boolean>("viewOnly", { item });
}

/**
 * A viewer's own state, report or leave never goes out — nobody asked one of
 * them. Asked by the outbox for every own-answer packet.
 */
export function taskAnswerSilenced(
  kind: "task_status_update" | "task_list_item_status" | "task_approval_report" | "task_invite_decline",
  task: Task | undefined,
  list?: TaskList,
): boolean {
  return askTasks<boolean>("silent", { kind, task, list });
}

/**
 * Der Schlüssel, unter dem ein Eintrag einen älteren derselben Art ersetzt.
 *
 * 2944e #3: Meldung und Entscheidung einer Freigabe tragen bei einer
 * WIEDERKEHRENDEN Aufgabe das Vorkommen (`msg.date`) im Schlüssel. Ohne es
 * verdrängte die Meldung von Dienstag offline die von Montag, und der Urheber
 * erfuhr von Montag nie. Ohne Datum (Einzel-Aufgabe, Bestand) bleibt der
 * Schlüssel, wie er war. The rule is the core's (`key`).
 */
export function pendingItemKey(item: PendingTaskItem): string {
  return askTasks<string>("key", { item });
}

/**
 * 1817ag: DIE AUFGABEN-WARTESCHLANGE LIEGT IM REISENDEN TOPF.
 *
 * Die Funktionen hier behalten ihre Form und uebersetzen nur noch: der Aufrufer
 * denkt in Paar-RAEUMEN, der Topf fuehrt je ZIEL-GERAET (ein Raum traegt die
 * eigene Geraete-Kennung und kann darum nicht reisen).
 *
 * **Der ganze Speicher zieht um, nicht der Teil, der reisen darf.** Alle zehn
 * Arten haben eine Zeile in der Zustell-Tabelle; ob ein Eintrag an ein
 * Schwestergeraet gegeben wird, entscheidet {@link mayIDeliver} im Flush — seit
 * 4099 (3642au Punkt 1) fragt der Flush sie wirklich.
 */
function taskOrders(target: string) {
  return loadOrdersOf(target, "task");
}

/** Topf-Eintrag → das, was die Aufrufer seit jeher lesen. */
function asPendingTask(order: DeliveryOrder): PendingTaskItem {
  return askTasks<PendingTaskItem>("item", { order });
}

/**
 * Eine Quittungs-Kennung, die sich nie wiederholt — für einen Eintrag ohne
 * eigene. Eine aus Art und Schlüssel abgeleitete wäre WIEDERHOLBAR, und seit die
 * Lösch-Notiz endgültig ist, reiste der nächste Eintrag mit derselben Kennung
 * still nicht mehr. Also eine frische je Einreihung.
 */
function freshReceipt(): string {
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function loadTaskPending(roomId: string): PendingTaskItem[] {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  return askTasks<PendingTaskItem[]>("view", { orders: taskOrders(target) });
}

export function addTaskPending(roomId: string, item: PendingTaskItem): void {
  const target = targetOfRoom(roomId);
  if (!target) {
    console.error(`[1817] addTaskPending: "${roomId}" ist kein Paar-Raum dieses Kontos — nichts vorgemerkt`);
    return;
  }
  parkTask(target, item);
}

/**
 * Parks one entry for `target` as the core plans it (`park`): the older entry
 * of the same kind and key goes (a fresh status wins; the deadline is stamped
 * anew, as `erneut senden` does), the order comes without counter and deadline
 * — a carried counter (a move, a resumption) counts, once and as a count of
 * runs, else a taken-over entry would start over at the cap. Returns the
 * receipt it parked under, `null` when nothing was parked.
 */
function parkTask(target: string, item: PendingTaskItem): string | null {
  const plan = askTasks<ParkPlan>("park", { orders: taskOrders(target), item, target });
  if (plan.drops.length) removeOrders(target, plan.drops);
  const receipt = plan.receipt ?? freshReceipt();
  const parked = enqueueOrder("task", plan.row, target, receipt, plan.order, plan.attempts);
  if (!parked) return null;
  // 2076 (Card 0.89): a withdrawal learns its target and receipt the moment it
  // is parked — the sender's Nachklang reads its state from here. 2755: so do
  // the invitation, its changes and the states the task sends on — the line
  // above the member picker folds them all.
  if (plan.sending) noteSendingParked(plan.sending, target, receipt);
  // 2755: the first invitation to this target is parked once and never again —
  // a change must not overwrite what it remembers (as the appointment's, 2076).
  if (plan.first && readSending(plan.first)?.parked[target] === undefined) noteSendingParked(plan.first, target, receipt);
  return receipt;
}

/**
 * The sending an entry belongs to in the ledger (Card 0.89, 2076, 2755) —
 * `null` for the sorts that have no surface for their state. A task's line
 * folds its invitation, the states it sends on and its un-invitations; a list's
 * the same with its entries' states.
 */
export function sendingOfTaskItem(item: Pick<PendingTaskItem, "kind"> & { taskId?: string; listId?: string }): string | null {
  return askTasks<string | null>("sending", { item });
}

/**
 * 2755: the first-invitation record learns that this member has the task or
 * the list — ANY version of the invitation reaching them means the first one
 * did its job. Returns the pair for the receipt handler to note; `null` when
 * there is nothing to note. The twin of `firstInvitationReachedBy` (2076).
 */
export function firstTaskInvitationReachedBy(
  item: Pick<PendingTaskItem, "kind"> & { taskId?: string; listId?: string },
  target: string,
): { sending: string; receipt: string } | null {
  type Reached = { sending: string; receipt: string } | null | { need: Array<{ k: "record"; t: string }> };
  const first = askTasks<Reached>("reached", { item, target });
  if (!first || !("need" in first)) return first;
  return askTasks<{ sending: string; receipt: string } | null>("reached", { item, target, record: readSending(first.need[0].t) });
}

/**
 * 2786e: what a task receipt reaches — the entries it really removed, each as
 * the sending it belongs to plus, for an invitation, the first-invitation
 * record. The packet-receipt handler (`use-p2p-handlers.ts`) notes exactly
 * these, and it alone writes „reached" (`sending-ledger.ts`); the smoke drives
 * this function instead of a copy of the loop.
 */
export function taskReceiptsReached(roomId: string, ackIds: string[]): Array<{ sending: string; target: string; receipt: string }> {
  const out: Array<{ sending: string; target: string; receipt: string }> = [];
  for (const weg of removeTaskPendingByAckIds(roomId, ackIds)) {
    const sending = sendingOfTaskItem(weg.item);
    if (sending) out.push({ sending, target: weg.target, receipt: weg.receipt });
    // 2755: any version of a task or list invitation reaching this member
    // means the first one arrived — that decides „Einladung" or „Änderung".
    const first = firstTaskInvitationReachedBy(weg.item, weg.target);
    if (first) out.push({ sending: first.sending, target: weg.target, receipt: first.receipt });
  }
  return out;
}

/**
 * 1831: Setzt die Frist der wartenden Aufgaben-Eintraege eines Raums.
 *
 * Ohne `until` bekommen nur Bestands-Eintraege ihre Frist (**S15**); mit `until`
 * werden alle darauf heruntergezogen und nie darueber hinaus — der Weg einer
 * Sperre (**S2**). Eintraege ohne Zeile bleiben unberuehrt.
 */
export function setTaskPendingDeadlines(roomId: string, until?: number): void {
  const target = targetOfRoom(roomId);
  if (target) setOrderDeadlines(target, until);
}

/** The receipts of the waiting entries of one kind and key (the core's `match`). */
function receiptsOf(target: string, kind: PendingTaskItem["kind"], key: string): string[] {
  return askTasks<string[]>("match", { orders: taskOrders(target), kind, key });
}

/**
 * 1831: Beendet das Versuchen fuer GENAU EINEN wartenden Aufgaben-Eintrag — der
 * Weg des Deckels, der je Eintrag gilt und nicht je Raum.
 */
export function endTaskPendingTrying(
  roomId: string,
  kind: PendingTaskItem["kind"],
  key: string,
  until: number = Date.now(),
): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  for (const receipt of receiptsOf(target, kind, key)) setOrderDeadlines(target, until, receipt);
}

export function removeTaskPending(roomId: string, kind: PendingTaskItem["kind"], key: string): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  const weg = receiptsOf(target, kind, key);
  if (weg.length) removeOrders(target, weg);
}

/** One entry of the old device-local queue, as the core reads it (`legacy`). */
interface LegacyEntry { item: PendingTaskItem; until: number | null }

/**
 * Die alte, geräte-lokale Aufgaben-Warteschlange in den Topf heben — einmal,
 * beim Start. Was sich nicht zuordnen lässt (kein Paar-Raum), bleibt liegen,
 * statt still verworfen zu werden.
 *
 * Der Zähler zieht mit — sonst bekäme jeder wartende Eintrag beim Umstieg
 * frische Versuche, und der Deckel ist das Einzige, was ein endloses Senden
 * gegen eine blockierende Gegenseite beendet. 4099: EINMAL und als Zahl der
 * Läufe (die Regel steht im Kern): bis hierher zählte er doppelt (3 → 6), ein
 * Text-Zähler hängte sich an (`'2'` → `'0211'`), `1e400` endete nie, und ein
 * Text, der keine Liste ist, warf den ganzen Umzug.
 *
 * 1831t: Die Frist zieht genauso mit — ein Umzug ist kein neuer Versand. Nur
 * herunterziehen, nie darüber hinaus (`Math.min` im Setzer); ein Bestands-Eintrag
 * ohne Frist bekommt seine ab jetzt (**R6**, **P16**, **S15**).
 */
export function migrateLegacyTaskQueue(): number {
  // The queue's rules are the core's: before the cards module stands the
  // move waits for it (and counts nothing now).
  if (!cardsReady()) {
    void whenCards().then(() => migrateLegacyTaskQueue()).catch((err: unknown) => console.warn("[1817] task queue move failed", err));
    return 0;
  }
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PENDING_PREFIX)) keys.push(k);
  }
  let moved = 0;
  for (const key of keys) {
    const roomId = key.slice(PENDING_PREFIX.length);
    const target = targetOfRoom(roomId);
    if (!target) continue;
    for (const entry of askTasks<LegacyEntry[]>("legacy", { text: localStorage.getItem(key) ?? "[]" })) {
      const receipt = parkTask(target, entry.item);
      if (receipt && entry.until !== null) setOrderDeadlines(target, entry.until, receipt);
      moved++;
    }
    localStorage.removeItem(key);
  }
  return moved;
}

export function listTaskPendingRooms(): string[] {
  return roomsWithOrdersOf("task");
}

// ── 1816: Fragen statt neu senden (Card 0.69) ─────────────────────────────────

/**
 * Die Zeile der Zustell-Tür, unter der ein wartender Eintrag hinausging.
 *
 * Erschöpfend über alle Eintrags-Arten (die Tabelle steht im Kern): kommt eine
 * neue dazu, übersetzt diese Datei erst, wenn sie dort eingeordnet ist
 * (**S12**). Ob ein Eintrag gefragt wird, entscheidet danach die Spalte `ask`
 * seiner Zeile, nicht diese Zuordnung. Eine Art, die diese Fassung nicht kennt,
 * hat keine Zeile (`undefined`) statt einer geratenen (**A17**).
 *
 * 1874: alle zehn haben eine Zeile; die Frist ihrer Zeile wird beim Vormerken
 * gestempelt. Seit 4099 (3642au Punkt 3) gehen alle zehn auch durch die
 * Nachsende-Tür.
 */
export function deliveryKindOfPendingTask(kind: PendingTaskItem["kind"]): DeliveryKind | null {
  return askTasks<DeliveryKind | null>("row", { kind });
}

// Die Aufgaben-Warteschlange als Quelle der Nachfrage. Gemeldet werden nur
// Einträge MIT Quittungs-Kennung — nur nach der kann die Gegenseite gefragt
// werden, und nur sie räumt eine Antwort (über `pkt_ack`). Vor dem Kartenmodul
// gibt es nichts zu fragen: die Regel steht im Kern.
registerAskSource("task", (roomId) => {
  const target = targetOfRoom(roomId);
  if (!target || !cardsReady()) return [];
  return askTasks<Array<{ kind: DeliveryKind; id: string }>>("askItems", { orders: taskOrders(target) });
});

// ── 802 (4.77): Empfangs-Bestätigung für die Task-Outbox ──────────────────────

/** A cleared order as the core names it (`acked`). */
interface AckHit { receipt: string; target: string; forget: [string, string]; sending: string | null; first: string | null }

/**
 * Entfernt die per `pkt_ack` quittierten Einträge (Abgleich über die `ackId`/`_ob`)
 * und räumt im selben Zug ihre Sende-Historie ({@link forgetContactSend}) — die
 * Gegenseite hat das Paket verarbeitet, es wird nie wieder nachgeliefert.
 */
export function removeTaskPendingByAckIds(roomId: string, ackIds: string[]): Array<{ item: PendingTaskItem; target: string; receipt: string }> {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  // Die Quittung raeumt ueber den RAUM, in dem sie ankam — eine Kennung ist hier
  // nie eine Adresse, sondern ein Schluessel INNERHALB dieses Raums.
  const hits = askTasks<AckHit[]>("acked", { orders: taskOrders(target), ackIds });
  if (hits.length === 0) return [];
  for (const h of hits) forgetContactSend(roomId, h.forget[0], h.forget[1]);
  // Das Entfernen geht als Loesch-Notiz hinaus und raeumt den Eintrag auf ALLEN
  // eigenen Geraeten — genau das, was die Quittung tun soll.
  // 2076: what REALLY went is handed back — the receipt handler notes those as
  // reached in the ledger, and only those.
  return removeOrders(target, hits.map((h) => h.receipt)).map((o) => ({
    item: o.order as unknown as PendingTaskItem,
    target: o.target,
    receipt: o.receipt,
  }));
}

/**
 * Zählt einen ERFOLGREICHEN Sende-Durchlauf ohne Quittung für einen Outbox-first-
 * Eintrag und gibt den neuen Stand zurück (0, wenn nicht gefunden). Am Deckel
 * seiner Zeile (`expiry.quietAfter`) beendet der Flush das Versuchen
 * ({@link endTaskPendingTrying}) — weggeworfen wird seit 1831 nichts.
 */
export function bumpTaskPendingAttempts(
  roomId: string,
  kind: PendingTaskItem["kind"],
  key: string,
): number {
  const target = targetOfRoom(roomId);
  if (!target) return 0;
  // 1817: Der Zaehler zaehlt KONTOWEIT. Jedes Geraet schreibt nur sein eigenes
  // Fach, gezaehlt wird die Summe — so geht beim gleichzeitigen Zustellen kein
  // Versuch verloren, und der Deckel ist einer je Konto statt einer je Handy.
  const first = receiptsOf(target, kind, key)[0];
  return first === undefined ? 0 : noteAttempt(target, first);
}

/** The delivery index's answers to the core's `same` questions. */
function sameFacts(need: Array<{ k: string; t: string }>, peerDeviceId: string, into: Record<string, boolean>): void {
  const delivery = buildDeliveryIndex();
  for (const n of need) into[n.t] = delivery.sameAccount(n.t, peerDeviceId);
}

/**
 * Gehört der (Transport-)Peer laut AKTUELLEM Stand noch zum Beteiligten-Kreis?
 * Konto-weit — sonst belebte eine Nachlieferung eine bereits abgelehnte/
 * ausgetretene Aufgabe beim Ausgeschiedenen wieder.
 *
 * 1561: über die Empfänger-Tür ({@link delivery-targets}), nicht über den vollen
 * Index. Das ist keine Zuordnungs-Frage, sondern die Entscheidung, ob ein
 * ganzes Aufgaben-Paket NOCH EINMAL hinausgeht — gemessen (1561e) bekam ein
 * hineinvereinigter Fremder es in jeder Angriffs-Verfassung nachgeliefert.
 *
 * ⚠️ HIER ÖFFNET DER ENGERE MODUS AUCH, und das ist die einzige Stelle in 1561,
 * an der er das tut — gemessen, nicht gelesen. Verfassung: das Zweitgerät hat
 * eine VERALTETE eigene Liste geteilt (listet nur sich selbst), das Erstgerät
 * liefert die beglaubigte Liste mit beiden. Im vollen Index hält das
 * Hebel-2-Veto die Vereinigung auf, im Beweis-Modus gibt es kein Veto — dort
 * sagt die Zeile `true`, wo der volle `false` sagte. Das vereinigte Gerät ist
 * das ECHTE Zweitgerät desselben Kontos, die Öffnung zeigt also in die richtige
 * Richtung; ein Angreifer kommt nicht heran (ein fremdes Zertifikat läuft über
 * ein fremdes Konto und fällt an Glied 4 der Beglaubigung). Sichtbar wird sie
 * ohnehin nur ohne den 693-Hebel — steht der Konto-Schlüssel bei beiden
 * Kontakten, vereinigt der volle Index sie ohnehin.
 *
 * Die exakte Kanal-Gleichheit steht davor und wird davon nicht berührt.
 */
export function peerStillInvolved(
  members: Array<{ deviceId: string }> | undefined,
  peerDeviceId: string,
): boolean {
  // The rule is the core's; the delivery index is asked only when no member
  // device is the peer itself.
  const same: Record<string, boolean> = {};
  for (;;) {
    const r = askTasks<boolean | { need: Array<{ k: string; t: string }> }>("involved", { members, peer: peerDeviceId, facts: { same } });
    if (typeof r === "boolean") return r;
    sameFacts(r.need, peerDeviceId, same);
  }
}

/** The packet the core rebuilds from the current store, or `null` (gone). */
function rebuiltPacket<T>(kind: string, domKey: string, peerDeviceId: string, me: string): T | null {
  const facts = { same: {} as Record<string, boolean>, parses: {} as Record<string, number | null> };
  for (;;) {
    const r = askTasks<{ gone: true } | { msg: T } | { need: Array<{ k: string; t: string }> }>("rebuild", { kind, domKey, peer: peerDeviceId, me, facts });
    if ("gone" in r) return null;
    if ("msg" in r) return r.msg;
    sameFacts(r.need.filter((n) => n.k === "same"), peerDeviceId, facts.same);
    for (const n of r.need) {
      if (n.k !== "parse") continue;
      const ms = Date.parse(n.t);
      facts.parses[n.t] = Number.isNaN(ms) ? null : ms;
    }
  }
}

/**
 * 802 (4.77): Registriert die Contact-Delivery-Rebuilder für die vier Zustands-
 * Pakete (invite/status/list_invite/item_status). Auf eine `delivery_state_request`
 * rekonstruiert der Rebuilder das Paket aus dem AKTUELLEN Store-Stand (nicht aus
 * einem alten Queue-Schnappschuss) und sendet es nach — nur an Peers, die noch
 * beteiligt sind. `'gone'` (Entität gelöscht / Peer raus) zählt als abgedeckt,
 * `'failed'` bricht die Delta-Runde ab (Leitung zu). Die harten Rückzüge
 * (`task_invite_revoke`/`task_invite_decline`) haben BEWUSST keinen Rebuilder —
 * nach dem Löschen fehlt der Absender-Kontext; sie bleiben über die quittungs-
 * gehaltene Warteschlange abgedeckt.
 */
export function registerTaskContactRebuilders(manager: P2PManager): void {
  registerContactRebuilder("task_invite", async (roomId, domKey, peerDeviceId): Promise<RebuildResult> => {
    // 3301 (H5c): answered as the own identity of this pair room (a profile's room: the profile).
    const me = ownIdentityForRoom(roomId);
    if (!me) return "failed";
    // 3897b: the task store is read by the core's cards module.
    await whenCards();
    const msg = rebuiltPacket<TaskInviteMessage>("task_invite", domKey, peerDeviceId, me.deviceId);
    if (!msg) return "gone";
    const key = packetKey(roomId, "task_invite", domKey);
    if (wasRecentlySent(key)) return "sent";
    // Nachlieferung durch die Nachsende-Tür (1825d) — frisch gebaut, ohne `_ob`.
    // 3005e: my name only as far as every member of the task may see it.
    msg.senderName = ownShareableNameAs(me.deviceId);
    const ok = await resendFromQueue({ kind: "task", roomId, receipt: null, unackedBefore: null, via: "delta" }, (raum) => manager.sendTaskInvite(raum, taskInviteWithOwnNameGated(msg, [peerDeviceId])));
    if (ok) markPacketSent(key);
    return ok ? "sent" : "failed";
  });

  registerContactRebuilder("task_status_update", async (roomId, domKey, peerDeviceId): Promise<RebuildResult> => {
    // 3301 (H5c): answered as the own identity of this pair room (a profile's room: the profile).
    const me = ownIdentityForRoom(roomId);
    if (!me) return "failed";
    // 3897b: the task store is read by the core's cards module.
    await whenCards();
    // 3300n: my latest call-off (or lift) of this task travels along (the core's choice).
    const msg = rebuiltPacket<TaskStatusUpdateMessage>("task_status_update", domKey, peerDeviceId, me.deviceId);
    if (!msg) return "gone";
    const key = packetKey(roomId, "task_status_update", domKey);
    if (wasRecentlySent(key)) return "sent";
    Object.assign(msg, { name: ownNameTo(ownShareableNameAs(me.deviceId), [peerDeviceId], me.deviceId) }); // 3005e, in its place
    const ok = await manager.sendTaskStatusUpdate(roomId, msg);
    if (ok) markPacketSent(key);
    return ok ? "sent" : "failed";
  });

  registerContactRebuilder("task_list_invite", async (roomId, domKey, peerDeviceId): Promise<RebuildResult> => {
    // 3301 (H5c): answered as the own identity of this pair room (a profile's room: the profile).
    const me = ownIdentityForRoom(roomId);
    if (!me) return "failed";
    // 3897b: the task store is read by the core's cards module.
    await whenCards();
    const msg = rebuiltPacket<TaskListInviteMessage>("task_list_invite", domKey, peerDeviceId, me.deviceId);
    if (!msg) return "gone";
    const key = packetKey(roomId, "task_list_invite", domKey);
    if (wasRecentlySent(key)) return "sent";
    // Nachlieferung durch die Nachsende-Tür (1825d) — frisch gebaut, ohne `_ob`.
    // 3005e: as the task invite — the list reaches every list member.
    msg.senderName = ownShareableNameAs(me.deviceId);
    const ok = await resendFromQueue({ kind: "task-list", roomId, receipt: null, unackedBefore: null, via: "delta" }, (raum) => manager.sendTaskListInvite(raum, taskListInviteWithOwnNameGated(msg, [peerDeviceId])));
    if (ok) markPacketSent(key);
    return ok ? "sent" : "failed";
  });

  registerContactRebuilder("task_list_item_status", async (roomId, domKey, peerDeviceId): Promise<RebuildResult> => {
    // 3301 (H5c): answered as the own identity of this pair room (a profile's room: the profile).
    const me = ownIdentityForRoom(roomId);
    if (!me) return "failed";
    // 3897b: the task store is read by the core's cards module.
    await whenCards();
    const msg = rebuiltPacket<TaskListItemStatusMessage>("task_list_item_status", domKey, peerDeviceId, me.deviceId);
    if (!msg) return "gone";
    const key = packetKey(roomId, "task_list_item_status", domKey);
    if (wasRecentlySent(key)) return "sent";
    Object.assign(msg, { name: ownNameTo(ownShareableNameAs(me.deviceId), [peerDeviceId], me.deviceId) }); // 3005e, in its place
    const ok = await manager.sendTaskListItemStatus(roomId, msg);
    if (ok) markPacketSent(key);
    return ok ? "sent" : "failed";
  });
}

/**
 * Reicht die wartenden Task-Pakete EINES Rooms in Reihenfolge nach — die EINE
 * Flush-Kette für den Reconnect-Flush (use-p2p-handlers) UND den Initial-
 * Mount-Pass (use-calendar-sync-outbox). Vorher hielt jeder Aufrufer seine
 * eigene Typ-Kette; als Revoke/Decline dazukamen, kannte der Mount-Pass sie
 * nicht — ein solches Item am Queue-Anfang blockierte dort den ganzen Flush
 * des Rooms. Der `never`-Wächter unten macht die nächste Divergenz zum
 * Compile-Fehler statt zur klemmenden Queue.
 *
 * `break` bei der ersten Nicht-Zustellung ist Absicht (FIFO pro Room): ein
 * später eingereihtes Paket darf ein früheres nicht überholen — sonst käme
 * z.B. ein „hab ich gekauft" (`task_list_item_status`) vor der Listen-
 * Einladung an und verpuffte beim Empfänger ohne bekannte Liste.
 */
export async function flushTaskPendingQueue(manager: P2PManager, roomId: string): Promise<void> {
  // 1816: ERST FRAGEN, DANN NACHSENDEN (Card 0.69). Was die Gegenseite schon
  // hat, räumt ihre Antwort über denselben Weg wie `pkt_ack` — die Warteschlange
  // wird darum erst DANACH gelesen. Hier und nicht beim Aufrufer: dieser Lauf
  // wird von zwei Stellen gerufen (Wiederverbinden und Mount-Durchgang), und eine
  // Frage an nur einer davon wäre die Liste statt der Tür.
  await askBeforeResend(manager, roomId);
  // The queue's rules are the core's; a flush started before the cards
  // module stands waits for it.
  if (!cardsReady()) await whenCards();
  const target = targetOfRoom(roomId);
  if (!target) return;
  // 1831: Bestands-Einträge bekommen ihre Frist, bevor der Lauf sie ansieht (**S15**).
  setTaskPendingDeadlines(roomId);
  const acks = manager.peerSupportsPlanAck(roomId);
  for (const order of taskOrders(target)) {
    const item = asPendingTask(order);
    // WIEDERHOLUNG, keine neue Ziel-Entscheidung (Schritt E): was hier liegt, hat
    // die Zustell-Tür vorgemerkt; dieser Lauf schickt es noch einmal los. The
    // order is the resend door's (core `transport/delivery/resend.rs`
    // `Resender::gate`): trying ended → may I deliver → the brake → the
    // spacing → send.
    const step = askTasks<FlushStep>("step", { item, acks });
    // 1831: Ist das Versuchen vorbei, wird nicht mehr gesendet — der Eintrag
    // bleibt trotzdem liegen und steht beim Absender als „nicht zugestellt"
    // (**P16**). `continue` statt `break`: ein abgelaufener Eintrag darf die
    // FIFO-Kette nicht für immer verstopfen. Ohne die Zeile darunter schickte
    // der Delta-Nachlieferer weiter — er liest aus der Sende-Historie, nicht aus
    // dieser Warteschlange (1801t §6).
    if (step.do === "ended") {
      forgetContactSend(roomId, item.kind, step.key);
      continue;
    }
    // A sort this version does not know (an App-Downgrade): the room's chain
    // stops here (FIFO).
    if (step.do === "stop") break;
    // 3642au item 1: RECOGNITION BEFORE DELIVERY (1817k) and THE BRAKE (1817f),
    // as every queue of the pot asks them. An order another own device made
    // is delivered here only to a target that can attribute this device —
    // else the recipient sees a stranger; „no" means it stays with its
    // creator. And when another own device just tried, this one sits the
    // round out. Skipped is not lost: the next run takes it again.
    if (!mayIDeliver(order, acks)) continue;
    if (!takeBrakeTurn(order)) continue;
    // 3642au item 3: every kind goes through the resend door, which holds the
    // spacing (2148b — 15 s, doubling per unacknowledged run, at most 5 min),
    // notes the send and reports it to the probe (1825d). The six kinds with
    // their transport at the feature (1874) have no Ausweis way: their
    // callback ignores the room it gets (`RESEND_WAYS_WITHOUT_ROW`). The
    // spacing waits only for a receipt FROM THIS PEER (`receiptIdToward`, until
    // 4099 the door got the entry's own `ackId`); one its own send success
    // clears (an older peer, **S15**) has nothing to space.
    const resend = { kind: step.row, roomId, receipt: step.receipt, unackedBefore: item.attempts ?? 0, via: "queue" } as const;
    let ok: boolean | "not-due";
    switch (step.way) {
      case "sendTaskInvite":
        ok = await resendFromQueue(resend, (raum) => manager.sendTaskInvite(raum, step.msg as TaskInviteMessage));
        break;
      case "sendTaskStatusUpdate":
        ok = await resendFromQueue(resend, () => manager.sendTaskStatusUpdate(roomId, step.msg as TaskStatusUpdateMessage));
        break;
      case "sendTaskListInvite":
        ok = await resendFromQueue(resend, (raum) => manager.sendTaskListInvite(raum, step.msg as TaskListInviteMessage));
        break;
      case "sendTaskListItemStatus":
        ok = await resendFromQueue(resend, () => manager.sendTaskListItemStatus(roomId, step.msg as TaskListItemStatusMessage));
        break;
      case "sendTaskListInviteRevoke":
        ok = await resendFromQueue(resend, (raum) => manager.sendTaskListInviteRevoke(raum, step.msg as TaskListInviteRevokeMessage));
        break;
      case "sendTaskInviteRevoke":
        ok = await resendFromQueue(resend, (raum) => manager.sendTaskInviteRevoke(raum, step.msg as TaskInviteRevokeMessage));
        break;
      case "sendTaskInviteDecline":
        ok = await resendFromQueue(resend, () => manager.sendTaskInviteDecline(roomId, step.msg as TaskInviteDeclineMessage));
        break;
      case "sendTaskApprovalReport":
        ok = await resendFromQueue(resend, () => manager.sendTaskApprovalReport(roomId, step.msg as TaskApprovalReportMessage));
        break;
      case "sendTaskApprovalDecision":
        ok = await resendFromQueue(resend, () => manager.sendTaskApprovalDecision(roomId, step.msg as TaskApprovalDecisionMessage));
        break;
      case "sendFamilyReward":
        ok = await resendFromQueue(resend, () => manager.sendFamilyReward(roomId, step.msg as FamilyRewardMessage));
        break;
      default: {
        // Compile-Zeit-Wächter: ein neuer Sende-Weg MUSS hier verdrahtet werden.
        const _exhaustive: never = step.way;
        void _exhaustive;
        ok = false;
      }
    }
    // Sent a moment ago and waiting for its receipt: not again yet. It already
    // went out once, so nothing behind it overtakes it — `continue`.
    // (4460au: the loop's own control — next entry or stop the room — stays
    // here with the sends; what clears an entry is the core's `after`.)
    if (ok === "not-due") continue;
    if (!ok) break;
    // 1975: WAS DEN EINTRAG RÄUMT, WIRD JE ZIEL UND BEI JEDEM DURCHLAUF NEU
    // GELESEN (`ack-if-acknowledged`). Gegen eine Gegenseite von vor 1975 (oder
    // einen Bestands-Eintrag ohne Kennung, **S15**) räumt der eigene Sende-Erfolg
    // wie bisher — nur so bekommt sie keine Warteschlange, die nie leer wird.
    if (askTasks<"bump" | "remove">("after", { item, acks }) === "remove") {
      removeTaskPending(roomId, item.kind, step.key);
      continue;
    }
    // 802 (4.77): Outbox-first — NICHT der Sende-Erfolg räumt den Eintrag,
    // sondern die Empfangs-Quittung (pkt_ack → removeTaskPendingByAckIds). Hier
    // zählt nur der Lauf. 1831: AM DECKEL FLIEGT NICHTS MEHR RAUS — er beendet
    // das Versuchen, wie die Frist es tut, und der Eintrag bleibt beim Absender
    // liegen, statt still zu verschwinden (**P16**).
    const n = bumpTaskPendingAttempts(roomId, item.kind, step.key);
    if (askTasks<{ end: boolean }>("capped", { item, n }).end) {
      endTaskPendingTrying(roomId, item.kind, step.key);
      forgetContactSend(roomId, item.kind, step.key);
    }
  }
}

// ── Absender-Bindung ─────────────────────────────────────────────────────────

/**
 * Bindet eine im Paket BEHAUPTETE Geräte-ID an den echten Absende-Kanal
 * (Transport-Peer der E2E-Pair-Room). Ein Mitglied kann so nicht im Namen
 * eines ANDEREN Mitglieds sprechen (Status setzen, austragen, zurückziehen).
 *
 * Konto-weit, keine reine Kanal-Gleichheit: bei verknüpften Mehrgerät-Konten
 * spricht ein Zweitgerät legitim für den Erstgeräte-Eintrag (der Mitglieder-
 * Eintrag trägt die Erstgeräte-ID, gesendet wird über die Pair-Room des
 * Zweitgeräts). Zugeordnet wird über:
 *   1. exakte Kanal-Gleichheit,
 *   2. das eigene Konto (eigene verknüpfte Geräte sprechen füreinander),
 *   3. die P2P geteilten Geräte-Listen der Kontakte ({@link buildPersonIndex}):
 *      beide IDs gehören derselben Person.
 */
export function isSenderAccountBound(
  claimedDeviceId: string,
  transportPeerId: string | null | undefined,
): boolean {
  if (!claimedDeviceId || !transportPeerId) return false;
  if (boundWithoutPersonIndex(claimedDeviceId, transportPeerId)) return true;
  const persons = buildPersonIndex({
    provenOnly: false,
    claimsOk: "Zuordnung \u201eist das dieselbe Person\u201c \u2014 keine Berechtigung, siehe isSenderAccountProven",
  });
  return persons.personIdOf(claimedDeviceId) === persons.personIdOf(transportPeerId);
}

/**
 * Die zwei Beine, die keine Gegenseite vom Draht erreicht: die exakte
 * Kanal-Gleichheit und die eigene Konto-Registry (localStorage, gefüllt vom
 * eigenen Geräte-Abgleich). Sie stehen unter ALLEN drei Fassungen hier —
 * unterschieden werden die Fassungen ausschließlich durch ihr DRITTES Bein.
 *
 * Herausgezogen, damit genau das im Code steht statt dreimal abgeschrieben:
 * beim Abschreiben sieht der nächste Leser drei ähnliche Funktionen und nicht
 * die eine Zeile, in der sie sich unterscheiden. Genau der Irrtum, der 1477x
 * gekostet hat.
 */
function boundWithoutPersonIndex(claimedDeviceId: string, transportPeerId: string): boolean {
  if (claimedDeviceId === transportPeerId) return true;
  const me = loadIdentity();
  const own = new Set<string>([me?.deviceId ?? "", ...loadOwnLinkedDeviceIds()]);
  own.delete("");
  return own.has(claimedDeviceId) && own.has(transportPeerId);
}

/**
 * Wie {@link isSenderAccountBound}, aber ausschließlich aus BEWEISBAREN Quellen —
 * die Antwort auf die Frage „darf dieses Paket das?" (1477e).
 *
 * DER UNTERSCHIED, UND WARUM ES ZWEI FUNKTIONEN SIND. Die Fassung darüber
 * beantwortet „ist das dieselbe Person?" und darf dafür alles heranziehen, was
 * sie weiß — auch die geteilte Geräte-Liste eines Kontakts. Für Anzeige und
 * Zuordnung ist das richtig. Als BERECHTIGUNG ist es das nicht: die Liste ist
 * eine Behauptung. Gemessen (1414bn): Ben trägt ANNAS Gerät in seine eigene
 * Liste, unterschreibt sie ECHT mit seinem eigenen Schlüssel — die Unterschrift
 * geht auf, der Inhalt ist gelogen — und ist danach bei Caro konto-gebunden zu
 * Anna. Das Hebel-2-Veto greift nicht: es verlangt, dass Annas Gerät MIR selbst
 * schon einmal eine Liste geschickt hat, und wer Anna nur aus einer Gruppe
 * kennt, bekommt die nie (`isRosterPeer`).
 *
 * Der Aufrufer konnte das der Antwort nicht ansehen — `personIdOf` liefert für
 * eine Behauptung dasselbe `true` wie für einen Beweis. Genau das ist die
 * Entscheidung aus 1477e: **wer nach einer Berechtigung fragt, muss einen Beweis
 * von einer Behauptung unterscheiden können.** Darum steht die Trennung hier und
 * nicht in den Aufrufern — eine Prüfstelle, die es sich selbst zusammensuchen
 * müsste, holt sich früher oder später die falsche.
 *
 * WIE WEIT ES TRÄGT. Bis 1500 hielt der Name nicht, was er versprach: draußen
 * blieb die geteilte Kontakt-Liste (der Weg des Angriffs oben), drin blieb der
 * Konto-Schlüssel-Hebel (693) — und der war gemessen ebenfalls behauptbar
 * (1477x). Von den vier Quellen waren ZWEI behauptbar, nicht eine.
 *
 * SEIT 1500 SIND BEIDE ZU, auf entgegengesetztem Weg:
 *  - Die **Kontakt-Liste ist wieder DRIN**, aber nur ihr beglaubigter Teil. Sie
 *    trägt jetzt eine Beglaubigung je Gerät UND die Kennung dessen, der sie
 *    ausliefert, in EINER Unterschrift des Konto-Schlüssels; was diese Prüfung
 *    besteht, ist ein Beweis. Das ist zugleich der Weg zurück für das ehrliche
 *    Zweitgerät, das seine eigene Liste oft gar nicht zustellen kann (1501d).
 *  - **693 ist RAUS.** Sein Roster-Weg ist geschlossen, aber der Konto-Anker
 *    wird auch beim Erst-Koppeln gebunden, und dort steht er ungeprüft im
 *    Share-Payload (am Code nachgesehen, 1500a). Eigene Wurzel, eigenes Fach.
 *
 * WAS DARAUS FOLGT, UND WAS NICHT:
 *  - Eine Prüfstelle, die vorher {@link isSenderAccountBound} fragte, gewinnt
 *    hier — sie war über BEIDE Wege offen und ist es jetzt nur noch über einen.
 *    Diese Funktion ist für genau diese Stellen gebaut.
 *  - Eine Zeile, die heute GERÄTE-EXAKT ist, darf sie NICHT lockern: dort öffnet
 *    sie. Gemessen (1477x): `group_announce` so gelockert holte den
 *    Phantom-Bootstrap aus 1414ay zurück, den 1414bn geschnitten hatte. Dafür
 *    gibt es {@link isSenderProvenByActorProof}, das ohne Index auskommt.
 *
 * Die Wurzel — eine geteilte Geräte-Liste, die keine Beglaubigung JE GERÄT trug
 * und darum nicht sagen konnte, wer sie schickt — ist in 1500 zu; siehe
 * `device-roster-share::verifyRosterAttestation`.
 *
 * RESTFLÄCHE (**P14**): Ein Absender mit einer App-Fassung von vor 1477 legt
 * seinem Gruppen-Paket keinen Beleg bei. Kennt der Empfänger sein Zweitgerät
 * nicht schon aus einer beweisbaren Quelle, fällt seine Handlung hier durch —
 * dort, wo sie vorher über die Behauptung durchkam. Das ist der bewusste Preis:
 * ein Weg, der wirkt, weil ihn jeder fälschen kann, ist kein Weg. Er kommt
 * zurück, sobald der Absender aktualisiert ist; einen Stichtag gibt es nicht.
 */
export function isSenderAccountProven(
  claimedDeviceId: string,
  transportPeerId: string | null | undefined,
): boolean {
  if (!claimedDeviceId || !transportPeerId) return false;
  if (boundWithoutPersonIndex(claimedDeviceId, transportPeerId)) return true;
  const persons = buildPersonIndex({ provenOnly: true });
  return persons.personIdOf(claimedDeviceId) === persons.personIdOf(transportPeerId);
}

/**
 * Konto-Zugehörigkeit AUSSCHLIESSLICH aus Dingen, die an DIESE Leitung gebunden
 * sind — die Fassung für eine Zeile, die heute geräte-exakt ist und es nicht
 * bleiben kann (1477z).
 *
 * WARUM ES EINE DRITTE FASSUNG GIBT UND NICHT NUR ZWEI. Die Fassung darüber
 * fragt den Personen-Index, nur in einem engeren Modus — und ein Index
 * VEREINIGT, das ist seine Aufgabe: er trägt zusammen, was über FREMDE Leitungen
 * hereinkam. Für eine Prüfstelle, die ohnehin schon auf dem Index stand, ist der
 * engere Modus ein Gewinn. Für eine, die auf geräte-exakt stand, ist er ein
 * Verlust, und zwar gemessen (1477x): über den engeren Modus trug sich eine
 * Fremde bei einem Dritten wieder als Gründerin einer alten Gruppe ein.
 *
 * Der Trennstrich läuft also nicht zwischen `Bound` und `Proven`, sondern
 * zwischen INDEX (in jedem Modus) und BELEG AN DER LEITUNG. Hier ist kein Index:
 *   1. exakte Kanal-Gleichheit — der Absender IST der Eintrag,
 *   2. die eigene Konto-Registry — meine Geräte sprechen füreinander,
 *   3. der geprüfte Gruppen-Beleg ({@link isProvenKinship}): eine Unterschrift
 *      des Konto-Schlüssels über „Gerät X handelt für Eintrag M", gebildet mit
 *      der an die Leitung gebundenen Absender-Kennung. Ein weitergereichter
 *      Beleg fällt durch (**S17**), und eingetragen wird nur nach bestandener
 *      Prüfung (`group-actor-proof.ts`).
 *
 * Keines der drei kann eine Gegenseite von außen setzen: 1 und 2 kommen gar
 * nicht vom Draht, 3 wird bei JEDEM Eintragen frisch gegen die Leitung geprüft.
 *
 * NICHT ALS ALLHEILMITTEL EINSETZEN. Wo heute {@link isSenderAccountBound} oder
 * {@link isSenderAccountProven} steht, nähme diese Fassung ehrlichen Kontakten
 * etwas weg: deren Zweitgerät ist über den Index bekannt, schickt aber nicht in
 * jedem Fall einen Beleg. Sie gehört an Zeilen, die sonst geräte-exakt wären.
 *
 * RESTFLÄCHE (**P14**): Ein Absender ohne Beleg — App-Fassung von vor 1477,
 * Gerät ohne Konto-Beglaubigung, Kennung der alten `AC-…`-Sorte — bekommt hier
 * nein. Das ist genau das Verhalten von VOR 1477 (geräte-exakt) und damit kein
 * Rückschritt gegen den ausgelieferten Stand; der Zweitgerät-Fall, für den 1477
 * gelockert hat, trägt weiter, sobald der Beleg dabei ist.
 */
export function isSenderProvenByActorProof(
  claimedDeviceId: string,
  transportPeerId: string | null | undefined,
): boolean {
  if (!claimedDeviceId || !transportPeerId) return false;
  if (boundWithoutPersonIndex(claimedDeviceId, transportPeerId)) return true;
  return isProvenKinship(claimedDeviceId, transportPeerId);
}

// ── Apply-Helper (Empfänger-Seite) ───────────────────────────────────────────

/** A store write of part `tasks` a receiver names (the core's `handle`). */
type TaskCall =
  | { q: "receivedInvite"; args: { incoming: Task; myDeviceId: string; senderDeviceId: string; senderIsOwner: boolean; viewer?: true } }
  | { q: "cancelMark"; args: { taskId: string; key: string; mark: TaskCancelMark } }
  | { q: "remoteStatus"; args: { taskId: string; member: TaskInvitedMember; peer: string | null; occDate?: string; snoozedUntil?: string; everyone?: boolean } }
  | { q: "remoteReport"; args: { taskId: string; member: { deviceId: string; name: ShareableName; updatedAt: string }; report: TaskApprovalReport; peer: string | null; occDate?: string } }
  | { q: "remoteDecision"; args: { taskId: string; peer: string | null; memberDeviceId: string; decision: "approved" | "rejected"; updatedAt: string; occDate?: string } }
  | { q: "receivedListInvite"; args: { incoming: TaskList; myDeviceId: string; senderDeviceId: string; viewer?: true } }
  | { q: "listInviteRevoke"; args: { listId: string; origin: RevokeOrigin; deletedAtMs: number } }
  | { q: "inviteRevoke"; args: { taskId: string; peer: string | null; origin: RevokeOrigin; deletedAtMs: number } }
  | { q: "inviteDecline"; args: { taskId: string; deviceId: string; updatedAt: string; peer: string | null } };

type Held = { kind: "task" | "task_list"; id: string };
type HandleAnswer =
  | { need: Array<{ k: "proven" | "parse" | "day" | "wall"; t: string }> }
  | { ret: boolean }
  | { held: Held }
  | { call: TaskCall; then: "true" | "ret" | "orHeld"; held?: Held };

/** The store write through `tasks.ts`, as the handlers ran it before 4099;
 *  a leave answers what held (5314), every other write a boolean. */
function runTaskCall(call: TaskCall, line: string | null, myName: ShareableName | undefined): boolean | DeclineOutcome {
  switch (call.q) {
    case "receivedInvite": {
      const a = call.args;
      applyReceivedInvite(a.incoming, a.myDeviceId, myName ?? NO_NAME, a.senderDeviceId, a.senderIsOwner, a.viewer === true);
      return true;
    }
    case "cancelMark":
      applyTaskCancelMark(call.args.taskId, call.args.key, call.args.mark);
      return true;
    case "remoteStatus": {
      const a = call.args;
      return applyRemoteMemberStatus(a.taskId, a.member, a.peer, a.occDate, a.snoozedUntil, a.everyone);
    }
    case "remoteReport": {
      const a = call.args;
      return applyRemoteApprovalReport(a.taskId, a.member, a.report, a.peer, a.occDate);
    }
    case "remoteDecision": {
      const a = call.args;
      return applyRemoteApprovalDecision(a.taskId, a.peer, a.memberDeviceId, a.decision, a.updatedAt, a.occDate);
    }
    case "receivedListInvite": {
      const a = call.args;
      // Für die mitreisenden Items wird die Urheber-Feststellung als
      // Kanal-Prüfung durchgereicht (pro Item gegen den etablierten Urheber).
      applyReceivedListInvite(a.incoming, a.myDeviceId, myName ?? NO_NAME, a.senderDeviceId,
        (ownerRef) => isSenderAccountProven(ownerRef, line), a.viewer === true);
      return true;
    }
    case "listInviteRevoke":
      return applyRemoteListInviteRevoke(call.args.listId, call.args.origin, call.args.deletedAtMs);
    case "inviteRevoke": {
      const a = call.args;
      return applyRemoteInviteRevoke(a.taskId, a.peer, a.origin, a.deletedAtMs);
    }
    case "inviteDecline": {
      const a = call.args;
      return applyRemoteInviteDecline(a.taskId, a.deviceId, a.updatedAt, a.peer);
    }
  }
}

/**
 * One received task packet: the core checks it (`handle`) — the claimed
 * sender bound to the line, the approval guard, the owner — asking what only
 * the web knows: the person index's proof (`proven`, {@link isSenderAccountProven})
 * and `Date.parse`. Its answer is final, a held share to withdraw (2076bf), or
 * the store write to run through `tasks.ts` and what to answer after it.
 */
function receive(type: string, msg: unknown, line: string | null, me?: string, myName?: ShareableName): boolean {
  return receiveRaw(type, msg, line, me, myName) !== false;
}

/** Why a withdrawal came (`removed`, else it was deleted) — the sender's word, checked as text only. */
function originOf(msg: unknown): string | undefined {
  const o = (msg as { origin?: unknown } | null)?.origin;
  return typeof o === "string" ? o : undefined;
}

/** {@link receive} with the store write's own answer — a leave's outcome (5314). */
function receiveRaw(type: string, msg: unknown, line: string | null, me?: string, myName?: ShareableName): boolean | DeclineOutcome {
  const facts = {
    provens: {} as Record<string, boolean>,
    parses: {} as Record<string, number | null>,
    walls: {} as Record<string, number | null>,
    days: {} as Record<string, string | null>,
  };
  for (;;) {
    const ans = askTasks<HandleAnswer>("handle", { type, msg, line, me, facts });
    if ("need" in ans) {
      for (const n of ans.need) {
        if (n.k === "proven") facts.provens[n.t] = isSenderAccountProven(n.t, line);
        else if (n.k === "day") {
          const d = new Date(n.t);
          facts.days[n.t] = Number.isNaN(d.getTime()) ? null : toDateStr(d);
        } else {
          const ms = Date.parse(n.t);
          (n.k === "wall" ? facts.walls : facts.parses)[n.t] = Number.isNaN(ms) ? null : ms;
        }
      }
      continue;
    }
    if ("ret" in ans) return ans.ret;
    if (!("call" in ans)) return withdrawHeldShare(ans.held.kind, ans.held.id, line, originOf(msg));
    const r = runTaskCall(ans.call, line, myName);
    if (ans.then === "true") return true;
    if (ans.then === "ret" || r) return r;
    // 2076bf: no local task — the invitation may still wait in the consent queue.
    return !!ans.held && withdrawHeldShare(ans.held.kind, ans.held.id, line, originOf(msg));
  }
}

/**
 * Eingehende Aufgaben-Einladung. Zwei getrennte Prüfungen:
 *
 * 1. **Absender-Bindung** wie bei allen anderen Aufgaben-Paketen: die
 *    behauptete `senderDeviceId` muss konto-gebunden zum Kanal gehören.
 *    Ungebunden ließe sich im Namen eines Dritten einladen bzw. `invitedBy`
 *    (über den Fallback in `applyReceivedInvite`) auf einen Dritten drehen.
 *    Liefert `false` bei Fälschung.
 * 2. **Urheber-Feststellung** (`senderIsOwner`) für die Freigabe-Härtung
 *    (5.60) und die `invitedBy`-Stabilität: der Absender muss NICHT der
 *    Urheber sein (ein Listen-Eigentümer verteilt legitim fremde Items),
 *    aber nur das Urheber-Konto darf einen Mitglieds-`done`, eine Meldung,
 *    den `invitedBy`-Wechsel oder das Abschalten der Freigabe-Pflicht tragen.
 *    Maßgeblich ist der ETABLIERTE lokale Urheber (`establishedTaskOwner`).
 *
 * 2944e #1: die Hülle und die Aufgabe nennen DIESELBE Kennung — vorher wurde
 * der Urheber an `msg.taskId` festgestellt, übernommen aber `msg.task.id`.
 * Beides prüft der Kern (`handle`).
 */
export function handleTaskInvite(
  msg: TaskInviteMessage,
  myDeviceId: string,
  myName: ShareableName,
  transportPeerId: string | null,
): boolean {
  return receive("task_invite", msg, transportPeerId, myDeviceId, myName);
}

/** 2944e #1: Hülle und Aufgabe nennen dieselbe Kennung (und die Aufgabe hat eine). */
export function isTaskInviteConsistent(msg: { taskId?: unknown; task?: { id?: unknown } | null }): boolean {
  return askTasks<boolean>("consistent", { msg });
}

/**
 * 2944e #13: ist der Transport-Peer Teil dieser Liste — ihr Eigentümer oder ein
 * Mitglied? Nur dann ist ein Item mit dieser `listId` „schon bekannt" und fließt
 * ohne Zustimmungs-Frage. Vorher genügte die `listId` im Paket: wer die Kennung
 * einer angenommenen Liste kannte, kam an der Frage vorbei.
 */
export function isListPeer(
  list: { invitedBy?: string; invitedMembers?: { deviceId: string }[] } | undefined,
  transportPeerId: string | null,
): boolean {
  // 4460au: whose proof counts is the core's (owner first, then the
  // members); the proofs are card 4's, asked in that order.
  const { ids, broken } = askTasks<{ ids: string[]; broken?: true }>("listPeerIds", { list, peer: transportPeerId });
  if (ids.some((id) => isSenderAccountProven(id, transportPeerId as string))) return true;
  if (broken) throw new TypeError("isListPeer: a member that cannot be read");
  return false;
}

/**
 * Liefert `false`, wenn die behauptete Mitglieds-ID nicht zum Absende-Kanal
 * gehört (Fälschung) — der Aufrufer unterdrückt dann auch Push-Hinweise.
 *
 * Härtung für Freigabe-Aufgaben (5.60): ein direktes `done` via Status-Paket
 * akzeptiert der Empfänger nur vom URHEBER-Konto; Mitglieder erledigen
 * ausschließlich über `task_approval_report` + Urheber-Entscheidung. 3300n: eine
 * Absage (oder ihre Aufhebung) einer geteilten Aufgabe gilt für alle — nur ein
 * Mitglied oder der Urheber DIESER Aufgabe darf sie.
 */
export function handleTaskStatusUpdate(
  msg: TaskStatusUpdateMessage,
  transportPeerId: string | null,
): boolean {
  return receive("task_status_update", msg, transportPeerId);
}

/**
 * Erledigungs-Meldung auf einer Freigabe-Aufgabe (5.60). Die behauptete
 * Mitglieds-ID wird an den Kanal gebunden; `applyRemoteApprovalReport` prüft
 * zusätzlich, dass die Aufgabe wirklich eine Freigabe-Aufgabe ist.
 */
export function handleTaskApprovalReport(
  msg: TaskApprovalReportMessage,
  transportPeerId: string | null,
): boolean {
  return receive("task_approval_report", msg, transportPeerId);
}

/**
 * Urheber-Entscheidung über eine gemeldete Erledigung (5.60). Zweistufige
 * Prüfung: die behauptete `senderDeviceId` hier an die Leitung gebunden, und in
 * {@link applyRemoteApprovalDecision} muss der TRANSPORT-PEER zum Konto des
 * gespeicherten Urhebers (`invitedBy`) gehören (`isSenderAccountProven`) — ein
 * Gleichheits-Vergleich der Paket-Kennung findet nicht statt (2944e). Nur das
 * Urheber-Konto darf fremde Erledigungen finalisieren.
 */
export function handleTaskApprovalDecision(
  msg: TaskApprovalDecisionMessage,
  transportPeerId: string | null,
): boolean {
  return receive("task_approval_decision", msg, transportPeerId);
}

/**
 * Eingehende Listen-Einladung. Absender-gebunden wie {@link handleTaskInvite}:
 * die behauptete `senderDeviceId` wird beim Erst-Empfang das Listen-`invitedBy`
 * (Eigentum) — ungebunden könnte ein Mitglied im Namen eines Dritten einladen.
 * Liefert `false` bei Fälschung. Für die mitreisenden Items wird die
 * Urheber-Feststellung als Kanal-Prüfung durchgereicht (pro Item gegen den
 * etablierten Urheber, siehe `applyReceivedListInvite`).
 */
export function handleTaskListInvite(
  msg: TaskListInviteMessage,
  myDeviceId: string,
  myName: ShareableName,
  transportPeerId: string | null,
): boolean {
  return receive("task_list_invite", msg, transportPeerId, myDeviceId, myName);
}

/**
 * Empfangener Listen-Rückzug (817b): der Ersteller hat die Liste gelöscht
 * (`origin: 'deleted'`) oder mich entfernt (`origin: 'removed'`). Konto-fest
 * gegen den ETABLIERTEN Eigentümer geprüft: der Rückzug gilt nur, wenn der
 * verifizierte Transport-Peer zum lokal gespeicherten Listen-Eigentümer
 * (`invitedBy`) gehört — so darf jedes verknüpfte Gerät des Erstellers
 * zurückziehen (der Empfänger merkt sich nur EIN Eigentümer-Gerät), aber kein
 * fremdes Mitglied kann die Liste bei mir als „gelöscht" markieren. Ohne lokale
 * eingeladene Liste — 2076bf: vielleicht wartet die Einladung noch im
 * Zustimmungs-Stapel auf „Annehmen"; dann zieht der Rückzug sie dort zurück.
 * Statt zu löschen wird die Liste entscheidungs-offen (Behalten/Löschen-Banner,
 * {@link applyRemoteListInviteRevoke}).
 */
export function handleTaskListInviteRevoke(
  msg: TaskListInviteRevokeMessage,
  transportPeerId: string | null,
): boolean {
  return receive("task_list_invite_revoke", msg, transportPeerId);
}

/**
 * Two legs, neither replacing the other (1967f, the shape of
 * {@link handleTaskListInviteRevoke}): here the claimed `senderDeviceId` is
 * bound to the line, and {@link applyRemoteInviteRevoke} checks that the same
 * line belongs to the account of the locally stored creator. The second leg is
 * what keeps a member of another account out — a claimed `invitedBy` alone
 * never carried that (measured, 1967g). 2076bf: no local task — the invitation
 * may still wait in the consent queue.
 */
export function handleTaskInviteRevoke(
  msg: TaskInviteRevokeMessage,
  transportPeerId: string | null,
): boolean {
  return receive("task_invite_revoke", msg, transportPeerId);
}

/**
 * A member's leave. The answer names what held (5314), so the receipt tells an
 * end state from one a later attempt may change: `unproven` (the claimed device
 * is not the line's person) and `absent` (no task, no deletion note) wait;
 * `applied`, `already` (her entries are gone — an earlier leave went, its
 * receipt was lost), `stale` (a fresher entry of hers stands) and `gone` (the
 * task was deleted here) are filed.
 */
export function handleTaskInviteDecline(
  msg: TaskInviteDeclineMessage,
  transportPeerId: string | null,
): DeclineOutcome {
  const r = receiveRaw("task_invite_decline", msg, transportPeerId);
  return r === false ? "unproven" : r === true ? "applied" : r;
}

/** {@link handleTaskInviteDecline}'s answer: what the store found, or an unproven sender. */
export type DeclineOutcome = DeclineApplied | "unproven";

/** Whether a leave's outcome is an end state the receipt may confirm (5314). */
export function declineFiled(outcome: DeclineOutcome): boolean {
  return askTasks<boolean>("declineFiled", { outcome });
}

/**
 * Item-Status entspricht semantisch einem Member-Status auf einer Aufgabe (das
 * Listen-Item ist eine Aufgabe mit `listId`) — dieselbe Bindung, dieselbe
 * Freigabe-Härtung.
 */
export function handleTaskListItemStatus(
  msg: TaskListItemStatusMessage,
  transportPeerId: string | null,
): boolean {
  return receive("task_list_item_status", msg, transportPeerId);
}
