import { useEffect, useRef } from "react";
import { getAutoLockSettings, isAppLockActive } from "@/app/auth/app-lock";

/**
 * Auto-Sperre (Aufgabe 574d, Schalter 3).
 *
 * Sperrt die App von selbst wieder — nach einer Zeit ohne Nutzung und/oder beim
 * Wechsel in den Hintergrund. Wirkt nur, wenn überhaupt eine App-Sperre
 * (PIN/Biometrie) eingerichtet ist; sonst gäbe es nichts, wonach gefragt werden
 * könnte. Rein lokal, kein Server.
 *
 *  • Jede Eingabe (Tippen/Tastatur/Maus/Touch/Scroll) schiebt die
 *    Inaktivitäts-Uhr vor.
 *  • Ein Intervall prüft, ob das Fenster überschritten ist → sperren.
 *  • Beim Verbergen merkt sich der Haken nichts extra: beim Zurückkommen wird
 *    die seit der letzten Aktivität verstrichene Zeit gegen das Fenster geprüft
 *    (der Timer läuft im Hintergrund evtl. nicht). „Im Hintergrund sofort
 *    sperren" greift dagegen direkt beim Verbergen.
 *
 * Die Einstellungen werden bei jedem Tick frisch gelesen — ein Umschalten in
 * den Einstellungen wirkt also ohne Neustart.
 */
export function useAutoLock(opts: { locked: boolean; onLock: () => void }): void {
  const { locked, onLock } = opts;
  const lastActiveRef = useRef<number>(Date.now());
  const onLockRef = useRef(onLock);
  onLockRef.current = onLock;

  useEffect(() => {
    // Schon gesperrt → keine Verfolgung nötig.
    if (locked) return;

    const markActive = () => {
      lastActiveRef.current = Date.now();
    };
    // (Wieder-)Start gilt als Aktivität.
    markActive();

    const maybeLockForIdle = () => {
      if (!isAppLockActive()) return;
      const s = getAutoLockSettings();
      if (!s.idleEnabled) return;
      if (Date.now() - lastActiveRef.current >= s.idleMs) {
        onLockRef.current();
      }
    };

    const onVisibility = () => {
      if (document.visibilityState === "hidden") {
        if (!isAppLockActive()) return;
        const s = getAutoLockSettings();
        if (s.lockOnBackground) onLockRef.current();
      } else if (document.visibilityState === "visible") {
        maybeLockForIdle();
      }
    };

    const activityEvents: (keyof DocumentEventMap)[] = [
      "pointerdown",
      "keydown",
      "touchstart",
      "wheel",
      "mousemove",
    ];
    for (const ev of activityEvents) {
      document.addEventListener(ev, markActive, { passive: true });
    }
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("focus", maybeLockForIdle);

    const interval = window.setInterval(maybeLockForIdle, 15_000);

    return () => {
      for (const ev of activityEvents) document.removeEventListener(ev, markActive);
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("focus", maybeLockForIdle);
      window.clearInterval(interval);
    };
  }, [locked]);
}
