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
import { askDay } from "@/app/lib/day-core";
import { isSenderAccountProven } from "@/app/lib/task-invitations";
import type { ReceivedEventAlternativeProposal } from "@/app/lib/event-alternative-proposals";

/** Which way a decline went — the invitation's answer, or the own appointment's decline to its invitees. */
export type ConflictDeclineWay = "answer" | "to-invitees" | "none";

export function declineConflictEvent(
  ev: CalendarEvent,
  myDeviceId: string | undefined,
  newId: () => string,
): ConflictDeclineWay {
  // Invited appointment (another organizer) → answer `declined`.
  if (ev.organizerDeviceId && ev.organizerDeviceId !== myDeviceId) {
    answerInvitation(ev.id.replace("invite-", ""), "declined");
    return "answer";
  }
  // Own appointment with invitees → the decline packet to every invitee.
  if (ev.invitees && ev.invitees.length > 0) {
    for (const inv of ev.invitees) {
      if (myDeviceId && inv.deviceId !== myDeviceId) {
        window.dispatchEvent(new CustomEvent("aregoland-send-event-alternative-proposal", {
          detail: {
            targetDeviceId: inv.deviceId,
            eventId: ev.id,
            proposalId: newId(),
            kind: "decline",
            note: undefined,
          },
        }));
      }
    }
    return "to-invitees";
  }
  return "none";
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
