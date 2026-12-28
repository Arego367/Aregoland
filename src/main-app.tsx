
  import { createRoot } from "react-dom/client";
  import App from "./app/App";
  import "./styles/index.css";
  // 501c: Dokument fest an den sichtbaren Bereich nageln (nur App, nicht die
  // öffentlichen Seiten). Verhindert das Ziehen/Overscrollen hinter Kamera und
  // System-Navigationsleiste auf Android.
  import "./styles/app-lock.css";
  import { i18nReady, hasChosenLanguage, takePendingLanguage, setLanguage, ensureChosenLanguage } from "./i18n/i18n";
  import { setupTrayLanguage } from "./app/lib/desktop-background";
  import { sayLanguageUnavailable } from "./app/lib/language-start-notice";
  import { followLateLanguageChoice } from "./app/lib/language-late-choice";
  import { sayBootStuck } from "./app/lib/boot-stuck-notice";
  import { installBundleIntegrityHeader } from "./app/lib/bundle-integrity";
  import { startSilentAutoUpdate } from "./app/lib/version-sync";
  import { hideBootSplash } from "./app/lib/boot-splash";
  import { takeBootWatchdogReload } from "./app/lib/chunk-reload-guard";
  import { finishBoot } from "./app/lib/load-times";
  import { initNativeBridge, drainNativeColdStartCalls, nativeAckNotificationTarget } from "./app/lib/native/bridge";
  import { takeSavesOnAndroid } from "./app/lib/native/saves";
  import { initBootCallInbox, peekBootAcceptedCall } from "./app/lib/boot-call";
  import { initCallDiagnostics, mirrorCallDiagnosticsSwitch } from "./app/lib/call-diagnostics";
  import { initDiagnosticsProbes, logDiag } from "./app/lib/diagnostics";
  import { startDiagnosticsAutoSend } from "./app/lib/diagnostics-auto-send";
  import { NOTIFICATION_TAP_SETTLED_EVENT } from "./app/lib/notification-target";
import { initNotificationTargetInbox, peekPendingNotificationTarget } from "./app/lib/notification-tap";
import { diagErrorText } from "./app/lib/diag-error";
  import { initOutdatedNotificationTargetNotice } from "./app/lib/notification-outdated-notice";
  import { initTestNotificationInbox } from "./app/lib/test-notification";
  import { initTurnPrefetch } from "./app/lib/p2p-manager";
  import { initStoragePersist } from "./app/lib/storage-persist";
  import { restoreShelf } from "./app/lib/local-store";
  import { holdTombstoneWrites } from "./app/lib/device-sync-tombstones";
  import { initStorageMirror } from "./app/lib/native/storage-mirror";
  import { initIdbMirror } from "./app/lib/native/idb-mirror";
  import { initHandover } from "./app/lib/native/handover";
  import { initKeyboardInset } from "./app/lib/keyboard-inset";
  import { watchTextSize } from "./app/lib/text-size-watch";
  import { preloadLandingScreen, reloadForTestPieces } from "./app/screen-chunks";
  import { isTileReachable } from "./app/lib/tile-gate";
  import { isOnboardingDone } from "./app/auth/fsk";
  import { startTestApp, TEST_APP } from "./app/lib/test-app";
  import { runStartMigrations } from "./app/lib/start-migrations";
  import { isEmbeddedShell } from "./app/lib/server-base";
  import { installDeviceLockNetworkGate, syncDeviceLockToServiceWorker } from "./app/auth/device-lock";

  // 7185: before anything reads the stored data for the screen.
  runStartMigrations();

  // 1261d: Vor dem ersten fetch — wickelt window.fetch ein, sodass jedes
  // Same-Origin-Request den lokalen Bundle-Commit mitschickt. Der Signaling-
  // Server vergleicht gegen seine known-commits-Liste und loggt Unbekannte.
  installBundleIntegrityHeader();

  // 1029: Netz-Riegel der Geräte-Sperre — bewusst NACH dem Integritäts-Wrapper,
  // damit er AUSSEN liegt: ist das Gerät gesperrt, wird gar kein Aufruf mehr
  // gebaut. Ein gesperrtes Gerät hält weder eine HTTP- noch eine WebSocket-
  // Verbindung; ohne Signaling kommt auch keine P2P-Leitung zustande.
  installDeviceLockNetworkGate();
  // Der Service Worker feuert Erinnerungen auch bei zugemachter Seite und sieht
  // den localStorage nicht — ihm den Riegel-Stand bei jedem Start zureichen.
  syncDeviceLockToServiceWorker();

  // 1445t: Das Nachhol-Brett vom letzten Lauf einlesen — was der volle
  // Schlüssel-Speicher damals nicht annahm, liegt in IndexedDB und wird jetzt
  // erneut abgelegt. So früh wie möglich, denn ab hier fragen Warteschlangen
  // synchron ab, ob noch etwas offen ist. Fire-and-forget: der Boot wartet
  // nicht darauf, und gibt es kein IndexedDB, bleibt alles wie vorher.
  // 2079: the returned promise is needed — the language choice can itself be
  // lying on the shelf, and whoever reads it before the shelf has been read
  // back does not read it at all. Still NOT awaited here, only further down
  // before the language decision; by then it is long since through.
  const shelfRestored = restoreShelf();

  // 4182: the deletion notes are written by a two-second timer from here on,
  // once for every change meanwhile (`device-sync-tombstones.ts`) — the core
  // runs since `main.tsx`, the sync not yet.
  holdTombstoneWrites();

  // Support #54: Sicherheitsnetz — sollte der native Bridge-Init unerwartet
  // hängen (Render käme dann nie), den Nutzer nicht ewig auf dem Ladezustand
  // sitzen lassen. Im Normalfall ist der Splash längst weg, bevor dieser Timer
  // feuert (No-Op).
  //
  // 2079 (**P14**): bis hierher nahm der Totmann den Splash einfach weg. Kam
  // der Render nie, lag darunter das leere `#root` — in einem von drei Läufen
  // mit nie antwortendem Schlüssel-Speicher stand der Mensch bei 9,1 s vor
  // GAR NICHTS (gemessen, 2079o). Also: ist gerendert, ist hier nichts mehr zu
  // tun (der Splash ist nach dem ersten Paint schon weg); ist nicht gerendert,
  // sagt der Startbildschirm den Grund, statt eine leere Seite freizulegen.
  let appRendered = false;
  setTimeout(() => {
    if (appRendered) { hideBootSplash(); return; }
    sayBootStuck();
  }, 8000);

  // Aufgabe 497n: im Tauri-Android-Webview die native ShellInfo über das Tauri-
  // Plugin holen und cachen, BEVOR gerendert wird — so liefert das synchrone
  // getShellInfo() bei den frühen Aufrufern (Identität, Version-Sync, Sicherheit)
  // sofort das Shell. No-Op im Browser/PWA und in PC-Tauri (auflösung in einem
  // Microtask), darum kein nennenswerter Start-Verzug.
  // Die Sonden hängen VOR der Brücke, nicht in ihrem `finally`. Grund: Die
  // Brücke meldet beim Anmelden jedes nativen Melders eine Zeile („Brücke
  // verbunden" / „BRÜCKE FEHLGESCHLAGEN"). Lief sie im `finally`, waren diese
  // Zeilen längst gefeuert, bevor ihr Mithörer stand — die Sonde blieb genau
  // dort leer, wo sie beweisen soll, ob der native Melder überhaupt zustande
  // kam. Sonden anhängen braucht kein Shell, ist reines `addEventListener`.
  initCallDiagnostics();
  initDiagnosticsProbes();
  // 2166: das tägliche Senden der Mitschnitte — nur in der Entwicklungsphase.
  startDiagnosticsAutoSend();

  // 1043a: Bildschirm-Tastatur mitmessen (`--kb-inset`). Muss VOR dem ersten
  // Render stehen, sonst könnte ein sofort offenes Blatt (Deep-Link in ein
  // Formular) mit einer schon aufgeklappten Tastatur ins Bild kommen und den
  // ersten Mess-Durchlauf verpassen. Reines addEventListener, kein Shell nötig.
  initKeyboardInset();
  // 6884: a changed system text size reaches whatever measured its text.
  watchTextSize();

  // Aufgabe 497n (Fortsetzung): jetzt erst die Brücke — ihre Melde-Zeilen
  // landen ab hier in der Sonde.
  void initNativeBridge().finally(async () => {
    // 7169: Android's web view cannot save a file; its shell takes every save.
    takeSavesOnAndroid();
    // Speicher-Umbau: localStorage-Spiegel in die native Ablage scharf schalten
    // (nur Hülle; Browser No-Op). Früh, damit auch die Boot-Schreiber gespiegelt
    // werden — die Rückholung dazu lief schon in main.tsx VOR diesem Modul.
    initStorageMirror();
    // Dito für die Signal/MLS-Krypto-Bestände (IndexedDB, Card 0.13).
    initIdbMirror();
    // N4 (3501, card 0.132): the sealed handover file for the native apps.
    initHandover();
    // 4998: the shell's call recorder writes only while the call diagnostics switch is on.
    mirrorCallDiagnosticsSwitch();

    // Ziel einer angetippten Benachrichtigung annehmen — VOR dem ersten Render,
    // wie die Anruf-/Push-Sonden darüber. Beim Kaltstart („App war ganz zu")
    // trifft das Ziel ein, während die App noch hochkommt; steht der Mithörer
    // erst nach Reacts erstem Effekt-Lauf, ist es bis dahin ersatzlos weg.
    // Die Inbox puffert es, bis die Empfangsseite in App.tsx sich meldet.
    initNotificationTargetInbox();

    // 2037a: … and acknowledge an arrived notification tap back to the shell.
    // Without that it hands the tap out again on EVERY "frontend is ready" until
    // its two-minute TTL expires — in Support #129 that was 38 deliveries for
    // two taps. The TTL stays as the last net for the case that no frontend
    // reports in at all.
    //
    // 2037p: this hangs on the SETTLED event, not on the probe. The probe fires
    // for every delivery, including one that only landed in the buffer because
    // the receiver was not up yet — acknowledging there told the shell to drop
    // its copy while the tap was still in flight inside us, and a WebView
    // teardown in that window lost it from both sides at once.
    //
    // The wiring stands HERE and not in the inbox: `notification-target` also
    // runs inside the service worker, and importing the native bridge would pull
    // it into that bundle. The start knows both sides anyway.
    window.addEventListener(NOTIFICATION_TAP_SETTLED_EVENT, (ev) => {
      const tid = (ev as CustomEvent<{ tid?: number | null }>).detail?.tid;
      if (typeof tid === "number") nativeAckNotificationTarget(tid);
    });

    // 2037s: … and the other half of not acknowledging. A target this bundle
    // cannot read stays lying with the shell — that is honest, but on its own
    // it leaves the person with a tap that led nowhere and no word about why
    // (P14). This looks for a newer bundle and says the sentence. Its own
    // module, because `notification-target` also runs in the service worker.
    initOutdatedNotificationTargetNotice();

    // Rückweg der Test-Benachrichtigung: Kommt sie an, während die App SICHTBAR
    // ist, zeigt weder Hülle noch Service Worker eine System-Meldung (richtig so
    // — die offene App meldet selbst). Ohne Mithörer sähe der Test dann aus wie
    // „nichts passiert". Hier statt in der Einstellungs-Seite, damit die Ankunft
    // auch bemerkt wird, wenn der Nutzer inzwischen weitergeblättert hat.
    initTestNotificationInbox();

    // 769: TURN-Zugangsdaten im Hintergrund holen und frisch halten (App-Start,
    // Netz-Wechsel, Halbzeit der Gültigkeit). Sonst holt sie erst der Anruf-Aufbau
    // selbst — und wartet dann im Kaltstart-Fall auf das Netz, statt zu klingeln.
    // Kostet keinen Start-Verzug: nur ein abgesetzter fetch, auf den niemand wartet,
    // und p2p-manager hängt über App.tsx ohnehin schon im Start-Bündel.
    initTurnPrefetch();

    // 955: Ein bei geschlossener App angenommener Anruf soll das ERSTE sein, was
    // der Nutzer sieht — nicht die Startseite. Dafür muss die App beim Aufbau
    // ihres Zustands schon wissen, dass sie in einen Anruf hineinstartet: erst
    // den Mithörer anhängen, dann die Hülle ihren Puffer ausgeben lassen und das
    // ABWARTEN, und erst danach malen. Dasselbe Abholen bringt auch das Ziel
    // einer angetippten Meldung mit (die Hülle reicht es im selben Zug nach), also
    // startet die App auch dort gleich am richtigen Ort statt über die Startseite.
    // Reine Web-/PC-Wege sind davon unberührt (No-Op ohne Android-Hülle), und
    // bleibt die Hülle stumm, läuft der Start nach kurzer Frist einfach weiter.
    // Der Render darf davon NIE abhängen: Reißt hier etwas, sähe der Nutzer nach
    // dem Boot-Splash eine weiße Fläche. Lieber ohne Vorab-Wissen malen — dann
    // blitzt schlimmstenfalls die Startseite auf, wie vorher auch.
    try {
      initBootCallInbox();
      // Der Prüfer sagt, wann es sich zu warten gelohnt hat: sobald eine
      // Annahme oder ein Melde-Ziel angekommen ist, geht es sofort weiter.
      await drainNativeColdStartCalls(
        () => peekBootAcceptedCall() !== null || peekPendingNotificationTarget() !== null,
      );
    } catch { /* egal — es geht nur um den ersten Bildschirm */ }

    // Card 0.30: Die Sprache liegt nicht mehr im Haupt-Bündel, sie wird
    // nachgeladen (vom Gerät oder aus dem Netz). Ohne dieses Warten malt React
    // den ersten Rahmen mit leerem Wortschatz. Das Laden läuft seit dem Import
    // dieses Moduls — hier wird nur noch eingesammelt, meist ohne Verzug.
    //
    // Mit Frist: ein hängendes Netz darf den Start nicht festhalten. Läuft sie
    // ab, malt die App mit dem, was da ist; der Lader zieht still nach.
    await Promise.race([
      i18nReady,
      new Promise((resolve) => setTimeout(resolve, 8000)),
    ]).catch(() => {});

    // Card 0.31: Ein Sprachwechsel, der ohne Netz gescheitert ist, wird über
    // einen frischen Start wiederholt (der Browser lässt denselben Versuch in
    // derselben Sitzung nicht noch einmal zu). Der Wunsch wurde dafür gemerkt —
    // hier wird er eingelöst. Geht es wieder nicht, startet die App wie bisher.
    const pendingLanguage = takePendingLanguage();
    if (pendingLanguage) await setLanguage(pendingLanguage).catch(() => {});

    // 2079: and now hold what the start bound against what was chosen.
    //
    // The start read the language in the body of `i18n.ts`, so right at the
    // beginning. If the choice is lying on the catch-up shelf (full key store,
    // 1445t) it cannot be seen there yet — and the app then ran on the
    // first-start vocabulary for the whole session while the setting named its
    // language (Support #129 and #135, two devices). `ensureChosenLanguage`
    // does here what both reporters found by hand: pick the same language
    // again.
    //
    // 2079p: and it does it WITHOUT waiting for the shelf. It used to wait, up
    // to 8 s — which a store that never answers really spent, and the first
    // screen came at 10,0 s instead of 1,8 s (2079o). What the shelf turns out
    // to hold is applied afterwards, whenever it arrives; see
    // `language-late-choice.ts` for that trade and why a shorter deadline would
    // only have moved it.
    const languageStand = await ensureChosenLanguage();

    // 6785: the PC app's tray menu speaks the language from the language screen on,
    // not only once <App /> stands (0.30).
    setupTrayLanguage();

    // 1059: Den Bildschirm, auf dem der Nutzer gleich landet, JETZT schon holen.
    // Die Bildschirme liegen seit dem Aufteilen in eigenen Stücken; ohne das
    // hier begänne sein Laden erst, wenn React ihn zum ersten Mal malen will —
    // der Nutzer sähe direkt beim Start kurz einen Ladezustand. Hier stehen
    // alle drei Wege dorthin fest (Benachrichtigung, gemerkter Ort,
    // Einstellung): das Ziel der angetippten Meldung hat die Hülle oben
    // abgeliefert. Es wird NICHT gewartet — das Laden läuft neben Reacts erstem
    // Durchlauf her, und bleibt es aus, greift ganz normal das Nachladen.
    preloadLandingScreen(isTileReachable);

    // Card 0.31: Steht noch keine Sprache fest (allererster Start), kommt die
    // Sprachwahl VOR die App — mit ihr fällt die Entscheidung, was überhaupt
    // geladen wird. Sie hängt vor `<App />` statt darin: die App hätte ohne
    // Sprache keinen einzigen Text, und ihre Startarbeit (Konto, Netz, Abgleich)
    // gehört hinter die Wahl, nicht darunter. Nachgeladen, weil sie genau
    // einmal im Leben eines Geräts gebraucht wird.
    const root = createRoot(document.getElementById("root")!);
    // 1966 (Schritt F): Ein Konto, das noch nie eingerichtet wurde, landet auf
    // dem Willkommen-Weg — und der liegt im Hintergrund-Stück, nicht mehr vor
    // dem ersten Bildschirm. Für genau dieses Konto wird das Stück HIER geholt:
    // vor `<App />` abgewartet, damit dessen erster Rahmen den Willkommen-Weg
    // schon zeigt statt kurz die leere App; vor der Sprachwahl nur angestoßen,
    // denn die kommt zuerst und soll darauf nicht warten. Ein neues Konto lädt
    // das Stück ohnehin sofort. Mit derselben Frist wie die Sprache oben: hängt
    // das Netz, malt die App, und `App.tsx` holt das Stück normal nach.
    const willkommenStueck = isOnboardingDone() ? null : import("./app/components/BackgroundPiece").catch(() => {});
    // 3653c: the test app's bundle reads its world before the first paint
    // (lib/test-app.ts); the store bundle has nothing here.
    await startTestApp().catch((err) => {
      // 6721: without its pieces the test mode never starts on this page.
      if (TEST_APP) reloadForTestPieces(err);
    });
    const chooserShowing = !hasChosenLanguage();
    if (!chooserShowing) {
      if (willkommenStueck) {
        await Promise.race([willkommenStueck, new Promise((resolve) => setTimeout(resolve, 8000))]);
      }
      root.render(<App />);
    } else {
      const { default: LanguageSetupScreen } = await import("./app/components/LanguageSetupScreen");
      root.render(<LanguageSetupScreen onDone={() => root.render(<App />)} />);
    }
    // Ab hier steht ein Bildschirm — der Totmann oben braucht nicht mehr
    // einzuspringen (2079).
    appRendered = true;

    // 2079 (**P14**): the chosen language was not to be had — the app stands on
    // the fallback. That gets said, instead of leaving the person in front of a
    // half-readable screen. AFTER the render, so the notice has an interface
    // that can show it.
    if (languageStand.state === "unavailable") sayLanguageUnavailable(languageStand.code);

    // 2079p: und JETZT erst dem Nachhol-Brett hinterherhören. Liegt die Wahl
    // dort, kommt sie hier an — nach dem ersten Bildschirm statt vor ihm, und
    // die Sprache folgt ihr. Antwortet der Speicher nie, läuft hier nie etwas:
    // genau darum hält er den Start nicht mehr auf.
    followLateLanguageChoice(shelfRestored, chooserShowing, () => root.render(<App />));

    // Support #54: den statischen Boot-Splash (index.html) erst NACH dem ersten
    // echten Paint der App ausblenden — kein weißer Screen zwischen Reload/
    // Kaltstart und fertigem Render. Doppeltes requestAnimationFrame stellt
    // sicher, dass der erste App-Frame schon steht.
    requestAnimationFrame(() => requestAnimationFrame(() => {
      hideBootSplash();
      // 4433g (0.136): the first screen stands — the start's load times go into the probe.
      finishBoot((ev, detail) => logDiag("speed", ev, detail));
      // 5681: this start came from the test world's boot watchdog (public/boot-watchdog.js).
      const watchdogAt = takeBootWatchdogReload();
      if (watchdogAt !== null) logDiag("speed", "boot_watchdog_reload", new Date(watchdogAt).toISOString());
    }));

    // Aufgabe 38: stilles Auto-Update — neue Web-Version im Hintergrund
    // bereitlegen (kein Banner, kein Klick). Aktiv wird sie erst beim nächsten
    // echten Kaltstart; die laufende Sitzung wird nie unterbrochen (Support #91).
    startSilentAutoUpdate();
  }).catch((err) => {
    // 2943 (G LOW 10): a throw anywhere in the start chain was an unhandled
    // rejection, and the person waited for the 8 s dead-man timer in front of
    // the splash. Say why at once (no-op once the app has rendered).
    console.error("[boot] start chain failed:", err);
    if (!appRendered) sayBootStuck();
  });

  // Nur auf App-Domains: Service-Worker + Dauerhaft-Speicher.
  // Hauptseiten (aregoland.eu/.de/.com) cachen sich keine App-Shell ein.
  {
    const host = self.location.hostname;
    // 3406o: the WebKit shell (Linux, macOS) lies on `tauri://localhost` —
    // `localhost` by name, but the embedded bundle, not a dev server.
    // 4306c: and the Apple app lies on `aregoland://app.localhost` — `app.` by
    // name, so every start of the Mac/iPhone app logged `sw_register_failed`
    // (#172). A service worker exists only on http(s) at all.
    const webOrigin = self.location.protocol === "https:" || self.location.protocol === "http:";
    const isAppDomain = self.location.protocol !== "tauri:" && (
      host.startsWith("app.") ||
      host.startsWith("dev.") ||
      host === "localhost" ||
      /^\d+\.\d+\.\d+\.\d+$/.test(host));
    // Service-Worker NICHT im eingebetteten Bundle (Weg A, Origin tauri.localhost):
    // die Shell liegt lokal, ein Precache/Netz-first-Navigations-SW ist unnötig
    // und der Push läuft nativ (FCM), nicht über den Web-Push-SW.
    if (isAppDomain && webOrigin && "serviceWorker" in navigator) {
      // A failed registration (private mode, blocked SW, 404) must not become
      // an unhandled rejection; the push probe notes it (web push needs the SW).
      const registerSw = () => {
        navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch((err: unknown) => {
          logDiag("push", "sw_register_failed", diagErrorText(err));
        });
      };
      // 3192h: main.tsx loads this module only after the mirror restore, the
      // device vault and the IDB restore — by then `load` has usually fired,
      // and a bare load listener never ran: no service worker, so no reminder
      // with the app closed on any device that had not registered one before.
      if (document.readyState === "complete") registerSw();
      else window.addEventListener("load", registerSw, { once: true });
    }
    // 799: Den Browser bitten, unseren Origin-Speicher NICHT bei Platznot zu
    // räumen (localStorage + IndexedDB sind der einzige Stand — der Server
    // speichert nichts). Fire-and-forget, blockiert den Boot nie. AUCH im
    // eingebetteten Bundle (799v) — dort existiert derselbe Browser-Speicher
    // unter tauri.localhost und soll ebenso gehalten werden; der SW bleibt dort
    // aber aus (siehe oben).
    if (isAppDomain || isEmbeddedShell()) {
      initStoragePersist();
    }
  }
