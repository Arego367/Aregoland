#!/usr/bin/env python3
"""Waechter: ist, was auf dem App-Server liegt, durch den regulaeren Weg gekommen?

Anlass (Aufgabe 1161): Ein Deploy-Stillstand kann voellig still sein — ein
gestorbener Job, ein rotes Gate, ein stehender Deploy. Bis 2459 meldete dieser
Waechter darum auch den RUECKSTAND („The state of main is not delivered").

SEIT 2459a NICHT MEHR. Den Rueckstand meldet EIN Melder: der Auslieferungs-
Blick in CC (`server/deliveryWatch.ts`, kz-Repo). Zwei Melder, die weder das Gate
noch einander sahen, machten aus einem Stillstand zwei oder drei Tickets — 17 von
73 Meldungen seit dem 28.08.2026 sagten nichts Neues (Audit 2456b, B7). Der
Melder in CC fragt, bevor er meldet, ob hinter dem Rueckstand ein schon
gemeldetes Rot steht oder eine Reparatur unterwegs ist, und er misst die
Signaling-Haelfte mit DEMSELBEN Mess-Skript (deploy-watchdog-measure.sh) per ssh.

Was hier bleibt, sind die zwei Zustaende, die nur an diesem Ort gemessen werden
und die kein Rueckstand sind:

  Deckung      Lief das ausgelieferte Buendel durch ein gruenes Gate? (1284c,
               deckung_pruefen) — auch ein voellig aktueller Server kann einen
               Stand tragen, den kein Gate gesehen hat.
  Richtung     Ist der ausgelieferte Stand rueckwaerts gegangen? (1284k,
               rueckwaerts_pruefen) — ohne Schwelle: das loest sich nicht von
               selbst auf.

DAS MASS IST DER AUSGELIEFERTE STAND, NICHT DIE FARBE EINES LAUFS: gelesen wird
`dist-app/build-commit.txt` und `dist-dev/build-commit.txt` (der Commit, aus dem
das Buendel gebaut wurde) samt `build-run.txt` (der Lauf, der es baute) und dem
Vorgaenger aus `known-commits-*.log`.

DIE SCHWELLE (WATCHDOG_HOURS, Standard 2 h) gilt der Deckung: ein ungeprueft
ausgeliefertes Buendel wird erst gemeldet, wenn sein Commit aelter ist. Gemessen
am 25.09.2026 (alle deploy.yml-Laeufe vom 23.–24.09., je Push von seiner
Lauf-Anlage bis zum Ende des naechsten wirklich liefernden Laufs): ohne roten
Lauf dazwischen n=40, Median 48 min, laengster 76 min; mit rotem Lauf dazwischen
n=49, Median 305 min, laengster 458 min. Die zweite Zahl traegt seit 2459a auch
das Fenster, in dem CC einen geschlossenen Ticket noch als Ursache eines
Rueckstands liest (`BEKANNT_STUNDEN` in deliveryWatch.ts).

Aufruf:
  python3 .forgejo/scripts/deploy-watchdog.py /tmp/geliefert.txt \
      /tmp/issue-gate.json /tmp/issue-rueck.json

  /tmp/geliefert.txt  Messung vom App-Server, Zeilen (siehe deploy-watchdog.yml):
                        frontend <app|dev> <commit|unbekannt>
                        frontend-lauf <app|dev> <run|unbekannt>
                        frontend-vorher <app|dev> <commit|unbekannt>
                        signaling <unit> <datei> <blob|unbekannt>
                        signaling-blind <unit> <grund>
                        fehler <grund>
  /tmp/issue-gate.json  wird NUR geschrieben, wenn auf dem Server ein Buendel
                      liegt, fuer das kein gruenes Gate belegt ist.
  /tmp/issue-rueck.json wird NUR geschrieben, wenn der ausgelieferte Stand
                      RUECKWAERTS gegangen ist.
                      Das Posten (samt Doppel-Meldungs-Sperre) macht danach
                      report-failure.py — eine Melde-Stelle fuer alle Workflows.
                      Jede Meldung traegt ihre Pruef-Kennung (`id`), unter der
                      die Zentrale sie zaehlt — nie den Titel (2459a).

  Umgebung:  REPO_API       …/api/v1/repos/<owner>/<repo>/issues
             FORGEJO_TOKEN  Bot-Token (Lesen geht auch ohne, das Repo ist
                            anonym lesbar — siehe read_json())
             WATCHDOG_HOURS optional, Schwelle in Stunden (Standard 2)
             WATCHDOG_BRANCH optional, Standard "main"

Rueckgabe:
  0  gemessen — entweder alles gut oder eine Meldung geschrieben
  1  NICHT messbar (Messdatei unbrauchbar, API weg). Der Workflow macht daraus
     ueber seinen Fehler-Zweig eine eigene Meldung: ein blinder Waechter ist
     genauso schlimm wie der Zustand, den er finden soll.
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


PAGE_LIMIT = 50
MAX_PAGES = 4  # 200 Commits ~ 11 Tage bei aktuellem Tempo (124 Commits/Woche)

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
    """2.0 → „2", 2.5 → „2.5"."""
    if float(stunden).is_integer():
        return "%d" % int(stunden)
    return "%g" % stunden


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
        raise NichtMessbar("measurement file %s not readable: %s" % (pfad, e))

    frontend = {}
    signaling = {}
    for zeile in zeilen:
        teile = zeile.split()
        if not teile:
            continue
        art = teile[0]
        if art == "fehler":
            raise NichtMessbar("the app server reports: %s" % " ".join(teile[1:]))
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
        raise NichtMessbar("measurement file carries no frontend line")
    if all(wert is None for wert in frontend.values()):
        raise NichtMessbar("not a single delivered commit readable "
                           "(dist-*/build-commit.txt missing on the app server?)")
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
    return text.splitlines()[0] if text else "(no title)"


# ── Die Laeufe auf Forgejo ───────────────────────────────────────────────────

DEPLOY_WORKFLOW = "deploy.yml"

AKTIV = ("waiting", "running", "blocked")

# Job-Namen aus deploy.yml. Wer dort umbenennt, zieht hier mit — der Selbsttest
# prueft, dass beide Namen im Workflow stehen.
JOB_GATE = "core-flows-gate"
JOB_HAND = "deploy-manual"


def laeufe_holen(root, token, shas):
    """deploy.yml-Laeufe auf den genannten Commits, neueste zuerst — oder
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
    jobs` gibt es in dieser Forgejo-Fassung nicht, Karte 0.64).

    `run_id` ist die Lauf-ID (`github.run_id`, `id` in `/actions/runs`), die
    Jobs in `/actions/tasks` tragen aber die Lauf-NUMMER (`run_number` =
    `index_in_repo`). Beide laufen auseinander, sobald ein Lauf eines anderen
    Repos dazwischen eine ID bekommt — dann gehoeren die Jobs unter der ID einem
    fremden Lauf (2462: Deploy-ID 6355 ist Nummer 6351, Nummer 6355 ein
    Waechter-Lauf ohne Gate → „Gate never ran"). Uebersetzt wird darum ueber
    `/actions/runs/<id>`; ist das nicht lesbar, gilt der Lauf als nicht lesbar."""
    zwischen = {}
    nummern = {}

    def nummer_von(run_id):
        if run_id not in nummern:
            lauf = melden.read_json("%s/actions/runs/%d" % (root, run_id), token)
            nummer = lauf.get("index_in_repo") if isinstance(lauf, dict) else None
            nummern[run_id] = int(nummer) if nummer else None
        return nummern[run_id]
    # `kleinste`: die aelteste schon gelesene Lauf-Nummer. Die Liste kommt
    # neueste zuerst; ist sie unter run_id angekommen, stehen dessen Jobs
    # vollstaendig im Zwischenspeicher, und weiterlesen braucht es nicht.
    stand = {"seite": 0, "ende": False, "kleinste": None}

    def lesen(run_id):
        run_nummer = nummer_von(run_id)
        if run_nummer is None:
            return None
        while (not stand["ende"] and stand["seite"] < seiten
               and (stand["kleinste"] is None or stand["kleinste"] >= run_nummer)):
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
        return zwischen.get(run_nummer)

    return lesen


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

TITEL_UNGEPRUEFT = "[Deploy-Failure] Delivered state without a green gate"
# 2459a — die Pruef-Kennung, unter der die Zentrale zaehlt: sprachneutral, nie der Titel.
ID_UNGEPRUEFT = "deploy-watchdog/coverage"


DECKUNG_TEXT = {"gedeckt": "covered", "hand": "manual", "ungeprueft": "unchecked",
                "unbekannt": "unknown"}


def deckung_urteil(lauf_id, jobs_von, laeufe_auf_commit):
    """(Ausgang, Text) fuer EIN Buendel. Ausgang: "gedeckt", "hand",
    "ungeprueft" oder "unbekannt".

    `laeufe_auf_commit`: Callable ohne Argumente → deploy.yml-Laeufe auf dem
    Buendel-Commit oder None. Nur gerufen, wenn die Lauf-Nummer fehlt."""
    if lauf_id is not None:
        jobs = jobs_von(lauf_id)
        if not jobs:
            return "unbekannt", "jobs of run `%s` not readable" % lauf_id
        if jobs.get(JOB_HAND) not in (None, "skipped"):
            return "hand", "manual path `%s`, run `%s`" % (JOB_HAND, lauf_id)
        gate = jobs.get(JOB_GATE)
        if gate == "success":
            return "gedeckt", "gate of run `%s` green" % lauf_id
        if gate in AKTIV:
            return "unbekannt", "gate of run `%s` still under way" % lauf_id
        return "ungeprueft", "built by run `%s`, whose gate %s" % (
            lauf_id, "ended with „%s“" % gate if gate else "never ran")

    laeufe = laeufe_auf_commit()
    if laeufe is None:
        return "unbekannt", "no run number, and the run list is not readable"
    if not laeufe:
        return "unbekannt", "no run number, and no run on this commit in the window"
    ohne_jobs = []
    for lauf in laeufe:
        lauf_id = int(lauf.get("id") or 0)
        jobs = jobs_von(lauf_id)
        if not jobs:
            ohne_jobs.append(lauf_id)
            continue
        if jobs.get(JOB_GATE) == "success":
            return "gedeckt", "no run number; gate of run `%s` on this commit green" % lauf_id
        if jobs.get(JOB_HAND) not in (None, "skipped"):
            return "hand", "no run number; manual path `%s` on this commit, run `%s`" % (
                JOB_HAND, lauf_id)
        if jobs.get(JOB_GATE) in AKTIV:
            return "unbekannt", "no run number; gate of run `%s` still under way" % lauf_id
    if ohne_jobs:
        return "unbekannt", "no run number; jobs of run %s not readable" % ", ".join(
            "`%s`" % i for i in ohne_jobs)
    return "ungeprueft", ("no run number in the bundle, and no run on this commit "
                          "(%s) has a green gate" % ", ".join(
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
        print("[watchdog] coverage %s (%s): %s — %s" % (
            " + ".join(kanaele), commit[:8], DECKUNG_TEXT.get(ausgang, ausgang), text))
        if ausgang != "ungeprueft":
            continue
        datum = None
        for c in commits:
            if sha_von(c) == commit:
                datum = datum_von(c)
                break
        # Nicht im Fenster heisst aelter als 200 Commits — also ueber jeder Schwelle.
        if datum is not None and (jetzt() - datum).total_seconds() < schwelle_h * 3600:
            print("[watchdog] coverage: below the threshold, no report.")
            continue
        befunde.append((kanaele, commit, text))
    return befunde


def deckung_text(befunde, schwelle_h):
    # 2490: die `**Cause:**`-Zeile ist, woran rote_pruefungen() die rote
    # Pruefung eines Melders liest — ohne sie zaehlte jede Meldung unter
    # „nicht ablesbar". Ohne Commit: sonst zaehlte jedes Buendel fuer sich.
    zeilen = [
        "**Cause:** " + "; ".join("`%s`: %s" % (" + ".join(kanaele), text)
                                  for kanaele, _commit, text in befunde),
        "",
        "**A bundle lies on the app server for which no green core flow gate "
        "is proven.**",
        "",
        "Measured: `dist-<kanal>/build-run.txt` names the run that built the bundle; "
        "its jobs come from Forgejo. Since 1909 `deploy.yml` delivers only what the gate "
        "of the same run tested — so this state came another way, or that promise "
        "does not hold.",
        "",
    ]
    for kanaele, commit, text in befunde:
        zeilen.append("* `%s` — Commit `%s`: %s" % (" + ".join(kanaele), commit[:12], text))
    zeilen += [
        "",
        "### What to do",
        "",
        "1. Look how the state got onto the server: a build by hand "
        "(`restart-frontend.sh`), a changed workflow, a run whose gate was skipped.",
        "2. Deliver again the regular way — a push to `main`; the next green run "
        "replaces the bundle.",
        "3. Close only when the watchdog lists the bundle as covered (run log: "
        "`coverage … covered`).",
        "",
        "_The manual path `%s` is not reported — it has no gate, and that is how it "
        "is built. Threshold: %s h. As long as this ticket is open, the watchdog does "
        "not report again._" % (JOB_HAND, schwelle_text(schwelle_h)),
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

TITEL_RUECKWAERTS = "[Deploy-Failure] The delivered state jumped back"
ID_RUECKWAERTS = "deploy-watchdog/jumped-back"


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
            print("[watchdog] direction %s: no previous state known — no verdict." % name)
            continue
        if vorher == jetzt_sha:
            # Derselbe Stand noch einmal ausgeliefert. Der Platz-Vergleich unten
            # urteilt genauso (gleicher Platz ist kein Rueckwaerts) — diese Zeile
            # spart ihn, sie faengt nichts auf, was er durchliesse.
            continue
        hier, davor = platz.get(jetzt_sha), platz.get(vorher)
        if hier is None or davor is None:
            print("[watchdog] direction %s: %s or %s is not in the window of main "
                  "— no verdict." % (name, jetzt_sha[:8], vorher[:8]))
            continue
        if hier <= davor:
            continue  # kleinerer Platz = juenger: vorwaerts, wie zugesichert
        print("[watchdog] direction %s: BACKWARDS — %s lies %d commits behind %s."
              % (name, jetzt_sha[:8], hier - davor, vorher[:8]))
        befunde.append((kanaele, jetzt_sha, vorher, hier - davor))
    return befunde


def rueckwaerts_text(befunde, commits):
    titel = {sha_von(c): titel_von(c) for c in commits}
    # 2490: wie bei deckung_text() — die Zeile, an der der Leser die rote Pruefung liest.
    zeilen = [
        "**Cause:** " + "; ".join("`%s` went %d commits back" % (" + ".join(kanaele), abstand)
                                  for kanaele, _jetzt, _vorher, abstand in befunde),
        "",
        "**The delivered state went backwards.** A bundle lies on the app server "
        "whose commit is **older** than the one that lay there before.",
        "",
        "Measured: `dist-<kanal>/build-commit.txt` against the second line of the "
        "known-commits log (`signaling-server/data/known-commits-<id>.log`) that "
        "`restart-frontend.sh` extends on every delivery; the order comes from the "
        "commit list of `main`.",
        "",
    ]
    for kanaele, jetzt_sha, vorher, abstand in befunde:
        zeilen.append("* `%s`: now `%s` (%s) — before `%s` (%s), that is **%d commits "
                      "back**." % (" + ".join(kanaele), jetzt_sha[:12],
                                     titel.get(jetzt_sha, "?")[:60], vorher[:12],
                                     titel.get(vorher, "?")[:60], abstand))
    zeilen += [
        "",
        "**Why this is no small thing.** The two halves of the deploy silently part "
        "here: the frontend build decides by the delivered state and sees no commit "
        "between the old and the new state that touches files — so the bundle stays. "
        "The signaling restart, on the other hand, compares the files themselves and "
        "restarts the container on the older code. No run turns red from it.",
        "",
        "### What to do",
        "",
        "1. Look which run delivered the older state "
        "(`dist-<kanal>/build-run.txt`) and where its tested state came from.",
        "2. Decide what holds — **nothing** is rolled back automatically here.",
        "3. Close only when the delivered state points forwards again.",
        "",
        "_The watchdog only measures here. As long as this ticket is open, it does "
        "not report again._",
    ]
    return "\n".join(zeilen)


def main():
    mess_pfad = sys.argv[1] if len(sys.argv) > 1 else "/tmp/geliefert.txt"
    gate_pfad = sys.argv[2] if len(sys.argv) > 2 else "/tmp/issue-gate.json"
    rueck_pfad = sys.argv[3] if len(sys.argv) > 3 else "/tmp/issue-rueck.json"
    api = (os.environ.get("REPO_API") or "").rstrip("/")
    token = os.environ.get("FORGEJO_TOKEN") or ""
    branch = (os.environ.get("WATCHDOG_BRANCH") or "main").strip() or "main"
    schwelle_h = stunden_schwelle()

    root = melden.repo_root(api)
    if root is None:
        print("[watchdog] REPO_API is missing or does not have the expected form.")
        return 1

    try:
        frontend, _signaling = messung_lesen(mess_pfad)
    except NichtMessbar as e:
        print("[watchdog] NOT MEASURABLE — %s" % e)
        return 1

    tip = spitze(root, token, branch)
    if not tip:
        print("[watchdog] tip of '%s' not retrievable." % branch)
        return 1
    commits = commits_holen(root, token, branch)
    if not commits:
        print("[watchdog] commit list of '%s' not retrievable." % branch)
        return 1

    print("[watchdog] tip %s | delivered %s" % (
        tip[:8], ", ".join("%s=%s" % (k, (v or "?")[:8]) for k, v in sorted(frontend.items()))))
    # 2459a — OB DER STAND AUSGELIEFERT IST, meldet dieser Waechter nicht mehr.
    # Das tut EIN Melder: der Auslieferungs-Blick in CC (server/deliveryWatch.ts
    # im kz-Repo). Er fragt vorher, ob hinter dem Rueckstand ein schon
    # gemeldetes Rot steht oder eine Reparatur unterwegs ist — zwei Melder, die
    # weder das Gate noch einander sahen, machten aus einem Stillstand zwei
    # oder drei Tickets (Audit 2456b, B7). Die Signaling-Haelfte misst er mit
    # demselben Mess-Skript (deploy-watchdog-measure.sh) per ssh.
    print("[watchdog] backlog: judged and reported by CC's delivery guard (2459a) — not here.")

    jobs_von = jobs_leser(root, token)

    # Unabhaengig vom Rueckstand: auch ein voellig aktueller Server kann einen
    # Stand tragen, den kein gruenes Gate gesehen hat.
    try:
        ungedeckt = deckung_pruefen(root, token, commits, frontend,
                                    laeufe_lesen(mess_pfad), jobs_von, schwelle_h)
    except Exception as e:  # die Richtungs-Pruefung darunter muss trotzdem laufen
        print("[watchdog] coverage check stumbled (%s) — no verdict." % e)
        ungedeckt = []
    if ungedeckt:
        with open(gate_pfad, "w", encoding="utf-8") as f:
            json.dump({"title": TITEL_UNGEPRUEFT, "id": ID_UNGEPRUEFT,
                       "body": deckung_text(ungedeckt, schwelle_h)}, f, ensure_ascii=False)
        print("[watchdog] REPORT (without a green gate) written to %s" % gate_pfad)

    # Zeuge fuer „main geht nur vorwaerts" (1284k). Ohne Schwelle: ein
    # Rueckwaerts-Schritt ist kein Zustand, der sich von selbst aufloest.
    try:
        rueckwaerts = rueckwaerts_pruefen(commits, frontend, vorherige_lesen(mess_pfad))
    except Exception as e:
        print("[watchdog] direction check stumbled (%s) — no verdict." % e)
        rueckwaerts = []
    if rueckwaerts:
        with open(rueck_pfad, "w", encoding="utf-8") as f:
            json.dump({"title": TITEL_RUECKWAERTS, "id": ID_RUECKWAERTS,
                       "body": rueckwaerts_text(rueckwaerts, commits)}, f, ensure_ascii=False)
        print("[watchdog] REPORT (state jumped back) written to %s" % rueck_pfad)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # ein Waechter darf nicht still an sich selbst sterben
        print("[watchdog] unexpected error: %s" % e)
        sys.exit(1)
