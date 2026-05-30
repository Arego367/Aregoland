# Build-Pipeline

## Zweck
Build-Prozess fuer Web, PWA und native Store-Releases (Android AAB).

## Status
`aktiv` (Web/PWA, Android-AAB inkl. Forgejo-Release-Pipeline, automatischer Internal-Testing-Track-Upload via Forgejo-Action)

## Code-Anker
- **Build-Config:** `vite.config.ts` — Vite Build mit Plugins
- **Package:** `package.json` — Scripts und Abhaengigkeiten
- **Entry:** `index.html` → `src/main.tsx` — HTML-Shell
- **Android-Modul:** `android/` — Kotlin-Hülle (Gradle 8.5, AGP 8.2.2, JDK 17, compileSdk 35)
- **Signing-Config:** `android/app/build.gradle` — liest `AREGOLAND_*`-Env-Vars oder `keystore.properties`; `versionCode` per ENV `AREGOLAND_VERSION_CODE` ueberschreibbar (CI nutzt das fuer Auto-Inkrement)
- **Initial-Bundle-Task:** `android/app/build.gradle` → `copyInitialBundle` — kopiert das jüngste `dist/bundles/bundle-*.tar.gz` als `assets/initial-bundle.tar.gz` ins APK (siehe OTA in `architecture.md`)
- **Manuelles Release:** `android/release-aab.sh` — Build (AAB + APK in einem Lauf) + jarsigner/apksigner-Verify + Forgejo-Release mit BEIDEN Assets, plus optionaler Play-Console-Upload
- **CI-Internal-Build:** `android/release-internal.sh` — versionCode aus `build.gradle` (manuell +1 je Release) + Build + jarsigner-Verify + Play-Console-Upload mit versionCode-Gate (kein Forgejo-Release)
- **Play-Upload-Lib:** `android/lib-play-upload.sh` — geteilte Funktionen `play_get_access_token` (JWT/RS256 → OAuth), `play_track_highest_version_code` (hoechster versionCode im Track) und `play_console_upload` (Edit-Flow), wird von beiden Release-Skripten gesourct
- **Forgejo-Workflow (CI-Internal):** `.forgejo/workflows/android-internal.yml` — auto-Trigger auf Push nach `main` mit Aenderung in `android/**`, lädt nur zur Play Console hoch (mit versionCode-Gate, siehe unten)
- **Forgejo-Workflow (Release):** `.forgejo/workflows/android-release.yml` — Trigger auf Tag-Push `v*` oder `workflow_dispatch`, ruft `release-aab.sh` auf (AAB + APK an einen Forgejo-Release)

## Build-Befehle
| Befehl | Zweck |
|--------|-------|
| `pnpm dev` | Entwicklungsserver (localhost:5173) |
| `pnpm build` | Production Build nach `dist/` (inkl. `dist/bundles/bundle-<hash>.tar.gz` für OTA + Initial-Bundle) |
| `npx playwright test` | E2E-Tests |
| `cd android && ./gradlew bundleRelease` | Signiertes AAB für Play Store |
| `cd android && ./gradlew assembleRelease` | Signiertes APK für Sideload |
| `android/release-aab.sh` | Build (AAB + APK) + Forgejo-Release mit beiden Assets + Play-Console-Upload (sofern aktiviert) |
| `android/release-aab.sh --skip-build` | Bestehenden AAB + APK veroeffentlichen, ohne neu zu bauen |
| `android/release-internal.sh` | CI-Pfad: Build + Play-Internal-Upload mit versionCode-Gate, kein Forgejo-Release |

## Stack
- **Build-Tool:** Vite 6.x
- **Package Manager:** pnpm
- **Framework:** React 18.3.1
- **Styling:** Tailwind CSS v4
- **Animationen:** Motion
- **Komponenten:** Radix UI
- **PWA:** vite-plugin-pwa (Auto-Update, Workbox)

## PWA-Konfiguration
- Manifest: "Arego Chat", Standalone-Modus
- Icons: favicon.ico, apple-touch-icon.png, icon.svg (192x192, 512x512, maskable)
- Theme: Dark (#1D4ED8 Akzent, #0f172a Hintergrund)
- Cache: CacheFirst fuer Bilder, max 4 MiB
- Exclusions: `/ws-signal`, `/code` (nicht gecacht)

## Native-Build (Android-AAB)

### Voraussetzungen auf der Build-Maschine
- **JDK 17** (`openjdk-17-jdk-headless`)
- **Android-SDK Command-Line-Tools** unter `ANDROID_HOME`, mit `platform-tools`, `build-tools;34.0.0`, `platforms;android-35`
- Wird auf dem Aregoland-Server (`ssh aregoland`) bereits bereitgestellt — `ANDROID_HOME=/opt/android-sdk`, in `~/.bashrc` exportiert.

### Keystore (einmalig)
Der Release-Keystore liegt **außerhalb** des Repos unter `/root/Aregoland/secrets/aregoland.jks`. Er wird **nicht** ins Git committet, kein Hardcoding der Passwörter — Build liest sie über `AREGOLAND_*`-Env-Vars (alternativ `keystore.properties` im Repo-Root, ebenfalls `.gitignore`d).

Erst-Erzeugung (nur einmal pro App-Identität ausführen — verlorener Keystore = neue App-Identität im Play Store):
```bash
mkdir -p /root/Aregoland/secrets && chmod 700 /root/Aregoland/secrets
keytool -genkeypair -v \
  -keystore /root/Aregoland/secrets/aregoland.jks \
  -alias aregoland \
  -keyalg RSA -keysize 4096 -validity 10000 \
  -storepass '<storePass>' -keypass '<storePass>' \
  -dname 'CN=Aregoland, OU=App, O=Aregoland, L=Berlin, ST=Berlin, C=DE'
chmod 600 /root/Aregoland/secrets/aregoland.jks
```
Hinweis: PKCS12-Keystores erlauben kein abweichendes Key-Passwort — Store- und Key-Passwort identisch wählen.

Anschließend Env-Datei anlegen (ebenfalls `chmod 600`):
```
# /root/Aregoland/secrets/keystore.env
AREGOLAND_KEYSTORE_PATH=/root/Aregoland/secrets/aregoland.jks
AREGOLAND_KEYSTORE_PASSWORD=<storePass>
AREGOLAND_KEY_ALIAS=aregoland
AREGOLAND_KEY_PASSWORD=<storePass>
```

### Build-Aufruf
```bash
cd /root/Aregoland/android
set -a && . /root/Aregoland/secrets/keystore.env && set +a
./gradlew bundleRelease
```

### Output
Signiertes AAB unter:
```
android/app/build/outputs/bundle/release/app-release.aab
```

### Release-Pipeline (Forgejo)
Das Skript `android/release-aab.sh` automatisiert die Veroeffentlichung. Es ruft `./gradlew bundleRelease assembleRelease` auf (oder ueberspringt diesen Schritt mit `--skip-build`), verifiziert AAB-Signatur via `jarsigner -verify` und APK-Signatur via `apksigner verify` (Fallback `jarsigner`), leitet `versionName` und `versionCode` aus `app/build.gradle` ab und erstellt einen Forgejo-Release mit beiden Artifacts.

- **Tag-Schema:** Semantic Versioning — `v<MAJOR>.<MINOR>.<PATCH>` (z.B. `v0.1.0`, `v1.0.0`). versionCode bleibt internes Build-Detail und taucht im Tag nicht auf.
  - **PATCH +1:** Bug-Fix
  - **MINOR +1:** neues Feature, kompatibel
  - **MAJOR +1:** Breaking Change
  - **`v0.x.y`:** Pre-Production-Phase, „alles kann sich ändern". Solange wir noch keinen Production-Track im Play Store fahren, bleiben wir hier.
  - **`v1.0.0`:** offizieller Launch (z.B. mit dem ersten Production-Track-Release).
- **versionCode:** wächst weiterhin monoton (Android-Pflicht; Play Store akzeptiert keinen niedrigeren Code als der zuletzt hochgeladene). Wird in den Release-Notes dokumentiert, steht aber nicht im Tag.
- **Tag-Kollision:** existiert der Tag bereits, bricht das Skript mit klarer Meldung ab — `versionName` in `android/app/build.gradle` muss erhoeht und der Build neu angestossen werden. Kein automatisches `-buildN`-Suffix mehr; jeder Release ist eindeutig einer Versionsnummer zugeordnet.
- **Release-Notes:** kurze Beschreibung + Tabelle mit beiden Dateien (Groesse + sha256) + Commit + versionCode
- **Assets:** `app-release.aab` (Play Store) und `app-release.apk` (Sideload) am selben Release angehaengt
- **Sichtbarkeit:** Aras kann jeden Build im Browser unter <https://forgejo.aregoland.de/aregoland/aregoland/releases> oeffnen und beide Artifacts ohne SSH herunterladen.
- **Historie:** Tags der alten Aufspaltung (`v<ver>` nur AAB, `v<ver>-apk` nur APK) bleiben als Archiv erhalten, werden nicht retroaktiv zusammengelegt.

API-Token-Setup (einmalig):
```
# /root/Aregoland/secrets/forgejo.env (chmod 600)
FORGEJO_BASE=https://forgejo.aregoland.de
FORGEJO_REPO=aregoland/aregoland
FORGEJO_TOKEN=<Forgejo-Access-Token, scope: write:repository>
```
Token wird ueber Forgejo → User → Settings → Applications → Generate New Token erzeugt (oder via `forgejo admin user generate-access-token` im Container). Liegt im `secrets/`-Verzeichnis (durch `.gitignore` ausgeschlossen).

Aufruf nach erfolgreichem Build:
```bash
cd /root/Aregoland/android
set -a && . /root/Aregoland/secrets/keystore.env && set +a
./release-aab.sh                # Build + Release
# oder: ./release-aab.sh --skip-build  # bereits gebauten AAB hochladen
```

### Auto-Upload zur Play Console
Nach erfolgreichem Forgejo-Release versucht das Skript, den AAB direkt in die Play Console hochzuladen — kein Drittanbieter-Tool, direkter Aufruf der Google Play Developer API v3 mit `curl`, `openssl` (JWT-Signatur RS256) und `jq`. Das Service-Account-JSON wird gegen `https://oauth2.googleapis.com/token` zu einem OAuth-Token getauscht; danach Edit anlegen → AAB als `application/octet-stream` hochladen → Track aktualisieren (Release-Status `completed`, Sprache `de-DE`) → Edit committen.

**Konfiguration ueber Env-Variablen:**

| Variable | Default | Zweck |
|----------|---------|-------|
| `PLAY_SERVICE_ACCOUNT` | `/root/Aregoland/secrets/play-console-service-account.json` | Pfad zum Google-Service-Account-JSON |
| `PLAY_TRACK` | `internal` | Play-Console-Track-Slug (`internal`, `alpha`, `beta`, oder Closed-Testing-Slug) |
| `PLAY_PACKAGE` | `eu.aregoland.app` | Android-Package-Name; muss zur Play-Console-App passen |

Beispiel fuer Closed-Alpha-Track:
```bash
PLAY_TRACK=alpha ./release-aab.sh --skip-build
```

**Skip-Verhalten:** fehlt die Service-Account-JSON-Datei, ueberspringt das Skript den Upload mit der Log-Meldung `Play-Console-Upload deaktiviert (kein Service-Account)` — der Forgejo-Release wird trotzdem geschrieben. Damit laeuft der Build auch auf einer frischen Maschine ohne Play-Bootstrap. Auch API-/Permission-Fehler (z.B. solange API-Zugriff in Play Console noch nicht freigeschaltet ist) sind nicht-fatal: das Skript loggt eine Warnung und beendet den Forgejo-Release sauber.

**Release-Notes:** dieselben wie im Forgejo-Release, gekuerzt auf 500 Zeichen pro Sprache (Play-API-Limit).

**Erforderliche Berechtigungen** (einmaliger Setup):
1. **GCP-Projekt** des Service Accounts: API `androidpublisher.googleapis.com` aktivieren (`https://console.developers.google.com/apis/api/androidpublisher.googleapis.com/overview?project=<gcp-project-number>`).
2. **Play Console** → Users and permissions → Service Account einladen → Tab **App permissions** → Aregoland-App hinzufuegen mit „Admin (all permissions)“ oder mindestens „Release manager“. Permission-Propagation kann bis zu 24 h dauern.
3. **Play Console API access** muss im jeweiligen Konto freigeschaltet sein — bei frischen Privatkonten ist das nicht automatisch der Fall (UI redirected dann zur Apps-Liste). Konto-Reifezeit + ggf. weitere Verifikations-Stufe noetig.

**Status:** Pipeline-Code ist live in `release-aab.sh` (manueller Release-Pfad) und `release-internal.sh` (CI-Pfad). Service-Account-JSON liegt auf dem Aregoland-Server unter `/root/Aregoland/secrets/play-console-service-account.json` (von 1131d). Play-Console-API ist im Aregoland-Konto freigeschaltet.

### CI-Workflow `android-internal.yml`
Aufgabe 1131c — automatische Auslieferung in den Play-Store-Internal-Testing-Track ohne manuelles `release-aab.sh`-Aufrufen:

| Aspekt | Verhalten |
|--------|-----------|
| Trigger | Push auf `main` mit Aenderung in `android/**` oder am Workflow selbst; plus `workflow_dispatch` fuer manuelles Re-Build |
| Concurrency | `android-internal`-Gruppe, kein paralleler Build (Play-Edit-Race-Schutz) |
| Build | Auf dem Aregoland-Server via SSH — dort sind JDK 17, Android-SDK, Keystore und Service-Account vorhanden |
| versionCode | aus `app/build.gradle` (manuell +1 je Release). Frueher `git rev-list --count HEAD` — entfernt, weil der Commit-Count unter dem manuell gepflegten Default lag und Play den niedrigeren Code ablehnte |
| versionName | bleibt aus `app/build.gradle` (von Aras manuell gepflegt fuer SemVer) |
| versionCode-Gate | Vor dem Upload wird der hoechste versionCode im Internal-Track abgefragt; nur ein echt hoeherer Build wird hochgeladen (siehe unten) |
| Forgejo-Release | wird hier **nicht** angelegt — der CI-Pfad ist nur fuer Play-Internal, manuelle SemVer-Releases laufen weiter ueber `release-aab.sh` |
| Laufzeit | ~5-10 Min vom Push bis APK auf dem Tester-Handy (Static-Scan + Cache-Propagation in Play) |

Auf dem Geraet erscheint das Update in der Play-Store-App unter „Meine Apps & Spiele" — kein Sideload, kein Forgejo-Download, kein Google-Review-Wartezeit (Internal-Track skippt das).

**Anti-Patterns, die wir nicht nehmen:** Fastlane, Bubblewrap, Gradle-Play-Publisher — alle drei waeren Wrapper-Frameworks; der direkte Google-Play-Developer-API-Call mit `curl`/`openssl`/`jq` reicht und bleibt lesbar (siehe `lib-play-upload.sh`).

### versionCode-Gate (Aufgabe 323)
Play akzeptiert nur einen versionCode, der hoeher ist als alles im Ziel-Track. Mehrere `android/**`-Pushes ohne versionCode-Bump (z.B. Doku- oder Skript-Aenderungen unter `android/`) wuerden sonst bei jedem Push einen Upload-Fehler ausloesen — und jeder Fehler erzeugt ueber `android-internal.yml` eine neue Aufgabe an Aras (Ticket-Spam).

Darum prueft `release-internal.sh` vor dem Upload den Track-Stand:
1. `play_track_highest_version_code` (in `lib-play-upload.sh`) legt einen Lese-Edit an, liest den hoechsten `versionCode` ueber alle Releases des Tracks und verwirft den Edit wieder.
2. Ist der gebaute versionCode **nicht hoeher** als der Track-Hoechststand → Upload wird uebersprungen, **kein** Marker `AREGOLAND_PLAY_UPLOAD_FAILED`, **kein** Ticket. Das Skript endet gruen.
3. Nur ein echt hoeherer versionCode wird hochgeladen.
4. Schlaegt die Track-Abfrage selbst fehl (Token/Netz/Rechte), wird wie bisher regulaer hochgeladen — ein echter Upload-Fehler erzeugt dann sein Ticket wie gehabt.

Konsequenz fuer den Workflow: ein neuer Internal-Build entsteht nur, wenn `versionCode` in `android/app/build.gradle` vorher +1 erhoeht wurde.

### FCM (optional)
Solange `android/app/google-services.json` fehlt, schaltet `build.gradle` das `com.google.gms.google-services`-Plugin automatisch ab und `BuildConfig.FCM_AVAILABLE` ist `false`. Für den Live-Test mit Push-Token in der App: Datei aus dem Firebase-Projekt nach `android/app/google-services.json` legen — sie ist `.gitignore`d und gehört nicht ins Repo.

### Initial-Bundle (optional)
Falls vor dem Android-Build ein `pnpm build` durchläuft, legt der Frontend-Build `dist/bundles/bundle-<hash>.tar.gz` ab. Der Gradle-Task `copyInitialBundle` packt das jüngste Archiv als `assets/initial-bundle.tar.gz` ins APK — Erstinstallation und Cache-Wipe haben dann sofort einen lauffähigen UI-Stand, bevor der erste OTA-Pull greift. Ohne `dist/bundles/` läuft der Build durch (Online-Fallback bleibt erhalten).

## Abhaengigkeiten
- Genutzt von: [Framework-Architektur](architecture.md), [Native-Architektur](architecture.md), [OTA-Konsument](architecture.md)

## Einschraenkungen
- Sideload-APK ist Notfall-Pfad fuer Tester ohne Play-Store-Zugang — als Endnutzer-Distribution tot (siehe Eltern-Aufgabe 1131). Wird seit Konsolidierung von `release-apk.sh` in `release-aab.sh` am selben Release-Tag mit ausgeliefert.
- Internal-Testing-Auslieferung erfordert, dass der Empfaenger den Internal-Track-Opt-in-Link einmalig akzeptiert hat (siehe 1131d).
- Docker-Deployment für Server (Node.js Signaling + Nginx) bleibt unverändert.
