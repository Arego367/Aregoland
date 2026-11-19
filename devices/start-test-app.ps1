# Start the Windows test app for a role (3653ar, card 0.130):
#
#   kz-device laptop start <folder> start-test-app <role>
#
# "Aregoland Test" (install-windows <run> test) is ended if it runs and started
# anew as `--einrichten <role>`: its page walks the first start by itself
# (language, welcome, a new account at the role's level) and takes the role
# (testmode/setup-drive.ts). Free the role on the KZ first if another device
# holds it (`kz-host action app dev-testrolle freigeben <role>`). Then the
# role's rows show in /api/testgeraete within a few minutes. The real app
# "Aregoland" beside it is not touched.
#
#   ... start-test-app renew-install   lays this file as C:\kz\start-test-app.ps1
#       and the hourly task KZ-TestApp-Renew that calls `renew` (5089)
#   ... start-test-app renew   restarts the test app if it has run $RenewHours
#       or more, plainly (no --einrichten: its account and role stay); each
#       renewal is a line in C:\kz\test-app-renew.log
#   ... start-test-app renew-state   the app's start time, its biggest
#       WebView2 process, whether the task is laid, the last log lines
#
# Why renew (5089, like the browser members in 5085): the test app keeps its
# page in one WebView2 renderer for days, and every build reload leaves that
# renderer bigger (freund 18.11: the heap right after a page start grew from
# 242 MB to 492 MB in 7 h; 17.11 it stalled near 2 GB, 5008, healed only by a
# fresh app). A fresh app is a fresh WebView2. ASCII ONLY (3273n).
param([string]$Role = '')
$ErrorActionPreference = 'Continue'
$Base = 'C:\kz'
$RenewHours = 24
$RenewTask = 'KZ-TestApp-Renew'
$RenewLog = Join-Path $Base 'test-app-renew.log'
# The WebView2 of the test app: its processes carry this user data folder on their command line.
$WebData = 'eu.aregoland.desktop.test\EBWebView'
$modes = @('renew', 'renew-install', 'renew-state')
if ($modes -notcontains $Role -and $Role -notmatch '^[a-z][a-z0-9-]{0,29}$') { 'usage: start-test-app <role> (kind, elternteil, freund, grosseltern, kind2) | renew | renew-install | renew-state'; exit 2 }
$keys = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')
$entry = Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Aregoland Test*' } | Select-Object -First 1
if (-not $entry -or -not $entry.InstallLocation) { 'no "Aregoland Test" installed - install-windows <run> test first'; exit 2 }
$dir = $entry.InstallLocation.Trim('"')
$exe = Get-ChildItem -Path $dir -Filter '*.exe' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike 'uninstall*' } | Select-Object -First 1
if (-not $exe) { "no exe in $dir"; exit 2 }

function AppProcs { @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -like "$dir*" }) }
function WebProcs {
	@(Get-CimInstance Win32_Process -Filter "Name='msedgewebview2.exe'" -ErrorAction SilentlyContinue |
		Where-Object { $_.CommandLine -and $_.CommandLine -like "*$WebData*" })
}
# When the app started: its main process (the exe itself).
function StartedAt { (AppProcs | Where-Object { $_.Path -eq $exe.FullName } | Sort-Object StartTime | Select-Object -First 1).StartTime }
# The biggest WebView2 process in MB (private memory) - written to the log, not decided on.
function BiggestMB {
	$ids = @((WebProcs).ProcessId)
	if (-not $ids.Count) { return 0 }
	[math]::Round((Get-Process -Id $ids -ErrorAction SilentlyContinue | Measure-Object PrivateMemorySize64 -Maximum).Maximum / 1MB)
}
function StopApp {
	AppProcs | ForEach-Object { "stopping $($_.ProcessName) ($($_.Id))"; Stop-Process -Id $_.Id -Force }
	Start-Sleep -Seconds 3
	# A WebView2 that outlives its app would hand its old renderer to the new one.
	WebProcs | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
	Start-Sleep -Seconds 2
}
# Detached from this run (as emulator-reboot.ps1 does): a WMI-created process is no child of the runner.
function StartApp([string]$cmdArgs) {
	$cmd = "`"$($exe.FullName)`""
	if ($cmdArgs) { $cmd += " $cmdArgs" }
	Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = $cmd }
}

switch ($Role) {
	'renew-install' {
		New-Item -ItemType Directory -Force -Path $Base | Out-Null
		Copy-Item -Path $PSCommandPath -Destination (Join-Path $Base 'start-test-app.ps1') -Force
		$tr = "powershell.exe -NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File $Base\start-test-app.ps1 renew"
		schtasks.exe /Create /TN $RenewTask /SC HOURLY /TR $tr /F | Out-Null
		"start-test-app: hourly task $RenewTask $(if ($LASTEXITCODE -eq 0) { 'laid' } else { "NOT laid (schtasks $LASTEXITCODE)" })"
		exit 0
	}
	'renew-state' {
		schtasks.exe /Query /TN $RenewTask 2>$null | Out-Null
		"renew task: $(if ($LASTEXITCODE -eq 0) { 'laid' } else { 'missing' })"
		$at = StartedAt
		if ($at) { "test app: since $($at.ToString('s')), biggest WebView2 process $(BiggestMB) MB" } else { 'test app: does not run' }
		if (Test-Path $RenewLog) { Get-Content $RenewLog -Tail 5 }
		exit 0
	}
	'renew' {
		$at = StartedAt
		# Not running is left alone: a stopped test app may be a deliberate stop.
		if (-not $at) { 'renew: the test app does not run'; exit 0 }
		if (((Get-Date) - $at).TotalHours -lt $RenewHours) { "renew: runs since $($at.ToString('s')), not $RenewHours h yet"; exit 0 }
		$line = "$(Get-Date -Format s) test app: ran since $($at.ToString('s')), biggest WebView2 process $(BiggestMB) MB - renewed"
		StopApp
		$r = StartApp ''
		$line += " (pid $($r.ProcessId), return $($r.ReturnValue))"
		Add-Content -Path $RenewLog -Value $line -Encoding ASCII
		$line
		if ($r.ReturnValue -ne 0) { exit 1 }
		exit 0
	}
}

StopApp
$r = StartApp "--einrichten $Role"
"started $($exe.FullName) for role $Role (pid $($r.ProcessId), return $($r.ReturnValue)); its page sets itself up within a few minutes"
if ($r.ReturnValue -ne 0) { exit 1 }
