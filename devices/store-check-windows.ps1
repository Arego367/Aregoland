# THE STORE CHECK OF A WINDOWS RELEASE (Aras 4357z): no version reaches anybody
# before it ran on the real device. The updater offers a windows-v release only
# once CC's store gate is green (POST /api/store-gate/<tag>/green), and the
# tester says green only after this job:
#
#   kz-build-fetch --jobs
#   kz-device laptop start <jobs> store-check-windows windows-v0.0.<n>
#
# It installs THAT release's installer over the installed Aregoland - as the
# updater would, the app's data stays (install-windows.ps1) - then starts the
# app, waits, checks it is alive, ends it, starts it a second time (a cold
# start), waits, checks again. Each start ends with the window titles and the
# version the registry names. GREEN = alive after both starts, the version is
# the tag's. A crash shows as a process that is gone; the tester reads the
# lines and looks at the window (a screenshot through kz-hand if in doubt).
$ErrorActionPreference = 'Continue'
$tag = if ($args.Count -ge 1) { $args[0] } else { '' }
if ($tag -notmatch '^windows-v(0\.0\.[0-9]+)$') { 'usage: store-check-windows windows-v0.0.<n>'; exit 2 }
$version = $Matches[1]
& (Join-Path $PSScriptRoot 'install-windows.ps1') $tag
if ($LASTEXITCODE -ne 0) { "RED: the installer of $tag did not run (exit $LASTEXITCODE)"; exit 1 }
$schluessel = @('HKCU:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*', 'HKLM:\Software\Microsoft\Windows\CurrentVersion\Uninstall\*')
$eintrag = Get-ItemProperty $schluessel -ErrorAction SilentlyContinue |
	Where-Object { $_.DisplayName -like '*Aregoland*' -and $_.DisplayName -notlike '*Test*' } | Select-Object -First 1
if (-not $eintrag) { 'RED: no installed Aregoland in the registry after the setup'; exit 1 }
"installed version: $($eintrag.DisplayVersion) (the tag says $version)"
# The NSIS setup writes InstallLocation in quotes ("C:\...\Aregoland\"); as start-test-app.ps1 does, they come off (4363d).
$ort = if ($eintrag.InstallLocation) { "$($eintrag.InstallLocation)".Trim().Trim('"') } else { '' }
if (-not $ort) { 'RED: the registry names no install folder for Aregoland'; exit 1 }
$exe = Get-ChildItem -LiteralPath $ort -Filter '*.exe' -ErrorAction SilentlyContinue |
	Where-Object { $_.Name -notlike 'uninstall*' } | Select-Object -First 1
if (-not $exe) { "RED: no app exe in $ort"; exit 1 }
function Unsere { @(Get-Process -ErrorAction SilentlyContinue | Where-Object { $_.Path -eq $exe.FullName }) }
$gruen = $true
foreach ($start in 1, 2) {
	foreach ($p in (Unsere)) { Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue }
	Start-Sleep -Seconds 3
	# Detached from this run, as start-test-app.ps1 does: a WMI-created process is no child of the runner.
	$r = Invoke-CimMethod -ClassName Win32_Process -MethodName Create -Arguments @{ CommandLine = "`"$($exe.FullName)`"" }
	"start ${start}: pid $($r.ProcessId) (return $($r.ReturnValue)); waiting 45 s"
	Start-Sleep -Seconds 45
	$laeuft = Unsere
	if ($laeuft.Count -eq 0) { "start ${start}: GONE - the app is not running 45 s after its start"; $gruen = $false; continue }
	"start ${start}: alive ($($laeuft.Count) processes); windows: $((($laeuft | Where-Object { $_.MainWindowTitle }) | ForEach-Object { $_.MainWindowTitle }) -join ' | ')"
}
if ($eintrag.DisplayVersion -ne $version) { "RED: the registry names $($eintrag.DisplayVersion), not $version"; exit 1 }
if ($gruen) { "GREEN: $tag installed, alive after two starts"; exit 0 }
"RED: $tag did not stay alive"; exit 1
