/**
 * Slot-Requests — Storage + Helpers für persönliche Terminanfragen (Welle D / 1080a).
 *
 * Privacy-First: Niemand sieht je den Kalender eines anderen Nutzers.
 * Sender erfährt ausschließlich das Ergebnis (Slot gebucht / abgelehnt /
 * Gegenvorschlag) — keine Verfügbarkeits-Sicht des Empfängers.
 */

import type { SlotCandidate } from "@/app/lib/p2p-manager";

const REQUESTS_KEY = "aregoland_calendar_slot_requests";
const OUTBOX_KEY = "aregoland_calendar_slot_outbox";
const PRIORITIES_KEY = "aregoland_calendar_priorities";

export type SlotRequestStatus = "pending" | "accepted" | "declined" | "countered" | "withdrawn";

/** Eingehende Anfrage (Empfänger-Inbox). */
export interface ReceivedSlotRequest {
  requestId: string;
  requesterAregolandId: string;
  requesterName: string;
  candidates: SlotCandidate[];
  note?: string;
  receivedAt: string;
  status: SlotRequestStatus;
  /** Bei status=accepted/countered: gewählter/vorgeschlagener Slot */
  resolvedSlot?: SlotCandidate;
}

/** Eigene gesendete Anfrage (Sender-Outbox). */
export interface OutboxSlotRequest {
  requestId: string;
  recipientAregolandId: string;
  recipientName: string;
  candidates: SlotCandidate[];
  note?: string;
  sentAt: string;
  status: SlotRequestStatus;
  /** Antwort vom Empfänger (sobald slot_response eintrifft) */
  responseSlot?: SlotCandidate;
  responseNote?: string;
}

function notifyChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-slot-requests-changed"));
  }
}

// ── Inbox (eingehende Anfragen) ─────────────────────────────────────────────

export function loadSlotRequests(): ReceivedSlotRequest[] {
  try {
    const raw = JSON.parse(localStorage.getItem(REQUESTS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

export function saveSlotRequests(items: ReceivedSlotRequest[]) {
  localStorage.setItem(REQUESTS_KEY, JSON.stringify(items));
  notifyChange();
}

export function addSlotRequest(req: Omit<ReceivedSlotRequest, "status" | "receivedAt">): ReceivedSlotRequest {
  const items = loadSlotRequests();
  const existing = items.findIndex((i) => i.requestId === req.requestId);
  const record: ReceivedSlotRequest = {
    ...req,
    receivedAt: new Date().toISOString(),
    status: "pending",
  };
  if (existing >= 0) {
    record.status = items[existing].status;
    record.resolvedSlot = items[existing].resolvedSlot;
    items[existing] = record;
  } else {
    items.push(record);
  }
  saveSlotRequests(items);
  return record;
}

export function updateSlotRequestStatus(
  requestId: string,
  status: SlotRequestStatus,
  resolvedSlot?: SlotCandidate,
) {
  const items = loadSlotRequests();
  const idx = items.findIndex((i) => i.requestId === requestId);
  if (idx >= 0) {
    items[idx].status = status;
    if (resolvedSlot) items[idx].resolvedSlot = resolvedSlot;
    saveSlotRequests(items);
  }
}

export function removeSlotRequest(requestId: string) {
  const remaining = loadSlotRequests().filter((i) => i.requestId !== requestId);
  saveSlotRequests(remaining);
}

// ── Outbox (eigene gesendete Anfragen) ──────────────────────────────────────

export function loadSlotOutbox(): OutboxSlotRequest[] {
  try {
    const raw = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]");
    return Array.isArray(raw) ? raw : [];
  } catch { return []; }
}

export function saveSlotOutbox(items: OutboxSlotRequest[]) {
  localStorage.setItem(OUTBOX_KEY, JSON.stringify(items));
  notifyChange();
}

export function addSlotOutboxEntry(entry: Omit<OutboxSlotRequest, "status" | "sentAt">): OutboxSlotRequest {
  const items = loadSlotOutbox();
  const record: OutboxSlotRequest = {
    ...entry,
    sentAt: new Date().toISOString(),
    status: "pending",
  };
  items.push(record);
  saveSlotOutbox(items);
  return record;
}

export function updateSlotOutboxStatus(
  requestId: string,
  status: SlotRequestStatus,
  responseSlot?: SlotCandidate,
  responseNote?: string,
) {
  const items = loadSlotOutbox();
  const idx = items.findIndex((i) => i.requestId === requestId);
  if (idx >= 0) {
    // 'withdrawn' ist terminal: der Sender hat die Anfrage lokal zurückgezogen.
    // Eine spät eintreffende slot_response (der Empfänger sah sie weiter als offen)
    // darf den Status nicht still zurück auf accepted/declined/countered kippen.
    if (items[idx].status === "withdrawn" && status !== "withdrawn") return;
    items[idx].status = status;
    if (responseSlot) items[idx].responseSlot = responseSlot;
    if (responseNote !== undefined) items[idx].responseNote = responseNote;
    saveSlotOutbox(items);
  }
}

export function removeSlotOutboxEntry(requestId: string) {
  const remaining = loadSlotOutbox().filter((i) => i.requestId !== requestId);
  saveSlotOutbox(remaining);
}

// ── Kalender-Prioritäten (Drag-Sort) ────────────────────────────────────────

/**
 * Geordnete Liste von Layer/Subscription-Schlüsseln. Layer-IDs sind plain,
 * Subscriptions werden als `sub:<spaceId>` kodiert. Reihenfolge bestimmt
 * Priorität (vorne = höher), wirkt sich auf Konflikt-Highlight im Slot-Picker
 * aus.
 */
export function loadCalendarPriorities(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(PRIORITIES_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x) => typeof x === "string") : [];
  } catch { return []; }
}

export function saveCalendarPriorities(order: string[]) {
  localStorage.setItem(PRIORITIES_KEY, JSON.stringify(order));
  notifyChange();
}

/** Priorität (0-basiert) eines Layer-Schlüssels — niedriger = höher priorisiert. -1 wenn nicht in Liste. */
export function priorityOf(layerKey: string): number {
  const list = loadCalendarPriorities();
  const idx = list.indexOf(layerKey);
  return idx;
}

export function subscribeSlotRequestsChanged(cb: () => void): () => void {
  const handler = () => cb();
  window.addEventListener("aregoland-slot-requests-changed", handler);
  return () => window.removeEventListener("aregoland-slot-requests-changed", handler);
}
