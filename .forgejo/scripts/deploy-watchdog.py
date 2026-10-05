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

Was hier bleibt, ist ein Zustand, der nur an diesem Ort gemessen wird und
kein Rueckstand ist:

  Richtung     Ist der ausgelieferte Live-Stand rueckwaerts gegangen? (1284k,
               rueckwaerts_pruefen) — ohne Schwelle: das loest sich nicht von
               selbst auf.

2650bz: die Deckung (1284c — lief das ausgelieferte Buendel durch ein gruenes
Gate?) ist entfallen. Sie beurteilte ein von deploy.yml gebautes Buendel am
Gate des Laufs, der es baute; seit 2650bz baut kein deploy.yml-Lauf mehr ein
Buendel. Live kommt wie dev (2716c) ueber den neuen Weg: core.yml baut, der
Signer signiert, der Empfaenger prueft die Signatur und schwenkt um, und nur
die naechtliche CC-Routine bestellt eine Live-Auslieferung — mit genau den
Tester-gruenen Commits. Das ist jetzt die Deckung von live.

DAS MASS IST DER AUSGELIEFERTE STAND, NICHT DIE FARBE EINES LAUFS: gelesen wird
`/srv/aregoland/live/current/build-commit.txt` (der Commit des Live-Buendels)
und als Vorgaenger Zeile 2 von `/srv/aregoland/live/meta/known-commits-prod.log`
— beides schreibt der Empfaenger.

Aufruf:
  python3 .forgejo/scripts/deploy-watchdog.py /tmp/geliefert.txt \
      /tmp/issue-rueck.json

  /tmp/geliefert.txt  Messung vom App-Server, Zeilen (deploy-watchdog-measure.sh):
                        frontend app <commit|unknown>
                        frontend-vorher app <commit|unknown>
                        signaling <unit> <datei> <blob|unknown>
                        signaling-blind <unit> <grund>
                        fehler <grund>
  /tmp/issue-rueck.json wird NUR geschrieben, wenn der ausgelieferte Stand
                      RUECKWAERTS gegangen ist.
                      Das Posten (samt Doppel-Meldungs-Sperre) macht danach
                      report-failure.py — eine Melde-Stelle fuer alle Workflows.
                      Die Meldung traegt ihre Pruef-Kennung (`id`), unter der
                      die Zentrale sie zaehlt — nie den Titel (2459a).

  Umgebung:  REPO_API       …/api/v1/repos/<owner>/<repo>/issues
             FORGEJO_TOKEN  Bot-Token (Lesen geht auch ohne, das Repo ist
                            anonym lesbar — siehe read_json())
             WATCHDOG_BRANCH optional, Standard "main"

Rueckgabe:
  0  gemessen — entweder alles gut oder eine Meldung geschrieben
  1  NICHT messbar (Messdatei unbrauchbar, API weg). Der Workflow macht daraus
     ueber seinen Fehler-Zweig eine eigene Meldung: ein blinder Waechter ist
     genauso schlimm wie der Zustand, den er finden soll.
"""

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
                           "(/srv/aregoland/live/current/build-commit.txt missing "
                           "on the app server?)")
    return frontend, signaling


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


def titel_von(commit):
    text = ((commit.get("commit") or {}).get("message") or "").strip()
    return text.splitlines()[0] if text else "(no title)"


# ── Zeuge: geht der ausgelieferte Stand nur vorwaerts? (1284k) ──────────────
#
# Karte 0.19 behauptet: „`main` geht nur vorwaerts, eine spaetere Auslieferung
# bringt nie einen aelteren Stand als eine fruehere." Das ist eine Zusicherung
# mit Begruendung — und nichts sonst misst sie. Seit 2650bz bestellt die
# naechtliche CC-Routine (oder ein Hand-Start) die Live-Auslieferung; brachte
# sie je einen aelteren Commit als zuvor, nimmt der Empfaenger ihn an (die
# Signatur stimmt ja), und nichts wird rot.
#
# Hier steht darum ein ZEUGE, keine Reparatur: kein Rueckrollen, kein Anhalten
# des Deploys. Eine Zusicherung, die haelt, braucht keine Mechanik — sie braucht
# jemanden, der es merkt, wenn sie einmal nicht haelt; was dann zu tun ist,
# entscheidet ein Mensch.
#
# Der vorige Stand kommt ohne eigenen Zustand aus: der Empfaenger fuehrt
# /srv/aregoland/live/meta/known-commits-prod.log (juengstes zuerst, ohne
# Doppel), Zeile 2 ist der Stand davor. Kein neuer Zustand, den jemand
# pflegen muesste, und kein Schreiben auf dem App-Server.
#
# Kein Urteil (A17) heisst es in drei Lagen: das Log kennt noch keinen zweiten
# Eintrag (erste Auslieferung — ausdruecklich KEIN Befund), einer der beiden
# Staende liegt nicht im geholten Fenster von main, oder beide sind gleich.

TITEL_RUECKWAERTS = "[Deploy-Failure] The delivered state jumped back"
ID_RUECKWAERTS = "deploy-watchdog/jumped-back"


def rueckwaerts_pruefen(commits, frontend, vorherige):
    """Befunde [(Kanaele, jetzt, vorher, Abstand in Commits)] — nur belegte
    Rueckwaerts-Schritte; Kanaele mit demselben Paar werden gebuendelt."""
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
    # 2490: die `**Cause:**`-Zeile ist, woran rote_pruefungen() die rote
    # Pruefung liest — ohne sie zaehlte die Meldung unter „nicht ablesbar".
    zeilen = [
        "**Cause:** " + "; ".join("`%s` went %d commits back" % (" + ".join(kanaele), abstand)
                                  for kanaele, _jetzt, _vorher, abstand in befunde),
        "",
        "**The delivered state went backwards.** A bundle lies on the app server "
        "whose commit is **older** than the one that lay there before.",
        "",
        "Measured: `/srv/aregoland/live/current/build-commit.txt` against the second "
        "line of `/srv/aregoland/live/meta/known-commits-prod.log` — both written by "
        "the live receiver on every delivery; the order comes from the commit list "
        "of `main`.",
        "",
    ]
    for kanaele, jetzt_sha, vorher, abstand in befunde:
        zeilen.append("* `%s`: now `%s` (%s) — before `%s` (%s), that is **%d commits "
                      "back**." % (" + ".join(kanaele), jetzt_sha[:12],
                                     titel.get(jetzt_sha, "?")[:60], vorher[:12],
                                     titel.get(vorher, "?")[:60], abstand))
    zeilen += [
        "",
        "**Why this is no small thing.** Live going backwards means the nightly "
        "delivery or a hand start delivered an older commit than before. The "
        "receiver accepts it (the signature is valid), and nothing rolls back by "
        "itself. No run turns red from it.",
        "",
        "### What to do",
        "",
        "1. Look which delivery brought the older state (the nightly routine in CC "
        "or a hand start) and which commits it was given.",
        "2. Decide what holds — **nothing** is rolled back automatically here.",
        "3. Close only when the delivered state points forwards again.",
        "",
        "_The watchdog only measures here. As long as this ticket is open, it does "
        "not report again._",
    ]
    return "\n".join(zeilen)


def main():
    mess_pfad = sys.argv[1] if len(sys.argv) > 1 else "/tmp/geliefert.txt"
    rueck_pfad = sys.argv[2] if len(sys.argv) > 2 else "/tmp/issue-rueck.json"
    api = (os.environ.get("REPO_API") or "").rstrip("/")
    token = os.environ.get("FORGEJO_TOKEN") or ""
    branch = (os.environ.get("WATCHDOG_BRANCH") or "main").strip() or "main"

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
    # 2650bz: keine Deckungs-Pruefung mehr (siehe Modul-Kopf).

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
