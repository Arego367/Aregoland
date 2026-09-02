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
# ZWEI STUFEN JE ADRESSE, weil das Zertifikat sich selbst im Weg steht: für die
# ACME-Prüfung muss die Adresse auf Port 80 schon erreichbar sein, für den
# 443-Block muss das Zertifikat schon da sein. Also erst ein Port-80-Block
# (`acme.conf.vorlage`), dann certbot, dann der volle Block (`seite.conf.vorlage`).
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

schreibe_block() {
  local vorlage="$1" domain="$2" slug="$3" ziel="$4"
  sed -e "s|__DOMAIN__|$domain|g" -e "s|__SLUG__|$slug|g" "$vorlage" > "$ziel"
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
  local neue_zertifikate=0
  while IFS=$'\t' read -r domain slug live; do
    [ -n "$domain" ] || continue
    printf '%s' "$domain" | grep -Eq "$NAME_OK" || continue
    printf '%s' "$slug" | grep -Eq "$SLUG_OK" || continue

    if [ ! -r "$LIVE_DIR/$domain/fullchain.pem" ]; then
      # Stufe 1: Port 80, damit die ACME-Prüfung überhaupt ankommt.
      log "$domain: kein Zertifikat — Stufe 1 (nur Port 80) und certbot"
      schreibe_block "$VORLAGEN/acme.conf.vorlage" "$domain" "$slug" "$CONF_DIR/$domain.conf"
      sicher_neu_laden "$sicherung" "Stufe 1 für $domain" || return 1
      if ! "$CERTBOT" certonly --webroot -w "$WEBROOT" -d "$domain" \
             --cert-name "$domain" --non-interactive --agree-tos \
             -m "$CERT_MAIL" --keep-until-expiring >/dev/null 2>&1; then
        # Kein Zertifikat, also kein 443-Block. Der Port-80-Block bleibt
        # stehen (er antwortet 404 und trägt die ACME-Prüfung) — beim nächsten
        # Lauf wird es erneut versucht. Der Grund liegt fast immer beim
        # Besitzer: die Adresse zeigt noch nicht auf uns.
        fehler "$domain: certbot hat kein Zertifikat geholt — bleibt auf Stufe 1"
        melden "$domain" false >/dev/null
        continue
      fi
      neue_zertifikate=$((neue_zertifikate + 1))
    fi

    schreibe_block "$VORLAGEN/seite.conf.vorlage" "$domain" "$slug" "$CONF_DIR/$domain.conf"
  done <<< "$ziele"

  sicher_neu_laden "$sicherung" "Abgleich" || return 1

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
  log 'Die include-Zeile steht in deploy/nginx/aregoland.conf und kommt mit dem naechsten Deploy.'
  log "und kommt mit dem nächsten Deploy — prüfe mit: nginx -T | grep space-domains"
}

case "${1:-stand}" in
  stand)       stand ;;
  abgleichen)  abgleichen ;;
  einrichten)  einrichten ;;
  *) echo "Aufruf: $0 {stand|abgleichen|einrichten}" >&2; exit 2 ;;
esac
