#!/usr/bin/env python3
"""Waechter: liegt der Stand von main wirklich auf dem App-Server?

Anlass (Aufgabe 1161): Ein Deploy-Stillstand kann voellig still sein.
  * Der rote Lauf eines UEBERHOLTEN Commits schweigt seit 1119a — richtig, denn
    fuer die Spitze laeuft ein eigener Lauf. Stirbt der aber stumm (Neustart
    nimmt den Job-Container mit), meldet niemand mehr.
  * Und die laute Variante hilft auch nicht immer: Fehler #78 stand als Meldung
    da und trotzdem lief der App-Server tagelang auf einem alten Commit, weil
    niemand nachgesehen hat.
  * Am 18.08.2026 wieder passiert: ab 15:26 UTC scheiterte jeder Lauf, sechs
    Commits blieben liegen, aufgefallen ist es erst nach ~3 h 45 min durch
    Zufall (der Tester mass in Aufgabe 1157 gegen die laufenden Server).

DAS MASS IST DER AUSGELIEFERTE STAND, NICHT DIE FARBE EINES LAUFS. Ein gruener
Lauf, dessen Deploy-Schritt gar nicht lief, ist derselbe Zustand wie ein roter.
Darum wird hier NICHT die Lauf-Liste bewertet, sondern was auf dem App-Server
wirklich liegt:

  Oberflaeche  dist-app/build-commit.txt und dist-dev/build-commit.txt — der
               Commit, aus dem das ausgelieferte Buendel gebaut wurde.
  Signaling    die Git-Objekt-Kennung JEDER Datei, die der laufende Container
               in /home/node/app traegt, gegen dieselbe Datei an der Spitze von
               main. Kein nachgebauter Kennungs-Formel-Vergleich, sondern die
               Bytes selbst — damit kann die Pruefung nicht von der Formel in
               restart-signaling.sh wegdriften.

Gemeldet wird nur, wenn ein NICHT ausgelieferter Commit aelter als die Schwelle
ist (WATCHDOG_HOURS, Standard 2 h). deploy.yml laeuft serialisiert, und jeder Bau
liefert ALLE bis dahin gelandeten Commits auf einmal aus — seit 1909 den Stand,
den das Gate des Laufs bei seinem Beginn aufgeloest hat, unter Rueckstau also
hoechstens einen Lauf hinter der Spitze.

BEGRUENDUNG DER SCHWELLE, gemessen am 25.09.2026 (alle deploy.yml-Laeufe vom
23.–24.09., je Push von seiner Lauf-Anlage bis zum Ende des naechsten wirklich
liefernden Laufs):

  ohne roten Lauf dazwischen   n=40, Median 48 min, laengster 76 min — KEIN
                               einziger ueber 2 h. Das ist der Normalfall.
  mit rotem Lauf dazwischen    n=49, Median 305 min, laengster 458 min. Das ist
                               der gewollte Zustand: ohne gruenes Gate wird
                               nicht ausgeliefert, und die Meldung haengt am
                               Ticket des roten Laufs (an_ursache_haengen).

2 h liegen damit 1,6-mal ueber dem laengsten gemessenen Normalfall. Der Abstand
war einmal groesser (13.08.2026: nie aelter als ~36 min bei ~12,6 min Gate-Dauer,
Faktor 3) und schrumpft mit jeder Minute, die das Gate laenger braucht — heute
Median 32:50. WER DIE SCHWELLE ODER DIE GATE-DAUER ANFASST, MISST BEIDES NEU:
sinkt sie unter den Normalfall, meldet der Waechter die Schlange als Stillstand.

Aufruf:
  python3 .forgejo/scripts/deploy-watchdog.py /tmp/geliefert.txt /tmp/issue.json \
      /tmp/issue-gate.json

  /tmp/geliefert.txt  Messung vom App-Server, Zeilen (siehe deploy-watchdog.yml):
                        frontend <app|dev> <commit|unbekannt>
                        frontend-lauf <app|dev> <run|unbekannt>
                        frontend-vorher <app|dev> <commit|unbekannt>
                        signaling <unit> <datei> <blob|unbekannt>
                        signaling-blind <unit> <grund>
                        fehler <grund>
  /tmp/issue.json     wird NUR geschrieben, wenn wirklich etwas zu melden ist —
                      und nicht, wenn der Rueckstand die Folge eines roten Laufs
                      mit offenem Ticket ist: dann steht die Messung als
                      Kommentar an DIESEM Ticket (an_ursache_haengen).
  /tmp/issue-gate.json  wird NUR geschrieben, wenn auf dem Server ein Buendel
                      liegt, fuer das kein gruenes Gate belegt ist (1284c,
                      deckung_pruefen).
  /tmp/issue-rueck.json wird NUR geschrieben, wenn der ausgelieferte Stand
                      RUECKWAERTS gegangen ist (1284k, rueckwaerts_pruefen).
                      Das Posten (samt Doppel-Meldungs-Sperre) macht danach
                      report-failure.py — eine Melde-Stelle fuer alle Workflows.

  Umgebung:  REPO_API       …/api/v1/repos/<owner>/<repo>/issues
             FORGEJO_TOKEN  Bot-Token (Lesen geht auch ohne, das Repo ist
                            anonym lesbar — siehe read_json())
             WATCHDOG_HOURS optional, Schwelle in Stunden (Standard 2)
             WATCHDOG_BRANCH optional, Standard "main"

Rueckgabe:
  0  gemessen — entweder alles gut oder /tmp/issue.json geschrieben
  1  NICHT messbar (Messdatei unbrauchbar, API weg). Der Workflow macht daraus
     ueber seinen Fehler-Zweig eine eigene Meldung: ein blinder Waechter ist
     genauso schlimm wie der Stillstand, den er finden soll.
"""

import datetime
import importlib.util
import json
import os
import re
import sys
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))

# Die gemeinsame Melde-Stelle liefert auch das Netz-Handwerk (Wiederholungen,
# TLS-Nachsicht, Token-loses Nachfassen auf Lese-Endpunkten). Importiert statt
# nachgebaut — zwei Fassungen desselben Codes laufen sonst auseinander.
_spec = importlib.util.spec_from_file_location(
    "report_failure", os.path.join(HERE, "report-failure.py"))
melden = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(melden)

TITEL_STILLSTAND = "[Deploy-Failure] Stand von main ist nicht ausgeliefert"

# ENTWARNUNG (Deckblatt 1546, umgewidmet mit 1558h) — die Nachricht, dass der
# Stillstand vorbei ist.
#
# SIE AENDERT IN AL NICHTS MEHR. Bis 1558 trug allein dieses Ticket zwei Sterne,
# und der Marker unten nahm den zweiten zurueck, sobald wieder ausgeliefert
# wurde. Seit 1558h traegt JEDE Deploy-Meldung zwei Sterne (erkannt am Marker
# `[Deploy-Failure]` im Titel), und es gibt keinen Rueckweg mehr: eine
# Deploy-Meldung behaelt sie, bis ihr Deckblatt zu ist. AL verschluckt den
# Kommentar wortlos — er wuerde sonst zweimal die Stunde ein Schritt.
#
# WARUM SIE TROTZDEM GESCHRIEBEN WIRD: fuer den MENSCHEN, der das offene Ticket
# liest. „Es laeuft wieder" ist die Auskunft, die er sonst selbst zusammensuchen
# muesste — und der Waechter ist die einzige Stelle, die dafuer BEIDES misst,
# Oberflaeche und Container. Was sie nicht mehr tut, ist eine Stufe aendern; das
# darf hier auch nicht mehr behauptet werden.
#
# WARUM DER WAECHTER DAS SAGT UND NICHT AL SELBST: AL kann den ausgelieferten
# Stand nur zur HAELFTE messen — `checkAregolandAktuell()` in AL/server/api.ts
# liest `build-commit.txt` der Oberflaeche und sonst nichts. Die Dateien im
# laufenden Signaling-Container sieht es nicht, und genau die standen in
# Fehler #101 mit im Rueckstand. Eine Entwarnung aus der halben Messung waere
# geraten (A17); eine zweite, vollstaendige Fassung dieser Messung in AL liefe
# frueher oder spaeter von dieser hier weg. Also sagt es der, der ohnehin
# beides misst — die Entwarnung ist damit genauso stark wie der Alarm.
MARKER_WIEDER_AUSGELIEFERT = "<!-- deploy-wieder-ausgeliefert -->"

SIGNALING_PREFIX = "signaling-server/"
PAGE_LIMIT = 50
MAX_PAGES = 4  # 200 Commits ~ 11 Tage bei aktuellem Tempo (124 Commits/Woche)

# Marker, mit denen Forgejo selbst gar keinen Lauf anlegt. Ein solcher Commit
# WILL nicht ausgeliefert werden — er darf den Waechter nicht ausloesen.
SKIP_CI = re.compile(r"\[(skip ci|ci skip|no ci|skip actions|actions skip)\]", re.I)

SHA = re.compile(r"^[0-9a-f]{40}$")
BLOB = re.compile(r"^[0-9a-f]{40}$")


def stunden_schwelle():
    roh = (os.environ.get("WATCHDOG_HOURS") or "").strip()
    try:
        wert = float(roh) if roh else 2.0
    except ValueError:
        wert = 2.0
    return max(wert, 0.25)  # unter 15 Minuten waere die Schwelle sinnlos


def schwelle_text(stunden):
    """2.0 → „2", 2.5 → „2,5" — im Ticket steht keine Programmierer-Zahl."""
    if float(stunden).is_integer():
        return "%d" % int(stunden)
    return ("%g" % stunden).replace(".", ",")


def jetzt():
    return datetime.datetime.now(datetime.timezone.utc)


def zeit(roh):
    """ISO-Zeitstempel → datetime (UTC-bewusst) oder None."""
    if not roh:
        return None
    text = roh.strip().replace("Z", "+00:00")
    try:
        wert = datetime.datetime.fromisoformat(text)
    except ValueError:
        return None
    if wert.tzinfo is None:
        wert = wert.replace(tzinfo=datetime.timezone.utc)
    return wert


def utc_text(wert):
    """datetime → „18.08. 15:34 UTC". Forgejo liefert je nach Committer +02:00
    oder Z — ohne Umrechnung stuende die Ortszeit mit UTC dran."""
    if wert is None:
        return "?"
    return wert.astimezone(datetime.timezone.utc).strftime("%d.%m. %H:%M UTC")


def dauer(sekunden):
    """Sekunden → „3 h 45 min" (fuer Menschen, A15)."""
    minuten = int(max(sekunden, 0) // 60)
    if minuten < 60:
        return "%d min" % minuten
    return "%d h %02d min" % (minuten // 60, minuten % 60)


# ── Messung vom App-Server einlesen ──────────────────────────────────────────

class NichtMessbar(Exception):
    pass


def messung_lesen(pfad):
    """(frontend, signaling) aus der Messdatei.

    frontend:  {"app": <commit|None>, "dev": <commit|None>}
    signaling: {"<unit>": {"<datei>": <blob|None>} | None}   (None = blind)
    """
    try:
        with open(pfad, "r", encoding="utf-8", errors="replace") as f:
            zeilen = f.read().splitlines()
    except OSError as e:
        raise NichtMessbar("Messdatei %s nicht lesbar: %s" % (pfad, e))

    frontend = {}
    signaling = {}
    for zeile in zeilen:
        teile = zeile.split()
        if not teile:
            continue
        art = teile[0]
        if art == "fehler":
            raise NichtMessbar("App-Server meldet: %s" % " ".join(teile[1:]))
        if art == "frontend" and len(teile) == 3:
            frontend[teile[1]] = teile[2] if SHA.match(teile[2]) else None
        elif art == "signaling-blind" and len(teile) >= 2:
            signaling[teile[1]] = None
        elif art == "signaling" and len(teile) == 4:
            unit, datei, blob = teile[1], teile[2], teile[3]
            if unit in signaling and signaling[unit] is None:
                continue  # schon als blind gemeldet
            signaling.setdefault(unit, {})[datei] = blob if BLOB.match(blob) else None

    if not frontend:
        raise NichtMessbar("Messdatei enthaelt keine frontend-Zeile")
    if all(wert is None for wert in frontend.values()):
        raise NichtMessbar("kein einziger ausgelieferter Commit lesbar "
                           "(dist-*/build-commit.txt fehlt auf dem App-Server?)")
    return frontend, signaling


def laeufe_lesen(pfad):
    """{"app": <Lauf-Nummer|None>, "dev": …} aus den frontend-lauf-Zeilen.

    Eigene Funktion statt einer dritten Rueckgabe von messung_lesen: die Nummer
    ist fuer den Rueckstand bedeutungslos, und eine fehlende Zeile (aeltere
    Messung, aelteres Buendel) macht die Messung nicht unbrauchbar."""
    laeufe = {}
    try:
        with open(pfad, "r", encoding="utf-8", errors="replace") as f:
            zeilen = f.read().splitlines()
    except OSError:
        return laeufe
    for zeile in zeilen:
        teile = zeile.split()
        if len(teile) == 3 and teile[0] == "frontend-lauf":
            laeufe[teile[1]] = int(teile[2]) if teile[2].isdigit() else None
    return laeufe


def vorherige_lesen(pfad):
    """{"app": <Commit davor|None>, …} aus den frontend-vorher-Zeilen (1284k)."""
    vorher = {}
    try:
        with open(pfad, "r", encoding="utf-8", errors="replace") as f:
            zeilen = f.read().splitlines()
    except OSError:
        return vorher
    for zeile in zeilen:
        teile = zeile.split()
        if len(teile) == 3 and teile[0] == "frontend-vorher":
            vorher[teile[1]] = teile[2] if SHA.match(teile[2]) else None
    return vorher


# ── Stand von main holen ─────────────────────────────────────────────────────

def spitze(root, token, branch):
    zweig = melden.read_json(
        "%s/branches/%s" % (root, urllib.parse.quote(branch)), token)
    commit = ((zweig or {}).get("commit") or {})
    sha = (commit.get("id") or "").strip().lower()
    return sha or None


def commits_holen(root, token, branch):
    """Die juengsten Commits von main, neueste zuerst — oder None."""
    alle = []
    for seite in range(1, MAX_PAGES + 1):
        frage = urllib.parse.urlencode(
            {"sha": branch, "limit": PAGE_LIMIT, "page": seite, "files": "true"})
        teil = melden.read_json("%s/commits?%s" % (root, frage), token)
        if teil is None:
            return None
        if not isinstance(teil, list) or not teil:
            break
        alle.extend(teil)
        if len(teil) < PAGE_LIMIT:
            break
    return alle or None


def sha_von(commit):
    return (commit.get("sha") or "").strip().lower()


def datum_von(commit):
    return zeit(commit.get("created")) or zeit(
        ((commit.get("commit") or {}).get("committer") or {}).get("date"))


def titel_von(commit):
    text = ((commit.get("commit") or {}).get("message") or "").strip()
    return text.splitlines()[0] if text else "(ohne Titel)"


def dateien_von(commit):
    """Geaenderte Pfade — oder None, wenn die API keine Liste mitgibt."""
    roh = commit.get("files")
    if roh is None:
        return None
    return [(f.get("filename") or "") for f in roh if isinstance(f, dict)]


def uebersprungen(commit):
    return bool(SKIP_CI.search(((commit.get("commit") or {}).get("message") or "")))


def beruehrt_oberflaeche(commit):
    """Genau die Regel, nach der deploy.yml die Oberflaeche baut.

    Gebaut wird, sobald ein Commit IRGENDETWAS ausserhalb signaling-server/
    anfasst. Ein reiner Signaling-Commit laesst das Buendel also voellig zu
    Recht stehen — ohne diese Regel wuerde der Waechter genau dann Alarm
    schlagen, wenn alles in Ordnung ist.

    Wo dieselbe Regel im Deploy steht: .forgejo/scripts/frontend-build-needed.sh
    (bis Aufgabe 1476 der Job `detect-changes`). Der fragt sie ueber `git log`
    Commit fuer Commit ab statt ueber die Forgejo-API — deshalb dort bewusst
    kein Stand-zu-Stand-Diff: der hoebe eine Aenderung und ihre Ruecknahme
    gegeneinander auf, hier zaehlen beide Commits, und die zwei Urteile liefen
    auseinander.
    """
    dateien = dateien_von(commit)
    if dateien is None:
        return True  # keine Liste → im Zweifel melden (Haltung wie report-failure.py)
    return any(not d.startswith(SIGNALING_PREFIX) for d in dateien)


def beruehrt_signaling(commit, namen=None):
    dateien = dateien_von(commit)
    if dateien is None:
        return True
    if namen is None:
        return any(d.startswith(SIGNALING_PREFIX) for d in dateien)
    gesucht = set(SIGNALING_PREFIX + n for n in namen)
    return any(d in gesucht for d in dateien)


# ── Urteil ───────────────────────────────────────────────────────────────────

def rueckstand(commits, geliefert):
    """(Commits neuer als der ausgelieferte Stand, gefunden?).

    Nicht gefunden heisst: der ausgelieferte Commit liegt nicht im geholten
    Fenster (200 Commits) oder gar nicht mehr auf main. Beides ist ein echter
    Rueckstand — dann zaehlt das ganze Fenster.
    """
    for i, commit in enumerate(commits):
        if sha_von(commit) == geliefert:
            return commits[:i], True
    return list(commits), False


def aeltester(commits):
    mit_datum = [(datum_von(c), c) for c in commits]
    mit_datum = [(d, c) for d, c in mit_datum if d is not None]
    return min(mit_datum, key=lambda p: p[0]) if mit_datum else (None, None)


def juengster(commits):
    mit_datum = [(datum_von(c), c) for c in commits]
    mit_datum = [(d, c) for d, c in mit_datum if d is not None]
    return max(mit_datum, key=lambda p: p[0]) if mit_datum else (None, None)


def oberflaeche_pruefen(commits, frontend):
    """Befunde der ausgelieferten Buendel.

    Gebuendelt nach ausgeliefertem Commit, nicht nach Kanal: app und dev werden
    immer im selben Lauf gebaut und stehen darum praktisch immer gleich. Zwei
    identische Commit-Listen im Ticket waeren nur Laerm; stehen sie doch einmal
    verschieden, entstehen zwei Befunde und genau das faellt dann auf.
    """
    nach_stand = {}
    for kanal in sorted(frontend):
        geliefert = frontend[kanal]
        if geliefert is None:
            continue  # einzelner Kanal nicht lesbar — der andere traegt die Pruefung
        nach_stand.setdefault(geliefert, []).append(kanal)

    befunde = []
    for geliefert, kanaele in sorted(nach_stand.items(), key=lambda p: p[1]):
        offen, gefunden = rueckstand(commits, geliefert)
        if not offen:
            continue
        wichtig = [c for c in offen if not uebersprungen(c) and beruehrt_oberflaeche(c)]
        if not wichtig:
            continue  # nur Signaling-Commits offen → das Buendel darf stehenbleiben
        seit, commit = aeltester(wichtig)
        if seit is None:
            continue
        befunde.append({
            "art": "oberflaeche", "kanal": " + ".join(kanaele), "seit": seit,
            "commit": commit, "offen": wichtig, "geliefert": geliefert,
            "im_fenster": gefunden,
        })
    return befunde


def signaling_pruefen(commits, signaling, spitzen_dateien):
    """Befunde je Container: Datei-Kennungen gegen die Spitze von main."""
    befunde = []
    if spitzen_dateien is None:
        return befunde
    gebuendelt = {}  # gleiche Abweichung in beiden Containern → ein Befund
    for unit in sorted(signaling):
        dateien = signaling[unit]
        if not dateien:
            continue  # blind (Container weg, docker nicht lesbar) → kein Urteil
        if any(blob is None for blob in dateien.values()):
            continue  # eine Kennung fehlt → lieber nichts behaupten (A17)
        abweichung = []
        for name in sorted(dateien):
            an_der_spitze = spitzen_dateien.get(name)
            if an_der_spitze is None:
                abweichung.append((name, "auf main nicht mehr vorhanden"))
            elif an_der_spitze != dateien[name]:
                abweichung.append((name, "andere Fassung als auf main"))
        if not abweichung:
            continue
        # Seit wann? Der JUENGSTE noch offene Commit, der eine der abweichenden
        # Dateien anfasst. Ein Neustart baut das Image aus dem ganzen Checkout —
        # laeuft eine Datei alt, ist mindestens dieser Commit nicht ausgeliefert.
        # Der juengste ist die vorsichtige Wahl: nie zu frueh Alarm.
        namen = [n for n, _ in abweichung]
        traeger = [c for c in commits
                   if not uebersprungen(c) and beruehrt_signaling(c, namen)]
        if not traeger:
            traeger = [c for c in commits
                       if not uebersprungen(c) and beruehrt_signaling(c)]
        seit, commit = juengster(traeger)
        if seit is None:
            continue
        schluessel = tuple(abweichung)
        if schluessel in gebuendelt:
            gebuendelt[schluessel]["kanal"] += " + " + unit
            continue
        befund = {
            "art": "signaling", "kanal": unit, "seit": seit, "commit": commit,
            "abweichung": abweichung,
        }
        gebuendelt[schluessel] = befund
        befunde.append(befund)
    return befunde


# ── Meldung ──────────────────────────────────────────────────────────────────

def letzte_laeufe(root, token, workflow="deploy.yml", anzahl=5):
    """Kurze Lauf-Liste fuer den Ticket-Text — reine Diagnose-Hilfe.

    Das URTEIL haengt nicht daran (Maß ist der ausgelieferte Stand); wer das
    Ticket bearbeitet, sieht damit aber sofort, ob Laeufe rot sind oder ganz
    fehlen. Klappt der Abruf nicht, bleibt der Abschnitt einfach leer.
    """
    frage = urllib.parse.urlencode({"page": 1, "limit": 20})
    daten = melden.read_json("%s/actions/runs?%s" % (root, frage), token)
    laeufe = (daten or {}).get("workflow_runs")
    if not isinstance(laeufe, list):
        return []
    passend = [l for l in laeufe if (l.get("workflow_id") or "") == workflow]
    zeilen = []
    for lauf in passend[:anzahl]:
        zeilen.append("* Lauf `%s` — %s (Commit `%s`, angelegt %s)" % (
            lauf.get("index_in_repo") or lauf.get("id"),
            lauf.get("status") or "?",
            (lauf.get("commit_sha") or "")[:8],
            lauf.get("created") or "?"))
    return zeilen


def messung_text(befunde, tip, frontend, root, token):
    """Die Messung selbst — Rueckstand, Spitze, ausgelieferter Stand, die nicht
    ausgelieferten Commits, die letzten Laeufe. Dieselben Zeilen stehen im
    eigenen Ticket (text_bauen) und im Anhang an das Ticket der Ursache
    (anhang_text): wer an einem der beiden liest, sieht dieselbe Messung."""
    aeltester_befund = max(befunde, key=lambda b: (jetzt() - b["seit"]).total_seconds())
    steht = dauer((jetzt() - aeltester_befund["seit"]).total_seconds())

    zeilen = []
    zeilen.append("**Der Stand von `main` liegt seit %s nicht auf dem App-Server.**"
                  % steht)
    zeilen.append("")
    zeilen.append("Gemessen ist der wirklich ausgelieferte Stand — der Commit, aus dem "
                  "das Bündel gebaut wurde, und die Dateien in den laufenden "
                  "Containern. Nicht die Farbe eines Laufs: ein grüner Lauf, dessen "
                  "Deploy-Schritt gar nicht lief, sieht hier genauso aus wie ein roter.")
    zeilen.append("")
    zeilen.append("**Spitze von main:** `%s`" % tip[:12])
    for kanal in sorted(frontend):
        zeilen.append("**Ausgeliefert (%s):** `%s`" % (
            kanal, (frontend[kanal] or "nicht lesbar")[:12]))
    zeilen.append("")

    for befund in befunde:
        alter = dauer((jetzt() - befund["seit"]).total_seconds())
        if befund["art"] == "oberflaeche":
            zeilen.append("### Oberfläche `%s` — %s im Rückstand" % (befund["kanal"], alter))
            if not befund["im_fenster"]:
                zeilen.append("")
                zeilen.append("Der ausgelieferte Commit liegt nicht in den jüngsten %d "
                              "Commits von `main` — der Rückstand ist also mindestens "
                              "so alt wie diese Liste." % (PAGE_LIMIT * MAX_PAGES))
            zeilen.append("")
            zeilen.append("Nicht ausgeliefert (%d Commits, jüngster zuerst):"
                          % len(befund["offen"]))
            for commit in befund["offen"][:15]:
                zeilen.append("* `%s` %s — %s" % (
                    sha_von(commit)[:8], utc_text(datum_von(commit)),
                    titel_von(commit)[:90]))
            if len(befund["offen"]) > 15:
                zeilen.append("* … und %d weitere" % (len(befund["offen"]) - 15))
        else:
            zeilen.append("### Signaling `%s` — %s im Rückstand" % (befund["kanal"], alter))
            zeilen.append("")
            zeilen.append("Der laufende Container trägt nicht die Dateien der Spitze:")
            for name, grund in befund["abweichung"][:15]:
                zeilen.append("* `signaling-server/%s` — %s" % (name, grund))
            if len(befund["abweichung"]) > 15:
                zeilen.append("* … und %d weitere" % (len(befund["abweichung"]) - 15))
            if befund["commit"] is not None:
                zeilen.append("")
                zeilen.append("Belegt an der **jüngsten** Änderung dieser Dateien: "
                              "Commit `%s` (%s) steckt nicht im Container. Ältere "
                              "können ebenfalls fehlen — ab hier ist es sicher."
                              % (sha_von(befund["commit"])[:8],
                                 titel_von(befund["commit"])[:90]))
        zeilen.append("")

    laeufe = letzte_laeufe(root, token)
    if laeufe:
        zeilen.append("### Die letzten `deploy.yml`-Läufe")
        zeilen.append("")
        zeilen.extend(laeufe)
        zeilen.append("")
    return zeilen


def text_bauen(befunde, tip, frontend, schwelle_h, root, token, ursache=None):
    """Der Ticket-Text. Er wird in der KZ zur Developer-Aufgabe und von Menschen
    gelesen — darum richtiges Deutsch mit Umlauten, das Wichtigste zuerst.

    Direkt unter der ersten Zeile steht der GRUND (1284c): „Server hinter der
    Spitze" ist bei rotem Gate der gebaute Zustand und liest sich ohne ihn wie
    ein Ausfall."""
    zeilen = messung_text(befunde, tip, frontend, root, token)
    if ursache is not None:
        zeilen[1:1] = ["", grund_text(ursache)]
    zeilen.append("### Was zu tun ist")
    zeilen.append("")
    zeilen.append("1. Nachsehen, warum nichts durchkommt: rotes Kern-Ablauf-Gate, "
                  "hängender Bau-Lock (`/root/.aregoland-build.lock`), ein Lauf, der "
                  "unterwegs gestorben ist (ein Server-Neustart nimmt den "
                  "Job-Container mit), oder gar kein Lauf angelegt.")
    zeilen.append("   Den Bau-Lock prüft nur `flock -n 9 9>/root/.aregoland-build.lock`: "
                  "gelingt der Griff, ist er frei — egal wie alt die Lock-Datei ist "
                  "und was in `/root/.aregoland-build.owner` steht. Die Lock-Datei nie "
                  "löschen: der Inode ist der Lock, ohne ihn laufen zwei Bauten zugleich.")
    zeilen.append("2. Ursache beheben und ausliefern lassen — Push auf `main` oder "
                  "`deploy.yml` von Hand auslösen.")
    zeilen.append("3. Erst schließen, wenn der ausgelieferte Stand die Spitze ist.")
    zeilen.append("")
    zeilen.append("_Schwelle: %s h. Solange dieses Ticket offen ist, meldet der "
                  "Wächter nicht erneut — er meldet wieder, wenn der Zustand nach dem "
                  "Schließen zurückfällt._" % schwelle_text(schwelle_h))
    return "\n".join(zeilen)


# ── Folge statt eigenes Ticket (Deckblatt 1284, Schritt F) ─────────────────
#
# Ein rotes Gate haelt den Deploy an — gewollt. Zwei Stunden spaeter merkt der
# Waechter, dass nichts ausgeliefert ist, und machte daraus bis hierher ein
# EIGENES ★★-Ticket. Gemessen 20.08.–16.09.2026: 15 Stand-Tickets neben 29
# Gate-Tickets; 10 von 11 Stand-Tickets (Karte 0.64) entstanden 1,1–3,8 h nach
# einem Gate- oder Deploy-Ticket. Das zweite Ticket meldet nichts Neues, es
# meldet die Folge von etwas, das schon gemeldet ist und an dem schon jemand sitzt.
#
# Darum: ist die Ursache des Rueckstands ein ROTER Lauf, und steht fuer diesen
# Lauf ein OFFENES Ticket, haengt der Waechter seine Messung dort an und macht
# keins auf. Alles andere bleibt wie es war — und das ist die eigentliche
# Bedingung dieser Aenderung:
#
#   * Ein Rueckstand OHNE roten Lauf davor behaelt sein eigenes Ticket: ein
#     gruener Lauf, der nichts ausgeliefert hat; ein Lauf, der ueber die
#     Schwelle hinaus laeuft (haengender Bau-Lock); ein abgebrochener Lauf; gar
#     kein Lauf. Den meldet sonst niemand — genau dafuer gibt es den Waechter.
#   * „Es gibt schon ein Ticket" heisst OFFEN (P16). Ein geschlossenes war fuer
#     jemanden erledigt; bleibt der Rueckstand, ist das ein neuer Befund.
#   * Jede Unsicherheit — Lauf-Liste, Job-Liste, Ticket-Liste oder Kommentare
#     nicht lesbar, Anhang nicht angekommen — heisst: eigenes Ticket wie bisher.
#     Eine Doppel-Meldung kostet einen Blick, eine verschluckte laesst den
#     Stillstand ungesehen.
#
# Der Anhang ist ein Kommentar des Bot-Kontos. AL spiegelt Bot-Kommentare nicht
# als Schritt (Echo-Schutz in forgejoPoller.ts) — er steht also am Forgejo-Ticket,
# ohne neue Uhr und ohne neuen Stern, genau wie die „Schon wieder"-Kommentare
# der roten Laeufe daneben.

TITEL_WAECHTER_AUSFALL = "[Deploy-Failure] Deploy-Wächter läuft nicht"
MARKER_DEPLOY = "[Deploy-Failure]"
DEPLOY_WORKFLOW = "deploy.yml"

# Ein Lauf-Verweis in einem Ticket-Text: `…/actions/runs/5380`. Die Melder in
# deploy.yml schreiben ihn als **Forgejo-Run:** in Body und Wiederholungs-
# Kommentar. Verglichen wird die ganze Zahl, nie ein Textstueck — 538 ist
# nicht 5380.
LAUF_VERWEIS = re.compile(r"/actions/runs/(\d+)")

# Einmal je Stillstand, nicht je Waechter-Lauf: der Schluessel ist der
# ausgelieferte Stand. Bewegt der sich und bleibt danach wieder stehen, ist das
# ein neuer Stillstand und bekommt einen neuen Anhang.
MARKER_ANHANG = "<!-- deploy-rueckstand-folge %s -->"

AKTIV = ("waiting", "running", "blocked")

# Job-Namen aus deploy.yml. Wer dort umbenennt, zieht hier mit — der Selbsttest
# prueft, dass beide Namen im Workflow stehen.
JOB_GATE = "core-flows-gate"
JOB_HAND = "deploy-manual"


def rueckstand_shas(commits, befunde):
    """Alle nicht ausgelieferten Commits der Befunde — auch die, die fuer das
    Urteil nicht zaehlen (reine Signaling-Commits, [skip ci]): ihr Lauf kann
    trotzdem der sein, der rot wurde."""
    shas = set()
    for befund in befunde:
        if befund["art"] == "oberflaeche":
            offen, _ = rueckstand(commits, befund["geliefert"])
            shas.update(sha_von(c) for c in offen)
        elif befund.get("commit") is not None:
            ziel = sha_von(befund["commit"])
            for commit in commits:
                shas.add(sha_von(commit))
                if sha_von(commit) == ziel:
                    break
    shas.discard("")
    return shas


def laeufe_holen(root, token, shas):
    """deploy.yml-Laeufe auf nicht ausgelieferten Commits, neueste zuerst — oder
    None, wenn die Liste nicht lesbar ist."""
    gefunden = []
    for seite in range(1, MAX_PAGES + 1):
        frage = urllib.parse.urlencode({"page": seite, "limit": PAGE_LIMIT})
        daten = melden.read_json("%s/actions/runs?%s" % (root, frage), token)
        teil = (daten or {}).get("workflow_runs")
        if not isinstance(teil, list):
            return None if seite == 1 else gefunden
        vorbei = False
        for lauf in teil:
            if (lauf.get("workflow_id") or "") != DEPLOY_WORKFLOW:
                continue
            if (lauf.get("commit_sha") or "").strip().lower() in shas:
                gefunden.append(lauf)
            elif gefunden:
                vorbei = True  # aelter als der Rueckstand — weiter hinten kommt nichts mehr
        if vorbei or len(teil) < PAGE_LIMIT:
            break
    gefunden.sort(key=lambda l: int(l.get("id") or 0), reverse=True)
    return gefunden


def jobs_leser(root, token, seiten=8):
    """run_id → {Job-Name: Zustand} aus `/actions/tasks` — oder None.

    Nur fuer gruene Laeufe noetig: seit 1910 endet ein UEBERHOLTER Lauf mit
    Lauf-Zustand `success`, obwohl er nichts geprueft und nichts ausgeliefert
    hat. Unterscheiden laesst sich das nur an seinen Jobs (`/actions/runs/<id>/
    jobs` gibt es in dieser Forgejo-Fassung nicht, Karte 0.64)."""
    zwischen = {}
    # `kleinste`: die aelteste schon gelesene Lauf-Nummer. Die Liste kommt
    # neueste zuerst; ist sie unter run_id angekommen, stehen dessen Jobs
    # vollstaendig im Zwischenspeicher, und weiterlesen braucht es nicht.
    stand = {"seite": 0, "ende": False, "kleinste": None}

    def lesen(run_id):
        while (not stand["ende"] and stand["seite"] < seiten
               and (stand["kleinste"] is None or stand["kleinste"] >= run_id)):
            stand["seite"] += 1
            frage = urllib.parse.urlencode({"page": stand["seite"], "limit": PAGE_LIMIT})
            daten = melden.read_json("%s/actions/tasks?%s" % (root, frage), token)
            teil = (daten or {}).get("workflow_runs")
            if not isinstance(teil, list) or not teil:
                stand["ende"] = True
                break
            for task in teil:
                nummer = task.get("run_number")
                if nummer is None:
                    continue
                nummer = int(nummer)
                zwischen.setdefault(nummer, {})[task.get("name") or ""] = (
                    (task.get("status") or "").strip().lower())
                if stand["kleinste"] is None or nummer < stand["kleinste"]:
                    stand["kleinste"] = nummer
            if len(teil) < PAGE_LIMIT:
                stand["ende"] = True
        return zwischen.get(run_id)

    return lesen


ZUSTAND_TEXT = {"waiting": "wartet", "running": "läuft", "blocked": "blockiert"}


def ursache_finden(laeufe, jobs_von, schwelle_s):
    """Warum liegt der Stand von main nicht auf dem Server?

    `laeufe`: deploy.yml-Laeufe auf nicht ausgelieferten Commits, neueste zuerst.
    Rueckgabe: {"art", "rote", "aktiv", "text"} mit art
      "rot"       — Gate rot. `rote`: der rote Block, neueste zuerst.
      "laeuft"    — Gate laeuft: ein Lauf ist unterwegs, davor nichts Rotes.
      "steht"     — Deploy steht: gruen ohne Auslieferung, abgebrochen, Haenger,
                    gar kein Lauf. Der Fall, den sonst niemand meldet.
      "unbekannt" — nicht feststellbar (A17: dann steht das so da).
    `aktiv`: die unterwegs gesehenen Laeufe [(id, Zustand)] — auch bei „rot"
    und „steht", damit das Ticket sagt, was schon unterwegs ist.

    Gegangen wird vom neuesten Lauf rueckwaerts:
      * wartend / laufend — die Schlange, kein Urteil. AUSSER ein Lauf laeuft
        schon laenger als die Schwelle: das ist ein Haenger, „steht".
      * gruen, aber das Gate und jeder andere Job ausser `ueberholt`
        uebersprungen — ein ueberholter Lauf (1910), er hat an einen neueren
        abgegeben. Kein Urteil.
      * rot — gehoert zum roten Block.
      * alles andere (gruen und wirklich gearbeitet, abgebrochen, Jobs nicht
        lesbar) — beendet den Block. Liegt davor noch kein roter Lauf, ist der
        Rueckstand eben NICHT die Folge eines roten.
    """
    rote = []
    aktiv = []

    def ergebnis(art, text):
        return {"art": art, "rote": rote, "aktiv": aktiv, "text": text}

    for lauf in laeufe:
        lauf_id = int(lauf.get("id") or 0)
        zustand = (lauf.get("status") or "").strip().lower()
        if zustand in AKTIV:
            if rote:
                continue
            seit = zeit(lauf.get("started"))
            if (zustand == "running" and seit is not None and seit.year > 1970
                    and (jetzt() - seit).total_seconds() >= schwelle_s):
                return ergebnis("steht", "Lauf `%s` läuft seit %s, länger als die Schwelle "
                                "— meist hält er den Bau-Lock" % (
                                    lauf_id, dauer((jetzt() - seit).total_seconds())))
            aktiv.append((lauf_id, zustand))
            continue
        if zustand == "failure":
            rote.append(lauf_id)
            continue
        if zustand == "success":
            jobs = jobs_von(lauf_id)
            # Ueberholt nur, wenn das Gate SELBST als uebersprungen gelesen ist —
            # eine halb gelesene Job-Liste ohne Gate beweist nichts.
            if (jobs and jobs.get(JOB_GATE) == "skipped"
                    and all(status == "skipped" for name, status in jobs.items()
                            if name != "ueberholt")):
                continue
            if rote:
                break
            if not jobs:
                return ergebnis("unbekannt", "die Jobs von Lauf `%s` sind nicht lesbar" % lauf_id)
            return ergebnis("steht", "Lauf `%s` ist grün und hat trotzdem nicht ausgeliefert"
                            % lauf_id)
        if rote:
            break
        return ergebnis("steht", "Lauf `%s` endete mit „%s“" % (lauf_id, zustand or "?"))
    if rote:
        return ergebnis("rot", "")
    if aktiv:
        return ergebnis("laeuft", "")
    return ergebnis("steht", "für die nicht ausgelieferten Commits gibt es keinen Lauf")


def ursache_ermitteln(root, token, commits, befunde, jobs_von, schwelle_h):
    """ursache_finden mit Netz davor — jede Stoerung ergibt „unbekannt"."""
    try:
        laeufe = laeufe_holen(root, token, rueckstand_shas(commits, befunde))
        if laeufe is None:
            return {"art": "unbekannt", "rote": [], "aktiv": [],
                    "text": "die Lauf-Liste ist nicht lesbar"}
        return ursache_finden(laeufe, jobs_von, schwelle_h * 3600)
    except Exception as e:  # main() gibt den Grund ohnehin ins Lauf-Log
        return {"art": "unbekannt", "rote": [], "aktiv": [],
                "text": "die Suche ist gestolpert (%s)" % type(e).__name__}


def grund_text(ursache):
    """Der Grund als eine Zeile fuer das Ticket: Zustand benennen, nicht bewerten."""
    art = ursache["art"]
    if art == "rot":
        rote = ursache["rote"]
        text = "**Grund: das Kern-Ablauf-Gate ist rot** — Lauf `%s`" % rote[0]
        if len(rote) > 1:
            text += " (davor %s)" % ", ".join("`%s`" % r for r in rote[1:6])
        text += ". Ohne grünes Gate wird nicht ausgeliefert; so ist es gebaut."
    elif art == "laeuft":
        text = ("**Grund: ein Gate-Lauf ist unterwegs.** Nichts davor ist rot; die "
                "Schlange ist länger als die Schwelle.")
    elif art == "steht":
        text = "**Grund: der Deploy steht** — %s." % ursache["text"]
    else:
        text = "**Grund nicht feststellbar** — %s." % ursache["text"]
    if ursache["aktiv"]:
        text += " Unterwegs: %s." % ", ".join(
            "Lauf `%s` (%s)" % (i, ZUSTAND_TEXT.get(z, z)) for i, z in ursache["aktiv"][:5])
    return text


def offene_deploy_tickets(api, token):
    """Offene Tickets der roten Laeufe: [(Nummer, Body)] — oder None.

    Der Titel des Waechters selbst zaehlt nicht, und der Titel des Stillstands
    auch nicht: beide nennen Laeufe nur als Auskunft, nicht als ihre Ursache."""
    tickets = []
    for seite in range(1, melden.MAX_PAGES + 1):
        frage = urllib.parse.urlencode(
            {"state": "open", "type": "issues", "limit": PAGE_LIMIT, "page": seite})
        status, leib = melden.request("GET", "%s?%s" % (api, frage), token)
        if status != 200 or leib is None:
            return None
        try:
            teil = json.loads(leib)
        except ValueError:
            return None
        if not isinstance(teil, list):
            return None
        for issue in teil:
            titel = (issue.get("title") or "").strip()
            if not titel.startswith(MARKER_DEPLOY):
                continue
            if titel in (TITEL_STILLSTAND, TITEL_WAECHTER_AUSFALL):
                continue
            if issue.get("number") is None:
                continue
            tickets.append((issue.get("number"), issue.get("body") or ""))
        if len(teil) < PAGE_LIMIT:
            break
    return tickets


def laeufe_im_text(text):
    return set(int(n) for n in LAUF_VERWEIS.findall(text or ""))


def ticket_der_ursache(api, token, rote):
    """(Nummer, Kommentare) des offenen Tickets, das den neuesten roten Lauf des
    Blocks nennt — oder None. Kommentare zaehlen mit: ein roter Lauf, der auf
    ein schon offenes Ticket trifft, steht nur in dessen „Schon wieder"."""
    tickets = offene_deploy_tickets(api, token)
    if not tickets:
        return None
    gelesen = []
    for nummer, body in tickets:
        kommentare = melden.read_json("%s/%s/comments" % (api, nummer), token)
        if not isinstance(kommentare, list):
            continue  # nicht lesbar → dieses Ticket kann nichts belegen
        genannt = laeufe_im_text(body)
        for k in kommentare:
            genannt |= laeufe_im_text((k or {}).get("body"))
        gelesen.append((nummer, kommentare, genannt))
    for lauf_id in rote:
        for nummer, kommentare, genannt in gelesen:
            if lauf_id in genannt:
                return nummer, kommentare, lauf_id
    return None


def anhang_schluessel(frontend):
    return MARKER_ANHANG % " ".join(
        "%s=%s" % (k, (v or "?")[:12]) for k, v in sorted(frontend.items()))


def anhang_text(befunde, tip, frontend, root, token, lauf_id, schluessel):
    zeilen = [
        "**Deploy-Wächter: dieser Rückstand folgt aus Lauf `%s`, für den dieses "
        "Ticket offen ist.** Darum steht die Messung hier und nicht in einem "
        "eigenen Ticket „Stand von main ist nicht ausgeliefert“." % lauf_id,
        "",
    ]
    zeilen += messung_text(befunde, tip, frontend, root, token)
    zeilen.append("_Einmal je ausgeliefertem Stand. Wird dieses Ticket geschlossen, "
                  "während der Rückstand bleibt, meldet der Wächter ihn als eigenes "
                  "Ticket._")
    zeilen.append("")
    zeilen.append(schluessel)
    return "\n".join(zeilen)


def an_ursache_haengen(api, token, root, befunde, tip, frontend, ursache):
    """True, wenn der Rueckstand am Ticket seiner Ursache steht (jetzt angehaengt
    oder schon in diesem Stillstand) — dann KEIN eigenes Ticket. Jedes False
    heisst: eigenes Ticket wie bisher."""
    try:
        return _an_ursache_haengen(api, token, root, befunde, tip, frontend, ursache)
    except Exception as e:  # ein Stolpern darf die Meldung nicht kosten
        print("[waechter] Ursachen-Suche gestolpert (%s) — eigenes Ticket." % e)
        return False


def _an_ursache_haengen(api, token, root, befunde, tip, frontend, ursache):
    if melden.offenes_issue_finden(api, token, TITEL_STILLSTAND) is not None:
        return False  # schon als Stillstand gemeldet — report-failure schweigt dazu
    if ursache["art"] != "rot":
        print("[waechter] Ursache ist kein roter Lauf (%s: %s) — eigenes Ticket."
              % (ursache["art"], ursache["text"]))
        return False
    rote = ursache["rote"]
    treffer = ticket_der_ursache(api, token, rote)
    if treffer is None:
        print("[waechter] Rote Läufe %s, aber kein offenes Ticket nennt sie — "
              "eigenes Ticket." % ", ".join(str(r) for r in rote))
        return False
    nummer, kommentare, lauf_id = treffer
    schluessel = anhang_schluessel(frontend)
    if any(schluessel in ((k or {}).get("body") or "") for k in kommentare):
        print("[waechter] Rückstand steht schon an #%s (Lauf %s) — nichts Neues."
              % (nummer, lauf_id))
        return True
    status, _ = melden.request(
        "POST", "%s/%s/comments" % (api, nummer), token,
        {"body": anhang_text(befunde, tip, frontend, root, token, lauf_id, schluessel)})
    if status not in (200, 201):
        print("[waechter] Anhang an #%s nicht angekommen (HTTP %s) — eigenes Ticket."
              % (nummer, status))
        return False
    print("[waechter] Rückstand an #%s gehängt (Folge von Lauf %s) — kein eigenes Ticket."
          % (nummer, lauf_id))
    return True


# ── Deckung: lief das Ausgelieferte durch ein gruenes Gate? (1284c) ─────────
#
# Seit 1909 liefert der regulaere Weg nur den Stand aus, den das Gate DESSELBEN
# Laufs geprueft hat. Genau darum ist das die richtige Gegenprobe: ueber den
# regulaeren Weg kann sie nicht anschlagen — schlaegt sie an, kam der Stand auf
# einem anderen Weg auf den Server (Hand-Bau mit restart-frontend.sh, ein
# veraenderter Workflow), oder die Zusage aus 1909 haelt nicht.
#
# Gefragt wird Forgejo, nicht der Server. Der Server sagt nur, WELCHER Lauf das
# Buendel gebaut hat (`dist-*/build-run.txt`, geschrieben von deploy.yml); ob
# dessen Gate gruen war, steht in den Jobs dieses Laufs. Den Commit allein zu
# fragen reicht seit 1909 nicht: das Gate prueft nicht github.sha, sondern den
# Stand seines Beginns, und der steht nur im Lauf-Log, das die API nicht gibt.
#
# Drei Ausgaenge, und nur einer meldet:
#   gedeckt     Gate des bauenden Laufs gruen.
#   Hand-Weg    Der Lauf hat den Job `deploy-manual` gefahren — der Notweg, ohne
#               Gate und so gebaut. Nicht gemeldet, sonst stuende nach jedem
#               Notfall-Deploy alle 30 Minuten dasselbe da; er steht im Log.
#   ungeprueft  Alles andere, das sich BELEGEN laesst: Gate des Laufs nicht
#               gruen, oder keine Lauf-Nummer und kein Lauf auf dem Commit mit
#               gruenem Gate. → Ticket TITEL_UNGEPRUEFT.
# Was sich nicht belegen laesst (Jobs nicht lesbar, Lauf ausserhalb des
# Fensters), wird nicht behauptet (A17) — es steht im Log.
#
# Ohne Lauf-Nummer (Buendel aelter als 1284c, oder nicht ueber den Workflow
# gebaut) wird ersatzweise der Commit gefragt: gibt es einen deploy.yml-Lauf
# auf genau diesem Commit mit gruenem Gate? Vor 1909 war das die exakte Frage.
# Die Grenze davon: ein Hand-Bau eines Commits, dessen eigener Lauf gruen war,
# faellt so nicht auf — das ist nur der Uebergang, jeder regulaere Bau seit
# 1284c schreibt die Nummer.

TITEL_UNGEPRUEFT = "[Deploy-Failure] Ausgelieferter Stand ohne grünes Gate"


def deckung_urteil(lauf_id, jobs_von, laeufe_auf_commit):
    """(Ausgang, Text) fuer EIN Buendel. Ausgang: "gedeckt", "hand",
    "ungeprueft" oder "unbekannt".

    `laeufe_auf_commit`: Callable ohne Argumente → deploy.yml-Laeufe auf dem
    Buendel-Commit oder None. Nur gerufen, wenn die Lauf-Nummer fehlt."""
    if lauf_id is not None:
        jobs = jobs_von(lauf_id)
        if not jobs:
            return "unbekannt", "Jobs von Lauf `%s` nicht lesbar" % lauf_id
        if jobs.get(JOB_HAND) not in (None, "skipped"):
            return "hand", "Hand-Weg `%s`, Lauf `%s`" % (JOB_HAND, lauf_id)
        gate = jobs.get(JOB_GATE)
        if gate == "success":
            return "gedeckt", "Gate von Lauf `%s` grün" % lauf_id
        if gate in AKTIV:
            return "unbekannt", "Gate von Lauf `%s` noch unterwegs" % lauf_id
        return "ungeprueft", "gebaut von Lauf `%s`, dessen Gate %s" % (
            lauf_id, "endete mit „%s“" % gate if gate else "gar nicht lief")

    laeufe = laeufe_auf_commit()
    if laeufe is None:
        return "unbekannt", "keine Lauf-Nummer, und die Lauf-Liste ist nicht lesbar"
    if not laeufe:
        return "unbekannt", "keine Lauf-Nummer, und kein Lauf auf diesem Commit im Fenster"
    ohne_jobs = []
    for lauf in laeufe:
        lauf_id = int(lauf.get("id") or 0)
        jobs = jobs_von(lauf_id)
        if not jobs:
            ohne_jobs.append(lauf_id)
            continue
        if jobs.get(JOB_GATE) == "success":
            return "gedeckt", "keine Lauf-Nummer; Gate von Lauf `%s` auf diesem Commit grün" % lauf_id
        if jobs.get(JOB_HAND) not in (None, "skipped"):
            return "hand", "keine Lauf-Nummer; Hand-Weg `%s` auf diesem Commit, Lauf `%s`" % (
                JOB_HAND, lauf_id)
        if jobs.get(JOB_GATE) in AKTIV:
            return "unbekannt", "keine Lauf-Nummer; Gate von Lauf `%s` noch unterwegs" % lauf_id
    if ohne_jobs:
        return "unbekannt", "keine Lauf-Nummer; Jobs von Lauf %s nicht lesbar" % ", ".join(
            "`%s`" % i for i in ohne_jobs)
    return "ungeprueft", ("keine Lauf-Nummer im Bündel, und kein Lauf auf diesem Commit "
                          "(%s) hat ein grünes Gate" % ", ".join(
                              "`%s`" % int(l.get("id") or 0) for l in laeufe[:5]))


def deckung_pruefen(root, token, commits, frontend, laeufe_je_kanal, jobs_von, schwelle_h):
    """Befunde [(Kanaele, Commit, Text)] — nur „ungeprueft" und nur ueber der
    Schwelle. Gebuendelt wie oberflaeche_pruefen: app und dev stehen praktisch
    immer gleich."""
    gruppen = {}
    for kanal in sorted(frontend):
        commit = frontend[kanal]
        if commit is None:
            continue
        gruppen.setdefault((commit, laeufe_je_kanal.get(kanal)), []).append(kanal)

    befunde = []
    for (commit, lauf_id), kanaele in sorted(gruppen.items(), key=lambda p: p[1]):
        ausgang, text = deckung_urteil(
            lauf_id, jobs_von, lambda: laeufe_holen(root, token, {commit}))
        print("[waechter] Deckung %s (%s): %s — %s" % (
            " + ".join(kanaele), commit[:8], ausgang, text))
        if ausgang != "ungeprueft":
            continue
        datum = None
        for c in commits:
            if sha_von(c) == commit:
                datum = datum_von(c)
                break
        # Nicht im Fenster heisst aelter als 200 Commits — also ueber jeder Schwelle.
        if datum is not None and (jetzt() - datum).total_seconds() < schwelle_h * 3600:
            print("[waechter] Deckung: unter der Schwelle, keine Meldung.")
            continue
        befunde.append((kanaele, commit, text))
    return befunde


def deckung_text(befunde, schwelle_h):
    zeilen = [
        "**Auf dem App-Server liegt ein Bündel, für das kein grünes Kern-Ablauf-Gate "
        "belegt ist.**",
        "",
        "Gemessen: `dist-<kanal>/build-run.txt` nennt den Lauf, der das Bündel gebaut "
        "hat; seine Jobs kommen aus Forgejo. Über `deploy.yml` geht seit 1909 nur aus, "
        "was das Gate desselben Laufs geprüft hat — dieser Stand kam also auf einem "
        "anderen Weg, oder diese Zusage hält nicht.",
        "",
    ]
    for kanaele, commit, text in befunde:
        zeilen.append("* `%s` — Commit `%s`: %s" % (" + ".join(kanaele), commit[:12], text))
    zeilen += [
        "",
        "### Was zu tun ist",
        "",
        "1. Nachsehen, wie der Stand auf den Server kam: ein Bau von Hand "
        "(`restart-frontend.sh`), ein geänderter Workflow, ein Lauf, dessen Gate "
        "übersprungen wurde.",
        "2. Über den regulären Weg neu ausliefern — ein Push auf `main`; der nächste "
        "grüne Lauf ersetzt das Bündel.",
        "3. Erst schließen, wenn der Wächter das Bündel als gedeckt führt (Lauf-Log: "
        "`Deckung … gedeckt`).",
        "",
        "_Der Hand-Weg `%s` wird nicht gemeldet — er hat kein Gate, und das ist so "
        "gebaut. Schwelle: %s h. Solange dieses Ticket offen ist, meldet der Wächter "
        "nicht erneut._" % (JOB_HAND, schwelle_text(schwelle_h)),
    ]
    return "\n".join(zeilen)


# ── Zeuge: geht der ausgelieferte Stand nur vorwaerts? (1284k) ──────────────
#
# Karte 0.19 behauptet: „Die Laeufe sind serialisiert und `main` geht nur
# vorwaerts, ein spaeterer Lauf liefert also nie einen aelteren Stand aus als
# ein frueherer." Das ist eine Zusicherung mit Begruendung — und nichts misst
# sie. Waere sie je falsch, gingen die beiden Haelften des Deploys STILL
# auseinander: `frontend-build-needed.sh` antwortet fuer einen Rueckwaerts-
# Schritt „dazwischen liegt kein Commit, der Dateien anfasst" und laesst das
# Buendel stehen, waehrend `restart-signaling.sh --if-changed` den Container auf
# den aelteren Code neu startet. Nichts wird rot, niemand meldet.
#
# Hier steht darum ein ZEUGE, keine Reparatur: kein Rueckrollen, kein Anhalten
# des Deploys. Eine Zusicherung, die haelt, braucht keine Mechanik — sie braucht
# jemanden, der es merkt, wenn sie einmal nicht haelt; was dann zu tun ist,
# entscheidet ein Mensch.
#
# Der vorige Stand kommt ohne eigenen Zustand aus: restart-frontend.sh fuehrt
# beim Ausliefern das Known-Commits-Log (juengstes zuerst, ohne Doppel), Zeile 2
# ist der Stand davor. Kein neuer Zustand, den jemand pflegen muesste, und kein
# Schreiben auf dem App-Server.
#
# Kein Urteil (A17) heisst es in drei Lagen: das Log kennt noch keinen zweiten
# Eintrag (erste Auslieferung — ausdruecklich KEIN Befund), einer der beiden
# Staende liegt nicht im geholten Fenster von main, oder beide sind gleich.

TITEL_RUECKWAERTS = "[Deploy-Failure] Ausgelieferter Stand ist zurückgesprungen"


def rueckwaerts_pruefen(commits, frontend, vorherige):
    """Befunde [(Kanaele, jetzt, vorher, Abstand in Commits)] — nur belegte
    Rueckwaerts-Schritte. Gebuendelt wie oberflaeche_pruefen."""
    platz = {}
    for i, commit in enumerate(commits):
        platz.setdefault(sha_von(commit), i)  # 0 = Spitze

    gruppen = {}
    for kanal in sorted(frontend):
        jetzt_sha = frontend[kanal]
        if jetzt_sha is None:
            continue
        gruppen.setdefault((jetzt_sha, vorherige.get(kanal)), []).append(kanal)

    befunde = []
    for (jetzt_sha, vorher), kanaele in sorted(gruppen.items(), key=lambda p: p[1]):
        name = " + ".join(kanaele)
        if vorher is None:
            print("[waechter] Richtung %s: kein voriger Stand bekannt — kein Urteil." % name)
            continue
        if vorher == jetzt_sha:
            # Derselbe Stand noch einmal ausgeliefert. Der Platz-Vergleich unten
            # urteilt genauso (gleicher Platz ist kein Rueckwaerts) — diese Zeile
            # spart ihn, sie faengt nichts auf, was er durchliesse.
            continue
        hier, davor = platz.get(jetzt_sha), platz.get(vorher)
        if hier is None or davor is None:
            print("[waechter] Richtung %s: %s oder %s liegt nicht im Fenster von main "
                  "— kein Urteil." % (name, jetzt_sha[:8], vorher[:8]))
            continue
        if hier <= davor:
            continue  # kleinerer Platz = juenger: vorwaerts, wie zugesichert
        print("[waechter] Richtung %s: RUECKWAERTS — %s liegt %d Commits hinter %s."
              % (name, jetzt_sha[:8], hier - davor, vorher[:8]))
        befunde.append((kanaele, jetzt_sha, vorher, hier - davor))
    return befunde


def rueckwaerts_text(befunde, commits):
    titel = {sha_von(c): titel_von(c) for c in commits}
    zeilen = [
        "**Der ausgelieferte Stand ist zurückgegangen.** Auf dem App-Server liegt "
        "ein Bündel, dessen Commit **älter** ist als der, der vorher dort lag.",
        "",
        "Gemessen: `dist-<kanal>/build-commit.txt` gegen die zweite Zeile des "
        "Known-Commits-Logs (`signaling-server/data/known-commits-<id>.log`), das "
        "`restart-frontend.sh` bei jedem Ausliefern fortschreibt; die Reihenfolge "
        "kommt aus der Commit-Liste von `main`.",
        "",
    ]
    for kanaele, jetzt_sha, vorher, abstand in befunde:
        zeilen.append("* `%s`: jetzt `%s` (%s) — davor `%s` (%s), das sind **%d Commits "
                      "zurück**." % (" + ".join(kanaele), jetzt_sha[:12],
                                     titel.get(jetzt_sha, "?")[:60], vorher[:12],
                                     titel.get(vorher, "?")[:60], abstand))
    zeilen += [
        "",
        "**Warum das keine Kleinigkeit ist.** Die beiden Hälften des Deploys gehen "
        "hier still auseinander: der Oberflächen-Bau entscheidet am ausgelieferten "
        "Stand und sieht zwischen altem und neuem Stand keinen Commit, der Dateien "
        "anfasst — das Bündel bleibt also stehen. Der Signaling-Neustart vergleicht "
        "dagegen die Dateien selbst und startet den Container auf den älteren Code "
        "neu. Kein Lauf wird davon rot.",
        "",
        "### Was zu tun ist",
        "",
        "1. Nachsehen, welcher Lauf den älteren Stand ausgeliefert hat "
        "(`dist-<kanal>/build-run.txt`) und woher dessen geprüfter Stand kam.",
        "2. Entscheiden, was gilt — hier wird **nichts** automatisch zurückgerollt.",
        "3. Erst schließen, wenn der ausgelieferte Stand wieder vorwärts zeigt.",
        "",
        "_Der Wächter misst hier nur. Solange dieses Ticket offen ist, meldet er "
        "nicht erneut._",
    ]
    return "\n".join(zeilen)


# ── Entwarnung (Deckblatt 1546) ──────────────────────────────────────────────


def messung_vollstaendig(frontend, signaling, spitzen_dateien):
    """Wurde wirklich BEIDES gemessen — Oberflaeche und Container?

    Leere Befunde heissen zweierlei: alles ausgeliefert — oder nichts gesehen.
    Fuer die MELDUNG ist der Unterschied egal, dort ist Schweigen in beiden
    Faellen richtig (wer nichts sieht, behauptet nichts). Fuer die ENTWARNUNG
    ist er alles: sie ist selbst eine BEHAUPTUNG — „es wird wieder
    ausgeliefert" —, und ein Mensch richtet sich danach. Dass sie seit 1558h
    keine Stufe mehr aendert, macht sie nicht harmloser: eine falsche
    Entwarnung waere weiter eine falsche Auskunft.

    Konkret faellt hier die Lage durch, in der der App-Server zwar antwortet,
    aber `unbekannt` liefert (messung_lesen macht daraus None statt einen
    falschen Commit) oder in der die Container nicht befragbar waren. Ohne
    diese Huerde waere die BLINDESTE Messung die, die am zuversichtlichsten
    entwarnt.

    `spitzen_dateien` gehoert dazu, weil signaling_pruefen ohne sie gar kein
    Urteil faellt — die Container waeren dann ungeprueft.
    """
    if not frontend or any(commit is None for commit in frontend.values()):
        return False
    if not signaling or spitzen_dateien is None:
        return False
    for dateien in signaling.values():
        if not dateien:
            return False
        if any(blob is None for blob in dateien.values()):
            return False
    return True


def entwarnung_faellig(befunde, vollstaendig, issue_nummer, kommentare):
    """Ist die Entwarnung jetzt zu schreiben? Vier Nein, jedes mit eigenem Grund.

    * `befunde` nicht leer — es liegt noch etwas. Auch UNTER der Schwelle ist
      das keine Entwarnung: die Schwelle sagt, ab wann ein Rueckstand eine
      Meldung wert ist, nicht ab wann er weg ist.
    * nicht vollstaendig gemessen — siehe messung_vollstaendig.
    * kein offenes Ticket — dann gibt es niemanden, dem man es sagen wuerde.
      (Das ist zugleich der Normalfall: an den allermeisten Tagen laeuft der
      Waechter durch, ohne dass je ein Ticket offen war.)
    * der Marker steht schon drin — einmal je Ticket. Der Waechter laeuft
      zweimal die Stunde; ohne das waere die Entwarnung selbst die
      Kommentar-Flut, gegen die REPORT_ONLY_NEW gebaut wurde.

    `kommentare is None` heisst „konnte nicht nachsehen" und zaehlt wie
    „schon drin": lieber eine Entwarnung 30 Minuten spaeter als eine zweite.
    """
    if befunde:
        return False
    if not vollstaendig:
        return False
    if issue_nummer is None:
        return False
    if kommentare is None:
        return False
    for k in kommentare:
        if MARKER_WIEDER_AUSGELIEFERT in ((k or {}).get("body") or ""):
            return False
    return True


def entwarnung_text(tip):
    return "\n".join([
        "**Es wird wieder ausgeliefert.** Der Stand von `main` (`%s`) liegt jetzt "
        "auf dem App-Server — Oberfläche und Signaling, beides gemessen." % tip[:12],
        "",
        "Das Ticket bleibt **offen**: warum nichts durchkam, ist damit nicht "
        "beantwortet, und geschlossen wird es weiterhin von Hand (Punkt 3 oben).",
        "An der Dringlichkeit ändert das nichts — seit 1558 behält jede "
        "Deploy-Meldung ihre ★★, bis ihr Deckblatt zu ist.",
        "",
        MARKER_WIEDER_AUSGELIEFERT,
    ])


def entwarnung_melden(api, token, tip, frontend, signaling, spitzen_dateien, befunde):
    """Haengt die Entwarnung an ein offenes Stillstands-Ticket — hoechstens einmal.

    Schlaegt irgendetwas davon fehl (Suche, Kommentar-Liste, POST), bleibt es
    beim Stern. Das ist die richtige Richtung: eine verpasste Entwarnung kostet
    einen Stern zu viel, eine falsche kostet den Sinn der Stufe.
    """
    nummer = melden.offenes_issue_finden(api, token, TITEL_STILLSTAND)
    if nummer is None:
        return False
    kommentare = melden.read_json("%s/%s/comments" % (api, nummer), token)
    if kommentare is not None and not isinstance(kommentare, list):
        kommentare = None
    vollstaendig = messung_vollstaendig(frontend, signaling, spitzen_dateien)
    if not entwarnung_faellig(befunde, vollstaendig, nummer, kommentare):
        if not vollstaendig:
            print("[waechter] Entwarnung faellt aus: nicht beide Haelften gemessen.")
        return False
    status, _ = melden.request(
        "POST", "%s/%s/comments" % (api, nummer), token,
        {"body": entwarnung_text(tip)})
    if status not in (200, 201):
        print("[waechter] Entwarnung an #%s liess sich nicht schreiben (HTTP %s)."
              % (nummer, status))
        return False
    print("[waechter] Entwarnung an #%s geschrieben — zur Kenntnis fuer den Leser; "
          "die Stufe aendert sich seit 1558h nicht mehr." % nummer)
    return True


def main():
    mess_pfad = sys.argv[1] if len(sys.argv) > 1 else "/tmp/geliefert.txt"
    ziel_pfad = sys.argv[2] if len(sys.argv) > 2 else "/tmp/issue.json"
    gate_pfad = sys.argv[3] if len(sys.argv) > 3 else "/tmp/issue-gate.json"
    rueck_pfad = sys.argv[4] if len(sys.argv) > 4 else "/tmp/issue-rueck.json"
    api = (os.environ.get("REPO_API") or "").rstrip("/")
    token = os.environ.get("FORGEJO_TOKEN") or ""
    branch = (os.environ.get("WATCHDOG_BRANCH") or "main").strip() or "main"
    schwelle_h = stunden_schwelle()

    root = melden.repo_root(api)
    if root is None:
        print("[waechter] REPO_API fehlt oder hat nicht die erwartete Form.")
        return 1

    try:
        frontend, signaling = messung_lesen(mess_pfad)
    except NichtMessbar as e:
        print("[waechter] NICHT MESSBAR — %s" % e)
        return 1

    tip = spitze(root, token, branch)
    if not tip:
        print("[waechter] Spitze von '%s' nicht abrufbar." % branch)
        return 1
    commits = commits_holen(root, token, branch)
    if not commits:
        print("[waechter] Commit-Liste von '%s' nicht abrufbar." % branch)
        return 1

    spitzen_dateien = None
    if any(signaling.values()):
        frage = urllib.parse.urlencode({"ref": tip})
        eintraege = melden.read_json(
            "%s/contents/%s?%s" % (root, SIGNALING_PREFIX.rstrip("/"), frage), token)
        if isinstance(eintraege, list):
            spitzen_dateien = {e.get("name"): e.get("sha") for e in eintraege
                               if isinstance(e, dict) and e.get("type") == "file"}

    jobs_von = jobs_leser(root, token)

    # Unabhaengig vom Rueckstand: auch ein voellig aktueller Server kann einen
    # Stand tragen, den kein gruenes Gate gesehen hat.
    try:
        ungedeckt = deckung_pruefen(root, token, commits, frontend,
                                    laeufe_lesen(mess_pfad), jobs_von, schwelle_h)
    except Exception as e:  # die Rueckstands-Pruefung darunter muss trotzdem laufen
        print("[waechter] Deckungs-Pruefung gestolpert (%s) — kein Urteil." % e)
        ungedeckt = []
    if ungedeckt:
        with open(gate_pfad, "w", encoding="utf-8") as f:
            json.dump({"title": TITEL_UNGEPRUEFT,
                       "body": deckung_text(ungedeckt, schwelle_h)}, f, ensure_ascii=False)
        print("[waechter] MELDUNG (ohne grünes Gate) geschrieben nach %s" % gate_pfad)

    # Zeuge fuer „main geht nur vorwaerts" (1284k). Unabhaengig von Rueckstand
    # und Deckung, und ohne Schwelle: ein Rueckwaerts-Schritt ist kein Zustand,
    # der sich von selbst aufloest.
    try:
        rueckwaerts = rueckwaerts_pruefen(commits, frontend, vorherige_lesen(mess_pfad))
    except Exception as e:
        print("[waechter] Richtungs-Pruefung gestolpert (%s) — kein Urteil." % e)
        rueckwaerts = []
    if rueckwaerts:
        with open(rueck_pfad, "w", encoding="utf-8") as f:
            json.dump({"title": TITEL_RUECKWAERTS,
                       "body": rueckwaerts_text(rueckwaerts, commits)}, f, ensure_ascii=False)
        print("[waechter] MELDUNG (Stand zurückgesprungen) geschrieben nach %s" % rueck_pfad)

    befunde = oberflaeche_pruefen(commits, frontend)
    befunde += signaling_pruefen(commits, signaling, spitzen_dateien)

    print("[waechter] Spitze %s | ausgeliefert %s" % (
        tip[:8], ", ".join("%s=%s" % (k, (v or "?")[:8]) for k, v in sorted(frontend.items()))))
    if not befunde:
        print("[waechter] Alles ausgeliefert (oder nur Uebersprungenes offen) — nichts zu melden.")
        # Nichts zu MELDEN heisst nicht: nichts zu sagen. Steht noch ein
        # Stillstands-Ticket offen, wartet dort jemand auf die Auskunft, dass
        # es wieder laeuft (1546; seit 1558h nur noch als Auskunft, nicht mehr
        # als Stufen-Rueckgabe). Nur hier, nicht weiter unten bei „unter der
        # Schwelle": dort liegt noch etwas.
        entwarnung_melden(api, token, tip, frontend, signaling, spitzen_dateien, befunde)
        return 0

    grenze = schwelle_h * 3600
    for befund in befunde:
        alter = (jetzt() - befund["seit"]).total_seconds()
        print("[waechter] %s %s: Rueckstand %s (Schwelle %s h)" % (
            befund["art"], befund["kanal"], dauer(alter), schwelle_h))
    ueber = [b for b in befunde if (jetzt() - b["seit"]).total_seconds() >= grenze]
    if not ueber:
        print("[waechter] Unter der Schwelle — das ist der normale Lauf der Schlange, "
              "keine Meldung.")
        return 0

    ursache = ursache_ermitteln(root, token, commits, ueber, jobs_von, schwelle_h)
    print("[waechter] Grund: %s %s" % (ursache["art"], ursache["text"]))
    if an_ursache_haengen(api, token, root, ueber, tip, frontend, ursache):
        return 0

    payload = {
        "title": TITEL_STILLSTAND,
        "body": text_bauen(ueber, tip, frontend, schwelle_h, root, token, ursache),
    }
    with open(ziel_pfad, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)
    print("[waechter] MELDUNG geschrieben nach %s" % ziel_pfad)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # ein Waechter darf nicht still an sich selbst sterben
        print("[waechter] unerwarteter Fehler: %s" % e)
        sys.exit(1)
