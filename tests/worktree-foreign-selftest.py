#!/usr/bin/env python3
"""Prueft das Urteil ueber den Arbeitsordner des App-Servers (1396d,
.forgejo/scripts/worktree-foreign.py).

Reine Rechen-Pruefung: die Forgejo-API ist durch eine erfundene Antwort
ersetzt, kein Netz, kein Server. Laeuft in Phase 0 des Kern-Ablauf-Gates.

Warum: das Urteil meldet einen Zustand, den sonst niemand meldet, und im
Normalfall tut es nichts. Verrutscht eine Regel, schweigt es bei einer fremden
Aenderung — oder meldet jede halbe Stunde einen gesunden Checkout.

Von Hand:  python3 tests/worktree-foreign-selftest.py
"""

import base64
import importlib.util
import json
import os
import sys
import tempfile

WURZEL = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
_spec = importlib.util.spec_from_file_location(
    "worktree_foreign", os.path.join(WURZEL, ".forgejo", "scripts", "worktree-foreign.py"))
w = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(w)

FEHLER = []
ROOT = "https://forge.test/api/v1/repos/o/r"
TIP = "a" * 40
KOPF = "b" * 40
MAIN_BLOB = "c" * 40
FREMD_BLOB = "d" * 40


def pruefe(beschreibung, bedingung):
    print("  %s  %s" % ("ok " if bedingung else "ROT", beschreibung))
    if not bedingung:
        FEHLER.append(beschreibung)


def api(bekannte_commits, dateien, kaputt=False):
    """Ersetzt melden.request: dateien = {pfad: blob} auf main."""
    def request(method, url, token, payload=None):
        if kaputt:
            return None, None
        if "/branches/" in url:
            return 200, json.dumps({"commit": {"id": TIP}})
        if "/git/commits/" in url:
            sha = url.rsplit("/", 1)[1]
            return (200, "{}") if sha in bekannte_commits else (404, "{}")
        if "/contents/" in url:
            pfad = w.urllib.parse.unquote(url.split("/contents/", 1)[1].split("?", 1)[0])
            if pfad in dateien:
                return 200, json.dumps({"sha": dateien[pfad]})
            return 404, "{}"
        return 404, "{}"
    w.melden.request = request


def lauf(messzeilen, **kw):
    api(**kw)
    with tempfile.TemporaryDirectory() as d:
        mess = os.path.join(d, "m.txt")
        ziel = os.path.join(d, "i.json")
        with open(mess, "w", encoding="utf-8") as f:
            f.write("\n".join(messzeilen) + "\n")
        sys.argv = ["x", mess, ziel, "--ort", "deploy"]
        os.environ["REPO_API"] = ROOT + "/issues"
        rc = w.main()
        meldung = json.load(open(ziel, encoding="utf-8")) if os.path.exists(ziel) else None
    return rc, meldung


diff = base64.b64encode(b"-  openFamily\n+  openFamily1\n").decode()
DATEI = "src/app/hooks/use-child-actions.ts"

rc, m = lauf(["arbeitsordner-kopf " + KOPF], bekannte_commits={KOPF}, dateien={})
pruefe("sauberer Checkout auf bekanntem Commit → keine Meldung", rc == 0 and m is None)

rc, m = lauf(["arbeitsordner-kopf " + KOPF, "arbeitsordner-datei %s %s" % (FREMD_BLOB, DATEI),
              "arbeitsordner-diff " + diff], bekannte_commits={KOPF}, dateien={DATEI: MAIN_BLOB})
pruefe("geaenderte Datei → Meldung", m is not None and DATEI in m["body"])
pruefe("die Meldung traegt den Diff als Beleg", m is not None and "openFamily1" in m["body"])
pruefe("die Meldung traegt den Arbeitsordner-Marker", m is not None and m["title"] == w.TITEL
       and m["title"].startswith("[Arbeitsordner-Failure]"))
pruefe("im Deploy steht, dass der Reset es gleich wegraeumt",
       m is not None and "git reset --hard" in m["body"])
kennung_a = m and m.get("kennung")

rc, m = lauf(["arbeitsordner-kopf " + KOPF, "arbeitsordner-datei %s %s" % (MAIN_BLOB, DATEI)],
             bekannte_commits={KOPF}, dateien={DATEI: MAIN_BLOB})
pruefe("Datei traegt genau main (Checkout haengt hinterher) → keine Meldung", m is None)

rc, m = lauf(["arbeitsordner-kopf " + KOPF, "arbeitsordner-datei geloescht " + DATEI],
             bekannte_commits={KOPF}, dateien={DATEI: MAIN_BLOB})
pruefe("geloeschte Datei, die main noch hat → Meldung", m is not None and "gelöscht" in m["body"])

rc, m = lauf(["arbeitsordner-kopf " + KOPF, "arbeitsordner-datei geloescht " + DATEI],
             bekannte_commits={KOPF}, dateien={})
pruefe("geloeschte Datei, die auf main ebenso fehlt → keine Meldung", m is None)

rc, m = lauf(["arbeitsordner-kopf " + KOPF], bekannte_commits=set(), dateien={})
pruefe("HEAD, den Forgejo nicht kennt (Commit nur auf dem Server) → Meldung",
       m is not None and "nicht kennt" in m["body"])

rc, m = lauf(["arbeitsordner-blind kein-HEAD"], bekannte_commits=set(), dateien={})
pruefe("blinde Messung → Meldung (keine Antwort ist ein Nein)",
       m is not None and "nicht messbar" in m["body"])

rc, m = lauf(["frontend app " + KOPF], bekannte_commits={KOPF}, dateien={})
pruefe("Messung ohne Arbeitsordner-Zeile → Meldung, nicht Schweigen", m is not None)

diff2 = base64.b64encode(b"-  openFamily\n+  openFamily2\n").decode()
rc, m = lauf(["arbeitsordner-kopf " + KOPF, "arbeitsordner-datei %s %s" % (FREMD_BLOB, DATEI),
              "arbeitsordner-diff " + diff2], bekannte_commits={KOPF}, dateien={DATEI: MAIN_BLOB})
pruefe("ein anderer Diff ergibt eine andere Kennung (neues Ticket statt Schweigen)",
       m is not None and kennung_a and m["kennung"] != kennung_a)

rc, m = lauf(["arbeitsordner-kopf " + KOPF, "arbeitsordner-datei %s %s" % (FREMD_BLOB, DATEI)],
             bekannte_commits={KOPF}, dateien={}, kaputt=True)
pruefe("API weg → Rueckgabe 0, der Deploy wird nicht angehalten", rc == 0)

rc, m = lauf(["arbeitsordner-kopf " + KOPF, "arbeitsordner-datei %s %s" % (FREMD_BLOB, "a b/Ü.md")],
             bekannte_commits={KOPF}, dateien={"a b/Ü.md": FREMD_BLOB})
pruefe("Pfad mit Leerzeichen und Umlaut wird richtig nachgeschlagen", m is None)

if FEHLER:
    print("\nArbeitsordner-Selbsttest ROT — %d Fall/Faelle." % len(FEHLER))
    sys.exit(1)
print("\nArbeitsordner-Selbsttest gruen.")
