import { useEffect } from "react";
import { maybeCheckRevocation } from "@/app/auth/device-revocation";

/**
 * Wächter für die Geräte-Selbstlöschung (Aufgabe 574, Schalter 4).
 *
 * Stößt die Widerruf-Prüfung (`maybeCheckRevocation`) an natürlichen „jetzt
 * online / wieder im Vordergrund"-Momenten an: beim Mounten, bei `online`,
 * Fokus, Sichtbarkeit und als gemächlicher Sicherheits-Tick. `maybeCheckRevocation`
 * ist selbst-drosselnd und ein reiner No-op, solange Schalter 4 aus ist (Default)
 * — der Tick kostet dann nichts. Die eigentliche Prüfung läuft zusätzlich an den
 * ohnehin laufenden Server-Kontaktstellen (presence_update in use-inbox-listener).
 */
export function useDeviceRevocationWatch(): void {
  useEffect(() => {
    const run = () => { void maybeCheckRevocation(); };
    run();

    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    window.addEventListener("online", run);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", onVisible);
    // Sicherheits-Tick: armiert (Schalter 4 an) holt das Flag spätestens minütlich;
    // ohne Schalter 4 ist es ein sofort zurückkehrender No-op-Aufruf.
    const interval = window.setInterval(run, 60_000);

    return () => {
      window.removeEventListener("online", run);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(interval);
    };
  }, []);
}
