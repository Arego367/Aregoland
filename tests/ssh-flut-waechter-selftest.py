#!/usr/bin/env python3
"""Selbsttest fuer das Urteil des SSH-Flut-Waechters (Deckblatt 1359e).

WARUM ES DEN TEST GIBT: Der Waechter tut im Normalfall **nichts**. Man sieht ihm
also nicht an, ob er noch richtig urteilt. Verrutscht eine Regel, merkt man es
erst bei der naechsten echten Flut — dann schweigt er — oder er meldet Unsinn und
wird abgeschaltet. Beides faellt sonst monatelang nicht auf.

Reine Rechen-Pruefung mit erfundenen Messwerten: kein Netz, kein Server, kein
SSH. Laeuft in Phase 0 des Deploy-Gates.

Jede Zusicherung ist per Mutation gegengeprueft — Regel verdreht, Test rot.
"""

import importlib.util
import json
import re
import os
import sys
import tempfile

HIER = os.path.dirname(os.path.abspath(__file__))
WAECHTER = os.path.join(HIER, "..", ".forgejo", "scripts", "ssh-flut-waechter.py")

spec = importlib.util.spec_from_file_location("ssh_flut_waechter", WAECHTER)
w = importlib.util.module_from_spec(spec)
spec.loader.exec_module(w)

fehler = []


def pruefe(name, bedingung, hinweis=""):
    if bedingung:
        print(f"  ok   {name}")
    else:
        print(f"  ROT  {name}  {hinweis}")
        fehler.append(name)


# Ein vollstaendig gesunder Stand. Alle Tests gehen hiervon aus und aendern
# genau einen Wert — so misst jeder Test wirklich nur seine eigene Regel.
GESUND = {
    "host": "Aregoland",
    "eigene_weggeworfen": "0",
    "drosselungen": "0",
    "weggeworfen_gesamt": "0",
    "sshd_zeilen": "110",
    "tabelle": "1",
    "dienst": "active",
    "bereichs_zeitgeber": "active",
    "fail2ban": "active",
    "sshd_port": "1612",
    "f2b_regel_port": "1612",
    "erlaubt4_eintraege": "1",
    "wurf_flut": "0",
    "wurf_auto": "0",
    "wurf_fremd": "0",
    "neue_bereiche": "0",
    "gesperrte_bereiche": "1",
    "fail2ban_gesperrt": "1",
}


def mit(**aenderungen):
    stand = dict(GESUND)
    stand.update({k: str(v) for k, v in aenderungen.items()})
    return stand


def befunde(stand):
    return w.beurteilen(stand)[1]


print("== Der gesunde Stand schweigt ==")
pruefe("gesund -> kein Befund", befunde(GESUND) == [],
       f"bekam: {befunde(GESUND)}")

# Das ist die WICHTIGSTE Zusicherung: eine abgefangene Flut ist kein Befund.
# Wer hier meldet, baut den „alles ruhig"-Bericht, den Aras nicht will —
# nur mit grossen Zahlen davor.
print("== Eine abgefangene Flut ist KEIN Befund ==")
pruefe("Millionen geworfener Pakete -> still",
       befunde(mit(wurf_flut=9_000_000, wurf_auto=5_000_000, wurf_fremd=12_000_000)) == [],
       "Wurf-Zaehler duerfen NIE melden — das ist der Schutz bei der Arbeit")
pruefe("viele sshd-Zeilen allein -> still",
       befunde(mit(sshd_zeilen=200_000)) == [])
pruefe("viele gesperrte Adressen/Bereiche -> still",
       befunde(mit(fail2ban_gesperrt=250, gesperrte_bereiche=40)) == [])

print("== 1. Eigene Verbindungen weggeworfen ==")
pruefe("schon EINE -> Befund", len(befunde(mit(eigene_weggeworfen=1))) == 1)
pruefe("Text nennt die Zahl", "1 unserer eigenen" in befunde(mit(eigene_weggeworfen=1))[0])
pruefe("32 -> Befund", befunde(mit(eigene_weggeworfen=32)) != [])

print("== 2. Drosselung ==")
pruefe("schon EINE -> Befund", len(befunde(mit(drosselungen=1))) == 1)
pruefe("Fremde weggeworfen, wir nicht, keine Drossel -> still",
       befunde(mit(weggeworfen_gesamt=5000)) == [])

print("== 3. Der Schutz selbst ==")
pruefe("Tabelle weg -> Befund", any("nicht geladen" in b for b in befunde(mit(tabelle=0))))
pruefe("Dienst tot -> Befund", any("aregoland-ssh-schutz" in b for b in befunde(mit(dienst="inactive"))))
pruefe("Bereichs-Zeitgeber tot -> Befund",
       any("bereiche.timer" in b for b in befunde(mit(bereichs_zeitgeber="tot"))))
pruefe("fail2ban tot -> Befund", any("fail2ban ist" in b for b in befunde(mit(fail2ban="failed"))))

# Der Fehler, der 1359 ausgeloest hat. Er MUSS auffallen.
pruefe("fail2ban sperrt auf 22, sshd hoert auf 1612 -> Befund",
       any("falschen Port" in b for b in befunde(mit(f2b_regel_port="22"))),
       "genau dieser Fall lief unbemerkt und ist der Grund fuer das Deckblatt")
pruefe("noch keine Sperr-Regel da -> KEIN Befund",
       befunde(mit(f2b_regel_port="keine")) == [],
       "die Regel entsteht erst mit der ersten Sperre — das ist normal")
pruefe("gleiche Ports -> still", befunde(mit(f2b_regel_port="1612", sshd_port="1612")) == [])

pruefe("Erlaubnis-Liste leer -> Befund",
       any("erlaubt4" in b for b in befunde(mit(erlaubt4_eintraege=0))))
pruefe("Liste leer UND Tabelle weg -> nur die Tabelle melden",
       not any("erlaubt4" in b for b in befunde(mit(erlaubt4_eintraege=0, tabelle=0))),
       "ohne Tabelle gibt es die Menge gar nicht — sonst zwei Meldungen fuer eine Ursache")

print("== 4. Neue Bereiche ==")
pruefe("ein neuer Bereich -> Befund", any("neue(n) Bereich" in b for b in befunde(mit(neue_bereiche=1))))
pruefe("kein neuer Bereich, aber viele gesperrt -> still",
       befunde(mit(neue_bereiche=0, gesperrte_bereiche=12)) == [])

print("== Mehrere Maschinen, Datei-Ebene ==")


def lauf(*staende):
    """Ruft main() mit erfundenen Messdateien und gibt (ausgang, meldung) zurueck."""
    pfade = []
    for stand in staende:
        fd, pfad = tempfile.mkstemp(suffix=".txt")
        with os.fdopen(fd, "w", encoding="utf-8") as f:
            for k, v in stand.items():
                f.write(f"{k} {v}\n")
        pfade.append(pfad)
    if os.path.exists("/tmp/issue.json"):
        os.unlink("/tmp/issue.json")
    alt = sys.argv
    sys.argv = ["ssh-flut-waechter.py"] + pfade
    try:
        ausgang = w.main()
    finally:
        sys.argv = alt
        for p in pfade:
            os.unlink(p)
    meldung = None
    if os.path.exists("/tmp/issue.json"):
        with open("/tmp/issue.json", encoding="utf-8") as f:
            meldung = json.load(f)
    return ausgang, meldung


bau = dict(GESUND, host="AregolandForgejo")

ausgang, meldung = lauf(GESUND, bau)
pruefe("beide gesund -> Ausgang 0, keine Meldung", ausgang == 0 and meldung is None)

ausgang, meldung = lauf(mit(eigene_weggeworfen=3), bau)
pruefe("eine Maschine betroffen -> Ausgang 1", ausgang == 1)
pruefe("Meldung nennt die betroffene Maschine", meldung and "Aregoland" in meldung["body"])
pruefe("Meldung nennt die ruhige Maschine als ruhig",
       meldung and "Ruhig geblieben: AregolandForgejo" in meldung["body"])
pruefe("Titel ist stabil (keine Zahl, kein Datum, kein Host)",
       meldung and meldung["title"] == w.TITEL
       and not any(z.isdigit() for z in meldung["title"]),
       "report-failure.py erkennt eine offene Meldung am exakten Titel")

# Ohne diesen Marker ist der Waechter technisch tadellos und traegt sein
# Ergebnis trotzdem an den Falschen: die KZ routet ein Forgejo-Issue allein am
# Titel (server/forgejoPoller.ts, klassifiziereIssue). Trifft das Muster nicht,
# landet die Meldung bei Aras zur Sichtung statt als Developer-Aufgabe.
KZ_MARKER = re.compile(r"^\s*\[[^\]]*failure[^\]]*\]", re.I)
pruefe("Titel traegt den CI-Marker, den die KZ fuer das Developer-Routing braucht",
       bool(KZ_MARKER.match(w.TITEL)),
       f"'{w.TITEL}' passt nicht auf /^\\s*\\[[^\\]]*failure[^\\]]*\\]/i")

ausgang, meldung = lauf(mit(eigene_weggeworfen=3), dict(bau, drosselungen="9"))
pruefe("beide betroffen -> beide in der Meldung",
       meldung and "## Aregoland" in meldung["body"] and "## AregolandForgejo" in meldung["body"])
pruefe("kein 'Ruhig geblieben', wenn keine ruhig ist",
       meldung and "Ruhig geblieben" not in meldung["body"])

print("== Unbrauchbare Messung ==")
kaputt = {"eigene_weggeworfen": "0"}   # kein `host`
ausgang, meldung = lauf(kaputt)
pruefe("Messung ohne Hostnamen -> Ausgang 2, KEINE Meldung", ausgang == 2 and meldung is None,
       "lieber gar nichts sagen als 'alles ruhig' ueber eine Maschine, die nicht geantwortet hat")

print()
if fehler:
    print(f"SSH-Flut-Waechter-Selbsttest ROT — {len(fehler)} Zusicherung(en): {', '.join(fehler)}",
          file=sys.stderr)
    sys.exit(1)
print("SSH-Flut-Waechter-Selbsttest gruen — alle Zusicherungen halten.")
