/**
 * Calendar Invitations — localStorage-based storage for received invitations.
 * Integrates with CalendarScreen to show invited events and manage RSVP.
 */

import type { ShareableName } from "@/app/lib/shareable-name";
import type { CalendarEvent, InviteStatus, RevokeState, RevokeOrigin } from "@/app/types";
import {
  broadcastInvitationAdd,
  broadcastInvitationStatus,
  broadcastInvitationRemove,
  broadcastEventUpsert,
  POT_INVITATION,
} from "@/app/lib/calendar-sync";
import { loadCalendarEvents, saveCalendarEvents } from "@/app/lib/calendar-events-store";
import { whenCards } from "@/app/lib/core/app-core";
import { tombstonedAt } from "@/app/lib/device-sync-tombstones";
import { isSenderAccountProven, peerStillInvolved } from "@/app/lib/task-invitations";
import { buildDeliveryIndex } from "@/app/lib/delivery-targets";
import { ownShareableNameAs, resolvePeerLabel } from "@/app/lib/app-helpers";
import { ownNameTo } from "@/app/lib/own-name-gate";
import { ownIdentityForRoom } from "@/app/lib/identities/haus-identity";
import { writeLocal, localKey, localKeyFamily } from "@/app/lib/local-store";
import {
  enqueueOrder, loadOrdersOf, noteAttempt, removeOrders, roomsWithOrdersOf,
  setOrderDeadlines, targetOfRoom,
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
import { noteDoorSend, resendNotDue } from "@/app/lib/resend-spacing";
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
import { quietAfterFor, receiptIdToward, tryingEnded, type DeliveryKind } from "@/app/lib/delivery-pipeline";
import { answerSending, firstInvitationSending, invitationSending, noteSendingParked, readSending, withdrawalSending } from "@/app/lib/sending-ledger";
import { withdrawHeldShare } from "@/app/lib/share-consent";
import { isHm, isSpanWithinLimit, isWireId, isYmd } from "@/app/lib/day-wire-guard";

const INVITATIONS_KEY = localKey("aregoland_calendar_invitations", { travels: "pot", pot: "cal_invitation" });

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
  return loadInvitations().find((i) => i.eventId === eventId)?.toDeviceId ?? null;
}

export function loadInvitations(): ReceivedInvitation[] {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(INVITATIONS_KEY) ?? "[]");
    // 2944c #2: ein Eintrag, der schon kaputt im Speicher liegt (vor der
    // Eingangs-Prüfung empfangen oder so vom Geräte-Sync gekommen), wird nicht
    // gezeigt — ohne Datum oder Uhrzeit brachte er den Kalender zum Absturz.
    // Liegen bleibt er; der nächste Schreib-Lauf nimmt nur die heilen mit.
    return Array.isArray(raw) ? raw.filter(isRenderableInvitation) : [];
  } catch { return []; }
}

function isRenderableInvitation(i: unknown): i is ReceivedInvitation {
  const r = i as Partial<ReceivedInvitation> | null;
  return !!r && typeof r === "object"
    && isWireId(r.eventId) && isWireId(r.organizerDeviceId)
    && isYmd(r.date) && isHm(r.startTime)
    && (r.title === undefined || typeof r.title === "string")
    && (r.organizerName === undefined || typeof r.organizerName === "string")
    // 3005: der Geräte-Sync legt eine Einladung ohne die Eingangs-Prüfung ab
    // (`internalSaveInvitation`) — eine Spanne über ihre Grenze (Bestand von
    // vor der Prüfung) legte sonst auch hier den Kalender still. Weil der Sync
    // aus `loadInvitations` liest, reist sie auch nicht weiter.
    && isSpanWithinLimit(r.date, r.endDate, r.rrule);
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
    // 2944c #1: der Organisator einer schon liegenden Einladung wechselt nie.
    // Ein Mit-Eingeladener konnte sonst mit derselben Kennung die Einladung
    // umschreiben und die Antwort an ein Gerät seiner Wahl lenken. Der
    // Empfangs-Weg prüft das schon an der Leitung; hier steht es ein zweites Mal,
    // damit kein anderer Aufrufer es aufmacht.
    record.organizerDeviceId = invitations[existing].organizerDeviceId;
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

/**
 * 3195f: die Serien-Einladung, von der ein ankommender Termin abgetrennt wurde
 * (`splitFrom`) — nur wenn sie hier liegt und ihr GESPEICHERTER Organisator der
 * belegte Absender an der Leitung ist (`peerId`). Dann hat dieser Mensch der
 * Serie schon zugestimmt (oder abgesagt): das Stück braucht keine zweite
 * „Mit dir geteilt"-Abfrage und übernimmt die Antwort. Wer bloß eine fremde
 * Serien-Kennung in `splitFrom` schreibt, trifft hier nichts.
 */
export function seriesInvitationOf(splitFrom: string | undefined, peerId: string | null): ReceivedInvitation | undefined {
  if (!splitFrom || !peerId) return undefined;
  const all = loadInvitations();
  const series = all.find(
    (i) => i.eventId === splitFrom && isSenderAccountProven(i.organizerDeviceId, peerId),
  );
  // 3005t: `splitFrom` is the sender's word. Only a series this person really
  // took up counts — answered „zugesagt"/„vielleicht", not pulled back by the
  // organizer — and only for a bounded number of pieces: past that, a piece
  // asks like any invitation. (The consent gate keeps the decline note and the
  // child lock in front of it, `gateIncomingShare` `seriesPiece`.)
  if (!series || series.revoked) return undefined;
  if (series.myStatus !== "accepted" && series.myStatus !== "maybe") return undefined;
  const pieces = all.filter((i) => i.splitFrom === series.eventId).length;
  return pieces < MAX_SERIES_PIECES ? series : undefined;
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
  const inv = loadInvitations().find((i) => i.eventId === eventId);
  if (!inv) return false;
  updateRsvp(eventId, status);
  // The outbox (`onSendRsvp`, use-calendar-sync-outbox) parks it and sends it.
  if (typeof window !== "undefined") {
    window.dispatchEvent(new CustomEvent("aregoland-send-calendar-rsvp", {
      detail: { eventId, organizerDeviceId: inv.organizerDeviceId, status },
    }));
  }
  return true;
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
  // 2076bf: no invitation here may mean it still waits in the consent queue for
  // „Annehmen" — then the cancellation withdraws it there, and is filed.
  if (!inv) return withdrawHeldShare("calendar", msg.eventId, transportPeerId);
  if (!isSenderAccountProven(inv.organizerDeviceId, transportPeerId)) return false;
  const at = (msg.deletedAt && Date.parse(msg.deletedAt)) || Date.now();
  return applyRemoteCalendarCancel(msg.eventId, msg.origin ?? "deleted", at);
}

/**
 * Setzt den entscheidungs-offenen Zustand (`revoked`) auf eine Einladung, statt
 * sie zu löschen (817h) — außer bei einer geblockten (3785). Idempotent; synct den Banner-Zustand über
 * `broadcastInvitationAdd` (LWW) auf die eigenen Geräte.
 */
export function applyRemoteCalendarCancel(eventId: string, origin: RevokeOrigin, atMs: number): boolean {
  const invitations = loadInvitations();
  const idx = invitations.findIndex((i) => i.eventId === eventId);
  if (idx < 0) return false;
  // 3785: a blocked invitation (privacy shield) has nothing „Behalten" could
  // take over — the question would only leave the bare „Geblockt" window
  // standing in the calendar and in the conflicts. The cancel removes it, with
  // the tombstone against a late invite.
  if (invitations[idx].blocked) {
    removeInvitation(eventId);
    return true;
  }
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
  return invitations
    .filter((inv) => inv.myStatus !== "declined" || keepDeclined(inv.eventId))
    .map((inv) => {
      // Privacy-Shield Voll (1179) — blocked-only Variante: kein Title/Ort/Note,
      // nur Zeitfenster sichtbar. Label „Geblockt HH:MM–HH:MM" wird hier zusammen-
      // gebaut, damit MonthView/DaysView/Detail-View denselben Render-Pfad nutzen.
      // 2944c #9: Serie, Spanne und freie Dauer laufen mit — der Kalender
      // entfaltet die Einladung damit wie einen eigenen Termin.
      const span = {
        ...(inv.rrule ? { rrule: inv.rrule } : {}),
        ...(inv.exdates?.length ? { exdates: inv.exdates } : {}),
        ...(inv.skipDays?.length ? { skipDays: inv.skipDays } : {}),
        ...(inv.endDate ? { endDate: inv.endDate } : {}),
        ...(inv.spanMode ? { spanMode: inv.spanMode } : {}),
        ...(inv.customDurationMinutes ? { customDurationMinutes: inv.customDurationMinutes } : {}),
      };
      if (inv.blocked) {
        return {
          ...span,
          id: `invite-${inv.eventId}`,
          title: buildBlockedLabel(inv.startTime, inv.duration, inv.customDurationMinutes),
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
        ...span,
        id: `invite-${inv.eventId}`,
        title: `📩 ${inv.title}`,
        date: inv.date,
        startTime: inv.startTime,
        duration: inv.duration,
        reminder: "none" as const,
        color: "purple",
        address: inv.address,
        // 3005e: an organizer who held his name back is resolved here.
        note: `${inv.organizerName || resolvePeerLabel(inv.organizerDeviceId)}${inv.note ? ` — ${inv.note}` : ""}`,
        organizerDeviceId: inv.organizerDeviceId,
        revoked: inv.revoked,
      };
    });
}

/**
 * Privacy-Shield Voll (1179) — Label „Geblockt HH:MM–HH:MM" für blocked-only
 * Invitations. Bei `allday` ohne Zeitfenster. Bei `custom` die mitgereiste
 * `customDurationMinutes` (2944c #9 — sie IST das Zeitfenster, das die
 * Geblockt-Variante zeigt); fehlt sie (Absender von vor 2944), 60 min.
 */
function buildBlockedLabel(startTime: string, duration: CalendarEvent["duration"], customMinutes?: number): string {
  if (duration === "allday") return "Geblockt";
  const minutes =
    duration === "15min" ? 15 :
    duration === "30min" ? 30 :
    duration === "1h" ? 60 :
    duration === "2h" ? 120 :
    (customMinutes && customMinutes > 0 ? customMinutes : 60);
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

/**
 * The kinds the appointment requests parked here until 3300g (5.33). None is
 * written any more; an entry an older version left in the queue is cleared by
 * the flush, never sent.
 */
const FORMER_SLOT_KINDS: ReadonlySet<string> = new Set(["slot_request", "slot_response", "slot_withdraw"]);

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
  if (item.kind === "invite" || item.kind === "rsvp" || item.kind === "invite_cancel") return item.eventId;
  if (item.kind === "proposal" || item.kind === "proposal_response") return item.proposalId;
  return item.proposalId;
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

function asPendingCalendar(o: { order: Record<string, unknown>; triesUntil?: number; attemptsBy: Record<string, number> }): PendingCalendarItem {
  const item = { ...(o.order as unknown as PendingCalendarItem) };
  const n = Object.values(o.attemptsBy ?? {}).reduce((a, b) => a + (b || 0), 0);
  if (n > 0) item.attempts = n; else delete item.attempts;
  if (o.triesUntil !== undefined) item.triesUntil = o.triesUntil; else delete item.triesUntil;
  return item;
}

/** Die Quittungs-Kennung eines Eintrags — oder eine frische, die sich nie wiederholt. */
function receiptOf(item: PendingCalendarItem): string {
  if (typeof item.ackId === "string" && item.ackId) return item.ackId;
  return `local-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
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
  const key = pendingItemKey(item);
  const alt = calendarOrders(target).filter((o) => {
    const q = o.order as unknown as PendingCalendarItem;
    if (q?.kind === item.kind && pendingItemKey(q) === key) return true;
    // 1834ac Q4: an un-invitation drops that target's still waiting invitation
    // of the same appointment. Before, both lay side by side, the flush kept
    // resending the invitation from its stored payload — and the appointment
    // would show „nicht zugestellt" because of somebody who is no longer
    // invited (a false No, **P16**).
    return item.kind === "invite_cancel" && q?.kind === "invite" && q.eventId === item.eventId;
  });
  if (alt.length) removeOrders(target, alt.map((o) => o.receipt));
  const { attempts: schon, triesUntil: _t, ...auftrag } = item;
  const receipt = receiptOf(item);
  // `attempts` am Eintrag bleibt ein gueltiger Weg: der Topf fuehrt den Zaehler,
  // aber wer ihn mitgibt (Umzug, Wiederaufnahme), bekommt ihn auch gezaehlt —
  // sonst faenge ein uebernommener Eintrag beim Deckel von vorn an.
  const parked = enqueueOrder("calendar", deliveryKindOfPendingCalendar(item.kind) ?? null, target, receipt, auftrag as unknown as Record<string, unknown>, schon ?? 0);
  // 1834 (Card 0.89): the sending ledger learns the target and the receipt now
  // on its way — the state of an invitation or an answer is the state of the
  // version that is parked, never of an older one.
  const sending = sendingOfCalendarItem(item);
  if (parked && sending) noteSendingParked(sending, target, receipt);
  // 2076: the first invitation to this target is parked once and never again —
  // a change must not overwrite what it remembers (see `firstInvitationSending`).
  if (parked && item.kind === "invite") {
    const first = firstInvitationSending(item.eventId);
    if (readSending(first)?.parked[target] === undefined) noteSendingParked(first, target, receipt);
  }
}

/**
 * 2076: the first-invitation record learns that this target has the
 * appointment — ANY version of the invitation reaching it means the first one
 * did its job. Returns the pair for the receipt handler to note; `null` when
 * there is nothing to note (no first record for this target, or already noted).
 */
export function firstInvitationReachedBy(eventId: string, target: string): { sending: string; receipt: string } | null {
  const sending = firstInvitationSending(eventId);
  const record = readSending(sending);
  const receipt = record?.parked[target];
  if (!receipt || record?.reached[target] === receipt) return null;
  return { sending, receipt };
}

/**
 * The sending an entry belongs to in the ledger (Card 0.89) — `null` for the
 * sorts that have no surface for their state.
 */
export function sendingOfCalendarItem(item: Pick<PendingCalendarItem, "kind"> & { eventId?: string }): string | null {
  if (!item.eventId) return null;
  if (item.kind === "invite") return invitationSending(item.eventId);
  if (item.kind === "rsvp") return answerSending(item.eventId);
  // 2076: an un-invitation and a cancellation share one record — both withdraw
  // this appointment from somebody.
  if (item.kind === "invite_cancel") return withdrawalSending("event", item.eventId);
  return null;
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
  for (const o of calendarOrders(target)) {
    const q = o.order as unknown as PendingCalendarItem;
    if (q?.kind === kind && pendingItemKey(q) === key) setOrderDeadlines(target, until, o.receipt);
  }
}

/** Clear the queue entries of kinds that no longer exist (3300g) for this room's target. */
function dropFormerSlotEntries(roomId: string): void {
  const target = targetOfRoom(roomId);
  if (!target) return;
  const weg = calendarOrders(target).filter((o) =>
    FORMER_SLOT_KINDS.has(String((o.order as unknown as { kind?: unknown })?.kind)));
  if (weg.length) removeOrders(target, weg.map((o) => o.receipt));
}

export function removeCalendarPending(
  roomId: string,
  kind: PendingCalendarItem["kind"],
  key: string,
) {
  const target = targetOfRoom(roomId);
  if (!target) return;
  const weg = calendarOrders(target).filter((o) => {
    const q = o.order as unknown as PendingCalendarItem;
    return q?.kind === kind && pendingItemKey(q) === key;
  });
  if (weg.length) removeOrders(target, weg.map((o) => o.receipt));
}

/**
 * Die alte, geraete-lokale Termin-Warteschlange in den Topf heben — einmal, beim
 * Start. Was sich nicht zuordnen laesst, bleibt liegen statt still verworfen.
 */
export function migrateLegacyCalendarQueue(): number {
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
    let alt: PendingCalendarItem[] = [];
    try { alt = JSON.parse(localStorage.getItem(key) ?? "[]"); } catch { alt = []; }
    for (const item of alt) {
      if (!item?.kind) continue;
      const versuche = item.attempts ?? 0;
      const alteFrist = item.triesUntil;
      addCalendarPending(roomId, item);
      // 1831t: Zähler UND Frist ziehen mit — ein Umzug ist kein neuer Versand.
      // Neu gestempelt wird nur, was ein MENSCH neu abschickt (erneut senden,
      // eine Bearbeitung); kein Umbau von uns verlängert eine laufende Frist.
      // Sonst hiesse die öffentliche Zusage „sieben Tage, plus sieben bei jedem
      // Umbau" (**R6**, **P16**), und der Eintrag verlöre seinen ehrlichen
      // Anfang, den er kennt, an eine frische Annahme.
      if (versuche > 0 || typeof alteFrist === "number") {
        const neu = calendarOrders(target).find((o) => {
          const q = o.order as unknown as PendingCalendarItem;
          return q?.kind === item.kind && pendingItemKey(q) === pendingItemKey(item);
        });
        if (neu) {
          for (let n = 0; n < versuche; n++) noteAttempt(target, neu.receipt);
          // Derselbe Setzer wie überall, und er zieht nur HERUNTER, nie darüber
          // hinaus (`Math.min`): ein mitgezogener Eintrag wartet nie länger als
          // vorher. Ein Bestands-Eintrag ohne Frist bekommt seine ab jetzt —
          // dort gibt es nichts mitzunehmen (**S15**).
          if (typeof alteFrist === "number") setOrderDeadlines(target, alteFrist, neu.receipt);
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

/** Welche Sorte des Termin-Zweigs unter welchem Namen in der Sende-Historie steht. */
function histKindOf(item: PendingCalendarItem): string | null {
  return item.kind === "invite" ? "calendar_invite" : null;
}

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
  const set = new Set(ackIds);
  const weg = calendarOrders(target).filter((o) => {
    const q = o.order as unknown as PendingCalendarItem;
    return typeof q?.ackId === "string" && set.has(q.ackId);
  });
  if (weg.length === 0) return [];
  for (const o of weg) {
    const q = o.order as unknown as PendingCalendarItem;
    const hist = histKindOf(q);
    if (hist) forgetContactSend(roomId, hist, pendingItemKey(q));
  }
  // What was REALLY removed — the receipt handler notes exactly these as
  // reached (Card 0.89), not what the acknowledgement merely named.
  return removeOrders(target, weg.map((o) => o.receipt)).map((o) => ({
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
  switch (kind) {
    case "invite":
      return "calendar";
    case "invite_cancel":
      return "calendar-revoke";
    case "rsvp":
      return "calendar-rsvp";
    case "proposal":
      return "calendar-proposal";
    case "proposal_response":
      return "calendar-proposal-response";
    case "event_alternative_proposal":
      return "calendar-counter";
  }
}

// Die Termin-Warteschlange als Quelle der Nachfrage — nur Einträge mit
// Quittungs-Kennung, wie bei den Aufgaben.
registerAskSource("calendar", (roomId) =>
  loadCalendarPending(roomId)
    .filter((item) => typeof item.ackId === "string" && item.ackId.length > 0)
    .map((item) => ({ kind: deliveryKindOfPendingCalendar(item.kind), id: item.ackId! })),
);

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
  for (const o of calendarOrders(target)) {
    const q = o.order as unknown as PendingCalendarItem;
    if (q?.kind === kind && pendingItemKey(q) === key) return noteAttempt(target, o.receipt);
  }
  return 0;
}

/**
 * Whether the Privacy-Shield whitelist withholds the content from this device.
 *
 * The whitelist names PEOPLE by one of their devices — the one picked in the
 * form. Since the invitation reaches every proven device of an invitee (row
 * `calendar`, `person-devices`), a sibling device of a whitelisted person gets
 * the full invitation too; checked device-exact, the same person would see
 * title and place on one device and „Geblockt" on the other. Proof mode only
 * (**S13**): a claimed device list does not open the content.
 */
function shieldBlocks(ev: CalendarEvent, recipientDeviceId: string): boolean {
  if (!ev.shielded || ev.shieldedRecipients === undefined) return false;
  if (ev.shieldedRecipients.includes(recipientDeviceId)) return false;
  const index = buildDeliveryIndex();
  return !ev.shieldedRecipients.some((id) => index.sameAccount(id, recipientDeviceId));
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
  return ev.shielded === true && ev.shieldedRecipients === undefined;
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
export function inviteTargets(ev: ShieldFields & Pick<CalendarEvent, "invitees">, myDeviceId: string): string[] {
  if (shieldWithheldDelivery(ev)) return [];
  return (ev.invitees ?? [])
    .map((i) => i.deviceId)
    .filter((id) => !!id && id !== myDeviceId);
}

/**
 * The release list a shielded appointment carries when it is saved.
 *
 * With invitees it is never `undefined` again: an appointment that names people
 * and keeps the invitation back from all of them would be the old Lite state
 * under a new name (`shieldWithheldDelivery`). Everybody invited still gets the
 * appointment; the list only says who sees the content.
 *
 * 3382cg: unset means NOBODY sees the content — the switch says „others only
 * see that the time is taken", so nobody starts ticked and the content goes
 * only to whom the person ticks. (Until 3382cg unset meant „everybody invited",
 * which turned the switch into a no-op for the invitees.) An explicit selection
 * is kept as it is: a stored list of an existing appointment stays untouched.
 */
export function shieldWhitelist(
  shielded: boolean,
  inviteeIds: readonly string[],
  current: readonly string[] | undefined,
): string[] | undefined {
  if (!shielded || inviteeIds.length === 0) return undefined;
  return [...(current ?? [])];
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
  const index = buildDeliveryIndex();
  return before.filter((id) =>
    id !== myDeviceId && !after.some((keep) => index.sameAccount(keep, id)),
  );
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
  const blocked = shieldBlocks(ev, recipientDeviceId);
  const base = {
    _t: "calendar_invite" as const,
    eventId: ev.id,
    date: ev.date,
    startTime: ev.startTime,
    duration: ev.duration,
    organizerDeviceId: ev.organizerDeviceId ?? myDeviceId,
    // 3005e: my name only to an invitee who may see my „Persönliche Daten".
    organizerName: ownNameTo(organizerName, [recipientDeviceId], ev.organizerDeviceId ?? myDeviceId),
    // 2944c #9: das ganze Zeitfenster — Serie, Spanne, freie Dauer. Es gehört
    // auch zur Geblockt-Variante: sie zeigt ja genau das Zeitfenster.
    ...(ev.rrule ? { rrule: ev.rrule } : {}),
    ...(ev.rrule && ev.exdates?.length ? { exdates: ev.exdates } : {}),
    // 3196: ausgefallene Tage einer Spanne reisen mit — mit oder ohne Serie.
    ...(ev.endDate && ev.endDate > ev.date && ev.skipDays?.length ? { skipDays: ev.skipDays } : {}),
    ...(ev.endDate && ev.endDate > ev.date ? { endDate: ev.endDate } : {}),
    ...(ev.endDate && ev.endDate > ev.date && ev.spanMode ? { spanMode: ev.spanMode } : {}),
    ...(ev.duration === "custom" && ev.customDurationMinutes ? { customDurationMinutes: ev.customDurationMinutes } : {}),
    // 3195f: abgetrennt von einer Serie, der der Empfänger schon zugestimmt hat.
    ...(ev.splitFrom ? { splitFrom: ev.splitFrom } : {}),
  };
  if (blocked) return { ...base, title: "", blocked: true };
  return { ...base, title: ev.title, note: ev.note, address: ev.address };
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
  if (flushingCalendarRooms.has(roomId)) return;
  flushingCalendarRooms.add(roomId);
  try {
    await flushCalendarPendingQueueOnce(manager, roomId);
  } finally {
    flushingCalendarRooms.delete(roomId);
  }
}

/** Räume, deren Termin-Warteschlange gerade abgearbeitet wird (2944c #12). */
const flushingCalendarRooms = new Set<string>();

async function flushCalendarPendingQueueOnce(manager: P2PManager, roomId: string): Promise<void> {
  // 1816: erst fragen, dann nachsenden (Card 0.69) — dieselbe Stelle wie im
  // Aufgaben-Flush, aus demselben Grund: zwei Aufrufer, EINE Frage darin.
  await askBeforeResend(manager, roomId);
  // WIEDERHOLUNG, keine neue Ziel-Entscheidung: was hier liegt, hat die
  // Zustell-Tür vorgemerkt; dieser Lauf schickt es noch einmal los. Die Sorten
  // MIT Zeile gehen durch die Nachsende-Tür (`resendFromQueue`) — nur dort gibt
  // es den markierten Raum, und sie meldet an die Diagnose (1825d). Die übrigen
  // haben keine Zeile und nehmen den Raum als gewöhnlichen String.
  // 1831: Bestands-Einträge bekommen ihre Frist, bevor der Lauf sie ansieht
  // (**S15**) — danach trägt jeder Eintrag mit Zeile eine.
  setCalendarPendingDeadlines(roomId);
  const items = loadCalendarPending(roomId);
  for (const item of items) {
    // 3300g: an appointment request an older version parked goes without a
    // send — the feature is gone, and a stuck first entry would block the room.
    if (FORMER_SLOT_KINDS.has((item as { kind: string }).kind)) {
      dropFormerSlotEntries(roomId);
      continue;
    }
    // 1831: Ist das Versuchen vorbei, wird nicht mehr gesendet — und der
    // Eintrag bleibt trotzdem liegen: er steht beim Absender als „nicht
    // zugestellt" und kann erneut gesendet werden (**P16**). `continue` statt
    // `break`, weil ein abgelaufener Eintrag die FIFO-Kette sonst für immer
    // verstopfte; was nie ankam, kann auch nichts überholen.
    if (tryingEnded(item.triesUntil)) {
      // Der Delta-Nachlieferer liest aus der Sende-Historie, nicht aus dieser
      // Warteschlange — ohne diese Zeile schickte er weiter (1801t §6).
      const histKind = histKindOf(item);
      if (histKind) forgetContactSend(roomId, histKind, pendingItemKey(item));
      continue;
    }
    // 2148b: THE SPACING OF THE DOOR (`resend-spacing.ts`). An entry that was
    // sent a moment ago and waits for its receipt is not sent again before 15 s,
    // doubling per run the line took without a receipt, at most 5 min — read
    // off the same counter as the cap. `continue`, not `break`: it already
    // went out once, so nothing behind it overtakes it. Checked here and not
    // only in the resend door because the twelve kinds with their transport
    // at the feature (1874) do not pass the door; for the others the door
    // asks the same question again and gets the same answer.
    // Only an entry that waits for a receipt FROM THIS PEER is spaced; one its
    // own send success clears (an older peer, **S15**) has nothing to space.
    const zeileDerSorte = deliveryKindOfPendingCalendar(item.kind);
    const quittungVon = zeileDerSorte
      ? receiptIdToward(zeileDerSorte, item.ackId, manager.peerSupportsPlanAck(roomId))
      : null;
    if (zeileDerSorte && resendNotDue(zeileDerSorte, roomId, quittungVon, item.attempts ?? 0)) continue;
    const startedAt = Date.now();
    let ok: boolean | "not-due" = false;
    let key = "";
    const nachsenden = { roomId, receipt: item.ackId ?? null, unackedBefore: item.attempts ?? 0, via: "queue" } as const;
    if (item.kind === "invite") {
      ok = await resendFromQueue({ kind: "calendar", ...nachsenden }, (raum) => manager.sendCalendarInvite(raum, item.invite));
      key = item.eventId;
    } else if (item.kind === "invite_cancel") {
      ok = await resendFromQueue({ kind: "calendar-revoke", ...nachsenden }, (raum) => manager.sendCalendarInviteCancel(raum, item.cancel));
      key = item.eventId;
    } else if (item.kind === "rsvp") {
      ok = await manager.sendCalendarRsvp(roomId, item.rsvp);
      key = item.eventId;
    } else if (item.kind === "proposal") {
      ok = await manager.sendCalendarProposal(roomId, item.proposal);
      key = item.proposalId;
    } else if (item.kind === "proposal_response") {
      ok = await manager.sendCalendarProposalResponse(roomId, item.response);
      key = item.proposalId;
    } else if (item.kind === "event_alternative_proposal") {
      ok = await manager.sendEventAlternativeProposal(roomId, item.message);
      key = item.proposalId;
    } else {
      // Übersetzungs-Wächter: eine neue Sorte MUSS hier verdrahtet werden.
      const _exhaustive: never = item;
      void _exhaustive;
    }
    // The door asked the same question a moment ago and let it through; a
    // "not-due" here would mean the record moved in between. Skip, as above.
    if (ok === "not-due") continue;
    if (!ok) break;
    // The twelve kinds past the door record their send here (2148b).
    if (zeileDerSorte) noteDoorSend(zeileDerSorte, roomId, quittungVon, startedAt);
    // 1975: WAS DEN EINTRAG RÄUMT, WIRD JE ZIEL UND BEI JEDEM DURCHLAUF NEU
    // GELESEN (`ack-if-acknowledged`). Vorher entschied das allein, OB der
    // Eintrag eine Kennung trägt — und die bekam er beim Vormerken, als die
    // Leitung womöglich gar nicht stand und niemand sagen konnte, ob die
    // Gegenseite quittiert. Jetzt trägt jeder Eintrag seine Kennung, und ob
    // auf eine Quittung gewartet wird, entscheidet sich hier: gegen eine
    // Gegenseite von vor 1975 räumt der eigene Sende-Erfolg wie bisher.
    const zeile = deliveryKindOfPendingCalendar(item.kind);
    const wartet = zeile
      ? receiptIdToward(zeile, item.ackId, manager.peerSupportsPlanAck(roomId))
      : null;
    if (wartet) {
      // Outbox-first (1645a): NICHT der Sende-Erfolg räumt den Eintrag, sondern
      // die Empfangs-Quittung (`pkt_ack` → removeCalendarPendingByAckIds). Hier
      // nur den Zähler der unquittierten Durchläufe hochsetzen.
      //
      // 1831: AM DECKEL FLIEGT NICHTS MEHR RAUS. Er beendet das Versuchen, wie
      // die Frist es tut, und schreibt dasselbe Feld — der Eintrag bleibt beim
      // Absender liegen. Bis dahin warf er den Termin still weg, und niemand
      // erfuhr davon (**P16**).
      const n = bumpCalendarPendingAttempts(roomId, item.kind, key);
      const kind = deliveryKindOfPendingCalendar(item.kind);
      const cap = kind ? quietAfterFor(kind) : null;
      if (cap !== null && n >= cap) {
        endCalendarPendingTrying(roomId, item.kind, key);
        const hist = histKindOf(item);
        if (hist) forgetContactSend(roomId, hist, key);
      }
    } else {
      // Ohne Quittungs-Deckung: ein Bestands-Eintrag ohne Kennung (**S15**) oder
      // eine Gegenseite, die diese Sorte nicht quittiert. Beide gelten wie
      // bisher „gesendet = raus" — das ist der Rückfall, der eine alte
      // Gegenseite ganz lässt, keine vergessene Stelle.
      removeCalendarPending(roomId, item.kind, key);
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
