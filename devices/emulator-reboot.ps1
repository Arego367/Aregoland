# Restart one laptop emulator (3495cl) - for an emulator that keeps showing
# "isn't responding" (ANR), loses typed characters, or does not finish
# booting, as emulator-5554 did after a 175 MB APK install on 23.10.
#
#   kz-device laptop start <folder> emulator-reboot emulator-5554 [cold|weak|strong]
#
# Default: `adb reboot` restarts the emulated Android inside the running
# emulator. `cold`: the emulator process itself is ended (`adb emu kill`) and
# started again with the very command line it ran with (read from Windows),
# detached through WMI so it outlives this run. Neither wipes anything: apps,
# accounts and app data stay. Only emulator-* serials are accepted - the real
# Galaxy is never restarted from here (its PIN would lock it, card 3495ax).
# 3653ad (Aras 3653ao: "lieber Emulatoren schwaecher laufen"): `weak` is a cold
# restart as a weak phone - 2 GB of memory and 2 cores (`-memory 2048 -cores
# 2` on its command line), the weakest device the test apps run on; `strong`
# takes the two flags off again. Every later `cold` keeps what it runs with.
# 4956: every restart with the process (cold/weak/strong) also passes the
# host's IPv4 DNS servers that answer as `-dns-server`, so a dead first
# server on the laptop no longer takes the emulator's DNS with it.
# 7051: an emulator that is not on adb (ended by hand, crashed, hung at its start)
# is started by the laptop's own task for it, with the flags that task carries.
# Waits up to 15 minutes for Android's boot-completed, then a screenshot.
param([string]$Serial = '', [string]$Mode = '')
$ErrorActionPreference = 'Continue'

if ($Serial -notmatch '^emulator-\d+$') {
	"emulator-reboot: give an emulator serial (emulator-5554), not '$Serial' - the Galaxy is never restarted here"
	exit 2
}
$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
if (-not $adb) { "emulator-reboot: no adb"; exit 2 }

function AdbTimed([string[]]$a, [int]$sec = 30) {
	$j = Start-Job { param($x, $y) & $x @y 2>&1 } -ArgumentList $adb, $a
	if (Wait-Job $j -Timeout $sec) { (Receive-Job $j | Out-String).Trim() } else { Stop-Job $j; '' }
}

# 6301: an emulator that adb shows `offline` (both on 11.12 after a large
# install) answers no adb command at all, so nothing above could restart it and
# a seat had to ask for a hand at the laptop. Now an offline (or missing)
# emulator is restarted with its process: the process is found by its console
# port (the number in the serial, emulator-5554 = port 5554), its avd name read
# from its own command line, and the mode becomes `cold` if none was given.
$state = AdbTimed @('-s', $Serial, 'get-state')
$online = ($state -eq 'device')
if (-not $online) {
	$why = $(if ($state -match 'error:\s*([^\r\n]+)') { $Matches[1].Trim() } elseif ($state) { $state } else { 'no answer' })
	"emulator-reboot: $Serial is not online ($why) - restarting its process"
	if ($Mode -ne 'weak' -and $Mode -ne 'strong') { $Mode = 'cold' }
}

# 6673: a restart from here ends the test app's page in front, and the page
# counted the relaunch as a page start (3653F) - the keeper's cold restart of
# a starving emulator (6552, up >= 8 h) did that twice on one build of kind
# (18.12 21:43Z, 19.12 09:03Z), and the third start was a neustart alarm. So
# the app goes to the background first: the page notes when it went hidden
# (3720), and its next start, more than CLOSED_HIDDEN_MS later, is a cold
# start, not a restart. The wait lets the WebView write that note down.
# 6821: and no restart cuts a call. The keeper's starve restart of
# emulator-5554 (22.12 20:50 UTC) ended kind half a minute into a group call it
# had taken; safari-mac kept sending, heard "no sound arrives" and went red. The
# app holds CallForegroundService for as long as a call runs, so the restart
# waits until it is gone - at most $CallWaitSec, longer than any test call
# (GROUP_WATCH_MS, 150 s); a call still up then was left behind. Looked at
# twice: before HOME, and after it for a call that was just being set up. No
# answer from adb counts as no call - a starved emulator must stay restartable.
$CallWaitSec = 180
function Call-Runs {
	(AdbTimed @('-s', $Serial, 'shell', 'dumpsys', 'activity', 'services', 'eu.aregoland.app') 15) -match 'ServiceRecord\{[^}]*CallForegroundService'
}
function Wait-CallEnd([datetime]$until) {
	if (-not (Call-Runs)) { return }
	$from = Get-Date
	"a call runs - the restart waits for its end"
	while ((Get-Date) -lt $until) {
		Start-Sleep -Seconds 3
		if (-not (Call-Runs)) { "the call ended after $([int]((Get-Date) - $from).TotalSeconds) s"; return }
	}
	"the call still runs - restarting anyway"
}

function Page-Away {
	if (-not $online) { return }
	$callUntil = (Get-Date).AddSeconds($CallWaitSec)
	Wait-CallEnd $callUntil
	AdbTimed @('-s', $Serial, 'shell', 'input', 'keyevent', '3') 15 | Out-Null
	"home pressed: the test app's page goes hidden before the restart"
	Start-Sleep -Seconds 10
	Wait-CallEnd $callUntil
}

function ProcOnPort([int]$port) {
	$pids = @(Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue | ForEach-Object { $_.OwningProcess } | Select-Object -Unique)
	foreach ($p in $pids) {
		$w = Get-CimInstance Win32_Process -Filter "ProcessId=$p" -ErrorAction SilentlyContinue
		if ($w -and ($w.Name -eq 'emulator.exe' -or $w.Name -like 'qemu-system*')) { return $w }
	}
	return $null
}

# 7051: serial = avd and the laptop's start task (no trigger, runs C:\kz\emu-start.ps1)
$Own = @{ 'emulator-5554' = @('Test_A', 'EmulatorTestA-einmal'); 'emulator-5556' = @('Test_B', 'EmulatorTestB-einmal') }[$Serial]
if (-not $online -and $Own -and $Mode -eq 'cold') {
	# also a process that hangs before it opens its console port, and never with
	# its own command line: 25.12.2026 the emulator had crashed, and each new start
	# waited for an answer in the crash report window (emu-start.ps1 turns that off)
	$avdDir = Join-Path $env:USERPROFILE ".android\avd\$($Own[0]).avd"
	$old = @(Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'emulator.exe' -or $_.Name -like 'qemu-system*') -and $_.CommandLine -match "-avd\s+$($Own[0])(\s|$)" })
	"$($old.Count) process(es) of $($Own[0]) ended - starting it with the task $($Own[1])"
	$old | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
	if ($old.Count) { Start-Sleep -Seconds 5 }
	Get-ChildItem -Path $avdDir -Filter '*.lock' -Recurse -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
	try { Start-ScheduledTask -TaskName $Own[1] -ErrorAction Stop } catch { "emulator-reboot: task $($Own[1]) does not start: $($_.Exception.Message)"; exit 1 }
	Start-Sleep -Seconds 20
} elseif ($Mode -eq 'cold' -or $Mode -eq 'weak' -or $Mode -eq 'strong') {
	$avd = ''
	if ($online) { $avd = ((AdbTimed @('-s', $Serial, 'emu', 'avd', 'name')) -split "`r?`n")[0].Trim() }
	if (-not $avd) {
		$byPort = ProcOnPort ([int]($Serial -replace '^emulator-', ''))
		if ($byPort -and $byPort.CommandLine -match '-avd\s+("[^"]+"|\S+)') { $avd = $Matches[1].Trim('"') }
	}
	if (-not $avd) { "emulator-reboot: no avd name for $Serial (no adb answer, no process on its console port)"; exit 1 }
	"avd of ${Serial}: $avd"
	$proc = Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'emulator.exe' -and $_.CommandLine -match "-avd\s+$([regex]::Escape($avd))(\s|$)" } | Select-Object -First 1
	$cmd = $null
	if ($proc) {
		$cmd = $proc.CommandLine
	} else {
		# 4942: the launcher emulator.exe may be gone and only its qemu-system
		# child runs the avd (emulator-5554 on 15.11). End that one and start
		# emulator.exe again with qemu's own arguments.
		$proc = Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'qemu-system*' -and $_.CommandLine -match "-avd\s+$([regex]::Escape($avd))(\s|$)" } | Select-Object -First 1
		if (-not $proc) {
			# 6597: an emulator started from an elevated run shows a non-elevated
			# caller no command line at all - say that instead of "not running"
			$blind = @(Get-CimInstance Win32_Process | Where-Object { ($_.Name -eq 'emulator.exe' -or $_.Name -like 'qemu-system*') -and -not $_.CommandLine }).Count
			if ($blind -gt 0) { "emulator-reboot: $blind emulator process(es) without a readable command line - this run is not elevated (run it from an elevated task or job)"; exit 1 }
			"emulator-reboot: neither emulator.exe nor qemu-system runs avd $avd"; exit 1
		}
		$exe = Join-Path (Split-Path (Split-Path (Split-Path $proc.ExecutablePath))) 'emulator.exe'
		if (-not (Test-Path $exe)) { "emulator-reboot: no emulator.exe at $exe"; exit 1 }
		$cmd = '"' + $exe + '"' + ($proc.CommandLine -replace '^\s*("[^"]*"|\S+)', '')
	}
	if ($Mode -ne 'cold') {
		$cmd = ($cmd -replace '\s-memory\s+\d+', '' -replace '\s-cores\s+\d+', '').TrimEnd()
		if ($Mode -eq 'weak') { $cmd = "$cmd -memory 2048 -cores 2" }
	}
	# 4956: the emulator resolves through the host's DNS servers, and on 15.11
	# the laptop's first one (Ethernet, 192.168.178.53) did not answer at all
	# while the router (192.168.178.1) answered in 4 ms. Windows itself falls
	# back, so the browser roles stayed green; emulator-5554 lost DNS for hours
	# and Google's push connection with it (wake-self red, wake-ups 7 minutes
	# late) - and even with the router listed second, Android did not fall
	# back. So every restart from here hands the emulator only the host's IPv4
	# DNS servers that answer a lookup right now (all of them if none does).
	$dnsAll = @(Get-DnsClientServerAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
		Where-Object { $_.ServerAddresses } | ForEach-Object { $_.ServerAddresses } |
		Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' -and $_ -notmatch '^127\.' } | Select-Object -Unique)
	$dns = @($dnsAll | Where-Object {
		$ok = Resolve-DnsName 'dev.aregoland.eu' -Server $_ -Type A -DnsOnly -QuickTimeout -ErrorAction SilentlyContinue
		"dns $_ answers: $([bool]$ok)" | Out-Host
		[bool]$ok
	} | Select-Object -First 4)
	if ($dns.Count -eq 0) { $dns = @($dnsAll | Select-Object -First 4) }
	if ($dns.Count -gt 0) {
		$cmd = ($cmd -replace '\s-dns-server\s+\S+', '').TrimEnd() + ' -dns-server ' + ($dns -join ',')
	}
	if ($cmd -notmatch '-crash-report-mode') { $cmd = $cmd.TrimEnd() + ' -crash-report-mode never' }
	"$Mode restart of $avd ($Serial): $cmd"
	Page-Away
	if ($online) { AdbTimed @('-s', $Serial, 'emu', 'kill') | Out-Null }
	$gone = (Get-Date).AddSeconds(60)
	while ((Get-Date) -lt $gone -and (Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 2 }
	if (Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue) { Stop-Process -Id $proc.ProcessId -Force }
	Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'qemu-system*' -and ($_.ParentProcessId -eq $proc.ProcessId -or $_.CommandLine -match "-avd\s+$([regex]::Escape($avd))(\s|$)") } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
	# a killed emulator leaves its lock files behind, and the new process would
	# refuse the avd as "already running"
	$avdDir = Join-Path $env:USERPROFILE ".android\avd\$avd.avd"
	Get-ChildItem -Path $avdDir -Filter '*.lock' -Recurse -ErrorAction SilentlyContinue | Remove-Item -Recurse -Force -ErrorAction SilentlyContinue
	Start-Sleep -Seconds 5
	# Detached from this run: a WMI-created process is no child of the runner.
	$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }
	"started again: pid $($r.ProcessId) (return $($r.ReturnValue))"
	Start-Sleep -Seconds 20
} else {
	"reboot $Serial"
	Page-Away
	AdbTimed @('-s', $Serial, 'reboot') | Out-Null
	# 6301: on 11.12 `adb reboot` of emulator-5556 (up 13 days, load 11) did
	# nothing - the run read boot-completed from the old boot and said
	# "booted" with uptime 13 days, and the emulator went offline minutes
	# later. A reboot that does not take within a minute becomes a cold one.
	$left = $false
	$until = (Get-Date).AddSeconds(60)
	while ((Get-Date) -lt $until) {
		if ((AdbTimed @('-s', $Serial, 'get-state') 10) -ne 'device') { $left = $true; break }
		Start-Sleep -Seconds 3
	}
	if (-not $left) {
		"emulator-reboot: $Serial did not go down for the reboot within a minute - restarting its process (cold)"
		& $PSCommandPath $Serial cold
		exit $LASTEXITCODE
	}
	Start-Sleep -Seconds 15
}

$deadline = (Get-Date).AddMinutes(15)
$booted = $false
while ((Get-Date) -lt $deadline) {
	$b = AdbTimed @('-s', $Serial, 'shell', 'getprop', 'sys.boot_completed') 15
	# 6301: on 11.12 a plain reboot of emulator-5556 reported boot-completed
	# while Android's package and notification services were gone ("Can't find
	# service"), and the next install took it offline. Booted means the
	# services answer too.
	if ($b -eq '1') {
		$svc = AdbTimed @('-s', $Serial, 'shell', 'service', 'check', 'package') 15
		if ($svc -match ': found') { $booted = $true; break }
		"boot-completed, but the package service is not there yet: $svc"
	}
	Start-Sleep -Seconds 10
}
"uptime: " + (AdbTimed @('-s', $Serial, 'shell', 'uptime'))
if (-not $booted) { "emulator-reboot: $Serial did not finish booting within 15 minutes"; exit 1 }

# A moment for the launcher, then wake the (PIN-less) emulator screen.
Start-Sleep -Seconds 20
AdbTimed @('-s', $Serial, 'shell', 'input', 'keyevent', '224') | Out-Null
AdbTimed @('-s', $Serial, 'shell', 'wm', 'dismiss-keyguard') | Out-Null
# 4956: the test app does not come back by itself after a boot, and its role
# stayed silent (kind, 15.11 21:35Z). Bring it to the front if installed.
if (AdbTimed @('-s', $Serial, 'shell', 'pm', 'path', 'eu.aregoland.app.test')) {
	AdbTimed @('-s', $Serial, 'shell', 'monkey', '-p', 'eu.aregoland.app.test', '-c', 'android.intent.category.LAUNCHER', '1') | Out-Null
	"test app started"
	Start-Sleep -Seconds 15
}
Start-Sleep -Seconds 3
$f = Join-Path $env:KZ_RESULT "after-reboot-$Serial.png"
AdbTimed @('-s', $Serial, 'shell', 'screencap', '-p', '/sdcard/kz-screen.png') | Out-Null
AdbTimed @('-s', $Serial, 'pull', '/sdcard/kz-screen.png', $f) | Out-Null
"booted; screenshot: after-reboot-$Serial.png"
exit 0
