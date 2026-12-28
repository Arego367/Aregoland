/**
 * The Nachklang in the day view (2076, 0.1.68) — a cancelled appointment, a
 * withdrawn task and a withdrawn task list stand at their place, struck
 * through, until the withdrawal is over there; then they go without a word.
 *
 * Level 1: they exist for nothing else any more, so they carry Uhr and X with
 * word, in the muted role, and „Erneut senden" only at the X. No checkbox, no
 * row actions, no edit, no delete, no „wiederherstellen" — a withdrawn thing
 * cannot be done or changed. Never a reason, never anything about the other
 * person (**P9**).
 */

import { useId } from "react";
import { ListChecks } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { WithdrawalLine } from "./SendingLine";
import { eventColorSurface } from "@/app/lib/event-colors";
import type { EventEcho, ShownEcho, TaskEcho, TaskListEcho } from "@/app/lib/withdrawal-echo";

/** The cancelled appointment in the day's appointment list. Tapped, it opens its Nachklang card. */
export function WithdrawnEventRow({ echo, onOpen }: { echo: ShownEcho<EventEcho>; onOpen: () => void }) {
  const { t } = useTranslation();
  const timeId = useId();
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-describedby={timeId}
      className="w-full flex items-center gap-3 px-4 py-3 bg-surface hover:bg-surface-2 border border-line rounded-2xl text-start transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      aria-label={t(echo.state === "not-delivered" ? "calendar.withdrawnPillNotDelivered" : "calendar.withdrawnPillInDelivery", { title: echo.title })}
    >
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold text-fg truncate line-through">{echo.title}</div>
        <div id={timeId} className="text-xs text-fg-muted">
          {echo.duration === "allday" ? t("day.allDay") : echo.startTime}
        </div>
        <div className="mt-1">
          <WithdrawalLine state={echo.state} kind="cancel" onResend={null} />
        </div>
      </div>
    </button>
  );
}

/** The withdrawn task, in its list, in the shape of its row. */
export function WithdrawnTaskRow({ echo }: { echo: ShownEcho<TaskEcho> }) {
  const resend = echo.endedTargets.length === 0 ? null : () => {
    window.dispatchEvent(new CustomEvent("aregoland-send-task-invite-revoke", {
      detail: { msg: echo.msg, recipientDeviceIds: echo.endedTargets },
    }));
  };
  return (
    <div className="flex items-start gap-2 px-2 py-1.5 rounded-xl" data-withdrawn-task={echo.id}>
      {echo.color && (
        <div
          className={`mt-1 w-1 h-6 rounded-full shrink-0 ${eventColorSurface(echo.color).className}`}
          style={eventColorSurface(echo.color).style}
          aria-hidden="true"
        />
      )}
      <div className="flex-1 min-w-0">
        <p className="text-sm text-fg line-through truncate">{echo.title}</p>
        <div className="mt-0.5">
          <WithdrawalLine state={echo.state} kind="withdrawal" onResend={resend} placement="beside" />
        </div>
      </div>
    </div>
  );
}

/** The withdrawn task list, at its bubble head inside the lists section. */
export function WithdrawnListHead({ echo }: { echo: ShownEcho<TaskListEcho> }) {
  const resend = echo.endedTargets.length === 0 ? null : () => {
    window.dispatchEvent(new CustomEvent("aregoland-send-task-list-invite-revoke", {
      detail: { msg: echo.msg, recipientDeviceIds: echo.endedTargets },
    }));
  };
  return (
    <div className="flex items-center gap-2 px-4 py-2.5" data-withdrawn-list={echo.id}>
      <span className="shrink-0"><ListChecks size={18} className="text-warning" aria-hidden="true" /></span>
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold text-fg truncate line-through">{echo.title}</span>
        <WithdrawalLine state={echo.state} kind="withdrawal" onResend={resend} placement="beside" />
      </span>
    </div>
  );
}
