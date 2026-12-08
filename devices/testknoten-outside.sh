#!/usr/bin/env bash
# testknoten-outside — GET the test node's house line from this device's own
# network (5793): TLS name, certificate end, HTTP code and the first bytes.
# 502 while the node is unpaired; the house-line JSON once it is paired (5794).
set -u
URL="https://testknoten.aregoland.de/house-line"
echo "host: $(hostname) · $URL"
curl -sS -m 20 -o /tmp/testknoten-outside.body -w 'http %{http_code} · tls verify %{ssl_verify_result} · ip %{remote_ip}\n' "$URL"
rc=$?
echo "curl exit $rc"
head -c 300 /tmp/testknoten-outside.body 2>/dev/null; echo
rm -f /tmp/testknoten-outside.body
echo | openssl s_client -connect testknoten.aregoland.de:443 -servername testknoten.aregoland.de 2>/dev/null \
  | openssl x509 -noout -subject -enddate 2>/dev/null
exit 0
