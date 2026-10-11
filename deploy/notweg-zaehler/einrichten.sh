#!/bin/bash
# Notweg-Zaehler auf dem App-Server einrichten (Deckblatt 1838b).
#
#   Ordner auf die Maschine legen, dann dort:
#     einrichten.sh <quell-ordner>
#   z.B.
#     einrichten.sh /tmp/notweg-zaehler
#
# Richtet eine eigene nftables-Tabelle ein, die ZAEHLT und sonst nichts tut:
# wie oft Geraete nach ihrer Adresse fragen, wie oft ein Relay zugesagt wird,
# ueber wie viele Strecken wirklich etwas lief und wie viele Bytes dabei die
# Maschine verlassen haben. Keine Adresse, keine Kennung, keine einzelne
# Verbindung — nur Summen (**S2**, Aras' Ja in 1837b).
#
# Laeuft mehrfach ohne Schaden: alles wird ueberschrieben, nichts angehaengt.
# Die Zaehler beginnen dabei wieder bei null; CC bucht Zuwaechse und erkennt
# am Griff der Tabelle, dass sie neu ist.
set -eu

QUELLE="${1:-}"
[ -n "$QUELLE" ] && [ -d "$QUELLE" ] \
	|| { echo "source dir missing. usage: einrichten.sh <source-dir>" >&2; exit 1; }
[ -r /etc/turnserver.conf ] \
	|| { echo "no /etc/turnserver.conf here — the relay runs on the app server only." >&2; exit 1; }

install -d -m 755 /etc/aregoland
install -m 644 "$QUELLE/notweg-zaehler.nft"                 /etc/aregoland/notweg-zaehler.nft
install -m 755 "$QUELLE/notweg-zaehler.sh"                  /usr/local/sbin/notweg-zaehler.sh
install -m 644 "$QUELLE/aregoland-notweg-zaehler.service"   /etc/systemd/system/aregoland-notweg-zaehler.service

systemctl daemon-reload
systemctl enable --now aregoland-notweg-zaehler.service
systemctl restart aregoland-notweg-zaehler.service

echo
echo "=== Nachsehen statt annehmen ==="
/usr/local/sbin/notweg-zaehler.sh stand

# EINGANGS-PRUEFUNG: sieht die Tabelle ueberhaupt ein Paket?
#
# Eine Regel, die auf nichts passt, ist voellig still und sieht in jeder
# Abfrage gesund aus — dieselbe Bruchart wie die Sperre auf dem toten Port bei
# ssh-schutz. Geprueft wird darum nicht die Vermutung, sondern eine ECHTE
# Anfrage: `turnutils_stunclient` (kommt mit coturn) fragt den Server nach der
# eigenen Adresse, und danach muss der Zaehler weitergelaufen sein.
zaehler() {
	nft list counters table inet aregoland-notweg 2>/dev/null \
		| awk -v n="$1" '/counter /{c=$2} /packets/ && c==n {print $2; exit}'
}
port=$(awk -F= '$1=="listening-port"{gsub(/[ \t\r]/,"",$2); print $2; exit}' /etc/turnserver.conf)
adresse=$(awk -F= '$1=="listening-ip"{gsub(/[ \t\r]/,"",$2); print $2; exit}' /etc/turnserver.conf)
# Ohne `listening-ip` hoert coturn auf allen Adressen. Gefragt wird dann die
# erste der Maschine — mit leerer Adresse scheiterte die Anfrage selbst, und
# die Meldung unten schob es auf die Regeln (3206, Audit P2-8).
if [ -z "$adresse" ]; then
	adresse=$(hostname -I 2>/dev/null | awk '{print $1}')
	[ -n "$adresse" ] || {
		echo "  ERROR: no listening-ip in /etc/turnserver.conf and no address of this machine found —" >&2
		echo "  cannot send a test request. Nothing is known about the rules yet." >&2
		exit 1
	}
	echo "  (no listening-ip in turnserver.conf — coturn listens on all addresses, asking $adresse)"
fi
echo
echo "--- Does the table see a real request? (asking $adresse:$port for our address) ---"
vorher=$(zaehler stun_antworten)
stun_ok=1
turnutils_stunclient -p "$port" "$adresse" >/dev/null 2>&1 || stun_ok=0
sleep 1
nachher=$(zaehler stun_antworten)
echo "  stun_antworten: $vorher -> $nachher"
[ "${nachher:-0}" -gt "${vorher:-0}" ] || [ "$stun_ok" = 1 ] || {
	echo "  ERROR: the STUN request to $adresse:$port itself failed — coturn did not answer there." >&2
	echo "  This says nothing about the rules yet: check that coturn runs and listens on" >&2
	echo "  $adresse:$port, then run this again." >&2
	exit 1
}
[ "${nachher:-0}" -gt "${vorher:-0}" ] || {
	echo "  ERROR: the counter did not move for a real STUN request." >&2
	echo "  The rules look sharp and count nothing. Check ports and hooks in" >&2
	echo "  /etc/aregoland/notweg-zaehler.nft before trusting any zero." >&2
	exit 1
}

echo
echo "Done. CC reads these counters once a minute over SSH and books the increase"
echo "as a daily sum. Remove everything again with:"
echo "  systemctl disable --now aregoland-notweg-zaehler.service"
