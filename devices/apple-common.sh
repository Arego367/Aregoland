#!/bin/bash
# Shared part of the Apple jobs (cover sheet 3375) — sourced, never a job of
# its own (no `devices/apple-common.sh` run: it does nothing alone).
#
# 7415: the WebView app for iPhone and Mac is retired, so nothing here builds,
# signs for release or uploads it any more. What is left serves the hand
# (devices/hand.sh), the store entry (asc-*) and the notarization look.
#
# What it gives the job:
#   xcode_project     native/ios/Aregoland.xcodeproj from native/ios/project.yml
#   signing_keychain  a keychain of the jobs' own, unlocked: a job runs over
#                     ssh, where the login keychain stays locked for codesign;
#                     the default only until the job ends (EXIT trap)
#   ASC_AUTH          the -authentication* flags for xcodebuild, from $KZ_CONFIG
# The App Store Connect key stays a path: neither it nor its content is
# printed, and nothing here writes into $KZ_RESULT but what a job asks for.
set -euo pipefail
export PATH=/opt/homebrew/bin:/usr/local/bin:$PATH
# shellcheck disable=SC1090
. "$KZ_CONFIG"
for v in ASC_KEY_ID ASC_ISSUER_ID ASC_KEY_FILE; do
	[ -n "${!v:-}" ] || { echo "error: $v missing in \$KZ_CONFIG" >&2; exit 2; }
done
[ -r "$ASC_KEY_FILE" ] || { echo "error: the key file named in \$KZ_CONFIG is not readable" >&2; exit 2; }
ASC_AUTH=(-allowProvisioningUpdates -authenticationKeyPath "$ASC_KEY_FILE"
	-authenticationKeyID "$ASC_KEY_ID" -authenticationKeyIssuerID "$ASC_ISSUER_ID")
# Build output outside the run folder, kept between runs (faster, and the run
# folder is what goes back to KZ).
DERIVED=$HOME/kz/derived
export LANG=en_US.UTF-8

xcode_project() {
	(cd "$KZ_SRC/native/ios" && xcodegen generate --quiet)
}

signing_keychain() {
	local kc=$HOME/kz/signing.keychain-db pass_file=$HOME/kz/signing.keychain-pass
	if [ ! -f "$kc" ]; then
		(umask 077; openssl rand -hex 24 >"$pass_file")
		security create-keychain -p "$(cat "$pass_file")" "$kc"
		security set-keychain-settings "$kc" # no auto-lock
	fi
	security unlock-keychain -p "$(cat "$pass_file")" "$kc"
	security list-keychains -d user -s "$kc" $(security list-keychains -d user | tr -d '"' | grep -v signing.keychain)
	# Default only while the job runs: Xcode puts the private key of a
	# certificate it makes itself into the default keychain, and over ssh the
	# login keychain stays locked. Left as the default, every app on the Mac
	# stored its items here and macOS asked Aras for a password he has not
	# (arego-ki 3489gc) — so the old default comes back when the job ends.
	SIGNING_PREV_DEFAULT=$(security default-keychain -d user | tr -d '" ' || true)
	case "$SIGNING_PREV_DEFAULT" in
	'' | *signing.keychain*) SIGNING_PREV_DEFAULT=$HOME/Library/Keychains/login.keychain-db ;;
	esac
	trap restore_default_keychain EXIT
	security default-keychain -d user -s "$kc"
	# keys Xcode created here may be used by codesign without a dialog
	security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$(cat "$pass_file")" "$kc" >/dev/null 2>&1 || true
}

# Hands the default back that signing_keychain took over; a job with an EXIT
# trap of its own calls it from there.
restore_default_keychain() {
	[ -n "${SIGNING_PREV_DEFAULT:-}" ] && security default-keychain -d user -s "$SIGNING_PREV_DEFAULT" || true
}

# The id of the test iPhone (devicectl), or nothing: the plugged-in one, else
# (6379) the paired one devicectl reaches over Wi-Fi — the cable link can hang
# for days, and every devicectl and xcodebuild step works over the network too.
iphone_id() {
	local out=$KZ_RESULT/.devices.json
	xcrun devicectl list devices --json-output "$out" >/dev/null 2>&1 || return 0
	python3 -c '
import json, sys
phones = [d for d in json.load(open(sys.argv[1]))["result"]["devices"]
          if d["hardwareProperties"].get("platform") == "iOS"
          and d["hardwareProperties"].get("reality") == "physical"
          and d["connectionProperties"].get("pairingState") == "paired"]
phones.sort(key=lambda d: d["connectionProperties"].get("transportType") != "wired")
if phones: print(phones[0]["hardwareProperties"]["udid"])' "$out"
	rm -f "$out"
}

# Notarization never waits inside a run (3375): Apple's first checks of a new
# account took hours, and one run at a time means a waiting run holds every
# other job. `notary_submit` hands a file to Apple and remembers it under
# ~/kz/notary/<id>/ (the file and its name); `notary_check` asks Apple and, once
# accepted, staples the file there. Apple's log is printed on refusal (it names
# files, never the key).
NOTARY=$HOME/kz/notary
notary() { xcrun notarytool "$@" --key "$ASC_KEY_FILE" --key-id "$ASC_KEY_ID" --issuer "$ASC_ISSUER_ID"; }
notary_submit() {
	local out sid
	out=$(notary submit "$1" --output-format plist 2>&1) || { echo "$out"; return 1; }
	sid=$(echo "$out" | plutil -extract id raw -o - - 2>/dev/null)
	[ -n "$sid" ] || { echo "$out"; return 1; }
	mkdir -p "$NOTARY/$sid"
	cp "$1" "$NOTARY/$sid/"
	echo "notarization submitted: $sid ($(basename "$1"))"
}
# $1 = submission id; prints the status; 0 once accepted and stapled.
notary_check() {
	local status file
	status=$(notary info "$1" --output-format plist 2>/dev/null | plutil -extract status raw -o - - 2>/dev/null)
	echo "notarization $1: ${status:-unknown}"
	case "$status" in
		Accepted)
			file=$(ls "$NOTARY/$1"/* 2>/dev/null | sed -n 1p)
			[ -n "$file" ] || { echo "no file kept for $1"; return 1; }
			xcrun stapler staple "$file" && spctl -a -vv -t open --context context:primary-signature "$file" 2>&1
			;;
		Invalid | Rejected) notary log "$1"; return 1 ;;
		*) return 2 ;;
	esac
}
