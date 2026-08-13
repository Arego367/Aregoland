#!/bin/bash
# Aregoland-Sicherung (Aufgabe 1095).
#
# WOZU: Auf den Aregoland-Servern liegen Dateien, die per `.gitignore`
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
# Google), die Google-Dienstkonten lassen sich neu erzeugen, `TURN_SECRET` und
# `AREGOLAND_ADMIN_TOKEN` neu setzen. Einzige weitere echte Einbuße:
# `tauri-signing.key` — ohne ihn können ausgelieferte Desktop-Installationen
# sich nicht mehr selbst aktualisieren.
#
# ── WIE ES LÄUFT (Aras' Vorgaben aus 1095f) ─────────────────────────────────
#
# App-Server (hat die Datenbank) → SENDEN:
#   Konsistente Kopie ziehen, kurzlebige Daten herauslöschen, zusammen mit den
#   Geheimnissen dieser Maschine in ein Paket packen, VERSCHLÜSSELN und zum
#   Forgejo-Server schicken. Lokal bleibt nichts liegen — „nicht auf dem App
#   Server, da brauchen wir es definitiv nicht".
#
# Forgejo-/Bau-Server (ist das Ziel) → LOKAL SICHERN:
#   Nimmt die Lieferungen über `backup-annehmen.sh` als eigener Benutzer
#   `aregoland-backup` an, abgegrenzt von Forgejo selbst. Seine EIGENEN
#   Geheimnisse (Keystore & Co.) sichert er zusätzlich verschlüsselt neben sich
#   — das schützt nicht gegen Plattenausfall (bewusst nicht, siehe oben),
#   sondern gegen versehentliches Löschen. Genau so ist der Vorgänger dieses
#   Skripts verschwunden.
#
# Welche Rolle gilt, entscheidet allein `secrets/backup-ziel.env`: ist sie da,
# wird gesendet, sonst lokal gesichert. Der Ziel-Host steht dort und NICHT im
# Repo (R9).
#
# ── VERSCHLÜSSELUNG ─────────────────────────────────────────────────────────
# `openssl cms` (CMS/RFC 5652, hybrid: AES-256 für die Daten, RSA für den
# AES-Schlüssel) — ein Standard-Verfahren, kein Eigenbau (A13), und openssl ist
# Systemwerkzeug, also keine neue Fremd-Abhängigkeit (P2).
# Auf den Servern liegt NUR das Zertifikat: damit lässt sich verschlüsseln, aber
# nichts entschlüsseln. Der private Schlüssel liegt allein auf der KZ
# (`/root/kz/state/backup-schluessel/privat.pem`). Wer eine dieser Maschinen
# übernimmt, bekommt die Nutzerdaten trotzdem nicht.
# Zurückholen:
#   openssl cms -decrypt -binary -inform DER -in <datei>.cms \
#     -inkey /root/kz/state/backup-schluessel/privat.pem | tar xz
#
# ── WAS BEWUSST NICHT MITGESICHERT WIRD (Aras, 1095f) ───────────────────────
# Kurzlebige Daten fliegen VOR dem Verschlüsseln aus der Kopie — welche genau,
# steht bei `FLUECHTIGE_TABELLEN` weiter unten.
# Aras: „macht eh kein Sinn das zu schützen, wer grade auffindbar sein will? Wir
# sparen Daten und Aufwand und Nutzer behalten unser Versprechen." Genau das ist
# der Punkt: eine Sicherung verlängert faktisch jede Frist um ihre eigene
# Aufbewahrung. Bei 24 Stunden Zusage und 7 Tagen Sicherung wären das bis zu
# acht Tage — die Zusage auf der öffentlichen Seite stimmte nicht mehr (R6).
# Das Auswahlkriterium ist darum nicht „ist es unwichtig". Es sind ZWEI Fragen,
# gleichrangig — eine Kategorie bleibt draußen, wenn EINE von beiden zutrifft:
#
#   1. Ist die öffentlich zugesagte Frist kürzer als die Aufbewahrung dieser
#      Sicherung? (R6 — die Zusage auf der öffentlichen Seite muss stimmen.)
#      Die Liste ist gegen `public/konto-loeschen.html` abgeglichen; nach ihr ist
#      die kürzeste verbleibende Frist 30 Tage, dort fällt die Sicherungsdauer
#      nicht ins Gewicht. Wer eine Frist im Server verkürzt, prüft gegen.
#
#   2. Würde eine Wiederherstellung einen ZUGANG wiederbeleben, den jemand
#      absichtlich beendet hat? (1150.) Das ist die schwerere der beiden und
#      hängt an gar keiner Frist. `DELETE /invite/:code` ist der Knopf, mit dem
#      ein Gründer eine Tür zumacht — eine Sicherung, die sie ein halbes Jahr
#      später wieder aufsperrt, macht aus dem Knopf einen Vorschlag. Er merkt es
#      nicht einmal: eine verlässliche Liste seiner ausgestellten Codes hat er
#      nicht (das Gerät weiß nach einem Neustart nicht mehr, was es ausgestellt
#      hat). Ein wiederbelebter Zugang, den niemand sehen kann, ist das Gegenteil
#      von S6. Dagegen steht wenig: ein Code ist in einem Handgriff neu
#      ausgestellt. Ein kleiner sichtbarer Verlust wiegt leichter als ein stilles
#      Wiederaufsperren — und S2 zeigt in dieselbe Richtung, die Sicherung ist
#      die langlebigste Kopie, die wir überhaupt anlegen.
#
# Frage 2 zieht weiter als Frage 1: Alles, was selbst ein Zugangsweg ist —
# Codes, Einladungen, Kopplungs-Anfragen, Antwort-Schlüssel — gehört unabhängig
# von seiner Frist hinaus. Wer eine neue Tabelle dieser Art anlegt, trägt sie
# hier ein, ohne erst auf eine Frist zu schauen.
#
# ABER: „hat mit Zugang zu tun" ist kein Kriterium. Der Maßstab dahinter ist
# **die Sicherung darf keine Entscheidung eines Menschen rückgängig machen** —
# und der wirkt in BEIDE Richtungen:
#   * Was jemand geöffnet und dann zugemacht hat, darf nicht zurückkommen.
#     Das ist Frage 2, und es heißt: RAUS aus der Sicherung.
#   * Was jemand gesperrt hat, darf nicht verschwinden. Dieselbe Regel, andere
#     Richtung, und es heißt: DRIN BLEIBEN. `device_revocation` und die
#     Bann-Listen (`aregoland_contact_bans`, `aregoland_soft_blocks`,
#     `aregoland_space_bans`) gehören darum ausdrücklich hinein — fehlten sie
#     nach einer Wiederherstellung, wäre ein widerrufenes Gerät wieder gültig
#     und ein Bann aufgehoben. Derselbe Schaden, nur mit umgekehrtem Vorzeichen.
# Die Frage bei einer neuen Tabelle ist also nicht, ob sie mit Zugang zu tun
# hat, sondern auf welcher Seite die Entscheidung stand.
# Herausgelöscht wird nur in der KOPIE, nie am Original, und mit `VACUUM`
# hinterher: ein blosses DELETE lässt die Bytes als freie Seiten in der Datei
# stehen, sie wären in der Sicherung weiterhin lesbar.
#
# BEFEHLE
#   backup-secrets.sh sichern      Sichern (senden oder lokal, je nach Rolle)
#   backup-secrets.sh stand        Was liegt da
#   backup-secrets.sh pruefen      Endet mit Fehler, wenn etwas nicht stimmt
#   backup-secrets.sh einrichten   Täglichen Cron-Eintrag setzen
#
# Ohne Befehl: `sichern`. Läuft als root.

set -uo pipefail

CHECKOUT="${AREGOLAND_CHECKOUT:-/root/Aregoland}"
ZERTIFIKAT="${AREGOLAND_BACKUP_ZERT:-$CHECKOUT/secrets/backup-zertifikat.pem}"
ZIEL_DATEI="${AREGOLAND_BACKUP_ZIEL_DATEI:-$CHECKOUT/secrets/backup-ziel.env}"
# Nur für die Rolle „lokal sichern" (Forgejo-Server).
LOKAL_DIR="${AREGOLAND_BACKUP_DIR:-/root/backups/aregoland}"
AUFBEWAHRUNG_TAGE="${AREGOLAND_BACKUP_TAGE:-7}"
WARN_ALTER_TAGE="${AREGOLAND_BACKUP_WARN_TAGE:-2}"

# Was nicht in die Sicherung gehört — die beiden Fragen stehen im Kopf. Hinter
# jedem Eintrag steht, WELCHE der beiden ihn hier hält (1 = kurze zugesagte
# Frist, 2 = wäre ein wiederbelebter Zugang). Frage 1 ist am 13.08.2026 gegen
# `public/konto-loeschen.html` abgeglichen: dort gibt es genau fünf Angaben
# unter 30 Tagen, alle stehen hier; die nächstkürzere Frist danach sind 30 Tage.
#   user_directory             [1] 3 Tage ohne Aktualisierung
#   invite_registry            [2] Frist war 3 Tage und ist es seit 1150 nicht
#                                  mehr (bis zum Ablauf des Codes, ohne
#                                  Ablaufdatum 1 Jahr) — Frage 1 trägt hier also
#                                  nicht mehr, Frage 2 dafür umso deutlicher:
#                                  ein widerrufener Einladungscode darf nicht
#                                  aus einer Sicherung zurückkommen.
#   pairing_codes              [1+2] 5 Minuten, und ein Kopplungs-Code ist ein Zugang
#   codes                      [1+2] 5 Minuten (lebt nur im Arbeitsspeicher, hier zur Sicherheit)
#   reminder_schedule          [1] Reste 24 Stunden nach dem Termin
#   space_node_pending_claims  [1+2] eingelöste Kopplungs-Anfragen 24 Stunden
FLUECHTIGE_TABELLEN="user_directory invite_registry pairing_codes codes reminder_schedule space_node_pending_claims"

HEUTE="$(date +%Y%m%d)"
log() { echo "[$(date '+%F %T')] [sicherung] $*"; }

GESICHERT=0
FEHLER=0
ARBEIT=""
aufraeumen_arbeit() { [ -n "$ARBEIT" ] && rm -rf "$ARBEIT"; }
trap aufraeumen_arbeit EXIT

# ── Datenbank konsistent kopieren und bereinigen ─────────────────────────────
# `.backup` nutzt die SQLite-Backup-API: sie zieht den WAL-Inhalt mit ein und
# arbeitet auf der laufenden Datenbank. Ein blosses `cp` der Hauptdatei liefert
# einen veralteten Stand — gemessen am 12.08.2026 waren es 4,5 Stunden.
hole_datenbank() {
  local quelle="$1" ziel="$2"
  [ -f "$quelle" ] || return 1
  command -v sqlite3 >/dev/null 2>&1 || { log "FEHLER: sqlite3 fehlt — ein cp wäre ein halber Stand"; return 1; }

  sqlite3 "file:$quelle?mode=ro" ".backup '$ziel'" 2>/dev/null || { log "FEHLER beim Kopieren der Datenbank"; return 1; }

  # Kurzlebiges raus — nur hier in der Kopie.
  local geleert=""
  for t in $FLUECHTIGE_TABELLEN; do
    sqlite3 "$ziel" "SELECT 1 FROM sqlite_master WHERE type='table' AND name='$t';" 2>/dev/null | grep -q 1 || continue
    sqlite3 "$ziel" "DELETE FROM $t;" 2>/dev/null && geleert="$geleert $t"
  done
  # Ohne VACUUM blieben die gelöschten Zeilen als freie Seiten in der Datei
  # stehen und wären in der Sicherung weiter lesbar.
  sqlite3 "$ziel" "VACUUM;" 2>/dev/null || { log "FEHLER: VACUUM misslungen — Kopie verworfen, sie trüge gelöschte Daten weiter"; return 1; }
  [ -n "$geleert" ] && log "kurzlebige Daten aus der Kopie entfernt:$geleert"

  sqlite3 "$ziel" "PRAGMA integrity_check;" 2>/dev/null | head -1 | grep -qx "ok" \
    || { log "FEHLER: Kopie besteht die Integritätsprüfung nicht"; return 1; }
  return 0
}

# ── Paket schnüren: alles, was diese Maschine sichern soll ───────────────────
paket_schnueren() {
  local ordner="$1"
  mkdir -p "$ordner" || return 1

  if [ -f "$CHECKOUT/signaling-server/data/spaces.db" ]; then
    if hole_datenbank "$CHECKOUT/signaling-server/data/spaces.db" "$ordner/spaces.db"; then
      GESICHERT=$((GESICHERT + 1)); log "gesichert (konsistent, bereinigt, geprüft): spaces.db"
    else
      FEHLER=$((FEHLER + 1))
    fi
  fi

  # Geheimnisse dieser Maschine — genommen wird, was da ist.
  [ -f "$CHECKOUT/signaling-server/.env" ] && {
    cp -p "$CHECKOUT/signaling-server/.env" "$ordner/signaling.env" && {
      GESICHERT=$((GESICHERT + 1)); log "gesichert: signaling-server/.env"; }
  }
  [ -f "$CHECKOUT/signaling-server/data/fcm-service-account.json" ] && {
    cp -p "$CHECKOUT/signaling-server/data/fcm-service-account.json" "$ordner/" && {
      GESICHERT=$((GESICHERT + 1)); log "gesichert: fcm-service-account.json"; }
  }
  if [ -d "$CHECKOUT/secrets" ]; then
    for f in "$CHECKOUT/secrets"/*; do
      [ -f "$f" ] || continue
      # Das eigene Zertifikat und die Ziel-Angabe sind kein Geheimnis und
      # jederzeit neu herstellbar — die brauchen keinen Platz im Paket.
      case "$(basename "$f")" in backup-zertifikat.pem|backup-ziel.env) continue ;; esac
      cp -p "$f" "$ordner/" && { GESICHERT=$((GESICHERT + 1)); log "gesichert: secrets/$(basename "$f")"; }
    done
  fi
  return 0
}

# ── Paket verschlüsseln ──────────────────────────────────────────────────────
verschluesseln() {
  local ordner="$1" ziel="$2"
  [ -f "$ZERTIFIKAT" ] || { log "FEHLER: Zertifikat fehlt ($ZERTIFIKAT) — ohne Verschlüsselung wird nichts abgelegt"; return 1; }
  tar czf - -C "$ordner" . 2>/dev/null \
    | openssl cms -encrypt -aes-256-cbc -binary -outform DER -out "$ziel" "$ZERTIFIKAT" 2>/dev/null \
    || { log "FEHLER beim Verschlüsseln"; return 1; }
  [ -s "$ziel" ] || { log "FEHLER: verschlüsseltes Paket ist leer"; return 1; }
  return 0
}

# ── sichern ──────────────────────────────────────────────────────────────────
cmd_sichern() {
  # Aufräumen ZUERST, nicht am Ende: sonst bleibt Abgelaufenes über der Frist
  # liegen, sobald das Sichern selbst scheitert (fehlendes Zertifikat, Ziel
  # nicht erreichbar). Die Frist gilt unabhängig davon, ob eine neue Sicherung
  # zustande kommt — R6.
  cmd_aufraeumen

  ARBEIT="$(mktemp -d /tmp/aregoland-sicherung-XXXXXX)" || { log "FEHLER: kein Arbeitsordner"; return 1; }
  chmod 700 "$ARBEIT"
  local roh="$ARBEIT/inhalt" paket="$ARBEIT/paket.cms"

  paket_schnueren "$roh"
  if [ "$GESICHERT" -eq 0 ]; then
    # Der Fehler, der sieben Wochen unbemerkt blieb, sah genau so aus: der Lauf
    # tat nichts und niemand merkte es. Darum ist „nichts gesichert" ein Fehler.
    log "FEHLER: nichts gefunden — stimmt AREGOLAND_CHECKOUT ($CHECKOUT)?"
    return 1
  fi

  verschluesseln "$roh" "$paket" || return 1
  # Die unverschlüsselte Zwischenstufe geht sofort weg, nicht erst am Ende.
  rm -rf "$roh"
  local groesse; groesse=$(stat -c%s "$paket" 2>/dev/null || echo 0)

  if [ -f "$ZIEL_DATEI" ]; then
    # ── Rolle: senden (App-Server) ──
    # shellcheck disable=SC1090
    . "$ZIEL_DATEI"
    local host="${AREGOLAND_BACKUP_ZIEL_HOST:-}" user="${AREGOLAND_BACKUP_ZIEL_USER:-}" port="${AREGOLAND_BACKUP_ZIEL_PORT:-22}"
    [ -n "$host" ] && [ -n "$user" ] || { log "FEHLER: $ZIEL_DATEI ohne Host/User"; return 1; }

    local antwort rc
    # -T: kein Terminal anfordern, sonst warnt ssh in jede Protokollzeile hinein.
    antwort=$(timeout 300 ssh -T -o BatchMode=yes -o ConnectTimeout=20 -p "$port" "$user@$host" < "$paket" 2>&1)
    rc=$?
    # Erst die Bestätigung der Gegenstelle macht den Lauf gültig. Ein stiller
    # Abbruch mitten in der Übertragung darf nicht als Erfolg durchgehen — der
    # Empfänger prüft dafür das Format und antwortet nur dann mit „OK".
    if [ "$rc" -ne 0 ] || ! echo "$antwort" | grep -q "^OK "; then
      log "FEHLER beim Senden (Code $rc): ${antwort:-keine Antwort}"
      return 1
    fi
    log "gesendet und bestätigt: $antwort ($groesse Bytes verschlüsselt)"
    log "fertig: $GESICHERT Dateien, $FEHLER Fehler — lokal bleibt nichts liegen"
    return "$FEHLER"
  fi

  # ── Rolle: lokal sichern (Forgejo-Server) ──
  mkdir -p "$LOKAL_DIR" || { log "FEHLER: $LOKAL_DIR nicht anlegbar"; return 1; }
  chmod 700 "$LOKAL_DIR"
  local ziel="$LOKAL_DIR/sicherung-$HEUTE.cms"
  mv "$paket" "$ziel" || { log "FEHLER beim Ablegen"; return 1; }
  chmod 600 "$ziel"
  log "abgelegt: $ziel ($groesse Bytes verschlüsselt)"
  log "fertig: $GESICHERT Dateien, $FEHLER Fehler"
  [ "$FEHLER" -eq 0 ]
}

# ── Abgelaufenes wegräumen (nur Rolle „lokal") ───────────────────────────────
# Hart löschen, nicht in die Datenmülltonne: P6 nimmt Daten mit zugesagter Frist
# ausdrücklich aus — die Tonne würde die Frist um ihre eigene Standzeit (30 Tage)
# ein zweites Mal verlängern.
cmd_aufraeumen() {
  [ -d "$LOKAL_DIR" ] || return 0
  local weg=0
  while IFS= read -r datei; do
    rm -f "$datei" && weg=$((weg + 1)) && log "abgelaufen, weggeräumt: $(basename "$datei")"
  done < <(find "$LOKAL_DIR" -maxdepth 1 -type f -name 'sicherung-*.cms' -mtime "+$AUFBEWAHRUNG_TAGE" 2>/dev/null)
  return 0
}

# ── stand ────────────────────────────────────────────────────────────────────
cmd_stand() {
  if [ -f "$ZIEL_DATEI" ]; then
    # shellcheck disable=SC1090
    . "$ZIEL_DATEI"
    echo "Rolle: SENDEN → ${AREGOLAND_BACKUP_ZIEL_USER:-?}@${AREGOLAND_BACKUP_ZIEL_HOST:-?}"
    echo "Lokal wird bewusst nichts aufbewahrt (Aras, 1095f)."
    echo "Verschlüsselt mit: $ZERTIFIKAT"
    [ -f "$ZERTIFIKAT" ] && openssl x509 -in "$ZERTIFIKAT" -noout -subject | sed 's/^/  /'
    echo "Was am Ziel liegt, zeigt dort: backup-annehmen.sh stand"
    return 0
  fi
  echo "Rolle: LOKAL SICHERN → $LOKAL_DIR (Aufbewahrung: $AUFBEWAHRUNG_TAGE Tage)"
  local n=0
  for f in "$LOKAL_DIR"/sicherung-*.cms; do
    [ -f "$f" ] || continue
    n=$((n + 1))
    printf '  %-30s %8s  %s\n' "$(basename "$f")" \
      "$(du -h --apparent-size "$f" 2>/dev/null | cut -f1)" "$(date -r "$f" '+%F %H:%M')"
  done
  [ "$n" -eq 0 ] && echo "  (keine)"
  return 0
}

# ── pruefen ──────────────────────────────────────────────────────────────────
cmd_pruefen() {
  local fehler=0
  [ -f "$ZERTIFIKAT" ] || { echo "FEHLER: Zertifikat fehlt ($ZERTIFIKAT) — es könnte nichts verschlüsselt werden"; fehler=1; }

  if [ -f "$ZIEL_DATEI" ]; then
    # shellcheck disable=SC1090
    . "$ZIEL_DATEI"
    local host="${AREGOLAND_BACKUP_ZIEL_HOST:-}" user="${AREGOLAND_BACKUP_ZIEL_USER:-}" port="${AREGOLAND_BACKUP_ZIEL_PORT:-22}"
    # Eine leere Lieferung MUSS abgelehnt werden — kommt etwas anderes zurück,
    # antwortet dort nicht die Annahme-Stelle.
    # Die Antwort wird in eine Variable geholt statt durch eine Pipe geschickt:
    # die Gegenstelle endet hier absichtlich mit Code 1, und `pipefail` würde
    # genau das als Fehlschlag durchreichen, obwohl die Antwort stimmt.
    local probe
    probe=$(timeout 30 ssh -T -o BatchMode=yes -o ConnectTimeout=15 -p "$port" "$user@$host" </dev/null 2>&1)
    if ! echo "$probe" | grep -q "zu klein"; then
      echo "FEHLER: Ziel $user@$host antwortet nicht wie erwartet: ${probe:-keine Antwort}"
      fehler=1
    fi
    [ "$fehler" -eq 0 ] && echo "in Ordnung: Zertifikat da, Ziel erreichbar und lehnt Leeres ab"
    return "$fehler"
  fi

  local juengste
  juengste=$(find "$LOKAL_DIR" -maxdepth 1 -type f -name 'sicherung-*.cms' -printf '%T@ %p\n' 2>/dev/null | sort -rn | head -1 | cut -d' ' -f2-)
  if [ -z "$juengste" ]; then
    echo "FEHLER: keine lokale Sicherung in $LOKAL_DIR"
    return 1
  fi
  local alter_tage=$(( ( $(date +%s) - $(stat -c%Y "$juengste") ) / 86400 ))
  [ "$alter_tage" -gt "$WARN_ALTER_TAGE" ] && { echo "FEHLER: jüngste Sicherung ist $alter_tage Tage alt"; fehler=1; }
  local zu_alt; zu_alt=$(find "$LOKAL_DIR" -maxdepth 1 -type f -name 'sicherung-*.cms' -mtime "+$AUFBEWAHRUNG_TAGE" 2>/dev/null | wc -l)
  [ "$zu_alt" -gt 0 ] && { echo "FEHLER: $zu_alt Sicherung(en) über der Frist — Aufräumen greift nicht (R6)"; fehler=1; }
  [ "$fehler" -eq 0 ] && echo "in Ordnung: jüngste Sicherung $alter_tage Tage alt, keine über der Frist"
  return "$fehler"
}

# ── einrichten ───────────────────────────────────────────────────────────────
cmd_einrichten() {
  local selbst; selbst="$(readlink -f "$0")"
  local zeile="30 3 * * * $selbst sichern >> /root/backups/backup.log 2>&1"
  mkdir -p /root/backups
  local bestand; bestand="$(crontab -l 2>/dev/null | grep -v 'backup-secrets.sh')"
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
