#!/bin/sh
# Aregoland relay mailbox (6595b): hand a renewed certificate to the mailbox.
# Laid as /etc/letsencrypt/renewal-hooks/deploy/aregoland-mailbox.sh by einrichten.sh.
set -e
LIVE=/etc/letsencrypt/live/relay.aregoland.eu
install -o root -g aregoland-mailbox -m 0644 "$LIVE/fullchain.pem" /etc/aregoland-mailbox/tls/fullchain.pem
install -o root -g aregoland-mailbox -m 0640 "$LIVE/privkey.pem"   /etc/aregoland-mailbox/tls/privkey.pem
systemctl restart aregoland-relay-mailbox
