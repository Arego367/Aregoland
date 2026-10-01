#!/usr/bin/env bash
# Messung fuer den Deploy-Waechter (Aufgabe 1161) — laeuft auf dem APP-SERVER.
#
# Wird vom Workflow per `ssh … 'bash -s' < diese-datei` hineingereicht, damit die
# Messung im Repo versioniert bleibt und nicht als Einzeiler im Workflow steht.
#
# Gibt Zeilen aus, die deploy-watchdog.py liest:
#   frontend <app|dev> <commit|unbekannt>       Commit des ausgelieferten Buendels
#   frontend-lauf <app|dev> <run|unbekannt>     Lauf, der es gebaut hat (1284c)
#   frontend-vorher <app|dev> <commit|unbekannt> Das Buendel davor (1284k)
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
# 2716c — nur noch app: dev kommt seit 2716c ueber den neuen Weg (core.yml,
# Empfaenger, /srv/aregoland/dev/current) und nicht mehr aus deploy.yml. dist-dev/
# hier bliebe auf dem letzten alten Bau stehen und meldete jeden Tag „dev hinkt
# hinterher"; ob dev bekommt, was auf main landet, misst CC je Landung (2716b).
for ziel in app; do
  sha="$(tr -dc '0-9a-f' < "dist-$ziel/build-commit.txt" 2>/dev/null || true)"
  echo "frontend $ziel ${sha:-unknown}"
  # Die Lauf-Nummer schreibt deploy.yml neben den Commit. Fehlt sie, ist das
  # Buendel nicht ueber den Workflow gebaut — oder aelter als 1284c.
  lauf="$(tr -dc '0-9' < "dist-$ziel/build-run.txt" 2>/dev/null || true)"
  echo "frontend-lauf $ziel ${lauf:-unknown}"
  # Das Buendel DAVOR. restart-frontend.sh fuehrt beim Ausliefern ein Log der
  # ausgelieferten Commits, juengstes zuerst, ohne Doppel (1261d) — Zeile 2 ist
  # damit der vorige Stand. Eigener Zustand ist dafuer nicht noetig, und diese
  # Messung bleibt wie die ganze Datei rein lesend.
  case "$ziel" in
    app) log="signaling-server/data/known-commits-prod.log" ;;
    *)   log="/srv/aregoland-dev/signaling-data/known-commits-$ziel.log" ;;  # 2650p: dev's own data
  esac
  vorher="$(grep -E '^[0-9a-f]{40}$' "$log" 2>/dev/null | sed -n 2p || true)"
  echo "frontend-vorher $ziel ${vorher:-unknown}"
done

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
