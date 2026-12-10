# Install the APKs of a seat's build check on the laptop's phones (cover sheet
# 3381). The laptop downloads them itself from the run's pre-release:
#
#   kz-build-fetch --jobs                       (a small folder: devices\ only)
#   kz-device laptop start <folder> install-apk <run> [serial|all] [replace]
#
#   run      the build check's run number (the answer step names it), or a
#            store release's tag android-v0.0.<n> (4344: the APK users got);
#            without it, the APKs in the sent folder's artifacts\ are taken
#   serial   one device (default: RZGL618P50X, the Galaxy A17); `all` = every
#            device adb lists, the emulators included
#   A run of the native app (seat-build android-native) has no loose APK: its zip
#   is unpacked and the APK (eu.aregoland.app.native) installed beside the Tauri apps.
#   An APK named *-x86_64-* (seat-build android-test, 4518) goes only onto a
#   device whose ABI is x86_64 (the laptop's emulators), and there in place of
#   its arm64 twin (the same name without -x86_64); an arm64 device never gets it.
#   replace  if the phone holds the same app signed with another key (the
#            Play build), uninstall it first — ITS DATA ON THE PHONE IS LOST.
#            Without it such an install stays red and says so.
#
# Before: Play Protect's check for adb installs goes off (it would wait for a
# tap on the phone). Afterwards: a test app that ran before is started again,
# then the app's package line and a screenshot of each device.
$ErrorActionPreference = 'Continue'
$ziel = 'RZGL618P50X'
$ersetzen = $false
$lauf = $null
foreach ($a in $args) {
	if ($a -eq 'replace') { $ersetzen = $true } elseif ($a -match '^[0-9]+$' -or $a -match '^android-v[0-9.]+$') { $lauf = $a } else { $ziel = $a }
}
if ($lauf) {
	. (Join-Path $PSScriptRoot 'seat-build-download.ps1')
	if (-not (Get-SeatBuild $lauf '*.apk')) {
		# 6147ap: the native app's build check (android-native) lays its APK in
		# a zip beside the lint report; its debug id eu.aregoland.app.native
		# installs beside the Tauri apps, never over them.
		if (-not (Get-SeatBuild $lauf 'aregoland-android-native-*.zip')) { exit 2 }
		$art = Join-Path $env:KZ_SRC 'artifacts'
		foreach ($z in @(Get-ChildItem -Path $art -Filter 'aregoland-android-native-*.zip')) {
			$d = Join-Path $art $z.BaseName
			Expand-Archive -Path $z.FullName -DestinationPath $d -Force
			Get-ChildItem -Path $d -Recurse -Filter '*.apk' | Move-Item -Destination $art -Force
			"unpacked the native APK from $($z.Name)"
		}
	}
}
$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
if (-not $adb) { 'no adb on this laptop'; exit 2 }

$apks = @(Get-ChildItem -Path (Join-Path $env:KZ_SRC 'artifacts') -Filter '*.apk' -ErrorAction SilentlyContinue)
if ($apks.Count -eq 0) { 'no APK: give the run number, or send a folder with artifacts\*.apk'; exit 2 }

$da = @(& $adb devices | Select-Object -Skip 1 | ForEach-Object { $p = $_ -split "`t"; if ($p.Count -eq 2 -and $p[1] -eq 'device') { $p[0] } })
if ($ziel -eq 'all') { $geraete = $da } else { $geraete = @($ziel) }
if ($geraete.Count -eq 0) { 'no device attached'; & $adb devices -l; exit 2 }

$rc = 0
foreach ($g in $geraete) {
	if ($da -notcontains $g) { "${g}: not attached (adb lists: $($da -join ', '))"; $rc = 1; continue }
	# Play Protect's "scan this app?" on the phone would hold adb install until a
	# tap that never comes (597bx, 3381w): off for adb installs on the test phones
	& $adb -s $g shell settings put global verifier_verify_adb_installs 0
	# 4313: `adb install -r` ends the running app and nothing started it again -
	# the Galaxy's test app (role kind) stood still on the home screen for hours
	# after a seat's install, and every partner's pair-room scenario went red
	# with „Gegenseite nicht da". The test apps running now are noted here and
	# started again after the install.
	$liefen = @(& $adb -s $g shell pm list packages aregoland | ForEach-Object { ($_ -replace '^package:', '').Trim() } |
		Where-Object { $_ -like '*.test' } | Where-Object { ((& $adb -s $g shell pidof $_) | Out-String).Trim() })
	# 4518: each device gets the APKs of its own ABI — the emulators are x86_64,
	# and an arm64 build ran there only through the ARM translation.
	$abi = ((& $adb -s $g shell getprop ro.product.cpu.abi) | Out-String).Trim()
	$x86Namen = @($apks | Where-Object { $_.Name -like '*-x86_64-*' } | ForEach-Object { $_.Name -replace '-x86_64-', '-' })
	$passend = @($apks | Where-Object {
		$istX86 = $_.Name -like '*-x86_64-*'
		if ($abi -eq 'x86_64') { $istX86 -or ($x86Namen -notcontains $_.Name) } else { -not $istX86 }
	})
	foreach ($apk in $apks) { if ($passend -notcontains $apk) { "${g}: skipping $($apk.Name) (device ABI $abi)" } }
	foreach ($apk in $passend) {
		"${g}: installing $($apk.Name)"
		$aus = (& $adb -s $g install -r -d $apk.FullName 2>&1 | Out-String).Trim()
		$aus
		if ($aus -match 'INSTALL_FAILED_UPDATE_INCOMPATIBLE' -and $aus -match 'Package ([A-Za-z0-9_.]+)') {
			$paket = $Matches[1]
			if (-not $ersetzen) { "${g}: $paket is installed with another signature - run again with 'replace' to uninstall it (its data is lost)"; $rc = 1; continue }
			"${g}: uninstalling $paket (replace)"
			& $adb -s $g uninstall $paket
			$aus = (& $adb -s $g install -r -d $apk.FullName 2>&1 | Out-String).Trim()
			$aus
		}
		if ($aus -notmatch 'Success') { $rc = 1 }
	}
	# A test phone has to ring (3679): a fresh test app on a child role is never
	# asked for the notification permission (only via its push switch), so it
	# stood at `default` and calls.notif-permission went red. And it has to talk
	# (3702): the WebView's first getUserMedia raises Android's microphone/camera
	# question, which no person answers on a test device - the caller waited at
	# "Mikrofon-Freigabe=prompt" and calls.accept went red. Granted here for the
	# test apps only (*.test); POST_NOTIFICATIONS is a runtime permission from
	# Android 13 on
	$sdk = 0; [int]::TryParse(((& $adb -s $g shell getprop ro.build.version.sdk) | Out-String).Trim(), [ref]$sdk) | Out-Null
	$rechte = @('RECORD_AUDIO', 'CAMERA')
	if ($sdk -ge 33) { $rechte += 'POST_NOTIFICATIONS' }
	$test = @(& $adb -s $g shell pm list packages aregoland | ForEach-Object { ($_ -replace '^package:', '').Trim() } | Where-Object { $_ -like '*.test' })
	foreach ($p in $test) {
		foreach ($r in $rechte) {
			$out = ((& $adb -s $g shell pm grant $p "android.permission.$r") 2>&1 | Out-String).Trim()
			if ($out) { "${g}: pm grant $p ${r}: $out"; $rc = 1 } else { "${g}: $p granted $r" }
		}
	}
	# the Tauri test app last: the one started last stands in front, and it is the role's loop
	foreach ($p in @($liefen | Sort-Object { $_ -eq 'eu.aregoland.app.test' })) {
		& $adb -s $g shell monkey -p $p -c android.intent.category.LAUNCHER 1 | Out-Null
		Start-Sleep -Seconds 3
		if (((& $adb -s $g shell pidof $p) | Out-String).Trim()) { "${g}: $p ran before the install - started again" } else { "${g}: $p ran before the install and did not start again"; $rc = 1 }
	}
	& $adb -s $g shell pm list packages -f aregoland
	$f = Join-Path $env:KZ_RESULT "android-$g.png"
	& $adb -s $g shell screencap -p /sdcard/kz-screen.png
	& $adb -s $g pull /sdcard/kz-screen.png $f | Out-Null
	"screenshot: android-$g.png"
}
exit $rc
