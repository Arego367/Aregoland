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
param([string]$Role = '')
$ErrorActionPreference = 'Continue'
if ($Role -notmatch '^[a-z][a-z0-9-]{0,29}$') { 'usage: start-test-app <role> (kind, elternteil, freund, grosseltern, kind2)'; exit 2 }
$keys = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')
$entry = Get-ItemProperty $keys -ErrorAction SilentlyContinue | Where-Object { $_.DisplayName -like 'Aregoland Test*' } | Select-Object -First 1
if (-not $entry -or -not $entry.InstallLocation) { 'no "Aregoland Test" installed - install-windows <run> test first'; exit 2 }
$dir = $entry.InstallLocation.Trim('"')
$exe = Get-ChildItem -Path $dir -Filter '*.exe' -ErrorAction SilentlyContinue | Where-Object { $_.Name -notlike 'uninstall*' } | Select-Object -First 1
if (-not $exe) { "no exe in $dir"; exit 2 }
Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -and $_.Path -like "$dir*" } |
	ForEach-Object { "stopping $($_.ProcessName) ($($_.Id))"; Stop-Process -Id $_.Id -Force }
Start-Sleep -Seconds 3
# Detached from this run (as emulator-reboot.ps1 does): a WMI-created process is no child of the runner.
$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$($exe.FullName)`" --einrichten $Role" }
"started $($exe.FullName) for role $Role (pid $($r.ProcessId), return $($r.ReturnValue)); its page sets itself up within a few minutes"
if ($r.ReturnValue -ne 0) { exit 1 }
