import { Clock } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "@/app/components/Button";
import NoticeBox from "@/app/components/NoticeBox";

/** 6682 (cards 2.5.8, 4.26): the released person has not answered the child's contact request yet; `silent`: for seven days (6682x). */
export function ReleaseWaiting({ name, silent, className }: { name: string; silent?: boolean; className?: string }) {
  const { t } = useTranslation();
  return (
    <p className={`flex items-center gap-1.5 text-xs text-fg-muted ${className ?? ""}`} data-release-answer={silent ? "silent" : "waiting"}>
      <Clock size={16} aria-hidden="true" className="shrink-0" />
      {t(silent ? "settings.childReleaseSilent" : "settings.childReleaseWaiting", { name })}
    </p>
  );
}

/** 6682: their switch refused it — said openly, with the way to switch it on. Stands in a live region of the caller. */
export function ReleaseRefused({ name, onResend, busy, describedBy }: { name: string; onResend?: () => void; busy?: boolean; describedBy?: string }) {
  const { t } = useTranslation();
  return (
    <div data-release-answer="off">
      <NoticeBox tone="info">
        {t("contactRequest.refusedLink", { name })} {t("settings.childReleaseSwitchHow", { name })}
      </NoticeBox>
      {onResend && (
        <Button variant="secondary" size="sm" className="mt-2" onClick={onResend} disabled={busy} aria-describedby={describedBy}>
          {t("settings.childDeliveryResend")}
        </Button>
      )}
    </div>
  );
}
