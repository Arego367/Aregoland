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
# Marge — warum das so sein MUSS, steht bei `ueber_der_frist`. Kleiner als ein
# Takt lässt zwangsläufig ein Zeitfenster offen, in dem etwas über der Frist
# liegt und kein Lauf es wegräumen kann.
AUFRAEUM_VORLAUF_MIN="${AREGOLAND_BACKUP_VORLAUF_MIN:-1440}"
# Deckel gegen eine Lieferung, die die Platte füllt. Die Datenbank liegt bei
# ~1 MB; 512 MB sind grosszügig und trotzdem eine Grenze.
MAX_BYTES="${AREGOLAND_BACKUP_MAX_BYTES:-536870912}"

log() { echo "[$(date '+%F %T')] [annahme] $*" >> "${AREGOLAND_BACKUP_LOG:-$HOME/annahme.log}"; }

# ── Was liegt über der Frist? ────────────────────────────────────────────────
# Nennt die Lieferungen, deren Alter über $1 Sekunden liegt — SEKUNDENGENAU.
#
# Warum nicht `find -mtime +N`: das rundet das Alter auf ganze Tage AB und
# verlangt dann „mehr als N" — es greift also erst ab N+1 vollen Tagen. Was
# täglich zur selben Uhrzeit entsteht, lebt damit einen ganzen Tag länger als
# zugesagt.
#
# Und warum der Vorlauf: er ist KEINE Sicherheitsmarge, sondern der eigene Takt
# des Aufräumens. Es läuft einmal am Tag. Alles, was nach einem Lauf über die
# Frist wandert, liegt bis zum nächsten Lauf über der Frist — bis zu 24 Stunden
# lang, und kein Aufräumen kann daran in dieser Zeit etwas ändern. Ein Aufräumen
# im Tagestakt hält „höchstens $AUFBEWAHRUNG_TAGE Tage" also nur ein, wenn es
# schon alles wegräumt, was vor seinem NÄCHSTEN Lauf die Frist erreicht — darum
# Vorlauf = ein voller Aufräum-Takt.
#
# Geprüft wird dagegen gegen die Frist selbst. So bleibt der Alarm ehrlich: er
# schlägt an, wenn das Aufräumen wirklich ausgefallen ist, und nicht dauernd
# wegen der Lücke zwischen zwei Läufen. Zu früh weggeräumt ist gegenüber R6
# harmlos, zu spät nicht.
ueber_der_frist() {
  local grenze; grenze=$(( $(date +%s) - $1 ))
  find "$EINGANG" -maxdepth 1 -type f -name '*.cms' ! -newermt "@$grenze" 2>/dev/null
}

# ── aufräumen: abgelaufene Lieferungen hart löschen ──────────────────────────
aufraeumen() {
  [ -d "$EINGANG" ] || return 0
  local weg=0
  while IFS= read -r datei; do
    rm -f "$datei" && weg=$((weg + 1))
  done < <(ueber_der_frist "$(( AUFBEWAHRUNG_TAGE * 86400 - AUFRAEUM_VORLAUF_MIN * 60 ))")
  # Die Zahl im Protokoll ist die Kante, an der WIRKLICH gelöscht wurde — nicht
  # die Frist. Beide stehen da, sonst liest sich ein Wurf bei 6 Tagen wie ein
  # Fehler gegen die 7-Tage-Zusage.
  [ "$weg" -gt 0 ] && log "$weg abgelaufene Lieferung(en) weggeräumt (ab $(( AUFBEWAHRUNG_TAGE * 1440 - AUFRAEUM_VORLAUF_MIN )) min Alter; Frist $AUFBEWAHRUNG_TAGE Tage, Vorlauf $AUFRAEUM_VORLAUF_MIN min)"
  return 0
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
  log "angenommen: $name ($groesse Bytes)"
  echo "OK $name $groesse"

  aufraeumen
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
    printf '  %-42s %8s  %s\n' "$(basename "$f")" \
      "$(du -h --apparent-size "$f" 2>/dev/null | cut -f1)" \
      "$(date -r "$f" '+%F %H:%M')"
  done
  [ "$n" -eq 0 ] && echo "  (leer)"
  echo "  $n Lieferung(en)"
}

# ── pruefen: für die wöchentliche Wartung ────────────────────────────────────
# Endet mit Fehler, wenn die jüngste Lieferung zu alt ist oder die Aufbewahrung
# nicht greift. Gibt eine Zeile aus, die man ohne Nachdenken lesen kann.
pruefen() {
  local warn_tage="${AREGOLAND_BACKUP_WARN_TAGE:-2}"
  if [ ! -d "$EINGANG" ]; then
    echo "FEHLER: kein Eingang ($EINGANG) — es ist nie etwas angekommen"
    return 1
  fi
  local juengste
  juengste=$(find "$EINGANG" -maxdepth 1 -type f -name '*.cms' -printf '%T@ %p\n' 2>/dev/null | sort -rn | sed -n 1p | cut -d' ' -f2-)
  if [ -z "$juengste" ]; then
    echo "FEHLER: keine einzige Sicherung im Eingang"
    return 1
  fi
  local alter_tage
  alter_tage=$(( ( $(date +%s) - $(stat -c%Y "$juengste") ) / 86400 ))
  local anzahl
  anzahl=$(find "$EINGANG" -maxdepth 1 -type f -name '*.cms' 2>/dev/null | wc -l)

  local fehler=0
  if [ "$alter_tage" -gt "$warn_tage" ]; then
    echo "FEHLER: jüngste Sicherung ist $alter_tage Tage alt ($(basename "$juengste"))"
    fehler=1
  fi
  # Gegenprobe zur Frist: nichts darf älter sein als die Aufbewahrung.
  local zu_alt
  zu_alt=$(ueber_der_frist "$(( AUFBEWAHRUNG_TAGE * 86400 ))" | wc -l)
  if [ "$zu_alt" -gt 0 ]; then
    echo "FEHLER: $zu_alt Sicherung(en) älter als $AUFBEWAHRUNG_TAGE Tage — Aufräumen greift nicht (R6)"
    fehler=1
  fi
  # Eine Lieferung pro Tag: deutlich weniger heißt, es fiel etwas aus.
  if [ "$anzahl" -lt 2 ] && [ "$alter_tage" -le "$warn_tage" ]; then
    echo "Hinweis: erst $anzahl Sicherung(en) im Eingang — normal kurz nach dem Einrichten."
  fi

  [ "$fehler" -eq 1 ] && return 1
  echo "in Ordnung: $anzahl Sicherung(en), jüngste $alter_tage Tage alt, keine über der Frist"
  return 0
}

# Kommt der Aufruf über SSH, ist es IMMER `annehmen` — egal was der Absender
# mitschickt. `SSH_ORIGINAL_COMMAND` ist Absender-Text und wird darum nicht
# ausgewertet, sonst könnte er sich `stand` (Dateinamen) oder `aufraeumen`
# aussuchen. Die übrigen Befehle gibt es nur direkt auf der Maschine.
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
