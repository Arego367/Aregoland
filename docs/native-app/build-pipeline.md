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
- **Signing-Config:** `android/app/build.gradle` — liest `AREGO_*`-Env-Vars oder `keystore.properties`
- **Initial-Bundle-Task:** `android/app/build.gradle` → `copyInitialBundle` — kopiert das jüngste `dist/bundles/bundle-*.tar.gz` als `assets/initial-bundle.tar.gz` ins APK (siehe OTA in `architecture.md`)
- **Release-Skript:** `android/release-aab.sh` — Build + jarsigner-Verify + Forgejo-Release inkl. AAB-Asset und sha256

## Build-Befehle
| Befehl | Zweck |
|--------|-------|
| `pnpm dev` | Entwicklungsserver (localhost:5173) |
| `pnpm build` | Production Build nach `dist/` (inkl. `dist/bundles/bundle-<hash>.tar.gz` für OTA + Initial-Bundle) |
| `npx playwright test` | E2E-Tests |
| `cd android && ./gradlew bundleRelease` | Signiertes AAB für Play Store |
| `android/release-aab.sh` | Build + Forgejo-Release (Tag, AAB-Upload, sha256) |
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
Der Release-Keystore liegt **außerhalb** des Repos unter `/root/Aregoland/secrets/aregoland.jks`. Er wird **nicht** ins Git committet, kein Hardcoding der Passwörter — Build liest sie über `AREGO_*`-Env-Vars (alternativ `keystore.properties` im Repo-Root, ebenfalls `.gitignore`d).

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
AREGO_KEYSTORE_PATH=/root/Aregoland/secrets/aregoland.jks
AREGO_KEYSTORE_PASSWORD=<storePass>
AREGO_KEY_ALIAS=aregoland
AREGO_KEY_PASSWORD=<storePass>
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

Manueller Play-Store-Upload erfolgt aus dem Forgejo-Release heraus — Aras zieht den AAB ueber den Browser auf seinen PC und laedt ihn in **Play Console → Internal Testing** hoch.

### FCM (optional)
Solange `android/app/google-services.json` fehlt, schaltet `build.gradle` das `com.google.gms.google-services`-Plugin automatisch ab und `BuildConfig.FCM_AVAILABLE` ist `false`. Für den Live-Test mit Push-Token in der App: Datei aus dem Firebase-Projekt nach `android/app/google-services.json` legen — sie ist `.gitignore`d und gehört nicht ins Repo.

### Initial-Bundle (optional)
Falls vor dem Android-Build ein `pnpm build` durchläuft, legt der Frontend-Build `dist/bundles/bundle-<hash>.tar.gz` ab. Der Gradle-Task `copyInitialBundle` packt das jüngste Archiv als `assets/initial-bundle.tar.gz` ins APK — Erstinstallation und Cache-Wipe haben dann sofort einen lauffähigen UI-Stand, bevor der erste OTA-Pull greift. Ohne `dist/bundles/` läuft der Build durch (Online-Fallback bleibt erhalten).

## Abhaengigkeiten
- Genutzt von: [Framework-Architektur](architecture.md), [Native-Architektur](architecture.md), [OTA-Konsument](architecture.md)

## Einschraenkungen
- Build laeuft weiterhin manuell auf dem Aregoland-Server (per `release-aab.sh`); eine Forgejo-Action, die jeden `main`-Push automatisch baut, ist Folge-Cluster.
- Docker-Deployment für Server (Node.js Signaling + Nginx) bleibt unverändert.
