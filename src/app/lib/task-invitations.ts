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
 */

import { whenCards } from "@/app/lib/core/app-core";
import type { ShareableName } from "@/app/lib/shareable-name";
import type { Task } from "@/app/types";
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
  applyRemoteApprovalReport,
  applyRemoteApprovalDecision,
  establishedTaskOwner,
  getTaskListOwner,
  loadTasks,
  loadTaskLists,
  applyTaskCancelMark,
} from "@/app/lib/tasks";
import { CANCEL_MARK_ONE_OFF } from "@/app/lib/task-cancel";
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
import { noteDoorSend, resendNotDue } from "@/app/lib/resend-spacing";
import {
  enqueueOrder, loadOrdersOf, noteAttempt, removeOrders, roomsWithOrdersOf,
  setOrderDeadlines, targetOfRoom,
} from "@/app/lib/delivery-queue";
import { askBeforeResend, registerAskSource } from "@/app/lib/delivery-ask";
import { quietAfterFor, receiptIdToward, tryingEnded, type DeliveryKind } from "@/app/lib/delivery-pipeline";
import {
  firstTaskInvitationSending, listItemStatusSending, noteSendingParked, readSending, taskInvitationSending,
  taskStatusSending, withdrawalSending, type TaskObject,
} from "@/app/lib/sending-ledger";
import { withdrawHeldShare } from "@/app/lib/share-consent";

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

/**
 * Der Schlüssel, unter dem ein Eintrag einen älteren derselben Art ersetzt.
 *
 * 2944e #3: Meldung und Entscheidung einer Freigabe tragen bei einer
 * WIEDERKEHRENDEN Aufgabe das Vorkommen (`msg.date`) im Schlüssel. Ohne es
 * verdrängte die Meldung von Dienstag offline die von Montag, und der Urheber
 * erfuhr von Montag nie. Ohne Datum (Einzel-Aufgabe, Bestand) bleibt der
 * Schlüssel, wie er war.
 */
export function pendingItemKey(item: PendingTaskItem): string {
  switch (item.kind) {
    case "task_invite":
    case "task_status_update":
    case "task_invite_revoke":
    case "task_invite_decline":
      return item.taskId;
    case "task_approval_report":
      return `${item.taskId}${occurrenceSuffix(item.msg)}`;
    case "task_list_invite":
    case "task_list_invite_revoke":
      return item.listId;
    case "task_list_item_status":
      return `${item.listId}:${item.taskId}`;
    case "task_approval_decision":
      return `${item.taskId}:${item.memberDeviceId}${occurrenceSuffix(item.msg)}`;
    case "family_reward":
      return item.msg.award.id;
  }
}

function occurrenceSuffix(msg: { date?: unknown } | undefined): string {
  return typeof msg?.date === "string" && msg.date ? `@${msg.date}` : "";
}

/**
 * 1817ag: DIE AUFGABEN-WARTESCHLANGE LIEGT IM REISENDEN TOPF.
 *
 * Die Funktionen hier behalten ihre Form und uebersetzen nur noch: der Aufrufer
 * denkt in Paar-RAEUMEN, der Topf fuehrt je ZIEL-GERAET (ein Raum traegt die
 * eigene Geraete-Kennung und kann darum nicht reisen).
 *
 * **Der ganze Speicher zieht um, nicht der Teil, der reisen darf.** Von den zehn
 * Arten haben vier eine Zeile in der Zustell-Tabelle; die uebrigen sechs liegen
 * mit im Topf und werden von {@link mayIDeliver} nie an ein Schwestergeraet
 * gegeben. Einen Speicher auf zwei Orte zu teilen waere der teurere Weg: dann
 * muesste jeder Raeum-Weg beide raeumen, und der erste, der es vergisst, laesst
 * eine Warteschlange stehen, die nie leer wird.
 */
function taskOrders(target: string) {
  return loadOrdersOf(target, "task");
}

/** Topf-Eintrag → das, was die Aufrufer seit jeher lesen. */
function asPendingTask(o: { order: Record<string, unknown>; triesUntil?: number; attemptsBy: Record<string, number> }): PendingTaskItem {
  const item = { ...(o.order as unknown as PendingTaskItem) };
  const n = Object.values(o.attemptsBy ?? {}).reduce((a, b) => a + (b || 0), 0);
  if (n > 0) item.attempts = n; else delete item.attempts;
  if (o.triesUntil !== undefined) item.triesUntil = o.triesUntil; else delete item.triesUntil;
  return item;
}

/** Die Quittungs-Kennung eines Eintrags — oder eine geprae4gte, die sich nie wiederholt. */
function receiptOf(item: PendingTaskItem): string {
  if (typeof item.ackId === "string" && item.ackId) return item.ackId;
  // Ohne Quittungs-Kennung gibt es nichts, worauf der Empfaenger antwortet. Eine
  // aus Art und Schluessel abgeleitete waere WIEDERHOLBAR — und seit die
  // Loesch-Notiz endgueltig ist, reiste der naechste Eintrag mit derselben
  // Kennung still nicht mehr. Also eine frische je Einreihung.
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function loadTaskPending(roomId: string): PendingTaskItem[] {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  return taskOrders(target).map(asPendingTask);
}

export function addTaskPending(roomId: string, item: PendingTaskItem): void {
  const target = targetOfRoom(roomId);
  if (!target) {
    console.error(`[1817] addTaskPending: "${roomId}" ist kein Paar-Raum dieses Kontos — nichts vorgemerkt`);
    return;
  }
  const key = pendingItemKey(item);
  // Dedupe: gleiche Art + gleicher Schluessel ersetzen (frischer Status gewinnt).
  // Der alte Auftrag geht WEG, der neue kommt mit eigener Kennung — die Frist
  // wird damit neu gestempelt, genau wie es `erneut senden` tut.
  const alt = taskOrders(target).filter((o) => {
    const q = o.order as unknown as PendingTaskItem;
    return q?.kind === item.kind && pendingItemKey(q) === key;
  });
  if (alt.length) removeOrders(target, alt.map((o) => o.receipt));
  const { attempts: schon, triesUntil: _t, ...auftrag } = item;
  // `attempts` am Eintrag bleibt ein gueltiger Weg: der Topf fuehrt den Zaehler,
  // aber wer ihn mitgibt (Umzug, Wiederaufnahme), bekommt ihn auch gezaehlt —
  // sonst faenge ein uebernommener Eintrag beim Deckel von vorn an.
  const receipt = receiptOf(item);
  const parked = enqueueOrder("task", deliveryKindOfPendingTask(item.kind) ?? null, target, receipt, auftrag as unknown as Record<string, unknown>, schon ?? 0);
  // 2076 (Card 0.89): a withdrawal learns its target and receipt the moment it
  // is parked — the sender's Nachklang reads its state from here. 2755: so do
  // the invitation, its changes and the states the task sends on — the line
  // above the member picker folds them all.
  const sending = sendingOfTaskItem(item);
  if (parked && sending) noteSendingParked(sending, target, receipt);
  // 2755: the first invitation to this target is parked once and never again —
  // a change must not overwrite what it remembers (as the appointment's, 2076).
  const object = invitedObjectOf(item);
  if (parked && object) {
    const first = firstTaskInvitationSending(object.object, object.id);
    if (readSending(first)?.parked[target] === undefined) noteSendingParked(first, target, receipt);
  }
}

/** The task or list an invitation entry invites to — `null` for every other sort. */
function invitedObjectOf(item: Pick<PendingTaskItem, "kind"> & { taskId?: string; listId?: string }): { object: TaskObject; id: string } | null {
  if (item.kind === "task_invite" && item.taskId) return { object: "task", id: item.taskId };
  if (item.kind === "task_list_invite" && item.listId) return { object: "task-list", id: item.listId };
  return null;
}

/**
 * The sending an entry belongs to in the ledger (Card 0.89, 2076, 2755) —
 * `null` for the sorts that have no surface for their state. A task's line
 * folds its invitation, the states it sends on and its un-invitations; a list's
 * the same with its entries' states.
 */
export function sendingOfTaskItem(item: Pick<PendingTaskItem, "kind"> & { taskId?: string; listId?: string }): string | null {
  if (item.kind === "task_invite_revoke" && item.taskId) return withdrawalSending("task", item.taskId);
  if (item.kind === "task_list_invite_revoke" && item.listId) return withdrawalSending("task-list", item.listId);
  if (item.kind === "task_invite" && item.taskId) return taskInvitationSending("task", item.taskId);
  if (item.kind === "task_list_invite" && item.listId) return taskInvitationSending("task-list", item.listId);
  if (item.kind === "task_status_update" && item.taskId) return taskStatusSending(item.taskId);
  if (item.kind === "task_list_item_status" && item.listId && item.taskId) return listItemStatusSending(item.listId, item.taskId);
  return null;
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
  const object = invitedObjectOf(item);
  if (!object) return null;
  const sending = firstTaskInvitationSending(object.object, object.id);
  const record = readSending(sending);
  const receipt = record?.parked[target];
  if (!receipt || record?.reached[target] === receipt) return null;
  return { sending, receipt };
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
  for (const o of taskOrders(target)) {
    const q = o.order as unknown as PendingTaskItem;
    if (q?.kind === kind && pendingItemKey(q) === key) setOrderDeadlines(target, until, o.receipt);
  }
}

export function removeTaskPending(roomId: string, kind: PendingTaskItem["kind"], key: string): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  const weg = taskOrders(target).filter((o) => {
    const q = o.order as unknown as PendingTaskItem;
    return q?.kind === kind && pendingItemKey(q) === key;
  });
  if (weg.length) removeOrders(target, weg.map((o) => o.receipt));
}

/**
 * Die alte, geräte-lokale Aufgaben-Warteschlange in den Topf heben — einmal,
 * beim Start. Was sich nicht zuordnen lässt (kein Paar-Raum), bleibt liegen,
 * statt still verworfen zu werden.
 */
export function migrateLegacyTaskQueue(): number {
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PENDING_PREFIX)) keys.push(k);
  }
  let moved = 0;
  for (const key of keys) {
    const roomId = key.slice(PENDING_PREFIX.length);
    if (!targetOfRoom(roomId)) continue;
    let alt: PendingTaskItem[] = [];
    try { alt = JSON.parse(localStorage.getItem(key) ?? "[]"); } catch { alt = []; }
    for (const item of alt) {
      if (!item?.kind) continue;
      // Der Zähler muss mit — sonst bekäme jeder wartende Eintrag beim Umstieg
      // frische Versuche, und der Deckel ist das Einzige, was ein endloses
      // Senden gegen eine blockierende Gegenseite beendet.
      const versuche = item.attempts ?? 0;
      // 1831t: Die Frist zieht genauso mit wie der Zähler — ein Umzug ist kein
      // neuer Versand. Neu gestempelt wird nur, was ein MENSCH neu abschickt;
      // kein Umbau von uns verlängert eine laufende Frist, sonst hiesse die
      // öffentliche Zusage „sieben Tage, plus sieben bei jedem Umbau"
      // (**R6**, **P16**).
      const alteFrist = item.triesUntil;
      addTaskPending(roomId, item);
      const target = targetOfRoom(roomId);
      if (target && (versuche > 0 || typeof alteFrist === "number")) {
        const neu = loadOrdersOf(target, "task").find((o) => {
          const q = o.order as unknown as PendingTaskItem;
          return q?.kind === item.kind && pendingItemKey(q) === pendingItemKey(item);
        });
        if (neu) {
          for (let n = 0; n < versuche; n++) noteAttempt(target, neu.receipt);
          // Nur herunterziehen, nie darüber hinaus (`Math.min` im Setzer): ein
          // mitgezogener Eintrag wartet nie länger als vorher. Ein
          // Bestands-Eintrag ohne Frist bekommt seine ab jetzt (**S15**).
          if (typeof alteFrist === "number") setOrderDeadlines(target, alteFrist, neu.receipt);
        }
      }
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
 * Die Zeile der Zustell-Tür, unter der ein wartender Eintrag hinausging — oder
 * `null` für eine Sendung, die KEINE Zeile hat.
 *
 * Erschöpfend über alle Eintrags-Arten: kommt eine neue dazu, übersetzt diese
 * Datei erst, wenn sie hier eingeordnet ist (**S12**). Ob ein Eintrag gefragt
 * wird, entscheidet danach die Spalte `ask` seiner Zeile, nicht diese Zuordnung.
 *
 * 1874: DIE SECHS OHNE ZEILE HABEN JETZT EINE, und `null` kommt hier nicht mehr
 * vor. Sie gehen weiterhin nicht durch die Zustell-Tür — ihr Transport bleibt
 * bei den Sende-Haken —, aber die Frist ihrer Zeile wird beim Vormerken
 * gestempelt, und ohne Zuordnung stand dort nichts. Drei von ihnen tragen eine
 * Quittungs-Kennung und damit auch den Deckel (Status, Listen-Eintrags-Status,
 * Austritt); die drei übrigen räumen ihren Eintrag auf den eigenen Sende-Erfolg
 * und tragen darum keinen.
 *
 * Der Rückgabe-Typ bleibt `| null`: die Aufrufer tragen ihn, und eine neue Art
 * darf hier wieder ohne Zeile beginnen, statt eine geratene zu bekommen (**A17**).
 */
export function deliveryKindOfPendingTask(kind: PendingTaskItem["kind"]): DeliveryKind | null {
  switch (kind) {
    case "task_invite":
      return "task";
    case "task_list_invite":
      return "task-list";
    case "task_invite_revoke":
      return "task-revoke";
    case "task_list_invite_revoke":
      return "task-list-revoke";
    case "task_status_update":
      return "task-status";
    case "task_list_item_status":
      return "task-list-item-status";
    case "task_invite_decline":
      return "task-decline";
    case "task_approval_report":
      return "task-approval-report";
    case "task_approval_decision":
      return "task-approval-decision";
    case "family_reward":
      return "family-reward";
  }
}

// Die Aufgaben-Warteschlange als Quelle der Nachfrage. Gemeldet werden nur
// Einträge MIT Quittungs-Kennung — nur nach der kann die Gegenseite gefragt
// werden, und nur sie räumt eine Antwort (über `pkt_ack`).
registerAskSource("task", (roomId) =>
  loadTaskPending(roomId)
    .filter((item) => typeof item.ackId === "string" && item.ackId.length > 0)
    .map((item) => ({ kind: deliveryKindOfPendingTask(item.kind), id: item.ackId! })),
);

// ── 802 (4.77): Empfangs-Bestätigung für die Task-Outbox ──────────────────────

/**
 * Entfernt die per `pkt_ack` quittierten Einträge (Abgleich über die `ackId`/`_ob`)
 * und räumt im selben Zug ihre Sende-Historie ({@link forgetContactSend}) — die
 * Gegenseite hat das Paket verarbeitet, es wird nie wieder nachgeliefert.
 */
export function removeTaskPendingByAckIds(roomId: string, ackIds: string[]): Array<{ item: PendingTaskItem; target: string; receipt: string }> {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  const set = new Set(ackIds);
  // Die Quittung raeumt ueber den RAUM, in dem sie ankam — eine Kennung ist hier
  // nie eine Adresse, sondern ein Schluessel INNERHALB dieses Raums.
  const weg = taskOrders(target).filter((o) => {
    const q = o.order as unknown as PendingTaskItem;
    return typeof q?.ackId === "string" && set.has(q.ackId);
  });
  if (weg.length === 0) return [];
  for (const o of weg) {
    const q = o.order as unknown as PendingTaskItem;
    forgetContactSend(roomId, q.kind, pendingItemKey(q));
  }
  // Das Entfernen geht als Loesch-Notiz hinaus und raeumt den Eintrag auf ALLEN
  // eigenen Geraeten — genau das, was die Quittung tun soll.
  // 2076: what REALLY went is handed back — the receipt handler notes those as
  // reached in the ledger, and only those.
  return removeOrders(target, weg.map((o) => o.receipt)).map((o) => ({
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
  for (const o of taskOrders(target)) {
    const q = o.order as unknown as PendingTaskItem;
    if (q?.kind === kind && pendingItemKey(q) === key) return noteAttempt(target, o.receipt);
  }
  return 0;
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
  if (!members || members.length === 0) return false;
  if (members.some((m) => m.deviceId === peerDeviceId)) return true;
  const delivery = buildDeliveryIndex();
  return members.some((m) => delivery.sameAccount(m.deviceId, peerDeviceId));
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
    const task = loadTasks().find((t) => t.id === domKey);
    if (!task) return "gone";
    if (!peerStillInvolved(task.invitedMembers, peerDeviceId)) return "gone";
    const key = packetKey(roomId, "task_invite", domKey);
    if (wasRecentlySent(key)) return "sent";
    // Nachlieferung durch die Nachsende-Tür (1825d) — frisch gebaut, ohne `_ob`.
    // 3005e: my name only as far as every member of the task may see it.
    const ok = await resendFromQueue({ kind: "task", roomId, receipt: null, unackedBefore: null, via: "delta" }, (raum) => manager.sendTaskInvite(raum, taskInviteWithOwnNameGated({
      _t: "task_invite",
      taskId: task.id,
      senderDeviceId: me.deviceId,
      senderName: ownShareableNameAs(me.deviceId),
      task,
      members: task.invitedMembers ?? [],
    }, [peerDeviceId])));
    if (ok) markPacketSent(key);
    return ok ? "sent" : "failed";
  });

  registerContactRebuilder("task_status_update", async (roomId, domKey, peerDeviceId): Promise<RebuildResult> => {
    // 3301 (H5c): answered as the own identity of this pair room (a profile's room: the profile).
    const me = ownIdentityForRoom(roomId);
    if (!me) return "failed";
    // 3897b: the task store is read by the core's cards module.
    await whenCards();
    const task = loadTasks().find((t) => t.id === domKey);
    if (!task) return "gone";
    const mine = task.invitedMembers?.find((m) => m.deviceId === me.deviceId);
    if (!mine) return "gone";
    if (!peerStillInvolved(task.invitedMembers, peerDeviceId)) return "gone";
    const key = packetKey(roomId, "task_status_update", domKey);
    if (wasRecentlySent(key)) return "sent";
    // 3300n: my latest call-off (or lift) of this task travels along, so a
    // member who missed it still gets it.
    const myMark = Object.entries(task.cancelMarks ?? {})
      .filter(([, m]) => m.by === me.deviceId)
      .sort((a, b) => Date.parse(b[1].at) - Date.parse(a[1].at))[0];
    const ok = await manager.sendTaskStatusUpdate(roomId, {
      _t: "task_status_update",
      taskId: task.id,
      deviceId: me.deviceId,
      name: ownNameTo(ownShareableNameAs(me.deviceId), [peerDeviceId], me.deviceId), // 3005e
      status: mine.status,
      updatedAt: mine.updatedAt,
      ...(myMark ? {
        cancel: myMark[1].lifted ? "lift" as const : "set" as const,
        cancelAt: myMark[1].at,
        ...(myMark[0] !== CANCEL_MARK_ONE_OFF ? { date: myMark[0] } : {}),
      } : {}),
    });
    if (ok) markPacketSent(key);
    return ok ? "sent" : "failed";
  });

  registerContactRebuilder("task_list_invite", async (roomId, domKey, peerDeviceId): Promise<RebuildResult> => {
    // 3301 (H5c): answered as the own identity of this pair room (a profile's room: the profile).
    const me = ownIdentityForRoom(roomId);
    if (!me) return "failed";
    // 3897b: the task store is read by the core's cards module.
    await whenCards();
    const list = loadTaskLists().find((l) => l.id === domKey);
    if (!list) return "gone";
    if (!peerStillInvolved(list.invitedMembers, peerDeviceId)) return "gone";
    const key = packetKey(roomId, "task_list_invite", domKey);
    if (wasRecentlySent(key)) return "sent";
    // Nachlieferung durch die Nachsende-Tür (1825d) — frisch gebaut, ohne `_ob`.
    // 3005e: as the task invite — the list reaches every list member.
    const ok = await resendFromQueue({ kind: "task-list", roomId, receipt: null, unackedBefore: null, via: "delta" }, (raum) => manager.sendTaskListInvite(raum, taskListInviteWithOwnNameGated({
      _t: "task_list_invite",
      listId: list.id,
      senderDeviceId: me.deviceId,
      senderName: ownShareableNameAs(me.deviceId),
      list,
    }, [peerDeviceId])));
    if (ok) markPacketSent(key);
    return ok ? "sent" : "failed";
  });

  registerContactRebuilder("task_list_item_status", async (roomId, domKey, peerDeviceId): Promise<RebuildResult> => {
    // 3301 (H5c): answered as the own identity of this pair room (a profile's room: the profile).
    const me = ownIdentityForRoom(roomId);
    if (!me) return "failed";
    // 3897b: the task store is read by the core's cards module.
    await whenCards();
    const sep = domKey.indexOf(":");
    if (sep < 0) return "gone";
    const listId = domKey.slice(0, sep);
    const taskId = domKey.slice(sep + 1);
    const task = loadTasks().find((t) => t.id === taskId && t.listId === listId);
    if (!task) return "gone";
    const mine = task.invitedMembers?.find((m) => m.deviceId === me.deviceId);
    if (!mine) return "gone";
    if (!peerStillInvolved(task.invitedMembers, peerDeviceId)) return "gone";
    const key = packetKey(roomId, "task_list_item_status", domKey);
    if (wasRecentlySent(key)) return "sent";
    const ok = await manager.sendTaskListItemStatus(roomId, {
      _t: "task_list_item_status",
      listId,
      taskId,
      deviceId: me.deviceId,
      name: ownNameTo(ownShareableNameAs(me.deviceId), [peerDeviceId], me.deviceId), // 3005e
      status: mine.status,
      updatedAt: mine.updatedAt,
    });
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
  // WIEDERHOLUNG, keine neue Ziel-Entscheidung (Schritt E): was hier liegt, hat
  // die Zustell-Tür vorgemerkt; dieser Lauf schickt es noch einmal los. Die
  // Sorten MIT Zeile gehen durch die Nachsende-Tür (`resendFromQueue`) — nur
  // dort gibt es den markierten Raum, und sie meldet an die Diagnose (1825d).
  // 1831: Bestands-Einträge bekommen ihre Frist, bevor der Lauf sie ansieht (**S15**).
  setTaskPendingDeadlines(roomId);
  const items = loadTaskPending(roomId);
  for (const item of items) {
    // 1831: Ist das Versuchen vorbei, wird nicht mehr gesendet — der Eintrag
    // bleibt trotzdem liegen und steht beim Absender als „nicht zugestellt"
    // (**P16**). `continue` statt `break`: ein abgelaufener Eintrag darf die
    // FIFO-Kette nicht für immer verstopfen.
    if (tryingEnded(item.triesUntil)) {
      // Ohne diese Zeile schickte der Delta-Nachlieferer weiter — er liest aus
      // der Sende-Historie, nicht aus dieser Warteschlange (1801t §6).
      forgetContactSend(roomId, item.kind, pendingItemKey(item));
      continue;
    }
    // 2148b: THE SPACING OF THE DOOR (`resend-spacing.ts`). An entry that was
    // sent a moment ago and waits for its receipt is not sent again before 15 s,
    // doubling per run the line took without a receipt, at most 5 min — read
    // off the same counter as the cap. `continue`, not `break`: it already
    // went out once, so nothing behind it overtakes it. Checked here and not
    // only in the resend door because the kinds with their transport at the
    // feature (1874) do not pass the door; for the others the door
    // asks the same question again and gets the same answer.
    // Only an entry that waits for a receipt FROM THIS PEER is spaced; one its
    // own send success clears (an older peer, **S15**) has nothing to space.
    const zeileDerSorte = deliveryKindOfPendingTask(item.kind);
    const quittungVon = zeileDerSorte
      ? receiptIdToward(zeileDerSorte, item.ackId, manager.peerSupportsPlanAck(roomId))
      : null;
    if (zeileDerSorte && resendNotDue(zeileDerSorte, roomId, quittungVon, item.attempts ?? 0)) continue;
    const startedAt = Date.now();
    let ok: boolean | "not-due" = false;
    let key = "";
    const nachsenden = { roomId, receipt: item.ackId ?? null, unackedBefore: item.attempts ?? 0, via: "queue" } as const;
    if (item.kind === "task_invite") {
      ok = await resendFromQueue({ kind: "task", ...nachsenden }, (raum) => manager.sendTaskInvite(raum, item.msg));
      key = item.taskId;
    } else if (item.kind === "task_status_update") {
      ok = await manager.sendTaskStatusUpdate(roomId, item.msg);
      key = item.taskId;
    } else if (item.kind === "task_list_invite") {
      ok = await resendFromQueue({ kind: "task-list", ...nachsenden }, (raum) => manager.sendTaskListInvite(raum, item.msg));
      key = item.listId;
    } else if (item.kind === "task_list_item_status") {
      ok = await manager.sendTaskListItemStatus(roomId, item.msg);
      key = `${item.listId}:${item.taskId}`;
    } else if (item.kind === "task_list_invite_revoke") {
      ok = await resendFromQueue({ kind: "task-list-revoke", ...nachsenden }, (raum) => manager.sendTaskListInviteRevoke(raum, item.msg));
      key = item.listId;
    } else if (item.kind === "task_invite_revoke") {
      ok = await resendFromQueue({ kind: "task-revoke", ...nachsenden }, (raum) => manager.sendTaskInviteRevoke(raum, item.msg));
      key = item.taskId;
    } else if (item.kind === "task_invite_decline") {
      ok = await manager.sendTaskInviteDecline(roomId, item.msg);
      key = item.taskId;
    } else if (item.kind === "task_approval_report") {
      ok = await manager.sendTaskApprovalReport(roomId, item.msg);
      key = pendingItemKey(item);
    } else if (item.kind === "task_approval_decision") {
      ok = await manager.sendTaskApprovalDecision(roomId, item.msg);
      key = pendingItemKey(item);
    } else if (item.kind === "family_reward") {
      ok = await manager.sendFamilyReward(roomId, item.msg);
      key = item.msg.award.id;
    } else {
      // Compile-Zeit-Wächter: ein neuer PendingTaskItem-Typ MUSS hier verdrahtet
      // werden, sonst scheitert der Build. Zur Laufzeit (fremder kind nur bei
      // App-Downgrade denkbar) bleibt ok=false → break wahrt die Reihenfolge.
      const _exhaustive: never = item;
      void _exhaustive;
    }
    // The door asked the same question a moment ago and let it through; a
    // "not-due" here would mean the record moved in between. Skip, as above.
    if (ok === "not-due") continue;
    if (ok) {
      // The kinds past the door record their send here (2148b).
      if (zeileDerSorte) noteDoorSend(zeileDerSorte, roomId, quittungVon, startedAt);
      // 1975: WAS DEN EINTRAG RÄUMT, WIRD JE ZIEL UND BEI JEDEM DURCHLAUF NEU
      // GELESEN (`ack-if-acknowledged`). Vorher entschied allein, OB der Eintrag
      // eine Kennung trägt — und die bekam er beim Vormerken, als die Leitung
      // womöglich gar nicht stand. Gegen eine Gegenseite von vor 1975 räumt der
      // eigene Sende-Erfolg wie bisher; nur so bekommt sie keine Warteschlange,
      // die nie leer wird.
      const zeile = deliveryKindOfPendingTask(item.kind);
      const wartet = zeile
        ? receiptIdToward(zeile, item.ackId, manager.peerSupportsPlanAck(roomId))
        : null;
      if (wartet) {
        // 802 (4.77): Outbox-first — NICHT der Sende-Erfolg räumt den Eintrag,
        // sondern die Empfangs-Quittung (pkt_ack → removeTaskPendingByAckIds). Hier
        // nur den erfolglosen-Quittungs-Zähler hochsetzen und beim Deckel rauswerfen
        // (eine still blockierende Gegenseite füllt die Queue sonst ewig).
        //
        // 1831: AM DECKEL FLIEGT NICHTS MEHR RAUS. Er beendet das Versuchen, wie
        // die Frist es tut, und schreibt dasselbe Feld — der Eintrag bleibt beim
        // Absender liegen, statt still zu verschwinden (**P16**).
        const n = bumpTaskPendingAttempts(roomId, item.kind, key);
        const kind = deliveryKindOfPendingTask(item.kind);
        const cap = kind ? quietAfterFor(kind) : null;
        if (cap !== null && n >= cap) {
          endTaskPendingTrying(roomId, item.kind, key);
          forgetContactSend(roomId, item.kind, key);
        }
      } else {
        // Ohne Quittungs-Deckung: ein Bestands-Eintrag ohne Kennung (**S15**)
        // oder eine Gegenseite, die diese Sorte nicht quittiert. Beide gelten
        // wie bisher „gesendet = raus".
        removeTaskPending(roomId, item.kind, key);
      }
    } else break;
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
 *    Maßgeblich ist der ETABLIERTE lokale Urheber ({@link establishedTaskOwner}).
 */
export function handleTaskInvite(
  msg: TaskInviteMessage,
  myDeviceId: string,
  myName: ShareableName,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountProven(msg.senderDeviceId, transportPeerId)) return false;
  // 2944e #1: die Hülle und die Aufgabe nennen DIESELBE Kennung. Vorher wurde
  // der Urheber an `msg.taskId` festgestellt, übernommen aber `msg.task.id` —
  // ein Mitglied schickte eine unbekannte `taskId` (dort war es „Urheber") mit
  // der Kennung einer fremden Freigabe-Aufgabe darin und übernahm sie samt
  // Freigabe-Pflicht.
  if (!isTaskInviteConsistent(msg)) return false;
  const ownerRef = establishedTaskOwner(msg.task.id, msg.task.invitedBy, myDeviceId);
  const senderIsOwner = !!ownerRef && isSenderAccountProven(ownerRef, transportPeerId);
  applyReceivedInvite(msg.task, myDeviceId, myName, msg.senderDeviceId, senderIsOwner);
  return true;
}

/** 2944e #1: Hülle und Aufgabe nennen dieselbe Kennung (und die Aufgabe hat eine). */
export function isTaskInviteConsistent(msg: { taskId?: unknown; task?: { id?: unknown } | null }): boolean {
  return typeof msg.taskId === "string" && msg.taskId.length > 0
    && !!msg.task && typeof msg.task === "object" && msg.task.id === msg.taskId;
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
  if (!list || !transportPeerId) return false;
  if (list.invitedBy && isSenderAccountProven(list.invitedBy, transportPeerId)) return true;
  return (list.invitedMembers ?? []).some((m) => isSenderAccountProven(m.deviceId, transportPeerId));
}

/**
 * Härtung für Freigabe-Aufgaben (5.60): ein direktes `done` via Status-Paket
 * akzeptiert der Empfänger nur vom URHEBER-Konto (der bestätigt sich nicht
 * selbst — sein eigenes Abhaken bleibt ein normaler Status-Wechsel). Mitglieder
 * erledigen ausschließlich über `task_approval_report` + Urheber-Entscheidung.
 * Ohne diese Prüfung könnte eine veränderte App die Freigabe umgehen, indem
 * sie schlicht das alte `task_status_update`-Paket schickt — genau die Lücke
 * der Haus-Variante (Rechte-Prüfung nur in der Oberfläche), die hier bewusst
 * nicht kopiert wird. `open`/`snoozed` bleiben frei (kein Erledigt-Behaupten).
 */
function approvalGuardAllowsDone(
  taskId: string,
  transportPeerId: string | null,
): boolean {
  const task = loadTasks().find((t) => t.id === taskId);
  if (!task?.requiresApproval) return true;
  return !!task.invitedBy && isSenderAccountProven(task.invitedBy, transportPeerId);
}

/**
 * Liefert `false`, wenn die behauptete Mitglieds-ID nicht zum Absende-Kanal
 * gehört (Fälschung) — der Aufrufer unterdrückt dann auch Push-Hinweise.
 */
export function handleTaskStatusUpdate(
  msg: TaskStatusUpdateMessage,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountProven(msg.deviceId, transportPeerId)) return false;
  // 3300n: a call-off (or its lift) of a shared task — for everyone. Only a
  // member or the owner of THIS task may do it; the member status in the
  // packet is the sender's unchanged own state and is not applied again.
  if (msg.cancel === 'set' || msg.cancel === 'lift') {
    const task = loadTasks().find((t) => t.id === msg.taskId);
    if (!task) return true;
    if (!mayCancelTask(task, msg.deviceId, transportPeerId)) return false;
    const at = typeof msg.cancelAt === 'string' && Number.isFinite(Date.parse(msg.cancelAt)) ? msg.cancelAt : null;
    if (!at) return true;
    const key = task.recurrence ? msg.date : CANCEL_MARK_ONE_OFF;
    if (!key) return true;
    applyTaskCancelMark(task.id, key, {
      by: msg.deviceId,
      name: msg.name,
      at,
      ...(msg.cancel === 'lift' ? { lifted: true as const } : {}),
    });
    return true;
  }
  if (msg.status === 'done' && !approvalGuardAllowsDone(msg.taskId, transportPeerId)) return false;
  applyRemoteMemberStatus(msg.taskId, {
    deviceId: msg.deviceId,
    name: msg.name,
    status: msg.status,
    updatedAt: msg.updatedAt,
  }, transportPeerId, msg.date, msg.snoozedUntil); // 2944 e6: per occurrence when dated
  return true;
}

/** May this sender call the task off for everyone (3300n)? A member or the owner, bound to the line. */
function mayCancelTask(task: Task, claimedId: string, transportPeerId: string | null): boolean {
  const ids = [...(task.invitedMembers ?? []).map((m) => m.deviceId), ...(task.invitedBy ? [task.invitedBy] : [])];
  return ids.some((id) => id === claimedId || isSenderAccountProven(id, transportPeerId));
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
  if (!isSenderAccountProven(msg.deviceId, transportPeerId)) return false;
  return applyRemoteApprovalReport(
    msg.taskId,
    { deviceId: msg.deviceId, name: msg.name, updatedAt: msg.updatedAt },
    {
      reportedAt: msg.reportedAt,
      attachmentId: msg.attachmentId,
      attachmentMime: msg.attachmentMime,
    },
    transportPeerId,
    msg.date,
  );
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
  if (!isSenderAccountProven(msg.senderDeviceId, transportPeerId)) return false;
  return applyRemoteApprovalDecision(
    msg.taskId,
    transportPeerId,
    msg.memberDeviceId,
    msg.decision,
    msg.updatedAt,
    msg.date,
  );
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
  if (!isSenderAccountProven(msg.senderDeviceId, transportPeerId)) return false;
  applyReceivedListInvite(msg.list, myDeviceId, myName, msg.senderDeviceId,
    (ownerRef) => isSenderAccountProven(ownerRef, transportPeerId));
  return true;
}

/**
 * Empfangener Listen-Rückzug (817b): der Ersteller hat die Liste gelöscht
 * (`origin: 'deleted'`) oder mich entfernt (`origin: 'removed'`). Konto-fest
 * gegen den ETABLIERTEN Eigentümer geprüft: der Rückzug gilt nur, wenn der
 * verifizierte Transport-Peer zum lokal gespeicherten Listen-Eigentümer
 * (`invitedBy`) gehört — so darf jedes verknüpfte Gerät des Erstellers
 * zurückziehen (der Empfänger merkt sich nur EIN Eigentümer-Gerät), aber kein
 * fremdes Mitglied kann die Liste bei mir als „gelöscht" markieren. Ohne lokale
 * eingeladene Liste passiert nichts. Statt zu löschen wird die Liste
 * entscheidungs-offen (Behalten/Löschen-Banner, {@link applyRemoteListInviteRevoke}).
 */
export function handleTaskListInviteRevoke(
  msg: TaskListInviteRevokeMessage,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountProven(msg.senderDeviceId, transportPeerId)) return false;
  const owner = getTaskListOwner(msg.listId);
  // Kein lokaler eingeladener Listen-Treffer — 2076bf: vielleicht wartet die
  // Einladung noch im Zustimmungs-Stapel auf „Annehmen"; dann zieht der Rückzug
  // sie dort zurück und gilt als abgelegt.
  if (!owner) return withdrawHeldShare("task_list", msg.listId, transportPeerId);
  if (!isSenderAccountProven(owner, transportPeerId)) return false; // nicht der Ersteller
  return applyRemoteListInviteRevoke(
    msg.listId,
    msg.origin,
    Date.parse(msg.deletedAt) || Date.now(),
  );
}

/**
 * Two legs, neither replacing the other (1967f, the shape of
 * {@link handleTaskListInviteRevoke}): here the claimed `senderDeviceId` is
 * bound to the line, and {@link applyRemoteInviteRevoke} checks that the same
 * line belongs to the account of the locally stored creator. The second leg is
 * what keeps a member of another account out — a claimed `invitedBy` alone
 * never carried that (measured, 1967g).
 */
export function handleTaskInviteRevoke(
  msg: TaskInviteRevokeMessage,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountProven(msg.senderDeviceId, transportPeerId)) return false;
  return applyRemoteInviteRevoke(
    msg.taskId,
    transportPeerId,
    msg.origin ?? 'deleted',
    Date.parse(msg.deletedAt) || Date.now(),
  )
    // 2076bf: no local task — the invitation may still wait in the consent queue.
    || withdrawHeldShare("task", msg.taskId, transportPeerId);
}

export function handleTaskInviteDecline(
  msg: TaskInviteDeclineMessage,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountProven(msg.deviceId, transportPeerId)) return false;
  return applyRemoteInviteDecline(msg.taskId, msg.deviceId, msg.updatedAt, transportPeerId);
}

export function handleTaskListItemStatus(
  msg: TaskListItemStatusMessage,
  transportPeerId: string | null,
): boolean {
  // Item-Status entspricht semantisch einem Member-Status auf einer Aufgabe
  // (das Listen-Item ist eine Aufgabe mit `listId`).
  if (!isSenderAccountProven(msg.deviceId, transportPeerId)) return false;
  if (msg.status === 'done' && !approvalGuardAllowsDone(msg.taskId, transportPeerId)) return false;
  applyRemoteMemberStatus(msg.taskId, {
    deviceId: msg.deviceId,
    name: msg.name,
    status: msg.status,
    updatedAt: msg.updatedAt,
  }, transportPeerId, msg.date, msg.snoozedUntil); // 2944 e6: per occurrence when dated
  return true;
}
