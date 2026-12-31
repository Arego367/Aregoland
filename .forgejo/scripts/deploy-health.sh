#!/usr/bin/env bash
# The health check of what is delivered (2981) — runs on the APP SERVER.
#
# Until 2981 this stood as one quoted ssh line in deploy.yml's job `deploy`
# and ran as root. Now /usr/local/sbin/aregoland-align runs it (verb
# `health`) as `nobody`, from the commit the checkout /root/Aregoland was just
# set to — never from the caller. It reads nothing private: unit states,
# public and local HTTP answers, and the world-readable live bundle under
# /srv/aregoland/live/current. Exit 0 = healthy; the last line it prints is
# the red assertion deploy.yml's report names (3533).
set -u
sleep 3
systemctl is-active --quiet nginx || { echo "Nginx is not running"; exit 1; }
systemctl is-active --quiet aregoland-signaling || { echo "signaling-prod is not running"; exit 1; }
systemctl is-active --quiet aregoland-signaling-dev || { echo "signaling-dev is not running"; exit 1; }
# dev ist seit 2650q die offene Spielwiese (Basic-Auth entfernt), und
# seit 2716c kommt sein Inhalt über den neuen Weg (Empfänger,
# /srv/aregoland/dev/current). 200 ist der gesunde Zustand; bis
# 2716c erwartete diese Zeile noch 401 und war seit 2650q rot.
DEV_CODE=$(curl -sk -o /dev/null -w "%{http_code}" https://dev.aregoland.eu/)
[ "$DEV_CODE" = "200" ] || { echo "dev.aregoland.eu expected 200 (the open playground), got $DEV_CODE"; exit 1; }
curl -sf -o /dev/null https://app.aregoland.eu/ || { echo "app.aregoland.eu not reachable"; exit 1; }
# 2973: /api/health, not GET /spaces — since 2945ag the directory answers
# 404 without an app session, and this probe has none (run 8307 red).
grep -q "\"status\":\"ok\"" <<<"$(curl -sf http://127.0.0.1:3002/api/health)" || { echo "signaling-dev API not reachable"; exit 1; }
grep -q "\"status\":\"ok\"" <<<"$(curl -sf http://127.0.0.1:3001/api/health)" || { echo "signaling-prod API not reachable"; exit 1; }
# 1103e: API-Pfade über die ÖFFENTLICHE Adresse prüfen, nicht nur
# containerintern. Die beiden Zeilen darüber gehen direkt auf
# 127.0.0.1:3001/3002 und sind darum blind dafür, ob nginx den
# Pfad überhaupt weiterreicht: fehlt die `location` im Snippet,
# bekommt das Gerät des Nutzers 405/HTML statt einer Antwort,
# während jeder Check grün bleibt. Genau so lief 1103 — Endpunkt
# gebaut, ausgerollt, und trotzdem kam kein Antrag an.
# Ein leerer POST muss vom Node-Prozess beantwortet werden (JSON);
# text/html heißt: nginx hat geantwortet, nicht die App.
# 2986k: `support` is `support/message` — the old catch-all `/support`
# (410 support_removed) went with 2912bw; signaling now answers every
# other /support* path 404 without a content type, by design.
# 3400eo: `space-url-request` left the list — the house address request
# went with the old public pages (signaling-server and the nginx snippet).
for P in space-protection-request support/message; do
  CT=$(curl -sk -o /dev/null -w "%{content_type}" -X POST -H "Content-Type: application/json" -d "{}" https://app.aregoland.eu/$P)
  case "$CT" in
    application/json*) echo "  ok: /$P is routed to the signaling server" ;;
    *) echo "API path /$P does not answer as JSON (content-type: $CT) — is an nginx location missing in deploy/nginx/snippets/?"; exit 1 ;;
  esac
done
# 3025n: the weather goes through signaling (location /weather/).
# A GET without a place is refused by the handler with JSON (400);
# text/html means nginx sent it to the SPA fallback.
CT=$(curl -sk -o /dev/null -w "%{content_type}" https://app.aregoland.eu/weather/forecast)
case "$CT" in
  application/json*) echo "  ok: /weather/ is routed to the signaling server" ;;
  *) echo "API path /weather/forecast does not answer as JSON (content-type: $CT) — is location /weather/ missing in deploy/nginx/snippets/?"; exit 1 ;;
esac
# 1407: Der Selbst-Updater der PC-Huelle fragt NICHT /api/desktop-update,
# sondern den Plattform-Pfad aus desktop/src-tauri/tauri.conf.json
# (plugins.updater.endpoints = .../api/desktop-update/{{target}}/{{arch}},
# Tauri setzt windows/linux bzw. x86_64 ein). Dafuer stand im Snippet nur
# ein Exakt-Match auf den nackten Pfad — der deckt den Unterpfad NICHT ab,
# der Aufruf fiel in den SPA-Fallback und bekam 200 + index.html. Der
# Updater war damit auf Windows UND Linux komplett tot, waehrend der
# Sammel-Pfad und der Server-Smoke gruen blieben (Aras-Befund 1407).
# Geprueft wird darum der Pfad, den das Plugin WIRKLICH aufruft, und zwar
# am INHALT statt am Status: der Fehlerfall war 200, ein Status-Check
# haette ihn durchgelassen. 204 ist gesund (kein signiertes Release fuer
# diese Fassung) und beweist die Route trotzdem — der SPA-Fallback kann
# kein 204, der liefert immer 200 + HTML.
for PLAT in windows/x86_64 linux/x86_64; do
  UP=$(curl -sk -o /dev/null -w "%{http_code} %{content_type}" https://app.aregoland.eu/api/desktop-update/$PLAT)
  case "$UP" in
    "200 application/json"*) echo "  ok: /api/desktop-update/$PLAT delivers the update manifest" ;;
    204*) echo "  ok: /api/desktop-update/$PLAT -> 204 (no release for this version, route stands)" ;;
    *) echo "Update path /api/desktop-update/$PLAT answers [$UP] instead of JSON — this is the endpoint from tauri.conf.json; does the location in deploy/nginx/snippets/ cover the sub-path (prefix instead of =)?"; exit 1 ;;
  esac
done
# 588a/3510bp: the Nest and house-node installers on aregoland.eu.
# 3533: THIS RUN DELIVERS NGINX, NOT THE BUNDLE. The files come
# with the live bundle (restart-frontend.sh -> publish-*-installer.sh,
# nightly live / live sofort), hours after the commit that adds them.
# So the probe is „what lies in live/current is served, byte for
# byte" — the part nginx answers for — never „must exist": 3510bp
# added a must-exist probe in the commit that first built the files,
# and the deploy of that commit was red against a bundle that could
# not carry them yet. A NEW public bundle file goes into this list
# the same way; nothing about the content of the bundle is asserted here.
# 6015: nest/install-proxmox (5927k) and nest/nest-version.json (4225v) were
# laid into the bundle but never probed here; tests/deploy-health-form.smoke.mjs
# saw it from 1.11 and ran nowhere — it runs in scripts/build-start-check.sh now.
for F in nest/install nest/install-proxmox nest/nest-bundle.tar.gz nest/nest-bundle.tar.gz.sha256 nest/nest-version.json knoten/install knoten/knoten-bundle.tar.gz knoten/knoten-bundle.tar.gz.sha256; do
  if [ ! -f "/srv/aregoland/live/current/$F" ]; then
    echo "  wait: $F is not in the live bundle yet (it comes with the next live) — nothing for nginx to serve"
    continue
  fi
  WANT=$(sha256sum < "/srv/aregoland/live/current/$F" | cut -d" " -f1)
  GOT=$(curl -sf "https://aregoland.eu/$F" | sha256sum | cut -d" " -f1)
  [ "$WANT" = "$GOT" ] || { echo "aregoland.eu/$F does not serve the file of the live bundle — is its location missing in deploy/nginx/aregoland.conf?"; exit 1; }
  echo "  ok: aregoland.eu/$F serves the file of the live bundle"
done
# 1144: Auf aregoland.eu liegt seit dem Ausbau der Schaufenster-Seite
# fast nichts mehr — aber die Datenschutzerklärung MUSS dort stehen:
# Abschnitt 9 beider Fassungen nennt genau diese URL, und die
# Datenschutz-Angabe des Play-Store-Eintrags zeigt darauf. Ein 404
# wäre ein Rechts-Problem, kein Schönheitsfehler.
# 1420: Gemessen wird der INHALT, nicht nur der Status. Bis 3400eo
# rutschte ein Pfad ohne `location =` in den Kuerzel-Rueckfall und
# antwortete mit 200 und der Haus-Seite; seither antwortet er 404.
# Der Inhalt bleibt die schaerfere Frage: auch eine 200 mit einer
# anderen Datei waere eine fehlende Pflichtangabe.
DS_CODE=$(curl -sk -o /dev/null -w "%{http_code}" https://aregoland.eu/datenschutz)
[ "$DS_CODE" = "200" ] || { echo "aregoland.eu/datenschutz answers $DS_CODE instead of 200 — mandatory document not reachable"; exit 1; }
grep -q "Verantwortlicher" <<<"$(curl -sk https://aregoland.eu/datenschutz)" \
  || { echo "aregoland.eu/datenschutz answers but does not carry the statement (another file instead of the one in location = /datenschutz?)"; exit 1; }
# Das Impressum (§ 5 DDG) liegt seit 1420 daneben, gleiche Bauart.
IM_CODE=$(curl -sk -o /dev/null -w "%{http_code}" https://aregoland.eu/impressum)
[ "$IM_CODE" = "200" ] || { echo "aregoland.eu/impressum answers $IM_CODE instead of 200 — mandatory document not reachable"; exit 1; }
grep -q "Angaben gemaess\|Angaben gemäß" <<<"$(curl -sk https://aregoland.eu/impressum)" \
  || { echo "aregoland.eu/impressum answers but does not carry the imprint (another file instead of the one in location = /impressum?)"; exit 1; }
# Die Nutzungsbedingungen (1718, DSA Art. 14) — erzeugt beim Bauen,
# gleiche Bauart der Auslieferung. Gemessen an einem Satz aus
# Abschnitt 5, nicht an der Ueberschrift: die stuende auch in einer
# halb leeren Seite.
NB_CODE=$(curl -sk -o /dev/null -w "%{http_code}" https://aregoland.eu/nutzungsbedingungen)
[ "$NB_CODE" = "200" ] || { echo "aregoland.eu/nutzungsbedingungen answers $NB_CODE instead of 200 — mandatory document not reachable"; exit 1; }
grep -q "Wann wir dir etwas wegnehmen" <<<"$(curl -sk https://aregoland.eu/nutzungsbedingungen)" \
  || { echo "aregoland.eu/nutzungsbedingungen answers but does not carry the terms (another file instead of the one in location = /nutzungsbedingungen?)"; exit 1; }
# 1420v: Alle drei App-Adressen liefern die App SELBST aus — kein
# Sprung mehr von .de/.com auf .eu (Aras: keine Verlinkung, das
# werde als Spam gesehen). Ein 301/302 hier hiesse, der
# Weiterleitungs-Block ist zurueck; gemessen wird darum auf 200.
for H in app.aregoland.eu app.aregoland.de app.aregoland.com; do
  A_CODE=$(curl -sk -o /dev/null -w "%{http_code}" "https://$H/")
  [ "$A_CODE" = "200" ] || { echo "$H/ answers $A_CODE instead of 200 — does the address not serve the app itself (redirect back)?"; exit 1; }
done
# 1420: Die Wurzel zeigt das Haus, das der Knoten auf KZ unter
# /public-root nennt (3400br) — ohne Haus geht die Seite selbst in
# die App. Beide Zustände sind richtig, ein
# DRITTER wäre der Fehler: 404 oder 500 auf der Wurzel-Domain
# heißt, dass die nginx-Zeile kaputt ist, und dort hängt dann auch
# das Impressum. Kein Prüflauf deckt das ab, nginx-Verhalten sieht
# man nur am laufenden Server.
for H in aregoland.eu aregoland.de aregoland.com; do
  W_CODE=$(curl -sk -o /dev/null -w "%{http_code}" "https://$H/")
  case "$W_CODE" in
    200|302) ;;
    *) echo "$H/ answers $W_CODE — expected 302 (into the app) or 200 (root space)"; exit 1 ;;
  esac
done
# 3337: share links sent on the root address (`?qr=`, `?invite=`,
# `?theme=`) go into the app with the query unchanged, before the
# house page swallows it. A plain query stays on the root.
for H in aregoland.eu aregoland.de aregoland.com; do
  for Q in "qr=AB%2Bc%3D" "invite=x1" "theme=AT10000000000" "lang=de&invite=x1"; do
    SL=$(curl -sk -o /dev/null -w "%{http_code} %{redirect_url}" "https://$H/?$Q")
    [ "$SL" = "302 https://app.aregoland.eu/?$Q" ] || { echo "$H/?$Q answers \"$SL\" instead of 302 to https://app.aregoland.eu/?$Q — is the share-link redirect missing in location = / of deploy/nginx/aregoland.conf?"; exit 1; }
  done
  SN=$(curl -sk -o /dev/null -w "%{http_code} %{redirect_url}" "https://$H/?lang=de")
  case "$SN" in
    "200 "|"302 https://app.aregoland.eu/") ;;
    *) echo "$H/?lang=de answers \"$SN\" — expected the plain root (200, or 302 into the app without the query)"; exit 1 ;;
  esac
done
# 2961e/2961h: an invented address is a real 404 — on the root
# domains and on the app hosts (until 2961: 200 + house page or
# app shell for anything). Status only: the 404 page itself
# (public/404.html) reaches live with the nightly bundle.
# 3400eo: a single invented word on the root domains is a 404 too
# now (the short-name fallback `/<kürzel>` is gone), and so is the
# page data of any house but ours under /public-space/.
for U in https://aregoland.eu/gibt/es-nicht https://aregoland.eu/gibt-es-nicht-3400 https://aregoland.eu/public-space/gibt-es-nicht-3400 https://aregoland.eu/version.json https://app.aregoland.eu/gibt-es-nicht-2961 https://dev.aregoland.eu/gibt-es-nicht-2961; do
  NF=$(curl -sk -o /dev/null -w "%{http_code}" "$U")
  [ "$NF" = "404" ] || { echo "$U answers $NF instead of 404 — is a catch-all fallback back in deploy/nginx/aregoland.conf?"; exit 1; }
done
# 5756c (KZ card 0.141): the KZ app's App Links file. Without it Android
# opens Aras' KZ access link in the browser, not in the app, and the app
# never gets its cookie. JSON naming kz.aregoland.app, no redirect.
AL=$(curl -sk -w "\n%{http_code} %{content_type}" https://aregoland.de/.well-known/assetlinks.json)
case "$(printf '%s' "$AL" | tail -1)" in
  "200 application/json"*) ;;
  *) echo "aregoland.de/.well-known/assetlinks.json answers \"$(printf '%s' "$AL" | tail -1)\" — is its location missing in deploy/nginx/aregoland.conf?"; exit 1 ;;
esac
grep -q '"package_name":"kz.aregoland.app","sha256_cert_fingerprints":\["[0-9A-F:]\{95\}"' <<<"$AL" \
  || { echo "aregoland.de/.well-known/assetlinks.json does not name kz.aregoland.app with a fingerprint"; exit 1; }
echo "  ok: aregoland.de/.well-known/assetlinks.json names the KZ app"
# 4478fm (card 6 6.14): the same file for the Aregoland app on app.aregoland.eu,
# with both certificates; without it a tapped link opens the browser.
AL=$(curl -sk -w "\n%{http_code} %{content_type}" https://app.aregoland.eu/.well-known/assetlinks.json)
case "$(printf '%s' "$AL" | tail -1)" in
  "200 application/json"*) ;;
  *) echo "app.aregoland.eu/.well-known/assetlinks.json answers \"$(printf '%s' "$AL" | tail -1)\" — is its location missing in deploy/nginx/aregoland.conf?"; exit 1 ;;
esac
grep -q '"package_name":"eu.aregoland.app","sha256_cert_fingerprints":\["1C:BE:[0-9A-F:]\{89\}","06:2B:[0-9A-F:]\{89\}"\]' <<<"$AL" \
  || { echo "app.aregoland.eu/.well-known/assetlinks.json does not name eu.aregoland.app with its two fingerprints"; exit 1; }
echo "  ok: app.aregoland.eu/.well-known/assetlinks.json names the Aregoland app"
# 3480 (card 2.3.10): „Schreib uns“ — aregoland.eu/support and /hilfe
# answer the page; .de and .com go to .eu with 301.
for P in support hilfe; do
  SC=$(curl -sk -o /dev/null -w "%{http_code}" "https://aregoland.eu/$P")
  [ "$SC" = "200" ] || { echo "aregoland.eu/$P answers $SC instead of 200 — is location (support|hilfe) missing in deploy/nginx/aregoland.conf?"; exit 1; }
  for H in aregoland.de aregoland.com; do
    SL=$(curl -sk -o /dev/null -w "%{http_code} %{redirect_url}" "https://$H/$P")
    [ "$SL" = "301 https://aregoland.eu/$P" ] || { echo "$H/$P answers \"$SL\" instead of 301 to https://aregoland.eu/$P"; exit 1; }
  done
done
# Und /public-root muss lesbar sein: die Seite fragt es beim Start
# ab. Kommt dort kein JSON, findet die Wurzel ihr Haus nie.
# 3400br: die Antwort kommt vom Knoten auf KZ. Ist KZ nicht
# erreichbar (502/504), haelt das KEINEN App-Deploy auf — die
# beiden haben nichts miteinander zu tun; die Wurzel
# geht dann in die App, und die zweite Frage unten entfaellt.
PR=$(curl -sk -o /dev/null -w "%{http_code} %{content_type}" https://aregoland.eu/public-root)
KNOTEN_DA=1
case "$PR" in
  "200 application/json"*) ;;
  502\ *|504\ *) KNOTEN_DA=0; echo "  warn: aregoland.eu/public-root answers $PR — the KZ node is not reachable; the root goes into the app until it is back" ;;
  *) echo "aregoland.eu/public-root does not answer as JSON ($PR) — is the location missing in deploy/nginx/aregoland.conf?"; exit 1 ;;
esac
# 1545: Die ZWEITE Frage — traegt das Kuerzel ueberhaupt ein Haus?
#
# Die Pruefungen darueber messen fast nichts: 302 ODER 200 ist
# zusammen jede Antwort ausser einem Absturz, und ein JSON-Kopf sagt
# nur, dass die nginx-Zeile lesbar ist, nicht dass sie traegt. Genau
# dazwischen liegt der Ausfall, der die Wurzel fuenf Tage lang
# abgeschaltet hat: nginx sagte "aregoland", die Adresse des Hauses
# hiess noch "manoland", `/public-space/aregoland` gab 404 — und weil
# `seitenZiel()` daraufhin im BROWSER in die App zurueckgeht, blieb
# am HTTP-Kopf ueberall 200 stehen. Der offizielle Auftritt war aus,
# kein Wert wurde rot.
#
# Es ist dieselbe Frage, die die Seite ohnehin stellt (Card 6.106,
# Punkte 3 und 4). Drei Faelle, und nur der erste ist ein Fehler:
#   Kuerzel gesetzt, kein Haus dahinter -> die Wurzel ist tot, melden.
#   Knoten nennt kein Haus -> die Seite geht in die App, GEWOLLT.
#   Ruhende Seite -> zaehlt wie kein Haus; fuer den Besucher ist es
#     dasselbe, und die Antwort traegt dann `dormant` statt `space`.
WURZEL_SLUG=""
[ "$KNOTEN_DA" = 1 ] && WURZEL_SLUG=$(curl -sk https://aregoland.eu/public-root | sed -n "s/.*\"slug\"[[:space:]]*:[[:space:]]*\"\([^\"]*\)\".*/\1/p")
if [ "$KNOTEN_DA" = 0 ]; then
  :
elif [ -z "$WURZEL_SLUG" ]; then
  echo "  ok: the node names no house — the root page goes into the app (intended state)"
else
  WURZEL_PS=$(curl -sk "https://aregoland.eu/public-space/$WURZEL_SLUG")
  # Auf "space": pruefen, NICHT auf space — ein Kuerzel wie `myspace`
  # stuende sonst als `{"slug":"myspace","dormant":true}` da und liefe
  # als heil durch.
  case "$WURZEL_PS" in
    *\"space\":*) echo "  ok: root short code $WURZEL_SLUG carries a space" ;;
    *) echo "Root broken: nginx points at the short code $WURZEL_SLUG, but /public-space/$WURZEL_SLUG carries no space (404, deleted or dormant). All three root domains thus fall silently into the app although they answer 200. Does the house on the KZ node still carry its page? (Since 3400eo nginx hands only /public-space/aregoland to the node — a different short code needs its location in deploy/nginx/aregoland.conf.)"; exit 1 ;;
  esac
fi
echo "dev + app health check passed"
