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
  * Ist die Messung blind, wird das gemeldet: keine Antwort ist ein Nein (S10).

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

TITEL = "[Arbeitsordner-Failure] Fremde Änderung im Checkout des App-Servers"
SHA = re.compile(r"^[0-9a-f]{40}$")


def messung_lesen(pfad):
    """{"kopf": sha|None, "dateien": [(blob|"geloescht"|None, pfad)], "diff": bytes, "blind": grund|None}"""
    ergebnis = {"kopf": None, "dateien": [], "diff": b"", "blind": None}
    try:
        with open(pfad, "r", encoding="utf-8", errors="replace") as f:
            zeilen = f.read().splitlines()
    except OSError as e:
        ergebnis["blind"] = "Messdatei nicht lesbar (%s)" % e
        return ergebnis
    for zeile in zeilen:
        art, _, rest = zeile.partition(" ")
        if art == "arbeitsordner-kopf":
            ergebnis["kopf"] = rest.strip() if SHA.match(rest.strip()) else None
        elif art == "arbeitsordner-blind":
            ergebnis["blind"] = rest.strip() or "ohne Grund"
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
        ergebnis["blind"] = "keine arbeitsordner-kopf-Zeile in der Messung"
    return ergebnis


def blob_auf_main(root, token, tip, datei):
    """("ok", blob) | ("fehlt", None) | ("unklar", None) — Git-Kennung auf main."""
    url = "%s/contents/%s?%s" % (root, urllib.parse.quote(datei),
                                 urllib.parse.urlencode({"ref": tip}))
    status, leib = melden.request("GET", url, token)
    if status in (401, 403):
        status, leib = melden.request("GET", url, None)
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
    status, _ = melden.request("GET", url, token)
    if status in (401, 403):
        status, _ = melden.request("GET", url, None)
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
    """Liste der Befunde als Textzeilen — leer heisst: nichts Fremdes."""
    befunde = []
    if messung["blind"]:
        befunde.append("Der Arbeitsordner war **nicht messbar**: %s. Was dort liegt, "
                       "weiß gerade niemand." % messung["blind"])
        return befunde
    kopf = messung["kopf"]
    bekannt = commit_bekannt(root, token, kopf)
    if bekannt is False:
        befunde.append("`HEAD` steht auf `%s` — einen Commit, den Forgejo **nicht kennt**. "
                       "Er ist auf dem App-Server selbst entstanden." % kopf)
    elif bekannt is None:
        befunde.append("Ob `HEAD` (`%s`) ein Commit von uns ist, ließ sich bei Forgejo "
                       "nicht nachsehen — gemeldet statt geraten." % kopf)
    for blob, datei in messung["dateien"]:
        art, haupt = blob_auf_main(root, token, tip, datei)
        if blob is not None and blob != "geloescht" and art == "ok" and haupt == blob:
            continue  # traegt genau main — ein Checkout, der hinterherhaengt
        if blob == "geloescht" and art == "fehlt":
            continue  # auf main ebenso weg
        auf_main = {"ok": "`%s`" % (haupt or "")[:12], "fehlt": "gibt es nicht",
                    "unklar": "nicht abrufbar"}[art]
        befunde.append("`%s` — auf dem App-Server %s, auf main %s" % (
            datei, "gelöscht" if blob == "geloescht" else "`%s`" % (blob or "?")[:12],
            auf_main))
    return befunde


def text_bauen(befunde, messung, tip, ort):
    zeilen = []
    if ort == "deploy":
        zeilen.append("Gemessen **im Deploy, unmittelbar vor `git reset --hard`**. Der Reset "
                      "räumt diese Änderung jetzt weg — der Diff unten ist danach der "
                      "einzige Beleg, dass sie da war.")
    else:
        zeilen.append("Gemessen vom **Deploy-Wächter** (alle 30 Minuten). Bis zum nächsten "
                      "Deploy wirkt die Änderung: der Signaling-Container wird aus diesem "
                      "Ordner gebaut (`restart-signaling.sh`).")
    zeilen.append("")
    zeilen.append("Checkout `/root/Aregoland` auf dem App-Server, `HEAD` `%s`; verglichen "
                  "gegen die Spitze von main aus der Forgejo-API, `%s`." % (
                      messung["kopf"] or "?", tip))
    zeilen.append("")
    zeilen += ["* " + b for b in befunde]
    diff = messung["diff"].decode("utf-8", "replace")
    if diff:
        z = zaun(diff)
        zeilen += ["", "**Was anders ist** (`git diff HEAD`, gekappt auf 60 000 Bytes):", "",
                   z + "diff", diff.rstrip("\n"), z]
    zeilen += ["",
               "**Was zu tun ist:** herausfinden, wer das war und ob es gewollt ist. Kommt "
               "die Änderung nicht von uns, gehört sie nicht auf den Server — und wer dort "
               "Wurzelrechte hat, konnte auch anderes anfassen.",
               "",
               "**Grenzen dieser Messung** (Card 2.9.4): Sie läuft auf der Maschine, die sie "
               "prüft — wer dort Wurzelrechte hat, kann sie belügen. Sie fängt den "
               "unbedachten Fall und sichert die Spur; einen entschlossenen Angreifer hält "
               "sie nicht auf. Ungetrackte Dateien (`dist-*/`, `/etc/nginx/conf.d/`) sieht "
               "sie nicht — die prüft der Abgleich über HTTPS."]
    return "\n".join(zeilen)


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
        print("[arbeitsordner] REPO_API fehlt oder hat nicht die erwartete Form — kein Urteil.")
        return 0
    zweig = melden.read_json("%s/branches/%s" % (root, urllib.parse.quote(branch)), token)
    tip = (((zweig or {}).get("commit") or {}).get("id") or "").strip().lower()
    if not SHA.match(tip):
        print("[arbeitsordner] Spitze von '%s' nicht abrufbar — kein Urteil." % branch)
        return 0

    messung = messung_lesen(mess_pfad)
    befunde = urteilen(messung, root, token, tip)
    if not befunde:
        print("[arbeitsordner] HEAD %s, %d abweichende Datei(en), alle wie auf main — "
              "nichts Fremdes." % ((messung["kopf"] or "?")[:8], len(messung["dateien"])))
        return 0

    # Die Kennung ist der ZUSTAND: derselbe Diff bleibt ein Ticket, ein anderer
    # macht ein neues auf (report-failure.py, Doppel-Sperre je Kennung).
    zustand = hashlib.sha1(("%s\n%s\n%s" % (
        messung["kopf"], messung["blind"],
        "\n".join("%s %s" % d for d in sorted(messung["dateien"], key=lambda d: d[1])))
    ).encode("utf-8") + messung["diff"]).hexdigest()[:16]
    payload = {"title": TITEL, "body": text_bauen(befunde, messung, tip, ort),
               "kennung": "arbeitsordner %s" % zustand}
    with open(ziel_pfad, "w", encoding="utf-8") as f:
        json.dump(payload, f, ensure_ascii=False)
    for b in befunde:
        print("[arbeitsordner] FREMD: %s" % b)
    print("[arbeitsordner] MELDUNG geschrieben nach %s" % ziel_pfad)
    return 0


if __name__ == "__main__":
    try:
        sys.exit(main())
    except Exception as e:  # nie den Lauf stoeren, der es aufruft
        print("[arbeitsordner] unerwarteter Fehler: %s" % e)
        sys.exit(0)
