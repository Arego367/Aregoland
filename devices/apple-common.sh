#!/bin/bash
# Shared part of the Apple jobs (cover sheet 3375) — sourced, never a job of
# its own (no `devices/apple-common.sh` run: it does nothing alone).
#
# What it gives the job:
#   web_bundle        the repo's dist/ (generate + vite build), as Tauri gets it
#   xcode_project     native/ios/Aregoland.xcodeproj from native/ios/project.yml
#   signing_keychain  a keychain of the jobs' own, unlocked: a job runs over
#                     ssh, where the login keychain stays locked for codesign
#   ASC_AUTH          the -authentication* flags for xcodebuild, from $KZ_CONFIG
#   APPLE_VERSION     versions.json → .apple; APPLE_BUILD the UTC minute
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
APPLE_VERSION=$(plutil -extract apple raw -o - "$KZ_SRC/versions.json")
APPLE_BUILD=$(date -u +%Y%m%d%H%M)
# Build output outside the run folder, kept between runs (faster, and the run
# folder is what goes back to KZ).
DERIVED=$HOME/kz/derived
export LANG=en_US.UTF-8

web_bundle() {
	command -v xcodegen >/dev/null || brew install xcodegen
	cd "$KZ_SRC"
	npx --yes pnpm@10.33.2 install --frozen-lockfile
	npx --yes pnpm@10.33.2 generate
	npx --yes pnpm@10.33.2 exec vite build --outDir dist --emptyOutDir
}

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
	security default-keychain -d user -s "$kc"
	# keys Xcode created here may be used by codesign without a dialog
	security set-key-partition-list -S apple-tool:,apple:,codesign: -s -k "$(cat "$pass_file")" "$kc" >/dev/null 2>&1 || true
}

# The id of the plugged-in iPhone (devicectl), or nothing.
iphone_id() {
	local out=$KZ_RESULT/.devices.json
	xcrun devicectl list devices --json-output "$out" >/dev/null 2>&1 || return 0
	python3 -c '
import json, sys
for d in json.load(open(sys.argv[1]))["result"]["devices"]:
    if d["hardwareProperties"].get("platform") == "iOS" and d["connectionProperties"].get("transportType") == "wired":
        print(d["hardwareProperties"]["udid"]); break' "$out"
	rm -f "$out"
}
