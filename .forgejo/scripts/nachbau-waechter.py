#!/usr/bin/env python3
"""Urteil des Nachbau-Waechters (Deckblatt 1398, S8).

Haelt den Fingerabdruck, der auf dem App-Server ausgeliefert ist (`hash` in
dist-<ziel>/version.json), gegen einen frischen Nachbau desselben Commits auf
dem Bau-Server (scripts/nachbau.sh --variieren --ziel <ziel>). Beide muessen
gleich sein — fuer BEIDE Ziele. Seit 3653c baut jedes Ziel sein eigenes
Buendel (dev = die Test-App mit dem Testmodus, app = das Store-Buendel ohne
ihn), also wird jedes Ziel fuer sich nachgebaut, auch auf demselben Commit.

Aufruf:
  nachbau-waechter.py --commits <messung>
      gibt je Ziel eine Zeile `<ziel> <commit>` aus, dev zuerst.
      Ausgang 2, wenn die Messung unvollstaendig ist.
  nachbau-waechter.py <messung> <nachbau-ausgabe>...
      Ausgang 0 = alles gleich, keine Meldung.
      Ausgang 1 = Befund, /tmp/issue.json ist geschrieben.
      Ausgang 2 = Messung oder Nachbau unbrauchbar — der Aufrufer meldet das
                  als gescheiterten Waechter, nie als „alles gleich".
"""
import json
import os
import re
import sys

TITEL = "[Rebuild-Failure] The delivered bundle cannot be rebuilt"
# 2459a — die Pruef-Kennung, unter der die Zentrale zaehlt: sprachneutral, nie der Titel.
ID = "rebuild-watchdog/mismatch"
ZIELE = ("dev", "app")
HEX40 = re.compile(r"^[0-9a-f]{40}$")
HEX64 = re.compile(r"^[0-9a-f]{64}$")
DATEI = re.compile(r"^([0-9a-f]{64})  (.+)$")
MAX_DATEIEN = 20


def messung_lesen(pfad):
    """ziel -> {commit, hash, dateien}; None, wenn etwas fehlt."""
    ziele = {}
    ende = False
    with open(pfad, encoding="utf-8", errors="replace") as f:
        for zeile in f:
            zeile = zeile.rstrip("\n")
            if zeile == "messung-ende":
                ende = True
            elif zeile.startswith("ausgeliefert "):
                felder = dict(t.split("=", 1) for t in zeile.split()[1:] if "=" in t)
                ziele[felder.get("ziel", "")] = {
                    "commit": felder.get("commit", ""),
                    "hash": felder.get("hash", ""),
                    "dateien": {},
                }
            else:
                for ziel in ZIELE:
                    praefix = "datei-%s " % ziel
                    if zeile.startswith(praefix) and ziel in ziele:
                        m = DATEI.match(zeile[len(praefix):])
                        if m:
                            ziele[ziel]["dateien"][m.group(2)] = m.group(1)
    if not ende:
        return None
    for ziel in ZIELE:
        z = ziele.get(ziel)
        if not z or not HEX40.match(z["commit"]) or not HEX64.match(z["hash"]):
            return None
    return ziele


def nachbau_lesen(pfad):
    """(ziel, commit, hash, dateien) oder None."""
    ziel = commit = hash_ = ""
    dateien = {}
    with open(pfad, encoding="utf-8", errors="replace") as f:
        for zeile in f:
            zeile = zeile.rstrip("\n")
            if zeile.startswith("nachbau-ziel="):
                ziel = zeile.split("=", 1)[1]
            elif zeile.startswith("nachbau-commit="):
                commit = zeile.split("=", 1)[1]
            elif zeile.startswith("nachbau-hash="):
                hash_ = zeile.split("=", 1)[1]
            elif zeile.startswith("datei "):
                m = DATEI.match(zeile[len("datei "):])
                if m:
                    dateien[m.group(2)] = m.group(1)
    if ziel not in ZIELE or not HEX40.match(commit) or not HEX64.match(hash_):
        return None
    return ziel, commit, hash_, dateien


def commits(messung):
    """Je Ziel (ziel, commit) — jedes Ziel hat sein eigenes Buendel (3653c)."""
    return [(ziel, messung[ziel]["commit"]) for ziel in ZIELE]


def dateien_vergleichen(server, nachbau):
    anders = sorted(p for p in nachbau if p in server and server[p] != nachbau[p])
    fehlt = sorted(p for p in nachbau if p not in server)
    return anders, fehlt


def beurteilen(messung, nachbauten):
    """Liste der Abweichungen (leer = alles gleich); None = unbrauchbar."""
    befunde = []
    for ziel in ZIELE:
        z = messung[ziel]
        nb = nachbauten.get((ziel, z["commit"]))
        if nb is None:
            return None
        hash_, dateien = nb
        if hash_ == z["hash"]:
            continue
        anders, fehlt = dateien_vergleichen(z["dateien"], dateien)
        befunde.append({
            "ziel": ziel,
            "commit": z["commit"],
            "ausgeliefert": z["hash"],
            "nachgebaut": hash_,
            "anders": anders,
            "fehlt": fehlt,
        })
    return befunde


def befund(befunde):
    """6357 — the finding NAMED for report-failure.py (field `befund`): one
    check per target whose rebuild differs. Without it the reader found no
    red step in the body and the report read „nicht ablesbar"."""
    return {"lesbar": True, "phase": None, "weitere": 0, "grund": None,
            "pruefungen": [{"pruefung": "rebuild-watchdog: bundle differs (%s)" % b["ziel"],
                            "zusicherung": "%d file(s) differ, %d only in the rebuild"
                                           % (len(b["anders"]), len(b["fehlt"]))}
                           for b in befunde]}


def liste(pfade):
    zeilen = ["  * `%s`" % p for p in pfade[:MAX_DATEIEN]]
    if len(pfade) > MAX_DATEIEN:
        zeilen.append("  * … and %d more" % (len(pfade) - MAX_DATEIEN))
    return zeilen


def text(befunde):
    z = [
        "The daily rebuild watchdog cloned the delivered commit fresh on the build server "
        "and built it with `scripts/nachbau.sh --variieren` — different clock "
        "(+400 days), different time zone (UTC+14), different locale, different path. "
        "The result is **not** the same bundle that is delivered. So a third party "
        "cannot rebuild our fingerprint either (S8, R9).",
        "",
    ]
    for b in befunde:
        z += [
            "**Target `%s`** — commit `%s`" % (b["ziel"], b["commit"]),
            "* delivered: `%s`" % b["ausgeliefert"],
            "* rebuilt: `%s`" % b["nachgebaut"],
        ]
        if b["anders"]:
            z.append("* Files with different content (%d):" % len(b["anders"]))
            z += liste(b["anders"])
        if b["fehlt"]:
            z.append("* In the rebuild, but not delivered (%d):" % len(b["fehlt"]))
            z += liste(b["fehlt"])
        if not b["anders"] and not b["fehlt"]:
            z.append(
                "* Every file has the same content — the difference lies in how the "
                "fingerprint itself is packed (order, permissions, timestamps in the tar), "
                "not in the bundle.")
        z.append("")
    z += [
        "**Reproduce:** `scripts/nachbau.sh <commit> /var/tmp/nb-a` and "
        "`scripts/nachbau.sh <commit> /var/tmp/nb-b --variieren` (as root), then "
        "`diff /var/tmp/nb-a/dateien.sha256 /var/tmp/nb-b/dateien.sha256`. If only the "
        "varied build differs, that tells which condition breaks through: clock, time "
        "zone, locale or path.",
        "",
        "Background: `0 App Module.md` card 0.24, `REPRODUCE.md` in the repo.",
    ]
    return "\n".join(z)


def main(argv):
    if len(argv) == 3 and argv[1] == "--commits":
        messung = messung_lesen(argv[2])
        if messung is None:
            print("Measurement incomplete — delivered commit or fingerprint is missing.", file=sys.stderr)
            return 2
        for ziel, c in commits(messung):
            print("%s %s" % (ziel, c))
        return 0
    if len(argv) < 3:
        print(__doc__, file=sys.stderr)
        return 2
    messung = messung_lesen(argv[1])
    if messung is None:
        print("Measurement incomplete.", file=sys.stderr)
        return 2
    nachbauten = {}
    for pfad in argv[2:]:
        nb = nachbau_lesen(pfad)
        if nb is None:
            print("Rebuild output %s without commit or fingerprint." % pfad, file=sys.stderr)
            return 2
        nachbauten[(nb[0], nb[1])] = (nb[2], nb[3])
    befunde = beurteilen(messung, nachbauten)
    if befunde is None:
        print("The rebuild of a delivered commit is missing.", file=sys.stderr)
        return 2
    for ziel in ZIELE:
        z = messung[ziel]
        print("[rebuild] %s: %s delivered %s, rebuilt %s" % (
            ziel, z["commit"][:8], z["hash"][:12], nachbauten[(ziel, z["commit"])][0][:12]))
    if not befunde:
        return 0
    with open(os.environ.get("NACHBAU_ISSUE", "/tmp/issue.json"), "w", encoding="utf-8") as f:
        json.dump({"title": TITEL, "id": ID, "body": text(befunde),
                   "befund": befund(befunde)}, f, ensure_ascii=False)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
