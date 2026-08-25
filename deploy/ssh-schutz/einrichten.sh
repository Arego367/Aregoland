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
if ! printf '%s' "$KZ_ANSCHLUSS" | grep -qE '^([0-9]{1,3}\.){3}[0-9]{1,3}(/[0-9]{1,2})?$'; then
	cat >&2 <<'HINT'
Adresse der KZ fehlt oder sieht nicht wie eine IPv4-Adresse aus.

Aufruf: einrichten.sh <quell-ordner> <adresse-der-kz>

Die aktuelle Adresse steht in `Agenten/Server.md`; abfragen laesst sie sich auf
der KZ mit `curl -s https://api.ipify.org`. Sie ist eine Einwahl-Adresse und
wechselt — nach einem Wechsel dieses Skript einfach erneut aufrufen.
HINT
	exit 1
fi

install -d -m 755 /etc/aregoland
install -m 644 "$QUELLE/ssh-schutz.nft"               /etc/aregoland/ssh-schutz.nft
install -m 755 "$QUELLE/ssh-schutz.sh"                /usr/local/sbin/ssh-schutz.sh
install -m 644 "$QUELLE/aregoland-ssh-schutz.service" /etc/systemd/system/aregoland-ssh-schutz.service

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

echo
echo "=== Nachsehen statt annehmen ==="
echo "--- nftables-Tabelle ---"
nft list table inet aregoland-ssh >/dev/null 2>&1 \
	&& echo "  steht" || { echo "  FEHLT" >&2; exit 1; }
echo "--- fail2ban-Ausnahmen ---"
fail2ban-client get sshd ignoreip
echo "--- sshd-Port laut sshd -T ---"
sshd -T | awk '/^port /{print "  " $2}'
echo
echo "Fertig. Die Sperr-Regel von fail2ban entsteht erst mit der ersten Sperre;"
echo "sie muss dann auf demselben Port stehen wie oben:"
echo "  nft list chain inet f2b-table f2b-chain"
