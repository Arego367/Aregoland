/**
 * Calendar Invitations — localStorage-based storage for received invitations.
 * Integrates with CalendarScreen to show invited events and manage RSVP.
 */

import type { CalendarEvent, InviteStatus } from "@/app/types";

const INVITATIONS_KEY = "aregoland_calendar_invitations";

// Notify other components (e.g. CalendarScreen) that the invitations store changed.
function notifyChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-calendar-invitations-changed"));
  }
}

export interface ReceivedInvitation {
  eventId: string;
  title: string;
  date: string;
  startTime: string;
  duration: CalendarEvent["duration"];
  organizerAregolandId: string;
  organizerName: string;
  note?: string;
  myStatus: InviteStatus;
  receivedAt: string;
}

export function loadInvitations(): ReceivedInvitation[] {
  try {
    return JSON.parse(localStorage.getItem(INVITATIONS_KEY) ?? "[]");
  } catch { return []; }
}

export function saveInvitations(invitations: ReceivedInvitation[]) {
  localStorage.setItem(INVITATIONS_KEY, JSON.stringify(invitations));
  notifyChange();
}

export function addInvitation(inv: Omit<ReceivedInvitation, "myStatus" | "receivedAt">): ReceivedInvitation {
  const invitations = loadInvitations();
  const existing = invitations.findIndex((i) => i.eventId === inv.eventId);
  const record: ReceivedInvitation = {
    ...inv,
    myStatus: "pending",
    receivedAt: new Date().toISOString(),
  };
  if (existing >= 0) {
    // Update existing invitation (re-invite)
    record.myStatus = invitations[existing].myStatus;
    invitations[existing] = record;
  } else {
    invitations.push(record);
  }
  saveInvitations(invitations);
  return record;
}

export function updateRsvp(eventId: string, status: InviteStatus) {
  const invitations = loadInvitations();
  const idx = invitations.findIndex((i) => i.eventId === eventId);
  if (idx >= 0) {
    invitations[idx].myStatus = status;
    saveInvitations(invitations);
  }
}

export function removeInvitation(eventId: string) {
  const invitations = loadInvitations().filter((i) => i.eventId !== eventId);
  saveInvitations(invitations);
}

/** Convert received invitations to CalendarEvents for display */
export function invitationsToEvents(invitations: ReceivedInvitation[]): CalendarEvent[] {
  return invitations
    .filter((inv) => inv.myStatus !== "declined")
    .map((inv) => ({
      id: `invite-${inv.eventId}`,
      title: `📩 ${inv.title}`,
      date: inv.date,
      startTime: inv.startTime,
      duration: inv.duration,
      reminder: "none" as const,
      color: "purple",
      note: `${inv.organizerName}${inv.note ? ` — ${inv.note}` : ""}`,
      organizerAregolandId: inv.organizerAregolandId,
    }));
}

// ── Pending Outbox per Room (offline-tolerantes Senden) ──────────────────────

const PENDING_PREFIX = "aregoland_calendar_pending_";

export interface PendingInvite {
  kind: "invite";
  eventId: string;
  invite: {
    _t: "calendar_invite";
    eventId: string;
    title: string;
    date: string;
    startTime: string;
    duration: string;
    organizerAregolandId: string;
    organizerName: string;
    note?: string;
  };
}

export interface PendingRsvp {
  kind: "rsvp";
  eventId: string;
  rsvp: {
    _t: "calendar_rsvp";
    eventId: string;
    responderAregolandId: string;
    responderName: string;
    status: InviteStatus;
  };
}

export interface PendingProposal {
  kind: "proposal";
  proposalId: string;
  proposal: {
    _t: "calendar_proposal";
    proposalId: string;
    childAregolandId: string;
    childName: string;
    title: string;
    date: string;
    startTime: string;
    duration: CalendarEvent["duration"];
    customDurationMinutes?: number;
    note?: string;
  };
}

export interface PendingProposalResponse {
  kind: "proposal_response";
  proposalId: string;
  response: {
    _t: "calendar_proposal_response";
    proposalId: string;
    parentAregolandId: string;
    parentName: string;
    approved: boolean;
    declineNote?: string;
  };
}

export type PendingCalendarItem = PendingInvite | PendingRsvp | PendingProposal | PendingProposalResponse;

function pendingItemKey(item: PendingCalendarItem): string {
  if (item.kind === "invite" || item.kind === "rsvp") return item.eventId;
  return item.proposalId;
}

export function loadCalendarPending(roomId: string): PendingCalendarItem[] {
  try {
    return JSON.parse(localStorage.getItem(PENDING_PREFIX + roomId) ?? "[]");
  } catch { return []; }
}

export function addCalendarPending(roomId: string, item: PendingCalendarItem) {
  const queue = loadCalendarPending(roomId);
  const key = pendingItemKey(item);
  // Dedupe: gleiche Art + gleicher Schlüssel ersetzen
  const filtered = queue.filter((q) => !(q.kind === item.kind && pendingItemKey(q) === key));
  filtered.push(item);
  localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(filtered));
}

export function removeCalendarPending(
  roomId: string,
  kind: PendingCalendarItem["kind"],
  key: string,
) {
  const queue = loadCalendarPending(roomId);
  const remaining = queue.filter((q) => !(q.kind === kind && pendingItemKey(q) === key));
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else localStorage.setItem(PENDING_PREFIX + roomId, JSON.stringify(remaining));
}

export function listPendingRooms(): string[] {
  const rooms: string[] = [];
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
  }
  return rooms;
}
