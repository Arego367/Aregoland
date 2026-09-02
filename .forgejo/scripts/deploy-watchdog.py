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
ist (WATCHDOG_HOURS, Standard 2 h). Begruendung der Schwelle: deploy.yml laeuft
serialisiert, ~12,6 Minuten je Lauf; am staerksten gemessenen Push-Tag
(13.08.2026, ~20 Pushes in 6 h) war der aelteste nicht ausgelieferte Commit nie
aelter als ~36 Minuten, weil jeder Bau auf origin/main zurueckgesetzt wird und
damit ALLE bis dahin gelandeten Commits auf einmal ausliefert. 2 h sind das
Dreifache davon und decken auch eine Wartezeit hinter einem Android-/Desktop-Bau
ab. Wer laenger als 2 h nicht ausliefert, hat ein Problem — kein volles Postfach.

Aufruf:
  python3 .forgejo/scripts/deploy-watchdog.py /tmp/geliefert.txt /tmp/issue.json

  /tmp/geliefert.txt  Messung vom App-Server, Zeilen (siehe deploy-watchdog.yml):
                        frontend <app|dev> <commit|unbekannt>
                        signaling <unit> <datei> <blob|unbekannt>
                        signaling-blind <unit> <grund>
                        fehler <grund>
  /tmp/issue.json     wird NUR geschrieben, wenn wirklich etwas zu melden ist.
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


def text_bauen(befunde, tip, frontend, schwelle_h, root, token):
    """Der Ticket-Text. Er wird in der KZ zur Developer-Aufgabe und von Menschen
    gelesen — darum richtiges Deutsch mit Umlauten, das Wichtigste zuerst."""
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

    zeilen.append("### Was zu tun ist")
    zeilen.append("")
    zeilen.append("1. Nachsehen, warum nichts durchkommt: rotes Kern-Ablauf-Gate, "
                  "hängender Bau-Lock (`/root/.aregoland-build.lock`), ein Lauf, der "
                  "unterwegs gestorben ist (ein Server-Neustart nimmt den "
                  "Job-Container mit), oder gar kein Lauf angelegt.")
    zeilen.append("2. Ursache beheben und ausliefern lassen — Push auf `main` oder "
                  "`deploy.yml` von Hand auslösen.")
    zeilen.append("3. Erst schließen, wenn der ausgelieferte Stand die Spitze ist.")
    zeilen.append("")
    zeilen.append("_Schwelle: %s h. Solange dieses Ticket offen ist, meldet der "
                  "Wächter nicht erneut — er meldet wieder, wenn der Zustand nach dem "
                  "Schließen zurückfällt._" % schwelle_text(schwelle_h))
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

    payload = {
        "title": TITEL_STILLSTAND,
        "body": text_bauen(ueber, tip, frontend, schwelle_h, root, token),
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
