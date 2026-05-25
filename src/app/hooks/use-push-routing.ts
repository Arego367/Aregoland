import { useEffect } from "react";
import type { UserIdentity } from "@/app/auth/identity";
import { syncWeatherWidgetOnce } from "@/app/lib/weather";

/**
 * Native shell push integration:
 *  - 1052: FCM token registration via Capacitor/native bridge (no-op in browser).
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

  useEffect(() => {
    syncWeatherWidgetOnce();
    window.addEventListener("aregolandnative:open-weather", onOpenWeather);
    return () => window.removeEventListener("aregolandnative:open-weather", onOpenWeather);
  }, [onOpenWeather]);
}
