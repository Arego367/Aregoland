#!/bin/bash
# Aregoland-Sicherung: unersetzliche Dateien (Aufgabe 1095).
#
# WOZU: Auf den beiden Aregoland-Servern liegen Dateien, die per `.gitignore`
# (`secrets/`, `.env`, `signaling-server/data/`) niemals in ein Repo dürfen —
# das Repo ist öffentlich (R9). Genau die fehlen deshalb im täglichen
# Forgejo-Backup, das die KZ sich zieht: dort steckt alles Forgejo-seitige
# (Git-Repos, Issues, Actions-Geheimnisse), aber nichts hiervon. Nachgezählt am
# 12.08.2026: `spaces.db` kommt darin null mal vor.
#
# WAS DAVON WIRKLICH UNERSETZLICH IST: nur `spaces.db`. Dort stehen Konten,
# Häuser, Verknüpfungen und Push-Tokens — die gibt es nirgends sonst. Der Rest
# ist mit Aufwand ersetzbar, und das ist bewusst so bewertet (Aras, 1095c):
# `aregoland.jks` ist NUR der Upload-Schlüssel (wir liefern als AAB aus, damit
# ist Play App Signing zwingend und der eigentliche Signaturschlüssel liegt bei
# Google — ein verlorener Upload-Schlüssel wird auf Anfrage zurückgesetzt), die
# Google-Dienstkonten lassen sich neu erzeugen, `TURN_SECRET` und
# `AREGOLAND_ADMIN_TOKEN` neu setzen. Einzige weitere echte Einbuße:
# `tauri-signing.key` — ohne ihn können ausgelieferte Desktop-Installationen
# sich nicht mehr selbst aktualisieren.
#
# WARUM ES IM REPO LIEGT: Der Vorgänger lag als untracked Datei direkt im
# Checkout und verschwand am 24.06.2026 spurlos — vermutlich bei einem Aufräumen
# im selben Zug, in dem die Datenbank nach `signaling-server/data/` umzog. Sieben
# Wochen lang schrieb der Cron nur noch „not found" in sein Protokoll, ohne dass
# es jemandem auffiel. Aus dem Repo kann das nicht wieder passieren: der
# `git reset --hard` der Deploy-Workflows stellt die Datei her, statt sie
# wegzuräumen.
#
# LÄUFT AUF BEIDEN MASCHINEN. App-Server und Bau-Server halten seit dem
# Bau-Umzug verschiedene Teile; das Skript sichert, was es vorfindet, und sagt
# im Protokoll, was es nicht gefunden hat. Es steht bewusst kein Host-Name im
# Skript (R9: das Repo ist öffentlich lesbar) — es gibt keinen Zugriff auf die
# jeweils andere Maschine, jede sichert sich selbst.
#
# WAS GESICHERT WIRD
#  • `signaling-server/.env` — CREDENTIAL_KEY, TURN_SECRET, Admin- und
#    Support-Token. Die kritischste Datei überhaupt.
#  • `signaling-server/data/spaces.db` — über die SQLite-Backup-API, nicht per
#    `cp`: die Datenbank läuft im WAL-Modus, dort liegen die jüngsten
#    Änderungen in `-wal` statt in der Hauptdatei. Ein `cp` der Hauptdatei
#    allein ergibt einen veralteten oder halben Stand.
#  • `secrets/` — Android-Keystore, Play-Dienstkonto, Desktop-Signaturschlüssel,
#    Upload-Zertifikat.
#  • `signaling-server/data/fcm-service-account.json` — Push-Dienstkonto.
#
# ZWEI TÖPFE, WEIL ZWEI VÖLLIG VERSCHIEDENE DINGE:
#
#  • `schluessel/` — unersetzliche Betriebs-Geheimnisse (Keystore, Signatur-
#    schlüssel, `.env`). Das sind KEINE Nutzerdaten, sie tragen keine Frist und
#    werden NIE wegrotiert. Eine Sicherung, die nach ein paar Tagen verfällt,
#    wäre für einen Signierschlüssel gar keine Sicherung. Es liegt immer der
#    aktuelle Stand da; ändert sich eine Datei je, wandert die alte Fassung als
#    `<name>.<datum>.alt` daneben, statt überschrieben zu werden.
#    Fehlt eine Quelle, bleibt eine vorhandene Kopie unangetastet liegen — die
#    beiden Maschinen halten verschiedene Teile, und eine Kopie wegzuwerfen,
#    nur weil sie hier gerade nicht im Original liegt, wäre genau der falsche
#    Reflex.
#
#  • `db/<datum>/` — die Datenbank, und NUR die wird rotiert. Sie trägt
#    Kategorien mit sehr kurzen zugesagten Fristen (3 Tage für `user_directory`
#    und `invite_registry`). Jeder Tag, den eine Kopie länger liegt, verlängert
#    faktisch genau diese öffentlich zugesagte Frist (R6) — eine gelöschte Zeile
#    lebt in der Sicherung weiter. Darum eine knappe Aufbewahrung, die trotzdem
#    über ein Wochenende trägt.
#    Abgelaufenes geht hier NICHT in die Datenmülltonne, sondern hart weg. P6
#    nimmt genau diesen Fall aus: bei einer Datenart mit zugesagter Frist würde
#    die Tonne die Frist um ihre eigene Standzeit (30 Tage) noch einmal
#    verlängern — das Gegenteil des Zwecks. Die Tonne ist für Dateien vom Server
#    selbst gedacht, nicht für das, was an Nutzerdaten in ihnen steht.
#
# Die Trennung ist nicht kosmetisch: in einem gemeinsamen Topf hätte die
# R6-Rotation den Android-Keystore mitgerissen.
#
# NICHT ABGEDECKT: Die Kopie liegt auf derselben Maschine wie das Original —
# gegen einen Plattenausfall hilft das nicht. Für die Schlüssel ist das
# entschieden (Aras, 1095c): keine Kopie außer Haus, im Verlustfall werden sie
# neu erzeugt. Für die Datenbank steht es offen — sie ist der einzige Posten,
# den niemand neu erzeugen kann. Verschlüsselung ist ein eigenes Thema (1093).
#
# BEFEHLE
#   backup-secrets.sh sichern      Eine Sicherung anlegen und Abgelaufenes wegräumen
#   backup-secrets.sh stand        Was liegt da, wie alt ist die jüngste Sicherung
#   backup-secrets.sh pruefen      Endet mit Fehler, wenn die jüngste zu alt ist
#   backup-secrets.sh einrichten   Täglichen Cron-Eintrag setzen
#
# Ohne Befehl: `sichern`. Läuft als root.

set -uo pipefail

CHECKOUT="${AREGOLAND_CHECKOUT:-/root/Aregoland}"
ZIEL_WURZEL="${AREGOLAND_BACKUP_DIR:-/root/backups/aregoland}"
# Wie lange ein Datenbank-Stand liegen bleibt. Kurz halten — siehe Kopf (R6).
# Gilt NUR für `db/`; Schlüssel werden nie rotiert.
AUFBEWAHRUNG_TAGE="${AREGOLAND_BACKUP_TAGE:-7}"
# Ab welchem Alter `pruefen` den jüngsten Datenbank-Stand als zu alt meldet.
WARN_ALTER_TAGE="${AREGOLAND_BACKUP_WARN_TAGE:-2}"

HEUTE="$(date +%Y%m%d)"
SCHLUESSEL="$ZIEL_WURZEL/schluessel"
DB_WURZEL="$ZIEL_WURZEL/db"
ZIEL_DB="$DB_WURZEL/$HEUTE"

log() { echo "[$(date '+%F %T')] [sicherung] $*"; }

# Grösse eines Ordners, oder „—" wenn es ihn auf dieser Maschine nicht gibt.
groesse_von() {
  [ -d "$1" ] || { echo "—"; return 0; }
  du -sh "$1" 2>/dev/null | cut -f1
}

# Zählt mit, was diese Runde geklappt hat und was nicht.
GESICHERT=0
FEHLER=0

# ── einen Schlüssel auffrischen ──────────────────────────────────────────────
# Fehlt die Quelle, ist das kein Fehler und die vorhandene Kopie bleibt liegen:
# die beiden Maschinen halten verschiedene Teile, und eine Sicherung
# wegzuwerfen, weil das Original hier nicht liegt, wäre der falsche Reflex.
# Hat sich der Inhalt geändert, wandert die alte Fassung zur Seite statt
# überschrieben zu werden — bei einem Signierschlüssel wäre ein stilles
# Überschreiben der teuerste denkbare Fehler.
hole_schluessel() {
  local quelle="$1" name="${2:-}"
  [ -n "$name" ] || name="$(basename "$quelle")"
  if [ ! -f "$quelle" ]; then
    if [ -f "$SCHLUESSEL/$name" ]; then
      log "nicht auf dieser Maschine, vorhandene Kopie bleibt: $name"
    else
      log "übersprungen (nicht vorhanden): $quelle"
    fi
    return 0
  fi
  mkdir -p "$SCHLUESSEL" || { log "FEHLER: $SCHLUESSEL nicht anlegbar"; FEHLER=$((FEHLER + 1)); return 1; }
  chmod 700 "$SCHLUESSEL" 2>/dev/null
  local ziel="$SCHLUESSEL/$name"

  if [ -f "$ziel" ] && ! cmp -s "$quelle" "$ziel"; then
    local beiseite="$ziel.$HEUTE.alt"
    if mv "$ziel" "$beiseite" 2>/dev/null; then
      log "ACHTUNG: $name hat sich geändert — alte Fassung liegt als $(basename "$beiseite")"
    fi
  fi

  if cp -p "$quelle" "$ziel"; then
    chmod 600 "$ziel" 2>/dev/null
    GESICHERT=$((GESICHERT + 1))
    log "gesichert: $quelle"
  else
    log "FEHLER beim Kopieren: $quelle"
    FEHLER=$((FEHLER + 1))
  fi
}

# ── ganzen Schlüssel-Ordner auffrischen (flach, nur Dateien) ─────────────────
hole_schluessel_ordner() {
  local quelle="$1"
  if [ ! -d "$quelle" ]; then
    log "übersprungen (nicht vorhanden): $quelle"
    return 0
  fi
  local leer=1
  for f in "$quelle"/*; do
    [ -f "$f" ] || continue
    leer=0
    hole_schluessel "$f"
  done
  [ "$leer" -eq 1 ] && log "übersprungen (leer): $quelle"
  return 0
}

# ── Datenbank konsistent sichern ─────────────────────────────────────────────
# `.backup` benutzt die SQLite-Backup-API: sie zieht den WAL-Inhalt mit ein und
# arbeitet auf einer laufenden Datenbank, ohne den Server anzuhalten. Ein
# blosses `cp` der Hauptdatei ließe die jüngsten Änderungen im `-wal` liegen.
hole_datenbank() {
  local quelle="$1"
  if [ ! -f "$quelle" ]; then
    log "übersprungen (nicht vorhanden): $quelle"
    return 0
  fi
  mkdir -p "$ZIEL_DB" || { log "FEHLER: $ZIEL_DB nicht anlegbar"; FEHLER=$((FEHLER + 1)); return 1; }
  chmod 700 "$ZIEL_DB" 2>/dev/null
  local ziel="$ZIEL_DB/$(basename "$quelle")"

  if ! command -v sqlite3 >/dev/null 2>&1; then
    log "FEHLER: sqlite3 fehlt — Datenbank NICHT gesichert (ein cp wäre ein halber Stand)"
    FEHLER=$((FEHLER + 1))
    return 1
  fi

  if sqlite3 "file:$quelle?mode=ro" ".backup '$ziel'" 2>/dev/null; then
    chmod 600 "$ziel" 2>/dev/null
    # Gegenprobe: eine unlesbare Kopie ist schlimmer als keine, weil sie im
    # Ernstfall erst beim Zurückspielen auffällt.
    if sqlite3 "$ziel" "PRAGMA integrity_check;" 2>/dev/null | head -1 | grep -qx "ok"; then
      GESICHERT=$((GESICHERT + 1))
      log "gesichert (konsistent, geprüft): $quelle"
    else
      log "FEHLER: Kopie von $quelle besteht die Integritätsprüfung nicht"
      FEHLER=$((FEHLER + 1))
    fi
  else
    log "FEHLER beim Sichern der Datenbank: $quelle"
    FEHLER=$((FEHLER + 1))
  fi
}

# ── sichern ──────────────────────────────────────────────────────────────────
cmd_sichern() {
  mkdir -p "$ZIEL_WURZEL" || { log "FEHLER: $ZIEL_WURZEL nicht anlegbar"; return 1; }
  chmod 700 "$ZIEL_WURZEL" 2>/dev/null

  log "Sicherung nach $ZIEL_WURZEL"

  # Unersetzlich, ohne Frist — wird nie rotiert.
  hole_schluessel "$CHECKOUT/signaling-server/.env" "signaling.env"
  hole_schluessel "$CHECKOUT/signaling-server/data/fcm-service-account.json"
  # Auf dem Bau-Server liegen hier Keystore und Play-Dienstkonto, auf dem
  # App-Server nur der Desktop-Schlüssel — genommen wird, was da ist.
  hole_schluessel_ordner "$CHECKOUT/secrets"

  # Nutzerdaten mit zugesagten Fristen — nur das hier wird rotiert.
  hole_datenbank "$CHECKOUT/signaling-server/data/spaces.db"

  chmod -R go-rwx "$SCHLUESSEL" "$DB_WURZEL" 2>/dev/null

  if [ "$GESICHERT" -eq 0 ]; then
    # Der Fehler, der sieben Wochen unbemerkt blieb, sah genau so aus: der Lauf
    # tat nichts und niemand merkte es. Darum ist „nichts gesichert" ein Fehler,
    # kein stiller Erfolg.
    log "FEHLER: nichts gesichert — stimmt AREGOLAND_CHECKOUT ($CHECKOUT)?"
    rmdir "$ZIEL_DB" 2>/dev/null
    return 1
  fi

  [ -d "$ZIEL_DB" ] && ln -sfn "$ZIEL_DB" "$DB_WURZEL/latest"
  log "fertig: $GESICHERT Dateien, $FEHLER Fehler — Schlüssel $(groesse_von "$SCHLUESSEL"), Datenbank $(groesse_von "$DB_WURZEL")"

  cmd_aufraeumen
  [ "$FEHLER" -eq 0 ]
}

# ── Abgelaufene Datenbank-Stände wegräumen ───────────────────────────────────
# Hart löschen, nicht in die Mülltonne — Begründung im Kopf (R6/P6). Fasst NUR
# `db/` an: Schlüssel haben keine Frist und werden nie rotiert.
cmd_aufraeumen() {
  [ -d "$DB_WURZEL" ] || return 0
  local weg=0
  for ordner in "$DB_WURZEL"/*; do
    [ -d "$ordner" ] || continue
    local name
    name="$(basename "$ordner")"
    # Nur eigene Datums-Ordner anfassen, damit ein danebengelegter Ordner
    # nicht aus Versehen mitgeht.
    [[ "$name" =~ ^[0-9]{8}$ ]] || continue
    [ "$name" = "$HEUTE" ] && continue
    local alter_tage
    alter_tage=$(( ( $(date +%s) - $(date -d "$name" +%s 2>/dev/null || echo 0) ) / 86400 ))
    if [ "$alter_tage" -gt "$AUFBEWAHRUNG_TAGE" ]; then
      rm -rf "$ordner" && weg=$((weg + 1)) && log "abgelaufen, weggeräumt: db/$name ($alter_tage Tage)"
    fi
  done
  [ "$weg" -gt 0 ] && log "$weg abgelaufene(r) Datenbank-Stand/Stände weggeräumt"
  return 0
}

# ── stand ────────────────────────────────────────────────────────────────────
cmd_stand() {
  if [ ! -d "$ZIEL_WURZEL" ]; then
    echo "Kein Sicherungs-Verzeichnis: $ZIEL_WURZEL"
    return 1
  fi
  echo "Sicherung in $ZIEL_WURZEL"
  echo
  echo "Schlüssel (unersetzlich, ohne Frist, wird nie rotiert):"
  if [ -d "$SCHLUESSEL" ] && [ -n "$(ls -A "$SCHLUESSEL" 2>/dev/null)" ]; then
    for f in "$SCHLUESSEL"/*; do
      [ -f "$f" ] || continue
      # Echte Dateigrösse, nicht der belegte Block: ein 4350-Byte-Keystore als
      # „8.0K" zu lesen schickt beim Nachprüfen auf eine falsche Spur.
      printf '  %-34s %7s  vom %s\n' "$(basename "$f")" \
        "$(du -h --apparent-size "$f" 2>/dev/null | cut -f1)" "$(date -r "$f" +%F 2>/dev/null)"
    done
  else
    echo "  (keine)"
  fi
  echo
  echo "Datenbank (Aufbewahrung: $AUFBEWAHRUNG_TAGE Tage — R6):"
  local gefunden=0
  for ordner in "$DB_WURZEL"/*; do
    [ -d "$ordner" ] || continue
    local name
    name="$(basename "$ordner")"
    [[ "$name" =~ ^[0-9]{8}$ ]] || continue
    gefunden=1
    local alter_tage
    alter_tage=$(( ( $(date +%s) - $(date -d "$name" +%s 2>/dev/null || echo 0) ) / 86400 ))
    printf '  %s  %7s  %2d Tage alt\n' \
      "$name" "$(du -sh "$ordner" 2>/dev/null | cut -f1)" "$alter_tage"
  done
  [ "$gefunden" -eq 0 ] && echo "  (keine)"
  return 0
}

# ── pruefen ──────────────────────────────────────────────────────────────────
# Prüft, was auf DIESER Maschine zu erwarten ist — der Bau-Server hat keine
# Datenbank, der App-Server keinen Keystore. Bei den Schlüsseln zählt nicht das
# Datum (die ändern sich nie), sondern ob die Kopie mit dem Original
# übereinstimmt: eine abweichende Sicherung fiele sonst erst im Ernstfall auf.
cmd_pruefen() {
  local fehler=0

  for quelle in "$CHECKOUT/secrets"/* "$CHECKOUT/signaling-server/data/fcm-service-account.json"; do
    [ -f "$quelle" ] || continue
    local kopie="$SCHLUESSEL/$(basename "$quelle")"
    if [ ! -f "$kopie" ]; then
      echo "FEHLER: nicht gesichert: $(basename "$quelle")"
      fehler=$((fehler + 1))
    elif ! cmp -s "$quelle" "$kopie"; then
      echo "FEHLER: Sicherung weicht vom Original ab: $(basename "$quelle")"
      fehler=$((fehler + 1))
    fi
  done
  if [ -f "$CHECKOUT/signaling-server/.env" ]; then
    if ! cmp -s "$CHECKOUT/signaling-server/.env" "$SCHLUESSEL/signaling.env" 2>/dev/null; then
      echo "FEHLER: signaling.env fehlt oder weicht ab"
      fehler=$((fehler + 1))
    fi
  fi

  # Datenbank nur prüfen, wo eine läuft.
  if [ -f "$CHECKOUT/signaling-server/data/spaces.db" ]; then
    local juengste=""
    for ordner in "$DB_WURZEL"/*; do
      [ -d "$ordner" ] || continue
      local name
      name="$(basename "$ordner")"
      [[ "$name" =~ ^[0-9]{8}$ ]] || continue
      [ "$name" \> "$juengste" ] && juengste="$name"
    done
    if [ -z "$juengste" ]; then
      echo "FEHLER: gar kein Datenbank-Stand in $DB_WURZEL"
      fehler=$((fehler + 1))
    else
      local alter_tage
      alter_tage=$(( ( $(date +%s) - $(date -d "$juengste" +%s 2>/dev/null || echo 0) ) / 86400 ))
      if [ "$alter_tage" -gt "$WARN_ALTER_TAGE" ]; then
        echo "FEHLER: jüngster Datenbank-Stand ist $alter_tage Tage alt ($juengste)"
        fehler=$((fehler + 1))
      fi
    fi
  fi

  if [ "$fehler" -gt 0 ]; then
    echo "$fehler Beanstandung(en)."
    return 1
  fi
  echo "in Ordnung: alles Vorhandene ist gesichert und stimmt mit dem Original überein"
  return 0
}

# ── einrichten ───────────────────────────────────────────────────────────────
cmd_einrichten() {
  local selbst
  selbst="$(readlink -f "$0")"
  local zeile="30 3 * * * $selbst sichern >> /root/backups/backup.log 2>&1"
  local bestand
  bestand="$(crontab -l 2>/dev/null | grep -v 'backup-secrets.sh')"
  printf '%s\n%s\n' "$bestand" "$zeile" | grep -v '^$' | crontab -
  log "Cron gesetzt: $zeile"
  crontab -l | grep backup-secrets
}

case "${1:-sichern}" in
  sichern)    cmd_sichern ;;
  stand)      cmd_stand ;;
  pruefen)    cmd_pruefen ;;
  aufraeumen) cmd_aufraeumen ;;
  einrichten) cmd_einrichten ;;
  *)          echo "Befehle: sichern | stand | pruefen | aufraeumen | einrichten"; exit 1 ;;
esac
