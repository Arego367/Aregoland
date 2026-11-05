#!/usr/bin/env bash
# Aregoland — lay the house node's program (4012ci): the ONE place that says
# what a node program is made of. Used by the node bundle
# (`publish-node-installer.sh`) and by the root buttons that lay a node
# straight from a commit's archive (`knoten-update`, `devknoten-neu` in CC's
# `cc-knopf`, which run THIS file out of that archive).
#
#   scripts/lay-node-program.sh <repo-or-archive-root> <empty target dir>
#
# What goes in: the whole of daemon/ as it stands — every file and folder —
# except what is no part of the running program: `node_modules/` (the caller
# installs from package-lock.json), the test runs (`*.smoke.*`, `smoke.mjs`)
# and the forwarder's Go source (`forwarder/`, built on its own where Go is).
# Then the Olm core of the web app into `olm/` (daemon/olm-core.js loads it
# from there by a path, not an import).
#
# Until 4012ci this was a hand-kept list (daemon/*.js and two named files of
# nest/), and a new file under nest/ (nest-byte-crypto.js, imported by
# nest/account-crypto.js) was left out: the Prüf node died at start with
# ERR_MODULE_NOT_FOUND. Now nothing is listed, and the check below refuses a
# program in which any relative import — static or loaded later — points at a
# file that is not there.
#
# Exit 0 and „✓ …" on success; „FEHLER: …" on stderr and exit 1 otherwise.

set -euo pipefail

SRC="${1:?Quelle fehlt (Repo- oder Archiv-Wurzel)}"
DEST="${2:?Ziel fehlt}"
DAEMON="$SRC/daemon"
OLM_SRC="$SRC/src/app/lib/core/wasm"

[[ -f "$DAEMON/index.js" ]] || { echo "FEHLER: $DAEMON/index.js fehlt — kein Knoten-Programm in $SRC." >&2; exit 1; }
mkdir -p "$DEST"
[[ -z "$(ls -A "$DEST")" ]] || { echo "FEHLER: $DEST ist nicht leer." >&2; exit 1; }

# The whole folder, then out what is not the program.
cp -R "$DAEMON/." "$DEST/"
rm -rf "$DEST/node_modules" "$DEST/forwarder"
find "$DEST" \( -name '*.smoke.*' -o -name 'smoke.mjs' \) -type f -delete

mkdir -p "$DEST/olm"
for f in aregoland_core.js aregoland_core_bg.wasm THIRD-PARTY.md; do
  [[ -f "$OLM_SRC/$f" ]] || { echo "FEHLER: Olm-Kern fehlt: $OLM_SRC/$f" >&2; exit 1; }
  cp "$OLM_SRC/$f" "$DEST/olm/$f"
done

# Every relative import of every file in the program must lie in the program —
# static and loaded later, with ' or ". Missing anything, nothing is laid.
MISSING=""
while IFS= read -r -d '' file; do
  dir="$(dirname "$file")"
  while IFS= read -r target; do
    [[ -n "$target" ]] || continue
    [[ -f "$dir/$target" ]] || MISSING+="  $(realpath --relative-to="$DEST" "$file") → $target"$'\n'
  done < <(grep -oE "(from|import\(|^import) *['\"]\.[^'\"]*['\"]" "$file" | grep -oE "['\"]\.[^'\"]*['\"]" | tr -d "'\"")
done < <(find "$DEST" \( -name '*.js' -o -name '*.mjs' \) -not -path '*/node_modules/*' -print0)
if [[ -n "$MISSING" ]]; then
  echo "FEHLER: das Knoten-Programm ist unvollständig — diese Importe zeigen ins Leere:" >&2
  printf '%s' "$MISSING" >&2
  exit 1
fi
echo "✓ Knoten-Programm gelegt: daemon/ ganz, jeder relative Import ist enthalten."
