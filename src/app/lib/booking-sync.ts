/**
 * Booking-Sync (Aufgabe 190b, Modul 6.12) — moderator-autoritatives Sync
 * (Variante C) über das Space-Relay (Server-Endpoint /booking-relay).
 *
 * Modell:
 *  - Der Vorlagen-Ersteller (`BookingTemplate.createdBy`) ist der Moderator und
 *    hält die Wahrheit: volle Slots (inkl. aller `bookedBy`) + alle Anfragen.
 *  - Mitglieder erhalten und speichern NUR eine pro Empfänger gefilterte Sicht:
 *    frei/belegt-anonym + eigene Buchungen + eigene Anfragen. Der Schutz greift
 *    auf VERTEILUNGS-Ebene — der volle `bookedBy`-Datensatz verlässt nie den
 *    Moderator (vgl. Audit-Punkt 5; `filterSlotsForMember` war nur Render-Filter).
 *  - Mitglieds-Aktionen (Slot buchen, Anfrage senden) gehen gezielt an den
 *    Moderator; der schreibt autoritativ fort und verteilt jedem die passende
 *    Sicht zurück.
 */

import type { BookingTemplate, BookingRequest, BookingSlot, BookingRelayMessage } from "@/app/types";
import { loadIdentity } from "@/app/auth/identity";
import { postBookingRelay } from "@/app/lib/spaces-api";
import { encryptBookingRelay } from "@/app/lib/booking-relay-crypto";
import {
  loadTemplates,
  saveTemplates,
  loadRequests,
  saveRequests,
  getTemplatesBySpace,
} from "@/app/lib/booking";

// ── E2E-Relay (226g) ──
// Verschlüsselt die `BookingRelayMessage` für den Empfänger (1:1-libsignal, wie
// der Messenger) und postet nur den opaken Ciphertext-Envelope an den Server.
// `false`, wenn keine Session aufgebaut werden kann (Ziel ohne Pre-Key-Bundle)
// — fire-and-forget wie zuvor; der nächste Sync-Tick holt die Zustellung nach.
async function relayBooking(
  myAregolandId: string,
  targetUserId: string,
  message: BookingRelayMessage,
): Promise<boolean> {
  const envelope = await encryptBookingRelay(myAregolandId, targetUserId, message);
  if (!envelope) return false;
  return postBookingRelay(targetUserId, envelope);
}

// ── Change-Event (UI-Refresh nach eingehendem Sync) ──
// Spiegelt das spaces-events-Muster: CustomEvent für In-Tab, StorageEvent für
// Cross-Tab. SpacesScreen abonniert und re-derived die Vorlagen-Liste.
export const BOOKING_CHANGED_EVENT = "aregoland:booking-changed";

export function notifyBookingChanged(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent(BOOKING_CHANGED_EVENT));
}

export function subscribeBookingChanged(handler: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const onCustom = () => handler();
  const onStorage = (ev: StorageEvent) => {
    if (
      ev.key === "aregoland_booking_templates" ||
      ev.key === "aregoland_booking_requests" ||
      ev.key === null
    ) {
      handler();
    }
  };
  window.addEventListener(BOOKING_CHANGED_EVENT, onCustom);
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener(BOOKING_CHANGED_EVENT, onCustom);
    window.removeEventListener("storage", onStorage);
  };
}

// ── Privatsphäre-Filter auf Verteilungs-Ebene ──
// Für einen einzelnen Empfänger: eigene Buchungen bleiben voll erhalten, fremde
// Buchungen werden zu „belegt, anonym" (Status bleibt `booked`, damit der Slot
// für den Empfänger nicht wählbar ist, aber `bookedBy`/`bookedAt` fallen weg).
export function filterTemplateForMember(tmpl: BookingTemplate, memberId: string): BookingTemplate {
  return {
    ...tmpl,
    slots: tmpl.slots.map((s): BookingSlot => {
      if (s.status === "booked" && s.bookedBy !== memberId) {
        const { bookedBy: _b, bookedAt: _a, ...rest } = s;
        return { ...rest, status: "booked" };
      }
      return s;
    }),
  };
}

function getSpaceMemberIds(spaceId: string): string[] {
  try {
    const spaces = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
    const sp = spaces.find((s: any) => s.id === spaceId);
    return ((sp?.members ?? []) as any[])
      .map((m) => m?.aregolandId)
      .filter((id): id is string => typeof id === "string" && id.length > 0);
  } catch {
    return [];
  }
}

// ── Verteilung (Moderator → alle Mitglieder) ──
// Schickt jedem Mitglied (außer mir) die für ihn gefilterte Sicht meiner
// Vorlagen in diesem Space. Wird nach jeder autoritativen Änderung gerufen.
export async function distributeBookingState(spaceId: string, moderatorId: string): Promise<void> {
  const myTemplates = getTemplatesBySpace(spaceId).filter((t) => t.createdBy === moderatorId);
  const tmplIds = new Set(myTemplates.map((t) => t.id));
  const allRequests = loadRequests();
  const memberIds = getSpaceMemberIds(spaceId).filter((id) => id !== moderatorId);
  await Promise.all(
    memberIds.map((memberId) => {
      const templates = myTemplates.map((t) => filterTemplateForMember(t, memberId));
      const requests = allRequests.filter(
        (r) => tmplIds.has(r.templateId) && r.requestedBy === memberId,
      );
      const message: BookingRelayMessage = {
        kind: "sync",
        spaceId,
        senderId: moderatorId,
        templates,
        requests,
      };
      return relayBooking(moderatorId, memberId, message).catch(() => false);
    }),
  );
}

// ── Pull (Mitglied bittet einen Moderator um den aktuellen Stand) ──
// Beim Öffnen eines Hauses gerufen, damit ein neu beigetretenes Mitglied auch
// ohne frische Moderator-Änderung die bestehenden Vorlagen erhält.
export async function requestBookingSyncFrom(
  targetModeratorId: string | undefined,
  spaceId: string,
  requesterId: string,
): Promise<void> {
  if (!targetModeratorId || targetModeratorId === requesterId) return;
  await relayBooking(requesterId, targetModeratorId, { kind: "request_sync", spaceId, requesterId }).catch(() => false);
}

// ── Autoritative Schreib-Operationen (laufen beim Moderator; beim Mitglied als
// optimistische lokale Vorschau, die der nächste Sync ggf. korrigiert) ──

type ApplyResult = { ok: boolean; reason?: "no_template" | "no_slot" | "taken" | "quota" };

function applyBookSlot(templateId: string, slotId: string, memberId: string): ApplyResult {
  const all = loadTemplates();
  const t = all.find((x) => x.id === templateId);
  if (!t) return { ok: false, reason: "no_template" };
  const slot = t.slots.find((s) => s.id === slotId);
  if (!slot) return { ok: false, reason: "no_slot" };
  if (slot.status !== "free") return { ok: false, reason: "taken" };
  const mine = t.slots.filter((s) => s.bookedBy === memberId).length;
  if (mine >= (t.maxBookingsPerMember ?? 1)) return { ok: false, reason: "quota" };
  slot.status = "booked";
  slot.bookedBy = memberId;
  slot.bookedAt = new Date().toISOString();
  saveTemplates(all);
  notifyBookingChanged();
  return { ok: true };
}

function applyCancelSlot(templateId: string, slotId: string, memberId: string): ApplyResult {
  const all = loadTemplates();
  const t = all.find((x) => x.id === templateId);
  if (!t) return { ok: false, reason: "no_template" };
  const slot = t.slots.find((s) => s.id === slotId);
  if (!slot) return { ok: false, reason: "no_slot" };
  // Nur die eigene Buchung darf storniert werden.
  if (slot.bookedBy !== memberId) return { ok: false, reason: "taken" };
  slot.status = "free";
  delete slot.bookedBy;
  delete slot.bookedAt;
  saveTemplates(all);
  notifyBookingChanged();
  return { ok: true };
}

function upsertRequest(request: BookingRequest): void {
  const all = loadRequests();
  if (all.some((r) => r.id === request.id)) return;
  all.push(request);
  saveRequests(all);
  notifyBookingChanged();
}

// ── Eingehender Sync (Mitglied-Seite): Vorlagen des Senders vollständig durch
// die autoritative Sicht ersetzen, eigene Anfragen mit dem Echo aktualisieren ──
function applyIncomingSync(
  senderId: string,
  incomingTemplates: BookingTemplate[],
  incomingRequests: BookingRequest[],
  myId: string,
): void {
  const incomingIds = new Set(incomingTemplates.map((t) => t.id));
  // Eigene/fremde Vorlagen anderer Moderatoren bleiben; die des Senders werden
  // komplett durch das Autoritäts-Set ersetzt (deckt auch Löschungen ab).
  const others = loadTemplates().filter((t) => t.createdBy !== senderId);
  saveTemplates([...others, ...incomingTemplates]);
  // Anfragen für die Vorlagen des Senders: meine eigenen durch das Echo
  // (mit aktuellem Status) ersetzen, fremde unangetastet lassen.
  const keptReq = loadRequests().filter(
    (r) => !incomingIds.has(r.templateId) || r.requestedBy !== myId,
  );
  saveRequests([...keptReq, ...incomingRequests]);
  notifyBookingChanged();
}

// ── Mitglieds-Aktionen (aus der UI gerufen) ──
// Buche einen Slot. Bin ich selbst der Moderator der Vorlage, schreibe ich
// autoritativ fort und verteile neu; sonst optimistisch lokal + Relay an den
// Moderator.
export async function bookSlotAsMember(
  spaceId: string,
  template: BookingTemplate,
  slotId: string,
  memberId: string,
): Promise<ApplyResult> {
  if (template.createdBy === memberId) {
    const r = applyBookSlot(template.id, slotId, memberId);
    if (r.ok) await distributeBookingState(spaceId, memberId);
    return r;
  }
  const r = applyBookSlot(template.id, slotId, memberId);
  if (r.ok) {
    await relayBooking(memberId, template.createdBy, {
      kind: "book_slot",
      spaceId,
      templateId: template.id,
      slotId,
      memberId,
    }).catch(() => false);
  }
  return r;
}

// Sende eine (lokal bereits angelegte) Anfrage an den Moderator weiter.
export async function submitRequestAsMember(
  spaceId: string,
  template: BookingTemplate,
  request: BookingRequest,
  memberId: string,
): Promise<void> {
  if (template.createdBy === memberId) {
    await distributeBookingState(spaceId, memberId);
    return;
  }
  await relayBooking(memberId, template.createdBy, { kind: "submit_request", spaceId, request }).catch(() => false);
}

// ── Eingehende Relay-Nachricht verarbeiten (Inbox-Listener) ──
export async function handleBookingRelay(msg: BookingRelayMessage): Promise<void> {
  const identity = loadIdentity();
  if (!identity) return;
  const myId = identity.aregolandId;

  if (msg.kind === "sync") {
    applyIncomingSync(msg.senderId, msg.templates ?? [], msg.requests ?? [], myId);
    return;
  }

  if (msg.kind === "request_sync") {
    // Antworte nur, wenn ich Moderator mindestens einer Vorlage in diesem Space bin.
    const mine = getTemplatesBySpace(msg.spaceId).filter((t) => t.createdBy === myId);
    if (mine.length === 0) return;
    const tmplIds = new Set(mine.map((t) => t.id));
    const templates = mine.map((t) => filterTemplateForMember(t, msg.requesterId));
    const requests = loadRequests().filter(
      (r) => tmplIds.has(r.templateId) && r.requestedBy === msg.requesterId,
    );
    await relayBooking(myId, msg.requesterId, {
      kind: "sync",
      spaceId: msg.spaceId,
      senderId: myId,
      templates,
      requests,
    }).catch(() => false);
    return;
  }

  // Aktionen: nur anwenden, wenn ich der autoritative Moderator der Vorlage bin.
  const templateId = msg.kind === "submit_request" ? msg.request.templateId : msg.templateId;
  const owned = getTemplatesBySpace(msg.spaceId).find((t) => t.id === templateId && t.createdBy === myId);
  if (!owned) return;

  if (msg.kind === "book_slot") {
    applyBookSlot(msg.templateId, msg.slotId, msg.memberId);
  } else if (msg.kind === "cancel_slot") {
    applyCancelSlot(msg.templateId, msg.slotId, msg.memberId);
  } else if (msg.kind === "submit_request") {
    upsertRequest(msg.request);
  }
  // In jedem Fall neu verteilen — auch bei Ablehnung, damit der Sender die
  // korrigierte (autoritative) Sicht erhält.
  await distributeBookingState(msg.spaceId, myId);
}
