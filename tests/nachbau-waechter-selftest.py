#!/usr/bin/env python3
"""Selbsttest des Nachbau-Waechter-Urteils (.forgejo/scripts/nachbau-waechter.py).

Laeuft im Waechter selbst, VOR dem Urteil: ein Urteil, das seinen eigenen Test
nicht besteht, macht den Lauf rot, und der Fehler-Zweig meldet das — statt
still „alles gleich" zu sagen.

Die Faelle, die zaehlen:
  * gleich → 0, keine Meldung
  * ein Ziel weicht ab → 1, Meldung nennt Ziel, beide Werte und die Datei
  * gleicher Inhalt, anderer Wert → 1, Meldung sagt „im Schnueren"
  * zwei Ziele auf verschiedenen Commits → beide Nachbauten werden gebraucht
  * Messung ohne Ende-Zeile, ohne Wert, Nachbau ohne Wert, fehlender Nachbau → 2
    (NIE 0: eine Absenz darf nicht wie „gleich" aussehen)
"""
import importlib.util
import json
import os
import sys
import tempfile

HIER = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location(
    "nw", os.path.join(HIER, "..", ".forgejo", "scripts", "nachbau-waechter.py"))
nw = importlib.util.module_from_spec(spec)
spec.loader.exec_module(nw)

C1 = "91e36cd297ec650ec70c54e73d7112e0cf226300"
C2 = "fd078d91afa0a917ad981f0c21d6e119a248f8cc"
H1 = "ca2c148ad4a18871bf264bf943ae9a92f807a91044463e8670524a34f2b87035"
H2 = "36c19fda84e91e5e9d0e221165d7da2961a3516a3a1ea6055e6a7dc338fe5b34"
F_A = "a" * 64
F_B = "b" * 64

tmp = tempfile.mkdtemp(prefix="nachbau-selftest-")
os.environ["NACHBAU_ISSUE"] = os.path.join(tmp, "issue.json")
fehler = []


def datei(name, inhalt):
    p = os.path.join(tmp, name)
    with open(p, "w", encoding="utf-8") as f:
        f.write(inhalt)
    return p


def messung(dev=(C1, H1), app=(C1, H1), ende=True, dateien_app=None):
    z = []
    for ziel, (c, h) in (("dev", dev), ("app", app)):
        z.append("ausgeliefert ziel=%s commit=%s hash=%s" % (ziel, c, h))
        for pfad, sha in (dateien_app if ziel == "app" and dateien_app else
                          {"./assets/main-app-x.js": F_A, "./bedienung/0 Übersicht Bedienung.md": F_A}).items():
            z.append("datei-%s %s  %s" % (ziel, sha, pfad))
    if ende:
        z.append("messung-ende")
    return datei("messung.txt", "\n".join(z) + "\n")


def nachbau(name, commit=C1, hash_=H1, dateien=None, ziel="dev"):
    z = ["→ Bau …", "nachbau-ziel=%s" % ziel, "nachbau-commit=%s" % commit, "nachbau-hash=%s" % hash_]
    for pfad, sha in (dateien or {"./assets/main-app-x.js": F_A, "./bedienung/0 Übersicht Bedienung.md": F_A}).items():
        z.append("datei %s  %s" % (sha, pfad))
    return datei(name, "\n".join(z) + "\n")


def fall(name, argv, erwartet, pruefe=None):
    if os.path.exists(os.environ["NACHBAU_ISSUE"]):
        os.remove(os.environ["NACHBAU_ISSUE"])
    ist = nw.main(["nachbau-waechter.py"] + argv)
    if ist != erwartet:
        fehler.append("%s: Ausgang %s, erwartet %s" % (name, ist, erwartet))
        return
    geschrieben = os.path.exists(os.environ["NACHBAU_ISSUE"])
    if (erwartet == 1) != geschrieben:
        fehler.append("%s: Meldung %s" % (name, "geschrieben" if geschrieben else "fehlt"))
        return
    if pruefe:
        with open(os.environ["NACHBAU_ISSUE"], encoding="utf-8") as f:
            issue = json.load(f)
        for teil in pruefe:
            if teil not in issue["body"]:
                fehler.append("%s: „%s\" fehlt im Text" % (name, teil))
        if issue["title"] != nw.TITEL:
            fehler.append("%s: Titel gewandert" % name)


def beide(n, commit=C1, hash_=H1, **kw):
    """Je Ziel ein Nachbau (3653c: dev und app sind verschiedene Buendel)."""
    return [nachbau(n + "-dev", commit, hash_, ziel="dev", **kw), nachbau(n + "-app", commit, hash_, ziel="app", **kw)]


# gleich
fall("gleich", [messung()] + beide("n1"), 0)

# ein Ziel weicht ab, eine Datei anders
fall("abweichung", [messung(app=(C1, H2), dateien_app={"./assets/main-app-x.js": F_B})] + beide("n1"), 1,
     ["Target `app`", H1, H2, "./assets/main-app-x.js"])

# beide Werte ungleich, Dateien alle gleich → Schnueren
fall("schnueren", [messung(dev=(C1, H2), app=(C1, H2))] + beide("n1"), 1,
     ["how the fingerprint itself is packed", "Target `dev`", "Target `app`"])

# 3653c: derselbe Commit, aber nur dev nachgebaut → unbrauchbar (das app-Buendel ist ein anderes)
fall("nur-dev-nachgebaut", [messung(), nachbau("n1")], 2)
# dev und app verschieden auf demselben Commit, jedes gegen seinen eigenen Nachbau → gleich
fall("ziele-verschieden", [messung(dev=(C1, H2), app=(C1, H1)), nachbau("d", C1, H2, ziel="dev"), nachbau("a", C1, H1, ziel="app")], 0)
# ein Nachbau ohne Ziel ist unbrauchbar
fall("nachbau-ohne-ziel", [messung(), datei("oz.txt", "nachbau-commit=%s\nnachbau-hash=%s\n" % (C1, H1))], 2)

# zwei Commits: nur einer nachgebaut → unbrauchbar; beide → gleich
m2 = messung(dev=(C2, H2), app=(C1, H1))
fall("fehlender-nachbau", [m2, nachbau("n1", ziel="app")], 2)
fall("zwei-commits", [m2, nachbau("n1", ziel="app"), nachbau("n2", C2, H2, ziel="dev")], 0)

# --commits: je Ziel eine Zeile, dev zuerst
from io import StringIO
alt = sys.stdout
sys.stdout = StringIO()
rc = nw.main(["x", "--commits", m2])
out = sys.stdout.getvalue()
sys.stdout = alt
if rc != 0 or out.splitlines() != ["dev " + C2, "app " + C1]:
    fehler.append("--commits zwei: %s %r" % (rc, out))
sys.stdout = StringIO()
rc = nw.main(["x", "--commits", messung()])
out = sys.stdout.getvalue()
sys.stdout = alt
if rc != 0 or out.splitlines() != ["dev " + C1, "app " + C1]:
    fehler.append("--commits einer: %s %r" % (rc, out))

# Absenzen sind nie „gleich"
fall("ohne-ende", [messung(ende=False), nachbau("n1")], 2)
fall("ohne-wert", [messung(app=(C1, ""))] + beide("n1"), 2)
fall("ohne-commit", [messung(dev=("", H1))] + beide("n1"), 2)
fall("nachbau-ohne-wert", [messung(), nachbau("n1", hash_=""), nachbau("n1a", ziel="app")], 2)
fall("nachbau-leer", [messung(), datei("leer.txt", "")], 2)
fall("ohne-nachbau", [messung()], 2)
if nw.main(["x", "--commits", messung(ende=False)]) != 2:
    fehler.append("--commits ohne Ende nicht 2")

if fehler:
    print("nachbau-waechter-selftest: ROT")
    for f in fehler:
        print("  ✗ " + f)
    sys.exit(1)
print("nachbau-waechter-selftest: grün (16 Fälle)")
