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
#            Play build), or /data has no room for the new APK beside the old
#            copy (6301), uninstall it first — ITS DATA ON THE PHONE IS LOST.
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

# MB free on a device's /data (Available column of df), -1 if df did not answer
function FreeMb([string]$dev) {
	$l = @((& $adb -s $dev shell df -k /data) 2>$null | Where-Object { $_ -match '\s\d+\s+\d+\s+\d+\s' }) | Select-Object -Last 1
	if ($l) { [int64](($l -split '\s+')[3]) / 1024 } else { -1 }
}

# the package name inside an APK (6301), from the SDK's aapt2; '' without one
function ApkPackage([string]$file) {
	$aapt = Get-ChildItem -Path 'C:\Android\sdk\build-tools' -Recurse -Filter 'aapt2.exe' -ErrorAction SilentlyContinue | Sort-Object FullName | Select-Object -Last 1
	if (-not $aapt) { return '' }
	((& $aapt.FullName dump packagename $file) 2>$null | Select-Object -First 1 | Out-String).Trim()
}

# Google apps of the emulators' Play image that no check uses (6302)
$emuUnused = @('com.google.android.youtube', 'com.google.android.apps.youtube.music', 'com.google.android.apps.maps',
	'com.google.android.apps.photos', 'com.google.android.gm', 'com.google.android.apps.docs', 'com.google.android.calendar',
	'com.google.android.apps.wellbeing', 'com.google.android.apps.accessibility.voiceaccess',
	'com.google.android.accessibility.switchaccess', 'com.google.android.apps.safetyhub', 'com.google.android.apps.restore')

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
	# 6301: on 11.12 a 179 MB install met emulator-5554 with a full /data ("not
	# enough space") and emulator-5556, up 13 days at load 11, with its package
	# service gone; a plain reboot did not take and both went offline. So: an
	# emulator up for three days or more is restarted cold first (the days-up
	# starvation of 5303), a device whose package service does not answer is
	# left alone, and an APK goes only where /data holds 2.8 times its size
	# (measured on 11.12: the 179 MB APK went in at 512 MB free, Android
	# refused it at 440 MB) - after Android was asked to free its caches, and
	# with `replace` after the old copy of that app was uninstalled.
	if ($g -like 'emulator-*') {
		$up = ((& $adb -s $g shell cat /proc/uptime) | Out-String).Trim()
		$days = 0; if ($up -match '^(\d+)') { $days = [int64]$Matches[1] / 86400 }
		if ($days -ge 3) {
			"${g}: up $([int]$days) days - restarting it cold before the install"
			& (Join-Path $PSScriptRoot 'emulator-reboot.ps1') $g cold
			if ($LASTEXITCODE -ne 0) { "${g}: restart failed - not installing"; $rc = 1; continue }
		}
		# 6302: the room on the emulators' 6 GB /data went to Play's own updates
		# of Google apps no check uses (YouTube, Maps, Photos, Gmail, ...): on
		# 12.12 dropping them gave back 1.2 GB on each (5556: 440 -> 1672 MB
		# free). Their updates go and they are removed for the user, so Play
		# does not update them again; `cmd package install-existing <pkg>`
		# brings one back. WebView, Chrome, Play services and the Play Store
		# stay - our apps and the push path need them.
		foreach ($p in $emuUnused) {
			if (((& $adb -s $g shell pm list packages --user 0 $p) | Out-String) -match "(?m)^package:$([regex]::Escape($p))\s*$") {
				& $adb -s $g shell pm uninstall-system-updates $p | Out-Null
				"${g}: dropped unused $p ($(((& $adb -s $g shell pm uninstall --user 0 $p) 2>&1 | Out-String).Trim()))"
			}
		}
	}
	$svc = ((& $adb -s $g shell service check package) 2>&1 | Out-String).Trim()
	if ($svc -notmatch ': found') {
		"${g}: Android's package service does not answer ($svc) - not installing; restart it first (emulator-reboot $g cold)"
		$rc = 1; continue
	}
	foreach ($apk in $passend) {
		$need = [int64][Math]::Ceiling($apk.Length * 2.8 / 1MB)
		$free = FreeMb $g
		if ($free -ge 0 -and $free -lt $need) {
			"${g}: /data has $([int]$free) MB free, $($apk.Name) needs about $need MB - asking Android to free caches"
			& $adb -s $g shell pm trim-caches "$($need * 2)M" | Out-Null
			$free = FreeMb $g
			"${g}: /data free after trim-caches: $([int]$free) MB"
		}
		if ($free -ge 0 -and $free -lt $need) {
			$paket = ApkPackage $apk.FullName
			$da_ = $paket -and ((& $adb -s $g shell pm path $paket) | Out-String).Trim()
			if ($ersetzen -and $da_) {
				"${g}: uninstalling $paket to make room (replace - its data on this device is lost)"
				& $adb -s $g uninstall $paket
				# Android hands the space back some seconds after the uninstall
				$until = (Get-Date).AddSeconds(60)
				do { Start-Sleep -Seconds 5; $free = FreeMb $g } while ($free -ge 0 -and $free -lt $need -and (Get-Date) -lt $until)
				"${g}: /data free now: $([int]$free) MB"
			}
		}
		if ($free -ge 0 -and $free -lt $need) {
			"${g}: not installing $($apk.Name) - /data has $([int]$free) MB free, about $need MB needed$(if (-not $ersetzen) { "; with 'replace' the old copy of the app is uninstalled first (its data is lost)" })"
			$rc = 1; continue
		}
		"${g}: installing $($apk.Name) (/data free: $([int]$free) MB)"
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
	# 6578: a seat build over the REAL app is a check build - it serves its own
	# embedded page and never takes live's web part (ota_assets CHECK_BUILD). The
	# Galaxy's real app stood on a 16.12 page for nine days, and its diagnostics
	# were read as a failed download.
	if ($lauf -notmatch '^android-v') {
		foreach ($apk in $passend) {
			if ((ApkPackage $apk.FullName) -ne 'eu.aregoland.app') { continue }
			"NOTE: ${g}: the REAL app (eu.aregoland.app) is now a seat check build: it takes NO web part update from live."
			"      The release has another signature, so going back WIPES the app's data on this device:"
			"      kz-device laptop start <jobs> install-apk android-v0.0.<newest> $g replace"
		}
	}
	& $adb -s $g shell pm list packages -f aregoland
	$f = Join-Path $env:KZ_RESULT "android-$g.png"
	& $adb -s $g shell screencap -p /sdcard/kz-screen.png
	& $adb -s $g pull /sdcard/kz-screen.png $f | Out-Null
	"screenshot: android-$g.png"
}
exit $rc
