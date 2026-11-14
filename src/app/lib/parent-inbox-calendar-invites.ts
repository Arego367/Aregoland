/**
 * An appointment invitation for a child under 12 (card 2 2.5; 4175, Q517) as
 * card 2's part `parentInbox` in the core
 * (`core/src/cards/account/parent_inbox.rs`, start module; cover 4456, piece
 * 4456ae): the guardian's inbox of such invitations (read only as entries with
 * a text child and appointment id; the ids, the digest and the day must hold;
 * the same version stays, a changed one replaces the card; the fields capped;
 * marked answered, removed, withdrawn by the organizer) and the payload of the
 * child's ask (the place and then the title give way to fit the envelope —
 * the day, the time and who invites never do) and of the withdrawal. An
 * adapter: the id an invitation draws, the event and the sending stay on the
 * web. `parent-inbox.ts` re-exports it.
 */
import { askInbox } from "@/app/lib/core/parent-inbox-core";
import { sendGuardianRelay } from "@/app/lib/parent-inbox-forwarding";
import type { ShareableName } from "@/app/lib/shareable-name";
import type { PendingChildCalendarInviteRequest } from "@/app/lib/parent-inbox";

function updated(): void {
  window.dispatchEvent(new CustomEvent("aregoland-parent-calendar-invite-inbox-updated"));
}

export function loadPendingChildCalendarInviteRequests(): PendingChildCalendarInviteRequest[] {
  return JSON.parse(askInbox<string>(false, { q: "calendarInvites" })) as PendingChildCalendarInviteRequest[];
}

/**
 * Files the request of one child about one appointment. A request about the
 * same version that was answered stays answered (a repeated frame); a changed
 * version is a new question and replaces the old card.
 */
export function addPendingChildCalendarInviteRequest(childId: string, msg: Record<string, unknown>): PendingChildCalendarInviteRequest | null {
  const out = askInbox<{ entry: string | null; saved: boolean }>(true, { op: "calendarInviteAdd", child: String(childId ?? ""), msg: JSON.stringify(msg ?? {}) });
  if (out.saved) updated();
  return out.entry === null ? null : (JSON.parse(out.entry) as PendingChildCalendarInviteRequest);
}

export function markPendingChildCalendarInviteRequestAnswered(id: string, now: number = Date.now()): void {
  if (askInbox<{ saved: boolean }>(true, { op: "calendarInviteMark", id: String(id), now }).saved) updated();
}

export function removePendingChildCalendarInviteRequest(id: string): void {
  askInbox(true, { op: "calendarInviteRemove", id: String(id) });
  updated();
}

/** The organizer withdrew it (`calendar_invite_withdrawn`): the card goes, answered or not. */
export function withdrawPendingChildCalendarInviteRequest(childId: string, eventId: string): void {
  if (askInbox<{ saved: boolean }>(true, { op: "calendarInviteWithdraw", child: String(childId), event: String(eventId) }).saved) updated();
}

/**
 * 4175 — asks the guardians about one held invitation; waits locally until it
 * can go out (Weg B, 812h). Strict: only `stored` counts.
 */
export function requestCalendarInviteApproval(inv: {
  eventId: string; title: string; date: string; startTime?: string; duration?: string;
  customDurationMinutes?: number; endDate?: string; address?: string;
  organizerDeviceId: string; organizerName: ShareableName; groupName?: string; digest: string;
}): boolean {
  const payload = askInbox<string | null>(false, { q: "calendarInviteAsk", inv: JSON.stringify(inv) });
  return payload !== null && sendGuardianRelay(JSON.parse(payload) as Record<string, unknown>) === "stored";
}

/** 4175 — the organizer withdrew a held invitation; the guardian's card goes. */
export function sendCalendarInviteWithdrawal(eventId: string): boolean {
  const sent = sendGuardianRelay(JSON.parse(askInbox<string>(false, { q: "calendarInviteWithdrawal", id: String(eventId) })) as Record<string, unknown>);
  return sent === "stored" || sent === "shelved";
}
