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
#  2. Den CI-Marker tragen. Die KZ entscheidet allein am Titel, wer ein
#     Forgejo-Issue bekommt: `/^\s*\[[^\]]*failure[^\]]*\]/i` (nachgelesen in
#     `server/forgejoPoller.ts`, `klassifiziereIssue`). Trifft er zu, wird daraus
#     eine Developer-Aufgabe mit Vorrang; trifft er NICHT zu, landet die Meldung
#     bei Aras zur Sichtung. Ohne das Wort „Failure" in der ersten Klammer waere
#     dieser Waechter also technisch in Ordnung und truege sein Ergebnis
#     trotzdem an den Falschen.
TITEL = "[SSH-Schutz-Failure] Der SSH-Schutz meldet einen Befund"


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


def beurteilen(werte):
    """Gibt die Liste der Befunde einer Maschine zurueck (leer = alles ruhig)."""
    host = werte.get("host", "unbekannt")
    befunde = []

    # --- 1. Eigene Verbindungen weggeworfen ---------------------------------
    eigene = zahl(werte, "eigene_weggeworfen")
    if eigene > 0:
        befunde.append(
            f"**{eigene} unserer eigenen Verbindungen** wurden vor der Anmeldung "
            f"weggeworfen (`past MaxStartups`). Das trifft die KZ und den Deploy "
            f"gleichermassen — ein daran gestorbener Deploy sieht aus wie ein "
            f"Code-Fehler und ist keiner."
        )

    # --- 2. Drosselung ueberhaupt -------------------------------------------
    drossel = zahl(werte, "drosselungen")
    if drossel > 0:
        befunde.append(
            f"sshd hat **{drossel}x gedrosselt** (`MaxStartups throttling`). "
            f"Ab da ist es Zufall, wessen Verbindung weggeworfen wird."
        )

    # --- 3. Der Schutz selbst ------------------------------------------------
    if werte.get("tabelle") != "1":
        befunde.append(
            "Die nftables-Tabelle `inet aregoland-ssh` ist **nicht geladen** — "
            "es gibt gerade gar keinen Bereichs-Schutz. "
            "Heilung: `ssh-schutz.sh laden`."
        )
    if werte.get("dienst") != "active":
        befunde.append(
            f"`aregoland-ssh-schutz.service` ist **{werte.get('dienst', '?')}** — "
            f"nach dem naechsten Neustart waere der Schutz weg."
        )
    if werte.get("bereichs_zeitgeber") != "active":
        befunde.append(
            f"`aregoland-ssh-bereiche.timer` ist **{werte.get('bereichs_zeitgeber', '?')}** — "
            f"neue Bereiche werden nicht mehr erkannt, die Stufen-Sperre steht still."
        )
    if werte.get("fail2ban") != "active":
        befunde.append(
            f"fail2ban ist **{werte.get('fail2ban', '?')}** — die Sperre je "
            f"Einzeladresse faellt aus."
        )

    # Der Fehler, der dieses Deckblatt ausgeloest hat: gesperrt wurde auf Port 22,
    # gehoert wird auf 1612. Sah in jeder Statusabfrage gesund aus.
    sshd_port = werte.get("sshd_port", "")
    f2b_port = werte.get("f2b_regel_port", "keine")
    if f2b_port not in ("keine", "") and sshd_port and f2b_port != sshd_port:
        befunde.append(
            f"**fail2ban sperrt auf dem falschen Port.** sshd hoert auf "
            f"`{sshd_port}`, die Sperr-Regel steht auf `{f2b_port}` — sie "
            f"beruehrt damit nie ein Paket, obwohl die Sperr-Liste voll aussieht. "
            f"Genau dieser Fehler lief bis zum 25.08.2026 unbemerkt."
        )

    if werte.get("tabelle") == "1" and zahl(werte, "erlaubt4_eintraege") == 0:
        befunde.append(
            "Die Erlaubnis-Liste `erlaubt4` ist **leer**. Steht die Sperr-Regel "
            "noch, kommt niemand mehr herein (in der leeren Menge ist nichts "
            "enthalten, also gilt jeder als nicht erlaubt). "
            "Heilung: `ssh-schutz.sh laden`, notfalls `ssh-schutz.sh offen`."
        )

    # --- 4. Neue Bereiche ----------------------------------------------------
    neu = zahl(werte, "neue_bereiche")
    if neu > 0:
        befunde.append(
            f"Die Stufen-Sperre hat **{neu} neue(n) Bereich(e)** aufgenommen — "
            f"eine Flut aus einer neuen Ecke. Abgefangen ist sie; die Meldung "
            f"steht hier, damit es nicht unbemerkt bleibt. "
            f"Nachsehen mit `ssh-bereich-eskalation.sh stand`."
        )

    return host, befunde


def main():
    if len(sys.argv) < 2:
        print("Aufruf: ssh-flut-waechter.py <messung…>", file=sys.stderr)
        return 2

    alle = []
    for pfad in sys.argv[1:]:
        try:
            werte = messung_lesen(pfad)
        except OSError as fehler:
            print(f"Messung {pfad} nicht lesbar: {fehler}", file=sys.stderr)
            return 2
        # Eine Messung ohne `host` ist keine Messung — lieber hart abbrechen als
        # ein „alles ruhig" ueber eine Maschine melden, die gar nicht geantwortet hat.
        if "host" not in werte:
            print(f"Messung {pfad} enthaelt keinen Hostnamen — unbrauchbar.", file=sys.stderr)
            return 2
        host, befunde = beurteilen(werte)
        alle.append((werte, host, befunde))

    betroffen = [(w, h, b) for (w, h, b) in alle if b]
    if not betroffen:
        namen = ", ".join(w.get("host", "?") for (w, _, _) in alle)
        print(f"[ssh-flut] Alles ruhig auf: {namen}. Keine Meldung.")
        return 0

    zeilen = [
        "Der SSH-Schutz auf einer unserer Maschinen meldet etwas. Dieser Waechter",
        "schweigt im Normalfall vollstaendig — er laeuft stuendlich und sagt nur",
        "dann etwas, wenn wirklich etwas ist.",
        "",
    ]
    for werte, host, befunde in betroffen:
        zeilen.append(f"## {host}")
        zeilen.append("")
        for b in befunde:
            zeilen.append(f"* {b}")
        zeilen.append("")
        zeilen.append("<details><summary>Messwerte der letzten Stunde</summary>")
        zeilen.append("")
        zeilen.append("```")
        for k in sorted(werte):
            zeilen.append(f"{k} {werte[k]}")
        zeilen.append("```")
        zeilen.append("</details>")
        zeilen.append("")

    ruhig = [w.get("host", "?") for (w, _, b) in alle if not b]
    if ruhig:
        zeilen.append(f"Ruhig geblieben: {', '.join(ruhig)}.")
        zeilen.append("")
    zeilen.append("Hintergrund: `0 App Modul.md` Cards 0.44, 0.45, 0.46.")

    with open("/tmp/issue.json", "w", encoding="utf-8") as f:
        json.dump({"title": TITEL, "body": "\n".join(zeilen)}, f, ensure_ascii=False)
    print(f"[ssh-flut] Befund auf {len(betroffen)} Maschine(n) — Meldung geschrieben.")
    return 1


if __name__ == "__main__":
    sys.exit(main())
