# What an "isn't responding" (ANR) of the app was (4673q): the reason and the
# main thread's stack, read off an Android device without touching the app.
#
#   kz-device laptop start <folder> anr-dump <serial> [package]
#
# Collects into the result: the ANR lines of the device log ("ANR in", the
# reason, the CPU table after it), the events log's am_anr, the system's
# ANR report (`dumpsys activity anr`), and - on an emulator, where `adb root`
# is allowed - the newest file of /data/anr (the stacks of every thread at the
# moment of the ANR). Nothing is tapped, cleared or restarted: the dialog
# stays where it stands. Without root (the Galaxy, and a Play-image emulator:
# „adbd cannot run as root in production builds") the stacks stay unreadable;
# the ANR block's load and CPU table still say whether the device was starved.
param([string]$Serial = '', [string]$Pkg = 'eu.aregoland.app')
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if (-not $Serial) { 'anr-dump: give a serial (emulator-5554, RZGL618P50X)'; exit 2 }
$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
if (-not $adb) { 'anr-dump: no adb on this laptop'; exit 2 }

function AdbTimed([string[]]$a, [int]$sec = 60) {
	$j = Start-Job { param($x, $y) & $x @y 2>&1 } -ArgumentList $adb, $a
	if (Wait-Job $j -Timeout $sec) { (Receive-Job $j | Out-String) } else { Stop-Job $j; "(timed out after $sec s)" }
}
function Keep([string]$name, [string]$text) {
	$path = Join-Path $env:KZ_RESULT "$name-$Serial.txt"
	Set-Content -Path $path -Value $text -Encoding UTF8
	"  -> $name-$Serial.txt ($($text.Length) chars)"
}

$state = (AdbTimed @('-s', $Serial, 'get-state') 20).Trim()
if ($state -ne 'device') { "anr-dump: $Serial is '$state', not online"; exit 1 }

"== $Serial, $Pkg"
"version: " + ((AdbTimed @('-s', $Serial, 'shell', "dumpsys package $Pkg | grep -E 'versionName|versionCode|lastUpdateTime'") 30).Trim() -replace "`r?`n", ' | ')
"memory: " + ((AdbTimed @('-s', $Serial, 'shell', 'grep -E "MemTotal|MemAvailable" /proc/meminfo') 20).Trim() -replace "`r?`n", ' | ')
"cores: " + (AdbTimed @('-s', $Serial, 'shell', 'nproc') 20).Trim()
"uptime: " + (AdbTimed @('-s', $Serial, 'shell', 'uptime') 20).Trim()

$main = AdbTimed @('-s', $Serial, 'logcat', '-d', '-b', 'main,system,crash', '-v', 'time') 90
$anrAt = @()
$lines = $main -split "`r?`n"
for ($i = 0; $i -lt $lines.Count; $i++) { if ($lines[$i] -match 'ANR in ') { $anrAt += $i } }
"ANR blocks in the device log: $($anrAt.Count)"
$blocks = ''
foreach ($i in $anrAt) {
	$end = [Math]::Min($lines.Count - 1, $i + 60)
	$blocks += ($lines[$i..$end] -join "`n") + "`n-----`n"
}
foreach ($i in $anrAt) { "  " + $lines[$i]; for ($k = 1; $k -le 4 -and $i + $k -lt $lines.Count; $k++) { "  " + $lines[$i + $k] } }
Keep 'anr-log' $blocks
# What ran on the app's side right before: the app's own lines and the WebView's.
# Only the last 4000 such lines: the whole log of a busy emulator ran to
# 12 MB, and the run's result did not come back through the tunnel (4673q).
$appLines = ($lines | Where-Object { $_ -match 'Arego|chromium|cr_|WebView|Tauri|RustStdout|am_proc|ActivityManager' } | Select-Object -Last 4000) -join "`n"
Keep 'app-log' $appLines

$events = AdbTimed @('-s', $Serial, 'logcat', '-d', '-b', 'events', '-v', 'time') 60
$ev = ($events -split "`r?`n" | Where-Object { $_ -match 'am_anr|am_crash|am_proc_start|am_proc_died|am_kill|am_low_memory|wm_on_resume|am_focused' }) -join "`n"
Keep 'events' $ev
($events -split "`r?`n" | Where-Object { $_ -match 'am_anr' }) | ForEach-Object { "  $_" }

Keep 'dumpsys-anr' (AdbTimed @('-s', $Serial, 'shell', 'dumpsys activity anr') 60)
Keep 'dumpsys-proc' (AdbTimed @('-s', $Serial, 'shell', "dumpsys activity processes $Pkg") 60)

if ($Serial -match '^emulator-') {
	$r = (AdbTimed @('-s', $Serial, 'root') 30).Trim()
	"adb root: $r"
	Start-Sleep -Seconds 3
	AdbTimed @('-s', $Serial, 'wait-for-device') 60 | Out-Null
	$list = (AdbTimed @('-s', $Serial, 'shell', 'ls -t /data/anr/') 30).Trim()
	"/data/anr: " + ($list -replace "`r?`n", ' ')
	$newest = ($list -split "`r?`n" | Where-Object { $_ -match '\S' } | Select-Object -First 3)
	foreach ($f in $newest) {
		$f = $f.Trim()
		if ($f -notmatch '^[\w.\-]+$') { continue }
		$t = (AdbTimed @('-s', $Serial, 'shell', "cat /data/anr/$f") 60) -replace "`r", ''
		Keep "trace-$f" $t
		# the app's main thread, straight into the job log
		$m = [regex]::Match($t, '(?s)----- pid \d+ at [^\n]*\nCmd line: ' + [regex]::Escape($Pkg) + '.*?"main"[^\n]*\n(.*?)\n\n')
		if ($m.Success) { "  main thread of $Pkg in ${f}:"; ($m.Groups[1].Value -split "`n" | Select-Object -First 40) | ForEach-Object { "    $_" } }
	}
	AdbTimed @('-s', $Serial, 'unroot') 30 | Out-Null
}
'anr-dump: done'
exit 0
