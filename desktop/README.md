# Aregoland Desktop (Tauri-Wrapper)

Standalone-Desktop-App, die die bestehende Aregoland-Web-App in einem nativen Tauri-Webview lädt
und gleichzeitig den lokalen Storage-Endpoint für den `aregoland-desktop`-Cloud-Provider stellt
(Card 10.4 PC-Wolke, Aufgabe 1227a).

## Aufbau

- `src-tauri/` — Tauri-Rust-Schicht (Hauptfenster, Dateisystem-Bridge, Wurzel-Ordner-Auswahl)
- `src-tauri/tauri.conf.json` — Tauri-2-Konfiguration. `frontendDist` zeigt auf `../dist-app`
  (das vom Root-`pnpm build` erzeugte Web-Bundle).

## Lokaler Build

Voraussetzungen: Node 20+, pnpm, Rust stable + cargo, Tauri-CLI (`cargo install tauri-cli --version "^2"`).

```bash
cd /pfad/zu/aregoland
pnpm install
pnpm build                       # erzeugt dist-app/
cd desktop/src-tauri
cargo tauri build                # nativer Build (.AppImage/.deb auf Linux, .exe/.msi auf Windows)
```

## CI-Builds

Forgejo-Action `.forgejo/workflows/desktop-release.yml` baut auf Tag `desktop-v*`
Linux- und Windows-Binaries und hängt sie ans Release. macOS folgt mit Aufgabe 1227d.

## Cross-Device-Pfad

In 1227a deckt der Adapter nur den Single-Device-Pfad ab: die Tauri-App selbst greift auf ihren
eigenen Wolke-Wurzelordner zu. WebSocket-Proxy für Zugriffe von anderen Geräten und
Inbox-Relay-Pufferung für Offline-Phasen kommen in Aufgabe 1227c.
