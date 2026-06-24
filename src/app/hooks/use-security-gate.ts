import { useEffect, useRef, useState } from "react";
import {
  getSecurityLockSettings,
  isServerReachable,
  SECURITY_LOCK_CHANGED_EVENT,
} from "@/app/auth/security-lock";

/**
 * Sicherheits-Gate (Aufgabe 574e, Schalter 1).
 *
 * Wertet die geräteverlust-Schalter (`security-lock.ts`) aus und meldet, ob die
 * App gerade gesperrt werden muss und warum. Anders als die App-Sperre gibt es
 * hier nichts zu entsperren — das Gate **hebt sich von selbst**, sobald die
 * Bedingung wieder erfüllt ist (reversibel).
 *
 * Schalter 1 (kein Internet → gesperrt):
 *  • `offline`-Event → sofort sperren (ohne auf den Fetch zu warten).
 *  • `online`-Event / Vordergrund-Wechsel / Fokus → erneut auswerten (echter
 *    Erreichbarkeits-Ping gegen unseren Server, hebt das Gate bei Erfolg).
 *
 * KEIN aggressives Eigen-Polling: rein event-getrieben. Ein gemächlicher
 * Wiederhol-Tick läuft NUR solange das Gate zu ist (Erholung erkennen, falls
 * ein `online`-Event ausbleibt) — im offenen Zustand pingt nichts.
 */
export type SecurityGateReason = "offline";

export interface SecurityGateState {
  gated: boolean;
  reason: SecurityGateReason | null;
}

const OPEN: SecurityGateState = { gated: false, reason: null };

export function useSecurityGate(): SecurityGateState {
  const [state, setState] = useState<SecurityGateState>(OPEN);
  // Spiegelt den aktuellen Gate-Zustand für den Wiederhol-Tick, ohne ihn neu
  // aufzusetzen (der Effekt läuft nur einmal).
  const gatedRef = useRef(false);
  gatedRef.current = state.gated;

  useEffect(() => {
    let cancelled = false;

    const apply = (next: SecurityGateState) => {
      if (cancelled) return;
      setState(prev =>
        prev.gated === next.gated && prev.reason === next.reason ? prev : next,
      );
    };

    const evaluate = async () => {
      const settings = getSecurityLockSettings();
      // Kein Schalter aktiv → niemals sperren.
      if (!settings.offlineLockEnabled) {
        apply(OPEN);
        return;
      }
      // Schalter 1: echter Erreichbarkeits-Test.
      const reachable = await isServerReachable();
      apply(reachable ? OPEN : { gated: true, reason: "offline" });
    };

    // Beim Wegfall des Netzes sofort sperren — ohne auf den (dann ohnehin
    // scheiternden) Fetch zu warten.
    const onOffline = () => {
      if (getSecurityLockSettings().offlineLockEnabled) {
        apply({ gated: true, reason: "offline" });
      }
    };
    const onMaybeRecover = () => { void evaluate(); };
    const onVisible = () => {
      if (document.visibilityState === "visible") void evaluate();
    };

    void evaluate();

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onMaybeRecover);
    window.addEventListener("focus", onMaybeRecover);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(SECURITY_LOCK_CHANGED_EVENT, onMaybeRecover);

    // Erholungs-Tick: nur wenn gerade gesperrt, in gemächlichem Takt erneut
    // prüfen (falls ein `online`-Event ausbleibt — Captive-Portal löst sich,
    // Server kommt zurück). Im offenen Zustand pingt nichts.
    const interval = window.setInterval(() => {
      if (gatedRef.current) void evaluate();
    }, 20_000);

    return () => {
      cancelled = true;
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onMaybeRecover);
      window.removeEventListener("focus", onMaybeRecover);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(SECURITY_LOCK_CHANGED_EVENT, onMaybeRecover);
      window.clearInterval(interval);
    };
  }, []);

  return state;
}
