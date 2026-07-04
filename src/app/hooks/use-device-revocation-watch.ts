import { useEffect } from "react";
import { maybeCheckRevocation } from "@/app/auth/device-revocation";

/**
 * Wächter für die Geräte-Selbstlöschung (Aufgabe 574; seit 685 immer aktiv).
 *
 * Stößt die Widerruf-Prüfung (`maybeCheckRevocation`) an natürlichen „jetzt
 * online / wieder im Vordergrund"-Momenten an: beim Mounten, bei `online`,
 * Fokus, Sichtbarkeit und als gemächlicher Sicherheits-Tick — so bekommt ein
 * aus dem Konto entferntes Gerät den Säuberungs-Befehl spätestens beim nächsten
 * Online-Sein (685). `maybeCheckRevocation` ist selbst-drosselnd (15 s). Die
 * Prüfung läuft zusätzlich an den ohnehin laufenden Server-Kontaktstellen
 * (presence_update in use-inbox-listener) und sofort auf den Server-Live-Anstoß
 * `device_revoked`.
 */
export function useDeviceRevocationWatch(): void {
  useEffect(() => {
    const run = () => { void maybeCheckRevocation(); };
    run();

    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    window.addEventListener("online", run);
    window.addEventListener("focus", run);
    document.addEventListener("visibilitychange", onVisible);
    // Sicherheits-Tick: holt das Flag spätestens minütlich (winzige Anfrage,
    // selbst-gedrosselt auf 15 s gegen die übrigen Kontakt-Momente).
    const interval = window.setInterval(run, 60_000);

    return () => {
      window.removeEventListener("online", run);
      window.removeEventListener("focus", run);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(interval);
    };
  }, []);
}
