/**
 * „Einstellungen fürs Melden" (3384, card 0.1.104) — the page's body, shown
 * under „Weitere Anliegen" and from the gear of the report window. Three
 * switches, title only: „Für mich speichern", „Nachrichten davor
 * mitschicken" (both on by default, report-settings.ts) and „PIN für
 * „Weitere Anliegen"" (off by default). Switching the PIN on unfolds its
 * fields; switching it off removes it. With an app lock the place already
 * asks that lock — the switch then stands on and cannot be tapped. At the
 * bottom the way into the manual (0.1.34).
 */
import { useEffect, useState } from "react";
import { KeyRound, Lock, MessageSquare } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import TextField from "./TextField";
import InlineError from "./InlineError";
import HelpLink from "./HelpLink";
import ReportSwitchRow from "./ReportSwitchRow";
import { isAppLockActive } from "@/app/auth/app-lock";
import { clearReportsPin, hasReportsPin, isValidReportsPin, setReportsPin } from "@/app/auth/reports-pin";
import { loadReportSettings, saveReportSettings, REPORT_SETTINGS_EVENT, type ReportSettings } from "@/app/lib/report-settings";
import { CARDS_CORE_READY_EVENT } from "@/app/lib/core/app-core";

export default function ReportSettingsPanel({ onOpenHelp }: { onOpenHelp?: () => void }) {
  const { t } = useTranslation();
  const [s, setS] = useState<ReportSettings>(loadReportSettings);
  const appLock = isAppLockActive();
  const [pinSet, setPinSet] = useState(hasReportsPin);
  // The fields stand open while a new PIN is being set.
  const [pinOpen, setPinOpen] = useState(false);
  const [pin, setPin] = useState("");
  const [again, setAgain] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const read = () => setS(loadReportSettings());
    window.addEventListener(REPORT_SETTINGS_EVENT, read);
    // Read from the core's cards module (card 0.134.5): again once it stands.
    window.addEventListener(CARDS_CORE_READY_EVENT, read);
    return () => {
      window.removeEventListener(REPORT_SETTINGS_EVENT, read);
      window.removeEventListener(CARDS_CORE_READY_EVENT, read);
    };
  }, []);

  const set = (patch: Partial<ReportSettings>) => {
    if (saveReportSettings(patch)) setS((x) => ({ ...x, ...patch }));
  };

  const pinOn = appLock || pinSet || pinOpen;
  const togglePin = () => {
    if (appLock) return;
    if (pinSet) {
      clearReportsPin();
      setPinSet(false);
      return;
    }
    setPinOpen((o) => !o);
    setPin("");
    setAgain("");
    setError(null);
  };

  const submit = async () => {
    if (busy) return;
    setError(null);
    if (!isValidReportsPin(pin)) return setError(t("help.moreRequestsPinShort"));
    if (pin !== again) return setError(t("help.moreRequestsPinMismatch"));
    setBusy(true);
    await setReportsPin(pin);
    setBusy(false);
    setPinSet(true);
    setPinOpen(false);
    setPin("");
    setAgain("");
  };

  return (
    <div className="flex flex-col gap-3">
      <ReportSwitchRow on={s.keepCopy} onToggle={() => set({ keepCopy: !s.keepCopy })} icon={<Lock size={18} />} tone="warning" label={t("chat.report.keep")} />
      <ReportSwitchRow on={s.sendEarlier} onToggle={() => set({ sendEarlier: !s.sendEarlier })} icon={<MessageSquare size={18} />} tone="accent" label={t("chat.report.earlierLabel")} />
      <ReportSwitchRow on={pinOn} onToggle={togglePin} disabled={appLock} icon={<KeyRound size={18} />} tone="accent" label={t("help.reportSettingsPin")} />
      {pinOpen && !pinSet && !appLock && (
        <form className="flex flex-col gap-3" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
          <TextField form="password" inputMode="numeric" autoComplete="off" label={t("help.moreRequestsPin")} value={pin} onChange={(v) => setPin(v.replace(/\D/g, ""))} />
          <TextField form="password" inputMode="numeric" autoComplete="off" label={t("help.moreRequestsPinAgain")} value={again} onChange={(v) => setAgain(v.replace(/\D/g, ""))} />
          <p className="text-xs text-fg-muted">{t("help.reportSettingsPinMin")}</p>
          <InlineError>{error}</InlineError>
          <Button type="submit" block disabled={busy || pin.length === 0}>{t("help.moreRequestsPinSet")}</Button>
        </form>
      )}
      <HelpLink file="4 Menschen Bedienung.md" section="Jemanden melden" label={t("help.reportSettingsMore")} onOpenHelp={onOpenHelp} />
    </div>
  );
}
