#!/bin/bash
# Aregoland-Datenmülltonne (Aufgabe 905b).
#
# WOZU: Server-Daten, die weg sollen, werden NICHT hart gelöscht. Sie wandern
# erst in diese Tonne und werden von dort nach und nach geleert. Aras' Vorgabe:
# „erst wegschieben/archivieren und dann nach und nach leeren, damit nicht
# versehentlich etwas Nötiges verschwindet (das ist schon mal passiert)."
#
# WIE: Jeder Wurf landet in einem Ordner mit dem Datum des Wegwerfens
# (`<Tonne>/2026-07-29/`). Das Leeren wirft nur ganze Tages-Ordner weg, die
# älter als die Aufbewahrungsfrist sind, und höchstens EINEN pro Lauf — bei
# täglichem Lauf also höchstens einen Tag pro Tag. Wer einen Ordner behalten
# will, legt eine Datei `.behalten` hinein; der bleibt dann liegen.
#
# WAS AKTUELL DRIN LANDET (Aufgabe 905b, Weckruf-Spuren):
#  • Alte nginx-Zugriffsprotokolle (`access.log.1` … `.14.gz`) — sie enthalten
#    IP-Adresse + Zeitstempel + `POST /push/...`. Neue werden nicht mehr
#    geschrieben (`access_log off;` steht in allen server-Blöcken), aber genau
#    deshalb rotiert logrotate nicht mehr: die aktive Datei bleibt leer, und
#    `notifempty` überspringt sie — die alten altern also nie aus. Statt an
#    Debians logrotate-Datei zu schrauben (die ein Paket-Update überschreibt),
#    räumt der Tages-Lauf hier auf.
#  • Archivierte journald-Protokolle — dort stehen Push-Pfade mit Zeitstempel.
#    Verschoben, nicht gelöscht: `journalctl --vacuum` wäre ein harter Löschbefehl.
#
# BEFEHLE
#   muelltonne.sh rein <datei…>   Dateien hineinschieben (verschieben, nicht kopieren)
#   muelltonne.sh stand           Was liegt drin, wie alt, wann fliegt es raus
#   muelltonne.sh leeren          Abgelaufenes wegwerfen (höchstens ein Tages-Ordner)
#   muelltonne.sh sammeln         Die oben genannten Quellen einsammeln
#   muelltonne.sh tageslauf       `sammeln` + `leeren` (das macht der Timer)
#   muelltonne.sh einrichten      Tages-Timer + journald-Grenzen einrichten
#
# Läuft als root auf dem App-Server.

set -uo pipefail

TONNE="${AREGOLAND_TONNE:-/var/lib/aregoland/muelltonne}"
# Wie lange ein Wurf liegen bleibt, bevor er endgültig weg ist.
AUFBEWAHRUNG_TAGE="${AREGOLAND_TONNE_TAGE:-30}"
# „Nach und nach": höchstens so viele Tages-Ordner pro Lauf. Bei täglichem Lauf
# ist das die Bremse, die verhindert, dass ein Fehlgriff alles auf einmal frisst.
MAX_ORDNER_PRO_LAUF="${AREGOLAND_TONNE_MAX:-1}"
# Rotierte nginx-Zugriffsprotokolle erst ab diesem Alter einsammeln, damit für
# eine echte Fehlersuche ein Fenster bleibt.
NGINX_MIN_ALTER_TAGE="${AREGOLAND_TONNE_NGINX_TAGE:-7}"

HEUTE="$(date +%F)"
ZIEL="$TONNE/$HEUTE"

log() { echo "[muelltonne] $*"; }

# ── rein: Dateien in den heutigen Tages-Ordner verschieben ───────────────────
cmd_rein() {
  if [ "$#" -eq 0 ]; then log "nichts angegeben"; return 0; fi
  local n=0
  for f in "$@"; do
    [ -e "$f" ] || continue
    mkdir -p "$ZIEL" || { log "FEHLER: $ZIEL nicht anlegbar"; return 1; }
    # Der Pfad steckt im Namen, damit später erkennbar bleibt, woher ein Stück
    # kam — sonst liegen dort 14 namenlose `access.log.3.gz` nebeneinander.
    local name
    name="$(echo "${f#/}" | tr '/' '_')"
    if mv -f "$f" "$ZIEL/$name" 2>/dev/null; then
      n=$((n + 1))
    else
      log "FEHLER: $f konnte nicht in die Tonne (Rechte? anderes Dateisystem?)"
    fi
  done
  [ "$n" -gt 0 ] && log "$n Stück nach $ZIEL geschoben"
  return 0
}

# ── stand: was liegt drin ───────────────────────────────────────────────────
cmd_stand() {
  if [ ! -d "$TONNE" ]; then log "Tonne ist noch nicht angelegt ($TONNE)"; return 0; fi
  log "Tonne: $TONNE (Aufbewahrung $AUFBEWAHRUNG_TAGE Tage)"
  local leer=1
  for d in "$TONNE"/*/; do
    [ -d "$d" ] || continue
    leer=0
    local tag alter rest behalten
    tag="$(basename "$d")"
    alter=$(( ( $(date +%s) - $(date -d "$tag" +%s 2>/dev/null || date +%s) ) / 86400 ))
    rest=$((AUFBEWAHRUNG_TAGE - alter))
    behalten=""
    [ -e "$d/.behalten" ] && behalten="  [.behalten — bleibt liegen]"
    # `-type f` zählte nur Dateien: ein weggeworfener ORDNER (ein ganzer Rest wie
    # /root/plugincheck, 1367) stand dann mit „0 Stück" da, obwohl daneben 2,4 GB
    # in der Größenspalte standen. Gezählt wird die oberste Ebene, egal ob Datei
    # oder Ordner — sonst liest sich eine volle Tonne wie eine leere.
    printf '  %s  %5s  %2d Stück  %s%s\n' \
      "$tag" "$(du -sh "$d" 2>/dev/null | cut -f1)" \
      "$(find "$d" -mindepth 1 -maxdepth 1 ! -name .behalten | wc -l)" \
      "$( [ "$rest" -le 0 ] && echo "fällig" || echo "noch $rest Tage" )" "$behalten"
  done
  [ "$leer" -eq 1 ] && log "leer"
  return 0
}

# ── leeren: abgelaufene Tages-Ordner wegwerfen, höchstens N pro Lauf ─────────
cmd_leeren() {
  [ -d "$TONNE" ] || return 0
  local grenze weg=0
  grenze="$(date -d "-$AUFBEWAHRUNG_TAGE days" +%F)"
  for d in "$TONNE"/*/; do
    [ -d "$d" ] || continue
    [ "$weg" -ge "$MAX_ORDNER_PRO_LAUF" ] && { log "Bremse: $MAX_ORDNER_PRO_LAUF Ordner pro Lauf, Rest beim nächsten Mal"; break; }
    local tag
    tag="$(basename "$d")"
    # Nur echte Tages-Ordner anfassen — nie etwas Fremdes im Tonnen-Verzeichnis.
    [[ "$tag" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { log "übersprungen (kein Tages-Ordner): $tag"; continue; }
    [ -e "$d/.behalten" ] && { log "übersprungen (.behalten): $tag"; continue; }
    [[ "$tag" < "$grenze" ]] || continue
    rm -rf -- "$d" && { log "endgültig weg: $tag"; weg=$((weg + 1)); }
  done
  [ "$weg" -eq 0 ] && log "nichts fällig"
  return 0
}

# ── sammeln: die bekannten Spuren-Quellen einsammeln ────────────────────────

# Rotierte nginx-Zugriffsprotokolle (IP + Zeitstempel + Push-Pfad).
# Die AKTIVE access.log bleibt unangetastet.
sammeln_nginx() {
  local alt
  mapfile -t alt < <(find /var/log/nginx -maxdepth 1 -type f \
    \( -name 'access.log.*' \) -mtime "+$NGINX_MIN_ALTER_TAGE" 2>/dev/null)
  [ "${#alt[@]}" -gt 0 ] && cmd_rein "${alt[@]}"
  return 0
}

# ARCHIVIERTE journald-Protokolle. Nur die mit `@` im Namen — das sind die
# abgeschlossenen; die aktive `system.journal` (ohne `@`) bleibt liegen, sonst
# verliert der Server sein laufendes Protokoll.
sammeln_journal() {
  local journale
  mapfile -t journale < <(find /var/log/journal -type f -name '*@*.journal' 2>/dev/null)
  [ "${#journale[@]}" -gt 0 ] && cmd_rein "${journale[@]}"
  return 0
}

cmd_sammeln() {
  sammeln_nginx
  sammeln_journal
  return 0
}

# ── einrichten: Timer + journald-Grenzen ────────────────────────────────────
cmd_einrichten() {
  local hier
  hier="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

  mkdir -p "$TONNE"
  chmod 700 "$TONNE"

  # ERST die schon vorhandenen archivierten Protokolle in die Tonne holen, DANN
  # die Grenzen setzen. Die Reihenfolge ist nicht kosmetisch: journald setzt
  # `SystemMaxUse` beim Neustart sofort durch und löscht selbst alles, was
  # darüber liegt — steht das Alte dann noch in /var/log/journal, ist es weg,
  # bevor die Tonne es auffangen konnte. Genau so ging beim ersten Einrichten
  # (905b) rund ein Gigabyte Protokoll-Geschichte auf einen Schlag verloren
  # statt nach und nach.
  sammeln_journal

  # journald-Grenzen: ab jetzt rollt das Protokoll von selbst ab, statt drei
  # Monate zu wachsen. Kein `--vacuum` — das wäre der harte Löschbefehl, den es
  # hier ausdrücklich nicht geben soll.
  install -D -m 0644 "$hier/journald-aregoland.conf" \
    /etc/systemd/journald.conf.d/aregoland.conf
  systemctl restart systemd-journald

  install -D -m 0644 "$hier/aregoland-muelltonne.service" \
    /etc/systemd/system/aregoland-muelltonne.service
  install -D -m 0644 "$hier/aregoland-muelltonne.timer" \
    /etc/systemd/system/aregoland-muelltonne.timer
  systemctl daemon-reload
  systemctl enable --now aregoland-muelltonne.timer

  log "eingerichtet — Tonne $TONNE, Tages-Timer aktiv, journald begrenzt"
  systemctl list-timers aregoland-muelltonne.timer --no-pager 2>/dev/null | sed -n 1,3p
  return 0
}

case "${1:-stand}" in
  rein)        shift; cmd_rein "$@" ;;
  stand)       cmd_stand ;;
  leeren)      cmd_leeren ;;
  sammeln)     cmd_sammeln ;;
  tageslauf)   cmd_sammeln; cmd_leeren ;;
  einrichten)  cmd_einrichten ;;
  *) echo "Aufruf: $0 {rein <datei…>|stand|leeren|sammeln|tageslauf|einrichten}" >&2; exit 2 ;;
esac
