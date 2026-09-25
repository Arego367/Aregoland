#!/bin/bash
# Messung fuer den Nachbau-Waechter (Deckblatt 1398) — laeuft per ssh auf dem
# APP-Server. Nur lesen: kein Lock, keine Aenderung.
#
# Je Ziel: welcher Commit ausgeliefert ist, welcher Fingerabdruck in seiner
# version.json steht, und SHA-256 je Datei (nur fuer die Diagnose, falls der
# Nachbau abweicht). Ausgenommen wie beim Fingerabdruck: bundles/ und
# version.json; zusaetzlich build-run.txt, die der Deploy erst NACH dem
# Fingerabdruck schreibt.
set -u
for ziel in dev app; do
  d="/root/Aregoland/dist-$ziel"
  commit="$(tr -d '[:space:]' < "$d/build-commit.txt" 2>/dev/null || true)"
  hash="$(sed -n 's/^ *"hash": *"\([0-9a-f]\{64\}\)".*/\1/p' "$d/version.json" 2>/dev/null | sed -n 1p)"
  echo "ausgeliefert ziel=$ziel commit=$commit hash=$hash"
  if [ -d "$d" ]; then
    ( cd "$d" && find . -type f ! -path './bundles/*' ! -name version.json ! -name build-run.txt -print0 \
        | LC_ALL=C sort -z | xargs -0 -r sha256sum ) | sed "s/^/datei-$ziel /"
  fi
done
echo "messung-ende"
