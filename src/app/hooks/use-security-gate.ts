import { useEffect, useRef, useState } from "react";
import {
  getSecurityLockSettings,
  isContactStale,
  isLastContactLatched,
  isServerReachable,
  latchLastContactLock,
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
 * Eskalation von Schalter 2 (1011c, `lastContactEudiEnabled`): Läuft das Fenster
 * mit eingeschalteter Eskalation ab, **rastet** die Sperre ein (Riegel im
 * Speicher) und der Grund heißt `stale-contact-eudi`. Ab da gilt: kein
 * Selbst-Öffnen mehr — weder durch einen frischen Kontakt noch durch einen
 * frischen Zeitstempel. Nur der lokal verglichene EUDI-Hash hebt sie auf
 * (`AccountLockedModal`, `unlockLastContactByEudi`). Ohne den Riegel wäre die
 * Eskalation wirkungslos: ein wieder online gebrachtes Gerät stempelt sofort
 * einen frischen Kontakt, und die Sperre fiele von allein — genau der Fall, den
 * sie schließen soll.
 *
 * KEIN aggressives Eigen-Polling: Schalter 1 ist event-getrieben (Netz-Ping nur
 * bei Events bzw. solange gesperrt), Schalter 2 vergleicht nur Zeitstempel.
 */
export type SecurityGateReason = "offline" | "stale-contact" | "stale-contact-eudi";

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
    // 2941j: Jede Auswertung zieht eine Nummer. Überlappen sich zwei (Fokus +
    // Sichtbarkeit + `online` feuern gern zusammen), darf das Ergebnis einer
    // ÄLTEREN, deren Netz-Ping länger brauchte, das einer neueren nicht
    // überschreiben — sonst öffnete ein spät heimkehrendes „erreichbar" das Gate,
    // das `offline` gerade geschlossen hatte. `offline` und ein frischer Kontakt
    // ziehen ebenfalls eine Nummer und entwerten damit, was noch unterwegs ist.
    let evalGen = 0;

    const apply = (next: SecurityGateState) => {
      if (cancelled) return;
      setState(prev =>
        prev.gated === next.gated && prev.reason === next.reason ? prev : next,
      );
    };

    /**
     * Steht der Riegel der eskalierten Tage-Sperre? Nur dann, wenn die Sperre
     * UND ihre Eskalation auch wirklich eingeschaltet sind — ein übrig
     * gebliebener Riegel zu einer abgeschalteten Sperre darf niemanden
     * aussperren (`setSecurityLockSettings` räumt ihn beim Ausschalten ohnehin
     * weg; das hier ist der Gürtel zum Hosenträger).
     */
    const latched = (settings: ReturnType<typeof getSecurityLockSettings>) =>
      settings.lastContactLockEnabled && settings.lastContactEudiEnabled && isLastContactLatched();

    /**
     * Welcher Grund gilt beim abgelaufenen Fenster — und bei eingeschalteter
     * Eskalation wird dabei der Riegel eingelegt. Das Einlegen gehört genau
     * hierher: es ist der Moment, in dem die Bedingung zuschlägt. Später ist der
     * Zustand womöglich schon wieder frisch (das Gerät geht online), und dann
     * gäbe es nichts mehr einzulegen.
     */
    const staleReason = (
      settings: ReturnType<typeof getSecurityLockSettings>,
    ): SecurityGateReason => {
      if (!settings.lastContactEudiEnabled) return "stale-contact";
      latchLastContactLock();
      return "stale-contact-eudi";
    };

    // Volle Auswertung (darf das Netz pingen). Reihenfolge: der Riegel zuerst —
    // er ist die einzige Sperre, die sich NICHT von selbst hebt, und seine
    // Meldung („gib deinen Hash ein") ist die einzige, die weiterhilft. Dann
    // Schalter 1 (klar handlungsweisend: „verbinde dich"), dann Schalter 2.
    const evaluate = async () => {
      const gen = ++evalGen;
      const settings = getSecurityLockSettings();
      if (latched(settings)) {
        apply({ gated: true, reason: "stale-contact-eudi" });
        return;
      }
      if (!settings.offlineLockEnabled && !settings.lastContactLockEnabled) {
        apply(OPEN);
        return;
      }
      // Schalter 1: echter Erreichbarkeits-Test.
      if (settings.offlineLockEnabled) {
        const reachable = await isServerReachable();
        if (cancelled || gen !== evalGen) return;
        if (!reachable) {
          apply({ gated: true, reason: "offline" });
          return;
        }
        // Erreichbar = gültiger Kontakt → Stempel für Schalter 2 frisch halten.
        recordContact();
      }
      // Schalter 2: rein lokaler Zeitstempel-Vergleich.
      if (settings.lastContactLockEnabled && isContactStale(settings.lastContactWindowMs)) {
        apply({ gated: true, reason: staleReason(settings) });
        return;
      }
      apply(OPEN);
    };

    // Lokaler Tick (kein Netz): erkennt das Ablaufen des Kontakt-Fensters auch
    // im offenen Zustand. Sperrt nur, öffnet nie (das Öffnen läuft über Events).
    const watchStaleLocal = () => {
      const settings = getSecurityLockSettings();
      if (latched(settings)) {
        apply({ gated: true, reason: "stale-contact-eudi" });
        return;
      }
      if (!settings.lastContactLockEnabled) return;
      if (isContactStale(settings.lastContactWindowMs)) {
        apply({ gated: true, reason: staleReason(settings) });
      }
    };

    // Beim Wegfall des Netzes sofort sperren — ohne auf den (dann ohnehin
    // scheiternden) Fetch zu warten. Steht der Riegel, bleibt seine Meldung
    // stehen: „verbinde dich" wäre dort ein falscher Rat, denn Verbinden hilft
    // gegen den Riegel nichts.
    const onOffline = () => {
      evalGen++;
      const settings = getSecurityLockSettings();
      if (latched(settings)) return;
      if (settings.offlineLockEnabled) {
        apply({ gated: true, reason: "offline" });
      }
    };
    const onMaybeRecover = () => { void evaluate(); };
    const onVisible = () => {
      if (document.visibilityState === "visible") void evaluate();
    };
    // Ein gültiger Kontakt beweist Erreichbarkeit UND Frische → Gate auf, kein Ping.
    // ABER: gegen den eingerasteten Riegel richtet er nichts aus. Das ist der
    // ganze Zweck der Eskalation — ein gestohlenes Gerät ans Netz zu hängen darf
    // die Sperre nicht öffnen.
    const onContact = () => {
      if (latched(getSecurityLockSettings())) return;
      evalGen++;
      apply(OPEN);
    };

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
