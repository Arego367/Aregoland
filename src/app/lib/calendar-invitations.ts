/**
 * Calendar Invitations — localStorage-based storage for received invitations.
 * Integrates with CalendarScreen to show invited events and manage RSVP.
 *
 * N2 (cover 4098, card 5 part `invitations`): the rules run in the core's
 * cards module (`core/src/cards/day/invitations.rs`) — the store and its
 * loader (an entry the calendar cannot draw is not shown), the merge of a
 * received invitation, the answer, the series of a split piece, a received
 * cancellation, „Behalten", the calendar entries, the queue's rules over the
 * stored orders, what the flush does with an entry, and the shield. This file
 * is the adapter: the change event, the distribution to the own devices, the
 * tombstones, the delivery queue's store and brake, the sending ledger, the
 * resend door, the P2P line, the own name gate and the ids stay here, and so
 * does what only the web can answer (`need`: the line's proof, a peer's
 * label, a declined answer still travelling, two devices one person).
 * Before the cards module stands every call throws `CoreNotReady`
 * (card 0.134.5) — never an empty list a writer could save over the stored
 * one; the background callers wait for `whenCards()`.
 */

import { heldCalendarInvite, withdrawHeldCalendarInvite } from "@/app/lib/calendar-guardian-hold";
import type { ShareableName } from "@/app/lib/shareable-name";
import type { CalendarEvent, InviteStatus, RevokeState, RevokeOrigin } from "@/app/types";
import {
  broadcastInvitationAdd,
  broadcastInvitationStatus,
  broadcastInvitationRemove,
  broadcastInvitationRemoveMany,
  broadcastEventUpsert,
  POT_INVITATION,
} from "@/app/lib/calendar-sync";
import { loadCalendarEvents, saveCalendarEvents } from "@/app/lib/calendar-events-store";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
import { actDay, askDay } from "@/app/lib/day-core";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { isSenderAccountProven, peerStillInvolved } from "@/app/lib/task-invitations";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { ownShareableNameAs, resolvePeerLabel } from "@/app/lib/app-helpers";
import { ownNameTo } from "@/app/lib/own-name-gate";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { writeLocal, localKey, localKeyFamily } from "@/app/lib/local-store";
import {
  enqueueOrder, loadOrdersOf, mayIDeliver, noteAttempt, removeOrders, roomsWithOrdersOf,
  setOrderDeadlines, takeBrakeTurn, targetOfRoom,
} from "@/app/lib/delivery-queue";
import { resendFromQueue } from "@/app/lib/delivery-resend";
import {
  forgetContactSend,
  markPacketSent,
  packetKey,
  registerContactRebuilder,
  wasRecentlySent,
  type RebuildResult,
} from "@/app/lib/contact-delivery";
import type {
  P2PManager,
  CalendarInviteMessage,
  CalendarInviteCancelMessage,
  CalendarRsvpMessage,
  CalendarProposalMessage,
  CalendarProposalResponseMessage,
  EventAlternativeProposalMessage,
} from "@/app/lib/p2p-manager";
import { askBeforeResend, registerAskSource } from "@/app/lib/delivery-ask";
import type { DeliveryKind } from "@/app/lib/delivery-pipeline";
import { firstInvitationSending, noteSendingParked, readSending } from "@/app/lib/sending-ledger";
import { withdrawHeldShare } from "@/app/lib/share-consent";

// Declared here — the core reads and writes it (`invitations.rs`); the sync
// pot's snapshot reads it plain before the cards module stands (4100).
export const INVITATIONS_KEY = localKey("aregoland_calendar_invitations", { travels: "pot", pot: "cal_invitation" });

/** What only the web can answer when the core asks (`need`). */
type InvitationNeed = { k: "proven" | "keep" | "label" | "same"; t: unknown };

/**
 * One question of part `invitations`; a `{need}` answer is answered by
 * `answer`, one value per need in its order, and asked again.
 */
function invAsk<T>(q: string, args: Record<string, unknown>, answer?: (n: InvitationNeed) => unknown): T {
  const first = askDay<T | { need: InvitationNeed[] }>("invitations", q, args);
  if (answer && first && typeof first === "object" && Object.keys(first).length === 1 && Array.isArray((first as { need?: unknown }).need)) {
    return askDay<T>("invitations", q, { ...args, ans: (first as { need: InvitationNeed[] }).need.map(answer) });
  }
  return first as T;
}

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
  organizerName: ShareableName;
  note?: string;
  /** Optionaler Ort. Bei `blocked === true` weggelassen (Privacy-Shield Voll, 1179). */
  address?: string;
  /**
   * Privacy-Shield Voll (1179): Empfänger ist nicht in der `shieldedRecipients`-Whitelist
   * des Organizers. Wir kennen Zeitfenster, aber kein Title/Ort/Note. Render zeigt
   * „Geblockt HH:MM–HH:MM" statt Title.
   */
  blocked?: boolean;
  /**
   * 4115r: I am not invited, only allowed to see the entry (a member of the
   * group it was made in). No answer is asked — the detail shows no buttons.
   */
  viewer?: boolean;
  /** 4699n: the Kreis group it was made in — only where I am its member (`receivedGroupId`). */
  groupId?: string;
  /** 2944c #9: das Zeitfenster vollständig (siehe `CalendarInviteMessage`). */
  rrule?: string;
  exdates?: string[];
  skipDays?: string[];
  endDate?: string;
  spanMode?: CalendarEvent["spanMode"];
  customDurationMinutes?: number;
  myStatus: InviteStatus;
  receivedAt: string;
  updatedAt?: string;     // ISO datetime — Last-Write-Wins-Anker für Multi-Device-Sync (1079).
  /**
   * 817h: gesetzt, wenn der Organizer den geteilten Termin gelöscht (`deleted`)
   * oder mich entfernt (`removed`) hat. Statt still zu löschen zeigt der Detail-
   * View den Behalten/Löschen-Banner. Rein lokal; reist nur über den Geräte-Sync.
   */
  revoked?: RevokeState;
  /**
   * 3005t: the series this piece was split from (`splitFrom` of the wire
   * form) — counted per series by {@link seriesInvitationOf}.
   */
  splitFrom?: string;
  /**
   * 3301 (H5c): the own device it came to when that is a further identity (a
   * profile) — RSVP and counter-proposal go back as that identity.
   */
  toDeviceId?: string;
}

/** 3301 (H5c): the own device an invitation came to (a profile's), or null for the page's. */
export function invitationReceiverOf(eventId: string): string | null {
  return askDay<ReceivedInvitation | undefined>("invitations", "get", { eventId })?.toDeviceId ?? null;
}

/**
 * 2944c #2, 3005: an entry already broken in the store (received before the
 * receive check, or so from the own-devices sync) is not shown — without a
 * date or a time it crashed the calendar, a span over its limit froze it. It
 * stays stored; the next write takes only the whole ones, and the sync reads
 * from here, so it travels no further. The check is the core's (`wire`'s
 * field checks); read with a write the full store refused (6912).
 */
export function loadInvitations(): ReceivedInvitation[] {
  return askDay<ReceivedInvitation[]>("invitations", "load", {});
}

export function saveInvitations(invitations: ReceivedInvitation[]) {
  actDay("invitations", "save", { list: invitations });
  notifyChange();
}

/**
 * The merge (1079) keeps the own answer and the banner state (817h), and the
 * organizer of a stored invitation never changes (2944c #1). After „Löschen"
 * or „Behalten" a late invite must not bring the invitation back (817h): a
 * tombstone blocks a NEW entry until it is collected.
 */
export function addInvitation(inv: Omit<ReceivedInvitation, "myStatus" | "receivedAt">): ReceivedInvitation {
  const tombstoned = tombstonedAt(POT_INVITATION, inv.eventId) > 0;
  const { record, saved } = actDay<{ record: ReceivedInvitation; saved: boolean }>("invitations", "add", { inv, tombstoned });
  if (saved) {
    notifyChange();
    // An verknüpfte Geräte verteilen — beide Seiten sollen die Einladung sehen.
    broadcastInvitationAdd(record);
  }
  return record;
}

export function updateRsvp(eventId: string, status: InviteStatus) {
  const now = actDay<string | undefined>("invitations", "rsvp", { eventId, status });
  if (now === undefined) return;
  notifyChange();
  broadcastInvitationStatus(eventId, status, now);
}

/**
 * 3195f: die Serien-Einladung, von der ein ankommender Termin abgetrennt wurde
 * (`splitFrom`) — nur wenn sie hier liegt und ihr GESPEICHERTER Organisator der
 * belegte Absender an der Leitung ist (`peerId`). Dann hat dieser Mensch der
 * Serie schon zugestimmt (oder abgesagt): das Stück braucht keine zweite
 * „Mit dir geteilt"-Abfrage und übernimmt die Antwort. Wer bloß eine fremde
 * Serien-Kennung in `splitFrom` schreibt, trifft hier nichts.
 */
export function seriesInvitationOf(splitFrom: string | undefined, peerId: string | null): ReceivedInvitation | undefined {
  // 3005t: `splitFrom` is the sender's word. Only a series this person really
  // took up counts — answered „zugesagt"/„vielleicht", not pulled back by the
  // organizer — and only for a bounded number of pieces: past that, a piece
  // asks like any invitation. (The consent gate keeps the decline note and the
  // child lock in front of it, `gateIncomingShare` `seriesPiece`.)
  return invAsk<ReceivedInvitation | undefined>("series", { splitFrom, peerId }, (n) => isSenderAccountProven(n.t as string, peerId));
}

/** 3005t: pieces of one series that go in without asking (see {@link seriesInvitationOf}). */
export const MAX_SERIES_PIECES = 30;

/**
 * 1988: answer a received invitation — store the answer AND hand it to the
 * outbox for the organizer, in one move. `updateRsvp` alone only reaches my own
 * devices; an answer written without this left the organizer on „Ausstehend"
 * forever (**P16**). Takes the bare `eventId` (never the display id
 * `invite-<eventId>`). Returns false when no such invitation is stored — then
 * nothing is stored and nothing is sent.
 */
export function answerInvitation(eventId: string, status: CalendarRsvpMessage["status"]): boolean {
  // 4460cj: the way is the core's (`answerWay`) — none, a viewer's answer
  // that stays on my own devices (4115r), or one for the organizer.
  const way = askDay<{ send: boolean; organizer?: string } | null>("invitations", "answerWay", { eventId });
  if (!way) return false;
  updateRsvp(eventId, status);
  if (!way.send) return true;
  // The outbox (`onSendRsvp`, use-calendar-sync-outbox) parks it and sends it.
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("aregoland-send-calendar-rsvp", {
      detail: { eventId, organizerDeviceId: way.organizer, status },
    }));
  }
  return true;
}

export function removeInvitation(eventId: string) {
  actDay("invitations", "remove", { eventId });
  notifyChange();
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
  // 4460cj: the way is the core's (`cancelWay`); the line's proof and the
  // platform's `Date.parse` of the sender's time are handed in.
  const way = invAsk<{ do: "held" } | { do: "refuse" } | { do: "cancel"; origin: RevokeOrigin; at: number }>(
    "cancelWay",
    { eventId: msg.eventId, origin: msg.origin, deletedAt: msg.deletedAt, parsed: Date.parse(msg.deletedAt as string) },
    (n) => isSenderAccountProven(n.t as string, transportPeerId),
  );
  // 2076bf: no invitation here may mean it still waits in the consent queue for
  // „Annehmen" — then the cancellation withdraws it there, and is filed.
  // 4175: or it waits on a child under 12 for the guardian's yes — then it
  // goes there, and the guardian's card with it.
  // 4477adi: or it never came — then the cancellation is filed all the same.
  if (way.do === "held") return heldCalendarInvite(msg.eventId)
    ? withdrawHeldCalendarInvite(msg.eventId, transportPeerId)
    : withdrawHeldShare("calendar", msg.eventId, transportPeerId, msg.origin);
  if (way.do === "refuse") return false;
  return applyRemoteCalendarCancel(msg.eventId, way.origin, way.at);
}

/**
 * Setzt den entscheidungs-offenen Zustand (`revoked`) auf eine Einladung, statt
 * sie zu löschen (817h) — außer bei einer geblockten (3785). Idempotent; synct den Banner-Zustand über
 * `broadcastInvitationAdd` (LWW) auf die eigenen Geräte.
 */
export function applyRemoteCalendarCancel(eventId: string, origin: RevokeOrigin, atMs: number): boolean {
  // 3785: a blocked invitation (privacy shield) has nothing „Behalten" could
  // take over — the cancel removes it (`removed`), with the tombstone against
  // a late invite. Otherwise the banner state, unless it already stands.
  const done = actDay<"none" | "removed" | "same" | { rec: ReceivedInvitation }>("invitations", "cancel", { eventId, origin, at: atMs });
  if (done === "none") return false;
  if (done === "same") return true;
  notifyChange();
  if (done === "removed") broadcastInvitationRemove(eventId);
  else broadcastInvitationAdd(done.rec);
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
  const kept = askDay<{ own?: CalendarEvent } | undefined>("invitations", "keep", { eventId, id: crypto.randomUUID() });
  if (!kept) return;
  if (kept.own) {
    const events = loadCalendarEvents();
    events.push(kept.own);
    saveCalendarEvents(events);
    broadcastEventUpsert(kept.own, "add");
  }
  removeInvitation(eventId);
}

/**
 * „Löschen" auf einem zurückgezogenen Termin (817h): Einladung lokal weg, mit
 * Tombstone (`removeInvitation` → `broadcastInvitationRemove` → `syncRemove`)
 * gegen einen nachzügelnden Invite. Eigene Geräte ziehen still mit.
 */
export function deleteRevokedInvitation(eventId: string): void {
  if (!askDay<boolean>("invitations", "revoked", { eventId })) return;
  removeInvitation(eventId);
}

/**
 * 5373: „Löschen" on many revoked invitations at once — one write of the
 * store, one change event and one write of the deletion notes. One by one,
 * the 25 a minute of 5369 (`partner-half.ts`) wrote the whole store 25 times
 * in a row with every listener behind each: on freund (Windows, 26.11) 22.4M
 * characters of invitations and 2,036 reads of the delivery queue in one
 * minute, the page still for 5.4 s. Only revoked ones go; the rest stays as it
 * stood (the loader's list, as `remove` in the core saves it too).
 */
export function deleteRevokedInvitations(eventIds: readonly string[]): string[] {
  // 4460cj: which go and the one write are the core's (`dropRevoked`).
  const gone = actDay<string[]>("invitations", "dropRevoked", { eventIds });
  if (!gone.length) return [];
  notifyChange();
  broadcastInvitationRemoveMany(gone);
  return gone;
}

/** Convert received invitations to CalendarEvents for display */
export function invitationsToEvents(
  invitations: ReceivedInvitation[],
  /**
   * 1834 (0.1.68): a declined invitation whose answer is still on its way or did
   * not arrive stays visible — its answer line needs a place, and a declined
   * invitation that vanished at the tap is exactly the one nobody ever learns
   * about (**P16**). The caller brings the answer's state.
   */
  keepDeclined: (eventId: string) => boolean = () => false,
): CalendarEvent[] {
  // Privacy-Shield Voll (1179): a blocked invitation shows only its time
  // window, „Geblockt HH:MM–HH:MM" (the core builds it, so month, days and
  // detail view share one path). 2944c #9: series, span and free duration run
  // along. 3005e: an organizer who held his name back is resolved here.
  return invAsk<CalendarEvent[]>("toEvents", { list: invitations }, (n) =>
    n.k === "keep" ? keepDeclined(n.t as string) : resolvePeerLabel(n.t as string));
}

// ── Pending Outbox per Room (offline-tolerantes Senden) ──────────────────────

const PENDING_PREFIX = "aregoland_calendar_pending_";
const pendingKey = localKeyFamily(PENDING_PREFIX, {
  stays: "transport",
  why: "Warteschlange je Leitung für Kalender-Einladungen und -Absagen.",
});

/**
 * Die WIRE-Form selbst, nicht eine zweite Abschrift davon (1645a). Vorher stand
 * hier eine eigene Feld-Liste; sobald das Paket ein Feld dazubekam — die
 * Quittungs-Kennung `_ob` —, hätte sie es still verloren, und der Eintrag in der
 * Warteschlange hätte nicht mehr zu der Quittung gepasst, die zurückkommt.
 */
export interface PendingInvite {
  kind: "invite";
  eventId: string;
  invite: CalendarInviteMessage;
}

export interface PendingInviteCancel {
  kind: "invite_cancel";
  eventId: string;
  cancel: CalendarInviteCancelMessage;
}

export interface PendingRsvp {
  kind: "rsvp";
  eventId: string;
  // Die Wire-Form selbst (wie bei Einladung und Absage, 1645a) — seit 1740
  // trägt sie die Quittungs-Kennung `_ob`, und eine eigene Feld-Liste hier
  // verlöre sie still.
  rsvp: CalendarRsvpMessage;
}

/**
 * 1975: DIE WIRE-FORM SELBST — wie bei Einladung, Absage und Antwort, und aus
 * demselben Grund (1645a). Hier stand bis 1975 eine zweite Feld-Liste; sobald
 * das Paket die Quittungs-Kennung `_ob` dazubekam, hätte sie sie still
 * verloren, und der Eintrag in der Warteschlange passte nicht mehr zu der
 * Quittung, die zurückkommt. Dasselbe gilt für die vier Sorten darunter.
 */
export interface PendingProposal {
  kind: "proposal";
  proposalId: string;
  proposal: CalendarProposalMessage;
}

export interface PendingProposalResponse {
  kind: "proposal_response";
  proposalId: string;
  response: CalendarProposalResponseMessage;
}

// Welle D / 1080b — Konflikt-Gegenvorschlag
export interface PendingEventAlternativeProposal {
  kind: "event_alternative_proposal";
  proposalId: string;
  message: EventAlternativeProposalMessage;
}

/**
 * Quittungs-Buchhaltung, die JEDER Warteschlangen-Eintrag zusätzlich tragen kann
 * (1645a — dieselbe Form wie bei den Aufgaben, **A13**).
 *
 * `ackId` ist die Sende-Ack-Kennung (`_ob`), die der Empfänger im `pkt_ack`
 * zurückechot. NUR Einträge MIT `ackId` sind Outbox-first: sie bleiben liegen,
 * bis die Quittung kommt oder der Deckel greift. Einträge ohne `ackId` gelten
 * wie bisher „gesendet = raus" — das ist der sichere Rückfall, nicht ein
 * vergessener Fall: eine Sorte, die ihre Kennung nicht mitgibt, bekäme sonst
 * eine Warteschlange, die nie leer wird.
 */
interface PendingCalendarMeta {
  ackId?: string;
  attempts?: number;
  /**
   * 1831: Bis wann dieser Eintrag versucht wird — die Frist-Spalte der
   * Zustell-Tür. Nur Einträge MIT Zeile tragen sie: Antwort, Vorschlag,
   * Zeitfenster und Gegenvorschlag gehen nicht durch die Tür
   * ({@link deliveryKindOfPendingCalendar} gibt `null`) und haben darum keine
   * Frist — eine geratene wäre schlimmer als keine (**A17**).
   */
  triesUntil?: number;
}

export type PendingCalendarItem = (
  | PendingInvite
  | PendingInviteCancel
  | PendingRsvp
  | PendingProposal
  | PendingProposalResponse
  | PendingEventAlternativeProposal
) & PendingCalendarMeta;

function pendingItemKey(item: PendingCalendarItem): string {
  return askDay<string>("invitations", "key", { item });
}

/**
 * 1817ag: DIE TERMIN-WARTESCHLANGE LIEGT IM REISENDEN TOPF — dieselbe Form wie
 * bei den Aufgaben (**A13**), und darum in derselben Runde umgezogen.
 *
 * Die Funktionen behalten ihre Form und uebersetzen nur noch: der Aufrufer denkt
 * in Paar-RAEUMEN, der Topf fuehrt je ZIEL-GERAET. Der ganze Speicher zieht um,
 * nicht der Teil, der reisen darf — von den Arten haben zwei eine Zeile in
 * der Zustell-Tabelle, die uebrigen liegen mit im Topf und gehen nie an ein
 * Schwestergeraet.
 */
function calendarOrders(target: string) {
  return loadOrdersOf(target, "calendar");
}

/** The entry an order is, with the account-wide attempts and its deadline. */
function asPendingCalendar(o: object): PendingCalendarItem {
  return askDay<PendingCalendarItem>("invitations", "item", { order: o });
}

/** A fresh receipt id that never repeats — for an entry that brings none. */
function freshReceipt(): string {
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/** The receipts of the stored orders of one entry (`kind` + key). */
function receiptsOf(target: string, kind: PendingCalendarItem["kind"], key: string): string[] {
  return askDay<string[]>("invitations", "match", { orders: calendarOrders(target), kind, key });
}

export function loadCalendarPending(roomId: string): PendingCalendarItem[] {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  return calendarOrders(target).map(asPendingCalendar);
}

export function addCalendarPending(roomId: string, item: PendingCalendarItem) {
  const target = targetOfRoom(roomId);
  if (!target) {
    console.error(`[1817] addCalendarPending: "${roomId}" ist kein Paar-Raum dieses Kontos — nichts vorgemerkt`);
    return;
  }
  // 1834ac Q4: an un-invitation drops that target's still waiting invitation
  // of the same appointment, beside the same entry parked before — else the
  // flush kept resending the invitation and the appointment showed „nicht
  // zugestellt" because of somebody no longer invited (**P16**).
  const park = askDay<{
    drops: string[]; order: Record<string, unknown>; attempts: number; row: DeliveryKind | null;
    receipt: string | null; sending: string | null; first: string | null;
  }>("invitations", "park", { orders: calendarOrders(target), item });
  if (park.drops.length) removeOrders(target, park.drops);
  const receipt = park.receipt ?? freshReceipt();
  // `attempts` am Eintrag bleibt ein gueltiger Weg: der Topf fuehrt den Zaehler,
  // aber wer ihn mitgibt (Umzug, Wiederaufnahme), bekommt ihn auch gezaehlt —
  // sonst faenge ein uebernommener Eintrag beim Deckel von vorn an.
  const parked = enqueueOrder("calendar", park.row, target, receipt, park.order, park.attempts);
  // 1834 (Card 0.89): the sending ledger learns the target and the receipt now
  // on its way — the state of an invitation or an answer is the state of the
  // version that is parked, never of an older one.
  if (parked && park.sending) noteSendingParked(park.sending, target, receipt);
  // 2076: the first invitation to this target is parked once and never again —
  // a change must not overwrite what it remembers (see `firstInvitationSending`).
  if (parked && park.first && readSending(park.first)?.parked[target] === undefined) noteSendingParked(park.first, target, receipt);
}

/**
 * 2076: the first-invitation record learns that this target has the
 * appointment — ANY version of the invitation reaching it means the first one
 * did its job. Returns the pair for the receipt handler to note; `null` when
 * there is nothing to note (no first record for this target, or already noted).
 */
export function firstInvitationReachedBy(eventId: string, target: string): { sending: string; receipt: string } | null {
  const sending = firstInvitationSending(eventId);
  const receipt = askDay<string | null>("invitations", "firstReached", { record: readSending(sending), target });
  return receipt ? { sending, receipt } : null;
}

/**
 * The sending an entry belongs to in the ledger (Card 0.89) — `null` for the
 * sorts that have no surface for their state.
 */
export function sendingOfCalendarItem(item: Pick<PendingCalendarItem, "kind"> & { eventId?: string }): string | null {
  // 2076: an un-invitation and a cancellation share one record — both withdraw
  // this appointment from somebody.
  return askDay<string | null>("invitations", "sending", { item });
}

/**
 * 1831: Setzt die Frist der wartenden Termin-Eintraege eines Raums.
 *
 * Ohne `until` bekommen nur Bestands-Eintraege ihre Frist (**S15**), und zwar
 * aus ihrer Zeile — wer keine hat, bekommt hier auch keine. Mit `until` werden
 * ALLE Auftraege dieses Ziels darauf heruntergezogen und nie darueber hinaus
 * (`Math.min`), auch die ohne Zeile: das ist der Weg einer Sperre, und ein Nein
 * gilt fuer alles, was zu diesem Raum wartet (**S2**). Der Unterschied zwischen
 * den beiden Zweigen steht hier, weil er vorher falsch dastand (gemessen, 1874c).
 */
export function setCalendarPendingDeadlines(roomId: string, until?: number): void {
  const target = targetOfRoom(roomId);
  if (target) setOrderDeadlines(target, until);
}

/**
 * 1831: Beendet das Versuchen fuer GENAU EINEN wartenden Termin-Eintrag.
 *
 * Das ist der Weg des Deckels: er gilt je Eintrag, nicht je Raum — ein Termin,
 * dessen Gegenseite achtmal nicht quittiert hat, sagt nichts ueber den Termin
 * daneben.
 */
export function endCalendarPendingTrying(
  roomId: string,
  kind: PendingCalendarItem["kind"],
  key: string,
  until: number = Date.now(),
): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  for (const receipt of receiptsOf(target, kind, key)) setOrderDeadlines(target, until, receipt);
}

/** Clear the queue entries of kinds that no longer exist (3300g) for this room's target. */
function dropFormerSlotEntries(roomId: string): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  const weg = askDay<string[]>("invitations", "former", { orders: calendarOrders(target) });
  if (weg.length) removeOrders(target, weg);
}

export function removeCalendarPending(
  roomId: string,
  kind: PendingCalendarItem["kind"],
  key: string,
) {
  const target = targetOfRoom(roomId);
  if (!target) return;
  const weg = receiptsOf(target, kind, key);
  if (weg.length) removeOrders(target, weg);
}

/**
 * Die alte, geraete-lokale Termin-Warteschlange in den Topf heben — einmal, beim
 * Start. Was sich nicht zuordnen laesst, bleibt liegen statt still verworfen.
 */
export function migrateLegacyCalendarQueue(): number {
  // The queue's rules are the core's: before the cards module stands the
  // move waits for it (and counts nothing now).
  if (!cardsReady()) {
    void whenCards().then(() => migrateLegacyCalendarQueue()).catch((err: unknown) => console.warn("[1817] calendar queue move failed", err));
    return 0;
  }
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k?.startsWith(PENDING_PREFIX)) keys.push(k);
  }
  let moved = 0;
  for (const key of keys) {
    const roomId = key.slice(PENDING_PREFIX.length);
    const target = targetOfRoom(roomId);
    if (!target) continue;
    // 4460ct: which entries move, the runs noted on top and the deadline are
    // the core's (`legacy`); the park, the counter and the deadline stay the
    // queue's doors.
    for (const e of askDay<Array<{ item: PendingCalendarItem; notes: number; until: number | null }>>("invitations", "legacy", { text: localStorage.getItem(key) ?? "[]" })) {
      addCalendarPending(roomId, e.item);
      // 1831t: Zähler UND Frist ziehen mit — ein Umzug ist kein neuer Versand.
      // Neu gestempelt wird nur, was ein MENSCH neu abschickt (erneut senden,
      // eine Bearbeitung); kein Umbau von uns verlängert eine laufende Frist.
      // Sonst hiesse die öffentliche Zusage „sieben Tage, plus sieben bei jedem
      // Umbau" (**R6**, **P16**), und der Eintrag verlöre seinen ehrlichen
      // Anfang, den er kennt, an eine frische Annahme.
      if (e.notes > 0 || e.until !== null) {
        const neu = receiptsOf(target, e.item.kind, pendingItemKey(e.item))[0];
        if (neu) {
          for (let n = 0; n < e.notes; n++) noteAttempt(target, neu);
          // Derselbe Setzer wie überall, und er zieht nur HERUNTER, nie darüber
          // hinaus (`Math.min`): ein mitgezogener Eintrag wartet nie länger als
          // vorher. Ein Bestands-Eintrag ohne Frist bekommt seine ab jetzt —
          // dort gibt es nichts mitzunehmen (**S15**).
          if (e.until !== null) setOrderDeadlines(target, e.until, neu);
        }
      }
      moved++;
    }
    localStorage.removeItem(key);
  }
  return moved;
}

export function listPendingRooms(): string[] {
  return roomsWithOrdersOf("calendar");
}


// ── 1645a: Quittungs-Deckung für die Termin-Warteschlange ────────────────────
//
// DIESELBE FORM WIE BEI DEN AUFGABEN (**A13**). Der Termin-Zweig stand daneben
// und war in drei Feldern anders: eingereiht wurde erst NACH einem Fehlschlag,
// geräumt hat der eigene Sende-Erfolg, und eine Sende-Historie gab es nicht.
// `send()` gibt aber `true` zurück, sobald der Datenkanal die Bytes angenommen
// hat — nicht, wenn die Gegenseite sie hat. Zuckte die Leitung danach, war der
// Termin weg, und der Absender sah ein Ja (**P16**).


/**
 * Entfernt die per `pkt_ack` quittierten Einträge (Abgleich über die
 * `ackId`/`_ob`) und räumt im selben Zug ihre Sende-Historie — die Gegenseite
 * hat das Paket verarbeitet, es wird nie wieder nachgeliefert.
 */
export function removeCalendarPendingByAckIds(
  roomId: string,
  ackIds: string[],
): Array<{ target: string; receipt: string; item: PendingCalendarItem }> {
  const target = targetOfRoom(roomId);
  if (!target) return [];
  const weg = askDay<{ receipts: string[]; forget: Array<[string, string]> }>("invitations", "byAck", { orders: calendarOrders(target), ackIds });
  if (weg.receipts.length === 0) return [];
  for (const [hist, key] of weg.forget) forgetContactSend(roomId, hist, key);
  // What was REALLY removed — the receipt handler notes exactly these as
  // reached (Card 0.89), not what the acknowledgement merely named.
  return removeOrders(target, weg.receipts).map((o) => ({
    target: o.target,
    receipt: o.receipt,
    item: o.order as unknown as PendingCalendarItem,
  }));
}

/**
 * 1816 (Card 0.69): die Zeile der Zustell-Tür, unter der ein wartender
 * Termin-Eintrag hinausging — oder `null` für eine Sendung ohne Zeile.
 *
 * Erschöpfend über alle Eintrags-Arten, dieselbe Form wie bei den Aufgaben
 * (`deliveryKindOfPendingTask`, **A13**): eine neue Art übersetzt erst, wenn sie
 * hier eingeordnet ist. Ob gefragt wird, sagt danach die Spalte `ask` der Zeile.
 *
 * 1874: JEDE ART HAT JETZT EINE ZEILE, und `null` gibt es hier nicht mehr. Die
 * sechs Neben-Sorten gehen weiterhin nicht durch die Zustell-Tür — ihr Transport
 * bleibt beim Feature —, aber ihre Zeile trägt die Frist, und die holt sich der
 * Topf beim Vormerken über genau diese Zuordnung. Ohne sie stand dort nichts,
 * und das hieß: das Versuchen endete nie.
 *
 * Der Rückgabe-Typ bleibt `| null`, weil die Aufrufer ihn tragen und weil eine
 * neue Art hier durchaus wieder ohne Zeile beginnen kann (**A17**).
 */
export function deliveryKindOfPendingCalendar(kind: PendingCalendarItem["kind"]): DeliveryKind | null {
  return askDay<DeliveryKind | null>("invitations", "row", { kind });
}

// Die Termin-Warteschlange als Quelle der Nachfrage — nur Einträge mit
// Quittungs-Kennung, wie bei den Aufgaben.
// Before the cards module stands it names nothing (the ask comes again with
// the next resend).
registerAskSource("calendar", (roomId) => {
  const target = cardsReady() ? targetOfRoom(roomId) : null;
  if (!target) return [];
  return askDay<Array<{ kind: DeliveryKind | null; id: string }>>("invitations", "askItems", { orders: calendarOrders(target) });
});

/**
 * Zählt einen ERFOLGREICHEN Sende-Durchlauf OHNE Quittung für einen
 * Outbox-first-Eintrag und gibt den neuen Stand zurück (0, wenn nicht gefunden).
 * Am Deckel seiner Zeile (`expiry.quietAfter`) beendet der Flush das Versuchen
 * ({@link endCalendarPendingTrying}) — eine still schluckende Gegenseite
 * (Alt-Client, der `_ob` gar nicht kennt) schickte sonst ewig weiter. Der
 * Eintrag selbst bleibt seit 1831 liegen.
 */
export function bumpCalendarPendingAttempts(
  roomId: string,
  kind: PendingCalendarItem["kind"],
  key: string,
): number {
  const target = targetOfRoom(roomId);
  if (!target) return 0;
  // 1817: kontoweit — jedes Geraet schreibt nur sein eigenes Fach, gezaehlt wird
  // die Summe. So geht beim gleichzeitigen Zustellen kein Versuch verloren.
  const receipt = receiptsOf(target, kind, key)[0];
  return receipt ? noteAttempt(target, receipt) : 0;
}

type ShieldFields = Pick<CalendarEvent, "shielded" | "shieldedRecipients">;

/**
 * An appointment from BEFORE 1389 whose invitation was never sent: shielded,
 * but without a release list.
 *
 * Until 1389 „Privat" withheld the DELIVERY — an appointment in this state has
 * invitees and never reached a single one of them, while the detail view said
 * „Ausstehend" beside every name. The switch regulates the CONTENT now, so the
 * form can no longer produce this state; what already stands in it stays put
 * (**S15**): it was created in the belief that nothing goes out, so it does not
 * fly off by itself. A fresh save is what sends it, and that is the sentence
 * the detail view puts where „Ausstehend" stood (**P14**).
 */
export function shieldWithheldDelivery(ev: ShieldFields): boolean {
  return askDay<boolean>("invitations", "withheld", { ev: { shielded: ev.shielded, shieldedRecipients: ev.shieldedRecipients } });
}

/**
 * Whom an appointment's invitation goes to when it is saved — the ONE place
 * that decides it, for both save paths in `CalendarScreen`.
 *
 * Whoever is invited gets the appointment. The shield decides per recipient
 * what travels WITH it (`buildCalendarInviteMessage`: full invitation or the
 * bare time window), never whether it travels at all — the only exception is
 * the stock case above, and it is asked here so that no save path can forget
 * it. It stood twice in the screen before, and both copies read the Lite state
 * as „send nothing"; that is how a group appointment with a child on it
 * reached nobody (1389).
 */
export function inviteTargets(ev: ShieldFields & Pick<CalendarEvent, "invitees" | "viewers">, myDeviceId: string): string[] {
  // 4115r: the viewers of a group entry get it too — view-only, said per
  // recipient by `buildCalendarInviteMessage`; an invited viewer stays an
  // invitee (compared per person, S13).
  return invAsk<string[]>("targets", { ev, me: myDeviceId }, sameAccountAnswer());
}

/**
 * The devices that get a cancel when an event's invitees change: every id of a
 * person who is no longer invited under ANY of their devices.
 *
 * Compared per person, because the invitation and its cancel both reach the
 * person's proven devices. A device-exact diff would cancel a person who is
 * still invited under a sibling id — and that cancel lands on the very devices
 * the invitation just reached.
 */
export function uninvitedPersons(before: readonly string[], after: readonly string[], myDeviceId?: string): string[] {
  return invAsk<string[]>("uninvited", { before, after, me: myDeviceId }, sameAccountAnswer());
}

/**
 * Card 4's delivery index answers `same` — whether two device ids are one
 * person (proof mode only, **S13**). Built once per question.
 */
function sameAccountAnswer(): (n: InvitationNeed) => boolean {
  let index: ReturnType<typeof buildDeliveryIndex> | null = null;
  return (n) => {
    index ??= buildDeliveryIndex();
    const [a, b] = n.t as [string, string];
    return index.sameAccount(a, b);
  };
}

/**
 * Die Wire-Form einer Termin-Einladung für EINEN Empfänger — die eine Stelle,
 * die entscheidet, WAS beim Eingeladenen ankommt.
 *
 * Sie steht hier und nicht im Sende-Hook, weil der Delta-Nachlieferer dieselbe
 * Form braucht: er rekonstruiert das Paket aus dem aktuellen Termin-Stand. Zwei
 * Bauplätze für dasselbe Paket liefen auseinander, sobald jemand einen anfasst —
 * und der Privacy-Shield (1179) ist genau die Stelle, an der ein Auseinanderlaufen
 * teuer wäre: die eine Fassung gäbe Titel und Ort preis, die andere nicht.
 *
 * Privacy-Shield Voll (1179): `shielded` + gesetzte `shieldedRecipients`
 * entscheiden je Empfänger über Voll-Invite oder blocked-only (kein Titel, kein
 * Ort, keine Notiz — nur das Zeitfenster). `shielded` OHNE `shieldedRecipients`
 * ist seit 1389 nur noch Bestand (`shieldWithheldDelivery`) — der aufrufende
 * Pfad hält den zurück, statt ihn ungefragt loszuschicken.
 */
export function buildCalendarInviteMessage(
  ev: CalendarEvent,
  recipientDeviceId: string,
  organizerName: ShareableName,
  myDeviceId: string,
): CalendarInviteMessage {
  // Privacy-Shield Voll (1179): the release list names PEOPLE by one of their
  // devices; a sibling device of a listed person gets the full invitation too
  // (proof mode only, **S13**). Outside it: the bare time window. The whole
  // time window travels in both forms (2944c #9, 3196), and the series a
  // piece was split from (3195f).
  // 3005e: my name only to an invitee who may see my „Persönliche Daten".
  const name = ownNameTo(organizerName, [recipientDeviceId], ev.organizerDeviceId ?? myDeviceId);
  return invAsk<CalendarInviteMessage>("message", { ev, to: recipientDeviceId, me: myDeviceId, name }, sameAccountAnswer());
}

/**
 * Reicht die wartenden Termin-Pakete EINES Rooms in Reihenfolge nach — die EINE
 * Flush-Kette für den Reconnect-Flush (`use-p2p-handlers`) UND den
 * Mount-Durchgang (`use-calendar-sync-outbox`).
 *
 * ES WAREN ZWEI KETTEN, UND SIE WAREN VERSCHIEDEN: der Mount-Durchgang kannte
 * `slot_request`/`slot_response` (Terminanfragen, seit 3300g fort), der Reconnect-Flush nicht. Ein solcher Eintrag
 * am Anfang der Warteschlange blieb dort auf `ok = false` stehen und blockierte
 * beim Wiederverbinden den ganzen Room — dieselbe Divergenz, die bei den
 * Aufgaben schon einmal aufgeräumt wurde (**A13**). Der `never`-Wächter unten
 * macht die nächste zum Übersetzungs-Fehler statt zur klemmenden Warteschlange.
 *
 * `break` bei der ersten Nicht-Zustellung ist Absicht (FIFO je Room): ein später
 * eingereihtes Paket darf ein früheres nicht überholen — sonst käme eine Absage
 * vor der Einladung an, die sie absagt.
 */
export async function flushCalendarPendingQueue(manager: P2PManager, roomId: string): Promise<void> {
  // 2944c #12: HÖCHSTENS EIN LAUF JE RAUM — der Riegel steht hier und nicht
  // beim Aufrufer. Der Mount-Durchgang (`use-calendar-sync-outbox`) rief diese
  // Kette am Riegel des Wiederverbindens (`flushingRooms`) vorbei; liefen beide
  // zugleich, ging jedes Paket doppelt hinaus und der Deckel-Zähler
  // (`bumpCalendarPendingAttempts`) zählte doppelt.
  // 6863: a trigger during a run asks for ONE more run after it (the rule of
  // `room-chain-guard.ts`) — dropped, its entry waited for the next new line.
  if (flushingCalendarRooms.has(roomId)) { flushingCalendarRooms.set(roomId, true); return; }
  try {
    do {
      flushingCalendarRooms.set(roomId, false);
      await flushCalendarPendingQueueOnce(manager, roomId);
    } while (flushingCalendarRooms.get(roomId) === true && manager.isConnected(roomId));
  } finally {
    flushingCalendarRooms.delete(roomId);
  }
}

/** Räume, deren Termin-Warteschlange gerade abgearbeitet wird (2944c #12); `true` = a trigger came meanwhile (6863). */
const flushingCalendarRooms = new Map<string, boolean>();

/** What the flush does with one entry (the core's `step`). */
type FlushStep =
  | { do: "former" }
  | { do: "ended"; hist: string | null; key: string }
  | { do: "stop" }
  | { do: "send"; way: "invite" | "cancel" | "rsvp" | "proposal" | "response" | "alternative"; row: DeliveryKind; key: string; msg: unknown; receipt: string | null };

async function flushCalendarPendingQueueOnce(manager: P2PManager, roomId: string): Promise<void> {
  // 1816: erst fragen, dann nachsenden (Card 0.69) — dieselbe Stelle wie im
  // Aufgaben-Flush, aus demselben Grund: zwei Aufrufer, EINE Frage darin.
  await askBeforeResend(manager, roomId);
  // The queue's rules are the core's; a flush started before the cards
  // module stands waits for it.
  if (!cardsReady()) await whenCards();
  const target = targetOfRoom(roomId);
  if (!target) return;
  // 1831: Bestands-Einträge bekommen ihre Frist, bevor der Lauf sie ansieht
  // (**S15**) — danach trägt jeder Eintrag mit Zeile eine.
  setCalendarPendingDeadlines(roomId);
  const acks = manager.peerSupportsPlanAck(roomId);
  for (const order of calendarOrders(target)) {
    const item = asPendingCalendar(order);
    // WIEDERHOLUNG, keine neue Ziel-Entscheidung: was hier liegt, hat die
    // Zustell-Tür vorgemerkt; dieser Lauf schickt es noch einmal los. The
    // order is the resend door's (core `transport/delivery/resend.rs`
    // `Resender::gate`): trying ended → may I deliver → the brake → the
    // spacing → send.
    const step = askDay<FlushStep>("invitations", "step", { item, acks });
    // 3300g: an appointment request an older version parked goes without a
    // send — the feature is gone, and a stuck first entry would block the room.
    if (step.do === "former") {
      dropFormerSlotEntries(roomId);
      continue;
    }
    // 1831: Ist das Versuchen vorbei, wird nicht mehr gesendet — und der
    // Eintrag bleibt trotzdem liegen: er steht beim Absender als „nicht
    // zugestellt" und kann erneut gesendet werden (**P16**). `continue` statt
    // `break`, weil ein abgelaufener Eintrag die FIFO-Kette sonst für immer
    // verstopfte; was nie ankam, kann auch nichts überholen. Der
    // Delta-Nachlieferer liest aus der Sende-Historie, nicht aus dieser
    // Warteschlange — ohne die Zeile darunter schickte er weiter (1801t §6).
    if (step.do === "ended") {
      if (step.hist) forgetContactSend(roomId, step.hist, step.key);
      continue;
    }
    // A kind this version does not know: the room's chain stops here (FIFO).
    if (step.do === "stop") break;
    // 3642au item 1: RECOGNITION BEFORE DELIVERY (1817k) and THE BRAKE (1817f),
    // as every queue of the pot asks them. An order another own device made
    // is delivered here only to a target that can attribute this device —
    // else the recipient sees a stranger; „no" means it stays with its
    // creator. And when another own device just tried, this one sits the
    // round out. Skipped is not lost: the next run takes it again.
    if (!mayIDeliver(order, acks)) continue;
    if (!takeBrakeTurn(order)) continue;
    // 3642au item 3: every kind goes through the resend door, which holds the
    // spacing (2148b — 15 s, doubling per unacknowledged run, at most 5 min),
    // notes the send and reports it to the probe (1825d). The four kinds with
    // their transport at the feature (1874) have no Ausweis way: their
    // callback ignores the room it gets (`RESEND_WAYS_WITHOUT_ROW`). The spacing
    // waits only for a receipt FROM THIS PEER (`receiptIdToward`); one its own
    // send success clears (an older peer, **S15**) has nothing to space.
    const resend = { kind: step.row, roomId, receipt: step.receipt, unackedBefore: item.attempts ?? 0, via: "queue" } as const;
    let ok: boolean | "not-due";
    switch (step.way) {
      case "invite":
        ok = await resendFromQueue(resend, (raum) => manager.sendCalendarInvite(raum, step.msg as CalendarInviteMessage));
        break;
      case "cancel":
        ok = await resendFromQueue(resend, (raum) => manager.sendCalendarInviteCancel(raum, step.msg as CalendarInviteCancelMessage));
        break;
      case "rsvp":
        ok = await resendFromQueue(resend, () => manager.sendCalendarRsvp(roomId, step.msg as CalendarRsvpMessage));
        break;
      case "proposal":
        ok = await resendFromQueue(resend, () => manager.sendCalendarProposal(roomId, step.msg as CalendarProposalMessage));
        break;
      case "response":
        ok = await resendFromQueue(resend, () => manager.sendCalendarProposalResponse(roomId, step.msg as CalendarProposalResponseMessage));
        break;
      case "alternative":
        ok = await resendFromQueue(resend, () => manager.sendEventAlternativeProposal(roomId, step.msg as EventAlternativeProposalMessage));
        break;
      default: {
        // Übersetzungs-Wächter: eine neue Sorte MUSS hier verdrahtet werden.
        const _exhaustive: never = step.way;
        void _exhaustive;
        ok = false;
      }
    }
    // Sent a moment ago and waiting for its receipt: not again yet. It already
    // went out once, so nothing behind it overtakes it — `continue`.
    // (4460ct, as 4460au for the tasks: the loop's own control — next entry or
    // stop the room — stays here with the sends; what clears an entry is the
    // core's `after`, the cap its `capped`.)
    if (ok === "not-due") continue;
    if (!ok) break;
    // 1975: WAS DEN EINTRAG RÄUMT, WIRD JE ZIEL UND BEI JEDEM DURCHLAUF NEU
    // GELESEN (`ack-if-acknowledged`): gegen eine Gegenseite von vor 1975 räumt
    // der eigene Sende-Erfolg wie bisher (`remove`) — der Rückfall, der eine
    // alte Gegenseite ganz lässt, keine vergessene Stelle. Sonst räumt die
    // Empfangs-Quittung (Outbox-first, 1645a), und hier zählt nur der Lauf.
    if (askDay<"bump" | "remove">("invitations", "after", { item, acks }) === "remove") {
      removeCalendarPending(roomId, item.kind, step.key);
      continue;
    }
    // 1831: AM DECKEL FLIEGT NICHTS MEHR RAUS. Er beendet das Versuchen, wie
    // die Frist es tut, und der Eintrag bleibt beim Absender liegen (**P16**).
    const n = bumpCalendarPendingAttempts(roomId, item.kind, step.key);
    const cap = askDay<{ end: boolean; hist?: string | null }>("invitations", "capped", { item, n });
    if (cap.end) {
      endCalendarPendingTrying(roomId, item.kind, step.key);
      if (cap.hist) forgetContactSend(roomId, cap.hist, step.key);
    }
  }
}

/**
 * 1645a: der Delta-Nachlieferer der Termin-Einladung — die zweite Hälfte von
 * „Nachlieferer beim Wiedersehen".
 *
 * Die Warteschlange ist die erste (sie hält das Paket, bis die Quittung kommt);
 * dieser hier antwortet auf „was kam seit X?" und rekonstruiert die Einladung
 * aus dem AKTUELLEN Termin-Stand statt aus einem alten Schnappschuss. Er greift
 * also auch dann noch, wenn der Warteschlangen-Eintrag am Deckel verloren ging.
 *
 * Die ABSAGE bekommt bewusst keinen: nach dem Löschen fehlt der Termin, aus dem
 * sich das Paket bauen ließe. Sie bleibt über die quittungs-gehaltene
 * Warteschlange gedeckt — genau die Begründung, mit der auch der
 * Aufgaben-Rückzug ohne Rebuilder dasteht, nur steht sie hier an der Sorte und
 * nicht als Prosa neben zwei Fällen.
 */
export function registerCalendarContactRebuilders(manager: P2PManager): void {
  registerContactRebuilder("calendar_invite", async (roomId, domKey, peerDeviceId): Promise<RebuildResult> => {
    // 3301 (H5c): as the own identity of this pair room (a profile's room: the profile).
    const me = ownIdentityForRoom(roomId);
    if (!me) return "failed";
    // 3897a: the own appointments come from the core's cards module.
    await whenCards();
    // (4460ct: whether it is gone is the core's — the shield's stock case and
    // whether the peer is still involved; the packet's freshness is the
    // sending ledger's, as for the tasks.)
    const ev = loadCalendarEvents().find((e) => e.id === domKey);
    if (!ev) return "gone";
    // Bestand aus der Zeit, in der „Privat" die Zustellung zurückhielt (1389):
    // was nie hinausging, geht auch hier nicht von selbst hinaus (**S15**).
    if (shieldWithheldDelivery(ev)) return "gone";
    if (!peerStillInvolved(ev.invitees, peerDeviceId)) return "gone";
    const key = packetKey(roomId, "calendar_invite", domKey);
    if (wasRecentlySent(key)) return "sent";
    // Nachlieferung durch die Nachsende-Tür (1825d). Ohne Quittungs-Kennung:
    // der Nachlieferer baut das Paket frisch und trägt kein `_ob`.
    const ok = await resendFromQueue({ kind: "calendar", roomId, receipt: null, unackedBefore: null, via: "delta" }, (raum) => manager.sendCalendarInvite(
      raum,
      // 1187: derselbe Name wie im Sende-Weg — eigener Name, sonst AL-ID.
      buildCalendarInviteMessage(ev, peerDeviceId, ownShareableNameAs(me.deviceId), me.deviceId),
    ));
    if (ok) markPacketSent(key);
    return ok ? "sent" : "failed";
  });
}
