/**
 * The lock in front of „Weitere Anliegen" (3375bj, card 0.1.104). With an app
 * lock it is that lock — the LockScreen card, titled „Weitere Anliegen", with
 * a way back. Without one it asks the PIN of this place's own when one was set
 * under „Einstellungen fürs Melden" (reports-pin.ts); without lock and PIN the
 * place opens at once — no PIN is ever asked for a first time here (3384, Aras
 * Q280: under stress people forget or mistype it).
 */
import { useEffect, useState } from "react";
import { Lock } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import LockScreen from "./LockScreen";
import Button from "./Button";
import TextField from "./TextField";
import InlineError from "./InlineError";
import { isAppLockActive } from "@/app/auth/app-lock";
import { hasReportsPin, verifyReportsPin } from "@/app/auth/reports-pin";

export default function ReportsGate({ onOpen, onCancel }: { onOpen: () => void; onCancel: () => void }) {
  const { t } = useTranslation();
  const [mode] = useState<"app" | "pin" | "open">(() => (isAppLockActive() ? "app" : hasReportsPin() ? "pin" : "open"));
  const [pin, setPin] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Nothing to ask: straight in.
  useEffect(() => { if (mode === "open") onOpen(); }, [mode, onOpen]);
  if (mode === "open") return null;

  if (mode === "app") {
    return <LockScreen title={t("help.moreRequests")} subtitle={t("help.moreRequestsLock")} onUnlock={onOpen} onCancel={onCancel} />;
  }

  const submit = async () => {
    if (busy) return;
    setError(null);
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
          <p className="text-sm text-fg-muted mt-1">{t("help.moreRequestsLock")}</p>
        </div>
        <TextField form="password" inputMode="numeric" autoComplete="off" label={t("help.moreRequestsPin")} value={pin} onChange={(v) => setPin(v.replace(/\D/g, ""))} />
        <InlineError>{error}</InlineError>
        <Button type="submit" block disabled={busy || pin.length === 0}>
          {t("appLock.unlock")}
        </Button>
        <Button type="button" variant="secondary" block onClick={onCancel}>{t("common.cancel")}</Button>
      </form>
    </div>
  );
}
