#!/usr/bin/env python3
"""Meldet einen roten CI-Lauf als Forgejo-Issue — ohne Doppel-Meldungen.

Gemeinsame Melde-Stelle fuer ALLE Workflows, die bei Fehler eine Developer-
Aufgabe aufmachen (deploy, call-tests, desktop-autobuild, desktop-release,
android-release). Vorher legte jeder rote Lauf ein NEUES Issue an:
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
  * Ein Lauf auf einem UEBERHOLTEN Stand meldet gar nicht mehr (Aufgabe 1119).
    Details unter run_is_outdated().
  * Laesst sich nicht feststellen, ob schon eins offen ist (API weg, Token
    stumpf), wird ein neues Issue angelegt. Lieber eine Doppel-Meldung als eine
    verlorene.

Damit die Pruefung ueberhaupt greifen kann, muessen die Titel STABIL sein:
keine Lauf-Nummer, kein Commit, kein Tag im Titel — die gehoeren in den Body.

Aufruf:
  python3 .forgejo/scripts/report-failure.py /tmp/issue.json
  python3 .forgejo/scripts/report-failure.py --ueberholt

  Die zweite Form MELDET NICHTS. Sie beantwortet nur dieselbe Frage, die die
  erste vor dem Melden stellt — „hat dieser Lauf ueberhaupt noch etwas ueber den
  aktuellen Stand zu sagen?" — und gibt als LETZTE Zeile `ueberholt=ja` oder
  `ueberholt=nein` aus. Dafuer steht sie hier und nicht in einem eigenen Skript:
  es ist dasselbe Urteil, und zwei Fassungen davon wuerden auseinanderlaufen
  (A22). Wer sie braucht: deploy.yml ueberspringt damit Gate UND Deploy eines
  laengst ueberholten Commits, statt 28 Minuten des einzigen Runner-Platzes
  darauf zu verbrauchen.

  Datei:     {"title": "...", "body": "..."}
  Umgebung:  REPO_API       …/api/v1/repos/<owner>/<repo>/issues
             FORGEJO_TOKEN  Bot-Token mit Schreibrecht auf Issues

             TIP_BRANCH     optional, meldet den Workflow fuer die
             TIP_COMMIT     Ueberholt-Pruefung an (alle drei noetig, sonst
             TIP_WORKFLOW   bleibt es beim Verhalten oben)

             REPORT_ONLY_NEW=1  optional: bei einem schon offenen Ticket
                            gleichen Titels GAR NICHTS tun — auch keinen
                            Kommentar. Fuer Melder, die von sich aus im Takt
                            laufen (Deploy-Waechter, Aufgabe 1161), siehe
                            only_new().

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

# Laufzustaende, aus denen keine Meldung mehr kommen KANN. Ein so beendeter Lauf
# der Spitze zaehlt darum nicht als "die Spitze wird selbst geprueft".
DEAD_RUN_STATES = ("cancelled", "skipped")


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
        # Ohne Token: nur fuer die Lese-Pruefungen unten, siehe read_json().
        if token:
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


def only_new():
    """True, wenn dieser Melder bei einem schon offenen Ticket SCHWEIGEN soll.

    Standard ist Nein: die Workflow-Melder haengen einen Kommentar an, weil
    ihre Wiederholungen an echten Laeufen haengen und darum von selbst enden.
    Ein Melder, der im Takt laeuft (Deploy-Waechter), setzt REPORT_ONLY_NEW=1 —
    sonst schriebe er stuendlich in dasselbe Ticket.
    """
    return (os.environ.get("REPORT_ONLY_NEW") or "").strip() == "1"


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


def read_json(url, token):
    """JSON von einem Lese-Endpunkt — oder None, wenn nicht feststellbar.

    Der Melde-Token ist auf Issues zugeschnitten; lehnt er einen Lese-Endpunkt
    ab (401/403), wird EINMAL ohne Token nachgefasst — das Code-Repo ist anonym
    lesbar. Sonst haenge die Ueberholt-Pruefung am Zuschnitt des Tokens, und ein
    enger gefasster Token wuerde sie still abschalten.
    """
    status, leib = request("GET", url, token)
    if status in (401, 403):
        print("[melden] %s mit Token abgelehnt (HTTP %s) — noch einmal ohne."
              % (url, status))
        status, leib = request("GET", url, None)
    if status != 200 or not leib:
        return None
    try:
        return json.loads(leib)
    except ValueError:
        return None


def repo_root(api):
    """Repo-Wurzel aus REPO_API (…/repos/<owner>/<repo>/issues) — oder None."""
    schwanz = "/issues"
    return api[: -len(schwanz)] if api.endswith(schwanz) else None


def run_is_outdated(api, token):
    """True, wenn dieser Lauf einen laengst ueberholten Stand geprueft hat.

    Anlass (Aufgabe 1119, 12.08.2026): Das Gate laeuft serialisiert, ~12 Minuten
    pro Lauf. Bei mehreren Pushes hintereinander staut sich die Schlange, und ein
    Lauf kommt erst ins Ziel, wenn sein Commit auf main schon zwei Stellen weiter
    ueberholt ist. Genau so machte der Lauf des alten Commits c5e6a8a4 ein Ticket
    fuer einen Fehler auf, den der Fix davor bereits behoben hatte — die
    Doppel-Sperre griff nicht, weil sie nur OFFENE Issues sieht und der Fix das
    passende gerade geschlossen hatte.

    Wahr nur, wenn ALLE drei Punkte belegt sind:
      * Der Workflow hat sich angemeldet (TIP_BRANCH/TIP_COMMIT/TIP_WORKFLOW).
        Anmelden darf sich nur, wer wirklich SEINEN Commit geprueft hat und bei
        jedem Push auf diesen Branch neu laeuft — siehe Kommentar in deploy.yml.
      * Die Spitze des Branches ist ein ANDERER Commit als der gepruefte.
      * Fuer diese Spitze existiert schon ein eigener Lauf DESSELBEN Workflows,
        der noch melden kann. Das ist die eigentliche Zusicherung: geschwiegen
        wird nur, weil ein anderer Lauf denselben Fehler noch einmal findet und
        dann meldet.

    Jede Unsicherheit ergibt False — API weg, Antwort unlesbar, kein Lauf zur
    Spitze. Dann wird gemeldet wie bisher. Eine ueberholte Meldung kostet einen
    Platz; eine verlorene laesst einen roten Kern-Ablauf ungesehen, und mit ihm
    steht jeder Deploy. Die Richtung ist damit dieselbe wie ueberall hier.

    Auch ein Stolpern ergibt False. Der Auffang um main() herum verschluckt jede
    Ausnahme und endet mit 0 — eine Ausnahme HIER wuerde die Meldung also nicht
    nur verzoegern, sondern ersatzlos schlucken. Wer hier etwas ergaenzt, laesst
    diesen Auffang stehen.
    """
    try:
        return _outdated_check(api, token)
    except Exception as e:
        print("[melden] Ueberholt-Pruefung gestolpert (%s) — melde wie bisher." % e)
        return False


def _outdated_check(api, token):
    """Die eigentliche Pruefung — Begruendung siehe run_is_outdated()."""
    branch = (os.environ.get("TIP_BRANCH") or "").strip()
    tested = (os.environ.get("TIP_COMMIT") or "").strip().lower()
    workflow = (os.environ.get("TIP_WORKFLOW") or "").strip()
    if not (branch and tested and workflow):
        return False  # nicht angemeldet → Verhalten wie vor 1119

    root = repo_root(api)
    if root is None:
        print("[melden] REPO_API hat nicht die erwartete Form — pruefe nicht "
              "auf ueberholt, melde wie bisher.")
        return False

    zweig = read_json("%s/branches/%s" % (root, urllib.parse.quote(branch)), token)
    spitze = (((zweig or {}).get("commit") or {}).get("id") or "").strip().lower()
    if not spitze:
        print("[melden] Spitze von '%s' nicht abrufbar — melde wie bisher." % branch)
        return False
    if spitze == tested:
        return False  # der Regelfall: dieser Lauf sitzt auf der Spitze

    # Ueberholt — aber nur schweigen, wenn die Spitze WIRKLICH selbst geprueft
    # wird. Sonst verschwaende ein echter Fehler hinter einem Commit, den dieser
    # Workflow gar nicht anfasst (Pfad-Filter, `[skip ci]`, verlorener Lauf).
    #
    # page UND limit muessen mit: Forgejo ignoriert ein alleinstehendes `limit`
    # und schuettet sonst ALLE Laeufe des Repos aus (gemessen 26 MB).
    frage = urllib.parse.urlencode({"head_sha": spitze, "page": 1, "limit": PAGE_LIMIT})
    laeufe = read_json("%s/actions/runs?%s" % (root, frage), token)
    eintraege = (laeufe or {}).get("workflow_runs")
    if not isinstance(eintraege, list):
        print("[melden] Laufliste zur Spitze %s nicht abrufbar — melde wie bisher."
              % spitze[:8])
        return False

    for lauf in eintraege:
        # commit_sha selbst nachpruefen, statt dem head_sha-Filter zu trauen:
        # faellt der Parameter bei einem Forgejo-Update weg, kaeme die ungefilterte
        # Liste zurueck und IRGENDEIN fremder Lauf wuerde uns zum Schweigen bringen.
        if (lauf.get("commit_sha") or "").strip().lower() != spitze:
            continue
        if (lauf.get("workflow_id") or "") != workflow:
            continue
        if (lauf.get("status") or "").strip().lower() in DEAD_RUN_STATES:
            continue
        # Ein Lauf, der erst freigegeben werden muss, laeuft vielleicht nie an.
        if lauf.get("need_approval"):
            continue
        print("[melden] Dieser Lauf hat %s geprueft, main steht aber schon auf "
              "%s — und fuer die Spitze laeuft %s bereits (Lauf %s, Zustand %s)."
              % (tested[:8], spitze[:8], workflow, lauf.get("id"), lauf.get("status")))
        return True

    print("[melden] Spitze %s ist neuer, hat aber keinen eigenen %s-Lauf, der noch "
          "melden koennte — melde selbst, damit der Fehler nicht verschwindet."
          % (spitze[:8], workflow))
    return False


def ueberholt_ausgeben():
    """Antwortet dem Workflow, ob dieser Lauf schon ueberholt ist.

    Die letzte Zeile ist das Urteil. Nur ein ausdrueckliches `ueberholt=ja`
    darf drueben etwas ueberspringen — jede Unsicherheit ergibt `nein` und
    damit den vollen Lauf. Dieselbe Richtung wie ueberall hier: ein Lauf zu
    viel kostet Zeit, ein Lauf zu wenig laesst main unausgeliefert liegen.

    Stolpert das Skript, kommt gar keine Zeile heraus — auch das liest der
    Workflow als `nein`, weil er auf Gleichheit mit `ueberholt=ja` prueft und
    nicht auf ein Suchmuster.
    """
    api = (os.environ.get("REPO_API") or "").rstrip("/")
    token = os.environ.get("FORGEJO_TOKEN") or ""
    if not api:
        print("[melden] REPO_API nicht gesetzt — kann nicht auf ueberholt pruefen.")
        print("ueberholt=nein")
        return
    print("ueberholt=%s" % ("ja" if run_is_outdated(api, token) else "nein"))


def main():
    if "--ueberholt" in sys.argv[1:]:
        ueberholt_ausgeben()
        return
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

    # Vor allem anderen: hat dieser Lauf ueberhaupt noch etwas ueber den
    # aktuellen Stand zu sagen? Ein ueberholter Lauf schweigt ganz — auch kein
    # Kommentar an ein offenes Issue. "Schon wieder" waere schlicht falsch, wenn
    # der gemeldete Zustand zwei Commits alt ist. Der rote Lauf selbst bleibt in
    # der Forgejo-Liste samt Log stehen; verloren geht dabei nichts.
    if run_is_outdated(api, token):
        print("Ueberholter Stand — KEINE Developer-Aufgabe. Den aktuellen Stand "
              "prueft der Lauf der Spitze, und der meldet selbst, wenn er rot ist.")
        return

    nummer = offenes_issue_finden(api, token, titel)

    if nummer is not None and only_new():
        # Melder, die von sich aus im Takt laufen (Deploy-Waechter, Aufgabe
        # 1161), duerfen an einem offenen Ticket NICHT stuendlich kommentieren:
        # der KZ-Poller spiegelt jeden Kommentar als neuen Schritt an den
        # Developer, aus einem Zustand wuerden also stuendlich Aufgaben. Fuer
        # sie ist ein offenes Ticket das Signal „ist schon gemeldet" — Schweigen
        # ist hier die Meldung. Die Rueckfall-Regel bleibt unberuehrt: ein
        # GESCHLOSSENES Ticket zaehlt nicht, dann geht ein neues auf.
        print("Issue #%s ist schon offen — dieser Melder wiederholt sich nicht "
              "(REPORT_ONLY_NEW=1)." % nummer)
        return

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
