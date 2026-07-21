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
} from "@/app/lib/tasks";
import { loadIdentity } from "@/app/auth/identity";
import { loadOwnLinkedDeviceIds } from "@/app/lib/device-sync";
import { buildPersonIndex } from "@/app/lib/person-identity";

// ── Pending-Outbox pro Room ─────────────────────────────────────────────────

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

export type PendingTaskItem =
  | PendingFamilyReward
  | PendingTaskInvite
  | PendingTaskStatus
  | PendingTaskListInvite
  | PendingTaskListItemStatus
  | PendingTaskListInviteRevoke
  | PendingTaskInviteRevoke
  | PendingTaskInviteDecline
  | PendingTaskApprovalReport
  | PendingTaskApprovalDecision;

function pendingItemKey(item: PendingTaskItem): string {
  switch (item.kind) {
    case "task_invite":
    case "task_status_update":
    case "task_invite_revoke":
    case "task_invite_decline":
    case "task_approval_report":
      return item.taskId;
    case "task_list_invite":
    case "task_list_invite_revoke":
      return item.listId;
    case "task_list_item_status":
      return `${item.listId}:${item.taskId}`;
    case "task_approval_decision":
      return `${item.taskId}:${item.memberDeviceId}`;
    case "family_reward":
      return item.msg.award.id;
  }
}

export function loadTaskPending(roomId: string): PendingTaskItem[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? "[]") as PendingTaskItem[];
  } catch {
    return [];
  }
}

export function addTaskPending(roomId: string, item: PendingTaskItem): void {
  const queue = loadTaskPending(roomId);
  const key = pendingItemKey(item);
  // Dedupe: gleiche Art + gleicher Schlüssel ersetzen (frischer Status gewinnt).
  const filtered = queue.filter((q) => !(q.kind === item.kind && pendingItemKey(q) === key));
  filtered.push(item);
  localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(filtered));
}

export function removeTaskPending(roomId: string, kind: PendingTaskItem["kind"], key: string): void {
  const queue = loadTaskPending(roomId);
  const remaining = queue.filter((q) => !(q.kind === kind && pendingItemKey(q) === key));
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(remaining));
}

export function listTaskPendingRooms(): string[] {
  const rooms: string[] = [];
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
  }
  return rooms;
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
  const items = loadTaskPending(roomId);
  for (const item of items) {
    let ok = false;
    let key = "";
    if (item.kind === "task_invite") {
      ok = await manager.sendTaskInvite(roomId, item.msg);
      key = item.taskId;
    } else if (item.kind === "task_status_update") {
      ok = await manager.sendTaskStatusUpdate(roomId, item.msg);
      key = item.taskId;
    } else if (item.kind === "task_list_invite") {
      ok = await manager.sendTaskListInvite(roomId, item.msg);
      key = item.listId;
    } else if (item.kind === "task_list_item_status") {
      ok = await manager.sendTaskListItemStatus(roomId, item.msg);
      key = `${item.listId}:${item.taskId}`;
    } else if (item.kind === "task_list_invite_revoke") {
      ok = await manager.sendTaskListInviteRevoke(roomId, item.msg);
      key = item.listId;
    } else if (item.kind === "task_invite_revoke") {
      ok = await manager.sendTaskInviteRevoke(roomId, item.msg);
      key = item.taskId;
    } else if (item.kind === "task_invite_decline") {
      ok = await manager.sendTaskInviteDecline(roomId, item.msg);
      key = item.taskId;
    } else if (item.kind === "task_approval_report") {
      ok = await manager.sendTaskApprovalReport(roomId, item.msg);
      key = item.taskId;
    } else if (item.kind === "task_approval_decision") {
      ok = await manager.sendTaskApprovalDecision(roomId, item.msg);
      key = `${item.taskId}:${item.memberDeviceId}`;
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
    if (ok) removeTaskPending(roomId, item.kind, key);
    else break;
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
  if (claimedDeviceId === transportPeerId) return true;
  const me = loadIdentity();
  const own = new Set<string>([me?.deviceId ?? "", ...loadOwnLinkedDeviceIds()]);
  own.delete("");
  if (own.has(claimedDeviceId) && own.has(transportPeerId)) return true;
  const persons = buildPersonIndex();
  return persons.personIdOf(claimedDeviceId) === persons.personIdOf(transportPeerId);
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
  myName: string,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountBound(msg.senderDeviceId, transportPeerId)) return false;
  const ownerRef = establishedTaskOwner(msg.taskId, msg.task.invitedBy, myDeviceId);
  const senderIsOwner = !!ownerRef && isSenderAccountBound(ownerRef, transportPeerId);
  applyReceivedInvite(msg.task, myDeviceId, myName, msg.senderDeviceId, senderIsOwner);
  return true;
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
  return !!task.invitedBy && isSenderAccountBound(task.invitedBy, transportPeerId);
}

/**
 * Liefert `false`, wenn die behauptete Mitglieds-ID nicht zum Absende-Kanal
 * gehört (Fälschung) — der Aufrufer unterdrückt dann auch Push-Hinweise.
 */
export function handleTaskStatusUpdate(
  msg: TaskStatusUpdateMessage,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountBound(msg.deviceId, transportPeerId)) return false;
  if (msg.status === 'done' && !approvalGuardAllowsDone(msg.taskId, transportPeerId)) return false;
  applyRemoteMemberStatus(msg.taskId, {
    deviceId: msg.deviceId,
    name: msg.name,
    status: msg.status,
    updatedAt: msg.updatedAt,
  });
  return true;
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
  if (!isSenderAccountBound(msg.deviceId, transportPeerId)) return false;
  return applyRemoteApprovalReport(
    msg.taskId,
    { deviceId: msg.deviceId, name: msg.name, updatedAt: msg.updatedAt },
    {
      reportedAt: msg.reportedAt,
      attachmentId: msg.attachmentId,
      attachmentMime: msg.attachmentMime,
    },
    msg.date,
  );
}

/**
 * Urheber-Entscheidung über eine gemeldete Erledigung (5.60). Zweistufige
 * Prüfung wie beim Revoke: Kanal-Bindung hier, `senderDeviceId === invitedBy`
 * in {@link applyRemoteApprovalDecision} — nur das Urheber-Konto darf fremde
 * Erledigungen finalisieren.
 */
export function handleTaskApprovalDecision(
  msg: TaskApprovalDecisionMessage,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountBound(msg.senderDeviceId, transportPeerId)) return false;
  return applyRemoteApprovalDecision(
    msg.taskId,
    msg.senderDeviceId,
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
  myName: string,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountBound(msg.senderDeviceId, transportPeerId)) return false;
  applyReceivedListInvite(msg.list, myDeviceId, myName, msg.senderDeviceId,
    (ownerRef) => isSenderAccountBound(ownerRef, transportPeerId));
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
  if (!isSenderAccountBound(msg.senderDeviceId, transportPeerId)) return false;
  const owner = getTaskListOwner(msg.listId);
  if (!owner) return false; // kein lokaler eingeladener Listen-Treffer
  if (!isSenderAccountBound(owner, transportPeerId)) return false; // nicht der Ersteller
  return applyRemoteListInviteRevoke(
    msg.listId,
    msg.origin,
    Date.parse(msg.deletedAt) || Date.now(),
  );
}

/**
 * Zusätzlich zur `task.invitedBy`-Prüfung in {@link applyRemoteInviteRevoke}
 * wird der behauptete Absender an den Kanal gebunden — sonst könnte ein
 * beliebiges Mitglied mit `senderDeviceId = invitedBy` die Aufgabe bei allen
 * anderen löschen.
 */
export function handleTaskInviteRevoke(
  msg: TaskInviteRevokeMessage,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountBound(msg.senderDeviceId, transportPeerId)) return false;
  return applyRemoteInviteRevoke(
    msg.taskId,
    msg.senderDeviceId,
    msg.origin ?? 'deleted',
    Date.parse(msg.deletedAt) || Date.now(),
  );
}

export function handleTaskInviteDecline(
  msg: TaskInviteDeclineMessage,
  transportPeerId: string | null,
): boolean {
  if (!isSenderAccountBound(msg.deviceId, transportPeerId)) return false;
  return applyRemoteInviteDecline(msg.taskId, msg.deviceId, msg.updatedAt);
}

export function handleTaskListItemStatus(
  msg: TaskListItemStatusMessage,
  transportPeerId: string | null,
): boolean {
  // Item-Status entspricht semantisch einem Member-Status auf einer Aufgabe
  // (das Listen-Item ist eine Aufgabe mit `listId`).
  if (!isSenderAccountBound(msg.deviceId, transportPeerId)) return false;
  if (msg.status === 'done' && !approvalGuardAllowsDone(msg.taskId, transportPeerId)) return false;
  applyRemoteMemberStatus(msg.taskId, {
    deviceId: msg.deviceId,
    name: msg.name,
    status: msg.status,
    updatedAt: msg.updatedAt,
  });
  return true;
}
