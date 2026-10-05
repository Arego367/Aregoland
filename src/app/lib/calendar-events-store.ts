/**
 * Calendar Events store — shared localStorage access used by CalendarScreen
 * and by App.tsx (to mutate when an RSVP arrives via P2P while the calendar
 * screen isn't mounted).
 */

import type { CalendarEvent, InviteStatus } from "@/app/types";
import { broadcastEventUpsert, stampUpdatedAt } from "@/app/lib/calendar-sync";
// Der Schlüssel kommt aus `calendar-keys.ts`, NICHT aus `calendar-sync.ts`: die
// Zeile darunter liest ihn zur Lade-Zeit, und mit `calendar-sync` liegt diese
// Datei in einem Import-Kreis (über `calendar-invitations.ts`). Der Grund steht
// im Kopf von `calendar-keys.ts` (1685q).
import { CAL_EVENTS_KEY } from "@/app/lib/calendar-keys";
import { readLocal, writeLocal } from "@/app/lib/local-store";
import type { CalendarRsvpMessage } from "@/app/lib/p2p-manager";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { FILED, neverFiled, notYetFiled, SENDER_UNPROVEN_WHY, type ReceiptVerdict } from "@/app/lib/receipt-verdict";
import { loadOutbox, setOutboxStatus } from "@/app/lib/calendar-proposals";
import { NO_NAME, wireName } from "@/app/lib/shareable-name";
import { scheduleReminder } from "@/app/lib/reminder-scheduler";
import { generateId } from "@/app/lib/random-id";
import { addInvitation, loadInvitations, updateRsvp } from "@/app/lib/calendar-invitations";
import type { SlotCandidate } from "@/app/lib/p2p-manager";
import { loadSlotOutbox, loadSlotRequests } from "@/app/lib/slot-requests";
import { durationFromMinutes } from "@/app/lib/event-span";
import i18n from "@/i18n/i18n";

export const CALENDAR_EVENTS_KEY = CAL_EVENTS_KEY;

/**
 * The one loader of the own appointments — CalendarScreen, DayView and the
 * receive paths here read through it (2944b #8). Through `readLocal`, so a
 * state the storage refused and the shelf caught is the state that is read:
 * a read-modify-write on the raw storage would write the older one back.
 */
export function loadCalendarEvents(): CalendarEvent[] {
  try {
    const raw = readLocal(CALENDAR_EVENTS_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    const events: CalendarEvent[] = Array.isArray(parsed) ? parsed : [];
    // Migrate legacy single-reminder field into the reminders array
    for (const ev of events) {
      if (!ev.reminders) {
        if (ev.reminder && ev.reminder !== "none") {
          ev.reminders = [{ preset: ev.reminder, customMinutes: ev.customReminderMinutes }];
        } else {
          ev.reminders = [];
        }
      }
    }
    return events;
  } catch {
    return [];
  }
}

export function saveCalendarEvents(events: CalendarEvent[]) {
  writeLocal(CALENDAR_EVENTS_KEY, JSON.stringify(events));
}

/**
 * Like {@link loadCalendarEvents}, but tells "nothing stored" ([]) apart from
 * "stored but unreadable" (null). A writer that adds to the list (the .ics
 * import, 2944b #3) must stop on null — with [] it would replace every
 * appointment by its own few.
 */
export function loadCalendarEventsStrict(): CalendarEvent[] | null {
  const raw = readLocal(CALENDAR_EVENTS_KEY);
  if (!raw) return [];
  try {
    if (!Array.isArray(JSON.parse(raw))) return null;
  } catch {
    return null;
  }
  return loadCalendarEvents();
}

function notifyChange() {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event("aregoland-calendar-events-changed"));
  }
}

/**
 * Apply a received RSVP to the local event store — bound to the line it came
 * in on, never to what the packet says about its sender (**S17**, 1740).
 *
 * WHO ANSWERED is read from the line (`transportPeerId`). The packet's
 * `responderDeviceId` is only a claim: it has to belong to the same account as
 * the line (`isSenderAccountProven`, the form the other receive handlers use,
 * **A13**), otherwise nothing is applied. Before 1740 the claim alone chose the
 * invitee entry — anyone holding an `eventId` and another invitee's id could set
 * that invitee's answer.
 *
 * WHICH ENTRY: every invitee entry that belongs to the answering PERSON, not
 * only the one with the answering device's id. The appointment means the person
 * (1645j), and the resync path already hands an invitation to a sibling device
 * (`calendar-resync.ts`, `belongsToPeer` — the same check). Device-exact, an
 * answer from that sibling matched nothing and was dropped. Only proven
 * siblings count; a claimed one does not.
 *
 * NOTHING IS DROPPED SILENTLY (**P14**, **P16**). The answer is a
 * {@link ReceiptVerdict}: only `yes` issues the receipt, and without it the
 * answer stays queued with its sender and is tried again until its deadline.
 * Every "no" here is `not-yet`, because none of them is certain to stay a no —
 * the device list of the contact can still arrive, and an event that is missing
 * cannot be told apart from one this device has not received yet.
 */
export function applyReceivedRsvp(
  rsvp: Pick<CalendarRsvpMessage, "eventId" | "responderDeviceId" | "status">,
  transportPeerId: string | null,
): ReceiptVerdict {
  if (!transportPeerId || !isSenderAccountProven(rsvp.responderDeviceId, transportPeerId)) {
    return notYetFiled(SENDER_UNPROVEN_WHY);
  }
  const events = loadCalendarEvents();
  const idx = events.findIndex((e) => e.id === rsvp.eventId);
  if (idx < 0) return notYetFiled(RSVP_NO_EVENT_WHY);
  const ev = events[idx];
  const answering = (ev.invitees ?? []).filter((i) => isSenderAccountProven(i.deviceId, transportPeerId));
  if (answering.length === 0) return notYetFiled(RSVP_NO_INVITEE_WHY);
  // A resent answer that is already recorded is filed — but not written and
  // broadcast again.
  if (answering.every((i) => i.status === rsvp.status)) return FILED;
  const hit = new Set(answering);
  ev.invitees = (ev.invitees ?? []).map((inv) => (hit.has(inv) ? { ...inv, status: rsvp.status } : inv));
  // Last-Write-Wins-Anker für Multi-Device-Sync (1079) stempeln, damit andere
  // Geräte das aktualisierte Event als „neuer" erkennen.
  ev.updatedAt = new Date().toISOString();
  events[idx] = ev;
  saveCalendarEvents(events);
  notifyChange();
  // Update an verknüpfte Geräte verteilen — RSVP-Empfang nur auf einem Gerät.
  broadcastEventUpsert(ev, 'update');
  return FILED;
}

const RSVP_NO_EVENT_WHY =
  "Zu dieser Termin-Antwort liegt hier kein Termin. Er kann gelöscht sein — oder dieses Gerät hat ihn noch nicht. Ein späterer Anlauf kann also anders ausgehen.";

const RSVP_NO_INVITEE_WHY =
  "Der Termin liegt hier, aber der Antwortende ist an dieser Leitung keinem Eingeladenen zuzuordnen: nicht (mehr) eingeladen, oder sein Gerät ist noch nicht als Gerät dieses Menschen belegt. Das Zweite kann sich ohne sein Zutun ändern.";


/**
 * Die Antwort des Verwalters auf einen Kind-Termin-Wunsch ablegen (1083) —
 * IM SPEICHER, nicht am Bildschirm (1975).
 *
 * BIS 1975 LAG SIE AM BILDSCHIRM. Der Empfangs-Zweig schickte ein
 * Fenster-Ereignis, und wer darauf hörte, war `CalendarScreen`: stand das Kind
 * gerade woanders in der App, hörte niemand zu, und die Antwort war weg. Der
 * Absender hatte seinen Warteschlangen-Eintrag da schon geräumt (der Kanal
 * hatte die Bytes genommen) — also kam sie auch nie wieder. Der Verwalter sah
 * „beantwortet", das Kind sah weiter „wartet" (**P16**).
 *
 * Jetzt macht diese Stelle die Arbeit, und der Bildschirm zieht über
 * `aregoland-calendar-events-changed` / `…-proposals-outbox-changed` nach —
 * dieselbe Bewegung, die {@link applyReceivedRsvp} 1740 gemacht hat (**A13**).
 *
 * WAS SIE ANTWORTET. `yes`, sobald der Wunsch in der Outbox dieses Geräts
 * steht und seinen Stand bekommen hat — auch bei einer Wiederholung, die
 * denselben Stand noch einmal bringt. `never`, wenn hier gar kein solcher
 * Wunsch liegt: die Outbox reist nicht (`stays: "unserved"`), und geantwortet
 * wird an genau das Gerät, das gefragt hat — ein zweiter Anlauf träfe also
 * dieselbe leere Stelle. Quittiert wird trotzdem, sonst wäre das Schweigen die
 * Auskunft „hier hat jemand seinen Wunsch gelöscht" (**P9**).
 *
 * 154i (Variante A) BLEIBT: ein Wunsch = ein Termin. Hat ein anderer Verwalter
 * aus demselben Absenden schon angenommen, entsteht kein zweiter Termin.
 */
export function applyReceivedProposalResponse(res: {
  proposalId: string;
  parentDeviceId: string;
  parentName?: unknown;
  approved: boolean;
  declineNote?: string;
  /** 2944c #6: die Kennung des Termins, den der Verwalter angelegt hat. */
  eventId?: string;
}, transportPeerId: string | null): ReceiptVerdict {
  const outbox = loadOutbox();
  const entry = outbox.find((o) => o.proposalId === res.proposalId);
  if (!entry) return neverFiled(PROPOSAL_NO_OUTBOX_WHY);
  // 2944c #5: DIE ANTWORT GILT NUR VOM GEFRAGTEN VERWALTER — an der Leitung
  // belegt, nicht am Paket behauptet. Der Wunsch ging an genau ein Gerät
  // (`entry.parentDeviceId`); vorher setzte jeder Kontakt, der die Kennung
  // kannte, den Wunsch auf „angenommen", und die behauptete `parentDeviceId`
  // wurde Organisator des Termins. `not-yet`, weil die Geräte-Liste des
  // Verwalters noch ankommen kann (sein Zweitgerät antwortet).
  if (!transportPeerId || !isSenderAccountProven(entry.parentDeviceId, transportPeerId)) {
    return notYetFiled(SENDER_UNPROVEN_WHY);
  }
  // Organisator ist der gefragte Verwalter aus der eigenen Outbox — nie die
  // Kennung, die im Paket steht.
  const parentDeviceId = entry.parentDeviceId;
  if (!res.approved) {
    setOutboxStatus(res.proposalId, "declined", res.declineNote);
    return FILED;
  }
  // Schon angenommen — die Wiederholung bringt nichts Neues und darf vor allem
  // keinen zweiten Termin bauen.
  if (entry.status === "approved") return FILED;
  const geschwisterAngenommen = entry.proposalGroupId
    ? outbox.some((o) =>
        o.proposalGroupId === entry.proposalGroupId &&
        o.proposalId !== entry.proposalId &&
        o.status === "approved")
    : false;
  if (!geschwisterAngenommen && res.eventId) {
    // 2944c #6: DER TERMIN DES VERWALTERS, NICHT EINE ZWEITE KOPIE. Er hat ihn
    // mit mir als zugesagtem Eingeladenen angelegt; hier liegt er darum als seine
    // Einladung unter seiner Kennung — genau wie jeder andere Termin, zu dem er
    // mich einlädt. Ändert oder streicht er ihn später, trifft seine Einladung
    // bzw. Absage diesen Eintrag, statt einen zweiten danebenzulegen.
    if (!loadInvitations().some((i) => i.eventId === res.eventId)) {
      addInvitation({
        eventId: res.eventId,
        title: entry.title,
        date: entry.date,
        startTime: entry.startTime,
        duration: entry.duration,
        ...(entry.customDurationMinutes ? { customDurationMinutes: entry.customDurationMinutes } : {}),
        organizerDeviceId: parentDeviceId,
        organizerName: res.parentName === undefined ? NO_NAME : wireName(res.parentName),
        note: entry.note,
      });
      // Zugesagt ist er schon (der Verwalter führt mich als `accepted`) — nur
      // ablegen, keine Antwort hinterherschicken.
      updateRsvp(res.eventId, "accepted");
    }
  } else if (!geschwisterAngenommen) {
    // Antwort eines Verwalters von vor 2944 (ohne Termin-Kennung): wie bisher
    // eine eigene Kopie.
    const neu = stampUpdatedAt<CalendarEvent>({
      id: generateId("cal"),
      title: entry.title,
      date: entry.date,
      startTime: entry.startTime,
      duration: entry.duration,
      customDurationMinutes: entry.customDurationMinutes,
      reminder: "none",
      reminders: [],
      color: "pink",
      note: entry.note,
      organizerDeviceId: parentDeviceId,
      invitees: [{
        deviceId: parentDeviceId,
        displayName: res.parentName === undefined ? NO_NAME : wireName(res.parentName),
        status: "accepted",
      }],
    });
    saveCalendarEvents([...loadCalendarEvents(), neu]);
    notifyChange();
    void scheduleReminder(neu).catch(() => undefined);
    broadcastEventUpsert(neu, "add");
  }
  setOutboxStatus(res.proposalId, "approved");
  return FILED;
}

const PROPOSAL_NO_OUTBOX_WHY =
  "Zu dieser Antwort liegt auf diesem Gerät kein Wunsch: Die Outbox der Kind-Vorschläge reist nicht (`stays: \"unserved\"`), und geantwortet wird an genau das Gerät, das gefragt hat — ein zweiter Anlauf fände dieselbe leere Stelle. Der Wunsch ist hier gelöscht worden, und das ist eine Entscheidung dieses Geräts.";

// ── Zugesagte Terminanfrage → ein Termin auf BEIDEN Seiten (2944c #8) ───────
//
// Aras-Entscheidung: eine angenommene Terminanfrage wird auf beiden Seiten ein
// echter Termin mit EINER Kennung. Wer zusagt, legt den Termin an (er ist
// Organisator, die Gegenseite zugesagter Eingeladener) und schickt die Kennung
// in der `slot_response` mit; die Gegenseite legt ihn darunter als seine
// Einladung ab — wie beim Kind-Wunsch (#6). Vorher entstand auf keiner Seite ein
// Termin, und das vereinbarte Fenster lebte nur in der Anfragen-Liste.

function slotMinutes(slot: SlotCandidate): number {
  const [sh, sm] = slot.start.split(":").map(Number);
  const [eh, em] = slot.end.split(":").map(Number);
  return Math.max(15, eh * 60 + em - (sh * 60 + sm));
}

/** Titel des vereinbarten Termins — lokal gebildet, mit dem Namen der Gegenseite. */
function slotEventTitle(peerName: string): string {
  return i18n.t("calendar.slotEvent.title", { name: peerName, interpolation: { escapeValue: false } });
}

/**
 * Die zusagende Seite: den Termin anlegen und seine Kennung zurückgeben — sie
 * reist in der `slot_response` zur Gegenseite.
 */
export function addAcceptedSlotEvent(args: {
  slot: SlotCandidate;
  myDeviceId: string;
  peerDeviceId: string;
  peerName: string;
  note?: string;
}): string {
  const ev = stampUpdatedAt<CalendarEvent>({
    id: generateId(),
    title: slotEventTitle(args.peerName),
    date: args.slot.date,
    startTime: args.slot.start,
    ...durationFromMinutes(slotMinutes(args.slot)),
    reminder: "none",
    reminders: [],
    color: "blue",
    ...(args.note ? { note: args.note } : {}),
    organizerDeviceId: args.myDeviceId,
    invitees: [{ deviceId: args.peerDeviceId, displayName: wireName(args.peerName), status: "accepted" }],
  });
  saveCalendarEvents([...loadCalendarEvents(), ev]);
  notifyChange();
  void scheduleReminder(ev).catch(() => undefined);
  broadcastEventUpsert(ev, "add");
  return ev.id;
}

/**
 * Die Seite, deren Anfrage (oder Gegenvorschlag) angenommen wurde: den Termin
 * der Gegenseite unter DEREN Kennung als Einladung ablegen, schon zugesagt.
 * Nur wenn die Zusage hier auch gegolten hat — ein zurückgezogener Eintrag
 * (`withdrawn`, terminal) bekommt keinen Termin. `organizerDeviceId` ist der an
 * der Leitung belegte Absender der Antwort.
 */
export function applyAcceptedSlotEvent(args: {
  requestId: string;
  eventId: string;
  slot: SlotCandidate;
  organizerDeviceId: string;
  organizerName: string;
}): boolean {
  const out = loadSlotOutbox().find((o) => o.requestId === args.requestId);
  const inbox = out ? undefined : loadSlotRequests().find((i) => i.requestId === args.requestId);
  const entry = out ?? inbox;
  if (!entry || entry.status !== "accepted") return false;
  if (loadInvitations().some((i) => i.eventId === args.eventId)) return true;
  if (loadCalendarEvents().some((e) => e.id === args.eventId)) return true;
  const dur = durationFromMinutes(slotMinutes(args.slot));
  addInvitation({
    eventId: args.eventId,
    title: slotEventTitle(args.organizerName),
    date: args.slot.date,
    startTime: args.slot.start,
    duration: dur.duration,
    ...(dur.customDurationMinutes ? { customDurationMinutes: dur.customDurationMinutes } : {}),
    organizerDeviceId: args.organizerDeviceId,
    organizerName: wireName(args.organizerName),
    note: entry.note,
  });
  // Zugesagt ist er mit der Antwort schon — nur ablegen, keine RSVP hinterher.
  updateRsvp(args.eventId, "accepted");
  return true;
}
