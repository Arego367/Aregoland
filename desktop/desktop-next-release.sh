#!/usr/bin/env bash
# Aregoland Desktop — nächsten Release für Windows und/oder Linux vergeben.
#
# Das Gegenstück zu `desktop/android-next-release.sh`. Die Zahl jeder Fassung
# steht in `versions.json`; bisher hob sie jemand von Hand, und
# `desktop-autobuild.yml` baute danach jede Fassung, deren Release fehlt. Dieses
# Skript ist die EINE Stelle, die diese Zahlen hebt — von Hand genauso wie von
# CC (Deckblatt 2085, server/nativeBuildTrigger.ts in der KZ).
#
# JEDE FASSUNG ZÄHLT FÜR SICH (P7): gehoben wird nur, was `--fassungen` nennt,
# und jede genannte genau um +1. Eine Windows-Änderung zieht Linux nicht mit.
#
# ZWEI SPERREN GEGEN EINE VERSCHWENDETE NUMMER:
#   * Die heutige Zahl muss schon veröffentlicht sein (Tag `<fassung>-v<zahl>`
#     oder der alte Sammel-Tag `desktop-v<zahl>`). Sonst wartet ein Build auf
#     genau diese Zahl noch, und ein zweites +1 übersprünge sie.
#   * Die nächste Zahl darf noch nicht getaggt sein.
#
# Getaggt wird hier nichts: den Tag setzt `desktop/release.sh`, wenn es das
# Forgejo-Release anlegt. Der Commit geht — wie beim Android-Skript — auf einen
# eigenen Zweig `release/desktop-<sha>` (2457c), nicht auf main; nach main
# bringt ihn CCs Tür (2941j: hier stand noch „mit `--atomic` hoch").
#
# Usage:
#   ./desktop/desktop-next-release.sh --fassungen windows,linux
#   ./desktop/desktop-next-release.sh --fassungen linux --dry-run
#   ./desktop/desktop-next-release.sh --fassungen windows,linux --expect <sha>
#       nur heben, wenn main nach dem Holen GENAU auf <sha> steht (CC hat den
#       grünen Deploy genau dieses Commits gesehen).
#
# Braucht einen sauberen Checkout auf main mit Push-Rechten und jq: von Hand
# auf dem BAU-SERVER (/root/Aregoland), von CC dort unter dem Build-Lock.
set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
VERSIONS_FILE="${REPO_ROOT}/versions.json"
BRANCH="main"

log()  { printf "[desktop-next] %s\n" "$*"; }
fail() { printf "[desktop-next] FEHLER: %s\n" "$*" >&2; exit 1; }

DRY_RUN=false
EXPECT=""
FASSUNGEN=""
while [[ $# -gt 0 ]]; do
  case "$1" in
    --dry-run) DRY_RUN=true; shift ;;
    --expect)
      [[ "${2:-}" =~ ^[0-9a-f]{40}$ ]] || fail "--expect braucht eine volle Commit-SHA"
      EXPECT="$2"; shift 2 ;;
    --fassungen)
      [[ "${2:-}" =~ ^(windows|linux)(,(windows|linux))?$ ]] || fail "--fassungen: windows, linux oder windows,linux"
      FASSUNGEN="$2"; shift 2 ;;
    *) fail "unbekanntes Argument '$1'" ;;
  esac
done
[[ -n "${FASSUNGEN}" ]] || fail "--fassungen fehlt — welche Fassung bekommt eine neue Zahl?"

cd "${REPO_ROOT}"

[[ "$(git branch --show-current)" == "${BRANCH}" ]] \
  || fail "Nicht auf ${BRANCH} (aktuell: $(git branch --show-current)). Erst 'git checkout ${BRANCH}'."
git diff --quiet && git diff --cached --quiet \
  || fail "Arbeitsbaum nicht sauber — offene Änderungen würden in den Versions-Commit geraten."

log "git fetch origin --tags --prune --prune-tags …"
git fetch origin --tags --prune --prune-tags
git pull --ff-only origin "${BRANCH}"

if [[ -n "${EXPECT}" ]]; then
  HEAD_NOW="$(git rev-parse HEAD)"
  [[ "${HEAD_NOW}" == "${EXPECT}" ]] \
    || fail "main steht auf ${HEAD_NOW}, erwartet war ${EXPECT} — main ist weitergezogen, kein Release auf einem ungesehenen Stand."
fi

[[ -f "${VERSIONS_FILE}" ]] || fail "versions.json fehlt (${VERSIONS_FILE})."

remote_tag() {  # $1 = Tag → gibt die ls-remote-Zeile aus, leer wenn keiner
  git ls-remote --tags origin "refs/tags/$1" || true
}

NEUE_TAGS=()
JQ_ARGS=()
JQ_PROG="."
for p in ${FASSUNGEN//,/ }; do
  CURRENT="$(jq -r --arg p "$p" '.[$p] // empty' "${VERSIONS_FILE}")"
  [[ "${CURRENT}" =~ ^0\.0\.[0-9]+$ ]] \
    || fail "versions.json → .${p} ist '${CURRENT:-<fehlt>}', erwartet wird 0.0.<n>."
  if [[ -z "$(remote_tag "${p}-v${CURRENT}")" && -z "$(remote_tag "desktop-v${CURRENT}")" ]]; then
    fail "${p} ${CURRENT} ist noch nicht veröffentlicht (kein Tag ${p}-v${CURRENT}) — ein Build dieser Zahl steht noch aus; ein zweites +1 würde sie überspringen."
  fi
  NEXT="0.0.$(( ${CURRENT##*.} + 1 ))"
  [[ -z "$(remote_tag "${p}-v${NEXT}")" ]] || fail "${p}-v${NEXT} ist auf Forgejo schon getaggt — versions.json steht hinter dem veröffentlichten Stand."
  log "${p}: ${CURRENT} → ${NEXT}"
  NEUE_TAGS+=("${p}-v${NEXT}")
  JQ_ARGS+=(--arg "${p}" "${NEXT}")
  JQ_PROG="${JQ_PROG} | .${p} = \$${p}"
done

if ${DRY_RUN}; then
  log "--dry-run: würde versions.json auf ${NEUE_TAGS[*]} heben und committen. Keine Änderung."
  exit 0
fi

TMP="$(mktemp)"
jq "${JQ_ARGS[@]}" "${JQ_PROG}" "${VERSIONS_FILE}" > "${TMP}" && mv "${TMP}" "${VERSIONS_FILE}"
git add "${VERSIONS_FILE}"
git commit -m "chore(desktop): Release ${NEUE_TAGS[*]}"
COMMIT="$(git rev-parse HEAD)"
# 2457c — nicht auf main: der Server nimmt main nur noch durch CCs Tuer. Der
# Commit geht auf seinen eigenen Zweig; CC misst ihn, bringt ihn durch die Tuer
# nach main, und der Push dort startet desktop-autobuild.yml wie bisher.
ZWEIG="release/desktop-${COMMIT:0:12}"
log "Versions-Commit → origin/${ZWEIG} — nach main bringt ihn CCs Tuer, dann baut desktop-autobuild.yml, was fehlt …"
git push --force origin "HEAD:refs/heads/${ZWEIG}"

log "Fertig: ${NEUE_TAGS[*]} (Commit ${COMMIT}) auf ${ZWEIG} bereit. Nach main bringt ihn CC (2457c)."
