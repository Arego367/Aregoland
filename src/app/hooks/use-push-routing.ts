import { useEffect } from "react";
import type { UserIdentity } from "@/app/auth/identity";
import { getSigningKey } from "@/app/auth/identity";
import { syncWeatherWidgetOnce } from "@/app/lib/weather";
import { ensureWebPushSubscription, disableWebPushSubscription } from "@/app/lib/web-push";
import { syncReminderSchedule } from "@/app/lib/reminder-sync";

/**
 * Native shell push integration:
 *  - 1052: FCM token registration via Capacitor/native bridge (no-op in browser).
 *  - 350a: Web-Push-Abo (VAPID) für Browser/PWA — beim Start anlegen, wenn die
 *    Browser-Erlaubnis schon vorliegt und Master-Push an ist. Reagiert auf das
 *    `aregoland:notifications-changed`-Event (NotificationsTab), um beim Ein-/
 *    Ausschalten von Push das Abo nachzuziehen bzw. abzumelden.
 *  - 1311: weather widget — pushes the active location once on start and listens
 *    to the native `aregolandnative:open-weather` event (triggered when the user
 *    taps the home-screen widget).
 */
export function usePushRouting(opts: {
  identity: UserIdentity | null;
  onOpenWeather: () => void;
}) {
  const { identity, onOpenWeather } = opts;

  useEffect(() => {
    if (!identity) return;
    let cleanup: (() => void) | null = null;
    import("@/app/lib/native/bridge").then(({ setupNativePushRegistration }) => {
      cleanup = setupNativePushRegistration(identity);
    });
    return () => { cleanup?.(); };
  }, [identity?.aregolandId]);

  // Web-Push-Abo (350a) + Reminder-Schedule-Sync (350b): beim Start sicherstellen
  // und auf Settings-/Reminder-Wechsel reagieren.
  useEffect(() => {
    if (!identity) return;
    const signingKey = getSigningKey(identity);
    const aregolandId = identity.aregolandId;
    void ensureWebPushSubscription(aregolandId, signingKey);

    // 350b: Feuer-Zeitpunkte der lokal geplanten Erinnerungen mit dem Server
    // abgleichen → echter Push bei geschlossener App. Debounced, damit Stoß-
    // Aufrufe (z.B. rescheduleAll* oder ein Multi-Device-Sync-Schwung) zu einem
    // Sync gebündelt werden.
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    const doSync = () => { void syncReminderSchedule(aregolandId, signingKey); };
    const scheduleSync = () => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(doSync, 2000);
    };
    scheduleSync(); // initial beim Start

    const onRemindersChanged = () => scheduleSync();
    const onFocus = () => scheduleSync();
    const onVisibility = () => {
      // Beim Schließen/Verstecken sofort (kein Debounce) — der Tab kann gleich
      // weg sein. Beim Sichtbarwerden debounced als Catch-all für Reminder-Typen
      // ohne eigenes Änderungs-Event (Slots/Aufgaben), die offline entstanden.
      if (document.visibilityState === "hidden") doSync();
      else scheduleSync();
    };

    const onNotifChanged = () => {
      let masterOn = true;
      try { masterOn = (JSON.parse(localStorage.getItem("aregoland_notifications") ?? "{}").push ?? true); } catch { /* default an */ }
      if (masterOn) void ensureWebPushSubscription(aregolandId, signingKey);
      else void disableWebPushSubscription(aregolandId, signingKey);
      scheduleSync(); // Toggle wirkt auf den Server-Schedule (aus → leerer Satz)
    };

    window.addEventListener("aregoland:notifications-changed", onNotifChanged);
    window.addEventListener("aregoland:reminders-changed", onRemindersChanged);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (syncTimer) clearTimeout(syncTimer);
      window.removeEventListener("aregoland:notifications-changed", onNotifChanged);
      window.removeEventListener("aregoland:reminders-changed", onRemindersChanged);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [identity?.aregolandId]);

  useEffect(() => {
    syncWeatherWidgetOnce();
    window.addEventListener("aregolandnative:open-weather", onOpenWeather);
    return () => window.removeEventListener("aregolandnative:open-weather", onOpenWeather);
  }, [onOpenWeather]);
}
