#!/usr/bin/env python3
"""Meldet einen roten CI-Lauf als Forgejo-Issue — ohne Doppel-Meldungen.

Gemeinsame Melde-Stelle fuer ALLE Workflows, die bei Fehler eine Developer-
Aufgabe aufmachen (deploy, call-tests, desktop-autobuild, desktop-release,
android-tauri-release). Vorher legte jeder rote Lauf ein NEUES Issue an:
landeten mehrere Commits kurz hintereinander auf main, fiel jeder Lauf ueber
denselben Fehler und meldete ihn erneut. Aus einem einzigen roten Test wurden
so drei Developer-Aufgaben — zwei davon banden einen Developer-Platz nur noch
dafuer, nachzuweisen, dass der Fehler laengst behoben war.

Regeln:
  * Existiert schon ein OFFENES Issue mit exakt demselben Titel, wird nur ein
    Kommentar angehaengt (Lauf-Link + Commit stehen im mitgegebenen Text) —
    kein zweites Issue.
  * GESCHLOSSENE Issues zaehlen NICHT. Faellt ein als behoben geltender Fehler
    wieder um, MUSS ein neues Issue aufgehen — sonst verschwindet ein Rueckfall
    still im Verlauf eines erledigten Tickets. Genau das darf das Sicherheitsnetz
    nicht.
  * Laesst sich nicht feststellen, ob schon eins offen ist (API weg, Token
    stumpf), wird ein neues Issue angelegt. Lieber eine Doppel-Meldung als eine
    verlorene.

Damit die Pruefung ueberhaupt greifen kann, muessen die Titel STABIL sein:
keine Lauf-Nummer, kein Commit, kein Tag im Titel — die gehoeren in den Body.

Aufruf:
  python3 .forgejo/scripts/report-failure.py /tmp/issue.json

  Datei:     {"title": "...", "body": "..."}
  Umgebung:  REPO_API       …/api/v1/repos/<owner>/<repo>/issues
             FORGEJO_TOKEN  Bot-Token mit Schreibrecht auf Issues

Beendet sich IMMER mit 0, sobald das Skript laeuft — ein Melde-Problem darf den
ohnehin schon roten Lauf nicht zusaetzlich verwirren. Nur wenn das Skript selbst
fehlt (Checkout ausgefallen), kommt Python gar nicht erst hierher; der Workflow
faellt dann auf den direkten POST zurueck.
"""

import json
import os
import ssl
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

TIMEOUT_S = 20
RETRIES = 3
PAGE_LIMIT = 50
MAX_PAGES = 10  # 500 offene Issues — weit ueber dem, was das Repo je offen hat


def _open(req):
    """Request absetzen. Bei TLS-Murks am Runner ungeprueft nachfassen.

    Die Workflows sprachen Forgejo bisher mit `curl -sk` an; ein Runner mit
    unvollstaendigem CA-Speicher darf die Meldung nicht kosten.
    """
    try:
        return urllib.request.urlopen(req, timeout=TIMEOUT_S)
    except ssl.SSLError:
        lax = ssl.create_default_context()
        lax.check_hostname = False
        lax.verify_mode = ssl.CERT_NONE
        return urllib.request.urlopen(req, timeout=TIMEOUT_S, context=lax)


def request(method, url, token, payload=None):
    """(status, body) oder (None, None), wenn es nach RETRIES nicht klappt."""
    data = json.dumps(payload).encode("utf-8") if payload is not None else None
    for versuch in range(1, RETRIES + 1):
        req = urllib.request.Request(url, data=data, method=method)
        req.add_header("Accept", "application/json")
        req.add_header("Authorization", "token %s" % token)
        if data is not None:
            req.add_header("Content-Type", "application/json")
        try:
            with _open(req) as res:
                return res.status, res.read().decode("utf-8", "replace")
        except urllib.error.HTTPError as e:
            leib = e.read().decode("utf-8", "replace")[:500]
            # 4xx wiederholt sich nicht von selbst (Rechte, kaputte Anfrage).
            if 400 <= e.code < 500:
                print("[melden] %s %s → HTTP %s: %s" % (method, url, e.code, leib))
                return e.code, leib
            print("[melden] %s %s → HTTP %s (Versuch %s/%s)"
                  % (method, url, e.code, versuch, RETRIES))
        except Exception as e:  # Netz weg, Timeout, DNS
            print("[melden] %s %s → %s (Versuch %s/%s)"
                  % (method, url, e, versuch, RETRIES))
        if versuch < RETRIES:
            time.sleep(2 * versuch)
    return None, None


def offenes_issue_finden(api, token, titel):
    """Nummer eines OFFENEN Issues mit exakt diesem Titel — oder None.

    Rueckgabe None heisst BEIDES: "keins offen" und "konnte nicht nachsehen".
    Beide Faelle enden im selben Verhalten (neues Issue anlegen), damit eine
    Stoerung der Suche nie eine Meldung verschluckt.
    """
    for seite in range(1, MAX_PAGES + 1):
        frage = urllib.parse.urlencode({
            "state": "open",   # geschlossene zaehlen NICHT — Rueckfall braucht ein neues Issue
            "type": "issues",  # keine Pull Requests
            "limit": PAGE_LIMIT,
            "page": seite,
        })
        status, leib = request("GET", "%s?%s" % (api, frage), token)
        if status != 200 or leib is None:
            print("[melden] Suche nach offenen Issues fehlgeschlagen — "
                  "lege sicherheitshalber ein neues an.")
            return None
        try:
            issues = json.loads(leib)
        except ValueError:
            print("[melden] Antwort der Issue-Liste unlesbar — lege ein neues an.")
            return None
        if not isinstance(issues, list) or not issues:
            return None
        for issue in issues:
            if (issue.get("title") or "").strip() == titel:
                return issue.get("number")
        if len(issues) < PAGE_LIMIT:
            return None
    return None


def main():
    pfad = sys.argv[1] if len(sys.argv) > 1 else "/tmp/issue.json"
    api = (os.environ.get("REPO_API") or "").rstrip("/")
    token = os.environ.get("FORGEJO_TOKEN") or ""

    if not token:
        print("SUPPORT_BOT_TOKEN nicht gesetzt — Developer-Aufgabe kann nicht erstellt werden.")
        return
    if not api:
        print("[melden] REPO_API nicht gesetzt — Meldung nicht moeglich.")
        return

    with open(pfad, "r", encoding="utf-8") as f:
        payload = json.load(f)
    titel = (payload.get("title") or "").strip()
    text = payload.get("body") or ""
    if not titel:
        print("[melden] Kein Titel im Payload — Meldung nicht moeglich.")
        return

    nummer = offenes_issue_finden(api, token, titel)

    if nummer is not None:
        kommentar = (
            "**Schon wieder** — derselbe Fehler ist in einem weiteren Lauf "
            "aufgetreten. Dieser Lauf hat deshalb KEIN neues Ticket aufgemacht, "
            "sondern haengt sich hier an.\n\n" + text
        )
        status, _ = request("POST", "%s/%s/comments" % (api, nummer), token,
                            {"body": kommentar})
        if status and 200 <= status < 300:
            print("Issue #%s ist schon offen — Wiederholung als Kommentar "
                  "angehaengt, kein zweites Ticket." % nummer)
            return
        print("[melden] Kommentar an #%s fehlgeschlagen — lege ein eigenes "
              "Issue an, damit die Meldung nicht verloren geht." % nummer)

    status, leib = request("POST", api, token, {"title": titel, "body": text})
    if status and 200 <= status < 300:
        try:
            neu = json.loads(leib).get("number")
        except (ValueError, AttributeError):
            neu = "?"
        print("Forgejo-Issue #%s angelegt — der KZ-Poller spiegelt es als "
              "KZ-Aufgabe an:developer." % neu)
    else:
        print("[melden] Issue konnte NICHT angelegt werden (HTTP %s)." % status)


if __name__ == "__main__":
    try:
        main()
    except Exception as e:  # nie den ohnehin roten Lauf zusaetzlich stoeren
        print("[melden] unerwarteter Fehler: %s" % e)
    sys.exit(0)
