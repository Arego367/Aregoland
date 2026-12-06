/**
 * „warst du das?" — the window on the other own devices (5356cq; sheet
 * Konto-Rettung-Erneuern-5356.html, pills „Anderes Gerät" / „Kopie wird
 * geholt", variant „Als Fenster beim Öffnen", Aras Q1370).
 *
 * Stands at app level (like `RestoreChoiceDialog`), opens by itself when a
 * question is open — at the start and whenever one arrives while the app is in
 * use — and goes only after „Ja, das war ich" or „Nein": no close cross, Escape
 * and a tap beside it do nothing. The questions and answers are
 * `auth/recovery-ask.ts`; this file only shows them.
 */
import { useCallback, useEffect, useState } from "react";
import { KeyRound, Loader2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from "@/app/components/ui/AppDialog";
import { formatClock, formatDate } from "@/app/lib/clock-format";
import {
  answerRecoveryAskNo,
  answerRecoveryAskYes,
  currentRecoveryAsk,
  RECOVERY_ASK_EVENTS,
  type RecoveryAsk,
} from "@/app/auth/recovery-ask";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import NoticeBox from "./NoticeBox";

const DAY_MONTH: Intl.DateTimeFormatOptions = { day: "numeric", month: "long" };

export default function RecoveryAskDialog() {
  const { t } = useTranslation();
  const [ask, setAsk] = useState<RecoveryAsk | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  const look = useCallback(async () => {
    const next = await currentRecoveryAsk();
    setAsk((prev) => (prev && next && prev.kind === next.kind && prev.id === next.id ? prev : next));
  }, []);

  // A new question starts without the last one's error.
  const askId = ask ? `${ask.kind}:${ask.id}` : "";
  useEffect(() => { setFailed(false); }, [askId]);

  useEffect(() => {
    void look();
    const again = () => { void look(); };
    for (const e of RECOVERY_ASK_EVENTS) window.addEventListener(e, again);
    return () => { for (const e of RECOVERY_ASK_EVENTS) window.removeEventListener(e, again); };
  }, [look]);

  if (!ask) return null;

  const yes = () => {
    answerRecoveryAskYes(ask);
    void look();
  };

  const no = async () => {
    setBusy(true);
    setFailed(false);
    try {
      if (await answerRecoveryAskNo(ask)) await look();
      else setFailed(true);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const title = ask.kind === "copy" ? t("settings.recoveryAskCopyTitle") : t("settings.recoveryAskKeyTitle");
  const body = ask.kind === "copy"
    ? t("settings.recoveryAskCopyBody", { date: formatDate(ask.releaseAt, DAY_MONTH), time: formatClock(ask.releaseAt) })
    : t("settings.recoveryAskKeyBody", { date: formatDate(ask.until, DAY_MONTH) });

  return (
    // Goes only with an answer: closing by Escape or beside it is ignored.
    <CenteredAlertDialog open onOpenChange={() => {}}>
      <div className="flex justify-center mb-4">
        <div className="bg-accent-soft p-4 rounded-2xl text-accent"><KeyRound size={32} aria-hidden="true" /></div>
      </div>
      <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">{title}</AlertDialogTitle>
      <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-4">{body}</AlertDialogDescription>
      {/* Present from the start (0.1.64): the error comes only after „Nein". */}
      <LiveRegion tone="assertive" className="mb-4 empty:mb-0">
        {failed && <NoticeBox tone="warning"><p>{t("settings.recoveryAskNoFailed")}</p></NoticeBox>}
      </LiveRegion>
      <div className="flex flex-col gap-2">
        <Button variant="secondary" className="border border-line" block disabled={busy} onClick={yes}>{t("settings.recoveryAskYes")}</Button>
        <Button variant="secondary" className="border border-line" block disabled={busy} onClick={() => void no()}>
          {busy && <Loader2 size={16} className="animate-spin" aria-hidden="true" />}
          {t("settings.recoveryAskNo")}
        </Button>
      </div>
    </CenteredAlertDialog>
  );
}
