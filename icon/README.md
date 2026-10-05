# Aregoland Icon & Logo

Hier liegen die Quell-Dateien fuer das Aregoland-Logo und das App-Icon.

## Was hier liegt

- `aregoland_app_icon.png` — App-Icon mit Schriftzug (680x690).
- `aregoland_app_icon_notxt.png` — App-Icon nur Symbol, ohne Schriftzug (680x690).
- `aregoland_app_banner.png` — Banner/Logo quer (680x239).
- `06_Splashscreens.zip` — Splashscreens samt Vektor-Quellen
  (`08_Quellen-Vektor/…`, z.B. `aregoland-icon-ohne-text.svg`; daraus stammt
  die Bildmarke in `src/app/components/OnboardingScreen.tsx`).
- `02_Android.zip` — fertiges Android-Icon-Set aus dem Design-Export. Der Build
  benutzt es NICHT (siehe unten).

Neue Quellen: PNG in hoher Aufloesung (mind. 1024x1024 fuer App-Icons), SVG wenn
vorhanden (aufloesungsunabhaengig), Varianten (Hell/Dunkel, mit/ohne Schriftzug)
klar benannt.

## Woraus entstehen die App-Icons?

Einzige Quelle fuer die Icons der Tauri-Huelle (Desktop und Android) ist
`desktop/src-tauri/icons/icon.png` (1024x1024, eingecheckt). Daraus erzeugen
`desktop/release.sh` und `desktop/android-release.sh` bei JEDEM Build mit
`cargo tauri icon` das komplette Set (`icon.ico`/`icon.icns`/`*.png`, Android
mipmap/adaptive-icon im generierten, nicht eingecheckten `gen/`-Projekt). Wer das
App-Icon aendern will, ersetzt nur diese eine PNG.
