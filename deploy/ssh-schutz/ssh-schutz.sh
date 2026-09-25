#!/bin/bash
# Aregoland SSH-Schutz — laden und nachsehen (Deckblatt 1359).
#
# Laeuft auf App-Server (46.225.115.51) und Bau-Server (204.168.253.41). Beide
# hoeren auf Port 1612.
#
# BEFEHLE
#   ssh-schutz.sh laden   Tabelle aus der Regel-Datei frisch laden
#   ssh-schutz.sh stand   Was liegt drin, wie oft hat es gegriffen
#   ssh-schutz.sh offen   RETTUNGSWEG: Erlaubnis-Liste aufheben, Flut-Sperren behalten
#   ssh-schutz.sh weg     Tabelle entfernen (Not-Ausstieg; nichts anderes wird angefasst)
#
# EINEN BEREICH AUFNEHMEN ODER HERAUSNEHMEN gibt es hier bewusst NICHT als
# eigenen Befehl. Es geht so:
#
#   1. Gehoert der Bereich auf BEIDE Maschinen: in `deploy/ssh-schutz/ssh-schutz.nft`
#      im Repo und in `/etc/aregoland/ssh-schutz.nft` auf der Maschine.
#      Gehoert er nur auf EINE: als eigene Datei in
#      `deploy/ssh-schutz/erlaubt.d/<maschine>/` im Repo und in
#      `/etc/aregoland/ssh-erlaubt.d/` auf der Maschine (Deckblatt 1393).
#      Nur auf der Maschine eingetragen faellt er beim naechsten Einrichten weg.
#   2. `ssh-schutz.sh laden`
#
# Grund fuer diesen Umweg: Ein Pflege-Befehl muesste den Eintrag an ZWEI Stellen
# nachziehen — in die laufende Tabelle im Kern und in die Datei, aus der beim
# naechsten Start geladen wird. Faellt eine der beiden aus, sieht der Schutz
# scharf aus und ist nach dem naechsten Neustart ein anderer. Genau diese Sorte
# Fehler deckt dieses Deckblatt auf (fail2ban sperrte auf Port 22, sshd hoerte
# auf 1612 — 18 gesperrte Adressen fluteten weiter). Der Weg ueber die Datei hat
# diesen Fehlerfall nicht: die Datei IST der Stand, und `laden` prueft sie.

set -u

NFT_DATEI="${SSH_SCHUTZ_NFT:-/etc/aregoland/ssh-schutz.nft}"
TABELLE="inet aregoland-ssh"

fehler() { echo "FEHLER: $*" >&2; exit 1; }

# Der Ordner der maschinen-eigenen Zusaetze — gelesen aus der `include`-Zeile
# der Regel-Datei, damit es nur EINE Stelle gibt, an der er steht.
zusatz_muster() { sed -nE 's|^include "(.*)"$|\1|p' "$NFT_DATEI" | sed -n 1p; }

# Ein Zusatz darf die Erlaubnis-Liste nur ERWEITERN. Eine Zeile, die etwas
# anderes tut (eine Menge leeren, eine Regel loeschen), haette ueber den
# maschinen-eigenen Weg dieselbe Macht wie die gemeinsame Datei — ohne dass sie
# jemand dort sucht. Und `include` mit Muster laedt einen FEHLENDEN Ordner
# genauso klaglos wie einen leeren: fehlt er, sind die Zusaetze still weg.
zusaetze_pruefen() {
	local muster ordner f fremd
	muster=$(zusatz_muster)
	[ -n "$muster" ] || fehler "in $NFT_DATEI steht keine include-Zeile fuer die Zusaetze dieser Maschine"
	ordner=$(dirname "$muster")
	[ -d "$ordner" ] || fehler "Zusatz-Ordner $ordner fehlt — ohne ihn fielen die maschinen-eigenen Zugaenge still weg. einrichten.sh legt ihn an."
	for f in "$ordner"/*; do
		[ -e "$f" ] || continue
		case "$f" in
		*.nft) ;;
		*) echo "WARNUNG: $f endet nicht auf .nft und wird NICHT geladen." >&2; continue ;;
		esac
		fremd=$(grep -vE '^[[:space:]]*(#.*)?$' "$f" \
			| grep -vE '^[[:space:]]*add element inet aregoland-ssh erlaubt[46] \{[^}]*\}[[:space:]]*(#.*)?$')
		[ -z "$fremd" ] || fehler "$f enthaelt mehr als 'add element … erlaubt4|erlaubt6 { … }':
$fremd
Ein Zusatz darf die Erlaubnis-Liste nur erweitern — nichts geladen."
		echo "Zusatz: $f"
	done
}

# Der Port in der Regel-Datei muss der Port sein, auf dem sshd wirklich hoert.
# Eine Sperr-Regel auf einem toten Port beruehrt nie ein Paket und taeuscht
# Schutz vor — deshalb wird lieber gar nicht geladen als falsch.
port_pruefen() {
	local echt datei ausgabe
	# At boot this unit runs BEFORE sshd (`Before=ssh.service`), and then
	# `/run/sshd` is missing: ssh.service only creates it itself
	# (`RuntimeDirectory=sshd`). Without it `sshd -T` refuses to answer at all —
	# "Missing privilege separation directory: /run/sshd", measured at a real
	# boot of the build server (cover sheet 1899). So it is created here, exactly
	# as ssh.service would a moment later. The port still comes from sshd itself,
	# never from an assumption; if `sshd -T` fails for any other reason, nothing
	# is loaded, loudly — and its own error text goes into the journal instead
	# of /dev/null, because that text is the reason.
	[ -d /run/sshd ] || install -d -m 0755 /run/sshd
	ausgabe=$(sshd -T 2>&1)
	echt=$(printf '%s\n' "$ausgabe" | awk '/^port /{print $2; exit}')
	[ -n "$echt" ] || fehler "sshd -T liefert keinen Port. sshd sagt:
$(printf '%s\n' "${ausgabe:-<keine Ausgabe>}" | head -5)"
	datei=$(grep -oE 'tcp dport [0-9]+' "$NFT_DATEI" | awk '{print $3}' | sort -u)
	[ -n "$datei" ] || fehler "in $NFT_DATEI steht keine 'tcp dport'-Regel"
	if [ "$(printf '%s\n' "$datei" | wc -l)" -ne 1 ] || [ "$datei" != "$echt" ]; then
		fehler "Port-Vergleich gescheitert: sshd hoert auf $echt, in $NFT_DATEI steht '$(printf '%s' "$datei" | tr '\n' ' ')'.
Eine Sperr-Regel auf dem falschen Port sieht scharf aus und greift nie — deshalb
wird hier nicht geladen. Port in $NFT_DATEI berichtigen und erneut versuchen."
	fi
	echo "Port geprueft: sshd und Regel stehen beide auf $echt."
}

case "${1:-stand}" in
laden)
	[ -r "$NFT_DATEI" ] || fehler "$NFT_DATEI nicht lesbar"
	port_pruefen
	zusaetze_pruefen
	nft -c -f "$NFT_DATEI" || fehler "Regel-Datei ist fehlerhaft — nichts geladen"
	nft -f "$NFT_DATEI"    || fehler "Laden fehlgeschlagen"
	# Nachsehen statt annehmen: die Tabelle muss danach wirklich stehen.
	nft list table $TABELLE >/dev/null 2>&1 \
		|| fehler "nft meldete Erfolg, aber $TABELLE steht nicht — von Hand nachsehen"
	echo "Geladen."
	;;

stand)
	if ! nft list table $TABELLE >/dev/null 2>&1; then
		echo "Tabelle $TABELLE ist NICHT geladen."
		exit 1
	fi
	nft list table $TABELLE
	echo
	muster=$(zusatz_muster)
	echo "Zusaetze nur dieser Maschine ($muster):"
	ls -1 $muster 2>/dev/null | sed 's/^/  /' | grep . || echo "  keine"
	echo
	echo "Der Zaehler an der Wurf-Regel ist der Beleg, dass der Schutz arbeitet."
	echo "fail2bans Sperr-Liste sagt dazu nichts: was hier faellt, erreicht sshd"
	echo "gar nicht erst, taucht also in keinem Protokoll und in keiner Sperre auf."
	;;

offen)
	# DER RETTUNGSWEG. Nimmt NUR die Erlaubnis-Liste zurueck: der SSH-Zugang
	# steht danach wieder allen offen, die bekannten Fluter bleiben aber
	# geworfen. Gedacht fuer den Fall, dass die KZ eine Adresse ausserhalb des
	# Einwahl-Pools bekommt und niemand mehr hereinkommt — dann tippt man das
	# in der Hetzner-Konsole und ist wieder drin.
	nft list table $TABELLE >/dev/null 2>&1 || fehler "Tabelle ist gar nicht geladen — der Zugang haengt nicht an ihr."
	nft flush set $TABELLE erlaubt4 2>/dev/null
	nft flush set $TABELLE erlaubt6 2>/dev/null
	# Eine LEERE Erlaubnis-Liste wuerde ALLES verwerfen (nichts ist in der
	# leeren Menge enthalten). Die Sperr-Regeln muessen also mit weg.
	for h in $(nft -a list chain $TABELLE eingang 2>/dev/null | awk '/!= @erlaubt/{print $NF}'); do
		nft delete rule $TABELLE eingang handle "$h" 2>/dev/null
	done
	echo "Erlaubnis-Liste ist aufgehoben — SSH steht wieder allen offen."
	echo "Die Flut-Sperren bleiben. Dauerhaft wird das erst mit:"
	echo "  systemctl disable --now aregoland-ssh-schutz.service"
	echo "Zum Zurueckstellen, sobald die Adresse wieder stimmt:"
	echo "  ssh-schutz.sh laden"
	;;

weg)
	nft delete table $TABELLE 2>/dev/null && echo "Tabelle entfernt." || echo "Tabelle war nicht geladen."
	;;

*)
	fehler "unbekannter Befehl '${1:-}' — laden | stand | offen | weg"
	;;
esac
