#!/usr/bin/env python3
"""Meldet einen roten CI-Lauf als Forgejo-Issue — ohne Doppel-Meldungen.

Gemeinsame Melde-Stelle fuer ALLE Workflows, die bei Fehler ein Issue
aufmachen (CC liest es als Aufgabe an `tester`, forgejoIntake.ts; deploy, desktop-autobuild, desktop-release,
android, linux, native-android). Vorher legte jeder rote Lauf ein NEUES Issue an:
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
  python3 .forgejo/scripts/report-failure.py --outdated
  python3 .forgejo/scripts/report-failure.py --kennung /tmp/core-flows-gate.log
  python3 .forgejo/scripts/report-failure.py --befund /tmp/core-flows-gate.log
  python3 .forgejo/scripts/report-failure.py --bau-befund <build.log> <melder>/<zustand>

  python3 .forgejo/scripts/report-failure.py --resolved "<title>" ["<title>" ...]

  The fifth form REPORTS NOTHING either: a job that ended GREEN closes the
  open reports it would itself have opened on red (2737). Reasons and limits
  at schliessen_wenn_gruen().

  The sixth form REPORTS NOTHING: the finding of a BUILD log (no gate
  phases — Gradle, pnpm, the job's own `ERROR:` lines) as one JSON line for
  REPORT_BEFUND, always naming a stage. Reasons at bau_ursache() (4624).

  Die vierte Form MELDET NICHTS. Sie gibt den Befund des GANZEN Protokolls —
  welche Pruefungen rot sind, mit Zusicherung und Zaehl-Schluessel — als eine
  JSON-Zeile aus, fuer REPORT_BEFUND. Begruendung bei rote_pruefungen().

  Die dritte Form MELDET ebenfalls NICHTS. Sie gibt die rote Pruefung des
  GANZEN Protokolls als eine Zeile aus — fuer den Aufrufer, der sie dem
  Umschlag als `kennung` mitgeben will. Begruendung unter kennung_ausgeben().

  Die zweite Form MELDET NICHTS. Sie beantwortet nur dieselbe Frage, die die
  erste vor dem Melden stellt — „hat dieser Lauf ueberhaupt noch etwas ueber den
  aktuellen Stand zu sagen?" — und gibt als LETZTE Zeile `outdated=yes` or
  `outdated=no` aus. Dafuer steht sie hier und nicht in einem eigenen Skript:
  es ist dasselbe Urteil, und zwei Fassungen davon wuerden auseinanderlaufen
  (A22). Wer sie braucht: deploy.yml ueberspringt damit Gate UND Deploy eines
  laengst ueberholten Commits, statt 28 Minuten des einzigen Runner-Platzes
  darauf zu verbrauchen.

  Datei:     {"title": "...", "id": "<melder>/<zustand>", "body": "..."}
             `id` ist die Pruef-Kennung (2459a): sprachneutral, stabil, nie
             der Titel — die Zentrale zaehlt an ihr (pruef_id()).
             Optional `befund`: {"lesbar": true, "phase": null, "weitere": 0,
             "grund": null, "pruefungen": [{"pruefung": "<melder>: <art>",
             "zusicherung": "<kurzer Grund>"}]}. PFLICHT fuer jeden Waechter,
             dessen Meldung ein BEFUND ist und kein rotes Protokoll
             (Versionen, SSH-Schutz, Nachbau, Arbeitsordner): sein Body
             nennt keinen roten Schritt, rote_pruefungen() faende nichts,
             und die Zentrale zaehlte ihn unter „nicht ablesbar" (6357 —
             dreimal version-watchdog/finding, niemand konnte es lesen).
  Umgebung:  REPO_API       …/api/v1/repos/<owner>/<repo>/issues — leer
                            leitet repo_api() sie aus dem Lauf her
             FORGEJO_TOKEN  Bot-Token mit Schreibrecht auf Issues

             TIP_BRANCH     optional, meldet den Workflow fuer die
             TIP_COMMIT     Ueberholt-Pruefung an (alle drei noetig, sonst
             TIP_WORKFLOW   bleibt es beim Verhalten oben)

             REPORT_ID      optional: die Pruef-Kennung, wenn der Umschlag
                            kein Feld `id` traegt.

             REPORT_KENNUNG optional: WELCHE Pruefung rot ist. Wer das
                            ganze Lauf-Protokoll hat, gibt es hier mit, statt
                            es aus dem Ausschnitt im Body ableiten zu lassen
                            (--kennung liefert die Zeile). Ein Feld `kennung`
                            im Umschlag tut dasselbe; die Umgebung sticht.
                            Ohne beides leitet fehler_kennung() ab.

             REPORT_BEFUND  optional: die Zeile aus --befund. Daraus kommt das
                            Feld „Red check" oben im Ticket; ohne sie liest
                            rote_pruefungen() den Body.

             REPORT_ONLY_NEW=1  optional: bei einem schon offenen Ticket
                            gleichen Titels GAR NICHTS tun — auch keinen
                            Kommentar. Fuer Melder, die von sich aus im Takt
                            laufen (Deploy-Waechter, Aufgabe 1161), siehe
                            only_new().

             REPORT_STRICT=1  optional: endet mit 1, wenn die Meldung NICHT
                            angekommen ist. Fuer Melder, deren Lauf sonst gruen
                            bliebe, siehe streng().

Beendet sich sonst IMMER mit 0, sobald das Skript laeuft — ein Melde-Problem
darf den ohnehin schon roten Lauf nicht zusaetzlich verwirren. Nur wenn das
Skript selbst fehlt (Checkout ausgefallen), kommt Python gar nicht erst hierher;
der Workflow faellt dann auf den direkten POST zurueck.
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

# Woran eine rote Pruefung im Lauf-Text zu erkennen ist — gelesen von
# rote_pruefungen(), weiter unten mit dem Rest seines Vokabulars.
PHASE0_RE = re.compile(r"^\s*\u2022 (exit \d+ \u2014 .+)$", re.M)
# Phase 1b/1c laufen ALLE Smokes durch und sammeln die roten am Ende — dort ist
# das letzte `>>>` nicht die rote Datei, sondern nur die zuletzt gelaufene.
SAMMEL_ROT_RE = re.compile(
    r"^(Phase 1[a-z]) RED \u2014 [^\n]*:\n((?:[ \t]+\u2717 \S+[ \t]*(?:\n|$))+)", re.M)
SAMMEL_DATEI_RE = re.compile(r"\u2717 (\S+)")
# Angehaengt an eine Kennung, die nur die Phase kennt, nicht die Pruefung.
# main() liest daran ab, ob „derselbe Fehler" belegt ist (Aufgabe 1644).
NUR_PHASE = " \u2014 which check is red was not readable"

# Laufzustaende, aus denen keine Meldung mehr kommen KANN. Ein so beendeter Lauf
# der Spitze zaehlt darum nicht als "die Spitze wird selbst geprueft".
DEAD_RUN_STATES = ("cancelled", "skipped")


# ── Der Befund: WELCHE Pruefung rot ist, als eigenes Feld (Aufgabe 2329) ────
#
# ANLASS (24.09.2026). Von 59 Deploy-Failure-Meldungen seit dem 28.08. trugen
# 34 keine einzige Fehler-Zeile: der Body sagte „Welche Pruefung rot ist, steht
# unten" und haengte das ENDE der Test-Ausgabe an — und das war in mehr als der
# Haelfte der Faelle an der roten Stelle schon vorbeigerollt. Eine Meldung ohne
# Grund ist keine Antwort (P14). Darum steht die rote Pruefung jetzt in einem
# Feld GANZ OBEN, aus dem GANZEN Protokoll gelesen, und dazu maschinenlesbar
# (befund_marke()), damit die Zentrale sie zaehlen kann.
#
# GELESEN WIRD DIE PHASE, IN DER DAS GATE STEHEN BLIEB. Zwischen den Phasen
# bricht das Gate beim ersten Rot ab (tests/core-flows-gate.sh), die letzte
# Kopfzeile `── Phase N` ist also die rote. Jede Phase hat ihr eigenes Vokabular:
#
#   Phase 0   sammelt (1748) und nennt am Ende jeden roten Eintrag mit seiner
#             Aufrufzeile (`• Ausgang 1 — pnpm lint --quiet`). Aeltere Laeufe
#             hielten beim ersten Rot an; dort nennt die letzte pnpm-Kopfzeile
#             (`> aregoland@… typecheck`) den Eintrag.
#   Phase 1   haelt beim ersten roten Smoke an: das letzte `>>> datei` ist die
#             rote Datei — es sei denn, `Phase 1 gruen.` steht danach, dann war
#             es etwas zwischen den Phasen.
#   Phase 1b/c laufen alle Smokes durch und nennen die roten gesammelt
#             (`Phase 1c ROT — …:` und darunter `   ✗ <datei>`).
#   Phase 2   Playwright: seine eigene Zusammenfassung `  N failed` mit den
#             roten Tests darunter; ein globaler Fehler steht als `Error:` mit
#             einer Orts-Zeile `   at <datei>:<zeile>`; `[urteil] … reisst …`
#             aus gate-transport-verdict.mjs nennt den Test ebenfalls.
#
# Die Zusicherung (was genau riss) kommt aus den Zeilen, mit denen die Laeufer
# ein Rot anzeigen — `✗`, `FAIL`, `not ok` (TAP, node --test), `RED`, `Error:`,
# `error TS…`. Findet sich keine, bleibt die Pruefung trotzdem genannt und die
# Zusicherung leer: eine rote Datei ohne Satz ist mehr als gar nichts.
#
# NICHT ABLESBAR ist ein eigener Zustand, kein leeres Feld: das Feld sagt dann,
# DASS es nichts fand und in welcher Phase (S10 — keine Antwort ist ein Nein,
# kein stilles Ja).

ANSI_RE = re.compile(r"\x1b\[[0-9;?]*[A-Za-z]")
PHASE_KOPF_ZEILE_RE = re.compile(r"^── (Phase \d+[a-z]?)\b")
SMOKE_START_RE = re.compile(r"^>>> (\S+)\s*$")
PNPM_KOPF_RE = re.compile(r"^> \S+@\S+ (\S+)")
# Zeilen, mit denen ein Laeufer ein Rot anzeigt. Die erste Gruppe ist der Satz.
ROT_ZEILE_RES = [
    re.compile(r"^\s*[✗✘✖×]\s+(?!\d+ problems?\b)(.+)$"),  # ✗ ✘ ✖ ×
    re.compile(r"^\s*FAIL\b:?\s*(.+)$"),
    re.compile(r"^\s*not ok\s+\d+\s*-?\s*(.+)$"),                       # TAP
    re.compile(r"^\s*RED\s+(.+)$"),
    re.compile(r"^\s*ROT\s+(?:\u2014\s*)?(?!\d+ bestanden)(.+)$"),
    # Das Banner einer roten Wache: GROSSBUCHSTABEN — was fehlt.
    re.compile(r"^\s*((?![A-Z\u00c4\u00d6\u00dc -]*GR(?:UE|\u00dc|EE)N)"
               r"[A-Z\u00c4\u00d6\u00dc][A-Z\u00c4\u00d6\u00dc\u00df-]{3,}"
               r"(?: [A-Z\u00c4\u00d6\u00dc\u00df-]{2,})+ \u2014 .+)$"),
    re.compile(r"^\s*(?:Error: )?(\S+\(\d+,\d+\): error TS\d+: .+)$"),    # tsc
    re.compile(r"^\s*\d+:\d+\s+error\s+(.+)$"),                          # eslint
    re.compile(r"^\s*((?:Assertion|Type|Reference|Syntax)?Error(?: \[\w+\])?: \S.*)$"),
]
# Keine Zusicherung, auch wenn sie so aussehen: Schlusszeilen und Verweise.
ROT_ZEILE_NICHT_RE = re.compile(
    r"^\s*(Error Context:|ELIFECYCLE|✖ \d+ problems?|✗ \d+ Test\(s\) rot)")
PW_FAILED_RE = re.compile(r"^\s+\d+ failed\s*$")
PW_TEST_RE = re.compile(r"^\s{3,}(?:\[[^\]]+\] › )?(\S+\.spec\.tsx?):(\d+):\d+ › (.+?)\s*─*\s*$")
PW_ORT_RE = re.compile(r"^\s+at (\S+?\.(?:spec\.)?[mc]?[jt]sx?):(\d+)\s*$")
PW_URTEIL_RE = re.compile(
    r"^\[verdict\] (\S+?\.spec\.tsx?):(\d+) › (.+?) "
    r"(?:breaks a real assertion|is red without a transport drop)")
# `RED` from the gate itself; `ROT` from a guard that still speaks German.
ROT_BLOCK_RE = re.compile(r"^\s*(Phase \d+[a-z]?) (?:RED|ROT) — (.+?):?\s*$")
GRUND_ZEILE_RES = [
    re.compile(r"^\*\*Cause:\*\* (.+)$"),
    re.compile(r"^\*\*Reason: (.+?)\*\*"),
]
BEFUND_MARKE = "<!-- ci-befund: %s -->"
HOECHSTENS_PRUEFUNGEN = 8


def _satz(zeile):
    return re.sub(r"\s+", " ", zeile).strip()[:240]


def _rot_satz(zeile):
    """Der Satz einer Rot-Zeile, oder None, wenn die Zeile keine ist."""
    if ROT_ZEILE_NICHT_RE.match(zeile):
        return None
    for muster in ROT_ZEILE_RES:
        m = muster.match(zeile)
        if m:
            return _satz(m.group(1))
    return None


def _rot_saetze(zeilen):
    """Alle Rot-Saetze eines Abschnitts, in Reihenfolge, ohne Doppelte."""
    gesehen, aus = set(), []
    for z in zeilen:
        s = _rot_satz(z)
        if s and s not in gesehen:
            gesehen.add(s)
            aus.append(s)
    return aus


def _abschnitt_von(zeilen, datei):
    """Die Zeilen des LETZTEN `>>> datei`-Abschnitts (bis zum naechsten `>>>`)."""
    start = None
    for i, z in enumerate(zeilen):
        m = SMOKE_START_RE.match(z)
        if m and m.group(1) == datei:
            start = i
    if start is None:
        return []
    aus = []
    for z in zeilen[start + 1:]:
        if SMOKE_START_RE.match(z) or PHASE_KOPF_ZEILE_RE.match(z) or ROT_BLOCK_RE.match(z):
            break
        aus.append(z)
    return aus


def _test_datei(datei):
    """Playwright nennt Orte relativ zu tests/ — die Pruefung traegt den Pfad."""
    return datei if "/" in datei else "tests/" + datei


def _je_satz(pruefung, saetze):
    if not saetze:
        return [{"pruefung": pruefung, "zusicherung": None}]
    return [{"pruefung": pruefung, "zusicherung": s} for s in saetze]


def _phase2(zeilen):
    """Playwright: Zusammenfassung, globaler Fehler, Urteil — in dieser Folge."""
    rote = []
    for i, z in enumerate(zeilen):
        if PW_FAILED_RE.match(z):
            rote = []
            for folge in zeilen[i + 1:]:
                m = PW_TEST_RE.match(folge)
                if not m:
                    break
                rote.append(m.groups())
    if rote:
        aus = []
        for datei, zeile, titel in rote:
            # Der Satz steht unter dem nummerierten Block dieses Tests; bei
            # Wiederholungen gilt der letzte.
            satz, im_block = None, False
            for z in zeilen:
                if re.match(r"^\s+\d+\) (?:\[[^\]]+\] › )?%s:%s:" % (
                        re.escape(datei), zeile), z):
                    im_block, satz = True, None
                    continue
                if im_block and satz is None:
                    s = _rot_satz(z)
                    if s:
                        satz = s
                        im_block = False
            aus.append({"pruefung": "%s:%s" % (datei, zeile),
                        "zusicherung": _satz(titel + (" — " + satz if satz else ""))})
        return aus
    urteile = [PW_URTEIL_RE.match(z) for z in zeilen]
    urteile = [m for m in urteile if m]
    if urteile:
        m = urteile[-1]
        return [{"pruefung": "%s:%s" % (_test_datei(m.group(1)), m.group(2)),
                 "zusicherung": _satz(m.group(3))}]
    # Globaler Fehler: `…Error: <satz>` bzw. `Error:` mit dem Satz darunter,
    # und eine Orts-Zeile `   at <datei>:<zeile>` danach.
    for i, z in enumerate(zeilen):
        m = PW_ORT_RE.match(z)
        if not m:
            continue
        satz = None
        for k in range(i - 1, max(-1, i - 41), -1):
            if re.match(r"^\s*\w*Error:", zeilen[k]):
                kopf = re.sub(r"^\s*(\w*Error):\s*", r"\1: ", zeilen[k]).strip()
                if kopf.endswith(":"):
                    folgend = [x for x in zeilen[k + 1:i] if x.strip()]
                    kopf += " " + (folgend[0].strip() if folgend else "")
                satz = _satz(re.sub(r"/\S*/(\S+?\.\w+): ", r"\1: ", kopf))
                break
        return [{"pruefung": "%s:%s" % (_test_datei(m.group(1)), m.group(2)),
                 "zusicherung": satz or "global error"}]
    return []


# 2459a — DIE PRUEF-KENNUNG einer Meldung: sprachneutral, stabil, nie der
# Titel. Die Zentrale zaehlt an ihr, wenn eine Meldung keine rote Pruefung nennt
# (`nicht ablesbar :: <kennung>`), und die Doppel-Sperre faellt auf sie zurueck
# statt auf den Titel. ANLASS: die englische Fassung der Titel (fd5f652d,
# 25.09.2026) teilte jede Zaehlung in eine deutsche und eine englische Haelfte —
# 2438 zaehlte neben den dreizehn deutschen Stillstands-Meldungen, nicht mit
# ihnen (Audit 2456b, §4). Jeder Melder gibt seine Kennung als Feld `id` mit
# (oder REPORT_ID); ohne sie bleibt es beim Titel wie vorher.
PRUEF_ID_RE = re.compile(r"^[a-z0-9][a-z0-9-]*/[a-z0-9][a-z0-9-]*$")


def pruef_id(payload):
    """Die Pruef-Kennung der Meldung — aus dem Feld `id` oder REPORT_ID — oder None."""
    for roh in ((payload or {}).get("id"), os.environ.get("REPORT_ID")):
        if isinstance(roh, str) and PRUEF_ID_RE.match(roh.strip()):
            return roh.strip()
        if roh:
            print("[report] '%s' is no check ID (<reporter>/<condition>, lower case) — "
                  "the title stands in for it." % str(roh)[:60])
    return None


def rote_pruefungen(text, titel="", ident=None):
    """WELCHE Pruefungen rot sind — der Befund fuer das Feld und die Zaehlung.

    Rueckgabe: {"lesbar": bool, "phase": str|None, "pruefungen": [
                  {"pruefung": str, "zusicherung": str|None}, …],
                "grund": str|None}
    `lesbar` heisst: mindestens eine Pruefung ist beim Namen genannt.
    """
    zeilen = ANSI_RE.sub("", (text or "").replace("\r", "")).split("\n")
    koepfe = [(i, m.group(1)) for i, m in enumerate(map(PHASE_KOPF_ZEILE_RE.match, zeilen)) if m]
    phase = koepfe[-1][1] if koepfe else None
    # Ab dem ERSTEN Kopf der roten Phase: Phase 2 hat einen zweiten
    # (`── Phase 2 rot — …`), und der globale Fehler steht davor.
    kopf_i = next((i for i, p in koepfe if p == phase), 0)
    rest = zeilen[kopf_i:]

    def fertig(pruefungen, grund=None):
        mehr = len(pruefungen) - HOECHSTENS_PRUEFUNGEN
        pruefungen = pruefungen[:HOECHSTENS_PRUEFUNGEN]
        return {"lesbar": bool(pruefungen), "phase": phase,
                "pruefungen": pruefungen, "weitere": max(0, mehr),
                "grund": None if pruefungen else grund}

    # Abbrueche, die keine rote Pruefung sind, sondern ein Stehenbleiben.
    for z in zeilen:
        if z.startswith("[gate-timeout] gate ran over"):
            laufend = [m.group(1) for m in map(SMOKE_START_RE.match, rest) if m]
            return fertig([{"pruefung": "gate time limit",
                            "zusicherung": _satz(z[len("[gate-timeout] "):]
                                                 + (" (last started: %s)" % laufend[-1]
                                                    if laufend else ""))}])
        if z.startswith("[build-lock] lock not obtained"):
            return fertig([{"pruefung": "build lock", "zusicherung": _satz(z[len("[build-lock] "):])}])
    for z in rest:
        m = re.match(r"^\s*⏱ HANG: '(.+?)' (.+)$", z)
        if m:
            return fertig([{"pruefung": m.group(1), "zusicherung": _satz("hang: " + m.group(2))}])

    # Ohne Phasen-Kopf (ein Ausschnitt, ein Melder ohne Phasen) wird JEDES
    # Vokabular versucht; mit Kopf nur das der roten Phase.
    if phase in ("Phase 2", None):
        pw = _phase2(rest)
        if pw or phase:
            return fertig(pw, "Phase 2: neither Playwright's summary nor a "
                              "global error names a test")

    # Gesammelte Rot-Bloecke: Phase 0 (`• exit`), Phase 1b/1c (`✗ <datei>`).
    eintraege = PHASE0_RE.findall("\n".join(rest))
    if eintraege:
        aus = []
        for eintrag in eintraege:
            aufruf = re.sub(r"^exit \d+ — ", "", eintrag).strip()
            # Die Ausgabe dieses Eintrags endet an seiner `↳ Phase 0: '…' red`-Zeile.
            ende = next((i for i, z in enumerate(rest)
                         if z.strip().startswith("↳") and ("'%s'" % aufruf) in z), None)
            beginn = 0
            if ende is not None:
                beginn = max((i + 1 for i, z in enumerate(rest[:ende])
                              if z.strip().startswith("↳")), default=0)
            saetze = _rot_saetze(rest[beginn:ende]) if ende is not None else []
            aus += _je_satz(aufruf, saetze[:3])
        return fertig(aus)
    sammel = SAMMEL_ROT_RE.findall("\n".join(rest))
    if sammel:
        _, block = sammel[-1]
        aus = []
        for datei in SAMMEL_DATEI_RE.findall(block):
            aus += _je_satz(datei, _rot_saetze(_abschnitt_von(zeilen, datei))[:3])
        return fertig(aus)
    for z in rest:
        m = ROT_BLOCK_RE.match(z)
        if m:
            nach = rest[rest.index(z) + 1:]
            erste = next((x.strip() for x in nach if x.strip()), None)
            return fertig([{"pruefung": "%s guard: %s" % (m.group(1), _satz(m.group(2))),
                            "zusicherung": _satz(erste) if erste else None}])

    if phase in ("Phase 1", None):
        dateien = [(i, m.group(1)) for i, m in enumerate(map(SMOKE_START_RE.match, rest)) if m]
        if dateien:
            i, datei = dateien[-1]
            danach = rest[i + 1:]
            if not any(z.startswith("Phase 1 green") for z in danach):
                return fertig(_je_satz(datei, _rot_saetze(danach)))

    if phase in (None, "Phase 0"):
        # Aeltere Phase 0 hielt beim ersten Rot an: die letzte pnpm-Kopfzeile
        # nennt den Eintrag, ihre Fehlerzeilen die Zusicherung.
        # Nur, wenn pnpm selbst sagt, dass das Skript rot war — sonst gehoert
        # eine Rot-Zeile danach zu etwas anderem, das nach ihm lief.
        skripte = [(i, m.group(1)) for i, m in enumerate(map(PNPM_KOPF_RE.match, rest)) if m]
        if skripte:
            i, skript = skripte[-1]
            ende = next((k for k in range(i + 1, len(rest))
                         if "ELIFECYCLE" in rest[k] and "Command failed" in rest[k]), None)
            if ende is not None:
                return fertig(_je_satz("pnpm " + skript, _rot_saetze(rest[i + 1:ende])[:3]))

    # Kein Vokabular der Phase — aber vielleicht eine Rot-Zeile, die sich selbst
    # nennt (`RED  tests/x.sh: …`) oder ein Melder, der seinen Grund in den
    # Body schreibt (Deploy-Job, Waechter).
    art = ident or re.sub(r"^\s*\[[^\]]*\]\s*", "", titel or "").strip()
    # 3533: the deploy job names the line its red step printed last
    # (`**Red assertion:**`). Without it three different, lasting causes all
    # read „the output does not say", and three readers closed them as a blip.
    behauptung = next((m.group(1) for m in (re.match(r"^\*\*Red assertion:\*\* (.+)$", z.strip())
                                            for z in zeilen) if m), None)
    for z in zeilen:
        m = re.match(r"^\*\*Red step:\*\* (.+)$", z.strip())
        if m and not m.group(1).startswith("("):
            return fertig([{"pruefung": "deploy: " + _satz(m.group(1)),
                            "zusicherung": _satz(behauptung.strip("`")) if behauptung else None}])
        for muster in GRUND_ZEILE_RES:
            m = muster.match(z.strip())
            if m and art:
                return fertig([{"pruefung": art, "zusicherung": _satz(m.group(1).strip("* "))}])
    # Zuletzt: eine Rot-Zeile ohne Pruefung, zu der sie gehoert. Die Pruefung
    # heisst dann ehrlich „ohne Namen" — die Zusicherung ist trotzdem ein Grund.
    saetze = _rot_saetze(rest)
    if saetze:
        return fertig(_je_satz("%s, unnamed check" % (phase or "output"), saetze[:3]))

    if phase:
        grund = "%s: no line of the output names a red check" % phase
    elif art:
        grund = "the reporter names no red step"
    else:
        grund = "the output carries no phase and no red check"
    return fertig([], grund)


def schluessel(pruefung, zusicherung):
    """Der ZAEHL-Schluessel einer roten Pruefung — ohne Zahlen, ohne Zeilen.

    „Deckel ueberschritten: 86 … Deckel 85" und „88 … Deckel 86" sind derselbe
    Bruch; eine Testzeile, die durch eine Aenderung weiter oben wandert, auch.
    Die Zentrale zaehlt an diesem Schluessel, wie oft dieselbe Sache rot war
    (Aufgabe 2329). Er steht HIER und nirgends sonst (A22).
    """
    p = re.sub(r"^(?:/\S*?)?/Aregoland/", "", (pruefung or "").strip())
    p = re.sub(r"(\.[mc]?[jt]sx?)(?::\d+)+", r"\1", p)
    z = re.sub(r"\d+", "#", zusicherung or "")
    z = re.sub(r"\s+", " ", z).strip().rstrip(":.").strip()[:200]
    p = re.sub(r"\s*\([^()]*\)$", "", p)
    return "%s :: %s" % (p, z) if z else p


def befund_mit_schluesseln(befund, titel="", ident=None):
    """Der Befund mit dem Zaehl-Schluessel an jeder Pruefung.

    Nennt er keine, zaehlt er unter „nicht ablesbar" und der Phase — ohne
    Phase unter der Pruef-Kennung der Meldung (2459a), und nur wo die fehlt
    unter ihrer Art (der Titel ohne Marke). Die Kennung reist als `id` mit:
    daran liest die Zentrale, welcher Melder sprach, ohne den Titel zu lesen.
    """
    aus = dict(befund)
    aus["pruefungen"] = [dict(p, schluessel=schluessel(p["pruefung"], p.get("zusicherung")))
                         for p in befund.get("pruefungen") or []]
    if ident:
        aus["id"] = ident
    if not aus["pruefungen"]:
        art = ident or re.sub(r"^\s*\[[^\]]*\]\s*", "", titel or "").strip()
        aus["schluessel_nicht_ablesbar"] = "nicht ablesbar :: %s" % (
            befund.get("phase") or art or "ohne Phase")
    return aus


def befund_feld(befund):
    """Das Feld fuer den KOPF des Tickets — lesbar ohne Forgejo zu oeffnen."""
    def code(s):
        return "`%s`" % s.replace("`", "'")
    prue = befund.get("pruefungen") or []
    if not prue:
        return ("**Red check:** not readable — %s. The output is below; "
                "the full log is in the Forgejo run."
                % (befund.get("grund") or "no reason known"))
    zeilen = []
    for p in prue:
        z = code(p["pruefung"])
        if p.get("zusicherung"):
            z += " — " + code(p["zusicherung"])
        else:
            z += " — the output does not say which assertion broke"
        zeilen.append(z)
    if befund.get("weitere"):
        zeilen.append("and %d more" % befund["weitere"])
    if len(zeilen) == 1:
        return "**Red check:** " + zeilen[0]
    return "**Red checks:**\n" + "\n".join("- " + z for z in zeilen)


def befund_marke(befund, titel="", ident=None):
    """Der Befund maschinenlesbar im Body — fuer die Zaehlung in der Zentrale.

    JSON in einem HTML-Kommentar. `<`, `>` und `&` sind als \\u-Folgen
    geschrieben, damit kein `-->` aus einem Testnamen den Kommentar schliesst.
    """
    roh = json.dumps(befund_mit_schluesseln(befund, titel, ident), ensure_ascii=False, sort_keys=True)
    roh = roh.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")
    return BEFUND_MARKE % roh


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
                print("[report] %s %s → HTTP %s: %s" % (method, url, e.code, leib))
                return e.code, leib
            print("[report] %s %s → HTTP %s (attempt %s/%s)"
                  % (method, url, e.code, versuch, RETRIES))
        except Exception as e:  # Netz weg, Timeout, DNS
            print("[report] %s %s → %s (attempt %s/%s)"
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
    nicht — seit 2722 liest server/forgejoIntake.ts gar keine Kommentare
    (davor liess der Poller die des Bot-Kontos liegen). Gemessen (Aufgabe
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

    GELESEN WIRD, WAS UNSER EIGENES GATE SCHREIBT — seit 2329 von
    rote_pruefungen(), demselben Leser, der das Feld oben im Ticket fuellt.
    Die Kennung ist jede rote Pruefung mit ihrer Zusicherung. Nennt der Lauf
    keine, aber eine Phase, traegt sie NUR_PHASE, und der Kommentar sagt dann
    nicht „derselbe Fehler" (siehe kennung_belegt()). Ohne beides: der TITEL —
    fuer die Melder ohne Phasen-Vokabular (Desktop-Bau, Release-Ablaeufe) ist
    das auch das richtige: sie haben je Titel genau einen Fehler-Zustand.

    WARUM AUS DEM TEXT UND NICHT AUS DEM AUFRUFER: die Melde-Stelle bekommt
    von jedem Workflow denselben Umschlag (Titel + Body). Ein zusaetzliches
    Feld muesste in jedem der sechs Workflows gepflegt werden, und einer, der
    es vergisst, faellt in das Verhalten zurueck, das 2213 ausgeloest hat —
    ohne dass irgendwo etwas rot wird. Der Text liegt hier ohnehin vor.

    Wer ein Feld `kennung` mitgibt, sticht das alles — dafuer ist es da.
    """
    # Seit 2329 liest rote_pruefungen() — EIN Leser fuer das Feld im Ticket,
    # die Zaehlung in der Zentrale und diese Kennung (A22). Sie nennt JEDE
    # rote Zusicherung, nicht nur die letzte: zwei Laeufe, in denen dieselbe
    # Datei an verschiedenen Stellen reisst, sind zwei Zustaende.
    return kennung_aus_befund(rote_pruefungen(text, titel), titel)


def kennung_aus_befund(befund, titel, ident=None):
    """Die Kennung fuer die Doppel-Sperre, aus einem Befund von rote_pruefungen()."""
    if befund.get("pruefungen"):
        roh = " + ".join(
            p["pruefung"] + (" :: " + p["zusicherung"] if p.get("zusicherung") else "")
            for p in befund["pruefungen"])
    elif befund.get("phase"):
        roh = befund["phase"] + NUR_PHASE
    else:
        # Die Pruef-Kennung vor dem Titel (2459a); leer, wenn --kennung gerufen
        # wurde: dann gibt es nichts aus.
        roh = ident or titel
    # Zusammenfalten, damit derselbe Fehler nicht an einem Zeilenumbruch oder
    # einem doppelten Leerzeichen zu zwei Kennungen wird.
    return re.sub(r"\s+", " ", roh).strip()[:300]


def kennung_belegt(titel, kennung, ident=None):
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
    return (bool(kennung) and kennung != titel and kennung != ident
            and not kennung.endswith(NUR_PHASE))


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
        print("[report] '%s' is not a readable date — this ticket silences "
              "nothing." % roh[:40])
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
            print("[report] Search for open issues failed — "
                  "opening a new one to be safe.")
            return None
        try:
            issues = json.loads(leib)
        except ValueError:
            print("[report] Issue list answer unreadable — opening a new one.")
            return None
        if not isinstance(issues, list) or not issues:
            return None
        for issue in issues:
            if (issue.get("title") or "").strip() != titel:
                continue
            if marke is None:
                return issue.get("number")
            if marke not in (issue.get("body") or ""):
                print("[report] #%s carries the same title but a different "
                      "red check — this is a report of its own."
                      % issue.get("number"))
                continue
            if zu_alt_zum_stilllegen(issue):
                print("[report] #%s names the same failure but is older than "
                      "%s h — it silences nothing any more."
                      % (issue.get("number"), DEDUP_FENSTER_S // 3600))
                continue
            return issue.get("number")
        if len(issues) < PAGE_LIMIT:
            return None
    return None


def lesen(url, token):
    """(status, body) eines Lese-Endpunkts — ZUERST ohne Token (2986m/v).

    Der Melde-Token ist auf Issues zugeschnitten (kein read:repository), das
    Code-Repo anonym lesbar. Der Token kommt nur, wenn anonym abgewiesen wird
    (401/403/404 — ein privat gewordenes Repo antwortet anonym 404). Weist auch
    der Token ab (401/403), bleibt die anonyme Antwort stehen: ein anonymes 404
    auf einen Commit heisst „gibt es nicht" und darf nicht zu „unklar" werden.
    Jeder Lese-Aufruf der Melder geht hier durch — vorher las jeder Aufrufer
    selbst mit Token zuerst, und jeder Lauf schrieb ein 403 ins Log.
    """
    status, leib = request("GET", url, None)
    if status in (401, 403, 404) and token:
        print("[report] %s refused without token (HTTP %s) — once more with it."
              % (url, status))
        s2, l2 = request("GET", url, token)
        if s2 not in (401, 403):
            return s2, l2
    return status, leib


def read_json(url, token):
    """JSON von einem Lese-Endpunkt — oder None, wenn nicht feststellbar.

    Der Melde-Token ist auf Issues zugeschnitten (kein read:repository) — mit
    Absicht. Das Code-Repo ist anonym lesbar, darum wird ZUERST ohne Token
    gelesen; der Token kommt nur, wenn anonym abgewiesen wird (ein Repo, das
    privat geworden ist). Vorher ging der Token zuerst und jeder Lauf schrieb
    ein „HTTP 403 … required scope(s): [read:repository]" ins Log, das wie ein
    Fehler aussah und keiner war (2986m).
    """
    status, leib = lesen(url, token)
    if status != 200 or not leib:
        return None
    try:
        return json.loads(leib)
    except ValueError:
        return None


def repo_api():
    """Die Issue-Adresse: REPO_API, sonst aus dem Lauf selbst hergeleitet.

    Jeder Workflow reicht sie als REPO_API herein — und genau das war einmal
    falsch: der SSH-Flut-Waechter las sie aus einem Geheimnis, das es nie gab,
    und meldete darum seit seinem Bau nichts (Aufgabe 1417). Ein Melder, der
    seinen einzigen Ausweg von aussen gereicht bekommt, ist genau so lange
    stumm, wie sich jemand vertippt. Der Runner setzt GITHUB_SERVER_URL und
    GITHUB_REPOSITORY in jedem Lauf; daraus entsteht dieselbe Adresse, die die
    Workflows selbst zusammenbauen.
    """
    api = (os.environ.get("REPO_API") or "").strip().rstrip("/")
    if api:
        return api
    server = (os.environ.get("GITHUB_SERVER_URL") or "").strip().rstrip("/")
    repo = (os.environ.get("GITHUB_REPOSITORY") or "").strip().strip("/")
    if not (server and repo):
        return ""
    api = "%s/api/v1/repos/%s/issues" % (server, repo)
    print("[report] REPO_API empty — address derived from the run: %s" % api)
    return api


def streng():
    """True, wenn eine nicht angekommene Meldung den Lauf rot faerben soll.

    Standard ist Nein, und fuer die meisten Melder bleibt es richtig: sie
    melden aus einem ohnehin roten Lauf, und ihr Workflow haengt einen
    direkten POST an, sobald Python nicht mit 0 endet — ein Rot hier machte
    daraus eine zweite Meldung. Ein Waechter dagegen meldet aus einem GRUENEN
    Lauf: scheitert seine Meldung still, sieht sein Scheitern gruen aus, und
    niemand erfaehrt je von seinem Befund (Aufgabe 1417). Er setzt
    REPORT_STRICT=1.
    """
    return (os.environ.get("REPORT_STRICT") or "").strip() == "1"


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
        print("[report] Outdated check stumbled (%s) — reporting as usual." % e)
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
        print("[report] REPO_API does not have the expected form — not checking "
              "for outdated, reporting as usual.")
        return False

    zweig = read_json("%s/branches/%s" % (root, urllib.parse.quote(branch)), token)
    spitze = (((zweig or {}).get("commit") or {}).get("id") or "").strip().lower()
    if not spitze:
        print("[report] Tip of '%s' not retrievable — reporting as usual." % branch)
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
        print("[report] Run list for tip %s not retrievable — reporting as usual."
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
        print("[report] This run tested %s, but main already stands at "
              "%s — and %s is already running for the tip (run %s, state %s)."
              % (tested[:8], spitze[:8], workflow, lauf.get("id"), lauf.get("status")))
        return True

    print("[report] Tip %s is newer but has no %s run of its own that could still "
          "report — reporting myself so the failure does not disappear."
          % (spitze[:8], workflow))
    return False


def ueberholt_ausgeben():
    """Antwortet dem Workflow, ob dieser Lauf schon ueberholt ist.

    Die letzte Zeile ist das Urteil. Nur ein ausdrueckliches `outdated=yes`
    darf drueben etwas ueberspringen — jede Unsicherheit ergibt `nein` und
    damit den vollen Lauf. Dieselbe Richtung wie ueberall hier: ein Lauf zu
    viel kostet Zeit, ein Lauf zu wenig laesst main unausgeliefert liegen.

    Stolpert das Skript, kommt gar keine Zeile heraus — auch das liest der
    Workflow als `no`, weil er auf Gleichheit mit `outdated=yes` prueft und
    nicht auf ein Suchmuster.
    """
    api = repo_api()
    token = os.environ.get("FORGEJO_TOKEN") or ""
    if not api:
        print("[report] REPO_API not set and not derivable — cannot check "
              "for outdated.")
        print("outdated=no")
        return
    print("outdated=%s" % ("yes" if run_is_outdated(api, token) else "no"))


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
        print("[report] Run log %s not readable (%s) — no identifier."
              % (pfad, e), file=sys.stderr)
        return
    kennung = fehler_kennung("", text)
    if kennung:
        print(kennung)


def befund_ausgeben(pfad):
    """Der Befund eines GANZEN Lauf-Protokolls als EINE JSON-Zeile (2329).

    Fuer den Workflow, der das Protokoll hat: er gibt die Zeile als
    REPORT_BEFUND mit, und das Feld oben im Ticket steht auf dem ganzen Lauf
    statt auf dem Ausschnitt im Body. Faellt das Lesen aus, kommt KEINE Zeile —
    dann liest main() den Body wie jeder andere Melder.
    """
    try:
        with open(pfad, "r", encoding="utf-8", errors="replace") as f:
            text = f.read()
    except OSError as e:
        print("[report] Run log %s not readable (%s) — no finding."
              % (pfad, e), file=sys.stderr)
        return
    print(json.dumps(befund_mit_schluesseln(rote_pruefungen(text)), ensure_ascii=False))


# 4624 — A BUILD LOG (no gate phases): the native-android job (build-shell.sh:
# pnpm/vite, Gradle, the store-shell check, the pre-release upload) reported
# three times without a single readable line — the body carried no output at
# all, and none of the gate vocabularies above knows a Gradle or a pnpm error.
# bau_ursache() reads the job's own log and names the STAGE that broke and its
# sentence. Most specific first: the script's own `ERROR:` line (fail()), then
# the tools' own words, then a generic red line, then where the log stopped.
BAU_FEHLER_RE = re.compile(r"^\[[\w-]+\] ERROR: (.+)$")
BAU_LOG_RE = re.compile(r"^\[[\w-]+\] (?!ERROR: )(.+?)(?:…|\.\.\.)?\s*$")
BAU_STUFEN = [
    # (Stufe, Muster der Stufen-Zeile in build-shell.sh)
    ("web bundle", re.compile(r"^\[[\w-]+\] web bundle")),
    ("gradle", re.compile(r"^\[[\w-]+\] check\w+ \+ ")),
    ("publish", re.compile(r"^\[[\w-]+\] (?:built |kept in |upload try )")),
]


def _bau_stufe(zeilen, bis=None):
    """Die Stufe, in der das Protokoll bis Zeile `bis` zuletzt stand."""
    stufe = None
    for z in zeilen[:bis]:
        for name, muster in BAU_STUFEN:
            if muster.match(z):
                stufe = name
    return stufe


def bau_ursache(text):
    """(Stufe, Satz) des roten Schritts eines Bau-Protokolls — nie leer.

    Ein leeres Protokoll ist selbst eine Ursache: der Schritt schrieb nichts
    (er fiel vor dem ersten Befehl, oder das Protokoll ging nicht an).
    """
    zeilen = [z.rstrip() for z in ANSI_RE.sub("", (text or "").replace("\r", "")).split("\n")]
    voll = [z for z in zeilen if z.strip()]
    if not voll:
        return ("no output", "the build step wrote no output")
    for z in voll:
        if z.startswith("[build-timeout] "):
            return ("time limit", _satz(z[len("[build-timeout] "):]))
    for z in voll:
        m = re.match(r"^(no commit sha .+|\S+ is not on main — nothing is built)$", z)
        if m:
            return ("checkout", _satz(m.group(1)))
    fehler = [(i, m.group(1)) for i, m in enumerate(map(BAU_FEHLER_RE.match, voll)) if m]
    # Gradle: `* What went wrong:` und der Satz darunter; davor die rote Aufgabe.
    for i, z in enumerate(voll):
        if z.strip() == "* What went wrong:":
            satz = next((x.strip() for x in voll[i + 1:i + 4]
                         if x.strip() and not x.strip().startswith(">")), None)
            folge = next((x.strip()[2:] for x in voll[i + 1:i + 6]
                          if x.strip().startswith("> ")), None)
            aufgabe = next((m.group(1) for m in (re.match(r"^> Task (\S+) FAILED$", x.strip())
                                                  for x in voll[:i]) if m), None)
            # Kotlin/Java name the broken line themselves (`e: file:///…:12:5 …`).
            quelle = next((_satz(re.sub(r"^(?:e|error): (?:file://)?\S*?/native/", "native/", x.strip()))
                           for x in voll[:i] if re.match(r"^(?:e|error): \S", x.strip())), None)
            teile = [t for t in (satz, quelle or folge) if t]
            return ("gradle" + (" " + aufgabe if aufgabe else ""),
                    _satz(" — ".join(teile) or "Gradle failed"))
    if fehler:
        i, satz = fehler[-1]
        return (_bau_stufe(voll, i) or "build", _satz(satz))
    for i, z in enumerate(voll):
        m = re.match(r"^\s*(ERR_PNPM_\w+.*)$", z)
        if m:
            return ("web bundle", _satz(m.group(1)))
        if z.strip() == "error during build:" and i + 1 < len(voll):
            return ("web bundle", _satz(voll[i + 1]))
    saetze = _rot_saetze(voll)
    if saetze:
        return (_bau_stufe(voll) or "output", saetze[0])
    stand = [m.group(1) for m in map(BAU_LOG_RE.match, voll) if m]
    wo = _bau_stufe(voll) or "output"
    return (wo, _satz("ended red after: %s — last line: %s"
                      % (stand[-1] if stand else "(no step line)", voll[-1].strip())))


def bau_befund_ausgeben(pfad, ident):
    """Der Befund eines BAU-Protokolls als EINE JSON-Zeile, fuer REPORT_BEFUND.

    Anders als --befund nennt er IMMER eine Pruefung (`<melder>: <stufe>`) —
    auch ein fehlendes Protokoll ist ein Grund, den das Ticket sagt (4624).
    """
    try:
        with open(pfad, "r", encoding="utf-8", errors="replace") as f:
            text = f.read()
    except OSError:
        text = ""
    stufe, satz = bau_ursache(text)
    melder = (ident or "build").split("/")[0]
    befund = {"lesbar": True, "phase": None, "weitere": 0, "grund": None,
              "pruefungen": [{"pruefung": "%s: %s" % (melder, stufe), "zusicherung": satz}]}
    print(json.dumps(befund_mit_schluesseln(befund, ident=ident), ensure_ascii=False))


def befund_lesen(titel, text, payload, ident=None):
    """Der Befund: mitgegeben (REPORT_BEFUND / Feld `befund`) oder aus dem Text."""
    for roh in ((os.environ.get("REPORT_BEFUND") or "").strip(), payload.get("befund")):
        if not roh:
            continue
        try:
            befund = json.loads(roh) if isinstance(roh, str) else roh
            if isinstance(befund, dict) and isinstance(befund.get("pruefungen"), list):
                return befund
        except ValueError:
            pass
        print("[report] Finding passed in is unreadable — reading the text.")
    return rote_pruefungen(text, titel, ident)


def eigener_lauf_nennt(api, token, issue, lauf):
    """Does this issue name THIS run — in its body or a comment? (2786f)

    True also when the comments cannot be read: then it is not known, and an
    open report is the safe side. Without a named run (`RUN_URL` unset) there
    is nothing to compare, and nothing is held back.
    """
    nummer = issue.get("number")
    if not lauf or lauf == "(run not named)":
        return False
    if lauf in (issue.get("body") or ""):
        print("[resolved] #%s was written by this run — left open." % nummer)
        return True
    status, leib = request("GET", "%s/%s/comments" % (api, nummer), token)
    try:
        kommentare = json.loads(leib) if status == 200 and leib is not None else None
    except ValueError:
        kommentare = None
    if not isinstance(kommentare, list):
        print("[resolved] Comments of #%s not readable — left open." % nummer)
        return True
    if any(lauf in (k.get("body") or "") for k in kommentare if isinstance(k, dict)):
        print("[resolved] #%s carries a comment of this run — left open." % nummer)
        return True
    return False


def schliessen_wenn_gruen(titel_liste):
    """Closes the open reports under these titles — the job that writes them is green.

    Why (2737, 01.10.2026): since 2608u nothing closed a CI report any more.
    CC's intake makes ONE task per issue and writes nothing back, the old
    poller that closed issues with their task is gone. So every
    `[Deploy-Failure]` stayed open after the next green run: five stood open
    while the gate and the deploy had been green for hours, and the routine
    „Offene Fehler-Meldung der Prüfläufe" answered „ja" for a red that no
    longer existed. An open report has to mean: this is red NOW.

    What it may close, and only that: an OPEN issue whose title is EXACTLY one
    of the titles passed in. The caller passes the titles its own job reports
    on red — a green core flow gate closes „Core flow gate red", a green deploy
    „deploy failed"; nothing closes another job's report. A green job proves
    its own check on the current state: the gate resolves `origin/main` under
    the build lock and the runner runs one job at a time, so no older green
    can close a newer red. Nothing is lost by closing: CC's intake already
    holds the issue as a task, done or not, and a relapse opens a NEW issue,
    because closed ones silence nothing (offenes_issue_finden()).

    A RUN NEVER CLOSES ITS OWN REPORT (2786f). If a reporting step of this
    very run went on without failing it (a `continue-on-error`, an `exit` that
    moved), the job would end green and close the report it wrote a minute
    ago. So an issue whose body or comments name this run (`RUN_URL`) stays
    open; if the comments cannot be read, it stays open too — open is the safe
    side here.

    Each closed issue gets a comment first, naming the green run and the
    tested commit, so whoever opens it sees why it is closed. Every failure
    (no token, API gone, refused) is printed and ends here — a report that
    stays open is the old state, never a reason to turn a green run red.
    Returns the number of issues closed.
    """
    titel_menge = {t.strip() for t in titel_liste if t.strip()}
    api = repo_api()
    token = os.environ.get("FORGEJO_TOKEN") or ""
    if not titel_menge:
        print("[resolved] No title given — nothing to close.")
        return 0
    if not (api and token):
        print("[resolved] REPO_API or FORGEJO_TOKEN missing — open reports stay open.")
        return 0
    lauf = (os.environ.get("RUN_URL") or "").strip() or "(run not named)"
    commit = (os.environ.get("GEPRUEFT") or os.environ.get("COMMIT") or "").strip()
    offen = []
    for seite in range(1, MAX_PAGES + 1):
        frage = urllib.parse.urlencode({
            "state": "open", "type": "issues", "limit": PAGE_LIMIT, "page": seite,
        })
        status, leib = request("GET", "%s?%s" % (api, frage), token)
        if status != 200 or leib is None:
            print("[resolved] Open issues not readable — nothing closed.")
            return 0
        try:
            issues = json.loads(leib)
        except ValueError:
            print("[resolved] Issue list unreadable — nothing closed.")
            return 0
        if not isinstance(issues, list):
            print("[resolved] Issue list in an unknown form — nothing closed.")
            return 0
        offen += [i for i in issues if (i.get("title") or "").strip() in titel_menge
                  and not i.get("pull_request")]
        if len(issues) < PAGE_LIMIT:
            break
    geschlossen = 0
    for issue in offen:
        nummer = issue.get("number")
        if eigener_lauf_nennt(api, token, issue, lauf):
            continue
        kommentar = (
            "**Green again** — run %s tested %s green. What this report says no "
            "longer holds on the current state, so the workflow closes it. If it "
            "falls again, a new issue opens."
            % (lauf, "`%s`" % commit if commit else "the current state"))
        status, _ = request("POST", "%s/%s/comments" % (api, nummer), token,
                            {"body": kommentar})
        if not (status and 200 <= status < 300):
            print("[resolved] Comment on #%s failed — left open." % nummer)
            continue
        status, _ = request("PATCH", "%s/%s" % (api, nummer), token, {"state": "closed"})
        if status and 200 <= status < 300:
            geschlossen += 1
            print("[resolved] #%s closed: %s" % (nummer, issue.get("title")))
        else:
            print("[resolved] Closing #%s failed (HTTP %s) — left open." % (nummer, status))
    if not offen:
        print("[resolved] No open report under these titles.")
    return geschlossen


def main():
    """Meldet — und sagt, ob die Meldung angekommen ist.

    True heisst: ein Ticket steht (neu, oder das offene traegt die Wiederholung
    bzw. schweigt mit Absicht). False heisst: nichts ist angekommen. Nur
    REPORT_STRICT liest das; die Frage-Formen geben None.
    """
    if "--outdated" in sys.argv[1:]:
        ueberholt_ausgeben()
        return
    if sys.argv[1:2] == ["--resolved"]:
        schliessen_wenn_gruen(sys.argv[2:])
        return
    if "--kennung" in sys.argv[1:]:
        rest = [a for a in sys.argv[1:] if a != "--kennung"]
        kennung_ausgeben(rest[0] if rest else "/tmp/core-flows-gate.log")
        return
    if sys.argv[1:2] == ["--bau-befund"]:
        rest = sys.argv[2:]
        bau_befund_ausgeben(rest[0] if rest else "", rest[1] if len(rest) > 1 else None)
        return
    if "--befund" in sys.argv[1:]:
        rest = [a for a in sys.argv[1:] if a != "--befund"]
        befund_ausgeben(rest[0] if rest else "/tmp/core-flows-gate.log")
        return
    pfad = sys.argv[1] if len(sys.argv) > 1 else "/tmp/issue.json"
    api = repo_api()
    token = os.environ.get("FORGEJO_TOKEN") or ""

    if not token:
        print("SUPPORT_BOT_TOKEN not set — no failure issue can be created.")
        return False
    if not api:
        print("[report] REPO_API not set and not derivable — cannot report.")
        return False

    with open(pfad, "r", encoding="utf-8") as f:
        payload = json.load(f)
    titel = (payload.get("title") or "").strip()
    text = payload.get("body") or ""
    if not titel:
        print("[report] No title in the payload — cannot report.")
        return False

    # WELCHE Pruefung rot ist — daran haengt ab, ob ein offenes Ticket diese
    # Meldung stilllegen darf (Aufgabe 2213).
    ident = pruef_id(payload)
    befund = befund_lesen(titel, text, payload, ident)
    feld = befund_feld(befund)
    kennung = ((os.environ.get("REPORT_KENNUNG") or "").strip()
               or (payload.get("kennung") or "").strip()
               or kennung_aus_befund(befund, titel, ident))
    marke = kennung_marke(kennung)
    belegt = kennung_belegt(titel, kennung, ident)
    print("[report] Red check: %s%s"
          % (kennung, "" if belegt else " (not proven)"))

    # Vor allem anderen: hat dieser Lauf ueberhaupt noch etwas ueber den
    # aktuellen Stand zu sagen? Ein ueberholter Lauf schweigt ganz — auch kein
    # Kommentar an ein offenes Issue. "Schon wieder" waere schlicht falsch, wenn
    # der gemeldete Zustand zwei Commits alt ist. Der rote Lauf selbst bleibt in
    # der Forgejo-Liste samt Log stehen; verloren geht dabei nichts.
    if run_is_outdated(api, token):
        print("Outdated state — NO failure issue. The run of the tip checks the "
              "current state and reports itself if it is red.")
        return True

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
        print("Issue #%s is already open — this reporter does not repeat itself "
              "(REPORT_ONLY_NEW=1)." % nummer)
        return True

    if nummer is not None:
        if belegt:
            kopf = ("**Again** — the same red check (`%s`) occurred in "
                    "another run." % kennung)
        else:
            # Kein „derselbe Fehler": das waere eine Behauptung ohne Beleg
            # (Aufgabe 1644). Gleich ist nur, was hier steht.
            kopf = ("**Red again** under the same title (`%s`). Which "
                    "check is red could not be read from this run — so that "
                    "it is the same cause as above is NOT proven. The output "
                    "is below." % kennung)
        kommentar = (
            kopf + " This run opened NO new ticket but attaches "
            "itself here.\n\n" + feld + "\n\n" + text
        )
        status, _ = request("POST", "%s/%s/comments" % (api, nummer), token,
                            {"body": kommentar})
        if status and 200 <= status < 300:
            print("Issue #%s is already open — repeat attached as a comment, "
                  "no second ticket." % nummer)
            return True
        print("[report] Comment on #%s failed — opening an issue of its own "
              "so the report is not lost." % nummer)

    # Das Feld steht OBEN (2329): wer das Ticket oeffnet, liest zuerst, was rot
    # ist — nicht erst nach der Test-Ausgabe, die an der Stelle vorbeigerollt
    # sein kann. Die Kennung reist unsichtbar MIT (ohne sie hat der naechste
    # Lauf nichts zu vergleichen), der Befund ebenso (die Zentrale zaehlt ihn).
    leib_text = "%s\n\n%s\n\n%s\n%s\n" % (feld, text, marke, befund_marke(befund, titel, ident))
    status, leib = request("POST", api, token, {"title": titel, "body": leib_text})
    if status and 200 <= status < 300:
        try:
            neu = json.loads(leib).get("number")
        except (ValueError, AttributeError):
            neu = "?"
        print("Forgejo issue #%s opened — CC reads it as a task to: tester "
              "(forgejoIntake.ts)." % neu)
        return True
    print("[report] Issue could NOT be opened (HTTP %s)." % status)
    return False


if __name__ == "__main__":
    try:
        angekommen = main()
    except Exception as e:  # nie den ohnehin roten Lauf zusaetzlich stoeren
        print("[report] unexpected error: %s" % e)
        angekommen = False
    if angekommen is False and streng():
        print("[report] Report did NOT arrive — REPORT_STRICT=1, the run turns red.")
        sys.exit(1)
    sys.exit(0)
