# Aregoland Icon & Logo

Hier liegen die Quell-Dateien fuer das Aregoland-Logo und das App-Icon.

## Was hier rein gehoert

- **PNG-Quellen** in hoher Aufloesung (mind. 1024x1024 fuer App-Icons).
- **SVG-Quellen** wenn vorhanden — bevorzugt, weil aufloesungsunabhaengig.
- **Varianten** (Hell-/Dunkel-Modus, mit/ohne Schriftzug) klar benannt.

## Naming

- `logo.svg` / `logo.png` — Haupt-Logo (mit Schriftzug)
- `icon.svg` / `icon.png` — App-Icon (nur Symbol, quadratisch)
- `icon-foreground.svg` — adaptives-Icon-Vordergrund (Android, transparent)
- `icon-background.svg` — adaptives-Icon-Hintergrund (Android, einfarbig)

## Wer rendert daraus die App-Icons?

Der Developer-Agent uebernimmt die Quellen hier und legt das App-Icon der
Tauri-Hülle unter `desktop/src-tauri/icons/` ab (`32x32.png`, `128x128.png`,
`128x128@2x.png`, `icon.icns`, `icon.ico`; Referenz in
`desktop/src-tauri/tauri.conf.json`). Beim Android-/Desktop-Build erzeugt
`cargo tauri android init` daraus die plattform-spezifischen Auflösungen
(mipmap/adaptive-icon) im generierten, nicht eingecheckten `gen/`-Projekt.
