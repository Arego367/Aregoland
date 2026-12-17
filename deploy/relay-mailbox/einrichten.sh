#!/bin/bash
# Relay mailbox on relay.aregoland.eu (task 6595b) — sealed sends for people
# without a Nest, kept at most 7 days, 500 MB per mailbox (Aras 6583l/6583o).
#
#   Folder onto the relay, then there as root:
#     einrichten.sh <source-dir>        e.g. einrichten.sh /tmp/relay-mailbox
#
# Lays: user aregoland-mailbox, /usr/local/lib/aregoland-mailbox/relay-mailbox.py,
# the unit aregoland-relay-mailbox.service, the certificate copy in
# /etc/aregoland-mailbox/tls plus a certbot deploy hook that renews it, and
# opens 8443/tcp in ufw. Uses only python3 and python3-cryptography, both
# Ubuntu's own and already on the relay. Runs again without harm: everything
# is overwritten; the keys and parcels in /var/lib/aregoland-mailbox stay.
set -eu

QUELLE="${1:-}"
[ -n "$QUELLE" ] && [ -f "$QUELLE/relay-mailbox.py" ] \
	|| { echo "source dir missing. usage: einrichten.sh <source-dir>" >&2; exit 1; }
[ "$(id -u)" = 0 ] || { echo "run as root" >&2; exit 1; }
LIVE=/etc/letsencrypt/live/relay.aregoland.eu
[ -r "$LIVE/fullchain.pem" ] || { echo "no certificate at $LIVE — is this the relay?" >&2; exit 1; }
python3 -c 'import cryptography.hazmat.primitives.ciphers.aead' \
	|| { echo "python3-cryptography missing (it is Ubuntu's own: apt install python3-cryptography)" >&2; exit 1; }

id aregoland-mailbox >/dev/null 2>&1 \
	|| useradd --system --no-create-home --home-dir /nonexistent --shell /usr/sbin/nologin aregoland-mailbox

install -d -m 755 /usr/local/lib/aregoland-mailbox
install -m 644 "$QUELLE/relay-mailbox.py" /usr/local/lib/aregoland-mailbox/relay-mailbox.py
install -d -o root -g aregoland-mailbox -m 750 /etc/aregoland-mailbox /etc/aregoland-mailbox/tls
install -o root -g aregoland-mailbox -m 0644 "$LIVE/fullchain.pem" /etc/aregoland-mailbox/tls/fullchain.pem
install -o root -g aregoland-mailbox -m 0640 "$LIVE/privkey.pem"   /etc/aregoland-mailbox/tls/privkey.pem
install -m 755 "$QUELLE/cert-deploy-hook.sh" /etc/letsencrypt/renewal-hooks/deploy/aregoland-mailbox.sh
install -m 644 "$QUELLE/aregoland-relay-mailbox.service" /etc/systemd/system/aregoland-relay-mailbox.service

if command -v ufw >/dev/null 2>&1 && ufw status | grep -q '^Status: active'; then
	ufw allow 8443/tcp comment 'aregoland relay mailbox (6595)' >/dev/null
	echo "ufw: 8443/tcp open"
fi

systemctl daemon-reload
systemctl enable --now aregoland-relay-mailbox.service
systemctl restart aregoland-relay-mailbox.service
sleep 2

echo
echo "=== Look instead of assume ==="
systemctl is-active aregoland-relay-mailbox.service
curl -sS --max-time 5 https://relay.aregoland.eu:8443/mailbox/v1/health && echo
curl -sS --max-time 5 https://relay.aregoland.eu:8443/mailbox/v1/key && echo
sleep 60
cat /run/aregoland-mailbox/figures
echo "Outside: the IONOS panel must let 8443/tcp in; check from another machine:"
echo "  curl -sS https://relay.aregoland.eu:8443/mailbox/v1/health"
