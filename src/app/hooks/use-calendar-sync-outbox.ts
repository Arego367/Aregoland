import { useEffect } from "react";
import type { UserIdentity } from "@/app/auth/identity";
import { deriveRoomId } from "@/app/auth/share";
import type { P2PManager } from "@/app/lib/p2p-manager";
import type { CalendarEvent } from "@/app/types";
import {
  addCalendarPending,
  removeCalendarPending,
  loadCalendarPending,
  listPendingRooms,
  type PendingCalendarItem,
} from "@/app/lib/calendar-invitations";
import {
  addTaskPending,
  loadTaskPending,
  removeTaskPending,
  listTaskPendingRooms,
  type PendingTaskItem,
} from "@/app/lib/task-invitations";
import {
  addRoomTaskPending,
  loadRoomTaskPending,
  removeRoomTaskPending,
  listRoomTaskPendingRooms,
  type PendingRoomTaskItem,
} from "@/app/lib/room-task-pending";
import type {
  TaskInviteMessage,
  TaskStatusUpdateMessage,
  TaskListInviteMessage,
  TaskListItemStatusMessage,
  RoomTaskUpsertMessage,
  RoomTaskRemoveMessage,
  RoomTaskCommentMessage,
} from "@/app/lib/p2p-manager";

/**
 * Calendar/Task/Room-Task outbox: listens to `aregoland-send-*` CustomEvents
 * from the calendar/task screens, fans out to peers via the P2P manager and
 * queues pending items for re-send on reconnect.
 *
 * Also drains all already-buffered pending items on mount.
 */
export function useCalendarSyncOutbox(opts: {
  identity: UserIdentity | null;
  manager: P2PManager;
}) {
  const { identity, manager } = opts;

  useEffect(() => {
    if (!identity) return;
    const myAregolandId = identity.aregolandId;
    const myName = identity.displayName;

    const onSendInvite = async (e: Event) => {
      const detail = (e as CustomEvent<{ event: CalendarEvent; inviteeAregolandIds: string[] }>).detail;
      if (!detail?.event || !detail?.inviteeAregolandIds) return;
      const ev = detail.event;
      // Privacy-Shield Voll (1179): wenn shielded + shieldedRecipients gesetzt,
      // entscheidet die Whitelist pro Empfänger über Voll-Invite vs blocked-only.
      // shielded ohne shieldedRecipients fällt im aufrufenden Pfad (CalendarScreen)
      // bereits auf Lite zurück (kein Dispatch). Voll-Invite ist identisch zur
      // bisherigen Form, blocked-only droppt Title/Address/Note und setzt blocked=true.
      const shieldedWhitelist = ev.shielded && ev.shieldedRecipients !== undefined
        ? new Set(ev.shieldedRecipients)
        : null;
      const buildInvite = (recipientId: string): import('@/app/lib/p2p-manager').CalendarInviteMessage => {
        const isBlocked = shieldedWhitelist !== null && !shieldedWhitelist.has(recipientId);
        if (isBlocked) {
          return {
            _t: 'calendar_invite' as const,
            eventId: ev.id,
            title: '',
            date: ev.date,
            startTime: ev.startTime,
            duration: ev.duration,
            organizerAregolandId: ev.organizerAregolandId ?? myAregolandId,
            organizerName: myName,
            blocked: true,
          };
        }
        return {
          _t: 'calendar_invite' as const,
          eventId: ev.id,
          title: ev.title,
          date: ev.date,
          startTime: ev.startTime,
          duration: ev.duration,
          organizerAregolandId: ev.organizerAregolandId ?? myAregolandId,
          organizerName: myName,
          note: ev.note,
          address: ev.address,
        };
      };
      for (const inviteeId of detail.inviteeAregolandIds) {
        if (inviteeId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, inviteeId);
        const invite = buildInvite(inviteeId);
        const sent = await manager.sendCalendarInvite(roomId, invite);
        if (!sent) {
          const item: PendingCalendarItem = { kind: 'invite', eventId: ev.id, invite };
          addCalendarPending(roomId, item);
        }
      }
    };

    // 142b: Einladungs-Absage (Organizer → Eingeladene) — beim Löschen eines
    // Termins oder beim Entfernen von Eingeladenen. Empfänger ruft removeInvitation.
    const onSendInviteCancel = async (e: Event) => {
      const detail = (e as CustomEvent<{ eventId: string; inviteeAregolandIds: string[] }>).detail;
      if (!detail?.eventId || !detail?.inviteeAregolandIds) return;
      for (const inviteeId of detail.inviteeAregolandIds) {
        if (inviteeId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, inviteeId);
        const cancel = { _t: 'calendar_invite_cancel' as const, eventId: detail.eventId };
        const sent = await manager.sendCalendarInviteCancel(roomId, cancel);
        if (!sent) {
          const item: PendingCalendarItem = { kind: 'invite_cancel', eventId: detail.eventId, cancel };
          addCalendarPending(roomId, item);
        }
      }
    };

    const onSendRsvp = async (e: Event) => {
      const detail = (e as CustomEvent<{ eventId: string; organizerAregolandId: string; status: 'accepted' | 'declined' | 'maybe' }>).detail;
      if (!detail?.eventId || !detail?.organizerAregolandId) return;
      if (detail.organizerAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.organizerAregolandId);
      const rsvp = {
        _t: 'calendar_rsvp' as const,
        eventId: detail.eventId,
        responderAregolandId: myAregolandId,
        responderName: myName,
        status: detail.status,
      };
      const sent = await manager.sendCalendarRsvp(roomId, rsvp);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'rsvp', eventId: detail.eventId, rsvp });
      }
    };

    // Aufgabe 1083: Kind-Vorschlag senden (Kind → Verwalter)
    const onSendProposal = async (e: Event) => {
      const detail = (e as CustomEvent<{ proposal: import("@/app/lib/calendar-proposals").CalendarProposal }>).detail;
      const p = detail?.proposal;
      if (!p) return;
      if (p.parentAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, p.parentAregolandId);
      const proposalMsg = {
        _t: 'calendar_proposal' as const,
        proposalId: p.proposalId,
        childAregolandId: p.childAregolandId,
        childName: p.childName ?? myName,
        title: p.title,
        date: p.date,
        startTime: p.startTime,
        duration: p.duration,
        customDurationMinutes: p.customDurationMinutes,
        note: p.note,
      };
      const sent = await manager.sendCalendarProposal(roomId, proposalMsg);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'proposal', proposalId: p.proposalId, proposal: proposalMsg });
      }
    };

    // Aufgabe 1083: Verwalter-Antwort senden (Verwalter → Kind)
    const onSendProposalResponse = async (e: Event) => {
      const detail = (e as CustomEvent<{ proposalId: string; childAregolandId: string; approved: boolean; declineNote?: string }>).detail;
      if (!detail?.proposalId || !detail?.childAregolandId) return;
      if (detail.childAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.childAregolandId);
      const responseMsg = {
        _t: 'calendar_proposal_response' as const,
        proposalId: detail.proposalId,
        parentAregolandId: myAregolandId,
        parentName: myName,
        approved: detail.approved,
        declineNote: detail.declineNote,
      };
      const sent = await manager.sendCalendarProposalResponse(roomId, responseMsg);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'proposal_response', proposalId: detail.proposalId, response: responseMsg });
      }
    };

    // Aufgabe 1080a: Persönliche Terminanfrage senden
    const onSendSlotRequest = async (e: Event) => {
      const detail = (e as CustomEvent<{ request: import('@/app/lib/p2p-manager').SlotRequestMessage; recipientAregolandId: string }>).detail;
      if (!detail?.request || !detail?.recipientAregolandId) return;
      if (detail.recipientAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.recipientAregolandId);
      const sent = await manager.sendSlotRequest(roomId, detail.request);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'slot_request', requestId: detail.request.requestId, request: detail.request });
      }
    };

    // Aufgabe 1080a: Antwort auf Terminanfrage senden
    const onSendSlotResponse = async (e: Event) => {
      const detail = (e as CustomEvent<{ response: import('@/app/lib/p2p-manager').SlotResponseMessage; recipientAregolandId: string }>).detail;
      if (!detail?.response || !detail?.recipientAregolandId) return;
      if (detail.recipientAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.recipientAregolandId);
      const sent = await manager.sendSlotResponse(roomId, detail.response);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'slot_response', requestId: detail.response.requestId, response: detail.response });
      }
    };

    // Welle D / 1080b: Konflikt-Gegenvorschlag senden
    const onSendEventAlt = async (e: Event) => {
      const detail = (e as CustomEvent<{
        targetAregolandId: string;
        eventId: string;
        proposalId: string;
        kind: 'counter' | 'decline';
        counterDate?: string;
        counterStartTime?: string;
        counterDurationMinutes?: number;
        note?: string;
      }>).detail;
      if (!detail?.targetAregolandId || !detail?.eventId || !detail?.proposalId) return;
      if (detail.targetAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.targetAregolandId);
      const altMsg = {
        _t: 'event_alternative_proposal' as const,
        eventId: detail.eventId,
        proposalId: detail.proposalId,
        fromAregolandId: myAregolandId,
        fromName: myName,
        kind: detail.kind,
        counterDate: detail.counterDate,
        counterStartTime: detail.counterStartTime,
        counterDurationMinutes: detail.counterDurationMinutes,
        note: detail.note,
      };
      const sent = await manager.sendEventAlternativeProposal(roomId, altMsg);
      if (!sent) {
        addCalendarPending(roomId, { kind: 'event_alternative_proposal', proposalId: detail.proposalId, message: altMsg });
      }
    };

    // Aufgaben-Einladung senden (1108d)
    const onSendTaskInvite = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskInviteMessage; recipientAregolandIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendTaskInvite(roomId, detail.msg);
        if (!sent) {
          addTaskPending(roomId, { kind: 'task_invite', taskId: detail.msg.taskId, msg: detail.msg });
        }
      }
    };

    // Aufgaben-Status-Wechsel an alle Eingeladenen + Sender broadcasten (1108d)
    const onSendTaskStatusUpdate = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskStatusUpdateMessage; recipientAregolandIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendTaskStatusUpdate(roomId, detail.msg);
        if (!sent) {
          addTaskPending(roomId, { kind: 'task_status_update', taskId: detail.msg.taskId, msg: detail.msg });
        }
      }
    };

    // Listen-Einladung senden (1108d)
    const onSendTaskListInvite = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskListInviteMessage; recipientAregolandIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendTaskListInvite(roomId, detail.msg);
        if (!sent) {
          addTaskPending(roomId, { kind: 'task_list_invite', listId: detail.msg.listId, msg: detail.msg });
        }
      }
    };

    // Listen-Item-Status-Wechsel broadcasten (1108d)
    const onSendTaskListItemStatus = async (e: Event) => {
      const detail = (e as CustomEvent<{ msg: TaskListItemStatusMessage; recipientAregolandIds: string[] }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        const sent = await manager.sendTaskListItemStatus(roomId, detail.msg);
        if (!sent) {
          addTaskPending(roomId, {
            kind: 'task_list_item_status',
            listId: detail.msg.listId,
            taskId: detail.msg.taskId,
            msg: detail.msg,
          });
        }
      }
    };

    // ── Räume-Aufgaben Fan-Out (1158a) ──────────────────────────────────────
    // Sender feuert pro Raum-Mitglied (außer sich selbst) eine 1:1-Pair-Room-
    // Nachricht. Bei offline-Peer landet das Paket in der raum-Aufgaben-Outbox
    // und wird beim Reconnect via `flushPendingRoomTasks` nachgereicht.

    const onSendRoomTaskUpsert = async (e: Event) => {
      const detail = (e as CustomEvent<{
        msg: RoomTaskUpsertMessage;
        recipientAregolandIds: string[];
      }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        // Verbindung aktiv aufbauen (idempotent), damit die Aufgabe auch
        // Mitglieder erreicht, mit denen (noch) kein 1:1-Chat offen ist. Bei
        // offline-Peer flusht das gepufferte Paket beim `connected`-Status.
        manager.connect(roomId);
        const sent = await manager.sendRoomTaskUpsert(roomId, detail.msg);
        if (!sent) {
          addRoomTaskPending(roomId, {
            kind: 'room_task_upsert',
            spaceId: detail.msg.spaceId,
            taskId: detail.msg.task.id,
            msg: detail.msg,
          });
        }
      }
    };

    const onSendRoomTaskRemove = async (e: Event) => {
      const detail = (e as CustomEvent<{
        msg: RoomTaskRemoveMessage;
        recipientAregolandIds: string[];
      }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        manager.connect(roomId);
        const sent = await manager.sendRoomTaskRemove(roomId, detail.msg);
        if (!sent) {
          addRoomTaskPending(roomId, {
            kind: 'room_task_remove',
            spaceId: detail.msg.spaceId,
            taskId: detail.msg.taskId,
            msg: detail.msg,
          });
        }
      }
    };

    const onSendRoomTaskComment = async (e: Event) => {
      const detail = (e as CustomEvent<{
        msg: RoomTaskCommentMessage;
        recipientAregolandIds: string[];
      }>).detail;
      if (!detail?.msg || !detail?.recipientAregolandIds) return;
      for (const peerId of detail.recipientAregolandIds) {
        if (peerId === myAregolandId) continue;
        const roomId = deriveRoomId(myAregolandId, peerId);
        manager.connect(roomId);
        const sent = await manager.sendRoomTaskComment(roomId, detail.msg);
        if (!sent) {
          addRoomTaskPending(roomId, {
            kind: 'room_task_comment',
            spaceId: detail.msg.spaceId,
            taskId: detail.msg.comment.roomTaskId,
            commentId: detail.msg.comment.id,
            msg: detail.msg,
          });
        }
      }
    };

    /**
     * 1155d: Container-Diskussions-Kommentar senden. Wird vom Mini-Chat in
     * der DayView-ContainerBubble gefeuert. Routing: peerAregolandId → 1:1-Room.
     * Beim Versand-Fehler bleibt der Kommentar nur lokal sichtbar (kein Replay-
     * Mechanismus für v1 — Best-Effort gemäß Aregoland-Filter).
     */
    const onSendTaskDiscussion = async (e: Event) => {
      const detail = (e as CustomEvent<{
        peerAregolandId: string;
        msgId: string;
        text: string;
        relatedTaskId: string;
        relatedTaskTitle: string;
      }>).detail;
      if (!detail?.peerAregolandId || !detail?.msgId || !detail?.text) return;
      if (detail.peerAregolandId === myAregolandId) return;
      const roomId = deriveRoomId(myAregolandId, detail.peerAregolandId);
      manager.connect(roomId);
      await manager.sendTaskDiscussion(
        roomId,
        detail.text,
        detail.msgId,
        detail.relatedTaskId,
        detail.relatedTaskTitle,
      );
    };

    window.addEventListener('aregoland-send-calendar-invite', onSendInvite);
    window.addEventListener('aregoland-send-calendar-invite-cancel', onSendInviteCancel);
    window.addEventListener('aregoland-send-calendar-rsvp', onSendRsvp);
    window.addEventListener('aregoland-send-calendar-proposal', onSendProposal);
    window.addEventListener('aregoland-send-calendar-proposal-response', onSendProposalResponse);
    window.addEventListener('aregoland-send-slot-request', onSendSlotRequest);
    window.addEventListener('aregoland-send-slot-response', onSendSlotResponse);
    window.addEventListener('aregoland-send-event-alternative-proposal', onSendEventAlt);
    window.addEventListener('aregoland-send-task-invite', onSendTaskInvite);
    window.addEventListener('aregoland-send-task-status-update', onSendTaskStatusUpdate);
    window.addEventListener('aregoland-send-task-list-invite', onSendTaskListInvite);
    window.addEventListener('aregoland-send-task-list-item-status', onSendTaskListItemStatus);
    window.addEventListener('aregoland-send-task-discussion', onSendTaskDiscussion);
    window.addEventListener('aregoland-send-room-task-upsert', onSendRoomTaskUpsert);
    window.addEventListener('aregoland-send-room-task-remove', onSendRoomTaskRemove);
    window.addEventListener('aregoland-send-room-task-comment', onSendRoomTaskComment);

    // Beim Mount: alle bereits offenen Verbindungen auf gepufferte Pakete prüfen
    for (const roomId of listPendingRooms()) {
      const items = loadCalendarPending(roomId);
      (async () => {
        for (const item of items) {
          let ok = false;
          let key = '';
          if (item.kind === 'invite') { ok = await manager.sendCalendarInvite(roomId, item.invite); key = item.eventId; }
          else if (item.kind === 'invite_cancel') { ok = await manager.sendCalendarInviteCancel(roomId, item.cancel); key = item.eventId; }
          else if (item.kind === 'rsvp') { ok = await manager.sendCalendarRsvp(roomId, item.rsvp); key = item.eventId; }
          else if (item.kind === 'proposal') { ok = await manager.sendCalendarProposal(roomId, item.proposal); key = item.proposalId; }
          else if (item.kind === 'proposal_response') { ok = await manager.sendCalendarProposalResponse(roomId, item.response); key = item.proposalId; }
          else if (item.kind === 'slot_request') { ok = await manager.sendSlotRequest(roomId, item.request); key = item.requestId; }
          else if (item.kind === 'slot_response') { ok = await manager.sendSlotResponse(roomId, item.response); key = item.requestId; }
          else if (item.kind === 'event_alternative_proposal') { ok = await manager.sendEventAlternativeProposal(roomId, item.message); key = item.proposalId; }
          if (ok) removeCalendarPending(roomId, item.kind, key);
          else break;
        }
      })();
    }

    // Beim Mount: alle gepufferten Task-Invite/Status-Pakete nachreichen (1108d)
    for (const roomId of listTaskPendingRooms()) {
      const items = loadTaskPending(roomId);
      (async () => {
        for (const item of items as PendingTaskItem[]) {
          let ok = false;
          let key = '';
          if (item.kind === 'task_invite') {
            ok = await manager.sendTaskInvite(roomId, item.msg);
            key = item.taskId;
          } else if (item.kind === 'task_status_update') {
            ok = await manager.sendTaskStatusUpdate(roomId, item.msg);
            key = item.taskId;
          } else if (item.kind === 'task_list_invite') {
            ok = await manager.sendTaskListInvite(roomId, item.msg);
            key = item.listId;
          } else if (item.kind === 'task_list_item_status') {
            ok = await manager.sendTaskListItemStatus(roomId, item.msg);
            key = `${item.listId}:${item.taskId}`;
          }
          if (ok) removeTaskPending(roomId, item.kind, key);
          else break;
        }
      })();
    }

    // Beim Mount: alle gepufferten Räume-Aufgaben-Pakete nachreichen (1158a)
    for (const roomId of listRoomTaskPendingRooms()) {
      const items = loadRoomTaskPending(roomId);
      (async () => {
        for (const item of items as PendingRoomTaskItem[]) {
          let ok = false;
          let key = '';
          if (item.kind === 'room_task_upsert') {
            ok = await manager.sendRoomTaskUpsert(roomId, item.msg);
            key = `${item.spaceId}:${item.taskId}`;
          } else if (item.kind === 'room_task_remove') {
            ok = await manager.sendRoomTaskRemove(roomId, item.msg);
            key = `${item.spaceId}:${item.taskId}`;
          } else if (item.kind === 'room_task_comment') {
            ok = await manager.sendRoomTaskComment(roomId, item.msg);
            key = `${item.spaceId}:${item.taskId}:${item.commentId}`;
          }
          if (ok) removeRoomTaskPending(roomId, item.kind, key);
          else break;
        }
      })();
    }

    return () => {
      window.removeEventListener('aregoland-send-calendar-invite', onSendInvite);
      window.removeEventListener('aregoland-send-calendar-invite-cancel', onSendInviteCancel);
      window.removeEventListener('aregoland-send-calendar-rsvp', onSendRsvp);
      window.removeEventListener('aregoland-send-calendar-proposal', onSendProposal);
      window.removeEventListener('aregoland-send-calendar-proposal-response', onSendProposalResponse);
      window.removeEventListener('aregoland-send-slot-request', onSendSlotRequest);
      window.removeEventListener('aregoland-send-event-alternative-proposal', onSendEventAlt);
      window.removeEventListener('aregoland-send-slot-response', onSendSlotResponse);
      window.removeEventListener('aregoland-send-task-invite', onSendTaskInvite);
      window.removeEventListener('aregoland-send-task-status-update', onSendTaskStatusUpdate);
      window.removeEventListener('aregoland-send-task-list-invite', onSendTaskListInvite);
      window.removeEventListener('aregoland-send-task-list-item-status', onSendTaskListItemStatus);
      window.removeEventListener('aregoland-send-task-discussion', onSendTaskDiscussion);
      window.removeEventListener('aregoland-send-room-task-upsert', onSendRoomTaskUpsert);
      window.removeEventListener('aregoland-send-room-task-remove', onSendRoomTaskRemove);
      window.removeEventListener('aregoland-send-room-task-comment', onSendRoomTaskComment);
    };
  }, [identity, manager]);
}
