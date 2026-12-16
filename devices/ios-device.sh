#!/bin/bash
# The Apple app on the real iPhone (cover sheet 3375): build the web bundle,
# make the Xcode project, sign it for development with the API key, install it
# on the iPhone at the Mac, start it and take a picture of its screen
# (devicectl — no UI test: the iPhone's automation mode does not come up over
# ssh, 3375be). The picture comes back as result/iphone-start.png, the app's
# start in the log. No simulator (Aras).
# `ios-device probe`: started with -KZProbe instead, its console read for a
# minute — the KZPROBE line (WebCrypto and CSP on the custom scheme, 3375t,
# native/ios/AregolandShell/DebugProbe.swift) and result/iphone-probe.png.
# `ios-device drive [account]`: started as a new device with the page driver
# (DebugDriver.swift, 3375cc) — its KZSTEP lines, the KZDRIVE end line and
# result/iphone-drive.png; a failed scenario fails the job. `drive pushtest`
# sends the notification test, ends the app and shows the screen 20 s later
# (3375ab/3375ac); on the way result/iphone-start-1..3.png (the start, 4/8/12 s)
# and iphone-ask-1..10.png (from „Senden" on, every 3 s, while the app holds
# 30 s for the system question — a human taps „Erlauben", then the drive sends
# the test a second time for the banner; 3412r). `drive pushtest fresh` removes
# the app first, so the permission is unanswered as after a first install. `drive chatcode <short code>` chats with a device not driven
# here (3426l): the code — an Android phone's „Kurzcode zum Durchsagen" — is
# handed to the iPhone once it started fresh; the other side answers with a
# message containing „Antwort 3426" within 10 minutes.
set -euo pipefail
. "$KZ_SRC/devices/apple-common.sh"
udid=$(iphone_id)
[ -n "$udid" ] || { echo "error: no iPhone on the cable"; xcrun devicectl list devices; exit 2; }
echo "iPhone: $udid, version $APPLE_VERSION ($APPLE_BUILD)"
# `… adhoc` (last word): ad-hoc signed instead of development — production
# APNs, as TestFlight and the store. This iPhone never opens the development
# (sandbox) push connection, so a development build gets no APNs token there
# (3375ab, apsd: „no token info found in keychain, environment: development").
# Archived in the Debug configuration, so the probe and the driver stay in.
adhoc=''
if [ "${@: -1}" = adhoc ] 2>/dev/null; then adhoc=1; set -- "${@:1:$(($# - 1))}"; fi
web_bundle
app_icon
xcode_project
signing_keychain
cd "$KZ_SRC/native/ios"
set +e
if [ -z "$adhoc" ]; then
	xcodebuild -project Aregoland.xcodeproj -scheme Aregoland -configuration Debug \
		-destination "platform=iOS,id=$udid" -derivedDataPath "$DERIVED/ios" \
		-allowProvisioningDeviceRegistration "${ASC_AUTH[@]}" \
		MARKETING_VERSION="$APPLE_VERSION" CURRENT_PROJECT_VERSION="$APPLE_BUILD" AREGOLAND_BUILD_COMMIT="$APPLE_COMMIT" \
		build 2>&1 | tee "$KZ_RESULT/xcodebuild.log" | grep -E 'error|warning: |\*\* ' | tail -60
	rc=${PIPESTATUS[0]}
	app="$DERIVED/ios/Build/Products/Debug-iphoneos/Aregoland.app"
else
	work=$HOME/kz/adhoc-ios
	rm -rf "$work"; mkdir -p "$work"
	cat >"$work/export.plist" <<PLIST
<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
	<key>method</key><string>release-testing</string>
	<key>signingStyle</key><string>automatic</string>
	<key>teamID</key><string>X76H4B3YAG</string>
</dict></plist>
PLIST
	xcodebuild -project Aregoland.xcodeproj -scheme Aregoland -configuration Debug \
		-destination "generic/platform=iOS" -derivedDataPath "$DERIVED/ios-adhoc" \
		-archivePath "$work/Aregoland.xcarchive" "${ASC_AUTH[@]}" \
		MARKETING_VERSION="$APPLE_VERSION" CURRENT_PROJECT_VERSION="$APPLE_BUILD" AREGOLAND_BUILD_COMMIT="$APPLE_COMMIT" APS_ENVIRONMENT=production \
		archive 2>&1 | tee "$KZ_RESULT/xcodebuild.log" | grep -E 'error|warning: |\*\* ' | tail -60
	rc=${PIPESTATUS[0]}
	if [ "$rc" -eq 0 ]; then
		xcodebuild -exportArchive -archivePath "$work/Aregoland.xcarchive" -exportOptionsPlist "$work/export.plist" \
			-exportPath "$work/export" "${ASC_AUTH[@]}" 2>&1 | grep -E 'error|\*\* ' | tail -20
		rc=${PIPESTATUS[0]}
		(cd "$work" && unzip -q -o export/*.ipa)
	fi
	app="$work/Payload/Aregoland.app"
fi
set -e
# 3412i: a failure whose cause has no „error" in its line (a failed build phase,
# a signing refusal) showed only „** … FAILED **" — the full log comes back as
# result/xcodebuild.log, and its last lines stand here.
if [ "$rc" -ne 0 ]; then echo "— last lines of xcodebuild"; tail -40 "$KZ_RESULT/xcodebuild.log"; exit "$rc"; fi
# `drive pushtest fresh`: the app is removed first, so the notification
# permission is unanswered as after a first install (3412r) — its data on the
# iPhone goes with it.
if [ "${1:-}" = drive ] && [ "${2:-}" = pushtest ] && [ "${3:-}" = fresh ]; then
	xcrun devicectl device uninstall app --device "$udid" eu.aregoland.app 2>&1 | tail -2 || true
	echo "pushtest: app removed first (fresh)"
	removed=1
fi
xcrun devicectl device install app --device "$udid" "$app" 2>&1 | tail -5
shot="$KZ_RESULT/iphone-start.png"
if [ "${1:-}" = probe ] || [ "${1:-}" = probefresh ] || [ "${1:-}" = drive ]; then
	if [ "$1" = probe ]; then args=(-KZProbe) last='^KZPROBE ' wait=60
	elif [ "$1" = probefresh ]; then args=(-KZFresh YES -KZProbe) last='^KZPROBE ' wait=60 # the in-memory store of the drive runs
	else args=(-KZFresh YES -KZDrive "${2:-account}") last='^KZDRIVE ' wait=300; fi
	if [ "${2:-}" = chatcode ]; then
		[ -n "${3:-}" ] || { echo "error: drive chatcode needs the other device's short code"; exit 2; }
		wait=1200
	fi
	shot="$KZ_RESULT/iphone-$1.png"
	console="$KZ_RESULT/.console.log"
	xcrun devicectl device process launch --console --terminate-existing --device "$udid" eu.aregoland.app -- "${args[@]}" >"$console" 2>&1 &
	pid=$!
	if [ "${2:-}" = pushtest ]; then
		# 3412r: pictures of the start (no system question may stand there) and,
		# from „Senden" on, every 3 s while the app holds — the question, and the
		# moment a human answers it
		(
			for n in 1 2 3; do
				sleep 4
				xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-start-$n.png" >/dev/null 2>&1 || true
			done
			for _ in $(seq 1 300); do grep -q 'ok send the test' "$console" && break; sleep 1; done
			for n in $(seq 1 10); do
				xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-ask-$n.png" >/dev/null 2>&1 || true
				sleep 3
			done
		) &
		shots=$!
	fi
	if [ "${2:-}" = chatcode ]; then
		# after the fresh start, which removes an earlier run's input file
		for _ in $(seq 1 60); do grep -q '^KZFRESH ' "$console" && break; sleep 1; done
		python3 -c 'import json,sys; print(json.dumps({"contactCode": sys.argv[1]}))' "$3" >"$KZ_RESULT/.input.json"
		xcrun devicectl device copy to --device "$udid" --domain-type appDataContainer \
			--domain-identifier eu.aregoland.app --source "$KZ_RESULT/.input.json" \
			--destination Documents/kz-input.json >/dev/null 2>&1 || echo "error: short code not handed to the iPhone"
		rm -f "$KZ_RESULT/.input.json"
		echo "job: short code handed to the iPhone"
	fi
	for _ in $(seq 1 "$wait"); do grep -q "$last" "$console" && break; sleep 1; done
	sleep 2
	# the device console ends its lines with \r\n — read without the \r, or every value carries it
	grep -E '^KZ(FRESH|STEP|PROBE|DRIVE|PAGE) ' "$console" | tr -d '\r' || true
	grep -q "$last" "$console" || { echo "error: no ${last#^} line in $wait s"; tail -20 "$console"; drive_failed=1; }
	grep -q '^KZDRIVE fail' "$console" && drive_failed=1
	if { [ "${2:-}" = callwait ] || [ "${2:-}" = callring ]; } && [ -z "${drive_failed:-}" ]; then
		# 3375cn: the page registered its PushKit token; the app is ended (closed)
		# and for 3 minutes the screen is pictured every 4 s while someone sends
		# this device a call push (the KZVAL deviceId line names it)
		command -v idevicesyslog >/dev/null || brew install libimobiledevice >/dev/null 2>&1 || true
		grep -E '^KZVAL (deviceId|pushRegister) ' "$console" | tr -d '\r'
		sleep 3
		syslog="$KZ_RESULT/.syslog"
		idevicesyslog -u "$udid" >"$syslog" 2>/dev/null &
		sys=$!
		kill "$pid" 2>/dev/null || true
		echo "callwait: app ended, waiting for a call push"
		for n in $(seq 1 45); do
			xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-call-$n.png" >/dev/null 2>&1 || true
			sleep 3
		done
		kill "$sys" 2>/dev/null || true
		# what CallKit and our app (its NSLog lines) said about the call
		grep -E "Aregoland\(|Aregoland\[|reportNewIncomingCall|reportCall|CXEndCall" "$syslog" | grep -E "push: |reportNewIncomingCall|reportCall|CXEndCall" | cut -c1-260 >"$KZ_RESULT/call-syslog.txt"
		cat "$KZ_RESULT/call-syslog.txt" | tail -20
		rm -f "$syslog"
	fi
	[ -z "${shots:-}" ] || wait "$shots" 2>/dev/null || true
	if [ "${2:-}" = pushtest ] && [ -z "${drive_failed:-}" ]; then
		# the test comes 10 s after it was armed — the app is ended (closed, as
		# after swiping it away; ending the console ends it) and the iPhone's own
		# Settings app comes to the front, so the notification shows as a banner
		command -v idevicesyslog >/dev/null || brew install libimobiledevice >/dev/null 2>&1 || true
		syslog="$KZ_RESULT/.syslog"
		idevicesyslog -u "$udid" >"$syslog" 2>/dev/null &
		sys=$!
		kill "$pid" 2>/dev/null || true
		xcrun devicectl device process launch --device "$udid" com.apple.Preferences >/dev/null 2>&1 || true
		# a banner stands only a few seconds — a burst of pictures around the 10 s
		sleep 5
		for n in 1 2 3 4 5 6 7 8; do
			xcrun devicectl device capture screenshot --device "$udid" --destination "$KZ_RESULT/iphone-push-$n.png" >/dev/null 2>&1 || true
			sleep 1
		done
		kill "$sys" 2>/dev/null || true
		# the delivery as the iPhone logs it: the extension ran, the notification was shown
		grep -E "AregolandNotifications|eu\.aregoland\.app" "$syslog" | grep -iE "deliver|present|extension|notification service|didReceive|banner" | tail -15 | cut -c1-240
		rm -f "$syslog"
	fi
	# the picture while the console still holds the app — ending it ends the app
	xcrun devicectl device capture screenshot --device "$udid" --destination "$shot" 2>&1 | tail -3 || true
	kill "$pid" 2>/dev/null || true
	rm -f "$console"
else
	xcrun devicectl device process launch --terminate-existing --device "$udid" eu.aregoland.app 2>&1 | tail -5
	sleep 20
	xcrun devicectl device capture screenshot --device "$udid" --destination "$shot" 2>&1 | tail -3 || true
fi
xcrun devicectl device info apps --device "$udid" 2>&1 | grep -i aregoland || true
# 3483: removing the app took the test world and the role's account with it —
# the iPhone sends no test results until it is set up again; `resume` cannot
# bring it back, it only starts what is there.
[ -z "${removed:-}" ] || echo "NOTE: the iPhone left the test world (app removed) — run apple-testworld (full, not resume) to bring its role back"
[ -s "$shot" ] || { echo "error: no screen picture from devicectl (3384c)"; exit 3; }
echo "screenshot: $(basename "$shot")"
[ -z "${drive_failed:-}" ] || exit 4
