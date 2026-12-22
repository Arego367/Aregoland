#!/bin/bash
# Misst den SSH-Schutz EINER Maschine — nur lesend (Deckblatt 1359e).
#
# Wird per `ssh <host> 'bash -s' < diese-datei` auf App- und Bau-Server
# ausgefuehrt und schreibt Zeilen `schluessel wert` auf stdout. Beurteilt wird
# nichts hier — das macht `ssh-flut-waechter.py`. Diese Trennung ist Absicht:
# das Urteil laesst sich damit gegen erfundene Messwerte durchspielen, ohne dass
# eine echte Flut noetig waere.
#
# Nimmt keinen Lock, aendert nichts, braucht kein root fuer die Zaehler
# (`nft` schon — auf dem Bau-Server laeuft es darum ueber `sudo -n`).

set -u
FENSTER="${1:-1 hour ago}"

# Auf dem Bau-Server ist der Nutzer `aras` mit passwortlosem sudo, auf dem
# App-Server sind wir schon root.
S=""
[ "$(id -u)" -eq 0 ] || S="sudo -n"

j() { $S journalctl -u ssh -u sshd --since "$FENSTER" --no-pager 2>/dev/null; }

echo "host $(hostname)"

# --- Was uns wirklich weh tut ------------------------------------------------
# Weggeworfene Verbindungen UNSERER eigenen Wege. Das ist der Schaden aus 1324:
# fuenf abgeworfene Sitzungen, und der Deploy geht denselben Weg.
# Wer „wir" sind, sagt die geladene Erlaubnis-Liste selbst (6768) — hier steht
# keine Adresse, die beim naechsten Anbieter-Wechsel veraltet.
eigene_netze() { local n; for n in erlaubt4 erlaubt6; do $S nft list set inet aregoland-ssh "$n" 2>/dev/null; done; }
echo "eigene_weggeworfen $(j | grep 'past MaxStartups' | grep -oE 'from \[[0-9a-f.:]+\]' \
	| python3 -c 'import ipaddress, re, sys
nets = []
for w in re.findall(r"[0-9a-f.:]+(?:/[0-9]+)?", sys.argv[1]):
    try: nets.append(ipaddress.ip_network(w, strict=False))
    except ValueError: pass
n = 0
for l in sys.stdin:
    a = ipaddress.ip_address(l.split("[")[1].split("]")[0])
    n += any(a.version == x.version and a in x for x in nets)
print(n)' "$(eigene_netze)")"

# Drosselung ueberhaupt — der Vorbote. Ist sie da, ist der Wurf nur noch Zufall.
echo "drosselungen $(j | grep -c 'MaxStartups throttling')"
echo "weggeworfen_gesamt $(j | grep -c 'past MaxStartups')"
echo "sshd_zeilen $(j | wc -l)"

# --- Steht der Schutz ueberhaupt noch? ---------------------------------------
# Ein Waechter, der nur die Flut misst, merkt nicht, wenn der Schutz selbst
# verschwunden ist — und ein verschwundener Schutz ist schlimmer als eine Flut.
$S nft list table inet aregoland-ssh >/dev/null 2>&1 && echo "tabelle 1" || echo "tabelle 0"
echo "dienst $($S systemctl is-active aregoland-ssh-schutz 2>/dev/null || echo tot)"
echo "bereichs_zeitgeber $($S systemctl is-active aregoland-ssh-bereiche.timer 2>/dev/null || echo tot)"
echo "fail2ban $($S systemctl is-active fail2ban 2>/dev/null || echo tot)"

# Der Port, auf dem fail2ban WIRKLICH sperrt — nicht der, der eingestellt ist.
# Genau hier lag der Fehler, den 1359 aufgedeckt hat: eingestellt `ssh`,
# gesperrt auf 22, gehoert wird auf 1612.
echo "sshd_port $($S sshd -T 2>/dev/null | awk '/^port /{print $2; exit}')"
f2b_port=$($S nft list chain inet f2b-table f2b-chain 2>/dev/null | grep -oE 'dport [0-9]+' | awk '{print $2}' | sed -n 1p)
echo "f2b_regel_port ${f2b_port:-keine}"

# Erlaubnis-Liste: leer waere schlimm (dann kaeme niemand mehr rein) und fehlend
# auch (dann duerfte jeder).
echo "erlaubt4_eintraege $($S nft list set inet aregoland-ssh erlaubt4 2>/dev/null | grep -c 'elements')"

# --- Wurf-Zaehler ------------------------------------------------------------
# Wie viele Pakete die einzelnen Regeln seit dem letzten Laden geworfen haben.
zaehler() { $S nft list chain inet aregoland-ssh eingang 2>/dev/null \
	| grep -F "$1" | grep -oE 'packets [0-9]+' | awk '{print $2}' | sed -n 1p; }
echo "wurf_flut $(zaehler '@flut4' || echo 0)"
echo "wurf_auto $(zaehler '@auto4' || echo 0)"
echo "wurf_fremd $(zaehler '!= @erlaubt4' || echo 0)"

# --- Neu eskalierte Bereiche im Fenster --------------------------------------
# „Die Flut ist zurueck" in einer Zahl: wie viele Bloecke die Stufen-Sperre im
# Zeitfenster NEU aufgenommen hat. Ein Block faellt hoechstens einmal je
# Sperrdauer auf, das kann also nicht dauernd feuern.
grenze=$(date -u -d "$FENSTER" +%s 2>/dev/null || echo 0)
echo "neue_bereiche $($S awk -F'\t' -v g="$grenze" 'NF>=4 && $4+0 >= g' \
	/var/lib/aregoland/ssh-bereiche.tsv 2>/dev/null | wc -l)"
echo "gesperrte_bereiche $($S awk -F'\t' -v n="$(date -u +%s)" 'NF>=4 && $3+0 > n' \
	/var/lib/aregoland/ssh-bereiche.tsv 2>/dev/null | wc -l)"
echo "fail2ban_gesperrt $($S fail2ban-client status sshd 2>/dev/null \
	| grep -oE 'Currently banned:[[:space:]]+[0-9]+' | grep -oE '[0-9]+' || echo 0)"
