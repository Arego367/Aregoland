/**
 * Calendar Invitations — localStorage-based storage for received invitations.
 * Integrates with CalendarScreen to show invited events and manage RSVP.
 */

import type { CalendarEvent, InviteStatus, RevokeState, RevokeOrigin } from "@/app/types";
import {
  broadcastInvitationAdd,
  broadcastInvitationStatus,
  broadcastInvitationRemove,
  broadcastEventUpsert,
  POT_INVITATION,
} from "@/app/lib/calendar-sync";
import { loadCalendarEvents, saveCalendarEvents } from "@/app/lib/calendar-events-store";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { writeLocal } from "@/app/lib/local-store";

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
  organizerDeviceId: string;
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
  /**
   * 817h: gesetzt, wenn der Organizer den geteilten Termin gelöscht (`deleted`)
   * oder mich entfernt (`removed`) hat. Statt still zu löschen zeigt der Detail-
   * View den Behalten/Löschen-Banner. Rein lokal; reist nur über den Geräte-Sync.
   */
  revoked?: RevokeState;
}

export function loadInvitations(): ReceivedInvitation[] {
  try {
    return JSON.parse(localStorage.getItem(INVITATIONS_KEY) ?? "[]");
  } catch { return []; }
}

export function saveInvitations(invitations: ReceivedInvitation[]) {
  writeLocal(INVITATIONS_KEY, JSON.stringify(invitations));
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
  // 817h: nach „Löschen"/„Behalten" (Tombstone via removeInvitation) darf ein
  // nachzügelnder Invite die Einladung nicht wiederbeleben. Der Invite trägt
  // keinen Inhalts-Zeitstempel, daher blockiert jeder Tombstone-Treffer einen
  // NEUEN Eintrag (bis der Tombstone GC-läuft — ein viel späterer Neu-Invite
  // kommt wieder durch). Eine bestehende Einladung (existing >= 0) ist ein
  // legitimes Update und läuft normal.
  if (existing < 0 && tombstonedAt(POT_INVITATION, inv.eventId) > 0) {
    return record;
  }
  if (existing >= 0) {
    // Outbox-Dedup (1079): doppelter Invite (z.B. parallel von einem anderen
    // verknüpften Gerät via P2P plus device-sync) wird auf eventId-Ebene
    // zusammengeführt; aktueller `myStatus` bleibt erhalten.
    record.myStatus = invitations[existing].myStatus;
    // Banner-Zustand (entscheidungs-offen) nicht durch ein Inhalts-Update verlieren.
    record.revoked = invitations[existing].revoked;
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

/**
 * Empfangener Termin-Rückzug (817h): der Organizer hat den geteilten Termin
 * gelöscht (`origin: 'deleted'`) oder mich entfernt (`origin: 'removed'`). Statt
 * die Einladung still zu löschen (früheres Verhalten von `onCalendarInviteCancel`),
 * wird sie entscheidungs-offen markiert — der Detail-View zeigt den Behalten/
 * Löschen-Banner. Konto-fest geprüft: der verifizierte Transport-Peer muss zum
 * gespeicherten `organizerDeviceId` gehören (`isSenderAccountBound`) — das schließt
 * zugleich die bis dahin fehlende Absender-Prüfung des Kalender-Cancels. Ohne
 * lokale Einladung passiert nichts.
 */
export function handleCalendarInviteCancel(
  msg: { eventId: string; senderDeviceId?: string; origin?: RevokeOrigin; deletedAt?: string },
  transportPeerId: string | null,
): boolean {
  const inv = loadInvitations().find((i) => i.eventId === msg.eventId);
  if (!inv) return false;
  if (!isSenderAccountProven(inv.organizerDeviceId, transportPeerId)) return false;
  const at = (msg.deletedAt && Date.parse(msg.deletedAt)) || Date.now();
  return applyRemoteCalendarCancel(msg.eventId, msg.origin ?? "deleted", at);
}

/**
 * Setzt den entscheidungs-offenen Zustand (`revoked`) auf eine Einladung, statt
 * sie zu löschen (817h). Idempotent; synct den Banner-Zustand über
 * `broadcastInvitationAdd` (LWW) auf die eigenen Geräte.
 */
export function applyRemoteCalendarCancel(eventId: string, origin: RevokeOrigin, atMs: number): boolean {
  const invitations = loadInvitations();
  const idx = invitations.findIndex((i) => i.eventId === eventId);
  if (idx < 0) return false;
  if (invitations[idx].revoked && invitations[idx].revoked.origin === origin) return true;
  const next: ReceivedInvitation = {
    ...invitations[idx],
    revoked: { origin, at: atMs },
    updatedAt: new Date().toISOString(),
  };
  invitations[idx] = next;
  saveInvitations(invitations);
  broadcastInvitationAdd(next);
  return true;
}

/**
 * „Behalten" auf einem zurückgezogenen Termin (817h): der Termin wird als
 * EIGENER, entkoppelter Termin übernommen (frische ID, kein Organizer) und die
 * Einladung entfernt. Bei einer geblockten Einladung (Privacy-Shield, keine
 * Details) gibt es nichts zu übernehmen — dann wirkt „Behalten" wie „Löschen".
 * Der Tombstone aus `removeInvitation` verhindert, dass ein nachzügelnder Invite
 * die (obsolete) Einladung neben dem eigenen Termin wieder anlegt.
 */
export function keepRevokedInvitation(eventId: string): void {
  const inv = loadInvitations().find((i) => i.eventId === eventId);
  if (!inv?.revoked) return;
  if (!inv.blocked) {
    const own: CalendarEvent = {
      id: crypto.randomUUID(),
      title: inv.title,
      date: inv.date,
      startTime: inv.startTime,
      duration: inv.duration,
      reminder: "none",
      color: "purple",
      address: inv.address,
      note: inv.note,
      updatedAt: new Date().toISOString(),
    };
    const events = loadCalendarEvents();
    events.push(own);
    saveCalendarEvents(events);
    broadcastEventUpsert(own, "add");
  }
  removeInvitation(eventId);
}

/**
 * „Löschen" auf einem zurückgezogenen Termin (817h): Einladung lokal weg, mit
 * Tombstone (`removeInvitation` → `broadcastInvitationRemove` → `syncRemove`)
 * gegen einen nachzügelnden Invite. Eigene Geräte ziehen still mit.
 */
export function deleteRevokedInvitation(eventId: string): void {
  const inv = loadInvitations().find((i) => i.eventId === eventId);
  if (!inv?.revoked) return;
  removeInvitation(eventId);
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
          organizerDeviceId: inv.organizerDeviceId,
          shielded: true,
          revoked: inv.revoked,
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
        organizerDeviceId: inv.organizerDeviceId,
        revoked: inv.revoked,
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
    organizerDeviceId: string;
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
    senderDeviceId?: string;
    origin?: RevokeOrigin;
    deletedAt?: string;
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
    responderDeviceId: string;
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
    childDeviceId: string;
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
    parentDeviceId: string;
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
    requesterDeviceId: string;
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
    responderDeviceId: string;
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
    fromDeviceId: string;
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
  writeLocal(PENDING_PREFIX + roomId, JSON.stringify(filtered));
}

export function removeCalendarPending(
  roomId: string,
  kind: PendingCalendarItem["kind"],
  key: string,
) {
  const queue = loadCalendarPending(roomId);
  const remaining = queue.filter((q) => !(q.kind === kind && pendingItemKey(q) === key));
  if (remaining.length === 0) localStorage.removeItem(PENDING_PREFIX + roomId);
  else writeLocal(PENDING_PREFIX + roomId, JSON.stringify(remaining));
}

export function listPendingRooms(): string[] {
  const rooms: string[] = [];
  for (const key of Object.keys(localStorage)) {
    if (key.startsWith(PENDING_PREFIX)) rooms.push(key.slice(PENDING_PREFIX.length));
  }
  return rooms;
}
