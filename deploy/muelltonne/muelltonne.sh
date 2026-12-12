#!/bin/bash
# Aregoland data bin (Datenmülltonne, task 905b).
#
# WHAT FOR: server data that has to go is NOT hard-deleted. It moves into this
# bin first and is emptied from there gradually. Aras' requirement: „erst
# wegschieben/archivieren und dann nach und nach leeren, damit nicht
# versehentlich etwas Nötiges verschwindet (das ist schon mal passiert)."
#
# HOW: every throw lands in a folder named after the day of throwing
# (`<bin>/2026-07-29/`). Emptying removes only whole day folders older than the
# retention period, and at most ONE per run — with a daily run at most one day
# per day. Whoever wants to keep a folder puts a `.behalten` file into it; it
# then stays.
#
# WHAT LANDS IN IT TODAY (task 905b, wake-up traces):
#  • Old nginx access logs (`access.log.1` … `.14.gz`) — they hold IP address +
#    timestamp + `POST /push/...`. No new ones are written (`access_log off;` in
#    every server block), and exactly because of that logrotate stops rotating:
#    the active file stays empty and `notifempty` skips it — so the old ones never
#    age out. Instead of patching Debian's logrotate file (a package update
#    overwrites it), the daily run clears them here.
#  • Archived journald logs — they hold push paths with timestamps. Moved, not
#    deleted: `journalctl --vacuum` would be a hard delete.
#
# COMMANDS
#   muelltonne.sh rein <file…>    move files in (move, not copy)
#   muelltonne.sh stand           what is in it, how old, when it goes
#   muelltonne.sh leeren          throw away what is due (at most one day folder)
#   muelltonne.sh sammeln         collect the sources named above
#   muelltonne.sh tageslauf       `sammeln` + `leeren` (what the timer runs)
#   muelltonne.sh einrichten [root…]
#                                 set up the daily timer + journald limits;
#                                 further bin roots are registered along
#
# FURTHER ROOTS: a bin lives on ONE filesystem, because `rein` is a rename — on
# another filesystem it would be a copy (task 1585: 6.5 GB on a big disk that do
# not fit onto the small one). A machine with a second disk therefore gets a bin
# there with the same day-folder layout, and its path stands as one line in
# $WURZELN_DATEI. `stand` and `leeren` walk every root; the brake holds for the
# whole run, not per root. Throwing in there: `AREGOLAND_TONNE=<root> … rein`.
#
# Runs as root on all three machines (app server, build server, CC).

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
# Archived journald files stay in /var/log/journal for this many days before
# they are collected (6262): the journal must reach back the two weeks
# journald-aregoland.conf promises. journald's own MaxRetentionSec stands one
# day further, so it never hard-deletes a file before this run moved it.
JOURNAL_MIN_ALTER_TAGE="${AREGOLAND_TONNE_JOURNAL_TAGE:-14}"
# Below journald's SystemMaxUse (200M): when the journal grows past this, the
# oldest archives are collected early — otherwise journald would hard-delete
# them itself on reaching its limit.
JOURNAL_GRENZE_MB="${AREGOLAND_TONNE_JOURNAL_MB:-180}"
# Machine-specific further bin roots, one per line (see the head).
WURZELN_DATEI="${AREGOLAND_TONNE_WURZELN:-/etc/aregoland/muelltonne-wurzeln}"

HEUTE="$(date +%F)"
ZIEL="$TONNE/$HEUTE"

log() { echo "[muelltonne] $*"; }

# All roots: the main bin first, then the registered ones. Empty lines and
# `#` comments do not count; a root listed twice counts once.
wurzeln() {
  echo "$TONNE"
  [ -r "$WURZELN_DATEI" ] || return 0
  local w
  while IFS= read -r w || [ -n "$w" ]; do
    w="${w%%#*}"; w="${w%"${w##*[![:space:]]}"}"; w="${w#"${w%%[![:space:]]*}"}"
    [ -n "$w" ] && [ "$w" != "$TONNE" ] && echo "$w"
  done < "$WURZELN_DATEI" | awk '!gesehen[$0]++'
}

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
  local w
  while IFS= read -r w; do stand_wurzel "$w"; done < <(wurzeln)
  return 0
}

stand_wurzel() {
  local wurzel="$1"
  if [ ! -d "$wurzel" ]; then log "Tonne ist noch nicht angelegt ($wurzel)"; return 0; fi
  log "Tonne: $wurzel (Aufbewahrung $AUFBEWAHRUNG_TAGE Tage)"
  local leer=1
  # What lies directly in the root instead of in a day folder is never emptied
  # by `leeren` — it would stay forever. So it is named here instead of lying
  # there silently.
  local lose
  lose="$(find "$wurzel" -mindepth 1 -maxdepth 1 -regextype posix-extended \( ! -type d -o ! -regex '.*/[0-9]{4}-[0-9]{2}-[0-9]{2}' \) -printf '%f ' 2>/dev/null)"
  [ -n "$lose" ] && log "  WARNUNG: kein Tages-Ordner, wird nie geleert: $lose"
  for d in "$wurzel"/*/; do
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
  local grenze weg=0 w
  grenze="$(date -d "-$AUFBEWAHRUNG_TAGE days" +%F)"
  local -a alle=()
  while IFS= read -r w; do
    [ -d "$w" ] || continue
    for d in "$w"/*/; do alle+=("$d"); done
  done < <(wurzeln)
  # Oldest day first, across all roots — otherwise the second root would get
  # its due folder only once the first has nothing due any more.
  mapfile -t alle < <(for d in "${alle[@]}"; do printf '%s\t%s\n' "$(basename "$d")" "$d"; done | sort | cut -f2-)
  for d in "${alle[@]}"; do
    [ -d "$d" ] || continue
    [ "$weg" -ge "$MAX_ORDNER_PRO_LAUF" ] && { log "Bremse: $MAX_ORDNER_PRO_LAUF Ordner pro Lauf, Rest beim nächsten Mal"; break; }
    local tag
    tag="$(basename "$d")"
    # Nur echte Tages-Ordner anfassen — nie etwas Fremdes im Tonnen-Verzeichnis.
    [[ "$tag" =~ ^[0-9]{4}-[0-9]{2}-[0-9]{2}$ ]] || { log "übersprungen (kein Tages-Ordner): $tag"; continue; }
    [ -e "$d/.behalten" ] && { log "übersprungen (.behalten): $tag"; continue; }
    [[ "$tag" < "$grenze" ]] || continue
    rm -rf -- "$d" && { log "endgültig weg: ${d%/}"; weg=$((weg + 1)); }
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

# ARCHIVED journald logs. Only those with `@` in the name — those are the
# closed ones; the active `system.journal` (without `@`) stays, otherwise the
# server loses its running log. Plus the `.journal~` ones: that is how journald
# files an archive it would not continue after an unclean end. Without them
# exactly those stayed behind — and journald itself would hard-delete them at
# the restart with limits (build server, 1585).
#
# 6262: only archives older than JOURNAL_MIN_ALTER_TAGE. Before, the daily run
# took EVERY archive, so `journalctl` reached back only to the last run (app
# server 12.12: from 23:27 of the day before) although the config promises two
# weeks — a field report about „yesterday" found its server lines already in
# the bin. Younger archives go only when the journal passes JOURNAL_GRENZE_MB,
# oldest first, until it is below again.
sammeln_journal() {
  local journale
  mapfile -t journale < <(find /var/log/journal -type f \( -name '*@*.journal' -o -name '*@*.journal~' \) \
    -mmin "+$((JOURNAL_MIN_ALTER_TAGE * 1440))" 2>/dev/null)
  [ "${#journale[@]}" -gt 0 ] && cmd_rein "${journale[@]}"
  local grenze summe zeile f
  grenze=$((JOURNAL_GRENZE_MB * 1024 * 1024))
  summe="$(du -sb /var/log/journal 2>/dev/null | cut -f1)"
  [ -n "$summe" ] && [ "$summe" -gt "$grenze" ] || return 0
  # Oldest first by mtime (the last write = the newest entry in the file).
  while IFS= read -r zeile; do
    [ "$summe" -gt "$grenze" ] || break
    f="${zeile#* }"
    local groesse
    groesse="$(stat -c %s "$f" 2>/dev/null || echo 0)"
    cmd_rein "$f" && summe=$((summe - groesse))
  done < <(find /var/log/journal -type f \( -name '*@*.journal' -o -name '*@*.journal~' \) -printf '%T@ %p\n' 2>/dev/null | sort -n)
  log "Journal über ${JOURNAL_GRENZE_MB} MB: älteste Archive vorzeitig eingesammelt"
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

  # Register further roots (see the head). Only what already stands as a
  # directory is registered — otherwise a typo silently creates an empty bin
  # while the real one is never emptied.
  local w
  for w in "$@"; do
    [ -d "$w" ] || { log "FEHLER: $w ist kein Verzeichnis — nicht eingetragen"; return 1; }
    mkdir -p "$(dirname "$WURZELN_DATEI")"
    grep -qxF "$w" "$WURZELN_DATEI" 2>/dev/null || echo "$w" >> "$WURZELN_DATEI"
    chmod 700 "$w"
  done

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

  log "eingerichtet — Tonnen: $(wurzeln | tr '\n' ' ')— Tages-Timer aktiv, journald begrenzt"
  systemctl list-timers aregoland-muelltonne.timer --no-pager 2>/dev/null | sed -n 1,3p
  return 0
}

case "${1:-stand}" in
  rein)        shift; cmd_rein "$@" ;;
  stand)       cmd_stand ;;
  leeren)      cmd_leeren ;;
  sammeln)     cmd_sammeln ;;
  tageslauf)   cmd_sammeln; cmd_leeren ;;
  einrichten)  shift; cmd_einrichten "$@" ;;
  *) echo "Aufruf: $0 {rein <datei…>|stand|leeren|sammeln|tageslauf|einrichten [wurzel…]}" >&2; exit 2 ;;
esac
