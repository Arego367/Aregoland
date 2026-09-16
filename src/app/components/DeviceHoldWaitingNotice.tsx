/**
 * Das wartende Gerät sagt, worauf und auf wen es wartet (1951b, P14).
 *
 * Steht dort, wo ein Gerät einem Konto beitritt: im Einstieg (Wahl der Wege,
 * „Vorhandenes Konto", Konto zurückholen) und im Zeigen-Zweig der Geräte-Karte.
 * Der Zustand liegt auf dem Gerät ({@link loadDeviceHoldWaiting}) und gilt darum
 * auch nach einem Neustart; beim Anzeigen fragt das Gerät beim Server nach, wie
 * es steht. Heißt die Antwort „nicht freigegeben", wird der gemerkte Hinweis —
 * mit den Namen der Verwalter — gelöscht, und hier steht einmal, dass es nicht
 * freigegeben wurde.
 *
 * Rendert nichts, solange das Gerät auf niemanden wartet.
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { Smartphone, Check } from "lucide-react";
import NoticeBox from "./NoticeBox";
import {
  loadDeviceHoldWaiting,
  refreshOwnDeviceHold,
  holdEndedDeclined,
  joinGuardianNames,
  DEVICE_HOLD_CHANGED_EVENT,
  type DeviceHoldWaiting,
} from "@/app/lib/device-hold";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

export default function DeviceHoldWaitingNotice({ t }: { t: TFn }) {
  const [waiting, setWaiting] = useState<DeviceHoldWaiting | null>(() => loadDeviceHoldWaiting());
  const [declined, setDeclined] = useState(false);
  const wasWaiting = useRef(waiting !== null);

  // Neu lesen — auch nach dem Weckruf des Servers, bei dem `onDeviceHoldChanged`
  // schon nachgefragt hat. Ging das Warten mit „nicht freigegeben" zu Ende,
  // steht das hier einmal da.
  const reload = useCallback(() => {
    const next = loadDeviceHoldWaiting();
    if (next) wasWaiting.current = true;
    else if (wasWaiting.current && holdEndedDeclined()) setDeclined(true);
    setWaiting(next);
  }, []);

  const ask = useCallback(() => {
    void refreshOwnDeviceHold().then(reload);
  }, [reload]);

  useEffect(() => {
    ask();
    window.addEventListener(DEVICE_HOLD_CHANGED_EVENT, reload);
    window.addEventListener("online", ask);
    return () => {
      window.removeEventListener(DEVICE_HOLD_CHANGED_EVENT, reload);
      window.removeEventListener("online", ask);
    };
  }, [ask, reload]);

  // Die Region steht immer im Baum und wechselt nur ihren Inhalt: der Hinweis
  // kommt, während der Mensch schon hier ist (0.1.13).
  const name = waiting ? joinGuardianNames(t, waiting.guardianNames) : null;
  return (
    <div role="status" aria-live="polite" className={waiting || declined ? undefined : "sr-only"}>
      {waiting ? (
        <NoticeBox
          tone={waiting.approved ? "accent" : "info"}
          icon={waiting.approved ? <Check size={18} aria-hidden="true" /> : <Smartphone size={18} aria-hidden="true" />}
        >
          <p>
            {waiting.approved
              ? (name ? t("deviceHold.waitingApproved", { name }) : t("deviceHold.waitingApprovedNoName"))
              : (name ? t("deviceHold.waiting", { name }) : t("deviceHold.waitingNoName"))}
          </p>
        </NoticeBox>
      ) : declined ? (
        <NoticeBox tone="warning">
          <p>{t("deviceHold.waitingDeclined")}</p>
        </NoticeBox>
      ) : null}
    </div>
  );
}
