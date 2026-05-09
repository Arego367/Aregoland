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
  — verdrahtet `OtaManager` und WebView, laedt das aktive Bundle (lokal oder
  als Online-Fallback unter `BuildConfig.WEBVIEW_URL`)
- **OTA-Konsument:** `android/app/src/main/java/eu/aregoland/app/ota/`
  - `OtaManager.kt` — Orchestrierung (Pending-Promote, Crash-Rollback,
    Initial-Bundle-Adoption, Hintergrund-Update)
  - `OtaUpdater.kt` — `version.json` holen, Bundle laden, sha256-verifizieren,
    nach `staging/` extrahieren
  - `BundleStore.kt` — Verzeichnis-Layout `current/ previous/ staging/ initial/`
  - `OtaState.kt` — SharedPreferences-Persistenz (active/previous/pending,
    knownGood-Set, bootInProgress-Marker)
  - `TarGzExtractor.kt` — schlanker POSIX-Ustar-Reader auf `GZIPInputStream`
  - `BundlePathHandler.kt` — `WebViewAssetLoader.PathHandler` fuer das
    lokale Bundle, mit Path-Traversal-Schutz
- **Manifest:** `android/app/src/main/AndroidManifest.xml`
- **Initial-Bundle-Asset:** `android/app/src/main/assets/initial-bundle.tar.gz`
  (zur Build-Zeit aus `dist/bundles/` kopiert, per `.gitignore` ausgeschlossen)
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

## OTA-Konsument
Die WebView laedt das Web-Bundle nicht direkt vom Endpoint, sondern aus dem
App-private Storage. Die Server-Seite (Aufgabe 1047) liefert
`https://app.aregoland.eu/version.json` (bzw. `dev.aregoland.eu`) und das
zugehoerige `bundles/<sha256>.tar.gz`.

**Speicher-Layout** (in `Context.filesDir/ota/`):

| Verzeichnis | Inhalt                                                             |
|-------------|--------------------------------------------------------------------|
| `current/`  | aktiv vom WebView genutzt (mountet als `https://<endpoint>/`)      |
| `previous/` | letztes als gut markiertes Bundle, fuer Rollback                   |
| `staging/`  | frisch extrahiert, wartet auf Promote beim naechsten Start         |
| `initial/`  | aus `assets/initial-bundle.tar.gz` extrahiert (one-shot)           |

**Update-Zyklus** pro App-Start:

1. **Promote:** `OtaManager.prepareLaunchSource` schaut nach `pendingHash`
   und macht den Atomic-Move `staging/ → current/` (vorheriges `current/`
   wandert zu `previous/`). Damit kollidiert kein Promote mit einer
   laufenden WebView, die gerade aus `current/` liest.
2. **Crash-Check:** Beim Vorbereiten wird ein `bootInProgress`-Marker in
   den SharedPreferences gesetzt; der WebView-Client loescht ihn beim
   ersten `onPageFinished` und addiert den `activeHash` zum
   `knownGood`-Set. War der Marker beim Boot noch gesetzt UND der
   `activeHash` nicht in `knownGood`, gilt der letzte Lauf als crashed
   und es wird auf `previousHash` zurueckgerollt (oder auf `initial/`
   bzw. den Online-Endpoint, falls kein previous).
3. **Initial-Fallback:** Bei Erst-Installation oder leerem `current/`
   wird `assets/initial-bundle.tar.gz` (falls eingebacken) nach
   `initial/` extrahiert und als `current/` adoptiert.
4. **Online-Fallback:** Ist nach allem oben nichts in `current/`, laedt die
   WebView direkt `BuildConfig.WEBVIEW_URL` aus dem Netz.
5. **Hintergrund-Update:** Nach dem WebView-Setup startet
   `OtaManager.triggerBackgroundUpdate` einen Worker-Thread. Er holt
   `version.json`, vergleicht den Hash, laedt bei Bedarf das Archiv,
   verifiziert den sha256 lokal und extrahiert nach `staging/`. Promote
   passiert beim **nächsten** Start (Schritt 1).

**WebView-Anbindung:** Das lokale Bundle wird ueber
`androidx.webkit.WebViewAssetLoader` mit `setDomain(<endpoint-host>)` und
`setHttpAllowed(false)` unter der echten Endpoint-Origin gemountet. Der
`BundlePathHandler` liefert vorhandene Files, fuer nicht-lokale Pfade gibt er
`null` zurueck — der WebView macht dann den regulaeren HTTPS-Request gegen
den echten Server (z.B. `/api/...`). Damit bleibt Same-Origin gewahrt:
Cookies, IndexedDB und WebStorage sind unter der echten Origin verbucht.

**Hash-Lieferkette:** Server-`version.json` enthaelt `hash` =
`sha256(bundle.tar.gz)`. Der Konsument berechnet sha256 ueber die heruntergeladene
Datei (vor Extraktion) und verwirft den Download bei Mismatch. So ist ein
korruptes oder MITM-veraendertes Archiv ausgeschlossen — die
Bundle-Auslieferung selbst ist HTTPS-gesichert.

**Build-Pipeline-Hook:** Der Gradle-Task `:app:copyInitialBundle` (laeuft
vor `mergeAssets`) kopiert das juengste `bundle-*.tar.gz` aus
`../dist/bundles/` als `assets/initial-bundle.tar.gz` ins APK, sofern
vorhanden. Fehlt es, wird das Asset geloescht und die App faellt beim ersten
Start auf den Online-Endpoint zurueck — der Build bricht nicht ab.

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
Native Android-Hülle ↔ WebView ↔ Signaling-Server. **Status: live mit
Service-Account** (Firebase-Projekt `aregoland-3c3f3`, ab Release `v0.1.1`).
Detail-Doku in [push.md](push.md). Kurz:
- Firebase Messaging SDK eingebunden, `google-services`-Plugin im
  Release-Build aktiv (`android/app/google-services.json` liegt auf dem
  Build-Server). Ohne die Datei wuerde der Build trotzdem durchlaufen, FCM
  liefe dann zur Laufzeit als No-Op.
- Signaling-Server liest Service-Account aus
  `signaling-server/data/fcm-service-account.json` und sendet FCM-v1-
  Wakeups via OAuth-2.0-Bearer-Token.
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
- Primaer ueber Environment-Variablen `AREGOLAND_KEYSTORE_PATH`, `AREGOLAND_KEYSTORE_PASSWORD`,
  `AREGOLAND_KEY_ALIAS`, `AREGOLAND_KEY_PASSWORD` — Vorrang vor Datei.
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
