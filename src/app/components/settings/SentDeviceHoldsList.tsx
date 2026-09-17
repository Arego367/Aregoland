/**
 * Neue Geräte, die auf den Verwalter warten — auf dem Kind-Gerät, das ihren Code
 * gelesen hat (1951b).
 *
 * Steht in der Karte „Gerät verbinden", also genau dort, wo getippt wurde (P14).
 * Jeder Eintrag sagt, wie es steht, und auf wen gewartet wird — beim Anzeigen und
 * auf den Weckruf des Servers hin fragt das Gerät nach:
 *
 *  * wartet → der Verwalter als Name, und „Zurückziehen".
 *  * freigegeben (oder es muss niemand mehr Ja sagen) → „Jetzt verbinden": erst
 *    JETZT geht der Konto-Anker an das neue Gerät, auf demselben Weg wie sonst.
 *  * nicht freigegeben (Nein, zurückgezogen, abgelaufen) → „Noch einmal fragen"
 *    oder weg damit.
 *  * gekoppelt → der Eintrag verschwindet.
 */
import { useCallback, useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import {
  loadSentDeviceHolds,
  queryDeviceHold,
  withdrawDeviceHold,
  forgetSentDeviceHold,
  accountGuardianNames,
  joinGuardianNames,
  DEVICE_HOLD_CHANGED_EVENT,
  type DeviceHoldStatus,
  type SentDeviceHold,
} from "@/app/lib/device-hold";
import type { DeviceAddQr } from "@/app/lib/device-pairing";
import LiveRegion from "../LiveRegion";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

export default function SentDeviceHoldsList({
  t, onConnect, busy,
}: {
  t: TFn;
  /** Zustellen (bzw. neu fragen) — derselbe Weg wie nach einem Scan. */
  onConnect: (target: DeviceAddQr) => void;
  /** Die Karte stellt gerade zu — dann nichts doppelt anstoßen. */
  busy?: boolean;
}) {
  const [holds, setHolds] = useState<SentDeviceHold[]>(() => loadSentDeviceHolds());
  // `null`: keine Antwort vom Server — dann steht das auch so da.
  const [status, setStatus] = useState<Record<string, DeviceHoldStatus | null>>({});
  const [withdrawError, setWithdrawError] = useState<string | null>(null);

  const refresh = useCallback(() => {
    const list = loadSentDeviceHolds();
    setHolds(list);
    for (const h of list) {
      void queryDeviceHold(h.target.deviceId)
        .then((s) => {
          if (s === "linked") { forgetSentDeviceHold(h.target.deviceId); return; }
          setStatus((cur) => ({ ...cur, [h.target.deviceId]: s }));
        })
        .catch(() => setStatus((cur) => ({ ...cur, [h.target.deviceId]: null })));
    }
  }, []);

  useEffect(() => {
    refresh();
    window.addEventListener(DEVICE_HOLD_CHANGED_EVENT, refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.removeEventListener(DEVICE_HOLD_CHANGED_EVENT, refresh);
      window.removeEventListener("online", refresh);
    };
  }, [refresh]);

  const name = joinGuardianNames(t, accountGuardianNames());

  // Der Ansage-Bereich (0.1.64) steht IMMER, auch ohne offene Anfrage — leer
  // statt weg. Bis 1745d stand hier `return null`, und die Region kam mit der
  // ersten Anfrage herein: eine Anfrage entsteht aber genau dann, wenn der
  // Mensch schon auf dieser Karte steht (nach dem Scan), und blieb so stumm.
  // Gefunden vom Prüflauf `tests/live-region-guard.smoke.mjs` (Bauform F).
  return (
    <LiveRegion tone="polite" className="space-y-2">
      {holds.map((h) => {
        const id = h.target.deviceId;
        const s = status[id];
        const text = s === undefined
          ? t("deviceHold.sentChecking")
          : s === null
            ? t("deviceHold.sentUnknown")
            : s === "pending"
              ? (name ? t("deviceHold.sentPending", { name }) : t("deviceHold.sentPendingNoName"))
              : s === "approved"
                ? (name ? t("deviceHold.sentApproved", { name }) : t("deviceHold.sentApprovedNoName"))
                : s === "free"
                  ? t("deviceHold.sentFree")
                  : t("deviceHold.sentNone");
        return (
          <NoticeBox
            key={id}
            tone={s === "approved" || s === "free" ? "accent" : s === "none" ? "warning" : "info"}
            icon={<Smartphone size={18} aria-hidden="true" />}
          >
            <div className="space-y-2">
              <p>{text}</p>
              {(s === "approved" || s === "free") && (
                <Button block size="sm" disabled={busy} onClick={() => onConnect(h.target)}>
                  {t("deviceHold.connectNow")}
                </Button>
              )}
              {s === "pending" && (
                <Button
                  block
                  size="sm"
                  variant="secondary"
                  disabled={busy}
                  onClick={() => {
                    setWithdrawError(null);
                    void withdrawDeviceHold(id).catch(() => setWithdrawError(id));
                  }}
                >
                  {t("deviceHold.withdraw")}
                </Button>
              )}
              {s === "none" && (
                <div className="flex gap-2">
                  <Button size="sm" className="flex-1" disabled={busy} onClick={() => onConnect(h.target)}>
                    {t("deviceHold.askAgain")}
                  </Button>
                  <Button size="sm" variant="secondary" className="flex-1" onClick={() => forgetSentDeviceHold(id)}>
                    {t("deviceHold.forget")}
                  </Button>
                </div>
              )}
              {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die
                  Absage beim Erscheinen stumm. */}
              <LiveRegion tone="assertive">
                {withdrawError === id && <p className="text-xs text-danger">{t("deviceHold.withdrawFailed")}</p>}
              </LiveRegion>
            </div>
          </NoticeBox>
        );
      })}
    </LiveRegion>
  );
}
