import { useEffect } from "react";
import type { UserIdentity } from "@/app/auth/identity";
import { getSigningKey } from "@/app/auth/identity";
import { syncWeatherWidgetOnce } from "@/app/lib/weather";
import { setupDayWidgetSync } from "@/app/lib/day-widget";
import { ensureWebPushSubscription, disableWebPushSubscription } from "@/app/lib/web-push";
import { syncReminderSchedule, planImmediateSync } from "@/app/lib/reminder-sync";
import { startLocalReminderRunner } from "@/app/lib/reminder-runner";
import { setupReminderReplan } from "@/app/lib/reminder-replan";
import { syncQuietHoursToBackground, QUIET_HOURS_CHANGED_EVENT } from "@/app/lib/quiet-hours";
import { FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";
import { syncNotifSettingsToBackground, defaultPushEnabled } from "@/app/lib/notif-settings";
import { setupNotifTextsSync } from "@/app/lib/notif-texts";
import { setupTrayLanguage } from "@/app/lib/desktop-background";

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
  // The effects below that need only „is there an identity, and which device"
  // hang on this one value (6002: exhaustive-deps sees what they read).
  const deviceId = identity?.deviceId;

  // 2944d #25: Kommt der Import erst nach dem Abräumen an, wird nichts mehr
  // eingerichtet — sonst blieben dessen Zuhörer für immer hängen.
  useEffect(() => {
    if (!identity) return;
    let cleanup: (() => void) | null = null;
    let cancelled = false;
    import("@/app/lib/native/bridge").then(({ setupNativePushRegistration }) => {
      if (!cancelled) cleanup = setupNativePushRegistration(identity);
    });
    return () => { cancelled = true; cleanup?.(); };
  }, [identity?.deviceId]);

  // 550q (Variante B): erlaubte Anruf-Pair-Rooms (Kontakte-only-Gate) in die
  // native Hülle spiegeln und bei Kontakt-/FSK-/Schalter-Änderungen aktuell
  // halten — so klingelt das gesperrte Gerät nur bei Kontakten.
  useEffect(() => {
    if (!deviceId) return;
    let cleanup: (() => void) | null = null;
    let cancelled = false;
    import("@/app/lib/native-call-gate").then(({ setupNativeCallContactsSync }) => {
      if (!cancelled) cleanup = setupNativeCallContactsSync();
    });
    return () => { cancelled = true; cleanup?.(); };
  }, [deviceId]);

  // 3495cd: the muted chats into the shells — a wake-up naming only muted
  // chats posts nothing there, even with the app closed.
  useEffect(() => {
    if (!deviceId) return;
    let cleanup: (() => void) | null = null;
    let cancelled = false;
    import("@/app/lib/muted-wake-mirror").then(({ setupMutedChatsMirror }) => {
      if (!cancelled) cleanup = setupMutedChatsMirror();
    });
    return () => { cancelled = true; cleanup?.(); };
  }, [deviceId]);

  // 2944d #2: Den ganzen Erinnerungs-Plan neu rechnen — beim Start dieser
  // Identität, täglich, beim Wiederkommen, bei Zeitzonen- und Sprachwechsel.
  useEffect(() => (deviceId ? setupReminderReplan(deviceId) : undefined), [deviceId]);

  // Web-Push-Abo (350a) + Reminder-Schedule-Sync (350b): beim Start sicherstellen
  // und auf Settings-/Reminder-Wechsel reagieren.
  useEffect(() => {
    if (!identity) return;
    const signingKey = getSigningKey(identity);
    const deviceId = identity.deviceId;
    const publicKeyJwk = identity.publicKeyJwk;
    // 2941c: Die Anmeldung beim Start kann scheitern (Netz, Server kurz weg). Bis
    // sie einmal sitzt, beim nächsten Fokus/Sichtbarwerden erneut versuchen —
    // sonst bleibt das Gerät bis zum nächsten Neustart ohne Weckadresse.
    let webPushOk = false;
    const ensureWebPush = () => {
      void ensureWebPushSubscription(deviceId, signingKey, publicKeyJwk).then((ok) => { webPushOk = ok; });
    };
    ensureWebPush();

    // 350b: Feuer-Zeitpunkte der lokal geplanten Erinnerungen mit dem Server
    // abgleichen → echter Push bei geschlossener App. Debounced, damit Stoß-
    // Aufrufe (z.B. rescheduleAll* oder ein Multi-Device-Sync-Schwung) zu einem
    // Sync gebündelt werden.
    let syncTimer: ReturnType<typeof setTimeout> | null = null;
    const doSync = () => { void syncReminderSchedule(deviceId, signingKey, publicKeyJwk); };
    const scheduleSync = () => {
      if (syncTimer) clearTimeout(syncTimer);
      syncTimer = setTimeout(doSync, 2000);
    };
    scheduleSync(); // initial beim Start

    // 1243: Der sofortige Weg (App wird versteckt) bekommt eine Untergrenze.
    // Flattert die Sichtbarkeit — Berechtigungs-Dialog, Teilen-Blatt, Bildschirm
    // an/aus —, lief er bisher pro Wechsel; im Mitschnitt zu Support #108 wurden
    // daraus dutzende Server-Anfragen in 35 Sekunden. Ein Wechsel innerhalb der
    // Pause wird nicht verworfen, sondern EINMALIG ans Ende der Pause gehängt
    // (Nachlauf). Die Entscheidung selbst steckt in `planImmediateSync`, damit
    // sie prüfbar ist; hier hängt nur der Zeitgeber daran.
    let lastImmediateSyncAt = 0;
    let trailingTimer: ReturnType<typeof setTimeout> | null = null;
    const syncNowOrTrailing = () => {
      const wait = planImmediateSync({
        now: Date.now(),
        lastSyncAt: lastImmediateSyncAt,
        trailingPending: trailingTimer !== null,
      });
      if (wait === null) return; // Nachlauf steht schon
      if (wait === 0) {
        lastImmediateSyncAt = Date.now();
        doSync();
        return;
      }
      trailingTimer = setTimeout(() => {
        trailingTimer = null;
        lastImmediateSyncAt = Date.now();
        doSync();
      }, wait);
    };

    const onRemindersChanged = () => scheduleSync();
    const onFocus = () => {
      if (!webPushOk) ensureWebPush();
      scheduleSync();
    };
    const onVisibility = () => {
      // Beim Schließen/Verstecken sofort (kein Debounce) — der Tab kann gleich
      // weg sein. Beim Sichtbarwerden debounced als Catch-all für Reminder-Typen
      // ohne eigenes Änderungs-Event (Slots/Aufgaben), die offline entstanden.
      if (document.visibilityState === "hidden") syncNowOrTrailing();
      else {
        if (!webPushOk) ensureWebPush();
        scheduleSync();
      }
    };

    const onNotifChanged = () => {
      let masterOn = defaultPushEnabled();
      try { masterOn = (JSON.parse(localStorage.getItem("aregoland_notifications") ?? "{}").push ?? defaultPushEnabled()); } catch { /* kontoabhängiger Default */ }
      if (masterOn) ensureWebPush();
      else {
        webPushOk = true; // aus = nichts nachzuholen
        void disableWebPushSubscription(deviceId, signingKey, publicKeyJwk);
      }
      scheduleSync(); // Toggle wirkt auf den Server-Schedule (aus → leerer Satz)
    };

    // 2944d #10: Der Service Worker hat Fälliges ans Ende der Ruhezeit
    // verschoben — der Server soll den neuen Zeitpunkt kennen.
    const onSwMessage = (e: MessageEvent) => {
      if ((e.data as { type?: string } | null)?.type === "reminders-deferred") scheduleSync();
    };
    const swc = typeof navigator !== "undefined" && "serviceWorker" in navigator ? navigator.serviceWorker : null;
    swc?.addEventListener("message", onSwMessage);
    window.addEventListener("aregoland:notifications-changed", onNotifChanged);
    window.addEventListener("aregoland:reminders-changed", onRemindersChanged);
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      if (syncTimer) clearTimeout(syncTimer);
      if (trailingTimer) clearTimeout(trailingTimer);
      swc?.removeEventListener("message", onSwMessage);
      window.removeEventListener("aregoland:notifications-changed", onNotifChanged);
      window.removeEventListener("aregoland:reminders-changed", onRemindersChanged);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [identity?.deviceId]);

  // Lokaler Erinnerungs-Läufer: arbeitet den Plan dort ab, wo es weder einen
  // Service Worker noch einen Betriebssystem-Wecker gibt (PC-App). Prüft das
  // selbst und macht sonst nichts — kein Netz, kein Server.
  useEffect(() => {
    return startLocalReminderRunner();
  }, []);

  useEffect(() => {
    syncWeatherWidgetOnce();
    window.addEventListener("aregolandnative:open-weather", onOpenWeather);
    return () => window.removeEventListener("aregolandnative:open-weather", onOpenWeather);
  }, [onOpenWeather]);

  // 697: Alltag-Homescreen-Widgets („Heute" + „Monat") — beim Start einmal
  // spiegeln und bei jeder Alltag-Änderung/Theme-Wechsel neu (debounced). No-Op
  // im Browser (die native Brücke prüft die Android-Hülle selbst).
  useEffect(() => {
    return setupDayWidgetSync();
  }, []);

  // 446f: Ruhezeit-Fenster beim Start in die Hintergrund-Pfade spiegeln
  // (Android-Hülle + Service-Worker), damit sie auch bei geschlossener App
  // greifen. Änderungen feuern QUIET_HOURS_CHANGED_EVENT und syncen selbst;
  // dieser Effekt deckt den frischen Start (z.B. vom Verwalter vorgesetzte
  // Ruhezeiten aus einer früheren Sitzung) und die SW-Neuregistrierung ab.
  useEffect(() => {
    syncQuietHoursToBackground();
    const onChanged = () => syncQuietHoursToBackground();
    window.addEventListener(QUIET_HOURS_CHANGED_EVENT, onChanged);
    // 2941h: Auch bei einer neuen Stufe. Ab FSK 12 gelten die Verwalter-
    // Ruhezeiten nicht mehr (`loadGuardianQuietHours`), aber gespiegelt wurde
    // nur auf eine Ruhezeit-Änderung — die Android-Hülle und der Service-Worker
    // hielten die Verwalter-Fenster bis zum nächsten App-Start fest.
    window.addEventListener(FSK_UPDATED_EVENT, onChanged);
    return () => {
      window.removeEventListener(QUIET_HOURS_CHANGED_EVENT, onChanged);
      window.removeEventListener(FSK_UPDATED_EVENT, onChanged);
    };
  }, []);

  // 448aj: Die Master-Schalter (push/messages/calls/sounds) beim Start ebenso in
  // die Hintergrund-Pfade spiegeln, damit der FCM-Dienst / SW-Push-Handler sie
  // auch bei geschlossener App kennt. Änderungen syncen schon beim Speichern
  // (saveNotifSettings); dieser Effekt deckt den frischen Start ab.
  useEffect(() => {
    syncNotifSettingsToBackground();
  }, []);

  // 2958: The notification texts of the current language into the same
  // background paths — at start and on every language change. Without them
  // the closed app speaks German whatever the user chose.
  useEffect(() => setupNotifTextsSync(), []);
  // 6785: the PC shell's tray menu in the same language.
  useEffect(() => setupTrayLanguage(), []);
}
