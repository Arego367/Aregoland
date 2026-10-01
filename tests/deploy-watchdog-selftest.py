#!/usr/bin/env python3
"""Prueft die Urteils-Regeln des Deploy-Waechters (.forgejo/scripts/deploy-watchdog.py).

Laeuft in Phase 0 des Kern-Ablauf-Gates: reine Rechen-Pruefung mit erfundenen
Commit-Listen, kein Netz, kein Server, kein Browser, Bruchteil einer Sekunde.

Warum ueberhaupt: Der Waechter meldet Zustaende, die sonst NIEMAND meldet — ein
Buendel ohne gruenes Gate, ein Stand, der rueckwaerts ging. Verrutscht eine
seiner Regeln, schweigt er dort oder meldet ohne Befund, und im Normalfall tut
er nichts, man sieht es ihm also nicht an. Den Rueckstand meldet er seit 2459a
nicht mehr (das tut CC); dass das so bleibt, haelt der Abschnitt dazu fest.

Von Hand:  python3 tests/deploy-watchdog-selftest.py
"""

import datetime
import importlib.util
import json
import os
import re
import subprocess
import sys
import tempfile

WURZEL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_spec = importlib.util.spec_from_file_location(
    "deploy_watchdog", os.path.join(WURZEL, ".forgejo", "scripts", "deploy-watchdog.py"))
w = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(w)

FEHLER = []


def pruefe(beschreibung, bedingung):
    if bedingung:
        print("  ok   %s" % beschreibung)
    else:
        print("  ROT  %s" % beschreibung)
        FEHLER.append(beschreibung)


def commit(sha, minuten_alt, dateien, nachricht="task 1: irgendwas"):
    """Erfundener Commit im Format der Forgejo-API."""
    zeitpunkt = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(minutes=minuten_alt)
    eintrag = {
        "sha": sha,
        "created": zeitpunkt.isoformat(),
        "commit": {"message": nachricht, "committer": {"date": zeitpunkt.isoformat()}},
    }
    if dateien is not None:
        eintrag["files"] = [{"filename": d} for d in dateien]
    return eintrag


# ── Messdatei ────────────────────────────────────────────────────────────────
print("Messdatei vom App-Server:")


def messung(inhalt):
    with tempfile.NamedTemporaryFile("w", suffix=".txt", delete=False, encoding="utf-8") as f:
        f.write(inhalt)
        return f.name


frontend, signaling = w.messung_lesen(messung(
    "frontend app %s\nfrontend dev %s\n"
    "signaling aregoland-signaling server.js %s\n"
    "signaling-blind aregoland-signaling-dev keine-dateiliste\n" % ("a" * 40, "a" * 40, "b" * 40)))
pruefe("Messdatei wird gelesen", frontend["app"] == "a" * 40)
pruefe("blinder Container kommt als None an", signaling["aregoland-signaling-dev"] is None)
pruefe("Container-Datei kommt mit Kennung an",
       signaling["aregoland-signaling"]["server.js"] == "b" * 40)

frontend, _ = w.messung_lesen(messung("frontend app unbekannt\nfrontend dev %s\n" % ("a" * 40)))
pruefe("'unbekannt' wird zu None statt zu einem falschen Commit", frontend["app"] is None)

for text, warum in [
    ("fehler checkout-fehlt\n", "App-Server meldet einen Fehler"),
    ("", "leere Messdatei"),
    ("frontend app unbekannt\nfrontend dev unbekannt\n", "kein Kanal lesbar"),
]:
    try:
        w.messung_lesen(messung(text))
        pruefe("%s → NichtMessbar" % warum, False)
    except w.NichtMessbar:
        pruefe("%s → NichtMessbar" % warum, True)

# ── Doppel-Meldungs-Sperre (report-failure.py, Schalter REPORT_ONLY_NEW) ─────
# Ohne diesen Schalter haengt der Melder bei einem schon offenen Ticket einen
# Kommentar an. Fuer einen Melder, der alle 30 Minuten laeuft, waere das fatal:
# der KZ-Poller spiegelt jeden Kommentar als neuen Schritt an den Developer —
# aus EINEM Zustand wuerden 48 Aufgaben am Tag. Geprueft wird darum ohne Netz,
# mit einer untergeschobenen request()-Funktion, die nur mitschreibt.
print("Doppel-Meldungs-Sperre:")

melden = w.melden
echtes_request = melden.request


def lauf_mit_offenem_ticket(nur_neu):
    gerufen = []

    # Seit 2213 legt ein offenes Ticket nur still, wenn es DIESELBE rote
    # Pruefung nennt und juenger als 24 h ist. Das gestellte Ticket traegt
    # darum beides — sonst misst dieser Fall gar nicht mehr den Schalter,
    # sondern die neue Kennung, und die hat ihren eigenen Test
    # (report-failure-outdated.smoke.mjs).
    titel = "[Deploy-Failure] Delivered state without a green gate"
    marke = melden.kennung_marke(melden.fehler_kennung(titel, "x"))
    frisch = (datetime.datetime.now(datetime.timezone.utc)
              - datetime.timedelta(hours=2)).isoformat().replace("+00:00", "Z")

    def falsches_request(methode, url, token, payload=None):
        gerufen.append((methode, url))
        if methode == "GET":
            return 200, json.dumps([{"number": 7, "title": titel,
                                     "body": marke, "created_at": frisch}])
        return 201, '{"number": 8}'

    pfad = messung("")  # nur ein Dateiname, gleich ueberschrieben
    with open(pfad, "w", encoding="utf-8") as f:
        f.write(json.dumps({"title": titel, "body": "x"}))
    melden.request = falsches_request
    os.environ["REPO_API"] = "https://example.invalid/api/v1/repos/a/b/issues"
    os.environ["FORGEJO_TOKEN"] = "test"
    if nur_neu:
        os.environ["REPORT_ONLY_NEW"] = "1"
    else:
        os.environ.pop("REPORT_ONLY_NEW", None)
    try:
        melden.main.__globals__["sys"].argv = ["report-failure.py", pfad]
        melden.main()
    finally:
        melden.request = echtes_request
        os.environ.pop("REPORT_ONLY_NEW", None)
    return gerufen


gerufen = lauf_mit_offenem_ticket(nur_neu=True)
pruefe("REPORT_ONLY_NEW=1: offenes Ticket → kein Schreib-Ruf (kein Kommentar, kein Ticket)",
       [m for m, _ in gerufen if m != "GET"] == [])
gerufen = lauf_mit_offenem_ticket(nur_neu=False)
pruefe("ohne den Schalter bleibt es beim Kommentar — die anderen Workflows aendern sich nicht",
       [u for m, u in gerufen if m == "POST"] == ["https://example.invalid/api/v1/repos/a/b/issues/7/comments"])
pruefe("Schalter wirkt nur, wenn er genau '1' ist", melden.only_new() is False)

# ── Wiederhol-Fenster der Messung (Aufgabe 1361) ─────────────────────────────
print()
print("Wiederhol-Fenster der Messung (gegen die SSH-Drossel des App-Servers):")

# Anlass: Lauf 3182 (25.08.2026). Die Messung hatte DREI Versuche im 20-s-Takt,
# zusammen 40 s Spanne. Auf Port 1612 des App-Servers laeuft ein Einbruchs-Flood;
# sshd wirft dann Verbindungen weg, BEVOR sich jemand anmeldet, in Episoden bis
# 66 s (0 App Module.md 0.43). 40 s Spanne liegen INNERHALB einer Episode — die
# drei Versuche waren also keine drei Proben, sondern drei Blicke auf denselben
# Augenblick. Ueber 303 Laeufe gemessen: Versuch 1 scheiterte 17x, Versuch 2 noch
# 2x, Versuch 3 noch 1x — und dieses eine Mal legte ein 40-Sekunden-Zucker den
# Waechter still, bis ein Mensch das Ticket schloss.
#
# Warum das hier geprueft wird und nicht im Betrieb auffaellt: Der Waechter tut
# im Normalfall NICHTS. Ob sein Fenster 40 s oder 6 min spannt, sieht man ihm nur
# an den seltenen Tagen an, an denen es darauf ankommt — und dann ist der Schaden
# schon da (ein stillgelegtes Sicherheitsnetz). Genau die Sorte "leise kaputt".
#
# Geprueft wird der Block, wie er ausgeliefert wird: aus dem Workflow geloest,
# samt YAML-Einrueckung, gegen ssh- und sleep-Attrappen. Kein Netz, kein Server.

WORKFLOW = os.path.join(WURZEL, ".forgejo", "workflows", "deploy-watchdog.yml")
SCHRITT_NAME = "      - name: Measure the delivered state on the app server"


def mess_block():
    """Den run-Block des Mess-Schritts aus dem Workflow loesen.

    Bewusst OHNE YAML-Bibliothek: dieser Selbsttest laeuft in Phase 0 und soll
    nur die Standard-Bibliothek brauchen. Findet er den Schritt oder seinen
    Block nicht, ist das selbst ein Befund — dann ist der Schritt umbenannt oder
    die Einrueckung kaputt, und stillschweigend nichts mehr zu pruefen waere das
    Schlimmste, was diesem Test passieren kann.
    """
    zeilen = open(WORKFLOW, encoding="utf-8").read().split("\n")
    i = zeilen.index(SCHRITT_NAME)
    while zeilen[i].strip() != "run: |":
        i += 1
    i += 1
    block = []
    while i < len(zeilen) and (zeilen[i].startswith(" " * 10) or not zeilen[i].strip()):
        block.append(zeilen[i][10:])
        i += 1
    return "\n".join(block)


# Attrappe fuer ssh. Spielt drei Verhalten, umgeschaltet ueber STUB_MODUS:
#   drossel  — sshd wirft VOR der Anmeldung weg: -E-Datei beschrieben, Ausgang 255
#   muell    — Verbindung steht, aber das Buendel ist gerade im Umschwenk-Fenster
#              (<50 ms): kein lesbarer Commit, Ausgang 0, -E-Datei LEER
#   gut      — richtige Messung
# STUB_FEHLVERSUCHE sagt, wie viele der ersten Aufrufe misslingen; danach `gut`.
STUB_SSH = r"""#!/bin/sh
n=$(( $(cat "$STUB_ZAEHLER" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$STUB_ZAEHLER"
elog=""; prev=""
for a in "$@"; do
  [ "$prev" = "-E" ] && elog="$a"
  prev="$a"
done
modus="gut"
if [ "$n" -le "$STUB_FEHLVERSUCHE" ]; then
  modus="$STUB_MODUS"
  # "gemischt": erst die Drossel, danach ein anderer Fehler — dann darf die
  # Meldung die Drossel NICHT beim Namen nennen.
  if [ "$modus" = "gemischt" ]; then
    if [ "$n" = "1" ]; then modus="drossel"; else modus="muell"; fi
  fi
fi
case "$modus" in
  drossel)
    [ -n "$elog" ] && {
      echo "kex_exchange_identification: read: Connection reset by peer" > "$elog"
      echo "Connection reset by 46.225.115.51 port 1612" >> "$elog"
    }
    exit 255 ;;
  muell)
    echo "frontend app unbekannt"
    echo "frontend dev unbekannt"
    exit 0 ;;
  *)
    echo "frontend app aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    echo "frontend dev aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
    echo "signaling aregoland-signaling server.js bbbbbbbb"
    exit 0 ;;
esac
"""

# Attrappe fuer sleep: schreibt die GEWUENSCHTE Wartezeit mit und wartet selbst
# nicht. Die Pausen-Treppe ist damit pruefbar, ohne sie abzusitzen.
STUB_SLEEP = r"""#!/bin/sh
echo "$1" >> "$STUB_PAUSEN"
exit 0
"""

# Attrappe fuer `date +%s`: eine gestellte Uhr, die bei jedem Blick um
# STUB_TAKT Sekunden weiterspringt.
#
# Sie ist der Grund, warum dieser Abschnitt das ECHTE Fenster von 360 s pruefen
# kann und trotzdem in Sekundenbruchteilen durchlaeuft — abgesessen wird nichts.
# Zwei Fliegen: (a) im Workflow bleibt keine Test-Naht stehen, an der jemand das
# Fenster im Betrieb kleiner drehen koennte; (b) der Test wird deterministisch.
# Vorher lief er ueber ein verkuerztes Fenster gegen die echte Uhr und zeigte in
# 1 von 30 Laeufen falsch rot: `date +%s` zaehlt in ganzen Sekunden, ein Fenster
# von 1 s ist darum in Wirklichkeit irgendetwas zwischen fast 0 und 1 s.
# Attrappe fuer ssh-keyscan: die ersten STUB_KEYSCAN_FEHL Aufrufe bleiben leer
# (App-Server startet gerade neu, sshd hoert noch nicht), danach ein Host-Key.
STUB_KEYSCAN = r"""#!/bin/sh
n=$(( $(cat "$STUB_KEYSCAN_ZAEHLER" 2>/dev/null || echo 0) + 1 ))
echo "$n" > "$STUB_KEYSCAN_ZAEHLER"
[ "$n" -le "${STUB_KEYSCAN_FEHL:-0}" ] && exit 1
echo "[attrappe]:1612 ssh-ed25519 AAAAattrappe"
exit 0
"""

STUB_DATE = r"""#!/bin/sh
jetzt=$(cat "$STUB_UHR" 2>/dev/null || echo 1000000)
echo "$jetzt"
echo "$(( jetzt + ${STUB_TAKT:-5} ))" > "$STUB_UHR"
"""


def fahre(fehlversuche, modus="drossel", takt="20", keyscan_fehl=0):
    """Den Block gegen die Attrappen fahren.

    Gibt (ausgang, ausgabe, ssh_aufrufe, gewuenschte_pausen, diagnose) zurueck;
    `fahre.keyscans` haelt danach, wie oft ssh-keyscan gerufen wurde.
    Die /tmp-Pfade werden in ein Wegwerf-Verzeichnis umgebogen — sonst
    schriebe der Test in dieselben Dateien wie ein echter Lauf.

    Gefahren wird gegen das AUSGELIEFERTE Fenster (360 s) — nur die Uhr ist
    gestellt. `takt` sagt, um wie viele Sekunden sie bei jedem Blick
    weiterspringt; der Block schaut zweimal je Runde hin, eine Runde kostet die
    gestellte Uhr also 40 s. Ein 360-s-Fenster sind damit rund neun Runden —
    genug, um "mehr als die frueheren drei Versuche" zu belegen, und wenig
    genug, dass der ganze Abschnitt weit unter einer Sekunde bleibt.
    """
    with tempfile.TemporaryDirectory() as ordner:
        code = mess_block()
        code = re.sub(r"\$\{\{[^}]*\}\}", "attrappe", code, count=1)
        code = re.sub(r"\$\{\{[^}]*\}\}", "attrappe.invalid", code, count=1)
        code = code.replace("/tmp/", ordner + "/")
        os.mkdir(os.path.join(ordner, ".ssh"))
        for name, inhalt in (("ssh", STUB_SSH), ("sleep", STUB_SLEEP), ("date", STUB_DATE),
                             ("ssh-keyscan", STUB_KEYSCAN)):
            pfad = os.path.join(ordner, name)
            with open(pfad, "w", encoding="utf-8") as f:
                f.write(inhalt)
            os.chmod(pfad, 0o755)
        umgebung = dict(
            os.environ,
            PATH=ordner + os.pathsep + os.environ["PATH"],
            # ~/.ssh/known_hosts gehoert dem Test, nicht dem, der ihn startet.
            HOME=ordner,
            STUB_KEYSCAN_ZAEHLER=os.path.join(ordner, "keyscans"),
            STUB_KEYSCAN_FEHL=str(keyscan_fehl),
            STUB_UHR=os.path.join(ordner, "uhr"),
            STUB_TAKT=takt,
            STUB_ZAEHLER=os.path.join(ordner, "zaehler"),
            STUB_PAUSEN=os.path.join(ordner, "pausen"),
            STUB_FEHLVERSUCHE=str(fehlversuche),
            STUB_MODUS=modus,
        )
        try:
            fertig = subprocess.run(["bash", "-c", code], cwd=WURZEL, env=umgebung,
                                    capture_output=True, text=True, timeout=60)
        except subprocess.TimeoutExpired:
            # Ein Mess-Block, der nicht von selbst aufgibt, ist genau der
            # Haenger, den der Waechter finden soll — er belegt den einzigen
            # Runner-Platz. Hier wird daraus ein sauberes Rot statt eines
            # Rueckverfolgungs-Auszugs.
            class _Haenger:
                returncode, stdout, stderr = 124, "", "ZEITUEBERSCHREITUNG"
            fertig = _Haenger()

        def lies(name, standard=""):
            try:
                with open(os.path.join(ordner, name), encoding="utf-8") as f:
                    return f.read()
            except OSError:
                return standard

        aufrufe = int(lies("zaehler", "0").strip() or 0)
        fahre.keyscans = int(lies("keyscans", "0").strip() or 0)
        pausen = [z for z in lies("pausen").split("\n") if z]
        return (fertig.returncode, fertig.stdout + fertig.stderr,
                aufrufe, pausen, lies("waechter-diagnose.txt", None))


try:
    mess_block()
    block_da = True
except (ValueError, IndexError, OSError) as e:
    block_da = False
    pruefe("Mess-Block laesst sich aus dem Workflow loesen (sonst prueft dieser "
           "Test nichts mehr): %s" % e, False)

if block_da:
    # 1) Der Regelfall darf nicht teurer werden: ein Griff, keine Pause.
    rc, ausgabe, aufrufe, pausen, diagnose = fahre(0)
    pruefe("Messung beim ersten Griff → Ausgang 0, genau EIN ssh, keine Pause",
           rc == 0 and aufrufe == 1 and pausen == [])
    pruefe("geglueckte Messung schreibt keine Ursachen-Zeile",
           diagnose is None)
    pruefe("Regelfall holt den Host-Key genau EINMAL", fahre.keyscans == 1)

    # 1b) Fehler #130: geplanter Neustart des App-Servers (29 s, sshd hoert noch
    #     nicht). Der Host-Key wurde frueher VOR dem Fenster in ~25 s geholt —
    #     der Waechter brach ab, bevor das Fenster drankam. Jetzt liegt der
    #     Host-Key im Fenster: drei leere Scans, dann Messung.
    rc, ausgabe, aufrufe, pausen, diagnose = fahre(0, keyscan_fehl=3)
    pruefe("Neustart: drei leere Host-Key-Scans, dann Erfolg → Ausgang 0, kein Ticket",
           rc == 0 and diagnose is None and aufrufe == 1 and fahre.keyscans == 4)
    pruefe("Neustart: zwischen den Scans dieselbe Pausen-Treppe (20/30/40)",
           pausen == ["20", "30", "40"])
    # Einmal geholt, wird er nicht bei jedem Mess-Versuch neu geholt.
    rc, ausgabe, aufrufe, pausen, diagnose = fahre(2, keyscan_fehl=1)
    pruefe("Host-Key einmal geholt → bei Drossel-Wiederholungen kein neuer Scan",
           rc == 0 and aufrufe == 3 and fahre.keyscans == 2)
    # Bleibt der Host-Key das ganze Fenster aus: Aufgabe am Fenster-Ende, der
    # Grund steht in der Meldung (P14) — und die Drossel wird NICHT behauptet.
    rc, ausgabe, aufrufe, pausen, diagnose = fahre(0, keyscan_fehl=10 ** 6)
    pruefe("Host-Key dauerhaft aus → Ausgang 1 am Fenster-Ende, ssh nie gerufen",
           rc == 1 and aufrufe == 0 and fahre.keyscans > 3)
    pruefe("P14: Meldung nennt den fehlenden Host-Key, nicht die Drossel",
           diagnose is not None and "host key" in diagnose
           and "before authentication" not in diagnose)
    # Host-Key einmal leer, danach Dauer-Drossel: weder "nur Host-Key" noch
    # "nur Drossel" — keine Behauptung.
    rc, ausgabe, aufrufe, pausen, diagnose = fahre(10 ** 6, keyscan_fehl=1)
    pruefe("leerer Scan UND Drossel → keine Ursachen-Behauptung",
           rc == 1 and diagnose is None)

    # 2) DIE Regression aus Lauf 3182: fuenf Fehlversuche in Folge. Mit den
    #    frueheren drei Versuchen war hier Schluss — und aus einem 40-Sekunden-
    #    Zucker wurde ein Ticket, das den Waechter stilllegte.
    rc, ausgabe, aufrufe, pausen, diagnose = fahre(5)
    pruefe("fuenf Drossel-Abweisungen, dann Erfolg → Ausgang 0 (mit drei "
           "Versuchen war das ein Fehlalarm)",
           rc == 0 and aufrufe == 6)
    pruefe("kein Fehlalarm-Ticket nach spaetem Erfolg", diagnose is None)

    # 3) Die Pausen steigen und decken zusammen mehr ab als die laengste
    #    gemessene Episode (66 s) — und sie sind nicht kuerzer, denn jeder
    #    eigene Versuch zaehlt drueben in den MaxStartups-Zaehler.
    pruefe("Pausen-Treppe 20/30/40/45/45 (Deckel bei 45)",
           pausen == ["20", "30", "40", "45", "45"])
    pruefe("die ersten vier Pausen ueberdauern die laengste Episode (66 s)",
           sum(int(p) for p in pausen[:4]) > 66)

    # 4) Haelt die Drossel wirklich an, gibt der Waechter am Fenster-Ende auf —
    #    er haengt nicht bis in die Job-Schranke, sonst waere er selbst der
    #    Haenger, den er finden soll.
    rc, ausgabe, aufrufe, pausen, diagnose = fahre(10 ** 6)
    pruefe("Dauer-Drossel → Ausgang 1 am Fenster-Ende (kein Haenger)", rc == 1)
    pruefe("Dauer-Drossel → deutlich mehr als die frueheren drei Versuche",
           aufrufe > 3)
    # Zwei Haelften: die Meldung sagt WAS war (vor der Anmeldung abgewiesen) und
    # WO man nachsieht. Der Hinweis auf die SSH-Sperre ist seit dem 25.08.2026
    # der erste sinnvolle Griff — bis dahin war die Drossel Dauerzustand, seither
    # heisst dasselbe Muster eher "die Sperre steht nicht mehr".
    pruefe("P14: die Meldung nennt den Grund beim Namen",
           diagnose is not None and "before authentication" in diagnose)
    pruefe("P14: und wo man nachsieht (SSH-Sperre auf dem App-Server)",
           diagnose is not None and "aregoland-ssh" in diagnose)

    # 5) Und sie nennt ihn NUR, wenn er stimmt. Ein anderer Dauerfehler darf
    #    nicht dem Flood angehaengt werden — sonst sucht der naechste Leser an
    #    der falschen Stelle (A17: ableiten ja, raten nie).
    rc, ausgabe, aufrufe, pausen, diagnose = fahre(10 ** 6, modus="muell")
    pruefe("unlesbares Buendel (kein SSH-Fehler) → Ausgang 1, aber KEINE "
           "Drossel-Behauptung", rc == 1 and diagnose is None)

    # 6) Auch gemischt nicht: eine Drossel plus ein anderer Fehler ist kein
    #    "war alles die Drossel".
    rc, ausgabe, aufrufe, pausen, diagnose = fahre(10 ** 6, modus="gemischt")
    pruefe("Drossel UND anderer Fehler → keine Drossel-Behauptung",
           rc == 1 and diagnose is None)

# ── Kein Rueckstands-Ticket mehr (2459a) ────────────────────────────────────
# Den Rueckstand meldet seit 2459a EIN Melder: der Auslieferungs-Blick in CC
# (server/deliveryWatch.ts, kz-Repo). Kaeme hier wieder ein Ticket „The state of
# main is not delivered" heraus, meldeten zwei Melder denselben Stillstand —
# genau der Zustand, den 2459a beendet (Audit 2456b, B7). Gefahren wird main()
# mit einem Rueckstand weit ueber jeder Schwelle: es darf nichts schreiben.
print()
print("Kein Rueckstands-Ticket (der Melder sitzt in CC, 2459a):")

BLOB = "9" * 40
TIP_ROT = "4" * 40
GELIEFERT_ROT = "5" * 40


# Lauf-ID (`github.run_id`, `/actions/runs`) und Lauf-Nummer (`run_number` der
# Jobs in `/actions/tasks`) sind in Forgejo zweierlei (2462). Die Attrappen
# halten sie darum auseinander: Nummer = ID + VERSATZ.
VERSATZ = 1000
EINZEL_LAUF = re.compile(r"/actions/runs/(\d+)$")


def einzel_lauf(url):
    """Antwort auf `/actions/runs/<id>` — oder None, wenn url das nicht ist."""
    treffer = EINZEL_LAUF.search(url)
    if not treffer:
        return None
    n = int(treffer.group(1))
    return 200, json.dumps({"id": n, "index_in_repo": n + VERSATZ})


def lauf(lauf_id, zustand, sha="a" * 40, started=None):
    return {"id": lauf_id, "workflow_id": "deploy.yml", "commit_sha": sha,
            "status": zustand, "started": started or "1970-01-01T00:00:00Z"}


UEBERHOLT = {"outdated": "success", "core-flows-gate": "skipped",
             "deploy": "skipped", "deploy-manual": "skipped"}


def rueckstand_lauf():
    def falsches_request(methode, url, token, payload=None):
        if methode == "POST":
            return 201, "{}"
        if "/branches/" in url:
            return 200, '{"commit": {"id": "%s"}}' % TIP_ROT
        if "/commits?" in url:
            return 200, json.dumps([
                {"sha": TIP_ROT, "created": (w.jetzt() - datetime.timedelta(hours=9)).isoformat(),
                 "files": [{"filename": "src/app/App.tsx"}]},
                {"sha": GELIEFERT_ROT, "created": (w.jetzt() - datetime.timedelta(hours=10)).isoformat(),
                 "files": [{"filename": "src/app/App.tsx"}]}])
        if "/actions/runs" in url or "/actions/tasks" in url:
            return 200, '{"workflow_runs": []}'
        return 200, "[]"

    pfad = messung("frontend app %s\nfrontend dev %s\n"
                   "signaling aregoland-signaling server.js %s\n" % (GELIEFERT_ROT, GELIEFERT_ROT, BLOB))
    ziele = [messung(""), messung("")]
    for d in ziele:
        os.remove(d)
    melden.request = falsches_request
    alte_argv = sys.argv
    try:
        sys.argv = ["deploy-watchdog.py", pfad] + ziele
        rc = w.main()
    finally:
        melden.request = echtes_request
        sys.argv = alte_argv
    return rc, [d for d in ziele if os.path.exists(d)]


rc, geschrieben = rueckstand_lauf()
pruefe("main(): neun Stunden Rueckstand → KEINE Meldung von hier (CC meldet ihn)",
       rc == 0 and geschrieben == [])
pruefe("das Rueckstands-Ticket gibt es im Skript nicht mehr",
       not hasattr(w, "TITEL_STILLSTAND") and not hasattr(w, "an_ursache_haengen"))
pruefe("jede Meldung des Waechters traegt ihre Pruef-Kennung",
       w.ID_UNGEPRUEFT == "deploy-watchdog/coverage" and w.ID_RUECKWAERTS == "deploy-watchdog/jumped-back")

# ── Deckung: lief das Ausgelieferte durch ein gruenes Gate? (1284c) ─────────
print()
print("Deckung (ausgeliefertes Buendel gegen die Jobs seines Laufs):")

GATE_GRUEN = {"outdated": "success", "core-flows-gate": "success",
              "deploy": "success", "deploy-manual": "skipped"}
GATE_ROT = {"outdated": "success", "core-flows-gate": "failure",
            "deploy": "skipped", "deploy-manual": "skipped"}
HAND = {"outdated": "skipped", "core-flows-gate": "skipped",
        "deploy": "skipped", "deploy-manual": "success"}
jobs_d = {50: GATE_GRUEN, 51: GATE_ROT, 52: HAND, 53: UEBERHOLT}.get
nie = lambda: (_ for _ in ()).throw(AssertionError("Commit-Frage ohne Not"))  # noqa: E731

pruefe("Lauf-Nummer da, Gate gruen → gedeckt, ohne den Commit zu fragen",
       w.deckung_urteil(50, jobs_d, nie)[0] == "gedeckt")
pruefe("Hand-Weg deploy-manual → erkannt, nicht als ungeprueft",
       w.deckung_urteil(52, jobs_d, nie)[0] == "hand")
pruefe("Gate des bauenden Laufs rot → ungeprueft",
       w.deckung_urteil(51, jobs_d, nie)[0] == "ungeprueft")
pruefe("Gate des bauenden Laufs uebersprungen → ungeprueft",
       w.deckung_urteil(53, jobs_d, nie)[0] == "ungeprueft")
pruefe("Jobs des Laufs nicht lesbar → unbekannt, nichts behauptet",
       w.deckung_urteil(99, jobs_d, nie)[0] == "unbekannt")
pruefe("keine Nummer, Lauf auf dem Commit mit gruenem Gate → gedeckt (Uebergang)",
       w.deckung_urteil(None, jobs_d, lambda: [lauf(51, "failure"), lauf(50, "success")])[0]
       == "gedeckt")
pruefe("keine Nummer, Laeufe auf dem Commit, keiner mit gruenem Gate → ungeprueft",
       w.deckung_urteil(None, jobs_d, lambda: [lauf(51, "failure"), lauf(53, "success")])[0]
       == "ungeprueft")
pruefe("keine Nummer, kein Lauf im Fenster → unbekannt (Uebergang, nicht melden)",
       w.deckung_urteil(None, jobs_d, lambda: [])[0] == "unbekannt")
pruefe("keine Nummer, Lauf-Liste nicht lesbar → unbekannt",
       w.deckung_urteil(None, jobs_d, lambda: None)[0] == "unbekannt")

ts = w.laeufe_lesen(messung("frontend app %s\nfrontend-lauf app 5380\n"
                            "frontend-lauf dev unbekannt\n" % ("a" * 40)))
pruefe("frontend-lauf-Zeilen werden gelesen, 'unbekannt' wird None",
       ts == {"app": 5380, "dev": None})
pruefe("Messung ohne frontend-lauf-Zeilen bleibt lesbar (aelterer Server)",
       w.laeufe_lesen(messung("frontend app %s\n" % ("a" * 40))) == {})

# Die Namen, an denen das Urteil haengt, stehen wirklich dort, wo sie geschrieben
# werden. Benennt jemand den Job um oder laesst die Datei weg, schweigt die
# Gegenprobe sonst still ("unbekannt") oder meldet jeden Hand-Deploy.
with open(os.path.join(WURZEL, ".forgejo", "workflows", "deploy.yml"), encoding="utf-8") as f:
    deploy_yml = f.read()
with open(os.path.join(WURZEL, ".forgejo", "scripts", "deploy-watchdog-measure.sh"),
          encoding="utf-8") as f:
    mess_sh = f.read()
pruefe("Job-Namen des Urteils stehen als Jobs in deploy.yml",
       re.search(r"^  %s:$" % re.escape(w.JOB_GATE), deploy_yml, re.M) is not None
       and re.search(r"^  %s:$" % re.escape(w.JOB_HAND), deploy_yml, re.M) is not None)
# 2716c: deploy.yml baut nur noch live (dist-app); dev kommt ueber den neuen Weg.
pruefe("beide Bau-Wege in deploy.yml schreiben build-run.txt mit der Lauf-Nummer",
       deploy_yml.count('echo "${{ github.run_id }}" > "dist-app/build-run.txt"') == 2)
pruefe("die Messung liest build-run.txt und gibt frontend-lauf aus",
       "build-run.txt" in mess_sh and "frontend-lauf $ziel" in mess_sh)
# S8: die Lauf-Nummer darf nicht ins OTA-Buendel geraten — sie wird erst NACH
# restart-frontend.sh geschrieben, das das Buendel schnuert.
bau = deploy_yml[deploy_yml.index("./restart-frontend.sh prod --build-only"):]
pruefe("build-run.txt entsteht erst nach dem Bau (nicht im nachbaubaren Buendel)",
       bau.index("build-run.txt") < bau.index("tar -czf /tmp/aregoland-dist.tgz"))
# 2465: Ausgang 90 (OTA-Buendel/SHA256SUMS unsigniert) heisst auf BEIDEN Wegen:
# nicht ausliefern (S7, S8, S12). Das Skript selbst haelt vor dem Einschwenken an
# (tests/unsigned-delivery-selftest.sh); hier steht, dass die Aufrufer ein
# unsigniertes Buendel weder uebertragen noch als ausgeliefert beschriften.
bau_schritt = bau[:bau.index("- name: Transfer the bundle to the app server")]
nach_90 = bau_schritt[bau_schritt.index("if [ $rc -eq 90 ]; then"):]
pruefe("Push-Weg: Ausgang 90 endet den Bau-Block vor Lauf-Nummer und Archiv",
       "exit 90" in nach_90[:nach_90.index("fi")]
       and bau_schritt.index("if [ $rc -eq 90 ]; then") < bau_schritt.index("build-run.txt")
       and bau_schritt.index("if [ $rc -eq 90 ]; then") < bau_schritt.index("tar -czf /tmp/aregoland-dist.tgz"))
bau_ganz = deploy_yml[deploy_yml.index("- name: Build both frontends on the build server"):
                      deploy_yml.index("- name: Transfer the bundle to the app server")]
pruefe("Push-Weg: ein altes Archiv wird vor dem Bau weggeraeumt",
       "rm -f /tmp/aregoland-dist.tgz" in bau_ganz
       and bau_ganz.index("rm -f /tmp/aregoland-dist.tgz") < bau_ganz.index("./restart-frontend.sh prod --build-only"))
pruefe("Push-Weg: der Schritt meldet 90 als Ausgabe ota_unsigniert",
       'echo "ota_unsigniert=1" >> "$GITHUB_OUTPUT"' in bau_schritt)
for schritt in ("Transfer the bundle to the app server", "Publish on the app server"):
    kopf = bau[bau.index("- name: " + schritt):]
    kopf = kopf[:kopf.index("run: |")]
    pruefe("Push-Weg: '%s' laeuft nicht bei unsigniertem Bau" % schritt,
           "steps.bauen.outputs.ota_unsigniert != '1'" in kopf)
pruefe("Push-Weg: der Schritt `ota` meldet unsigniert und endet rot",
       "if: steps.bauen.outputs.ota_unsigniert == '1'" in bau)
hand = deploy_yml[deploy_yml.index("./restart-frontend.sh prod ||"):]
pruefe("auch der Hand-Weg schreibt sie erst nach restart-frontend.sh",
       "build-run.txt" in hand[:hand.index("restart-signaling.sh all")])
# 2465: nach Ausgang 90 hat der Hand-Weg NICHT ausgeliefert — dist-* gehoeren
# einem frueheren Lauf und bekommen keine Lauf-Nummer dieses Laufs.
hand_vor_signaling = hand[:hand.index("restart-signaling.sh all")]
pruefe("Hand-Weg: build-run.txt nur, wenn nicht unsigniert",
       re.search(r'if \[ \$ota_unsigniert -eq 0 \]; then\s+'
                 r'echo "\$\{\{ github\.run_id \}\}" > "dist-app/build-run\.txt"',
                 hand_vor_signaling) is not None)


def deckung_lauf(mess_extra, tasks, laeufe_liste, commit_alt_h=3, unter_nummer=None,
                 lauf_lesbar=True):
    """tasks: {Lauf-ID: Jobs} — sie stehen unter der Nummer ID + VERSATZ.
    unter_nummer: {Lauf-Nummer: Jobs}, roh, fuer die Verwechslungs-Probe."""
    unter_nummer = unter_nummer or {}

    def falsches_request(methode, url, token, payload=None):
        if methode == "POST":
            return 201, "{}"
        if "/branches/" in url:
            return 200, '{"commit": {"id": "%s"}}' % GELIEFERT_ROT
        if "/commits?" in url:
            return 200, json.dumps([{"sha": GELIEFERT_ROT, "created": (
                w.jetzt() - datetime.timedelta(hours=commit_alt_h)).isoformat(),
                "files": [{"filename": "src/app/App.tsx"}]}])
        if "/contents/signaling-server" in url:
            return 200, '[{"name": "server.js", "type": "file", "sha": "%s"}]' % BLOB
        if einzel_lauf(url):
            return einzel_lauf(url) if lauf_lesbar else (404, None)
        if "/actions/runs" in url:
            return 200, json.dumps({"workflow_runs": laeufe_liste})
        if "/actions/tasks" in url:
            return 200, json.dumps({"workflow_runs": [
                {"run_number": r + VERSATZ, "name": n, "status": st}
                for r, jobs in tasks.items() for n, st in jobs.items()] + [
                {"run_number": r, "name": n, "status": st}
                for r, jobs in unter_nummer.items() for n, st in jobs.items()]})
        return 200, "[]"

    pfad = messung("frontend app %s\nfrontend dev %s\n%s"
                   "signaling aregoland-signaling server.js %s\n"
                   % (GELIEFERT_ROT, GELIEFERT_ROT, mess_extra, BLOB))
    gate_ziel = messung("")
    os.remove(gate_ziel)
    melden.request = falsches_request
    alte_argv = sys.argv
    try:
        sys.argv = ["deploy-watchdog.py", pfad, gate_ziel]
        rc = w.main()
    finally:
        melden.request = echtes_request
        sys.argv = alte_argv
    inhalt = None
    if os.path.exists(gate_ziel):
        with open(gate_ziel, encoding="utf-8") as f:
            inhalt = json.load(f)
    return rc, inhalt


MIT_NUMMER = "frontend-lauf app 60\nfrontend-lauf dev 60\n"
rc, meldung = deckung_lauf(MIT_NUMMER, {60: GATE_GRUEN}, [])
pruefe("main(): gedecktes Buendel → keine Meldung", rc == 0 and meldung is None)
rc, meldung = deckung_lauf(MIT_NUMMER, {60: HAND}, [])
pruefe("main(): Hand-Weg → keine Meldung", rc == 0 and meldung is None)
rc, meldung = deckung_lauf(MIT_NUMMER, {60: GATE_ROT}, [])
pruefe("main(): Gate des bauenden Laufs rot → Meldung mit eigenem Titel",
       rc == 0 and meldung is not None and meldung["title"] == w.TITEL_UNGEPRUEFT)
pruefe("die Meldung nennt Kanaele, Commit und Lauf",
       meldung and "`app + dev`" in meldung["body"] and GELIEFERT_ROT[:12] in meldung["body"]
       and "`60`" in meldung["body"])
# 2490: ohne `**Cause:**`-Zeile zaehlte jede Meldung unter „nicht ablesbar".
befund = melden.befund_mit_schluesseln(
    melden.rote_pruefungen(meldung["body"], meldung["title"], meldung["id"]),
    meldung["title"], meldung["id"]) if meldung else {}
pruefe("der Leser nennt die rote Pruefung der Meldung (nicht „nicht ablesbar“)",
       befund.get("lesbar") is True
       and befund["pruefungen"][0]["pruefung"] == w.ID_UNGEPRUEFT
       and "whose gate" in (befund["pruefungen"][0]["zusicherung"] or ""))
pruefe("ihr Zaehl-Schluessel traegt weder Commit noch Laufnummer",
       befund.get("pruefungen") and GELIEFERT_ROT[:8] not in befund["pruefungen"][0]["schluessel"]
       and "60" not in befund["pruefungen"][0]["schluessel"])
rc, meldung = deckung_lauf(MIT_NUMMER, {60: GATE_ROT}, [], commit_alt_h=0.5)
pruefe("main(): unter der Schwelle → keine Meldung", rc == 0 and meldung is None)
rc, meldung = deckung_lauf("", {70: UEBERHOLT},
                           [lauf(70, "success", sha=GELIEFERT_ROT)])
pruefe("main(): keine Nummer, einziger Lauf auf dem Commit hat kein gruenes Gate → Meldung",
       meldung is not None)
rc, meldung = deckung_lauf("", {}, [])
pruefe("main(): keine Nummer, kein Lauf bekannt → keine Meldung (Uebergang)",
       rc == 0 and meldung is None)
# 2462: build-run.txt traegt die Lauf-ID; unter derselben Zahl als Lauf-NUMMER
# steht ein fremder Lauf ohne Gate. Gelesen werden muessen die Jobs des Laufs.
rc, meldung = deckung_lauf(MIT_NUMMER, {60: GATE_GRUEN}, [],
                           unter_nummer={60: {"waechter": "success"}})
pruefe("main(): Lauf-ID ≠ Lauf-Nummer, Gate des bauenden Laufs gruen → keine Meldung",
       rc == 0 and meldung is None)
rc, meldung = deckung_lauf(MIT_NUMMER, {60: GATE_ROT}, [],
                           unter_nummer={60: GATE_GRUEN})
pruefe("GEGENRICHTUNG: Gate des bauenden Laufs rot, fremder Lauf unter seiner ID gruen → Meldung",
       rc == 0 and meldung is not None and meldung["title"] == w.TITEL_UNGEPRUEFT)
rc, meldung = deckung_lauf(MIT_NUMMER, {60: GATE_ROT}, [], lauf_lesbar=False,
                           unter_nummer={60: GATE_ROT})
pruefe("Lauf-ID nicht in eine Nummer uebersetzbar → keine Meldung (nichts behauptet)",
       rc == 0 and meldung is None)

# ── Zeuge: geht der ausgelieferte Stand nur vorwaerts? (1284k) ─────────────
# Karte 0.19 sichert zu, dass ein spaeterer Lauf nie einen aelteren Stand
# ausliefert. Der Zeuge misst das; gemessen wird hier, dass er in BEIDE
# Richtungen richtig urteilt — und vor allem, dass er schweigt, wo er nichts
# weiss. Eine falsche Rueckwaerts-Meldung waere schlimmer als keine: sie
# behauptet einen Bruch der Zusicherung.
print()
print("Richtung des ausgelieferten Standes:")

# Commit-Liste wie von der API: juengster zuerst.
R_NEU, R_MITTE, R_ALT = "1" * 40, "2" * 40, "3" * 40
r_liste = [commit(R_NEU, 10, ["src/app/App.tsx"]),
           commit(R_MITTE, 60, ["src/app/App.tsx"]),
           commit(R_ALT, 120, ["src/app/App.tsx"])]

pruefe("vorwaerts (neuer Stand juenger als der davor) → kein Befund",
       w.rueckwaerts_pruefen(r_liste, {"app": R_NEU, "dev": R_NEU},
                             {"app": R_MITTE, "dev": R_MITTE}) == [])
befunde = w.rueckwaerts_pruefen(r_liste, {"app": R_ALT, "dev": R_ALT},
                                {"app": R_NEU, "dev": R_NEU})
pruefe("RUECKWAERTS (aelterer Stand ausgeliefert) → ein Befund, app und dev gebuendelt",
       len(befunde) == 1 and befunde[0][0] == ["app", "dev"] and befunde[0][3] == 2)
pruefe("erste Auslieferung (kein voriger Stand) → KEIN Befund",
       w.rueckwaerts_pruefen(r_liste, {"app": R_NEU}, {"app": None}) == []
       and w.rueckwaerts_pruefen(r_liste, {"app": R_NEU}, {}) == [])
pruefe("derselbe Stand noch einmal ausgeliefert → kein Befund",
       w.rueckwaerts_pruefen(r_liste, {"app": R_NEU}, {"app": R_NEU}) == [])
pruefe("voriger Stand nicht im Fenster von main → kein Urteil",
       w.rueckwaerts_pruefen(r_liste, {"app": R_ALT}, {"app": "9" * 40}) == [])
pruefe("ausgelieferter Stand nicht im Fenster → kein Urteil",
       w.rueckwaerts_pruefen(r_liste, {"app": "9" * 40}, {"app": R_NEU}) == [])
pruefe("Kanal nicht lesbar → kein Urteil",
       w.rueckwaerts_pruefen(r_liste, {"app": None}, {"app": R_NEU}) == [])
befunde = w.rueckwaerts_pruefen(r_liste, {"app": R_ALT, "dev": R_NEU},
                                {"app": R_NEU, "dev": R_MITTE})
pruefe("nur ein Kanal zurueck → nur dieser eine Befund",
       len(befunde) == 1 and befunde[0][0] == ["app"])

text = w.rueckwaerts_text(befunde, r_liste)
pruefe("die Meldung nennt beide Staende und den Abstand",
       R_ALT[:12] in text and R_NEU[:12] in text and "2 commits" in text)
pruefe("die Meldung rollt nichts zurueck, sie misst",
       "nothing** is rolled back automatically" in text)
befund = melden.rote_pruefungen(text, w.TITEL_RUECKWAERTS, w.ID_RUECKWAERTS)
pruefe("der Leser nennt die rote Pruefung der Rueckwaerts-Meldung (2490)",
       befund["lesbar"] and befund["pruefungen"][0]["pruefung"] == w.ID_RUECKWAERTS
       and "2 commits back" in (befund["pruefungen"][0]["zusicherung"] or ""))

pruefe("frontend-vorher-Zeilen werden gelesen, 'unbekannt' wird None",
       w.vorherige_lesen(messung("frontend-vorher app %s\nfrontend-vorher dev unbekannt\n"
                                 % R_NEU)) == {"app": R_NEU, "dev": None})
pruefe("Messung ohne frontend-vorher-Zeilen bleibt lesbar (aelterer App-Server)",
       w.vorherige_lesen(messung("frontend app %s\n" % R_NEU)) == {})

# Der vorige Stand kommt aus dem Log, das restart-frontend.sh fortschreibt.
# Benennt jemand dort Ordner oder Datei um, misst der Zeuge still nichts mehr.
with open(os.path.join(WURZEL, "restart-frontend.sh"), encoding="utf-8") as f:
    rf = f.read()
pruefe("das Known-Commits-Log heisst in restart-frontend.sh so, wie die Messung es sucht",
       'signaling_data="$SCRIPT_DIR/signaling-server/data"' in rf
       and 'known-commits-$signaling_id.log' in rf
       and 'app) signaling_id="prod"' in rf)
pruefe("die Messung liest genau dieses Log und gibt frontend-vorher aus",
       "known-commits-prod.log" in mess_sh and "frontend-vorher $ziel" in mess_sh)


def richtungs_lauf(mess_extra, tip=None):
    """main() mit einer Messung, die einen vorigen Stand nennt."""
    tip = tip or GELIEFERT_ROT

    def falsches_request(methode, url, token, payload=None):
        if methode == "POST":
            return 201, "{}"
        if "/branches/" in url:
            return 200, '{"commit": {"id": "%s"}}' % TIP_ROT
        if "/commits?" in url:
            return 200, json.dumps([
                {"sha": TIP_ROT, "created": w.jetzt().isoformat(),
                 "files": [{"filename": "src/app/App.tsx"}]},
                {"sha": GELIEFERT_ROT, "created": (
                    w.jetzt() - datetime.timedelta(hours=1)).isoformat(),
                 "files": [{"filename": "src/app/App.tsx"}]}])
        if "/contents/signaling-server" in url:
            return 200, '[{"name": "server.js", "type": "file", "sha": "%s"}]' % BLOB
        if "/actions/runs" in url or "/actions/tasks" in url:
            return 200, '{"workflow_runs": []}'
        return 200, "[]"

    pfad = messung("frontend app %s\nfrontend dev %s\n%s"
                   "signaling aregoland-signaling server.js %s\n"
                   % (tip, tip, mess_extra, BLOB))
    gate_ziel, rueck_ziel = messung(""), messung("")
    for d in (gate_ziel, rueck_ziel):
        os.remove(d)
    melden.request = falsches_request
    alte_argv = sys.argv
    try:
        sys.argv = ["deploy-watchdog.py", pfad, gate_ziel, rueck_ziel]
        rc = w.main()
    finally:
        melden.request = echtes_request
        sys.argv = alte_argv
    inhalt = None
    if os.path.exists(rueck_ziel):
        with open(rueck_ziel, encoding="utf-8") as f:
            inhalt = json.load(f)
    return rc, inhalt


rc, meldung = richtungs_lauf("frontend-vorher app %s\nfrontend-vorher dev %s\n"
                             % (TIP_ROT, TIP_ROT), tip=GELIEFERT_ROT)
pruefe("main(): ausgeliefert ist der aeltere von beiden → Meldung mit eigenem Titel",
       rc == 0 and meldung is not None and meldung["title"] == w.TITEL_RUECKWAERTS)
rc, meldung = richtungs_lauf("frontend-vorher app %s\nfrontend-vorher dev %s\n"
                             % (GELIEFERT_ROT, GELIEFERT_ROT), tip=TIP_ROT)
pruefe("main(): vorwaerts → keine Meldung", rc == 0 and meldung is None)
rc, meldung = richtungs_lauf("")
pruefe("main(): Messung ohne vorigen Stand → keine Meldung", rc == 0 and meldung is None)

# 2489: /tmp ueberlebt den Job (Runner im Host-Modus). Eine Meldungs-Datei aus
# einem frueheren Lauf muss weg sein, bevor die Skripte laufen — sonst schickt
# der Schritt einen alten Befund, obwohl der Lauf selbst `covered` misst.
text = open(WORKFLOW, encoding="utf-8").read()
erster_aufruf = text.find("python3 -B .forgejo/scripts/worktree-foreign.py")
for datei in ("/tmp/issue-arbeitsordner.json", "/tmp/issue-gate.json",
              "/tmp/issue-rueck.json"):
    zeile = next((z for z in text.split("\n")
                  if z.strip().startswith("rm -f") and datei in z.split()), None)
    pruefe("Workflow raeumt %s vor den Skripten weg" % datei,
           zeile is not None and 0 <= text.find(zeile) < erster_aufruf)

print()
if FEHLER:
    print("Deploy-Waechter-Selbsttest ROT — %d Regel(n) verletzt:" % len(FEHLER))
    for f in FEHLER:
        print("   ✗ %s" % f)
    sys.exit(1)
print("Deploy-Waechter-Selbsttest gruen.")
