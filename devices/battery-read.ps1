# How much battery the app used on each Android test device (5289i), read
# only: nothing is reset, tapped or restarted.
#
#   kz-device laptop start <folder> battery-read [package-part]
#
# Per adb device it writes bat-<serial>.txt into the result: `dumpsys battery`,
# the Aregoland packages, per package its version, standby bucket and
# `dumpsys batterystats --charged <pkg>`, and the device-idle whitelist. The
# number to record per build is the line `UID u0a<uid>: <mAh> fg: .. bg: ..`
# under „Estimated power use (mAh)" with its `cpu=` / `cpu:bg=` split; a rise
# of bg mAh per hour of more than 30 % against the last build on the same
# device, in a quiet window (test loop paused, screen off), is a finding
# (5289j). Never `batterystats --reset`: it wipes the history for everyone.
# A phone on USB has „Time on battery: 0ms" — the per-app mAh compare
# builds, they are no percent per hour.
param([string]$Match = 'aregoland')
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
if (-not $adb) { 'battery-read: no adb on this laptop'; exit 2 }
if ($Match -notmatch '^[\w.]+$') { 'battery-read: package part allows only letters, digits, _ and .'; exit 2 }

function AdbTimed([string[]]$a, [int]$sec = 60) {
	$j = Start-Job { param($x, $y) & $x @y 2>&1 } -ArgumentList $adb, $a
	if (Wait-Job $j -Timeout $sec) { (Receive-Job $j | Out-String) } else { Stop-Job $j; "(timed out after $sec s)" }
}

$serials = (AdbTimed @('devices') 20) -split "`r?`n" | Where-Object { $_ -match '^(\S+)\s+device$' } | ForEach-Object { ($_ -split '\s+')[0] }
if (-not $serials) { 'battery-read: no device online'; exit 1 }

foreach ($s in $serials) {
	$out = "== $s  $(Get-Date -Format o)`n"
	$out += "`n-- dumpsys battery`n" + (AdbTimed @('-s', $s, 'shell', 'dumpsys battery') 30)
	$pkgs = (AdbTimed @('-s', $s, 'shell', 'pm list packages') 30) -split "`r?`n" |
		Where-Object { $_ -match "^package:(.*$Match.*)$" } | ForEach-Object { ($_ -replace '^package:', '').Trim() }
	$out += "`n-- packages: $($pkgs -join ', ')`n"
	foreach ($p in $pkgs) {
		$out += "`n-- $p version`n" + (AdbTimed @('-s', $s, 'shell', "dumpsys package $p | grep -E 'versionName|versionCode|lastUpdateTime'") 30)
		$out += "-- $p standby bucket: " + (AdbTimed @('-s', $s, 'shell', "am get-standby-bucket $p") 20)
		$out += "`n-- $p batterystats --charged`n" + (AdbTimed @('-s', $s, 'shell', "dumpsys batterystats --charged $p") 120)
	}
	$out += "`n-- deviceidle whitelist`n" + (AdbTimed @('-s', $s, 'shell', 'dumpsys deviceidle whitelist') 30)
	$path = Join-Path $env:KZ_RESULT "bat-$s.txt"
	Set-Content -Path $path -Value $out -Encoding UTF8
	"$s -> bat-$s.txt ($($out.Length) chars)"
	($out -split "`r?`n" | Where-Object { $_ -match '^\s*UID u0a\d+:' -or $_ -match 'Time on battery:' }) | ForEach-Object { "  $($_.Trim())" }
}
'battery-read: done'
exit 0
