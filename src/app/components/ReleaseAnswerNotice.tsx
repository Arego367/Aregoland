import type { ReactNode } from "react";
import { Check, Clock } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "@/app/components/Button";
import LiveRegion from "@/app/components/LiveRegion";
import NoticeBox from "@/app/components/NoticeBox";
import type { releaseAnswerOf } from "@/app/lib/contact-grants";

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

/** The done state of „Kontakt teilen" and „Beim Kind einfügen" (0.1.124): what happened, and „Fertig" back to the contact. */
export function DoneBlock({ title, hint, onDone, children }: { title: string; hint?: string | null; onDone: () => void; children?: ReactNode }) {
  const { t } = useTranslation();
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3">
        <div className="p-3 bg-accent-soft rounded-full text-accent"><Check size={24} aria-hidden="true" /></div>
        <div>
          <p className="text-lg font-semibold text-fg">{title}</p>
          {hint && <p className="text-sm text-fg-muted mt-1">{hint}</p>}
        </div>
      </div>
      {children}
      <Button variant="primary" block onClick={onDone}>{t("common.done")}</Button>
    </div>
  );
}

/**
 * „Beim Kind einfügen", done (4.26). 7076: „as soon as they accept" stands only
 * while an answer is still open — a refused request cannot be accepted, and an
 * accepted one is no longer waited for.
 */
export function InsertedAtChild({ contact, child, answer, onDone }: { contact: string; child: string; answer: ReturnType<typeof releaseAnswerOf>; onDone: () => void }) {
  const { t } = useTranslation();
  const open = answer !== "off" && answer !== "accepted";
  return (
    <DoneBlock
      title={t("contactDetail.insertAtChildSuccess", { contact, child })}
      hint={open ? t("contactDetail.insertAtChildPendingHint", { contact }) : null}
      onDone={onDone}
    >
      <LiveRegion tone="polite">{answer === "off" && <ReleaseRefused name={contact} />}</LiveRegion>
    </DoneBlock>
  );
}
