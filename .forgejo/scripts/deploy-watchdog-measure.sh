#!/usr/bin/env bash
# Messung fuer den Deploy-Waechter (Aufgabe 1161) — laeuft auf dem APP-SERVER.
#
# Wird vom Workflow per `ssh … 'bash -s' < diese-datei` hineingereicht, damit die
# Messung im Repo versioniert bleibt und nicht als Einzeiler im Workflow steht.
#
# Gibt Zeilen aus, die deploy-watchdog.py liest:
#   frontend app <commit|unbekannt>             Commit des ausgelieferten Live-Buendels
#   frontend-vorher app <commit|unbekannt>      Das Buendel davor (1284k)
#   signaling <unit> <datei> <blob|unbekannt>   Git-Kennung jeder Datei im Container
#   signaling-blind <unit> <grund>              Container nicht befragbar
#   fehler <grund>                              gar nicht messbar
#
# Bewusst NICHTS aendern, nichts anfassen, keinen Lock nehmen: der Waechter
# schaut nur hin. Auch kein `git fetch` — der Stand von main kommt aus der
# Forgejo-API, nicht aus dem Checkout des App-Servers (der haengt bei einem
# Stillstand ja selbst hinterher).
set -u

cd /root/Aregoland 2>/dev/null || { echo "fehler checkout-/root/Aregoland-missing"; exit 0; }

# ── Oberflaeche: aus welchem Commit ist das ausgelieferte Buendel gebaut? ────
# 2650bz — live kommt wie dev (2716c) ueber den neuen Weg: der Empfaenger
# schwenkt /srv/aregoland/live/current und fuehrt in /srv/aregoland/live/meta
# das Log der ausgelieferten Commits, juengstes zuerst, ohne Doppel — Zeile 2
# ist damit der vorige Stand. dist-app/ hier bliebe auf dem letzten alten Bau
# stehen. Eine Lauf-Nummer (frontend-lauf) gibt es auf dem neuen Weg nicht:
# kein deploy.yml-Lauf baut mehr ein Buendel.
sha="$(tr -dc '0-9a-f' < /srv/aregoland/live/current/build-commit.txt 2>/dev/null || true)"
echo "frontend app ${sha:-unknown}"
vorher="$(grep -E '^[0-9a-f]{40}$' /srv/aregoland/live/meta/known-commits-prod.log 2>/dev/null | sed -n 2p || true)"
echo "frontend-vorher app ${vorher:-unknown}"

# ── Signaling: welche Bytes traegt der laufende Container wirklich? ──────────
# Git-Objekt-Kennung je Datei — dieselbe Kennung, die auch die Forgejo-API fuer
# den Stand von main liefert. Damit vergleicht der Waechter Bytes statt eine
# nachgebaute Formel, und die Pruefung kann nicht von restart-signaling.sh
# wegdriften. Verzeichnisse (data/, node_modules/) fallen ueber `ls -p` weg.
for unit in aregoland-signaling aregoland-signaling-dev; do
  dateien="$(docker exec "$unit" sh -c 'cd /home/node/app && ls -p' 2>/dev/null | grep -v '/$' || true)"
  if [ -z "$dateien" ]; then
    echo "signaling-blind $unit no-file-list"
    continue
  fi
  for datei in $dateien; do
    blob="$(docker exec "$unit" cat "/home/node/app/$datei" 2>/dev/null \
            | git hash-object --stdin 2>/dev/null | tr -dc '0-9a-f' || true)"
    echo "signaling $unit $datei ${blob:-unknown}"
  done
done
