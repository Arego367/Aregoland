# Build-Pipeline

## Zweck
Build-Prozess fuer Web, PWA und native Store-Releases (Android AAB).

## Status
`aktiv` (Web/PWA, Android-AAB inkl. Forgejo-Release-Pipeline)

## Code-Anker
- **Build-Config:** `vite.config.ts` — Vite Build mit Plugins
- **Package:** `package.json` — Scripts und Abhaengigkeiten
- **Entry:** `index.html` → `src/main.tsx` — HTML-Shell
- **Android-Modul:** `android/` — Kotlin-Hülle (Gradle 8.5, AGP 8.2.2, JDK 17, compileSdk 35)
- **Signing-Config:** `android/app/build.gradle` — liest `AREGOLAND_*`-Env-Vars oder `keystore.properties`
- **Initial-Bundle-Task:** `android/app/build.gradle` → `copyInitialBundle` — kopiert das jüngste `dist/bundles/bundle-*.tar.gz` als `assets/initial-bundle.tar.gz` ins APK (siehe OTA in `architecture.md`)
- **Release-Skript:** `android/release-aab.sh` — Build + jarsigner-Verify + Forgejo-Release inkl. AAB-Asset und sha256

## Build-Befehle
| Befehl | Zweck |
|--------|-------|
| `pnpm dev` | Entwicklungsserver (localhost:5173) |
| `pnpm build` | Production Build nach `dist/` (inkl. `dist/bundles/bundle-<hash>.tar.gz` für OTA + Initial-Bundle) |
| `npx playwright test` | E2E-Tests |
| `cd android && ./gradlew bundleRelease` | Signiertes AAB für Play Store |
| `android/release-aab.sh` | Build + Forgejo-Release + Play-Console-Upload (sofern aktiviert) |
| `android/release-aab.sh --skip-build` | Bestehenden AAB veroeffentlichen, ohne neu zu bauen |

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
Das Skript `android/release-aab.sh` automatisiert die Veroeffentlichung. Es ruft `./gradlew bundleRelease` auf (oder ueberspringt diesen Schritt mit `--skip-build`), verifiziert die Signatur via `jarsigner -verify`, leitet `versionName` und `versionCode` aus `app/build.gradle` ab und erstellt einen Forgejo-Release.

- **Tag-Schema:** Semantic Versioning — `v<MAJOR>.<MINOR>.<PATCH>` (z.B. `v0.1.0`, `v1.0.0`). versionCode bleibt internes Build-Detail und taucht im Tag nicht auf.
  - **PATCH +1:** Bug-Fix
  - **MINOR +1:** neues Feature, kompatibel
  - **MAJOR +1:** Breaking Change
  - **`v0.x.y`:** Pre-Production-Phase, „alles kann sich ändern". Solange wir noch keinen Production-Track im Play Store fahren, bleiben wir hier.
  - **`v1.0.0`:** offizieller Launch (z.B. mit dem ersten Production-Track-Release).
- **versionCode:** wächst weiterhin monoton (Android-Pflicht; Play Store akzeptiert keinen niedrigeren Code als der zuletzt hochgeladene). Wird in den Release-Notes dokumentiert, steht aber nicht im Tag.
- **Tag-Kollision:** existiert der Tag bereits, bricht das Skript mit klarer Meldung ab — `versionName` in `android/app/build.gradle` muss erhoeht und der Build neu angestossen werden. Kein automatisches `-buildN`-Suffix mehr; jeder Release ist eindeutig einer Versionsnummer zugeordnet.
- **Release-Notes:** kurze Beschreibung + Tabelle mit Datei, Groesse, sha256, Commit, versionCode
- **Asset:** `app-release.aab` direkt am Release angehaengt
- **Sichtbarkeit:** Aras kann jeden Build im Browser unter <https://forgejo.aregoland.de/aregoland/aregoland/releases> oeffnen und den AAB ohne SSH herunterladen.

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

**Status:** Pipeline-Code ist live in `release-aab.sh`. Aktiv sobald die Play-Console-API im Aregoland-Konto verfuegbar ist; bis dahin laeuft das Skript ohne Service-Account-JSON (oder ueberspringt den Upload-Schritt) und Aras laedt manuell aus dem Forgejo-Release in **Play Console → Internal Testing** hoch.

### FCM (optional)
Solange `android/app/google-services.json` fehlt, schaltet `build.gradle` das `com.google.gms.google-services`-Plugin automatisch ab und `BuildConfig.FCM_AVAILABLE` ist `false`. Für den Live-Test mit Push-Token in der App: Datei aus dem Firebase-Projekt nach `android/app/google-services.json` legen — sie ist `.gitignore`d und gehört nicht ins Repo.

### Initial-Bundle (optional)
Falls vor dem Android-Build ein `pnpm build` durchläuft, legt der Frontend-Build `dist/bundles/bundle-<hash>.tar.gz` ab. Der Gradle-Task `copyInitialBundle` packt das jüngste Archiv als `assets/initial-bundle.tar.gz` ins APK — Erstinstallation und Cache-Wipe haben dann sofort einen lauffähigen UI-Stand, bevor der erste OTA-Pull greift. Ohne `dist/bundles/` läuft der Build durch (Online-Fallback bleibt erhalten).

## Abhaengigkeiten
- Genutzt von: [Framework-Architektur](architecture.md), [Native-Architektur](architecture.md), [OTA-Konsument](architecture.md)

## Einschraenkungen
- Build laeuft weiterhin manuell auf dem Aregoland-Server (per `release-aab.sh`); eine Forgejo-Action, die jeden `main`-Push automatisch baut, ist Folge-Cluster.
- Docker-Deployment für Server (Node.js Signaling + Nginx) bleibt unverändert.
