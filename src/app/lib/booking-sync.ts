/**
 * Booking-Sync (Aufgabe 190b, Modul 6.12) — moderator-autoritatives Sync
 * (Variante C). 379c: läuft seit dem Server-Teardown rein P2P über den
 * DataChannel (kein Server-Relay `/booking-relay` mehr).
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
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { isSpaceMemberDevice, type MemberDeviceRef } from "@/app/lib/spaces-domain";
import {
  loadTemplates,
  saveTemplates,
  loadRequests,
  saveRequests,
  getTemplatesBySpace,
} from "@/app/lib/booking";

// ── P2P-Versand (379c) ──
// Seit dem Server-Teardown läuft der Buchungs-Sync rein P2P über den DataChannel
// (kein Server-Relay `/booking-relay` mehr). Wir feuern hier nur das
// `aregoland-send-booking-relay`-Event; use-calendar-sync-outbox.ts baut die
// 1:1-Verbindung zum Ziel auf, verschlüsselt E2E und reicht bei offline-Peer
// über die Booking-Outbox nach. Fire-and-forget wie zuvor; der nächste
// Sync-Tick (request_sync / distributeBookingState) holt verpasste Stände nach.
function relayBooking(
  _myDeviceId: string,
  targetUserId: string,
  message: BookingRelayMessage,
): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new CustomEvent("aregoland-send-booking-relay", {
    detail: { targetUserId, message },
  }));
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

function loadSpaceMembers(spaceId: string): MemberDeviceRef[] {
  try {
    const spaces = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
    const sp = spaces.find((s: any) => s.id === spaceId);
    return ((sp?.members ?? []) as any[]).filter(
      (m): m is MemberDeviceRef => typeof m?.deviceId === "string" && m.deviceId.length > 0,
    );
  } catch {
    return [];
  }
}

function getSpaceMemberIds(spaceId: string): string[] {
  return loadSpaceMembers(spaceId).map((m) => m.deviceId);
}

// ── Verteilung (Moderator → alle Mitglieder) ──
// Schickt jedem Mitglied (außer mir) die für ihn gefilterte Sicht meiner
// Vorlagen in diesem Space. Wird nach jeder autoritativen Änderung gerufen.
export async function distributeBookingState(spaceId: string, moderatorId: string): Promise<void> {
  const myTemplates = getTemplatesBySpace(spaceId).filter((t) => t.createdBy === moderatorId);
  const tmplIds = new Set(myTemplates.map((t) => t.id));
  const allRequests = loadRequests();
  const memberIds = getSpaceMemberIds(spaceId).filter((id) => id !== moderatorId);
  for (const memberId of memberIds) {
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
    relayBooking(moderatorId, memberId, message);
  }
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
  relayBooking(requesterId, targetModeratorId, { kind: "request_sync", spaceId, requesterId });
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
    relayBooking(memberId, template.createdBy, {
      kind: "book_slot",
      spaceId,
      templateId: template.id,
      slotId,
      memberId,
    });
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
  relayBooking(memberId, template.createdBy, { kind: "submit_request", spaceId, request });
}

/**
 * 2943 C10: The device id a booking relay message speaks for. The P2P handler
 * binds it to the transport peer before {@link handleBookingRelay} runs — a
 * peer must not book, cancel, request or sync in somebody else's name.
 */
export function bookingRelayActor(msg: BookingRelayMessage): string {
  switch (msg?.kind) {
    case "sync": return typeof msg.senderId === "string" ? msg.senderId : "";
    case "request_sync": return typeof msg.requesterId === "string" ? msg.requesterId : "";
    case "book_slot":
    case "cancel_slot": return typeof msg.memberId === "string" ? msg.memberId : "";
    case "submit_request": return typeof msg.request?.requestedBy === "string" ? msg.request.requestedBy : "";
    default: return "";
  }
}

/**
 * 3005q: does this message come from the one it speaks for? `peerId` is the
 * transport peer of the line it arrived on (`getPeerIdFromRoomId`). Every
 * sender relays in its own name (`relayBooking(myId, …)`), so a mismatch is a
 * peer acting for someone else — dropped before {@link handleBookingRelay}.
 */
export function bookingRelayFromPeer(msg: BookingRelayMessage, peerId: string | null | undefined): boolean {
  const actor = bookingRelayActor(msg);
  return !!actor && !!peerId && actor === peerId;
}

// ── Eingehende Buchungs-Nachricht verarbeiten (P2P-Handler, 379c) ──
// Wird vom DataChannel-Empfang (use-p2p-handlers.ts → onBookingRelay) gerufen.
//
// 3005x: `receivingIdentity` is the own device id of the line the message came
// in on (`ownIdentityForRoom(roomId)`). Given, the Haus identity must be that
// one: until 3005x a contact of the main account named the Haus of a profile
// and the device answered as the profile over the main account's line — the
// contact learned profile = main account. `null` (nobody of mine on that line)
// answers nothing.
export async function handleBookingRelay(msg: BookingRelayMessage, receivingIdentity?: string | null): Promise<void> {
  const identity = hausIdentity(msg.spaceId); // 3301 (H5c): answered as the identity this Haus knows
  if (!identity) return;
  if (receivingIdentity !== undefined && receivingIdentity !== identity.deviceId) return;
  const myId = identity.deviceId;

  if (msg.kind === "sync") {
    applyIncomingSync(msg.senderId, msg.templates ?? [], msg.requests ?? [], myId);
    return;
  }

  if (msg.kind === "request_sync") {
    // 3005x: only to a member of this Haus — as `distributeBookingState`, which
    // sends to the member list only. Until 3005x anyone got the templates.
    if (!isSpaceMemberDevice(loadSpaceMembers(msg.spaceId), msg.requesterId)) return;
    // Antworte nur, wenn ich Moderator mindestens einer Vorlage in diesem Space bin.
    const mine = getTemplatesBySpace(msg.spaceId).filter((t) => t.createdBy === myId);
    if (mine.length === 0) return;
    const tmplIds = new Set(mine.map((t) => t.id));
    const templates = mine.map((t) => filterTemplateForMember(t, msg.requesterId));
    const requests = loadRequests().filter(
      (r) => tmplIds.has(r.templateId) && r.requestedBy === msg.requesterId,
    );
    relayBooking(myId, msg.requesterId, {
      kind: "sync",
      spaceId: msg.spaceId,
      senderId: myId,
      templates,
      requests,
    });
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
