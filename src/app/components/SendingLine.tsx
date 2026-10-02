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
import {
  readAnswerState, readCircleObjectState, readInvitationState, readTaskSendingState,
  type CircleObjectState, type InvitationState, type TaskSendingState,
} from "@/app/lib/sending-read";
import { resendCircleObject, resendTaskSendings } from "@/app/lib/sending-resend";
import type { CircleObject } from "@/app/lib/sending-ledger";
import type { SendingState } from "@/app/lib/sending-state";
import { loadInvitations, shieldWithheldDelivery } from "@/app/lib/calendar-invitations";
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

// 2076: once every invitee has had the first invitation, the line speaks of the
// change it is about now — never which change (0.1.68).
const CHANGE_WORD: Record<SendingState, string> = {
  "in-delivery": "calendar.changeInDelivery",
  delivered: "calendar.changeDelivered",
  "not-delivered": "calendar.changeNotDelivered",
};

const ANSWER_WORD: Record<SendingState, string> = {
  "in-delivery": "calendar.answerInDelivery",
  delivered: "calendar.answerDelivered",
  "not-delivered": "calendar.answerNotDelivered",
};

// 2754: the bare words at an object that names itself (0.1.68) — a moment, an
// area object, the row above the group list.
const BARE_WORD: Record<SendingState, string> = {
  "in-delivery": "kreis.sendingInDelivery",
  delivered: "kreis.sendingDelivered",
  "not-delivered": "kreis.sendingNotDelivered",
};

function Line({ state, word, onResend, className = "mb-1.5" }: { state: SendingState; word: string; onResend: (() => void) | null; className?: string }) {
  const { t } = useTranslation();
  const Icon = ICON[state];
  return (
    <div className={className} data-sending-state={state}>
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

const EMPTY_INVITATION: InvitationState = { state: null, word: "invitation", endedInvitees: [], endedRemoved: [], nextChangeAt: null };

/**
 * The organizer's line above the invitees. „Erneut senden" goes only to the
 * invitees whose invitation ended — the others keep their receipt and their
 * check (Card 0.89).
 */
export function InvitationSendingLine({ event, myDeviceId }: { event: CalendarEvent; myDeviceId: string }) {
  const invitees = (event.invitees ?? []).map((i) => i.deviceId).join(",");
  // Bestand aus der Zeit, in der „Privat" die Zustellung zurückhielt (1389):
  // hier ist nie etwas losgegangen, also steht das auch da — samt dem, was es
  // auflöst (**P14**). Es gibt keinen Sende-Zustand zum Falten, darum vor dem
  // Lesen. Erneut senden gibt es nicht: das Paket wäre nie gebaut worden, und
  // was es wirklich auflöst, ist ein neues Speichern.
  const neverSent = shieldWithheldDelivery(event);
  const read = useSendingRead<InvitationState>(
    `${event.id}|${invitees}|${myDeviceId}`,
    (now) => readInvitationState(event, myDeviceId, now),
    EMPTY_INVITATION,
  );
  if (neverSent) return <NeverSentLine />;
  if (!read.state) return null;
  // Send again goes to exactly the ones whose Sendung ended: the invitation to
  // the invitees, the un-invitation to the un-invited (2076).
  const resend = read.endedInvitees.length === 0 && read.endedRemoved.length === 0 ? null : () => {
    if (read.endedInvitees.length > 0) {
      window.dispatchEvent(new CustomEvent("aregoland-send-calendar-invite", {
        detail: { event, inviteeDeviceIds: read.endedInvitees },
      }));
    }
    if (read.endedRemoved.length > 0) {
      window.dispatchEvent(new CustomEvent("aregoland-send-calendar-invite-cancel", {
        detail: {
          eventId: event.id,
          inviteeDeviceIds: read.endedRemoved,
          origin: "removed",
          senderDeviceId: event.organizerDeviceId ?? myDeviceId,
          deletedAt: new Date().toISOString(),
        },
      }));
    }
  };
  const words = read.word === "change" ? CHANGE_WORD : INVITATION_WORD;
  return <Line state={read.state} word={words[read.state]} onResend={resend} />;
}

function NeverSentLine() {
  const { t } = useTranslation();
  return (
    <div className="mb-1.5" data-sending-state="never-sent">
      <p className="flex items-center gap-1.5 text-xs text-fg-muted">
        <X size={13} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
        <span>{t("calendar.invitationNeverSent")}</span>
      </p>
    </div>
  );
}

const EMPTY_TASK: TaskSendingState = { state: null, word: "invitation", hasEnded: false, nextChangeAt: null };

/**
 * 2755 (0.1.68): the owner's line above the member picker of a task or a task
 * list — the appointment line's rule and words, unchanged. It folds every
 * Sendung of the object: the invitation, its changes, the states it sends on
 * and the un-invitations. „Erneut senden" reopens exactly the ended ones.
 * Never at a single name; before anything was sent, no line.
 */
export function TaskSendingLine({
  object,
  id,
  members,
  myDeviceId,
}: {
  object: "task" | "task-list";
  id: string;
  members: readonly string[];
  myDeviceId: string;
}) {
  const key = members.join(",");
  const read = useSendingRead<TaskSendingState>(
    `${object}|${id}|${key}|${myDeviceId}`,
    (now) => readTaskSendingState(object, id, members, myDeviceId, now),
    EMPTY_TASK,
  );
  if (!read.state) return null;
  const resend = read.hasEnded ? () => { resendTaskSendings(object, id, members); } : null;
  const words = read.word === "change" ? CHANGE_WORD : INVITATION_WORD;
  return <Line state={read.state} word={words[read.state]} onResend={resend} />;
}

/**
 * 2754 (0.1.68): the task row's own line — level 2. Only the X, with the word
 * „Nicht zugestellt" in the danger role, because the row has to hold its own
 * in a whole list; and unlike the Menschen row it carries the way out beside
 * it: the row stands for exactly one task, so for exactly one invitation. The
 * owner's only; whoever taps the title lands in the editor, where the whole
 * state stands.
 */
export function TaskRowSendingState({
  object,
  id,
  title,
  members,
  myDeviceId,
}: {
  object: "task" | "task-list";
  id: string;
  title: string;
  members: readonly string[];
  myDeviceId: string;
}) {
  const { t } = useTranslation();
  const key = members.join(",");
  const read = useSendingRead<TaskSendingState>(
    `row|${object}|${id}|${key}|${myDeviceId}`,
    (now) => readTaskSendingState(object, id, members, myDeviceId, now),
    EMPTY_TASK,
  );
  if (read.state !== "not-delivered") return null;
  return (
    <div className="flex items-center justify-between gap-2" data-sending-state={read.state}>
      <p className="flex items-center gap-1.5 text-xs text-danger min-w-0">
        <X size={12} aria-hidden="true" className="shrink-0" />
        <span className="truncate">{t("day.taskNotDelivered")}</span>
      </p>
      {read.hasEnded && (
        <Button
          variant="secondary"
          size="sm"
          className="shrink-0"
          aria-label={t("day.taskResendAria", { task: title })}
          onClick={() => { resendTaskSendings(object, id, members); }}
        >
          {t("calendar.resend")}
        </Button>
      )}
    </div>
  );
}

/** 2754 (0.1.68): sign and bare word under a group's name in the row above the group list. */
export function GroupSendingWord({ state }: { state: "in-delivery" | "not-delivered" }) {
  const { t } = useTranslation();
  const Icon = ICON[state];
  return (
    <p className="flex items-center gap-1.5 text-xs text-fg-muted mt-0.5">
      <Icon size={13} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
      <span>{t(BARE_WORD[state])}</span>
    </p>
  );
}

const EMPTY_CIRCLE_OBJECT: CircleObjectState = { state: null, hasEnded: false, nextChangeAt: null };

/**
 * 2754 (0.1.68): the line at a circle object I sent — a moment in its full
 * view, a pinboard entry, a bring list, a poll, a timetable, an expense, a
 * budget line. Level 1: all three states, sign and bare word (the object names
 * itself), muted; at the X the secondary button below. Before this device
 * sent it, no line.
 */
export function CircleObjectLine({ object, id, className = "mt-1.5" }: { object: CircleObject; id: string; className?: string }) {
  const read = useSendingRead<CircleObjectState>(
    `circle|${object}|${id}`,
    (now) => readCircleObjectState(object, id, now),
    EMPTY_CIRCLE_OBJECT,
  );
  if (!read.state) return null;
  const resend = read.hasEnded ? () => { resendCircleObject(object, id); } : null;
  return <Line state={read.state} word={BARE_WORD[read.state]} onResend={resend} className={className} />;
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

/**
 * 2076 (0.1.68): the line of a Nachklang — „Absage" at a cancelled appointment,
 * „Rückzug" at a withdrawn task or list. Level 1: only Uhr and X, with word, in
 * the muted role; „Erneut senden" only at the X — below the word in a card,
 * beside it in a row (one short line, no reason).
 */
export function WithdrawalLine({
  state,
  kind,
  onResend,
  placement = "below",
}: {
  state: "in-delivery" | "not-delivered";
  kind: "cancel" | "withdrawal";
  onResend: (() => void) | null;
  placement?: "below" | "beside";
}) {
  const { t } = useTranslation();
  const Icon = ICON[state];
  const word = kind === "cancel"
    ? (state === "in-delivery" ? "calendar.cancelInDelivery" : "calendar.cancelNotDelivered")
    : (state === "in-delivery" ? "day.withdrawalInDelivery" : "day.withdrawalNotDelivered");
  const button = state === "not-delivered" && onResend ? (
    <Button variant="secondary" size="sm" className={placement === "below" ? "mt-1.5" : "shrink-0"} onClick={onResend}>
      {t("calendar.resend")}
    </Button>
  ) : null;
  const text = (
    <p className="flex items-center gap-1.5 text-xs text-fg-muted min-w-0">
      <Icon size={13} strokeWidth={2.25} aria-hidden="true" className="shrink-0" />
      <span>{t(word)}</span>
    </p>
  );
  if (placement === "beside") {
    return (
      <div className="flex items-center justify-between gap-2" data-sending-state={state}>
        {text}
        {button}
      </div>
    );
  }
  return (
    <div data-sending-state={state}>
      {text}
      {button}
    </div>
  );
}
