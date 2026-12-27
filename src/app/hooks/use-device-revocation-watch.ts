import { useEffect } from "react";
import { maybeCheckRevocation } from "@/app/auth/device-revocation";
import { maybeCheckSuspension } from "@/app/auth/device-suspension";
import { storeOpenLocks } from "@/app/lib/removed-devices";
import { SESSION_TOKEN_CHANGED_EVENT } from "@/app/auth/session-token";

/**
 * Wächter für die Geräte-Sperren (Aufgabe 574; seit 685 immer aktiv; seit 1159
 * auch für die Fern-Stilllegung).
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
/** 3435b: the safety tick's pace while the app is in the background. */
const BACKGROUND_TICK_MS = 5 * 60_000;

export function useDeviceRevocationWatch(): void {
  useEffect(() => {
    // 1159: Beide Briefkästen an denselben Kontakt-Momenten. Der Widerruf läuft
    // ZUERST und wird abgewartet: sperrt er, steht `isDeviceLocked()` und die
    // Stilllegung tut nichts mehr — „aus dem Konto geworfen" darf nie zu „kurz
    // zugemacht" verwässert werden. Beide sind selbst-gedrosselt (15 s).
    const run = () => {
      void maybeCheckRevocation()
        .then(() => maybeCheckSuspension())
        // 6931: and the locks this account still owes a removed device.
        .then(() => storeOpenLocks())
        .catch(() => {});
    };
    run();

    const onVisible = () => { if (document.visibilityState === "visible") run(); };
    window.addEventListener("online", run);
    window.addEventListener("focus", run);
    // 2941e: Beide Briefkästen antworten nur dem ausgewiesenen Gerät. Beim
    // kalten Start kommt der Token erst mit dem WS-Handshake — genau dann fragen.
    window.addEventListener(SESSION_TOKEN_CHANGED_EVENT, run);
    document.addEventListener("visibilitychange", onVisible);
    // Sicherheits-Tick: holt das Flag spätestens minütlich (winzige Anfrage,
    // selbst-gedrosselt auf 15 s gegen die übrigen Kontakt-Momente).
    // 3435b: in the background only every BACKGROUND_TICK_MS — an idle phone
    // asked both mailboxes every minute around the clock (#50, #66). The live
    // nudge (`device_revoked`) still checks at once, and coming to the front
    // checks too (`onVisible`).
    let lastTickAt = Date.now();
    const interval = window.setInterval(() => {
      const now = Date.now();
      if (document.visibilityState === "hidden" && now - lastTickAt < BACKGROUND_TICK_MS) return;
      lastTickAt = now;
      run();
    }, 60_000);

    return () => {
      window.removeEventListener("online", run);
      window.removeEventListener("focus", run);
      window.removeEventListener(SESSION_TOKEN_CHANGED_EVENT, run);
      document.removeEventListener("visibilitychange", onVisible);
      window.clearInterval(interval);
    };
  }, []);
}
