/**
 * The state of a sending as a LINE — sign and word, for the places where a
 * recipient list or the other people's answers stand beside it (0.1.68,
 * mechanics 0.89).
 *
 * The word is needed here and not in the chat bubble: beside it stands the
 * „Ausstehend" of the invitees — the one is my sending, the other a human's
 * answer. One line, never at the single names, and no reason. All three states
 * in the muted text role; the X is not in the danger role either — the word
 * carries the difference, and the way out stands right below it as a button.
 */

import { Check, Clock, X } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import { useSendingRead } from "@/app/hooks/use-sending-state";
import { readAnswerState, readInvitationState, type InvitationState } from "@/app/lib/sending-read";
import type { SendingState } from "@/app/lib/sending-state";
import { loadInvitations } from "@/app/lib/calendar-invitations";
import type { CalendarEvent } from "@/app/types";

const ICON: Record<SendingState, typeof Clock> = {
  "in-delivery": Clock,
  delivered: Check,
  "not-delivered": X,
};

const INVITATION_WORD: Record<SendingState, string> = {
  "in-delivery": "calendar.invitationInDelivery",
  delivered: "calendar.invitationDelivered",
  "not-delivered": "calendar.invitationNotDelivered",
};

const ANSWER_WORD: Record<SendingState, string> = {
  "in-delivery": "calendar.answerInDelivery",
  delivered: "calendar.answerDelivered",
  "not-delivered": "calendar.answerNotDelivered",
};

function Line({ state, word, onResend }: { state: SendingState; word: string; onResend: (() => void) | null }) {
  const { t } = useTranslation();
  const Icon = ICON[state];
  return (
    <div className="mb-1.5" data-sending-state={state}>
      <p className="flex items-center gap-1.5 text-xs text-fg-muted">
        <Icon size={13} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
        <span>{t(word)}</span>
      </p>
      {state === "not-delivered" && onResend && (
        <Button variant="secondary" size="sm" className="mt-1.5" onClick={onResend}>
          {t("calendar.resend")}
        </Button>
      )}
    </div>
  );
}

const EMPTY_INVITATION: InvitationState = { state: null, endedInvitees: [], nextChangeAt: null };

/**
 * The organizer's line above the invitees. „Erneut senden" goes only to the
 * invitees whose invitation ended — the others keep their receipt and their
 * check (Card 0.89).
 */
export function InvitationSendingLine({ event, myDeviceId }: { event: CalendarEvent; myDeviceId: string }) {
  const invitees = (event.invitees ?? []).map((i) => i.deviceId).join(",");
  const read = useSendingRead<InvitationState>(
    `${event.id}|${invitees}|${myDeviceId}`,
    (now) => readInvitationState(event, myDeviceId, now),
    EMPTY_INVITATION,
  );
  if (!read.state) return null;
  const resend = read.endedInvitees.length === 0 ? null : () => {
    window.dispatchEvent(new CustomEvent("aregoland-send-calendar-invite", {
      detail: { event, inviteeDeviceIds: read.endedInvitees },
    }));
  };
  return <Line state={read.state} word={INVITATION_WORD[read.state]} onResend={resend} />;
}

const EMPTY_ANSWER = { state: null, nextChangeAt: null } as const;

/**
 * The invitee's line under the answer row. Before the first answer nothing was
 * sent, so there is nothing to say — no line.
 */
export function AnswerSendingLine({ eventId, organizerDeviceId }: { eventId: string; organizerDeviceId?: string }) {
  const read = useSendingRead<{ state: SendingState | null; nextChangeAt: number | null }>(
    `answer|${eventId}`,
    (now) => readAnswerState(eventId, now),
    EMPTY_ANSWER,
  );
  if (!read.state) return null;
  // The answer that is on its way is the one standing in the invitation now —
  // send again sends exactly that one, never a guessed one.
  const answer = loadInvitations().find((i) => i.eventId === eventId)?.myStatus;
  const resend = !organizerDeviceId || !answer || answer === "pending" ? null : () => {
    window.dispatchEvent(new CustomEvent("aregoland-send-calendar-rsvp", {
      detail: { eventId, organizerDeviceId, status: answer },
    }));
  };
  return (
    <div className="mt-2">
      <Line state={read.state} word={ANSWER_WORD[read.state]} onResend={resend} />
    </div>
  );
}
