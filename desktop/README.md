# Aregoland Desktop + Mobil (Tauri-Hülle)

Standalone-App, die die bestehende Aregoland-Web-App in einem nativen Tauri-Webview lädt
und gleichzeitig den lokalen Storage-Endpoint für den `aregoland-desktop`-Cloud-Provider stellt
(Card 10.4 PC-Wolke, Aufgabe 1227a).

Seit Aufgabe 497 deckt **dieselbe** Tauri-Hülle (`src-tauri`) neben Windows/Mac/Linux auch
**Android** ab (iOS folgt) — sie löst stückweise die alte Kotlin-Eigenbau-Hülle (`android/`) ab.
Desktop und Mobil teilen sich Rust-Code, Konfiguration und Werkzeugkette; pro Plattform kommen
nur die nativen Zusatzstücke dazu. Der WebView lädt überall live `https://app.aregoland.eu`.

## Aufbau

- `src-tauri/` — Tauri-Rust-Schicht (Hauptfenster, Dateisystem-Bridge, Wurzel-Ordner-Auswahl)
- `src-tauri/tauri.conf.json` — Tauri-2-Konfiguration. `frontendDist` ist die Remote-URL
  `https://app.aregoland.eu` (Aufgabe 481a): Der Desktop lädt die Live-Seite — analog zur
  nativen Android-WebView —, statt einen eingefrorenen Build mitzuliefern. Damit ist der
  Desktop immer automatisch aktuell und trägt keinen lokal manipulierbaren App-Code.
  `src-tauri/build.rs` enthält dazu einen Build-Guard (analog Android `WEBVIEW_URL_PRODUCTION`),
  der den Build bricht, falls `frontendDist` nicht exakt `https://app.aregoland.eu` ist.
  Die live geladene Seite erhält über `capabilities/default.json` -> `remote.urls` IPC-Zugriff
  auf die `desktop_*`-Wolke-Bridge.

## Lokaler Build

Voraussetzungen: Node 20+, pnpm, Rust stable + cargo, Tauri-CLI (`cargo install tauri-cli --version "^2"`).

```bash
cd /pfad/zu/aregoland/desktop/src-tauri
cargo tauri build                # nativer Build (.AppImage/.deb auf Linux, .exe/.msi auf Windows)
```

Kein `pnpm build`/`dist-app` nötig: `frontendDist` ist die Remote-URL `https://app.aregoland.eu`,
es wird kein lokales Web-Bundle eingepackt. Für lokales Entwickeln gegen einen Dev-Server nutzt
`tauri dev` weiterhin `devUrl` (`http://localhost:5173`).

## Android (Tauri-Mobil, Aufgabe 497)

Dieselbe `src-tauri`-Hülle baut auch die Android-App. Plattform-spezifische Werte überschreibt
`src-tauri/tauri.android.conf.json` (von Tauri 2 automatisch über `tauri.conf.json` gemerged):

- `identifier = eu.aregoland.app` — gleiche `applicationId` wie die alte Kotlin-APK, sonst
  erkennt Android das bestehende Konto nicht wieder. (Desktop bleibt `eu.aregoland.desktop`.)
- `productName = Aregoland` — App-Name auf dem Gerät (Desktop: „Aregoland Desktop").
- `bundle.android.minSdkVersion = 24`, `bundle.android.versionCode` (Default `620`, > `619` der
  Kotlin-Hülle → installiert sich als In-Place-Update; pro Release +1, Aufgabe 497t).

Die reinen Desktop-Plugins (`tauri-plugin-updater`/`-process`/`-window-state`) sind in
`Cargo.toml` per `target.'cfg(not(android|ios))'` ausgeklammert und in `lib.rs` mit
`#[cfg(desktop)]` umschlossen — auf Mobil gibt es keinen Eigenbau-Selbst-Updater (die Hülle
aktualisiert der Play Store, der Web-Inhalt ist live; CEO 497g/497j). Die Capabilities sind
getrennt: `capabilities/default.json` (`platforms: [linux, macOS, windows]`) und
`capabilities/mobile.json` (`platforms: [android, iOS]`, ohne Updater/Window-State).

Das generierte Android-Projekt (`gen/android`) wird **nicht** eingecheckt (`.gitignore`): der
Build erzeugt es bei jedem Lauf frisch mit `cargo tauri android init`, kein Hineinpfuschen ins
generierte Projekt (CEO 497j). Die nativen Zusatzstücke (Brücke statt `window.AregoNative`,
Hardware-Schlüssel, FCM, Kamera, Anruf) kommen in den Folgeschritten 497n–497s als eigenes
Tauri-Plugin dazu — nicht durch Edits in `gen/android`.

Lokaler Android-Build (Server-Setup wie Aufgabe 497l: Android-SDK/NDK, JDK 17, Rust-Android-
Targets, `cargo-tauri`):

```bash
cd /pfad/zu/aregoland/desktop/src-tauri
cargo tauri android init                       # erzeugt gen/android (frisch)
cargo tauri android build --apk --debug        # Debug-APK (Sideload-Test)
```

## CI-Builds

Forgejo-Action `.forgejo/workflows/desktop-release.yml` baut auf Tag `desktop-v*`
(oder manuell via `workflow_dispatch`) die Installer und hängt sie samt
`SHA256SUMS` ans Forgejo-Release. Der eigentliche Build läuft per SSH auf dem
Aregoland-Server (`desktop/release.sh`).

**Android:** `.forgejo/workflows/android-tauri-release.yml` baut auf Tag
`android-tauri-v*` (oder `workflow_dispatch` mit `version_code`-Eingabe) das
signierte APK und hängt es samt `SHA256SUMS` ans Forgejo-Release — Aras zieht es
zum Sideload-Test aufs Handy (stückweise, Aras 497h). Build per SSH auf dem
Server über `desktop/android-release.sh`: setzt `versionCode` in
`tauri.android.conf.json` (Env `AREGOLAND_VERSION_CODE`), erzeugt `gen/android`
frisch, baut das Icon-Set, injiziert die Release-Signierung (Keystore aus
`secrets/keystore.env`, wie die Kotlin-Hülle) ins generierte
`app/build.gradle.kts` und lädt das `*-universal-release.apk` hoch. Kein
Play-Console-Auto-Upload (interne Testphase; Aras lädt selbst — Dev-Job =
Bauen + Release). Eigener Workflow neben den Kotlin-Workflows
(`android-internal.yml`/`android-release.yml`); die alte Kotlin-Hülle bleibt als
Rückfall, bis die Tauri-Version am Gerät bewährt ist.

`DESKTOP_PLATFORMS` wählt die Plattformen (Komma-Liste aus `windows`, `linux`).
Der Skript-Default ist `windows`; die beiden CI-Workflows (`desktop-release.yml`
und `desktop-autobuild.yml`) rufen `release.sh` aber mit
`DESKTOP_PLATFORMS=windows,linux` auf — seit Aufgabe 497b wird Linux offiziell
mitgebaut und im Download-Tab angeboten. Windows-Installer (`*-setup.exe`, NSIS)
werden via `cargo-xwin` aus Linux cross-kompiliert; die Linux-Bundles (`.deb` +
`.AppImage`) baut der Server nativ (Build-Pakete siehe `release.sh`-Kopf). MSI/WiX
(braucht Wine) bleibt ausgelassen.

Das Installer-Icon wird in `desktop/release.sh` (Schritt 2) bei JEDEM Build frisch
aus `src-tauri/icons/icon.png` erzeugt (`cargo tauri icon`). Wer das App-Icon ändern
will, ersetzt nur diese eine Quell-PNG — das vollständige Set (`icon.ico`/`icon.icns`/
`*.png`) ist untracked und wird im Build regeneriert (Aufgabe 493q).

### Auto-Release bei Desktop-Änderung (Aufgabe 493q)

Regel für den Developer: **Bei jeder Desktop-Änderung die Version in
`src-tauri/tauri.conf.json` um +1 heben** (und `src-tauri/Cargo.toml` mitziehen).
Sobald die Änderung auf `main` ist, baut `.forgejo/workflows/desktop-autobuild.yml`
automatisch: Es liest die Version, prüft per Forgejo-API, ob für `desktop-v<version>`
schon ein Release existiert, und ruft bei einer NEUEN Version `desktop/release.sh
desktop-v<version>` auf — derselbe signierte Build wie ein Tag-Release. Ohne
Versions-Bump (z.B. reine Doku-Änderung unter `desktop/`) existiert das Release
schon und es wird nichts gebaut. So baut sich „nur wenn etwas geändert werden muss"
von selbst. Scheitert der Auto-Build, legt der Workflow ein Forgejo-Issue an (wird
zur Developer-Aufgabe) — kein stilles Scheitern. Der installierte Selbst-Updater
zieht das neue Release beim nächsten Start.

## Cross-Device-Pfad

In 1227a deckt der Adapter nur den Single-Device-Pfad ab: die Tauri-App selbst greift auf ihren
eigenen Wolke-Wurzelordner zu. WebSocket-Proxy für Zugriffe von anderen Geräten und
Inbox-Relay-Pufferung für Offline-Phasen kommen in Aufgabe 1227c.
