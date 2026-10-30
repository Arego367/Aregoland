/**
 * Booking System — the moderator's batch-booking templates, their slots and
 * the members' requests (Elternsprechtag, Termine etc.; card 6 6.12).
 *
 * 4025: the stores and their rules run in the core (card 5 part 8, part
 * `bookings`, `core/src/cards/day/bookings.rs`); this file is the adapter.
 * The random ids are made here and handed in (slot ids first, then the
 * template's — the order the web always made them in), and so is today's
 * local day for the purge. Before the cards module stands every call throws
 * `CoreNotReady`; the Haus screen waits for it (`screen-chunks.ts`).
 */

import type {
  BookingTemplate,
  BookingSlot,
  BookingRequest,
  SlotStatus,
} from "@/app/types";
import { toDateStr } from "@/app/lib/calendar-grid";
import { localKey } from "@/app/lib/local-store";
import { actDay, askDay } from "@/app/lib/day-core";

// The keys are declared here (the doors read them from these calls); the
// core reads and writes them.
export const BOOKING_TEMPLATES_KEY = localKey("aregoland_booking_templates", {
  stays: "unserved",
  why: "Die Buchungs-Vorlagen des Moderators liegen nur auf seinem Ersteller-Gerät.",
});
export const BOOKING_REQUESTS_KEY = localKey("aregoland_booking_requests", {
  stays: "unserved",
  why: "Die volle Buchungs-Übersicht des Moderators liegt nur auf dem Gerät, auf dem er moderiert; Mitglieder bekommen ihre Sicht je Gerät zugestellt.",
});

// ── Templates CRUD ──

export function loadTemplates(): BookingTemplate[] {
  return askDay("bookings", "templates", {});
}

export function saveTemplates(templates: BookingTemplate[]): void {
  actDay("bookings", "saveTemplates", { templates });
}

export function addTemplate(
  tmpl: Omit<BookingTemplate, "id" | "createdAt" | "slots">,
): BookingTemplate {
  const slots = generateSlots(tmpl.startTime, tmpl.endTime, tmpl.slotDuration, tmpl.breakBetween);
  return actDay("bookings", "addTemplate", { tmpl, id: crypto.randomUUID(), slots });
}

export function getTemplate(id: string): BookingTemplate | undefined {
  return askDay("bookings", "template", { id });
}

export function updateTemplate(
  id: string,
  patch: Partial<Pick<BookingTemplate, "title" | "date" | "maxBookingsPerMember">>,
): void {
  actDay("bookings", "updateTemplate", { id, patch });
}

/** The template and its requests. */
export function removeTemplate(id: string): void {
  actDay("bookings", "removeTemplate", { id });
}

export function getTemplatesBySpace(spaceId: string): BookingTemplate[] {
  return askDay("bookings", "bySpace", { spaceId });
}

// ── Slot Operations ──

/** The slots of a window, each with a fresh id (free). */
export function generateSlots(
  windowStart: string,
  windowEnd: string,
  durationMin: number,
  breakMin: number,
): Omit<BookingSlot, "templateId">[] {
  const windows = askDay<{ startTime: string; endTime: string }[]>("bookings", "slots", { windowStart, windowEnd, durationMin, breakMin });
  return windows.map((w) => ({ id: crypto.randomUUID(), startTime: w.startTime, endTime: w.endTime, status: "free" as const }));
}

/** Booked (by whom, now) or freed; nothing for an unknown template or slot. */
export function updateSlotStatus(
  templateId: string,
  slotId: string,
  status: SlotStatus,
  bookedBy?: string,
): void {
  actDay("bookings", "updateSlot", { templateId, slotId, status, bookedBy });
}

// ── Requests CRUD ──

export function loadRequests(): BookingRequest[] {
  return askDay("bookings", "requests", {});
}

export function saveRequests(requests: BookingRequest[]): void {
  actDay("bookings", "saveRequests", { requests });
}

export function addRequest(
  req: Omit<BookingRequest, "id" | "createdAt" | "status">,
): BookingRequest {
  return actDay("bookings", "addRequest", { req, id: crypto.randomUUID() });
}

export function updateRequestStatus(
  id: string,
  status: BookingRequest["status"],
  counterSlotId?: string,
): void {
  actDay("bookings", "updateRequest", { id, status, counterSlotId });
}

export function getRequestsByTemplate(templateId: string): BookingRequest[] {
  return askDay("bookings", "byTemplate", { templateId });
}

// ── TTL Cleanup ──

/** Templates more than `retentionDays` before today go, with their requests; how many went. */
export function purgeExpiredTemplates(retentionDays = 30): number {
  return actDay("bookings", "purge", { retentionDays, today: toDateStr(new Date()) });
}

// ── Privacy filter (member view) ──

export function filterSlotsForMember(slots: BookingSlot[]): Pick<BookingSlot, "id" | "templateId" | "startTime" | "endTime" | "status">[] {
  return askDay("bookings", "memberSlots", { slots });
}
