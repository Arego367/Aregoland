/**
 * One request in a list (3295m): the unread dot, the title — its first line —
 * and where it stands: „Wartet auf Antwort · seit …", „Beantwortet · …" or
 * „Erledigt · …". The row of the Help menu's „Meine Anliegen" and of the full
 * list; a `ListRow` (the canonical list row), the dot a `StatusDot` (0.1.3)
 * with its word for the screen reader — the dot alone never carries it.
 */
import { useTranslation } from "@/i18n/react";
import ListRow from "./ListRow";
import StatusDot from "./StatusDot";
import {
  latestSupportAnswer, supportTicketStatus, supportTicketTitle, supportWaitingSince, supportWhen, type SupportTicket,
} from "@/app/lib/support-tickets";

function supportStatusLine(t: (k: string, o?: Record<string, unknown>) => string, ticket: SupportTicket): string {
  const status = supportTicketStatus(ticket);
  if (status === "done") return t("help.requestDoneAt", { when: supportWhen(ticket.doneAt!) });
  if (status === "answered") return t("help.requestAnsweredAt", { when: supportWhen(latestSupportAnswer(ticket)!.answeredAt) });
  const since = supportWaitingSince(ticket);
  return since === null ? t("help.requestWaiting") : t("help.requestWaitingSince", { when: supportWhen(since) });
}

export default function SupportRequestRow({ ticket, onOpen }: { ticket: SupportTicket; onOpen: () => void }) {
  const { t } = useTranslation();
  const title = supportTicketTitle(ticket) ?? t("help.supportWindowAskedElsewhere");
  return (
    <ListRow
      onClick={onOpen}
      icon={
        <span className="relative block w-3 h-3">
          {ticket.unread ? <StatusDot size="sm" tone="bg-accent" ariaLabel={t("help.requestUnread")} /> : null}
        </span>
      }
      label={<span className={ticket.unread ? "" : "font-normal"}>{title}</span>}
      sublabel={supportStatusLine(t, ticket)}
    />
  );
}
