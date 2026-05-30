/**
 * Calendar Invitations — localStorage-based storage for received invitations.
 * Integrates with CalendarScreen to show invited events and manage RSVP.
 */

import type { CalendarEvent, InviteStatus } from "@/app/types";
import {
  broadcastInvitationAdd,
  broadcastInvitationStatus,
  broadcastInvitationRemove,
} from "@/app/lib/calendar-sync";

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
  /** Optionaler Ort. Bei `blocked === true` weggelassen (Privacy-Shield Voll, 1179). */
  address?: string;
  /**
   * Privacy-Shield Voll (1179): Empfänger ist nicht in der `shieldedRecipients`-Whitelist
   * des Organizers. Wir kennen Zeitfenster, aber kein Title/Ort/Note. Render zeigt
   * „Geblockt HH:MM–HH:MM" statt Title.
   */
  blocked?: boolean;
  myStatus: InviteStatus;
  receivedAt: string;
  updatedAt?: string;     // ISO datetime — Last-Write-Wins-Anker für Multi-Device-Sync (1079).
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
  const now = new Date().toISOString();
  const record: ReceivedInvitation = {
    ...inv,
    myStatus: "pending",
    receivedAt: now,
    updatedAt: now,
  };
  if (existing >= 0) {
    // Outbox-Dedup (1079): doppelter Invite (z.B. parallel von einem anderen
    // verknüpften Gerät via P2P plus device-sync) wird auf eventId-Ebene
    // zusammengeführt; aktueller `myStatus` bleibt erhalten.
    record.myStatus = invitations[existing].myStatus;
    invitations[existing] = record;
  } else {
    invitations.push(record);
  }
  saveInvitations(invitations);
  // An verknüpfte Geräte verteilen — beide Seiten sollen die Einladung sehen.
  broadcastInvitationAdd(record);
  return record;
}

export function updateRsvp(eventId: string, status: InviteStatus) {
  const invitations = loadInvitations();
  const idx = invitations.findIndex((i) => i.eventId === eventId);
  if (idx >= 0) {
    const now = new Date().toISOString();
    invitations[idx].myStatus = status;
    invitations[idx].updatedAt = now;
    saveInvitations(invitations);
    broadcastInvitationStatus(eventId, status, now);
  }
}

export function removeInvitation(eventId: string) {
  const invitations = loadInvitations().filter((i) => i.eventId !== eventId);
  saveInvitations(invitations);
  broadcastInvitationRemove(eventId);
}

/** Convert received invitations to CalendarEvents for display */
export function invitationsToEvents(invitations: ReceivedInvitation[]): CalendarEvent[] {
  return invitations
    .filter((inv) => inv.myStatus !== "declined")
    .map((inv) => {
      // Privacy-Shield Voll (1179) — blocked-only Variante: kein Title/Ort/Note,
      // nur Zeitfenster sichtbar. Label „Geblockt HH:MM–HH:MM" wird hier zusammen-
      // gebaut, damit MonthView/DaysView/Detail-View denselben Render-Pfad nutzen.
      if (inv.blocked) {
        return {
          id: `invite-${inv.eventId}`,
          title: buildBlockedLabel(inv.startTime, inv.duration),
          date: inv.date,
          startTime: inv.startTime,
          duration: inv.duration,
          reminder: "none" as const,
          color: "gray",
          organizerAregolandId: inv.organizerAregolandId,
          shielded: true,
        };
      }
      return {
        id: `invite-${inv.eventId}`,
        title: `📩 ${inv.title}`,
        date: inv.date,
        startTime: inv.startTime,
        duration: inv.duration,
        reminder: "none" as const,
        color: "purple",
        address: inv.address,
        note: `${inv.organizerName}${inv.note ? ` — ${inv.note}` : ""}`,
        organizerAregolandId: inv.organizerAregolandId,
      };
    });
}

/**
 * Privacy-Shield Voll (1179) — Label „Geblockt HH:MM–HH:MM" für blocked-only
 * Invitations. Bei `allday` ohne Zeitfenster, bei `custom` ohne erhaltene
 * `customDurationMinutes` Fallback auf 60 min — die Vollvariante übermittelt
 * `customDurationMinutes` nicht (würde den Block-Umfang preisgeben).
 */
function buildBlockedLabel(startTime: string, duration: CalendarEvent["duration"]): string {
  if (duration === "allday") return "Geblockt";
  const minutes =
    duration === "15min" ? 15 :
    duration === "30min" ? 30 :
    duration === "1h" ? 60 :
    duration === "2h" ? 120 :
    60;
  const [hStr, mStr] = startTime.split(":");
  const h = parseInt(hStr, 10);
  const m = parseInt(mStr, 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return "Geblockt";
  const totalEnd = h * 60 + m + minutes;
  const endH = Math.floor((totalEnd / 60) % 24);
  const endM = totalEnd % 60;
  const pad = (n: number) => n.toString().padStart(2, "0");
  return `Geblockt ${pad(h)}:${pad(m)}–${pad(endH)}:${pad(endM)}`;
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
    /** Privacy-Shield Voll (1179): optionaler Ort, bei blocked-Invite weggelassen. */
    address?: string;
    /** Privacy-Shield Voll (1179): blocked-only Invite (nur Zeitfenster, kein Title/Ort/Note). */
    blocked?: boolean;
  };
}

export interface PendingInviteCancel {
  kind: "invite_cancel";
  eventId: string;
  cancel: {
    _t: "calendar_invite_cancel";
    eventId: string;
  };
}

export interface PendingRsvp {
  kind: "rsvp";
  eventId: string;
  // 'pending' ist der „noch nicht beantwortet"-Zustand und darf nicht
  // über den Wire geschickt werden — der Empfänger-Type kennt ihn nicht.
  rsvp: {
    _t: "calendar_rsvp";
    eventId: string;
    responderAregolandId: string;
    responderName: string;
    status: Exclude<InviteStatus, "pending">;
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

export interface PendingSlotRequest {
  kind: "slot_request";
  requestId: string;
  request: {
    _t: "slot_request";
    requestId: string;
    requesterAregolandId: string;
    requesterName: string;
    candidates: { date: string; start: string; end: string }[];
    note?: string;
  };
}

export interface PendingSlotResponse {
  kind: "slot_response";
  requestId: string;
  response: {
    _t: "slot_response";
    requestId: string;
    responderAregolandId: string;
    responderName: string;
    kind: "accept" | "decline" | "counter";
    chosenSlot?: { date: string; start: string; end: string };
    counterSlot?: { date: string; start: string; end: string };
    note?: string;
  };
}

// Welle D / 1080b — Konflikt-Gegenvorschlag
export interface PendingEventAlternativeProposal {
  kind: "event_alternative_proposal";
  proposalId: string;
  message: {
    _t: "event_alternative_proposal";
    eventId: string;
    proposalId: string;
    fromAregolandId: string;
    fromName: string;
    kind: "counter" | "decline";
    counterDate?: string;
    counterStartTime?: string;
    counterDurationMinutes?: number;
    note?: string;
  };
}

export type PendingCalendarItem =
  | PendingInvite
  | PendingInviteCancel
  | PendingRsvp
  | PendingProposal
  | PendingProposalResponse
  | PendingSlotRequest
  | PendingSlotResponse
  | PendingEventAlternativeProposal;

function pendingItemKey(item: PendingCalendarItem): string {
  if (item.kind === "invite" || item.kind === "rsvp" || item.kind === "invite_cancel") return item.eventId;
  if (item.kind === "proposal" || item.kind === "proposal_response") return item.proposalId;
  if (item.kind === "event_alternative_proposal") return item.proposalId;
  return item.requestId;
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
