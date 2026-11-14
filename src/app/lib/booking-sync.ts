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
 *
 * 4025: the decisions run in the core (card 5 part 8, part `bookings`,
 * `core/src/cards/day/bookings.rs`): the member's view, the distribution and
 * the answer to `request_sync`, the moderator's half of an action, a sync on
 * the member's side, who a message speaks for. This file keeps the sending,
 * the change event, which identity answers in a Haus and the membership
 * check (card 6). A message that arrives before the cards module stands
 * waits for it.
 */

import type { BookingTemplate, BookingRequest, BookingRelayMessage } from "@/app/types";
import { hausIdentity } from "@/app/lib/identities/haus-identity";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { actDay, askDay } from "@/app/lib/day-core";
import { canSeeContent, findSpaceMember, isSpaceMemberDevice, memberRoleList, type MemberDeviceRef, type SpaceMember } from "@/app/lib/spaces-domain";
import { BOOKING_REQUESTS_KEY, BOOKING_TEMPLATES_KEY, getTemplatesBySpace, loadRequests, loadTemplates, saveRequests, updateRequestStatus } from "@/app/lib/booking";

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
  // 4720c: „aregoland" is the house's placeholder member, no device (3886b) —
  // a relay to it waited „keine Leitung" on every start (#224/#226).
  if (targetUserId === "aregoland") return;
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
      ev.key === BOOKING_TEMPLATES_KEY ||
      ev.key === BOOKING_REQUESTS_KEY ||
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
  return askDay("bookings", "memberView", { tmpl, memberId });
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
  const memberIds = getSpaceMemberIds(spaceId).filter((id) => id !== moderatorId);
  for (const { to, message } of forViewers(spaceId, moderatorId, distributionMessages(spaceId, moderatorId, memberIds))) {
    relayBooking(moderatorId, to, message);
  }
}

// ── 4913e: ein Gast sieht keine Buchungs-Vorlagen ──
// Ein Gast sieht im Haus nur, was als „Auch für Gäste sichtbar" markiert ist
// (6.62) — und Buchungs-Vorlagen tragen diese Markierung nicht. Bis 4882f kam
// ein Gast nur selten an Vorlagen (die Verteilung lief nur nach einer
// Moderator-Änderung); seit der Verteilung beim Beitritt bekam er sie sofort
// und konnte buchen und anfragen. Jetzt bekommt ein Gast eine LEERE Sicht —
// leer, nicht nichts: so verschwindet auch, was er als Mitglied mit Rolle
// schon hatte, sobald man ihm die Rolle nimmt.

/** Whether this device of the Haus may see booking templates (a role beyond Gast). */
export function bookingVisibleTo(spaceId: string, deviceId: string | null | undefined): boolean {
  const member = findSpaceMember(loadSpaceMembers(spaceId), deviceId) as Partial<SpaceMember> | undefined;
  if (!member) return false;
  return canSeeContent(memberRoleList(member as Pick<SpaceMember, "role" | "roles">), {});
}

function emptyView(spaceId: string, moderatorId: string): BookingRelayMessage {
  return { kind: "sync", spaceId, senderId: moderatorId, templates: [], requests: [] };
}

/** Every message as it may go: a Gast's view replaced by the empty one. */
export function forViewers(
  spaceId: string,
  moderatorId: string,
  msgs: { to: string; message: BookingRelayMessage }[],
): { to: string; message: BookingRelayMessage }[] {
  return msgs.map((m) => (bookingVisibleTo(spaceId, m.to) ? m : { to: m.to, message: emptyView(spaceId, moderatorId) }));
}

/** The messages of {@link distributeBookingState}: one filtered view per member, in member order (the core's; {@link forViewers} empties a Gast's). */
export function distributionMessages(
  spaceId: string,
  moderatorId: string,
  memberIds: string[],
): { to: string; message: BookingRelayMessage }[] {
  return askDay("bookings", "distribute", { spaceId, moderatorId, memberIds });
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

export type ApplyResult = { ok: boolean; reason?: "no_template" | "no_slot" | "taken" | "quota" };

export function applyBookSlot(templateId: string, slotId: string, memberId: string): ApplyResult {
  const r = actDay<ApplyResult>("bookings", "book", { templateId, slotId, memberId });
  if (r.ok) notifyBookingChanged();
  return r;
}

export function applyCancelSlot(templateId: string, slotId: string, memberId: string): ApplyResult {
  // Nur die eigene Buchung darf storniert werden.
  const r = actDay<ApplyResult>("bookings", "cancel", { templateId, slotId, memberId });
  if (r.ok) notifyBookingChanged();
  return r;
}

/** A request once (by id); `true` when it was new. */
export function upsertRequest(request: BookingRequest): boolean {
  const added = actDay<boolean>("bookings", "upsertRequest", { request });
  if (added) notifyBookingChanged();
  return added;
}

// ── Eingehender Sync (Mitglied-Seite): Vorlagen des Senders vollständig durch
// die autoritative Sicht ersetzen, eigene Anfragen mit dem Echo aktualisieren ──
export function applyIncomingSync(
  spaceId: string,
  senderId: string,
  incomingTemplates: BookingTemplate[],
  incomingRequests: BookingRequest[],
  myId: string,
): void {
  // 4025: only what the sender may speak for — its own templates in THIS Haus
  // and my own requests for them; its templates in other Häuser stay.
  actDay("bookings", "incoming", { spaceId, senderId, templates: incomingTemplates, requests: incomingRequests, myId });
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

// 4882f: Sage eine eigene Buchung ab (gibt den Slot frei). Wie beim Buchen:
// als Moderator autoritativ + neu verteilen, sonst optimistisch lokal + Relay.
export async function cancelSlotAsMember(
  spaceId: string,
  template: BookingTemplate,
  slotId: string,
  memberId: string,
): Promise<ApplyResult> {
  const r = applyCancelSlot(template.id, slotId, memberId);
  if (!r.ok) return r;
  // 4913e: lokal schon so, wie der Moderator es gleich setzt.
  cancelRequestOfSlot(template.id, slotId, memberId);
  if (template.createdBy === memberId) {
    await distributeBookingState(spaceId, memberId);
    return r;
  }
  relayBooking(memberId, template.createdBy, {
    kind: "cancel_slot",
    spaceId,
    templateId: template.id,
    slotId,
    memberId,
  });
  return r;
}

/**
 * 4882f: Das Mitglied nimmt den Gegenvorschlag des Moderators an — es bucht
 * den vorgeschlagenen Slot. Der Moderator setzt die Anfrage beim Eingang der
 * Buchung auf „angenommen" ({@link settleCounterRequest}); lokal steht sie
 * schon vorher so, bis sein Sync sie bestätigt oder korrigiert.
 */
export async function takeCounterProposal(
  spaceId: string,
  template: BookingTemplate,
  request: BookingRequest,
  memberId: string,
): Promise<ApplyResult> {
  if (request.status !== "counter" || !request.counterSlotId) return { ok: false, reason: "no_slot" };
  const r = await bookSlotAsMember(spaceId, template, request.counterSlotId, memberId);
  if (r.ok) {
    updateRequestStatus(request.id, "accepted");
    notifyBookingChanged();
  }
  return r;
}

/**
 * 4882f: Beim Moderator — kam eine Buchung auf genau den Slot, den er einem
 * Mitglied als Gegenvorschlag gemacht hat, ist die Anfrage angenommen.
 * Nur, wenn der Slot jetzt wirklich diesem Mitglied gehört.
 */
export function settleCounterRequest(templateId: string, slotId: string, memberId: string): boolean {
  const tmpl = loadTemplates().find((t) => t.id === templateId);
  const slot = tmpl?.slots.find((s) => s.id === slotId);
  if (!slot || slot.status !== "booked" || slot.bookedBy !== memberId) return false;
  const req = loadRequests().find((r) =>
    r.templateId === templateId && r.requestedBy === memberId && r.status === "counter" && r.counterSlotId === slotId);
  if (!req) return false;
  updateRequestStatus(req.id, "accepted");
  notifyBookingChanged();
  return true;
}

/**
 * 4913e: Eine Buchung wird abgesagt — kam sie aus einer Anfrage, ist die
 * Anfrage abgesagt. Bis 4913 stand sie bei beiden Seiten weiter auf
 * „Angenommen", obwohl der Slot wieder frei war. „Offen" wäre falsch: die
 * Absage kommt vom Mitglied selbst, eine wieder offene Anfrage holte der
 * Moderator erneut herein. Gemeint ist die Anfrage, deren Slot genau dieser
 * war (`counterSlotId`, beim Annehmen gesetzt); eine ältere angenommene
 * Anfrage ohne Slot nur, wenn das Mitglied in der Vorlage danach keine
 * Buchung mehr hält — sonst bliebe unklar, welche gemeint ist.
 */
export function cancelRequestOfSlot(templateId: string, slotId: string, memberId: string): boolean {
  const all = loadRequests();
  const accepted = all.filter((r) => r.templateId === templateId && r.requestedBy === memberId && r.status === "accepted");
  let target = accepted.find((r) => r.counterSlotId === slotId);
  if (!target) {
    const tmpl = loadTemplates().find((t) => t.id === templateId);
    const stillHolds = tmpl?.slots.some((s) => s.status === "booked" && s.bookedBy === memberId) ?? false;
    const unbound = accepted.filter((r) => !r.counterSlotId);
    if (!stillHolds && unbound.length > 0) target = unbound[0];
  }
  if (!target) return false;
  const id = target.id;
  saveRequests(all.map((r) => (r.id === id ? { ...r, status: "cancelled" as const } : r)));
  notifyBookingChanged();
  return true;
}

// ── 4882f: Verteilung bei Beitritt / Rollenwechsel ──
// Bis 4882 lief die Verteilung nur nach einer Moderator-Änderung; der Pull
// beim Öffnen des Hauses ging nur an den Gründer und nur einmal je Öffnen —
// eine Vorlage von vorher erreichte ein neues Mitglied nie, solange der
// Moderator nichts änderte. Jetzt schaut jedes Gerät, das in einem Haus
// eigene Vorlagen hält, bei jeder Haus-Änderung nach: wer ist neu, wessen
// Rolle hat sich geändert — und schickt genau diesen die gefilterte Sicht.
// Der erste Blick je Haus nach dem Start legt nur den Stand fest.
const seenMembers = new Map<string, Map<string, string>>();

type SpaceShape = { id?: unknown; members?: unknown };

function memberSignature(m: { role?: unknown; roles?: unknown }): string {
  const roles = Array.isArray(m.roles) ? [...m.roles].map(String).sort() : [];
  return `${String(m.role ?? "")}|${roles.join(",")}`;
}

/** The members whose view is due: new ones and those whose role changed (never me). */
export function changedMembers(
  before: ReadonlyMap<string, string> | undefined,
  now: ReadonlyMap<string, string>,
  myId: string,
): string[] {
  if (!before) return [];
  const out: string[] = [];
  for (const [id, sig] of now) {
    if (id === myId) continue;
    if (before.get(id) !== sig) out.push(id);
  }
  return out;
}

export function distributeOnMemberChange(): void {
  if (typeof window === "undefined" || !cardsReady()) return;
  let spaces: SpaceShape[];
  try {
    spaces = JSON.parse(localStorage.getItem("aregoland_spaces") ?? "[]");
  } catch {
    return;
  }
  if (!Array.isArray(spaces)) return;
  for (const sp of spaces) {
    if (typeof sp?.id !== "string") continue;
    const now = new Map<string, string>();
    for (const m of (Array.isArray(sp.members) ? sp.members : []) as any[]) {
      if (typeof m?.deviceId === "string" && m.deviceId) now.set(m.deviceId, memberSignature(m));
    }
    const before = seenMembers.get(sp.id);
    seenMembers.set(sp.id, now);
    const identity = hausIdentity(sp.id);
    if (!identity) continue;
    const myId = identity.deviceId;
    const due = changedMembers(before, now, myId);
    if (due.length === 0) continue;
    if (!getTemplatesBySpace(sp.id).some((t) => t.createdBy === myId)) continue;
    for (const { to, message } of forViewers(sp.id, myId, distributionMessages(sp.id, myId, due))) {
      relayBooking(myId, to, message);
    }
  }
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
  return askDay("bookings", "actor", { msg });
}

/**
 * 3005q: does this message come from the one it speaks for? `peerId` is the
 * transport peer of the line it arrived on (`getPeerIdFromRoomId`). Every
 * sender relays in its own name (`relayBooking(myId, …)`), so a mismatch is a
 * peer acting for someone else — dropped before {@link handleBookingRelay}.
 */
export function bookingRelayFromPeer(msg: BookingRelayMessage, peerId: string | null | undefined): boolean {
  return askDay("bookings", "fromPeer", { msg, peerId });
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
  // 4025: the decisions run in the core's cards module.
  await whenCards();

  if (msg.kind === "sync") {
    applyIncomingSync(msg.spaceId, msg.senderId, msg.templates ?? [], msg.requests ?? [], myId);
    return;
  }

  if (msg.kind === "request_sync") {
    // 3005x: only to a member of this Haus — as `distributeBookingState`, which
    // sends to the member list only. Until 3005x anyone got the templates.
    if (!isSpaceMemberDevice(loadSpaceMembers(msg.spaceId), msg.requesterId)) return;
    const reply = answerRequestSync(msg.spaceId, msg.requesterId, myId);
    // 4913e: a Gast's pull is answered empty.
    if (reply) relayBooking(myId, msg.requesterId, bookingVisibleTo(msg.spaceId, msg.requesterId) ? reply : emptyView(msg.spaceId, myId));
    return;
  }

  // 4913e: ein Gast bucht und fragt nicht an; er bekommt die (leere) Sicht.
  // Absagen darf er — einen Slot freigeben schadet niemandem.
  if ((msg.kind === "book_slot" || msg.kind === "submit_request") && !bookingVisibleTo(msg.spaceId, bookingRelayActor(msg))) {
    await distributeBookingState(msg.spaceId, myId);
    return;
  }

  if (!applyRelayAction(msg, myId)) return;
  // 4882f: eine Buchung auf den Slot eines Gegenvorschlags nimmt ihn an.
  if (msg.kind === "book_slot") settleCounterRequest(msg.templateId, msg.slotId, msg.memberId);
  // 4913e: eine Absage beendet die Anfrage, aus der die Buchung kam.
  if (msg.kind === "cancel_slot") cancelRequestOfSlot(msg.templateId, msg.slotId, msg.memberId);
  // In jedem Fall neu verteilen — auch bei Ablehnung, damit der Sender die
  // korrigierte (autoritative) Sicht erhält.
  await distributeBookingState(msg.spaceId, myId);
}

/**
 * The answer to a member's `request_sync`: my templates in this Haus filtered
 * for the requester and the requester's own requests — `null` when I moderate
 * none there. Only after the membership check (3005x).
 */
export function answerRequestSync(spaceId: string, requesterId: string, myId: string): BookingRelayMessage | null {
  return askDay("bookings", "answerSync", { spaceId, requesterId, myId });
}

/**
 * A member's action (book, cancel, request) applied — only when I am the
 * template's moderator. `false` = not mine, nothing applied, nothing to
 * distribute.
 */
export function applyRelayAction(msg: BookingRelayMessage, myId: string): boolean {
  const owned = actDay<boolean>("bookings", "relay", { msg, myId });
  // The store may have changed; the distribution that follows sends the view.
  if (owned) notifyBookingChanged();
  return owned;
}
