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

Der Developer-Agent uebernimmt die Quellen hier und baut die App-Icons in:

- `android/app/src/main/res/mipmap-*/` — alle Android-Aufloesungen
- `android/app/src/main/res/drawable/ic_launcher_foreground.xml` — adaptiver Vordergrund
- `android/app/src/main/res/mipmap-anydpi-v26/ic_launcher.xml` — adaptive-icon-Definition

Spaeter auch fuer iOS und Desktop-Builds.
