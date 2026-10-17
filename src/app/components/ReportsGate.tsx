/**
 * The lock in front of „Weitere Anliegen" (3375bj, card 0.1.104). With an app
 * lock it is that lock — the LockScreen card, titled „Weitere Anliegen", with
 * a way back. Without one it asks once for a PIN of this place's own (at least
 * 6 digits, reports-pin.ts) and from then on for that PIN; the app itself keeps
 * opening as before.
 */
import { useState } from "react";
import { Lock } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import LockScreen from "./LockScreen";
import Button from "./Button";
import TextField from "./TextField";
import InlineError from "./InlineError";
import { isAppLockActive } from "@/app/auth/app-lock";
import { hasReportsPin, isValidReportsPin, setReportsPin, verifyReportsPin } from "@/app/auth/reports-pin";

export default function ReportsGate({ onOpen, onCancel }: { onOpen: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [mode] = useState<"app" | "pin" | "new">(() => (isAppLockActive() ? "app" : hasReportsPin() ? "pin" : "new"));
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  if (mode === "app") {
    return <LockScreen title={t("help.moreRequests")} subtitle={t("help.moreRequestsLock")} onUnlock={onOpen} onCancel={onCancel} />;
  }

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (mode === "new") {
      if (!isValidReportsPin(pin)) return setError(t("help.moreRequestsPinShort"));
      if (pin !== again) return setError(t("help.moreRequestsPinMismatch"));
      setBusy(true);
      await setReportsPin(pin);
      setBusy(false);
      onOpen();
      return;
    }
    setBusy(true);
    const ok = await verifyReportsPin(pin);
    setBusy(false);
    if (ok) onOpen();
    else { setPin(""); setError(t("help.moreRequestsPinWrong")); }
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg items-center justify-center px-4" role="dialog" aria-modal="true" aria-labelledby="reports-gate-title">
      <form
        className="bg-background border border-line rounded-2xl p-6 w-full max-w-sm shadow-2xl flex flex-col gap-3"
        onSubmit={(e) => { e.preventDefault(); void submit(); }}
      >
        <div className="flex flex-col items-center text-center mb-2">
          <div className="bg-accent-soft p-3 rounded-2xl text-accent mb-3" aria-hidden="true"><Lock size={26} /></div>
          <h2 id="reports-gate-title" className="text-lg font-bold text-fg">{t("help.moreRequests")}</h2>
          <p className="text-sm text-fg-muted mt-1">{mode === "new" ? t("help.moreRequestsPinNew") : t("help.moreRequestsLock")}</p>
        </div>
        <TextField form="password" inputMode="numeric" autoComplete="off" label={t("help.moreRequestsPin")} value={pin} onChange={(v) => setPin(v.replace(/\D/g, ""))} />
        {mode === "new" && (
          <TextField form="password" inputMode="numeric" autoComplete="off" label={t("help.moreRequestsPinAgain")} value={again} onChange={(v) => setAgain(v.replace(/\D/g, ""))} />
        )}
        <InlineError>{error}</InlineError>
        <Button type="submit" block disabled={busy || pin.length === 0}>
          {mode === "new" ? t("help.moreRequestsPinSet") : t("appLock.unlock")}
        </Button>
        <Button type="button" variant="secondary" block onClick={onCancel}>{t("common.cancel")}</Button>
      </form>
    </div>
  );
}
