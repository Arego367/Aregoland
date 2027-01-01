/**
 * Booking-Sync (Aufgabe 190b, Modul 6.12) — moderator-autoritatives Sync
 * (Variante C). 379c: läuft seit dem Server-Teardown rein P2P über den
 * DataChannel (kein Server-Relay `/booking-relay` mehr).
 *
 * Modell:
 *  - Der Vorlagen-Ersteller (`BookingTemplate.createdBy`) ist der Moderator und
 *    hält die Wahrheit: volle Slots (inkl. aller `bookedBy`) + alle Anfragen.
 *    7170: auf JEDEM seiner eigenen Geräte (`booking-devices.ts`); jedes
 *    antwortet im Namen des Mitglieds, nicht des einen Geräts.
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
import {
  actsForOwnDevices, asMembers, devicesOf, houseSide, leadsTemplate, registerBookingPot, removeOwnBooking, sendOwnBooking, tidyHouseBookings,
  type HouseSide,
} from "@/app/lib/booking-devices";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { actDay, askDay } from "@/app/lib/day-core";
import { canSeeContent, findSpaceMember, isSpaceMemberDevice, memberRoleList, type MemberDeviceRef, type SpaceMember } from "@/app/lib/spaces-domain";
import { FILED, NO_IDENTITY_WHY, neverFiled, notYetFiled, type ReceiptVerdict } from "@/app/lib/receipt-verdict";
import { MEMBER_NOT_YET_WHY, waitForHouseMember } from "@/app/lib/house-member-wait";
import { BOOKING_REQUESTS_KEY, BOOKING_TEMPLATES_KEY, getTemplatesBySpace, updateRequestStatus } from "@/app/lib/booking";
import { readLocal } from "@/app/lib/local-store";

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
  // a relay to it waited „keine Leitung" on every start (#224/#226). 4460av:
  // the core's rule (`booking_flow.rs`).
  if (!askDay<boolean>("bookings", "relayTo", { target: targetUserId })) return;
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
    const spaces = JSON.parse(readLocal("aregoland_spaces") ?? "[]");
    const sp = spaces.find((s: any) => s.id === spaceId);
    // 4460av: which members count (a device id) is the core's.
    return askDay<MemberDeviceRef[]>("bookings", "deviceMembers", { members: sp?.members });
  } catch {
    return [];
  }
}

/** A device a view goes to, and the member whose view it is. */
export interface BookingViewer { to: string; who: string }

/** Every device of the given members (all without `only`) but mine — 7170: each device of a member gets the member's view. */
export function bookingViewers(side: HouseSide, only?: readonly string[]): BookingViewer[] {
  return side.members
    .filter((m) => m.deviceId !== side.me && (!only || only.includes(m.deviceId)))
    .flatMap((m) => devicesOf(side, m.deviceId).map((to) => ({ to, who: m.deviceId })));
}

function sendViews(side: HouseSide, viewers: BookingViewer[]): void {
  if (viewers.length === 0) return;
  // A template of mine whose whole copy is not here yet: my list is not the full one.
  const partial = getTemplatesBySpace(side.spaceId).some((x) => x.createdBy === side.me && !x.at);
  for (const { to, message } of forViewers(side.spaceId, side.me, distributionMessages(side.spaceId, side.me, viewers))) {
    relayBooking(side.device, to, partial ? { ...message, partial } as BookingRelayMessage : message);
  }
}

// ── Verteilung (Moderator → alle Mitglieder) ──
// Schickt jedem Gerät jedes Mitglieds (außer meinen) die für es gefilterte
// Sicht meiner Vorlagen in diesem Space. Wird nach jeder autoritativen
// Änderung gerufen; `templateId` ist die geänderte Vorlage — ihr voller Stand
// geht an meine anderen Geräte (7170).
export async function distributeBookingState(spaceId: string, templateId?: string): Promise<void> {
  const side = houseSide(spaceId);
  if (!side) return;
  tidyHouseBookings(side);
  if (templateId) sendOwnBooking(templateId);
  sendViews(side, bookingViewers(side));
}

/** I delete a template of mine: on every own device, and from every member's view. */
export async function deleteBookingTemplate(spaceId: string, templateId: string): Promise<void> {
  removeOwnBooking(templateId);
  notifyBookingChanged();
  await distributeBookingState(spaceId);
}

let wired = false;
/** Once, at start: the pot between my own devices. */
export function initBookingDevices(): void {
  if (wired) return;
  wired = true;
  const due = new Map<string, ReturnType<typeof setTimeout>>();
  registerBookingPot({
    changed: notifyBookingChanged,
    // Two devices changed the same template: members may hold either half.
    again: (spaceId, templateId) => {
      clearTimeout(due.get(templateId));
      due.set(templateId, setTimeout(() => {
        due.delete(templateId);
        void distributeBookingState(spaceId, templateId).catch((err) => console.warn("[booking] joined copy not sent", err));
      }, 1_000));
    },
  });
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
  return askDay("bookings", "emptyView", { spaceId, moderatorId });
}

/** Every message as it may go: a Gast's view replaced by the empty one. */
export function forViewers(
  spaceId: string,
  moderatorId: string,
  msgs: { to: string; message: BookingRelayMessage }[],
): { to: string; message: BookingRelayMessage }[] {
  // 4460av: who sees what is card 6's (asked here), the empty view the core's.
  const visible = msgs.map((m) => bookingVisibleTo(spaceId, m.to));
  return askDay("bookings", "forViewers", { spaceId, moderatorId, msgs, visible });
}

/** The messages of {@link distributeBookingState}: one filtered view per member, in member order (the core's; {@link forViewers} empties a Gast's). */
export function distributionMessages(
  spaceId: string,
  moderatorId: string,
  memberIds: readonly (string | BookingViewer)[],
): { to: string; message: BookingRelayMessage }[] {
  return askDay("bookings", "distribute", { spaceId, moderatorId, memberIds });
}

// ── Pull (Mitglied bittet einen Moderator um den aktuellen Stand) ──
// Beim Öffnen eines Hauses gerufen, damit ein neu beigetretenes Mitglied auch
// ohne frische Moderator-Änderung die bestehenden Vorlagen erhält.
// 7170: an jedes Gerät des Gründers — das, das an ist, antwortet.
export async function requestBookingSync(spaceId: string, founderId: string | undefined): Promise<void> {
  await whenCards();
  const side = houseSide(spaceId);
  if (!side || !founderId) return;
  if (tidyHouseBookings(side)) notifyBookingChanged();
  if ((side.memberOf[founderId] ?? founderId) === side.me) return;
  for (const target of devicesOf(side, founderId)) {
    relayBooking(side.device, target, { kind: "request_sync", spaceId, requesterId: side.device });
  }
}

// ── Autoritative Schreib-Operationen (laufen beim Moderator; beim Mitglied als
// optimistische lokale Vorschau, die der nächste Sync ggf. korrigiert) ──

export type ApplyResult = { ok: boolean; reason?: "no_template" | "no_slot" | "taken" | "quota" | "known" };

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
  sent: { at?: number; partial?: boolean } = {},
): void {
  // 4025: only what the sender may speak for — its own templates in THIS Haus
  // and my own requests for them; its templates in other Häuser stay.
  actDay("bookings", "incoming", { spaceId, senderId, templates: incomingTemplates, requests: incomingRequests, myId, ...sent });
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
): Promise<ApplyResult> {
  const side = houseSide(spaceId);
  if (!side) return { ok: false, reason: "no_template" };
  tidyHouseBookings(side);
  const r = applyBookSlot(template.id, slotId, side.me);
  if (!r.ok) return r;
  if (leadsTemplate(side, template)) await distributeBookingState(spaceId, template.id);
  else tellMaker(side, template, { kind: "book_slot", spaceId, templateId: template.id, slotId, memberId: side.me, at: Date.now() });
  return r;
}

/** 7170: a member's action goes to every device of the maker — the one that is on answers. */
function tellMaker(side: HouseSide, template: BookingTemplate, message: BookingRelayMessage): void {
  for (const to of devicesOf(side, template.createdBy)) {
    if (to !== side.device) relayBooking(side.device, to, message);
  }
}

// 4882f: Sage eine eigene Buchung ab (gibt den Slot frei). Wie beim Buchen:
// als Moderator autoritativ + neu verteilen, sonst optimistisch lokal + Relay.
export async function cancelSlotAsMember(
  spaceId: string,
  template: BookingTemplate,
  slotId: string,
): Promise<ApplyResult> {
  const side = houseSide(spaceId);
  if (!side) return { ok: false, reason: "no_template" };
  tidyHouseBookings(side);
  const r = applyCancelSlot(template.id, slotId, side.me);
  if (!r.ok) return r;
  // 4913e: lokal schon so, wie der Moderator es gleich setzt.
  cancelRequestOfSlot(template.id, slotId, side.me);
  if (leadsTemplate(side, template)) await distributeBookingState(spaceId, template.id);
  else tellMaker(side, template, { kind: "cancel_slot", spaceId, templateId: template.id, slotId, memberId: side.me, at: Date.now() });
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
): Promise<ApplyResult> {
  const counterSlotId = askDay<string | null>("bookings", "counterSlot", { request });
  if (counterSlotId === null) return { ok: false, reason: "no_slot" };
  const r = await bookSlotAsMember(spaceId, template, counterSlotId);
  if (r.ok) {
    updateRequestStatus(request.id, "accepted");
    sendOwnBooking(template.id);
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
  // 4460av: the core's (`booking_flow.rs`).
  const settled = actDay<boolean>("bookings", "settleCounter", { templateId, slotId, memberId });
  if (settled) notifyBookingChanged();
  return settled;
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
  // 4460av: the core's (`booking_flow.rs`).
  const ended = actDay<boolean>("bookings", "cancelRequestOfSlot", { templateId, slotId, memberId });
  if (ended) notifyBookingChanged();
  return ended;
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

/** The members whose view is due: new ones and those whose role changed (never me) — the core's (4460av). */
export function changedMembers(
  before: ReadonlyMap<string, string> | undefined,
  now: ReadonlyMap<string, string>,
  myId: string,
): string[] {
  return askDay("bookings", "changed", { before: before ? [...before] : null, now: [...now], myId });
}

export function distributeOnMemberChange(): void {
  if (typeof window === "undefined" || !cardsReady()) return;
  let spaces: SpaceShape[];
  try {
    spaces = JSON.parse(readLocal("aregoland_spaces") ?? "[]");
  } catch {
    return;
  }
  if (!Array.isArray(spaces)) return;
  for (const sp of spaces) {
    if (typeof sp?.id !== "string") continue;
    const side = houseSide(sp.id);
    if (!side) continue;
    const held = getTemplatesBySpace(sp.id);
    if (held.length > 0 && tidyHouseBookings(side)) notifyBookingChanged();
    // 4460av: each member's role signature is the core's. 7170: per device —
    // a member's new device is due like a new member.
    const now = new Map<string, string>(askDay<[string, string][]>("bookings", "memberSigs", {
      members: side.members.flatMap((m) => devicesOf(side, m.deviceId).map((deviceId) => ({ ...m, deviceId }))),
    }));
    const before = seenMembers.get(sp.id);
    seenMembers.set(sp.id, now);
    const due = changedMembers(before, now, side.device).filter((id) => side.memberOf[id] !== side.me);
    if (due.length === 0 || !held.some((x) => leadsTemplate(side, x)) || !actsForOwnDevices(side.device)) continue;
    sendViews(side, bookingViewers(side).filter((v) => due.includes(v.to)));
  }
}

// Sende eine (lokal bereits angelegte) Anfrage an den Moderator weiter.
export async function submitRequestAsMember(
  spaceId: string,
  template: BookingTemplate,
  request: BookingRequest,
): Promise<void> {
  // The request is stored already; without this the card showed it only at the next redraw.
  notifyBookingChanged();
  const side = houseSide(spaceId);
  if (!side) return;
  if (leadsTemplate(side, template)) await distributeBookingState(spaceId, template.id);
  else tellMaker(side, template, { kind: "submit_request", spaceId, request: asMembers(side, request) });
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
export async function handleBookingRelay(raw: BookingRelayMessage, receivingIdentity?: string | null): Promise<ReceiptVerdict> {
  const side = houseSide(raw.spaceId); // 3301 (H5c): answered as the identity this Haus knows
  if (!side) return notYetFiled(NO_IDENTITY_WHY);
  if (receivingIdentity !== undefined && receivingIdentity !== side.device) return neverFiled(BOOKING_OTHER_LINE_WHY);
  // 4025: the decisions run in the core's cards module.
  await whenCards();
  // 7170: in a house a device speaks for its member, and so do I.
  tidyHouseBookings(side);
  const msg = asMembers(side, raw);
  const myId = side.me;

  // 4460av: what the message does is the core's (`booking_flow.rs`); whether
  // its sender is a member and may see templates is card 6's, asked here.
  type Plan = { need?: string; facts?: ("member" | "visible")[]; do?: "incoming" | "none" | "answer" | "distribute" | "apply"; empty?: boolean; follow?: "settle" | "cancelRequest" };
  let plan = askDay<Plan>("bookings", "relayPlan", { msg });
  if (plan.need !== undefined) {
    const id = plan.need;
    const facts: { member?: boolean; visible?: boolean } = {};
    if (plan.facts?.includes("member")) facts.member = isSpaceMemberDevice(loadSpaceMembers(msg.spaceId), id);
    // 5932: a sender this device does not list yet (just joined, the roster
    // still on its way) is no refusal: the message waits for the roster and
    // the sender keeps it — before, it was receipted and lost.
    if (facts.member === false) {
      waitForHouseMember(`booking:${msg.spaceId}:${JSON.stringify(raw)}`, msg.spaceId, id, () => handleBookingRelay(raw, receivingIdentity));
      return notYetFiled(MEMBER_NOT_YET_WHY);
    }
    if (plan.facts?.includes("visible")) facts.visible = bookingVisibleTo(msg.spaceId, id);
    plan = askDay<Plan>("bookings", "relayPlan", { msg, ...facts });
  }
  switch (plan.do) {
    case "incoming": {
      const m = msg as Extract<BookingRelayMessage, { kind: "sync" }>;
      applyIncomingSync(m.spaceId, m.senderId, m.templates ?? [], m.requests ?? [], myId, {
        at: m.at,
        // A device that still speaks for itself alone (before 7170) names only its own templates.
        partial: m.partial || (m.at === undefined && m.senderId !== bookingRelayActor(raw)),
      });
      return FILED;
    }
    case "none":
      return neverFiled(BOOKING_NOTHING_TO_DO_WHY);
    case "answer": {
      const m = msg as Extract<BookingRelayMessage, { kind: "request_sync" }>;
      const reply = answerRequestSync(m.spaceId, m.requesterId, myId);
      // 4913e: a Gast's pull is answered empty.
      if (reply) relayBooking(side.device, bookingRelayActor(raw), plan.empty ? emptyView(m.spaceId, myId) : reply);
      return FILED;
    }
    case "distribute":
      // 4913e: a Gast books and asks nothing; he gets the (empty) view.
      sendViews(side, bookingViewers(side, [bookingRelayActor(msg)]));
      return FILED;
  }
  // The action reaches several of my devices: the first one answers, the
  // others leave it a moment and then find it done (or do it, if it is off).
  if (!actsForOwnDevices(side.device)) await new Promise((done) => setTimeout(done, OTHER_DEVICE_FIRST_MS));
  const did = applyRelayAction(msg, myId);
  if (!did) return neverFiled(BOOKING_NOTHING_TO_DO_WHY);
  if (did === "same") {
    // Refused, or done before: only the sender needs the authoritative view.
    sendViews(side, bookingViewers(side, [bookingRelayActor(msg)]));
    return FILED;
  }
  const act = msg as unknown as { templateId: string; slotId: string; memberId: string; request?: BookingRequest };
  if (plan.follow === "settle") settleCounterRequest(act.templateId, act.slotId, act.memberId);
  if (plan.follow === "cancelRequest") cancelRequestOfSlot(act.templateId, act.slotId, act.memberId);
  await distributeBookingState(msg.spaceId, act.request?.templateId ?? act.templateId);
  return FILED;
}

/** How long an own device that is not the first one leaves a member's action to it. */
const OTHER_DEVICE_FIRST_MS = 3_000;

/** 5932: why a message over another identity's line is receipted all the same. */
const BOOKING_OTHER_LINE_WHY =
  "[booking] Die Nachricht kam über die Leitung einer anderen eigenen Identität als der, die dieses Haus kennt (3005x). Über diese Leitung antwortet das Haus nie — ein zweiter Anlauf ginge denselben Weg.";
/** 5932: why a message the rules take nothing from is receipted all the same. */
const BOOKING_NOTHING_TO_DO_WHY =
  "[booking] Für diese Nachricht ist auf diesem Gerät nichts zu tun (nicht mein Angebot, Abgleich nicht vom Ersteller, oder eine Aktion, die die Regeln ablehnen) — ein zweiter Anlauf hätte dasselbe Ergebnis.";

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
 * distribute; `"same"` = refused or done before (7170).
 */
export function applyRelayAction(msg: BookingRelayMessage, myId: string): false | "changed" | "same" {
  const owned = actDay<false | "changed" | "same">("bookings", "relay", { msg, myId });
  // The store may have changed; the distribution that follows sends the view.
  if (owned) notifyBookingChanged();
  return owned;
}
