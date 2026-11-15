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

$state = AdbTimed @('-s', $Serial, 'get-state')
if ($state -ne 'device') { "emulator-reboot: $Serial is '$state', not online"; exit 1 }

if ($Mode -eq 'cold' -or $Mode -eq 'weak' -or $Mode -eq 'strong') {
	$avd = ((AdbTimed @('-s', $Serial, 'emu', 'avd', 'name')) -split "`r?`n")[0].Trim()
	if (-not $avd) { "emulator-reboot: no avd name for $Serial"; exit 1 }
	$proc = Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'emulator.exe' -and $_.CommandLine -match "-avd\s+$([regex]::Escape($avd))(\s|$)" } | Select-Object -First 1
	$cmd = $null
	if ($proc) {
		$cmd = $proc.CommandLine
	} else {
		# 4942: the launcher emulator.exe may be gone and only its qemu-system
		# child runs the avd (emulator-5554 on 15.11). End that one and start
		# emulator.exe again with qemu's own arguments.
		$proc = Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'qemu-system*' -and $_.CommandLine -match "-avd\s+$([regex]::Escape($avd))(\s|$)" } | Select-Object -First 1
		if (-not $proc) { "emulator-reboot: neither emulator.exe nor qemu-system runs avd $avd"; exit 1 }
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
	"$Mode restart of $avd ($Serial): $cmd"
	AdbTimed @('-s', $Serial, 'emu', 'kill') | Out-Null
	$gone = (Get-Date).AddSeconds(60)
	while ((Get-Date) -lt $gone -and (Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue)) { Start-Sleep -Seconds 2 }
	if (Get-Process -Id $proc.ProcessId -ErrorAction SilentlyContinue) { Stop-Process -Id $proc.ProcessId -Force }
	Get-CimInstance Win32_Process | Where-Object { $_.Name -like 'qemu-system*' -and $_.ParentProcessId -eq $proc.ProcessId } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
	Start-Sleep -Seconds 5
	# Detached from this run: a WMI-created process is no child of the runner.
	$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }
	"started again: pid $($r.ProcessId) (return $($r.ReturnValue))"
	Start-Sleep -Seconds 20
} else {
	"reboot $Serial"
	AdbTimed @('-s', $Serial, 'reboot') | Out-Null
	Start-Sleep -Seconds 15
}

$deadline = (Get-Date).AddMinutes(15)
$booted = $false
while ((Get-Date) -lt $deadline) {
	$b = AdbTimed @('-s', $Serial, 'shell', 'getprop', 'sys.boot_completed') 15
	if ($b -eq '1') { $booted = $true; break }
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
