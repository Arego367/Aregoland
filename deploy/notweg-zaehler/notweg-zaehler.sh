#!/bin/bash
# Notweg-Zaehler — laden und nachsehen (Deckblatt 1838b).
#
# Laeuft dort, wo coturn steht: App-Server (46.225.115.51) und seit 4333 relay.aregoland.eu (82.165.20.25).
#
# BEFEHLE
#   notweg-zaehler.sh laden   Tabelle aus der Regel-Datei frisch laden
#   notweg-zaehler.sh stand   Zaehlerstaende, wie CC sie liest
#   notweg-zaehler.sh weg     Tabelle entfernen (nichts anderes wird angefasst)
#
# WAS GEZAEHLT WIRD, steht in der Regel-Datei; hier steht, was VOR dem Laden
# geprueft wird. Beides sind Faelle, in denen der Zaehler scharf AUSSIEHT und
# still nichts misst — die teuerste Sorte, weil eine 0 dann wie „nichts
# passiert" gelesen wird statt wie „nicht gemessen":
#
#   1. DIE PORTS. Stehen in der Regel-Datei andere Ports als in
#      /etc/turnserver.conf, beruehrt keine Regel je ein Paket. Dieselbe Falle
#      wie bei ssh-schutz.sh, wo eine Sperre auf dem toten Port 22 stand,
#      waehrend sshd auf 1612 hoerte.
#   2. DIE BYTE-ZAEHLUNG DES KERNS. `ct bytes` liefert nur dann etwas, wenn
#      net.netfilter.nf_conntrack_acct auf 1 steht — sonst ist jede Strecke
#      „0 Bytes gross" und die Zahl „wirklich durchgereicht" bliebe fuer immer
#      auf null. Der Schalter wird hier VOR dem Laden gesetzt und nachgesehen:
#      steht er nicht, wird nichts geladen (3206, Audit P2-7 — vorher stand die
#      Tabelle schon und zaehlte null Bytes, wenn die Pruefung danach scheiterte).
#
# EINEN ZAEHLER AENDERN heisst: Regel-Datei aendern (im Repo UND auf der
# Maschine) und `laden` rufen. Denselben Umweg geht ssh-schutz.sh, aus
# demselben Grund: die Datei IST der Stand.
#
# Nach dem Laden beginnen alle Zaehler bei null. Das ist kein Verlust — CC
# bucht den Zuwachs zwischen zwei Messungen und erkennt am Griff der Tabelle,
# dass sie neu ist (im CC-Repo: server/serverMonitor.ts `bucheNotweg`, die
# Buchung in server/operatingData.ts).

set -u

NFT_DATEI="${NOTWEG_NFT:-/etc/aregoland/notweg-zaehler.nft}"
TURN_CONF="${TURN_CONF:-/etc/turnserver.conf}"
TABELLE="inet aregoland-notweg"

fehler() { echo "ERROR: $*" >&2; exit 1; }

# Wert aus der coturn-Konfiguration, z.B. `listening-port=3478` -> `3478`.
conf_wert() {
	awk -F= -v k="$1" '$1==k{gsub(/[ \t\r]/,"",$2); print $2; exit}' "$TURN_CONF"
}

# Wert einer `define`-Zeile der Regel-Datei, z.B. `define turn_port = 3478`.
regel_wert() {
	awk -v k="$1" '$1=="define" && $2==k {gsub(/[ \t\r]/,"",$4); print $4; exit}' "$NFT_DATEI"
}

vergleiche() {
	local name="$1" aus_conf="$2" aus_regel="$3"
	[ -n "$aus_conf" ] || fehler "$TURN_CONF has no value for $name — is this the right machine?"
	[ "$aus_conf" = "$aus_regel" ] || fehler \
"port mismatch for $name: turnserver.conf says '$aus_conf', $NFT_DATEI says '$aus_regel'.
A counter on a port nobody uses looks sharp and counts nothing — refusing to load.
Fix the port in $NFT_DATEI (and in deploy/notweg-zaehler/ in the repo), then load again."
	echo "  $name: $aus_conf (config and rules agree)"
}

ports_pruefen() {
	[ -r "$TURN_CONF" ] || fehler "$TURN_CONF not readable — coturn does not run here"
	echo "Checking ports against $TURN_CONF:"
	vergleiche "turn_port"     "$(conf_wert listening-port)"     "$(regel_wert turn_port)"
	vergleiche "turn_tls_port" "$(conf_wert tls-listening-port)" "$(regel_wert turn_tls_port)"
	vergleiche "relay_ports"   "$(conf_wert min-port)-$(conf_wert max-port)" "$(regel_wert relay_ports)"
}

# Ohne Byte-Zaehlung im Kern bleibt „wirklich durchgereicht" still auf null.
acct_sicherstellen() {
	sysctl -wq net.netfilter.nf_conntrack_acct=1 2>/dev/null
	local ist
	ist=$(sysctl -n net.netfilter.nf_conntrack_acct 2>/dev/null)
	[ "$ist" = "1" ] || fehler \
"net.netfilter.nf_conntrack_acct is '$ist', not 1.
Without it the kernel counts no bytes per connection, 'really relayed' would stay
at zero forever and look like 'nothing happened' — refusing to load."
	echo "  conntrack byte accounting: on"
}

case "${1:-stand}" in
laden)
	[ -r "$NFT_DATEI" ] || fehler "$NFT_DATEI not readable"
	ports_pruefen
	acct_sicherstellen
	nft -c -f "$NFT_DATEI" || fehler "rule file is broken — nothing loaded"
	nft -f "$NFT_DATEI"    || fehler "loading failed"
	# Nachsehen statt annehmen.
	nft list table $TABELLE >/dev/null 2>&1 \
		|| fehler "nft reported success but $TABELLE is not there — check by hand"
	echo "Loaded. All counters start at zero; CC books the increase between two readings."
	;;

stand)
	if ! nft list table $TABELLE >/dev/null 2>&1; then
		echo "Table $TABELLE is NOT loaded — CC sees no numbers from the relay."
		exit 1
	fi
	nft list counters table $TABELLE | awk '/counter /{n=$2} /packets/{print n, $2, $4}'
	echo
	echo "packets bytes per counter. What they mean is in $NFT_DATEI."
	echo -n "conntrack byte accounting: "
	sysctl -n net.netfilter.nf_conntrack_acct
	;;

weg)
	nft delete table $TABELLE 2>/dev/null && echo "Table removed." || echo "Table was not there."
	;;

*)
	echo "usage: notweg-zaehler.sh laden|stand|weg" >&2
	exit 2
	;;
esac
