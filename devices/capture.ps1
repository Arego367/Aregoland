# Which hosts an app talks to (6147bs): a capture of one app's traffic on an
# Android device, through PCAPdroid (a VPN-based capture app, no root; a test
# tool, rule 203) and its control API, ending in a host list.
#
#   kz-device laptop start <folder> capture key=<api key>   (once: keeps the key on the laptop)
#   kz-device laptop start <folder> capture start [package] [serial]
#   ... use the app (the hand, a step file) ...
#   kz-device laptop start <folder> capture stop [serial]
#
#   package  default eu.aregoland.app.native (the native debug build)
#   serial   default RZGL618P50X (the Galaxy A17)
#
# The control API asks „allow control?" at EVERY request from adb (a shell
# caller is no app it can remember, 6147ck) — unless the request carries
# PCAPdroid's API key (`api_key`, PCAPdroid 1.8.6+). Once per device: open
# PCAPdroid, pass its first-run intro (Skip, notification permission), then
# Settings > Control permissions > menu > generate an API key, and hand it to
# `capture key=<key>`; it is kept in %LOCALAPPDATA%\kz-capture-key-<serial>.txt.
# The first capture also asks Android's VPN consent: allow it with the hand
# and run start again (the request that asked does not go on by itself).
#
# start: installs PCAPdroid from its GitHub release if it is missing, removes
# the last capture file and starts the capture of that one app into
# Download/PCAPdroid/kz-capture.pcap (only the first 20 packets of each flow,
# 1500 bytes each: enough for every address, DNS answer and TLS name, small
# enough for the tunnel). The FIRST start on a device asks twice on the phone —
# PCAPdroid's „allow control" and Android's VPN consent: the job's screenshot
# shows them; tap „Always"/„OK" with the hand and run start again.
# stop: stops the capture, pulls the file into the result and prints the
# host list (pcap-hosts.cjs: address, protocol and ports, packets, bytes, the
# TLS/DNS names seen for it, its reverse name).
#
# While PCAPdroid captures, it is the phone's VPN: other apps' traffic passes
# through it untouched. A capture left running stops with the next `stop`.
$ErrorActionPreference = 'Continue'
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
$what = if ($args.Count -gt 0) { "$($args[0])" } else { '' }
$pkg = 'eu.aregoland.app.native'
$serial = 'RZGL618P50X'
foreach ($a in ($args | Select-Object -Skip 1 | Where-Object { "$_" -notlike 'key=*' })) { if ("$a" -match '^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$') { $pkg = "$a" } else { $serial = "$a" } }
$keyArg = ($args | Where-Object { "$_" -like 'key=*' } | Select-Object -First 1)
if ($keyArg) { $what = 'key' }
if ($what -ne 'start' -and $what -ne 'stop' -and $what -ne 'key') { 'capture: key=<api key> [serial] | start [package] [serial] | stop [serial]'; exit 2 }

$adb = (Get-Command adb -ErrorAction SilentlyContinue).Source
if (-not $adb -and (Test-Path 'C:\Android\sdk\platform-tools\adb.exe')) { $adb = 'C:\Android\sdk\platform-tools\adb.exe' }
if (-not $adb) { 'capture: no adb on this laptop'; exit 2 }
function Adb([string[]]$a, [int]$sec = 60) {
	$j = Start-Job { param($x, $y) & $x @y 2>&1 } -ArgumentList $adb, $a
	if (Wait-Job $j -Timeout $sec) { (Receive-Job $j | Out-String) } else { Stop-Job $j; "(timed out after $sec s)" }
}
function Shot([string]$name) {
	Adb @('-s', $serial, 'shell', 'screencap', '-p', '/sdcard/kz-screen.png') 30 | Out-Null
	Adb @('-s', $serial, 'pull', '/sdcard/kz-screen.png', (Join-Path $env:KZ_RESULT "$name-$serial.png")) 30 | Out-Null
	"screenshot: $name-$serial.png"
}

$pcapdroid = 'com.emanuelef.remote_capture'
$ctrl = "$pcapdroid/.activities.CaptureCtrl"
$file = '/sdcard/Download/PCAPdroid/kz-capture.pcap'

$keyFile = Join-Path $env:LOCALAPPDATA "kz-capture-key-$serial.txt"
if ($what -eq 'key') {
	$k = "$keyArg".Substring(4).Trim()
	if (-not $k) { 'capture: key= is empty'; exit 2 }
	Set-Content -Path $keyFile -Value $k -Encoding ASCII
	"capture: API key kept for $serial"
	exit 0
}
$apiKey = if (Test-Path $keyFile) { (Get-Content $keyFile -Raw).Trim() } else { '' }
$keyExtra = if ($apiKey) { @('-e', 'api_key', $apiKey) } else { @() }
if (-not $apiKey) { "capture: no API key for $serial yet - PCAPdroid will ask on the phone at every request (see the head of capture.ps1)" }

$state = (Adb @('-s', $serial, 'get-state') 20).Trim()
if ($state -ne 'device') { "capture: $serial is '$state', not online"; exit 1 }

if ($what -eq 'start') {
	if (-not ((Adb @('-s', $serial, 'shell', 'pm', 'path', $pcapdroid) 30) -match 'package:')) {
		'PCAPdroid missing: fetching its latest release'
		try {
			$rel = Invoke-RestMethod -Uri 'https://api.github.com/repos/emanuele-f/PCAPdroid/releases/latest' -Headers @{ 'User-Agent' = 'kz-device' } -TimeoutSec 60
			$asset = $rel.assets | Where-Object { $_.name -match '\.apk$' } | Select-Object -First 1
			if (-not $asset) { 'capture: the release has no APK'; exit 1 }
			$apk = Join-Path $env:TEMP $asset.name
			Invoke-WebRequest -Uri $asset.browser_download_url -OutFile $apk -TimeoutSec 300 -UseBasicParsing
			"PCAPdroid $($rel.tag_name): " + (Adb @('-s', $serial, 'install', '-r', $apk) 300).Trim()
		} catch { "capture: PCAPdroid not installed: $($_.Exception.Message)"; exit 1 }
	}
	"package: " + ((Adb @('-s', $serial, 'shell', 'pm', 'path', $pkg) 30).Trim())
	Adb (@('-s', $serial, 'shell', 'am', 'start', '-e', 'action', 'stop') + $keyExtra + @('-n', $ctrl)) 30 | Out-Null
	Start-Sleep -Seconds 2
	Adb @('-s', $serial, 'shell', 'rm', '-f', $file) 30 | Out-Null
	(Adb (@('-s', $serial, 'shell', 'am', 'start', '-e', 'action', 'start') + $keyExtra + @('-e', 'app_filter', $pkg,
		'-e', 'pcap_dump_mode', 'pcap_file', '-e', 'pcap_name', 'kz-capture.pcap',
		'--ei', 'max_pkts_per_flow', '20', '--ei', 'snaplen', '1500', '-n', $ctrl)) 30).Trim()
	Start-Sleep -Seconds 4
	# Whether it runs: PCAPdroid's VPN stands while it captures.
	$vpn = (Adb @('-s', $serial, 'shell', 'dumpsys', 'connectivity') 30) -match 'VPN.*CONNECTED|type: VPN'
	Shot 'capture-start'
	if (-not $vpn) { 'capture: no capture running yet - a question on the phone? (screenshot) allow it with the hand, then start again'; exit 1 }
	'capture started for ' + $pkg + ' (if the screenshot shows a PCAPdroid or VPN question: allow it with the hand, then start again)'
	exit 0
}

Adb (@('-s', $serial, 'shell', 'am', 'start', '-e', 'action', 'stop') + $keyExtra + @('-n', $ctrl)) 30 | Out-Null
Start-Sleep -Seconds 3
$local = Join-Path $env:KZ_RESULT "capture-$serial.pcap"
(Adb @('-s', $serial, 'pull', $file, $local) 120).Trim()
if (-not (Test-Path $local)) { "capture: no capture file on $serial ($file) - was it started?"; Shot 'capture-stop'; exit 1 }
"file: $((Get-Item $local).Length) bytes"
$node = (Get-Command node -ErrorAction SilentlyContinue).Source
if (-not $node) { 'capture: no node on this laptop, the pcap lies in the result'; exit 1 }
$hosts = & $node (Join-Path $PSScriptRoot 'pcap-hosts.cjs') $local 2>&1 | Out-String
Set-Content -Path (Join-Path $env:KZ_RESULT "capture-hosts-$serial.txt") -Value $hosts -Encoding UTF8
$hosts
exit 0
