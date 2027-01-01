#!/bin/bash
# Once (cover sheet 3375): the Developer ID certificate for the Mac download.
# Apple lets only the Account Holder create it, so the API key cannot (its
# export said „no access to cloud-managed distribution certificates"). This
# job makes the key pair inside the jobs' keychain on the Mac — the private key
# never leaves it — and returns only the certificate request,
# result/developer-id.csr, which Aras uploads at developer.apple.com. The
# certificate he downloads goes to ~/kz/developer-id.cer on the Mac;
# the Mac download imported it from there (retired, 7415).
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
signing_keychain
if grep -q 'Developer ID Application' <<<"$(security find-identity -v -p codesigning)"; then
	echo "a Developer ID identity is already in the keychain — nothing to do"; exit 0
fi
tmp=$(mktemp -d); trap 'rm -rf "$tmp"; restore_default_keychain' EXIT
openssl req -new -newkey rsa:2048 -nodes -keyout "$tmp/key.pem" -out "$KZ_RESULT/developer-id.csr" \
	-subj "/emailAddress=info@aregoland.de/CN=Aregoland Developer ID/C=DE" 2>/dev/null
# `security` reads the classic RSA form only (BEGIN RSA PRIVATE KEY); OpenSSL 3
# needs -traditional for it, LibreSSL (macOS's own) writes it without.
openssl rsa -in "$tmp/key.pem" -out "$tmp/rsa.pem" -traditional 2>/dev/null \
	|| openssl rsa -in "$tmp/key.pem" -out "$tmp/rsa.pem" 2>/dev/null
security import "$tmp/rsa.pem" -k "$HOME/kz/signing.keychain-db" -t priv -f openssl \
	-T /usr/bin/codesign -T /usr/bin/productsign -T /usr/bin/xcodebuild
security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$(cat "$HOME/kz/signing.keychain-pass")" \
	"$HOME/kz/signing.keychain-db" >/dev/null
echo "request: developer-id.csr (the private key stays in the keychain)"
