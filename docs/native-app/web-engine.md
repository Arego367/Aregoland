# Web-Engine

## Zweck
WebView-Engine, in der die Aregoland-Web-Codebase auf dem Geraet laeuft.

## Status
`aktiv` (Android: System-Chromium WebView)

## Code-Anker
- **Tauri-Hülle:** `desktop/src-tauri` — Tauri/wry nutzt die Android-System-
  WebView. Das WebView-Setup (Aktivität, Permission-Handling über
  `RustWebChromeClient`) kommt aus dem generierten Tauri-Android-Projekt
  (`gen/android`, bei jedem Build frisch erzeugt) bzw. wry selbst; kein
  eingecheckter Eigenbau-Code. Kanonische Doku: [`desktop/README.md`](../../desktop/README.md).
- **Native Zusatzstücke:** Tauri-Plugin `desktop/tauri-plugin-aregolandnative/`
  (Manifest-Merge zieht Permissions/Services ins App-Projekt).
- **PWA-Manifest (Browser-Pfad):** [PWA-Kompatibilitaet](pwa-legacy.md)

## Entscheidung — System-Chromium akzeptiert
Eine eigene WebView-Engine ins App-Bundle zu packen (z. B. ueber Crosswalk,
GeckoView oder eine geshrinkte Chromium-Distribution) ist ausserhalb der
Reichweite — Update-Pflichten, Bundle-Groesse und Wartung waeren um Groessen-
ordnungen hoeher als der Sicherheits-/Konsistenz-Gewinn.

Stattdessen nutzt die Aregoland-App die **Android-System-WebView** (Chromium,
geraeteweit von Google ueber den Play Store gepflegt). Vorteile:

- Sicherheits-Patches kommen automatisch via Play Store, ohne App-Update.
- Konstante Code-Basis quer ueber Android-Versionen ab Android 7
  (`minSdk 24`) — alle Geraete in dieser Range haben WebView 60+.
- Bundle bleibt klein (~200 KB AAB statt ~50 MB mit eigener Engine).

Konsequenz fuers Web-Bundle: nur Browser-APIs verwenden, die in
Chromium-stable seit ~3 Jahren stabil sind. Keine Vendor-Locks.

## Plattform-WebView-Eigenschaften
| Plattform | Engine            | Update-Pfad            |
|-----------|-------------------|------------------------|
| Android   | System-WebView    | Google Play Store      |
| iOS       | WKWebView         | Mit iOS-Updates (gepl.)|
| Browser   | Beliebig (PWA)    | Browser-Eigenupdate    |

## WebView-Konfiguration (Android)
JavaScript, DOM-Storage und Media-Playback sind durch die Tauri/wry-WebView
voreingestellt. Kamera-/Mikrofon-Laufzeit-Permissions fuer `getUserMedia`
behandelt wrys `RustWebChromeClient` (Permissions im Plugin-Manifest deklariert,
siehe [architecture.md](architecture.md)).

## Abhaengigkeiten
- Genutzt von: [Framework-Architektur](architecture.md)

## Einschraenkungen
- WebCrypto / IndexedDB / WebSocket-Verfuegbarkeit folgt Chromium-Stable —
  fuer Aregolands Crypto-Stack heute kein limitierender Faktor.
- Auf alten Geraeten ohne Play-Store-Updates (< Android 7) kann die WebView
  veraltet sein — `minSdk 24` sperrt diese Geraete bewusst aus.
- Eigene Engine bleibt nur als ferne Option fuer AregoOS reserviert
  (`Ideen.md` → AregoOS).
