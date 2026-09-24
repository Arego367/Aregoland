#!/usr/bin/env python3
"""Urteil des Nachbau-Waechters (Deckblatt 1398, S8).

Haelt den Fingerabdruck, der auf dem App-Server ausgeliefert ist (`hash` in
dist-<ziel>/version.json), gegen einen frischen Nachbau desselben Commits auf
dem Bau-Server (scripts/nachbau.sh --variieren). Beide muessen gleich sein —
fuer BEIDE Ziele, denn dev und app laufen durch dasselbe Rezept.

Aufruf:
  nachbau-waechter.py --commits <messung>
      gibt die ausgelieferten Commits aus, je einer pro Zeile (ohne Doppel).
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

TITEL = "[Nachbau-Failure] Ausgeliefertes Bündel lässt sich nicht nachbauen"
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
    """(commit, hash, dateien) oder None."""
    commit = hash_ = ""
    dateien = {}
    with open(pfad, encoding="utf-8", errors="replace") as f:
        for zeile in f:
            zeile = zeile.rstrip("\n")
            if zeile.startswith("nachbau-commit="):
                commit = zeile.split("=", 1)[1]
            elif zeile.startswith("nachbau-hash="):
                hash_ = zeile.split("=", 1)[1]
            elif zeile.startswith("datei "):
                m = DATEI.match(zeile[len("datei "):])
                if m:
                    dateien[m.group(2)] = m.group(1)
    if not HEX40.match(commit) or not HEX64.match(hash_):
        return None
    return commit, hash_, dateien


def commits(messung):
    gesehen = []
    for ziel in ZIELE:
        c = messung[ziel]["commit"]
        if c not in gesehen:
            gesehen.append(c)
    return gesehen


def dateien_vergleichen(server, nachbau):
    anders = sorted(p for p in nachbau if p in server and server[p] != nachbau[p])
    fehlt = sorted(p for p in nachbau if p not in server)
    return anders, fehlt


def beurteilen(messung, nachbauten):
    """Liste der Abweichungen (leer = alles gleich); None = unbrauchbar."""
    befunde = []
    for ziel in ZIELE:
        z = messung[ziel]
        nb = nachbauten.get(z["commit"])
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


def liste(pfade):
    zeilen = ["  * `%s`" % p for p in pfade[:MAX_DATEIEN]]
    if len(pfade) > MAX_DATEIEN:
        zeilen.append("  * … und %d weitere" % (len(pfade) - MAX_DATEIEN))
    return zeilen


def text(befunde):
    z = [
        "Der tägliche Nachbau-Wächter hat den ausgelieferten Commit auf dem Bau-Server "
        "frisch geklont und mit `scripts/nachbau.sh --variieren` gebaut — andere Uhr "
        "(+400 Tage), andere Zeitzone (UTC+14), andere Spracheinstellung, anderer Pfad. "
        "Das Ergebnis ist **nicht** dasselbe Bündel, das ausgeliefert ist. Damit kann "
        "auch ein Dritter unseren Fingerabdruck nicht nachbauen (S8, R9).",
        "",
    ]
    for b in befunde:
        z += [
            "**Ziel `%s`** — Commit `%s`" % (b["ziel"], b["commit"]),
            "* ausgeliefert: `%s`" % b["ausgeliefert"],
            "* nachgebaut: `%s`" % b["nachgebaut"],
        ]
        if b["anders"]:
            z.append("* Dateien mit anderem Inhalt (%d):" % len(b["anders"]))
            z += liste(b["anders"])
        if b["fehlt"]:
            z.append("* Im Nachbau, aber nicht ausgeliefert (%d):" % len(b["fehlt"]))
            z += liste(b["fehlt"])
        if not b["anders"] and not b["fehlt"]:
            z.append(
                "* Jede Datei ist inhaltlich gleich — die Abweichung steckt im Schnüren "
                "des Fingerabdrucks selbst (Reihenfolge, Rechte, Zeitstempel im tar), "
                "nicht im Bündel.")
        z.append("")
    z += [
        "**Nachstellen:** `scripts/nachbau.sh <commit> /var/tmp/nb-a` und "
        "`scripts/nachbau.sh <commit> /var/tmp/nb-b --variieren` (als root), dann "
        "`diff /var/tmp/nb-a/dateien.sha256 /var/tmp/nb-b/dateien.sha256`. Weicht erst "
        "der variierte Bau ab, sagt das, welche Bedingung durchschlägt: Uhr, Zeitzone, "
        "Sprache oder Pfad.",
        "",
        "Hintergrund: `0 App Module.md` Card 0.24, `REPRODUCE.md` im Repo.",
    ]
    return "\n".join(z)


def main(argv):
    if len(argv) == 3 and argv[1] == "--commits":
        messung = messung_lesen(argv[2])
        if messung is None:
            print("Messung unvollständig — ausgelieferter Commit oder Fingerabdruck fehlt.", file=sys.stderr)
            return 2
        for c in commits(messung):
            print(c)
        return 0
    if len(argv) < 3:
        print(__doc__, file=sys.stderr)
        return 2
    messung = messung_lesen(argv[1])
    if messung is None:
        print("Messung unvollständig.", file=sys.stderr)
        return 2
    nachbauten = {}
    for pfad in argv[2:]:
        nb = nachbau_lesen(pfad)
        if nb is None:
            print("Nachbau-Ausgabe %s ohne Commit oder Fingerabdruck." % pfad, file=sys.stderr)
            return 2
        nachbauten[nb[0]] = (nb[1], nb[2])
    befunde = beurteilen(messung, nachbauten)
    if befunde is None:
        print("Für einen ausgelieferten Commit fehlt der Nachbau.", file=sys.stderr)
        return 2
    for ziel in ZIELE:
        z = messung[ziel]
        print("[nachbau] %s: %s ausgeliefert %s, nachgebaut %s" % (
            ziel, z["commit"][:8], z["hash"][:12], nachbauten[z["commit"]][0][:12]))
    if not befunde:
        return 0
    with open(os.environ.get("NACHBAU_ISSUE", "/tmp/issue.json"), "w", encoding="utf-8") as f:
        json.dump({"title": TITEL, "body": text(befunde)}, f, ensure_ascii=False)
    return 1


if __name__ == "__main__":
    sys.exit(main(sys.argv))
