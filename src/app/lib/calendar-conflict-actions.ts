/**
 * „Absagen" in the conflict dialog (Welle D / 1080b) — outside the screen, so a
 * gate run can drive the same code the dialog runs (1988).
 *
 * The conflict list is built from the calendar's display events, where a
 * received invitation stands as `invite-<eventId>`. The invitation, the answer
 * to the organizer and its line (Card 0.89) all go by the bare id — so the
 * prefix is stripped here, once, where the dialog hands the event over.
 */
import type { CalendarEvent } from "@/app/types";
import { answerInvitation } from "@/app/lib/calendar-invitations";
import { actDay, askDay } from "@/app/lib/day-core";
import { localKey } from "@/app/lib/local-store";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import type { ReceivedEventAlternativeProposal } from "@/app/lib/event-alternative-proposals";

/** Which way a decline went — the invitation's answer, or the own appointment's decline to its invitees. */
export type ConflictDeclineWay = "answer" | "to-invitees" | "none";

export function declineConflictEvent(
  ev: CalendarEvent,
  myDeviceId: string | undefined,
  newId: () => string,
): ConflictDeclineWay {
  // 4460j: which way the decline goes is the core's (card 5 part `alt`,
  // `answers.rs`) — another organizer's appointment is answered under its bare
  // id; my own with invitees goes to every invitee but me. Sending stays here.
  const plan = askDay<{ way: ConflictDeclineWay; id?: string; targets?: string[] }>("alt", "declineWay", { ev, me: myDeviceId });
  if (plan.way === "answer") answerInvitation(plan.id as string, "declined");
  for (const targetDeviceId of plan.targets ?? []) {
    window.dispatchEvent(new CustomEvent("aregoland-send-event-alternative-proposal", {
      detail: {
        targetDeviceId,
        eventId: ev.id,
        proposalId: newId(),
        kind: "decline",
        note: undefined,
      },
    }));
  }
  return plan.way;
}

/**
 * Lässt sich ein empfangener Gegenvorschlag übernehmen? `ok`: der Termin ist
 * mein eigener, der Absender ist sein Eingeladener (2944c #19) und — bei einer
 * Serie — das Vorkommen gibt es noch. `series`: eine Serie, aber der Vorschlag
 * sagt nicht, welches Vorkommen (Absender vor Audit P6-3). `gone`: der Termin
 * oder das Vorkommen ist hier nicht (mehr), oder der Absender ist nicht dabei.
 */
export type AltApplyState = 'ok' | 'series' | 'gone';

export function altApplyState(events: CalendarEvent[], prop: ReceivedEventAlternativeProposal): AltApplyState {
  // 3897a: the rule runs in the core (`frame.rs`); whether an invitee is the
  // sender's person is card 4's index, asked here for the invitees it names.
  const args = { events, prop };
  const first = askDay<AltApplyState | { need: unknown[]; broken?: true }>("alt", "applyState", args);
  if (typeof first !== "object") return first;
  const proven = first.need.map((id) => isSenderAccountProven(id as string, prop.fromDeviceId));
  return askDay<AltApplyState>("alt", "applyState", { ...args, proven });
}

/**
 * Which of two clashing appointments „Ablehnen" and „Alternative" go to, and
 * whether each is offered: card 5 `alt` `target` (4477acl), the same answer
 * the native app reads.
 */
export function conflictTarget(
  c: { a: CalendarEvent; b: CalendarEvent; kind: string },
  myDeviceId: string | undefined,
): { target: CalendarEvent; decline: boolean; propose: boolean } {
  const side = (ev: CalendarEvent) => ({ organizerDeviceId: ev.organizerDeviceId, invitees: ev.invitees, priority: ev.priority });
  const r = askDay<{ target: "a" | "b"; decline: boolean; propose: boolean }>(
    "alt", "target", { a: side(c.a), b: side(c.b), kind: c.kind, me: myDeviceId });
  return { target: c[r.target], decline: r.decline, propose: r.propose };
}

/** The appointment a taken-over counter-proposal leaves and what it is saved for (card 5 `alt` `applied`); null = it proposes nothing. */
export function takenOver(
  ev: CalendarEvent,
  prop: ReceivedEventAlternativeProposal,
): { event: CalendarEvent; scope?: "one"; instanceDate?: string; originalMasterId?: string } | null {
  return askDay("alt", "applied", { ev, prop });
}

/** Named here for the door list (card 0.78); the core reads and writes it (card 5 `alt` `dismissals`, `dismiss`). */
export const CONFLICT_DISMISSAL_KEY = localKey("aregoland_calendar_conflict_dismissals", {
  stays: "unserved",
  why: "Weggeklickte Termin-Konflikte sind eine Entscheidung des Menschen; auf seinen anderen Geräten tauchen sie wieder auf.",
});

/** The clashes put away on this device, by their keys. */
export function loadConflictDismissals(): Set<string> {
  return new Set(askDay<string[]>("alt", "dismissals", {}));
}

/** Puts one clash away on this device; the keys as they stand now. */
export function dismissConflictKey(key: string): Set<string> {
  return new Set(actDay<string[]>("alt", "dismiss", { key }));
}
