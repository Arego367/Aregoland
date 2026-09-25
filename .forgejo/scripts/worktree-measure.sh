#!/usr/bin/env bash
# Messung des Arbeitsordners (Aufgabe 1396d) — laeuft auf dem APP-SERVER.
#
# Wird per `ssh … 'bash -s' < diese-datei` hineingereicht (Deploy-Waechter alle
# 30 Minuten, und im Deploy unmittelbar VOR dem `git reset --hard`, der eine
# fremde Aenderung sonst spurlos wegraeumt). Das Urteil faellt NICHT hier,
# sondern in worktree-foreign.py gegen die Spitze von main aus der Forgejo-API.
#
# Gibt Zeilen aus:
#   arbeitsordner-kopf <commit|unbekannt>          HEAD des Checkouts
#   arbeitsordner-datei <blob|geloescht> <pfad>    jede verfolgte Datei, die von
#                                                  HEAD abweicht (Pfad zuletzt,
#                                                  er darf Leerzeichen tragen)
#   arbeitsordner-diff <base64>                    `git diff HEAD`, gekappt —
#                                                  der Beleg, der mit dem Reset
#                                                  sonst weg ist
#   arbeitsordner-blind <grund>                    nicht messbar
#
# Bewusst NICHTS aendern: `--no-optional-locks`, damit nicht einmal der Index
# aufgefrischt wird. Ungetrackte Dateien (dist-*/, signaling-server/data/)
# fasst der Reset nicht an — die prueft der Abgleich ueber HTTPS.
set -u

DIFF_GRENZE=60000

cd "${ARBEITSORDNER:-/root/Aregoland}" 2>/dev/null || { echo "arbeitsordner-blind checkout-fehlt"; exit 0; }

kopf="$(git rev-parse --verify -q HEAD 2>/dev/null | tr -dc '0-9a-f' || true)"
if [ -z "$kopf" ]; then
  echo "arbeitsordner-blind kein-HEAD"
  exit 0
fi
echo "arbeitsordner-kopf $kopf"

liste="$(mktemp)"
if ! git --no-optional-locks diff --no-renames --name-only -z HEAD > "$liste" 2>/dev/null; then
  echo "arbeitsordner-blind git-diff-fehlgeschlagen"
  rm -f "$liste"
  exit 0
fi
while IFS= read -r -d '' pfad; do
  # Ein Zeilenumbruch im Namen wuerde die Zeilen-Messung zerlegen.
  pfad_zeile="$(printf '%s' "$pfad" | tr '\n' '?')"
  if [ -e "$pfad" ] || [ -L "$pfad" ]; then
    blob="$(git hash-object -- "$pfad" 2>/dev/null | tr -dc '0-9a-f' || true)"
    echo "arbeitsordner-datei ${blob:-unbekannt} $pfad_zeile"
  else
    echo "arbeitsordner-datei geloescht $pfad_zeile"
  fi
done < "$liste"
if [ -s "$liste" ]; then
  echo "arbeitsordner-diff $(git --no-optional-locks diff --no-renames --no-color HEAD 2>/dev/null \
    | { head -c "$DIFF_GRENZE"; cat >/dev/null; } | base64 -w0)"
fi
rm -f "$liste"
