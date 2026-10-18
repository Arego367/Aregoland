# Aregoland Desktop + Mobil (Tauri-Hülle)

Standalone-App, die die bestehende Aregoland-Web-App in einem nativen Tauri-Webview lädt
und gleichzeitig den lokalen Storage-Endpoint für den `aregoland-desktop`-Cloud-Provider stellt
(Card 10.4 PC-Wolke, Aufgabe 1227a).

Seit Aufgabe 497 deckt **dieselbe** Tauri-Hülle (`src-tauri`) neben Windows/Mac/Linux auch
**Android** ab (iOS folgt) — sie ist die einzige Android-Hülle (die frühere Kotlin-Eigenbau-Hülle
`android/` ist entfernt, Aufgabe 508p).
Desktop und Mobil teilen sich Rust-Code, Konfiguration und Werkzeugkette; pro Plattform kommen
nur die nativen Zusatzstücke dazu. Der WebView lädt überall das EINGEBETTETE Web-Bundle;
neuer Web-Stand kommt über den signierten OTA-Weg, nicht per Live-Nachladen.

## Aufbau

- `src-tauri/` — Tauri-Rust-Schicht (Hauptfenster, Dateisystem-Bridge, Wurzel-Ordner-Auswahl)
- `src-tauri/tauri.conf.json` — Tauri-2-Konfiguration. `frontendDist` ist der lokale
  Bundle-Ordner `../../dist` (Weg A, Aufgabe 799v; der frühere Remote-URL-Weg aus 481a ist
  umgedreht): Die Oberfläche wird EINGEBETTET ausgeliefert — Desktop wie Android — und läuft
  unter dem lokalen Origin `tauri.localhost`. `src-tauri/build.rs` enthält dazu einen
  Build-Guard, der den Build bricht, falls `frontendDist` nicht exakt `../../dist` ist, und
  jede Remote-URL verbietet (kein Nachladen fremder Oberfläche — das eingebettete Bundle ist
  die Vertrauensbasis). Das lokale `main`-Fenster bekommt den IPC-Zugriff auf die
  `desktop_*`-Wolke-Bridge über `windows: ["main"]` in `capabilities/default.json`; der
  frühere `remote.urls`-Eintrag entfällt.
- **Web-Update ohne Store:** `src-tauri/src/ota_downloader.rs` holt beim Start im Hintergrund
  das Manifest (`GET /version`) und übernimmt ein neues Bundle NUR bei gültiger
  minisign-Signatur; serviert wird es ab dem nächsten Start (`src-tauri/src/ota_assets.rs`
  pinnt die laufende Sitzung). Die Hülle selbst aktualisiert der Play Store bzw. der
  Desktop-Selbst-Updater.
  2912y: the manifest is still unsigned, so the downloader refuses rollbacks on its own: a
  bundle must be signed LATER (signed `timestamp:` in the minisign trusted comment) than the
  last one this device activated (`ota-bundle/signed-floor`), or than the embedded bundle's
  commit time minus one day; its `build-commit.txt` must match the manifest's `buildCommit`.
  An intended rollback deploy therefore needs a fresh signature. Requests have timeouts, the
  bundle is capped at 200 MiB, and pruning never deletes the folder the session runs from.
- **Release scripts and TLS (2912y):** `release.sh` / `android-release.sh` call the Forgejo
  API with certificate checking on (no `curl -k`). If `FORGEJO_BASE` ever points at an
  endpoint with its own CA, put `FORGEJO_CACERT=/path/to/ca.pem` into `secrets/forgejo.env`
  — the scripts pin it with `--cacert` instead of skipping the check.

## Lokaler Build

Voraussetzungen: Node 22.23.2 (fest gepinnt: `.nvmrc`, `toolchain.lock`, `REPRODUCE.md`), pnpm, Rust stable + cargo, Tauri-CLI (`cargo install tauri-cli --version "^2"`).

```bash
cd /pfad/zu/aregoland
pnpm install && pnpm exec vite build --outDir dist --emptyOutDir   # Web-Bundle nach dist/
cd desktop/src-tauri
cargo tauri build                # nativer Build (.AppImage auf Linux, .exe/.msi auf Windows)
```

Der Web-Build ist PFLICHT und läuft zuerst: `frontendDist` zeigt auf `../../dist`, die Hülle
bettet genau diesen Ordner ein (die Release-Skripte `release.sh`/`android-release.sh` machen den
`vite build` selbst). Für lokales Entwickeln gegen einen Dev-Server nutzt `tauri dev` weiterhin
`devUrl` (`http://localhost:5173`).

## Android (Tauri-Mobil, Aufgabe 497)

Dieselbe `src-tauri`-Hülle baut auch die Android-App. Plattform-spezifische Werte überschreibt
`src-tauri/tauri.android.conf.json` (von Tauri 2 automatisch über `tauri.conf.json` gemerged):

- `identifier = eu.aregoland.app` — gleiche `applicationId` wie die alte Kotlin-APK, sonst
  erkennt Android das bestehende Konto nicht wieder. (Desktop bleibt `eu.aregoland.desktop`.)
- `productName = Aregoland` — App-Name auf dem Gerät (Desktop: „Aregoland Desktop").
- `bundle.android.minSdkVersion = 24`, `bundle.android.versionCode` — der committete Wert hier
  ist die einzige Quelle; `desktop/android-next-release.sh` hebt ihn pro Release um +1.
  (Env `AREGOLAND_VERSION_CODE` überschreibt ihn nur für einen einzelnen Lauf.)

Die reinen Desktop-Plugins (`tauri-plugin-updater`/`-process`/`-window-state`) sind in
`Cargo.toml` per `target.'cfg(not(android|ios))'` ausgeklammert und in `lib.rs` mit
`#[cfg(desktop)]` umschlossen — auf Mobil gibt es keinen Eigenbau-Selbst-Updater (die Hülle
aktualisiert der Play Store, der Web-Inhalt kommt per signiertem OTA; CEO 497g/497j).
Die Capabilities sind
getrennt: `capabilities/default.json` (`platforms: [linux, macOS, windows]`) und
`capabilities/mobile.json` (`platforms: [android, iOS]`, ohne Updater/Window-State).

Das generierte Android-Projekt (`gen/android`) wird **nicht** eingecheckt (`.gitignore`): der
Build erzeugt es bei jedem Lauf frisch mit `cargo tauri android init`, kein Hineinpfuschen ins
generierte Projekt (CEO 497j). Die nativen Zusatzstücke (Brücke statt `window.AregoNative`,
Hardware-Schlüssel, FCM, Kamera, Anruf, Widgets) sind als eigenes Tauri-Plugin eingebaut
(`desktop/tauri-plugin-aregolandnative/`) und kommen per Manifest-Merge ins generierte Projekt
— nicht durch Edits in `gen/android`.

Lokaler Android-Build (Server-Setup wie Aufgabe 497l: Android-SDK/NDK, JDK 17, Rust-Android-
Targets, `cargo-tauri`):

```bash
cd /pfad/zu/aregoland/desktop/src-tauri
cargo tauri android init                       # erzeugt gen/android (frisch)
cargo tauri android build --apk --debug        # Debug-APK (Sideload-Test)
```

## CI-Builds

Jede Fassung hat ihre eigene Zahl in `versions.json` im Repo-Wurzelordner
(`android`, `windows`, `linux`, Schema `0.0.<n>`, Deckblatt 1003) — das ist die
einzige Versions-Quelle; die Release-Skripte schreiben sie nur für den Bau
ephemer in `tauri.conf.json` und stellen die Datei danach wieder her. Die Tags
heißen `windows-v0.0.<n>`, `linux-v0.0.<n>` und `android-v0.0.<n>`.

Forgejo-Action `.forgejo/workflows/desktop-release.yml` baut manuell via
`workflow_dispatch` oder auf einen Tag `windows-v*` die Windows-Installer
(Linux baut seit 2650w `.forgejo/workflows/linux.yml` auf eigenem Konto) und hängt sie samt `SHA256SUMS` ans Forgejo-Release. Der eigentliche
Build läuft per SSH auf dem Bau-Server (`desktop/release.sh`). `release.sh`
nimmt **kein Tag-Argument** mehr (ein altes `./release.sh desktop-v0.0.48`
bricht ab); die Plattformen wählt `DESKTOP_PLATFORMS`, die Zahl kommt aus
`versions.json`, und Tag + Release legt das Skript selbst über die Forgejo-API an.

**Android:** `.forgejo/workflows/android-release.yml` baut auf Tag
`android-v*` (oder `workflow_dispatch` mit `version_code`-Eingabe)
signiertes AAB **und** APK (`AREGOLAND_ANDROID_FORMATS=aab,apk`) und hängt sie
samt `SHA256SUMS` ans Forgejo-Release. Build per SSH auf dem Bau-Server über
`desktop/android-release.sh`: setzt `versionCode`/`versionName` in
`tauri.android.conf.json` bzw. `tauri.conf.json` (versionName aus
`versions.json` → `.android`; ein Tag, der eine andere Zahl nennt, bricht ab),
baut das Web-Bundle (`vite build → dist/`) für die eingebettete Hülle, erzeugt
`gen/android` frisch, baut das Icon-Set, injiziert die Release-Signierung
(Keystore aus `secrets/keystore.env`) ins generierte `app/build.gradle.kts` und
lädt die Artefakte hoch. Danach lädt derselbe Lauf das AAB automatisch in den
Play-Track `internal` (Dienstkonto `secrets/play-service-account.json`, Aufgabe
658/659; fehlt der Schlüssel, wird sauber übersprungen). Angestoßen wird ein
Release über `desktop/android-next-release.sh`: hebt `.android` in
`versions.json` und den versionCode um +1, committet beides auf
`release/android-v0.0.<n>`; der Tag `android-v0.0.<n>` entsteht erst, wenn der
Commit auf `main` ist. Einziger Android-Build-Workflow ist
`android-release.yml`; die frühere Kotlin-Eigenbau-Hülle samt ihrer
Workflows ist entfernt (Aufgabe 508p).

`DESKTOP_PLATFORMS` wählt die Plattformen (Komma-Liste aus `windows`, `linux`).
Der Skript-Default ist `windows`; die beiden CI-Workflows (`desktop-release.yml`
und `desktop-autobuild.yml`) rufen `release.sh` seit 2650w nur noch mit
`DESKTOP_PLATFORMS=windows` auf — Linux (seit 497b im Download-Tab) baut
`linux.yml` (2912z). Windows-Installer (`*-setup.exe`, NSIS)
werden via `cargo-xwin` aus Linux cross-kompiliert; das Linux-Paket — seit 3425af
nur noch das `.AppImage`, kein `.deb`/`.rpm` — baut der Server nativ (Build-Pakete siehe `release.sh`-Kopf). MSI/WiX
(braucht Wine) bleibt ausgelassen.

Das Installer-Icon wird in `desktop/release.sh` (Schritt 2) bei JEDEM Build frisch
aus `src-tauri/icons/icon.png` erzeugt (`cargo tauri icon`). Wer das App-Icon ändern
will, ersetzt nur diese eine Quell-PNG — das vollständige Set (`icon.ico`/`icon.icns`/
`*.png`) ist untracked und wird im Build regeneriert (Aufgabe 493q).

### Auto-Release bei Desktop-Änderung (Aufgabe 493q)

Regel für den Developer: **Bei einer Desktop-Änderung in `versions.json` die Zahl
der Fassung um +1 heben, für die es etwas Neues gibt** (`windows` und/oder
`linux` — jede Fassung zählt für sich). Sobald die Änderung auf `main` ist, baut
`.forgejo/workflows/desktop-autobuild.yml` automatisch: Es liest je Fassung die
Zahl aus `versions.json`, prüft per Forgejo-API, ob das Release
`windows-v0.0.<n>` bzw. `linux-v0.0.<n>` schon existiert, und ruft für die
fehlenden `DESKTOP_PLATFORMS=<liste> desktop/release.sh` auf — derselbe signierte
Build wie ein Tag-Release. Ohne Versions-Bump (z.B. reine Doku-Änderung unter
`desktop/`) existieren die Releases schon und es wird nichts gebaut. So baut sich „nur wenn etwas geändert werden muss"
von selbst. Scheitert der Auto-Build, legt der Workflow ein Forgejo-Issue an (wird
zur Developer-Aufgabe) — kein stilles Scheitern. Der installierte Selbst-Updater
zieht das neue Release beim nächsten Start.

## Bau-Caches auf dem Bau-Server aufräumen (Aufgabe 1217)

Auf dem Bau-Server liegt **alles auf einem Datenträger** (`/dev/sdb`, 99 GB) —
per bind-mount (`/etc/fstab`): `/root/Aregoland`, `/root/.rustup`, `/root/.cargo`,
`/root/.gradle`, `/root/.cache/cargo-xwin`, `/opt/android-sdk`. Seit Aufgabe 1212
liegen dort **auch die Forgejo-Sicherungen** (rund 5,6 GB je Abzug). Die
Bau-Caches wuchsen bis dahin unbegrenzt; im August 2026 waren es 62 GB bei noch
19 GB frei. Läuft der Datenträger voll, scheitert der nächtliche Abzug — still.

`desktop/build-cache-prune.sh` hält das auf Stand. Es räumt **nichts hart weg**
(P6): Fälliges wandert in eine Mülltonne (`<Wurzel>/.muelltonne/<datum>/`) und
liegt dort 7 Tage; geleert wird am *Anfang* jedes Laufs, damit der Platz sofort
frei wird. Die Tonne liegt bewusst innerhalb der jeweiligen Wurzel — nur so
bleibt `mv` auf demselben Dateisystem; ein Wurf über eine Grenze wäre ein
Kopiervorgang und würde Platz fressen statt freigeben (das Skript prüft es und
lässt im Zweifel liegen).

```
build-cache-prune.sh stand       # nur zeigen, was fällig wäre — fasst nichts an
build-cache-prune.sh lauf        # Tonne leeren, dann Fälliges hineinwerfen
build-cache-prune.sh leeren      # nur die Tonne leeren
build-cache-prune.sh einrichten  # täglichen systemd-Timer einrichten (05:20)
```

**Die geltende Regel — was fliegt, was bleibt:**

| Was | Regel | Warum |
| --- | --- | --- |
| `target/**/debug` | ab 7 Tagen unberührt | Kein Lauf baut je das Debug-Profil — `release.sh` und `android-release.sh` rufen nur `cargo tauri build` (Release). Ein Debug-Baum entsteht nur beim Bauen von Hand; die 7 Tage schützen eine laufende Sitzung. |
| `target/<tripel>`, `target/release` | ab 45 Tagen unberührt | Das sind die echten Bau-Caches: wird das Ziel gebaut, ist der Ordner frisch. 45 Tage sind reichlich Abstand zur Kadenz (Android/Linux mehrmals im Monat, Windows seltener). Kommt ein Ziel zurück, kostet es einen Voll-Bau, keine Korrektheit. |
| `$RUSTUP_HOME/toolchains/*` ≠ Pflock | sofort | **S8**, nicht Platz: ausgeliefert wird mit der Fassung aus `rust-toolchain.toml`/`toolchain.lock`. Eine zusätzlich herumliegende `stable` ist genau das „was gerade auf dem Rechner liegt", vor dem der Pflock schützt. Die festgenagelte Fassung fasst das Skript nie an; fehlte sie, holt rustup sie selbst — wieder dieselbe. Liest es den Pflock nicht eindeutig aus beiden Dateien, rührt es hier gar nichts an. |
| `android-sdk/system-images`, `android-sdk/emulator` | ab 14 Tagen unbenutzt | Der Emulator ist **Diagnose-Werkzeug, kein Bau-Bestandteil**: kein Workflow und kein Skript ruft ihn auf, er steht in keiner `toolchain.lock`, nichts davon landet je in einer ausgelieferten Datei. Ein Abbild wiegt rund 4 GB. Wer länger daran misst, legt `.behalten` in den Ordner. |
| NDK, Build-Tools, Plattformen | **bleiben** | In `toolchain.lock` verankert — S8. |
| `gradle`, `cargo`, `cargo-xwin` | **bleiben** | Zusammen unter 6 GB und jedes Stück teuer nachzuladen (cargo-xwin trägt das Windows-SDK). |

**Der Bau-Lock.** Das Skript nimmt denselben Lock wie deploy/desktop/android
(`/root/.aregoland-build.lock`), und zwar **ohne zu warten**: läuft ein Bau,
steigt es sofort und ohne Fehler aus — der nächste Lauf holt es nach. Ein
Ordner, der einem laufenden Bau unter den Füßen weggezogen wird, gäbe sonst
einen Fehlschlag, den niemand zuordnen kann. Wer von Hand aufräumt und den
laufenden Bau abwarten will, setzt `AREGOLAND_CACHE_LOCK_WARTEN=<sekunden>`.

Alle Grenzen sind über Umgebungsvariablen verstellbar
(`AREGOLAND_CACHE_DEBUG_TAGE`, `…_TRIPEL_TAGE`, `…_EMU_TAGE`,
`…_TONNE_TAGE`). Skript **und** Timer-Einheit liegen im Repo — server-lokale
Infrastruktur ohne Repo-Kopie verschwindet unbemerkt (Lehre aus Support #101).

## Cross-Device-Pfad

In 1227a deckt der Adapter nur den Single-Device-Pfad ab: die Tauri-App selbst greift auf ihren
eigenen Wolke-Wurzelordner zu. WebSocket-Proxy für Zugriffe von anderen Geräten und
Inbox-Relay-Pufferung für Offline-Phasen kommen in Aufgabe 1227c.
