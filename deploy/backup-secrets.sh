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
# ── ENCRYPTION ──────────────────────────────────────────────────────────────
# `openssl cms` (CMS/RFC 5652, hybrid: AES-256 for the data, RSA for the AES
# key) — a standard method, nothing home-made (A13), and openssl is a system
# tool, so no new third-party dependency (P2).
# The servers hold ONLY the certificate: it encrypts, it decrypts nothing. The
# private key lies on none of the rented machines (Operations/Server.md,
# „Backups"). Whoever takes over one of them still does not get the user data.
#
# Restoring lifts exactly that separation — and whatever is left lying keeps it
# lifted. That is how `/tmp/rueckhol/` came about (12.08.2026): a restore test
# unpacked with `| tar xz`, and the OTA signing key, its password and
# `spaces.db` (0644) lay in plain text for 14 days on a machine meant to hold
# none of them. So:
#   Only checking a package — writes nothing:
#     openssl cms -decrypt -binary -inform DER -in <file>.cms \
#       -inkey <private key> | tar tzv
#   Really restoring — into a 0700 folder under /root (never /tmp), and the
#   folder goes in the same move once the files are where they belong:
#     d=$(umask 077; mktemp -d /root/restore.XXXXXX)
#     openssl cms -decrypt -binary -inform DER -in <file>.cms \
#       -inkey <private key> | tar xz -C "$d"
#     … copy what is needed to its place …
#     rm -rf -- "$d"
# A restore is finished with the `rm`, not with the unpacking.
#
# ── WAS BEWUSST NICHT MITGESICHERT WIRD (Aras, 1095f) ───────────────────────
# Kurzlebige Daten fliegen VOR dem Verschlüsseln aus der Kopie — welche genau,
# steht bei `FLUECHTIGE_TABELLEN` und `FLUECHTIGE_SPALTEN` weiter unten. Es gibt
# zwei Listen, weil manches ein ganzer Topf ist und manches eine einzelne Spalte
# in einem Topf, der bleiben muss. Die Spalten-Liste ist HEUTE LEER (1259) — sie
# steht trotzdem da, samt Mechanik: der Fall, für den es sie braucht, kann
# jederzeit wiederkommen, und dann ist es ein Eintrag statt eines Umbaus.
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
# Frage 2 zieht weiter als Frage 1: sie hängt an gar keiner Frist. In ihrem
# Wortlaut sortiert sie aber noch nichts — eine Wiederherstellung dreht die Zeit
# zurück, also belebt sie ALLES Widerrufliche wieder. Was wirklich hinaus
# gehört, erkennt man an drei Fragen, und ALLE DREI müssen ja sein (1181):
#
#   a) Liegt der Schlüssel AUSSERHALB, bei jemandem, den wir weder kennen noch
#      erreichen können?
#   b) Wirkt er nach dem Zurückholen VON SELBST wieder, ohne dass jemand etwas
#      tut?
#   c) Kann der, der zugemacht hat, das NICHT SEHEN und nicht selbst noch
#      einmal zumachen?
#
# `invite_registry` ist dreimal ja und steht deshalb in der Tabellen-Liste. Die
# drei anderen Kandidaten fallen je an einer Frage und BLEIBEN AUSDRÜCKLICH DRIN
# — der Reihe nach so, wie 1181 sie geprüft hat, mit dem Stand von 1259 (der
# vierte, `support_reply_tokens`, ging mit dem Support-Weg, 2648af):
#
#   public_spaces.caldav_token — fällt an c), seit 1182. Er stand als einziger
#     Spalten-Eintrag hier (1181, dreimal ja) und ist mit 1259 wieder drin. Was
#     ihn hinaustrug, war die Unsichtbarkeit: die Gründer-Oberfläche kannte den
#     Zustand nur aus `sessionStorage`, nach einer Wiederherstellung hätte sie
#     „aus" gezeigt, während der Server das alte Token wieder ausliefert. Seit
#     1182 liest sie ihn vom Server (`GET /spaces/:id/caldav-token`) — in jedem
#     Tab, auf jedem Gerät, und zumachen ist ein Klick. Damit ist c) nein.
#     Der Rest trägt nicht: „eine Sicherung ist eine Kopie, die durch fremde
#     Hände geht" gilt für `sub_token` gleich mit, WORTGLEICH und auf DIESELBEN
#     Daten (`calendar-feed` filtert `is_public = 1` wie der ICS-Pfad) — ein
#     Kriterium, das den einen hinauswirft und den anderen stehen lässt,
#     sortiert nicht. Und der Schlüssel gatet nichts: `POST /spaces/:id/subscribe`
#     verlangt nur ein öffentliches Haus, ist unauthentifiziert und gibt jedem
#     Anrufer dieselben Termine sofort heraus. Dagegen steht die Kostenseite von
#     `sub_token`: ohne die Spalte stirbt nach einer Wiederherstellung der Feed
#     JEDES öffentlichen Hauses auf einmal — beim Abonnenten ohne Fehler, es
#     kommt nur nichts mehr —, und „Aktivieren" prägt bei leerer Spalte ein NEUES
#     Token, also eine neue URL, die der Gründer erst an alle verteilen muss.
#     Der Konto-Export ist eine EIGENE Abwägung: dort bleibt `caldav_token`
#     draußen, das ist von 1259 unberührt.
#   calendar_subscriptions.sub_token — fällt an a) und c). Wer hier zumacht, ist
#     der Abonnent selbst, für sich selbst (`DELETE /spaces/:id/subscribe/…`);
#     ein zurückkehrendes Token öffnet seinen eigenen Zugang wieder, nicht den
#     eines Dritten, und er hält Token und Abmelde-Knopf weiter in der Hand.
#     Dagegen stünde: die Tabelle auszuschließen bricht nach einer
#     Wiederherstellung jedes Abo jedes Hauses auf einmal, und der Abonnent
#     bekommt keinen Fehler, sondern nur nichts mehr.
#   space_nodes.public_key — fällt an b). Widerrufen ist ein STATUS-WECHSEL,
#     kein Löschen (`UPDATE space_nodes SET status = 'revoked'`), die Zeile
#     bleibt stehen. Die Sperre reist damit IN der Tabelle mit: eine Sicherung
#     von nach dem Widerruf bringt den Knoten widerrufen zurück. Die Spalte
#     auszuschließen träfe dagegen jeden lebenden Knoten jedes Hauses
#     gleichzeitig, und neu koppeln geht nur am Gerät.
#
# Die Gegenprobe daneben, sie fängt genau diese drei ab: TRÄGT DIE ZEILE IHRE
# EIGENE SPERRE IN EINEM STATUS-FELD, GEHÖRT SIE REIN.
#
# ABER: „hat mit Zugang zu tun" ist kein Kriterium. Der Maßstab dahinter ist
# **die Sicherung darf keine Entscheidung eines Menschen rückgängig machen** —
# und der wirkt in BEIDE Richtungen:
#   * Was jemand geöffnet und dann zugemacht hat, darf nicht zurückkommen.
#     Das ist Frage 2, und es heißt: RAUS aus der Sicherung.
#   * Was jemand gesperrt hat, darf nicht verschwinden. Dieselbe Regel, andere
#     Richtung, und es heißt: DRIN BLEIBEN. `device_revocation` und die
#     Bann-Listen (`aregoland_contact_bans`, `aregoland_soft_blocks`,
#     `space_bans`) gehören darum ausdrücklich hinein — fehlten sie
#     nach einer Wiederherstellung, wäre ein widerrufenes Gerät wieder gültig
#     und ein Bann aufgehoben. Derselbe Schaden, nur mit umgekehrtem Vorzeichen.
# Die Frage bei einer neuen Tabelle ist also nicht, ob sie mit Zugang zu tun
# hat, sondern auf welcher Seite die Entscheidung stand.
# Herausgelöscht wird nur in der KOPIE, nie am Original, und mit `VACUUM`
# hinterher: ein blosses DELETE kann die Bytes als freie Seiten in der Datei
# stehen lassen, sie wären in der Sicherung weiterhin lesbar. Fürs Leeren einzelner
# SPALTEN ist das VACUUM genauso zwingend, und zwar aus demselben Grund: ein
# `UPDATE … = NULL` überschreibt den alten Wert nicht, es schreibt die Zeile neu
# und die alte Fassung kann samt Token in der Datei stehenbleiben. Nachgemessen
# am 19.08.2026 an 500 Zeilen mit `PRAGMA secure_delete=0`: nach dem UPDATE
# waren 55 der 500 Token weiter im Klartext in der Datei zu finden, nach dem
# DELETE alle 500 Erinnerungs-Werte — nach dem VACUUM keiner mehr.
# Der sqlite3 dieser Server ist zwar mit `SECURE_DELETE` übersetzt, dann räumt
# schon das UPDATE/DELETE selbst auf (gemessen: 0 Treffer auch ohne VACUUM).
# Das ist aber eine Eigenschaft des installierten Programms, nicht unserer
# Daten: ein anderes Paket, ein anderer Rechner, und die Annahme ist still weg.
# (Seit 2728 läuft das alles in der SQLite der App, `deploy/backup-db.cjs`,
# die `secure_delete` zusätzlich selbst einschaltet — das VACUUM bleibt.)
# Das VACUUM ist die Zusage, die NICHT davon abhängt, womit sqlite3 gebaut
# wurde — es wird darum nie eingespart, auch nicht „weil es ja schon leer ist".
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
# Wie viel FRÜHER als die Frist das Aufräumen zugreift, in Minuten. Das ist der
# eigene Takt des Aufräum-Laufs (täglich = 1440), nicht eine frei gewählte
# Marge — warum das so sein MUSS, steht bei `expired_in`. Kleiner als ein
# Takt lässt zwangsläufig ein Zeitfenster offen, in dem etwas über der Frist
# liegt und kein Lauf es wegräumen kann.
AUFRAEUM_VORLAUF_MIN="${AREGOLAND_BACKUP_VORLAUF_MIN:-1440}"

# Was nicht in die Sicherung gehört — die beiden Fragen stehen im Kopf. Hinter
# jedem Eintrag steht, WELCHE der beiden ihn hier hält (1 = kurze zugesagte
# Frist, 2 = wäre ein wiederbelebter Zugang). Frage 1 ist am 13.08.2026 gegen
# `public/konto-loeschen.html` abgeglichen: dort gab es genau fünf Angaben
# unter 30 Tagen, alle standen hier; die nächstkürzere Frist danach sind 30 Tage.
# Eine davon (`user_directory`, 3 Tage) ist mit dem Personen-Verzeichnis
# entfallen (2952jl) — die Tabelle gibt es nicht mehr.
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
#   support_tickets            [1+2] AL-ID plus wartende Antwort, höchstens 30 Tage
#                                  (2912q). Der Server ist Vermittler, kein Speicher
#                                  (support-tickets.ts): eine abgeholte Antwort
#                                  verliert ihren Text, und aus einer Sicherung darf
#                                  sie nicht zurückkommen. Nach einer Rückspielung
#                                  fehlen nur die noch offenen Antworten.
#   support_outside_inbox      [1+2] versiegelte Nachrichten ohne Konto, bis CC sie
#                                  abholt, höchstens 7 Tage (3480) — eine abgeholte
#                                  darf nicht aus einer Sicherung zurückkommen.
#   session_tokens             [1+2] Anmelde-Schlüssel der Geräte als Prüfwert,
#                                  höchstens 12 Stunden (3471k). Ein zurückgezogener
#                                  Schlüssel darf nicht aus einer Sicherung wieder
#                                  gelten; nach einer Rückspielung meldet sich jedes
#                                  Gerät einmal neu an.
FLUECHTIGE_TABELLEN="invite_registry pairing_codes codes reminder_schedule space_node_pending_claims support_tickets support_outside_inbox session_tokens"

# Dasselbe für EINZELNE SPALTEN, deren Tabelle bleiben muss (1181). Form:
# `tabelle.spalte`, geleert wird per `UPDATE … = NULL`.
# HEUTE LEER (1259). Sie ist der Weg für den Fall, dass eine einzelne Spalte an
# allen drei Fragen oben hängenbleibt, ihre Tabelle aber bleiben MUSS — dann
# steht hier ein Eintrag, und niemand muss die Tabelle opfern oder das Skript
# umbauen. Genau dafür ist sie 1181 entstanden: `public_spaces` ist der
# Verzeichnis-Eintrag der öffentlichen Häuser und darf nicht hinaus, ihre Spalte
# `caldav_token` sollte es. Dass sie heute leer ist, heißt nur, dass dieser eine
# Eintrag mit 1259 zurückgenommen ist (Begründung im Kopf) — nicht, dass der
# Weg überflüssig wäre. Wer einen Eintrag setzt, prüft die drei Fragen im Kopf
# und schreibt seine Begründung dorthin, wie die anderen Einträge sie tragen.
FLUECHTIGE_SPALTEN=""

HEUTE="$(date +%Y%m%d)"
log() { echo "[$(date '+%F %T')] [sicherung] $*"; }

GESICHERT=0
FEHLER=0
# Whether spaces.db is in the package — told to the intake with the delivery (2728).
DATENBANK=nein
ARBEIT=""
aufraeumen_arbeit() { [ -n "$ARBEIT" ] && rm -rf "$ARBEIT"; }
trap aufraeumen_arbeit EXIT

# ── Datenbank konsistent kopieren und bereinigen ─────────────────────────────
# Copy, emptying, VACUUM and integrity check run in `deploy/backup-db.cjs`, with
# the app's OWN SQLite — better-sqlite3 in the image the signaling container
# runs from, started once with no network (2728). Not with the host's sqlite3:
# from 29.08.2026 that one (3.45.1) could no longer parse an index the app had
# laid (`idx_al_id_registry_canon`, „parser stack overflow"), every DELETE on
# the copy failed silently under `2>/dev/null`, only the VACUUM was seen, and
# the database was missing from the backup for 34 nights. Whatever SQL the app
# writes, its own SQLite reads.
# The copy is the SQLite backup API: it takes the WAL contents along and works
# on the live database. A plain `cp` of the main file is an old state —
# measured 12.08.2026: 4.5 hours.
# Every step's error lands in the log with sqlite's own words and discards the
# copy — an emptying that failed would carry deleted data on (the safeguard).
SQLITE_IMAGE="${AREGOLAND_BACKUP_SQLITE_IMAGE:-aregoland-signaling:app}"
DB_HELFER="$(cd "$(dirname "$(readlink -f "$0")")" && pwd)/backup-db.cjs"

# app_sqlite <source> <target dir> <target name> — the helper with the app's SQLite.
# `AREGOLAND_BACKUP_NODE` runs it with a local node instead of the image (tests).
app_sqlite() {
  local quelle="$1" zielordner="$2" zielname="$3"
  if [ -n "${AREGOLAND_BACKUP_NODE:-}" ]; then
    "$AREGOLAND_BACKUP_NODE" "$DB_HELFER" "$quelle" "$zielordner/$zielname" "$FLUECHTIGE_TABELLEN" "$FLUECHTIGE_SPALTEN"
    return
  fi
  command -v docker >/dev/null 2>&1 || { echo "FEHLER Aufruf: docker fehlt — ohne die SQLite der App keine Kopie"; return 1; }
  # As the owner of the database (the container's `node`): the readonly reader
  # still touches the -shm beside the live file, and nothing it lays may be root's.
  docker run --rm --network none --user "$(stat -c %u:%g "$quelle")" \
    -v "$(dirname "$quelle"):/quelle" -v "$zielordner:/ziel" -v "$DB_HELFER:/backup-db.cjs:ro" \
    -e NODE_PATH=/home/node/app/node_modules \
    "$SQLITE_IMAGE" node /backup-db.cjs "/quelle/$(basename "$quelle")" "/ziel/$zielname" "$FLUECHTIGE_TABELLEN" "$FLUECHTIGE_SPALTEN"
}

hole_datenbank() {
  local quelle="$1" ziel="$2"
  [ -f "$quelle" ] || return 1
  # Its own folder, owned like the database, 0700 — the container writes there.
  local zwischen="$ARBEIT/db" ausgabe rc zeile
  rm -rf "$zwischen"
  { mkdir -m 700 "$zwischen" && chown "$(stat -c %u:%g "$quelle")" "$zwischen"; } \
    || { log "FEHLER: kein Zwischenordner für die Datenbank"; return 1; }
  ausgabe=$(app_sqlite "$quelle" "$zwischen" spaces.db 2>&1); rc=$?
  if [ "$rc" -ne 0 ] || [ ! -s "$zwischen/spaces.db" ]; then
    while IFS= read -r zeile; do [ -n "$zeile" ] && log "  $zeile"; done <<<"$ausgabe"
    case "$ausgabe" in
      *"FEHLER Leeren"*|*"FEHLER VACUUM"*) log "FEHLER: Leeren/VACUUM misslungen — Kopie verworfen, sie trüge gelöschte Daten weiter" ;;
      *) log "FEHLER: Datenbank nicht gesichert (Code $rc) — Kopie verworfen" ;;
    esac
    rm -rf "$zwischen"
    return 1
  fi
  mv "$zwischen/spaces.db" "$ziel" || { rm -rf "$zwischen"; log "FEHLER beim Ablegen der Datenbank-Kopie"; return 1; }
  rm -rf "$zwischen"
  log "aus der Kopie entfernt — Tabellen: $(sed -n 's/^geleert: //p' <<<"$ausgabe") · Spalten: $(sed -n 's/^spalten: //p' <<<"$ausgabe") (SQLite $(sed -n 's/^sqlite: //p' <<<"$ausgabe"))"
  return 0
}

# ── Paket schnüren: alles, was diese Maschine sichern soll ───────────────────
paket_schnueren() {
  local ordner="$1"
  mkdir -p "$ordner" || return 1

  if [ -f "$CHECKOUT/signaling-server/data/spaces.db" ]; then
    if hole_datenbank "$CHECKOUT/signaling-server/data/spaces.db" "$ordner/spaces.db"; then
      GESICHERT=$((GESICHERT + 1)); DATENBANK=ja; log "gesichert (konsistent, bereinigt, geprüft): spaces.db"
    else
      FEHLER=$((FEHLER + 1))
    fi
  elif [ -f "$ZIEL_DATEI" ]; then
    # The sending role is the app server, and its package without the database
    # is the secrets alone (2728) — a missing file is an error, not a skip.
    FEHLER=$((FEHLER + 1)); log "FEHLER: spaces.db fehlt ($CHECKOUT/signaling-server/data) — das Paket trägt keine Datenbank"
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
  # Forgejo's own keys (SECRET_KEY and the rest, 1415) lie OUTSIDE forgejo-data
  # on purpose: the nightly Forgejo package must not carry them beside the
  # secrets they encrypt. Their copy goes here, into the encrypted package —
  # without them a restored Forgejo does not start. Only the build server has
  # the folder; elsewhere this is skipped.
  local fkeys="${AREGOLAND_FORGEJO_KEYS:-/srv/forgejo/keys}"
  if [ -d "$fkeys" ]; then
    mkdir -p "$ordner/forgejo-keys" || return 1
    for f in "$fkeys"/*; do
      [ -f "$f" ] || continue
      cp -p "$f" "$ordner/forgejo-keys/" && { GESICHERT=$((GESICHERT + 1)); log "gesichert: forgejo-keys/$(basename "$f")"; }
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
    # The state of this run goes along as the ssh command (2728): the intake
    # cannot decrypt, so without it a package that carries only the secrets
    # looks exactly like a whole one — and so the database went unbacked for
    # 34 nights while the watcher saw a fresh delivery every morning. The intake
    # never runs this text; it only records it if it has exactly this form.
    local zustand="stand dateien=$GESICHERT fehler=$FEHLER datenbank=$DATENBANK"
    # -T: kein Terminal anfordern, sonst warnt ssh in jede Protokollzeile hinein.
    antwort=$(timeout 300 ssh -T -o BatchMode=yes -o ConnectTimeout=20 -p "$port" "$user@$host" "$zustand" < "$paket" 2>&1)
    rc=$?
    # Erst die Bestätigung der Gegenstelle macht den Lauf gültig. Ein stiller
    # Abbruch mitten in der Übertragung darf nicht als Erfolg durchgehen — der
    # Empfänger prüft dafür das Format und antwortet nur dann mit „OK".
    if [ "$rc" -ne 0 ] || ! grep -q "^OK " <<<"$antwort"; then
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

# ── Clean up what is past the period (role "local" only) ────────────────────
cmd_aufraeumen() {
  [ -d "$LOKAL_DIR" ] || return 0
  remove_expired_in "$LOKAL_DIR" "$(( AUFBEWAHRUNG_TAGE * 86400 - AUFRAEUM_VORLAUF_MIN * 60 ))" || return 1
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
  local sonst; sonst=$(find "$LOKAL_DIR" -mindepth 1 -maxdepth 1 ! -name 'sicherung-*.cms' 2>/dev/null | wc -l)
  [ "$sonst" -gt 0 ] && echo "  dazu $sonst weitere(r) Eintrag/Einträge — sie laufen mit derselben Frist aus"
  return 0
}

# ── pruefen ──────────────────────────────────────────────────────────────────
cmd_pruefen() {
  local fehler=0
  [ -f "$ZERTIFIKAT" ] || { echo "ERROR: certificate missing ($ZERTIFIKAT) — nothing could be encrypted"; fehler=1; }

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
    if ! grep -q "zu klein" <<<"$probe"; then
      echo "ERROR: target $user@$host does not answer as expected: ${probe:-no answer}"
      fehler=1
    fi
    [ "$fehler" -eq 0 ] && echo "ok: certificate present, target reachable and refuses an empty delivery"
    return "$fehler"
  fi

  local juengste
  juengste=$(find "$LOKAL_DIR" -maxdepth 1 -type f -name 'sicherung-*.cms' -printf '%T@ %p\n' 2>/dev/null | sort -rn | sed -n 1p | cut -d' ' -f2-)
  if [ -z "$juengste" ]; then
    echo "ERROR: no local backup in $LOKAL_DIR"
    return 1
  fi
  local alter_tage=$(( ( $(date +%s) - $(stat -c%Y "$juengste") ) / 86400 ))
  [ "$alter_tage" -gt "$WARN_ALTER_TAGE" ] && { echo "ERROR: the newest backup is $alter_tage days old"; fehler=1; }
  backup_place_is_safe "$LOKAL_DIR" || { echo "ERROR: $LOKAL_DIR is not an unambiguous backup folder — the cleanup deletes nothing there (R6)"; fehler=1; }
  local zu_alt; zu_alt=$(expired_in "$LOKAL_DIR" "$(( AUFBEWAHRUNG_TAGE * 86400 ))" | tr -cd '\0' | wc -c)
  [ "$zu_alt" -gt 0 ] && { echo "ERROR: $zu_alt entr(y/ies) past the retention period — cleanup does not bite (R6)"; fehler=1; }
  [ "$fehler" -eq 0 ] && echo "ok: newest backup $alter_tage days old, none past the retention period"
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
