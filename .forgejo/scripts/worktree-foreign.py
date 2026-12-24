#!/usr/bin/env python3
"""Urteil ueber den Arbeitsordner des App-Servers (Aufgabe 1396d).

Die Messung (worktree-measure.sh) laeuft auf dem App-Server und meldet, welche
verfolgten Dateien in /root/Aregoland von HEAD abweichen, samt Diff. GEURTEILT
wird hier, auf dem Runner, gegen die Spitze von main aus der Forgejo-API — nicht
gegen den Checkout, dessen Abweichung gerade die Frage ist (S9).

Warum es das braucht: jeder Deploy macht auf dem App-Server `git reset --hard`.
Eine dort geaenderte Datei wirkt bis dahin (der Signaling-Container wird aus
diesem Ordner gebaut, restart-signaling.sh), und danach ist sie spurlos weg.
Darum traegt die Meldung den Diff selbst — sie ist der Beleg, der den Reset
ueberlebt.

Fremd ist:
  * eine abweichende Datei, deren Inhalt NICHT dem auf main entspricht — eine
    Datei, die genau main traegt, ist nur ein Checkout, der hinterherhaengt;
  * ein HEAD, den Forgejo nicht kennt — ein Commit, der nur dort entstanden ist.
  * Ist die Messung blind, wird das gemeldet: keine Antwort ist ein Nein (S10) —
    unter eigenem Titel und mit dem Grund, nicht als fremde Aenderung (7005).

Aufruf:
  worktree-foreign.py <messdatei> <issue.json> --ort waechter|deploy

Rueckgabe immer 0 — auch im Deploy darf dieses Urteil den Lauf nicht anhalten:
der Reset danach ist ja richtig, er soll nur nicht der Einzige sein, der es
weiss. Ob gemeldet wird, steht allein daran, ob <issue.json> geschrieben ist.

Umgebung: REPO_API (…/repos/<owner>/<repo>/issues), FORGEJO_TOKEN,
          WATCHDOG_BRANCH (optional, Standard "main").
"""

import base64
import hashlib
import importlib.util
import json
import os
import re
import sys
import urllib.parse

HERE = os.path.dirname(os.path.abspath(__file__))
_spec = importlib.util.spec_from_file_location(
    "report_failure", os.path.join(HERE, "report-failure.py"))
melden = importlib.util.module_from_spec(_spec)
_spec.loader.exec_module(melden)

TITEL = "[Worktree-Failure] Foreign change in the app server checkout"
# 2459a — die Pruef-Kennung, unter der die Zentrale zaehlt: sprachneutral, nie der Titel.
ID = "worktree/foreign"
# 7005: a measurement that never ran has seen nothing foreign — it gets its own
# title and id, or the reader looks for an intruder where a call failed (#3946).
TITEL_BLIND = "[Worktree-Failure] App server checkout not measured"
ID_BLIND = "worktree/not-measured"
SHA = re.compile(r"^[0-9a-f]{40}$")


def messung_lesen(pfad):
    """{"kopf": sha|None, "dateien": [(blob|"geloescht"|None, pfad)], "diff": bytes, "blind": grund|None}"""
    ergebnis = {"kopf": None, "dateien": [], "diff": b"", "blind": None}
    try:
        with open(pfad, "r", encoding="utf-8", errors="replace") as f:
            zeilen = f.read().splitlines()
    except OSError as e:
        ergebnis["blind"] = "measurement file not readable (%s)" % e
        return ergebnis
    for zeile in zeilen:
        art, _, rest = zeile.partition(" ")
        if art == "arbeitsordner-kopf":
            ergebnis["kopf"] = rest.strip() if SHA.match(rest.strip()) else None
        elif art == "arbeitsordner-blind":
            ergebnis["blind"] = rest.strip() or "no reason given"
        elif art == "arbeitsordner-datei":
            blob, _, datei = rest.partition(" ")
            if blob != "geloescht" and not SHA.match(blob):
                blob = None
            ergebnis["dateien"].append((blob, datei))
        elif art == "arbeitsordner-diff":
            try:
                ergebnis["diff"] = base64.b64decode(rest.strip())
            except ValueError:
                ergebnis["diff"] = b""
    if ergebnis["kopf"] is None and ergebnis["blind"] is None:
        ergebnis["blind"] = "no arbeitsordner-kopf line in the measurement"
    return ergebnis


def blob_auf_main(root, token, tip, datei):
    """("ok", blob) | ("fehlt", None) | ("unklar", None) — Git-Kennung auf main."""
    url = "%s/contents/%s?%s" % (root, urllib.parse.quote(datei),
                                 urllib.parse.urlencode({"ref": tip}))
    status, leib = melden.lesen(url, token)
    if status == 404:
        return "fehlt", None
    if status != 200 or not leib:
        return "unklar", None
    try:
        daten = json.loads(leib)
    except ValueError:
        return "unklar", None
    if isinstance(daten, dict) and SHA.match((daten.get("sha") or "").lower()):
        return "ok", daten["sha"].lower()
    return "unklar", None


def commit_bekannt(root, token, sha):
    """True / False / None (nicht feststellbar)."""
    url = "%s/git/commits/%s" % (root, sha)
    status, _ = melden.lesen(url, token)
    if status == 200:
        return True
    if status in (404, 422):
        return False
    return None


def zaun(text):
    lang = 5
    while "~" * lang in text:
        lang += 1
    return "~" * lang


def urteilen(messung, root, token, tip):
    """Liste der Befunde als (Art, Ort, Textzeile) — leer heisst: nichts Fremdes.
    Art und Ort nennen den Befund im Feld des Tickets (6357, befund())."""
    befunde = []
    kopf = messung["kopf"]
    bekannt = commit_bekannt(root, token, kopf)
    if bekannt is False:
        befunde.append(("HEAD unknown to Forgejo", "HEAD", "`HEAD` stands at `%s` — a commit Forgejo **does not know**. "
                       "It came into being on the app server itself." % kopf))
    elif bekannt is None:
        befunde.append(("HEAD not looked up", "HEAD", "Whether `HEAD` (`%s`) is a commit of ours could not be looked up "
                       "on Forgejo — reported instead of guessed." % kopf))
    for blob, datei in messung["dateien"]:
        art, haupt = blob_auf_main(root, token, tip, datei)
        if blob is not None and blob != "geloescht" and art == "ok" and haupt == blob:
            continue  # traegt genau main — ein Checkout, der hinterherhaengt
        if blob == "geloescht" and art == "fehlt":
            continue  # auf main ebenso weg
        auf_main = {"ok": "`%s`" % (haupt or "")[:12], "fehlt": "does not exist",
                    "unklar": "not retrievable"}[art]
        befunde.append(("file differs from main", datei, "`%s` — on the app server %s, on main %s" % (
            datei, "deleted" if blob == "geloescht" else "`%s`" % (blob or "?")[:12],
            auf_main)))
    return befunde


def text_bauen(befunde, messung, tip, ort):
    zeilen = []
    if ort == "deploy":
        zeilen.append("Measured **in the deploy, right before `git reset --hard`**. The reset "
                      "now clears this change away — the diff below is then the only "
                      "proof that it was there.")
    else:
        zeilen.append("Measured by the **deploy watchdog** (every 30 minutes). Until the next "
                      "deploy the change takes effect: the signaling container is built from "
                      "this folder (`restart-signaling.sh`).")
    zeilen.append("")
    zeilen.append("Checkout `/root/Aregoland` on the app server, `HEAD` `%s`; compared "
                  "against the tip of main from the Forgejo API, `%s`." % (
                      messung["kopf"] or "?", tip))
    zeilen.append("")
    zeilen += ["* " + b for (_, _, b) in befunde]
    diff = messung["diff"].decode("utf-8", "replace")
    if diff:
        z = zaun(diff)
        zeilen += ["", "**What is different** (`git diff HEAD`, capped at 60,000 bytes):", "",
                   z + "diff", diff.rstrip("\n"), z]
    zeilen += ["",
               "**What to do:** find out who did it and whether it was intended. If the "
               "change does not come from us, it does not belong on the server — and whoever "
               "has root there could have touched other things too.",
               "",
               "**Limits of this measurement** (card 2.9.4): it runs on the machine it "
               "checks — whoever has root there can lie to it. It catches the careless "
               "case and secures the trail; it does not stop a determined attacker. "
               "Untracked files (`dist-*/`, `/etc/nginx/conf.d/`) it does not see — the "
               "delivery check over HTTPS checks those."]
    return "\n".join(zeilen)


def meldung_blind(grund, tip, ort):
    if ort == "deploy":
        wann = ("The measurement **in the deploy, right before `git reset --hard`**, gave no "
                "result. The deploy went on; whether a tracked file had been changed there can "
                "no longer be seen after the reset.")
    else:
        wann = ("The measurement of the **deploy watchdog** gave no result. It measures again "
                "every 30 minutes.")
    text = "\n".join([
        wann, "",
        "**Nothing foreign was seen** — nothing was seen at all.", "",
        "* Reason: `%s`" % grund.replace("`", "'"),
        "* Checkout `/root/Aregoland` on the app server; tip of main `%s`." % tip, "",
        "**What to do:** find out why the call failed; its full output is in the log of this "
        "run. The way: `aregoland-align measure` on the app server, which runs "
        "`.forgejo/scripts/worktree-measure.sh` of main."])
    # One kennung for every reason: git's messages carry commits, each would
    # open a ticket of its own.
    return {"title": TITEL_BLIND, "id": ID_BLIND, "body": text,
            "kennung": "arbeitsordner not measured",
            "befund": {"lesbar": True, "phase": None, "weitere": 0, "grund": None,
                       "pruefungen": [{"pruefung": "worktree: not measured",
                                       "zusicherung": "work folder"}]}}


def main():
    args = sys.argv[1:]
    ort = "waechter"
    if "--ort" in args:
        i = args.index("--ort")
        ort = args[i + 1] if i + 1 < len(args) else ort
        del args[i:i + 2]
    mess_pfad = args[0] if args else "/tmp/arbeitsordner.txt"
    ziel_pfad = args[1] if len(args) > 1 else "/tmp/issue-arbeitsordner.json"
    api = (os.environ.get("REPO_API") or "").rstrip("/")
    token = os.environ.get("FORGEJO_TOKEN") or ""
    branch = (os.environ.get("WATCHDOG_BRANCH") or "main").strip() or "main"

    root = melden.repo_root(api)
    if root is None:
        print("[worktree] REPO_API is missing or does not have the expected form — no verdict.")
        return 0
    zweig = melden.read_json("%s/branches/%s" % (root, urllib.parse.quote(branch)), token)
    tip = (((zweig or {}).get("commit") or {}).get("id") or "").strip().lower()
    if not SHA.match(tip):
        print("[worktree] tip of '%s' not retrievable — no verdict." % branch)
        return 0

    messung = messung_lesen(mess_pfad)
    if messung["blind"]:
        with open(ziel_pfad, "w", encoding="utf-8") as f:
            json.dump(meldung_blind(messung["blind"], tip, ort), f, ensure_ascii=False)
        print("[worktree] NOT MEASURED: %s" % messung["blind"])
        print("[worktree] REPORT written to %s" % ziel_pfad)
        return 0
    befunde = urteilen(messung, root, token, tip)
    if not befunde:
        print("[worktree] HEAD %s, %d differing file(s), all as on main — "
              "nothing foreign." % ((messung["kopf"] or "?")[:8], len(messung["dateien"])))
        return 0

    # Die Kennung ist der ZUSTAND: derselbe Diff bleibt ein Ticket, ein anderer
    # macht ein neues auf (report-failure.py, Doppel-Sperre je Kennung).
    zustand = hashlib.sha1(("%s\n%s\n%s" % (
        messung["kopf"], messung["blind"],
        "\n".join("%s %s" % d for d in sorted(messung["dateien"], key=lambda d: d[1])))
    ).encode("utf-8") + messung["diff"]).hexdigest()[:16]
    payload = {"title": TITEL, "id": ID, "body": text_bauen(befunde, messung, tip, ort),
               "kennung": "arbeitsordner %s" % zustand,
               # 6357: the finding NAMED — without it the reader found no red
               # step and the ledger booked „nicht ablesbar :: worktree/foreign".
               "befund": {"lesbar": True, "phase": None, "weitere": 0, "grund": None,
                          "pruefungen": [{"pruefung": "worktree: " + art, "zusicherung": wo}
                                         for (art, wo, _) in befunde]}}
    with open(ziel_pfad, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)
    for (_, _, b) in befunde:
        print("[worktree] FOREIGN: %s" % b)
    print("[worktree] REPORT written to %s" % ziel_pfad)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # nie den Lauf stoeren, der es aufruft
        print("[worktree] unexpected error: %s" % e)
        sys.exit(0)
