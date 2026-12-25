# C:\kz\emu-start.ps1 (laid by 5187): start an Android emulator with only the
# host IPv4 DNS servers that answer right now as -dns-server (4956/5187).
# The laptop's start tasks (EmulatorTestA-einmal, EmulatorTestB-einmal) call it;
# `galaxy-keeper install` lays it.
# 7051: -crash-report-mode never. After a crash the next start asks in a window
# whether to send the report and waits for the answer before it goes onto adb;
# nobody sits there (25.12.2026, kind silent for hours). Nothing is sent.
param([Parameter(Mandatory)][string]$EmuArgs)
$ErrorActionPreference = 'Continue'
$log = 'C:\kz\emu-start.log'
$dnsAll = @(Get-DnsClientServerAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
	Where-Object { $_.ServerAddresses } | ForEach-Object { $_.ServerAddresses } |
	Where-Object { $_ -match '^\d+\.\d+\.\d+\.\d+$' -and $_ -notmatch '^127\.' } | Select-Object -Unique)
$dns = @($dnsAll | Where-Object {
	[bool](Resolve-DnsName 'dev.aregoland.eu' -Server $_ -Type A -DnsOnly -QuickTimeout -ErrorAction SilentlyContinue)
} | Select-Object -First 4)
if ($dns.Count -eq 0) { $dns = @($dnsAll | Select-Object -First 4) }
$a = ($EmuArgs -replace '\s-dns-server\s+\S+', '').Trim()
if ($a -notmatch '-crash-report-mode') { $a += ' -crash-report-mode never' }
if ($dns.Count -gt 0) { $a += ' -dns-server ' + ($dns -join ',') }
"$(Get-Date -Format s) start: emulator.exe $a (all: $($dnsAll -join ','))" | Add-Content $log
Start-Process 'C:\Android\sdk\emulator\emulator.exe' -ArgumentList $a
