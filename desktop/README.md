# Aregoland Desktop (Tauri-Wrapper)

Standalone-Desktop-App, die die bestehende Aregoland-Web-App in einem nativen Tauri-Webview lädt
und gleichzeitig den lokalen Storage-Endpoint für den `aregoland-desktop`-Cloud-Provider stellt
(Card 10.4 PC-Wolke, Aufgabe 1227a).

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

## CI-Builds

Forgejo-Action `.forgejo/workflows/desktop-release.yml` baut auf Tag `desktop-v*`
(oder manuell via `workflow_dispatch`) die Installer und hängt sie samt
`SHA256SUMS` ans Forgejo-Release. Der eigentliche Build läuft per SSH auf dem
Aregoland-Server (`desktop/release.sh`).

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
