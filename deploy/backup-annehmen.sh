#!/bin/bash
# Annahme-Stelle für verschlüsselte Sicherungen (Aufgabe 1095).
#
# WO DAS LÄUFT: auf dem Forgejo-/Bau-Server, im Home des eigenen Benutzers
# `aregoland-backup` — bewusst getrennt von Forgejo selbst (das läuft als `aras`).
# Aras' Vorgabe 1095f: „auf dem Server wo Forgejo liegt, also abgegrenzt von
# Forgejo selbst, vielleicht als anderer User oder so".
#
# WIE ES GERUFEN WIRD: gar nicht von Hand. Es steht als erzwungener Befehl in
# `~/.ssh/authorized_keys` des Benutzers und ist damit das EINZIGE, was der
# Schlüssel des App-Servers auslösen kann. Der App-Server schickt die
# verschlüsselte Datei auf die Standardeingabe, sonst nichts.
#
# WARUM SO UND NICHT MIT scp: Beim Push-Modell hat der sendende Rechner sonst
# eine Shell auf dem Ziel — wer den App-Server übernimmt, könnte alle
# Sicherungen löschen oder überschreiben, und genau dann braucht man sie. Hier
# kann der Absender NUR anliefern:
#   • keine Shell, kein Lesen, kein Löschen, kein Weiterleiten von Ports
#   • den DATEINAMEN vergibt der Empfänger aus seiner eigenen Uhr — der Absender
#     kann also nichts Vorhandenes treffen, auch nicht absichtlich
#   • angenommen wird nur, was wie eine CMS-Datei aussieht und eine Höchstgröße
#     einhält; eine leere oder abgebrochene Lieferung ersetzt nie einen guten Stand
#
# ENTSCHLÜSSELN kann diese Maschine nicht: hier liegt nur das Zertifikat, der
# private Schlüssel liegt allein auf der KZ (`/root/kz/state/backup-schluessel/`).
# Ein Einbruch hier gibt niemandem die Nutzerdaten.
#
# AUFRÄUMEN passiert bei jeder Annahme; zusätzlich läuft `aufraeumen` täglich per
# Cron, damit die Frist auch dann greift, wenn gar nichts mehr ankommt (R6 —
# ohne diesen zweiten Weg lägen Nutzerdaten unbegrenzt, sobald der Absender
# ausfällt). Abgelaufenes wird hart gelöscht, nicht in die Datenmülltonne: P6
# nimmt Daten mit zugesagter Frist ausdrücklich aus, die Tonne würde die Frist um
# ihre eigene Standzeit verlängern.

set -uo pipefail

EINGANG="${AREGOLAND_BACKUP_EINGANG:-$HOME/eingang}"
AUFBEWAHRUNG_TAGE="${AREGOLAND_BACKUP_TAGE:-7}"
# Wie viel FRÜHER als die Frist das Aufräumen zugreift, in Minuten. Das ist der
# eigene Takt des Aufräum-Laufs (täglich = 1440), nicht eine frei gewählte
# Marge — warum das so sein MUSS, steht bei `expired_in`. Kleiner als ein
# Takt lässt zwangsläufig ein Zeitfenster offen, in dem etwas über der Frist
# liegt und kein Lauf es wegräumen kann.
AUFRAEUM_VORLAUF_MIN="${AREGOLAND_BACKUP_VORLAUF_MIN:-1440}"
# Deckel gegen eine Lieferung, die die Platte füllt. Die Datenbank liegt bei
# ~1 MB; 512 MB sind grosszügig und trotzdem eine Grenze.
MAX_BYTES="${AREGOLAND_BACKUP_MAX_BYTES:-536870912}"

log() { echo "[$(date '+%F %T')] [annahme] $*" >> "${AREGOLAND_BACKUP_LOG:-$HOME/annahme.log}"; }

# ── The period hangs on the PLACE, not on the name (1368) ────────────────────
# Whatever lies directly in the folder and is past the period goes, whatever it
# is called, file or folder; a guard refuses any folder that is not unambiguous
# and then deletes nothing. Why, and the edge of the period to the second:
# in the head of the same block in `deploy/forgejo-backup.sh`.
# >>> place-period (1368) — identical in all three scripts, the smoke test compares
backup_place_is_safe() {
  local place="${1:-}"
  [ -n "$place" ] || return 1
  case "$place" in /*/*) ;; *) return 1 ;; esac
  [ -d "$place" ] && [ ! -L "$place" ] || return 1
  [ "$(readlink -f -- "$place")" = "$place" ] || return 1
}

# NUL-separated: what lies directly in $1 and has not changed for $2 seconds —
# to the second, not `find -mtime +N` (that rounds down to whole days and then
# wants MORE than N, so it bites one day late). The cleanup passes the period
# minus one cleanup cycle: what crosses the period after a run lies past it
# until the next run, and nothing can remove it in between. The check passes
# the period itself, so its alarm means the cleanup really failed.
expired_in() {
  local place="$1" limit entry
  backup_place_is_safe "$place" || return 0
  limit=$(( $(date +%s) - $2 ))
  while IFS= read -r -d '' entry; do
    [ -z "$(find "$entry" -xdev -newermt "@$limit" -print -quit 2>/dev/null)" ] && printf '%s\0' "$entry"
  done < <(find "$place" -mindepth 1 -maxdepth 1 -print0 2>/dev/null)
  return 0
}

# Hard delete, not into the data bin: P6 excepts data with a promised period —
# the bin would extend the period by its own 30 days.
# Sets REMOVED to the number of entries deleted.
REMOVED=0
remove_expired_in() {
  local place="$1" entry
  REMOVED=0
  if ! backup_place_is_safe "$place"; then
    log "ERROR: '$place' is not an unambiguous backup folder — nothing deleted"
    return 1
  fi
  while IFS= read -r -d '' entry; do
    case "$entry" in "$place"/*/*) continue ;; "$place"/?*) ;; *) continue ;; esac
    rm -rf --one-file-system -- "$entry" && REMOVED=$((REMOVED + 1)) && log "expired, removed: ${entry##*/}"
  done < <(expired_in "$place" "$2")
  return 0
}
# <<< place-period

# ── aufräumen: abgelaufene Lieferungen hart löschen ──────────────────────────
aufraeumen() {
  [ -d "$EINGANG" ] || return 0
  remove_expired_in "$EINGANG" "$(( AUFBEWAHRUNG_TAGE * 86400 - AUFRAEUM_VORLAUF_MIN * 60 ))" || return 1
  # The number in the log is the edge at which it REALLY deleted — not the
  # period. Both stand there, otherwise a removal at 6 days reads like a breach
  # of the 7-day promise.
  [ "$REMOVED" -gt 0 ] && log "$REMOVED abgelaufene(r) Eintrag/Einträge weggeräumt (ab $(( AUFBEWAHRUNG_TAGE * 1440 - AUFRAEUM_VORLAUF_MIN )) min Alter; Frist $AUFBEWAHRUNG_TAGE Tage, Vorlauf $AUFRAEUM_VORLAUF_MIN min)"
  return 0
}

# ── The sender's word on its own run (2728) ──────────────────────────────────
# This machine cannot decrypt, so it cannot see whether `spaces.db` is in a
# package. For 34 nights (from 29.08.2026) the app server's VACUUM failed, it
# sent the secrets alone, and every morning `pruefen` saw a fresh delivery and
# said ok. So the sender names its run as the ssh command — `stand dateien=N
# fehler=N datenbank=ja|nein` — and it lies beside the delivery as
# `<name>.stand`, with the same period (it is in the same folder). It is
# sender text: nothing of it is ever run, only this exact form is kept, and
# anything else is kept as `stand unbekannt` — which `pruefen` reports as well.
zustand_ablegen() {
  local datei="$1" text="${SSH_ORIGINAL_COMMAND:-}"
  if [[ "$text" =~ ^stand\ dateien=[0-9]{1,4}\ fehler=[0-9]{1,4}\ datenbank=(ja|nein)$ ]]; then
    printf '%s\n' "$text" > "$datei"
  else
    printf 'stand unbekannt\n' > "$datei"
  fi
  chmod 600 "$datei" 2>/dev/null
}

# ── annehmen: eine Lieferung von der Standardeingabe entgegennehmen ──────────
annehmen() {
  umask 077
  mkdir -p "$EINGANG" || { log "FEHLER: $EINGANG nicht anlegbar"; echo "FEHLER: Eingang fehlt" >&2; return 1; }
  chmod 700 "$EINGANG" 2>/dev/null

  # Der Name kommt aus UNSERER Uhr, nie vom Absender. Der Zufalls-Anhang trennt
  # zwei Lieferungen in derselben Sekunde, ohne dass eine die andere trifft.
  local name="sicherung-$(date +%Y%m%d-%H%M%S)-$$.cms"
  local ziel="$EINGANG/$name"
  local halb="$ziel.unfertig"

  # head kappt bei der Höchstgröße, statt die Platte volllaufen zu lassen.
  head -c "$MAX_BYTES" > "$halb"
  local groesse
  groesse=$(stat -c%s "$halb" 2>/dev/null || echo 0)

  if [ "$groesse" -lt 100 ]; then
    rm -f "$halb"
    log "ABGELEHNT: Lieferung war leer oder zu klein ($groesse Bytes)"
    echo "FEHLER: Lieferung zu klein" >&2
    return 1
  fi
  if [ "$groesse" -ge "$MAX_BYTES" ]; then
    rm -f "$halb"
    log "ABGELEHNT: Lieferung erreichte die Höchstgröße ($MAX_BYTES Bytes) — abgeschnitten, darum verworfen"
    echo "FEHLER: Lieferung zu groß" >&2
    return 1
  fi
  # Nur echte CMS-Dateien annehmen. Bricht die Übertragung ab, ist die Datei
  # unvollständig und fällt hier durch, statt als guter Stand zu gelten.
  if ! openssl cms -cmsout -inform DER -in "$halb" -noout 2>/dev/null; then
    rm -f "$halb"
    log "ABGELEHNT: keine gültige CMS-Datei (unvollständig oder falsches Format)"
    echo "FEHLER: keine gültige CMS-Datei" >&2
    return 1
  fi

  mv "$halb" "$ziel" || { rm -f "$halb"; log "FEHLER beim Ablegen"; return 1; }
  chmod 600 "$ziel" 2>/dev/null
  zustand_ablegen "$EINGANG/${name%.cms}.stand"
  log "angenommen: $name ($groesse Bytes) — $(cat "$EINGANG/${name%.cms}.stand" 2>/dev/null)"
  echo "OK $name $groesse"

  # The delivery is taken either way; a refused cleanup is logged and makes
  # `pruefen` red, it must not turn a good delivery into a failed one.
  aufraeumen
  return 0
}

# ── stand: was liegt im Eingang ──────────────────────────────────────────────
stand() {
  echo "Eingang: $EINGANG (Aufbewahrung: $AUFBEWAHRUNG_TAGE Tage)"
  if [ ! -d "$EINGANG" ] || [ -z "$(ls -A "$EINGANG" 2>/dev/null)" ]; then
    echo "  (leer)"
    return 0
  fi
  local n=0
  for f in "$EINGANG"/*.cms; do
    [ -f "$f" ] || continue
    n=$((n + 1))
    printf '  %-42s %8s  %s  %s\n' "$(basename "$f")" \
      "$(du -h --apparent-size "$f" 2>/dev/null | cut -f1)" \
      "$(date -r "$f" '+%F %H:%M')" \
      "$(sed -n 1p "${f%.cms}.stand" 2>/dev/null || echo '(ohne stand)')"
  done
  [ "$n" -eq 0 ] && echo "  (leer)"
  echo "  $n Lieferung(en)"
  local sonst; sonst=$(find "$EINGANG" -mindepth 1 -maxdepth 1 ! -name '*.cms' ! -name '*.stand' 2>/dev/null | wc -l)
  [ "$sonst" -gt 0 ] && echo "  dazu $sonst weitere(r) Eintrag/Einträge — sie laufen mit derselben Frist aus"
  return 0
}

# ── pruefen: für die wöchentliche Wartung ────────────────────────────────────
# Endet mit Fehler, wenn die jüngste Lieferung zu alt ist oder die Aufbewahrung
# nicht greift. Gibt eine Zeile aus, die man ohne Nachdenken lesen kann.
pruefen() {
  local warn_tage="${AREGOLAND_BACKUP_WARN_TAGE:-2}"
  if [ ! -d "$EINGANG" ]; then
    echo "ERROR: no inbox ($EINGANG) — nothing has ever arrived"
    return 1
  fi
  local juengste
  juengste=$(find "$EINGANG" -maxdepth 1 -type f -name '*.cms' -printf '%T@ %p\n' 2>/dev/null | sort -rn | sed -n 1p | cut -d' ' -f2-)
  if [ -z "$juengste" ]; then
    echo "ERROR: not a single backup in the inbox"
    return 1
  fi
  local alter_tage
  alter_tage=$(( ( $(date +%s) - $(stat -c%Y "$juengste") ) / 86400 ))
  local anzahl
  anzahl=$(find "$EINGANG" -maxdepth 1 -type f -name '*.cms' 2>/dev/null | wc -l)

  local fehler=0
  if [ "$alter_tage" -gt "$warn_tage" ]; then
    echo "ERROR: the newest backup is $alter_tage days old ($(basename "$juengste"))"
    fehler=1
  fi
  # What the sender said about the newest delivery (2728) — a fresh package
  # is no backup when the database is not in it.
  local zustand
  zustand=$(sed -n 1p "${juengste%.cms}.stand" 2>/dev/null)
  if [[ ! "$zustand" =~ ^stand\ dateien=[0-9]+\ fehler=([0-9]+)\ datenbank=(ja|nein)$ ]]; then
    echo "ERROR: the newest backup ($(basename "$juengste")) carries no state from the sender (${zustand:-none}) — whether the app database is in it cannot be told; is \`deploy/backup-secrets.sh\` on the app server older than 2728?"
    fehler=1
  else
    if [ "${BASH_REMATCH[2]}" != ja ]; then
      echo "ERROR: the app database (spaces.db) is NOT in the newest backup ($(basename "$juengste")) — only the secrets arrived; the reason is in /root/backups/backup.log on the app server"
      fehler=1
    fi
    if [ "${BASH_REMATCH[1]}" -gt 0 ]; then
      echo "ERROR: the app server's backup run reported ${BASH_REMATCH[1]} error(s) for $(basename "$juengste") ($zustand) — see /root/backups/backup.log there"
      fehler=1
    fi
  fi
  # Gegenprobe zur Frist: nichts darf älter sein als die Aufbewahrung.
  if ! backup_place_is_safe "$EINGANG"; then
    echo "ERROR: $EINGANG is not an unambiguous backup folder — the cleanup deletes nothing there (R6)"
    fehler=1
  fi
  local zu_alt
  zu_alt=$(expired_in "$EINGANG" "$(( AUFBEWAHRUNG_TAGE * 86400 ))" | tr -cd '\0' | wc -c)
  if [ "$zu_alt" -gt 0 ]; then
    echo "ERROR: $zu_alt entr(y/ies) older than $AUFBEWAHRUNG_TAGE days — cleanup does not bite (R6)"
    fehler=1
  fi
  # Eine Lieferung pro Tag: deutlich weniger heißt, es fiel etwas aus.
  if [ "$anzahl" -lt 2 ] && [ "$alter_tage" -le "$warn_tage" ]; then
    echo "Note: only $anzahl backup(s) in the inbox — normal shortly after setup."
  fi

  [ "$fehler" -eq 1 ] && return 1
  echo "ok: $anzahl backup(s), newest $alter_tage days old with the app database, none past the retention period"
  return 0
}

# Kommt der Aufruf über SSH, ist es IMMER `annehmen` — egal was der Absender
# mitschickt. `SSH_ORIGINAL_COMMAND` ist Absender-Text und wird darum nicht
# als Befehl ausgewertet, sonst könnte er sich `stand` (Dateinamen) oder
# `aufraeumen` aussuchen — nur als Zustand der Lieferung aufgehoben, und nur
# in genau seiner Form (`zustand_ablegen`, 2728). Die übrigen Befehle gibt es
# nur direkt auf der Maschine.
if [ -n "${SSH_CONNECTION:-}" ]; then
  BEFEHL=annehmen
else
  BEFEHL="${1:-stand}"
fi

case "$BEFEHL" in
  annehmen)   annehmen ;;
  aufraeumen) aufraeumen ;;
  stand)      stand ;;
  pruefen)    pruefen ;;
  *)          echo "Befehle: annehmen | aufraeumen | stand | pruefen" >&2; exit 1 ;;
esac
