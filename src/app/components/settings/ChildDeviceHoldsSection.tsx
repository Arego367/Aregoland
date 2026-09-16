/**
 * Neue Geräte der eigenen Kinder — der Verwalter sagt Ja oder Nein (1951b).
 *
 * Aras (1951): „er sollte bei seinem Kind sehen, dass ihr ein neues Gerät
 * eingefügt wurde, stimmt das oder nicht — dann erst soll es zum Kind gehören".
 *
 * Die Liste kommt vom Server ({@link fetchChildDeviceHolds}), nicht aus einem
 * Push: ein Verwalter, der beim Koppeln offline war, sieht den Eintrag, sobald er
 * hier ist (P16). Neu geholt wird beim Öffnen, auf den Weckruf des Servers hin
 * und nach der eigenen Antwort.
 *
 * Zwei Sorten Eintrag, eine Frage: ein Gerät, das auf das Ja WARTET, und eines,
 * das vor dieser Regel schon gekoppelt wurde und nie freigegeben ist. Ja lässt
 * das wartende Gerät koppeln bzw. schaltet das gekoppelte frei; Nein streicht die
 * Frage bzw. nimmt das Gerät aus dem Konto des Kindes. Dieselbe Karte wie die
 * Gruppen-Wünsche daneben (FamilyTab, 1730o) — kein neuer Baustein (P3).
 */
import { useCallback, useEffect, useState } from "react";
import { Check, Smartphone, X } from "lucide-react";
import Button from "../Button";
import Badge from "../Badge";
import InlineError from "../InlineError";
import SettingsCard from "../SettingsCard";
import {
  answerChildDeviceHold,
  fetchChildDeviceHolds,
  CHILD_DEVICE_HOLDS_CHANGED_EVENT,
  type ChildDeviceHold,
} from "@/app/lib/device-hold";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

function holdDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return `${d.getDate().toString().padStart(2, "0")}.${(d.getMonth() + 1).toString().padStart(2, "0")}.${d.getFullYear()}`;
}

function answerErrorText(t: TFn, code: string): string {
  switch (code) {
    case "device_not_verified": return t("settings.childDeviceReplaceErrDevice");
    case "guardian_not_confirmed": return t("settings.coGuardianRemoveErrorNotConfirmed");
    case "child_self_verified": return t("settings.childDeviceHoldSelf");
    default:
      return code.startsWith("network") ? t("settings.childDeviceReplaceErrNetwork") : t("settings.childDeviceHoldFailed");
  }
}

export default function ChildDeviceHoldsSection({
  t, childName,
}: {
  t: TFn;
  /** Name des Kindes zu einer seiner Geräte-Kennungen. */
  childName: (childId: string) => string;
}) {
  const [holds, setHolds] = useState<ChildDeviceHold[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<{ id: string; text: string } | null>(null);

  const refresh = useCallback(() => {
    void fetchChildDeviceHolds().then((list) => { if (list) setHolds(list); });
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener(CHILD_DEVICE_HOLDS_CHANGED_EVENT, refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener(CHILD_DEVICE_HOLDS_CHANGED_EVENT, refresh);
      window.removeEventListener("online", refresh);
    };
  }, [refresh]);

  const answer = async (hold: ChildDeviceHold, approve: boolean) => {
    setBusy(hold.deviceId);
    setError(null);
    const res = await answerChildDeviceHold(hold, approve);
    setBusy(null);
    if (!res.ok) {
      // Die Frage bleibt stehen, und der Grund steht an ihr (P14).
      setError({ id: hold.deviceId, text: answerErrorText(t, res.error) });
      return;
    }
    setHolds((cur) => cur.filter((h) => h.deviceId !== hold.deviceId));
    refresh();
  };

  if (holds.length === 0) return null;

  return (
    <div className="space-y-2">
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 flex items-center gap-2">
        <Smartphone size={14} className="text-icon-teal" aria-hidden="true" />
        {t("settings.childDeviceHoldTitle")}
        <Badge
          form="count"
          tone="accent"
          count={holds.length}
          ariaLabel={`${t("settings.childDeviceHoldTitle")}: ${holds.length}`}
          className="ms-1"
        />
      </h3>
      <SettingsCard padding="none" className="divide-y divide-line">
        {holds.map((hold) => {
          const name = childName(hold.childId);
          const date = holdDate(hold.requestedAt);
          return (
            <div key={hold.deviceId} className="p-4 space-y-3">
              <div className="flex items-start gap-3">
                <div className="w-10 h-10 rounded-full bg-icon-teal-solid flex items-center justify-center text-white shrink-0" aria-hidden="true">
                  <Smartphone size={18} />
                </div>
                <div className="flex-1 min-w-0">
                  <div className="font-medium text-sm text-fg truncate">{hold.deviceName ?? t("settings.childDeviceHoldUnnamed")}</div>
                  <div className="text-xs text-accent mt-1">
                    {hold.state === "unconfirmed"
                      ? t("settings.childDeviceHoldUnconfirmed", { name })
                      : t("settings.childDeviceHoldAttempt", { name })}
                  </div>
                  {date && <div className="text-[11px] text-fg-muted mt-1">{t("settings.activityOnDate", { date })}</div>}
                </div>
              </div>
              <div className="flex gap-2">
                <Button
                  variant="primary"
                  size="sm"
                  className="flex-1"
                  disabled={busy === hold.deviceId}
                  onClick={() => void answer(hold, true)}
                  aria-describedby={error?.id === hold.deviceId ? `device-hold-error-${hold.deviceId}` : undefined}
                >
                  <Check size={14} aria-hidden="true" /> {t("settings.childDeviceHoldYes")}
                </Button>
                <Button
                  variant="secondary"
                  size="sm"
                  className="flex-1"
                  disabled={busy === hold.deviceId}
                  onClick={() => void answer(hold, false)}
                  aria-describedby={error?.id === hold.deviceId ? `device-hold-error-${hold.deviceId}` : undefined}
                >
                  <X size={14} aria-hidden="true" /> {t("settings.childDeviceHoldNo")}
                </Button>
              </div>
              {/* Immer gerendert, nur der Satz ist bedingt (0.1.64, 1745i). */}
              <InlineError id={`device-hold-error-${hold.deviceId}`}>
                {error?.id === hold.deviceId ? error.text : null}
              </InlineError>
            </div>
          );
        })}
      </SettingsCard>
      <p className="text-[11px] text-fg-muted px-2 leading-relaxed">{t("settings.childDeviceHoldHint")}</p>
    </div>
  );
}
