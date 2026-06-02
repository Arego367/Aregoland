import { useEffect } from "react";
import type { UserIdentity } from "@/app/auth/identity";
import { getSigningKey } from "@/app/auth/identity";
import { syncWeatherWidgetOnce } from "@/app/lib/weather";
import { ensureWebPushSubscription, disableWebPushSubscription } from "@/app/lib/web-push";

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

  // Web-Push-Abo (350a): beim Start sicherstellen + auf Settings-Wechsel reagieren.
  useEffect(() => {
    if (!identity) return;
    const signingKey = getSigningKey(identity);
    void ensureWebPushSubscription(identity.aregolandId, signingKey);

    const onNotifChanged = () => {
      let masterOn = true;
      try { masterOn = (JSON.parse(localStorage.getItem("aregoland_notifications") ?? "{}").push ?? true); } catch { /* default an */ }
      if (masterOn) void ensureWebPushSubscription(identity.aregolandId, signingKey);
      else void disableWebPushSubscription(identity.aregolandId, signingKey);
    };
    window.addEventListener("aregoland:notifications-changed", onNotifChanged);
    return () => window.removeEventListener("aregoland:notifications-changed", onNotifChanged);
  }, [identity?.aregolandId]);

  useEffect(() => {
    syncWeatherWidgetOnce();
    window.addEventListener("aregolandnative:open-weather", onOpenWeather);
    return () => window.removeEventListener("aregolandnative:open-weather", onOpenWeather);
  }, [onOpenWeather]);
}
