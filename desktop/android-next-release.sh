#!/usr/bin/env bash
# Aregoland Android — nächsten Release automatisch vergeben.
#
# WARUM ES DIESES SKRIPT GIBT: In Aufgabe 594 fiel ein per Hand getippter
# Release-Tag versehentlich auf das alte 0.4.x-Schema zurück
# (android-tauri-v0.4.11 statt 0.0.4) und erzeugte damit eine falsche
# Store-Version. Der Developer tippt darum KEINE Versionsnummer mehr selbst.
#
#   sichtbare Version = versions.json → .android, letzte Stelle +1
#   versionCode       = committeter Wert aus tauri.android.conf.json, +1
#
# JEDE FASSUNG ZÄHLT FÜR SICH (Aras, Deckblatt 904/1003). Dieses Skript rührt
# ausschließlich `.android` an. Windows und Linux haben ihre eigenen Zahlen in
# derselben Datei und bleiben unberührt — ein Android-Release darf die
# Windows-Zahl nicht mitziehen, sonst stünde dort eine Nummer, die es als
# Windows-Bau nie gab. (Vorher tat genau das dieses Skript: es schrieb die
# Android-Nummer auch in package.json und tauri.conf.json, und der
# desktop-autobuild sprang daraufhin mit derselben Nummer an.)
#
# WOHER DIE ZAHL KOMMT: aus der committeten versions.json, nicht aus der
# Tag-Liste und nicht aus der Umgebung des Bau-Rechners. Wer einen alten Stand
# nachbaut, checkt ihn aus und hat die Zahl mit im Baum — das ist die
# Voraussetzung dafür, dass sich ein veröffentlichtes Artefakt überhaupt
# nachbauen lässt.
#
# Es bumpt versionCode + versions.json und committet beides. Den Commit pusht es
# NICHT auf main, sondern auf den Zweig release/android-v0.0.<N> (2457c): nach
# main geht nichts mehr an CCs Riegel vorbei — der Server nimmt main nur noch
# durch CCs Tuer. CC misst den Commit, bringt ihn durch die Tuer nach main und
# setzt DANN den Tag android-v0.0.<N>; der Tag-Push triggert
# .forgejo/workflows/android-release.yml (Build AAB+APK, Forgejo-Release). Ein
# Tag auf einem Commit, der nie auf main ankam, entsteht so nicht (P7).
#
# Zweite Verteidigungslinie: ein Schema-Guard in android-release.sh lehnt jeden
# Nicht-0.0.x-Tag beim Build ab und prüft zusätzlich, dass der Tag und
# versions.json dieselbe Zahl nennen — ein von Hand gesetzter Tag baut nicht
# mehr durch.
#
# Usage:
#   ./desktop/android-next-release.sh            # nächsten Release ausrollen
#   ./desktop/android-next-release.sh --dry-run  # nur anzeigen, nichts ändern
#   ./desktop/android-next-release.sh --expect <sha>
#       nur bauen, wenn main nach dem Holen GENAU auf <sha> steht. So ruft CC
#       das Skript (Deckblatt 2085): CC hat gesehen, dass der Deploy genau
#       dieses Commits grün ist — steht main inzwischen woanders, wäre das ein
#       Release auf einem Stand, dessen Deploy niemand gesehen hat. Dann bricht
#       es ab, bevor irgendetwas gebumpt ist, und CC versucht es beim nächsten
#       grünen Stand.
#
# Läuft in einem SAUBEREN Checkout mit Push-Rechten auf Forgejo-main und jq:
# von Hand auf dem BAU-SERVER (= Forgejo-Server, /root/Aregoland), von selbst
# in CCs eigenem Klon auf der Agenten-Maschine (Deckblatt 2085,
# server/nativeBuildTrigger.ts in der KZ). Gebaut wird in beiden Fällen nicht
# hier: der Tag-Push startet android-release.yml, und der holt seinen Stand
# frisch von Forgejo.
#
# Nicht auf dem App-Server anstoßen. Nicht, weil es dort technisch nicht ginge
# (auch dort liegt ein /root/Aregoland, auch mit hinterlegten Push-Daten),
# sondern weil dieser Checkout Auslieferungs-Zustand ist und kein
# Bau-Arbeitsplatz: `restart-signaling.sh` baut das Container-Image daraus und
# `publish-nest-installer.sh` liest daraus. Ein Versions-Commit gehört nicht
# dorthin, und der Tag-Build zieht seinen Stand ohnehin frisch von Forgejo.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAURI_DIR="${REPO_ROOT}/desktop/src-tauri"
ANDROID_CONF="${TAURI_DIR}/tauri.android.conf.json"
VERSIONS_FILE="${REPO_ROOT}/versions.json"
TAG_PREFIX="android-v"
# Bis Deckblatt 1003 hießen die Android-Tags `android-tauri-v0.0.<N>`. Die
# Alt-Tags bleiben stehen (nichts läuft rückwärts) und werden hier nur noch
# geprüft, damit keine Nummer ein zweites Mal vergeben wird.
LEGACY_TAG_PREFIX="android-tauri-v"
BRANCH="main"

DRY_RUN=false
EXPECT=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --expect)
      [[ "${2:-}" =~ ^[0-9a-f]{40}$ ]] || { printf "[android-next] FEHLER: --expect braucht eine volle Commit-SHA\n" >&2; exit 1; }
      EXPECT="$2"; shift 2 ;;
    *) printf "[android-next] FEHLER: unbekanntes Argument '%s'\n" "$1" >&2; exit 1 ;;
  esac
done

log()  { printf "[android-next] %s\n" "$*"; }
fail() { printf "[android-next] FEHLER: %s\n" "$*" >&2; exit 1; }

cd "${REPO_ROOT}"

# 1) Auf main + sauberer Arbeitsbaum. Sonst geriete eine offene Fremdänderung in
#    den Versions-Commit (die „Tag-Push-Falle" aus Developer.md).
[[ "$(git branch --show-current)" == "${BRANCH}" ]] \
  || fail "Nicht auf ${BRANCH} (aktuell: $(git branch --show-current)). Erst 'git checkout ${BRANCH}'."
git diff --quiet && git diff --cached --quiet \
  || fail "Arbeitsbaum nicht sauber — erst aufräumen/committen. Offene Änderungen würden in den Versions-Commit geraten."

# 2) Aktuellen Stand holen. --prune-tags entfernt lokal die auf Forgejo bereits
#    gelöschten Alt-Tags, damit die Prüfung unten dem echten Remote-Stand folgt.
log "git fetch origin --tags --prune --prune-tags …"
git fetch origin --tags --prune --prune-tags
git pull --ff-only origin "${BRANCH}"

# 2b) Steht main dort, wo der Aufrufer den grünen Deploy gesehen hat?
if [[ -n "${EXPECT}" ]]; then
  HEAD_NOW="$(git rev-parse HEAD)"
  [[ "${HEAD_NOW}" == "${EXPECT}" ]] \
    || fail "main steht auf ${HEAD_NOW}, erwartet war ${EXPECT} — main ist weitergezogen, kein Release auf einem ungesehenen Stand."
fi

# 3) Sichtbare Android-Version aus der committeten versions.json, +1 an der
#    letzten Stelle. Kein Springen, kein Überspringen (Aras' Regel).
[[ -f "${VERSIONS_FILE}" ]] || fail "versions.json fehlt (${VERSIONS_FILE}) — ohne sie ist die Zahl nicht nachbaubar."
CURRENT="$(jq -r '.android // empty' "${VERSIONS_FILE}")"
[[ "${CURRENT}" =~ ^0\.0\.[0-9]+$ ]] \
  || fail "versions.json → .android ist '${CURRENT:-<fehlt>}', erwartet wird das Schema 0.0.<n>."
HIGHEST="${CURRENT##*.}"
NEXT=$(( HIGHEST + 1 ))
NEW_VERSION="0.0.${NEXT}"
NEW_TAG="${TAG_PREFIX}${NEW_VERSION}"
log "Android: ${CURRENT}  →  ${NEW_VERSION}  (Tag ${NEW_TAG})"

# 3b) Nummer darf nicht schon vergeben sein — weder unter dem heutigen noch
#     unter dem alten Tag-Namen. Greift, falls versions.json einmal hinter dem
#     tatsächlich veröffentlichten Stand zurückfällt; eine zweite Datei mit
#     derselben Nummer würde die bereits installierte Fassung verdrängen.
REMOTE_TAGS="$(git ls-remote --tags origin "${TAG_PREFIX}${NEW_VERSION}" "${LEGACY_TAG_PREFIX}${NEW_VERSION}" || true)"
[[ -z "${REMOTE_TAGS}" ]] \
  || fail "Version ${NEW_VERSION} ist auf Forgejo schon getaggt:
${REMOTE_TAGS}
versions.json steht offenbar hinter dem veröffentlichten Stand — dort die tatsächlich höchste Android-Nummer eintragen, dann neu starten."
if git rev-parse -q --verify "refs/tags/${NEW_TAG}" >/dev/null; then
  fail "Tag ${NEW_TAG} existiert bereits lokal — Stand prüfen."
fi

# 4) versionCode = committeter Wert + 1. Google verlangt bei jedem Upload eine
#    höhere ganze Zahl; sie läuft getrennt von der sichtbaren Version (Aufgabe
#    504s: ein hart kodierter Default überschrieb hier einmal den committeten
#    Wert, sodass jeder Tag-Build dieselbe Zahl bekam).
OLD_CODE="$(jq -r '.bundle.android.versionCode' "${ANDROID_CONF}")"
[[ "${OLD_CODE}" =~ ^[0-9]+$ ]] || fail "versionCode in ${ANDROID_CONF} ist keine Zahl: '${OLD_CODE}'"
NEW_CODE=$(( OLD_CODE + 1 ))
log "versionCode: ${OLD_CODE} → ${NEW_CODE}"

if ${DRY_RUN}; then
  log "--dry-run: würde versions.json → .android=${NEW_VERSION} und versionCode=${NEW_CODE} committen und Tag ${NEW_TAG} pushen. Keine Änderung."
  exit 0
fi

# 5) Beides bumpen, committen, pushen.
TMP="$(mktemp)"
jq --argjson vc "${NEW_CODE}" '.bundle.android.versionCode = $vc' "${ANDROID_CONF}" > "${TMP}" \
  && mv "${TMP}" "${ANDROID_CONF}"

TMP="$(mktemp)"
jq --arg v "${NEW_VERSION}" '.android = $v' "${VERSIONS_FILE}" > "${TMP}" \
  && mv "${TMP}" "${VERSIONS_FILE}"
log "versions.json → .android = ${NEW_VERSION} (windows/linux unberührt)"

git add "${VERSIONS_FILE}" "${ANDROID_CONF}"
git commit -m "chore(android): Release ${NEW_TAG} (versionCode ${NEW_CODE})"

# 6) Den Bump-Commit auf seinen eigenen Zweig legen — nicht auf main, und noch
#    ohne Tag (2457c). Nach main bringt ihn nur CC: Riegel, dann die Tuer; erst
#    wenn er dort liegt, setzt CC den Tag, und der startet den Build. So steht
#    nie ein Tag auf einem Stand, der nicht auf main ist, und die Nummer geht
#    nur weg, wenn der Bump ankam (P7). Kommt er nicht an (main weitergezogen,
#    Riegel rot), raeumt CC den Zweig weg — die Nummer ist dann nicht vergeben.
COMMIT="$(git rev-parse HEAD)"
ZWEIG="release/${NEW_TAG}"
log "Bump-Commit → origin/${ZWEIG} — nach main bringt ihn CCs Tuer, dann setzt CC den Tag …"
git push --force origin "HEAD:refs/heads/${ZWEIG}"

log "Fertig: ${NEW_TAG} (versionCode ${NEW_CODE}) als Commit ${COMMIT} auf ${ZWEIG} bereit. Nach main und zum Tag bringt ihn CC (2457c)."
