#!/bin/bash
# Mitgebrachte Haus-Adressen ausliefern (Deckblatt 1545, Schritt M).
#
# WOZU: Ein Haus darf eine EIGENE Adresse mitbringen (`meinverein.de`) und wird
# darunter direkt gezeigt — keine Weiterleitung (Aras, 1545). Der Nachweis, dass
# die Adresse dem Haus gehört, läuft im Signaling-Server (TXT-Eintrag beim
# Anbieter, 1545j). Was der Server NICHT kann, weil er im Container läuft: ein
# Zertifikat holen und einen nginx-Block schreiben. Das macht dieses Skript auf
# dem Wirt.
#
# WIE (Layshas Entscheidung, 1545ac — Variante (a) aus 1545l): je Adresse eine
# erzeugte Datei in einem eigenen Include-Verzeichnis, danach `nginx -t` und
# erst dann ein Reload. Ein Auffang-Block für unbekannte Namen scheidet aus:
# nginx wählt ohne erzeugte Konfiguration kein Zertifikat je SNI, und der
# übliche Ausweg dafür (Lua) wäre eine neue Fremd-Abhängigkeit (P2).
#
# DIE REGELN STEHEN NICHT HIER. Was ausgeliefert werden soll, sagt der Server
# (`GET /admin/space-domains`): Nachweis, Laufzeit, Ruhen, Impressum. Ein
# zweiter Ort dafür liefe auseinander, und der Unterschied sähe für den
# Besucher aus wie „diese Seite gibt es nicht". Dieses Skript entscheidet
# nichts — es setzt um und berichtet zurück (`POST /admin/space-domain-live`).
#
# ERST DAS ZERTIFIKAT, DANN DER BLOCK — und der Block trägt NUR Port 443
# (Layshas Entscheidung, 1545ah). Port 80 erledigt für fremde Adressen bereits
# der Block, den es ohnehin gibt: er ist der einzige auf diesem Port, beantwortet
# damit auch unbekannte Namen, und er trägt sowohl die ACME-Prüfung als auch die
# Weiterleitung auf https. Am App-Server nachgemessen (02.09.2026) mit zwei
# Gegenproben — siehe `acme_erreichbar`.
#
# Was das kostet: Ausstellung und Erneuerung hängen damit daran, dass unser
# Block der Default-Server bleibt. Darum misst `acme_erreichbar` das bei JEDEM
# Lauf und meldet laut, wenn es weg ist — aus 90 Tagen still wird eine
# Viertelstunde laut (S12: ein Satz in der Doku wäre eine Bitte, kein Schutz).
#
# DIE FALLE, DIE HIER WIRKLICH ZÄHLT: eine kaputte erzeugte Datei nimmt JEDE
# Seite auf der Maschine mit, auch Aras' eigene. Darum `nginx -t` vor jedem
# Reload, und bei Fehlschlag wird der ganze Ordner auf den Stand davor
# zurückgesetzt — im Zweifel bleibt der Zustand stehen, der trägt (P16).
#
# BEFEHLE
#   space-domains.sh stand        Was steht gerade da, was soll da stehen
#   space-domains.sh abgleichen   Der echte Lauf (das macht der Timer)
#   space-domains.sh einrichten   Include-Verzeichnis + Timer anlegen
#
# Läuft als root auf dem App-Server.

set -uo pipefail

HIER="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

# Alles überschreibbar — die Prüfläufe fahren das Skript in einem Sandkasten
# gegen einen eigenen Server und eigene Attrappen für nginx/certbot.
CONF_DIR="${AREGOLAND_SD_CONF_DIR:-/etc/nginx/conf.d/space-domains}"
VORLAGEN="${AREGOLAND_SD_VORLAGEN:-$HIER}"
API="${AREGOLAND_SD_API:-http://127.0.0.1:3001}"
ENV_DATEI="${AREGOLAND_SD_ENV:-/root/Aregoland/signaling-server/.env}"
NGINX="${AREGOLAND_SD_NGINX:-nginx}"
CERTBOT="${AREGOLAND_SD_CERTBOT:-certbot}"
WEBROOT="${AREGOLAND_SD_WEBROOT:-/var/www/html}"
LIVE_DIR="${AREGOLAND_SD_LIVE_DIR:-/etc/letsencrypt/live}"
CERT_MAIL="${AREGOLAND_SD_MAIL:-admin@aregoland.de}"
STATE_DIR="${AREGOLAND_SD_STATE:-/var/lib/aregoland/space-domains}"
# Nach einem gescheiterten Zertifikats-Versuch so lange nicht erneut anklopfen.
WARTE_NACH_FEHLVERSUCH="${AREGOLAND_SD_WARTE:-21600}"   # 6 Stunden
# Wohin der Selbsttest fragt, und unter welchem Namen. `.invalid` ist reserviert
# und kann nie eine echte Kundenadresse sein — genau darum taugt er als Probe
# für den Weg, den eine FREMDE Adresse nimmt.
SELBSTTEST_BASIS="${AREGOLAND_SD_SELBSTTEST:-http://127.0.0.1}"
SELBSTTEST_HOST="${AREGOLAND_SD_SELBSTTEST_HOST:-acme-probe.invalid}"

log() { printf '[eigene-adresse] %s\n' "$*"; }
fehler() { printf '[eigene-adresse] FEHLER: %s\n' "$*" >&2; }

# ── Der Zugang zum Server ────────────────────────────────────────────────────
# Der Container bekommt sein `AREGOLAND_ADMIN_TOKEN` aus derselben Datei
# (`--env-file` in aregoland-signaling.service). Wir lesen sie hier, statt das
# Geheimnis ein zweites Mal abzulegen — zwei Ablagen laufen auseinander, und
# eine davon wird vergessen, wenn das Token gewechselt wird.
token_holen() {
  if [ -n "${AREGOLAND_SD_TOKEN:-}" ]; then printf '%s' "$AREGOLAND_SD_TOKEN"; return 0; fi
  [ -r "$ENV_DATEI" ] || return 1
  local zeile
  zeile="$(grep -m1 '^AREGOLAND_ADMIN_TOKEN=' "$ENV_DATEI" 2>/dev/null)" || return 1
  zeile="${zeile#AREGOLAND_ADMIN_TOKEN=}"
  # Anführungszeichen aus der env-Datei abstreifen.
  zeile="${zeile%\"}"; zeile="${zeile#\"}"
  zeile="${zeile%\'}"; zeile="${zeile#\'}"
  [ -n "$zeile" ] || return 1
  printf '%s' "$zeile"
}

# Die Ziel-Liste. Zeilenweise `domain<TAB>slug<TAB>live` — der Server liefert
# dieses Format selbst (`?format=text`), damit hier kein JSON zerlegt werden
# muss. Ein halb zerlegtes JSON wäre die schlimmste Sorte Fehler: der Abgleich
# räumt weg, was nicht in der Liste steht.
ziele_holen() {
  local token http koerper tmp
  token="$(token_holen)" || { fehler "kein AREGOLAND_ADMIN_TOKEN (weder Umgebung noch $ENV_DATEI)"; return 1; }
  tmp="$(mktemp)"
  http="$(curl -s -o "$tmp" -w '%{http_code}' --max-time 20 \
    -H "Authorization: Bearer $token" "$API/admin/space-domains?format=text" 2>/dev/null)"
  if [ "$http" != "200" ]; then
    fehler "Ziel-Liste nicht erhalten (HTTP ${http:-keine Antwort}) — es wird NICHTS geändert"
    rm -f "$tmp"; return 1
  fi
  koerper="$(cat "$tmp")"; rm -f "$tmp"
  # Eine Antwort ohne Kopfzeile ist keine Antwort dieses Endpunkts. Ohne diese
  # Prüfung ginge eine fremde 200-Antwort (Anmeldeseite, Proxy-Hinweis) als
  # „keine Ziele" durch und nähme jede Seite vom Netz. Keine Antwort ist ein
  # Nein (S10) — hier heißt das: nichts tun.
  case "$koerper" in
    '# space-domains v1'*) : ;;
    *) fehler "Antwort ist keine Ziel-Liste — es wird NICHTS geändert"; return 1 ;;
  esac
  printf '%s\n' "$koerper" | grep -v '^#' | grep -v '^[[:space:]]*$'
  return 0
}

melden() {
  # Zurückmelden, was wirklich steht. Erst danach entsteht im Server die
  # Adress-Zeile — ein Ja, bevor etwas steht, wäre nicht wahr (P16).
  #
  # Gibt den HTTP-Code aus. Der wird gebraucht: `404` heißt, der Server kennt
  # die Adresse gar nicht mehr — sie ist ENDGÜLTIG weg (abgenommen oder mit
  # ihrem Haus abgebaut). `200` heißt, sie gehört dem Haus weiter und ruht nur.
  # An diesem Unterschied hängt, ob auch das Zertifikat abgeräumt wird.
  local domain="$1" live="$2" token
  token="$(token_holen)" || { echo 000; return 1; }
  curl -s -o /dev/null -w '%{http_code}' --max-time 20 -X POST \
    -H "Authorization: Bearer $token" -H 'Content-Type: application/json' \
    --data "{\"domain\":\"$domain\",\"live\":$live}" \
    "$API/admin/space-domain-live" 2>/dev/null
}

# Ein Name, der aus der Liste kommt, wird trotzdem geprüft, bevor er in einen
# Dateinamen oder eine Konfiguration wandert. Was ein Aufrufer über sich
# behauptet, gilt nicht (S17) — und hier stünde sonst ein Pfad-Wechsel oder
# eine geschlossene Klammer in einer Datei, die nginx liest.
NAME_OK='^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*\.[a-z]{2,}$'
SLUG_OK='^[a-z0-9][a-z0-9_-]{1,38}[a-z0-9]$'

# ── Warten nach einem gescheiterten Zertifikats-Versuch ─────────────────────
# Der Takt läuft viertelstündlich. Ohne Bremse klopft eine Adresse, die nie
# auflöst, viermal pro Stunde bei der Zertifikats-Stelle an — für immer. Der
# Merker liegt außerhalb des nginx-Ordners: dort gehören nur Konfigurationen
# hin, und der Aufräum-Lauf geht über `*.conf`.
fehlversuch_datei() { printf '%s/fehlversuch-%s' "$STATE_DIR" "$1"; }
fehlversuch_merken() { mkdir -p "$STATE_DIR" 2>/dev/null; date +%s > "$(fehlversuch_datei "$1")"; }
fehlversuch_loeschen() { rm -f "$(fehlversuch_datei "$1")"; }
fehlversuch_frisch() {
  local d; d="$(fehlversuch_datei "$1")"
  [ -r "$d" ] || return 1
  local dann jetzt
  dann="$(cat "$d" 2>/dev/null)"; jetzt="$(date +%s)"
  case "$dann" in ''|*[!0-9]*) return 1 ;; esac
  [ $((jetzt - dann)) -lt "$WARTE_NACH_FEHLVERSUCH" ]
}

# ── Kommt die ACME-Prüfung für eine FREMDE Adresse überhaupt an? ────────────
#
# Seit 1545ah trägt der erzeugte Block nur noch Port 443 (Layshas Entscheidung).
# Ausstellung UND Erneuerung hängen damit daran, dass unser Port-80-Block der
# Default-Server bleibt. `conf.d` wird VOR `sites-enabled` eingelesen — eine
# dort später abgelegte Datei mit `listen 80` kippt beides, und sichtbar würde
# das erst 90 Tage später an einem abgelaufenen Zertifikat.
#
# Ein Satz in der Doku wäre dagegen eine Bitte und kein Schutz (S12). Also wird
# es gemessen: eine Probe-Datei in den Webroot, einmal mit einem FREMDEN
# Host-Namen abgeholt, Datei wieder weg. Aus 90 Tagen still wird eine
# Viertelstunde laut.
acme_erreichbar() {
  local probe pfad http
  probe="probe-$$-$(date +%s)"
  pfad="$WEBROOT/.well-known/acme-challenge/$probe"
  mkdir -p "$(dirname "$pfad")" 2>/dev/null || { fehler "Webroot $WEBROOT nicht beschreibbar"; return 1; }
  printf '%s' "$probe" > "$pfad" 2>/dev/null || { fehler "Probe-Datei ließ sich nicht anlegen"; return 1; }
  http="$(curl -s -o /dev/null -w '%{http_code}' --max-time 10 \
    -H "Host: $SELBSTTEST_HOST" \
    "$SELBSTTEST_BASIS/.well-known/acme-challenge/$probe" 2>/dev/null)"
  # Immer wieder weg — auch wenn curl scheitert. Eine liegengebliebene Probe
  # wäre harmlos, aber sie sammelt sich.
  rm -f "$pfad"
  [ "$http" = "200" ]
}

nginx_prueft() { "$NGINX" -t >/dev/null 2>&1; }

nginx_neu_laden() {
  if [ -n "${AREGOLAND_SD_RELOAD:-}" ]; then eval "$AREGOLAND_SD_RELOAD" >/dev/null 2>&1; return $?; fi
  systemctl reload nginx >/dev/null 2>&1
}

# Schreiben, prüfen, und bei Fehlschlag den ganzen Ordner zurückdrehen.
# Zurückgenommen wird der ORDNER, nicht die einzelne Datei: ein Lauf fasst
# mehrere an, und eine halb zurückgedrehte Änderung ist ein dritter Zustand,
# den niemand geprüft hat.
sicher_neu_laden() {
  local sicherung="$1" was="$2"
  if nginx_prueft; then
    if nginx_neu_laden; then return 0; fi
    fehler "$was: nginx -t war gut, das Neuladen nicht"
    return 1
  fi
  fehler "$was: nginx -t abgelehnt — Ordner wird zurückgedreht"
  rm -f "${CONF_DIR:?}"/*.conf
  if [ -d "$sicherung" ]; then cp -a "$sicherung"/. "$CONF_DIR"/ 2>/dev/null; fi
  if nginx_prueft; then
    nginx_neu_laden
    log "zurückgedreht, der alte Stand steht wieder"
  else
    fehler "auch der alte Stand wird abgelehnt — nginx bleibt unverändert laufen, nichts neu geladen"
  fi
  return 1
}

# Schreibt den Block — aber nur, wenn er sich vom vorhandenen unterscheidet.
# Rueckgabe 0 = geaendert, 1 = war schon so. Daran haengt, ob nginx ueberhaupt
# neu geladen wird.
schreibe_block() {
  local vorlage="$1" domain="$2" slug="$3" ziel="$4" tmp
  tmp="$(mktemp)" || return 1
  sed -e "s|__DOMAIN__|$domain|g" -e "s|__SLUG__|$slug|g" "$vorlage" > "$tmp"
  if [ -f "$ziel" ] && cmp -s "$tmp" "$ziel"; then rm -f "$tmp"; return 1; fi
  mv "$tmp" "$ziel"
  return 0
}

abgleichen() {
  command -v "$NGINX" >/dev/null 2>&1 || { fehler "kein nginx gefunden ($NGINX) — läuft das hier auf dem App-Server?"; return 1; }
  mkdir -p "$CONF_DIR" || return 1

  local ziele
  ziele="$(ziele_holen)" || return 1

  local sicherung; sicherung="$(mktemp -d)"
  # Auch auf jedem Fehler-Weg wieder weg — die Sicherung enthaelt nichts
  # Geheimes, aber ein Ordner, den niemand aufraeumt, sammelt sich.
  trap 'rm -rf "$sicherung"' RETURN
  cp -a "$CONF_DIR"/. "$sicherung"/ 2>/dev/null

  # Hat dieser Lauf ueberhaupt etwas angefasst? Daran haengt der Reload.
  local geaendert=0
  local gewollt=() domain slug live
  while IFS=$'\t' read -r domain slug live; do
    [ -n "$domain" ] || continue
    if ! printf '%s' "$domain" | grep -Eq "$NAME_OK"; then fehler "Name abgelehnt: $domain"; continue; fi
    if ! printf '%s' "$slug" | grep -Eq "$SLUG_OK"; then fehler "Kürzel abgelehnt für $domain: $slug"; continue; fi
    gewollt+=("$domain")
  done <<< "$ziele"

  # ── Weg, was nicht mehr auf der Liste steht ────────────────────────────────
  # Adresse abgenommen, Haus weg, Auftritt aus, Laufzeit abgelaufen — alles
  # fällt serverseitig aus der Liste, und hier fällt es damit vom Netz (R6).
  local datei da behalten antwort
  for datei in "$CONF_DIR"/*.conf; do
    [ -e "$datei" ] || continue
    da="$(basename "$datei" .conf)"
    behalten=0
    for domain in ${gewollt[@]+"${gewollt[@]}"}; do [ "$domain" = "$da" ] && behalten=1 && break; done
    if [ "$behalten" -eq 0 ]; then
      log "nicht mehr gewollt, wird entfernt: $da"
      rm -f "$datei"
      geaendert=1
      # ── Und das Zertifikat? Das hängt daran, WARUM sie herausgefallen ist ──
      # Ein certbot-Zertifikat läuft NICHT von selbst aus: der Erneuerungs-
      # Timer hält es am Leben, solange seine Erneuerungs-Datei dasteht. Für
      # eine Adresse, die uns nichts mehr angeht, ist das Datenhaltung ohne
      # Zweck (R6) — und die Erneuerung schlüge ohnehin fehl, sobald die
      # Adresse nicht mehr auf uns zeigt.
      #
      # Aber nur, wenn sie ENDGÜLTIG weg ist. Ruht der Auftritt bloß, kommt
      # sie beim Verlängern zurück, und ein weggeworfenes Zertifikat kostete
      # dann eine neue Ausstellung — bei einem Haus, das mehrfach ruht und
      # aufwacht, fährt das an die Ausstellungs-Grenzen. Den Unterschied kennt
      # nur der Server: `404` = kennt die Adresse nicht mehr.
      antwort="$(melden "$da" false)"
      if [ "$antwort" = "404" ]; then
        log "$da ist endgültig weg — auch das Zertifikat wird abgeräumt (R6)"
        "$CERTBOT" delete --cert-name "$da" --non-interactive >/dev/null 2>&1 \
          || fehler "$da: das Zertifikat ließ sich nicht abräumen"
      fi
    fi
  done

  # ── Und hin, was auf die Liste gehört ─────────────────────────────────────
  # Einmal je Lauf gemessen, nicht je Adresse: die Frage ist für alle dieselbe.
  local acme_ok=1
  if [ -n "${gewollt[*]:-}" ]; then
    if acme_erreichbar; then
      acme_ok=0
    else
      # Laut, und zwar sofort. Bestehende Adressen bleiben stehen — ihre
      # Zertifikate laufen erst in bis zu 90 Tagen ab, und ein Abräumen wäre
      # hier genau die falsche Reaktion (P16).
      fehler "die ACME-Prüfung erreicht uns für fremde Namen NICHT mehr — es wird kein Zertifikat geholt oder erneuert. Steht in /etc/nginx/conf.d/ eine Datei mit 'listen 80'? Sie wird vor sites-enabled gelesen und ist dann Default-Server."
    fi
  fi
  local neue_zertifikate=0
  while IFS=$'\t' read -r domain slug live; do
    [ -n "$domain" ] || continue
    printf '%s' "$domain" | grep -Eq "$NAME_OK" || continue
    printf '%s' "$slug" | grep -Eq "$SLUG_OK" || continue

    if [ ! -r "$LIVE_DIR/$domain/fullchain.pem" ]; then
      # ── Erst das Zertifikat, DANN der Block ────────────────────────────────
      # Kein Vorab-Block für die ACME-Prüfung nötig: sie geht über den
      # Port-80-Block, den es ohnehin gibt. Am App-Server nachgemessen
      # (02.09.2026), mit zwei Gegenproben, weil ein einzelnes 200 hier nichts
      # hieße: unbekannter Host + ACME-Pfad + vorhandene Datei -> 200 samt
      # Inhalt; derselbe Host auf einem ANDEREN Pfad -> 301 nach https (der
      # Block greift also wirklich); ACME-Pfad ohne Datei -> 404 statt 301
      # (die ACME-Location greift, nicht die Weiterleitung).
      #
      # Ohne diese Messung stünde hier eine zweite Vorlage und ein zusätzlicher
      # Reload je Adresse — für einen Zustand, der höchstens einen Takt lang
      # sichtbar ist.
      if [ "$acme_ok" -ne 0 ]; then
        # Nicht bei der Zertifikats-Stelle anklopfen, wenn der Fehler bei UNS
        # liegt: das verbrennt nur Fehlversuche an ihrem Limit. Und kein
        # Warte-Merker — sobald es reparariert ist, soll der nächste Lauf sofort
        # wieder greifen, nicht erst in sechs Stunden.
        log "$domain: übersprungen, die ACME-Prüfung kommt gerade nicht an"
        continue
      fi
      if fehlversuch_frisch "$domain"; then
        log "$domain: letzter Versuch ist noch keine $((WARTE_NACH_FEHLVERSUCH / 3600)) h her — übersprungen"
        continue
      fi
      log "$domain: kein Zertifikat — certbot holt eines"
      if ! "$CERTBOT" certonly --webroot -w "$WEBROOT" -d "$domain" \
             --cert-name "$domain" --non-interactive --agree-tos \
             -m "$CERT_MAIL" --keep-until-expiring >/dev/null 2>&1; then
        # Kein Zertifikat, also KEIN Block — es wird nichts ausgeliefert und
        # nichts gemeldet. Der Grund liegt fast immer beim Besitzer: die
        # Adresse zeigt noch nicht auf uns.
        #
        # Und dann wird gewartet, statt es alle Viertelstunde erneut zu
        # versuchen. Eine Adresse, die nie auflöst, klopfte sonst für immer
        # bei der Zertifikats-Stelle an — und genau davor warnt der Auftrag:
        # niemand soll uns an die Ausstellungs-Grenzen fahren.
        fehlversuch_merken "$domain"
        fehler "$domain: certbot hat kein Zertifikat geholt — nichts wird ausgeliefert"
        melden "$domain" false >/dev/null
        continue
      fi
      fehlversuch_loeschen "$domain"
      neue_zertifikate=$((neue_zertifikate + 1))
    fi

    schreibe_block "$VORLAGEN/seite.conf.vorlage" "$domain" "$slug" "$CONF_DIR/$domain.conf" \
      && geaendert=1
  done <<< "$ziele"

  # ── Neu geladen wird NUR, wenn dieser Lauf etwas angefasst hat ────────────
  # Der Takt laeuft viertelstuendlich, und solange kein Haus eine eigene Adresse
  # nachgewiesen hat, aendert JEDER Lauf nichts. Ohne diese Unterscheidung
  # bekaeme nginx 96-mal am Tag einen Reload fuer nichts — beim ersten echten
  # Lauf auf dem App-Server gemessen (02.09.2026, 21:29:54: „Reloading… Reloaded"
  # bei null Adressen und null Aenderungen).
  #
  # `nginx -t` laeuft trotzdem: es kostet nichts, faellt niemandem zur Last und
  # sagt, ob die Konfiguration ueberhaupt noch traegt. Ist sie rot, OHNE dass
  # wir etwas angefasst haben, liegt es nicht an uns — dann wird das auch so
  # gesagt, statt eine Ruecknahme zu melden, die nichts zurueckzunehmen hat.
  if [ "$geaendert" -eq 0 ]; then
    if nginx_prueft; then
      log "nichts zu ändern — kein Reload"
    else
      fehler "nginx -t ist rot, aber NICHT wegen uns: dieser Lauf hat nichts geändert und nichts neu geladen."
      return 1
    fi
  else
    sicher_neu_laden "$sicherung" "Abgleich" || return 1
  fi

  # Gemeldet wird ERST nach dem geglückten Reload — vorher steht nichts.
  local gemeldet=0
  while IFS=$'\t' read -r domain slug live; do
    [ -n "$domain" ] || continue
    [ -r "$LIVE_DIR/$domain/fullchain.pem" ] || continue
    [ -s "$CONF_DIR/$domain.conf" ] || continue
    grep -q 'listen 443' "$CONF_DIR/$domain.conf" || continue
    # Gezählt wird, was der Server auch angenommen hat — sonst meldet die
    # Zeile am Ende mehr, als wirklich steht.
    [ "$(melden "$domain" true)" = "200" ] && gemeldet=$((gemeldet + 1))
  done <<< "$ziele"

  log "fertig — $gemeldet Adresse(n) ausgeliefert, $neue_zertifikate neues/neue Zertifikat(e)"
  return 0
}

stand() {
  echo "Ordner:  $CONF_DIR"
  echo "Server:  $API"
  echo
  echo "Steht gerade da:"
  local datei da
  for datei in "$CONF_DIR"/*.conf; do
    [ -e "$datei" ] || { echo "  (nichts)"; break; }
    da="$(basename "$datei" .conf)"
    if grep -q 'listen 443' "$datei" 2>/dev/null; then
      echo "  $da — ausgeliefert"
    else
      echo "  $da — wartet auf sein Zertifikat"
    fi
  done
  echo
  echo "Soll da stehen (laut Server):"
  local ziele
  if ziele="$(ziele_holen)"; then
    if [ -z "$ziele" ]; then echo "  (nichts)"; else
      printf '%s\n' "$ziele" | while IFS=$'\t' read -r d s l; do echo "  $d → $s (live: $l)"; done
    fi
  else
    echo "  (nicht erreichbar — ein Abgleich würde jetzt NICHTS ändern)"
  fi
}

einrichten() {
  mkdir -p "$CONF_DIR" || return 1
  log "Include-Verzeichnis: $CONF_DIR"
  local quelle="$HIER"
  install -m 0644 "$quelle/aregoland-space-domains.service" /etc/systemd/system/ || return 1
  install -m 0644 "$quelle/aregoland-space-domains.timer"   /etc/systemd/system/ || return 1
  systemctl daemon-reload
  systemctl enable --now aregoland-space-domains.timer || return 1
  log "Timer läuft: $(systemctl is-active aregoland-space-domains.timer)"
  log 'Die include-Zeile steht in deploy/nginx/aregoland.conf und kommt mit dem Deploy.'
  log 'Prüfen mit: nginx -T | grep space-domains'
}

case "${1:-stand}" in
  stand)       stand ;;
  abgleichen)  abgleichen ;;
  einrichten)  einrichten ;;
  *) echo "Aufruf: $0 {stand|abgleichen|einrichten}" >&2; exit 2 ;;
esac
