# Build-Pipeline

## Zweck
Build-Prozess fuer Web, PWA und native Store-Releases (Android AAB).

## Status
`aktiv` (Web/PWA; Android-Store-Release via Tauri-Hülle inkl. Forgejo-Release-Pipeline)

## Code-Anker
- **Build-Config:** `vite.config.ts` — Vite Build mit Plugins
- **Package:** `package.json` — Scripts und Abhaengigkeiten
- **Entry:** `index.html` → `src/main.tsx` — HTML-Shell
- **Tauri-Hülle (geteilt Desktop+Mobil):** `desktop/src-tauri` — kanonische Doku
  [`desktop/README.md`](../../desktop/README.md)
- **Android-versionCode:** `desktop/src-tauri/tauri.android.conf.json`
  (`bundle.android.versionCode`, Single Source of Truth; per ENV
  `AREGOLAND_VERSION_CODE` ueberschreibbar)
- **Android-Release-Skript:** `desktop/android-release.sh` — baut AAB+APK aus der
  Tauri-Hülle und haengt sie an einen Forgejo-Release (kein Play-Console-Upload)
- **Forgejo-Workflow (Android):** `.forgejo/workflows/android.yml`
  — Trigger Tag `android-v*` oder `workflow_dispatch`; ruft
  `desktop/android-release.sh` auf dem eigenen Bau-Konto `build-android` auf
  (ohne root; signiert über das Signier-Konto, 2980c). Der alte root-Weg
  `android-release.yml` ist mit 2981 entfernt.

## Build-Befehle
| Befehl | Zweck |
|--------|-------|
| `pnpm dev` | Entwicklungsserver (localhost:5173) |
| `pnpm build` | Production Build nach `dist/` |
| `npx playwright test` | E2E-Tests |
| `desktop/android-release.sh <tag>` | Android-AAB+APK bauen + Forgejo-Release (siehe unten) |

## Stack
- **Build-Tool:** Vite 6.x
- **Package Manager:** pnpm
- **Framework:** React 18.3.1
- **Styling:** Tailwind CSS v4
- **Animationen:** Motion
- **Komponenten:** Eigenbau (`src/app/components`, Bausteine aus `0 App Module.md`)
- **PWA:** vite-plugin-pwa (Auto-Update, Workbox)

## PWA-Konfiguration
- Manifest: "Arego Chat", Standalone-Modus
- Icons: favicon.ico, apple-touch-icon.png, icon.svg (192x192, 512x512, maskable)
- Theme: Dark (#1D4ED8 Akzent, #0f172a Hintergrund)
- Cache: CacheFirst fuer Bilder, max 4 MiB
- Exclusions: `/ws-signal`, `/code` (nicht gecacht)

## Native Store-Releases (Android via Tauri)

Die Android-App entsteht aus **derselben** Tauri-Hülle wie der Desktop
(`desktop/src-tauri`); es gibt keine separate Android-Codebase mehr. Kanonische
Doku: [`desktop/README.md`](../../desktop/README.md).

- **Build-Skript:** `desktop/android-release.sh <tag>` baut das signierte AAB +
  APK (`cargo tauri android build --aab/--apk`, `gen/android` bei jedem Lauf
  frisch via `cargo tauri android init`) und haengt beide an einen Forgejo-Release.
- **versionCode:** aus `desktop/src-tauri/tauri.android.conf.json`
  (`bundle.android.versionCode`) — pro Release dort **+1**. Per ENV
  `AREGOLAND_VERSION_CODE` ueberschreibbar (der Workflow nutzt das nur beim
  manuellen Dispatch).
- **Keystore:** geladen aus `secrets/keystore.env`
  (`AREGOLAND_KEYSTORE_PATH`, `AREGOLAND_KEYSTORE_PASSWORD`, `AREGOLAND_KEY_ALIAS`,
  `AREGOLAND_KEY_PASSWORD`), Signierung wird ins generierte
  `app/build.gradle.kts` injiziert. Keystore + Env liegen ausserhalb des Repos.
- **Forgejo-Release:** Zugang aus `secrets/forgejo.env` (`FORGEJO_BASE`,
  `FORGEJO_REPO`, `FORGEJO_TOKEN`).
- **Play-Console-Auto-Upload:** das Skript haengt AAB + APK an den Forgejo-Release
  UND laedt das AAB danach selbst in den Play-Track `internal` (Dienstkonto
  `secrets/play-service-account.json`; fehlt der Schluessel, wird der Upload sauber
  uebersprungen). Das APK ist fuer den Sideload-Test.

### Workflow
`.forgejo/workflows/android.yml` — Trigger Tag `android-v*` oder
`workflow_dispatch`. Der Build laeuft auf dem Runner des Bau-Kontos
`build-android` auf dem BAU-Server (ohne root, eigener Arbeitsordner), Aufruf
`desktop/android-release.sh "<tag>"` UNSIGNIERT; APK und AAB signiert danach das
Signier-Konto und der Lauf endet mit dem Forgejo-Release. In den Play-Track geht
das AAB erst nach der Pruefung auf dem Test-Handy (Aras 4357z): CC legt dem
Tester den Geraete-Schritt (Store-Tor, `/api/store-gate`), und erst sein Gruen
startet `.forgejo/workflows/android-publish.yml` → `desktop/android-publish.sh`,
das DASSELBE AAB ueber das Veroeffentlicher-Konto hochlaedt (2980c). Der fruehere root-Weg `android-release.yml` ist mit 2981 entfernt.
Scheitert der Build, legt der Workflow ein Forgejo-Issue an (wird zur
Developer-Aufgabe) — kein stilles Scheitern.

## Abhaengigkeiten
- Genutzt von: [Framework-Architektur](architecture.md)

## Einschraenkungen
- Sideload-APK ist der Test-Pfad (Aras zieht es zum Sideload aufs Handy); das AAB
  geht automatisch in den Play-Track `internal`, Aras installiert + testet nur.
- Docker-Deployment für Server (Node.js Signaling + Nginx) bleibt unverändert.
