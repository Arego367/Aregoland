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
import os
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
pruefe("nur ein Signaling-Commit offen → KEIN Befund (detect-changes baut da nicht)",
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
       w.utc_text(mit_offset) == "18.08. 15:34 UTC")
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

    def falsches_request(methode, url, token, payload=None):
        gerufen.append((methode, url))
        if methode == "GET":
            return 200, '[{"number": 7, "title": "[Deploy-Failure] Stand von main ist nicht ausgeliefert"}]'
        return 201, '{"number": 8}'

    pfad = messung("")  # nur ein Dateiname, gleich ueberschrieben
    with open(pfad, "w", encoding="utf-8") as f:
        f.write('{"title": "[Deploy-Failure] Stand von main ist nicht ausgeliefert", "body": "x"}')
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

print()
if FEHLER:
    print("Deploy-Waechter-Selbsttest ROT — %d Regel(n) verletzt:" % len(FEHLER))
    for f in FEHLER:
        print("   ✗ %s" % f)
    sys.exit(1)
print("Deploy-Waechter-Selbsttest gruen.")
