#!/usr/bin/env bash
# Aregoland Android (Tauri) — Release-Build (Aufgabe 497m, Deckblatt 497).
#
# Baut die Aregoland-Android-App aus DERSELBEN Tauri-Hülle wie der Desktop
# (desktop/src-tauri) und hängt das signierte APK an einen Forgejo-Release.
# Einzige Android-Hülle (die frühere Kotlin-Eigenbau-Hülle ist entfernt, 508p).
# Der WebView lädt das EINGEBETTETE Bundle (Weg A): `frontendDist` zeigt auf den
# lokalen Ordner `../../dist`, und `build.rs` bricht den Build ab, wenn dort eine
# Remote-URL stünde. Neuer Web-Inhalt kommt über den signierten OTA-Weg
# (ota_downloader.rs), nicht per Live-Nachladen; die native Hülle selbst
# aktualisiert der Play Store.
#
# Pattern wie desktop/release.sh: wird vom Forgejo-Workflow `android.yml` auf
# dem Runner des Bau-Kontos build-android auf dem BAU-SERVER aufgerufen (ohne
# root; signiert wird danach im Signier-Konto, 2980c). Der fruehere root-Weg
# android-release.yml ist mit 2981 entfernt.
#
# Generiertes Projekt: `cargo tauri android init` erzeugt gen/android bei JEDEM
# Build frisch (gen/ ist gitignored) — kein Hineinpfuschen ins generierte
# Projekt (CEO 497j B). Die Release-Signierung wird hier ins generierte
# app/build.gradle.kts injiziert (Standard-Tauri-Android-Signier-Weg); die
# nativen Zusatzstücke (Brücke, Hardware-Schlüssel, FCM, Anruf …) sind als
# eigenes Tauri-Plugin eingebaut (desktop/tauri-plugin-aregolandnative).
#
# Usage:  ./android-release.sh <tag>          # z.B. ./android-release.sh android-v0.0.49
#
# Env:
#   AREGOLAND_VERSION_CODE   versionCode. Ohne Override gilt der committete Wert
#                            aus tauri.android.conf.json (dort pro Release +1).
#   AREGOLAND_ANDROID_FORMATS  Komma-Liste aus { apk, aab }. Default: apk;
#                            der Release-Workflow setzt aab,apk.
#
# Server-Voraussetzungen (Aufgabe 497l):
#   - rustup with the Rust version from rust-toolchain.toml as its DEFAULT too
#     (`rustup default <version>`), so a cargo call outside the tree cannot
#     float onto `stable` (cover sheet 2177). Targets come from that file.
#   - cargo-tauri in the version from toolchain.lock (checked below)
#   - Android-SDK (ANDROID_HOME) + NDK (NDK_HOME) + JDK 17 (JAVA_HOME)
#   - secrets/keystore.env  (AREGOLAND_KEYSTORE_PATH, AREGOLAND_KEYSTORE_PASSWORD,
#                            AREGOLAND_KEY_ALIAS, AREGOLAND_KEY_PASSWORD)
#   - secrets/forgejo.env   (FORGEJO_BASE, FORGEJO_REPO, FORGEJO_TOKEN)
#
# 2980c — OR THE NEW PATH (plan 2650m 6.7.1): on the build account
# `build-android` (no root, no key) with
#   AREGOLAND_SIGNER=signer             Gradle builds UNSIGNED; each APK/AAB goes
#                                       over stdin to `sudo -u signer
#                                       /usr/local/sbin/aregoland-sign android-apk|
#                                       android-aab <commit>`, the answer is the
#                                       signed file (the door pins the upload
#                                       certificate). No keystore.env is read.
#   AREGOLAND_PUBLISHER=publish-android the signed AAB goes to `sudo -u
#                                       publish-android /usr/local/sbin/
#                                       aregoland-play-publish <commit> <code>
#                                       <name>` — Play track `internal`, then
#                                       the receiver's native version. No Play
#                                       key here, no hand-over file.
#   AREGOLAND_FORGEJO_ENV               the release token (build-android's home).
set -euo pipefail

# Der V8-Kompilat-Zwischenspeicher gehoert auf die PLATTE, nicht ins tmpfs (1481).
#
# pnpms Starter ruft `enableCompileCache()` OHNE Argument; Node legt den
# Zwischenspeicher dann nach `os.tmpdir()/node-compile-cache`. /tmp ist auf dem
# Bau-Server KEIN tmpfs, sondern liegt auf `/` (`/dev/sda1`, 38 GB, davon 11 GB
# frei — gemessen 06.09.2026); tmpfs ist es auf AL. Bis 1677 stand hier das
# Gegenteil, weil 1481 an AL gemessen und als Bau-Server beschriftet wurde. Dort
# liegt ${HOME}/.cache auf DERSELBEN Platte wie /tmp — der Umzug spart also
# keinen Platz, er haelt den Ordner nur aus dem Budget der Platz-Wache und aus
# dem Zugriff von systemd-tmpfiles. Node raeumt diesen Ordner NIE auf — bei 1481 hatte er sich auf 937 MB summiert und Phase 1b
# des Gates starb daran mit `SqliteError: database or disk is full`, also mit
# einer Meldung ueber den Code, der gar nicht schuld war. Jeder Bau hier fuellt
# ihn mit; darum steht die Zeile an JEDER Bau-Stelle und nicht nur im Gate.
export NODE_COMPILE_CACHE="${NODE_COMPILE_CACHE:-${XDG_CACHE_HOME:-${HOME:-/root}/.cache}/node-compile-cache}"

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAURI_DIR="${REPO_ROOT}/desktop/src-tauri"
SECRETS="${REPO_ROOT}/secrets"
FORGEJO_ENV="${AREGOLAND_FORGEJO_ENV:-${SECRETS}/forgejo.env}"
KEYSTORE_ENV="${SECRETS}/keystore.env"

TAG="${1:-}"
[[ -n "${TAG}" ]] || { echo "[android] FEHLER: Tag-Argument fehlt (z.B. android-v0.0.50)" >&2; exit 1; }

# Arbeitsbaum nach dem Build sauber lassen (Aufgabe 594h / Nebenbefund 594c):
# Das Skript schreibt versionName/versionCode ephemer in tauri.conf.json bzw.
# tauri.android.conf.json. Ohne Aufräumen blieb die Datei auf dem Server mit der
# Build-Version stehen (Audit 594b sah dort 0.4.11, obwohl Git 0.0.3 hatte). Der
# EXIT-Trap stellt den committeten Stand wieder her — egal ob Erfolg oder Abbruch.
#
# 892: räumt zusätzlich das Entpack-Verzeichnis der 16-KB-Prüfung (Schritt 6b)
# ab. Das enthält die .so aus dem Artefakt — bei einem roten Build blieben sonst
# je Lauf mehrere hundert MB in /tmp liegen, und auf dem Build-Server ist der
# Platz ohnehin knapp.
SO_CHECK_DIR=""
cleanup_worktree() {
  git -C "${REPO_ROOT}" restore \
    desktop/src-tauri/tauri.conf.json \
    desktop/src-tauri/tauri.android.conf.json 2>/dev/null || true
  [[ -n "${SO_CHECK_DIR}" ]] && rm -rf "${SO_CHECK_DIR}"
  # Gradle-Daemon nicht liegen lassen (Aufgabe 927) — sonst hält er seinen
  # Heap bis zum Idle-Timeout (3 h) und wird zum OOM-Opfer. Definiert wird die
  # Funktion weiter unten; beim ganz frühen Abbruch (fehlende Argumente) gibt
  # es sie noch nicht.
  declare -F stop_gradle_daemons >/dev/null && stop_gradle_daemons
  return 0
}
trap cleanup_worktree EXIT

# versionCode: ohne Env-Override gilt der committete Wert aus
# tauri.android.conf.json (Single Source of Truth, pro Release dort +1). Früher
# stand hier ein hartes 620 als Default — das überschrieb beim Tag-Push den
# committeten Wert, sodass jeder Tag-Build dieselbe 620 bekam (Aufgabe 504s).
VERSION_CODE="${AREGOLAND_VERSION_CODE:-$(jq -r '.bundle.android.versionCode' "${TAURI_DIR}/tauri.android.conf.json")}"
FORMATS="${AREGOLAND_ANDROID_FORMATS:-apk}"

VERSIONS_FILE="${REPO_ROOT}/versions.json"

log()  { printf "[android] %s\n" "$*"; }
fail() { printf "[android] FEHLER: %s\n" "$*" >&2; exit 1; }

# Gradle-Daemons beenden (Aufgabe 927). Zwei Gründe:
#
# 1. SPEICHER. Ein Gradle-Daemon hält seinen Heap bis zum Idle-Timeout (3 h)
#    auch lange nach dem Build und wird dann zum OOM-Opfer (Kernel-Log 06.07.
#    und 27.07.: "Out of memory: Killed process … (java)", jeweils ein liegen
#    gebliebener Daemon). Damals hatte die Maschine nur ~3,7 GB und lieferte
#    nebenher die App aus; heute sind es 8 Kerne / 15 GB ohne App, der Druck
#    ist also weg. Aufräumen bleibt trotzdem richtig: der Daemon darf seit
#    Aufgabe 1075 bis 4 GB nehmen (Schritt 4b), und ein liegen gebliebener
#    hält die eben nicht für den nächsten Lauf frei.
# 1a. Historie dazu: mitten im Android-Build ist Speicherdruck besonders
#    gefährlich, weil Gradle für jeden Rust-Ziel-Build einen cargo-Prozess
#    starten muss — scheitert schon das Starten, bricht der ganze Release ab
#    ("A problem occurred starting process 'command 'cargo''", Tag
#    android-tauri-v0.0.37, ohne dass am Code etwas falsch war).
# 2. UMGEBUNG. Gradle nimmt einen bereits laufenden Daemon, wenn dessen
#    JVM-Argumente passen — auch einen, den ein Kotlin-Kompilier-Check von
#    Hand gestartet hat. Ein frischer Daemon startet dagegen garantiert aus
#    dieser Build-Sitzung, also mit unserem PATH, ANDROID_HOME, NDK_HOME.
#
# `--stop` ist höflich: einen gerade arbeitenden fremden Daemon bricht es
# nicht ab, es beendet ihn, sobald er fertig ist. Fehlt der Wrapper (vor
# `android init`) oder klemmt der Aufruf, ist das kein Grund abzubrechen.
stop_gradle_daemons() {
  local wrapper="${TAURI_DIR}/gen/android/gradlew"
  [[ -x "${wrapper}" ]] || return 0
  ( cd "${TAURI_DIR}/gen/android" && ./gradlew --stop ) >/dev/null 2>&1 || true
  return 0
}

# ── Sichtbare Version + Schema-Guard ────────────────────────────────────────
#
# versionName kommt aus der committeten versions.json (`.android`) — nicht aus
# dem Tag und nicht aus der Umgebung des Bau-Rechners. Nur was im Baum steht,
# lässt sich später nachbauen. Weiter unten wird der Wert ephemer in
# tauri.conf.json geschrieben, weil Tauri den Android-versionName aus dem
# Top-Level-`version` liest.
#
# Jede Fassung zählt für sich (Deckblatt 1003): `.windows`/`.linux` in derselben
# Datei gehen den Android-Bau nichts an.
[[ -f "${VERSIONS_FILE}" ]] || fail "versions.json fehlt (${VERSIONS_FILE}) — ohne sie ist die Version nicht nachbaubar."
VERSION_NAME="$(jq -r '.android // empty' "${VERSIONS_FILE}")"
[[ "${VERSION_NAME}" =~ ^0\.0\.[0-9]+$ ]] \
  || fail "versions.json → .android ist '${VERSION_NAME:-<fehlt>}'. Gültig ist ausschließlich das Schema 0.0.<n> — so kann kein Rückfall auf das alte 0.4.x-Schema (Aufgabe 594) eine falsche Store-Version erzeugen."

# Der Tag ist die GEGENPROBE, nicht die Quelle. `android-next-release.sh` setzt
# Tag und versions.json im selben Commit; weichen sie ab, wurde von Hand
# getaggt. Dann lieber hier abbrechen als eine Version veröffentlichen, die im
# Baum nirgends steht (Aufgabe 538y: Tag sagte 0.4.8, die Console zeigte
# 0.4.6). Ein Nicht-Versions-Ref (Branch 'main' bei workflow_dispatch) hat
# nichts gegenzuprüfen — dann gilt versions.json allein.
#
# IS_VERSION_TAG unterscheidet den echten Release vom Probe-Bau. Früher hing das
# daran, ob VERSION_NAME leer ist — das geht nicht mehr, seit die Zahl aus
# versions.json kommt und damit IMMER gesetzt ist. Ohne dieses Flag würde ein
# manueller workflow_dispatch auf einem Branch in den Play Store hochladen.
IS_VERSION_TAG=false
if [[ "${TAG}" =~ ^android-v(.+)$ ]]; then
  [[ "${BASH_REMATCH[1]}" == "${VERSION_NAME}" ]] \
    || fail "Tag '${TAG}' sagt ${BASH_REMATCH[1]}, versions.json sagt ${VERSION_NAME}. Releases NICHT von Hand taggen — desktop/android-next-release.sh vergibt die nächste Nummer automatisch."
  IS_VERSION_TAG=true
elif [[ "${TAG}" =~ ^android-tauri-v ]]; then
  fail "Tag '${TAG}' benutzt das abgelöste Namens-Schema. Android-Tags heißen seit Deckblatt 1003 'android-v0.0.<n>' — jede Fassung trägt ihren Namen im Tag, sonst kollidieren die Zähler von Android, Windows und Linux."
fi

# Übergabe-Datei für den Workflow (Deckblatt 952). Der advertised-latest-Wert
# muss auf den APP-Server, denn dort liest /version ihn — gebaut wird aber hier
# auf dem Bau-Server. Der Workflow holt diese Datei nach dem Build ab und setzt
# den Wert drüben (siehe deploy/publish-native-version.sh).
#
# Beim Start wegräumen: liegt hier noch die Datei eines FRÜHEREN Laufs und
# dieser Lauf veröffentlicht nichts (Play-Upload übersprungen/gescheitert),
# würde der Workflow sonst den alten Wert nochmal ausliefern. Kein Manifest =
# nichts veröffentlicht = nichts zu übertragen.
#
# 2941j: NICHT mehr unter /tmp. Dort kann jeder Nutzer des Bau-Servers eine Datei
# unter dem festen Namen hinlegen (oder einen Verweis), und der Workflow trüge
# ihren Inhalt als advertised-latest auf den App-Server. Jetzt ein Ordner im
# Heim des Bau-Nutzers, nur für ihn lesbar — der Workflow liest denselben Pfad
# als derselbe Nutzer.
NATIVE_VERSION_HANDOFF="${AREGOLAND_NATIVE_VERSION_HANDOFF:-${HOME}/.aregoland-release/native-version.json}"
mkdir -p "$(dirname "${NATIVE_VERSION_HANDOFF}")"
chmod 700 "$(dirname "${NATIVE_VERSION_HANDOFF}")"
rm -f "${NATIVE_VERSION_HANDOFF}"

# Asset-Namen für die Forgejo-Upload-URL (?name=…) percent-encoden (wie release.sh).
urlencode() { jq -rn --arg s "$1" '$s|@uri'; }

# Festgenagelte Werkzeugkette einlesen (Deckblatt 985). Ab hier gelten die
# Fassungen aus dem Repo, nicht das, was auf dem Bau-Rechner zufällig liegt.
TOOLCHAIN_LOCK="${REPO_ROOT}/toolchain.lock"
[[ -f "${TOOLCHAIN_LOCK}" ]] || fail "toolchain.lock fehlt (${TOOLCHAIN_LOCK}) — ohne festgelegte Werkzeug-Fassungen ist das Ergebnis nicht nachbaubar."
set -a; . "${TOOLCHAIN_LOCK}"; set +a
# Fehlt ein Eintrag, soll das hier auffallen — sonst stirbt das Skript weiter
# unten an einer nichtssagenden „unbound variable"-Meldung.
for _k in RUST TAURI_CLI NODE PNPM JAVA_MAJOR NDK BUILD_TOOLS; do
  _v="AREGOLAND_TOOLCHAIN_${_k}"
  [[ -n "${!_v:-}" ]] || fail "toolchain.lock: ${_v} fehlt oder ist leer."
done

# Toolchain in den PATH/Env holen (non-login-Shell aus SSH-Workflow).
[[ -f "${HOME}/.cargo/env" ]] && . "${HOME}/.cargo/env"
: "${ANDROID_HOME:=/opt/android-sdk}"
export ANDROID_HOME
: "${NDK_HOME:=${ANDROID_HOME}/ndk/${AREGOLAND_TOOLCHAIN_NDK}}"
export NDK_HOME
export ANDROID_NDK_ROOT="${NDK_HOME}"
if [[ -z "${JAVA_HOME:-}" ]]; then
  JAVA_HOME="$(dirname "$(dirname "$(readlink -f "$(command -v java)")")")"
  export JAVA_HOME
fi
log "ANDROID_HOME=${ANDROID_HOME} NDK_HOME=${NDK_HOME} JAVA_HOME=${JAVA_HOME}"
[[ -d "${NDK_HOME}" ]] || fail "Android-NDK fehlt: ${NDK_HOME} (Server-Setup 497l)"

# ── Werkzeugkette nachmessen (Deckblatt 985) ────────────────────────────────
#
# Vorher war außer pnpm nichts festgelegt: Rust, cargo-tauri, Node, Java und die
# Build-Tools kamen aus dem, was auf dem Bau-Rechner installiert war. Jede
# dieser Stellen allein macht den Nachbau unmöglich — ein anderer rustc erzeugt
# anderen Maschinencode, ein anderes cargo-tauri ein anderes Android-Projekt.
# Und still: am Build wäre nichts rot geworden, das Artefakt wäre nur ein
# anderes gewesen.
#
# Darum hier hart prüfen, BEVOR irgendetwas gebaut wird. Kein Ausweich-Schalter
# und kein automatisches Nachinstallieren: die Fassungen des Bau-Rechners
# ändert ein Mensch bewusst, und dann gehört der neue Wert in toolchain.lock.
toolcheck() {   # <Name> <erwartet> <gefunden> <so behebst du es>
  local name="$1" want="$2" got="$3" hint="$4"
  if [[ "${got}" != "${want}" ]]; then
    fail "Werkzeug '${name}': erwartet ${want}, gefunden ${got:-<nichts>}. ${hint} Oder — wenn die neue Fassung gewollt ist — toolchain.lock nachziehen und committen (ab dann ist alles Ältere nur noch mit dem alten Wert nachbaubar)."
  fi
  log "  ${name}: ${got}"
}
log "Werkzeugkette prüfen (toolchain.lock)…"

# Rust. rust-toolchain.toml und toolchain.lock müssen dasselbe sagen — sonst
# hebelt eine halb durchgezogene Änderung die andere Datei aus. Der erste
# rustc-Aufruf kann die festgenagelte Fassung erst herunterladen; das dauert
# beim ersten Mal ein paar Minuten und passiert genau einmal.
RUST_TOOLCHAIN_FILE="${REPO_ROOT}/rust-toolchain.toml"
[[ -f "${RUST_TOOLCHAIN_FILE}" ]] || fail "rust-toolchain.toml fehlt (${RUST_TOOLCHAIN_FILE}) — ohne sie baut jede Maschine mit ihrem eigenen rustc."
RUST_CHANNEL="$(sed -nE 's/^[[:space:]]*channel[[:space:]]*=[[:space:]]*"([^"]+)".*/\1/p' "${RUST_TOOLCHAIN_FILE}" | sed -n 1p)"
[[ "${RUST_CHANNEL}" == "${AREGOLAND_TOOLCHAIN_RUST}" ]] \
  || fail "rust-toolchain.toml sagt '${RUST_CHANNEL}', toolchain.lock sagt '${AREGOLAND_TOOLCHAIN_RUST}' — beide Dateien müssen dieselbe Rust-Fassung nennen."
toolcheck "rustc" "${AREGOLAND_TOOLCHAIN_RUST}" \
  "$(rustc --version 2>/dev/null | awk '{print $2}')" \
  "Nachinstallieren: rustup toolchain install ${AREGOLAND_TOOLCHAIN_RUST}."
# The rustup DEFAULT is what a cargo call outside the tree gets. Nothing here
# depends on it, so it is shown, not enforced — a drift is visible in every
# release log instead of only on the machine (cover sheet 2177).
# Read from `rustup default`, not by calling rustc outside the tree: with a
# default that is not installed, that call would download it.
RUST_DEFAULT="$(rustup default 2>/dev/null | awk '{print $1}')"
if [[ "${RUST_DEFAULT%%-*}" == "${AREGOLAND_TOOLCHAIN_RUST}" ]]; then
  log "  rustup default: ${RUST_DEFAULT}"
else
  log "  NOTE: rustup default is ${RUST_DEFAULT:-<none>}, not ${AREGOLAND_TOOLCHAIN_RUST} — set it with: rustup default ${AREGOLAND_TOOLCHAIN_RUST}"
fi

# cargo-tauri erzeugt gen/android bei JEDEM Bau neu — eine andere Fassung heißt
# anderes Projekt, andere AGP-/Gradle-Fassung, anderes Artefakt.
toolcheck "cargo-tauri" "${AREGOLAND_TOOLCHAIN_TAURI_CLI}" \
  "$(cargo tauri --version 2>/dev/null | sed -n 1p | awk '{print $NF}')" \
  "Nachinstallieren: cargo +${AREGOLAND_TOOLCHAIN_RUST} install tauri-cli@${AREGOLAND_TOOLCHAIN_TAURI_CLI} --locked."

# Node baut das Web-Bündel, das die Hülle einbettet.
toolcheck "node" "${AREGOLAND_TOOLCHAIN_NODE}" \
  "$(node --version 2>/dev/null | sed 's/^v//')" \
  "Auf dem Bau-Rechner die passende Node-Fassung installieren (Repo-Stand steht in .nvmrc)."

# pnpm hängt an package.json (`packageManager`) — pnpm 10 wechselt von selbst
# auf diese Fassung, sobald es im Repo läuft. Darum im Repo messen, nicht
# irgendwo, und beide Quellen gegeneinander halten.
PKG_MANAGER="$(jq -r '.packageManager // ""' "${REPO_ROOT}/package.json" 2>/dev/null)"
[[ "${PKG_MANAGER}" == "pnpm@${AREGOLAND_TOOLCHAIN_PNPM}" ]] \
  || fail "package.json sagt packageManager='${PKG_MANAGER}', toolchain.lock sagt pnpm ${AREGOLAND_TOOLCHAIN_PNPM} — beide müssen dieselbe pnpm-Fassung nennen."
toolcheck "pnpm" "${AREGOLAND_TOOLCHAIN_PNPM}" \
  "$( cd "${REPO_ROOT}" && pnpm --version 2>/dev/null | tail -n1 )" \
  "pnpm 10 wechselt eigentlich selbst auf die Fassung aus package.json — schlägt das fehl, fehlt dem Bau-Rechner der Netz-Zugang dafür."

# Java entscheidet, welche Bytecode-Fassung Gradle und Kotlin erzeugen. Geprüft
# wird das JDK, das Gradle wirklich nimmt (JAVA_HOME), nicht irgendein java im
# PATH.
JAVA_VERSION_FULL="$("${JAVA_HOME}/bin/java" -version 2>&1 | sed -n 1p | sed -E 's/.*version "([^"]+)".*/\1/')"
toolcheck "java (Hauptnummer)" "${AREGOLAND_TOOLCHAIN_JAVA_MAJOR}" "${JAVA_VERSION_FULL%%.*}" \
  "JDK ${AREGOLAND_TOOLCHAIN_JAVA_MAJOR} installieren oder JAVA_HOME darauf zeigen lassen (gefunden: ${JAVA_VERSION_FULL})."

# NDK und Build-Tools: hier zählt der Ordner-Name, das IST die Fassung.
toolcheck "Android-NDK" "${AREGOLAND_TOOLCHAIN_NDK}" "$(basename "${NDK_HOME}")" \
  "NDK ${AREGOLAND_TOOLCHAIN_NDK} über den SDK-Manager installieren (oder NDK_HOME nicht überschreiben)."
[[ -d "${ANDROID_HOME}/build-tools/${AREGOLAND_TOOLCHAIN_BUILD_TOOLS}" ]] \
  || fail "Android-Build-Tools ${AREGOLAND_TOOLCHAIN_BUILD_TOOLS} fehlen unter ${ANDROID_HOME}/build-tools — nachinstallieren (sdkmanager \"build-tools;${AREGOLAND_TOOLCHAIN_BUILD_TOOLS}\")."
log "  Android-Build-Tools: ${AREGOLAND_TOOLCHAIN_BUILD_TOOLS}"

# The crate graph is pinned like the tools: build only from the committed
# Cargo.lock (cover sheet 2177).
"${REPO_ROOT}/desktop/cargo-lock-check.sh" before

# Formate parsen.
build_apk=false; build_aab=false
IFS=',' read -ra _fmts <<< "${FORMATS}"
for f in "${_fmts[@]}"; do
  case "$(echo "$f" | tr -d '[:space:]')" in
    apk) build_apk=true ;;
    aab) build_aab=true ;;
    "")  ;;
    *) fail "Unbekanntes Format '${f}' in AREGOLAND_ANDROID_FORMATS (erlaubt: apk, aab)" ;;
  esac
done
${build_apk} || ${build_aab} || fail "Kein Format gewählt (AREGOLAND_ANDROID_FORMATS=${FORMATS})"
log "Formate: apk=${build_apk} aab=${build_aab} | versionCode=${VERSION_CODE} | Tag=${TAG}"

# ── Reproduzierbarer Bau: Zeit aus dem Commit, nicht von der Uhr ────────────
# (Deckblatt 985)
#
# SOURCE_DATE_EPOCH ist der Standard aus dem Umfeld reproduzierbarer Bauten:
# Sekunden seit 1970, und zwar die des Commits, aus dem gebaut wird. Alles, was
# sonst „jetzt" in das Ergebnis schreiben würde, nimmt stattdessen diesen Wert —
# heute vite.config.ts für das sichtbare Bau-Datum der App.
#
# Ohne das ist jeder Bau garantiert ein anderer, und damit lässt sich nie
# nachweisen, dass die App auf dem Gerät zu unserem offenen Quellcode gehört.
#
# Wird der Wert von außen vorgegeben (Nachbau eines alten Standes), bleibt er
# stehen. Sonst kommt er aus dem Commit; ohne Git bricht das Skript hier nicht
# ab, sondern lässt ihn leer — dann greifen die Ersatzwege der einzelnen
# Bau-Schritte.
if [[ -z "${SOURCE_DATE_EPOCH:-}" ]]; then
  SOURCE_DATE_EPOCH="$(git -C "${REPO_ROOT}" log -1 --format=%ct 2>/dev/null || true)"
fi
if [[ "${SOURCE_DATE_EPOCH:-}" =~ ^[0-9]+$ ]]; then
  export SOURCE_DATE_EPOCH
  log "SOURCE_DATE_EPOCH=${SOURCE_DATE_EPOCH} ($(date -u -d "@${SOURCE_DATE_EPOCH}" '+%Y-%m-%d %H:%M:%S UTC' 2>/dev/null || echo '?'))"
else
  unset SOURCE_DATE_EPOCH
  log "SOURCE_DATE_EPOCH: kein Commit-Zeitstempel ermittelbar — Bau-Schritte nehmen ihren Ersatzweg"
fi

cd "${TAURI_DIR}"

# Schritt 1 — versionCode in die Android-Config schreiben (jq, ephemer; git
# reset --hard im CI stellt den committeten Stand vorher wieder her).
TMP_CONF="$(mktemp)"
jq --argjson vc "${VERSION_CODE}" '.bundle.android.versionCode = $vc' \
  tauri.android.conf.json > "${TMP_CONF}" && mv "${TMP_CONF}" tauri.android.conf.json
log "versionCode=${VERSION_CODE} in tauri.android.conf.json gesetzt"

# versionName ephemer in tauri.conf.json schreiben (Tauri liest den
# Android-versionName aus dem Top-Level-`version`; tauri.android.conf.json kennt
# nur versionCode). Der committete `version`-Wert dort ist NICHT die Quelle —
# er gilt nur für `tauri dev`; für jede ausgelieferte Fassung setzt ihr eigenes
# Release-Skript den Wert aus versions.json. Der EXIT-Trap oben stellt den
# committeten Stand wieder her, das Überschreiben ist also folgenlos.
TMP_VCONF="$(mktemp)"
jq --arg v "${VERSION_NAME}" '.version = $v' \
  tauri.conf.json > "${TMP_VCONF}" && mv "${TMP_VCONF}" tauri.conf.json
log "versionName=${VERSION_NAME} in tauri.conf.json gesetzt (aus versions.json → .android)"

# Schritt 2 — generiertes Android-Projekt frisch erzeugen (gen/ ist gitignored).
log "cargo tauri android init…"
rm -rf gen/android
cargo tauri android init

# Schritt 3 — Icon-Set frisch aus icons/icon.png (wie desktop/release.sh). Legt
# u.a. die Android-Mipmaps ins generierte Projekt.
log "Icon-Set aus icons/icon.png erzeugen…"
cargo tauri icon icons/icon.png

# Schritt 4 — Release-Signierung ins generierte Projekt injizieren.
# 2980c: mit AREGOLAND_SIGNER kein Schlüssel hier — Gradle baut unsigniert,
# signiert wird nach dem Bau über die Tür des Signier-Kontos (Schritt 6a).
GRADLE_DIR="gen/android"
SIGN_IN_GRADLE=1
if [[ -n "${AREGOLAND_SIGNER:-}" ]]; then
  SIGN_IN_GRADLE=0
  log "Signieren über das Signier-Konto (${AREGOLAND_SIGNER}), kein Keystore hier"
  if [[ -z "${AREGOLAND_PUBLISHER:-}" && "${build_aab}" == true && "${IS_VERSION_TAG}" == true && "${AREGOLAND_PLAY_UPLOAD:-1}" == "1" ]]; then
    fail "Signier-Konto ohne Veröffentlicher-Konto: AREGOLAND_PUBLISHER setzen (oder AREGOLAND_PLAY_UPLOAD=0) — der Bau-Account hält keinen Play-Schlüssel."
  fi
else
[[ -f "${KEYSTORE_ENV}" ]] || fail "Keystore-Env fehlt: ${KEYSTORE_ENV}"
set -a; . "${KEYSTORE_ENV}"; set +a
: "${AREGOLAND_KEYSTORE_PATH:?AREGOLAND_KEYSTORE_PATH fehlt in ${KEYSTORE_ENV}}"
: "${AREGOLAND_KEYSTORE_PASSWORD:?AREGOLAND_KEYSTORE_PASSWORD fehlt}"
: "${AREGOLAND_KEY_ALIAS:?AREGOLAND_KEY_ALIAS fehlt}"
: "${AREGOLAND_KEY_PASSWORD:?AREGOLAND_KEY_PASSWORD fehlt}"
[[ -f "${AREGOLAND_KEYSTORE_PATH}" ]] || fail "Keystore-Datei fehlt: ${AREGOLAND_KEYSTORE_PATH}"

# keystore.properties — vom injizierten signingConfig gelesen, NICHT committed
# (gen/ gitignored, zudem stehen hier Passwörter).
# 2912y: owner-only from the first byte (subshell umask), then chmod for a
# file left over from an older run with the default mode.
( umask 077
cat > "${GRADLE_DIR}/keystore.properties" <<EOF
storeFile=${AREGOLAND_KEYSTORE_PATH}
storePassword=${AREGOLAND_KEYSTORE_PASSWORD}
keyAlias=${AREGOLAND_KEY_ALIAS}
keyPassword=${AREGOLAND_KEY_PASSWORD}
EOF
)
chmod 600 "${GRADLE_DIR}/keystore.properties"
fi

# app/build.gradle.kts patchen: signingConfigs-Block + release-signingConfig.
# Die Anker stammen aus dem deterministischen Tauri-Android-Template; bricht der
# Patch (Anker nicht gefunden), scheitert der Build laut statt unsigniert zu
# liefern.
python3 - "${GRADLE_DIR}/app/build.gradle.kts" "${AREGOLAND_TARGET_SDK:-36}" "${AREGOLAND_TOOLCHAIN_BUILD_TOOLS}" "${SIGN_IN_GRADLE}" "${AREGOLAND_TOOLCHAIN_NDK}" <<'PYEOF'
import re
import sys
path = sys.argv[1]
required_sdk = int(sys.argv[2])
required_build_tools = sys.argv[3]
# 2980c: 0 = unsigned build, the signing account signs afterwards
sign_in_gradle = sys.argv[4] == "1"
required_ndk = sys.argv[5]
src = open(path, encoding="utf-8").read()

# Ziel-API-Level erzwingen (Aufgabe 892). Google Play verlangt ab 31.08.2026,
# dass jede hochgeladene App Android 16 (API 36) oder höher zielt; ab dem
# Stichtag lehnt die Console alles darunter ab.
#
# Bislang stand compileSdk/targetSdk NUR im generierten Tauri-Template — wir
# haben den Wert nirgends selbst gesetzt. Damit hing das Ziel-Level allein an
# der installierten cargo-tauri-Version: ein CLI-Wechsel (oder ein geändertes
# Template) hätte es still nach unten gezogen, ohne dass am Build etwas rot
# geworden wäre. Genau so kamen die alten, zu niedrig zielenden Bundles
# zustande, die Google jetzt anmahnt.
#
# Darum hier: den Wert selbst setzen (nur nach OBEN — zielt das Template schon
# weiter, bleibt es stehen) und danach hart nachmessen. Fehlt eine der Zeilen,
# scheitert der Build laut, statt ein zu niedrig zielendes Artefakt zu bauen.
def raise_sdk(text, key):
    pat = re.compile(r"^(\s*)" + key + r"\s*=\s*(\d+)\s*$", re.MULTILINE)
    m = pat.search(text)
    if not m:
        sys.exit(f"PATCH-FEHLER: '{key} = <zahl>' im generierten app/build.gradle.kts nicht gefunden")
    current = int(m.group(2))
    if current >= required_sdk:
        print(f"{key}={current} (>= {required_sdk}, bleibt)")
        return text
    text = text[:m.start()] + f"{m.group(1)}{key} = {required_sdk}" + text[m.end():]
    print(f"{key}={current} -> {required_sdk} angehoben")
    return text

src = raise_sdk(src, "compileSdk")
src = raise_sdk(src, "targetSdk")

# Build-Tools festnageln (Deckblatt 985). aapt2, d8, zipalign und apksigner
# stammen daraus — sie erzeugen und signieren die Datei, die auf dem Handy
# landet. Bislang stand die Fassung nirgends: AGP nahm seinen eigenen Vorgabe-
# Wert, also das, was gerade im SDK lag. Ein SDK-Update auf dem Bau-Rechner
# hätte damit still ein anders gebautes Artefakt erzeugt.
#
# Der Wert kommt aus toolchain.lock. Steht die Zeile schon im Template, wird sie
# überschrieben; sonst kommt sie direkt hinter `compileSdk`.
def pin_build_tools(text, version):
    pat = re.compile(r"^(\s*)buildToolsVersion\s*=\s*\"[^\"]*\"\s*$", re.MULTILINE)
    m = pat.search(text)
    if m:
        print(f"buildToolsVersion -> {version} (Template-Zeile ersetzt)")
        return text[:m.start()] + f"{m.group(1)}buildToolsVersion = \"{version}\"" + text[m.end():]
    anchor = re.compile(r"^(\s*)compileSdk\s*=\s*\d+\s*$", re.MULTILINE)
    m2 = anchor.search(text)
    if not m2:
        sys.exit("PATCH-FEHLER: 'compileSdk = <zahl>' als Anker für buildToolsVersion nicht gefunden")
    print(f"buildToolsVersion = {version} eingefügt")
    return text[:m2.end()] + f"\n{m2.group(1)}buildToolsVersion = \"{version}\"" + text[m2.end():]

src = pin_build_tools(src, required_build_tools)

# 3407aa: strip the shipped .so files. Both lines below kept the full DWARF
# debug info (CARGO_PROFILE_RELEASE_DEBUG=2) in every APK and AAB since at
# least 0.0.53: 211 MB per ABI instead of ~20, an 806 MB APK (0.0.63), and no
# Play symbol file either.
#
# 1) The template's `packaging { jniLibs.keepDebugSymbols.add("*/<abi>/*.so") }`
#    stands inside getByName("debug"), but a build type has no `packaging` —
#    Kotlin resolves it to the android block, so the keep list holds for
#    release too. The lines go; nothing of ours is debugged from an APK.
# Not anchored: the template's `{{~#each` puts the first add on the
# `packaging {` line itself.
keep_pat = re.compile(r"[ \t]*jniLibs\.keepDebugSymbols\.add\([^)]*\)[ \t]*\n?")
src, kept = keep_pat.subn("", src)
print(f"jniLibs.keepDebugSymbols: {kept} Zeile(n) aus dem Template entfernt")

# 2) Strip and symbol extraction run the NDK's llvm tools, found through
#    ndkVersion. Unset, AGP 8.11 looks for its own default (27.0.12077973),
#    which is not in the SDK — then both are skipped without a red line. The
#    value is the NDK from toolchain.lock, the one cargo builds with.
if re.search(r"^\s*ndkVersion\s*=", src, re.MULTILINE):
    src = re.sub(r"^(\s*)ndkVersion\s*=.*$", lambda m: f'{m.group(1)}ndkVersion = "{required_ndk}"',
                 src, count=1, flags=re.MULTILINE)
    print(f"ndkVersion -> {required_ndk} (Template-Zeile ersetzt)")
else:
    m_ndk = re.search(r"^(\s*)compileSdk\s*=\s*\d+\s*$", src, re.MULTILINE)
    if not m_ndk:
        sys.exit("PATCH-FEHLER: 'compileSdk = <zahl>' als Anker für ndkVersion nicht gefunden")
    src = src[:m_ndk.end()] + f'\n{m_ndk.group(1)}ndkVersion = "{required_ndk}"' + src[m_ndk.end():]
    print(f"ndkVersion = {required_ndk} eingefügt")

# `Properties()` (java.util.Properties) muss importiert sein — das generierte
# Tauri-Android-Template importiert es nicht zwangsläufig. Kotlin-DSL verlangt
# Imports ganz oben; idempotent voranstellen, sonst scheitert der Gradle-Build.
if "java.util.Properties" not in src:
    src = "import java.util.Properties\n" + src

signing_block = '''    signingConfigs {
        create("release") {
            val keystoreProperties = Properties()
            val keystorePropertiesFile = rootProject.file("keystore.properties")
            if (keystorePropertiesFile.exists()) {
                keystorePropertiesFile.inputStream().use { keystoreProperties.load(it) }
                storeFile = file(keystoreProperties["storeFile"] as String)
                storePassword = keystoreProperties["storePassword"] as String
                keyAlias = keystoreProperties["keyAlias"] as String
                keyPassword = keystoreProperties["keyPassword"] as String
            }
        }
    }
'''

# Abhängigkeits-Angaben aus dem APK nehmen, im AAB lassen (Deckblatt 985).
#
# Das Android-Gradle-Plugin hängt in den Signier-Bereich jeder Datei einen Block
# mit den Fassungen aller eingebauten Bibliotheken — verschlüsselt mit einem
# Google-Schlüssel, den nur Google öffnen kann. Der Block fällt bei JEDEM Bau
# anders aus: Er war beim Doppelbau die einzige Abweichung im APK, 6255 von
# 757 Mio. Bytes, und verhinderte allein den Satz „Byte für Byte gleich".
#
# Darum raus aus dem APK — das ist die Datei, die wir selbst verteilen und die
# ein Mensch von außen überhaupt nachbauen und vergleichen kann. Ein
# undurchsichtiger Fremd-Blob hat darin nichts verloren, und ein Beweis, den man
# erst mit „bis auf diesen einen Block" erklären muss, wird kaum geführt.
#
# Im AAB bleibt er: das geht an Google, und dort ist er nützlich (Play warnt
# damit vor verwundbaren Bibliotheken). Beide Werte darum ausdrücklich setzen,
# nicht nur den einen — so kann ein geändertes Template den anderen nicht still
# umlegen.
if "dependenciesInfo" in src:
    sys.exit("PATCH-FEHLER: Das Template bringt jetzt selbst einen dependenciesInfo-Block mit — "
             "der Patch würde ihn doppeln. Erst prüfen, was das Template dort setzt.")
deps_block = '''    dependenciesInfo {
        includeInApk = false
        includeInBundle = true
    }
'''

anchor_android = "android {\n"
if anchor_android not in src:
    sys.exit("PATCH-FEHLER: Anker 'android {' nicht gefunden")
src = src.replace(anchor_android, anchor_android + (signing_block if sign_in_gradle else "") + deps_block, 1)

anchor_release = '        getByName("release") {\n'
if anchor_release not in src:
    sys.exit("PATCH-FEHLER: Anker 'getByName(\"release\")' nicht gefunden")
# Native Debug-Symbole ins AAB packen: Die Tauri-Hülle enthält nativen
# Rust-Code (.so). Ohne Symbole kann der Play-Store Abstürze/ANRs nicht
# auflösen (Play-Console-Warnung "App Bundle enthält nativen Code … keine
# Symbole zum Debuggen", Aufgabe 557/563). debugSymbolLevel = "FULL" lässt
# Gradle die Symbole aus den .so-Dateien extrahieren und ins Bundle legen
# (NDK liefert objcopy, NDK_HOME).
#
# ABER: FULL allein reicht nicht (das war die Lücke aus 557). Gradle extrahiert
# per `llvm-objcopy --only-keep-debug` NUR die DWARF-Debug-Sektionen
# (.debug_*). Cargos `release`-Profil baut aber standardmäßig OHNE Debug-Info
# (debug=false) — die .so hat dann nur eine Symboltabelle (.symtab), KEINE
# .debug_*-Sektionen. Gradle extrahiert dann nichts (leere Ausgabe), das AAB
# bleibt symbollos, die Warnung bleibt. Lösung: Debug-Info beim Android-Build
# einschalten — siehe CARGO_PROFILE_RELEASE_DEBUG vor Schritt 5.
src = src.replace(
    anchor_release,
    anchor_release
    + ("            signingConfig = signingConfigs.getByName(\"release\")\n" if sign_in_gradle else "")
    + "            ndk {\n"
    + "                debugSymbolLevel = \"FULL\"\n"
    + "            }\n",
    1,
)

open(path, "w", encoding="utf-8").write(src)

# Nachmessen statt vertrauen: der geschriebene Stand MUSS auf beiden Zeilen das
# geforderte Level tragen. Schlägt das fehl, hat der Patch oben danebengegriffen
# — dann lieber hier abbrechen als ein Artefakt bauen, das die Play-Console am
# 31.08.2026 zurückweist.
final = open(path, encoding="utf-8").read()
for key in ("compileSdk", "targetSdk"):
    m = re.search(r"^\s*" + key + r"\s*=\s*(\d+)\s*$", final, re.MULTILINE)
    if not m or int(m.group(1)) < required_sdk:
        sys.exit(f"PATCH-FEHLER: {key} steht nach dem Patch auf "
                 f"{m.group(1) if m else 'FEHLT'}, gefordert ist >= {required_sdk}")
if not re.search(r"^\s*buildToolsVersion\s*=\s*\"" + re.escape(required_build_tools) + r"\"\s*$",
                 final, re.MULTILINE):
    sys.exit(f"PATCH-FEHLER: buildToolsVersion steht nach dem Patch nicht auf '{required_build_tools}'")
for line, wofuer in (("includeInApk = false", "APK ohne Abhängigkeits-Block (nachbaubar)"),
                     ("includeInBundle = true", "AAB behält den Block für Google")):
    if len(re.findall(r"^\s*" + re.escape(line) + r"\s*$", final, re.MULTILINE)) != 1:
        sys.exit(f"PATCH-FEHLER: '{line}' steht nicht genau einmal im generierten "
                 f"app/build.gradle.kts ({wofuer})")
if "keepDebugSymbols" in final:
    sys.exit("PATCH-FEHLER: keepDebugSymbols steht noch im generierten app/build.gradle.kts — "
             "die Bibliotheken gingen ungestrippt (mit Debug-Info) ins APK/AAB")
if not re.search(r'^\s*ndkVersion\s*=\s*"' + re.escape(required_ndk) + r'"\s*$', final, re.MULTILINE):
    sys.exit(f"PATCH-FEHLER: ndkVersion steht nach dem Patch nicht auf '{required_ndk}'")
if not sign_in_gradle and "signingConfig" in final:
    sys.exit("PATCH-FEHLER: unsignierter Bau verlangt, aber im generierten app/build.gradle.kts steht ein signingConfig")
print(f"signingConfig {'injiziert' if sign_in_gradle else 'weggelassen (Signier-Konto)'}, Ziel-API-Level >= {required_sdk}, "
      f"Build-Tools {required_build_tools} gesetzt, "
      f"Abhängigkeits-Block: aus dem APK raus, im AAB drin")
PYEOF

# Schritt 4b — gradle.properties des generierten Projekts festschreiben.
#
# Wir setzen die Heap-Grenzen selbst, statt dem Tauri-Template zu vertrauen:
# das schreibt den Android-Studio-Default `-Xmx2048m` hinein, und daneben
# startet der Kotlin-Compiler nochmal eine eigene JVM mit eigenem Heap. Beide
# Zahlen gehören uns, nicht dem Template — sonst ändert ein CLI-Wechsel still
# den Speicherrahmen des Release-Baus.
#
# WIE GROSS — und warum nicht kleiner (Aufgabe 1075, korrigiert 927):
# Bis 0.0.47 standen hier 1024m. Das kam aus Aufgabe 927, als der Bau-Server
# ~3,7 GB RAM hatte und nebenher die App auslieferte: damals war jede JVM, die
# Speicher hortet, ein echtes Risiko (beim Tag android-tauri-v0.0.37 konnte
# Gradle mitten im Build keinen cargo-Prozess mehr starten — "A problem
# occurred starting process 'command 'cargo''" — und der Release brach ab,
# ohne dass am Code etwas falsch war). Diese Enge gibt es nicht mehr: der
# Bau-Server hat seit 05.08.2026 8 Kerne und 15 GB und liefert die App nicht
# mehr aus, und die Bau-Abläufe sind über `/root/.aregoland-build.lock`
# ohnehin serialisiert.
#
# Der 1024m-Deckel selbst hat dann 0.0.48 gerissen:
#   Execution failed for task ':app:signUniversalReleaseBundle'
#   > FinalizeBundleTask$BundleToolRunnable … OutOfMemoryError: Java heap space
#     at com.android.zipflinger.StreamSource.<init>
#     at com.android.builder.internal.packaging.AabFlinger$writeZip$1.call
# Das Zusammenbauen des AAB ist der teuerste Schritt des ganzen Laufs, und er
# ist NICHT ausgelagert: der Stack zeigt `NoIsolationWorkerFactory`, die
# Arbeit läuft also im Gradle-Daemon selbst — sein `-Xmx` ist die Decke.
# `AabFlinger` puffert die Einträge im Speicher (jede `StreamSource` liest
# ihren Eintrag ganz ein) und gibt sie erst in `close()` aus. Bei ~190 MB AAB
# mit vier ABIs unstripped nativem Code (`CARGO_PROFILE_RELEASE_DEBUG=2`,
# `debugSymbolLevel = "FULL"`) sind das mehrere hundert MB gleichzeitig —
# 1024m war schon bei 0.0.47 knapp und ging beim nächsten Wachstum über.
#
# GEMESSEN im ersten grünen Lauf damit (0.0.49, versionCode 677): der
# Gradle-Daemon stand in der Spitze bei rund 3,9 GB RSS — schon in der
# APK-Phase über 640 MB, also weit über dem alten 1024m-Deckel. Vorsicht bei
# der Deutung: eine JVM füllt den Platz, den sie bekommt, bevor sie voll
# aufräumt; 3,9 GB heißt also NICHT "sie braucht 3,9 GB". Was es sehr wohl
# heißt: der Bedarf dieses Schritts liegt in der Größenordnung Gigabyte, nicht
# Hunderte MB — der frühere Deckel war um ein Vielfaches zu tief, und der
# ursprünglich vorgeschlagene Zwischenwert 3072m wäre eine deutlich knappere
# Wette gewesen, als er aussah.
#
# 4096m ist damit belegt ausreichend und liegt trotzdem nur bei rund einem
# Drittel des freien Speichers. Reicht es beim nächsten Wachstum nicht mehr,
# ist Weitergehen (6144m/8192m) gefahrlos — die Maschine hat den Platz.
# `-Xmx` ist eine Obergrenze, keine Reservierung — die JVM belegt weiter nur,
# was sie braucht, der Rust-Teil davor bleibt also unberührt.
# Die Zahl also NICHT wieder senken, weil "der Daemon nutzt sie ja nie aus":
# genau diese Messung (3 % des Deckels) stammte aus der Kompilier-Phase und
# hat die AAB-Phase nie gesehen.
#
# Der Kotlin-Daemon bleibt bei 512m — er übersetzt nur die Plugin-Klassen und
# war an keinem der beiden Fehlschläge beteiligt.
#
# `org.gradle.logging.stacktrace=all` ist reine Diagnose: Gradle verschweigt
# sonst die eigentliche Ursache ("Run with --stacktrace…"). Genau diese Zeile
# hat den OOM oben überhaupt erst sichtbar gemacht — sie bleibt stehen.
python3 - "${GRADLE_DIR}/gradle.properties" <<'PYEOF'
import re
import sys
path = sys.argv[1]
src = open(path, encoding="utf-8").read()

wanted = {
    "org.gradle.jvmargs": "-Xmx4096m -XX:MaxMetaspaceSize=512m -Dfile.encoding=UTF-8",
    "kotlin.daemon.jvmargs": "-Xmx512m",
    "org.gradle.logging.stacktrace": "all",
}
for key, value in wanted.items():
    line = f"{key}={value}"
    pat = re.compile(r"^\s*" + re.escape(key) + r"\s*=.*$", re.MULTILINE)
    if pat.search(src):
        src = pat.sub(line, src, count=1)
    else:
        src = src.rstrip("\n") + "\n" + line + "\n"

open(path, "w", encoding="utf-8").write(src)

# Nachmessen statt vertrauen: steht eine der Zeilen nicht drin, hätte der Build
# wieder mit den Template-Grenzen gebaut.
final = open(path, encoding="utf-8").read()
for key, value in wanted.items():
    if not re.search(r"^\s*" + re.escape(key) + r"\s*=\s*" + re.escape(value) + r"\s*$",
                     final, re.MULTILINE):
        sys.exit(f"PATCH-FEHLER: '{key}' steht nach dem Patch nicht auf '{value}'")
print("gradle.properties: Heap-Grenzen (Gradle 4096m / Kotlin 512m) + Stacktrace-Diagnose gesetzt")
PYEOF

# Alte Gradle-Daemons wegräumen, BEVOR der Build startet: gibt Speicher frei und
# sorgt dafür, dass der Daemon dieses Builds mit den frisch gesetzten Grenzen
# und der Umgebung dieser Sitzung startet (siehe stop_gradle_daemons).
log "alte Gradle-Daemons stoppen (Speicher + saubere Umgebung)…"
stop_gradle_daemons

# Debug-Info für den nativen Rust-Code einschalten — NUR für diesen
# Android-Build (Aufgabe 563). Ohne DWARF-Debug-Info hat die .so keine
# .debug_*-Sektionen und debugSymbolLevel="FULL" oben extrahiert nichts (siehe
# Kommentar dort). Mit `CARGO_PROFILE_RELEASE_DEBUG` bekommt das committete
# release-Profil hier zur Laufzeit Debug-Info, OHNE Cargo.toml zu ändern — die
# Desktop-Builds (release.sh) bleiben unverändert schlank. Die Debug-Info landet
# nur in den Play-Symbol-Dateien (BUNDLE-METADATA), NICHT in der App, die der
# Nutzer lädt: Gradle streift die .so für die Auslieferung getrennt (strip) —
# erst seit 3407aa wirklich (keepDebugSymbols raus, ndkVersion gesetzt; Schritt
# 6b misst es am fertigen Artefakt).
# `2` = volle Debug-Info inkl. Inline-Frames — für die schwer fassbaren nativen
# Anruf-Abstürze (538/550/558) der lesbarste Stacktrace.
export CARGO_PROFILE_RELEASE_DEBUG=2

# … und mit der Debug-Info wandern die Pfade des BAU-RECHNERS mit hinein
# (Deckblatt 985). Gemessen an der .so von v0.0.44: 13 Fundstellen
# `/root/Aregoland`, 3743 Fundstellen `/root/.cargo/registry`. Das sind zwei
# Schäden auf einmal:
#
#   1. Nachbaubarkeit — wer aus demselben Quellcode an einem anderen Ort baut,
#      bekommt allein deswegen andere Bytes. Der Beweis „die App auf dem Gerät
#      gehört zu diesem offenen Quellcode" wäre nie zu führen.
#   2. Verrat — die Symbol-Dateien für die Play Console tragen unnötig die
#      Verzeichnis-Struktur unseres Bau-Servers nach draußen.
#
# `--remap-path-prefix` ersetzt beide Wurzeln durch feste Kunst-Pfade. Die
# Quellen der Rust-Standardbibliothek stehen schon von Haus aus als
# `/rustc/<hash>` drin, die brauchen nichts.
#
# Warum vier `CARGO_TARGET_<ZIEL>_RUSTFLAGS` und nicht ein `RUSTFLAGS`: Cargo
# nimmt für die Rust-Schalter immer nur EINE Quelle. `RUSTFLAGS` verdrängt alles
# aus `.cargo/config.toml` — die 16-KB-Seitenausrichtung wäre damit still weg
# (nachgemessen). Die Ziel-Variablen dagegen werden mit dem `cfg`-Block der
# config.toml ZUSAMMENGELEGT, beides gilt. Siehe den Kommentar dort.
#
# Trennzeichen der Variablen ist das Leerzeichen — ein Pfad mit Leerzeichen
# zerfiele lautlos in zwei Schalter, darum vorher hart prüfen.
CARGO_HOME_DIR="${CARGO_HOME:-${HOME}/.cargo}"
for _p in "${REPO_ROOT}" "${CARGO_HOME_DIR}"; do
  if [[ "${_p}" == *[[:space:]]* ]]; then
    fail "Pfad mit Leerzeichen ('${_p}') — die Pfad-Ersetzung für den reproduzierbaren Bau trägt das nicht. Checkout/CARGO_HOME ohne Leerzeichen ablegen."
  fi
done
REMAP_FLAGS="--remap-path-prefix=${REPO_ROOT}=/aregoland --remap-path-prefix=${CARGO_HOME_DIR}=/cargo"
for _triple in aarch64-linux-android armv7-linux-androideabi i686-linux-android x86_64-linux-android; do
  export "CARGO_TARGET_$(echo "${_triple}" | tr 'a-z-' 'A-Z_')_RUSTFLAGS=${REMAP_FLAGS}"
done
log "Pfad-Ersetzung für den Rust-Kern: ${REPO_ROOT} → /aregoland, ${CARGO_HOME_DIR} → /cargo"

# Schritt 4c — Web-Bundle bauen (Weg A, 799v). frontendDist ist der lokale
# Ordner `../../dist`; die Hülle bettet dieses Bundle ein (der build.rs-Guard
# erzwingt den lokalen Pfad, kein Remote-Laden mehr). Also VOR dem Tauri-Build
# einen frischen `vite build` in die Repo-Wurzel `dist/` legen.
log "Web-Bundle (vite build → dist/) für die eingebettete Hülle…"
( cd "${REPO_ROOT}" && pnpm install --frozen-lockfile && pnpm exec vite build --outDir dist --emptyOutDir )

# Step 4d — Rust tests (1308). The same Rust core as on the PC; a red test
# stops the release before an APK exists. Needs dist/ from 4c.
"${REPO_ROOT}/desktop/rust-tests.sh"

# Schritt 5 — bauen.
#
# Genau EINE Wiederholung, und nur bei einem gescheiterten Prozess-START
# (Aufgabe 927). Das ist kein blindes Nochmal-Probieren: "A problem occurred
# starting process" heißt, dass Gradle das Hilfsprogramm (cargo, aapt2, d8) gar
# nicht erst starten konnte — der Rechner war in dem Moment am Anschlag. Am Code
# oder an den Artefakten ändert eine Wiederholung nichts, sie gibt dem Build nur
# einen zweiten Anlauf mit frisch geleertem Speicher. Jeder andere Fehler
# (Kompilierfehler, fehlende Signatur, falsches SDK) bricht sofort ab, damit
# nichts Kaputtes durchrutscht.
android_build() {
  local fmt="$1"
  local out attempt rc
  out="$(mktemp)"
  for attempt in 1 2; do
    log "cargo tauri android build --${fmt} (Release, $([[ "${SIGN_IN_GRADLE}" == 1 ]] && echo signiert || echo unsigniert))…"
    set +e
    cargo tauri android build "--${fmt}" 2>&1 | tee "${out}"
    rc="${PIPESTATUS[0]}"
    set -e
    if [[ "${rc}" -eq 0 ]]; then
      rm -f "${out}"
      return 0
    fi
    if grep -q "A problem occurred starting process" "${out}"; then
      if [[ "${attempt}" -eq 1 ]]; then
        log "Gradle konnte einen Hilfsprozess nicht starten (Rechner am Anschlag) — Daemons stoppen, EIN zweiter Anlauf…"
        stop_gradle_daemons
        continue
      fi
      rm -f "${out}"
      fail "cargo tauri android build --${fmt}: Prozess-Start auch im zweiten Anlauf gescheitert — freien Speicher auf dem Build-Server prüfen"
    fi
    rm -f "${out}"
    fail "cargo tauri android build --${fmt} fehlgeschlagen (Exit ${rc}) — Log oben prüfen"
  done
}

ARTIFACTS=()
if [[ "${build_apk}" == true ]]; then
  android_build apk
fi
if [[ "${build_aab}" == true ]]; then
  android_build aab
fi

# Schritt 5b — die Faellig-Rechnung der Erinnerungen pruefen (1257au).
#
# WARUM HIER und nicht frueher: Das Gradle-Modul des Plugins haengt erst dann im
# Projekt, wenn der Rust-Bau `tauri.settings.gradle` geschrieben hat — `cargo
# tauri android init` allein tut das NICHT (nachgemessen). Vor dem Bau gibt es
# das Modul also gar nicht; hier gibt es es, und der Pruefer laeuft, BEVOR
# irgendetwas veroeffentlicht oder in die Play-Console geladen wird.
#
# WARUM UEBERHAUPT im Release-Bau und nicht im Deploy-Gate: Dieser Code erreicht
# einen Menschen ausschliesslich ueber den Release-Bau — hier sitzt die Grenze,
# die er wirklich ueberquert. Im Gate haetten Gradle und Kotlin nur als
# Bau-Abfall in `~/.gradle/caches` zur Verfuegung gestanden; ein Pruefer, der
# mit dem naechsten Aufraeumen still verschwindet, sieht weiter gruen aus und
# faehrt nichts mehr (S7).
#
# Geprueft wird `ReminderDueLogic` — reine Rechnerei ohne Android, darum ohne
# Geraet und ohne Test-Rahmenwerk pruefbar (kein JUnit, keine neue
# Fremd-Abhaengigkeit, P2). Der Pruefer geht mit != 0 heraus, `set -e` macht
# daraus einen roten Bau: KEIN `|| true`.
log "Faellig-Rechnung der Erinnerungen pruefen (Gradle, ohne Geraet)…"
( cd "${GRADLE_DIR}" && ./gradlew -q :tauri-plugin-aregolandnative:pruefeFaelligRechnung ) \
  || fail "Pruefung der Faellig-Rechnung fehlgeschlagen — die Erinnerungen wuerden zur falschen Zeit (oder gar nicht) klingeln. Ausgabe oben pruefen; NICHTS wurde veroeffentlicht."
# 597j: the autofill service's pure logic — the 2FA code it fills must be the
# RFC one, and a look-alike page or app must get nothing.
log "Ausfuell-Logik pruefen (2FA-Codes, Seiten-Zuordnung)…"
( cd "${GRADLE_DIR}" && ./gradlew -q :tauri-plugin-aregolandnative:pruefeAusfuellLogik ) \
  || fail "Pruefung der Ausfuell-Logik fehlgeschlagen — falsche 2FA-Codes oder Passwoerter fuer fremde Seiten. Ausgabe oben pruefen; NICHTS wurde veroeffentlicht."

# 3509p: the call gate of the sleeping device — a co-member's group ring rings,
# the same person's direct call does not, and the tags match the app's.
log "Anruf-Tor pruefen (Kontakt-/Gruppen-Raeume)…"
( cd "${GRADLE_DIR}" && ./gradlew -q :tauri-plugin-aregolandnative:pruefeAnrufTor ) \
  || fail "Pruefung des Anruf-Tors fehlgeschlagen — am gesperrten Geraet klingelt dann der Falsche oder niemand. Ausgabe oben pruefen; NICHTS wurde veroeffentlicht."

# 597cw: the passkey bytes against the vectors the app shares (a phone passkey
# must sign as the extension does, and a look-alike site must get nothing).
log "Passkey-Logik pruefen (authData, Signatur, rpId-Regel)…"
( cd "${GRADLE_DIR}" && ./gradlew -q :tauri-plugin-aregolandnative:pruefePasskeyLogik ) \
  || fail "Pruefung der Passkey-Logik fehlgeschlagen — Passkeys vom Handy wuerden am PC nicht passen oder fremde Seiten bedienen. Ausgabe oben pruefen; NICHTS wurde veroeffentlicht."

# Step 5c — the build must not have rewritten Cargo.lock (cover sheet 2177).
# Gradle starts cargo itself, no `--locked` reaches it; this is the check.
"${REPO_ROOT}/desktop/cargo-lock-check.sh" after

# Schritt 6 — Artefakte einsammeln. Universal-Bündel bevorzugt (ein File, läuft
# auf jedem Gerät — ideal zum Sideload-Testen).
# Absolut, nicht relativ zu ${TAURI_DIR}: Schritt 7 wechselt beim Neu-Anlegen
# des Forgejo-Releases per `cd "${REPO_ROOT}"` das Verzeichnis — ein relativer
# OUT_BASE zeigt danach in Schritt 8 (Play-Upload) ins Leere.
OUT_BASE="${TAURI_DIR}/${GRADLE_DIR}/app/build/outputs"
collect() {
  local glob="$1" label="$2"
  local found
  found="$(ls -1 ${glob} 2>/dev/null | sed -n 1p || true)"
  [[ -n "${found}" ]] || fail "Kein ${label} gefunden (${glob}) — Build-Output prüfen"
  ARTIFACTS+=("${found}")
  log "  ${label}: $(basename "${found}") ($(stat -c%s "${found}") Bytes)"
}
if [[ "${build_apk}" == true ]]; then
  if [[ "${SIGN_IN_GRADLE}" == 1 ]]; then
    collect "${OUT_BASE}/apk/universal/release/*-universal-release.apk" "APK (universal)"
  else
    collect "${OUT_BASE}/apk/universal/release/*-universal-release-unsigned.apk" "APK (universal, unsigniert)"
  fi
fi
if [[ "${build_aab}" == true ]]; then
  collect "${OUT_BASE}/bundle/universalRelease/*.aab" "AAB"
fi

# Schritt 6a — 2980c: unsigniert gebaut → jede Datei über die Tür des
# Signier-Kontos. Die Antwort ist die signierte Datei (APK zip-ausgerichtet +
# apksigner, AAB jarsigner); die Tür vergleicht das Zertifikat mit dem
# bekannten Upload-Zertifikat, bevor sie etwas herausgibt. Alle Prüfungen ab 6b
# laufen auf den SIGNIERTEN Dateien.
if [[ "${SIGN_IN_GRADLE}" == 0 ]]; then
  SIGN_COMMIT="$(git -C "${REPO_ROOT}" rev-parse HEAD)"
  SIGNED=()
  for f in "${ARTIFACTS[@]}"; do
    case "$f" in
      *.apk) kind=android-apk; out="${f%-unsigned.apk}.apk" ;;
      *.aab) kind=android-aab; out="$f" ;;
      *) fail "Unbekanntes Artefakt zum Signieren: $f" ;;
    esac
    sudo -n -u "${AREGOLAND_SIGNER}" /usr/local/sbin/aregoland-sign "${kind}" "${SIGN_COMMIT}" < "$f" > "$f.signiert" \
      && [[ -s "$f.signiert" ]] || { rm -f "$f.signiert"; fail "Signier-Konto hat $(basename "$f") nicht signiert (${kind})"; }
    mv "$f.signiert" "${out}"
    [[ "${out}" == "$f" ]] || rm -f "$f"
    SIGNED+=("${out}")
    log "  signiert: $(basename "${out}") ($(stat -c%s "${out}") Bytes, ${kind})"
  done
  ARTIFACTS=("${SIGNED[@]}")
fi

# Schritt 6b — Nachweis am FERTIGEN Artefakt: Ziel-API-Level und 16-KB-Seiten
# (Aufgabe 892). Beides prüft Google Play beim Upload; beides hängt an Stellen,
# die still zurückfallen können (Tauri-Template bzw. Rust-Linker-Schalter).
# Darum hier gemessen, wo es zählt — im Artefakt, das gleich hochgeht.

# 1) Ziel-API-Level aus dem gemergten Manifest. Das ist der Wert, den die
#    Console liest — nicht der aus build.gradle.kts (den könnte der
#    Manifest-Merge theoretisch noch übersteuern).
REQUIRED_SDK="${AREGOLAND_TARGET_SDK:-36}"
MERGED_MANIFEST="$(ls -1 "${GRADLE_DIR}"/app/build/intermediates/merged_manifest*/universalRelease/*/AndroidManifest.xml \
                          "${GRADLE_DIR}"/app/build/intermediates/merged_manifests/universalRelease/*/AndroidManifest.xml \
                   2>/dev/null | sed -n 1p || true)"
if [[ -n "${MERGED_MANIFEST}" ]]; then
  MANIFEST_TARGET="$(grep -o 'android:targetSdkVersion="[0-9]*"' "${MERGED_MANIFEST}" \
                     | sed -n 1p | grep -o '[0-9]*' || true)"
  [[ -n "${MANIFEST_TARGET}" ]] \
    || fail "Ziel-API-Level: kein targetSdkVersion im gemergten Manifest (${MERGED_MANIFEST})"
  (( MANIFEST_TARGET >= REQUIRED_SDK )) \
    || fail "Ziel-API-Level zu niedrig: Manifest sagt ${MANIFEST_TARGET}, gefordert >= ${REQUIRED_SDK} (Google Play, Frist 31.08.2026)"
  log "Ziel-API-Level geprüft: targetSdkVersion=${MANIFEST_TARGET} (>= ${REQUIRED_SDK})"
  # No copy path off the device (1841e). allowBackup="false" alone leaves the
  # device-to-device move open on Android 12+; only dataExtractionRules closes
  # it. Both come from the plugin manifest through the merge — should the
  # generated template ever override one, it fails here, not on a user's move.
  grep -q 'android:allowBackup="false"' "${MERGED_MANIFEST}" \
    || fail "Kopier-Weg offen: android:allowBackup=\"false\" fehlt im gemergten Manifest (${MERGED_MANIFEST})"
  grep -q 'android:dataExtractionRules="@xml/data_extraction_rules"' "${MERGED_MANIFEST}" \
    || fail "Geräte-Umzug offen: android:dataExtractionRules fehlt im gemergten Manifest (${MERGED_MANIFEST}) — ohne sie nimmt der Umzug auf ein neues Android-Gerät die App-Daten mit"
  log "Kopier-Wege geprüft: allowBackup=false, dataExtractionRules gesetzt"
else
  # Kein harter Abbruch: der Pfad der AGP-Zwischenstufe ist nicht vertraglich
  # zugesichert. Der verbindliche Nachweis lief bereits im Gradle-Patch oben.
  log "Ziel-API-Level: gemergtes Manifest nicht gefunden — Gradle-Patch bleibt der Nachweis"
fi

# 1b) Welche Build-Tools hat Gradle WIRKLICH genommen (Deckblatt 985)? Der
#     Pflock im Gradle-Patch ist nur so viel wert, wie AGP ihn beachtet: liegt
#     die festgenagelte Fassung unter der Mindest-Fassung des Plugins, zieht AGP
#     stillschweigend hoch — dann steht in toolchain.lock etwas anderes, als
#     gebaut wurde, und der Nachbau scheitert an einer unsichtbaren Stelle.
#     Gemessen an den Zwischenständen, weil dort die aufgerufenen Werkzeuge mit
#     vollem Pfad auftauchen.
BUILD_TOOLS_USED="$(grep -rhoE "build-tools/[0-9]+\.[0-9]+\.[0-9]+" \
                      "${GRADLE_DIR}/app/build/intermediates" 2>/dev/null \
                    | sed 's|build-tools/||' | sort -u | sed -n 1,2p)"
if [[ -z "${BUILD_TOOLS_USED}" ]]; then
  # Kein harter Abbruch: dass die Werkzeug-Pfade in den Zwischenständen stehen,
  # ist nicht zugesichert. Der Pflock im Gradle-Patch bleibt der Nachweis.
  log "Build-Tools: in den Zwischenständen nicht ablesbar — Gradle-Patch bleibt der Nachweis"
elif [[ "${BUILD_TOOLS_USED}" != "${AREGOLAND_TOOLCHAIN_BUILD_TOOLS}" ]]; then
  fail "Build-Tools: gebaut wurde mit $(echo "${BUILD_TOOLS_USED}" | tr '\n' ' '), festgenagelt ist ${AREGOLAND_TOOLCHAIN_BUILD_TOOLS} (toolchain.lock). Meist heißt das: die Mindest-Fassung des Android-Gradle-Plugins liegt inzwischen höher und zieht den Wert hoch. Dann toolchain.lock auf die tatsächlich gebaute Fassung nachziehen — ein Pflock, der nicht hält, ist schlimmer als keiner."
else
  log "Build-Tools geprüft: gebaut mit ${BUILD_TOOLS_USED} (wie festgenagelt)"
fi

# 2) 16-KB-Speicherseiten aller nativen Bibliotheken. Eine .so mit 4-KB-
#    Ausrichtung startet auf 16-KB-Geräten (Android 15+) gar nicht, und Play
#    weist sie ab. Gesetzt wird das in desktop/src-tauri/.cargo/config.toml —
#    geht der Schalter verloren, fällt es HIER auf, nicht erst in der Console.
READELF="$(command -v readelf || true)"
[[ -n "${READELF}" ]] || READELF="$(ls -1 "${NDK_HOME}"/toolchains/llvm/prebuilt/*/bin/llvm-readelf 2>/dev/null | sed -n 1p || true)"
[[ -n "${READELF}" ]] || fail "readelf/llvm-readelf fehlt — 16-KB-Ausrichtung nicht prüfbar"
# unzip getrennt prüfen, sonst lügt die Diagnose: das `|| true` am Aufruf unten
# schluckt auch „command not found", das Entpack-Verzeichnis bliebe leer, und
# der Guard meldete „Artefakt ist kaputt" — obwohl nur das Werkzeug fehlt. unzip
# kommt sonst nirgends im Release-Pfad vor, ist hier also neu vorausgesetzt.
command -v unzip >/dev/null \
  || fail "unzip fehlt — die 16-KB-Prüfung kann die Bibliotheken nicht aus dem Artefakt holen (Werkzeug nachinstallieren; das Artefakt selbst ist davon unberührt)"
SO_CHECK_DIR="$(mktemp -d)"   # vom EXIT-Trap aufgeräumt, auch bei Abbruch
for art in "${ARTIFACTS[@]}"; do
  SO_DIR="$(mktemp -d -p "${SO_CHECK_DIR}")"
  # MIT Pfad entpacken (kein -j): das AAB legt die Bibliotheken unter
  # base/lib/<abi>/ ab, das APK unter lib/<abi>/. Flach ausgepackt würden die
  # gleichnamigen .so der vier ABIs einander überschreiben — geprüft wäre dann
  # nur noch eine statt aller.
  unzip -o -q "${art}" '*.so' -d "${SO_DIR}" 2>/dev/null || true
  mapfile -t SO_FILES < <(find "${SO_DIR}" -name '*.so' -type f | sort)
  if (( ${#SO_FILES[@]} == 0 )); then
    rm -rf "${SO_DIR}"
    fail "Keine native Bibliothek in $(basename "${art}") gefunden — die Tauri-Hülle MUSS den Rust-Kern mitbringen; das Artefakt ist kaputt"
  fi
  for so in "${SO_FILES[@]}"; do
    # Jedes LOAD-Segment muss auf >= 16384 ausgerichtet sein. Das letzte Feld
    # einer LOAD-Zeile aus `readelf -lW` ist die Ausrichtung (hex).
    mapfile -t ALIGNS < <("${READELF}" -lW "${so}" 2>/dev/null | awk '/^ *LOAD/ {print $NF}')
    (( ${#ALIGNS[@]} > 0 )) || fail "16-KB-Prüfung: keine LOAD-Segmente in ${so#${SO_DIR}/} lesbar"
    for a in "${ALIGNS[@]}"; do
      [[ "${a}" =~ ^0x[0-9a-fA-F]+$ ]] \
        || fail "16-KB-Prüfung: unlesbare Ausrichtung '${a}' in ${so#${SO_DIR}/}"
      (( $((a)) >= 16384 )) \
        || fail "16-KB-Ausrichtung fehlt: ${so#${SO_DIR}/} hat ein LOAD-Segment mit align=${a} (< 0x4000). Der Linker-Schalter aus desktop/src-tauri/.cargo/config.toml ist nicht angekommen — auf 16-KB-Geräten (Android 15+) startet die App damit nicht, und Google Play weist das Artefakt ab."
    done
    # 3407aa: shipped stripped — the debug info belongs in the Play symbol
    # file only (see the Gradle patch: keepDebugSymbols, ndkVersion).
    SECTIONS="$("${READELF}" -SW "${so}" 2>/dev/null || true)"
    if [[ "${SECTIONS}" == *" .debug_"* ]]; then
      fail "Ungestrippt: ${so#${SO_DIR}/} in $(basename "${art}") trägt .debug_*-Sektionen ($(stat -c %s "${so}") Bytes). Gradle hat nicht gestrippt — ndkVersion im Gradle-Patch prüfen (NDK ${AREGOLAND_TOOLCHAIN_NDK} unter ${ANDROID_HOME}/ndk?)."
    fi
  done
  log "16-KB-Ausrichtung geprüft: ${#SO_FILES[@]} Bibliothek(en) in $(basename "${art}") ok, gestrippt"
  # The AAB carries the extracted symbols for Play (debugSymbolLevel FULL,
  # 557/563) — before 3407aa it carried none and nobody saw it.
  if [[ "${art}" == *.aab ]]; then
    SYMS="$(unzip -Z1 "${art}" 2>/dev/null | grep -c '^BUNDLE-METADATA/com.android.tools.build.debugsymbols/.*\.so\.dbg$' || true)"
    (( SYMS >= ${#SO_FILES[@]} )) \
      || fail "Play-Symbole fehlen: $(basename "${art}") hat ${SYMS} .so.dbg unter BUNDLE-METADATA/com.android.tools.build.debugsymbols/, erwartet ${#SO_FILES[@]} (debugSymbolLevel FULL, ndkVersion)."
    log "Play-Symbole geprüft: ${SYMS} Symbol-Datei(en) in $(basename "${art}")"
  fi
  rm -rf "${SO_DIR}"
done

# Nur bauen und prüfen, nichts veröffentlichen (Deckblatt 985).
#
# Für den Nachweis, dass sich unsere veröffentlichte Datei aus dem Quellcode
# wieder herstellen lässt, muss man denselben Stand zweimal bauen und die
# Ergebnisse vergleichen. Ohne diesen Schalter hinge am Ende jedes Laufs ein
# Forgejo-Release und ein Play-Console-Upload — ein Prüf-Bau darf beides nicht
# auslösen. Alles davor (Bau, Signierung, die Nachweise aus Schritt 6b) läuft
# unverändert; nur die zwei Veröffentlichungs-Schritte fallen weg.
if [[ "${AREGOLAND_ANDROID_NO_PUBLISH:-0}" == "1" ]]; then
  log "AREGOLAND_ANDROID_NO_PUBLISH=1 — gebaut und geprüft, NICHTS veröffentlicht (kein Forgejo-Release, kein Play-Upload)."
  for f in "${ARTIFACTS[@]}"; do
    log "  Artefakt: ${f}"
  done
  exit 0
fi

# Artefakte auf das feste Namens-Schema kopieren (Aras' Vorgabe, Deckblatt 1003):
#
#   Aregoland [System] [Store] v0.0.N
#
# Was es nicht gibt, steht auch nicht da — die APK kommt direkt von uns und
# trägt darum keinen Store-Teil, das AAB geht ausschließlich an Google Play und
# trägt ihn. Keine Werkzeug-Namen (früher stand „android-tauri" mitten im
# Dateinamen, weil der volle Tag eingesetzt wurde), keine Sammelbegriffe.
# Der Name wird aus der VERSION gebaut, nicht aus dem Tag: bei einem
# workflow_dispatch auf einem Branch wäre der Tag ein Branch-Name.
STAGE="$(mktemp -d)"
RENAMED=()
for f in "${ARTIFACTS[@]}"; do
  case "$f" in
    *.apk) name="Aregoland-Android-v${VERSION_NAME}.apk" ;;
    *.aab) name="Aregoland-Android-Play-v${VERSION_NAME}.aab" ;;
    *)     name="$(basename "$f")" ;;
  esac
  cp "$f" "${STAGE}/${name}"
  RENAMED+=("${STAGE}/${name}")
done

# Schritt 7 — Forgejo-Release anlegen + Artefakte als Assets anhängen
# (Asset-Logik wie desktop/release.sh: gleichnamiges Alt-Asset vor dem Upload
# löschen → Re-Run ersetzt statt anzuhäufen).
[[ -f "${FORGEJO_ENV}" ]] || fail "Forgejo-Env fehlt: ${FORGEJO_ENV}"
set -a; . "${FORGEJO_ENV}"; set +a
: "${FORGEJO_BASE:?FORGEJO_BASE muss gesetzt sein}"
: "${FORGEJO_REPO:?FORGEJO_REPO muss gesetzt sein}"
: "${FORGEJO_TOKEN:?FORGEJO_TOKEN muss gesetzt sein}"

API="${FORGEJO_BASE}/api/v1/repos/${FORGEJO_REPO}"
AUTH=(-H "Authorization: token ${FORGEJO_TOKEN}")
# 2912y: certificate checking stays ON for every call that carries the token
# (no more `curl -k`). The Forgejo host has a public certificate. Should
# FORGEJO_BASE ever point at an endpoint with its own CA, set FORGEJO_CACERT
# in forgejo.env to that CA's PEM file — it is pinned here, never skipped.
if [[ -n "${FORGEJO_CACERT:-}" ]]; then
  [[ -f "${FORGEJO_CACERT}" ]] || fail "FORGEJO_CACERT is not a file: ${FORGEJO_CACERT}"
  AUTH+=(--cacert "${FORGEJO_CACERT}")
fi

EXISTING_JSON="$(mktemp -t aregoland-android-release.XXXXXX)"
EXISTING=$(curl -s -o "${EXISTING_JSON}" -w "%{http_code}" "${AUTH[@]}" \
  "${API}/releases/tags/${TAG}")
if [[ "${EXISTING}" == "200" ]]; then
  RELEASE_ID=$(jq -r ".id // empty" "${EXISTING_JSON}")
  log "Release ${TAG} existiert bereits (id=${RELEASE_ID}) — Artefakte anhängen."
else
  cd "${REPO_ROOT}"
  COMMIT=$(git rev-parse HEAD)
  NOTES=$(cat <<NOTE
**Aregoland Android v${VERSION_NAME}**

Android-App aus der gemeinsamen Tauri-Hülle (dieselbe wie beim Desktop). Die
Oberfläche ist EINGEBETTET: \`frontendDist\` zeigt auf den lokalen Bundle-Ordner
\`dist\`, und \`build.rs\` bricht den Bau ab, wenn dort eine Remote-URL stünde.
Die App lädt ihre Oberfläche also nicht live nach.

Neuer Web-Stand kommt über den signierten OTA-Weg: die Hülle prüft beim Start
im Hintergrund das Manifest von https://app.aregoland.eu, lädt das Bundle nur
bei gültiger minisign-Signatur und serviert es ab dem NÄCHSTEN Kaltstart (kein
Tausch mitten in der laufenden Sitzung). Die nativen Teile (Brücke,
Hardware-Schlüssel, FCM/Weckruf, Anruf, Widgets) sind fest eingebaut — eine
Änderung daran braucht diesen Bau hier, sie kommt nicht per OTA.

> Interner Test-Build. Das AAB lädt der Bau selbst in den Play-Track
> \`internal\`, das APK ist für Sideload.

| Datei | Zweck |
|-------|-------|
$(for f in "${RENAMED[@]}"; do
    n=$(basename "$f")
    case "$n" in
      *.apk) echo "| \`$n\` | Sideload-Installation (alle Geräte) |" ;;
      *.aab) echo "| \`$n\` | Play-Console-Upload |" ;;
    esac
  done)

| Feld | Wert |
|------|------|
| Commit | \`${COMMIT}\` |
| Version | \`${VERSION_NAME}\` |
| versionCode | \`${VERSION_CODE}\` |
NOTE
)
  PAYLOAD=$(jq -n \
    --arg tag "${TAG}" \
    --arg target "${COMMIT}" \
    --arg name "Aregoland Android v${VERSION_NAME}" \
    --arg body "${NOTES}" \
    '{tag_name:$tag, target_commitish:$target, name:$name, body:$body, draft:false, prerelease:true}')
  RESP=$(curl -s -X POST "${AUTH[@]}" -H "Content-Type: application/json" \
    -d "${PAYLOAD}" "${API}/releases")
  RELEASE_ID=$(echo "${RESP}" | jq -r ".id // empty")
  [[ -n "${RELEASE_ID}" ]] || fail "Release-Erstellung fehlgeschlagen: ${RESP}"
  log "Release angelegt (id=${RELEASE_ID})"
fi
rm -f "${EXISTING_JSON}"

EXISTING_ASSETS=$(curl -s "${AUTH[@]}" "${API}/releases/${RELEASE_ID}/assets")
delete_existing_asset() {
  local target="$1"
  echo "${EXISTING_ASSETS}" | jq -r --arg n "${target}" '.[]? | select(.name == $n) | .id' | while read -r aid; do
    [[ -n "${aid}" ]] || continue
    log "  Lösche Alt-Asset ${target} (id=${aid})…"
    curl -s -X DELETE "${AUTH[@]}" "${API}/releases/${RELEASE_ID}/assets/${aid}" >/dev/null
  done
}

for f in "${RENAMED[@]}"; do
  name=$(basename "$f")
  delete_existing_asset "${name}"
  log "Lade hoch: ${name}…"
  UPLOAD=$(curl -s -X POST "${AUTH[@]}" \
    -F "attachment=@${f};type=application/octet-stream" \
    "${API}/releases/${RELEASE_ID}/assets?name=$(urlencode "${name}")")
  URL=$(echo "${UPLOAD}" | jq -r ".browser_download_url // empty")
  [[ -n "${URL}" ]] || fail "Upload fehlgeschlagen für ${name}: ${UPLOAD}"
  log "  → ${URL}"
done

# SHA256SUMS-Asset (Standard-sha256sum-Format) — für manuelles Nachprüfen.
log "Erzeuge + lade SHA256SUMS…"
SUMS_FILE="$(mktemp -t aregoland-android-sha256.XXXXXX)"
for f in "${RENAMED[@]}"; do
  printf "%s  %s\n" "$(sha256sum "$f" | cut -d" " -f1)" "$(basename "$f")" >> "${SUMS_FILE}"
done
delete_existing_asset "SHA256SUMS"
SUMS_UPLOAD=$(curl -s -X POST "${AUTH[@]}" \
  -F "attachment=@${SUMS_FILE};type=text/plain" \
  "${API}/releases/${RELEASE_ID}/assets?name=SHA256SUMS")
SUMS_URL=$(echo "${SUMS_UPLOAD}" | jq -r ".browser_download_url // empty")
[[ -n "${SUMS_URL}" ]] || fail "SHA256SUMS-Upload fehlgeschlagen: ${SUMS_UPLOAD}"
rm -f "${SUMS_FILE}"; rm -rf "${STAGE}"
log "  → ${SUMS_URL}"

log "Fertig: ${FORGEJO_BASE}/${FORGEJO_REPO}/releases/tag/${TAG}"

# ── Retention — alte Android-Release-Binärassets aufräumen ────────────────────
# Jeder Android-Release hängt ~700 MB APK + ~180 MB AAB an Forgejo. Ohne
# Aufräumen füllt sich die Forgejo-Platte, bis der Asset-Upload mit "no space
# left on device" abbricht (Fehler #37: 38-GB-Host zu 100 % voll, 11 Releases ×
# ~900 MB). Nach jedem erfolgreichen Upload behalten wir nur die
# AREGOLAND_ANDROID_KEEP neuesten Android-Releases mit ihren großen
# Downloads; bei allen älteren löschen wir die Binär-Assets (.apk/.aab). Der
# Release-Eintrag, die Notizen und die winzige SHA256SUMS bleiben — nur die
# schweren Downloads verschwinden. Desktop-Releases bleiben unangetastet.
# Fällt die Release-Abfrage aus (Netz/Token), wird sauber übersprungen statt den
# Build rot zu machen (das Release ist ja schon oben).
ANDROID_KEEP="${AREGOLAND_ANDROID_KEEP:-3}"
# BEIDE Android-Tag-Schreibweisen: das heutige `android-v0.0.<n>` und das
# abgelöste `android-tauri-v0.0.<n>` (Deckblatt 1003). Ohne das alte Schema
# blieben die Alt-Releases ewig mit ihren ~900 MB liegen; ohne das neue würde
# ab sofort GAR NICHTS mehr aufgeräumt und die Platte liefe wieder voll
# (Fehler #37). Windows-/Linux-Releases bleiben unangetastet.
# Einfacher Backslash: der Wert geht per `--arg` roh an jq, wird also NICHT
# noch einmal als jq-String-Literal ausgewertet (im Programmtext stünde `\\.`).
ANDROID_TAG_RE='^(android-v|android-tauri-v)0\.0\.[0-9]+$'
prune_old_android_assets() {
  local list keep_tags
  list="$(curl -s "${AUTH[@]}" "${API}/releases?limit=100")" || {
    log "Retention: Release-Liste nicht abrufbar — übersprungen."; return 0; }
  # Neueste ${ANDROID_KEEP} Versions-Tags behalten. Sortiert wird nach der
  # ZAHL (3. Punkt-Feld), nicht nach dem Tag-Text — sonst stünden die beiden
  # Schreibweisen alphabetisch getrennt und „die neuesten drei" wären falsch.
  keep_tags="$(echo "${list}" \
    | jq -r --arg re "${ANDROID_TAG_RE}" '.[].tag_name | select(test($re))' \
    | sort -t. -k3 -n | tail -n "${ANDROID_KEEP}")"
  echo "${list}" \
    | jq -r --arg re "${ANDROID_TAG_RE}" '.[] | select(.tag_name|test($re)) | "\(.id) \(.tag_name)"' \
    | while read -r rid rtag; do
        [[ -n "${rid}" ]] || continue
        grep -qxF "${rtag}" <<< "${keep_tags}" && continue
        curl -s "${AUTH[@]}" "${API}/releases/${rid}/assets" \
          | jq -r '.[] | select(.name|test("\\.(apk|aab)$")) | "\(.id) \(.name)"' \
          | while read -r aid aname; do
              [[ -n "${aid}" ]] || continue
              log "  Retention: lösche ${aname} aus altem Release ${rtag} (id=${aid})…"
              curl -s -X DELETE "${AUTH[@]}" "${API}/releases/${rid}/assets/${aid}" >/dev/null
            done
      done
}
log "Retention: behalte die ${ANDROID_KEEP} neuesten Android-Releases mit Binärassets, lösche ältere APK/AAB…"
prune_old_android_assets

# Advertised-Latest-Manifest (Quelle des Update-Banners): setzt nativeLatest =
# $1, versionName = $2. Wird AUSSCHLIESSLICH nach bestätigter
# Play-Veröffentlichung aufgerufen (Forgejo #41): Der /version-Endpoint
# speist daraus den Veraltet-Hinweis — stünde hier schon der Build-Stand,
# bekäme der Nutzer einen Update-Hinweis auf eine Version, die im Play Store
# noch gar nicht installierbar ist (Sackgasse). Ein von Hand gesetzter
# Pflicht-Update-Stichtag (nativeHardRequiredAfter) bleibt erhalten.
#
# ZWEI Ziele (Deckblatt 952):
#   1. Übergabe-Datei — der Workflow holt sie nach dem Build ab und setzt den
#      Wert auf dem APP-Server. Das ist der Weg, der zählt: /version liest die
#      Kopie DORT. Ohne diesen Schritt blieb der Wert im Bau-Checkout liegen und
#      der Update-Hinweis der App feuerte nie.
#   2. Der Checkout, in dem gerade gebaut wird — nur noch Beleg/Historie, außer
#      man baut ausnahmsweise direkt auf dem App-Server, dann ist es der echte
#      Ort. Geschrieben wird über dasselbe Skript wie drüben, damit es nur EINE
#      Implementierung gibt (Gegenlesen dort aus: hier läuft kein /version).
write_native_version_manifest() {
  local vc="$1" vname="$2" now dir payload
  now="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

  payload="$(jq -n --argjson vc "${vc}" --arg vname "${vname}" --arg now "${now}" \
    '{nativeLatest:$vc, versionName:$vname, publishedAt:$now}')"
  printf '%s\n' "${payload}" > "${NATIVE_VERSION_HANDOFF}"
  log "  advertised-latest zur Übergabe bereitgelegt: ${NATIVE_VERSION_HANDOFF} → nativeLatest=${vc} (${vname})"
  log "  → auf den App-Server bringt es der Workflow-Schritt „Advertised-latest auf den App-Server übertragen“."

  dir="${REPO_ROOT}/signaling-server/data"
  mkdir -p "${dir}"
  NATIVE_VERSION_B64="$(printf '%s' "${payload}" | base64 -w0)" \
  AREGOLAND_SIGNALING_DATA="${dir}" \
  AREGOLAND_NATIVE_VERIFY=0 \
    bash "${REPO_ROOT}/deploy/publish-native-version.sh"
}

# ── Schritt 8 — Play-Console-Upload (Aufgabe 659) ─────────────────────────────
# Läuft NACH dem Forgejo-Release: das AAB/APK liegt damit immer als Fallback
# bereit, auch wenn der Play-Upload scheitert. Nur bei echtem AAB-Build + echtem
# Versions-Tag (IS_VERSION_TAG). Abschaltbar über AREGOLAND_PLAY_UPLOAD=0
# (z.B. manuelle Test-Builds). Fehlt der Service-Account-Schlüssel, wird sauber
# übersprungen (kein roter Build) — Aras hinterlegt ihn einmalig, danach lädt
# jeder Release automatisch hoch.
# 2980c — der neue Weg: das Veröffentlicher-Konto lädt hoch und meldet dem
# Empfänger des App-Servers die neue Version (kein Play-Schlüssel, keine
# Übergabe-Datei hier). Exit 3 der Tür ist ein vorübergehender Fehler.
if [[ -n "${AREGOLAND_PUBLISHER:-}" && "${build_aab}" == true && "${IS_VERSION_TAG}" == true && "${AREGOLAND_PLAY_UPLOAD:-1}" == "1" ]]; then
  AAB_PATH="$(ls -1 ${OUT_BASE}/bundle/universalRelease/*.aab 2>/dev/null | sed -n 1p || true)"
  [[ -n "${AAB_PATH}" ]] || fail "Play-Upload: kein AAB unter ${OUT_BASE}/bundle/universalRelease/ gefunden"
  PUB_COMMIT="$(git -C "${REPO_ROOT}" rev-parse HEAD)"
  log "Veröffentlichen über das Veröffentlicher-Konto (${AREGOLAND_PUBLISHER}), Track internal…"
  rc=0
  for attempt in 1 2 3; do
    rc=0
    sudo -n -u "${AREGOLAND_PUBLISHER}" /usr/local/sbin/aregoland-play-publish \
      "${PUB_COMMIT}" "${VERSION_CODE}" "${VERSION_NAME}" < "${AAB_PATH}" || rc=$?
    [[ "${rc}" == 3 ]] || break
    log "Veröffentlichen vorübergehend gescheitert (Versuch ${attempt}/3), warte $((attempt*30))s…"
    sleep $((attempt*30))
  done
  [[ "${rc}" == 0 ]] || fail "Veröffentlicher-Konto: ${VERSION_NAME} (Build ${VERSION_CODE}) nicht veröffentlicht (Exit ${rc}) — Grund oben. Forgejo-Release + AAB liegen bereit."
  log "Veröffentlicht: ${VERSION_NAME} (Build ${VERSION_CODE}) auf Track internal, Update-Hinweis gemeldet."
elif [[ -n "${AREGOLAND_SIGNER:-}" && "${build_aab}" == true && "${IS_VERSION_TAG}" == true && "${AREGOLAND_PLAY_UPLOAD:-1}" == "1" ]]; then
  fail "Signier-Konto ohne Veröffentlicher-Konto: AREGOLAND_PUBLISHER setzen (oder AREGOLAND_PLAY_UPLOAD=0) — der Bau-Account hält keinen Play-Schlüssel."
elif [[ "${build_aab}" == true && "${IS_VERSION_TAG}" == true && "${AREGOLAND_PLAY_UPLOAD:-1}" == "1" ]]; then
  AAB_PATH="$(ls -1 ${OUT_BASE}/bundle/universalRelease/*.aab 2>/dev/null | sed -n 1p || true)"
  [[ -n "${AAB_PATH}" ]] || fail "Play-Upload: kein AAB unter ${OUT_BASE}/bundle/universalRelease/ gefunden"

  # shellcheck source=desktop/android-play-upload.sh
  . "${REPO_ROOT}/desktop/android-play-upload.sh"
  # Optionale Override-Datei (Service-Account-Pfad / Track / Package).
  [[ -f "${SECRETS}/play.env" ]] && { set -a; . "${SECRETS}/play.env"; set +a; }
  export PLAY_PACKAGE="${PLAY_PACKAGE:-eu.aregoland.app}"
  export PLAY_TRACK="${PLAY_TRACK:-internal}"
  export PLAY_SERVICE_ACCOUNT="${PLAY_SERVICE_ACCOUNT:-${SECRETS}/play-service-account.json}"

  if [[ ! -f "${PLAY_SERVICE_ACCOUNT}" ]]; then
    log "Play-Upload ÜBERSPRUNGEN: Service-Account-Schlüssel fehlt (${PLAY_SERVICE_ACCOUNT})."
    log "  → Aras muss den Schlüssel einmalig hinterlegen; danach lädt jeder Release automatisch hoch (Aufgabe 659)."
  else
    # versionCode-Gate: Play lehnt einen bereits im Track liegenden versionCode
    # ab. Nur hochladen, wenn unser Build echt höher ist (verhindert Fehler bei
    # Re-Runs desselben Tags ohne Bump). Fällt die Abfrage aus (Token/Netz),
    # regulär hochladen — ein echter Fehler surft dann unten sein Ticket hoch.
    if TRACK_MAX="$(play_track_highest_version_code)" && [[ "${TRACK_MAX}" =~ ^[0-9]+$ ]]; then
      if (( VERSION_CODE <= TRACK_MAX )); then
        log "Play-Upload übersprungen: versionCode=${VERSION_CODE} ≤ Track-Höchststand (${TRACK_MAX}) — kein Bump, kein Upload."
        # Reparatur-Pfad: liegt GENAU dieser Build schon im Track (Re-Run
        # desselben Tags), ist er installierbar — Manifest nachziehen, falls
        # ein früherer Lauf vor dem Schreiben abbrach.
        if (( VERSION_CODE == TRACK_MAX )); then
          write_native_version_manifest "${VERSION_CODE}" "${VERSION_NAME}"
        fi
        exit 0
      fi
      log "versionCode-Gate OK: ${VERSION_CODE} > Track-Höchststand ${TRACK_MAX} — Upload läuft."
    else
      log "versionCode-Gate übersprungen (Track-Abfrage nicht möglich) — Upload wird regulär versucht."
    fi

    NOTES="Aregoland ${VERSION_NAME} (Build ${VERSION_CODE}) — automatischer Release, Internal-Testing."
    log "Starte Play-Console-Upload (track=${PLAY_TRACK}, package=${PLAY_PACKAGE})…"

    # Bis zu 3 Versuche, aber NUR bei transientem Fehler (5xx/429/Netz/Timeout).
    # Ein dauerhafter Fehler (4xx/Rechte/Config, rc=1) oder fehlender Key (rc=2)
    # stoppt sofort (Developer.md). Nach endgültigem Fehlschlag fällt der Job rot
    # → Failure-Issue → KZ-Aufgabe → Developer eskaliert an Aras
    # (Play Console prüfen: Track/Rechte/Freigabe). KEIN Endlos-Retry.
    rc=0
    for attempt in 1 2 3; do
      set +e
      play_console_upload "${AAB_PATH}" "${NOTES}" "${VERSION_NAME}"
      rc=$?
      set -e
      [[ "${rc}" == 0 ]] && break
      if [[ "${rc}" == 1 || "${rc}" == 2 ]]; then
        log "Play-Upload: dauerhafter Fehler (rc=${rc}) — Abbruch ohne weiteren Versuch."
        break
      fi
      log "Play-Upload transient fehlgeschlagen (Versuch ${attempt}/3), warte $((attempt*10))s…"
      sleep $((attempt*10))
    done

    if [[ "${rc}" != 0 ]]; then
      fail "Play-Console-Upload endgültig fehlgeschlagen (rc=${rc}). Forgejo-Release + AAB liegen bereit — Aras: Play Console prüfen (Track/Rechte/Freigabe). Advertised-latest bleibt unverändert (kein Update-Banner auf eine nicht installierbare Version)."
    fi
    log "Play-Console-Upload OK — ${VERSION_NAME} (Build ${VERSION_CODE}) liegt im Track '${PLAY_TRACK}'."

    # ── Schritt 9 — advertised-latest erst NACH bestätigter Veröffentlichung ──
    # (Forgejo #41). Unabhängige Gegen-Lesung: Der Track wird nach dem Commit
    # frisch abgefragt; erst wenn der versionCode dort wirklich liegt, wird das
    # Manifest geschrieben, aus dem /version den Veraltet-Hinweis speist.
    # Meldet die Gegen-Lesung einen NIEDRIGEREN Stand, stimmt etwas grundlegend
    # nicht → Build rot (Failure-Issue), Manifest bleibt unangetastet. Fällt
    # nur die Abfrage selbst aus (Netz), zählt der bestätigte Edit-Commit:
    # Release-Status 'completed' im Track IST die Veröffentlichung.
    if VERIFY_MAX="$(play_track_highest_version_code)" && [[ "${VERIFY_MAX}" =~ ^[0-9]+$ ]]; then
      if (( VERIFY_MAX < VERSION_CODE )); then
        fail "Play-Verifikation: Track '${PLAY_TRACK}' meldet nach dem Upload Höchststand ${VERIFY_MAX} < ${VERSION_CODE} — advertised-latest wird NICHT gebumpt."
      fi
      log "Play-Verifikation OK: Track-Höchststand ${VERIFY_MAX} ≥ ${VERSION_CODE}."
    else
      log "Play-Verifikation nicht möglich (Track-Abfrage ausgefallen) — Edit-Commit war bestätigt, Manifest wird geschrieben."
    fi
    write_native_version_manifest "${VERSION_CODE}" "${VERSION_NAME}"
  fi
else
  log "Play-Upload übersprungen (kein AAB-Build / kein Versions-Tag / AREGOLAND_PLAY_UPLOAD≠1) — advertised-latest bleibt unverändert."
fi
