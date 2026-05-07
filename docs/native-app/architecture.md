# Framework-Architektur

## Zweck
Native Android-App fuer Store-Releases — Eigenbau in Kotlin, kein Wrapper-Framework
(Capacitor / Tauri / Cordova). Web-Codebase laeuft in einer System-WebView, die App
selbst ist eine duenne native Hülle.

## Status
`aktiv` (Android), `geplant` (iOS — Plattform-Hülle aequivalent)

## Code-Anker
- **Android-Projekt:** `android/` — Gradle-Modul, AGP 8.2.2, Kotlin 1.9.22
- **App-Modul:** `android/app/build.gradle` — `applicationId eu.aregoland.app`
- **Hauptaktivitaet:** `android/app/src/main/java/eu/aregoland/app/MainActivity.kt`
  — laedt `BuildConfig.WEBVIEW_URL` in eine `WebView`
- **Manifest:** `android/app/src/main/AndroidManifest.xml`
- **Build-Output:** `android/app/build/outputs/bundle/release/app-release.aab`

## Entscheidung — Eigenbau Kotlin
Wrapper-Frameworks bringen Tooling- und Update-Overhead, schraenken aber den
Zugriff auf Plattform-APIs ein. Die Aregoland-App ist eine bewusst duenne
native Schicht, die fast die gesamte Logik im Web-Bundle behaelt:

- Vollstaendige Kontrolle ueber Manifest, Berechtigungen, Lifecycle.
- Keine fremde JS-Bridge — direkter Kanal von Kotlin zur WebView.
- Build-Pipeline minimal — nur AGP, Kotlin, AndroidX. Keine Node-Toolchain im
  nativen Build.
- Spaetere Erweiterungen (QR-Scanner, FLAG_SECURE, EUDI-Wallet-Hooks) hinzufuegen
  ohne Wrapper-Plugin-Zwischenschicht.

Der frueher in `android-twa/` liegende Trusted-Web-Activity-Ansatz wird ersetzt.
TWA bindet zwingend Chrome auf dem Geraet — Eigenbau-WebView ist plattform-eigen
und unabhaengig vom installierten Browser.

## Build-Profile
| Build-Type | `applicationId`           | URL                         |
|------------|---------------------------|-----------------------------|
| `release`  | `eu.aregoland.app`        | `https://app.aregoland.eu`  |
| `debug`    | `eu.aregoland.app.debug`  | `https://dev.aregoland.eu`  |

URL pro Build-Type ueber `buildConfigField "String", "WEBVIEW_URL", ...` —
in Kotlin als `BuildConfig.WEBVIEW_URL` lesbar.

## Berechtigungen — minimal
- `INTERNET` — WebView laedt aregoland.eu
- `POST_NOTIFICATIONS` — lokale Push-Anzeige (Android 13+)

`CAMERA` (QR-Scanner) wird beim ersten Feature, das es braucht, nachgezogen —
keine Auf-Vorrat-Berechtigung im Manifest.

## FCM-Push-Bruecke
Native Android-Hülle ↔ WebView ↔ Signaling-Server. Detail-Doku in
[push.md](push.md). Kurz:
- Firebase Messaging SDK eingebunden, `google-services`-Plugin nur aktiv
  wenn `android/app/google-services.json` lokal vorliegt — Sync laeuft
  auch ohne Geheimnisse durch (FCM dann zur Laufzeit Null-Operation).
- `NativeBridge` (`@JavascriptInterface`) als `window.AregoNative` —
  WebView fragt Token an, native Schicht liefert.
- Token-Registrierung beim Server passiert im WebView (ECDSA-signiert)
  ueber den existierenden `/push/register`-Endpoint.

## Signed AAB-Build
```bash
cd android
./gradlew bundleRelease
# Output: app/build/outputs/bundle/release/app-release.aab
```

Keystore-Passwoerter werden **nicht** im Repo abgelegt:
- Primaer ueber Environment-Variablen `AREGO_KEYSTORE_PATH`, `AREGO_KEYSTORE_PASSWORD`,
  `AREGO_KEY_ALIAS`, `AREGO_KEY_PASSWORD` — Vorrang vor Datei.
- Fallback ueber `android/keystore.properties` (per `.gitignore` ausgeschlossen,
  Vorlage in `keystore.properties.example`).
- Keystore-Datei selbst liegt unter `android/keystore/aregoland.jks`,
  ebenfalls per `.gitignore` ausgeschlossen.

Pipeline-Automatisierung (CI-Build, Play-Console-Upload) folgt als eigener Task —
fuer jetzt ist der manuelle Upload nach Internal Testing der Lieferweg.

## Abhaengigkeiten
- Nutzt: bestehende Web-Codebase via `app.aregoland.eu` / `dev.aregoland.eu`
- Genutzt von: [Web-Engine](web-engine.md), [Build-Pipeline](build-pipeline.md)

## Einschraenkungen
- iOS-Aequivalent (Swift + WKWebView) noch nicht aufgesetzt — gleiche Linie
  geplant, eigene Aufgabe.
- WebView ist System-Chromium — siehe [Web-Engine](web-engine.md). Eine eigene
  Engine ist ausserhalb der Reichweite.
