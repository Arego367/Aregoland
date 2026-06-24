import { useEffect, useRef, useState } from "react";
import {
  getSecurityLockSettings,
  isContactStale,
  isServerReachable,
  recordContact,
  SECURITY_CONTACT_EVENT,
  SECURITY_LOCK_CHANGED_EVENT,
} from "@/app/auth/security-lock";

/**
 * Sicherheits-Gate (Aufgabe 574, Schalter 1 + 2).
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
 * Schalter 2 (letzter Kontakt zu lange her → gesperrt):
 *  • Rein lokaler Zeitstempel-Vergleich (`isContactStale`) — KEINE Netz-Anfrage.
 *    Der Stempel wird an den ohnehin laufenden Erfolgs-Stellen gesetzt
 *    (`recordContact` in device-sync/use-inbox-listener).
 *  • Ein neuer gültiger Kontakt (`SECURITY_CONTACT_EVENT`) öffnet das Gate sofort
 *    — er beweist zugleich Erreichbarkeit und Frische, daher ohne Netz-Ping.
 *  • Ein gemächlicher Tick erkennt das Ablaufen des Fensters auch im offenen
 *    Zustand (rein lokal, kein Netz).
 *
 * KEIN aggressives Eigen-Polling: Schalter 1 ist event-getrieben (Netz-Ping nur
 * bei Events bzw. solange gesperrt), Schalter 2 vergleicht nur Zeitstempel.
 */
export type SecurityGateReason = "offline" | "stale-contact";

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

    // Volle Auswertung (darf das Netz pingen): Schalter 1 zuerst (er liefert die
    // klar handlungsweisende Meldung „verbinde dich"), dann Schalter 2 (lokal).
    const evaluate = async () => {
      const settings = getSecurityLockSettings();
      if (!settings.offlineLockEnabled && !settings.lastContactLockEnabled) {
        apply(OPEN);
        return;
      }
      // Schalter 1: echter Erreichbarkeits-Test.
      if (settings.offlineLockEnabled) {
        const reachable = await isServerReachable();
        if (cancelled) return;
        if (!reachable) {
          apply({ gated: true, reason: "offline" });
          return;
        }
        // Erreichbar = gültiger Kontakt → Stempel für Schalter 2 frisch halten.
        recordContact();
      }
      // Schalter 2: rein lokaler Zeitstempel-Vergleich.
      if (settings.lastContactLockEnabled && isContactStale(settings.lastContactWindowMs)) {
        apply({ gated: true, reason: "stale-contact" });
        return;
      }
      apply(OPEN);
    };

    // Lokaler Tick (kein Netz): erkennt das Ablaufen des Kontakt-Fensters auch
    // im offenen Zustand. Sperrt nur, öffnet nie (das Öffnen läuft über Events).
    const watchStaleLocal = () => {
      const settings = getSecurityLockSettings();
      if (!settings.lastContactLockEnabled) return;
      if (isContactStale(settings.lastContactWindowMs)) {
        apply({ gated: true, reason: "stale-contact" });
      }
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
    // Ein gültiger Kontakt beweist Erreichbarkeit UND Frische → Gate auf, kein Ping.
    const onContact = () => { apply(OPEN); };

    void evaluate();

    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onMaybeRecover);
    window.addEventListener("focus", onMaybeRecover);
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener(SECURITY_LOCK_CHANGED_EVENT, onMaybeRecover);
    window.addEventListener(SECURITY_CONTACT_EVENT, onContact);

    // Tick: solange gesperrt → volle Auswertung (Erholung erkennen, Schalter 1
    // braucht ggf. den Netz-Ping). Im offenen Zustand → nur der lokale
    // Stale-Wächter (Schalter 2); für Schalter 1 pingt offen nichts.
    const interval = window.setInterval(() => {
      if (gatedRef.current) void evaluate();
      else watchStaleLocal();
    }, 20_000);

    return () => {
      cancelled = true;
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onMaybeRecover);
      window.removeEventListener("focus", onMaybeRecover);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener(SECURITY_LOCK_CHANGED_EVENT, onMaybeRecover);
      window.removeEventListener(SECURITY_CONTACT_EVENT, onContact);
      window.clearInterval(interval);
    };
  }, []);

  return state;
}
