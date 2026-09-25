#!/usr/bin/env python3
"""Prueft die Urteils-Regeln des Deploy-Waechters (.forgejo/scripts/deploy-watchdog.py).

Laeuft in Phase 0 des Kern-Ablauf-Gates: reine Rechen-Pruefung mit erfundenen
Commit-Listen, kein Netz, kein Server, kein Browser, Bruchteil einer Sekunde.

Warum ueberhaupt: Der Waechter meldet einen Zustand, den sonst NIEMAND meldet.
Verrutscht eine seiner Regeln, faellt das auf zwei Arten auf — beide schlecht:
er schweigt bei echtem Stillstand, oder er meldet an einem betriebsamen
Push-Tag. Beides sieht man ihm im Betrieb nicht an, denn im Normalfall tut er
nichts. Also wird hier geprueft, was er tut, wenn doch.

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


def alter_h(befund):
    return (w.jetzt() - befund["seit"]).total_seconds() / 3600.0


# ── Oberflaeche ──────────────────────────────────────────────────────────────
print("Oberflaeche (ausgeliefertes Buendel gegen main):")

c_neu = commit("a" * 40, 30, ["src/app/App.tsx"])
c_mittel = commit("b" * 40, 200, ["src/app/x.ts", "signaling-server/server.js"])
c_alt = commit("c" * 40, 400, ["src/app/y.ts"])
c_signaling = commit("d" * 40, 300, ["signaling-server/server.js"])
c_skip = commit("e" * 40, 500, ["src/app/z.ts"], "chore: nur Doku [skip ci]")

liste = [c_neu, c_mittel, c_signaling, c_alt, c_skip]

pruefe("ausgeliefert = Spitze → kein Befund",
       w.oberflaeche_pruefen(liste, {"app": "a" * 40, "dev": "a" * 40}) == [])

befunde = w.oberflaeche_pruefen(liste, {"app": "c" * 40, "dev": "c" * 40})
pruefe("zwei Commits offen → genau ein Befund", len(befunde) == 1)
pruefe("app und dev mit gleichem Stand werden gebuendelt",
       befunde and befunde[0]["kanal"] == "app + dev")
pruefe("Alter zaehlt ab dem AELTESTEN offenen Commit (200 min), nicht ab dem juengsten",
       befunde and 3.2 < alter_h(befunde[0]) < 3.4)

befunde = w.oberflaeche_pruefen(liste, {"app": "d" * 40, "dev": "d" * 40})
pruefe("nur ein Signaling-Commit offen → KEIN Befund (der Deploy baut da nicht)",
       [b for b in w.oberflaeche_pruefen([c_signaling, c_alt], {"app": "c" * 40}) if b] == [])
pruefe("offene Mischung mit Oberflaechen-Anteil → Befund", len(befunde) == 1)

nur_skip = w.oberflaeche_pruefen([c_skip, c_alt], {"app": "c" * 40})
pruefe("nur [skip ci] offen → KEIN Befund (der Commit will gar nicht ausgeliefert werden)",
       nur_skip == [])

befunde = w.oberflaeche_pruefen(liste, {"app": "f" * 40, "dev": "f" * 40})
pruefe("ausgelieferter Commit nicht im Fenster → Befund, im_fenster=False",
       len(befunde) == 1 and befunde[0]["im_fenster"] is False)

befunde = w.oberflaeche_pruefen(liste, {"app": "a" * 40, "dev": "c" * 40})
pruefe("app und dev verschieden → zwei getrennte Befunde",
       len(befunde) == 1 and befunde[0]["kanal"] == "dev")

befunde = w.oberflaeche_pruefen(liste, {"app": None, "dev": "c" * 40})
pruefe("ein Kanal nicht lesbar → der andere wird trotzdem geprueft",
       len(befunde) == 1 and befunde[0]["kanal"] == "dev")

ohne_liste = commit("9" * 40, 100, None)
pruefe("Commit ohne Datei-Liste gilt als relevant (Unsicherheit → melden)",
       w.beruehrt_oberflaeche(ohne_liste) is True)
pruefe("leerer Commit (keine Datei geaendert) ist nicht relevant",
       w.beruehrt_oberflaeche(commit("8" * 40, 100, [])) is False)

# ── Signaling ────────────────────────────────────────────────────────────────
print("Signaling (Dateien im laufenden Container gegen main):")

spitze = {"server.js": "1" * 40, "storage.js": "2" * 40}
c_sig_neu = commit("1a" + "0" * 38, 45, ["signaling-server/server.js"])
# Zweiter Commit an DERSELBEN Datei, viel aelter: nur damit ist "juengster" von
# "aeltester" unterscheidbar — mit einem einzigen Traeger-Commit waere die
# Pruefung darunter blind.
c_sig_frueher = commit("1c" + "0" * 38, 600, ["signaling-server/server.js"])
c_sig_alt = commit("1b" + "0" * 38, 900, ["signaling-server/storage.js"])
sig_liste = [c_neu, c_sig_neu, c_sig_frueher, c_sig_alt]

gleich = {"aregoland-signaling": {"server.js": "1" * 40, "storage.js": "2" * 40}}
pruefe("Container traegt die Dateien der Spitze → kein Befund",
       w.signaling_pruefen(sig_liste, gleich, spitze) == [])

abweichend = {
    "aregoland-signaling": {"server.js": "9" * 40, "storage.js": "2" * 40},
    "aregoland-signaling-dev": {"server.js": "9" * 40, "storage.js": "2" * 40},
}
befunde = w.signaling_pruefen(sig_liste, abweichend, spitze)
pruefe("abweichende Datei → ein Befund", len(befunde) == 1)
pruefe("beide Container mit gleicher Abweichung werden gebuendelt",
       befunde and befunde[0]["kanal"] == "aregoland-signaling + aregoland-signaling-dev")
pruefe("Alter zaehlt ab dem JUENGSTEN Commit dieser Datei (45 min) — nie zu frueh Alarm",
       befunde and 0.7 < alter_h(befunde[0]) < 0.8)

blind = {"aregoland-signaling": None}
pruefe("Container nicht befragbar → kein Urteil",
       w.signaling_pruefen(sig_liste, blind, spitze) == [])
unklar = {"aregoland-signaling": {"server.js": None, "storage.js": "2" * 40}}
pruefe("eine Kennung unlesbar → kein Urteil (lieber nichts behaupten)",
       w.signaling_pruefen(sig_liste, unklar, spitze) == [])
pruefe("Spitzen-Liste nicht abrufbar → kein Urteil",
       w.signaling_pruefen(sig_liste, abweichend, None) == [])

verwaist = {"aregoland-signaling": {"server.js": "1" * 40, "storage.js": "2" * 40,
                                    "raus.js": "3" * 40}}
befunde = w.signaling_pruefen(sig_liste, verwaist, spitze)
pruefe("Datei laeuft noch, ist aber nicht mehr auf main → Befund",
       len(befunde) == 1 and befunde[0]["abweichung"][0][0] == "raus.js")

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

# ── Anzeige ──────────────────────────────────────────────────────────────────
print("Anzeige:")
mit_offset = w.zeit("2026-08-18T17:34:36+02:00")
pruefe("Zeitstempel mit Offset wird als UTC angezeigt (nicht als Ortszeit mit UTC dran)",
       w.utc_text(mit_offset) == "08-18 15:34 UTC")
pruefe("Dauer unter einer Stunde in Minuten", w.dauer(45 * 60) == "45 min")
pruefe("Dauer darueber in Stunden und Minuten", w.dauer(3 * 3600 + 45 * 60) == "3 h 45 min")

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
    titel = "[Deploy-Failure] Stand von main ist nicht ausgeliefert"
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

# ── Entwarnung (Deckblatt 1546) ──────────────────────────────────────────────
#
# Warum das geprueft wird: Die Entwarnung ist die einzige Stelle, an der der
# Waechter etwas BEHAUPTET, statt zu schweigen — „es wird wieder ausgeliefert",
# und ein Mensch richtet sich danach. Sie laeuft im Betrieb fast nie (vier
# Stillstands-Tickets in vier Wochen), man sieht ihr also nicht an, ob sie noch
# richtig urteilt.
#
# Seit 1558h aendert sie in AL KEINE STUFE mehr (jede Deploy-Meldung behaelt
# ihre zwei Sterne, bis ihr Deckblatt zu ist); sie ist reine Auskunft an den
# Leser des offenen Tickets. Das macht sie nicht harmloser, es verschiebt nur
# den Schaden: frueher waere ein Stern falsch gefallen, heute steht eine
# falsche Auskunft im Ticket — und wer sich darauf verlaesst, hoert auf zu
# suchen, waehrend noch nichts ausgeliefert wird.
#
# Der gefaehrlichste Fall steht zuerst: leere Befunde heissen auch „nichts
# gesehen". Eine blinde Messung waere sonst die zuversichtlichste Entwarnung.
print()
print("Entwarnung (Auskunft an den Leser, seit 1558h ohne Stufen-Wirkung):")

voll_frontend = {"app": "a" * 40, "dev": "a" * 40}
voll_signaling = {"aregoland-signaling": {"server.js": "b" * 40}}
voll_spitze = {"server.js": "b" * 40}

pruefe("beides gemessen → vollstaendig",
       w.messung_vollstaendig(voll_frontend, voll_signaling, voll_spitze) is True)
pruefe("ein Kanal 'unbekannt' → nicht vollstaendig",
       w.messung_vollstaendig({"app": None, "dev": "a" * 40}, voll_signaling, voll_spitze) is False)
pruefe("gar kein Kanal → nicht vollstaendig",
       w.messung_vollstaendig({}, voll_signaling, voll_spitze) is False)
pruefe("blinder Container → nicht vollstaendig",
       w.messung_vollstaendig(voll_frontend, {"aregoland-signaling": None}, voll_spitze) is False)
pruefe("eine Datei-Kennung unlesbar → nicht vollstaendig",
       w.messung_vollstaendig(voll_frontend, {"aregoland-signaling": {"server.js": None}}, voll_spitze) is False)
pruefe("Spitzen-Dateiliste fehlt → nicht vollstaendig (Container waeren ungeprueft)",
       w.messung_vollstaendig(voll_frontend, voll_signaling, None) is False)

pruefe("nichts offen, alles gemessen, Ticket da, kein Marker → Entwarnung",
       w.entwarnung_faellig([], True, 7, []) is True)
pruefe("noch ein Befund offen → keine Entwarnung",
       w.entwarnung_faellig([{"art": "oberflaeche"}], True, 7, []) is False)
pruefe("nicht vollstaendig gemessen → keine Entwarnung",
       w.entwarnung_faellig([], False, 7, []) is False)
pruefe("kein offenes Ticket → niemand, dem man es sagen wuerde",
       w.entwarnung_faellig([], True, None, []) is False)
pruefe("Marker steht schon drin → hoechstens einmal je Ticket",
       w.entwarnung_faellig([], True, 7, [{"body": "vorher\n" + w.MARKER_WIEDER_AUSGELIEFERT}]) is False)
pruefe("Kommentar-Liste nicht lesbar → lieber spaeter als doppelt",
       w.entwarnung_faellig([], True, 7, None) is False)
pruefe("fremde Kommentare stoeren nicht",
       w.entwarnung_faellig([], True, 7, [{"body": "ich schau mal"}, {}]) is True)
pruefe("der Marker steht wirklich im Text, den der Waechter schreibt",
       w.MARKER_WIEDER_AUSGELIEFERT in w.entwarnung_text("f" * 40))

# Der Weg nach draussen, mit untergeschobener request()-Funktion — kein Netz.
# Geprueft wird, dass die Entwarnung wirklich als KOMMENTAR am offenen Ticket
# landet und nicht als neues Issue: ein zweites Ticket waere fuer AL eine
# zweite Meldung und damit ein zweiter Stern statt keinem.
melden = w.melden
echtes_request = melden.request
TITEL = w.TITEL_STILLSTAND


def entwarnung_lauf(kommentar_antwort, befunde=(), spitzen_dateien=voll_spitze,
                    signaling=voll_signaling, post_antwort=(201, '{"id": 9}')):
    gerufen = []

    def falsches_request(methode, url, token, payload=None):
        gerufen.append((methode, url, payload))
        if methode == "GET" and url.endswith("/comments"):
            return kommentar_antwort
        if methode == "GET":
            return 200, '[{"number": 7, "title": "%s"}]' % TITEL
        return post_antwort

    melden.request = falsches_request
    try:
        ok = w.entwarnung_melden(
            "https://example.invalid/api/v1/repos/a/b/issues", "test", "f" * 40,
            voll_frontend, signaling, spitzen_dateien, list(befunde))
    finally:
        melden.request = echtes_request
    return ok, gerufen


ok, gerufen = entwarnung_lauf((200, "[]"))
posts = [(u, p) for m, u, p in gerufen if m == "POST"]
pruefe("Entwarnung geht als Kommentar ans offene Ticket, nicht als neues Issue",
       ok is True and len(posts) == 1
       and posts[0][0] == "https://example.invalid/api/v1/repos/a/b/issues/7/comments")
pruefe("und traegt den Marker im Text",
       posts and w.MARKER_WIEDER_AUSGELIEFERT in (posts[0][1] or {}).get("body", ""))

ok, gerufen = entwarnung_lauf((200, '[{"body": "%s"}]' % w.MARKER_WIEDER_AUSGELIEFERT))
pruefe("zweiter Lauf am selben Ticket schreibt nichts mehr",
       ok is False and [m for m, _, _ in gerufen if m == "POST"] == [])

ok, gerufen = entwarnung_lauf((500, None))
pruefe("Kommentar-Liste nicht abrufbar → kein Schreib-Ruf",
       ok is False and [m for m, _, _ in gerufen if m == "POST"] == [])

ok, gerufen = entwarnung_lauf((200, "[]"), befunde=[{"art": "signaling"}])
pruefe("Rueckstand noch da → kein Schreib-Ruf",
       ok is False and [m for m, _, _ in gerufen if m == "POST"] == [])

ok, gerufen = entwarnung_lauf((200, "[]"), spitzen_dateien=None)
pruefe("Container ungeprueft (keine Spitzen-Dateiliste) → kein Schreib-Ruf",
       ok is False and [m for m, _, _ in gerufen if m == "POST"] == [])

ok, gerufen = entwarnung_lauf((200, "[]"), signaling={"aregoland-signaling": None})
pruefe("blinder Container → kein Schreib-Ruf",
       ok is False and [m for m, _, _ in gerufen if m == "POST"] == [])

# Ein Kommentar, der nicht angekommen ist, darf nicht als geschrieben gelten:
# sonst stuende „Entwarnung geschrieben" im Lauf-Protokoll, waehrend am Ticket
# nichts steht. Seit 1558h wiegt das schwerer als vorher: der Kommentar ist der
# EINZIGE Ort, an dem ueberhaupt noch steht, dass der Stillstand vorbei ist
# (die Stufe bewegt sich nicht mehr). Fehlt er, erfaehrt es niemand — und wer
# spaeter nachsieht, warum nie etwas kam, faengt an der einzigen Stelle an, die
# ihn belogen hat.
ok, gerufen = entwarnung_lauf((200, "[]"), post_antwort=(500, None))
pruefe("abgelehnter POST gilt NICHT als geschrieben", ok is False)

# Und der Griff, ohne den alles darueber Deko waere: RUFT main() die Entwarnung
# ueberhaupt? Sie sitzt im Zweig „nichts zu melden", also genau dort, wo der
# Waechter an fast jedem Tag durchlaeuft und nie jemand hinsieht. Faellt der
# Aufruf weg, bleibt jede Pruefung oben gruen und der Rueckweg ist trotzdem tot.
#
# Gefahren wird darum main() selbst, mit einer untergeschobenen request()-
# Funktion — alle Netz-Wege des Waechters laufen ueber sie.
SPITZE = "1" * 40
BLOB = "9" * 40


def main_lauf(geliefert_sha, offenes_ticket=True):
    gerufen = []

    def falsches_request(methode, url, token, payload=None):
        gerufen.append((methode, url, payload))
        if methode == "POST":
            return 201, '{"id": 9}'
        if "/branches/" in url:
            return 200, '{"commit": {"id": "%s"}}' % SPITZE
        if "/commits?" in url:
            return 200, ('[{"sha": "%s", "created": "%s", "files": '
                         '[{"filename": "src/app/App.tsx"}, '
                         '{"filename": "signaling-server/server.js"}]}]'
                         % (SPITZE, w.jetzt().isoformat()))
        if "/contents/signaling-server" in url:
            return 200, '[{"name": "server.js", "type": "file", "sha": "%s"}]' % BLOB
        if url.endswith("/comments"):
            return 200, "[]"
        if "/actions/runs" in url:
            return 200, '{"workflow_runs": []}'
        if "/issues?" in url:
            if not offenes_ticket:
                return 200, "[]"
            return 200, '[{"number": 7, "title": "%s"}]' % TITEL
        return 200, "[]"

    pfad = messung(
        "frontend app %s\nfrontend dev %s\n"
        "signaling aregoland-signaling server.js %s\n" % (geliefert_sha, geliefert_sha, BLOB))
    melden.request = falsches_request
    ziel = messung("")
    os.environ["REPO_API"] = "https://example.invalid/api/v1/repos/a/b/issues"
    os.environ["FORGEJO_TOKEN"] = "test"
    alte_argv = sys.argv
    try:
        sys.argv = ["deploy-watchdog.py", pfad, ziel, messung("")]
        rc = w.main()
    finally:
        melden.request = echtes_request
        sys.argv = alte_argv
    return rc, gerufen


rc, gerufen = main_lauf(SPITZE)
posts = [u for m, u, _ in gerufen if m == "POST"]
pruefe("main() schreibt die Entwarnung, wenn alles ausgeliefert ist",
       rc == 0 and posts == ["https://example.invalid/api/v1/repos/a/b/issues/7/comments"])

rc, gerufen = main_lauf(SPITZE, offenes_ticket=False)
pruefe("kein offenes Ticket → main() schreibt nichts",
       rc == 0 and [m for m, _, _ in gerufen if m == "POST"] == [])

rc, gerufen = main_lauf("7" * 40)
pruefe("Rueckstand unter der Schwelle → main() entwarnt NICHT (nur weil er\n       schweigt, ist nichts wieder da)",
       rc == 0 and [m for m, _, _ in gerufen if m == "POST"] == [])

# ── Folge statt eigenes Ticket (Deckblatt 1284, Schritt F) ─────────────────
# Ein Rueckstand, der aus einem roten Lauf mit OFFENEM Ticket folgt, wird an
# dieses Ticket gehaengt statt als eigenes ★★-Ticket gemeldet. Geprueft werden
# BEIDE Richtungen — die, die ein Ticket spart, und alle, in denen das eigene
# Ticket bleiben muss, weil es sonst niemand meldet.
print()
print("Folge eines roten Laufs (Anhang statt eigenes Ticket):")


def lauf(lauf_id, zustand, sha="a" * 40, started=None):
    return {"id": lauf_id, "workflow_id": "deploy.yml", "commit_sha": sha,
            "status": zustand, "started": started or "1970-01-01T00:00:00Z"}


UEBERHOLT = {"outdated": "success", "core-flows-gate": "skipped",
             "deploy": "skipped", "deploy-manual": "skipped"}
GEARBEITET = {"outdated": "success", "core-flows-gate": "success",
              "deploy": "success", "deploy-manual": "skipped"}
jobs_fest = {21: UEBERHOLT, 22: GEARBEITET}.get
schwelle_s = 2 * 3600

def urteil(laeufe, jobs=jobs_fest):
    u = w.ursache_finden(laeufe, jobs, schwelle_s)
    return u["art"], u["rote"]


pruefe("roter Lauf ist der neueste → rot",
       urteil([lauf(20, "failure")]) == ("rot", [20]))
pruefe("wartender Lauf davor ist die Schlange, kein Urteil → rot",
       urteil([lauf(23, "waiting"), lauf(20, "failure")]) == ("rot", [20]))
pruefe("ueberholter gruener Lauf dazwischen zaehlt nicht → rot",
       urteil([lauf(21, "success"), lauf(20, "failure")]) == ("rot", [20]))
pruefe("mehrere rote hintereinander bilden einen Block, neueste zuerst",
       urteil([lauf(25, "failure"), lauf(21, "success"), lauf(20, "failure")]) == ("rot", [25, 20]))
pruefe("der Block endet an einem gruenen Lauf, der wirklich gearbeitet hat",
       urteil([lauf(25, "failure"), lauf(22, "success"), lauf(20, "failure")]) == ("rot", [25]))

art, _ = urteil([lauf(22, "success"), lauf(20, "failure")])
pruefe("GEGENRICHTUNG: gruener Lauf hat gearbeitet, trotzdem nichts ausgeliefert → Deploy steht",
       art == "steht")
art, _ = urteil([])
pruefe("GEGENRICHTUNG: gar kein Lauf → Deploy steht", art == "steht")
art, _ = urteil([lauf(20, "cancelled")])
pruefe("GEGENRICHTUNG: gestorbener Lauf → Deploy steht", art == "steht")
alt = (w.jetzt() - datetime.timedelta(hours=3)).isoformat()
art, _ = urteil([lauf(26, "running", started=alt), lauf(20, "failure")])
pruefe("GEGENRICHTUNG: Lauf haengt laenger als die Schwelle (Bau-Lock) → Deploy steht, "
       "auch mit rotem Lauf dahinter", art == "steht")
frisch = (w.jetzt() - datetime.timedelta(minutes=10)).isoformat()
pruefe("ein gerade laufender Lauf ist kein Haenger",
       urteil([lauf(26, "running", started=frisch), lauf(20, "failure")])[0] == "rot")
art, _ = urteil([lauf(27, "success"), lauf(20, "failure")])
pruefe("GEGENRICHTUNG: Jobs eines gruenen Laufs nicht lesbar → unbekannt, kein Anhang",
       art == "unbekannt")
art, _ = urteil([lauf(28, "success"), lauf(20, "failure")],
                {28: {"outdated": "success", "deploy-manual": "skipped"}}.get)
pruefe("GEGENRICHTUNG: halbe Job-Liste ohne Gate gilt nicht als ueberholt", art != "rot")
# Runs from before 2036 name the job `ueberholt` — they still count as outdated.
UEBERHOLT_ALT = dict(UEBERHOLT)
UEBERHOLT_ALT["ueberholt"] = UEBERHOLT_ALT.pop("outdated")
pruefe("ueberholter Lauf mit dem Job-Namen vor 2036 zaehlt ebenso nicht → rot",
       urteil([lauf(29, "success"), lauf(20, "failure")], {29: UEBERHOLT_ALT}.get) == ("rot", [20]))

# Der Grund im Ticket (1284c): Gate läuft / Gate rot / Deploy steht.
print("Grund im Stand-Ticket:")
u = w.ursache_finden([lauf(23, "waiting"), lauf(21, "success")], jobs_fest, schwelle_s)
pruefe("nur Schlange, davor nichts Rotes → „laeuft“", u["art"] == "laeuft")
pruefe("„laeuft“ nennt den Lauf unterwegs",
       "gate run is under way" in w.grund_text(u) and "`23` (waiting)" in w.grund_text(u))
u = w.ursache_finden([lauf(23, "waiting"), lauf(20, "failure"), lauf(19, "failure")],
                     jobs_fest, schwelle_s)
g = w.grund_text(u)
pruefe("„rot“ nennt den roten Lauf, die davor und was unterwegs ist",
       "gate is red" in g and "`20`" in g and "`19`" in g and "`23` (waiting)" in g)
pruefe("„rot“ benennt den Zustand als gebaut, nicht als Ausfall", "that is how it is built" in g)
g = w.grund_text(w.ursache_finden([lauf(22, "success")], jobs_fest, schwelle_s))
pruefe("„steht“ nennt den gruenen Lauf ohne Auslieferung",
       "deploy is stuck" in g and "`22`" in g)
g = w.grund_text({"art": "unbekannt", "rote": [], "aktiv": [], "text": "x nicht lesbar"})
pruefe("„unbekannt“ sagt das, statt zu raten", "not determinable" in g and "x nicht lesbar" in g)
tb = w.text_bauen([{"art": "oberflaeche", "kanal": "app", "seit": w.jetzt(),
                    "commit": c_neu, "offen": [c_neu], "geliefert": "c" * 40,
                    "im_fenster": True}],
                  "a" * 40, {"app": "c" * 40}, 2.0, "https://example.invalid/x", "",
                  {"art": "steht", "rote": [], "aktiv": [], "text": "Lauf `9` endete"})
zeilen_tb = tb.splitlines()
pruefe("der Grund steht direkt unter der ersten Zeile des Tickets",
       zeilen_tb[0].startswith("**The state of `main`") and zeilen_tb[2].startswith("**Reason:"))

pruefe("Lauf-Verweis trennt 538 von 5380",
       w.laeufe_im_text("**Forgejo-Run:** http://forgejo:3000/A/b/actions/runs/5380\n") == {5380})

# Der ganze Weg durch main(), mit untergeschobener request()-Funktion.
TIP_ROT = "4" * 40
GELIEFERT_ROT = "5" * 40
GATE_TITEL = "[Deploy-Failure] Kern-Ablauf-Gate rot — Deploy gestoppt"


def folge_lauf(laeufe, tickets, kommentare=None, tasks=(), post_status=201,
               kommentare_status=200):
    """tickets: [(Nummer, Titel, Body)] — das sind die OFFENEN."""
    gerufen = []
    kommentare = kommentare or {}

    def falsches_request(methode, url, token, payload=None):
        gerufen.append((methode, url, payload))
        if methode == "POST":
            return post_status, '{"id": 9}'
        if "/branches/" in url:
            return 200, '{"commit": {"id": "%s"}}' % TIP_ROT
        if "/commits?" in url:
            return 200, json.dumps([
                {"sha": TIP_ROT, "created": (w.jetzt() - datetime.timedelta(hours=3)).isoformat(),
                 "files": [{"filename": "src/app/App.tsx"}]},
                {"sha": GELIEFERT_ROT, "created": (w.jetzt() - datetime.timedelta(hours=5)).isoformat(),
                 "files": [{"filename": "src/app/App.tsx"}]},
            ])
        if "/contents/signaling-server" in url:
            return 200, '[{"name": "server.js", "type": "file", "sha": "%s"}]' % BLOB
        if "/actions/runs" in url:
            return 200, json.dumps({"workflow_runs": laeufe})
        if "/actions/tasks" in url:
            return 200, json.dumps({"workflow_runs": list(tasks)})
        if url.endswith("/comments"):
            nummer = int(url.rsplit("/", 2)[-2])
            if kommentare_status != 200:
                return kommentare_status, None
            return 200, json.dumps(kommentare.get(nummer, []))
        if "/issues?" in url:
            return 200, json.dumps([{"number": n, "title": t, "body": b} for n, t, b in tickets])
        return 200, "[]"

    pfad = messung("frontend app %s\nfrontend dev %s\n"
                   "signaling aregoland-signaling server.js %s\n"
                   % (GELIEFERT_ROT, GELIEFERT_ROT, BLOB))
    ziel = messung("")
    os.remove(ziel)
    gate_ziel = messung("")
    os.remove(gate_ziel)
    melden.request = falsches_request
    os.environ["REPO_API"] = "https://example.invalid/api/v1/repos/a/b/issues"
    os.environ["FORGEJO_TOKEN"] = "test"
    alte_argv = sys.argv
    try:
        sys.argv = ["deploy-watchdog.py", pfad, ziel, gate_ziel]
        rc = w.main()
    finally:
        melden.request = echtes_request
        sys.argv = alte_argv
    posts = [(u, p) for m, u, p in gerufen if m == "POST"]
    return rc, os.path.exists(ziel), posts


ROT = [lauf(40, "failure", sha=TIP_ROT)]
GATE_TICKET = (7, GATE_TITEL, "**Forgejo-Run:** http://forgejo:3000/A/b/actions/runs/40\n")
KOMMENTAR_URL = "https://example.invalid/api/v1/repos/a/b/issues/7/comments"

rc, ticket, posts = folge_lauf(ROT, [GATE_TICKET])
pruefe("roter Lauf mit offenem Ticket → Messung als Kommentar an DIESES Ticket, kein eigenes",
       rc == 0 and not ticket and [u for u, _ in posts] == [KOMMENTAR_URL])
pruefe("der Anhang traegt die Messung und den Stillstands-Schluessel",
       posts and "Not delivered" in posts[0][1]["body"]
       and w.anhang_schluessel({"app": GELIEFERT_ROT, "dev": GELIEFERT_ROT}) in posts[0][1]["body"])

rc, ticket, posts = folge_lauf(
    ROT, [(7, GATE_TITEL, "**Forgejo-Run:** http://forgejo:3000/A/b/actions/runs/39\n")],
    kommentare={7: [{"body": "**Schon wieder** …\n**Forgejo-Run:** http://forgejo:3000/A/b/actions/runs/40\n"}]})
pruefe("der rote Lauf steht nur im „Schon wieder“-Kommentar → wird trotzdem gefunden",
       not ticket and [u for u, _ in posts] == [KOMMENTAR_URL])

schluessel = w.anhang_schluessel({"app": GELIEFERT_ROT, "dev": GELIEFERT_ROT})
rc, ticket, posts = folge_lauf(ROT, [GATE_TICKET], kommentare={7: [{"body": "x\n" + schluessel}]})
pruefe("zweiter Waechter-Lauf im selben Stillstand → weder Kommentar noch Ticket",
       rc == 0 and not ticket and posts == [])

rc, ticket, posts = folge_lauf(ROT, [])
pruefe("GEGENRICHTUNG: Ticket des roten Laufs ist GESCHLOSSEN → eigenes Ticket (P16)",
       rc == 0 and ticket and posts == [])
rc, ticket, posts = folge_lauf(
    ROT, [(7, GATE_TITEL, "**Forgejo-Run:** http://forgejo:3000/A/b/actions/runs/400\n")])
pruefe("GEGENRICHTUNG: offenes Ticket nennt einen ANDEREN Lauf → eigenes Ticket",
       ticket and posts == [])
rc, ticket, posts = folge_lauf(
    [lauf(41, "success", sha=TIP_ROT), lauf(40, "failure", sha=TIP_ROT)], [GATE_TICKET],
    tasks=[{"run_number": 41, "name": n, "status": st} for n, st in GEARBEITET.items()])
pruefe("GEGENRICHTUNG: gruener Lauf nach dem roten, trotzdem nichts ausgeliefert → eigenes Ticket",
       ticket and posts == [])
rc, ticket, posts = folge_lauf(
    [lauf(41, "success", sha=TIP_ROT), lauf(40, "failure", sha=TIP_ROT)], [GATE_TICKET],
    tasks=[{"run_number": 41, "name": n, "status": st} for n, st in UEBERHOLT.items()])
pruefe("ueberholter gruener Lauf nach dem roten (Job-Liste gelesen) → Anhang",
       not ticket and [u for u, _ in posts] == [KOMMENTAR_URL])
rc, ticket, posts = folge_lauf([], [GATE_TICKET])
pruefe("GEGENRICHTUNG: kein Lauf auf den offenen Commits → eigenes Ticket",
       ticket and posts == [])
rc, ticket, posts = folge_lauf(ROT, [(7, w.TITEL_STILLSTAND,
                                      "Lauf http://forgejo:3000/A/b/actions/runs/40")])
pruefe("offenes Stillstands-Ticket zaehlt nicht als Ursache → Meldung wie bisher "
       "(report-failure schweigt dann selbst)", ticket and posts == [])
rc, ticket, posts = folge_lauf(ROT, [GATE_TICKET], post_status=500)
pruefe("GEGENRICHTUNG: Anhang nicht angekommen → eigenes Ticket, nichts verschluckt",
       ticket and len(posts) == 1)
rc, ticket, posts = folge_lauf(ROT, [GATE_TICKET], kommentare_status=500)
pruefe("GEGENRICHTUNG: Kommentare nicht lesbar → eigenes Ticket",
       ticket and posts == [])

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
pruefe("beide Bau-Wege in deploy.yml schreiben build-run.txt mit der Lauf-Nummer",
       deploy_yml.count('echo "${{ github.run_id }}" > "dist-$ziel/build-run.txt"') == 2)
pruefe("die Messung liest build-run.txt und gibt frontend-lauf aus",
       "build-run.txt" in mess_sh and "frontend-lauf $ziel" in mess_sh)
# S8: die Lauf-Nummer darf nicht ins OTA-Buendel geraten — sie wird erst NACH
# restart-frontend.sh geschrieben, das das Buendel schnuert.
bau = deploy_yml[deploy_yml.index("./restart-frontend.sh all --build-only"):]
pruefe("build-run.txt entsteht erst nach dem Bau (nicht im nachbaubaren Buendel)",
       bau.index("build-run.txt") < bau.index("tar -czf /tmp/aregoland-dist.tgz"))
# 2457h: Ausgang 90 (OTA-Buendel/SHA256SUMS unsigniert) haelt den Push-Weg nicht
# VOR dem Ausliefern an — er wird wie im Hand-Weg gemerkt, und nach dem
# Ausliefern meldet der Schritt `ota` und endet rot (S6).
bau_schritt = bau[:bau.index("- name: Transfer the bundle to the app server")]
pruefe("Push-Weg: Ausgang 90 wird vor dem Abbruch-Test gemerkt, nicht weitergereicht",
       "if [ $rc -eq 90 ]; then ota_unsigniert=1; rc=0; fi" in bau_schritt
       and bau_schritt.index("ota_unsigniert=1; rc=0") < bau_schritt.index("[ $rc -eq 0 ] || exit $rc")
       and 'echo "ota_unsigniert=1" >> "$GITHUB_OUTPUT"' in bau_schritt)
pruefe("Push-Weg: der Schritt `ota` meldet unsigniert nach dem Ausliefern und endet rot",
       "if: steps.bauen.outputs.ota_unsigniert == '1'" in bau
       and bau.index("- name: Publish on the app server") < bau.index("if: steps.bauen.outputs.ota_unsigniert == '1'"))
hand = deploy_yml[deploy_yml.index("./restart-frontend.sh all ||"):]
pruefe("auch der Hand-Weg schreibt sie erst nach restart-frontend.sh",
       "build-run.txt" in hand[:hand.index("restart-signaling.sh all")])


def deckung_lauf(mess_extra, tasks, laeufe_liste, commit_alt_h=3):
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
        if "/actions/runs" in url:
            return 200, json.dumps({"workflow_runs": laeufe_liste})
        if "/actions/tasks" in url:
            return 200, json.dumps({"workflow_runs": [
                {"run_number": r, "name": n, "status": st}
                for r, jobs in tasks.items() for n, st in jobs.items()]})
        return 200, "[]"

    pfad = messung("frontend app %s\nfrontend dev %s\n%s"
                   "signaling aregoland-signaling server.js %s\n"
                   % (GELIEFERT_ROT, GELIEFERT_ROT, mess_extra, BLOB))
    ziel, gate_ziel = messung(""), messung("")
    os.remove(ziel)
    os.remove(gate_ziel)
    melden.request = falsches_request
    alte_argv = sys.argv
    try:
        sys.argv = ["deploy-watchdog.py", pfad, ziel, gate_ziel]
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
rc, meldung = deckung_lauf(MIT_NUMMER, {60: GATE_ROT}, [], commit_alt_h=0.5)
pruefe("main(): unter der Schwelle → keine Meldung", rc == 0 and meldung is None)
rc, meldung = deckung_lauf("", {70: UEBERHOLT},
                           [lauf(70, "success", sha=GELIEFERT_ROT)])
pruefe("main(): keine Nummer, einziger Lauf auf dem Commit hat kein gruenes Gate → Meldung",
       meldung is not None)
rc, meldung = deckung_lauf("", {}, [])
pruefe("main(): keine Nummer, kein Lauf bekannt → keine Meldung (Uebergang)",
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
    ziel, gate_ziel, rueck_ziel = messung(""), messung(""), messung("")
    for d in (ziel, gate_ziel, rueck_ziel):
        os.remove(d)
    melden.request = falsches_request
    alte_argv = sys.argv
    try:
        sys.argv = ["deploy-watchdog.py", pfad, ziel, gate_ziel, rueck_ziel]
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

print()
if FEHLER:
    print("Deploy-Waechter-Selbsttest ROT — %d Regel(n) verletzt:" % len(FEHLER))
    for f in FEHLER:
        print("   ✗ %s" % f)
    sys.exit(1)
print("Deploy-Waechter-Selbsttest gruen.")
