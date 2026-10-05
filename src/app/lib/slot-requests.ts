/**
 * Slot-Requests — Storage + Helpers für persönliche Terminanfragen (Welle D / 1080a).
 *
 * Privacy-First: Niemand sieht je den Kalender eines anderen Nutzers.
 * Sender erfährt ausschließlich das Ergebnis (Slot gebucht / abgelehnt /
 * Gegenvorschlag) — keine Verfügbarkeits-Sicht des Empfängers.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import type { SlotCandidate } from "@/app/lib/p2p-manager";
import { writeLocal, localKey } from "@/app/lib/local-store";
import { isSenderAccountProven } from "@/app/lib/task-invitations";

const REQUESTS_KEY = localKey("aregoland_calendar_slot_requests", {
  stays: "unserved",
  why: "Eingehende Terminanfragen gehen an EIN Gerät; Anfrage und Antwort-Stand erreichen die anderen nicht.",
});
const OUTBOX_KEY = localKey("aregoland_calendar_slot_outbox", {
  stays: "unserved",
  why: "Eigene gesendete Terminanfragen samt Antwort-Stand liegen nur auf dem sendenden Gerät.",
});
const PRIORITIES_KEY = localKey("aregoland_calendar_priorities", {
  stays: "unserved",
  why: "Die Reihenfolge der Kalender-Prioritäten ist eine Einstellung des Menschen, bleibt aber lokal.",
});

export type SlotRequestStatus = "pending" | "accepted" | "declined" | "countered" | "withdrawn";

/** Eingehende Anfrage (Empfänger-Inbox). */
export interface ReceivedSlotRequest {
  requestId: string;
  requesterDeviceId: string;
  requesterName: ShareableName;
  candidates: SlotCandidate[];
  note?: string;
  receivedAt: string;
  status: SlotRequestStatus;
  /** Bei status=accepted/countered: gewählter/zuletzt vorgeschlagener Slot */
  resolvedSlot?: SlotCandidate;
  /**
   * Ob der Anfrage-Steller Gegenvorschläge erlaubt hat (Ping-Pong, 172e).
   * `undefined` = Altdaten → wie erlaubt behandeln. `false` = gesperrt: der
   * Empfänger sieht nur Annehmen/Ablehnen.
   */
  allowCounter?: boolean;
  /**
   * Bei status=countered: `true`, wenn ICH den letzten Gegenvorschlag gesendet
   * habe → warten auf Gegenseite. `false` → die Gegenseite hat vorgeschlagen,
   * ich bin am Zug (annehmen / erneut kontern). `undefined` = Altdaten →
   * read-only (kein Ping-Pong, alte Sackgassen-Semantik bleibt).
   */
  counterFromMe?: boolean;
}

/** Eigene gesendete Anfrage (Sender-Outbox). */
export interface OutboxSlotRequest {
  requestId: string;
  recipientDeviceId: string;
  recipientName: ShareableName;
  candidates: SlotCandidate[];
  note?: string;
  sentAt: string;
  status: SlotRequestStatus;
  /** Antwort vom Empfänger bzw. zuletzt vorgeschlagener Slot (Ping-Pong) */
  responseSlot?: SlotCandidate;
  responseNote?: string;
  /** Ob Gegenvorschläge erlaubt sind (vom Steller gesetzt, 172e). */
  allowCounter?: boolean;
  /** Wie bei {@link ReceivedSlotRequest.counterFromMe}. */
  counterFromMe?: boolean;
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
    // 2944c #2: ein Eintrag aus der Zeit vor der Eingangs-Prüfung ohne Fenster
    // liess `request.candidates.length` werfen — er wird nicht mehr gezeigt.
    return Array.isArray(raw) ? raw.filter(isListableSlotEntry) : [];
  } catch { return []; }
}

function isListableSlotEntry(x: unknown): x is ReceivedSlotRequest & OutboxSlotRequest {
  const r = x as { requestId?: unknown; candidates?: unknown } | null;
  return !!r && typeof r === "object" && typeof r.requestId === "string" && Array.isArray(r.candidates);
}

export function saveSlotRequests(items: ReceivedSlotRequest[]) {
  writeLocal(REQUESTS_KEY, JSON.stringify(items));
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
    record.counterFromMe = items[existing].counterFromMe;
    items[existing] = record;
  } else {
    items.push(record);
  }
  saveSlotRequests(items);
  return record;
}

/** @returns true, wenn ein Inbox-Eintrag mit der ID existiert (auch wenn nichts verändert wurde). */
export function updateSlotRequestStatus(
  requestId: string,
  status: SlotRequestStatus,
  resolvedSlot?: SlotCandidate,
  counterFromMe?: boolean,
): boolean {
  const items = loadSlotRequests();
  const idx = items.findIndex((i) => i.requestId === requestId);
  if (idx < 0) return false;
  // 2944c #7: 'withdrawn' ist auch hier terminal — der Steller hat die Anfrage
  // zurückgezogen (`slot_withdraw`); eine späte Antwort kippt sie nicht zurück.
  if (items[idx].status === "withdrawn" && status !== "withdrawn") return true;
  items[idx].status = status;
  if (resolvedSlot) items[idx].resolvedSlot = resolvedSlot;
  if (counterFromMe !== undefined) items[idx].counterFromMe = counterFromMe;
  saveSlotRequests(items);
  return true;
}

export function removeSlotRequest(requestId: string) {
  const remaining = loadSlotRequests().filter((i) => i.requestId !== requestId);
  saveSlotRequests(remaining);
}

// ── Empfang, an die Leitung gebunden (2944c #19, 2944e #10) ─────────────────
//
// Die Geräte-Kennungen im Paket (`requesterDeviceId`, `responderDeviceId`) sind
// Behauptungen. Vorher legte jeder Kontakt eine Anfrage unter fremdem Namen ab,
// überschrieb mit derselben `requestId` die Fenster einer liegenden Anfrage und
// beantwortete fremde Anfragen, deren Kennung er kannte. Maßgeblich ist jetzt
// der Transport-Peer: die Behauptung muss zu seinem Konto gehören, und eine
// Antwort gilt nur von der Gegenseite des Eintrags, den sie trifft.

/** Was der Empfang einer Terminanfrage ergab. */
export type SlotReceipt = "filed" | "unproven" | "foreign" | "none";

/**
 * Eine eingehende Terminanfrage ablegen. Eine schon liegende Anfrage derselben
 * Kennung bleibt, wie sie ist: ein Nachsenden ändert ihre Fenster nicht, und
 * eine fremde Kennungs-Kollision (`foreign`) überschreibt sie nicht.
 */
export function receiveSlotRequest(
  req: Omit<ReceivedSlotRequest, "status" | "receivedAt">,
  transportPeerId: string | null,
): SlotReceipt {
  if (!isSenderAccountProven(req.requesterDeviceId, transportPeerId)) return "unproven";
  const existing = loadSlotRequests().find((i) => i.requestId === req.requestId);
  if (existing) {
    return isSenderAccountProven(existing.requesterDeviceId, transportPeerId) ? "filed" : "foreign";
  }
  addSlotRequest(req);
  return "filed";
}

/**
 * Darf dieser Peer auf die Anfrage `requestId` antworten? Ja, wenn er die
 * Gegenseite des Eintrags ist: bei einer eigenen gestellten Anfrage der
 * Gefragte, bei einer bekommenen (Gegenvorschlag-Runde, 172e) der Steller.
 * Liegt hier gar nichts, entscheidet der Aufrufer (kein Eintrag, nichts zu
 * verändern).
 */
export function isSlotAnswerFromCounterpart(requestId: string, transportPeerId: string | null): boolean {
  const out = loadSlotOutbox().find((o) => o.requestId === requestId);
  if (out) return isSenderAccountProven(out.recipientDeviceId, transportPeerId);
  const inbox = loadSlotRequests().find((i) => i.requestId === requestId);
  if (inbox) return isSenderAccountProven(inbox.requesterDeviceId, transportPeerId);
  return true;
}

/**
 * 2944c #7: der Steller zieht seine Anfrage zurück — die bekommene Anfrage
 * steht danach auf `withdrawn` (terminal), und die Oberfläche bietet kein
 * Annehmen mehr an. Nur vom Steller-Konto selbst.
 */
export function receiveSlotWithdraw(
  msg: { requestId: string; requesterDeviceId: string },
  transportPeerId: string | null,
): SlotReceipt {
  if (!isSenderAccountProven(msg.requesterDeviceId, transportPeerId)) return "unproven";
  const items = loadSlotRequests();
  const idx = items.findIndex((i) => i.requestId === msg.requestId);
  if (idx < 0) return "none";
  if (!isSenderAccountProven(items[idx].requesterDeviceId, transportPeerId)) return "foreign";
  if (items[idx].status !== "withdrawn") {
    items[idx] = { ...items[idx], status: "withdrawn" };
    saveSlotRequests(items);
  }
  return "filed";
}

/** Urteil, wenn ein Rückzug hier keine Anfrage findet. */
export const SLOT_WITHDRAW_NO_ENTRY_WHY =
  "Zu diesem Rückzug liegt hier keine bekommene Terminanfrage — sie ist nie angekommen (der Steller hat sie aus seiner Warteschlange genommen) oder hier gelöscht. Beide Listen reisen nicht; ein zweiter Anlauf fände dieselbe leere Stelle.";

/** Urteil, wenn die Kennung zu einer Anfrage einer anderen Person gehört. */
export const SLOT_FOREIGN_WHY =
  "Die Kennung gehört hier zu einer Terminanfrage einer anderen Person. Ein anderer Absender ändert sie nicht — auch nicht beim zweiten Anlauf.";

// ── Outbox (eigene gesendete Anfragen) ──────────────────────────────────────

export function loadSlotOutbox(): OutboxSlotRequest[] {
  try {
    const raw = JSON.parse(localStorage.getItem(OUTBOX_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter(isListableSlotEntry) : [];
  } catch { return []; }
}

export function saveSlotOutbox(items: OutboxSlotRequest[]) {
  writeLocal(OUTBOX_KEY, JSON.stringify(items));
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

/** @returns true, wenn ein Outbox-Eintrag mit der ID existiert (auch wenn der withdrawn-Guard die Änderung verwirft). */
export function updateSlotOutboxStatus(
  requestId: string,
  status: SlotRequestStatus,
  responseSlot?: SlotCandidate,
  responseNote?: string,
  counterFromMe?: boolean,
): boolean {
  const items = loadSlotOutbox();
  const idx = items.findIndex((i) => i.requestId === requestId);
  if (idx < 0) return false;
  // 'withdrawn' ist terminal: der Sender hat die Anfrage lokal zurückgezogen.
  // Eine spät eintreffende slot_response (der Empfänger sah sie weiter als offen
  // — auch eine späte Gegenvorschlag-Runde, 172e) darf den Status nicht still
  // zurück auf accepted/declined/countered kippen. Eintrag existiert → true.
  if (items[idx].status === "withdrawn" && status !== "withdrawn") return true;
  items[idx].status = status;
  if (responseSlot) items[idx].responseSlot = responseSlot;
  if (responseNote !== undefined) items[idx].responseNote = responseNote;
  if (counterFromMe !== undefined) items[idx].counterFromMe = counterFromMe;
  saveSlotOutbox(items);
  return true;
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
  writeLocal(PRIORITIES_KEY, JSON.stringify(order));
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
