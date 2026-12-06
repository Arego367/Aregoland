#!/bin/bash
# Shared part of the Apple jobs (cover sheet 3375) — sourced, never a job of
# its own (no `devices/apple-common.sh` run: it does nothing alone).
#
# What it gives the job:
#   web_bundle        the repo's dist/ (generate + vite build), as Tauri gets it
#   app_icon          the asset catalog from desktop/src-tauri/icons/icon.png,
#                     the one icon source of every shell (icon/README.md)
#   xcode_project     native/ios/Aregoland.xcodeproj from native/ios/project.yml,
#                     after call_gate_check (the call gate on the core's vectors)
#                     and page_return_check (when the shell loads its page again)
#   signing_keychain  a keychain of the jobs' own, unlocked: a job runs over
#                     ssh, where the login keychain stays locked for codesign;
#                     the default only until the job ends (EXIT trap)
#   ASC_AUTH          the -authentication* flags for xcodebuild, from $KZ_CONFIG
#   APPLE_VERSION     versions.json → .apple; APPLE_BUILD the UTC minute
#   debug_builds      both Debug apps (iPhone, Mac) built, the iPhone's installed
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
	# 3491: say in the log which commit the bundle will name — run
	# 20261020-185242-10285 built „unknown" and its log did not show why.
	if [ -f .build-commit ]; then echo "build stamp: $(cat .build-commit)"
	else echo "build stamp: none — this build reports „Stand der App: unknown“ (the sender found no commit)"; fi
	npx --yes pnpm@10.33.2 install --frozen-lockfile
	npx --yes pnpm@10.33.2 generate
	npx --yes pnpm@10.33.2 exec vite build --outDir dist --emptyOutDir
}

app_icon() {
	local src=$KZ_SRC/desktop/src-tauri/icons/icon.png
	local set=$KZ_SRC/native/ios/AregolandShell/Assets.xcassets/AppIcon.appiconset
	local flat=$KZ_RESULT/.icon-flat.jpg
	mkdir -p "$set"
	printf '{"info":{"author":"xcode","version":1}}\n' >"$set/../Contents.json"
	# The store refuses an icon with an alpha channel: flatten once through JPEG.
	sips -s format jpeg -s formatOptions 100 "$src" --out "$flat" >/dev/null
	sips -s format png -z 1024 1024 "$flat" --out "$set/icon-1024.png" >/dev/null
	local images='{"idiom":"universal","platform":"ios","size":"1024x1024","filename":"icon-1024.png"}'
	for s in 16 32 128 256 512; do
		for m in 1 2; do
			local px=$((s * m)) name="mac-${s}@${m}x.png"
			sips -z "$px" "$px" "$set/icon-1024.png" --out "$set/$name" >/dev/null
			images="$images,{\"idiom\":\"mac\",\"size\":\"${s}x${s}\",\"scale\":\"${m}x\",\"filename\":\"$name\"}"
		done
	done
	printf '{"images":[%s],"info":{"author":"xcode","version":1}}\n' "$images" >"$set/Contents.json"
	rm -f "$flat"
}

xcode_project() {
	call_gate_check
	page_return_check
	(cd "$KZ_SRC/native/ios" && xcodegen generate --quiet)
}

# 5452: the iPhone's call gate (AregolandShell/CallGateLogic.swift) against
# every `gate` step of the core's vectors — compiled alone, before any Apple
# build; a miss stops the job (the Android half: gradle pruefeAnrufTor).
call_gate_check() {
	local bin
	bin=$(mktemp -d)/call-gate-check
	swiftc -O -parse-as-library "$KZ_SRC/native/ios/AregolandShell/CallGateLogic.swift" \
		"$KZ_SRC/native/ios/checks/CallGateLogicCheck.swift" -o "$bin"
	"$bin" "$KZ_SRC/native/shared/generated/vectors/ring-gate.json"
	rm -rf "$(dirname "$bin")"
}

# 5492: when the shell loads its page again (AregolandShell/PageReturn.swift)
# — its cases in native/ios/checks/PageReturnCheck.swift, compiled alone the
# same way; a miss stops the job.
page_return_check() {
	local bin
	bin=$(mktemp -d)/page-return-check
	swiftc -O -parse-as-library "$KZ_SRC/native/ios/AregolandShell/PageReturn.swift" \
		"$KZ_SRC/native/ios/checks/PageReturnCheck.swift" -o "$bin"
	"$bin"
	rm -rf "$(dirname "$bin")"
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

# Archive for one platform and hand it to App Store Connect (TestFlight
# processing; nothing goes public by this). $1: iOS | macOS. The export signs
# with the cloud-managed distribution certificate — that is why the key has
# the Admin role (3375b).
store_upload() {
	local platform=$1 work=$HOME/kz/upload-$1
	rm -rf "$work"; mkdir -p "$work"
	cat >"$work/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
	<key>method</key><string>app-store-connect</string>
	<key>destination</key><string>upload</string>
	<key>signingStyle</key><string>automatic</string>
	<key>teamID</key><string>X76H4B3YAG</string>
	<key>manageAppVersionAndBuildNumber</key><false/>
	<key>uploadSymbols</key><true/>
</dict></plist>
PLIST
	cd "$KZ_SRC/native/ios"
	xcodebuild -project Aregoland.xcodeproj -scheme Aregoland -configuration Release \
		-destination "generic/platform=$platform" -derivedDataPath "$DERIVED/$platform-release" \
		-archivePath "$work/Aregoland.xcarchive" "${ASC_AUTH[@]}" \
		MARKETING_VERSION="$APPLE_VERSION" CURRENT_PROJECT_VERSION="$APPLE_BUILD" \
		archive 2>&1 | grep -E 'error|warning: |\*\* ' | tail -80
	[ "${PIPESTATUS[0]}" -eq 0 ] || return 1
	# 3653d: what goes to the store carries nothing of the test app (card 0.130).
	node "$KZ_SRC/scripts/check-store-shell.mjs" "$work/Aregoland.xcarchive/Products/Applications/Aregoland.app" || return 1
	xcodebuild -exportArchive -archivePath "$work/Aregoland.xcarchive" \
		-exportOptionsPlist "$work/export.plist" -exportPath "$work/export" "${ASC_AUTH[@]}" 2>&1 | tail -40
	[ "${PIPESTATUS[0]}" -eq 0 ] || return 1
	echo "uploaded $platform $APPLE_VERSION ($APPLE_BUILD)"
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

# Both Debug apps — the iPhone's (installed on it) and the Mac's in
# $DERIVED/mac/Build/Products/Debug — for the jobs that run the two side by
# side (apple-pair, apple-permissions; 3375cc/cd). $1: the iPhone's id;
# $2: the scheme — Aregoland (default, the real app) or AregolandTest (3653d,
# the test app: AregolandTest.app, eu.aregoland.app.test, page = dev).
debug_builds() {
	local udid=$1 scheme=${2:-Aregoland} dest rc
	web_bundle
	app_icon
	xcode_project
	signing_keychain
	cd "$KZ_SRC/native/ios"
	for dest in "platform=iOS,id=$udid" "platform=macOS"; do
		set +e
		xcodebuild -project Aregoland.xcodeproj -scheme "$scheme" -configuration Debug \
			-destination "$dest" -derivedDataPath "$DERIVED/$([ "$dest" = platform=macOS ] && echo mac || echo ios)" \
			-allowProvisioningDeviceRegistration "${ASC_AUTH[@]}" \
			MARKETING_VERSION="$APPLE_VERSION" CURRENT_PROJECT_VERSION="$APPLE_BUILD" \
			build >"$KZ_RESULT/xcodebuild-debug.log" 2>&1
		rc=$?
		grep -E 'error|\*\* ' "$KZ_RESULT/xcodebuild-debug.log" | tail -30
		set -e
		# 3624e: a failure whose cause has no „error" in its line showed only
		# „** BUILD FAILED **" — the full log stays in the result, its end here.
		[ "$rc" -eq 0 ] || { echo "— xcodebuild ($dest), last lines:"; grep -v '^    export ' "$KZ_RESULT/xcodebuild-debug.log" | tail -40; exit "$rc"; }
	done
	xcrun devicectl device install app --device "$udid" "$DERIVED/ios/Build/Products/Debug-iphoneos/$scheme.app" 2>&1 | tail -2
}
