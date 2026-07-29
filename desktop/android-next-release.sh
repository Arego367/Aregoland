#!/usr/bin/env bash
# Aregoland Android (Tauri) — nächsten Release automatisch vergeben (Aufgabe 594h).
#
# WARUM: In Aufgabe 594 fiel ein per Hand getippter Release-Tag versehentlich
# auf das alte 0.4.x-Schema zurück (android-tauri-v0.4.11 statt 0.0.4) und
# erzeugte damit eine falsche Store-Version. Der Developer tippt ab jetzt KEINE
# Versionsnummer mehr selbst — dieses Skript vergibt sie:
#
#   versionName  = höchster bestehender android-tauri-v0.0.<N>-Tag, +1
#   versionCode  = committeter Wert aus tauri.android.conf.json, +1
#
# Es bumpt den versionCode, committet + pusht ihn auf main und setzt + pusht den
# neuen Tag android-tauri-v0.0.<N+1>. Der Tag-Push triggert
# .forgejo/workflows/android-tauri-release.yml (Build AAB+APK, Forgejo-Release).
# Beide committeten Versions-Dateien bleiben damit jederzeit wahrheitsgemäß
# (kein „Datei zeigt X, Store zeigt Y" wie im 594-Audit).
#
# Zweite Verteidigungslinie: ein Schema-Guard in android-release.sh lehnt jeden
# Nicht-0.0.x-Tag beim Build ab — selbst ein von Hand gesetzter Alt-Tag baut
# nicht mehr durch.
#
# Usage:
#   ./desktop/android-next-release.sh            # nächsten Release ausrollen
#   ./desktop/android-next-release.sh --dry-run  # nur anzeigen, nichts ändern
#
# Läuft auf dem BAU-SERVER (= Forgejo-Server; dort liegt der Checkout
# /root/Aregoland mit Push-Rechten auf Forgejo-main, jq ist vorhanden). Der
# App-Server betreibt nur noch die App und hat keinen Checkout mehr.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
TAURI_DIR="${REPO_ROOT}/desktop/src-tauri"
ANDROID_CONF="${TAURI_DIR}/tauri.android.conf.json"
TAG_PREFIX="android-tauri-v"
BRANCH="main"

DRY_RUN=false
[[ "${1:-}" == "--dry-run" ]] && DRY_RUN=true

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
#    gelöschten Alt-Tags, damit die Höchst-Nummer dem echten Remote-Stand folgt.
log "git fetch origin --tags --prune --prune-tags …"
git fetch origin --tags --prune --prune-tags
git pull --ff-only origin "${BRANCH}"

# 3) Höchstes 0.0.<N> aus den REMOTE-Tags (Forgejo ist maßgeblich). Strikt nur
#    das 0.0.x-Schema — alte 0.4.x-Tags werden ignoriert, kein Rückfall möglich.
HIGHEST="$(git ls-remote --tags origin "${TAG_PREFIX}0.0.*" \
  | sed 's#.*refs/tags/##; s/\^{}$//' \
  | grep -E "^${TAG_PREFIX}0\.0\.[0-9]+$" \
  | sed -E "s/^${TAG_PREFIX}0\.0\.//" \
  | sort -n | tail -n1 || true)"
[[ -n "${HIGHEST}" ]] \
  || fail "Kein bestehender ${TAG_PREFIX}0.0.<n>-Tag gefunden — Startnummer einmalig von Hand setzen."
NEXT=$(( HIGHEST + 1 ))
NEW_TAG="${TAG_PREFIX}0.0.${NEXT}"
log "Höchster Tag: ${TAG_PREFIX}0.0.${HIGHEST}  →  nächster: ${NEW_TAG}"

if git rev-parse -q --verify "refs/tags/${NEW_TAG}" >/dev/null; then
  fail "Tag ${NEW_TAG} existiert bereits lokal — Stand prüfen."
fi

# 4) versionCode = committeter Wert + 1 (committet bleibt die Single Source of
#    Truth, Aufgabe 504s).
OLD_CODE="$(jq -r '.bundle.android.versionCode' "${ANDROID_CONF}")"
[[ "${OLD_CODE}" =~ ^[0-9]+$ ]] || fail "versionCode in ${ANDROID_CONF} ist keine Zahl: '${OLD_CODE}'"
NEW_CODE=$(( OLD_CODE + 1 ))
log "versionCode: ${OLD_CODE} → ${NEW_CODE}"

NEW_VERSION="0.0.${NEXT}"

if ${DRY_RUN}; then
  log "--dry-run: würde versionCode=${NEW_CODE} + Web-Version ${NEW_VERSION} committen und Tag ${NEW_TAG} pushen. Keine Änderung."
  exit 0
fi

# 5) versionCode bumpen, committen, pushen.
TMP="$(mktemp)"
jq --argjson vc "${NEW_CODE}" '.bundle.android.versionCode = $vc' "${ANDROID_CONF}" > "${TMP}" \
  && mv "${TMP}" "${ANDROID_CONF}"

# 5b) Sichtbare Version im selben Commit mitziehen: __APP_VERSION__ (Anzeige
#     „App-Version" im Diagnose-/Über-Bereich) liest vite aus package.json,
#     der Desktop-Build den `version`-Wert aus tauri.conf.json. Bleiben die
#     stehen, zeigt das Web-Bundle ewig eine alte Nummer, während die
#     Android-Hülle die Tag-Version trägt — alle teilen sich dieselbe Nummer.
#     pnpm-lock.yaml trägt keine Projekt-Version und braucht deshalb keinen Bump.
node -e '
  const fs = require("fs");
  const v = process.argv[1];
  const files = ["package.json", "desktop/src-tauri/tauri.conf.json"];
  for (const f of files) {
    const j = JSON.parse(fs.readFileSync(f, "utf8"));
    j.version = v;
    fs.writeFileSync(f, JSON.stringify(j, null, 2) + "\n");
  }
' "${NEW_VERSION}"
log "Sichtbare Version (package.json + tauri.conf.json): → ${NEW_VERSION}"

git add "${ANDROID_CONF}" package.json "${TAURI_DIR}/tauri.conf.json"
git commit -m "chore(android): Release ${NEW_TAG} (versionCode ${NEW_CODE}, Web-Version ${NEW_VERSION})"
log "Bump-Commit erstellt — push nach origin/${BRANCH} …"
git push origin "${BRANCH}"

# 6) Tag auf den Bump-Commit setzen + pushen → triggert den Build-Workflow.
git tag -a "${NEW_TAG}" -m "Aregoland Android ${NEW_TAG}"
log "Push Tag ${NEW_TAG} → Build-Workflow startet …"
git push origin "${NEW_TAG}"

log "Fertig: ${NEW_TAG} (versionCode ${NEW_CODE}) gepusht. Build läuft auf Forgejo (android-tauri-release.yml)."
