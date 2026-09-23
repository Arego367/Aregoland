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
  * Stillgelegt wird eine Meldung nur von einem OFFENEN Issue, das DIESELBE
    ROTE PRUEFUNG nennt — nicht mehr von irgendeinem Issue gleichen Titels.
    Welche Pruefung das ist, liest fehler_kennung() aus dem mitgegebenen Text;
    sie steht maschinenlesbar im Body des Tickets. Ein ANDERER Fehler macht
    ein neues Ticket auf, ganz gleich was sonst offen ist (Aufgabe 2213).
  * Die Stilllegung LAEUFT AB: ein Ticket, das aelter als 24 Stunden ist,
    legt nichts mehr stumm. Details unter zu_alt_zum_stilllegen().
  * Eine Wiederholung DERSELBEN Pruefung innerhalb des Fensters bleibt ein
    Kommentar. Beides zusammen ist die Laerm-Grenze: hoechstens EIN neues
    Ticket je roter Pruefung und 24 Stunden — nie eins je Lauf.
  * „Derselbe Fehler" sagt der Kommentar nur, wenn die Kennung eine rote
    Pruefung NENNT. Faellt sie auf Titel oder blosse Phase zurueck, bleibt es
    ein Kommentar (keine Flut), aber er sagt, dass die Gleichheit nicht belegt
    ist — siehe kennung_belegt() (Aufgabe 1644).
  * GESCHLOSSENE Issues zaehlen NICHT. Faellt ein als behoben geltender Fehler
    wieder um, MUSS ein neues Issue aufgehen — sonst verschwindet ein Rueckfall
    still im Verlauf eines erledigten Tickets. Genau das darf das Sicherheitsnetz
    nicht.
  * Ein Lauf auf einem UEBERHOLTEN Stand meldet gar nicht mehr (Aufgabe 1119).
    Details unter run_is_outdated().
  * Laesst sich nicht feststellen, ob schon eins offen ist (API weg, Token
    stumpf), wird ein neues Issue angelegt. Lieber eine Doppel-Meldung als eine
    verlorene.

Die Titel bleiben trotzdem STABIL (keine Lauf-Nummer, kein Commit, kein Tag) —
verglichen werden Titel UND Kennung, und ein wandernder Titel wuerde die
Wiederholung wieder zur Neumeldung machen.

Aufruf:
  python3 .forgejo/scripts/report-failure.py /tmp/issue.json
  python3 .forgejo/scripts/report-failure.py --ueberholt
  python3 .forgejo/scripts/report-failure.py --kennung /tmp/core-flows-gate.log

  Die dritte Form MELDET ebenfalls NICHTS. Sie gibt die rote Pruefung des
  GANZEN Protokolls als eine Zeile aus — fuer den Aufrufer, der sie dem
  Umschlag als `kennung` mitgeben will. Begruendung unter kennung_ausgeben().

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

             REPORT_KENNUNG optional: WELCHE Pruefung rot ist. Wer das
                            ganze Lauf-Protokoll hat, gibt es hier mit, statt
                            es aus dem Ausschnitt im Body ableiten zu lassen
                            (--kennung liefert die Zeile). Ein Feld `kennung`
                            im Umschlag tut dasselbe; die Umgebung sticht.
                            Ohne beides leitet fehler_kennung() ab.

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

import datetime
import hashlib
import json
import os
import re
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

# Wie lange ein offenes Ticket eine neue Meldung stilllegen darf (Aufgabe 2213).
DEDUP_FENSTER_S = 24 * 60 * 60

# Die Kennung im Body des Tickets: maschinenlesbar, im gerenderten Issue
# unsichtbar. `ci-` und nicht `cc-`, weil sie aus dem Aregoland-Repo kommt und
# nicht aus der Zentrale — die Marken dort tragen `cc-`, die der App `al-`.
KENNUNG_MARKE = "<!-- ci-fehler: %s -->"
KENNUNG_MARKE_RE = re.compile(r"<!--\s*ci-fehler:\s*([0-9a-f]{16})\s*-->")

# Woran eine rote Pruefung im Lauf-Text zu erkennen ist. Die Reihenfolge ist
# die Aussagekraft, nicht der Zufall — begruendet in fehler_kennung().
URTEIL_RE = re.compile(
    r"^\[urteil\] (.+?) (?:reisst eine echte Zusicherung|ist ohne Transport-Aussetzer rot)",
    re.M)
PHASE0_RE = re.compile(r"^\s*\u2022 (Ausgang \d+ \u2014 .+)$", re.M)
SMOKE_DATEI_RE = re.compile(r"^>>> (\S+)$", re.M)
SMOKE_HALT_RE = re.compile(r"^\u2717 (.+)$", re.M)
# Phase 1b/1c laufen ALLE Smokes durch und sammeln die roten am Ende — dort ist
# das letzte `>>>` nicht die rote Datei, sondern nur die zuletzt gelaufene.
SAMMEL_ROT_RE = re.compile(
    r"^(Phase 1[a-z]) ROT \u2014 [^\n]*:\n((?:[ \t]+\u2717 \S+[ \t]*(?:\n|$))+)", re.M)
SAMMEL_DATEI_RE = re.compile(r"\u2717 (\S+)")
# Die Kopfzeile jeder Gate-Phase. Das Gate bricht in der Phase ab, die rot
# wird — die LETZTE Kopfzeile ist also die rote Phase.
PHASE_KOPF_RE = re.compile(r"^\u2500\u2500 (Phase \d+[a-z]?)[:, ]", re.M)
# Angehaengt an eine Kennung, die nur die Phase kennt, nicht die Pruefung.
# main() liest daran ab, ob „derselbe Fehler" belegt ist (Aufgabe 1644).
NUR_PHASE = " \u2014 welche Pr\u00fcfung rot ist, war nicht ablesbar"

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

    Standard ist Nein: die Workflow-Melder haengen einen Kommentar an. Er ist
    die Spur im Ticket, dass derselbe Fehler noch einmal aufgetreten ist —
    NICHT eine zweite Meldung an jemanden. Ein Melder, der im Takt laeuft
    (Deploy-Waechter), setzt REPORT_ONLY_NEW=1, sonst waechst das Ticket
    stuendlich um eine Zeile, die niemandem etwas sagt.

    WAS EIN KOMMENTAR NICHT TUT, und hier stand vier Tage lang das Gegenteil:
    er erreicht NIEMANDEN. Die Zentrale spiegelt Issues als Aufgabe, Kommentare
    des Bots aber nicht — ihr Poller laesst jeden Kommentar des Bot-Kontos
    ohne App-Marke liegen (`server/forgejoPoller.ts`). Gemessen (Aufgabe
    2213h): 19 Kommentare an #146 \u2192 0 Schritte; ueber 20
    `[Deploy-Failure]`-Deckblaetter hinweg 0 Schritte `von: forgejo`, mit
    derselben Abfrage auf der Support-Seite 3. Darum darf ein Kommentar nie
    die einzige Antwort auf einen NEUEN Fehler sein — das regelt die Kennung
    in offenes_issue_finden(), nicht diese Funktion hier.
    """
    return (os.environ.get("REPORT_ONLY_NEW") or "").strip() == "1"


def fehler_kennung(titel, text):
    """WELCHE Pruefung rot ist — als kurzer, wiedererkennbarer Text.

    ANLASS (Aufgabe 2213, 22.09.2026). Der Schluessel war der TITEL, und jeder
    rote Gate-Lauf traegt denselben. Am 22.09. lag seit vier Tagen ein offenes
    `[Deploy-Failure]`-Ticket ueber einen laengst geheilten Bruch in einer
    ANDEREN Datei — und legte damit drei rote Laeufe ueber einen neuen Bruch
    still. Die Auslieferung stand drei Stunden, und nichts sagte es. Ein Titel
    unterscheidet keine zwei Fehler; die rote Pruefung tut es.

    GELESEN WIRD, WAS UNSER EIGENES GATE SCHREIBT, in dieser Reihenfolge:
      1. Phase 2 — `gate-transport-verdict.mjs` nennt den roten Test beim
         Namen (`[urteil] <spec>:<zeile> > <name> reisst eine echte
         Zusicherung`). Das ist die genaueste Kennung, die es gibt.
      2. Phase 0 — der Sammel-Block am Ende nennt JEDEN roten Eintrag mit
         seiner Aufrufzeile (`\u2022 Ausgang 1 \u2014 pnpm lint --quiet`). Alle
         zusammen sind die Kennung: zwei rote Eintraege sind ein anderer
         Zustand als einer.
      3. Phase 1 — die Smoke-Phase bricht beim ersten roten Test ab; `>>>`
         nennt die Datei, `\u2717` den gerissenen Halt. Beide zusammen, weil
         eine Datei mehrere Haltepunkte hat.
      3b. Phase 1b/1c — sie laufen alle Smokes durch und nennen die roten am
         Ende gesammelt (`Phase 1c ROT \u2014 \u2026:` und darunter `   \u2717 <datei>`).
         Das kommt VOR 3., weil in diesen Phasen das letzte `>>>` die zuletzt
         gelaufene Datei ist, nicht die rote (Aufgabe 1644, Lauf 4107).
      3c. Keine Pruefung, aber eine Phase — die letzte Kopfzeile
         `\u2500\u2500 Phase N`. Das trennt wenigstens die Phasen voneinander,
         belegt aber NICHT, dass zwei Laeufe derselben Phase dieselbe Ursache
         haben. Die Kennung traegt darum NUR_PHASE, und der Kommentar sagt
         dann nicht „derselbe Fehler" (siehe kennung_belegt()).
      4. Nichts davon gefunden \u2192 der TITEL. Das ist das Verhalten von vor
         2213, und fuer die Melder ohne Phasen-Vokabular (Desktop-Bau,
         Release-Abläufe, Deploy-Waechter) ist es auch das richtige: sie haben
         je Titel genau einen Fehler-Zustand.

    WARUM AUS DEM TEXT UND NICHT AUS DEM AUFRUFER: die Melde-Stelle bekommt
    von jedem Workflow denselben Umschlag (Titel + Body). Ein zusaetzliches
    Feld muesste in jedem der sechs Workflows gepflegt werden, und einer, der
    es vergisst, faellt in das Verhalten zurueck, das 2213 ausgeloest hat —
    ohne dass irgendwo etwas rot wird. Der Text liegt hier ohnehin vor.

    Wer ein Feld `kennung` mitgibt, sticht das alles — dafuer ist es da.
    """
    # IMMER der LETZTE Treffer, nie der erste. Der Body traegt nur die letzten
    # 6000 Zeichen des Laufs (deploy.yml); wo genau dieses Fenster anfaengt,
    # haengt an Zeilen, die mit dem Fehler nichts zu tun haben. Der erste
    # Treffer kann darum zwischen zwei Laeufen DESSELBEN Fehlers ein anderer
    # sein — und schon waere es zweimal derselbe Bruch mit zwei Kennungen.
    # Gemessen an Lauf 13906: von drei roten Halten lagen nur zwei im Fenster.
    # Das Ende des Laufs liegt dagegen immer drin.
    roh = None
    urteile = URTEIL_RE.findall(text or "")
    if urteile:
        roh = urteile[-1]
    if roh is None:
        eintraege = PHASE0_RE.findall(text or "")
        if eintraege:
            roh = " + ".join(eintraege)
    if roh is None:
        sammel = SAMMEL_ROT_RE.findall(text or "")
        if sammel:
            phase, block = sammel[-1]
            roh = "%s: %s" % (phase, " + ".join(SAMMEL_DATEI_RE.findall(block)))
    if roh is None:
        halte = SMOKE_HALT_RE.findall(text or "")
        if halte:
            dateien = SMOKE_DATEI_RE.findall(text or "")
            datei = dateien[-1] if dateien else "(Datei nicht im Ausschnitt)"
            roh = "%s :: %s" % (datei, halte[-1])
    if roh is None:
        koepfe = PHASE_KOPF_RE.findall(text or "")
        if koepfe:
            roh = koepfe[-1] + NUR_PHASE
    if roh is None:
        roh = titel  # leer, wenn --kennung gerufen wurde: dann gibt es nichts aus
    # Zusammenfalten, damit derselbe Fehler nicht an einem Zeilenumbruch oder
    # einem doppelten Leerzeichen zu zwei Kennungen wird.
    return re.sub(r"\s+", " ", roh).strip()[:300]


def kennung_belegt(titel, kennung):
    """True, wenn die Kennung eine ROTE PRUEFUNG nennt — nicht nur Titel/Phase.

    Daran haengt der Wortlaut des Wiederholungs-Kommentars (Aufgabe 1644).
    „Derselbe Fehler" darf nur stehen, wo zwei Laeufe nachweislich dieselbe
    rote Pruefung haben. Faellt die Kennung auf den Titel oder die blosse Phase
    zurueck, fallen zwei Laeufe zwar weiter in ein Ticket (sonst gaebe es bei
    einem Dauerfehler ohne ablesbare Pruefung ein Ticket je Lauf) — aber der
    Kommentar sagt dann, dass die Gleichheit NICHT belegt ist (S7). Am 03.09.
    (#108) und 09.09. (#121) stand fuenfmal „derselbe Fehler" unter
    verschiedenen Ursachen.
    """
    return bool(kennung) and kennung != titel and not kennung.endswith(NUR_PHASE)


def kennung_marke(kennung):
    """Die maschinenlesbare Marke fuer den Body — kurzer Hash der Kennung.

    Gehasht statt woertlich: die Kennung traegt Anfuehrungszeichen, Pfeile und
    `-->`-Bruchstuecke aus Testnamen, und genau eine solche Folge wuerde den
    HTML-Kommentar vorzeitig schliessen. Der lesbare Text steht daneben im
    Klartext — die Marke ist zum Vergleichen da, nicht zum Lesen.
    """
    return KENNUNG_MARKE % hashlib.sha1(kennung.encode("utf-8")).hexdigest()[:16]


def zu_alt_zum_stilllegen(issue):
    """True, wenn dieses offene Ticket nichts mehr stilllegen darf.

    Warum es ablaeuft (Aufgabe 2213): ein Ticket, das niemand bearbeitet,
    schaltet sonst den Melder ab, der genau diese Bearbeitung verlangt — und
    zwar umso laenger, je weniger jemand hinsieht. #146 stand vier Tage offen
    und war der Grund, dass drei rote Laeufe unsichtbar blieben. Nach 24
    Stunden gilt: der Zustand ist noch da, also wird er noch einmal gesagt.

    Ein unlesbares oder fehlendes `created_at` zaehlt als ZU ALT — dann wird
    gemeldet. Dieselbe Richtung wie ueberall hier: eine Doppel-Meldung kostet
    einen Platz, eine verschluckte laesst den Deploy stehen.
    """
    roh = (issue.get("created_at") or "").strip()
    if not roh:
        return True
    try:
        # Forgejo liefert RFC 3339 mit Zonen-Angabe (`...Z` oder `+02:00`).
        erstellt = datetime.datetime.fromisoformat(roh.replace("Z", "+00:00"))
    except ValueError:
        print("[melden] '%s' ist kein lesbares Datum — dieses Ticket legt "
              "nichts stumm." % roh[:40])
        return True
    if erstellt.tzinfo is None:
        erstellt = erstellt.replace(tzinfo=datetime.timezone.utc)
    alter = (datetime.datetime.now(datetime.timezone.utc) - erstellt).total_seconds()
    return alter > DEDUP_FENSTER_S


def offenes_issue_finden(api, token, titel, marke=None):
    """Nummer eines OFFENEN Issues, das DENSELBEN Fehler nennt — oder None.

    OHNE `marke` ist es die alte Frage: „gibt es ueberhaupt ein offenes Ticket
    dieses Titels?" Die stellt der Deploy-Waechter, und fuer ihn ist sie auch
    die richtige — er will das Ticket FINDEN (um seine Entwarnung daran zu
    haengen), nicht entscheiden, ob er schweigt. Wer ueber das Schweigen
    entscheidet, gibt die Marke mit.

    Drei Bedingungen, alle drei noetig: derselbe Titel, dieselbe Kennung im
    Body, und juenger als DEDUP_FENSTER_S. Der Titel steht weiter dabei, weil
    er nichts kostet und nur in die sichere Richtung wirken kann — er kann
    eine Meldung ausloesen, nie eine unterdruecken.

    Ein Ticket OHNE Marke (alles von vor 2213) legt nichts mehr still. Das ist
    kein Nebeneffekt, sondern der Punkt: genau so eins war #146.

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
            if (issue.get("title") or "").strip() != titel:
                continue
            if marke is None:
                return issue.get("number")
            if marke not in (issue.get("body") or ""):
                print("[melden] #%s traegt denselben Titel, aber eine andere "
                      "rote Pruefung — das ist eine eigene Meldung."
                      % issue.get("number"))
                continue
            if zu_alt_zum_stilllegen(issue):
                print("[melden] #%s nennt denselben Fehler, ist aber aelter als "
                      "%s h — es legt nichts mehr still."
                      % (issue.get("number"), DEDUP_FENSTER_S // 3600))
                continue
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


def kennung_ausgeben(pfad):
    """Die rote Pruefung aus einem GANZEN Lauf-Protokoll — eine Zeile, sonst nichts.

    Wofuer: der Body eines Tickets traegt nur die letzten 6000 Zeichen des
    Laufs. Ob die roten Zeilen darin liegen, haengt an Ausgaben, die mit dem
    Fehler nichts zu tun haben — gemessen an Lauf 13906 lagen die roten Halte
    am oberen Rand dieses Fensters. Wer das Protokoll ganz hat (der Workflow,
    der es gerade geschrieben hat), gibt die Kennung darum selbst mit, statt
    sie aus dem Ausschnitt erraten zu lassen. Abgeleitet wird sie trotzdem
    HIER, mit derselben Funktion — zwei Fassungen liefen auseinander (A22).

    Faellt irgendetwas aus (Datei weg, unlesbar), kommt KEINE Zeile. Der
    Aufrufer gibt dann nichts mit, und es bleibt beim Ausschnitt.
    """
    try:
        with open(pfad, "r", encoding="utf-8", errors="replace") as f:
            text = f.read()
    except OSError as e:
        print("[melden] Lauf-Protokoll %s nicht lesbar (%s) — keine Kennung."
              % (pfad, e), file=sys.stderr)
        return
    kennung = fehler_kennung("", text)
    if kennung:
        print(kennung)


def main():
    if "--ueberholt" in sys.argv[1:]:
        ueberholt_ausgeben()
        return
    if "--kennung" in sys.argv[1:]:
        rest = [a for a in sys.argv[1:] if a != "--kennung"]
        kennung_ausgeben(rest[0] if rest else "/tmp/core-flows-gate.log")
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

    # WELCHE Pruefung rot ist — daran haengt ab, ob ein offenes Ticket diese
    # Meldung stilllegen darf (Aufgabe 2213).
    kennung = ((os.environ.get("REPORT_KENNUNG") or "").strip()
               or (payload.get("kennung") or "").strip()
               or fehler_kennung(titel, text))
    marke = kennung_marke(kennung)
    belegt = kennung_belegt(titel, kennung)
    print("[melden] Rote Pruefung: %s%s"
          % (kennung, "" if belegt else " (nicht belegt)"))

    # Vor allem anderen: hat dieser Lauf ueberhaupt noch etwas ueber den
    # aktuellen Stand zu sagen? Ein ueberholter Lauf schweigt ganz — auch kein
    # Kommentar an ein offenes Issue. "Schon wieder" waere schlicht falsch, wenn
    # der gemeldete Zustand zwei Commits alt ist. Der rote Lauf selbst bleibt in
    # der Forgejo-Liste samt Log stehen; verloren geht dabei nichts.
    if run_is_outdated(api, token):
        print("Ueberholter Stand — KEINE Developer-Aufgabe. Den aktuellen Stand "
              "prueft der Lauf der Spitze, und der meldet selbst, wenn er rot ist.")
        return

    nummer = offenes_issue_finden(api, token, titel, marke)

    if nummer is not None and only_new():
        # Melder, die von sich aus im Takt laufen (Deploy-Waechter, Aufgabe
        # 1161), duerfen an einem offenen Ticket NICHT stuendlich kommentieren:
        # aus EINEM Zustand wuerde stuendlich eine Zeile, und keine davon sagt
        # etwas Neues. Fuer sie ist ein offenes Ticket ueber DIESELBE rote
        # Pruefung das Signal „ist schon gemeldet" — Schweigen ist hier die
        # Meldung. Ein anderer Fehler und ein Ticket ueber 24 h kommen hier gar
        # nicht erst an: die hat offenes_issue_finden() schon aussortiert. Die
        # Rueckfall-Regel bleibt unberuehrt: ein GESCHLOSSENES Ticket zaehlt
        # nicht, dann geht ein neues auf.
        print("Issue #%s ist schon offen — dieser Melder wiederholt sich nicht "
              "(REPORT_ONLY_NEW=1)." % nummer)
        return

    if nummer is not None:
        if belegt:
            kopf = ("**Schon wieder** — dieselbe rote Prüfung (`%s`) ist in "
                    "einem weiteren Lauf aufgetreten." % kennung)
        else:
            # Kein „derselbe Fehler": das waere eine Behauptung ohne Beleg
            # (Aufgabe 1644). Gleich ist nur, was hier steht.
            kopf = ("**Wieder rot** unter demselben Titel (`%s`). Welche "
                    "Prüfung rot ist, ließ sich aus diesem Lauf nicht ablesen — "
                    "dass es dieselbe Ursache ist wie oben, ist darum NICHT "
                    "belegt. Die Ausgabe steht unten." % kennung)
        kommentar = (
            kopf + " Dieser Lauf hat KEIN neues Ticket aufgemacht, sondern "
            "hängt sich hier an.\n\n" + text
        )
        status, _ = request("POST", "%s/%s/comments" % (api, nummer), token,
                            {"body": kommentar})
        if status and 200 <= status < 300:
            print("Issue #%s ist schon offen — Wiederholung als Kommentar "
                  "angehaengt, kein zweites Ticket." % nummer)
            return
        print("[melden] Kommentar an #%s fehlgeschlagen — lege ein eigenes "
              "Issue an, damit die Meldung nicht verloren geht." % nummer)

    # Die Kennung reist MIT dem Ticket — ohne sie hat der naechste Lauf nichts
    # zu vergleichen, und die Stilllegung faellt auf den Titel zurueck.
    if belegt:
        zeile = "**Rote Prüfung:** `%s`" % kennung
    else:
        zeile = "**Rote Prüfung:** nicht ablesbar — Schlüssel `%s`" % kennung
    leib_text = "%s\n\n%s\n%s\n" % (text, zeile, marke)
    status, leib = request("POST", api, token, {"title": titel, "body": leib_text})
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
