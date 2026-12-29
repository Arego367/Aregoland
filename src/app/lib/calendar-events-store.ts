/**
 * Calendar Events store — shared localStorage access used by CalendarScreen
 * and by App.tsx (to mutate when an RSVP arrives via P2P while the calendar
 * screen isn't mounted).
 *
 * 3897a: the loaders, the writer and the store half of a received RSVP run in
 * the core (card 5, `core/src/cards/day/events.rs`); this file is the adapter.
 * The change event, the distribution to the own devices, the line proof of the
 * answering device (card 4) and the receipt verdicts stay here, and so does
 * the child's proposal answer — an orchestration over the proposal outbox and
 * the invitations, which move with card 5's invitations (part 6). Before the
 * cards module stands every call throws `CoreNotReady`: a background caller
 * waits for `whenCards()`, and nothing reads „no appointments" while the
 * module loads.
 */

import type { CalendarEvent, InviteStatus } from "@/app/types";
import { broadcastEventUpsert, stampUpdatedAt } from "@/app/lib/calendar-sync";
// Der Schlüssel kommt aus `calendar-keys.ts`, NICHT aus `calendar-sync.ts`: die
// Zeile darunter liest ihn zur Lade-Zeit, und mit `calendar-sync` liegt diese
// Datei in einem Import-Kreis (über `calendar-invitations.ts`). Der Grund steht
// im Kopf von `calendar-keys.ts` (1685q).
import { CAL_EVENTS_KEY } from "@/app/lib/calendar-keys";
import { actDay, askDay } from "@/app/lib/day-core";
import type { CalendarRsvpMessage } from "@/app/lib/p2p-manager";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import { FILED, neverFiled, notYetFiled, SENDER_UNPROVEN_WHY, type ReceiptVerdict } from "@/app/lib/receipt-verdict";
import { loadOutbox, setOutboxStatus } from "@/app/lib/calendar-proposals";
import { scheduleReminder } from "@/app/lib/reminder-scheduler";
import { generateId } from "@/app/lib/random-id";
import { addInvitation, updateRsvp } from "@/app/lib/calendar-invitations";

export const CALENDAR_EVENTS_KEY = CAL_EVENTS_KEY;

/**
 * The one loader of the own appointments — CalendarScreen, DayView and the
 * receive paths here read through it (2944b #8). Through `readLocal`, so a
 * state the storage refused and the shelf caught is the state that is read:
 * a read-modify-write on the raw storage would write the older one back.
 * The old single reminder is lifted into `reminders`; an unreadable store is
 * `[]` (the core, `events.rs`).
 */
export function loadCalendarEvents(): CalendarEvent[] {
  return askDay<CalendarEvent[]>("events", "load", {});
}

export function saveCalendarEvents(events: CalendarEvent[]) {
  actDay("events", "save", { events });
}

/**
 * 3336 (5.66): does this own appointment stand in MY calendar? Not when I set it
 * only for the others („Ich bin selbst dabei" off) — it is not my time, so it
 * stands in no own view (month, days, Alltag, search, widget) and only in the
 * group, which shows it with the invitees' answers (Aras: „Wenn ich nicht
 * dabei bin, dann soll es nur in der Gruppe sichtbar sein").
 */
export function inMyCalendar(ev: CalendarEvent): boolean {
  // The core's rule (`events.rs` `in_my_calendar`); this twin is asked per
  // appointment inside the views' render loops: change both together.
  return ev.organizerAttending !== false;
}

/**
 * Like {@link loadCalendarEvents}, but tells "nothing stored" ([]) apart from
 * "stored but unreadable" (null). A writer that adds to the list (the .ics
 * import, 2944b #3) must stop on null — with [] it would replace every
 * appointment by its own few.
 */
export function loadCalendarEventsStrict(): CalendarEvent[] | null {
  return askDay<CalendarEvent[] | null>("events", "strict", {});
}

/**
 * Takes what a calendar file brings into the stored calendar (5.19): a new one
 * is added, one that is there already gets only the file's content. `null` and
 * nothing written when the stored calendar is unreadable.
 */
export function takeInCalendarEvents(events: CalendarEvent[]): Array<{ ev: CalendarEvent; kind: "add" | "update" }> | null {
  return actDay<Array<{ ev: CalendarEvent; kind: "add" | "update" }> | null>("events", "takeIn", { events });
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
  // The core finds the event and names its invitees; which of them the line
  // proves is card 4's index, asked here (only proven siblings count).
  const args = { eventId: rsvp.eventId, status: rsvp.status };
  let done = actDay<RsvpAnswer>("events", "rsvp", args);
  if (typeof done === "object" && "need" in done) {
    const proven = done.need.map((id) => isSenderAccountProven(id as string, transportPeerId));
    done = actDay<RsvpAnswer>("events", "rsvp", { ...args, proven });
  }
  if (done === "noEvent") return notYetFiled(RSVP_NO_EVENT_WHY);
  if (done === "noInvitee") return notYetFiled(RSVP_NO_INVITEE_WHY);
  // A resent answer that is already recorded is filed — but not written and
  // broadcast again.
  if (done === "same" || typeof done !== "object" || !("ev" in done)) return FILED;
  // The core wrote it with the last-write-wins stamp of the multi-device sync
  // (1079), so other devices see the updated event as „newer".
  notifyChange();
  // Update an verknüpfte Geräte verteilen — RSVP-Empfang nur auf einem Gerät.
  broadcastEventUpsert(done.ev, 'update');
  return FILED;
}

/** The core's answer to a received RSVP (`events.rs` `rsvp`). */
type RsvpAnswer = "noEvent" | "noInvitee" | "same" | { need: unknown[] } | { ev: CalendarEvent };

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
  // 4460j: what the answer files is the core's (card 5 part `alt`,
  // `answers.rs`): 2944c #5 the answer counts only from the asked guardian,
  // proven on the line (`not-yet`: his device list may still come); the
  // organizer is the asked guardian from the own outbox, never the packet's
  // id; a repeat builds no second appointment; the first approval of a group
  // files the guardian's appointment as his invitation, already accepted
  // (2944c #6), or — from a guardian before 2944 — an own copy. The writes
  // stay here.
  type Plan = {
    need?: string[];
    verdict?: "never" | "notYet" | "filed";
    status?: "declined" | "approved";
    invitation?: Parameters<typeof addInvitation>[0];
    copy?: Omit<CalendarEvent, "id">;
  };
  const args = { outbox: loadOutbox(), res, peer: transportPeerId };
  let plan = askDay<Plan>("alt", "proposalAnswer", args);
  if (plan.need) {
    const proven = isSenderAccountProven(plan.need[0], transportPeerId as string);
    plan = askDay<Plan>("alt", "proposalAnswer", { ...args, proven });
  }
  if (plan.verdict === "never") return neverFiled(PROPOSAL_NO_OUTBOX_WHY);
  if (plan.verdict === "notYet") return notYetFiled(SENDER_UNPROVEN_WHY);
  if (plan.status === "declined") {
    setOutboxStatus(res.proposalId, "declined", res.declineNote);
    return FILED;
  }
  if (plan.invitation) {
    addInvitation(plan.invitation);
    updateRsvp(plan.invitation.eventId, "accepted");
  }
  if (plan.copy) {
    const neu = stampUpdatedAt<CalendarEvent>({ id: generateId("cal"), ...plan.copy });
    saveCalendarEvents([...loadCalendarEvents(), neu]);
    notifyChange();
    void scheduleReminder(neu).catch(() => undefined);
    broadcastEventUpsert(neu, "add");
  }
  if (plan.status === "approved") setOutboxStatus(res.proposalId, "approved");
  return FILED;
}

const PROPOSAL_NO_OUTBOX_WHY =
  "Zu dieser Antwort liegt auf diesem Gerät kein Wunsch: Die Outbox der Kind-Vorschläge reist nicht (`stays: \"unserved\"`), und geantwortet wird an genau das Gerät, das gefragt hat — ein zweiter Anlauf fände dieselbe leere Stelle. Der Wunsch ist hier gelöscht worden, und das ist eine Entscheidung dieses Geräts.";

