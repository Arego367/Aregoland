#!/usr/bin/env python3
"""Prueft die Urteils-Regeln des Deploy-Waechters (.forgejo/scripts/deploy-watchdog.py).

Laeuft in Phase 0 des Kern-Ablauf-Gates: reine Rechen-Pruefung mit erfundenen
Commit-Listen, kein Netz, kein Server, kein Browser, Bruchteil einer Sekunde.

Warum ueberhaupt: Der Waechter meldet einen Zustand, den sonst NIEMAND meldet —
einen Live-Stand, der rueckwaerts ging. Verrutscht eine seiner Regeln, schweigt er dort oder meldet ohne Befund, und im Normalfall tut
er nichts, man sieht es ihm also nicht an. Den Rueckstand meldet er seit 2459a
nicht mehr (das tut CC), die Deckung (1284c) seit 2650bz nicht mehr; dass das
so bleibt, halten die Abschnitte dazu fest.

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

def jetzt():
    return datetime.datetime.now(datetime.timezone.utc)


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
    titel = "[Deploy-Failure] The delivered state jumped back"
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


def rueckstand_lauf():
    def falsches_request(methode, url, token, payload=None):
        if methode == "POST":
            return 201, "{}"
        if "/branches/" in url:
            return 200, '{"commit": {"id": "%s"}}' % TIP_ROT
        if "/commits?" in url:
            return 200, json.dumps([
                {"sha": TIP_ROT, "created": (jetzt() - datetime.timedelta(hours=9)).isoformat(),
                 "files": [{"filename": "src/app/App.tsx"}]},
                {"sha": GELIEFERT_ROT, "created": (jetzt() - datetime.timedelta(hours=10)).isoformat(),
                 "files": [{"filename": "src/app/App.tsx"}]}])
        return 200, "[]"

    pfad = messung("frontend app %s\nfrontend dev %s\n"
                   "signaling aregoland-signaling server.js %s\n" % (GELIEFERT_ROT, GELIEFERT_ROT, BLOB))
    ziele = [messung("")]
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
pruefe("die Meldung des Waechters traegt ihre Pruef-Kennung",
       w.ID_RUECKWAERTS == "deploy-watchdog/jumped-back")

# ── Keine Deckung mehr (2650bz) ─────────────────────────────────────────────
# Die Deckung (1284c) beurteilte ein von deploy.yml gebautes Buendel am Gate
# seines Laufs. Seit 2650bz baut kein deploy.yml-Lauf mehr ein Buendel; live
# kommt ueber den Empfaenger (Signatur) mit der gruenen Menge der naechtlichen
# Routine. Kaeme die Pruefung zurueck, urteilte sie ueber Laeufe, die nichts
# mehr bauen.
print()
print("Keine Deckung mehr, die Messung liest den Live-Empfaenger (2650bz):")
pruefe("die Deckungs-Pruefung gibt es im Skript nicht mehr",
       not any(hasattr(w, n) for n in ("deckung_urteil", "deckung_pruefen", "deckung_text",
                                       "TITEL_UNGEPRUEFT", "ID_UNGEPRUEFT", "laeufe_lesen",
                                       "jobs_leser", "stunden_schwelle")))
with open(os.path.join(WURZEL, ".forgejo", "scripts", "deploy-watchdog-measure.sh"),
          encoding="utf-8") as f:
    mess_sh = f.read()
pruefe("die Messung liest den Live-Commit aus dem Empfaenger-Ordner",
       "/srv/aregoland/live/current/build-commit.txt" in mess_sh
       and 'echo "frontend app ' in mess_sh)
pruefe("die Messung liest den vorigen Stand aus dem Log des Empfaengers",
       "/srv/aregoland/live/meta/known-commits-prod.log" in mess_sh
       and 'echo "frontend-vorher app ' in mess_sh)
pruefe("die Messung gibt keine frontend-lauf-Zeile mehr aus",
       "echo \"frontend-lauf" not in mess_sh)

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
                {"sha": TIP_ROT, "created": jetzt().isoformat(),
                 "files": [{"filename": "src/app/App.tsx"}]},
                {"sha": GELIEFERT_ROT, "created": (
                    jetzt() - datetime.timedelta(hours=1)).isoformat(),
                 "files": [{"filename": "src/app/App.tsx"}]}])
        return 200, "[]"

    pfad = messung("frontend app %s\nfrontend dev %s\n%s"
                   "signaling aregoland-signaling server.js %s\n"
                   % (tip, tip, mess_extra, BLOB))
    rueck_ziel = messung("")
    os.remove(rueck_ziel)
    melden.request = falsches_request
    alte_argv = sys.argv
    try:
        sys.argv = ["deploy-watchdog.py", pfad, rueck_ziel]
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
# der Schritt einen alten Befund, obwohl der Lauf selbst nichts mehr findet.
text = open(WORKFLOW, encoding="utf-8").read()
erster_aufruf = text.find("python3 -B .forgejo/scripts/worktree-foreign.py")
for datei in ("/tmp/issue-arbeitsordner.json", "/tmp/issue-rueck.json"):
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
