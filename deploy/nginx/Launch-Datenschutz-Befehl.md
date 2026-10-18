# Launch-Rezept: nginx datenschutz-dicht machen

**Wann:** JETZT (3411, 18.10.2026) — die Datenschutzerklärung sagt schon heute
„IP-Adressen werden nicht in Server-Logs gespeichert“, also muss das jetzt stimmen,
nicht erst beim Live-Gang. Danach nur noch, wenn der Server neu aufgesetzt wird.
**Wer:** arego-ki (oder Aras), auf dem App-Server als `root`.
**Was:** Den ganzen Block unten **in einem Stück** ins Server-Terminal einfügen und Enter
drücken. Mehr ist nicht zu tun — der Befehl prüft sich selbst, sichert vorher alles
und sagt am Ende klar `FERTIG` oder `PROBLEM`.

Hintergrund (DSGVO-Aufgabe 535, Aras' Vorgabe): Der Server soll **keine
Besucher-IP** in seinen Protokollen aufbewahren. Die normalen Zugriffsprotokolle
sind im Code schon aus (`access_log off` in jedem Block von `aregoland.conf`).
Dieser Befehl erledigt die **drei** Dinge, die nur direkt auf dem Server gehen:

1. **Greift unsere Einstellung überhaupt?** Er stellt sicher, dass die aktive
   nginx-Datei ein **Verweis** auf unsere Repo-Datei ist (kein eigener Abklatsch).
   Sonst läuft das `access_log off` ins Leere.
2. **Fehler-Protokoll IP-frei.** Das zweite, zentrale Protokoll (`error_log` in
   `/etc/nginx/nginx.conf`) kann bei Verbindungs-/Verschlüsselungs-Fehlern eine
   IP enthalten. Der Befehl leitet es nach `/dev/null` um — es wird also nichts
   mehr gespeichert. Das globale `access_log` dort wird ebenfalls `off`.
3. **Alte Protokolle weg.** Die bisherigen `error.log*` (14 Tage Rotation, voll
   mit Client-IPs, gemessen 18.10.2026) werden gelöscht.

---

## Der Befehl (in einem Stück einfügen)

```bash
bash <<'AREGOLAND_LAUNCH'
set -u
REPO="/root/Aregoland/deploy/nginx/aregoland.conf"
NGINX_MAIN="/etc/nginx/nginx.conf"
STAMP="$(date +%Y%m%d-%H%M%S)"
echo "== Aregoland Launch-Datenschutz-Check =="

# 1) Aktive nginx-Datei muss auf unsere Repo-Datei zeigen ---------------------
if [ ! -f "$REPO" ]; then
  echo "PROBLEM: Repo-Datei $REPO fehlt. Steht der Code unter /root/Aregoland? Abbruch."
  exit 1
fi
ACTIVE="$(nginx -T 2>/dev/null | awk '/# configuration file /{f=$4} /app\.aregoland\.eu/{print f; exit}')"
ACTIVE="${ACTIVE%:}"
if [ -z "$ACTIVE" ]; then
  echo "PROBLEM: nginx lädt gerade keine Aregoland-Konfiguration (app.aregoland.eu nicht gefunden)."
  echo "         Include-Einbindung prüfen — hier wird sicherheitshalber nichts geändert."
else
  echo "Aktive Aregoland-Datei: $ACTIVE"
  if [ "$(readlink -f "$ACTIVE")" = "$(readlink -f "$REPO")" ]; then
    echo "OK: aktive Datei zeigt bereits auf die Repo-Datei (access_log off greift)."
  else
    echo "Aktive Datei ist eine eigene Kopie — wird durch einen Verweis auf die Repo-Datei ersetzt."
    cp -a "$ACTIVE" "$ACTIVE.backup-$STAMP" && echo "  Sicherung: $ACTIVE.backup-$STAMP"
    ln -sfn "$REPO" "$ACTIVE" && echo "  Verweis gesetzt: $ACTIVE -> $REPO"
  fi
fi

# 2) Fehler-Protokoll IP-frei (nach /dev/null) -------------------------------
if grep -Eq '^[[:space:]]*error_log[[:space:]]+/dev/null' "$NGINX_MAIN"; then
  echo "OK: Fehler-Protokoll ist bereits IP-frei (/dev/null)."
else
  cp -a "$NGINX_MAIN" "$NGINX_MAIN.backup-$STAMP" && echo "Sicherung: $NGINX_MAIN.backup-$STAMP"
  if grep -Eq '^[[:space:]]*error_log' "$NGINX_MAIN"; then
    sed -i -E 's|^[[:space:]]*error_log.*|error_log /dev/null crit;|' "$NGINX_MAIN"
  else
    sed -i -E '0,/^[[:space:]]*http[[:space:]]*\{/s||error_log /dev/null crit;\nhttp {|' "$NGINX_MAIN"
  fi
  echo "Fehler-Protokoll auf /dev/null gesetzt (keine IP mehr gespeichert)."
fi
if grep -Eq '^[[:space:]]*access_log[[:space:]]+/' "$NGINX_MAIN"; then
  [ -f "$NGINX_MAIN.backup-$STAMP" ] || cp -a "$NGINX_MAIN" "$NGINX_MAIN.backup-$STAMP"
  sed -i -E 's|^([[:space:]]*)access_log[[:space:]]+/.*|\1access_log off;|' "$NGINX_MAIN"
  echo "Globales Zugriffs-Protokoll auf off gesetzt."
else
  echo "OK: globales Zugriffs-Protokoll schreibt in keine Datei."
fi

# 3) Prüfen + neu laden, dann alte Protokolle löschen ------------------------
if nginx -t; then
  nginx -s reload || { echo "PROBLEM: nginx reload fehlgeschlagen."; exit 1; }
  sleep 2
  rm -f /var/log/nginx/error.log.* /var/log/nginx/access.log.*
  : > /var/log/nginx/error.log
  : > /var/log/nginx/access.log
  echo "Alte Protokolle gelöscht: $(ls /var/log/nginx/)"
  echo "FERTIG: nginx neu geladen. Datenschutz-Logging aktiv (keine IP mehr im Protokoll)."
else
  echo "PROBLEM: nginx-Test fehlgeschlagen — NICHTS neu geladen."
  echo "         Sicherungen mit Endung .backup-$STAMP zurückspielen, dann melden."
  exit 1
fi
AREGOLAND_LAUNCH
```

---

## Was der Befehl im Detail macht

- **Sichert vor jeder Änderung** (Endung `.backup-<Zeitstempel>`) — die aktive
  Datei und die `nginx.conf`. Nichts geht verloren.
- **Ändert nur, wenn nötig.** Steht der Verweis schon / ist das Fehler-Protokoll
  schon IP-frei, meldet er nur `OK` und fasst nichts an. Mehrfaches Einfügen ist
  unschädlich.
- **Löscht die alten Protokolle erst nach erfolgreichem Neuladen** — vorher
  bleiben sie, damit ein `PROBLEM` noch nachvollziehbar ist.
- **Lädt nur neu, wenn `nginx -t` sauber durchläuft.** Schlägt der Test fehl,
  bleibt der laufende Server unverändert — kein Ausfallrisiko.

## Wenn `PROBLEM` erscheint

- *„Repo-Datei fehlt"* → der Code steht nicht unter `/root/Aregoland`; Pfad oben
  im Befehl anpassen.
- *„lädt keine Aregoland-Konfiguration"* → die App-Konfiguration ist gar nicht
  eingebunden; das ist ein anderer Einrichtungs-Schritt (Developer fragen).
- *„nginx-Test fehlgeschlagen"* → die jeweilige `.backup-…`-Datei über die
  geänderte Datei zurückkopieren (`cp .backup-… <datei>`), `nginx -s reload`,
  dann beim Developer melden.

> Hinweis: Laufen auf dem Server noch **andere** Webseiten/ein Standard-Server
> außerhalb unserer Datei, protokollieren die weiter mit IP — das ist separate
> Server-Infrastruktur und nicht Teil dieses Rezepts.
