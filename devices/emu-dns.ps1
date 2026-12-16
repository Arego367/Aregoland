# What name lookup an emulator has (6493): read only, nothing restarted.
#
#   kz-device laptop job emu-dns [serial…]   (default: every emulator-* adb shows)
#
# Why: an emulator resolves through the DNS servers handed to it at its start
# (`-dns-server`, emulator-reboot 4956) and does not fall back when one of them
# stops answering, while Windows does - the browser roles stay green and only
# the emulator role goes red (6493: kind's WebView "Failed to resolve address
# for relay.aregoland.eu", no ICE candidate at all, every call red). Prints:
#   - each emulator process and the -dns-server it was started with,
#   - the host's IPv4 DNS servers and whether each answers relay/dev now,
#   - inside each emulator: lookups of relay.aregoland.eu and dev.aregoland.eu
#     (ping -c1 resolves first; "unknown host" = no DNS) and the DNS lines of
#     `dumpsys connectivity`, and the top of `top` (a starved emulator times
#     its lookups out the same way).
# Remedy for a dead emulator DNS: `emulator-reboot <serial> cold` (it hands the
# emulator only the host servers that answer right now).
param([Parameter(ValueFromRemainingArguments = $true)][string[]]$Serials)
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
if (-not $adb) { 'emu-dns: no adb on this laptop'; exit 2 }

function AdbTimed([string[]]$a, [int]$sec = 20) {
	$j = Start-Job { param($x, $y) & $x @y 2>&1 } -ArgumentList $adb, $a
	if (Wait-Job $j -Timeout $sec) { (Receive-Job $j | Out-String).Trim() } else { Stop-Job $j; "(timed out after $sec s)" }
}

$names = @('relay.aregoland.eu', 'dev.aregoland.eu')

'== emulator processes'
Get-CimInstance Win32_Process | Where-Object { $_.Name -eq 'emulator.exe' -or $_.Name -like 'qemu-system*' } | ForEach-Object {
	$avd = $(if ($_.CommandLine -match '-avd\s+("[^"]+"|\S+)') { $Matches[1] } else { '?' })
	$dns = $(if ($_.CommandLine -match '-dns-server\s+(\S+)') { $Matches[1] } else { '(none - host default)' })
	"  $($_.Name) pid $($_.ProcessId) avd $avd started $($_.CreationDate) dns-server $dns"
}

'== host IPv4 DNS servers'
$hostDns = @(Get-DnsClientServerAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
	Where-Object { $_.ServerAddresses } | ForEach-Object { $_.ServerAddresses } |
	Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' -and $_ -notmatch '^127\.' } | Select-Object -Unique)
foreach ($s in $hostDns) {
	$line = "  $s"
	foreach ($n in $names) {
		$t = Get-Date
		$r = Resolve-DnsName $n -Server $s -Type A -DnsOnly -QuickTimeout -ErrorAction SilentlyContinue
		$ms = [int]((Get-Date) - $t).TotalMilliseconds
		$ip = @($r | Where-Object { $_.IPAddress } | ForEach-Object { $_.IPAddress }) -join ','
		$line += " | ${n}: $(if ($ip) { $ip } else { 'NO ANSWER' }) ${ms} ms"
	}
	$line
}

if (-not $Serials -or $Serials.Count -eq 0) {
	$Serials = @((AdbTimed @('devices')) -split "`r?`n" | Where-Object { $_ -match '^(emulator-\d+)\s+device' } | ForEach-Object { ($_ -split '\s+')[0] })
}
foreach ($ser in $Serials) {
	"== $ser"
	"  uptime: $(AdbTimed @('-s', $ser, 'shell', 'uptime'))"
	foreach ($n in $names) {
		$p = AdbTimed @('-s', $ser, 'shell', "ping -c1 -W3 $n 2>&1 | head -2")
		"  ${n}: $(($p -split "`r?`n") -join ' / ')"
	}
	$c = AdbTimed @('-s', $ser, 'shell', "dumpsys connectivity | grep -i -E 'dns|validat' | head -20") 40
	"  connectivity:"
	($c -split "`r?`n") | ForEach-Object { "    $($_.Trim())" }
	# a starved emulator times its lookups out the same way (-105) - what eats it
	$t = AdbTimed @('-s', $ser, 'shell', 'top -b -n1 -m 12') 40
	"  top:"
	($t -split "`r?`n") | Select-Object -First 22 | ForEach-Object { "    $_" }
}
'emu-dns: done'
