#!/usr/bin/env python3
"""Urteilt ueber die Messwerte des SSH-Schutzes und meldet nur, wenn etwas ist.

Deckblatt 1359e. Aras will die Flut nicht nur unterbunden haben, sondern auch
mitbekommen, wenn sie zurueckkommt — aber **keinen regelmaessigen
„alles ruhig"-Bericht**: der wird nach drei Wochen zu Rauschen, das niemand mehr
liest. Also schweigt dieser Waechter im Normalfall vollstaendig.

WORUEBER ER SCHWEIGT — und das ist der wichtigere Teil:
Eine Flut, die sauber abgefangen wird, ist KEIN Problem. Millionen geworfener
Pakete sind der Schutz bei der Arbeit, nicht ein Fehler. Wer darauf meldet,
baut genau den „alles ruhig"-Bericht, der nicht gewollt ist — nur mit grossen
Zahlen davor.

WORAUF ER MELDET — vier Zustaende, jeder ein echter Schaden oder ein echtes
Ereignis:

  1. EIGENE VERBINDUNGEN WEGGEWORFEN. Der Schaden aus Deckblatt 1324: fuenf
     abgeworfene Sitzungen, und der Deploy geht denselben Weg. Ein daran
     gestorbener Deploy sieht aus wie ein Code-Fehler und ist keiner. Schwelle 1
     — jede einzelne zaehlt.
  2. DROSSELUNG UEBERHAUPT. Der Vorbote von 1: sobald sshd drosselt, ist es nur
     noch Zufall, wen es trifft.
  3. DER SCHUTZ SELBST IST WEG ODER FALSCH. Tabelle nicht geladen, Dienst tot,
     fail2ban sperrt auf einem anderen Port als dem, auf dem sshd hoert (genau
     der Fehler, den 1359 aufgedeckt hat), Erlaubnis-Liste verschwunden. Ein
     still verschwundener Schutz ist schlimmer als eine Flut, denn niemand
     merkt ihn.
  4. NEUE BEREICHE ESKALIERT. „Die Flut ist zurueck" in einer Zahl. Ein Block
     faellt hoechstens einmal je Sperrdauer (1/7/30 Tage) auf, das kann also
     nicht dauernd feuern.

Aufruf:
    python3 ssh-flut-waechter.py <messung-app.txt> <messung-bau.txt>

Ausgang 0 = alles ruhig (nichts zu melden), 1 = Befund, Meldung steht in
/tmp/issue.json. Ausgang 2 = die Messung selbst war unlesbar.
"""

import json
import sys

# Der Titel muss ZWEIERLEI leisten.
#
#  1. STABIL sein — `report-failure.py` erkennt eine schon offene Meldung am
#     exakten Titel. Keine Zahl, kein Datum, kein Hostname darin.
#  2. Lesbar sagen, was los ist. Der Titel routet nichts mehr: seit 2722 liest
#     CC jedes offene Issue (server/forgejoIntake.ts, nur lesend) als Aufgabe an
#     `tester`; ein offenes Blatt mit demselben Titel bekommt einen Schritt statt
#     eines neuen Blatts. Der `[...-Failure]`-Vorsatz bleibt als Kennzeichen.
TITEL = "[SSH-Guard-Failure] The SSH protection reports a finding"
# 2459a — die Pruef-Kennung, unter der die Zentrale zaehlt: sprachneutral, nie der Titel.
ID = "ssh-guard/finding"


def messung_lesen(pfad):
    """Liest die `schluessel wert`-Zeilen einer Maschine in ein dict."""
    werte = {}
    with open(pfad, encoding="utf-8") as f:
        for zeile in f:
            teile = zeile.split(None, 1)
            if len(teile) == 2:
                werte[teile[0]] = teile[1].strip()
    return werte


def zahl(werte, schluessel, vorgabe=0):
    try:
        return int(werte.get(schluessel, vorgabe))
    except (TypeError, ValueError):
        return vorgabe


def befund(betroffen):
    """6357 — the findings NAMED for report-failure.py (field `befund`): each
    one its kind and machine. A finding is no red check of a log; without
    this the report read „nicht ablesbar" and the ledger could not tell two
    different findings apart."""
    return {"lesbar": True, "phase": None, "weitere": 0, "grund": None,
            "pruefungen": [{"pruefung": "ssh-guard: " + art, "zusicherung": "on " + host}
                           for (_, host, befunde) in betroffen for (art, _) in befunde]}


def beurteilen(werte):
    """Gibt die Liste der Befunde einer Maschine zurueck (leer = alles ruhig):
    je Befund (Art, Satz) — die Art nennt ihn im Feld des Tickets (6357)."""
    host = werte.get("host", "unknown")
    befunde = []

    # --- 1. Eigene Verbindungen weggeworfen ---------------------------------
    eigene = zahl(werte, "eigene_weggeworfen")
    if eigene > 0:
        befunde.append(("own connections dropped",
            f"**{eigene} of our own connections** were dropped before authentication "
            f"(`past MaxStartups`). This hits CC and the deploy alike — a deploy "
            f"that died of it looks like a code error and is none.")
        )

    # --- 2. Drosselung ueberhaupt -------------------------------------------
    drossel = zahl(werte, "drosselungen")
    if drossel > 0:
        befunde.append(("sshd throttling",
            f"sshd **throttled {drossel}x** (`MaxStartups throttling`). "
            f"From there on it is chance whose connection is dropped.")
        )

    # --- 3. Der Schutz selbst ------------------------------------------------
    if werte.get("tabelle") != "1":
        befunde.append(("nftables table not loaded",
            "The nftables table `inet aregoland-ssh` is **not loaded** — "
            "there is no range protection at all right now. "
            "Remedy: `ssh-schutz.sh laden`.")
        )
    if werte.get("dienst") != "active":
        befunde.append(("protection service not active",
            f"`aregoland-ssh-schutz.service` is **{werte.get('dienst', '?')}** — "
            f"after the next restart the protection would be gone.")
        )
    if werte.get("bereichs_zeitgeber") != "active":
        befunde.append(("range timer not active",
            f"`aregoland-ssh-bereiche.timer` is **{werte.get('bereichs_zeitgeber', '?')}** — "
            f"new ranges are no longer recognised, the staged block stands still.")
        )
    if werte.get("fail2ban") != "active":
        befunde.append(("fail2ban not active",
            f"fail2ban is **{werte.get('fail2ban', '?')}** — the block per single "
            f"address fails.")
        )

    # Der Fehler, der dieses Deckblatt ausgeloest hat: gesperrt wurde auf Port 22,
    # gehoert wird auf 1612. Sah in jeder Statusabfrage gesund aus.
    sshd_port = werte.get("sshd_port", "")
    f2b_port = werte.get("f2b_regel_port", "keine")
    if f2b_port not in ("keine", "") and sshd_port and f2b_port != sshd_port:
        befunde.append(("fail2ban on the wrong port",
            f"**fail2ban blocks on the wrong port.** sshd listens on "
            f"`{sshd_port}`, the block rule stands on `{f2b_port}` — so it "
            f"never touches a packet, although the block list looks full. "
            f"Exactly this error ran unnoticed until 2026-08-25.")
        )

    if werte.get("tabelle") == "1" and zahl(werte, "erlaubt4_eintraege") == 0:
        befunde.append(("allow list empty",
            "The allow list `erlaubt4` is **empty**. If the block rule still "
            "stands, nobody gets in any more (the empty set contains nothing, "
            "so everyone counts as not allowed). "
            "Remedy: `ssh-schutz.sh laden`, if need be `ssh-schutz.sh offen`.")
        )

    # --- 4. Neue Bereiche ----------------------------------------------------
    neu = zahl(werte, "neue_bereiche")
    if neu > 0:
        befunde.append(("new ranges blocked",
            f"The staged block took in **{neu} new range(s)** — "
            f"a flood from a new corner. It is caught; the report stands "
            f"here so it does not go unnoticed. "
            f"Look with `ssh-bereich-eskalation.sh stand`.")
        )

    return host, befunde


def main():
    if len(sys.argv) < 2:
        print("Usage: ssh-flut-waechter.py <measurement…>", file=sys.stderr)
        return 2

    alle = []
    for pfad in sys.argv[1:]:
        try:
            werte = messung_lesen(pfad)
        except OSError as fehler:
            print(f"Measurement {pfad} not readable: {fehler}", file=sys.stderr)
            return 2
        # Eine Messung ohne `host` ist keine Messung — lieber hart abbrechen als
        # ein „alles ruhig" ueber eine Maschine melden, die gar nicht geantwortet hat.
        if "host" not in werte:
            print(f"Measurement {pfad} carries no host name — unusable.", file=sys.stderr)
            return 2
        host, befunde = beurteilen(werte)
        alle.append((werte, host, befunde))

    betroffen = [(w, h, b) for (w, h, b) in alle if b]
    if not betroffen:
        namen = ", ".join(w.get("host", "?") for (w, _, _) in alle)
        print(f"[ssh-flood] All quiet on: {namen}. No report.")
        return 0

    zeilen = [
        "The SSH protection on one of our machines reports something. This watchdog",
        "stays completely silent normally — it runs hourly and says something",
        "only when there really is something.",
        "",
    ]
    for werte, host, befunde in betroffen:
        zeilen.append(f"## {host}")
        zeilen.append("")
        for _, b in befunde:
            zeilen.append(f"* {b}")
        zeilen.append("")
        zeilen.append("<details><summary>Measurements of the last hour</summary>")
        zeilen.append("")
        zeilen.append("```")
        for k in sorted(werte):
            zeilen.append(f"{k} {werte[k]}")
        zeilen.append("```")
        zeilen.append("</details>")
        zeilen.append("")

    ruhig = [w.get("host", "?") for (w, _, b) in alle if not b]
    if ruhig:
        zeilen.append(f"Stayed quiet: {', '.join(ruhig)}.")
        zeilen.append("")
    zeilen.append("Background: `0 App Module.md` cards 0.44, 0.45, 0.46.")

    with open("/tmp/issue.json", "w", encoding="utf-8") as f:
        json.dump({"title": TITEL, "id": ID, "body": "\n".join(zeilen),
                   "befund": befund(betroffen)}, f, ensure_ascii=False)
    print(f"[ssh-flood] Finding on {len(betroffen)} machine(s) — report written.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
