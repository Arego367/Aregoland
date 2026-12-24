import { MessageSquare, Phone, UserPlus } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { PendingChildRequest } from "@/app/lib/parent-inbox";

/**
 * Why a request stands on the guardian's card „Anfragen für deine Kinder"
 * (card 4 4.9). 1349e: the same card carries different matters — somebody from
 * outside knocks, or the child itself met somebody: it scanned a code on the
 * spot, or (6660) it asks from a group, whose name stands below. The sentence
 * wraps, the icon stays at its first line.
 */
export default function ParentInboxReason({ req, childName }: {
  req: Pick<PendingChildRequest, "kind" | "initiatedByChild" | "fromGroup" | "groupName">;
  childName: string;
}) {
  const { t } = useTranslation();
  const Icon = req.kind === "call" ? Phone : req.kind === "connect" ? UserPlus : MessageSquare;
  const sentence = req.fromGroup
    ? t("settings.parentInboxFromGroup", { name: childName })
    : req.initiatedByChild
      ? t("settings.parentInboxScanned", { name: childName })
      : req.kind === "connect"
        ? t("settings.parentInboxConnect", { name: childName })
        : t("settings.parentInboxAttempt", { name: childName, kind: t(req.kind === "call" ? "settings.parentInboxCall" : "settings.parentInboxMessage") });
  return (
    <>
      <div className="flex items-start gap-1.5 text-xs text-accent mt-1">
        <Icon size={12} className="shrink-0 mt-0.5" aria-hidden="true" />
        <span className="min-w-0 break-words">{sentence}</span>
      </div>
      {req.fromGroup && req.groupName && (
        <div className="text-xs text-fg-muted mt-1 break-words">{t("settings.calendarInviteRequestGroup", { group: req.groupName })}</div>
      )}
    </>
  );
}
