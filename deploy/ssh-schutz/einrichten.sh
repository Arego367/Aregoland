#!/bin/bash
# SSH-Schutz auf einer Maschine einrichten (Deckblatt 1359).
#
#   ssh-schutz-Ordner auf die Maschine legen, dann dort:
#     einrichten.sh <quell-ordner> <adresse-der-kz>
#   z.B.
#     einrichten.sh /tmp/ssh-schutz 195.14.221.31
#
# Richtet zwei Dinge ein, die verschiedene Aufgaben haben:
#   * die eigene nftables-Tabelle `inet aregoland-ssh` — wirft ganze
#     Adressbereiche dauerhaft weg, bevor sshd sie ueberhaupt sieht;
#   * fail2bans sshd-Jail — sperrt einzelne Auffaellige auf Zeit, und zwar
#     auf dem Port, auf dem sshd wirklich hoert.
#
# Laeuft mehrfach ohne Schaden: alles wird ueberschrieben, nichts angehaengt.
set -eu

QUELLE="${1:-}"
KZ_ANSCHLUSS="${2:-}"

[ -n "$QUELLE" ] && [ -d "$QUELLE" ] \
	|| { echo "Quell-Ordner fehlt. Aufruf: einrichten.sh <quell-ordner> <adresse-der-kz>" >&2; exit 1; }

# Ohne die KZ-Adresse wird NICHT eingerichtet. Ein leerer Platzhalter in
# `ignoreip` waere die schlimmste Variante: fail2ban laedt die Zeile klaglos,
# die Ausnahme fehlt aber — und die naechste Sperre koennte die KZ treffen.
if ! grep -qE '^([0-9]{1,3}\.){3}[0-9]{1,3}(/[0-9]{1,2})?$' <<<"$KZ_ANSCHLUSS"; then
	cat >&2 <<'HINT'
Adresse der KZ fehlt oder sieht nicht wie eine IPv4-Adresse aus.

Aufruf: einrichten.sh <quell-ordner> <adresse-der-kz>

Die aktuelle Adresse steht in `Operations/Server.md`; abfragen laesst sie sich auf
der KZ mit `curl -s https://api.ipify.org`. Sie ist eine Einwahl-Adresse und
wechselt — nach einem Wechsel dieses Skript einfach erneut aufrufen.
HINT
	exit 1
fi

# WELCHE MASCHINE (Deckblatt 1393). Die Erlaubnis-Liste hat einen Teil, der
# auf beide Maschinen gehoert (`ssh-schutz.nft`), und einen je Maschine
# (`erlaubt.d/<maschine>/`). Erkannt wird am Rechnernamen. Ein unbekannter Name
# bricht ab: still ohne Zusaetze weiterzulaufen hiesse, dass ein Zugang fehlt,
# den niemand vermisst, bis jemand nicht mehr hereinkommt.
RECHNER=$(hostname)
case "$RECHNER" in
	Aregoland)        MASCHINE=app-server ;;
	AregolandForgejo) MASCHINE=bau-server ;;
	*)
		echo "Unbekannter Rechnername '$RECHNER' — abgebrochen, nichts eingerichtet." >&2
		echo "Bekannt sind Aregoland (App-Server) und AregolandForgejo (Bau-Server)." >&2
		echo "Eine neue Maschine bekommt eine Zeile hier und einen Ordner unter erlaubt.d/." >&2
		exit 1 ;;
esac
ZUSATZ_QUELLE="$QUELLE/erlaubt.d/$MASCHINE"
# Fehlt der Ordner (Quelle unvollstaendig kopiert), faellt derselbe Zugang
# genauso still weg — darum auch hier abbrechen, statt nichts zu installieren.
[ -d "$ZUSATZ_QUELLE" ] \
	|| { echo "Ordner $ZUSATZ_QUELLE fehlt — Quelle unvollstaendig? Abgebrochen, nichts eingerichtet." >&2; exit 1; }
echo "Maschine: $MASCHINE ($RECHNER)"

install -d -m 755 /etc/aregoland
install -d -m 755 /etc/fail2ban/fail2ban.d
install -m 644 "$QUELLE/fail2ban-aregoland.conf"      /etc/fail2ban/fail2ban.d/aregoland.conf
install -m 644 "$QUELLE/ssh-schutz.nft"               /etc/aregoland/ssh-schutz.nft
# Zusaetze: ueberschreiben, nicht anhaengen — was im Repo gestrichen ist, geht
# auch hier. Andere Maschinen-Ordner werden nie angefasst.
install -d -m 755 /etc/aregoland/ssh-erlaubt.d
rm -f /etc/aregoland/ssh-erlaubt.d/*.nft
for z in "$ZUSATZ_QUELLE"/*.nft; do
	[ -e "$z" ] || continue
	install -m 644 "$z" /etc/aregoland/ssh-erlaubt.d/
done
install -m 755 "$QUELLE/ssh-schutz.sh"                /usr/local/sbin/ssh-schutz.sh
install -m 644 "$QUELLE/aregoland-ssh-schutz.service" /etc/systemd/system/aregoland-ssh-schutz.service
install -m 755 "$QUELLE/ssh-bereich-eskalation.sh"    /usr/local/sbin/ssh-bereich-eskalation.sh
install -m 644 "$QUELLE/aregoland-ssh-bereiche.service" /etc/systemd/system/aregoland-ssh-bereiche.service
install -m 644 "$QUELLE/aregoland-ssh-bereiche.timer"   /etc/systemd/system/aregoland-ssh-bereiche.timer
install -d -m 755 /var/lib/aregoland

# sshd-Zusatz. NIEMALS ohne Pruefung neu laden: eine fehlerhafte Datei laesst
# sshd beim naechsten Start nicht mehr hochkommen, und dann ist die Maschine nur
# noch ueber die Hetzner-Konsole erreichbar.
install -m 644 "$QUELLE/sshd-aregoland.conf" /etc/ssh/sshd_config.d/aregoland.conf
if ! sshd -t 2>/tmp/sshd-pruefung.txt; then
	echo "sshd lehnt die Konfiguration ab — Zusatz wird zurueckgenommen:" >&2
	cat /tmp/sshd-pruefung.txt >&2
	rm -f /etc/ssh/sshd_config.d/aregoland.conf
	exit 1
fi
# `reload`, nicht `restart`: bestehende Sitzungen bleiben stehen. Wer sich hier
# selbst hinauswirft, hat keinen zweiten Versuch.
systemctl reload ssh

# fail2ban: Vorlage mit der KZ-Adresse fuellen. Der Platzhalter darf danach
# nicht mehr dastehen — sonst haetten wir eine Ausnahme, die keine ist.
sed "s|@KZ_ANSCHLUSS@|$KZ_ANSCHLUSS|g" "$QUELLE/jail.local.vorlage" > /etc/fail2ban/jail.local
if grep -q '@KZ_ANSCHLUSS@' /etc/fail2ban/jail.local; then
	echo "Platzhalter blieb in /etc/fail2ban/jail.local stehen — abgebrochen." >&2
	exit 1
fi

# Ein blosses `reload` baut die Sperr-Regel NICHT neu — sie entsteht beim Start
# des Jails. Nach einer Port-Aenderung stuende sonst weiter die alte Regel da.
systemctl restart fail2ban

systemctl daemon-reload
systemctl enable --now aregoland-ssh-schutz.service
systemctl restart aregoland-ssh-schutz.service
systemctl enable --now aregoland-ssh-bereiche.timer

echo
echo "=== Nachsehen statt annehmen ==="
echo "--- nftables-Tabelle ---"
nft list table inet aregoland-ssh >/dev/null 2>&1 \
	&& echo "  steht" || { echo "  FEHLT" >&2; exit 1; }
echo "--- Zusaetze nur dieser Maschine ($MASCHINE) ---"
ls -1 /etc/aregoland/ssh-erlaubt.d/*.nft 2>/dev/null | sed 's/^/  /' | grep . || echo "  keine"
echo "--- fail2ban-Ausnahmen ---"
fail2ban-client get sshd ignoreip
echo "--- sshd: Port, Drossel-Schwelle, Anmeldefrist ---"
sshd -T | awk '/^port |^maxstartups |^logingracetime /{print "  " $0}'
echo "--- Gedaechtnis der Stufen-Sperre (muss deutlich ueber 30d liegen) ---"
f2b_purge=$(fail2ban-client get dbpurgeage | tail -1 | tr -dc '0-9')
echo "  dbpurgeage = ${f2b_purge}s"
# Ohne ausreichendes Gedaechtnis faengt jeder Rueckkehrer wieder bei Stufe 1 an;
# die Steigerung stuende dann nur auf dem Papier. 30 Tage = 2592000 s.
[ "${f2b_purge:-0}" -gt 2592000 ] \
	|| { echo "  FEHLER: Gedaechtnis kuerzer als die laengste Sperre (30d) — Steigerung waere wirkungslos." >&2; exit 1; }
# EINGANGS-PRUEFUNG: sieht das Jail ueberhaupt einen Strom?
#
# Ein Jail, dessen `journalmatch` auf nichts passt, ist voellig still und sieht
# in JEDER Statusabfrage gesund aus — dieselbe Bruchart wie die Sperre auf dem
# toten Port. Geprueft wird darum nicht die Vermutung, sondern der Filter, den
# fail2ban WIRKLICH benutzt: er wird beim Dienst abgefragt und damit gezaehlt.
#
# Achtung beim Lesen des Ergebnisses: das `+` in der Filterzeile ist ein ODER,
# kein UND (journalctl-Konvention). `_SYSTEMD_UNIT=sshd.service + _COMM=sshd`
# heisst also „Unit sshd.service ODER Programm sshd" — der zweite Zweig faengt
# alles, auch wenn die Unit in Wirklichkeit `ssh.service` heisst. Wer die Zeile
# als UND liest, misst 0 und haelt ein gesundes Jail fuer blind.
echo "--- Sieht das Jail den Journal-Strom? ---"
jm=$(fail2ban-client get sshd journalmatch 2>/dev/null | tail -1)
echo "  Filter: ${jm:-<keiner>}"
if [ -n "$jm" ]; then
	# Unquoted gewollt: die Filterzeile IST eine journalctl-Argumentliste.
	#
	# `-q` ist NICHT Kosmetik: ohne es schreibt journalctl bei einem leeren
	# Treffer die Zeile „-- No entries --", und `wc -l` liefert dann **1** statt
	# 0. Die Pruefung unten ginge damit ausgerechnet im Fehlerfall durch —
	# beim Gegentest genau so passiert.
	treffer=$(journalctl $jm --since "24 hours ago" --no-pager -q 2>/dev/null | wc -l)
	echo "  Zeilen in 24 h: $treffer"
	[ "${treffer:-0}" -gt 0 ] || {
		echo "  FEHLER: Der Filter des Jails trifft KEINE Zeile. Das Jail zaehlt nichts," >&2
		echo "  kann also nie sperren — und sieht dabei in jeder Statusabfrage gesund aus." >&2
		echo "  Echte Unit dieser Maschine: $(systemctl show sshd.service -p Id --value)" >&2
		exit 1
	}
else
	echo "  FEHLER: Jail liefert keinen journalmatch — laeuft fail2ban?" >&2
	exit 1
fi
echo "--- Stufen der Sperre ---"
fail2ban-client get sshd bantime | tail -1 | awk '{print "  Grundzeit: " $0 "s"}'
fail2ban-client get sshd maxretry | tail -1 | awk '{print "  Schwelle:  " $0 " Versuche"}'
fail2ban-client get sshd findtime | tail -1 | awk '{print "  Zeitfenster: " $0 "s"}'
echo "--- Bereichs-Stufensperre ---"
systemctl is-active aregoland-ssh-bereiche.timer | sed 's/^/  Zeitgeber: /'
/usr/local/sbin/ssh-bereich-eskalation.sh stand | sed -n '1,3s/^/  /p'
echo
echo "Fertig. Die Sperr-Regel von fail2ban entsteht erst mit der ersten Sperre;"
echo "sie muss dann auf demselben Port stehen wie oben:"
echo "  nft list chain inet f2b-table f2b-chain"
