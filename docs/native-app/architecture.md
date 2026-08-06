# Framework-Architektur

## Zweck
Native Hülle fuer Store-Releases. Einzige Hülle ist die gemeinsame **Tauri-Hülle**
(`desktop/src-tauri`), die Desktop (Windows/Mac/Linux) und Mobil (Android, iOS
geplant) abdeckt. Die Web-Codebase laeuft in der System-WebView (Tauri/wry) und
ist als Bundle **eingebettet** (Weg A) — neuer Web-Stand kommt über den
signierten OTA-Weg, nicht per Live-Nachladen. Die alte Kotlin-Eigenbau-Hülle
(`android/`) ist entfernt (Aufgabe 508p).

## Status
`aktiv` (Android via Tauri), `geplant` (iOS — gleiche Tauri-Hülle)

## Code-Anker
- **Tauri-Hülle (geteilt):** `desktop/src-tauri` — Rust-Schicht, Tauri 2.
  Kanonische Doku: [`desktop/README.md`](../../desktop/README.md).
- **Config:** `desktop/src-tauri/tauri.conf.json` (`frontendDist` = lokaler
  Bundle-Ordner `../../dist`) und `desktop/src-tauri/tauri.android.conf.json`
  (Android-`identifier` `eu.aregoland.app`, `minSdkVersion 24`, `versionCode`).
- **Native Android-Zusatzcode:** Tauri-Plugin
  `desktop/tauri-plugin-aregolandnative/` — Rust in `src/`
  (`lib.rs`, `commands.rs`, `mobile.rs`, `desktop.rs`), Android-Kotlin in
  `android/src/main/java/eu/aregoland/plugin/nativebridge/`
  (`AregolandNativePlugin.kt`, `AregolandFcmService.kt`, `IncomingCallNotifier.kt`,
  `MissedCallNotifier.kt`, `CallAudioRouter.kt`, `RingtonePlayer.kt`,
  `HardwareKeyStore.kt`, `PushTokenStore.kt`, `NotifPrefsStore.kt`,
  `RootDetector.kt`, `PhotoBackupObserver.kt`, `weather/WeatherWidgetProvider.kt`).
- **Generiertes Android-Projekt:** `gen/android` — bei jedem Build per
  `cargo tauri android init` frisch erzeugt, **nicht** eingecheckt; das Plugin
  bringt seine Zusatzstücke per Manifest-Merge ein (kein Eingriff ins generierte
  Projekt).

## Web-Inhalt — eingebettet, Update per signiertem OTA
Die WebView lädt das EINGEBETTETE Bundle unter dem lokalen Origin
`tauri.localhost` (Desktop wie Mobil) — nichts wird live nachgeladen. Ein
Build-Guard in `desktop/src-tauri/build.rs` bricht den Build, falls
`frontendDist` nicht exakt der lokale Ordner `../../dist` ist, und verbietet dort
jede Remote-URL. Das eingebettete Bundle ist damit die Vertrauensbasis.

Neuen Web-Stand holt die Hülle selbst: `src-tauri/src/ota_downloader.rs` prüft
beim Start im Hintergrund das Manifest (`GET /version` über den nativen
HTTP-Weg), lädt das Bundle-Archiv nur bei gültiger **minisign-Signatur** gegen
den im Build verdrahteten Pubkey und entpackt es atomar nach
`<app-data>/ota-bundle/<commit>/`. Serviert wird es ab dem NÄCHSTEN Start — die
laufende Sitzung bleibt auf ihre Version gepinnt (`src-tauri/src/ota_assets.rs`),
kein Tausch mitten drin. Die native Hülle selbst aktualisiert der Play Store
(Android) bzw. der Desktop-Selbst-Updater.

Weil der Origin lokal ist, laufen Backend-Aufrufe nicht mehr same-origin: die
Adresse liefert `src/app/lib/server-base.ts`, der Transport geht über den
nativen HTTP-Weg (`src/app/lib/native/http.ts`, CORS-frei).

## Build & Release
Build und Pipeline (Android-AAB/APK via `desktop/android-release.sh`, Workflow
`android-tauri-release.yml`) sind in [build-pipeline.md](build-pipeline.md) und
[`desktop/README.md`](../../desktop/README.md) beschrieben. Hier nicht dupliziert.

## Berechtigungen
Deklariert im Plugin-Manifest
(`desktop/tauri-plugin-aregolandnative/android/src/main/AndroidManifest.xml`),
per Manifest-Merge ins App-Projekt gezogen:
- `INTERNET` (vom Tauri-Android-Gerüst), `CAMERA`, `RECORD_AUDIO`,
  `MODIFY_AUDIO_SETTINGS` — `getUserMedia` fuer Voice-/Video-Calls.
- `POST_NOTIFICATIONS`, `USE_FULL_SCREEN_INTENT`, `VIBRATE` — native Anruf-
  Benachrichtigung ueber dem Sperrbildschirm.
- `READ_MEDIA_IMAGES`/`READ_MEDIA_VIDEO` (bzw. `READ_EXTERNAL_STORAGE`
  `maxSdkVersion=32`) — Foto-Sicherung.

## FCM-Push-Bruecke
Native Tauri-Hülle ↔ WebView ↔ Signaling-Server. Push ist reines, inhaltsloses
Wecksignal (P2P-Prinzip). Android-Seite: `AregolandFcmService.kt` im Plugin
empfaengt das Wecksignal und Token-Rotation und reicht beides ueber das Tauri-
Plugin-Event in die WebView. Der Web-Adapter `src/app/lib/native/bridge.ts`
spiegelt die Plugin-Events auf die bestehenden `aregolandnative:*`-window-Events.
Detail-Doku in [push.md](push.md).

## Abhaengigkeiten
- Nutzt: bestehende Web-Codebase als eingebettetes Bundle (+ signiertes
  OTA-Bundle von `app.aregoland.eu`)
- Genutzt von: [Web-Engine](web-engine.md), [Build-Pipeline](build-pipeline.md),
  [Push-Pipeline](push.md)

## Einschraenkungen
- iOS-Hülle (gleiche Tauri-Hülle) noch nicht aufgesetzt — eigene Aufgabe.
- WebView ist System-Chromium — siehe [Web-Engine](web-engine.md). Eine eigene
  Engine ist ausserhalb der Reichweite.
</content>
</invoke>
